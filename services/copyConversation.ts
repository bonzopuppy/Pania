/**
 * Copying a saved conversation as plain text (long press on its card in My
 * Journals). The text only goes to the device's clipboard: nothing is sent
 * anywhere unless the person pastes it somewhere themselves.
 *
 * Kept free of app imports (types only) so it can be run on its own; the
 * caller hands in the function that writes a conversation out as text.
 */
import type { TranscriptMessage } from './companion';

/**
 * The one switch for this action. Set to false and long press does nothing
 * again; nothing else needs to be removed.
 */
export const COPY_CONVERSATION_ENABLED = true;

// "2026-12-24, 9:41 AM" on the device's own clock
function formatWhen(moment: string): string {
  const date = new Date(moment);
  if (isNaN(date.getTime())) return '';
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}, ${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

/**
 * The whole conversation as plain text, in the same wording the companion
 * itself reads, under one line saying when it was. Null when there is nothing
 * to copy: no saved conversation, or one this device cannot open.
 */
export function conversationAsText(
  entry: { created_at: string; conversation_data?: unknown; unreadable?: boolean },
  writeOut: (messages: TranscriptMessage[]) => string
): string | null {
  if (entry.unreadable) return null;
  const data = entry.conversation_data as { messages?: unknown } | null | undefined;
  if (!data || !Array.isArray(data.messages) || data.messages.length === 0) return null;
  const transcript = writeOut(data.messages as TranscriptMessage[]).trim();
  if (!transcript) return null;
  const when = formatWhen(entry.created_at);
  return `Pania conversation${when ? `, ${when}` : ''}\n\n${transcript}`;
}
