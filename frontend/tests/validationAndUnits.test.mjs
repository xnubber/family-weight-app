import test from 'node:test';
import assert from 'node:assert/strict';

import {
  displayToKg,
  formatWeight,
  formatWeightDelta,
  kgToDisplay
} from '../www/js/utils/units.js';
import {
  addCalendarYears,
  adjustWeightInputValue,
  checkWeightAnomaly,
  computePetHoldWeight,
  isValidFamilyCode,
  parseBirthDateParts,
  parseHeightValue,
  parseWeightValue,
  sanitizeHeightInputValue,
  sanitizeWeightInputValue,
  validateHistoryDateRange
} from '../www/js/utils/validation.js';

test('unit conversions convert cleanly between kg and lb', () => {
  assert.equal(kgToDisplay(65, 'kg'), 65);
  assert.equal(kgToDisplay(10, 'lb'), 22.05);
  assert.equal(displayToKg(22.05, 'lb'), 10);
  assert.equal(formatWeight(65.2, { unit: 'kg' }), '65.20 kg');
  assert.equal(formatWeight(10, { unit: 'lb', trimTrailingZeros: true }), '22.05 lb');
  assert.equal(formatWeightDelta(-0.5, { unit: 'kg' }), '-0.50 kg');
  assert.equal(formatWeightDelta(0, { unit: 'kg', withUnit: false }), '0.00');
});

test('sanitizeWeightInputValue and parseWeightValue handle full-width symbols and bounds', () => {
  assert.equal(sanitizeWeightInputValue('６５．２５８', { unit: 'kg' }), '65.25');
  assert.equal(sanitizeWeightInputValue('.5', { unit: 'kg' }), '0.5');
  assert.equal(sanitizeWeightInputValue('0065.1', { unit: 'kg' }), '65.1');

  const okKg = parseWeightValue('65.25', { required: true, unit: 'kg' });
  assert.equal(okKg.value, 65.25);
  assert.equal(okKg.displayValue, 65.25);

  const okLb = parseWeightValue('110.23', { required: true, unit: 'lb' });
  assert.equal(okLb.value, 50);

  const emptyReq = parseWeightValue('', { required: true, unit: 'kg' });
  assert.ok(emptyReq.error);

  const tooBig = parseWeightValue('600', { required: true, unit: 'kg' });
  assert.ok(tooBig.error);

  const badFormat = parseWeightValue('65.123', { required: true, unit: 'kg' });
  assert.ok(badFormat.error);
});

test('sanitizeHeightInputValue and parseHeightValue enforce 20-300 cm with at most 1 decimal', () => {
  assert.equal(sanitizeHeightInputValue('１２３．４５'), '123.4');
  assert.equal(parseHeightValue('123.4').value, 123.4);
  assert.ok(parseHeightValue('15').error);
  assert.ok(parseHeightValue('310').error);
  assert.ok(parseHeightValue('120.45').error);
  assert.equal(parseHeightValue('').value, null);
});

test('adjustWeightInputValue avoids floating point drift and respects fallback & bounds', () => {
  assert.equal(adjustWeightInputValue('65.1', 0.1, { unit: 'kg' }), '65.2');
  assert.equal(adjustWeightInputValue('65.2', -0.1, { unit: 'kg' }), '65.1');
  assert.equal(adjustWeightInputValue('', -0.5, { fallbackDisplayValue: 60, unit: 'kg' }), '59.5');
  assert.equal(adjustWeightInputValue('0.1', -1, { unit: 'kg' }), '0.1');
  assert.equal(adjustWeightInputValue('500', 5, { unit: 'kg' }), '500');
});

test('computePetHoldWeight performs exact decimal subtraction and validates order', () => {
  assert.equal(computePetHoldWeight('', '68.5').status, 'incomplete');
  assert.equal(computePetHoldWeight('68.0', '68.5', { unit: 'kg' }).status, 'error');

  // 72.85 - 68.5 = 4.35 without IEEE-754 4.349999999999994 artifact
  const res = computePetHoldWeight('72.85', '68.5', { unit: 'kg' });
  assert.equal(res.status, 'ok');
  assert.equal(res.displayValue, 4.35);
  assert.equal(res.inputValue, '4.35');
  assert.equal(res.kgValue, 4.35);
});

test('checkWeightAnomaly flags huge jumps and never leaks numbers in privacy mode', () => {
  const member = { name: '小明', type: 'human' };
  assert.equal(checkWeightAnomaly({ member, weightKg: 66, latestWeightKg: 65, unit: 'kg' }), null);

  const visibleWarn = checkWeightAnomaly({ member, weightKg: 100, latestWeightKg: 65, isHidden: false, unit: 'kg' });
  assert.ok(visibleWarn && visibleWarn.includes('100'));

  const hiddenWarn = checkWeightAnomaly({ member, weightKg: 100, latestWeightKg: 65, isHidden: true, unit: 'kg' });
  assert.ok(hiddenWarn);
  assert.equal(hiddenWarn.includes('100'), false);
  assert.equal(hiddenWarn.includes('65'), false);

  const catOutOfRange = checkWeightAnomaly({ member: { name: '橘貓', type: 'cat' }, weightKg: 30, unit: 'kg' });
  assert.ok(catOutOfRange);
});

test('parseBirthDateParts, addCalendarYears, validateHistoryDateRange and isValidFamilyCode', () => {
  assert.deepEqual(parseBirthDateParts('', '', ''), { value: null });
  assert.deepEqual(parseBirthDateParts('２０２４', '２', '２９'), { value: '2024-02-29' });
  assert.ok(parseBirthDateParts('2023', '2', '29').error);
  assert.ok(parseBirthDateParts('2024', '2', '').error);

  assert.equal(addCalendarYears('2024-02-29', 1), '2025-02-28');
  assert.equal(addCalendarYears('2025-06-15', 1), '2026-06-15');

  const okRange = validateHistoryDateRange('2025-06-15', '2026-06-15', '2026-06-15');
  assert.deepEqual(okRange, { startDate: '2025-06-15', endDate: '2026-06-15' });
  assert.ok(validateHistoryDateRange('2025-06-14', '2026-06-15', '2026-06-15').error);
  assert.ok(validateHistoryDateRange('2026-06-16', '2026-06-15', '2026-06-15').error);
  assert.ok(validateHistoryDateRange('2026-06-01', '2026-06-20', '2026-06-15').error);

  assert.equal(isValidFamilyCode('my-family-2026'), false);
  assert.equal(isValidFamilyCode('short'), false);
  assert.equal(isValidFamilyCode('fam-a1b2c3d4e5f67890'), true);
});
