/**
 * Key vault: decides which encryption key an account uses on this device.
 *
 * This file is pure logic. It imports nothing from React Native or Expo, so it
 * can be tested with plain Node (see services/__tests__). The real keychain,
 * the server lookup and the cipher are passed in by services/encryption.ts.
 *
 * The rules it enforces:
 *  1. Each account has its own key, stored under a name that includes the
 *     user id. On iPhone that store is the iCloud-synced keychain.
 *  2. A key that already exists is never replaced.
 *  3. An account that already has encrypted entries never gets a brand-new
 *     key. If this device holds no key that opens those entries, the answer
 *     is "key-missing", not a fresh key.
 *  4. The key from before per-account storage (the "legacy" key) is copied
 *     across only when it is shown to open this account's entries, and the
 *     copy is read back and compared before it is trusted.
 */

/** A place keys are kept. `add` must never overwrite. */
export interface KeyStore {
  get(name: string): Promise<string | null>;
  /** Stores the value. Resolves false, changing nothing, if the name is taken. */
  add(name: string, value: string): Promise<boolean>;
  remove(name: string): Promise<void>;
}

/**
 * Where an account stands on this device:
 * - `ready`: a key is available; reading and writing work.
 * - `key-missing`: the account has encrypted entries, and this device has no
 *   key that opens them. Nothing may be written until that changes. On iPhone
 *   it can change by itself, when iCloud Keychain delivers the key.
 * - `unverified`: there is no key here and we could not ask the server whether
 *   the account has entries (offline, server error). Try again later.
 */
export type KeyVaultResult =
  | { state: 'ready'; keyHex: string; origin: 'stored' | 'migrated' | 'created' }
  | { state: 'key-missing' }
  | { state: 'unverified'; reason: string };

export type KeyVaultDeps = {
  userId: string;
  /** Per-account store (iCloud-synced keychain on iPhone). */
  accountStore: KeyStore;
  /** Reads the single pre-migration key, if this device has one. */
  readLegacyKey: () => Promise<string | null>;
  /**
   * One encrypted value from the account's newest entries, or null when the
   * account has no encrypted entries. Must throw when it cannot find out.
   */
  fetchEncryptedSample: () => Promise<string | null>;
  /** True when the key opens the sample. */
  canDecrypt: (keyHex: string, sample: string) => boolean;
  /** A new random 256-bit key as 64 hex characters. */
  generateKeyHex: () => string;
};

const ACCOUNT_KEY_PREFIX = 'pania_encryption_key.';

export function accountKeyName(userId: string): string {
  return ACCOUNT_KEY_PREFIX + userId;
}

export function isValidKeyHex(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Puts a key in the account store and confirms it can be read back.
 * If another key got there first (iCloud delivered one meanwhile), that one
 * wins and is returned instead: an existing key is never replaced.
 */
async function storeAndConfirm(
  store: KeyStore,
  name: string,
  keyHex: string
): Promise<{ keyHex: string; ours: boolean } | null> {
  await store.add(name, keyHex);
  const readBack = await store.get(name);
  if (!isValidKeyHex(readBack)) return null;
  return { keyHex: readBack, ours: readBack.toLowerCase() === keyHex.toLowerCase() };
}

export async function resolveAccountKey(deps: KeyVaultDeps): Promise<KeyVaultResult> {
  const { userId, accountStore, readLegacyKey, fetchEncryptedSample, canDecrypt, generateKeyHex } = deps;
  const name = accountKeyName(userId);

  // 1. The account already has its own key on this device: use it.
  let stored: string | null;
  try {
    stored = await accountStore.get(name);
  } catch (error) {
    return { state: 'unverified', reason: `Could not read the key store: ${describe(error)}` };
  }
  if (isValidKeyHex(stored)) {
    return { state: 'ready', keyHex: stored, origin: 'stored' };
  }

  // 2. No key of its own. Before doing anything else, find out whether the
  //    account already has encrypted entries.
  let sample: string | null;
  try {
    sample = await fetchEncryptedSample();
  } catch (error) {
    return { state: 'unverified', reason: `Could not check for existing entries: ${describe(error)}` };
  }

  try {
    if (sample === null) {
      // 3. Nothing encrypted yet, so a new key cannot strand anything.
      const confirmed = await storeAndConfirm(accountStore, name, generateKeyHex());
      if (!confirmed) {
        return { state: 'unverified', reason: 'The new key could not be read back after saving.' };
      }
      return { state: 'ready', keyHex: confirmed.keyHex, origin: confirmed.ours ? 'created' : 'stored' };
    }

    // 4. There are encrypted entries. Only a key that opens them will do.
    const legacy = await readLegacyKey();
    if (isValidKeyHex(legacy) && canDecrypt(legacy, sample)) {
      const confirmed = await storeAndConfirm(accountStore, name, legacy);
      if (!confirmed) {
        // The legacy key is untouched, so nothing is lost; try again next time.
        return { state: 'unverified', reason: 'The key could not be read back after copying.' };
      }
      return { state: 'ready', keyHex: confirmed.keyHex, origin: confirmed.ours ? 'migrated' : 'stored' };
    }
  } catch (error) {
    return { state: 'unverified', reason: `Could not use the key store: ${describe(error)}` };
  }

  return { state: 'key-missing' };
}

/**
 * Removes an account's key for good (account deletion). The legacy key goes
 * too when it is the same key, so no copy of a deleted account's key is left
 * on the device.
 */
export async function deleteAccountKey(deps: {
  userId: string;
  accountStore: KeyStore;
  readLegacyKey: () => Promise<string | null>;
  removeLegacyKey: () => Promise<void>;
}): Promise<void> {
  const name = accountKeyName(deps.userId);
  const accountKey = await deps.accountStore.get(name);
  await deps.accountStore.remove(name);

  if (isValidKeyHex(accountKey)) {
    const legacy = await deps.readLegacyKey();
    if (isValidKeyHex(legacy) && legacy.toLowerCase() === accountKey.toLowerCase()) {
      await deps.removeLegacyKey();
    }
  }
}
