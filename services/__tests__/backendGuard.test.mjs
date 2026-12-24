// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkBackend, classifyBackend, LIVE_PROJECT_REFS } from '../backendGuard.ts';

const LIVE = `https://${LIVE_PROJECT_REFS[0]}.supabase.co`;
const LOCAL = 'http://127.0.0.1:56321';

// --- Release builds: nothing changes --------------------------------------

test('a release build may use the live service', () => {
  const decision = checkBackend({ isDev: false, url: LIVE, allowLiveInDev: undefined });
  assert.equal(decision.allowed, true);
  assert.equal(decision.kind, 'live');
});

test('a release build is allowed whatever it was built with', () => {
  const urls = [LIVE, LOCAL, 'https://example.com', '', undefined, 'not a url'];
  const optIns = [undefined, '', '0', '1', 'true'];
  for (const url of urls) {
    for (const allowLiveInDev of optIns) {
      const decision = checkBackend({ isDev: false, url, allowLiveInDev });
      assert.equal(decision.allowed, true, `release build refused for ${String(url)} / ${String(allowLiveInDev)}`);
      assert.equal(decision.message, '', 'a release build must have nothing to log');
    }
  }
});

// --- Development builds ----------------------------------------------------

test('a development build pointed at live is refused', () => {
  const decision = checkBackend({ isDev: true, url: LIVE, allowLiveInDev: undefined });
  assert.equal(decision.allowed, false);
  assert.equal(decision.kind, 'live');
  assert.match(decision.message, /LIVE/);
  assert.match(decision.message, /EXPO_PUBLIC_ALLOW_LIVE_IN_DEV=1/);
});

test('live is recognised however the address is written', () => {
  const ref = LIVE_PROJECT_REFS[0];
  const variants = [
    `https://${ref}.supabase.co/`,
    `https://${ref.toUpperCase()}.supabase.co`,
    `  https://${ref}.supabase.co  `,
    `${ref}.supabase.co`,
    `https://${ref}.supabase.co/functions/v1/claude-proxy`,
    `https://${ref}.functions.supabase.co`,
  ];
  for (const url of variants) {
    assert.equal(checkBackend({ isDev: true, url, allowLiveInDev: undefined }).allowed, false, url);
  }
});

test('only the exact opt-in value lets a development build use live', () => {
  for (const allowLiveInDev of [undefined, '', '0', 'true', 'yes', ' 1', '1 ', '11']) {
    const decision = checkBackend({ isDev: true, url: LIVE, allowLiveInDev });
    assert.equal(decision.allowed, false, `opt-in wrongly accepted: ${JSON.stringify(allowLiveInDev)}`);
  }
  const optedIn = checkBackend({ isDev: true, url: LIVE, allowLiveInDev: '1' });
  assert.equal(optedIn.allowed, true);
  assert.match(optedIn.message, /LIVE/);
});

test('a development build pointed at a local database is allowed and says so', () => {
  for (const url of [LOCAL, 'http://localhost:56321', 'http://10.0.2.2:56321', 'http://192.168.1.20:56321']) {
    const decision = checkBackend({ isDev: true, url, allowLiveInDev: undefined });
    assert.equal(decision.allowed, true, url);
    assert.equal(decision.kind, 'local', url);
    assert.ok(decision.message.includes(url));
  }
});

test('a development build with no address is refused with setup help', () => {
  for (const url of [undefined, '', '   ']) {
    const decision = checkBackend({ isDev: true, url, allowLiveInDev: undefined });
    assert.equal(decision.allowed, false);
    assert.equal(decision.kind, 'none');
    assert.match(decision.message, /LOCAL-DEVELOPMENT\.md/);
  }
});

test('another hosted project is allowed in development but is not called local', () => {
  const decision = checkBackend({ isDev: true, url: 'https://abcdefghijklmnopqrst.supabase.co', allowLiveInDev: undefined });
  assert.equal(decision.allowed, true);
  assert.equal(decision.kind, 'other');
});

test('an address that only looks local is not treated as local', () => {
  assert.equal(classifyBackend('https://localhost.example.com'), 'other');
  assert.equal(classifyBackend('https://user:pw@example.com:8080/127.0.0.1'), 'other');
  assert.equal(classifyBackend(`https://127.0.0.1/${LIVE_PROJECT_REFS[0]}`), 'live');
});
