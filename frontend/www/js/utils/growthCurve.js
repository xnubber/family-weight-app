// WHO 0–19 歲兒童與青少年「身高對年齡（Height-for-Age）」成長曲線計算引擎
// 參考標準：
// - 0–60 個月：WHO Child Growth Standards (2006)，與台灣衛福部國健署《兒童健康手冊》0–5 歲生長曲線完全一致
// - 61–228 個月（5–19 歲）：WHO Growth Reference Data for 5–19 Years (2007)
// 在 WHO 身高對年齡 LMS 模型中，全年齡段偏態係數 L 均精確等於 1，因此：
//   Z = (height - M) / (M * S)
//   height(Z) = M * (1 + S * Z)

export const WHO_MAX_AGE_MONTHS = 228;
const DAYS_PER_MONTH = 365.25 / 12;

export const WHO_PERCENTILE_Z = Object.freeze({
  p3: -1.88079,
  p15: -1.03643,
  p50: 0,
  p85: 1.03643,
  p97: 1.88079
});

// [ageMonths, M (中位數身高 cm), S (變異係數 CV)]
const WHO_HEIGHT_LMS_BOYS = [
  [0, 49.8842, 0.03795],
  [1, 54.7244, 0.03557],
  [2, 58.4249, 0.03424],
  [3, 61.4292, 0.03328],
  [4, 63.8860, 0.03257],
  [5, 65.9026, 0.03204],
  [6, 67.6236, 0.03165],
  [7, 69.1645, 0.03139],
  [8, 70.5994, 0.03124],
  [9, 71.9687, 0.03117],
  [10, 73.2812, 0.03118],
  [11, 74.5388, 0.03125],
  [12, 75.7488, 0.03137],
  [15, 79.1458, 0.03187],
  [18, 82.2587, 0.03249],
  [21, 85.1348, 0.03319],
  [24, 87.1161, 0.03507],
  [30, 91.9327, 0.03638],
  [36, 96.0835, 0.03766],
  [42, 99.8895, 0.03879],
  [48, 103.3273, 0.03981],
  [54, 106.6668, 0.04073],
  [60, 109.9853, 0.04155],
  [66, 112.9426, 0.04224],
  [72, 115.9509, 0.04278],
  [78, 118.9261, 0.04322],
  [84, 121.7338, 0.04362],
  [90, 124.5378, 0.04400],
  [96, 127.2673, 0.04437],
  [102, 129.9322, 0.04474],
  [108, 132.5677, 0.04512],
  [114, 135.2063, 0.04551],
  [120, 137.7769, 0.04591],
  [126, 140.4404, 0.04632],
  [132, 143.1282, 0.04672],
  [138, 146.0176, 0.04709],
  [144, 149.0866, 0.04741],
  [150, 152.4449, 0.04766],
  [156, 156.0417, 0.04780],
  [162, 159.7294, 0.04780],
  [168, 163.1683, 0.04762],
  [174, 166.2836, 0.04725],
  [180, 168.9721, 0.04670],
  [186, 171.2271, 0.04602],
  [192, 172.9277, 0.04529],
  [198, 174.2229, 0.04457],
  [204, 175.1586, 0.04390],
  [210, 175.7751, 0.04331],
  [216, 176.1436, 0.04281],
  [222, 176.3863, 0.04237],
  [228, 176.5432, 0.04198]
];

