import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateHeightRecords,
  aggregateRecords,
  calculateAgeInfo,
  calculateBmi,
  calculateGoalProgress,
  calculateHealthyWeightRange,
  calculateHeightPeriodStats,
  calculatePeriodStats,
  calculatePetCalories,
  calculateTargetGap,
  calculateWeeklyWeightChangePct,
  getBcsMeta,
  getDaysSinceLastRecord,
  resolveTargetWeightSeries
} from '../www/js/utils/metrics.js';

test('calculateBmi classifies under / normal / over / obese and rejects invalid inputs', () => {
  assert.equal(calculateBmi(0, 170), null);
  assert.equal(calculateBmi(65, 0), null);

  assert.equal(calculateBmi(50, 170, 'zh-TW').statusKey, 'under');
  assert.equal(calculateBmi(65, 170, 'zh-TW').statusKey, 'normal');
  assert.equal(calculateBmi(75, 170, 'zh-TW').statusKey, 'over');
  assert.equal(calculateBmi(85, 170, 'zh-TW').statusKey, 'obese');
  assert.equal(calculateBmi(65, 170, 'zh-TW').bmi, 22.5);
});

test('calculateHealthyWeightRange computes BMI 18.5-24.0 range', () => {
  assert.equal(calculateHealthyWeightRange(0), null);
  const range = calculateHealthyWeightRange(170);
  assert.deepEqual(range, { minKg: 53.5, maxKg: 69.4 });
});

test('calculatePetCalories computes standard RER and DER', () => {
  assert.equal(calculatePetCalories(0, 1.2), null);
  assert.equal(calculatePetCalories(4.5, 0), null);
  const res = calculatePetCalories(4.5, 1.2);
  // RER = round(70 * 4.5^0.75) = 216, DER = round(216 * 1.2) = 259
  assert.equal(res.rer, 216);
  assert.equal(res.der, 259);
});

test('calculateGoalProgress supports weight loss, weight gain, clamping and achievement', () => {
  assert.equal(calculateGoalProgress([], 60), null);
  assert.equal(calculateGoalProgress([{ weight_kg: 70 }], null), null);

  // Weight loss: 70 -> 65 towards 60 = 50%
  const lossHalf = calculateGoalProgress([{ weight_kg: 70 }, { weight_kg: 65 }], 60);
  assert.equal(lossHalf.percent, 50);
  assert.equal(lossHalf.isAchieved, false);

  // Weight loss achieved & overshot: 70 -> 58 towards 60 = 100%
  const lossDone = calculateGoalProgress([{ weight_kg: 70 }, { weight_kg: 58 }], 60);
  assert.equal(lossDone.percent, 100);
  assert.equal(lossDone.isAchieved, true);

  // Weight loss regression clamped to 0%
  const lossRegress = calculateGoalProgress([{ weight_kg: 70 }, { weight_kg: 72 }], 60);
  assert.equal(lossRegress.percent, 0);
  assert.equal(lossRegress.isAchieved, false);

  // Weight gain: 4.0 -> 4.6 towards 5.0 = 60%
  const gain = calculateGoalProgress([{ weight_kg: 4.0 }, { weight_kg: 4.6 }], 5.0);
  assert.equal(gain.percent, 60);
  assert.equal(gain.isAchieved, false);

  // Start equals target
  const exact = calculateGoalProgress([{ weight_kg: 60 }, { weight_kg: 60 }], 60);
  assert.equal(exact.percent, 100);
  assert.equal(exact.isAchieved, true);
});

test('calculatePeriodStats and calculateHeightPeriodStats compute accurate summaries', () => {
  assert.equal(calculatePeriodStats([]), null);
  const stats = calculatePeriodStats([
    { weight_kg: 68.0 },
    { weight_kg: 67.2 },
    { weight_kg: 66.8 }
  ]);
  assert.deepEqual(stats, { count: 3, avg: 67.33, min: 66.8, max: 68, delta: -1.2 });

  assert.equal(calculateHeightPeriodStats([]), null);
  const hStats = calculateHeightPeriodStats([
    { height_cm: 100.0 },
    { height_cm: 103.5 }
  ]);
  assert.deepEqual(hStats, { count: 2, first: 100, latest: 103.5, min: 100, max: 103.5, delta: 3.5 });
});

test('aggregateRecords aggregates day, week, month, and year buckets accurately', () => {
  const nowDate = new Date('2026-06-15T12:00:00Z');
  const recs = [
    { recorded_at: '2026-06-01', weight_kg: 68.0 },
    { recorded_at: '2026-06-03', weight_kg: 67.0 },
    { recorded_at: '2026-06-10', weight_kg: 66.5 }
  ];

  const day = aggregateRecords(recs, 'day', { locale: 'zh-TW', timeZone: 'UTC', nowDate });
  assert.deepEqual(day.values, [68, 67, 66.5]);
  assert.deepEqual(day.labels, ['6/1', '6/3', '6/10']);

  // 2026-06-01 (Mon) & 2026-06-03 (Wed) belong to the same week -> average 67.5
  const week = aggregateRecords(recs, 'week', { locale: 'zh-TW', timeZone: 'UTC', nowDate });
  assert.deepEqual(week.values, [67.5, 66.5]);
  assert.deepEqual(week.bucketCounts, [2, 1]);

  const month = aggregateRecords(recs, 'month', { locale: 'zh-TW', timeZone: 'UTC', nowDate });
  assert.equal(month.values.length, 1);
  assert.equal(month.values[0], 67.17);

  const year = aggregateRecords(recs, 'year', { locale: 'zh-TW', timeZone: 'UTC', nowDate });
  assert.equal(year.values.length, 1);
  assert.equal(year.labels[0], '26年Q2');
});

