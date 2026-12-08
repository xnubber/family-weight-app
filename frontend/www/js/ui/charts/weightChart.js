// Chart.js 趨勢折線圖模組（支援實例重用、WHO P3–P97 成長參考曲線、深色適配十字線與長按檢視）
import { createEl } from '../../utils/dom.js';
import { MASKED_WEIGHT } from '../../utils/privacy.js';
import { formatHeightCm, formatHeightDeltaCm } from '../../utils/metrics.js';
import {
  buildWhoReferenceSeriesForDates,
  evaluateChildHeightGrowth,
  formatPercentileLabel,
  formatZScore
} from '../../utils/growthCurve.js';
import { t } from '../../utils/i18n.js';
import {
  formatWeight,
  formatWeightDelta,
  getWeightUnit,
  getWeightUnitLabel,
  kgToDisplay
} from '../../utils/units.js';
import { getChartThemePalette } from '../../utils/theme.js';

const LONG_PRESS_MS = 260;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

let chartInstance = null;

const inspectState = {
  activeIndex: null,
  isInspecting: false,
  isPointerDown: false,
  activePointerId: null,
  pressTimer: null,
  startX: 0,
  startY: 0,
  lastClientX: 0,
  context: null // { metric, labels, tagLabels, detailLabels, bucketCounts, values, pointDates, targetValues, whoPointEvals, isHidden, theme, palette, range, rangeSummary }
};

// 在 Canvas 上直接繪製長按檢視的垂直／水平引導線、雙環焦點圓點與 X 軸日期標籤（自動適配淺／深色主題，絕不繪製體重數字）
const inspectCrosshairPlugin = {
  id: 'inspectCrosshair',
  afterDatasetsDraw(chart) {
    const idx = inspectState.activeIndex;
    const ctxData = inspectState.context;
    if (idx === null || !ctxData) return;

    const meta = chart.getDatasetMeta?.(0);
    const point = meta?.data?.[idx];
    const chartArea = chart.chartArea;
    if (!point || !chartArea) return;

    const c = chart.ctx;
    const theme = ctxData.theme;
    const palette = ctxData.palette || getChartThemePalette();
    const px = point.x;
    const py = point.y;

    c.save();

    // 1. 垂直虛線引導線
    c.beginPath();
    c.setLineDash([4, 4]);
    c.lineWidth = 1.5;
    c.strokeStyle = theme.lineColor;
    c.globalAlpha = 0.5;
    c.moveTo(px, chartArea.top);
    c.lineTo(px, chartArea.bottom);
    c.stroke();

    // 2. 水平細虛線引導線（對齊該點高度）
    c.beginPath();
    c.setLineDash([3, 4]);
    c.lineWidth = 1;
    c.globalAlpha = 0.28;
    c.moveTo(chartArea.left, py);
    c.lineTo(px, py);
    c.stroke();

    c.setLineDash([]);
    c.globalAlpha = 1;

    // 3. 外圈柔和光暈 + 主題自適應雙環焦點圓點
    c.beginPath();
    c.arc(px, py, 11, 0, Math.PI * 2);
    c.fillStyle = theme.fillColor;
    c.fill();

    c.beginPath();
    c.arc(px, py, 6, 0, Math.PI * 2);
    c.fillStyle = palette.pointBg;
    c.fill();
    c.lineWidth = 2.5;
    c.strokeStyle = theme.lineColor;
    c.stroke();

    c.beginPath();
    c.arc(px, py, 2.5, 0, Math.PI * 2);
    c.fillStyle = theme.lineColor;
    c.fill();

    // 4. 底部 X 軸日期膠囊標記
    const tagLabel = String(ctxData.tagLabels?.[idx] ?? ctxData.labels[idx] ?? '');
    if (tagLabel) {
      c.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
      const textWidth = c.measureText(tagLabel).width;
      const pillW = textWidth + 14;
      const pillH = 20;
      const rawX = px - pillW / 2;
      const clampedX = Math.max(chartArea.left, Math.min(rawX, chartArea.right - pillW));
      const pillY = chartArea.bottom - pillH - 2;
      const radius = 10;

      c.beginPath();
      c.moveTo(clampedX + radius, pillY);
      c.lineTo(clampedX + pillW - radius, pillY);
      c.quadraticCurveTo(clampedX + pillW, pillY, clampedX + pillW, pillY + radius);
      c.lineTo(clampedX + pillW, pillY + pillH - radius);
      c.quadraticCurveTo(clampedX + pillW, pillY + pillH, clampedX + pillW - radius, pillY + pillH);
      c.lineTo(clampedX + radius, pillY + pillH);
      c.quadraticCurveTo(clampedX, pillY + pillH, clampedX, pillY + pillH - radius);
      c.lineTo(clampedX, pillY + radius);
      c.quadraticCurveTo(clampedX, pillY, clampedX + radius, pillY);
      c.closePath();
      c.fillStyle = theme.lineColor;
      c.fill();

      c.fillStyle = palette.isDark ? palette.pointBg : palette.tooltipTitle;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(tagLabel, clampedX + pillW / 2, pillY + pillH / 2 + 0.5);
    }

    c.restore();
  }
};

