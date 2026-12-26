// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EMPTY_NOTE_MARKER,
  MAX_NOTE_LINES,
  NOTE_REVISION_SYSTEM_PROMPT,
  OPENING_SYSTEM_PROMPT,
  buildOpeningMessage,
  noteBasis,
  parseOpening,
  prepareOpening,
  usableOpening,
  applyRevision,
  buildMemoryPromptSection,
  buildNoteRevisionMessage,
  changeMemory,
  deriveVoiceLines,
  describeLookedOver,
  emptyMemory,
  eraseEverything,
  hasAnythingStored,
  parseMemoryContent,
  parseRevisedLines,
  parseRevisedNote,
  pickConversationToCatchUp,
  readMemory,
  removeNoteLine,
  removeVoiceLine,
  reviseNote,
  roughlyAgo,
  setMemoryPaused,
} from '../memoryRules.ts';

// ---------------------------------------------------------------------------
// Stand-ins
// ---------------------------------------------------------------------------

/** Pretend cipher: "locked(<key>):<text>" opens only with that key. */
const lock = (key, text) => `locked(${key}):${text}`;
const unlock = (key, value) => {
  const prefix = `locked(${key}):`;
  if (!value.startsWith(prefix)) throw new Error('wrong key');
  return value.slice(prefix.length);
};

/** An in-memory stand-in for the server table plus this phone's key. */
function fakeServer({ row = null, key = 'key-A', keyState = 'ready', tableMissing = false } = {}) {
  const server = {
    row,
    writes: 0,
    keyState,
    tableMissing,
    deps: {
      keyState: async () => server.keyState,
      fetchRow: async () => {
        if (server.tableMissing) throw new Error('relation "companion_memory" does not exist');
        return server.row ? { ...server.row } : null;
      },
      saveRow: async (fields) => {
        if (server.tableMissing) throw new Error('relation "companion_memory" does not exist');
        server.writes += 1;
        server.row = { ciphertext: null, paused: false, ...server.row, ...fields };
      },
      encrypt: async (text) => lock(key, text),
      decrypt: async (value) => unlock(key, value),
    },
    /** What is stored, decrypted (test-only). */
    stored: () => (server.row?.ciphertext ? parseMemoryContent(unlock(key, server.row.ciphertext)) : null),
  };
  return server;
}

const withLines = (...texts) => ({
  ...emptyMemory(),
  lines: texts.map((text, index) => ({ id: `line-${index + 1}`, text })),
});
const rowHolding = (content, { key = 'key-A', paused = false } = {}) => ({
  ciphertext: lock(key, JSON.stringify(content)),
  paused,
});

let idCounter = 0;
const newId = () => `new-${++idCounter}`;

/** A model that answers with fixed text and records what it was asked. */
function stubModel(answer) {
  const model = {
    calls: [],
    ask: async (system, message) => {
      model.calls.push({ system, message });
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? answer() : answer;
    },
  };
  return model;
}

const CONVERSATION = { transcript: 'Person (what they first wrote): Work has been a lot lately.', savedAt: '2026-12-23T10:00:00.000Z' };

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

test('a person with no row yet: nothing remembered, and remembering is on', async () => {
  const state = await readMemory(fakeServer().deps);
  assert.equal(state.status, 'ready');
  assert.equal(state.paused, false);
  assert.deepEqual(state.content.lines, []);
});

test('what is stored comes back as it was written', async () => {
  const server = fakeServer({ row: rowHolding(withLines('You seem to be carrying a lot at work.')) });
  const state = await readMemory(server.deps);
  assert.equal(state.status, 'ready');
  assert.deepEqual(state.content.lines.map((line) => line.text), ['You seem to be carrying a lot at work.']);
});

test('the table is missing: behaves as nothing remembered, never throws', async () => {
  const server = fakeServer({ tableMissing: true });
  assert.deepEqual(await readMemory(server.deps), { status: 'unavailable' });
  const change = await changeMemory(server.deps, () => withLines('x'));
  assert.equal(change.saved, false);
  const pause = await setMemoryPaused(server.deps, true);
  assert.equal(pause.saved, false);
  const outcome = await reviseNote({ ...server.deps, askModel: stubModel('- A line.').ask, newId }, CONVERSATION);
  assert.equal(outcome, 'skipped');
});

for (const keyState of ['key-missing', 'unverified']) {
  test(`a phone without the key (${keyState}): memory is not read, used or written`, async () => {
    const server = fakeServer({ row: rowHolding(withLines('A line.')), keyState });
    let fetched = false;
    const deps = { ...server.deps, fetchRow: async () => { fetched = true; return server.row; } };
    const model = stubModel('- Something new.');

    assert.deepEqual(await readMemory(deps), { status: 'locked' });
    assert.equal(fetched, false, 'the row is not even fetched');
    assert.equal((await changeMemory(deps, () => withLines('x'))).saved, false);
    assert.equal((await setMemoryPaused(deps, true)).saved, false);
    assert.equal(await reviseNote({ ...deps, askModel: model.ask, newId }, CONVERSATION), 'skipped');
    assert.equal(model.calls.length, 0, 'the model is not asked');
    assert.equal(server.writes, 0);
  });
}

test('memory written under a key this phone does not hold is locked and never written over', async () => {
  const original = rowHolding(withLines('From the other phone.'), { key: 'key-B' });
  const server = fakeServer({ row: original, key: 'key-A' });

  assert.deepEqual(await readMemory(server.deps), { status: 'locked' });
  await changeMemory(server.deps, () => eraseEverything('2026-12-23T00:00:00.000Z'));
  await reviseNote({ ...server.deps, askModel: stubModel('- New.').ask, newId }, CONVERSATION);
  assert.equal(server.writes, 0);
  assert.deepEqual(server.row, original);
});

