import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WHO_MAX_AGE_MONTHS,
  WHO_PERCENTILE_Z,
  buildWhoReferenceSeriesForDates,
  calculateAgeMonthsAtDate,
  calculateAnnualizedHeightVelocity,
  calculateGeneticTargetHeight,
  classifyGrowthBand,
  evaluateChildHeightGrowth,
  formatPercentileLabel,
  formatZScore,
  getWhoHeightReference,
  zScoreToPercentile
} from '../www/js/utils/growthCurve.js';

test('calculateAgeMonthsAtDate computes accurate fractional months and rejects invalid dates', () => {
  assert.equal(calculateAgeMonthsAtDate('2024-02-30', '2025-02-28'), null);
  assert.equal(calculateAgeMonthsAtDate('2025-06-15', '2025-06-14'), null);
  assert.equal(calculateAgeMonthsAtDate('2024-06-15', '2024-06-15'), 0);

  const oneYear = calculateAgeMonthsAtDate('2024-06-15', '2025-06-15');
  assert.ok(Math.abs(oneYear - 12) < 0.05);
});

test('zScoreToPercentile maps standard normal Z scores accurately and clamps extremes', () => {
  assert.equal(zScoreToPercentile(0), 50);
  assert.ok(Math.abs(zScoreToPercentile(WHO_PERCENTILE_Z.p97) - 97.0) <= 0.1);
  assert.ok(Math.abs(zScoreToPercentile(WHO_PERCENTILE_Z.p3) - 3.0) <= 0.1);
  assert.ok(Math.abs(zScoreToPercentile(WHO_PERCENTILE_Z.p85) - 85.0) <= 0.1);
  assert.equal(zScoreToPercentile(-10), 0.1);
  assert.equal(zScoreToPercentile(10), 99.9);
  assert.equal(zScoreToPercentile(Number.NaN), null);
});

test('getWhoHeightReference matches WHO 0-19y LMS table and linearly interpolates between knots', () => {
  assert.equal(getWhoHeightReference('other', 12), null);
  assert.equal(getWhoHeightReference('male', -1), null);
  assert.equal(getWhoHeightReference('female', WHO_MAX_AGE_MONTHS + 0.1), null);

  const boy0 = getWhoHeightReference('male', 0);
  assert.equal(boy0.p50, 49.9);
  assert.ok(boy0.p3 < boy0.p15 && boy0.p15 < boy0.p50 && boy0.p50 < boy0.p85 && boy0.p85 < boy0.p97);

  const girl60 = getWhoHeightReference('female', 60);
  assert.equal(girl60.p50, 109.4);

  // Midpoint interpolation between 24m and 30m -> 27m
  const boy24 = getWhoHeightReference('male', 24);
  const boy27 = getWhoHeightReference('male', 27);
  const boy30 = getWhoHeightReference('male', 30);
  assert.ok(boy27.M > boy24.M && boy27.M < boy30.M);
  assert.ok(Math.abs(boy27.M - (boy24.M + boy30.M) / 2) < 1e-6);

  // Adult 19y boys median > girls median
  const boy19y = getWhoHeightReference('male', 228);
  const girl19y = getWhoHeightReference('female', 228);
  assert.ok(boy19y.p50 > girl19y.p50);
});

test('classifyGrowthBand maps percentile ranges to exact growth bands', () => {
  assert.equal(classifyGrowthBand(2.5).key, 'belowP3');
  assert.equal(classifyGrowthBand(10).key, 'p3To15');
  assert.equal(classifyGrowthBand(50).key, 'p15To85');
  assert.equal(classifyGrowthBand(90).key, 'p85To97');
  assert.equal(classifyGrowthBand(98.5).key, 'aboveP97');
});