const WHO_HEIGHT_LMS_GIRLS = [
  [0, 49.1477, 0.03790],
  [1, 53.6872, 0.03640],
  [2, 57.0673, 0.03568],
  [3, 59.8029, 0.03520],
  [4, 62.0899, 0.03486],
  [5, 64.0301, 0.03463],
  [6, 65.7311, 0.03448],
  [7, 67.2873, 0.03441],
  [8, 68.7498, 0.03440],
  [9, 70.1435, 0.03444],
  [10, 71.4818, 0.03452],
  [11, 72.7710, 0.03464],
  [12, 74.0150, 0.03479],
  [15, 77.5234, 0.03534],
  [18, 80.7079, 0.03600],
  [21, 83.6584, 0.03672],
  [24, 85.7153, 0.03764],
  [30, 90.6797, 0.03893],
  [36, 95.0515, 0.04008],
  [42, 99.0282, 0.04111],
  [48, 102.7312, 0.04202],
  [54, 106.1656, 0.04281],
  [60, 109.4470, 0.04347],
  [66, 112.2442, 0.04400],
  [72, 115.1244, 0.04443],
  [78, 117.9682, 0.04480],
  [84, 120.8087, 0.04513],
  [90, 123.6660, 0.04543],
  [96, 126.5787, 0.04570],
  [102, 129.5129, 0.04593],
  [108, 132.4876, 0.04612],
  [114, 135.4871, 0.04625],
  [120, 138.6104, 0.04632],
  [126, 141.7878, 0.04629],
  [132, 145.0195, 0.04616],
  [138, 148.2096, 0.04590],
  [144, 151.2368, 0.04552],
  [150, 154.0273, 0.04503],
  [156, 156.4048, 0.04445],
  [162, 158.3168, 0.04382],
  [168, 159.7876, 0.04318],
  [174, 160.8693, 0.04257],
  [180, 161.6626, 0.04200],
  [186, 162.1986, 0.04149],
  [192, 162.5484, 0.04103],
  [198, 162.7717, 0.04063],
  [204, 162.9225, 0.04027],
  [210, 163.0309, 0.03995],
  [216, 163.1059, 0.03966],
  [222, 163.1583, 0.03939],
  [228, 163.1945, 0.03915]
];

