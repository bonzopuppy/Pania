// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  accountKeyName,
  confirmKeyMarker,
  deleteAccountKey,
  freshKeyPrefix,
  resolveAccountKey,
  startFreshKey,
} from '../keyVault.ts';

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

/**
 * An in-memory stand-in for the server's key marker table: one value per
 * account, written once, never changed. Share one between two `deps` to play
 * two phones signed in to the same account.
 */
function markerServer(initial = null) {
  const state = { value: initial, writes: 0, refused: 0 };
  return {
    state,
    readKeyMarker: async () => state.value,
    writeKeyMarker: async (checkEncrypted) => {
      if (state.value !== null) {
        state.refused += 1;
        return 'exists';
      }
      state.value = checkEncrypted;
      state.writes += 1;
      return 'written';
    },
  };
}

function deps(overrides) {
  let generated = 0;
  const marker = overrides?.marker ?? markerServer();
  const base = {
    userId: USER_1,
    accountStore: memoryStore(),
    readLegacyKey: async () => null,
    fetchEncryptedSample: async () => null,
    fetchMemorySample: async () => null,
    marker,
    readKeyMarker: marker.readKeyMarker,
    writeKeyMarker: marker.writeKeyMarker,
    makeKeyCheck: sampleOf,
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

// --- Key marker ---

const offline = async () => {
  throw new Error('offline');
};

test('marker: a brand-new key is announced on the server, and the marker is not the key', async () => {
  const d = deps({});
  const result = await resolveAccountKey(d);
  assert.equal(result.origin, 'created');
  assert.equal(d.marker.state.writes, 1);
  assert.equal(d.marker.state.value, sampleOf(NEW_KEY));
  assert.notEqual(d.marker.state.value, NEW_KEY);
});

test('marker: two phones racing on a brand-new account end with exactly one key; the loser waits', async () => {
  const marker = markerServer();
  // Hold both phones at "is there a marker?" until both have asked, so both
  // are told "no" before either writes: the worst case.
  let asked = 0;
  let open;
  const bothAsked = new Promise((resolve) => { open = resolve; });
  const readKeyMarker = async () => {
    const seen = marker.state.value;
    asked += 1;
    if (asked >= 2) open();
    await bothAsked;
    return seen;
  };
  const phoneA = deps({ marker, readKeyMarker, generateKeyHex: () => KEY_A });
  const phoneB = deps({ marker, readKeyMarker, generateKeyHex: () => KEY_B });

  const results = await Promise.all([resolveAccountKey(phoneA), resolveAccountKey(phoneB)]);

  const ready = results.filter((r) => r.state === 'ready');
  const waiting = results.filter((r) => r.state === 'key-missing');
  assert.equal(ready.length, 1, 'exactly one phone made the key');
  assert.equal(waiting.length, 1, 'the other waits for it');
  assert.equal(ready[0].origin, 'created');
  assert.equal(marker.state.writes, 1);
  assert.equal(marker.state.refused, 1);
  assert.equal(marker.state.value, sampleOf(ready[0].keyHex), 'the marker is the winner\'s');

  const [winner, loser] = results[0].state === 'ready' ? [phoneA, phoneB] : [phoneB, phoneA];
  assert.equal(winner.accountStore.items.size, 1);
  assert.equal(loser.accountStore.items.size, 0, 'the loser stored nothing');

  // iCloud Keychain delivers the winner's key: the loser is ready with the same key.
  loser.accountStore.items.set(accountKeyName(USER_1), ready[0].keyHex);
  assert.deepEqual(await resolveAccountKey(loser), { state: 'ready', keyHex: ready[0].keyHex, origin: 'stored', otherKeys: [] });
});

test('marker: a remembered note but no entries means the account has a key (second phone waits)', async () => {
  const d = deps({ fetchMemorySample: async () => sampleOf(KEY_A) });
  assert.deepEqual(await resolveAccountKey(d), { state: 'key-missing' });
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.accountStore.items.size, 0);
  assert.equal(d.marker.state.writes, 0, 'a phone without the key never writes the marker');
});

test('marker: a marker and nothing else means the account has a key (second phone waits)', async () => {
  const d = deps({ marker: markerServer(sampleOf(KEY_A)) });
  assert.deepEqual(await resolveAccountKey(d), { state: 'key-missing' });
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.accountStore.items.size, 0);
  assert.equal(d.marker.state.refused, 0, 'it did not even try to write');
});

test('marker: when the marker cannot be written, no key is made or stored', async () => {
  const d = deps({ writeKeyMarker: offline });
  const result = await resolveAccountKey(d);
  assert.equal(result.state, 'unverified');
  assert.equal(d.accountStore.items.size, 0);
});