test('nobody signed in: unavailable', async () => {
  assert.deepEqual(await readMemory(fakeServer({ keyState: 'signed-out' }).deps), { status: 'unavailable' });
});

test('a damaged document reads as empty instead of failing', () => {
  assert.deepEqual(parseMemoryContent('not json'), emptyMemory());
  assert.deepEqual(parseMemoryContent('{"lines":[{"id":1,"text":"x"},{"id":"a","text":"  Kept. "}],"removed":[3,"gone"]}').lines, [
    { id: 'a', text: 'Kept.' },
  ]);
});

// ---------------------------------------------------------------------------
// Encryption
// ---------------------------------------------------------------------------

test('only ciphertext and the paused flag reach the server', async () => {
  const server = fakeServer();
  const seen = [];
  const deps = { ...server.deps, saveRow: async (fields) => { seen.push(fields); await server.deps.saveRow(fields); } };

  await changeMemory(deps, () => withLines('You seem to be carrying worry about your sister.'));
  await setMemoryPaused(deps, true);

  assert.equal(seen.length, 2);
  assert.deepEqual(Object.keys(seen[0]), ['ciphertext']);
  assert.ok(seen[0].ciphertext.startsWith('locked(key-A):'));
  assert.deepEqual(seen[1], { paused: true });
});

// ---------------------------------------------------------------------------
// Pausing
// ---------------------------------------------------------------------------

test('pausing erases nothing, and resuming brings it all back into use', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.', 'Two.')) });
  const before = server.row.ciphertext;

  const paused = await setMemoryPaused(server.deps, true);
  assert.equal(paused.state.paused, true);
  assert.equal(server.row.ciphertext, before);
  assert.deepEqual((await readMemory(server.deps)).content.lines.map((l) => l.text), ['One.', 'Two.']);

  const resumed = await setMemoryPaused(server.deps, false);
  assert.equal(resumed.state.paused, false);
  assert.equal(server.row.ciphertext, before);
});

test('while paused nothing new is added: the model is not even asked', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.'), { paused: true }) });
  const model = stubModel('- One.\n- Two.');
  assert.equal(await reviseNote({ ...server.deps, askModel: model.ask, newId }, CONVERSATION), 'skipped');
  assert.equal(model.calls.length, 0);
  assert.equal(server.writes, 0);
});

test('paused while the model was answering: the revision is dropped', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.')) });
  const model = stubModel(() => {
    server.row = { ...server.row, paused: true };
    return '- One.\n- Two.';
  });
  assert.equal(await reviseNote({ ...server.deps, askModel: model.ask, newId }, CONVERSATION), 'skipped');
  assert.deepEqual(server.stored().lines.map((l) => l.text), ['One.']);
});

test('pausing someone who has no row yet stores the flag and nothing else', async () => {
  const server = fakeServer();
  await setMemoryPaused(server.deps, true);
  assert.deepEqual(server.row, { ciphertext: null, paused: true });
  assert.equal((await readMemory(server.deps)).paused, true);
});

// ---------------------------------------------------------------------------
// Removing a line, erasing everything
// ---------------------------------------------------------------------------

test('removing one line leaves the others and records the removed one', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.', 'Two.', 'Three.')) });
  const { state, saved } = await changeMemory(server.deps, (content) => removeNoteLine(content, 'line-2'));
  assert.equal(saved, true);
  assert.deepEqual(state.content.lines.map((l) => l.text), ['One.', 'Three.']);
  assert.deepEqual(server.stored().removed, ['Two.']);
});

test('removing a line that is not there changes nothing and writes nothing', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.')) });
  const { saved } = await changeMemory(server.deps, (content) => removeNoteLine(content, 'no-such-line'));
  assert.equal(saved, false);
  assert.equal(server.writes, 0);
});

test('erase everything: the note, the removed lines and the voice choices all go; the switch stays', async () => {
  const content = { ...withLines('One.', 'Two.'), removed: ['Gone.'] };
  const server = fakeServer({ row: rowHolding(content, { paused: true }) });
  const now = '2026-12-23T12:00:00.000Z';

  await changeMemory(server.deps, () => eraseEverything(now));

  const stored = server.stored();
  assert.deepEqual(stored.lines, []);
  assert.deepEqual(stored.removed, []);
  assert.equal(stored.erasedAt, now);
  assert.equal(server.row.paused, true, 'erasing does not change on/paused');
  assert.ok(!server.row.ciphertext.includes('One.') && !server.row.ciphertext.includes('Gone.'));

  const entries = [
    { tradition: 'stoicism', thinker: 'Seneca', created_at: '2026-12-01T00:00:00.000Z' },
    { tradition: 'stoicism', thinker: 'Seneca', created_at: '2026-12-02T00:00:00.000Z' },
  ];
  assert.deepEqual(deriveVoiceLines(entries, stored), []);
  assert.equal(hasAnythingStored(stored, []), false);
});

// ---------------------------------------------------------------------------
// The note: reading the model's answer
// ---------------------------------------------------------------------------

test('a well-formed answer becomes note lines', () => {
  assert.deepEqual(
    parseRevisedNote('- You seem to be carrying a lot at work.\n- You\u2019ve wondered whether to move closer to family.\n'),
    ['You seem to be carrying a lot at work.', 'You\u2019ve wondered whether to move closer to family.']
  );
});

test('the empty-note word means an empty note', () => {
  assert.deepEqual(parseRevisedNote(EMPTY_NOTE_MARKER), []);
  assert.deepEqual(parseRevisedNote(`  ${EMPTY_NOTE_MARKER.toLowerCase()}.\n`), []);
});

