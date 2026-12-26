/**
 * What Pania remembers: the rules.
 *
 * This file is pure logic. It imports nothing from React Native, Expo or
 * Supabase, so it can be tested with plain Node (see services/__tests__).
 * The real database, the cipher and the model are passed in by
 * services/memory.ts.
 *
 * What is remembered (decided 2026-12-23):
 *  - a short note, in plain tentative sentences, of what the person is
 *    carrying. It is rewritten as it grows and never becomes a running list.
 *  - which traditions and voices have landed. These are not stored: they are
 *    worked out from the voices the person chose in their saved entries.
 *
 * Added for build 16 (decided 2026-12-24), all inside the same encrypted
 * document, with no change to the database:
 *  - the note may also keep the questions and subjects a person likes to
 *    explore, under every rule that already applies to it;
 *  - each line carries, unseen, when it first and last came up, so the
 *    companion can say roughly how long ago ("a few weeks ago"). These dates
 *    are never shown on the page;
 *  - when the note was last looked over, and whether that changed anything.
 *    The page shows this as one small line.
 * Notes written before this have none of these. They are read as they are.
 *
 * Added 2026-12-25 (PAN-73, decided by David), again inside the same
 * encrypted document with no change to the database:
 *  - a prepared opening: one question and four sentence starters written from
 *    the note after a conversation, so the next time the app is opened the
 *    greeting can pick up what the person has been carrying. It is used only
 *    while it still matches the note, and never when remembering is paused.
 *
 * The rules it enforces:
 *  1. Everything personal is encrypted on the device before it is stored.
 *     The server holds ciphertext plus an on/paused flag and timestamps.
 *  2. A phone without the journal key neither reads, uses nor writes memory.
 *  3. Memory that this phone cannot open is never written over.
 *  4. Paused means paused: nothing new is added and nothing is used, and
 *     nothing is erased.
 *  5. A line the person removed does not come back. The removed lines are
 *     kept (encrypted, with the rest) so the model can be told not to restore
 *     them, and anything it restores anyway is dropped before saving.
 *  6. If the memory table is missing or cannot be reached, the app behaves as
 *     if nothing were remembered. No error reaches the person.
 */

// ---------------------------------------------------------------------------
// What is stored (as one encrypted JSON document per person)
// ---------------------------------------------------------------------------

export type MemoryLine = {
  id: string;
  text: string;
  /** When this line first came up (ISO time). Never shown. Absent on lines written before build 16. */
  firstAt?: string;
  /** When it last came up in a conversation (ISO time). Never shown. */
  lastAt?: string;
};

/**
 * The last time the note was looked over after a conversation.
 * `outcome`: 'added' when a line with new wording was written, 'changed' when
 * lines were only dropped or merged away, 'nothing' when the note was left
 * exactly as it was.
 */
export type LookedOver = { at: string; outcome: 'nothing' | 'added' | 'changed' };

export type MemoryContent = {
  v: 1;
  /** The note: what the person seems to be carrying. At most MAX_NOTE_LINES. */
  lines: MemoryLine[];
  /** Note lines the person removed, newest last. Never shown; never restored. */
  removed: string[];
  /**
   * Per tradition: voices chosen at or before this moment no longer count
   * toward "voices that have landed" (the person removed that line).
   */
  voicesCleared: Record<string, string>;
  /** As above, for every tradition at once ("Erase everything"). */
  voicesClearedAll: string | null;
  /** The newest saved conversation the note has taken in (its savedAt). */
  revisedThrough: string | null;
  /** When "Erase everything" was last used. A revision begun before it is discarded. */
  erasedAt: string | null;
  /** When the note was last looked over and what that did. Null until it first happens, and after an erase. */
  lookedOver: LookedOver | null;
  /** The opening prepared for the next time the app is opened, or null. See "The prepared opening". */
  opening: PreparedOpening | null;
};

/**
 * What the greeting screen shows in place of its fixed words, written from the
 * note. `basis` is the note it was written from (see noteBasis): once the note
 * differs, the opening is no longer used.
 */
export type PreparedOpening = { question: string; starters: string[]; madeAt: string; basis: string };

export const MAX_NOTE_LINES = 6;
export const MAX_LINE_LENGTH = 160;
const MAX_REMOVED_KEPT = 40;
/** The greeting screen shows four sentence starters. */
export const OPENING_STARTER_COUNT = 4;

