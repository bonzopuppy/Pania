// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
//
// The cost log (PAN-75): what each AI request cost. These tests cover the part
// that reads the counts and works out the dollars. The rule they guard hardest:
// nothing a person wrote, and nothing the AI said, can end up in a row.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MODEL_PRICES,
  buildUsageRow,
  cleanConversationId,
  cleanKind,
  costUsd,
  createUsageReader,
  priceFor,
  readCounts,
} from '../../supabase/functions/_shared/usage.ts';

const enc = new TextEncoder();
const SECRET = 'I have been lying awake about my father';
const REPLY = 'That sounds heavy to carry alone';

/** A streamed reply as Anthropic sends it, carrying words we must never keep. */
function stream({ stop = true } = {}) {
  const events = [
    ['message_start', { type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-5-5', usage: { input_tokens: 1200, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: REPLY } }],
    // A reply that happens to talk about the very words the reader looks for.
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' "message_delta" usage output_tokens 999999 ' + SECRET } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 340 } }],
  ];
  if (stop) events.push(['message_stop', { type: 'message_stop' }]);
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

// --- Prices and cost --------------------------------------------------------

test('the model the app uses has a price', () => {
  assert.deepEqual(priceFor('claude-sonnet-5-5'), { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 });
});

test('cost is counts times the published price per million', () => {
  // 1,200 in at $2 per million + 340 out at $10 per million
  assert.equal(costUsd('claude-sonnet-5-5', { input: 1200, output: 340, cacheWrite: 0, cacheRead: 0 }), 0.0058);
  // A million of each: 2 + 10 + 2.5 + 0.1
  assert.equal(costUsd('claude-sonnet-5-5', { input: 1e6, output: 1e6, cacheWrite: 1e6, cacheRead: 1e6 }), 14.6);
  assert.equal(costUsd('claude-sonnet-5-5', { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }), 0);
});

test('a dated model name is priced as its base model', () => {
  assert.deepEqual(priceFor('claude-sonnet-5-5-20261001'), MODEL_PRICES['claude-sonnet-5-5']);
});

test('an unknown model has no cost, and no price is invented for it', () => {
  assert.equal(priceFor('some-future-model'), null);
  assert.equal(costUsd('some-future-model', { input: 10, output: 10, cacheWrite: 0, cacheRead: 0 }), null);
  // Names that exist on every object must not be mistaken for a model.
  assert.equal(priceFor('constructor'), null);
  assert.equal(priceFor('toString'), null);
});

// --- Reading counts ---------------------------------------------------------

test('counts are read from the usage Anthropic reports', () => {
  assert.deepEqual(
    readCounts({ input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 }),
    { input: 10, output: 20, cacheWrite: 3, cacheRead: 4 }
  );
});

test('missing or odd counts are zero, never an error', () => {
  const zero = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  assert.deepEqual(readCounts(undefined), zero);
  assert.deepEqual(readCounts(null), zero);
  assert.deepEqual(readCounts('nonsense'), zero);
  assert.deepEqual(readCounts({ input_tokens: -5, output_tokens: 'many', cache_read_input_tokens: NaN }), zero);
});

test('a later report replaces only the numbers it carries', () => {
  const start = readCounts({ input_tokens: 1200, output_tokens: 1 });
  assert.deepEqual(readCounts({ output_tokens: 340 }, start), { input: 1200, output: 340, cacheWrite: 0, cacheRead: 0 });
});

// --- Watching a streamed reply ----------------------------------------------

test('a whole streamed reply gives the counts, the model, and "finished"', () => {
  const reader = createUsageReader();
  reader.push(enc.encode(stream()));
  assert.deepEqual(reader.result(), {
    counts: { input: 1200, output: 340, cacheWrite: 0, cacheRead: 0 },
    model: 'claude-sonnet-5-5',
    complete: true,
  });
});

test('the counts are the same however the reply is cut into pieces', () => {
  const bytes = enc.encode(stream());
  for (const size of [1, 2, 7, 64, 1000]) {
    const reader = createUsageReader();
    for (let i = 0; i < bytes.length; i += size) reader.push(bytes.slice(i, i + size));
    assert.deepEqual(reader.result().counts, { input: 1200, output: 340, cacheWrite: 0, cacheRead: 0 }, `pieces of ${size}`);
  }
});

