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
 *  5. The one exception to rule 3 is a deliberate "start fresh"
 *     (startFreshKey), which the person asks for and confirms. It makes an
 *     additional key under a name of its own. It never writes to, replaces or
 *     removes the account's original key name, so the original key can still
 *     arrive from iCloud Keychain later without colliding with anything, and
 *     both keys are then held side by side.
 */

/** A place keys are kept. `add` must never overwrite. */
export interface KeyStore {
  get(name: string): Promise<string | null>;
  /** Stores the value. Resolves false, changing nothing, if the name is taken. */
  add(name: string, value: string): Promise<boolean>;
  remove(name: string): Promise<void>;
  /** The names of the stored items that start with `prefix`. */
  listNames(prefix: string): Promise<string[]>;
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
  | {
      state: 'ready';
      /** The key new writing is locked with. */
      keyHex: string;
      /**
       * `fresh`: the account's original key is not on this device and the key
       * in use is one made by a deliberate "start fresh".
       */
      origin: 'stored' | 'migrated' | 'created' | 'fresh';
      /**
       * Other keys this account holds here, to try when reading. Only an
       * account that has started fresh has any: its start-fresh keys when the
       * original key is here too, or further start-fresh keys.
       */
      otherKeys: string[];
    }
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

/**
 * Start-fresh keys live under "<account key name>.fresh.<random id>". Each has
 * a name of its own so that two of them, or one of them and the original key,
 * can never be two different values for the same keychain item. (iCloud
 * Keychain keeps only one value per item name, and would silently drop the
 * other.)
 */
export function freshKeyPrefix(userId: string): string {
  return accountKeyName(userId) + '.fresh.';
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

/** The account's start-fresh keys on this device, in a fixed order (by name). */
async function readFreshKeys(store: KeyStore, userId: string): Promise<string[]> {
  const names = (await store.listNames(freshKeyPrefix(userId))).slice().sort();
  const keys: string[] = [];
  for (const name of names) {
    const value = await store.get(name);
    if (isValidKeyHex(value)) keys.push(value);
  }
  return keys;
}

export async function resolveAccountKey(deps: KeyVaultDeps): Promise<KeyVaultResult> {
  const { userId, accountStore, readLegacyKey, fetchEncryptedSample, canDecrypt, generateKeyHex } = deps;
  const name = accountKeyName(userId);

  // 1. The account already has its own key on this device: use it.
  let stored: string | null;
  let freshKeys: string[];
  try {
    stored = await accountStore.get(name);
    freshKeys = await readFreshKeys(accountStore, userId);
  } catch (error) {
    return { state: 'unverified', reason: `Could not read the key store: ${describe(error)}` };
  }
  if (isValidKeyHex(stored)) {
    // The original key writes whenever it is here, so every device that has
    // it agrees. Start-fresh keys are kept for reading what was written
    // while it was away.
    return { state: 'ready', keyHex: stored, origin: 'stored', otherKeys: freshKeys };
  }
  if (freshKeys.length > 0) {
    // The person started fresh earlier. Entries from before stay unreadable
    // here until the original key arrives.
    return { state: 'ready', keyHex: freshKeys[0], origin: 'fresh', otherKeys: freshKeys.slice(1) };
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
      return { state: 'ready', keyHex: confirmed.keyHex, origin: confirmed.ours ? 'created' : 'stored', otherKeys: [] };
    }

    // 4. There are encrypted entries. Only a key that opens them will do.
    const legacy = await readLegacyKey();
    if (isValidKeyHex(legacy) && canDecrypt(legacy, sample)) {
      const confirmed = await storeAndConfirm(accountStore, name, legacy);
      if (!confirmed) {
        // The legacy key is untouched, so nothing is lost; try again next time.
        return { state: 'unverified', reason: 'The key could not be read back after copying.' };
      }
      return { state: 'ready', keyHex: confirmed.keyHex, origin: confirmed.ours ? 'migrated' : 'stored', otherKeys: [] };
    }
  } catch (error) {
    return { state: 'unverified', reason: `Could not use the key store: ${describe(error)}` };
  }

  return { state: 'key-missing' };
}

/**
 * "Start fresh on this phone": the person has been told their earlier entries
 * cannot be opened here, and has confirmed they want to write new ones anyway.
 *
 * Makes one additional key, under a new name of its own, and only when the
 * account is `key-missing` at this moment:
 * - If the key has arrived in the meantime, nothing is made and that key is used.
 * - If we cannot check (`unverified`), nothing is made.
 * Nothing is deleted or replaced, here or on the server. Entries written
 * before stay exactly as they are and stay unreadable on this device until
 * the original key arrives; when it does, both keys are held and everything
 * can be read.
 */
export async function startFreshKey(
  deps: KeyVaultDeps & {
    /** A new random id for the key's name: at least 16 hex characters. */
    generateKeyId: () => string;
  }
): Promise<KeyVaultResult> {
  const before = await resolveAccountKey(deps);
  if (before.state !== 'key-missing') return before;

  const id = deps.generateKeyId();
  if (!/^[0-9a-f]{16,}$/i.test(id)) {
    return { state: 'unverified', reason: 'Could not make a name for the new key.' };
  }

  try {
    const confirmed = await storeAndConfirm(deps.accountStore, freshKeyPrefix(deps.userId) + id, deps.generateKeyHex());
    if (!confirmed || !confirmed.ours) {
      return { state: 'unverified', reason: 'The new key could not be read back after saving.' };
    }
  } catch (error) {
    return { state: 'unverified', reason: `Could not use the key store: ${describe(error)}` };
  }

  // Look again from the top, so a key that arrived in the meantime is counted.
  return resolveAccountKey(deps);
}

/**
 * Removes an account's keys for good (account deletion), start-fresh keys
 * included. The legacy key goes too when it is the same key, so no copy of a
 * deleted account's key is left on the device.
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
  for (const freshName of await deps.accountStore.listNames(freshKeyPrefix(deps.userId))) {
    await deps.accountStore.remove(freshName);
  }

  if (isValidKeyHex(accountKey)) {
    const legacy = await deps.readLegacyKey();
    if (isValidKeyHex(legacy) && legacy.toLowerCase() === accountKey.toLowerCase()) {
      await deps.removeLegacyKey();
    }
  }
}
