/**
 * Which day a moment belongs to, as the person's own phone sees it (PAN-66).
 *
 * My Journals files entries by day. The day has to be the day on the person's
 * clock, not the day in UTC: an entry written at 8:37 PM in California is
 * already "tomorrow" in UTC, and used to show up under the next day.
 *
 * This file is pure logic, so it can be tested with plain Node (see
 * services/__tests__).
 */

/** The local calendar day of a moment, as YYYY-MM-DD. */
export function localDayKey(moment: Date | string): string {
  const date = typeof moment === 'string' ? new Date(moment) : moment;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