test('evaluateChildHeightGrowth handles ok, missing_profile, out_of_range, and invalid cases', () => {
  const missing = evaluateChildHeightGrowth({ heightCm: 110, birthDate: null, gender: null, recordedAt: '2026-06-15' });
  assert.equal(missing.status, 'missing_profile');
  assert.equal(missing.missingBirthDate, true);
  assert.equal(missing.missingGender, true);

  const adult = evaluateChildHeightGrowth({
    heightCm: 175,
    birthDate: '2000-01-01',
    gender: 'male',
    recordedAt: '2026-06-15'
  });
  assert.equal(adult.status, 'out_of_range');

  const invalidHeight = evaluateChildHeightGrowth({
    heightCm: 10,
    birthDate: '2021-06-15',
    gender: 'male',
    recordedAt: '2026-06-15'
  });
  assert.equal(invalidHeight.status, 'invalid');

  // 5-year-old boy right at WHO P50 (~110.0 cm)
  const ok = evaluateChildHeightGrowth({
    heightCm: 110.0,
    birthDate: '2021-06-15',
    gender: 'male',
    recordedAt: '2026-06-15'
  });
  assert.equal(ok.status, 'ok');
  assert.ok(Math.abs(ok.zScore) < 0.05);
  assert.ok(Math.abs(ok.percentile - 50) <= 1.5);
  assert.equal(ok.band.key, 'p15To85');
});

test('calculateAnnualizedHeightVelocity requires >= 30d span and chooses baseline nearest 365 days', () => {
  assert.equal(calculateAnnualizedHeightVelocity([{ recorded_at: '2026-06-01', height_cm: 110 }]), null);

  const tooShort = calculateAnnualizedHeightVelocity([
    { recorded_at: '2026-06-01', height_cm: 110 },
    { recorded_at: '2026-06-20', height_cm: 110.5 }
  ]);
  assert.equal(tooShort.insufficientSpan, true);
  assert.equal(tooShort.spanDays, 19);

  const velocity = calculateAnnualizedHeightVelocity([
    { recorded_at: '2024-06-15', height_cm: 100.0 },
    { recorded_at: '2025-06-15', height_cm: 106.5 },
    { recorded_at: '2026-06-15', height_cm: 112.5 }
  ]);
  assert.equal(velocity.insufficientSpan, false);
  assert.equal(velocity.fromDate, '2025-06-15');
  assert.equal(velocity.toDate, '2026-06-15');
  assert.equal(velocity.deltaCm, 6);
  assert.equal(velocity.cmPerYear, 6);
});

test('calculateGeneticTargetHeight applies Mid-Parental Height formulas for boys and girls', () => {
  assert.equal(calculateGeneticTargetHeight({ gender: 'male', fatherHeightCm: 80, motherHeightCm: 160 }), null);

  // Boy: (175 + 162 + 13) / 2 = 175.0 ± 7.5
  const boy = calculateGeneticTargetHeight({ gender: 'male', fatherHeightCm: 175, motherHeightCm: 162 });
  assert.equal(boy.targetCm, 175);
  assert.equal(boy.marginCm, 7.5);
  assert.equal(boy.minCm, 167.5);
  assert.equal(boy.maxCm, 182.5);
  assert.ok(boy.adultPercentile > 0 && boy.adultPercentile < 100);

  // Girl: (175 + 162 - 13) / 2 = 162.0 ± 6.5
  const girl = calculateGeneticTargetHeight({ gender: 'female', fatherHeightCm: 175, motherHeightCm: 162 });
  assert.equal(girl.targetCm, 162);
  assert.equal(girl.marginCm, 6.5);
  assert.equal(girl.minCm, 155.5);
  assert.equal(girl.maxCm, 168.5);
});

test('buildWhoReferenceSeriesForDates builds aligned P3-P97 arrays and formats labels', () => {
  const series = buildWhoReferenceSeriesForDates({
    birthDate: '2022-06-15',
    gender: 'female',
    dates: ['2022-01-01', '2023-06-15', '2024-06-15']
  });
  assert.equal(series.hasAnyValidPoint, true);
  assert.equal(series.p50[0], null); // before birth
  assert.ok(series.p50[1] > 70 && series.p50[2] > series.p50[1]);

  assert.equal(formatPercentileLabel(0.5), 'P<1');
  assert.equal(formatPercentileLabel(99.5), 'P>99');
  assert.equal(formatPercentileLabel(63.4), 'P63');
  assert.equal(formatPercentileLabel(63.4, { precise: true }), 'P63.4');
  assert.equal(formatZScore(0.456), '+0.46');
  assert.equal(formatZScore(-1.2), '-1.20');
  assert.equal(formatZScore(0), '0.00');
});
