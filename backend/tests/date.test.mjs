import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatDateInTimeZone,
  getTwoYearsAgoDate,
  isValidBirthDate,
  isValidRecordedDate,
  resolveValidTimeZone
} from '../src/utils/date.js';

test('resolveValidTimeZone validates IANA names and falls back to UTC', () => {
  assert.equal(resolveValidTimeZone('Asia/Taipei'), 'Asia/Taipei');
  assert.equal(resolveValidTimeZone('America/New_York'), 'America/New_York');
  assert.equal(resolveValidTimeZone('Invalid/Zone'), 'UTC');
  assert.equal(resolveValidTimeZone(''), 'UTC');
  assert.equal(resolveValidTimeZone(null), 'UTC');
  assert.equal(resolveValidTimeZone('A'.repeat(100)), 'UTC');
});

test('formatDateInTimeZone converts instants across timezone boundaries accurately', () => {
  // 2026-06-15 20:00:00 UTC -> 2026-06-16 in Asia/Taipei (+8), 2026-06-15 in America/Los_Angeles (-7)
  const instant = new Date('2026-06-15T20:00:00Z');
  assert.equal(formatDateInTimeZone(instant, 'UTC'), '2026-06-15');
  assert.equal(formatDateInTimeZone(instant, 'Asia/Taipei'), '2026-06-16');
  assert.equal(formatDateInTimeZone(instant, 'America/Los_Angeles'), '2026-06-15');
});

test('getTwoYearsAgoDate returns valid YYYY-MM-DD roughly two years prior', () => {
  const cutoff = getTwoYearsAgoDate('Asia/Taipei');
  assert.match(cutoff, /^\d{4}-\d{2}-\d{2}$/);
  const diffDays = (Date.now() - Date.parse(`${cutoff}T00:00:00Z`)) / 86400000;
  assert.ok(diffDays >= 728 && diffDays <= 735, `Expected ~731 days diff, got ${diffDays}`);
});

test('isValidRecordedDate and isValidBirthDate validate calendar dates and bounds', () => {
  assert.equal(isValidRecordedDate('2024-02-29'), true);
  assert.equal(isValidRecordedDate('2023-02-29'), false);
  assert.equal(isValidRecordedDate('1999-12-31'), false);
  assert.equal(isValidRecordedDate('2099-01-01'), false);
  assert.equal(isValidRecordedDate('not-a-date'), false);

  assert.equal(isValidBirthDate('1950-08-20'), true);
  assert.equal(isValidBirthDate('1899-12-31'), false);
  assert.equal(isValidBirthDate('2024-02-29'), true);
  assert.equal(isValidBirthDate('2023-02-29'), false);
  assert.equal(isValidBirthDate('2099-01-01'), false);
});
