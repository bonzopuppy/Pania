// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
//
// The AI cannot be run here, so these tests read the instructions it is given:
// that each step carries the rules decided for build 16, and that a step with
// nothing remembered gets exactly the instructions it had before.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VOICE_MARKER, buildCompanionTranscript, voicesIntroFrom } from '../companion.ts';
import { buildMemoryPromptSection } from '../memoryRules.ts';
import {
  CLARIFY_SYSTEM_PROMPT,
  COMPANION_SYSTEM_PROMPT,
  FALLBACK_VOICES_INTRO,
  WISDOM_SYSTEM_PROMPT,
  withMemory,
} from '../prompts.ts';

test('with nothing remembered, every step gets its instructions unchanged', () => {
  for (const prompt of [CLARIFY_SYSTEM_PROMPT, WISDOM_SYSTEM_PROMPT, COMPANION_SYSTEM_PROMPT]) {
    assert.equal(withMemory(prompt, null), prompt);
    assert.equal(withMemory(prompt, undefined), prompt);
    assert.equal(withMemory(prompt, ''), prompt);
  }
});

test('with something remembered, it is added after the step\'s own instructions', () => {
  const memory = buildMemoryPromptSection(['Work has felt heavy.'], [], { use: 'opening' });
  const prompt = withMemory(CLARIFY_SYSTEM_PROMPT, memory);
  assert.ok(prompt.startsWith(CLARIFY_SYSTEM_PROMPT));
  assert.ok(prompt.endsWith(memory));
});

test('the opening asks one question at a time, decides when it is ready, and says nothing about memory by itself', () => {
  assert.match(CLARIFY_SYSTEM_PROMPT, /ONE gentle question/);
  assert.match(CLARIFY_SYSTEM_PROMPT, /\{"ready": false, "acknowledgment": "\.\.\.", "question": "\.\.\."\}/);
  assert.match(CLARIFY_SYSTEM_PROMPT, /\{"ready": true, "leadIn": "\.\.\."\}/);
  assert.doesNotMatch(CLARIFY_SYSTEM_PROMPT, /remember|note|earlier conversations/i);
});

test('the opening holds to what David ruled for fluid guidance (PAN-74)', () => {
  for (const rule of [
    // asking for guidance brings the voices, with no further question
    /They ask for guidance, wisdom, voices, or what the traditions say\. Then you are always ready/,
    /Never answer a request for guidance with another question/,
    // a short answer is not pressed
    /A short answer is a complete answer\. Do not press/,
    // a clear first entry needs no question
    /A full, clear first entry can be enough with no question at all/,
    /Never ask a question to be thorough, and never ask the same thing twice/,
    // the lead-in: what was heard, as a guess, then the traditions
    /as a guess they are free to correct/,
    /Do not interpret, and do not connect things they have not connected/,
    /No advice, no question, no named tradition or thinker, and no promise that the voices will help/,
    // humble, counselor not guru
    /no special insight into them and no authority/,
  ]) {
    assert.match(CLARIFY_SYSTEM_PROMPT, rule);
  }
});

test('the opening is told how many questions it has asked, and that three is the most', async () => {
  const { MAX_OPENING_QUESTIONS, buildClarifyMessage, formatExchange, openingExchange } = await import('../prompts.ts');
  assert.equal(MAX_OPENING_QUESTIONS, 3);

  const messages = [
    { type: 'greeting', text: 'Hi, Sam' },
    { type: 'user_input', text: 'Long day.' },
    { type: 'clarifying_question', acknowledgment: 'That sounds tiring.', text: 'What made it long?' },
    { type: 'user_response', text: 'My father is ill.' },
  ];
  const exchange = openingExchange(messages);
  assert.deepEqual(exchange, [
    { from: 'companion', text: 'That sounds tiring. What made it long?' },
    { from: 'person', text: 'My father is ill.' },
  ]);
  assert.equal(formatExchange(exchange), 'Companion: That sounds tiring. What made it long?\nPerson: My father is ill.');

  const second = buildClarifyMessage('Long day.', null, exchange);
  assert.match(second, /Since then:\nCompanion: That sounds tiring\. What made it long\?\nPerson: My father is ill\./);
  assert.match(second, /Questions you have asked so far: 1 of 3\.$/);

  const three = [1, 2, 3].flatMap((n) => [
    { from: 'companion', text: `Question ${n}?` },
    { from: 'person', text: `Answer ${n}.` },
  ]);
  assert.match(buildClarifyMessage('Long day.', null, three), /3 of 3\. You may not ask another\. Be ready now\.$/);

  // Nothing after the voices counts as part of the opening.
  const later = openingExchange([...messages, { type: 'voice_cards' }, { type: 'user_response', text: 'Later words.' }]);
  assert.equal(later.length, 2);
});