function renderInspectBar() {
  const bar = document.getElementById('chart-inspect-bar');
  if (!bar) return;

  const ctxData = inspectState.context;
  const isHeightMetric = ctxData?.metric === 'height';
  const fallbackTitle = isHeightMetric ? t('charts.heightTrendTitle') : t('charts.trendTitle');

  if (!ctxData || ctxData.values.length === 0) {
    bar.className = 'min-h-[34px] rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 text-fluid-label bg-oat-50 border border-oat-200/70 text-ink-400';
    bar.classList.remove('hidden');
    bar.replaceChildren(
      createEl('span', 'font-medium text-ink-500 min-w-0 leading-snug', ctxData?.rangeSummary || fallbackTitle),
      createEl('span', 'shrink-0 whitespace-nowrap text-ink-400', t('common.noData'))
    );
    return;
  }

  bar.classList.remove('hidden');
  const idx = inspectState.activeIndex;

  if (idx === null || idx < 0 || idx >= ctxData.values.length) {
    bar.className = 'min-h-[34px] rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 text-fluid-label bg-oat-50 border border-oat-200/70 text-ink-400';
    const hintText = !isHeightMetric && ctxData.isHidden ? t('charts.hintHidden') : t('charts.hintVisible');
    bar.replaceChildren(
      createEl('span', 'font-medium text-ink-600 min-w-0 leading-snug', ctxData.rangeSummary || fallbackTitle),
      createEl('span', 'shrink-0 whitespace-nowrap text-ink-400', hintText)
    );
    return;
  }

  const { labels, detailLabels, bucketCounts, values, pointDates, isHidden, theme, range } = ctxData;
  const val = Number(values[idx]);
  const count = bucketCounts?.[idx] || 1;
  const unitLabel = getWeightUnitLabel();
  const baseDateLabel = detailLabels?.[idx] || String(pointDates[idx] || labels[idx] || '');
  const dateDisplay = range !== 'day' && count > 1
    ? `${baseDateLabel} · ${t('charts.bucketCountCompact', { count })}`
    : baseDateLabel;

  bar.className = `min-h-[34px] rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs border transition-colors ${theme.inspectBarClass}`;

  const leftWrap = createEl('div', 'flex items-center gap-2 min-w-0');
  leftWrap.append(
    createEl('span', `w-2 h-2 rounded-full shrink-0 ${theme.dotBgClass}`),
    createEl('span', 'font-medium tabular-nums truncate', dateDisplay)
  );

  const rightWrap = createEl('div', 'flex items-center gap-2 shrink-0 tabular-nums whitespace-nowrap');

  if (isHeightMetric) {
    const pointEval = ctxData.whoPointEvals?.[idx];
    if (pointEval?.status === 'ok') {
      rightWrap.appendChild(
        createEl(
          'span',
          `text-[11px] font-semibold px-1.5 py-0.5 rounded-full border ${pointEval.band.badgeClass}`,
          formatPercentileLabel(pointEval.percentile)
        )
      );
    }
    if (idx > 0 && Number.isFinite(val) && Number.isFinite(Number(values[idx - 1]))) {
      const stepDeltaCm = Number((val - Number(values[idx - 1])).toFixed(1));
      const deltaClass = stepDeltaCm > 0 ? 'text-sage-700' : 'text-ink-500';
      rightWrap.appendChild(
        createEl('span', `text-fluid-label font-medium ${deltaClass}`, formatHeightDeltaCm(stepDeltaCm, { withUnit: false }))
      );
    }
    rightWrap.appendChild(
      createEl('span', 'font-semibold text-sm text-ink', formatHeightCm(val))
    );
  } else if (isHidden) {
    const baseline = Number(values[0]);
    let relText = t('charts.periodStart');
    if (idx > 0 && Number.isFinite(val) && Number.isFinite(baseline)) {
      const deltaKg = Number((val - baseline).toFixed(2));
      relText = t('charts.deltaFromStart', { delta: formatWeightDelta(deltaKg) });
    }
    rightWrap.append(
      createEl('span', 'text-fluid-label opacity-80', relText),
      createEl('span', 'font-semibold text-sm text-ink-400 inline-flex items-center gap-1', `${MASKED_WEIGHT} ${unitLabel}`)
    );
  } else {
    if (idx > 0 && Number.isFinite(val) && Number.isFinite(Number(values[idx - 1]))) {
      const stepDeltaKg = Number((val - Number(values[idx - 1])).toFixed(2));
      const deltaClass = stepDeltaKg > 0 ? 'text-rosewood-600' : 'text-sage-700';
      rightWrap.appendChild(
        createEl('span', `text-fluid-label font-medium ${deltaClass}`, formatWeightDelta(stepDeltaKg, { withUnit: false }))
      );
    }
    rightWrap.appendChild(
      createEl('span', 'font-semibold text-sm text-ink', formatWeight(val, { trimTrailingZeros: true }))
    );
  }

  bar.replaceChildren(leftWrap, rightWrap);
}