test('marker: when the write fails and the marker cannot be read back either, no key is stored', async () => {
  let reads = 0;
  const d = deps({
    readKeyMarker: async () => {
      reads += 1;
      if (reads > 1) throw new Error('offline');
      return null;
    },
    writeKeyMarker: offline,
  });
  assert.equal((await resolveAccountKey(d)).state, 'unverified');
  assert.equal(d.accountStore.items.size, 0);
});

test('marker: a write whose answer was lost is recognised as ours, and the key is kept', async () => {
  const marker = markerServer();
  const d = deps({
    marker,
    writeKeyMarker: async (check) => {
      await marker.writeKeyMarker(check); // it reached the server
      throw new Error('connection dropped'); // the answer did not reach the phone
    },
  });
  const result = await resolveAccountKey(d);
  assert.deepEqual(result, { state: 'ready', keyHex: NEW_KEY, origin: 'created', otherKeys: [] });
  assert.equal(marker.state.value, sampleOf(NEW_KEY));
});

test('marker: a failed write is not mistaken for ours when another phone\'s marker is there', async () => {
  const marker = markerServer();
  const d = deps({
    marker,
    writeKeyMarker: async () => {
      marker.state.value = sampleOf(KEY_A); // the other phone's marker landed
      throw new Error('connection dropped');
    },
  });
  assert.equal((await resolveAccountKey(d)).state, 'unverified');
  assert.equal(d.accountStore.items.size, 0);
  assert.deepEqual(await resolveAccountKey(d), { state: 'key-missing' }, 'and from then on it waits');
});

test('marker: the gap. Marker written but the key never kept reads as key-missing everywhere, and start fresh is the way out', async () => {
  const marker = markerServer();
  const brokenStore = { ...memoryStore(), add: async () => false }; // the keychain refuses the key
  const first = deps({ marker, accountStore: brokenStore });
  assert.equal((await resolveAccountKey(first)).state, 'unverified');
  assert.equal(marker.state.writes, 1);

  const sameNextTime = deps({ marker });
  const secondPhone = deps({ marker });
  assert.deepEqual(await resolveAccountKey(sameNextTime), { state: 'key-missing' });
  assert.deepEqual(await resolveAccountKey(secondPhone), { state: 'key-missing' });

  const fresh = await startFreshKey(sameNextTime);
  assert.equal(fresh.state, 'ready');
  assert.equal(fresh.origin, 'fresh');
  assert.equal(marker.state.value, sampleOf(NEW_KEY), 'the marker is untouched');
});

test('marker: nothing found but the marker could not be asked about: nothing is created', async () => {
  const d = deps({ readKeyMarker: offline });
  assert.equal((await resolveAccountKey(d)).state, 'unverified');
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.marker.state.writes, 0);
});

test('marker: nothing found but the remembered note could not be asked about: nothing is created', async () => {
  const d = deps({ fetchMemorySample: offline });
  assert.equal((await resolveAccountKey(d)).state, 'unverified');
  assert.equal(d.generatedCount(), 0);
  assert.equal(d.marker.state.writes, 0);
});

test('marker: one sign of a key is enough even when the other checks fail', async () => {
  const d = deps({ marker: markerServer(sampleOf(KEY_A)), fetchEncryptedSample: offline, fetchMemorySample: offline });
  assert.deepEqual(await resolveAccountKey(d), { state: 'key-missing' });
});

test('marker: the old device key migrates when it opens the marker, with no entries at all', async () => {
  const d = deps({ marker: markerServer(sampleOf(KEY_A)), readLegacyKey: async () => KEY_A });
  assert.deepEqual(await resolveAccountKey(d), { state: 'ready', keyHex: KEY_A, origin: 'migrated', otherKeys: [] });
  assert.equal(d.accountStore.items.get(accountKeyName(USER_1)), KEY_A);
  assert.equal(d.generatedCount(), 0);
});

test('marker: the old device key migrates when it opens the remembered note', async () => {
  const d = deps({ fetchMemorySample: async () => sampleOf(KEY_A), readLegacyKey: async () => KEY_A });
  assert.equal((await resolveAccountKey(d)).origin, 'migrated');
});

test('marker: an old device key that opens neither marker, entries nor note is not copied', async () => {
  const d = deps({
    marker: markerServer(sampleOf(KEY_A)),
    fetchEncryptedSample: async () => sampleOf(KEY_A),
    readLegacyKey: async () => KEY_B,
  });
  assert.deepEqual(await resolveAccountKey(d), { state: 'key-missing' });
  assert.equal(d.accountStore.items.size, 0);
});

test('marker backfill: an existing account with its original key gets a marker, once', async () => {
  const d = deps({
    accountStore: memoryStore({ [accountKeyName(USER_1)]: KEY_A }),
    fetchEncryptedSample: async () => sampleOf(KEY_A),
  });
  const resolved = await resolveAccountKey(d);
  assert.equal(d.marker.state.writes, 0, 'resolving alone writes nothing for a stored key');

  assert.equal(await confirmKeyMarker(d, resolved), 'written');
  assert.equal(d.marker.state.value, sampleOf(KEY_A));
  assert.equal(await confirmKeyMarker(d, resolved), 'matches');
  assert.equal(await confirmKeyMarker(d, resolved), 'matches');
  assert.equal(d.marker.state.writes, 1, 'written once');
  assert.equal(d.marker.state.refused, 0, 'and never attempted again');
});