export function emptyMemory(): MemoryContent {
  return { v: 1, lines: [], removed: [], voicesCleared: {}, voicesClearedAll: null, revisedThrough: null, erasedAt: null, lookedOver: null, opening: null };
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isTime = (value: unknown): value is string => isString(value) && !Number.isNaN(Date.parse(value));

/** Reads the decrypted document. Anything missing or malformed becomes empty, never an error. */
export function parseMemoryContent(json: string): MemoryContent {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return emptyMemory();
  }
  if (!raw || typeof raw !== 'object') return emptyMemory();
  const data = raw as Record<string, unknown>;

  const lines: MemoryLine[] = [];
  if (Array.isArray(data.lines)) {
    for (const item of data.lines) {
      const id = (item as MemoryLine | null)?.id;
      const text = (item as MemoryLine | null)?.text;
      if (!isString(id) || !isString(text) || !text.trim()) continue;
      const line: MemoryLine = { id, text: text.trim() };
      // The hidden dates are kept only when they are real times. A line
      // without them (written before build 16) is simply undated.
      const firstAt = (item as MemoryLine).firstAt;
      const lastAt = (item as MemoryLine).lastAt;
      if (isTime(firstAt)) line.firstAt = firstAt;
      if (isTime(lastAt)) line.lastAt = lastAt;
      lines.push(line);
    }
  }

  let lookedOver: LookedOver | null = null;
  if (data.lookedOver && typeof data.lookedOver === 'object') {
    const { at, outcome } = data.lookedOver as Record<string, unknown>;
    if (isTime(at) && (outcome === 'nothing' || outcome === 'added' || outcome === 'changed')) {
      lookedOver = { at, outcome };
    }
  }

  const voicesCleared: Record<string, string> = {};
  if (data.voicesCleared && typeof data.voicesCleared === 'object') {
    for (const [tradition, at] of Object.entries(data.voicesCleared as Record<string, unknown>)) {
      if (isString(at)) voicesCleared[tradition] = at;
    }
  }

  let opening: PreparedOpening | null = null;
  if (data.opening && typeof data.opening === 'object') {
    const { question, starters, madeAt, basis } = data.opening as Record<string, unknown>;
    if (
      isString(question) && question.trim() && isTime(madeAt) && isString(basis) &&
      Array.isArray(starters) && starters.length === OPENING_STARTER_COUNT && starters.every((s) => isString(s) && s.trim())
    ) {
      opening = { question: question.trim(), starters: (starters as string[]).map((s) => s.trim()), madeAt, basis };
    }
  }

  return {
    v: 1,
    lines: lines.slice(0, MAX_NOTE_LINES),
    removed: Array.isArray(data.removed) ? data.removed.filter(isString).slice(-MAX_REMOVED_KEPT) : [],
    voicesCleared,
    voicesClearedAll: isString(data.voicesClearedAll) ? data.voicesClearedAll : null,
    revisedThrough: isString(data.revisedThrough) ? data.revisedThrough : null,
    erasedAt: isString(data.erasedAt) ? data.erasedAt : null,
    lookedOver,
    opening,
  };
}

