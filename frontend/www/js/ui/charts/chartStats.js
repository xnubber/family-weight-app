// 統計摘要卡片模組（體重與小孩身高統計摘要、目標體重進度條、隱私狀態橫幅與 WHO 成長曲線卡）
import { createEl, showToast } from '../../utils/dom.js';
import { createIcon } from '../../utils/icons.js';
import { requestMemberUnlock, openRecordModal, openProfileModal } from '../modals.js';
import { buildChildGrowthCard } from '../growthCard.js';
import {
  MASKED_WEIGHT,
  isMemberPrivacyEnabled,
  isMemberWeightHidden,
  lockMember,
  memberHasPrivacyPin
} from '../../utils/privacy.js';
import {
  calculatePeriodStats,
  calculateHeightPeriodStats,
  calculateGoalProgress,
  formatHeightCm,
  formatHeightDeltaCm,
  getDaysSinceLastRecord
} from '../../utils/metrics.js';
import { t } from '../../utils/i18n.js';
import {
  formatWeight,
  formatWeightDelta,
  getWeightUnitLabel
} from '../../utils/units.js';
import { getChartThemePalette } from '../../utils/theme.js';

export function getMemberTheme(type) {
  const palette = getChartThemePalette();
  if (type === 'cat') {
    return {
      lineColor: palette.catLine,
      fillColor: palette.catFill,
      progressClass: 'goal-progress-cat',
      accentText: 'text-clay-700',
      inspectBarClass: 'bg-clay-50 border-clay-200 text-clay-700',
      dotBgClass: 'bg-clay-500'
    };
  }
  if (type === 'dog') {
    return {
      lineColor: palette.dogLine,
      fillColor: palette.dogFill,
      progressClass: 'goal-progress-dog',
      accentText: 'text-ochre-700',
      inspectBarClass: 'bg-ochre-50 border-ochre-200 text-ochre-700',
      dotBgClass: 'bg-ochre-500'
    };
  }
  return {
    lineColor: palette.humanLine,
    fillColor: palette.humanFill,
    progressClass: '',
    accentText: 'text-sage-700',
    inspectBarClass: 'bg-sage-50 border-sage-200 text-sage-700',
    dotBgClass: 'bg-sage-600'
  };
}

function createStatCell(labelText, valueText, valueClass = 'text-ink') {
  const cell = createEl('div', 'bg-oat-50 border border-oat-200/70 rounded-xl px-3 py-2 text-center min-w-0');
  cell.append(
    createEl('div', 'text-fluid-label text-ink-400', labelText),
    createEl('div', `text-fluid-metric font-semibold tabular-nums mt-0.5 whitespace-nowrap ${valueClass}`, valueText)
  );
  return cell;
}

export function renderHeightStatsSummary(member, allHeightRecs, filteredRecords, { onRefreshCharts = () => {} } = {}) {
  const container = document.getElementById('chart-stats-summary');
  if (!container) return;

  if (!member) {
    container.replaceChildren();
    return;
  }

  const blocks = [];

  if (!allHeightRecs || allHeightRecs.length === 0) {
    const notice = createEl(
      'div',
      'bg-sage-50 border border-sage-200/90 text-sage-700 rounded-2xl px-3.5 py-2.5 text-xs flex items-start gap-2'
    );
    notice.append(
      createIcon('clock', 'w-4 h-4 shrink-0 mt-0.5 text-sage-600'),
      createEl('span', 'leading-relaxed', t('charts.remindNoHeightRecord', { name: member.name }))
    );
    blocks.push(notice);
  }

  const stats = calculateHeightPeriodStats(filteredRecords);
  const statsCard = createEl('div', 'journal-card p-3 rounded-2xl space-y-2.5');
  const grid = createEl('div', 'grid grid-cols-2 gap-2');

  if (stats) {
    const growthText = stats.delta === null
      ? '--'
      : stats.delta === 0
        ? t('history.flat')
        : formatHeightDeltaCm(stats.delta);
    const growthColor = stats.delta === null || stats.delta === 0
      ? 'text-ink-400'
      : stats.delta > 0
        ? 'text-sage-600'
        : 'text-ink-600';
    const rangeText = stats.min === stats.max
      ? formatHeightCm(stats.max)
      : `${Number(stats.max.toFixed(1))} / ${Number(stats.min.toFixed(1))} cm`;

    grid.append(
      createStatCell(t('charts.heightStatLatest'), formatHeightCm(stats.latest), 'text-ink'),
      createStatCell(t('charts.heightStatGrowth'), growthText, growthColor),
      createStatCell(t('charts.heightStatRange'), rangeText, 'text-ink'),
      createStatCell(t('charts.heightStatCount'), t('charts.heightCountVal', { count: stats.count }), 'text-ink')
    );
  } else {
    const fallbackHeight = member.height_cm ? formatHeightCm(member.height_cm) : '--';
    grid.append(
      createStatCell(t('charts.heightStatLatest'), fallbackHeight, member.height_cm ? 'text-ink' : 'text-ink-400'),
      createStatCell(t('charts.heightStatGrowth'), '--', 'text-ink-400'),
      createStatCell(t('charts.heightStatRange'), '--', 'text-ink-400'),
      createStatCell(t('charts.heightStatCount'), t('charts.heightCountVal', { count: 0 }), 'text-ink-400')
    );
  }

  const addHeightBtn = createEl(
    'button',
    'w-full py-2 rounded-xl bg-sage-50 hover:bg-sage-100/80 border border-sage-200/80 text-sage-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition'
  );
  addHeightBtn.type = 'button';
  addHeightBtn.append(
    createIcon('plus', 'w-3.5 h-3.5 shrink-0'),
    createEl('span', '', t('charts.addHeightBtn'))
  );
  addHeightBtn.onclick = () => {
    openRecordModal(member.id, 'single');
  };

  statsCard.append(grid, addHeightBtn);
  blocks.push(statsCard);

  const growthCardEl = buildChildGrowthCard({
    member,
    heightRecords: allHeightRecs,
    onCompleteProfile: (fieldKey) => {
      openProfileModal(member.id, {
        onNavigateToChart: onRefreshCharts,
        initialInlineField: fieldKey
      });
    },
    variant: 'card'
  });
  if (growthCardEl) {
    blocks.push(growthCardEl);
  }

  container.replaceChildren(...blocks);
}

