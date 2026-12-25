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
 *  3. An account that already has a key never gets a brand-new one. An
 *     account "already has a key" when any one of these is on the server: its
 *     key marker (see rule 6), an encrypted journal entry, or an encrypted
 *     remembered note. If this device holds no key for such an account, the
 *     answer is "key-missing", not a fresh key. If none of the three is found
 *     but any of them could not be asked about, the answer is "unverified".
 *  4. The key from before per-account storage (the "legacy" key) is copied
 *     across only when it is shown to open something of this account's (the
 *     marker, an entry or the note), and the copy is read back and compared
 *     before it is trusted.
 *  5. The one exception to rule 3 is a deliberate "start fresh"
 *     (startFreshKey), which the person asks for and confirms. It makes an
 *     additional key under a name of its own. It never writes to, replaces or
 *     removes the account's original key name, so the original key can still
 *     arrive from iCloud Keychain later without colliding with anything, and
 *     both keys are then held side by side. Start fresh never writes or
 *     touches the key marker.
 *  6. A brand-new key is announced before it is kept. The server holds one
 *     "key marker" row per account: a fixed test phrase encrypted with the
 *     account's key (never the key). The row can be written once and never
 *     changed, so the database lets exactly one phone go first. A phone
 *     making a new key writes the marker FIRST and stores the key only when
 *     the server says the marker is its own. A phone told "a marker already
 *     exists" stores nothing and answers "key-missing": another phone made
 *     the key, and iCloud Keychain will deliver it.
 *  7. Accounts from before the marker get one from the first phone that holds
 *     the account's original key (confirmKeyMarker). That is best effort and
 *     never changes what resolveAccountKey answered.
 *
 * The one gap rule 6 leaves, on purpose: the marker is written, and then the
 * key never reaches the keychain (the app is killed in that instant, or the
 * keychain refuses the write). No phone then holds the key the marker
 * announces, so the account answers "key-missing" on every phone, and the way
 * out is the person-confirmed "start fresh". Nothing can be lost by it,
 * because it can only happen to an account with nothing encrypted yet. The
 * other order (key first, marker second) would bring back the fault this
 * exists to remove: two phones each storing a different key under one
 * keychain name, where iCloud silently keeps one. A lost answer from the
 * server is covered: see `announceNewKey`.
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
 * - `key-missing`: the account already has a key (rule 3), and this device
 *   does not hold it. Nothing may be written until that changes. On iPhone
 *   it can change by itself, when iCloud Keychain delivers the key.
 * - `unverified`: there is no key here and we could not ask the server whether
 *   the account already has one (offline, server error). Try again later.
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
  /**
   * The account's encrypted remembered note, or null when it has none. Must
   * throw when it cannot find out.
   */
  fetchMemorySample: () => Promise<string | null>;
  /**
   * The account's key marker (ciphertext of the test phrase), or null when no
   * marker has been written. Must throw when it cannot find out.
   */
  readKeyMarker: () => Promise<string | null>;
  /**
   * Writes the account's key marker, which can be done only once.
   * `written`: this call wrote it. `exists`: there already was one, and
   * nothing changed. Must throw on any other outcome.
   */
  writeKeyMarker: (checkEncrypted: string) => Promise<'written' | 'exists'>;
  /** The test phrase encrypted with the key: what the marker holds. */
  makeKeyCheck: (keyHex: string) => string;
  /** True when the key opens the sample (an entry, the note or the marker). */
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

/**
 * Everything on the server that shows the account already has a key: its
 * marker, an encrypted entry, its encrypted note. The three are asked for
 * together. `failures` says which of them could not be asked.
 */
async function findSignsOfAKey(
  deps: Pick<KeyVaultDeps, 'readKeyMarker' | 'fetchEncryptedSample' | 'fetchMemorySample'>
): Promise<{ samples: string[]; failures: string[] }> {
  const asked = await Promise.allSettled([
    // Wrapped so that a function that throws at once counts as "could not ask".
    (async () => deps.readKeyMarker())(),
    (async () => deps.fetchEncryptedSample())(),
    (async () => deps.fetchMemorySample())(),
  ]);
  const what = ['the key marker', 'existing entries', 'the remembered note'];
  const samples: string[] = [];
  const failures: string[] = [];
  asked.forEach((answer, index) => {
    if (answer.status === 'rejected') failures.push(`${what[index]}: ${describe(answer.reason)}`);
    else if (typeof answer.value === 'string' && answer.value.length > 0) samples.push(answer.value);
  });
  return { samples, failures };
}

/**
 * Writes the marker for a key that has just been generated and is not stored
 * anywhere yet. True only when the marker on the server is this key's own.
 *
 * One case needs care: the write reached the server but its answer was lost
 * (the connection dropped). Storing nothing would leave a marker that no
 * phone holds the key for. So after a failed write the marker is read back
 * once, and if it is there and this very key opens it, the write is known to
 * have been ours. If it cannot be read back, nothing is stored.
 */