/** Two lines are "the same line" when they match after ignoring case, spacing and punctuation. */
export function normaliseLine(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// What the person can do on the page
// ---------------------------------------------------------------------------

/** Removes one line of the note and records it so it is not restored. */
export function removeNoteLine(content: MemoryContent, lineId: string): MemoryContent {
  const line = content.lines.find((candidate) => candidate.id === lineId);
  if (!line) return content;
  return {
    ...content,
    lines: content.lines.filter((candidate) => candidate.id !== lineId),
    removed: [...content.removed, line.text].slice(-MAX_REMOVED_KEPT),
    // The prepared opening may have been written about this very line.
    opening: null,
  };
}

/**
 * Removes a "voices that have landed" line. Nothing about voices is stored, so
 * removing the line means: stop counting the choices made up to now for the
 * traditions it mentions. Later choices count afresh.
 */
export function removeVoiceLine(content: MemoryContent, traditions: string[], nowIso: string): MemoryContent {
  const voicesCleared = { ...content.voicesCleared };
  for (const tradition of traditions) voicesCleared[tradition] = nowIso;
  return { ...content, voicesCleared };
}

/**
 * "Erase everything": the note, the record of removed lines, and every voice
 * choice made up to now. Only the time of the erase is left, which says
 * nothing about the person. The on/paused setting is not touched.
 */
export function eraseEverything(nowIso: string): MemoryContent {
  // revisedThrough moves to now so that conversations saved before the erase
  // are not read again afterwards and put back.
  return { ...emptyMemory(), voicesClearedAll: nowIso, erasedAt: nowIso, revisedThrough: nowIso };
}

/** True when there is anything at all for "Erase everything" to erase. */
export function hasAnythingStored(content: MemoryContent, voiceLines: VoiceLine[]): boolean {
  return content.lines.length > 0 || content.removed.length > 0 || voiceLines.length > 0;
}

// ---------------------------------------------------------------------------
// Traditions and voices that have landed
// ---------------------------------------------------------------------------

/** The parts of a saved entry this needs. These fields are stored readable. */
export type ChosenVoice = { tradition: string | null; thinker: string | null; created_at: string };

export type VoiceLine = {
  id: string;
  text: string;
  /** The traditions the line speaks about; removing the line clears these. */
  traditions: string[];
};

const TRADITION_VOICES: Record<string, string> = {
  stoicism: 'Stoic',
  christianity: 'Christian',
  buddhism: 'Buddhist',
  sufism: 'Sufi',
  taoism: 'Taoist',
  judaism: 'Jewish',
};

/** How many times a voice must be chosen before it is worth a line. */
const LANDED_MINIMUM = 2;

/**
 * "Landed" means one thing only: the person chose that voice. An entry counts
 * once, for the voice it ends up with (its `tradition` and `thinker`, which
 * are set when the person picks a card and saved with the entry). Voices that
 * were shown and passed over, and voices the companion brought unasked, do
 * not count. A tradition is mentioned only once it has been chosen at least
 * twice, and at most two lines are made.
 */
export function deriveVoiceLines(entries: ChosenVoice[], content: MemoryContent): VoiceLine[] {
  const counts = new Map<string, { total: number; thinkers: Map<string, number> }>();

  for (const entry of entries) {
    const tradition = entry.tradition?.trim().toLowerCase();
    if (!tradition || !(tradition in TRADITION_VOICES)) continue;
    const clearedAt = [content.voicesClearedAll, content.voicesCleared[tradition]]
      .filter(isString)
      .sort()
      .pop();
    if (clearedAt && !(Date.parse(entry.created_at) > Date.parse(clearedAt))) continue;

    const tally = counts.get(tradition) ?? { total: 0, thinkers: new Map<string, number>() };
    tally.total += 1;
    const thinker = entry.thinker?.trim();
    if (thinker) tally.thinkers.set(thinker, (tally.thinkers.get(thinker) ?? 0) + 1);
    counts.set(tradition, tally);
  }

  const ranked = [...counts.entries()]
    .filter(([, tally]) => tally.total >= LANDED_MINIMUM)
    .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]));
  if (ranked.length === 0) return [];

  const [first, second] = ranked;
  const name = (tradition: string) => TRADITION_VOICES[tradition];

  if (second && second[1].total === first[1].total) {
    return [
      {
        id: `voices:${first[0]}+${second[0]}`,
        text: `You've chosen ${name(first[0])} and ${name(second[0])} voices more than once.`,
        traditions: [first[0], second[0]],
      },
    ];
  }

  const favourite = [...first[1].thinkers.entries()]
    .filter(([, count]) => count >= LANDED_MINIMUM)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const lines: VoiceLine[] = [
    {
      id: `voices:${first[0]}`,
      text: `${name(first[0])} voices are the ones you've chosen most often${favourite ? `, ${favourite[0]} especially` : ''}.`,
      traditions: [first[0]],
    },
  ];
  if (second) {
    lines.push({
      id: `voices:${second[0]}`,
      text: `You've also chosen ${name(second[0])} voices more than once.`,
      traditions: [second[0]],
    });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Giving memory to the companion
// ---------------------------------------------------------------------------

/**
 * Roughly how long ago, in the loose words a person would use. Deliberately
 * vague: the companion is never given a date or a count to quote.
 */
export function roughlyAgo(iso: string, now: Date): string | null {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  const days = Math.max(0, (now.getTime() - then) / 86_400_000);
  if (days < 2) return 'in the last day or two';
  if (days < 7) return 'a few days ago';
  if (days < 11) return 'about a week ago';
  if (days < 18) return 'a couple of weeks ago';
  if (days < 35) return 'a few weeks ago';
  if (days < 50) return 'about a month ago';
  if (days < 75) return 'a couple of months ago';
  if (days < 150) return 'a few months ago';
  if (days < 330) return 'several months ago';
  if (days < 550) return 'about a year ago';
  return 'more than a year ago';
}

/** Where in a conversation the note is being given. Each gets its own instructions. */
export type MemoryUse = 'opening' | 'voices' | 'reply';

/** A note line as given to the AI: its words, and when it came up if that is known. */
export type NoteLineForPrompt = string | { text: string; firstAt?: string; lastAt?: string };

const MEMORY_PREAMBLE = [
  'What you remember from earlier conversations:',
  'The lines below are a short note kept from this person\'s earlier conversations with you. The person can read this note in the app, remove any line of it, and pause it. It is written in the second person because they read it; "you" in it means them.',
];

const NOTE_HEADING = 'What they have seemed to be carrying, or have liked to explore:';

/**
 * The part of the AI's instructions that carries what is remembered.
 * Returns null when there is nothing to give, so the caller can tell whether
 * memory was actually used.
 *
 * `use` says which step of the conversation it is for (default: the
 * companion's replies):
 *  - 'opening': the questions before the voices, and the lead-in. Note lines only.
 *  - 'voices': choosing the four voices. Note lines only, as background; the
 *    traditions chosen before are left out on purpose so the set stays varied.
 *  - 'reply': the companion's own replies. Note lines with roughly how long
 *    ago each came up, and the traditions chosen before.
 */
export function buildMemoryPromptSection(
  noteLines: NoteLineForPrompt[],
  voiceLines: string[],
  options: { use?: MemoryUse; now?: Date } = {}
): string | null {
  const use = options.use ?? 'reply';
  const now = options.now ?? new Date();
  const note = noteLines
    .map((line) => (typeof line === 'string' ? { text: line } : line))
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => line.text);
  const voices = use === 'reply' ? voiceLines.map((line) => line.trim()).filter(Boolean) : [];
  if (note.length === 0 && voices.length === 0) return null;

  const when = (line: { firstAt?: string; lastAt?: string }): string => {
    if (use !== 'reply') return '';
    const first = line.firstAt ? roughlyAgo(line.firstAt, now) : null;
    const last = line.lastAt ? roughlyAgo(line.lastAt, now) : null;
    if (first && last && first !== last) return ` (first came up ${first}; came up again ${last})`;
    if (first || last) return ` (came up ${last ?? first})`;
    return '';
  };

  const parts = [...MEMORY_PREAMBLE];
  if (note.length > 0) {
    parts.push(`${NOTE_HEADING}\n${note.map((line) => `- ${line.text}${when(line)}`).join('\n')}`);
  }
  if (voices.length > 0) {
    parts.push(`Voices they have chosen before:\n${voices.map((line) => `- ${line}`).join('\n')}`);
  }

  if (use === 'opening') {
    parts.push(
      `How to hold it here:
- This is the opening of today's conversation, before any voices, and what they wrote today comes first. If today's entry does not clearly touch something in the note, write exactly as you would with no note at all.
- Only when today's entry clearly touches a line of the note, your one question may recognise that this is not new: ask it so the person can wave it away, for example by wondering whether this is the same weight they have been carrying or something different. Do this at most once in the whole opening, inside a question you were going to ask anyway. It never adds a question and never makes your reply longer.
- If you write a lead-in to the voices, it says back only what they wrote today. Nothing from the note goes into it.
- If you are told that today's greeting already wondered about something from the note, that was the one time: do not wonder about it again. If they wrote about something else instead, follow them there and leave the greeting's subject alone.
- Never recite the note, never list what is in it, and never bring up a line that today's entry has not touched.
- Never point at yourself or at remembering. No "I remember", "last time", "you told me", "as you said before", and no mention of a note or of memory.
- Never presume. Don't speak as though you know this person, their history or what they "always" do. The note is a few guesses from before; it may be wrong or out of date, and if today differs from it, today is right.
- It gives you no authority and no special insight.`
    );
  } else if (use === 'voices') {
    parts.push(
      `How to use it here:
- The note is background only. It can help you understand what today's words are about, so the passages you choose speak to this person's situation. What they wrote today comes first: choose for today, not for the note.
- Keep the passages varied exactly as instructed above: at least 3-4 different traditions. The note is no reason to tilt the set toward any tradition or thinker.
- Never mention the note, or anything in it that today's words have not touched, in the lead-in sentence, the context or the reflection questions. Nothing you write should point at remembering.
- Never presume. The note is a few guesses from before; it may be wrong or out of date, and it gives you no authority and no special insight.`
    );
  } else {
    parts.push(
      `How to hold it:
- Hold it lightly. It is a few guesses from before, it may be wrong or out of date, and it is far less than the person's life. What they write today always comes first, and if today differs from the note, today is right.
- Let it shape how you listen, and which voice you reach for when you bring one: you can recognise something that has come up before, and lean a little toward a tradition they have chosen before, without keeping to it.
- Never recite the note or list what you remember. Don't open with it, and don't bring up something from it that today's conversation has not touched.
- Never presume. Don't speak as though you know this person, their history or what they "always" do. If something from the note seems to bear on what they just said, you may wonder about it once, in a few plain words, as a question they can wave away.
- The times in brackets are rough. If it helps, you may say roughly how long ago something came up ("a few weeks ago"), in those loose words only: never a date, a count, or more precision than you were given.
- It gives you no authority and no special insight. You are still only a companion who has listened before.
- If they ask what you remember, tell them plainly and briefly, and say they can see and change it on the "What Pania remembers" page.`
    );
  }
  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// Revising the note after a conversation
// ---------------------------------------------------------------------------

/** The one word the model writes when the note should be empty. */
export const EMPTY_NOTE_MARKER = 'NOTHING';

export const NOTE_REVISION_SYSTEM_PROMPT = `You keep a very short note for Pania, a companion inside a journaling app. The note helps the companion pick up where the person left off. The person can read every line of it in the app and remove any line, so write nothing you would not be comfortable having them read.

You will be given the note as it stands, lines the person has removed from it, and one conversation the person has just had. Write the note as it should now stand.

What the note is:
- A few plain sentences about what the person seems to be carrying: the concerns, questions or situations they keep returning to. It is not a summary of the conversation and not a record of everything they have said.
- It may also keep the questions and subjects the person likes to explore: what they have said they want to think about, or have chosen to come back to. These are worded just as tentatively ("You've been curious about what forgiveness asks of you.", "You've wanted to think more about how to rest.") and every rule below applies to them too.
- At most ${MAX_NOTE_LINES} lines; fewer is better. Each line is one short sentence, under about 20 words, written to the person as "you".
- Worded tentatively, as an impression that could be wrong: "You seem to be...", "You've wondered whether...", "Work has felt...". Never as a fact about who they are.

Rules:
- Only what the person themselves said. Nothing inferred, nothing read between the lines, nothing taken from the companion's words or from the passages it showed.
- Never a diagnosis, a label, a verdict or a judgement, and never a claim to understand them: no "you are anxious", "you have trouble with", "you tend to", "your real issue is".
- No health details: no illnesses, conditions, symptoms, medication, treatment or therapy, theirs or anyone else's. A worry can be kept without the medical detail ("You've been worried about your father").
- Nothing about self-harm, suicide, abuse, violence or any crisis. If the conversation was about that, leave it out of the note entirely.
- No names of people, no employers, places, dates, ages or anything that would identify the person or someone else. Say "your sister", not her name.
- Nothing about which passages, thinkers or traditions were shown or chosen. That is kept elsewhere.
- Nothing about how the person writes or uses the app: not how much or how little they write, how often they come, how they answer questions, or what kind of conversation they seem to prefer.
- Never restore a removed line, in the same words or in other words. If the person removed it, that subject stays out, even if it came up again.
- Keep the note short by rewriting it, not by adding to it: merge lines that say nearly the same thing, and drop lines that no longer seem current or that this conversation shows have passed. If the note is full, something old gives way.
- A line that still seems right can stay exactly as it is.
- If a line would break any rule above, leave it out. If nothing is worth keeping, the note is empty.

How to answer:
Write only the note. One line of the note per line of your answer. Start a line with "+ " when this conversation touched on it: every new line, every line you reworded, and any line you kept whose subject the person came back to here. Start a line with "- " when you are keeping it and this conversation did not touch on it. No heading, no numbering, no explanation, nothing before or after. If the note should be empty, write only the word ${EMPTY_NOTE_MARKER}.`;

/** The message that goes with NOTE_REVISION_SYSTEM_PROMPT. */
export function buildNoteRevisionMessage(noteLines: string[], removedLines: string[], transcript: string): string {
  const list = (lines: string[]) => (lines.length ? lines.map((line) => `- ${line}`).join('\n') : '(none)');
  return `The note as it stands:
${list(noteLines)}

Lines the person removed (never restore these, in any wording):
${list(removedLines)}

The conversation the person has just had:

${transcript}

Write the note as it should now stand.`;
}

/** One line of the revised note, and whether this conversation touched on it. */
export type RevisedLine = { text: string; cameUp: boolean };

/**
 * Reads the model's answer into note lines. A line starting with "+" came up
 * in this conversation; one starting with "-" was kept without coming up.
 * Throws when the answer is not in the agreed form, so a muddled answer
 * leaves the note as it was instead of wiping or corrupting it.
 */
export function parseRevisedLines(reply: string): RevisedLine[] {
  const rows = reply
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean);
  if (rows.length === 0) throw new Error('Note revision was empty');
  if (rows.length === 1 && rows[0].replace(/[.\s]/g, '').toUpperCase() === EMPTY_NOTE_MARKER) return [];

  const lines: RevisedLine[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const match = row.match(/^([-+\u2022*])\s+(.*)$/);
    if (!match) throw new Error('Note revision was not in the expected form');
    const text = match[2].replace(/\s+/g, ' ').trim();
    const key = normaliseLine(text);
    if (!key || seen.has(key)) continue;
    if (text.length > MAX_LINE_LENGTH) continue; // not a short line: leave it out
    seen.add(key);
    lines.push({ text, cameUp: match[1] === '+' });
  }
  return lines.slice(0, MAX_NOTE_LINES);
}

