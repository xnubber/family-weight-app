// 歷史紀錄列表、分頁器、區間篩選面板與左滑刪除模組（使用統一自訂確認彈窗，零原生 confirm）
import {
  state,
  getMemberById,
  getMemberRecords,
  getMemberHeightRecords,
  getMemberTargetHistory
} from '../../state.js';
import { optimisticDeleteRecord, optimisticDeleteHeightRecord } from '../../services/syncQueue.js';
import { createEl, playSoftFade, showConfirmDialog, showToast } from '../../utils/dom.js';
import { createIcon } from '../../utils/icons.js';
import { MASKED_WEIGHT, isMemberWeightHidden } from '../../utils/privacy.js';
import {
  aggregateRecords,
  aggregateHeightRecords,
  resolveTargetWeightSeries,
  calculateTargetGap,
  formatHeightCm,
  formatHeightDeltaCm,
  getLocalTodayDate,
  getPresetHistoryRange,
  filterRecordsByDateRange
} from '../../utils/metrics.js';
import {
  evaluateChildHeightGrowth,
  formatPercentileLabel,
  formatZScore
} from '../../utils/growthCurve.js';
import { addCalendarYears, validateHistoryDateRange } from '../../utils/validation.js';
import { formatLocalizedHistoryDate, t } from '../../utils/i18n.js';
import { getCurrentYearInTimeZone, getWeekdayFromYmd } from '../../utils/timezone.js';
import { formatWeight, formatWeightDelta, getWeightUnitLabel } from '../../utils/units.js';

const HISTORY_PAGE_SIZE = 10;
const SWIPE_ACTION_WIDTH_PX = 64;
const SWIPE_OPEN_THRESHOLD_PX = 32;
const SWIPE_ARM_DELETE_PX = 132;
const SWIPE_LOCK_PX = 8;
const SWIPE_SYNTHETIC_MOUSE_GUARD_MS = 700;

let isHistoryFilterPanelOpen = false;
let activeHistorySwipe = null;
let openHistorySwipeRow = null; // { row, content }
let historySwipeListenersBound = false;
let suppressHistoryClickUntil = 0;
let lastHistorySwipeTouchAt = 0;
let onRefreshChartsCallback = () => {};

export function setHistoryChartsRefreshHandler(fn) {
  onRefreshChartsCallback = typeof fn === 'function' ? fn : () => {};
}

export function isHeightMetricForMember(member) {
  return Boolean(member && member.type === 'human' && member.track_height && state.chartMetric === 'height');
}

export function resolveHistoryRecords(allMemberRecs, chartFilteredRecords) {
  const filter = state.historyFilter;
  if (filter?.active && filter.startDate && filter.endDate) {
    return filterRecordsByDateRange(allMemberRecs, filter.startDate, filter.endDate);
  }
  return chartFilteredRecords;
}

function createPagerButton({ label = '', iconName = '', iconPosition = 'left', ariaLabel, disabled, onClick, compact = false }) {
  const btn = createEl(
    'button',
    `${compact ? 'px-2' : 'px-2.5'} py-1.5 rounded-xl border border-oat-200 bg-linen text-ink-700 font-medium whitespace-nowrap inline-flex items-center gap-1`
  );
  btn.type = 'button';
  btn.disabled = disabled;
  btn.setAttribute('aria-label', ariaLabel);

  const iconEl = iconName ? createIcon(iconName, 'w-3.5 h-3.5 shrink-0') : null;
  const textEl = label ? createEl('span', '', label) : null;

  if (iconEl && textEl) {
    if (iconPosition === 'right') btn.append(textEl, iconEl);
    else btn.append(iconEl, textEl);
  } else if (iconEl) {
    btn.appendChild(iconEl);
  } else if (textEl) {
    btn.appendChild(textEl);
  }

  if (!disabled) {
    btn.onclick = onClick;
  }
  return btn;
}

