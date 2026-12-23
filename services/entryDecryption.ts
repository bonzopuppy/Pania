/**
 * Turning a stored journal entry back into readable text.
 *
 * Pure logic with no React Native or Expo imports, so it can be tested with
 * plain Node (see services/__tests__).
 */
import type { JournalEntry } from './supabase';

/**
 * Whether a stored value is our ciphertext rather than plain text.
 * Encrypted values are base64 of [12-byte nonce][ciphertext][16-byte tag]:
 * at least 40 characters, a multiple of 4 long, base64 alphabet only.
 * Entries from before encryption are ordinary sentences and do not match.
 */
export function looksEncrypted(value: string): boolean {
  if (value.length < 40 || value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

type Decrypt = (ciphertext: string) => Promise<string>;

/**
 * Decrypts an entry's sensitive fields.
 *
 * `decrypt` is null when no key is available on this device. A field that is
 * encrypted but cannot be opened is blanked, never passed on as if it were
 * the person's words, and the entry is marked `unreadable`.
 */
export async function decryptEntryWith(entry: JournalEntry, decrypt: Decrypt | null): Promise<JournalEntry> {
  const result: Record<string, unknown> = { ...entry };
  let unreadable = false;

  const open = async (value: string): Promise<string | null> => {
    if (!decrypt) return null;
    try {
      return await decrypt(value);
    } catch {
      return null;
    }
  };

  for (const field of ['user_input', 'clarification', 'notes'] as const) {
    const value = result[field];
    if (typeof value === 'string' && looksEncrypted(value)) {
      const plain = await open(value);
      if (plain === null) {
        unreadable = true;
        // user_input is a required string; the others may be empty.
        result[field] = field === 'user_input' ? '' : null;
      } else {
        result[field] = plain;
      }
    }
  }

  // conversation_data is encrypted as a string; the old format is an object or a JSON string.
  const convData = result.conversation_data;
  if (typeof convData === 'string') {
    if (looksEncrypted(convData)) {
      const plain = await open(convData);
      let parsed: unknown = null;
      if (plain !== null) {
        try {
          parsed = JSON.parse(plain);
        } catch {
          parsed = null;
        }
      }
      if (parsed === null) unreadable = true;
      result.conversation_data = parsed;
    } else {
      // Old unencrypted entry: column changed from JSONB to TEXT, so parse it back
      try {
        result.conversation_data = JSON.parse(convData);
      } catch {
        // Not valid JSON, leave as-is
      }
    }
  }

  if (unreadable) result.unreadable = true;
  return result as JournalEntry;
}
