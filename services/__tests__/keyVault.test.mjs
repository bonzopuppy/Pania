// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountKeyName, deleteAccountKey, freshKeyPrefix, resolveAccountKey, startFreshKey } from '../keyVault.ts';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const NEW_KEY = 'c'.repeat(64);
const USER_1 = 'user-1';
const USER_2 = 'user-2';

/** An in-memory stand-in for the keychain. `add` never overwrites, like the real one. */
function memoryStore(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    get: async (name) => items.get(name) ?? null,
    add: async (name, value) => {
      if (items.has(name)) return false;
      items.set(name, value);
      return true;
    },
    remove: async (name) => {
      items.delete(name);
    },
    listNames: async (prefix) => [...items.keys()].filter((name) => name.startsWith(prefix)),
  };
}

/** Pretend ciphertext: "sample-of:<key>" opens only with that key. */
const sampleOf = (key) => `sample-of:${key}`;
const canDecrypt = (key, sample) => sample === sampleOf(key);

function deps(overrides) {
  let generated = 0;
  const base = {
    userId: USER_1,
    accountStore: memoryStore(),
    readLegacyKey: async () => null,
    fetchEncryptedSample: async () => null,
    canDecrypt,
    generateKeyHex: () => {
      generated += 1;
      return NEW_KEY;
    },
    generateKeyId: () => 'f'.repeat(32),
    ...overrides,
  };
  return { ...base, generatedCount: () => generated };
}

test('a brand-new account with no entries gets a new key, stored under its own name', async () => {
  const d = deps({});
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: NEW_KEY, origin: 'created', otherKeys: [] });
  assert.equal(d.accountStore.items.get(accountKeyName(USER_1)), NEW_KEY);
});

test('an account whose key is already stored uses it without asking the server', async () => {
  const d = deps({
    accountStore: memoryStore({ [accountKeyName(USER_1)]: KEY_A }),
    fetchEncryptedSample: async () => {
      throw new Error('should not be called');
    },
  });
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [] });
  assert.equal(d.generatedCount(), 0);
});

test('keys are per account: two accounts on one phone get different keys', async () => {
  const store = memoryStore();
  const first = await resolveAccountKey(deps({ userId: USER_1, accountStore: store, generateKeyHex: () => KEY_A }));
  const second = await resolveAccountKey(deps({ userId: USER_2, accountStore: store, generateKeyHex: () => KEY_B }));
  assert.equal(first.keyHex, KEY_A);
  assert.equal(second.keyHex, KEY_B);
  assert.equal(store.items.size, 2);
});

test('migration: the old device key is copied to the account when it opens the account\'s entries', async () => {
  const d = deps({
    readLegacyKey: async () => KEY_A,
    fetchEncryptedSample: async () => sampleOf(KEY_A),
  });
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'migrated', otherKeys: [] });
  assert.equal(d.accountStore.items.get(accountKeyName(USER_1)), KEY_A);
  assert.equal(d.generatedCount(), 0);
});

test('migration: two accounts that shared the old device key can both migrate', async () => {
  const store = memoryStore();
  const shared = { accountStore: store, readLegacyKey: async () => KEY_A, fetchEncryptedSample: async () => sampleOf(KEY_A) };
  const first = await resolveAccountKey(deps({ ...shared, userId: USER_1 }));
  const second = await resolveAccountKey(deps({ ...shared, userId: USER_2 }));
  assert.equal(first.state, 'ready');
  assert.equal(second.state, 'ready');
  assert.equal(second.keyHex, KEY_A);
});

test('migration: if the copy cannot be read back, the account is not marked ready', async () => {
  const brokenStore = { get: async () => null, add: async () => true, remove: async () => {}, listNames: async () => [] };
  const d = deps({
    accountStore: brokenStore,
    readLegacyKey: async () => KEY_A,
    fetchEncryptedSample: async () => sampleOf(KEY_A),
  });
  const result = await resolveAccountKey(d);
  assert.equal(result.state, 'unverified');
});