/** As parseRevisedLines, giving only the words of each line. */
export function parseRevisedNote(reply: string): string[] {
  return parseRevisedLines(reply).map((line) => line.text);
}

const later = (a: string | undefined, b: string): string => (a && Date.parse(a) > Date.parse(b) ? a : b);

/**
 * Puts a revised note into the stored document.
 *
 * `current` is the document as it is now, read afresh just before saving;
 * `startedFrom` is what the revision was based on. The person may have used
 * the page in between, so:
 *  - if they erased everything meanwhile, the revision is thrown away;
 *  - any line they have removed (before or meanwhile) is dropped.
 * A line whose words are unchanged keeps its id and the time it first came up.
 *
 * The hidden dates: a line with new wording first came up at the time of the
 * conversation (`savedAt`, else `nowIso`). A reworded line counts as new,
 * because there is no telling which old line it came from; that can make
 * something seem more recent than it is, never older. A kept line's "last
 * came up" moves only when the model marked it as touched on.
 *
 * With `nowIso`, the pass is also recorded as the last time the note was
 * looked over, with what it did.
 */
export function applyRevision(
  current: MemoryContent,
  startedFrom: MemoryContent,
  revisedLines: (string | RevisedLine)[],
  savedAt: string | null,
  newId: () => string,
  nowIso?: string
): MemoryContent {
  if (current.erasedAt !== startedFrom.erasedAt) return current;

  const at = isTime(savedAt) ? savedAt : isTime(nowIso) ? nowIso : undefined;
  const removed = new Set(current.removed.map(normaliseLine));
  const existing = new Map(current.lines.map((line) => [normaliseLine(line.text), line]));
  const lines: MemoryLine[] = [];
  const seen = new Set<string>();
  let added = false;
  for (const revisedLine of revisedLines) {
    const { text, cameUp } = typeof revisedLine === 'string' ? { text: revisedLine, cameUp: false } : revisedLine;
    const key = normaliseLine(text);
    if (!key || removed.has(key) || seen.has(key)) continue;
    if (lines.length >= MAX_NOTE_LINES) break;
    seen.add(key);
    const kept = existing.get(key);
    if (kept) {
      lines.push(cameUp && at ? { ...kept, lastAt: later(kept.lastAt, at) } : kept);
    } else {
      added = true;
      lines.push(at ? { id: newId(), text, firstAt: at, lastAt: at } : { id: newId(), text });
    }
  }

  const outcome: LookedOver['outcome'] = added ? 'added' : lines.length !== current.lines.length ? 'changed' : 'nothing';
  const revisedThrough =
    savedAt && (!current.revisedThrough || savedAt > current.revisedThrough) ? savedAt : current.revisedThrough;
  return {
    ...current,
    lines,
    revisedThrough,
    lookedOver: isTime(nowIso) ? { at: nowIso, outcome } : current.lookedOver,
  };
}