function syncHistoryDateInputBounds() {
  const startInput = document.getElementById('history-start-date');
  const endInput = document.getElementById('history-end-date');
  if (!startInput || !endInput) return;

  const today = getLocalTodayDate();
  startInput.max = today;
  endInput.max = today;

  if (startInput.value && /^\d{4}-\d{2}-\d{2}$/.test(startInput.value)) {
    const oneYearAfterStart = addCalendarYears(startInput.value, 1);
    endInput.min = startInput.value;
    endInput.max = oneYearAfterStart && oneYearAfterStart < today ? oneYearAfterStart : today;
  } else {
    endInput.min = '2000-01-01';
  }
}

function formatCompactHistoryRange(startYmd, endYmd, currentYear = getCurrentYearInTimeZone()) {
  const start = String(startYmd || '').slice(0, 10);
  const end = String(endYmd || '').slice(0, 10);
  const ymdRe = /^(\d{4})-(\d{2})-(\d{2})$/;
  const sm = start.match(ymdRe);
  const em = end.match(ymdRe);
  if (!sm || !em) return `${start}~${end}`;

  const sy = Number(sm[1]);
  const ey = Number(em[1]);
  const startMd = `${sm[2]}/${sm[3]}`;
  const endMd = `${em[2]}/${em[3]}`;

  if (sy === ey) {
    if (sy === currentYear) return `${startMd}~${endMd}`;
    return `${sm[1].slice(-2)}/${startMd}~${endMd}`;
  }
  return `${sm[1].slice(-2)}/${startMd}~${em[1].slice(-2)}/${endMd}`;
}

function formatHistoryDateWithWeekday(ymd, currentYear) {
  return formatLocalizedHistoryDate(ymd, currentYear, getWeekdayFromYmd(ymd));
}

