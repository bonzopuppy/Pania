// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
// The time zone is set before any date is made, so these run the same anywhere.
process.env.TZ = 'America/Los_Angeles';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { conversationAsText: asText } = await import('../copyConversation.ts');
const { buildCompanionTranscript } = await import('../companion.ts');
const conversationAsText = (entry) => asText(entry, buildCompanionTranscript);

const voice = { thinker: 'Marcus Aurelius', tradition: 'stoicism', text: 'The obstacle is the way.' };

test('a saved conversation becomes plain text under a line saying when it was', () => {
  const text = conversationAsText({
    created_at: '2026-12-23T04:37:00.000Z',
    conversation_data: {
      messages: [
        { type: 'greeting', text: 'Hello' },
        { type: 'user_input', text: 'I keep putting things off.' },
        { type: 'clarifying_question', acknowledgment: 'That sounds heavy.', text: 'What is waiting?' },
        { type: 'user_response', text: 'A letter to my brother.' },
        { type: 'offered_voice', voice },
      ],
    },
  });
  assert.equal(
    text,
    [
      'Pania conversation, 2026-12-22, 8:37 PM',
      'Person (what they first wrote): I keep putting things off.',
      'Companion: That sounds heavy. What is waiting?',
      'Person: A letter to my brother.',
      '[The companion brought this voice: Marcus Aurelius (stoicism): "The obstacle is the way."]',
    ].join('\n\n')
  );
});

test('a conversation this device cannot open gives nothing to copy', () => {
  assert.equal(
    conversationAsText({
      created_at: '2026-12-23T04:37:00.000Z',
      unreadable: true,
      conversation_data: { messages: [{ type: 'user_input', text: 'x' }] },
    }),
    null
  );
});

test('an entry with no saved conversation gives nothing to copy', () => {
  assert.equal(conversationAsText({ created_at: '2026-12-23T04:37:00.000Z', conversation_data: null }), null);
  assert.equal(conversationAsText({ created_at: '2026-12-23T04:37:00.000Z', conversation_data: { messages: [] } }), null);
  assert.equal(
    conversationAsText({ created_at: '2026-12-23T04:37:00.000Z', conversation_data: { messages: [{ type: 'greeting' }] } }),
    null
  );
});

test('a date that cannot be read is left out, not shown wrong', () => {
  const text = conversationAsText({
    created_at: 'not a date',
    conversation_data: { messages: [{ type: 'user_response', text: 'Hello.' }] },
  });
  assert.equal(text, 'Pania conversation\n\nPerson: Hello.');
});