// ---------------------------------------------------------------------------
// "Last looked over", as the page says it
// ---------------------------------------------------------------------------

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * The small line under the remembered lines, or null when the note has never
 * been looked over. Times are on the person's own clock (the device's time
 * zone and its 12- or 24-hour setting).
 * Figma: Pania file, "App: decisions", "Last looked over - C footnote that
 * says what changed (Chosen)": "Last looked over today at 3:40 PM. Nothing
 * new was added."
 */
export function describeLookedOver(
  lookedOver: LookedOver | null,
  now: Date,
  format: { time?: (date: Date) => string; day?: (date: Date) => string } = {}
): string | null {
  if (!lookedOver) return null;
  const at = new Date(lookedOver.at);
  if (Number.isNaN(at.getTime())) return null;

  const time = (format.time ?? ((date) => date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })))(at);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  // A time slightly ahead of this phone's clock (set on another device) still reads as today.
  const day =
    sameDay(at, now) || at.getTime() > now.getTime()
      ? 'today'
      : sameDay(at, yesterday)
        ? 'yesterday'
        : `on ${(format.day ?? ((date) => date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })))(at)}`;
  // The design gives the words for when nothing was added. The other
  // sentence is a wording call for David (listed in the pull request).
  const what = lookedOver.outcome === 'added' ? 'Something new was added.' : 'Nothing new was added.';
  return `Last looked over ${day} at ${time}. ${what}`;
}