function buildPreviousValueMap(allMemberRecs, valueField = 'weight_kg') {
  const sorted = (allMemberRecs || [])
    .slice()
    .sort((a, b) => {
      const dCmp = String(a.recorded_at || '').localeCompare(String(b.recorded_at || ''));
      if (dCmp !== 0) return dCmp;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
  const map = new Map();
  let prevVal = null;
  for (const rec of sorted) {
    map.set(rec.id, prevVal);
    const v = Number(rec[valueField]);
    if (Number.isFinite(v)) prevVal = v;
  }
  return map;
}

function refreshCurrentMemberHistoryOnly(animate = false) {
  const member = getMemberById(state.selectedMemberId);
  const useHeight = isHeightMetricForMember(member);
  if (useHeight) {
    const heightRecs = getMemberHeightRecords(state.selectedMemberId);
    const { filteredRecords } = aggregateHeightRecords(heightRecs, state.selectedRange);
    const historyRecords = resolveHistoryRecords(heightRecs, filteredRecords);
    renderHistoryList(member, [], historyRecords, heightRecs, 'height');
  } else {
    const recs = getMemberRecords(state.selectedMemberId);
    const memberHistory = getMemberTargetHistory(state.selectedMemberId);
    const { filteredRecords } = aggregateRecords(recs, state.selectedRange);
    const historyRecords = resolveHistoryRecords(recs, filteredRecords);
    renderHistoryList(member, memberHistory, historyRecords, recs, 'weight');
  }
  if (animate) {
    playSoftFade(document.getElementById('history-list'));
  }
}

function syncHistoryFilterUI() {
  const toggleBtn = document.getElementById('btn-history-filter-toggle');
  const panel = document.getElementById('history-filter-panel');
  const activeBar = document.getElementById('history-active-filter');
  const filter = state.historyFilter;
  const isActive = Boolean(filter?.active && filter.startDate && filter.endDate);

  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', isHistoryFilterPanelOpen ? 'true' : 'false');
    toggleBtn.className = isActive || isHistoryFilterPanelOpen
      ? 'inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-xl border border-sage-200 bg-sage-50 text-sage-700 font-medium whitespace-nowrap'
      : 'inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-xl border border-oat-200 bg-oat-50 text-ink-600 hover:bg-oat-100 font-medium whitespace-nowrap';
  }

  if (panel) {
    panel.classList.toggle('hidden', !isHistoryFilterPanelOpen);
  }

  if (activeBar) {
    if (!isActive) {
      activeBar.classList.add('hidden');
      activeBar.replaceChildren();
    } else {
      activeBar.classList.remove('hidden');
      const pill = createEl(
        'div',
        'inline-flex items-center gap-1 max-w-full pl-2 pr-1 py-0.5 rounded-lg bg-sage-50 border border-sage-200 text-sage-700 text-[11px] leading-tight'
      );
      const compactRange = formatCompactHistoryRange(filter.startDate, filter.endDate);
      const rangeBtn = createEl(
        'button',
        'tabular-nums truncate font-medium text-left hover:underline',
        compactRange
      );
      rangeBtn.type = 'button';
      rangeBtn.setAttribute('title', `${filter.startDate} ~ ${filter.endDate}`);
      rangeBtn.onclick = () => {
        if (toggleBtn) toggleBtn.click();
      };

      const clearBtn = createEl(
        'button',
        'p-0.5 rounded-md hover:bg-sage-100 text-sage-600 hover:text-sage-800 shrink-0'
      );
      clearBtn.type = 'button';
      clearBtn.setAttribute('aria-label', t('history.clearFilterAria'));
      clearBtn.setAttribute('title', t('history.clearFilterAria'));
      clearBtn.appendChild(createIcon('close', 'w-3 h-3'));
      clearBtn.onclick = () => {
        state.historyFilter = { active: false, startDate: '', endDate: '' };
        state.historyPage = 1;
        isHistoryFilterPanelOpen = false;
        syncHistoryFilterUI();
        refreshCurrentMemberHistoryOnly(true);
      };
      pill.append(rangeBtn, clearBtn);
      activeBar.replaceChildren(pill);
    }
  }
}

function closeOpenHistorySwipeRow(exceptRow = null) {
  if (!openHistorySwipeRow || openHistorySwipeRow.row === exceptRow) return;
  const { row, content } = openHistorySwipeRow;
  openHistorySwipeRow = null;
  row.classList.remove('is-swiping', 'is-armed');
  if (content?.style) content.style.transform = 'translate3d(0, 0, 0)';
}

function updateHistorySwipeMove(clientX, clientY, nativeEvent = null) {
  if (!activeHistorySwipe) return;
  const s = activeHistorySwipe;
  const dx = clientX - s.startX;
  const dy = clientY - s.startY;

  if (s.locked === null) {
    if (Math.hypot(dx, dy) < SWIPE_LOCK_PX) return;
    if (Math.abs(dy) > Math.abs(dx) * 0.8) {
      s.locked = 'vertical';
      return;
    }
    if (s.baseOffset === 0 && dx >= 0) {
      s.locked = 'ignore';
      return;
    }
    s.locked = 'horizontal';
    closeOpenHistorySwipeRow(s.row);
    s.row.classList.add('is-swiping');
  }

  if (s.locked !== 'horizontal') return;
  if (s.inputKind === 'touch' && nativeEvent?.cancelable) {
    nativeEvent.preventDefault();
  }

  const rawX = s.baseOffset + dx;
  let nextX;
  if (rawX >= 0) {
    nextX = 0;
  } else if (rawX >= -SWIPE_ACTION_WIDTH_PX) {
    nextX = rawX;
  } else {
    const extra = rawX + SWIPE_ACTION_WIDTH_PX;
    const maxPull = Math.max(168, (s.rowWidth || 280) * 0.65);
    nextX = Math.max(-maxPull, -SWIPE_ACTION_WIDTH_PX + extra * 0.75);
  }

  s.currentOffset = nextX;
  if (s.content?.style) {
    s.content.style.transform = `translate3d(${nextX.toFixed(1)}px, 0, 0)`;
  }

  const shouldArm = nextX <= -SWIPE_ARM_DELETE_PX;
  if (shouldArm !== s.armed) {
    s.armed = shouldArm;
    s.row.classList.toggle('is-armed', shouldArm);
    if (shouldArm && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  }
}

async function finishHistorySwipe(canceled = false) {
  if (!activeHistorySwipe) return;
  const s = activeHistorySwipe;
  activeHistorySwipe = null;

  s.row.classList.remove('is-swiping', 'is-armed');
  if (s.locked !== 'horizontal') return;

  suppressHistoryClickUntil = Date.now() + 260;

  if (canceled) {
    const restoreX = s.baseOffset;
    if (s.content?.style) s.content.style.transform = `translate3d(${restoreX}px, 0, 0)`;
    return;
  }

  if (s.armed) {
    if (s.content?.style) s.content.style.transform = `translate3d(-${SWIPE_ACTION_WIDTH_PX}px, 0, 0)`;
    openHistorySwipeRow = { row: s.row, content: s.content };
    const deleted = await s.onDelete();
    if (!deleted) {
      closeOpenHistorySwipeRow();
    }
    return;
  }

  if (s.currentOffset <= -SWIPE_OPEN_THRESHOLD_PX) {
    if (s.content?.style) s.content.style.transform = `translate3d(-${SWIPE_ACTION_WIDTH_PX}px, 0, 0)`;
    openHistorySwipeRow = { row: s.row, content: s.content };
  } else {
    if (s.content?.style) s.content.style.transform = 'translate3d(0, 0, 0)';
    if (openHistorySwipeRow?.row === s.row) {
      openHistorySwipeRow = null;
    }
  }
}

function bindGlobalHistorySwipeListeners() {
  if (historySwipeListenersBound || typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }
  historySwipeListenersBound = true;

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!activeHistorySwipe || activeHistorySwipe.inputKind !== 'touch') return;
      if (!e.touches || e.touches.length !== 1) {
        finishHistorySwipe(true);
        return;
      }
      const touch = e.touches[0];
      updateHistorySwipeMove(touch.clientX, touch.clientY, e);
    },
    { passive: false }
  );

  document.addEventListener(
    'touchend',
    () => {
      lastHistorySwipeTouchAt = Date.now();
      if (activeHistorySwipe && activeHistorySwipe.inputKind === 'touch') {
        finishHistorySwipe(false);
      }
    },
    { passive: true }
  );

  document.addEventListener(
    'touchcancel',
    () => {
      lastHistorySwipeTouchAt = Date.now();
      if (activeHistorySwipe && activeHistorySwipe.inputKind === 'touch') {
        finishHistorySwipe(true);
      }
    },
    { passive: true }
  );

  window.addEventListener('mousemove', (e) => {
    if (!activeHistorySwipe || activeHistorySwipe.inputKind !== 'mouse') return;
    updateHistorySwipeMove(e.clientX, e.clientY, e);
  });

  window.addEventListener('mouseup', () => {
    if (activeHistorySwipe && activeHistorySwipe.inputKind === 'mouse') {
      finishHistorySwipe(false);
    }
  });

  window.addEventListener('blur', () => {
    finishHistorySwipe(true);
  });
}