test('marker backfill: a migrated key gets a marker; a key made just now already has one', async () => {
  const migrating = deps({ readLegacyKey: async () => KEY_A, fetchEncryptedSample: async () => sampleOf(KEY_A) });
  const migrated = await resolveAccountKey(migrating);
  assert.equal(migrated.origin, 'migrated');
  assert.equal(await confirmKeyMarker(migrating, migrated), 'written');
  assert.equal(migrating.marker.state.value, sampleOf(KEY_A));

  const creating = deps({});
  const created = await resolveAccountKey(creating);
  assert.equal(await confirmKeyMarker(creating, created), 'written');
  assert.equal(creating.marker.state.writes, 1, 'only the write made when the key was made');
});

test('marker backfill: never with a start-fresh key, and never without a key', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  const missing = await resolveAccountKey(d);
  assert.equal(await confirmKeyMarker(d, missing), 'not-applicable');

  const fresh = await startFreshKey(d);
  assert.equal(fresh.origin, 'fresh');
  assert.equal(await confirmKeyMarker(d, fresh), 'not-applicable');
  assert.equal(d.marker.state.writes, 0);
  assert.equal(d.marker.state.value, null);

  assert.equal(await confirmKeyMarker(d, { state: 'unverified', reason: 'offline' }), 'not-applicable');
});

test('marker backfill: after start fresh, the original key arriving is what writes the marker', async () => {
  const d = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  await startFreshKey(d);
  d.accountStore.items.set(accountKeyName(USER_1), KEY_A); // delivered by iCloud Keychain
  const resolved = await resolveAccountKey(d);
  assert.equal(await confirmKeyMarker(d, resolved), 'written');
  assert.equal(d.marker.state.value, sampleOf(KEY_A), 'the original key, not the start-fresh one');
});

test('marker backfill: failures are swallowed and reported as unknown', async () => {
  const stored = { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [] };
  assert.equal(await confirmKeyMarker(deps({ readKeyMarker: offline }), stored), 'unknown');
  assert.equal(await confirmKeyMarker(deps({ writeKeyMarker: offline }), stored), 'unknown');
});

test('marker backfill: two phones backfilling at once write one marker and both match', async () => {
  const marker = markerServer();
  const stored = { state: 'ready', keyHex: KEY_A, origin: 'stored', otherKeys: [] };
  let first = true;
  const sawNothingFirst = async () => {
    if (first) {
      first = false;
      return null; // looked before the other phone wrote
    }
    return marker.state.value;
  };
  await marker.writeKeyMarker(sampleOf(KEY_A)); // the other phone
  assert.equal(await confirmKeyMarker(deps({ marker, readKeyMarker: sawNothingFirst }), stored), 'matches');
  assert.equal(marker.state.writes, 1);
});

test('marker: phones that already made different keys are left as they are, but it shows', async () => {
  // Before the marker, phone A made KEY_A and phone B made KEY_B for one account.
  const marker = markerServer();
  const phoneA = deps({ marker, accountStore: memoryStore({ [accountKeyName(USER_1)]: KEY_A }) });
  const phoneB = deps({ marker, accountStore: memoryStore({ [accountKeyName(USER_1)]: KEY_B }) });

  const a = await resolveAccountKey(phoneA);
  assert.equal(await confirmKeyMarker(phoneA, a), 'written');

  const b = await resolveAccountKey(phoneB);
  assert.deepEqual(b, { state: 'ready', keyHex: KEY_B, origin: 'stored', otherKeys: [] }, 'phone B behaves as before');
  assert.equal(await confirmKeyMarker(phoneB, b), 'mismatch');
  assert.equal(marker.state.value, sampleOf(KEY_A), 'the marker is not changed');
  assert.equal(phoneB.accountStore.items.get(accountKeyName(USER_1)), KEY_B, 'and neither is the key');
});

test('start fresh never writes or touches the marker', async () => {
  const withMarker = deps({ marker: markerServer(sampleOf(KEY_A)) });
  const result = await startFreshKey(withMarker);
  assert.equal(result.origin, 'fresh');
  assert.equal(withMarker.marker.state.value, sampleOf(KEY_A));
  assert.equal(withMarker.marker.state.writes, 0);
  assert.equal(withMarker.marker.state.refused, 0);

  const withEntriesOnly = deps({ fetchEncryptedSample: async () => sampleOf(KEY_A) });
  await startFreshKey(withEntriesOnly);
  assert.equal(withEntriesOnly.marker.state.value, null);
  assert.equal(withEntriesOnly.marker.state.refused, 0);
});