test('no silent new key: entries exist and this device has no key at all', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'key-missing' });
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.accountStore.items.size, 0);
});

test('no silent new key: the old device key belongs to someone else and does not open the entries', async () => {
  const d = deps({
    readLegacyKey: async () => KEY_B,
    fetchEncryptedSample: async () => sampleOf(KEY_A),
  });
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'key-missing' });
  assert.equal(d.accountStore.items.size, 0);
});

test('no silent new key: when the server cannot be asked, nothing is created', async () => {
  const d = deps({
    fetchEncryptedSample: async () => {
      throw new Error('offline');
    },
  });
  const result = await resolveAccountKey(d);
  assert.equal(result.state, 'unverified');
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.accountStore.items.size, 0);
});

test('key-missing clears by itself once the key arrives (iCloud Keychain catches up)', async () => {
  const store = memoryStore();
  const d = deps({ accountStore: store, fetchEncryptedSample: async () => sampleOf(KEY_A) });
  assert.equal((await resolveAccountKey(d)).state, 'key-missing');
  store.items.set(accountKeyName(USER_1), KEY_A); // delivered by sync
  assert.deepEqual(await resolveAccountKey(d), { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [] });
});

test('an existing key is never replaced: a key that arrives during creation wins', async () => {
  const store = memoryStore();
  const racing = {
    ...store,
    add: async (name) => {
      store.items.set(name, KEY_A); // another device's key lands first
      return false;
    },
  };
  const result = await resolveAccountKey(deps({ accountStore: racing }));
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [] });
});

test('a damaged stored value is not used as a key', async () => {
  const d = deps({
    accountStore: memoryStore({ [accountKeyName(USER_1)]: 'not-a-key' }),
    fetchEncryptedSample: async () => sampleOf(KEY_A),
  });
  assert.equal((await resolveAccountKey(d)).state, 'key-missing');
});

test('deleting an account removes its key, and the old device key when it is the same key', async () => {
  const store = memoryStore({ [accountKeyName(USER_1)]: KEY_A, [accountKeyName(USER_2)]: KEY_B });
  let legacy = KEY_A;
  await deleteAccountKey({
    userId: USER_1,
    accountStore: store,
    readLegacyKey: async () => legacy,
    removeLegacyKey: async () => {
      legacy = null;
    },
  });
  assert.equal(store.items.has(accountKeyName(USER_1)), false);
  assert.equal(legacy, null);
  assert.equal(store.items.get(accountKeyName(USER_2)), KEY_B, 'other accounts keep their key');
});

test('deleting an account leaves an old device key that belongs to someone else', async () => {
  const store = memoryStore({ [accountKeyName(USER_1)]: KEY_A });
  let legacy = KEY_B;
  await deleteAccountKey({
    userId: USER_1,
    accountStore: store,
    readLegacyKey: async () => legacy,
    removeLegacyKey: async () => {
      legacy = null;
    },
  });
  assert.equal(store.items.size, 0);
  assert.equal(legacy, KEY_B);
});

// --- Start fresh ---

const FRESH_NAME = freshKeyPrefix(USER_1) + 'f'.repeat(32);

test('start fresh: makes a new key under its own name, and leaves the original key name empty', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  assert.equal((await resolveAccountKey(d)).state, 'key-missing');

  const result = await startFreshKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: NEW_KEY, origin: 'fresh', otherKeys: [] });
  assert.equal(d.accountStore.items.get(FRESH_NAME), NEW_KEY);
  assert.equal(d.accountStore.items.has(accountKeyName(USER_1)), false, 'the original name stays free for the old key');
  assert.equal(d.generatedCount(), 1);
});

test('start fresh: the account stays ready afterwards, with the fresh key', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  await startFreshKey(d);
  assert.deepEqual(await resolveAccountKey(d), { state: 'ready', keyHex: NEW_KEY, origin: 'fresh', otherKeys: [] });
  assert.equal(d.generatedCount(), 1, 'no further key is made');
});

