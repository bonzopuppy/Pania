import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decryptEntryWith, looksEncrypted } from '../entryDecryption.ts';

// Shaped like real ciphertext: base64, 40+ characters, a multiple of 4 long.
const cipher = (label) => Buffer.from(`${label}`.padEnd(45, '.')).toString('base64');

const entry = (fields) => ({
  id: 'e1',
  user_id: 'u1',
  user_input: 'plain',
  clarification: null,
  tradition: 'Stoicism',
  thinker: 'Seneca',
  passage_text: 'A passage',
  source: null,
  context: null,
  reflection_question: null,
  notes: null,
  conversation_data: null,
  created_at: '2026-12-01T00:00:00Z',
  ...fields,
});

test('looksEncrypted: ciphertext yes, ordinary writing no', () => {
  assert.equal(looksEncrypted(cipher('x')), true);
  assert.equal(looksEncrypted('I had a hard conversation with my brother today.'), false);
  assert.equal(looksEncrypted('Overwhelmed'), false);
  assert.equal(looksEncrypted('Supercalifragilistic'), false, 'a long single word is not ciphertext');
  assert.equal(looksEncrypted('{"messages":[]}'), false);
});

test('with the right key, encrypted fields are opened', async () => {
  const decrypt = async (value) => (value === cipher('input') ? 'my words' : JSON.stringify({ messages: [] }));
  const result = await decryptEntryWith(
    entry({ user_input: cipher('input'), conversation_data: cipher('conv') }),
    decrypt
  );
  assert.equal(result.user_input, 'my words');
  assert.deepEqual(result.conversation_data, { messages: [] });
  assert.equal(result.unreadable, undefined);
});

test('with no key on this device, ciphertext is never shown as text', async () => {
  const stored = entry({
    user_input: cipher('input'),
    clarification: cipher('clar'),
    notes: cipher('notes'),
    conversation_data: cipher('conv'),
  });
  const result = await decryptEntryWith(stored, null);
  assert.equal(result.user_input, '');
  assert.equal(result.clarification, null);
  assert.equal(result.notes, null);
  assert.equal(result.conversation_data, null);
  assert.equal(result.unreadable, true);
  // What is not private still shows.
  assert.equal(result.thinker, 'Seneca');
  assert.equal(result.passage_text, 'A passage');
});

test('with the wrong key, ciphertext is never shown as text', async () => {
  const decrypt = async () => {
    throw new Error('invalid tag');
  };
  const result = await decryptEntryWith(entry({ user_input: cipher('input') }), decrypt);
  assert.equal(result.user_input, '');
  assert.equal(result.unreadable, true);
});

test('entries from before encryption pass through untouched', async () => {
  const result = await decryptEntryWith(
    entry({ user_input: 'An old plain entry', conversation_data: '{"messages":[],"stage":"done"}' }),
    null
  );
  assert.equal(result.user_input, 'An old plain entry');
  assert.deepEqual(result.conversation_data, { messages: [], stage: 'done' });
  assert.equal(result.unreadable, undefined);
});