// ---------------------------------------------------------------------------
// Reading and writing (with the real pieces passed in)
// ---------------------------------------------------------------------------

export type MemoryRow = { ciphertext: string | null; paused: boolean };

export type MemoryStoreDeps = {
  /** 'ready' when this device holds the journal key; anything else locks memory. */
  keyState: () => Promise<'ready' | 'key-missing' | 'unverified' | 'signed-out'>;
  /** The person's row, or null when they have none yet. Must throw when it cannot find out. */
  fetchRow: () => Promise<MemoryRow | null>;
  /** Creates or updates the person's row with the fields given. Must throw on failure. */
  saveRow: (fields: { ciphertext?: string; paused?: boolean }) => Promise<void>;
  encrypt: (plaintext: string) => Promise<string>;
  /** Must throw when the value does not open with a key on this device. */
  decrypt: (ciphertext: string) => Promise<string>;
};

/**
 * Where memory stands on this device:
 * - `ready`: it can be read and changed. `paused` is the person's switch.
 * - `locked`: this phone has no key that opens it. Not read, used or written.
 * - `unavailable`: nobody is signed in, or the server could not be asked (which
 *   includes the table not existing yet). Treated as nothing remembered.
 */
export type MemoryState =
  | { status: 'ready'; paused: boolean; content: MemoryContent }
  | { status: 'locked' }
  | { status: 'unavailable' };

export async function readMemory(deps: MemoryStoreDeps): Promise<MemoryState> {
  let keyState: Awaited<ReturnType<MemoryStoreDeps['keyState']>>;
  try {
    keyState = await deps.keyState();
  } catch {
    return { status: 'locked' };
  }
  if (keyState === 'signed-out') return { status: 'unavailable' };
  if (keyState !== 'ready') return { status: 'locked' };

  let row: MemoryRow | null;
  try {
    row = await deps.fetchRow();
  } catch {
    return { status: 'unavailable' };
  }
  // Remembering is on unless the person has paused it.
  if (!row) return { status: 'ready', paused: false, content: emptyMemory() };
  if (!row.ciphertext) return { status: 'ready', paused: row.paused, content: emptyMemory() };

  try {
    return { status: 'ready', paused: row.paused, content: parseMemoryContent(await deps.decrypt(row.ciphertext)) };
  } catch {
    // Written under a key this phone does not hold. Leave it exactly as it is.
    return { status: 'locked' };
  }
}

/**
 * Changes what is remembered. Reads afresh first, so it never builds on a
 * stale copy, and writes nothing unless memory is `ready`. `change` may
 * return null to leave everything as it is.
 * Returns the state afterwards; on a failed save, the state before it.
 */
export async function changeMemory(
  deps: MemoryStoreDeps,
  change: (content: MemoryContent, paused: boolean) => MemoryContent | null
): Promise<{ state: MemoryState; saved: boolean }> {
  const before = await readMemory(deps);
  if (before.status !== 'ready') return { state: before, saved: false };

  const next = change(before.content, before.paused);
  if (!next || next === before.content) return { state: before, saved: false };

  try {
    await deps.saveRow({ ciphertext: await deps.encrypt(JSON.stringify(next)) });
  } catch {
    return { state: before, saved: false };
  }
  return { state: { ...before, content: next }, saved: true };
}

/** Pauses or resumes remembering. Erases nothing either way. */
export async function setMemoryPaused(
  deps: MemoryStoreDeps,
  paused: boolean
): Promise<{ state: MemoryState; saved: boolean }> {
  const before = await readMemory(deps);
  if (before.status !== 'ready') return { state: before, saved: false };
  if (before.paused === paused) return { state: before, saved: true };
  try {
    await deps.saveRow({ paused });
  } catch {
    return { state: before, saved: false };
  }
  return { state: { ...before, paused }, saved: true };
}

/**
 * Catching up: a conversation whose revision never finished (the app was
 * closed first) is taken in the next time the app is opened. Given the saved
 * conversations looked at, returns the newest one the note has not yet taken
 * in, or null when it is up to date.
 */
export function pickConversationToCatchUp<T extends { savedAt?: unknown }>(
  conversations: T[],
  revisedThrough: string | null
): (T & { savedAt: string }) | null {
  let newest: (T & { savedAt: string }) | null = null;
  for (const conversation of conversations) {
    if (!isString(conversation.savedAt) || Number.isNaN(Date.parse(conversation.savedAt))) continue;
    if (!newest || conversation.savedAt > newest.savedAt) newest = conversation as T & { savedAt: string };
  }
  if (!newest) return null;
  if (revisedThrough && newest.savedAt <= revisedThrough) return null;
  return newest;
}