test('an answer that is not in the agreed form is refused', () => {
  assert.throws(() => parseRevisedNote(''));
  assert.throws(() => parseRevisedNote('Here is the updated note:\n- A line.'));
  assert.throws(() => parseRevisedNote('I cannot help with that.'));
  assert.throws(() => parseRevisedNote('- A line.\nAnd a closing remark.'));
});

test('the note never grows past its limit, repeats are dropped, long lines are left out', () => {
  const many = Array.from({ length: 10 }, (_, i) => `- Line number ${i + 1}.`).join('\n');
  assert.equal(parseRevisedNote(many).length, MAX_NOTE_LINES);
  assert.deepEqual(parseRevisedNote('- Same line.\n- same  line\n- Other.'), ['Same line.', 'Other.']);
  assert.deepEqual(parseRevisedNote(`- Short.\n- ${'long '.repeat(60)}`), ['Short.']);
});

test('the request gives the model the note, the removed lines and the conversation', () => {
  const message = buildNoteRevisionMessage(['Kept line.'], ['Removed line.'], 'Person: hello');
  assert.match(message, /The note as it stands:\n- Kept line\./);
  assert.match(message, /never restore these[^\n]*\n- Removed line\./);
  assert.match(message, /Person: hello/);
  assert.match(buildNoteRevisionMessage([], [], 'x'), /The note as it stands:\n\(none\)/);
});

test('the instructions carry the rules the note must keep', () => {
  for (const rule of [
    new RegExp(`At most ${MAX_NOTE_LINES} lines`),
    /tentatively/i,
    /Never a diagnosis, a label, a verdict/,
    /No health details/,
    /self-harm, suicide, abuse, violence or any crisis/,
    /Only what the person themselves said/,
    /Never restore a removed line/,
    /drop lines that no longer seem current/,
    new RegExp(`write only the word ${EMPTY_NOTE_MARKER}`),
  ]) {
    assert.match(NOTE_REVISION_SYSTEM_PROMPT, rule);
  }
});

// ---------------------------------------------------------------------------
// The note: revising it (stubbed model)
// ---------------------------------------------------------------------------

test('a revision replaces the note; unchanged lines keep their ids; new ones get new ids', async () => {
  const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.', 'An old concern.')) });
  const model = stubModel('- Work has felt heavy.\n- You seem unsure about the move.');

  const outcome = await reviseNote({ ...server.deps, askModel: model.ask, newId }, CONVERSATION);

  assert.equal(outcome, 'revised');
  const stored = server.stored();
  assert.deepEqual(stored.lines.map((l) => l.text), ['Work has felt heavy.', 'You seem unsure about the move.']);
  assert.equal(stored.lines[0].id, 'line-1');
  assert.match(stored.lines[1].id, /^new-/);
  assert.equal(stored.revisedThrough, CONVERSATION.savedAt);
  assert.equal(model.calls[0].system, NOTE_REVISION_SYSTEM_PROMPT);
  assert.match(model.calls[0].message, /- An old concern\./);
});

test('a failed or muddled model answer leaves the note exactly as it was, without throwing', async () => {
  for (const answer of [new Error('network down'), 'Sure! Here is the note.', '']) {
    const server = fakeServer({ row: rowHolding(withLines('One.')) });
    const before = server.row.ciphertext;
    const outcome = await reviseNote({ ...server.deps, askModel: stubModel(answer).ask, newId }, CONVERSATION);
    assert.equal(outcome, 'failed');
    assert.equal(server.row.ciphertext, before);
  }
});

test('a save that fails is reported as failed, not thrown', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.')) });
  const deps = { ...server.deps, saveRow: async () => { throw new Error('offline'); } };
  assert.equal(await reviseNote({ ...deps, askModel: stubModel('- Two.').ask, newId }, CONVERSATION), 'failed');
});

test('an empty conversation is not sent to the model', async () => {
  const server = fakeServer();
  const model = stubModel('- x');
  assert.equal(await reviseNote({ ...server.deps, askModel: model.ask, newId }, { transcript: '  ', savedAt: null }), 'skipped');
  assert.equal(model.calls.length, 0);
});

// ---------------------------------------------------------------------------
// A removed line stays removed
// ---------------------------------------------------------------------------

test('a removed line stays removed: the model is told, and if it restores the line anyway it is dropped', async () => {
  const server = fakeServer({
    row: rowHolding(withLines("You seem to be carrying worry about your father.", 'Work has felt heavy.')),
  });
  await changeMemory(server.deps, (content) => removeNoteLine(content, 'line-1'));

  // The model ignores the instruction and brings the line back, slightly restyled.
  const model = stubModel("- you seem to be carrying worry about your father\n- Work has felt heavy.\n- A new line.");
  const outcome = await reviseNote({ ...server.deps, askModel: model.ask, newId }, CONVERSATION);

  assert.equal(outcome, 'revised');
  assert.match(model.calls[0].message, /never restore these[^\n]*\n- You seem to be carrying worry about your father\./);
  assert.doesNotMatch(model.calls[0].message, /The note as it stands:\n- You seem to be carrying worry/);
  const stored = server.stored();
  assert.deepEqual(stored.lines.map((l) => l.text), ['Work has felt heavy.', 'A new line.']);
  assert.deepEqual(stored.removed, ["You seem to be carrying worry about your father."]);

  // And it stays out on every later revision too.
  await reviseNote(
    { ...server.deps, askModel: stubModel("- You seem to be carrying worry about your father.").ask, newId },
    CONVERSATION
  );
  assert.deepEqual(server.stored().lines, []);
});