test('the opening step\'s reply is read as a question or as ready with a lead-in', async () => {
  const { parseOpeningStep } = await import('../prompts.ts');
  assert.deepEqual(parseOpeningStep({ ready: false, acknowledgment: ' That is a lot. ', question: 'What weighs most?' }), {
    kind: 'question',
    acknowledgment: 'That is a lot.',
    question: 'What weighs most?',
  });
  // An older-style reply with no "ready" is still a question.
  assert.equal(parseOpeningStep({ acknowledgment: 'Yes.', question: 'What now?' }).kind, 'question');
  assert.deepEqual(parseOpeningStep({ ready: true, leadIn: 'It sounds like your father\'s illness is\n heavy. Here is what some traditions say.' }), {
    kind: 'ready',
    leadIn: "It sounds like your father's illness is heavy. Here is what some traditions say.",
  });
  // Ready with nothing usable to show: the voices step's own sentence is used.
  assert.deepEqual(parseOpeningStep({ ready: true }), { kind: 'ready', leadIn: null });
  assert.deepEqual(parseOpeningStep({ ready: true, leadIn: 'x'.repeat(481) }), { kind: 'ready', leadIn: null });
  // Neither: the step failed, and the person sees the "couldn't respond" note.
  assert.throws(() => parseOpeningStep({ ready: false }));
  assert.throws(() => parseOpeningStep(null));
});

test('the voices step is given the whole exchange, or just the entry when nothing was asked', async () => {
  const { buildWisdomMessage } = await import('../prompts.ts');
  const none = buildWisdomMessage('Long day.', '');
  assert.doesNotMatch(none, /What was said after that/);
  assert.match(none, /^The user initially shared: "Long day\."/);
  const some = buildWisdomMessage('Long day.', 'Companion: What made it long?\nPerson: My father is ill.', undefined, ['Rumi']);
  assert.match(some, /What was said after that:\nCompanion: What made it long\?\nPerson: My father is ill\./);
  assert.match(some, /Do NOT include passages from these thinkers who were already shown: Rumi/);
  assert.match(some, /surface 4 NEW passages/);
});

test('the four-voices step stays varied and now also writes the lead-in sentence', () => {
  assert.match(WISDOM_SYSTEM_PROMPT, /Always include passages from at least 3-4 DIFFERENT traditions/);
  assert.match(WISDOM_SYSTEM_PROMPT, /"intro": /);
  for (const rule of [
    /responds to what the person has just said/,
    /One sentence, under 25 words/,
    /No advice, no interpretation, no question/,
    /Don't name any tradition or thinker in it/,
  ]) {
    assert.match(WISDOM_SYSTEM_PROMPT, rule);
  }
  assert.doesNotMatch(WISDOM_SYSTEM_PROMPT, /remember|earlier conversations|chosen before/i);
});

test('the lead-in sentence is used when it is usable, and the fixed line otherwise', () => {
  assert.equal(voicesIntroFrom('  That sounds like a long week\n to carry alone.  '), 'That sounds like a long week to carry alone.');
  for (const unusable of [undefined, null, '', '   ', 42, { text: 'x' }, 'word '.repeat(60)]) {
    assert.equal(voicesIntroFrom(unusable), null);
    assert.equal(voicesIntroFrom(unusable) ?? FALLBACK_VOICES_INTRO, 'Here are some voices that might speak to your situation:');
  }
});

