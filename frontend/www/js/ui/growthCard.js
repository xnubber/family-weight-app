// 小孩身高成長曲線指標卡（供統計頁與個人資訊面板共用，嚴格遵守無 innerHTML／無 inline style）
import { createEl } from '../utils/dom.js';
import { createIcon } from '../utils/icons.js';
import { formatHeightCm, formatHeightDeltaCm, getLocalTodayDate } from '../utils/metrics.js';
import {
  calculateAnnualizedHeightVelocity,
  calculateGeneticTargetHeight,
  evaluateChildHeightGrowth,
  formatPercentileLabel,
  formatZScore
} from '../utils/growthCurve.js';
import { t } from '../utils/i18n.js';

function formatAgeMonthsCompact(ageMonths) {
  if (!Number.isFinite(ageMonths) || ageMonths < 0) return '';
  const totalMonths = Math.floor(ageMonths);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  if (years === 0) return t('growth.ageMonthsOnly', { months: totalMonths });
  if (months === 0) return t('growth.ageYearsOnly', { years });
  return t('growth.ageYearsMonths', { years, months });
}

function getGenderLabel(gender) {
  if (gender === 'male') return t('gender.male');
  if (gender === 'female') return t('gender.female');
  return t('common.unset');
}

function createGrowthMetricTile(labelText, primaryText, subText, primaryClass = 'text-ink', onClick = null) {
  const tag = typeof onClick === 'function' ? 'button' : 'div';
  const tile = createEl(
    tag,
    `bg-oat-50 border border-oat-200/70 rounded-xl px-2.5 py-2 text-center min-w-0 flex flex-col items-center justify-center ${
      typeof onClick === 'function' ? 'hover:bg-oat-100/80 transition w-full' : ''
    }`.trim()
  );
  if (typeof onClick === 'function') {
    tile.type = 'button';
    tile.onclick = onClick;
  }
  tile.append(
    createEl('div', 'text-[11px] text-ink-400 leading-tight truncate max-w-full', labelText),
    createEl('div', `text-fluid-metric font-semibold tabular-nums mt-0.5 whitespace-nowrap ${primaryClass}`, primaryText)
  );
  if (subText) {
    tile.appendChild(
      createEl('div', 'text-[11px] text-ink-400 tabular-nums mt-0.5 leading-tight truncate max-w-full', subText)
    );
  }
  return tile;
}