export type NoteRevisionOutcome = 'revised' | 'skipped' | 'failed';

/**
 * Revises the note after a conversation. Does nothing unless memory is ready
 * and remembering is on, both before the model is asked and again before
 * anything is saved. Never throws: any failure leaves the note as it was.
 */
export async function reviseNote(
  deps: MemoryStoreDeps & {
    /** Sends the request to the model and returns its answer as text. */
    askModel: (system: string, message: string) => Promise<string>;
    newId: () => string;
    /** The time now, as ISO text. Optional; for tests. */
    now?: () => string;
    /**
     * Runs the final read-and-save in turn with the person's own changes on
     * the page, so the two cannot build on the same copy. Optional.
     */
    inTurn?: <T>(run: () => Promise<T>) => Promise<T>;
  },
  conversation: { transcript: string; savedAt: string | null }
): Promise<NoteRevisionOutcome> {
  try {
    if (!conversation.transcript.trim()) return 'skipped';
    const started = await readMemory(deps);
    if (started.status !== 'ready' || started.paused) return 'skipped';

    const answer = await deps.askModel(
      NOTE_REVISION_SYSTEM_PROMPT,
      buildNoteRevisionMessage(
        started.content.lines.map((line) => line.text),
        started.content.removed,
        conversation.transcript
      )
    );
    const revised = parseRevisedLines(answer);
    const lookedOverAt = deps.now ? deps.now() : new Date().toISOString();

    // Paused or erased while the model was answering: the revision is dropped.
    let dropped = false;
    const save = () =>
      changeMemory(deps, (current, paused) => {
        const next = paused ? null : applyRevision(current, started.content, revised, conversation.savedAt, deps.newId, lookedOverAt);
        if (!next || next === current) {
          dropped = true;
          return null;
        }
        return next;
      });
    const { saved } = await (deps.inTurn ? deps.inTurn(save) : save());
    if (dropped) return 'skipped';
    return saved ? 'revised' : 'failed';
  } catch {
    return 'failed';
  }
}

// ---------------------------------------------------------------------------
// The prepared opening (PAN-73)
// ---------------------------------------------------------------------------
//
// Decided by David on 2026-12-25: the greeting and the sentence starters may
// draw on the note before the person has written anything that day. This
// relaxes the build 16 rule ("never bring up a line that today's entry has
// not touched") for the greeting screen only. What did not move: it is an
// invitation the person can ignore, it claims no knowledge of them, and a
// brand-new person, or anyone with remembering paused, sees the fixed words.
//
// It is written ahead of time, after a conversation, so the greeting screen
// does not wait for the AI when the app is opened.

/** Longest opening question that is shown. It sits where "What's on your mind?" does. */
export const MAX_OPENING_QUESTION_LENGTH = 90;
/** Longest sentence starter. The fixed ones run to 27 characters. */
export const MAX_OPENING_STARTER_LENGTH = 34;
/** A prepared opening older than this is not used: what it picks up may have passed. */
export const OPENING_MAX_AGE_DAYS = 30;
/** The one word the model writes when the note gives it nothing fitting. */
export const NO_OPENING_MARKER = 'NOTHING';

/** The note an opening was written from. Order, case and punctuation do not count. */
export function noteBasis(lines: { text: string }[]): string {
  return lines
    .map((line) => normaliseLine(line.text))
    .filter(Boolean)
    .sort()
    .join('\n');
}

/**
 * The prepared opening, if it may be shown now: there is a note, the opening
 * was written from the note exactly as it stands, and it is not too old.
 * Whether remembering is paused is the caller's check (services/memory.ts).
 */
export function usableOpening(content: MemoryContent, now: Date): { question: string; starters: string[] } | null {
  const opening = content.opening;
  if (!opening || content.lines.length === 0) return null;
  if (opening.basis !== noteBasis(content.lines)) return null;
  const ageDays = (now.getTime() - Date.parse(opening.madeAt)) / 86_400_000;
  if (!(ageDays <= OPENING_MAX_AGE_DAYS)) return null;
  return { question: opening.question, starters: opening.starters };
}

export const OPENING_SYSTEM_PROMPT = `You write the first words a person sees when they open Pania, a journaling app with one humble companion: a counselor, never a guru. You are given the short note the companion keeps of what this person has seemed to be carrying or has liked to explore. The person can read every line of that note and remove any of it.

Write two things.

1. One opening question. It is shown under "Hi" and the person's name, in place of the usual "What's on your mind?".
- One sentence, ending in a question mark, at most ${MAX_OPENING_QUESTION_LENGTH} characters. No greeting word and no name: the app adds those.
- It may gently bring up ONE thing from the note, as something they may or may not want to pick up. It must leave the door open to anything else, so they can ignore it without feeling an answer was expected. For example: "Is the move still weighing on you, or is something else here today?"
- Prefer what came up most recently.
- Use only what the note says, in words close to the note's own. Add no detail, no guess about how things have gone since, and no feeling the note does not state.
- Never claim to know them, and never point at yourself or at remembering: no "I remember", "you told me", "you said", "last time", and no mention of a note or of memory. No "always", no "again" said as a verdict. No advice, no interpretation, no label.
- It will be read at some later time you cannot know, perhaps tomorrow, perhaps in a few weeks. Write nothing that depends on the day.

2. Four sentence starters the person can tap to begin writing. Each is in the person's own voice, is left unfinished, and ends with three dots.
- Each at most ${MAX_OPENING_STARTER_LENGTH} characters.
- One or two may pick up a subject from the note in a few plain words ("More about my father...", "Still thinking about rest...").
- At least two stay open to anything at all, such as "Something happened today..." or "I'm grateful for...".
- A starter names a subject, never a feeling the person has not stated: "About work..." and not "I'm still anxious about work...".

How to answer:
Exactly five lines and nothing else. The first starts with "QUESTION: ". The next four each start with "STARTER: ". If the note gives you nothing that fits these rules, write only the word ${NO_OPENING_MARKER}.`;

