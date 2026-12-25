import { supabase, JournalEntry } from './supabase';
import { Passage } from './ai';
import { encryptField, decryptField, getEncryptionKeyState, EncryptionKeyState } from './encryption';
import { decryptEntryWith } from './entryDecryption';
import { localDayKey } from './dayKey';

export type { JournalEntry };

// Message types for conversation replay
export type ConversationMessage =
  | { type: 'greeting'; text: string; question?: string; timestamp: string }
  | { type: 'user_input'; text: string; timestamp: string }
  | { type: 'clarifying_question'; text: string; acknowledgment?: string; timestamp: string }
  | { type: 'user_response'; text: string; timestamp: string }
  | { type: 'voices_intro'; text: string; timestamp: string }
  | { type: 'voice_cards'; voices: Passage[]; timestamp: string }
  | { type: 'selected_voice'; voice: Passage; timestamp: string }
  // The companion's own words (every reply after the first voice cards)
  | { type: 'reflection_acknowledgment'; text: string; timestamp: string }
  // The person tapped "None of these speak to me"
  | { type: 'voices_declined'; timestamp: string }
  // A single voice the companion brought mid-conversation
  | { type: 'offered_voice'; voice: Passage; timestamp: string };

// Structured conversation data for storage
export type ConversationData = {
  messages: ConversationMessage[];
  stage: string;
  userInput: string;
  clarification: string;
  selectedVoice: Passage | null;
  availableVoices?: Passage[]; // The original set of voice cards for "see another voice"
  shownThinkers: string[];
  savedAt: string;
  isComplete: boolean; // true when a voice has been selected
};

export type CreateJournalEntryParams = {
  userInput: string;
  clarification?: string;
  tradition?: string;
  thinker?: string;
  passageText?: string;
  source?: string;
  context?: string;
  reflectionQuestion?: string;
  notes?: string;
  conversationData?: ConversationData;
};

// Sensitive fields that get encrypted before storage
const ENCRYPTED_FIELDS = ['user_input', 'clarification', 'notes', 'conversation_data'] as const;

/**
 * Encrypt sensitive fields before writing to Supabase
 */
async function encryptSensitiveFields(
  data: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const result = { ...data };

  for (const field of ENCRYPTED_FIELDS) {
    const value = result[field];
    if (value == null) continue;

    // Stringify objects (conversation_data is JSON)
    const plaintext = typeof value === 'string' ? value : JSON.stringify(value);
    result[field] = await encryptField(plaintext);
  }

  return result;
}

/**
 * Decrypt a journal entry after reading from Supabase.
 * Handles backward compatibility with old unencrypted entries.
 *
 * When this device has no key for the account, or a field does not open with
 * it, the field comes back blank and the entry is marked `unreadable`.
 * Ciphertext is never returned as if it were the person's words.
 */
async function decryptEntry(entry: JournalEntry, keyState: EncryptionKeyState): Promise<JournalEntry> {
  return decryptEntryWith(entry, keyState === 'ready' ? decryptField : null);
}

/**
 * Save a journal entry to Supabase
 */
export async function saveJournalEntry(
  params: CreateJournalEntryParams
): Promise<{ entry: JournalEntry | null; error: Error | null }> {
  try {
    // Check session first
    const { data: { session } } = await supabase.auth.getSession();
    console.log('Current session:', session ? 'exists' : 'null');

    const { data: { user } } = await supabase.auth.getUser();
    console.log('Current user from getUser():', user ? user.id : 'null');

    if (!user) {
      return { entry: null, error: new Error('User not authenticated') };
    }

    const rawData: Record<string, unknown> = {
      user_id: user.id,
      user_input: params.userInput,
      clarification: params.clarification || null,
      tradition: params.tradition || null,
      thinker: params.thinker || null,
      passage_text: params.passageText || null,
      source: params.source || null,
      context: params.context || null,
      reflection_question: params.reflectionQuestion || null,
      notes: params.notes || null,
      conversation_data: params.conversationData || null,
    };

    const encryptedData = await encryptSensitiveFields(rawData);

    const { data, error } = await supabase
      .from('journal_entries')
      .insert(encryptedData)
      .select()
      .single();

    if (error) {
      return { entry: null, error };
    }

    const decrypted = await decryptEntry(data, 'ready');
    return { entry: decrypted, error: null };
  } catch (error) {
    return { entry: null, error: error as Error };
  }
}

/**
 * Update an existing journal entry
 */
export async function updateJournalEntry(
  id: string,
  updates: Partial<CreateJournalEntryParams>
): Promise<{ entry: JournalEntry | null; error: Error | null }> {
  try {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { entry: null, error: new Error('User not authenticated') };
    }

    // Build the update object with snake_case column names
    const updateData: Record<string, unknown> = {};
    if (updates.userInput !== undefined) updateData.user_input = updates.userInput;
    if (updates.clarification !== undefined) updateData.clarification = updates.clarification;
    if (updates.tradition !== undefined) updateData.tradition = updates.tradition;
    if (updates.thinker !== undefined) updateData.thinker = updates.thinker;
    if (updates.passageText !== undefined) updateData.passage_text = updates.passageText;
    if (updates.source !== undefined) updateData.source = updates.source;
    if (updates.context !== undefined) updateData.context = updates.context;
    if (updates.reflectionQuestion !== undefined) updateData.reflection_question = updates.reflectionQuestion;
    if (updates.notes !== undefined) updateData.notes = updates.notes;
    if (updates.conversationData !== undefined) updateData.conversation_data = updates.conversationData;

    const encryptedUpdate = await encryptSensitiveFields(updateData);

    const { data, error } = await supabase
      .from('journal_entries')
      .update(encryptedUpdate)
      .eq('id', id)
      .eq('user_id', user.id)
      .select()
      .single();

    if (error) {
      return { entry: null, error };
    }

    const decrypted = await decryptEntry(data, 'ready');
    return { entry: decrypted, error: null };
  } catch (error) {
    return { entry: null, error: error as Error };
  }
}