test('start fresh: if the old key turns up later, both are kept and both can read', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  await startFreshKey(d);
  d.accountStore.items.set(accountKeyName(USER_1), KEY_A); // delivered by iCloud Keychain

  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [NEW_KEY] });
  assert.equal(d.accountStore.items.get(accountKeyName(USER_1)), KEY_A, 'the old key is untouched');
  assert.equal(d.accountStore.items.get(FRESH_NAME), NEW_KEY, 'the fresh key is untouched');
});

test('start fresh: does nothing when the key has arrived in the meantime', async () => {
  const d = deps({
    accountStore: memoryStore({ [accountKeyName(USER_1)]: KEY_A }),
    fetchEncryptedSample: async () => sampleOf(KEY_A),
  });
  const result = await startFreshKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [] });
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.accountStore.items.size, 1);
});

test('start fresh: does nothing when the server cannot be asked', async () => {
  const d = deps({
    fetchEncryptedSample: async () => {
      throw new Error('offline');
    },
  });
  const result = await startFreshKey(d);
  assert.equal(result.state, 'unverified');
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.accountStore.items.size, 0);
});

test('start fresh: never removes or replaces anything in the key store', async () => {
  const other = accountKeyName(USER_2);
  const store = memoryStore({ [other]: KEY_B });
  const removed = [];
  const watched = { ...store, remove: async (name) => { removed.push(name); } };
  await startFreshKey(deps({ accountStore: watched, fetchEncryptedSample: async () => sampleOf(KEY_A) }));
  assert.deepEqual(removed, []);
  assert.equal(store.items.get(other), KEY_B);
});

test('start fresh: a second start fresh on another phone gets a different name, so the two cannot collide', async () => {
  const sample = async () => sampleOf(KEY_A);
  const phoneB = deps({ fetchEncryptedSample: sample, generateKeyId: () => '1'.repeat(32), generateKeyHex: () => KEY_B });
  const phoneC = deps({ fetchEncryptedSample: sample, generateKeyId: () => '2'.repeat(32), generateKeyHex: () => NEW_KEY });
  await startFreshKey(phoneB);
  await startFreshKey(phoneC);

  // iCloud Keychain later brings every item to one phone.
  const merged = memoryStore({ ...Object.fromEntries(phoneB.accountStore.items), ...Object.fromEntries(phoneC.accountStore.items) });
  assert.equal(merged.items.size, 2);
  const result = await resolveAccountKey(deps({ accountStore: merged, fetchEncryptedSample: sample }));
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_B, origin: 'fresh', otherKeys: [NEW_KEY] });
});

test('start fresh: if the new key cannot be read back, the account is not marked ready', async () => {
  const brokenStore = { get: async () => null, add: async () => true, remove: async () => {}, listNames: async () => [] };
  const result = await startFreshKey(deps({ accountStore: brokenStore, fetchEncryptedSample: async () => sampleOf(KEY_A) }));
  assert.equal(result.state, 'unverified');
});

test('start fresh: a bad name for the new key is refused before anything is stored', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A), generateKeyId: () => '' });
  assert.equal((await startFreshKey(d)).state, 'unverified');
  assert.equal(d.accountStore.items.size, 0);
});

test('start fresh keys belong to one account only', async () => {
  const store = memoryStore();
  await startFreshKey(deps({ accountStore: store, fetchEncryptedSample: async () => sampleOf(KEY_A) }));
  const other = await resolveAccountKey(deps({ userId: USER_2, accountStore: store, fetchEncryptedSample: async () => sampleOf(KEY_B) }));
  assert.deepEqual(other, { state: 'key-missing' });
});

test('deleting an account removes its start-fresh keys too', async () => {
  const store = memoryStore({ [accountKeyName(USER_2)]: KEY_B });
  await startFreshKey(deps({ accountStore: store, fetchEncryptedSample: async () => sampleOf(KEY_A) }));
  store.items.set(accountKeyName(USER_1), KEY_A);
  await deleteAccountKey({ userId: USER_1, accountStore: store, readLegacyKey: async () => null, removeLegacyKey: async () => {} });
  assert.deepEqual([...store.items.keys()], [accountKeyName(USER_2)]);
});
