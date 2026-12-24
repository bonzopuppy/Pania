/**
 * What the profile page keeps so its Voices card does not make the page jump
 * (PAN-67).
 *
 * Two things, neither of them private text:
 *  - the entries from the last time the page loaded, kept only while the app
 *    is open, so a second visit shows the card at once;
 *  - how tall the card was the last time it was shown (0 if there was none),
 *    kept on the phone, so the placeholder can hold exactly that much room.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { JournalEntry } from './journal';

const HEIGHT_KEY = '@pania_voices_card_height';

let lastEntries: { userId: string; entries: JournalEntry[] } | null = null;
let lastHeight: number | null = null;

// Read once, as soon as the app loads this file, so the answer is ready by the
// time the profile page opens.
const heightRead: Promise<void> = AsyncStorage.getItem(HEIGHT_KEY)
  .then((value) => {
    const height = value === null ? NaN : Number(value);
    if (lastHeight === null && Number.isFinite(height) && height >= 0) lastHeight = height;
  })
  .catch(() => {});

/** The card's last height if it is already known; null if not known (yet). */
export function knownVoicesCardHeight(): number | null {
  return lastHeight;
}

/** The card's last height, waiting for the phone's storage if need be. */
export async function readVoicesCardHeight(): Promise<number | null> {
  await heightRead;
  return lastHeight;
}

export function rememberVoicesCardHeight(height: number): void {
  const rounded = Math.round(height);
  if (rounded === lastHeight) return;
  lastHeight = rounded;
  AsyncStorage.setItem(HEIGHT_KEY, String(rounded)).catch(() => {});
}

export function lastLoadedEntries(userId: string): JournalEntry[] | null {
  return lastEntries && lastEntries.userId === userId ? lastEntries.entries : null;
}

export function rememberLoadedEntries(userId: string, entries: JournalEntry[]): void {
  lastEntries = { userId, entries };
}

/** On sign-out or account deletion: the next person starts with nothing held. */
export function forgetVoicesCard(): void {
  lastEntries = null;
  lastHeight = null;
  AsyncStorage.removeItem(HEIGHT_KEY).catch(() => {});
}
