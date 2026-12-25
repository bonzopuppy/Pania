// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runAccountDeletion } from '../accountDeletion.ts';

const USER = 'user-1';

/** A stand-in device and server that records what was called, in order. */
function world(overrides = {}) {
  const calls = [];
  const logged = [];
  const state = { keyPresent: true, signedIn: true, localDataPresent: true };
  const deps = {
    getUserId: async () => USER,
    deleteOnServer: async () => {
      calls.push('server');
      return { error: null };
    },
    deleteEncryptionKey: async (userId) => {
      calls.push(`key:${userId}`);
      state.keyPresent = false;
    },
    signOutLocally: async () => {
      calls.push('signOut');
      state.signedIn = false;
      return { error: null };
    },
    clearLocalData: async () => {
      calls.push('clear');
      state.localDataPresent = false;
    },
    logError: (message, error) => logged.push({ message, error }),
    ...overrides,
  };
  return { deps, calls, logged, state };
}

function assertUntouched(w) {
  assert.deepEqual(w.state, { keyPresent: true, signedIn: true, localDataPresent: true });
}

test('success: server first, then key, sign-out and local data, in that order', async () => {
  const w = world();
  const result = await runAccountDeletion(w.deps);
  assert.deepEqual(result, { error: null, keyRemoved: true });
  assert.deepEqual(w.calls, ['server', `key:${USER}`, 'signOut', 'clear']);
  assert.deepEqual(w.state, { keyPresent: false, signedIn: false, localDataPresent: false });
  assert.equal(w.logged.length, 0);
});

test('server returns an error: key, sign-in and local data are untouched', async () => {
  const w = world();
  w.deps.deleteOnServer = async () => {
    w.calls.push('server');
    return { error: new Error('server said no') };
  };
  const result = await runAccountDeletion(w.deps);
  assert.equal(result.error?.message, 'server said no');
  assert.equal(result.keyRemoved, false);
  assert.deepEqual(w.calls, ['server']);
  assertUntouched(w);
});

test('server call throws (offline): key, sign-in and local data are untouched', async () => {
  const w = world();
  w.deps.deleteOnServer = async () => {
    w.calls.push('server');
    throw new TypeError('Network request failed');
  };
  const result = await runAccountDeletion(w.deps);
  assert.equal(result.error?.message, 'Network request failed');
  assert.deepEqual(w.calls, ['server']);
  assertUntouched(w);
});

test('a server error that is a plain object (as Supabase returns) still comes back as an Error', async () => {
  const w = world({ deleteOnServer: async () => ({ error: { message: 'Not signed in', code: '42501' } }) });
  const result = await runAccountDeletion(w.deps);
  assert.ok(result.error instanceof Error);
  assert.equal(result.error.message, 'Not signed in');
  assertUntouched(w);
});

test('nobody signed in: the server is never asked and nothing is removed', async () => {
  const w = world({ getUserId: async () => null });
  const result = await runAccountDeletion(w.deps);
  assert.equal(result.error?.message, 'No user logged in');
  assert.deepEqual(w.calls, []);
  assertUntouched(w);
});

test('looking up the signed-in account fails: the server is never asked and nothing is removed', async () => {
  const w = world({
    getUserId: async () => {
      throw new Error('session unreadable');
    },
  });
  const result = await runAccountDeletion(w.deps);
  assert.equal(result.error?.message, 'session unreadable');
  assert.deepEqual(w.calls, []);
  assertUntouched(w);
});

test('sign-out returns an error after the server delete: still success, local data still cleared', async () => {
  const w = world();
  w.deps.signOutLocally = async () => {
    w.calls.push('signOut');
    return { error: new Error('session not found') };
  };
  const result = await runAccountDeletion(w.deps);
  assert.deepEqual(result, { error: null, keyRemoved: true });
  assert.deepEqual(w.calls, ['server', `key:${USER}`, 'signOut', 'clear']);
  assert.equal(w.state.keyPresent, false);
  assert.equal(w.state.localDataPresent, false);
  assert.equal(w.logged.length, 1);
});

test('sign-out throws after the server delete: still success, local data still cleared', async () => {
  const w = world();
  w.deps.signOutLocally = async () => {
    throw new Error('boom');
  };
  const result = await runAccountDeletion(w.deps);
  assert.deepEqual(result, { error: null, keyRemoved: true });
  assert.equal(w.state.localDataPresent, false);
  assert.equal(w.logged.length, 1);
});

test('key removal fails after the server delete: account still reported deleted, failure logged and flagged, rest still runs', async () => {
  const w = world();
  w.deps.deleteEncryptionKey = async () => {
    w.calls.push('key');
    throw new Error('keychain locked');
  };
  const result = await runAccountDeletion(w.deps);
  assert.deepEqual(result, { error: null, keyRemoved: false });
  assert.deepEqual(w.calls, ['server', 'key', 'signOut', 'clear']);
  assert.equal(w.state.signedIn, false);
  assert.equal(w.state.localDataPresent, false);
  assert.equal(w.logged.length, 1);
  assert.equal(w.logged[0].error.message, 'keychain locked');
});

test('clearing local data fails after the server delete: still success, failure logged', async () => {
  const w = world({
    clearLocalData: async () => {
      throw new Error('storage full');
    },
  });
  const result = await runAccountDeletion(w.deps);
  assert.deepEqual(result, { error: null, keyRemoved: true });
  assert.equal(w.logged.length, 1);
});
