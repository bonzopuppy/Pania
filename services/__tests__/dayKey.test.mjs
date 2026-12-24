// Run with: npm test   (needs Node 22.18+ / 23.6+, which runs .ts files directly)
// The time zone is set before any date is made, so these run the same anywhere.
process.env.TZ = 'America/Los_Angeles';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { localDayKey } = await import('../dayKey.ts');

test('an evening entry stays on the day it was written', () => {
  // 8:37 PM on 22 December in California is already 23 December in UTC.
  assert.equal(localDayKey('2026-12-23T04:37:00.000Z'), '2026-12-22');
  assert.equal(localDayKey('2026-12-23T06:14:00.000Z'), '2026-12-22');
});

test('a morning entry is on its own day', () => {
  assert.equal(localDayKey('2026-12-23T17:00:00.000Z'), '2026-12-23');
});

test('just before and just after midnight fall on different days', () => {
  assert.equal(localDayKey('2026-12-23T07:59:59.000Z'), '2026-12-22');
  assert.equal(localDayKey('2026-12-23T08:00:00.000Z'), '2026-12-23');
});

test('a calendar day picked on the phone matches entries written that evening', () => {
  const pickedDay = new Date(2026, 11, 22); // midnight local, as the calendar makes it
  assert.equal(localDayKey(pickedDay), localDayKey('2026-12-23T04:37:00.000Z'));
});

test('single-digit months and days are padded', () => {
  assert.equal(localDayKey(new Date(2027, 0, 5, 23, 30)), '2027-01-05');
});