test('a line removed while the model was answering does not come back', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.', 'Two.')) });
  const model = stubModel(async () => {
    // The person removes "Two." on the page while the request is in flight.
    await changeMemory(server.deps, (content) => removeNoteLine(content, 'line-2'));
    return '- One.\n- Two.';
  });

  await reviseNote({ ...server.deps, askModel: model.ask, newId }, CONVERSATION);

  assert.deepEqual(server.stored().lines.map((l) => l.text), ['One.']);
  assert.deepEqual(server.stored().removed, ['Two.']);
});

test('erased while the model was answering: the revision is thrown away', async () => {
  const server = fakeServer({ row: rowHolding(withLines('One.')) });
  const model = stubModel(async () => {
    await changeMemory(server.deps, () => eraseEverything('2026-12-23T12:00:00.000Z'));
    return '- One.\n- Two.';
  });

  assert.equal(await reviseNote({ ...server.deps, askModel: model.ask, newId }, CONVERSATION), 'skipped');
  assert.deepEqual(server.stored().lines, []);
});

test('applyRevision keeps the note within its limit', () => {
  const revised = Array.from({ length: 9 }, (_, i) => `Line ${i + 1}.`);
  const next = applyRevision(emptyMemory(), emptyMemory(), revised, null, newId);
  assert.equal(next.lines.length, MAX_NOTE_LINES);
});

// ---------------------------------------------------------------------------
// Catching up after the app was closed
// ---------------------------------------------------------------------------

test('catching up picks the newest saved conversation the note has not taken in', () => {
  const older = { savedAt: '2026-12-20T10:00:00.000Z' };
  const newer = { savedAt: '2026-12-22T10:00:00.000Z' };
  assert.equal(pickConversationToCatchUp([older, newer], null), newer);
  assert.equal(pickConversationToCatchUp([newer, older], '2026-12-21T00:00:00.000Z'), newer);
  assert.equal(pickConversationToCatchUp([older, newer], '2026-12-22T10:00:00.000Z'), null);
  assert.equal(pickConversationToCatchUp([{ savedAt: 'nonsense' }, {}], null), null);
});

test('after erase everything, conversations saved before the erase are not read again', () => {
  const erased = eraseEverything('2026-12-23T12:00:00.000Z');
  assert.equal(pickConversationToCatchUp([{ savedAt: '2026-12-23T11:00:00.000Z' }], erased.revisedThrough), null);
});

// ---------------------------------------------------------------------------
// Traditions and voices that have landed
// ---------------------------------------------------------------------------

const chose = (tradition, thinker, day) => ({ tradition, thinker, created_at: `2026-12-${String(day).padStart(2, '0')}T09:00:00.000Z` });

test('a voice chosen once is not yet worth a line', () => {
  assert.deepEqual(deriveVoiceLines([chose('stoicism', 'Seneca', 1)], emptyMemory()), []);
  assert.deepEqual(deriveVoiceLines([chose('stoicism', 'Seneca', 1), chose('buddhism', 'Dogen', 2)], emptyMemory()), []);
});

test('entries with no chosen voice, or an unknown tradition, do not count', () => {
  const entries = [chose(null, null, 1), chose(null, null, 2), chose('astrology', 'Someone', 3), chose('astrology', 'Someone', 4)];
  assert.deepEqual(deriveVoiceLines(entries, emptyMemory()), []);
});

test('the tradition chosen most often gets a line, with a thinker chosen more than once', () => {
  const entries = [
    chose('stoicism', 'Seneca', 1),
    chose('stoicism', 'Seneca', 2),
    chose('stoicism', 'Marcus Aurelius', 3),
    chose('buddhism', 'Dogen', 4),
    chose('buddhism', 'Thich Nhat Hanh', 5),
    chose('taoism', 'Laozi', 6),
  ];
  assert.deepEqual(deriveVoiceLines(entries, emptyMemory()).map((line) => line.text), [
    "Stoic voices are the ones you've chosen most often, Seneca especially.",
    "You've also chosen Buddhist voices more than once.",
  ]);
});

test('no thinker is named unless one was chosen more than once', () => {
  const entries = [chose('sufism', 'Rumi', 1), chose('sufism', 'Hafiz', 2)];
  assert.deepEqual(deriveVoiceLines(entries, emptyMemory()).map((line) => line.text), [
    "Sufi voices are the ones you've chosen most often.",
  ]);
});

test('two traditions level at the top share one line', () => {
  const entries = [chose('judaism', 'Hillel', 1), chose('judaism', 'Heschel', 2), chose('christianity', 'Julian of Norwich', 3), chose('christianity', 'Merton', 4)];
  const lines = deriveVoiceLines(entries, emptyMemory());
  assert.deepEqual(lines.map((line) => line.text), ["You've chosen Christian and Jewish voices more than once."]);
  assert.deepEqual(lines[0].traditions, ['christianity', 'judaism']);
});

test('a removed voice line stays removed until that tradition is chosen afresh', () => {
  const entries = [chose('stoicism', 'Seneca', 1), chose('stoicism', 'Seneca', 2), chose('buddhism', 'Dogen', 3), chose('buddhism', 'Dogen', 4)];
  const [line] = deriveVoiceLines([...entries, chose('stoicism', 'Epictetus', 5)], emptyMemory());
  assert.deepEqual(line.traditions, ['stoicism']);

  const cleared = removeVoiceLine(emptyMemory(), line.traditions, '2026-12-10T00:00:00.000Z');
  assert.deepEqual(deriveVoiceLines([...entries, chose('stoicism', 'Epictetus', 5)], cleared).map((l) => l.text), [
    "Buddhist voices are the ones you've chosen most often, Dogen especially.",
  ]);

  // One later choice is not enough to bring it back; two are.
  const later = [...entries, chose('stoicism', 'Epictetus', 11)];
  assert.equal(deriveVoiceLines(later, cleared).length, 1);
  const twoLater = [...later, chose('stoicism', 'Epictetus', 12), chose('stoicism', 'Epictetus', 13)];
  assert.equal(deriveVoiceLines(twoLater, cleared)[0].text, "Stoic voices are the ones you've chosen most often, Epictetus especially.");
});

