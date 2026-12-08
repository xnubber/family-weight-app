// 統計頁整合入口（Facade）：串接成員切換、指標與區間控制、摘要卡、Chart.js 折線圖與歷史列表
import {
  state,
  getMemberById,
  getMemberRecords,
  getMemberHeightRecords,
  getMemberTargetHistory
} from '../state.js';
import { createEl, playSoftFade } from '../utils/dom.js';
import { createIcon } from '../utils/icons.js';
import { createAvatarNode, resolveMemberAvatar } from '../utils/avatars.js';
import { isMemberWeightHidden, memberHasPrivacyPin } from '../utils/privacy.js';
import {
  aggregateRecords,
  aggregateHeightRecords,
  resolveTargetWeightSeries
} from '../utils/metrics.js';
import { getChartThemePalette } from '../utils/theme.js';
import {
  getMemberTheme,
  renderHeightStatsSummary,
  renderStatsSummary
} from './charts/chartStats.js';
import {
  initHistoryFilterControls,
  isHeightMetricForMember,
  renderHistoryList,
  resolveHistoryRecords,
  setHistoryChartsRefreshHandler
} from './charts/historyList.js';
import { renderTrendChart, resizeChart } from './charts/weightChart.js';

export { resizeChart };

export function renderCharts() {
  const pills = document.getElementById('chart-member-pills');
  if (!pills) return;

  const pillButtons = state.appData.members.map((m) => {
    const isActive = m.id === state.selectedMemberId;
    const btn = createEl(
      'button',
      `pill-btn shrink-0 inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1 rounded-full text-xs font-medium ${isActive ? 'bg-sage-600 text-linen shadow-sm' : 'bg-linen border border-oat-200 text-ink-700'}`
    );
    btn.type = 'button';
    btn.dataset.id = String(m.id);
    btn.append(
      createAvatarNode(resolveMemberAvatar(m), 'w-5 h-5'),
      createEl('span', '', String(m.name ?? ''))
    );
    if (isMemberWeightHidden(m)) {
      btn.appendChild(
        createIcon(memberHasPrivacyPin(m) ? 'lock' : 'eyeOff', `w-3 h-3 shrink-0 ${isActive ? 'text-linen/85' : 'text-ink-400'}`)
      );
    }
    btn.onclick = () => {
      if (state.selectedMemberId !== m.id) {
        state.selectedMemberId = m.id;
        state.historyPage = 1;
        renderCharts();
        playSoftFade(document.getElementById('chart-stats-summary'));
        playSoftFade(document.getElementById('history-list'));
      }
    };
    return btn;
  });
  pills.replaceChildren(...pillButtons);

  const member = getMemberById(state.selectedMemberId);
  const canTrackHeight = Boolean(member && member.type === 'human' && member.track_height);
  if (!canTrackHeight && state.chartMetric !== 'weight') {
    state.chartMetric = 'weight';
  }

  const metricPills = document.getElementById('chart-metric-pills');
  if (metricPills) {
    metricPills.classList.toggle('hidden', !canTrackHeight);
    metricPills.querySelectorAll('.metric-btn').forEach((b) => {
      const active = b.dataset.metric === state.chartMetric;
      b.className = active
        ? 'metric-btn flex-1 py-1.5 rounded-xl bg-linen text-sage-700 shadow-sm'
        : 'metric-btn flex-1 py-1.5 rounded-xl text-ink-500';
    });
  }

  const useHeight = isHeightMetricForMember(member);
  const recs = getMemberRecords(state.selectedMemberId);
  const heightRecs = getMemberHeightRecords(state.selectedMemberId);
  const memberHistory = getMemberTargetHistory(state.selectedMemberId);

  const {
    labels,
    tagLabels,
    detailLabels,
    bucketCounts,
    values,
    pointDates,
    filteredRecords,
    rangeSummary
  } = useHeight
    ? aggregateHeightRecords(heightRecs, state.selectedRange)
    : aggregateRecords(recs, state.selectedRange);

  const isHidden = useHeight ? false : isMemberWeightHidden(member);
  const chartPalette = getChartThemePalette();
  const baseTheme = getMemberTheme(member?.type);
  const theme = useHeight
    ? { ...baseTheme, lineColor: chartPalette.heightLine, fillColor: chartPalette.heightFill }
    : baseTheme;

  setHistoryChartsRefreshHandler(renderCharts);

  if (useHeight) {
    renderHeightStatsSummary(member, heightRecs, filteredRecords, { onRefreshCharts: renderCharts });
  } else {
    renderStatsSummary(member, recs, filteredRecords, { onRefreshCharts: renderCharts });
  }

  const targetSeries = useHeight
    ? { values: [], hasAnyTarget: false, pointRadii: [] }
    : resolveTargetWeightSeries(pointDates, memberHistory, member);

  renderTrendChart({
    member,
    useHeight,
    selectedRange: state.selectedRange,
    labels,
    tagLabels,
    detailLabels,
    bucketCounts,
    values,
    pointDates,
    rangeSummary,
    targetSeries,
    isHidden,
    theme,
    chartPalette
  });

  const historyRecords = useHeight
    ? resolveHistoryRecords(heightRecs, filteredRecords)
    : resolveHistoryRecords(recs, filteredRecords);

  renderHistoryList(
    member,
    useHeight ? [] : memberHistory,
    historyRecords,
    useHeight ? heightRecs : recs,
    useHeight ? 'height' : 'weight'
  );
}

export function initChartRangeControls({ onRangeChange }) {
  document.querySelectorAll('.metric-btn').forEach((btn) => {
    btn.onclick = () => {
      const nextMetric = btn.dataset.metric === 'height' ? 'height' : 'weight';
      if (state.chartMetric === nextMetric) return;
      state.chartMetric = nextMetric;
      state.historyPage = 1;
      onRangeChange();
      playSoftFade(document.getElementById('chart-stats-summary'));
      playSoftFade(document.getElementById('history-list'));
    };
  });

  document.querySelectorAll('.range-btn').forEach((btn) => {
    btn.onclick = () => {
      state.selectedRange = btn.dataset.range;
      state.historyPage = 1;
      document.querySelectorAll('.range-btn').forEach((b) => {
        b.className = 'range-btn flex-1 py-1.5 rounded-xl text-ink-500';
      });
      btn.className = 'range-btn flex-1 py-1.5 rounded-xl bg-linen text-sage-700 shadow-sm';
      onRangeChange();
      playSoftFade(document.getElementById('chart-stats-summary'));
      playSoftFade(document.getElementById('history-list'));
    };
  });

  initHistoryFilterControls();
}