/**
 * Get the current user's journal entries, newest first: all of them, or only
 * the newest `limit`.
 */
export async function getJournalEntries(options?: { limit?: number }): Promise<{
  entries: JournalEntry[];
  error: Error | null;
  /** Anything other than 'ready' means the entries' own words could not be read on this device. */
  keyState?: EncryptionKeyState;
}> {
  try {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { entries: [], error: new Error('User not authenticated') };
    }

    let query = supabase
      .from('journal_entries')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });
    if (options?.limit) query = query.limit(options.limit);
    const { data, error } = await query;

    if (error) {
      return { entries: [], error };
    }

    const keyState = await getEncryptionKeyState();
    const decrypted = await Promise.all((data || []).map((entry) => decryptEntry(entry, keyState)));
    return { entries: decrypted, error: null, keyState };
  } catch (error) {
    return { entries: [], error: error as Error };
  }
}

/**
 * Get a single journal entry by ID
 */
export async function getJournalEntry(id: string): Promise<{
  entry: JournalEntry | null;
  error: Error | null;
  /** Anything other than 'ready' means the entry's own words could not be read on this device. */
  keyState?: EncryptionKeyState;
}> {
  try {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { entry: null, error: new Error('User not authenticated') };
    }

    const { data, error } = await supabase
      .from('journal_entries')
      .select('*')
      .eq('id', id)
      .eq('user_id', user.id)
      .single();

    if (error) {
      return { entry: null, error };
    }

    const keyState = await getEncryptionKeyState();
    const decrypted = await decryptEntry(data, keyState);
    return { entry: decrypted, error: null, keyState };
  } catch (error) {
    return { entry: null, error: error as Error };
  }
}

/**
 * The voice the person chose in each of their saved entries, for working out
 * which traditions and voices have landed (services/memoryRules.ts). Only the
 * three readable columns are fetched: nothing here needs the journal key.
 * Returns an empty list when signed out or when the entries cannot be reached.
 */
export async function getChosenVoices(): Promise<
  { tradition: string | null; thinker: string | null; created_at: string }[]
> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return [];
    const { data, error } = await supabase
      .from('journal_entries')
      .select('tradition, thinker, created_at')
      .eq('user_id', session.user.id)
      .not('tradition', 'is', null);
    if (error) return [];
    return data ?? [];
  } catch {
    return [];
  }
}

/**
 * Delete a journal entry
 */
export async function deleteJournalEntry(id: string): Promise<{ error: Error | null }> {
  try {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { error: new Error('User not authenticated') };
    }

    const { error } = await supabase
      .from('journal_entries')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return { error };
    }

    return { error: null };
  } catch (error) {
    return { error: error as Error };
  }
}

/**
 * Get traditions per day from journal entries for calendar display
 * Returns a map of date strings (YYYY-MM-DD) to arrays of tradition names
 */
export function getTraditionsPerDay(entries: JournalEntry[]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  entries.forEach((entry) => {
    const dateKey = localDayKey(entry.created_at);
    if (!map[dateKey]) map[dateKey] = [];
    if (entry.tradition && !map[dateKey].includes(entry.tradition)) {
      map[dateKey].push(entry.tradition);
    }
    // Limit to 3 traditions per day
    map[dateKey] = map[dateKey].slice(0, 3);
  });
  return map;
}

/**
 * The other voices in an entry's conversation, for the My Journals card.
 *
 * The card already shows the voice the person chose (entry.thinker). This
 * returns the names of the voices that also appear when the conversation is
 * reopened: the single voices the companion brought along the way. Cards from
 * the opening set that the person passed over are not counted: they are no
 * longer part of the saved conversation once a voice is chosen.
 *
 * Returns names in the order they appeared, each once. Entries with no saved
 * conversation (very old ones) return an empty list.
 */
export function getOtherVoiceNames(entry: JournalEntry): string[] {
  const data = entry.conversation_data;
  if (!data || typeof data !== 'object') return [];
  const messages = (data as Partial<ConversationData>).messages;
  if (!Array.isArray(messages)) return [];

  const normalise = (name: string) => name.trim().toLowerCase();
  const seen = new Set<string>();
  if (entry.thinker) seen.add(normalise(entry.thinker));

  const names: string[] = [];
  for (const message of messages) {
    if (message?.type !== 'offered_voice' && message?.type !== 'selected_voice') continue;
    const name = message.voice?.thinker?.trim();
    if (!name || seen.has(normalise(name))) continue;
    seen.add(normalise(name));
    names.push(name);
  }
  return names;
}

/**
 * The companion's last words in an entry's conversation, for the My Journals
 * card of a conversation with no chosen voice.
 *
 * "The companion's words" are its own replies (reflection_acknowledgment),
 * not the opening greeting, the clarifying question or the line that
 * introduces the voice cards. Line breaks are folded into spaces so the card
 * can show the words as one short run of text.
 *
 * Returns null when no such reply has been saved.
 */
export function getCompanionLastWords(entry: JournalEntry): string | null {
  const data = entry.conversation_data;
  if (!data || typeof data !== 'object') return null;
  const messages = (data as Partial<ConversationData>).messages;
  if (!Array.isArray(messages)) return null;

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.type !== 'reflection_acknowledgment') continue;
    const text = typeof message.text === 'string' ? message.text.replace(/\s+/g, ' ').trim() : '';
    if (text) return text;
  }
  return null;
}