function findNearestPointIndex(canvas, clientX) {
  if (!chartInstance || !inspectState.context || inspectState.context.values.length === 0) {
    return null;
  }
  const meta = chartInstance.getDatasetMeta?.(0);
  const points = meta?.data;
  if (!Array.isArray(points) || points.length === 0) return null;

  const rect = canvas.getBoundingClientRect();
  const localX = clientX - rect.left;

  let nearestIdx = 0;
  let minDist = Infinity;
  for (let i = 0; i < points.length; i += 1) {
    const dist = Math.abs(points[i].x - localX);
    if (dist < minDist) {
      minDist = dist;
      nearestIdx = i;
    }
  }
  return nearestIdx;
}

function setInspectIndex(nextIndex) {
  if (inspectState.activeIndex === nextIndex) return;
  const wasInspecting = inspectState.activeIndex !== null;
  inspectState.activeIndex = nextIndex;
  renderInspectBar();
  chartInstance?.draw?.();
  if (nextIndex !== null && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(wasInspecting ? 4 : 12);
  }
}

function clearInspection(shouldRedraw = true) {
  if (inspectState.pressTimer) {
    clearTimeout(inspectState.pressTimer);
    inspectState.pressTimer = null;
  }
  inspectState.isPointerDown = false;
  inspectState.activePointerId = null;
  inspectState.isInspecting = false;
  if (inspectState.activeIndex !== null) {
    inspectState.activeIndex = null;
    renderInspectBar();
    if (shouldRedraw) chartInstance?.draw?.();
  }
}