// ---------------------------------------------------------------------------
// Giving memory to the companion
// ---------------------------------------------------------------------------

test('with nothing remembered there is nothing to give, so no mention is shown', () => {
  assert.equal(buildMemoryPromptSection([], []), null);
  assert.equal(buildMemoryPromptSection(['  '], []), null);
});

test('what is given to the companion holds the lines and how to hold them', () => {
  const section = buildMemoryPromptSection(['Work has felt heavy.'], ["Stoic voices are the ones you've chosen most often."]);
  assert.match(section, /- Work has felt heavy\./);
  assert.match(section, /- Stoic voices are the ones you've chosen most often\./);
  for (const rule of [/Hold it lightly/, /Never recite the note/, /Never presume/, /no authority and no special insight/, /What Pania remembers/]) {
    assert.match(section, rule);
  }
});

test('only the part that exists is given', () => {
  const voicesOnly = buildMemoryPromptSection([], ['A voice line.']);
  assert.doesNotMatch(voicesOnly, /seemed to be carrying/);
  assert.match(voicesOnly, /Voices they have chosen before/);
});

// ---------------------------------------------------------------------------
// Build 16: the hidden dates, "last looked over", and the note in every step
// ---------------------------------------------------------------------------

const NOW = '2026-12-24T23:40:00.000Z';

test('a note written before build 16 (no dates, no looked-over record) still reads as it was', () => {
  const old = JSON.stringify({
    v: 1,
    lines: [{ id: 'a', text: 'Work has felt heavy.' }],
    removed: ['A removed line.'],
    voicesCleared: { stoicism: '2026-12-01T00:00:00.000Z' },
    voicesClearedAll: null,
    revisedThrough: '2026-12-23T10:00:00.000Z',
    erasedAt: null,
  });
  const content = parseMemoryContent(old);
  assert.deepEqual(content.lines, [{ id: 'a', text: 'Work has felt heavy.' }]);
  assert.deepEqual(content.removed, ['A removed line.']);
  assert.equal(content.revisedThrough, '2026-12-23T10:00:00.000Z');
  assert.equal(content.lookedOver, null);
  assert.equal(content.v, 1);
});

test('the hidden dates and the looked-over record survive being stored and read back', () => {
  const content = {
    ...emptyMemory(),
    lines: [{ id: 'a', text: 'Work has felt heavy.', firstAt: '2026-11-20T10:00:00.000Z', lastAt: '2026-12-20T10:00:00.000Z' }],
    lookedOver: { at: NOW, outcome: 'added' },
  };
  assert.deepEqual(parseMemoryContent(JSON.stringify(content)), content);
});

test('dates and looked-over records that are not real are dropped, and the line is kept', () => {
  const content = parseMemoryContent(
    JSON.stringify({
      lines: [{ id: 'a', text: 'A line.', firstAt: 'last Tuesday', lastAt: 42 }],
      lookedOver: { at: 'not a time', outcome: 'added' },
    })
  );
  assert.deepEqual(content.lines, [{ id: 'a', text: 'A line.' }]);
  assert.equal(content.lookedOver, null);
  assert.equal(parseMemoryContent(JSON.stringify({ lookedOver: { at: NOW, outcome: 'rewrote it all' } })).lookedOver, null);
});

test('the answer says which lines this conversation touched on', () => {
  assert.deepEqual(parseRevisedLines('+ Work has felt heavy.\n- An older line.'), [
    { text: 'Work has felt heavy.', cameUp: true },
    { text: 'An older line.', cameUp: false },
  ]);
  assert.deepEqual(parseRevisedNote('+ Work has felt heavy.\n- An older line.'), ['Work has felt heavy.', 'An older line.']);
  assert.match(NOTE_REVISION_SYSTEM_PROMPT, /Start a line with "\+ " when this conversation touched on it/);
});

test('a revision dates its lines: new ones from the conversation, kept ones only when they came up again', async () => {
  const before = {
    ...emptyMemory(),
    lines: [
      { id: 'a', text: 'Work has felt heavy.', firstAt: '2026-11-20T10:00:00.000Z', lastAt: '2026-11-20T10:00:00.000Z' },
      { id: 'b', text: 'An older line.', firstAt: '2026-10-01T10:00:00.000Z', lastAt: '2026-10-01T10:00:00.000Z' },
      { id: 'c', text: 'A line from before dates were kept.' },
    ],
  };
  const server = fakeServer({ row: rowHolding(before) });
  const model = stubModel('+ Work has felt heavy.\n- An older line.\n+ A line from before dates were kept.\n+ You seem unsure about the move.');

  const outcome = await reviseNote({ ...server.deps, askModel: model.ask, newId, now: () => NOW }, CONVERSATION);

  assert.equal(outcome, 'revised');
  const [work, older, undated, move] = server.stored().lines;
  // Came up again: first stays, last moves to this conversation.
  assert.deepEqual(work, { id: 'a', text: 'Work has felt heavy.', firstAt: '2026-11-20T10:00:00.000Z', lastAt: CONVERSATION.savedAt });
  // Kept without coming up: untouched.
  assert.deepEqual(older, before.lines[1]);
  // An undated line that comes up again gains only "last"; nothing is invented for "first".
  assert.deepEqual(undated, { id: 'c', text: 'A line from before dates were kept.', lastAt: CONVERSATION.savedAt });
  // New: first and last are this conversation.
  assert.equal(move.firstAt, CONVERSATION.savedAt);
  assert.equal(move.lastAt, CONVERSATION.savedAt);
});

test('a conversation taken in late never moves "last came up" backwards', () => {
  const current = { ...emptyMemory(), lines: [{ id: 'a', text: 'One.', firstAt: '2026-12-01T00:00:00.000Z', lastAt: '2026-12-20T00:00:00.000Z' }] };
  const next = applyRevision(current, current, [{ text: 'One.', cameUp: true }], '2026-12-10T00:00:00.000Z', newId, NOW);
  assert.equal(next.lines[0].lastAt, '2026-12-20T00:00:00.000Z');
});

test('each pass records when the note was last looked over and what it did', async () => {
  const cases = [
    ['- Work has felt heavy.\n- An old concern.', 'nothing'],
    ['- Work has felt heavy.\n- An old concern.\n+ You seem unsure about the move.', 'added'],
    ['+ Work has felt heavier since the move.\n- An old concern.', 'added'], // reworded counts as new wording
    ['- Work has felt heavy.', 'changed'], // only dropped
    [EMPTY_NOTE_MARKER, 'changed'],
  ];
  for (const [answer, outcome] of cases) {
    const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.', 'An old concern.')) });
    await reviseNote({ ...server.deps, askModel: stubModel(answer).ask, newId, now: () => NOW }, CONVERSATION);
    assert.deepEqual(server.stored().lookedOver, { at: NOW, outcome }, answer);
  }
});

test('a pass that fails, or happens while paused, does not count as looking the note over', async () => {
  const failed = fakeServer({ row: rowHolding(withLines('One.')) });
  await reviseNote({ ...failed.deps, askModel: stubModel('Sure! Here is the note.').ask, newId, now: () => NOW }, CONVERSATION);
  assert.equal(failed.stored().lookedOver, null);

  const paused = fakeServer({ row: rowHolding(withLines('One.'), { paused: true }) });
  await reviseNote({ ...paused.deps, askModel: stubModel('- One.').ask, newId, now: () => NOW }, CONVERSATION);
  assert.equal(paused.stored().lookedOver, null);
});

test('a removed line is still never restored, with dates in play, and is not counted as added', async () => {
  const before = removeNoteLine(
    {
      ...emptyMemory(),
      lines: [
        { id: 'a', text: 'Work has felt heavy.', firstAt: '2026-11-20T10:00:00.000Z', lastAt: '2026-11-20T10:00:00.000Z' },
        { id: 'b', text: 'You seem unsure about the move.', firstAt: '2026-11-20T10:00:00.000Z', lastAt: '2026-11-20T10:00:00.000Z' },
      ],
    },
    'b'
  );
  const server = fakeServer({ row: rowHolding(before) });
  const model = stubModel('- Work has felt heavy.\n+ You seem unsure about the move!');

  await reviseNote({ ...server.deps, askModel: model.ask, newId, now: () => NOW }, CONVERSATION);

  const stored = server.stored();
  assert.deepEqual(stored.lines.map((l) => l.text), ['Work has felt heavy.']);
  assert.deepEqual(stored.removed, ['You seem unsure about the move.']);
  assert.deepEqual(stored.lookedOver, { at: NOW, outcome: 'nothing' });
});

test('erasing everything also clears the looked-over record and every date', () => {
  const erased = eraseEverything(NOW);
  assert.equal(erased.lookedOver, null);
  assert.deepEqual(erased.lines, []);
});

test('removing a line leaves the looked-over record as it was', () => {
  const content = { ...withLines('One.', 'Two.'), lookedOver: { at: NOW, outcome: 'added' } };
  assert.deepEqual(removeNoteLine(content, 'line-1').lookedOver, content.lookedOver);
});

test('how long ago is only ever said loosely', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const ago = (days) => roughlyAgo(new Date(now.getTime() - days * 86_400_000).toISOString(), now);
  assert.equal(ago(0.2), 'in the last day or two');
  assert.equal(ago(4), 'a few days ago');
  assert.equal(ago(8), 'about a week ago');
  assert.equal(ago(24), 'a few weeks ago');
  assert.equal(ago(40), 'about a month ago');
  assert.equal(ago(100), 'a few months ago');
  assert.equal(ago(400), 'about a year ago');
  assert.equal(ago(900), 'more than a year ago');
  assert.equal(ago(-3), 'in the last day or two'); // another device's clock running ahead
  assert.equal(roughlyAgo('not a time', now), null);
});

