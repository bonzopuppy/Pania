// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountKeyName, deleteAccountKey, resolveAccountKey } from '../keyVault.ts';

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
    ...overrides,
  };
  return { ...base, generatedCount: () => generated };
}

test('a brand-new account with no entries gets a new key, stored under its own name', async () => {
  const d = deps({});
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: NEW_KEY, origin: 'created' });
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
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'stored' });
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
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'migrated' });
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
  const brokenStore = { get: async () => null, add: async () => true, remove: async () => {} };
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
  assert.deepEqual(await resolveAccountKey(d), { state: 'ready', keyHex: KEY_A, origin: 'stored' });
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
  assert.deepEqual(result, { state: 'ready', keyHex: KEY_A, origin: 'stored' });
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