function bindChartLongPressEvents(canvas) {
  if (!canvas || canvas.dataset?.inspectBound === '1') return;
  if (canvas.dataset) canvas.dataset.inspectBound = '1';

  canvas.addEventListener?.('contextmenu', (e) => e.preventDefault());

  const activateInspection = (clientX) => {
    inspectState.pressTimer = null;
    if (!inspectState.isPointerDown) return;
    inspectState.isInspecting = true;
    const idx = findNearestPointIndex(canvas, clientX);
    if (idx !== null) {
      setInspectIndex(idx);
    }
  };

  canvas.addEventListener?.('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!inspectState.context || inspectState.context.values.length === 0) return;

    if (inspectState.pressTimer) clearTimeout(inspectState.pressTimer);
    inspectState.isPointerDown = true;
    inspectState.activePointerId = e.pointerId ?? null;
    inspectState.isInspecting = false;
    inspectState.startX = e.clientX;
    inspectState.startY = e.clientY;
    inspectState.lastClientX = e.clientX;

    inspectState.pressTimer = setTimeout(() => {
      activateInspection(inspectState.lastClientX);
    }, LONG_PRESS_MS);
  });

  canvas.addEventListener?.(
    'touchmove',
    (e) => {
      if (inspectState.isInspecting && e.cancelable) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pointermove', (e) => {
      if (!inspectState.isPointerDown) return;
      if (inspectState.activePointerId !== null && e.pointerId !== undefined && e.pointerId !== inspectState.activePointerId) {
        return;
      }

      if (!inspectState.isInspecting) {
        const dist = Math.hypot(e.clientX - inspectState.startX, e.clientY - inspectState.startY);
        if (dist > LONG_PRESS_MOVE_TOLERANCE_PX) {
          if (inspectState.pressTimer) {
            clearTimeout(inspectState.pressTimer);
            inspectState.pressTimer = null;
          }
          inspectState.isPointerDown = false;
          inspectState.activePointerId = null;
          return;
        }
        inspectState.lastClientX = e.clientX;
        return;
      }

      const idx = findNearestPointIndex(canvas, e.clientX);
      if (idx !== null) {
        setInspectIndex(idx);
      }
    });

    const handleRelease = (e) => {
      if (!inspectState.isPointerDown && !inspectState.isInspecting) return;
      if (inspectState.activePointerId !== null && e.pointerId !== undefined && e.pointerId !== inspectState.activePointerId) {
        return;
      }
      clearInspection(true);
    };

    window.addEventListener('pointerup', handleRelease);
    window.addEventListener('pointercancel', handleRelease);
  }
}

export function resizeChart() {
  chartInstance?.resize?.();
}