export function renderHistoryList(member, memberHistory, filteredRecords, allMemberRecs = filteredRecords, metric = 'weight') {
  const list = document.getElementById('history-list');
  const countEl = document.getElementById('history-count');
  const pagerEl = document.getElementById('history-pagination');
  if (!list) return;
  const isHeightMetric = metric === 'height';

  activeHistorySwipe = null;
  openHistorySwipeRow = null;
  bindGlobalHistorySwipeListeners();
  syncHistoryFilterUI();

  const reversed = filteredRecords.slice().reverse();
  const total = reversed.length;

  if (total === 0) {
    state.historyPage = 1;
    if (countEl) countEl.textContent = t('history.countTotal', { total: 0 });
    const emptyText = state.historyFilter?.active
      ? t('history.emptyFiltered')
      : t('history.emptyPeriod');
    list.replaceChildren(createEl('li', 'py-3 text-center text-ink-400', emptyText));
    if (pagerEl) {
      pagerEl.classList.add('hidden');
      pagerEl.replaceChildren();
    }
    return;
  }

  const isHidden = !isHeightMetric && isMemberWeightHidden(member);
  const currentYear = getCurrentYearInTimeZone();
  const unitLabel = getWeightUnitLabel();
  const prevValueMap = buildPreviousValueMap(allMemberRecs, isHeightMetric ? 'height_cm' : 'weight_kg');
  const totalPages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  state.historyPage = Math.min(Math.max(1, Number(state.historyPage) || 1), totalPages);

  const startIdx = (state.historyPage - 1) * HISTORY_PAGE_SIZE;
  const endIdx = Math.min(startIdx + HISTORY_PAGE_SIZE, total);
  const pageRecords = reversed.slice(startIdx, endIdx);

  if (countEl) {
    countEl.textContent = totalPages > 1
      ? t('history.countRange', { start: startIdx + 1, end: endIdx, total })
      : t('history.countTotal', { total });
  }

  // 僅針對體重模式計算目前分頁每筆紀錄「當下生效的目標體重」
  const recordTargetSeries = isHeightMetric
    ? { values: pageRecords.map(() => null) }
    : resolveTargetWeightSeries(
        pageRecords.map((r) => r.recorded_at),
        memberHistory,
        member
      );

  const items = pageRecords.map((r, idx) => {
    const li = createEl('li', 'history-swipe-row');
    const contentEl = createEl('div', 'history-swipe-content min-h-[3.5rem] py-2.5 flex items-center gap-2');

    let primaryDisplay;
    let deltaText = t('history.firstRecord');
    let deltaColor = 'text-ink-400';

    if (isHeightMetric) {
      const numericHeight = Number(r.height_cm);
      primaryDisplay = Number.isFinite(numericHeight)
        ? formatHeightCm(numericHeight)
        : `${r.height_cm} cm`;
      const prevHeight = prevValueMap.has(r.id) ? prevValueMap.get(r.id) : null;
      if (prevHeight !== null && Number.isFinite(numericHeight)) {
        const diff = Number((numericHeight - prevHeight).toFixed(1));
        if (diff === 0) {
          deltaText = t('history.flat');
          deltaColor = 'text-ink-400';
        } else if (diff > 0) {
          deltaText = `↗ ${formatHeightDeltaCm(diff)}`;
          deltaColor = 'text-sage-600';
        } else {
          deltaText = `↘ ${formatHeightDeltaCm(diff)}`;
          deltaColor = 'text-ink-500';
        }
      }
    } else {
      const numericWeight = Number(r.weight_kg);
      primaryDisplay = isHidden
        ? `${MASKED_WEIGHT} ${unitLabel}`
        : Number.isFinite(numericWeight)
          ? formatWeight(numericWeight)
          : `${r.weight_kg} ${unitLabel}`;

      const prevWeight = prevValueMap.has(r.id) ? prevValueMap.get(r.id) : null;
      if (prevWeight !== null && Number.isFinite(numericWeight)) {
        const diff = Number((numericWeight - prevWeight).toFixed(2));
        if (diff === 0) {
          deltaText = t('history.flat');
          deltaColor = 'text-ink-400';
        } else if (diff > 0) {
          deltaText = `↗ ${formatWeightDelta(diff)}`;
          deltaColor = 'text-rosewood-600';
        } else {
          deltaText = `↘ ${formatWeightDelta(diff)}`;
          deltaColor = 'text-sage-600';
        }
      }
    }

    // 左欄：體重／身高 ＋ 量測日期（含星期幾），固定欄寬與垂直置中確保各列左緣與中欄起始線筆直對齊
    const leftCol = createEl('div', 'w-[5.75rem] shrink-0 self-stretch flex flex-col justify-center gap-0.5 overflow-hidden');
    const primaryEl = createEl(
      'span',
      `font-semibold text-[15px] leading-5 tabular-nums whitespace-nowrap ${isHidden ? 'text-ink-400' : 'text-ink'}`,
      primaryDisplay
    );
    const dateCell = createEl(
      'span',
      'text-[11.5px] text-ink-400 tabular-nums leading-4 whitespace-nowrap',
      formatHistoryDateWithWeekday(r.recorded_at, currentYear)
    );
    dateCell.setAttribute('title', String(r.recorded_at ?? ''));
    leftCol.append(primaryEl, dateCell);

    // 中欄：目標差距膠囊／WHO 成長百分位膠囊與備註
    const midCol = createEl('div', 'min-w-0 flex-1 self-stretch flex flex-col justify-center items-start gap-1');
    if (isHeightMetric) {
      const hEval = evaluateChildHeightGrowth({
        heightCm: r.height_cm,
        birthDate: member?.birth_date,
        gender: member?.gender,
        recordedAt: r.recorded_at
      });
      if (hEval.status === 'ok') {
        midCol.appendChild(
          createEl(
            'span',
            `inline-block max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] leading-4 font-medium tabular-nums whitespace-nowrap border ${hEval.band.badgeClass}`,
            `${formatPercentileLabel(hEval.percentile)} · Z ${formatZScore(hEval.zScore)}`
          )
        );
      }
    } else {
      const activeTarget = recordTargetSeries.values[idx];
      const targetGap = calculateTargetGap(r.weight_kg, activeTarget);
      if (targetGap) {
        if (isHidden) {
          if (targetGap.isAchieved) {
            midCol.appendChild(
              createEl(
                'span',
                'inline-block max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap bg-sage-50 text-sage-700 border border-sage-200/80',
                t('overview.achieved')
              )
            );
          }
        } else {
          const pillStyle = targetGap.isAchieved
            ? 'bg-sage-50 text-sage-700 border border-sage-200/80'
            : targetGap.gap > 0
              ? 'bg-ochre-50 text-ochre-700 border border-ochre-200/80'
              : 'bg-sage-50 text-sage-700 border border-sage-200/80';
          midCol.appendChild(
            createEl(
              'span',
              `inline-block max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] leading-4 font-medium tabular-nums whitespace-nowrap ${pillStyle}`,
              targetGap.compactLabel
            )
          );
        }
      }
    }

    const noteText = String(r.note ?? '').trim();
    if (noteText) {
      const noteBtn = createEl(
        'button',
        'block w-full text-left text-[12px] leading-4 text-ink-500 hover:text-ink truncate',
        noteText
      );
      noteBtn.type = 'button';
      noteBtn.setAttribute('title', noteText);
      noteBtn.setAttribute('aria-label', t('history.viewNoteAria', { note: noteText }));
      noteBtn.onclick = (e) => {
        if (Date.now() < suppressHistoryClickUntil) return;
        if (openHistorySwipeRow?.row === li) {
          e.stopPropagation();
          closeOpenHistorySwipeRow();
          return;
        }
        showToast(t('history.noteToast', { date: r.recorded_at, note: noteText }), false, 4000);
      };
      midCol.appendChild(noteBtn);
    }

    // 右欄：較前次變化（固定欄寬使各列垂直分隔線筆直對齊）
    const rightCol = createEl(
      'div',
      'w-[5.75rem] shrink-0 self-stretch flex items-center justify-end pl-2 border-l border-oat-100'
    );
    const deltaEl = createEl(
      'span',
      `text-[12px] font-medium leading-4 tabular-nums whitespace-nowrap ${deltaColor}`,
      deltaText
    );
    rightCol.appendChild(deltaEl);

    contentEl.append(leftCol, midCol, rightCol);

    if (!isHidden) {
      li.dataset.swipeDeleteRow = 'true';

      const swipeCue = createEl('span', 'history-swipe-cue');
      swipeCue.setAttribute('aria-hidden', 'true');
      contentEl.appendChild(swipeCue);

      const triggerDelete = async () => {
        if (isHeightMetric) {
          const confirmed = await showConfirmDialog({
            title: t('confirm.deleteTitle'),
            message: t('history.deleteHeightConfirm'),
            confirmLabel: t('confirm.deleteBtn'),
            danger: true
          });
          if (!confirmed) return false;
          if (optimisticDeleteHeightRecord(r.id)) {
            showToast(t('history.deleted'));
            return true;
          }
          return false;
        }
        if (isMemberWeightHidden(member)) {
          showToast(t('history.deleteHiddenBlocked'), true);
          onRefreshChartsCallback();
          return false;
        }
        const confirmed = await showConfirmDialog({
          title: t('confirm.deleteTitle'),
          message: t('history.deleteConfirm'),
          confirmLabel: t('confirm.deleteBtn'),
          danger: true
        });
        if (!confirmed) return false;
        if (optimisticDeleteRecord(r.id)) {
          showToast(t('history.deleted'));
          return true;
        }
        return false;
      };

      const actionBtn = createEl('button', 'history-swipe-action');
      actionBtn.type = 'button';
      const delAria = isHeightMetric ? t('history.deleteHeightAria') : t('history.deleteAria');
      actionBtn.setAttribute('aria-label', delAria);
      actionBtn.setAttribute('title', delAria);
      actionBtn.appendChild(createIcon('trash', 'w-4 h-4 shrink-0'));
      actionBtn.onclick = async (e) => {
        e.stopPropagation();
        const deleted = await triggerDelete();
        if (!deleted) closeOpenHistorySwipeRow();
      };

      const startSwipe = (inputKind, clientX, clientY) => {
        const isCurrentlyOpen = openHistorySwipeRow?.row === li;
        activeHistorySwipe = {
          row: li,
          content: contentEl,
          inputKind,
          startX: clientX,
          startY: clientY,
          baseOffset: isCurrentlyOpen ? -SWIPE_ACTION_WIDTH_PX : 0,
          currentOffset: isCurrentlyOpen ? -SWIPE_ACTION_WIDTH_PX : 0,
          rowWidth: li.getBoundingClientRect?.().width || 280,
          locked: null,
          armed: false,
          onDelete: triggerDelete
        };
      };

      contentEl.addEventListener(
        'touchstart',
        (e) => {
          lastHistorySwipeTouchAt = Date.now();
          if (!e.touches || e.touches.length !== 1) return;
          const touch = e.touches[0];
          startSwipe('touch', touch.clientX, touch.clientY);
        },
        { passive: true }
      );

      contentEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (Date.now() - lastHistorySwipeTouchAt < SWIPE_SYNTHETIC_MOUSE_GUARD_MS) return;
        startSwipe('mouse', e.clientX, e.clientY);
      });

      contentEl.onclick = () => {
        if (Date.now() < suppressHistoryClickUntil) return;
        if (openHistorySwipeRow?.row === li) {
          closeOpenHistorySwipeRow();
        }
      };

      li.append(actionBtn, contentEl);
    } else {
      li.appendChild(contentEl);
    }

    return li;
  });
  list.replaceChildren(...items);

  if (!pagerEl) return;
  if (totalPages <= 1) {
    pagerEl.classList.add('hidden');
    pagerEl.replaceChildren();
    return;
  }

  const goToPage = (targetPage) => {
    state.historyPage = targetPage;
    renderHistoryList(member, memberHistory, filteredRecords, allMemberRecs, metric);
    playSoftFade(list);
  };

  const isFirst = state.historyPage <= 1;
  const isLast = state.historyPage >= totalPages;
  const isMulti = totalPages > 2;

  const leftGroup = createEl('div', 'flex items-center justify-start gap-1');
  if (isMulti) {
    leftGroup.appendChild(
      createPagerButton({ iconName: 'chevronsLeft', ariaLabel: t('history.firstPage'), disabled: isFirst, onClick: () => goToPage(1), compact: true })
    );
  }
  leftGroup.appendChild(
    createPagerButton({
      label: isMulti ? t('history.prevShort') : t('history.prevPage'),
      iconName: 'chevronLeft',
      iconPosition: 'left',
      ariaLabel: t('history.prevPage'),
      disabled: isFirst,
      onClick: () => goToPage(state.historyPage - 1),
      compact: isMulti
    })
  );

  const pageLabel = createEl(
    'span',
    'text-ink-500 font-medium tabular-nums whitespace-nowrap text-center',
    isMulti ? `${state.historyPage} / ${totalPages}` : t('history.pageOf', { page: state.historyPage, total: totalPages })
  );

  const rightGroup = createEl('div', 'flex items-center justify-end gap-1');
  rightGroup.appendChild(
    createPagerButton({
      label: isMulti ? t('history.nextShort') : t('history.nextPage'),
      iconName: 'chevronRight',
      iconPosition: 'right',
      ariaLabel: t('history.nextPage'),
      disabled: isLast,
      onClick: () => goToPage(state.historyPage + 1),
      compact: isMulti
    })
  );
  if (isMulti) {
    rightGroup.appendChild(
      createPagerButton({ iconName: 'chevronsRight', ariaLabel: t('history.lastPage'), disabled: isLast, onClick: () => goToPage(totalPages), compact: true })
    );
  }

  pagerEl.classList.remove('hidden');
  pagerEl.replaceChildren(leftGroup, pageLabel, rightGroup);
}