async function announceNewKey(
  deps: Pick<KeyVaultDeps, 'readKeyMarker' | 'writeKeyMarker' | 'makeKeyCheck' | 'canDecrypt'>,
  keyHex: string
): Promise<'ours' | 'someone-elses' | { failed: string }> {
  try {
    const answer = await deps.writeKeyMarker(deps.makeKeyCheck(keyHex));
    return answer === 'written' ? 'ours' : 'someone-elses';
  } catch (error) {
    try {
      const onServer = await deps.readKeyMarker();
      if (onServer !== null && deps.canDecrypt(keyHex, onServer)) return 'ours';
    } catch {
      // Still cannot reach the server: fall through to "failed".
    }
    return { failed: describe(error) };
  }
}

export async function resolveAccountKey(deps: KeyVaultDeps): Promise<KeyVaultResult> {
  const { userId, accountStore, readLegacyKey, canDecrypt, generateKeyHex } = deps;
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
  //    account already has a key somewhere: a marker, an encrypted entry or
  //    an encrypted note.
  const { samples, failures } = await findSignsOfAKey(deps);

  try {
    if (samples.length === 0) {
      if (failures.length > 0) {
        // Nothing found, but not everything could be asked. Make nothing.
        return { state: 'unverified', reason: `Could not check for ${failures.join('; ')}` };
      }

      // 3. The account has no key yet. Announce the new key on the server
      //    first; keep it only if the announcement is ours (rule 6).
      const candidate = generateKeyHex();
      const announced = await announceNewKey(deps, candidate);
      if (announced === 'someone-elses') {
        // Another phone made the account's key a moment ago. Wait for it.
        return { state: 'key-missing' };
      }
      if (announced !== 'ours') {
        return { state: 'unverified', reason: `Could not write the key marker: ${announced.failed}` };
      }
      const confirmed = await storeAndConfirm(accountStore, name, candidate);
      if (!confirmed) {
        // The gap described at the top of this file: the marker is written
        // and the key is not kept. From here the account is "key-missing".
        return { state: 'unverified', reason: 'The new key could not be read back after saving.' };
      }
      return { state: 'ready', keyHex: confirmed.keyHex, origin: confirmed.ours ? 'created' : 'stored', otherKeys: [] };
    }

    // 4. The account already has a key. Only a key that opens something of
    //    the account's will do.
    const legacy = await readLegacyKey();
    if (isValidKeyHex(legacy) && samples.some((sample) => canDecrypt(legacy, sample))) {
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
 * How this device's key stands against the account's marker:
 * - `not-applicable`: no key here, or only a start-fresh key. Nothing is done.
 * - `matches`: a marker exists and this device's original key opens it.
 * - `written`: there was no marker and this device has now written one.
 * - `mismatch`: a marker exists and this device's original key does NOT open
 *   it. Two phones made different keys for this account before the marker
 *   existed (or an older version of the app did so since). Nothing is changed
 *   for this device; this value only makes the situation visible.
 * - `unknown`: the server could not be asked. Try again another time.
 */
export type KeyMarkerStatus = 'not-applicable' | 'matches' | 'written' | 'mismatch' | 'unknown';

/**
 * Gives an account from before the marker its marker, and reports whether the
 * key on this device is the one the marker announces (rule 7).
 *
 * Call it with what resolveAccountKey answered. It only ever acts for the
 * account's ORIGINAL key (stored, migrated or created), never for a
 * start-fresh key: a start-fresh key is not the account's key, and announcing
 * it would tell other phones to wait for a key that is not the one their
 * entries need.
 *
 * Best effort. It never throws, never stores or removes a key, and its answer
 * must not be used to change the state the person is in.
 */
export async function confirmKeyMarker(
  deps: Pick<KeyVaultDeps, 'readKeyMarker' | 'writeKeyMarker' | 'makeKeyCheck' | 'canDecrypt'>,
  resolved: KeyVaultResult
): Promise<KeyMarkerStatus> {
  if (resolved.state !== 'ready' || resolved.origin === 'fresh') return 'not-applicable';
  // A key made just now wrote its marker before it was stored.
  if (resolved.origin === 'created') return 'written';

  const { keyHex } = resolved;
  try {
    let marker = await deps.readKeyMarker();
    if (marker === null) {
      if ((await deps.writeKeyMarker(deps.makeKeyCheck(keyHex))) === 'written') return 'written';
      // Another phone wrote one between our look and our write.
      marker = await deps.readKeyMarker();
      if (marker === null) return 'unknown';
    }
    return deps.canDecrypt(keyHex, marker) ? 'matches' : 'mismatch';
  } catch {
    return 'unknown';
  }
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