test('words in the reply cannot change the counts', () => {
  // The reply text above contains "message_delta" and "output_tokens 999999".
  const reader = createUsageReader();
  reader.push(enc.encode(stream()));
  assert.equal(reader.result().counts.output, 340);
});

test('a reply cut off early keeps what was known and is marked unfinished', () => {
  const whole = stream();
  const reader = createUsageReader();
  reader.push(enc.encode(whole.slice(0, whole.indexOf('event: message_delta'))));
  assert.deepEqual(reader.result(), {
    counts: { input: 1200, output: 1, cacheWrite: 0, cacheRead: 0 },
    model: 'claude-sonnet-5-5',
    complete: false,
  });
});

test('a reply with no end marker is unfinished', () => {
  const reader = createUsageReader();
  reader.push(enc.encode(stream({ stop: false })));
  assert.equal(reader.result().complete, false);
});

test('nothing reported means nothing known, and rubbish never throws', () => {
  const empty = createUsageReader();
  assert.deepEqual(empty.result(), { counts: null, model: null, complete: false });

  const rubbish = createUsageReader();
  rubbish.push(enc.encode('data: {"type":"message_start", broken\n\ndata: not json\n\n\xff\xfe'));
  rubbish.push(new Uint8Array([0xff, 0xfe, 0x00]));
  assert.deepEqual(rubbish.result(), { counts: null, model: null, complete: false });
});

test('Windows line endings are read the same', () => {
  const reader = createUsageReader();
  reader.push(enc.encode(stream().replace(/\n/g, '\r\n')));
  assert.equal(reader.result().counts.output, 340);
});

// --- Labels: fixed words and random ids only --------------------------------

test('kind is one of the fixed words or nothing', () => {
  for (const kind of ['opening', 'voices', 'reply', 'note']) assert.equal(cleanKind(kind), kind);
  for (const bad of [SECRET, 'Reply', 'reply ', '', null, undefined, 42, {}, ['reply']]) {
    assert.equal(cleanKind(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
});

test('conversation is a random id or nothing', () => {
  assert.equal(cleanConversationId('3F2504E0-4F89-41D3-9A0C-0305E82C3301'), '3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  for (const bad of [SECRET, '3f2504e0-4f89-41d3-9a0c-0305e82c3301 ' + SECRET, '3f2504e0', '', null, undefined, 7, {}]) {
    assert.equal(cleanConversationId(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
});

// --- The row itself ---------------------------------------------------------

test('a row holds exactly these columns and no others', () => {
  const row = buildUsageRow({
    userId: 'user-1',
    model: 'claude-sonnet-5-5',
    kind: 'reply',
    conversationId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    counts: { input: 1200, output: 340, cacheWrite: 0, cacheRead: 0 },
    complete: true,
  });
  assert.deepEqual(row, {
    user_id: 'user-1',
    model: 'claude-sonnet-5-5',
    kind: 'reply',
    conversation_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    input_tokens: 1200,
    output_tokens: 340,
    cache_write_tokens: 0,
    cache_read_tokens: 0,
    cost_usd: 0.0058,
    complete: true,
  });
});

test('nothing a person wrote, and nothing the AI said, can reach a row', () => {
  // Read a real-looking reply, then build the row the way the server does,
  // with the labels a tampered app might send.
  const reader = createUsageReader();
  reader.push(enc.encode(stream()));
  const seen = reader.result();
  const row = buildUsageRow({
    userId: 'user-1',
    model: seen.model,
    kind: SECRET,
    conversationId: SECRET,
    counts: seen.counts,
    complete: seen.complete,
  });
  const written = JSON.stringify([row, seen]);
  assert.ok(!written.includes(SECRET), 'what the person wrote reached the row');
  assert.ok(!written.includes(REPLY), 'what the AI said reached the row');
  assert.equal(row.kind, null);
  assert.equal(row.conversation_id, null);
});

test('an over-long model name is cut to what the table accepts', () => {
  const row = buildUsageRow({
    userId: 'user-1',
    model: 'm'.repeat(500),
    kind: null,
    conversationId: null,
    counts: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 },
    complete: true,
  });
  assert.equal(row.model.length, 64);
  assert.equal(row.cost_usd, null);
});