export function renderStatsSummary(member, allMemberRecs, filteredRecords, { onRefreshCharts = () => {} } = {}) {
  const container = document.getElementById('chart-stats-summary');
  if (!container) return;

  if (!member) {
    container.replaceChildren();
    return;
  }

  const blocks = [];
  const theme = getMemberTheme(member.type);
  const isPrivacyOn = isMemberPrivacyEnabled(member);
  const isHidden = isMemberWeightHidden(member);
  const hasPin = memberHasPrivacyPin(member);

  // 0. 隱私保護狀態列（提供一鍵解鎖檢視或立即重新隱藏）
  if (isPrivacyOn) {
    const privBanner = createEl(
      'div',
      isHidden
        ? 'bg-oat-100 border border-oat-200 text-ink-700 rounded-2xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2'
        : 'bg-sage-50 border border-sage-200 text-sage-700 rounded-2xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2'
    );
    const leftText = createEl('div', 'flex items-center gap-2 min-w-0 flex-1');
    leftText.append(
      createIcon(isHidden ? (hasPin ? 'lock' : 'eyeOff') : 'unlock', 'w-4 h-4 shrink-0'),
      createEl(
        'span',
        'leading-snug',
        isHidden
          ? t('charts.privacyLockedBanner')
          : t('charts.privacyUnlockedBanner')
      )
    );

    const toggleBtn = createEl(
      'button',
      isHidden
        ? 'shrink-0 whitespace-nowrap bg-linen border border-oat-200 text-sage-700 px-2.5 py-1 rounded-xl font-medium inline-flex items-center gap-1'
        : 'shrink-0 whitespace-nowrap bg-linen border border-sage-200 text-sage-700 px-2.5 py-1 rounded-xl font-medium inline-flex items-center gap-1'
    );
    toggleBtn.type = 'button';
    toggleBtn.append(
      createIcon(isHidden ? 'eye' : 'eyeOff', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', isHidden ? (hasPin ? t('charts.btnPinUnlock') : t('charts.btnTempShow')) : t('charts.btnHideNow'))
    );
    toggleBtn.onclick = () => {
      if (isHidden) {
        requestMemberUnlock(member, onRefreshCharts);
      } else {
        lockMember(member.id);
        showToast(t('privacy.relockedToast'));
      }
    };

    privBanner.append(leftText, toggleBtn);
    blocks.push(privBanner);
  }

  // 1. 超過 7 天未量測提醒（或尚無任何紀錄）
  const daysSince = getDaysSinceLastRecord(allMemberRecs);
  if (daysSince === null || daysSince >= 7) {
    const notice = createEl(
      'div',
      'bg-ochre-50 border border-ochre-200 text-ochre-700 rounded-2xl px-3.5 py-2.5 text-xs font-medium flex items-start gap-2 leading-relaxed'
    );
    notice.append(
      createIcon('clock', 'w-4 h-4 shrink-0 mt-0.5 text-ochre-600'),
      createEl(
        'span',
        'min-w-0 break-words',
        daysSince === null
          ? t('charts.remindNoRecord', { name: member.name })
          : t('charts.remindDays', { name: member.name, days: daysSince })
      )
    );
    blocks.push(notice);
  }

  // 2. 區間統計摘要（2 × 2 格狀，避免窄螢幕擠壓裁切；隱私模式保留區間變化）
  const unitLabel = getWeightUnitLabel();
  const maskedDisplay = `${MASKED_WEIGHT} ${unitLabel}`;
  const stats = calculatePeriodStats(filteredRecords);
  const statsCard = createEl(
    'div',
    'journal-card p-3 rounded-2xl grid grid-cols-2 gap-2'
  );
  if (stats) {
    const deltaText = stats.delta === null ? '--' : formatWeightDelta(stats.delta);
    const deltaColor = stats.delta === null
      ? 'text-ink-400'
      : stats.delta > 0
        ? 'text-rosewood-600'
        : 'text-sage-600';

    statsCard.append(
      createStatCell(t('charts.statAvg'), isHidden ? maskedDisplay : formatWeight(stats.avg, { trimTrailingZeros: true }), isHidden ? 'text-ink-400' : 'text-ink'),
      createStatCell(t('charts.statDelta'), deltaText, deltaColor),
      createStatCell(t('charts.statMin'), isHidden ? maskedDisplay : formatWeight(stats.min, { trimTrailingZeros: true }), isHidden ? 'text-ink-400' : 'text-ink'),
      createStatCell(t('charts.statMax'), isHidden ? maskedDisplay : formatWeight(stats.max, { trimTrailingZeros: true }), isHidden ? 'text-ink-400' : 'text-ink')
    );
  } else {
    statsCard.append(
      createStatCell(t('charts.statAvg'), '--', 'text-ink-400'),
      createStatCell(t('charts.statDelta'), '--', 'text-ink-400'),
      createStatCell(t('charts.statMin'), '--', 'text-ink-400'),
      createStatCell(t('charts.statMax'), '--', 'text-ink-400')
    );
  }
  blocks.push(statsCard);

  // 3. 目標體重達成進度條（隱私模式保留百分比，隱藏絕對數值）
  const progress = calculateGoalProgress(allMemberRecs, member.target_weight);
  if (progress) {
    const progCard = createEl('div', 'journal-card p-3.5 rounded-2xl space-y-2');
    const headRow = createEl('div', 'flex flex-wrap justify-between items-center gap-x-2 gap-y-0.5 text-xs');

    const titleWrap = createEl('span', 'font-medium text-ink-700 inline-flex items-center gap-1.5');
    titleWrap.append(
      createIcon('target', `w-3.5 h-3.5 shrink-0 ${theme.accentText}`),
      createEl('span', '', t('charts.goalProgressTitle'))
    );

    const statusWrap = createEl(
      'span',
      `font-semibold tabular-nums whitespace-nowrap inline-flex items-center gap-1 ${progress.isAchieved ? 'text-sage-600' : theme.accentText}`
    );
    if (progress.isAchieved) {
      statusWrap.append(
        createIcon('check', 'w-3.5 h-3.5 shrink-0'),
        createEl('span', '', t('charts.achieved100'))
      );
    } else {
      statusWrap.textContent = `${progress.percent}%`;
    }

    headRow.append(titleWrap, statusWrap);

    const bar = document.createElement('progress');
    bar.className = `goal-progress ${theme.progressClass}`.trim();
    bar.value = progress.percent;
    bar.max = 100;

    const footRow = createEl('div', 'flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-fluid-label text-ink-400 tabular-nums');
    if (isHidden) {
      footRow.append(
        createEl('span', 'whitespace-nowrap', t('charts.goalStart', { value: maskedDisplay })),
        createEl('span', 'text-ink-500 font-medium whitespace-nowrap', t('charts.goalCurrent', { value: maskedDisplay })),
        createEl('span', 'whitespace-nowrap', t('charts.goalTarget', { value: maskedDisplay }))
      );
    } else {
      footRow.append(
        createEl('span', 'whitespace-nowrap', t('charts.goalStart', { value: formatWeight(progress.startWeight, { trimTrailingZeros: true }) })),
        createEl('span', 'text-ink-700 font-medium whitespace-nowrap', t('charts.goalCurrent', { value: formatWeight(progress.currentWeight, { trimTrailingZeros: true }) })),
        createEl('span', 'whitespace-nowrap', t('charts.goalTarget', { value: formatWeight(progress.targetWeight, { trimTrailingZeros: true }) }))
      );
    }

    progCard.append(headRow, bar, footRow);
    blocks.push(progCard);
  }

  container.replaceChildren(...blocks);
}
