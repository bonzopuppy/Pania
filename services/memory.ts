/**
 * What Pania remembers: the app's side of it.
 *
 * The rules live in services/memoryRules.ts (plain logic, tested with Node).
 * This file hands them the real pieces: the database row, the journal key and
 * the cipher from services/encryption.ts, and the model through services/ai.ts.
 *
 * Nothing here ever throws to a screen or shows an error. When memory cannot
 * be reached (offline, or the table has not been created yet) the app carries
 * on exactly as if nothing were remembered.
 */

import { buildCompanionTranscript, TranscriptMessage } from './companion';
import { decryptField, encryptField, getEncryptionKeyState } from './encryption';
import {
  ChosenVoice,
  MemoryContent,
  MemoryState,
  MemoryStoreDeps,
  NoteRevisionOutcome,
  VoiceLine,
  buildMemoryPromptSection,
  changeMemory,
  deriveVoiceLines,
  eraseEverything,
  pickConversationToCatchUp,
  prepareOpening,
  readMemory,
  removeNoteLine,
  removeVoiceLine,
  reviseNote,
  setMemoryPaused,
  usableOpening,
} from './memoryRules';
import { supabase } from './supabase';

export type { MemoryState, VoiceLine };

const TABLE = 'companion_memory';

async function currentUserId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user?.id ?? null;
}

const deps: MemoryStoreDeps = {
  keyState: async () => ((await currentUserId()) ? getEncryptionKeyState() : 'signed-out'),
  fetchRow: async () => {
    const userId = await currentUserId();
    if (!userId) throw new Error('Not signed in');
    const { data, error } = await supabase
      .from(TABLE)
      .select('memory_encrypted, paused')
      .eq('user_id', userId)
      .maybeSingle();
    // Includes "this table does not exist" on a server that has not had the
    // migration yet. The rules turn any failure here into "nothing remembered".
    if (error) throw error;
    if (!data) return null;
    return { ciphertext: data.memory_encrypted ?? null, paused: data.paused === true };
  },
  saveRow: async (fields) => {
    const userId = await currentUserId();
    if (!userId) throw new Error('Not signed in');
    const row: Record<string, unknown> = { user_id: userId, updated_at: new Date().toISOString() };
    if (fields.ciphertext !== undefined) row.memory_encrypted = fields.ciphertext;
    if (fields.paused !== undefined) row.paused = fields.paused;
    const { error } = await supabase.from(TABLE).upsert(row, { onConflict: 'user_id' });
    if (error) throw error;
  },
  encrypt: encryptField,
  decrypt: decryptField,
};

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// One change at a time on this device, so two taps cannot build on the same copy.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

const UNAVAILABLE: MemoryState = { status: 'unavailable' };

/** What is remembered, read afresh from the server. Never throws. */
export async function loadMemory(): Promise<MemoryState> {
  try {
    return await readMemory(deps);
  } catch {
    return UNAVAILABLE;
  }
}

async function change(
  run: () => Promise<{ state: MemoryState; saved: boolean }>
): Promise<{ state: MemoryState; saved: boolean }> {
  try {
    return await inTurn(run);
  } catch {
    return { state: UNAVAILABLE, saved: false };
  }
}

/** Pause or resume remembering. Nothing is erased either way. */
export function setRememberingPaused(paused: boolean) {
  return change(() => setMemoryPaused(deps, paused));
}

/** Remove one line of the note. It is recorded so it does not come back. */
export function removeRememberedLine(lineId: string) {
  return change(() => changeMemory(deps, (content) => removeNoteLine(content, lineId)));
}

/** Remove a "voices you've chosen" line: choices up to now stop counting. */
export function removeRememberedVoiceLine(traditions: string[]) {
  return change(() =>
    changeMemory(deps, (content) => removeVoiceLine(content, traditions, new Date().toISOString()))
  );
}

/** "Erase everything". The on/paused setting stays as it is. */
export function eraseAllMemory() {
  return change(() => changeMemory(deps, () => eraseEverything(new Date().toISOString())));
}

/** The lines about voices, worked out from the person's saved entries. */
export function voiceLinesFor(entries: ChosenVoice[], content: MemoryContent): VoiceLine[] {
  return deriveVoiceLines(entries, content);
}

/**
 * What Pania remembers, written out for each of the three AI steps of a
 * conversation. A step's value is null when there is nothing to give it.
 */
export type ConversationMemory = {
  /** For the opening acknowledgment and question. */
  opening: string | null;
  /** For choosing the four voices. */
  voices: string | null;
  /** For the companion's own replies. */
  reply: string | null;
};