function parseDateUtcMs(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  const verify = new Date(ms);
  if (verify.getUTCFullYear() !== y || verify.getUTCMonth() + 1 !== m || verify.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

// 計算指定量測日期（YYYY-MM-DD）相對於生日的精確月齡（小數月）
export function calculateAgeMonthsAtDate(birthDateStr, targetDateStr) {
  const birthMs = parseDateUtcMs(birthDateStr);
  const targetMs = parseDateUtcMs(targetDateStr);
  if (birthMs === null || targetMs === null) return null;
  const diffDays = (targetMs - birthMs) / 86400000;
  if (!Number.isFinite(diffDays) || diffDays < 0) return null;
  return diffDays / DAYS_PER_MONTH;
}

// 高精度誤差函數近似（Abramowitz & Stegun 7.1.26，最大誤差 < 1.5e-7）
function erfApprox(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * ax);
  const poly = (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

// 標準常態 Z 分數轉百分位數（0.1 ~ 99.9）
export function zScoreToPercentile(zScore) {
  if (!Number.isFinite(zScore)) return null;
  const cdf = 0.5 * (1 + erfApprox(zScore / Math.SQRT2));
  const rawPct = cdf * 100;
  return Math.max(0.1, Math.min(99.9, Number(rawPct.toFixed(1))));
}

// 取得指定性別與月齡的 WHO 身高對年齡參考參數（線性內插 M, S）
export function getWhoHeightReference(gender, ageMonths) {
  if (gender !== 'male' && gender !== 'female') return null;
  const age = Number(ageMonths);
  if (!Number.isFinite(age) || age < 0 || age > WHO_MAX_AGE_MONTHS) return null;

  const table = gender === 'male' ? WHO_HEIGHT_LMS_BOYS : WHO_HEIGHT_LMS_GIRLS;
  let M = table[0][1];
  let S = table[0][2];

  if (age <= table[0][0]) {
    M = table[0][1];
    S = table[0][2];
  } else if (age >= table[table.length - 1][0]) {
    M = table[table.length - 1][1];
    S = table[table.length - 1][2];
  } else {
    for (let i = 0; i < table.length - 1; i += 1) {
      const [m0, med0, s0] = table[i];
      const [m1, med1, s1] = table[i + 1];
      if (age >= m0 && age <= m1) {
        const ratio = m1 === m0 ? 0 : (age - m0) / (m1 - m0);
        M = med0 + (med1 - med0) * ratio;
        S = s0 + (s1 - s0) * ratio;
        break;
      }
    }
  }

  const heightAtZ = (z) => Number((M * (1 + S * z)).toFixed(1));
  return {
    ageMonths: Number(age.toFixed(2)),
    M,
    S,
    p3: heightAtZ(WHO_PERCENTILE_Z.p3),
    p15: heightAtZ(WHO_PERCENTILE_Z.p15),
    p50: heightAtZ(WHO_PERCENTILE_Z.p50),
    p85: heightAtZ(WHO_PERCENTILE_Z.p85),
    p97: heightAtZ(WHO_PERCENTILE_Z.p97)
  };
}

// 依 WHO 百分位分級
export function classifyGrowthBand(percentile) {
  if (!Number.isFinite(percentile)) return null;
  if (percentile < 3) {
    return {
      key: 'belowP3',
      tone: 'warn',
      badgeClass: 'bg-ochre-100 text-ochre-700 border-ochre-200'
    };
  }
  if (percentile < 15) {
    return {
      key: 'p3To15',
      tone: 'caution',
      badgeClass: 'bg-oat-100 text-ink-700 border-oat-200'
    };
  }
  if (percentile <= 85) {
    return {
      key: 'p15To85',
      tone: 'good',
      badgeClass: 'bg-sage-100 text-sage-700 border-sage-200'
    };
  }
  if (percentile <= 97) {
    return {
      key: 'p85To97',
      tone: 'tall',
      badgeClass: 'bg-sage-50 text-sage-700 border-sage-200'
    };
  }
  return {
    key: 'aboveP97',
    tone: 'veryTall',
    badgeClass: 'bg-clay-50 text-clay-700 border-clay-200'
  };
}

// 評估單筆兒童身高的 WHO 成長曲線指標
export function evaluateChildHeightGrowth({ heightCm, birthDate, gender, recordedAt }) {
  const missingBirthDate = !birthDate || parseDateUtcMs(birthDate) === null;
  const missingGender = gender !== 'male' && gender !== 'female';

  if (missingBirthDate || missingGender) {
    return {
      status: 'missing_profile',
      missingBirthDate,
      missingGender
    };
  }

  const h = Number(heightCm);
  if (!Number.isFinite(h) || h < 20 || h > 300) {
    return { status: 'invalid' };
  }

  const ageMonths = calculateAgeMonthsAtDate(birthDate, recordedAt);
  if (ageMonths === null) {
    return { status: 'invalid' };
  }

  if (ageMonths > WHO_MAX_AGE_MONTHS) {
    return {
      status: 'out_of_range',
      ageMonths: Number(ageMonths.toFixed(1))
    };
  }

  const ref = getWhoHeightReference(gender, ageMonths);
  if (!ref) return { status: 'invalid' };

  const zRaw = (h - ref.M) / (ref.M * ref.S);
  const zScore = Number(zRaw.toFixed(2));
  const percentile = zScoreToPercentile(zRaw);
  const band = classifyGrowthBand(percentile);
  const diffFromP50 = Number((h - ref.p50).toFixed(1));

  return {
    status: 'ok',
    ageMonths: ref.ageMonths,
    heightCm: Number(h.toFixed(1)),
    zScore,
    percentile,
    percentileRounded: Math.round(percentile),
    diffFromP50,
    band,
    ref
  };
}

// 計算年化身高成長速率（cm/年），自動尋找距今至少 30 天以上（優先接近 6–12 個月）的基準量測點
export function calculateAnnualizedHeightVelocity(heightRecords) {
  if (!Array.isArray(heightRecords) || heightRecords.length < 2) return null;

  const valid = heightRecords
    .map((r) => ({
      date: r.recorded_at,
      ms: parseDateUtcMs(r.recorded_at),
      height: Number(r.height_cm)
    }))
    .filter((r) => r.ms !== null && Number.isFinite(r.height))
    .sort((a, b) => a.ms - b.ms);

  if (valid.length < 2) return null;
  const latest = valid[valid.length - 1];
  const earliest = valid[0];
  const totalSpanDays = Math.round((latest.ms - earliest.ms) / 86400000);

  if (totalSpanDays < 30) {
    return {
      insufficientSpan: true,
      spanDays: totalSpanDays
    };
  }

  // 在所有與最新紀錄間隔 >= 30 天的點中，挑選間隔最接近 180~365 天（目標 365 天）的基準點
  const candidates = valid
    .slice(0, -1)
    .map((item) => ({
      ...item,
      spanDays: Math.round((latest.ms - item.ms) / 86400000)
    }))
    .filter((item) => item.spanDays >= 30);

  if (candidates.length === 0) {
    return {
      insufficientSpan: true,
      spanDays: totalSpanDays
    };
  }

  let baseline = candidates[0];
  let bestScore = Math.abs(baseline.spanDays - 365);
  for (let i = 1; i < candidates.length; i += 1) {
    const score = Math.abs(candidates[i].spanDays - 365);
    if (score < bestScore) {
      bestScore = score;
      baseline = candidates[i];
    }
  }

  const deltaCm = Number((latest.height - baseline.height).toFixed(1));
  const cmPerYear = Number(((deltaCm / baseline.spanDays) * 365.25).toFixed(1));

  return {
    insufficientSpan: false,
    cmPerYear,
    deltaCm,
    spanDays: baseline.spanDays,
    fromDate: baseline.date,
    toDate: latest.date
  };
}

// 計算遺傳目標身高（Mid-Parental Target Height）
// 男童：(父身高 + 母身高 + 13) / 2 ± 7.5 cm
// 女童：(父身高 + 母身高 - 13) / 2 ± 6.5 cm
export function calculateGeneticTargetHeight({ gender, fatherHeightCm, motherHeightCm }) {
  if (gender !== 'male' && gender !== 'female') return null;
  const f = Number(fatherHeightCm);
  const m = Number(motherHeightCm);
  if (!Number.isFinite(f) || !Number.isFinite(m)) return null;
  if (f < 100 || f > 250 || m < 100 || m > 250) return null;

  const isMale = gender === 'male';
  const targetCm = Number(((f + m + (isMale ? 13 : -13)) / 2).toFixed(1));
  const marginCm = isMale ? 7.5 : 6.5;
  const minCm = Number((targetCm - marginCm).toFixed(1));
  const maxCm = Number((targetCm + marginCm).toFixed(1));

  const adultRef = getWhoHeightReference(gender, WHO_MAX_AGE_MONTHS);
  let adultPercentile = null;
  if (adultRef) {
    const zAdult = (targetCm - adultRef.M) / (adultRef.M * adultRef.S);
    adultPercentile = zScoreToPercentile(zAdult);
  }

  return {
    targetCm,
    marginCm,
    minCm,
    maxCm,
    adultPercentile
  };
}

// 為圖表日期序列產生對齊該年齡的 WHO P3 / P15 / P50 / P85 / P97 參考曲線陣列
export function buildWhoReferenceSeriesForDates({ birthDate, gender, dates }) {
  const empty = { p3: [], p15: [], p50: [], p85: [], p97: [], hasAnyValidPoint: false };
  if (!birthDate || (gender !== 'male' && gender !== 'female') || !Array.isArray(dates) || dates.length === 0) {
    return empty;
  }

  const p3 = [];
  const p15 = [];
  const p50 = [];
  const p85 = [];
  const p97 = [];
  let hasAnyValidPoint = false;

  for (const dateStr of dates) {
    const ageMonths = calculateAgeMonthsAtDate(birthDate, dateStr);
    const ref = ageMonths !== null ? getWhoHeightReference(gender, ageMonths) : null;
    if (ref) {
      p3.push(ref.p3);
      p15.push(ref.p15);
      p50.push(ref.p50);
      p85.push(ref.p85);
      p97.push(ref.p97);
      hasAnyValidPoint = true;
    } else {
      p3.push(null);
      p15.push(null);
      p50.push(null);
      p85.push(null);
      p97.push(null);
    }
  }

  return { p3, p15, p50, p85, p97, hasAnyValidPoint };
}

export function formatPercentileLabel(percentile, { precise = false } = {}) {
  if (!Number.isFinite(percentile)) return '--';
  if (percentile < 1) return 'P<1';
  if (percentile > 99) return 'P>99';
  if (precise) return `P${percentile.toFixed(1)}`;
  return `P${Math.round(percentile)}`;
}

export function formatZScore(zScore) {
  if (!Number.isFinite(zScore)) return '--';
  const rounded = Number(zScore.toFixed(2));
  if (rounded > 0) return `+${rounded.toFixed(2)}`;
  return rounded.toFixed(2);
}