export function initHistoryFilterControls() {
  const toggleBtn = document.getElementById('btn-history-filter-toggle');
  const startInput = document.getElementById('history-start-date');
  const endInput = document.getElementById('history-end-date');
  const applyBtn = document.getElementById('btn-history-filter-apply');
  const resetBtn = document.getElementById('btn-history-filter-reset');

  const applyCustomRange = (startDate, endDate, { closePanel = true } = {}) => {
    const today = getLocalTodayDate();
    const checked = validateHistoryDateRange(startDate, endDate, today);
    if (checked.error) {
      showToast(checked.error, true);
      return false;
    }
    state.historyFilter = {
      active: true,
      startDate: checked.startDate,
      endDate: checked.endDate
    };
    state.historyPage = 1;
    if (startInput) startInput.value = checked.startDate;
    if (endInput) endInput.value = checked.endDate;
    syncHistoryDateInputBounds();
    if (closePanel) isHistoryFilterPanelOpen = false;
    syncHistoryFilterUI();
    refreshCurrentMemberHistoryOnly(true);
    return true;
  };

  if (toggleBtn) {
    toggleBtn.onclick = () => {
      isHistoryFilterPanelOpen = !isHistoryFilterPanelOpen;
      if (isHistoryFilterPanelOpen && startInput && endInput) {
        if (state.historyFilter.active) {
          startInput.value = state.historyFilter.startDate;
          endInput.value = state.historyFilter.endDate;
        } else if (!startInput.value || !endInput.value) {
          const def = getPresetHistoryRange('3m');
          startInput.value = def.startDate;
          endInput.value = def.endDate;
        }
        syncHistoryDateInputBounds();
      }
      syncHistoryFilterUI();
      if (isHistoryFilterPanelOpen) {
        playSoftFade(document.getElementById('history-filter-panel'));
      }
    };
  }

  if (startInput) {
    startInput.onchange = () => {
      syncHistoryDateInputBounds();
      if (endInput && startInput.value) {
        const today = getLocalTodayDate();
        const maxEnd = addCalendarYears(startInput.value, 1);
        const clampedMax = maxEnd && maxEnd < today ? maxEnd : today;
        if (!endInput.value || endInput.value < startInput.value) {
          endInput.value = clampedMax;
        } else if (endInput.value > clampedMax) {
          endInput.value = clampedMax;
          showToast(t('history.autoAdjustEnd'));
        }
      }
    };
  }

  if (endInput) {
    endInput.onchange = () => {
      if (startInput && endInput.value && startInput.value) {
        const maxEnd = addCalendarYears(startInput.value, 1);
        if (endInput.value < startInput.value) {
          startInput.value = endInput.value;
        } else if (maxEnd && endInput.value > maxEnd) {
          const adjustedStart = addCalendarYears(endInput.value, -1);
          if (adjustedStart) {
            startInput.value = adjustedStart;
            syncHistoryDateInputBounds();
            showToast(t('history.autoAdjustStart'));
          }
        }
      }
    };
  }

  document.querySelectorAll('.history-preset-btn').forEach((btn) => {
    btn.onclick = () => {
      const preset = btn.dataset.historyPreset || '30d';
      const { startDate, endDate } = getPresetHistoryRange(preset);
      applyCustomRange(startDate, endDate, { closePanel: true });
    };
  });

  if (applyBtn) {
    applyBtn.onclick = () => {
      applyCustomRange(startInput?.value, endInput?.value, { closePanel: true });
    };
  }

  if (resetBtn) {
    resetBtn.onclick = () => {
      state.historyFilter = { active: false, startDate: '', endDate: '' };
      state.historyPage = 1;
      isHistoryFilterPanelOpen = false;
      syncHistoryFilterUI();
      refreshCurrentMemberHistoryOnly(true);
      showToast(t('history.filterReset'));
    };
  }
}