/** The message that goes with OPENING_SYSTEM_PROMPT. */
export function buildOpeningMessage(lines: MemoryLine[], previousQuestion: string | null, now: Date): string {
  const when = (line: MemoryLine): string => {
    const last = line.lastAt ?? line.firstAt;
    const ago = last ? roughlyAgo(last, now) : null;
    return ago ? ` (last came up ${ago})` : '';
  };
  return `The note:
${lines.map((line) => `- ${line.text}${when(line)}`).join('\n')}
${previousQuestion ? `\nThe opening question shown before this one (write a different one): "${previousQuestion}"\n` : ''}
Write the opening question and the four sentence starters.`;
}

const POINTS_AT_REMEMBERING = /\b(i remember|i recall|you told me|you said|you mentioned|last time|my notes?|memory|memories)\b/i;

/**
 * Reads the model's answer. Returns null when it wrote NOTHING. Throws when
 * the answer is not in the agreed form or breaks a limit that can be checked
 * here, so a muddled answer means the fixed greeting, never a broken one.
 */
export function parseOpening(reply: string): { question: string; starters: string[] } | null {
  const rows = reply
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean);
  if (rows.length === 1 && rows[0].replace(/[.\s]/g, '').toUpperCase() === NO_OPENING_MARKER) return null;
  if (rows.length !== 1 + OPENING_STARTER_COUNT) throw new Error('Opening was not in the expected form');

  const clean = (text: string) => text.replace(/^["\u201C]+|["\u201D]+$/g, '').replace(/\s+/g, ' ').trim();

  const questionRow = rows[0].match(/^QUESTION:\s*(.+)$/i);
  if (!questionRow) throw new Error('Opening question missing');
  const question = clean(questionRow[1]);
  if (!question.endsWith('?') || question.length > MAX_OPENING_QUESTION_LENGTH) throw new Error('Opening question unusable');
  if (POINTS_AT_REMEMBERING.test(question)) throw new Error('Opening question points at remembering');

  const starters: string[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(1)) {
    const starterRow = row.match(/^STARTER:\s*(.+)$/i);
    if (!starterRow) throw new Error('Sentence starter missing');
    const starter = clean(starterRow[1]).replace(/\u2026$/, '...').replace(/\.{2,}$/, '...');
    const key = normaliseLine(starter);
    if (!key || seen.has(key)) throw new Error('Sentence starter repeated');
    if (!starter.endsWith('...') || starter.length > MAX_OPENING_STARTER_LENGTH) throw new Error('Sentence starter unusable');
    if (POINTS_AT_REMEMBERING.test(starter)) throw new Error('Sentence starter points at remembering');
    seen.add(key);
    starters.push(starter);
  }
  return { question, starters };
}

export type OpeningOutcome = 'prepared' | 'skipped' | 'failed';

/**
 * Writes the opening for the next time the app is opened, from the note as it
 * stands. Does nothing unless memory is ready, remembering is on and there is
 * a note, both before the model is asked and again before anything is saved.
 * With `onlyIfMissing`, an opening that can still be shown is left alone.
 * Never throws: any failure leaves things as they were.
 */
export async function prepareOpening(
  deps: MemoryStoreDeps & {
    askModel: (system: string, message: string) => Promise<string>;
    now?: () => string;
    inTurn?: <T>(run: () => Promise<T>) => Promise<T>;
  },
  options: { onlyIfMissing?: boolean } = {}
): Promise<OpeningOutcome> {
  try {
    const started = await readMemory(deps);
    if (started.status !== 'ready' || started.paused || started.content.lines.length === 0) return 'skipped';
    const nowIso = deps.now ? deps.now() : new Date().toISOString();
    if (options.onlyIfMissing && usableOpening(started.content, new Date(nowIso))) return 'skipped';

    const basis = noteBasis(started.content.lines);
    const answer = await deps.askModel(
      OPENING_SYSTEM_PROMPT,
      buildOpeningMessage(started.content.lines, started.content.opening?.question ?? null, new Date(nowIso))
    );
    const parsed = parseOpening(answer);

    // Paused, erased or changed while the model was answering: it is dropped.
    let dropped = false;
    const save = () =>
      changeMemory(deps, (current, paused) => {
        if (paused || noteBasis(current.lines) !== basis || current.erasedAt !== started.content.erasedAt) {
          dropped = true;
          return null;
        }
        if (!parsed && !current.opening) {
          dropped = true;
          return null;
        }
        return { ...current, opening: parsed ? { ...parsed, madeAt: nowIso, basis } : null };
      });
    const { saved } = await (deps.inTurn ? deps.inTurn(save) : save());
    if (dropped) return 'skipped';
    return saved ? 'prepared' : 'failed';
  } catch {
    return 'failed';
  }
}