test('aggregateHeightRecords retains latest measurement per bucket and supports 10-year window', () => {
  const nowDate = new Date('2026-06-15T12:00:00Z');
  const heightRecs = [
    { recorded_at: '2018-03-10', height_cm: 95.0, created_at: '2018-03-10T01:00:00Z' },
    { recorded_at: '2026-06-01', height_cm: 142.0, created_at: '2026-06-01T01:00:00Z' },
    { recorded_at: '2026-06-12', height_cm: 142.8, created_at: '2026-06-12T01:00:00Z' }
  ];

  const month = aggregateHeightRecords(heightRecs, 'month', { locale: 'zh-TW', timeZone: 'UTC', nowDate });
  // 2018 is outside 12m cutoff; June keeps latest measurement (142.8)
  assert.deepEqual(month.values, [142.8]);
  assert.deepEqual(month.bucketCounts, [2]);

  const year = aggregateHeightRecords(heightRecs, 'year', { locale: 'zh-TW', timeZone: 'UTC', nowDate });
  assert.deepEqual(year.values, [95, 142.8]);
});

test('resolveTargetWeightSeries tracks historical effective_date transitions', () => {
  const pointDates = ['2026-01-05', '2026-02-01', '2026-03-15', '2026-04-10'];
  const history = [
    { effective_date: '2026-02-01', target_weight: 65, created_at: '2026-02-01T00:00:00Z' },
    { effective_date: '2026-04-01', target_weight: 62, created_at: '2026-04-01T00:00:00Z' }
  ];
  const series = resolveTargetWeightSeries(pointDates, history);
  assert.deepEqual(series.values, [null, 65, 65, 62]);
  assert.equal(series.hasAnyTarget, true);
});

test('calculateTargetGap handles kg, lb, and achieved states', () => {
  assert.equal(calculateTargetGap(65, null), null);
  const achieved = calculateTargetGap(65, 65, { unit: 'kg', locale: 'zh-TW' });
  assert.equal(achieved.isAchieved, true);
  assert.equal(achieved.gap, 0);

  const over = calculateTargetGap(66.5, 65, { unit: 'kg', locale: 'zh-TW' });
  assert.equal(over.isAchieved, false);
  assert.equal(over.gap, 1.5);
  assert.equal(over.signedWithUnit, '+1.50 kg');
});

test('getBcsMeta classifies WSAVA 1-9 scores and rejects out-of-range values', () => {
  assert.equal(getBcsMeta(0), null);
  assert.equal(getBcsMeta(10), null);
  assert.equal(getBcsMeta(4.5), null);
  assert.equal(getBcsMeta(3, 'zh-TW').score, 3);
  assert.equal(getBcsMeta(5, 'zh-TW').score, 5);
  assert.equal(getBcsMeta(7, 'zh-TW').score, 7);
  assert.equal(getBcsMeta(9, 'zh-TW').score, 9);
});

test('calculateWeeklyWeightChangePct detects >= 5% alert across 1-7d and 8-14d windows', () => {
  assert.equal(calculateWeeklyWeightChangePct([{ recorded_at: '2026-06-01', weight_kg: 4.0 }]), null);

  const alertRes = calculateWeeklyWeightChangePct([
    { recorded_at: '2026-06-01', weight_kg: 4.0 },
    { recorded_at: '2026-06-08', weight_kg: 3.7 }
  ]);
  assert.equal(alertRes.pct, -7.5);
  assert.equal(alertRes.isAlert, true);
  assert.equal(alertRes.daysSpan, 7);

  const mildRes = calculateWeeklyWeightChangePct([
    { recorded_at: '2026-06-01', weight_kg: 4.0 },
    { recorded_at: '2026-06-11', weight_kg: 4.08 }
  ]);
  assert.equal(mildRes.pct, 2);
  assert.equal(mildRes.isAlert, false);
  assert.equal(mildRes.daysSpan, 10);
});

test('calculateAgeInfo and getDaysSinceLastRecord compute calendar intervals accurately', () => {
  const humanAge = calculateAgeInfo('2020-06-15', 'human', '2026-06-15', 'zh-TW');
  assert.equal(humanAge.years, 6);
  assert.equal(humanAge.months, 0);

  const catAge = calculateAgeInfo('2024-06-15', 'cat', '2026-06-15', 'zh-TW');
  assert.equal(catAge.years, 2);
  assert.equal(catAge.humanAgeYears, 24);

  const days = getDaysSinceLastRecord([{ recorded_at: '2026-06-10' }], '2026-06-15');
  assert.equal(days, 5);
});