export const NO_CONVERSATION_MEMORY: ConversationMemory = { opening: null, voices: null, reply: null };

/**
 * What to give the AI during a conversation. Every step is null when there is
 * nothing to give: remembering is paused, this phone has no key, nothing is
 * remembered yet, or memory could not be reached. The conversation then runs
 * exactly as it does with no memory at all.
 */
export async function loadMemoryForConversation(entries: ChosenVoice[]): Promise<ConversationMemory> {
  const state = await loadMemory();
  if (state.status !== 'ready' || state.paused) return NO_CONVERSATION_MEMORY;
  const note = state.content.lines;
  const voices = deriveVoiceLines(entries, state.content).map((line) => line.text);
  const now = new Date();
  return {
    opening: buildMemoryPromptSection(note, voices, { use: 'opening', now }),
    voices: buildMemoryPromptSection(note, voices, { use: 'voices', now }),
    reply: buildMemoryPromptSection(note, voices, { use: 'reply', now }),
  };
}

/**
 * Revise the note after a conversation has been saved. Runs in the
 * background: callers do not wait for it, and it never throws.
 * `askModel` is passed in (services/ai.ts) so this file does not import it.
 */
export function reviseNoteAfterConversation(
  conversation: { messages: TranscriptMessage[]; savedAt: string | null },
  askModel: (system: string, message: string) => Promise<string>
): Promise<NoteRevisionOutcome> {
  // The same text the companion reads. The model is told to keep only what the
  // person said, not the passages shown or the companion's words.
  const transcript = buildCompanionTranscript(conversation.messages);
  // Waiting for the model is not done "in turn": the page stays usable
  // meanwhile. Only the final save takes its turn.
  return reviseNote({ ...deps, askModel, newId, inTurn }, { transcript, savedAt: conversation.savedAt })
    .catch(() => 'failed' as const)
    .then((outcome) => {
      // Then write the opening for next time from the note as it now stands
      // (PAN-73). Not waited for; it checks for itself whether it may run.
      if (outcome !== 'failed') void prepareNextOpening(askModel);
      return outcome;
    });
}

/**
 * What the greeting screen may show in place of its fixed words, or null to
 * show the fixed words: nothing prepared, remembering paused, no key on this
 * phone, memory unreachable, or the note has changed since it was written.
 */
export async function loadPreparedOpening(): Promise<{ question: string; starters: string[] } | null> {
  const state = await loadMemory();
  if (state.status !== 'ready' || state.paused) return null;
  return usableOpening(state.content, new Date());
}

/**
 * Write the opening for the next time the app is opened. Background work:
 * never throws. With `onlyIfMissing`, one that can still be shown is kept.
 */
export function prepareNextOpening(
  askModel: (system: string, message: string) => Promise<string>,
  options: { onlyIfMissing?: boolean } = {}
) {
  return prepareOpening({ ...deps, askModel, inTurn }, options).catch(() => 'failed' as const);
}

/**
 * Take in the newest saved conversation if the note has not seen it yet (its
 * revision was cut off when the app closed). `recent` is the person's latest
 * few entries, already decrypted. Background work: never throws.
 */
export async function catchUpNote(
  recent: { conversation_data: unknown; unreadable?: boolean }[],
  askModel: (system: string, message: string) => Promise<string>
): Promise<NoteRevisionOutcome> {
  try {
    const state = await loadMemory();
    if (state.status !== 'ready' || state.paused) return 'skipped';
    const conversations = recent
      .filter((entry) => !entry.unreadable && entry.conversation_data && typeof entry.conversation_data === 'object')
      .map((entry) => entry.conversation_data as { savedAt?: unknown; messages?: unknown });
    const behind = pickConversationToCatchUp(conversations, state.content.revisedThrough);
    if (!behind || !Array.isArray(behind.messages)) {
      // The note is up to date. Make sure an opening is waiting for next time.
      void prepareNextOpening(askModel, { onlyIfMissing: true });
      return 'skipped';
    }
    return await reviseNoteAfterConversation(
      { messages: behind.messages as TranscriptMessage[], savedAt: behind.savedAt },
      askModel
    );
  } catch {
    return 'failed';
  }
}

/** Remove the person's memory row (account deletion). Never throws. */
export async function deleteMemoryRow(userId: string): Promise<void> {
  try {
    await supabase.from(TABLE).delete().eq('user_id', userId);
  } catch {
    // The row also goes with the account itself (ON DELETE CASCADE).
  }
}