const DATED_NOTE = [
  { text: 'Work has felt heavy.', firstAt: '2026-11-28T12:00:00.000Z', lastAt: '2026-12-20T12:00:00.000Z' },
  { text: "You've been curious about what forgiveness asks of you.", firstAt: '2026-12-20T12:00:00.000Z', lastAt: '2026-12-20T12:00:00.000Z' },
  { text: 'A line from before dates were kept.' },
];
const VOICE_LINES = ["Stoic voices are the ones you've chosen most often."];
const AT = { now: new Date('2026-12-24T12:00:00.000Z') };

test('the replies are given the note with roughly how long ago, never a date', () => {
  const section = buildMemoryPromptSection(DATED_NOTE, VOICE_LINES, { ...AT, use: 'reply' });
  assert.match(section, /- Work has felt heavy\. \(first came up a few weeks ago; came up again a few days ago\)/);
  assert.match(section, /- You've been curious about what forgiveness asks of you\. \(came up a few days ago\)/);
  assert.match(section, /- A line from before dates were kept\.\n/);
  assert.doesNotMatch(section, /2026|T12:00/);
  assert.match(section, /never a date, a count, or more precision/);
  assert.match(section, /lean a little toward a tradition they have chosen before, without keeping to it/);
  assert.match(section, /Stoic voices are the ones you've chosen most often/);
  // With no use given, it is the replies' version, as before build 16.
  assert.equal(buildMemoryPromptSection(DATED_NOTE, VOICE_LINES, AT), section);
});

test('the opening question is given the note lines only, with its own limits', () => {
  const section = buildMemoryPromptSection(DATED_NOTE, VOICE_LINES, { ...AT, use: 'opening' });
  assert.match(section, /- Work has felt heavy\.\n/);
  assert.doesNotMatch(section, /came up|weeks ago|Stoic|Voices they have chosen/);
  for (const rule of [
    /write exactly as you would with no note at all/,
    /Only when today's entry clearly touches a line of the note/,
    /so the person can wave it away/,
    /at most once in the whole opening, inside a question you were going to ask anyway/,
    /never adds a question/,
    /Nothing from the note goes into it/,
    /Never recite the note/,
    /Never point at yourself or at remembering/,
    /Never presume/,
    /no authority and no special insight/,
  ]) {
    assert.match(section, rule);
  }
});

test('the four-voices step is given the note as background and told to stay varied', () => {
  const section = buildMemoryPromptSection(DATED_NOTE, VOICE_LINES, { ...AT, use: 'voices' });
  assert.match(section, /- Work has felt heavy\.\n/);
  // The traditions chosen before are not given to this step at all.
  assert.doesNotMatch(section, /Stoic|Voices they have chosen|came up/);
  assert.match(section, /at least 3-4 different traditions/);
  assert.match(section, /no reason to tilt the set toward any tradition or thinker/);
  assert.match(section, /Never mention the note/);
});

test('with no note lines, the opening and the voices step are given nothing, even when voices have been chosen', () => {
  assert.equal(buildMemoryPromptSection([], VOICE_LINES, { use: 'opening' }), null);
  assert.equal(buildMemoryPromptSection([], VOICE_LINES, { use: 'voices' }), null);
  assert.notEqual(buildMemoryPromptSection([], VOICE_LINES, { use: 'reply' }), null);
  for (const use of ['opening', 'voices', 'reply']) assert.equal(buildMemoryPromptSection([], [], { use }), null);
});

test('the note may keep what a person likes to explore, and nothing about how they use the app', () => {
  assert.match(NOTE_REVISION_SYSTEM_PROMPT, /questions and subjects the person likes to explore/);
  assert.match(NOTE_REVISION_SYSTEM_PROMPT, /every rule below applies to them too/);
  assert.match(NOTE_REVISION_SYSTEM_PROMPT, /Nothing about how the person writes or uses the app/);
  // The examples it is given must not break its own rules.
  assert.doesNotMatch(NOTE_REVISION_SYSTEM_PROMPT.split('Rules:')[0], /you tend to|you are /i);
});

test('the page says when the note was last looked over, on the device clock', () => {
  const time = (date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  const day = (date) => `day ${date.getDate()}`;
  const format = { time, day };
  const now = new Date(2026, 11, 24, 18, 0);
  const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString();

  assert.equal(describeLookedOver(null, now, format), null);
  assert.equal(
    describeLookedOver({ at: at(24, 15, 40), outcome: 'nothing' }, now, format),
    'Last looked over today at 15:40. Nothing new was added.'
  );
  assert.equal(
    describeLookedOver({ at: at(24, 15, 40), outcome: 'added' }, now, format),
    'Last looked over today at 15:40. Something new was added.'
  );
  assert.equal(
    describeLookedOver({ at: at(24, 15, 40), outcome: 'changed' }, now, format),
    'Last looked over today at 15:40. Nothing new was added.'
  );
  assert.equal(
    describeLookedOver({ at: at(23, 23, 5), outcome: 'nothing' }, now, format),
    'Last looked over yesterday at 23:05. Nothing new was added.'
  );
  assert.equal(
    describeLookedOver({ at: at(20, 9, 0), outcome: 'nothing' }, now, format),
    'Last looked over on day 20 at 9:00. Nothing new was added.'
  );
  // With the device's own formatting it still reads as a sentence.
  assert.match(describeLookedOver({ at: at(24, 15, 40), outcome: 'nothing' }, now), /^Last looked over today at .*40.*\. Nothing new was added\.$/);
});

// ---------------------------------------------------------------------------
// The prepared opening (PAN-73)
// ---------------------------------------------------------------------------

const GOOD_OPENING = `QUESTION: Is work still feeling heavy, or is something else here today?
STARTER: More about work...
STARTER: Something happened today...
STARTER: I'm grateful for...
STARTER: Something new is on my mind...`;
const OPENING_NOW = '2026-12-25T18:00:00.000Z';
const preparing = (server, answer, extra = {}) =>
  prepareOpening({ ...server.deps, askModel: stubModel(answer).ask, now: () => OPENING_NOW, ...extra });

test('an opening is written from the note and stored inside the same encrypted document', async () => {
  const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.')) });
  assert.equal(await preparing(server, GOOD_OPENING), 'prepared');
  const stored = server.stored();
  assert.equal(stored.opening.question, 'Is work still feeling heavy, or is something else here today?');
  assert.equal(stored.opening.starters.length, 4);
  assert.deepEqual(stored.lines.map((line) => line.text), ['Work has felt heavy.']);
  assert.deepEqual(usableOpening(stored, new Date(OPENING_NOW)), {
    question: stored.opening.question,
    starters: stored.opening.starters,
  });
});

test('no opening is written for a new person, when paused, or on a phone without the key', async () => {
  for (const server of [
    fakeServer(),
    fakeServer({ row: rowHolding(emptyMemory()) }),
    fakeServer({ row: rowHolding(withLines('Work has felt heavy.'), { paused: true }) }),
    fakeServer({ row: rowHolding(withLines('Work has felt heavy.')), keyState: 'key-missing' }),
    fakeServer({ row: rowHolding(withLines('Work has felt heavy.'), { key: 'key-B' }) }),
  ]) {
    const model = stubModel(GOOD_OPENING);
    assert.equal(await prepareOpening({ ...server.deps, askModel: model.ask }), 'skipped');
    assert.equal(model.calls.length, 0);
    assert.equal(server.writes, 0);
  }
});

test('an opening stops being used once the note changes, a line is removed, everything is erased, or it is old', async () => {
  const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.', 'You have wondered about rest.')) });
  await preparing(server, GOOD_OPENING);
  const stored = server.stored();
  const now = new Date(OPENING_NOW);
  assert.ok(usableOpening(stored, now));

  assert.equal(removeNoteLine(stored, 'line-1').opening, null);
  assert.equal(usableOpening(eraseEverything(OPENING_NOW), now), null);
  const revised = applyRevision(stored, stored, ['Work has felt heavy.', 'Something new.'], OPENING_NOW, () => 'new-id');
  assert.equal(usableOpening(revised, now), null);
  const unchanged = applyRevision(stored, stored, ['You have wondered about rest.', 'Work has felt heavy.'], OPENING_NOW, () => 'new-id');
  assert.ok(usableOpening(unchanged, now), 'the same note in another order still counts');
  assert.equal(usableOpening(stored, new Date('2027-02-01T00:00:00.000Z')), null);
});

test('a muddled, overlong or self-pointing answer leaves the fixed greeting in place', async () => {
  const bad = [
    'Here you go!',
    GOOD_OPENING.replace('STARTER: I\'m grateful for...\n', ''),
    GOOD_OPENING.replace('or is something else here today?', 'or not.'),
    GOOD_OPENING.replace('Is work still feeling heavy', 'I remember you told me work felt heavy; is it still'),
    GOOD_OPENING.replace('More about work...', 'More about work'),
    GOOD_OPENING.replace('More about work...', 'I want to say a great deal more about work...'),
    GOOD_OPENING.replace('More about work...', 'Something happened today...'),
    `QUESTION: ${'Is this long '.repeat(10)}?\n${GOOD_OPENING.split('\n').slice(1).join('\n')}`,
  ];
  for (const answer of bad) {
    assert.throws(() => parseOpening(answer), `should refuse: ${answer.slice(0, 40)}`);
    const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.')) });
    assert.equal(await preparing(server, answer), 'failed');
    assert.equal(server.stored().opening, null);
  }
  assert.equal(parseOpening('NOTHING'), null);
  assert.deepEqual(parseOpening(GOOD_OPENING.replace('More about work...', '"More about work\u2026"')).starters[0], 'More about work...');
});

test('an opening is dropped if the person pauses, erases or changes the note while it is being written', async () => {
  const meanwhile = [
    (server) => { server.row = { ...server.row, paused: true }; },
    (server) => { server.row = rowHolding(eraseEverything(OPENING_NOW)); },
    (server) => { server.row = rowHolding(withLines('Something else entirely.')); },
  ];
  for (const happen of meanwhile) {
    const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.')) });
    const askModel = async () => {
      happen(server);
      return GOOD_OPENING;
    };
    assert.equal(await prepareOpening({ ...server.deps, askModel, now: () => OPENING_NOW }), 'skipped');
    assert.equal(server.writes, 0);
  }
});

test('with onlyIfMissing, a usable opening is kept; otherwise a new one is asked for and told the last question', async () => {
  const server = fakeServer({ row: rowHolding(withLines('Work has felt heavy.')) });
  await preparing(server, GOOD_OPENING);
  const model = stubModel(GOOD_OPENING.replace('Is work still feeling heavy', 'Has work eased at all'));
  assert.equal(await prepareOpening({ ...server.deps, askModel: model.ask, now: () => OPENING_NOW }, { onlyIfMissing: true }), 'skipped');
  assert.equal(model.calls.length, 0);
  assert.equal(await prepareOpening({ ...server.deps, askModel: model.ask, now: () => OPENING_NOW }), 'prepared');
  assert.match(model.calls[0].message, /write a different one\): "Is work still feeling heavy/);
  assert.match(server.stored().opening.question, /^Has work eased/);
});

test('the opening is asked for as an invitation: one thing at most, a door left open, no claim to know the person', () => {
  for (const phrase of [
    'a counselor, never a guru',
    'ONE thing from the note',
    'leave the door open to anything else',
    'Never claim to know them',
    'no mention of a note or of memory',
    'At least two stay open to anything at all',
    'never a feeling the person has not stated',
    'Write nothing that depends on the day',
  ]) {
    assert.ok(OPENING_SYSTEM_PROMPT.includes(phrase), phrase);
  }
  const message = buildOpeningMessage(
    [{ id: 'a', text: 'Work has felt heavy.', lastAt: '2026-12-20T00:00:00.000Z' }, { id: 'b', text: 'You have wondered about rest.' }],
    null,
    new Date(OPENING_NOW)
  );
  assert.match(message, /- Work has felt heavy\. \(last came up a few days ago\)/);
  assert.match(message, /- You have wondered about rest\.\n/);
  assert.doesNotMatch(message, /2026/);
  assert.equal(noteBasis([{ text: 'Work has felt heavy.' }]), noteBasis([{ text: ' work has felt HEAVY ' }]));
});

test('a note saved before this build, with no opening, is read as it is', () => {
  const old = { ...withLines('Work has felt heavy.') };
  delete old.opening;
  const read = parseMemoryContent(JSON.stringify(old));
  assert.equal(read.opening, null);
  assert.equal(read.lines.length, 1);
  assert.equal(parseMemoryContent(JSON.stringify({ ...old, opening: { question: 'Hm?', starters: ['a...'] } })).opening, null);
});