export function buildChildGrowthCard({
  member,
  heightRecords = [],
  onCompleteProfile = null,
  variant = 'card'
}) {
  if (!member || member.type !== 'human' || !member.track_height) {
    return null;
  }

  const isEmbedded = variant === 'embedded';
  const wrapClass = isEmbedded
    ? 'space-y-2.5'
    : 'journal-card p-3.5 rounded-2xl space-y-2.5';

  const latestRec = Array.isArray(heightRecords) && heightRecords.length > 0
    ? heightRecords[heightRecords.length - 1]
    : null;
  const heightCm = latestRec ? Number(latestRec.height_cm) : (member.height_cm !== null && member.height_cm !== undefined ? Number(member.height_cm) : null);
  const recordedAt = latestRec?.recorded_at || getLocalTodayDate();

  const missingBirthDate = !member.birth_date;
  const missingGender = member.gender !== 'male' && member.gender !== 'female';

  // 若缺少生日或生理性別，顯示清楚引導卡讓家長一鍵補齊
  if (missingBirthDate || missingGender) {
    const card = createEl('div', wrapClass);
    const head = createEl('div', 'flex items-center justify-between gap-2');
    const titleWrap = createEl('span', 'font-medium text-sage-700 text-xs inline-flex items-center gap-1.5');
    titleWrap.append(
      createIcon('leaf', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', t('growth.cardTitle'))
    );
    head.append(
      titleWrap,
      createEl('span', 'text-[11px] px-2 py-0.5 rounded-full bg-oat-100 text-ink-500 border border-oat-200 whitespace-nowrap', 'WHO 0–19y')
    );

    const hintKey = missingBirthDate && missingGender
      ? 'growth.missingBothHint'
      : missingBirthDate
        ? 'growth.missingBirthHint'
        : 'growth.missingGenderHint';

    card.append(
      head,
      createEl('p', 'text-xs text-ink-500 leading-relaxed', t(hintKey))
    );

    if (typeof onCompleteProfile === 'function') {
      const targetField = missingGender ? 'gender' : 'birth_date';
      const actionBtn = createEl(
        'button',
        'w-full py-2 rounded-xl bg-sage-50 hover:bg-sage-100/80 border border-sage-200 text-sage-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition',
        t('growth.completeProfileBtn')
      );
      actionBtn.type = 'button';
      actionBtn.onclick = () => onCompleteProfile(targetField);
      card.appendChild(actionBtn);
    }

    return card;
  }

  // 尚未有任何身高數值時
  if (heightCm === null || !Number.isFinite(heightCm)) {
    const geneticOnly = calculateGeneticTargetHeight({
      gender: member.gender,
      fatherHeightCm: member.father_height_cm,
      motherHeightCm: member.mother_height_cm
    });
    if (!geneticOnly) return null;

    const card = createEl('div', wrapClass);
    const head = createEl('div', 'flex items-center justify-between gap-2');
    const titleWrap = createEl('span', 'font-medium text-sage-700 text-xs inline-flex items-center gap-1.5');
    titleWrap.append(
      createIcon('leaf', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', t('growth.cardTitle'))
    );
    head.append(titleWrap);
    const geneticRow = createEl('div', 'flex flex-wrap justify-between items-baseline gap-2 text-xs text-ink-500');
    geneticRow.append(
      createEl('span', '', t('growth.geneticTargetTitle')),
      createEl(
        'strong',
        'text-ink font-semibold tabular-nums whitespace-nowrap',
        `${geneticOnly.targetCm.toFixed(1)} ± ${geneticOnly.marginCm} cm`
      )
    );
    card.append(head, geneticRow);
    return card;
  }

  const evalRes = evaluateChildHeightGrowth({
    heightCm,
    birthDate: member.birth_date,
    gender: member.gender,
    recordedAt
  });

  if (evalRes.status === 'out_of_range') {
    const card = createEl('div', wrapClass);
    const head = createEl('div', 'flex items-center justify-between gap-2');
    const titleWrap = createEl('span', 'font-medium text-sage-700 text-xs inline-flex items-center gap-1.5');
    titleWrap.append(
      createIcon('leaf', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', t('growth.cardTitle'))
    );
    head.append(
      titleWrap,
      createEl('span', 'text-[11px] px-2 py-0.5 rounded-full bg-oat-100 text-ink-500 border border-oat-200 whitespace-nowrap', 'WHO 0–19y')
    );
    card.append(
      head,
      createEl('p', 'text-xs text-ink-500 leading-relaxed', t('growth.outOfRangeHint'))
    );
    return card;
  }

  if (evalRes.status !== 'ok') {
    return null;
  }

  const velocity = calculateAnnualizedHeightVelocity(heightRecords);
  const genetic = calculateGeneticTargetHeight({
    gender: member.gender,
    fatherHeightCm: member.father_height_cm,
    motherHeightCm: member.mother_height_cm
  });

  const card = createEl('div', wrapClass);

  // 1. 標題列與 WHO 區間分級膠囊
  const header = createEl('div', 'flex flex-wrap items-center justify-between gap-1.5');
  const titleBlock = createEl('div', 'min-w-0');
  const titleLine = createEl('div', 'font-medium text-sage-700 text-xs inline-flex items-center gap-1.5');
  titleLine.append(
    createIcon('leaf', 'w-3.5 h-3.5 shrink-0'),
    createEl('span', '', t('growth.cardTitle'))
  );
  const metaText = `${getGenderLabel(member.gender)} · ${formatAgeMonthsCompact(evalRes.ageMonths)}`;
  titleBlock.append(
    titleLine,
    createEl('div', 'text-[11px] text-ink-400 tabular-nums mt-0.5', metaText)
  );

  const pctLabel = formatPercentileLabel(evalRes.percentile);
  const bandLabel = t(`growth.band.${evalRes.band.key}`);
  const badge = createEl(
    'span',
    `text-xs font-semibold px-2.5 py-0.5 rounded-full border tabular-nums whitespace-nowrap ${evalRes.band.badgeClass}`,
    `${pctLabel} · ${bandLabel}`
  );
  header.append(titleBlock, badge);

  // 2. 百分位視覺進度條（原生 <progress>，完全無 inline style）
  const progressWrap = createEl('div', 'space-y-1');
  const scaleLabels = createEl('div', 'flex items-center justify-between text-[11px] text-ink-400 tabular-nums');
  scaleLabels.append(
    createEl('span', '', `P3 (${evalRes.ref.p3} cm)`),
    createEl('span', 'font-medium text-ink-500', `P50 (${evalRes.ref.p50} cm)`),
    createEl('span', '', `P97 (${evalRes.ref.p97} cm)`)
  );
  const progressEl = document.createElement('progress');
  progressEl.className = 'goal-progress';
  progressEl.max = 100;
  progressEl.value = Math.max(1, Math.min(99, Math.round(evalRes.percentile)));
  progressEl.setAttribute('aria-label', `${t('growth.percentileLabel')} ${pctLabel}`);
  progressWrap.append(scaleLabels, progressEl);

  // 3. 四項核心指標（2 × 2 格狀）
  const grid = createEl('div', 'grid grid-cols-2 gap-2');

  // (a) 百分位與 Z 分數
  grid.appendChild(
    createGrowthMetricTile(
      t('growth.percentileZLabel'),
      formatPercentileLabel(evalRes.percentile, { precise: true }),
      `Z ${formatZScore(evalRes.zScore)}`,
      'text-sage-700'
    )
  );

  // (b) 同齡中位數 P50 差值
  const diffStr = evalRes.diffFromP50 === 0
    ? t('growth.equalP50')
    : formatHeightDeltaCm(evalRes.diffFromP50);
  const diffColor = evalRes.diffFromP50 >= 0 ? 'text-sage-700' : 'text-ink-700';
  grid.appendChild(
    createGrowthMetricTile(
      t('growth.p50DiffLabel'),
      diffStr,
      t('growth.p50RefSub', { value: formatHeightCm(evalRes.ref.p50) }),
      diffColor
    )
  );

  // (c) 年化成長速率（cm/年）
  let velPrimary = '--';
  let velSub = t('growth.velocityNeedTwo');
  let velClass = 'text-ink-400';
  if (velocity && !velocity.insufficientSpan) {
    const sign = velocity.cmPerYear > 0 ? '+' : '';
    velPrimary = `${sign}${velocity.cmPerYear.toFixed(1)} ${t('growth.cmPerYearUnit')}`;
    velSub = t('growth.velocitySpanDays', { days: velocity.spanDays });
    velClass = velocity.cmPerYear >= 0 ? 'text-sage-700' : 'text-ink-700';
  } else if (velocity?.insufficientSpan) {
    velSub = t('growth.velocityNeed30Days');
  }
  grid.appendChild(
    createGrowthMetricTile(t('growth.velocityLabel'), velPrimary, velSub, velClass)
  );

  // (d) 遺傳目標身高（Mid-Parental Height）
  if (genetic) {
    const adultPctSub = genetic.adultPercentile !== null
      ? t('growth.geneticAdultSub', {
          min: genetic.minCm.toFixed(0),
          max: genetic.maxCm.toFixed(0),
          pct: formatPercentileLabel(genetic.adultPercentile)
        })
      : `${genetic.minCm.toFixed(0)}–${genetic.maxCm.toFixed(0)} cm`;
    grid.appendChild(
      createGrowthMetricTile(
        t('growth.geneticTargetTitle'),
        `${genetic.targetCm.toFixed(1)} cm`,
        adultPctSub,
        'text-ink'
      )
    );
  } else {
    grid.appendChild(
      createGrowthMetricTile(
        t('growth.geneticTargetTitle'),
        t('common.unset'),
        t('growth.geneticUnsetHint'),
        'text-ink-400',
        typeof onCompleteProfile === 'function' ? () => onCompleteProfile('parent_heights') : null
      )
    );
  }

  // 4. 標準依據小註腳
  const footnote = createEl('p', 'text-[11px] text-ink-400 leading-snug', t('growth.standardFootnote'));

  card.append(header, progressWrap, grid, footnote);
  return card;
}