export function renderTrendChart({
  member,
  useHeight,
  selectedRange,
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
}) {
  const canvas = document.getElementById('weightChart');
  const canvasWrap = document.getElementById('chart-canvas-wrap');
  const emptyStateEl = document.getElementById('chart-empty-state');
  if (!canvas) return;

  clearInspection(false);

  const whoSeries = useHeight && member?.birth_date && (member.gender === 'male' || member.gender === 'female')
    ? buildWhoReferenceSeriesForDates({
        birthDate: member.birth_date,
        gender: member.gender,
        dates: pointDates
      })
    : { p3: [], p15: [], p50: [], p85: [], p97: [], hasAnyValidPoint: false };

  const whoPointEvals = useHeight && whoSeries.hasAnyValidPoint
    ? pointDates.map((d, idx) =>
        evaluateChildHeightGrowth({
          heightCm: values[idx],
          birthDate: member.birth_date,
          gender: member.gender,
          recordedAt: d
        })
      )
    : [];

  inspectState.context = {
    metric: useHeight ? 'height' : 'weight',
    labels,
    tagLabels,
    detailLabels,
    bucketCounts,
    values,
    pointDates,
    targetValues: targetSeries.values,
    whoPointEvals,
    isHidden,
    theme,
    palette: chartPalette,
    range: selectedRange,
    rangeSummary
  };
  bindChartLongPressEvents(canvas);
  renderInspectBar();

  const hasData = values.length > 0;
  if (canvasWrap) canvasWrap.classList.toggle('hidden', !hasData);
  if (emptyStateEl) {
    emptyStateEl.textContent = t(useHeight ? 'charts.emptyHeightPeriod' : 'charts.emptyPeriod');
    emptyStateEl.classList.toggle('hidden', hasData);
  }

  if (!hasData) {
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    return;
  }

  const unit = getWeightUnit();
  const unitLabel = getWeightUnitLabel(unit);
  const displayValues = useHeight ? values : values.map((v) => kgToDisplay(v, unit, 2));
  const displayTargetValues = useHeight
    ? []
    : targetSeries.values.map((v) => (v === null ? null : kgToDisplay(v, unit, 2)));
  const baselineDisplayWeight = Number(displayValues[0]);
  const isDaily = selectedRange === 'day';
  const pointRadius = values.length <= 12 ? 3 : 2;

  const datasets = [{
    label: useHeight
      ? t('charts.legendHeight')
      : isHidden
        ? (isDaily ? t('charts.legendTrendDaily') : t('charts.legendTrendAvg'))
        : (isDaily ? t('charts.legendWeightDaily', { unit: unitLabel }) : t('charts.legendWeightAvg', { unit: unitLabel })),
    data: displayValues,
    borderColor: theme.lineColor,
    backgroundColor: theme.fillColor,
    borderWidth: 2.2,
    pointRadius,
    pointHoverRadius: 5,
    pointBackgroundColor: chartPalette.pointBg,
    pointBorderColor: theme.lineColor,
    pointBorderWidth: 1.8,
    fill: !useHeight || !whoSeries.hasAnyValidPoint,
    tension: 0.3,
    order: 1
  }];

  if (useHeight && whoSeries.hasAnyValidPoint && labels.length > 0) {
    const outerColor = chartPalette.isDark ? 'rgba(224, 184, 118, 0.56)' : 'rgba(184, 141, 78, 0.58)';
    const midColor = chartPalette.isDark ? 'rgba(158, 168, 160, 0.38)' : 'rgba(114, 112, 104, 0.36)';
    const medianColor = chartPalette.isDark ? 'rgba(158, 205, 176, 0.78)' : 'rgba(88, 120, 100, 0.72)';

    const whoLines = [
      { key: 'p97', label: 'WHO P97', data: whoSeries.p97, color: outerColor, dash: [3, 4], width: 1.15, hideLegend: false },
      { key: 'p85', label: 'WHO P85', data: whoSeries.p85, color: midColor, dash: [4, 4], width: 1.0, hideLegend: true },
      { key: 'p50', label: 'WHO P50', data: whoSeries.p50, color: medianColor, dash: [6, 4], width: 1.5, hideLegend: false },
      { key: 'p15', label: 'WHO P15', data: whoSeries.p15, color: midColor, dash: [4, 4], width: 1.0, hideLegend: true },
      { key: 'p3', label: 'WHO P3', data: whoSeries.p3, color: outerColor, dash: [3, 4], width: 1.15, hideLegend: false }
    ];

    whoLines.forEach((line) => {
      datasets.push({
        label: line.label,
        data: line.data,
        borderColor: line.color,
        backgroundColor: line.color,
        borderWidth: line.width,
        borderDash: line.dash,
        pointRadius: 0,
        pointHoverRadius: 0,
        fill: false,
        tension: 0.25,
        spanGaps: true,
        order: 2,
        whoKey: line.key,
        hideInLegend: line.hideLegend
      });
    });
  } else if (!useHeight && targetSeries.hasAnyTarget && labels.length > 0) {
    const targetLabel = isHidden
      ? t('charts.legendTargetHidden')
      : member?.target_weight
        ? t('charts.legendTarget', { value: formatWeight(member.target_weight, { unit, trimTrailingZeros: true }) })
        : t('charts.legendTargetHistory');
    datasets.push({
      label: targetLabel,
      data: displayTargetValues,
      borderColor: chartPalette.targetLine,
      backgroundColor: chartPalette.targetLine,
      borderWidth: 1.6,
      borderDash: [5, 5],
      stepped: 'before',
      spanGaps: false,
      pointRadius: targetSeries.pointRadii,
      pointHoverRadius: 4,
      fill: false
    });
  }

  const options = {
    responsive: true,
    interaction: {
      mode: 'index',
      intersect: false
    },
    animation: {
      duration: 280,
      easing: 'easeOutQuart'
    },
    plugins: {
      legend: {
        display: true,
        labels: {
          color: chartPalette.legendColor,
          boxWidth: 10,
          boxHeight: 10,
          padding: 10,
          usePointStyle: true,
          font: { size: 11.5 },
          filter: (legendItem, data) => {
            const ds = data?.datasets?.[legendItem.datasetIndex];
            return !ds?.hideInLegend;
          }
        }
      },
      tooltip: {
        filter: (tooltipItem) => {
          if (inspectState.isInspecting) return false;
          if (useHeight && whoSeries.hasAnyValidPoint) {
            const ds = tooltipItem?.dataset;
            return tooltipItem.datasetIndex === 0 || ds?.whoKey === 'p50';
          }
          return true;
        },
        backgroundColor: chartPalette.tooltipBg,
        titleColor: chartPalette.tooltipTitle,
        bodyColor: chartPalette.tooltipBody,
        cornerRadius: 10,
        padding: 10,
        displayColors: true,
        callbacks: {
          title: (items) => {
            const i = items?.[0]?.dataIndex;
            if (i === undefined || i === null) return '';
            const base = detailLabels?.[i] || labels[i] || '';
            const cnt = bucketCounts?.[i] || 1;
            return !isDaily && cnt > 1 ? `${base} (${t('charts.bucketCount', { count: cnt })})` : base;
          },
          label: (ctxItem) => {
            if (useHeight) {
              const idx = ctxItem.dataIndex;
              const evalAtIdx = whoPointEvals[idx];
              if (ctxItem.datasetIndex === 0) {
                const baseLabel = t('charts.tooltipHeight', { value: formatHeightCm(ctxItem.parsed.y) });
                if (evalAtIdx?.status === 'ok') {
                  return `${baseLabel} (${formatPercentileLabel(evalAtIdx.percentile)} · Z ${formatZScore(evalAtIdx.zScore)})`;
                }
                return baseLabel;
              }
              if (ctxItem.dataset?.whoKey === 'p50' && evalAtIdx?.status === 'ok') {
                return t('charts.tooltipWhoRef', {
                  p50: evalAtIdx.ref.p50,
                  p3: evalAtIdx.ref.p3,
                  p97: evalAtIdx.ref.p97
                });
              }
              return `${ctxItem.dataset.label}: ${formatHeightCm(ctxItem.parsed.y)}`;
            }
            if (!isHidden) {
              const valStr = `${ctxItem.parsed.y} ${unitLabel}`;
              if (ctxItem.datasetIndex === 0) {
                return isDaily
                  ? t('charts.tooltipWeight', { value: valStr })
                  : t('charts.tooltipAvgWeight', { value: valStr });
              }
              return t('charts.tooltipTarget', { value: valStr });
            }
            if (ctxItem.datasetIndex === 0 && Number.isFinite(baselineDisplayWeight) && Number.isFinite(ctxItem.parsed.y)) {
              const delta = Number((ctxItem.parsed.y - baselineDisplayWeight).toFixed(2));
              const sign = delta > 0 ? '+' : '';
              return t('charts.tooltipFromStart', { delta: `${sign}${delta.toFixed(2)} ${unitLabel}` });
            }
            return t('charts.tooltipTarget', { value: `${MASKED_WEIGHT} ${unitLabel}` });
          }
        }
      }
    },
    scales: {
      x: {
        border: { display: false },
        grid: { display: false },
        ticks: {
          color: chartPalette.tickColor,
          font: { size: 11.5 },
          maxRotation: 0,
          minRotation: 0,
          autoSkip: true,
          autoSkipPadding: 14,
          maxTicksLimit: 5,
          padding: 6
        }
      },
      y: {
        grace: isHidden ? '15%' : '12%',
        border: { display: false },
        ticks: {
          display: !isHidden,
          color: chartPalette.tickColor,
          font: { size: 11.5 },
          maxTicksLimit: 5,
          padding: 6,
          callback: (val) => {
            const num = Number(val);
            if (!Number.isFinite(num)) return val;
            return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(1)));
          }
        },
        grid: { color: chartPalette.gridColor }
      }
    }
  };

  // 重用既有 Chart.js 實例（免頻繁 destroy/recreate 造成閃爍與 GC 開銷）
  if (chartInstance && chartInstance.canvas === canvas) {
    chartInstance.data.labels = labels;
    chartInstance.data.datasets = datasets;
    chartInstance.options = options;
    chartInstance.update();
    return;
  }

  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }

  const ctx = canvas.getContext('2d');
  chartInstance = new window.Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    plugins: [inspectCrosshairPlugin],
    options
  });
}