test('the companion reads its own lead-in sentence back, but not the fixed line', () => {
  const messages = (intro) => [
    { type: 'user_input', text: 'Work has been a lot.' },
    { type: 'voices_intro', text: intro },
    { type: 'user_response', text: 'None of these fit.' },
  ];
  assert.match(buildCompanionTranscript(messages('That is a lot to hold this week.')), /Companion: That is a lot to hold this week\./);
  assert.doesNotMatch(buildCompanionTranscript(messages(FALLBACK_VOICES_INTRO)), /might speak to your situation/);
});

test('the companion brings a saying when one fits, names it as the tradition\'s, and still brings one at a time', () => {
  assert.ok(COMPANION_SYSTEM_PROMPT.includes(VOICE_MARKER));
  for (const rule of [
    /whenever a particular saying genuinely fits/,
    /a voice is never there to fill out a reply/,
    /lean a little toward a tradition the person has responded to, here or before, without keeping to it/,
    /A saying is always the tradition's, never yours/,
    /never pass its wisdom off as your own thought/,
    /bring exactly one, from a thinker who has not been shown/,
    /If you are not sure of a quote's wording or source, don't bring one/,
  ]) {
    assert.match(COMPANION_SYSTEM_PROMPT, rule);
  }
  assert.doesNotMatch(COMPANION_SYSTEM_PROMPT, /Bring a voice only when/);
});

test('deeper means closer: lighter for a short answer, closer for a long one, never more', () => {
  for (const rule of [
    /Going deeper here means staying closer to the person's own words/,
    /never means more questions, a longer reply, a longer conversation/,
    /A short answer gets a lighter touch/,
    /stays with the exact thing they said, in their words/,
    /Never interpret/,
    /still at most one question in a reply/,
  ]) {
    assert.match(COMPANION_SYSTEM_PROMPT, rule);
  }
});

test('the rules that were not to move have not moved', () => {
  assert.match(COMPANION_SYSTEM_PROMPT, /Ask at most one question, and only when a question would really help/);
  assert.match(COMPANION_SYSTEM_PROMPT, /Once you have replied about four times, or sooner if they seem to have arrived somewhere, stop ending on a question/);
  assert.match(COMPANION_SYSTEM_PROMPT, /A counselor, never a guru/);
  assert.match(COMPANION_SYSTEM_PROMPT, /this is more than a journaling companion can hold/);
});

test('a greeting written from memory is read back to the opening step and the companion; the fixed one is not', async () => {
  const { buildClarifyMessage } = await import('../prompts.ts');
  const plain = 'The user shared: "Long day."\n\nQuestions you have asked so far: 0 of 3.';
  assert.equal(buildClarifyMessage('Long day.'), plain);
  assert.equal(buildClarifyMessage('Long day.', '  '), plain);
  const told = buildClarifyMessage('Yes, still.', 'Is work still feeling heavy, or is something else here today?');
  assert.match(told, /^Today's greeting, shown before they wrote anything, asked: "Is work still feeling heavy/);
  assert.match(told, /The user shared: "Yes, still\."\n\nQuestions you have asked so far: 0 of 3\.$/);

  const fixed = buildCompanionTranscript([{ type: 'greeting', text: 'Hi, Sam' }, { type: 'user_input', text: 'Long day.' }]);
  assert.doesNotMatch(fixed, /greeting/);
  const personal = buildCompanionTranscript([
    { type: 'greeting', text: 'Hi, Sam', question: 'Is work still feeling heavy, or is something else here today?' },
    { type: 'user_input', text: 'Yes, still.' },
  ]);
  assert.match(personal, /^Companion \(greeting, before the person had written anything\): Is work still feeling heavy/);
  assert.doesNotMatch(personal, /Hi, Sam/);

  const section = buildMemoryPromptSection(['Work has felt heavy.'], [], { use: 'opening' });
  assert.match(section, /today's greeting already wondered about something from the note, that was the one time/);
});
