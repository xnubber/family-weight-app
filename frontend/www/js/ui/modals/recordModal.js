// 新增體重／身高紀錄彈窗模組（批量與單筆模式、毛孩抱著量計算器、異常體重自訂確認對話框）
import {
  state,
  getMemberById,
  getMemberRecords,
  getMemberHeightRecords
} from '../../state.js';
import {
  optimisticAddRecord,
  optimisticAddHeightRecord
} from '../../services/syncQueue.js';
import {
  createEl,
  openModal,
  closeModal,
  playSoftFade,
  showConfirmDialog,
  showToast
} from '../../utils/dom.js';
import { createAvatarNode, resolveMemberAvatar } from '../../utils/avatars.js';
import { MASKED_WEIGHT, isMemberWeightHidden } from '../../utils/privacy.js';
import { formatHeightCm, getLocalTodayDate } from '../../utils/metrics.js';
import {
  checkWeightAnomaly,
  computePetHoldWeight,
  isValidRecordedDate,
  isValidResourceId,
  parseHeightValue,
  parseWeightValue
} from '../../utils/validation.js';
import { t } from '../../utils/i18n.js';
import {
  formatWeight,
  formatWeightNumber,
  getWeightUnitLabel
} from '../../utils/units.js';
import {
  attachHeightInputGuard,
  attachWeightInputGuard,
  getMemberTypeLabel,
  isPetType,
  setWeightInputErrorState,
  syncModalDynamicLabels,
  syncWeightVisibilityButton
} from './shared.js';

let recordModalMode = 'batch'; // 'batch' | 'single'
let singleWeightRevealed = false;
let singlePetCalcExpanded = false;
let isRecordSubmitting = false;

function getQuickOwnerWeights({ preferBatchInputs = false } = {}) {
  const unitLabel = getWeightUnitLabel();
  const batchInputs = preferBatchInputs
    ? Array.from(document.querySelectorAll('#batch-member-rows .batch-weight-input'))
    : [];

  return state.appData.members
    .filter((m) => m.type === 'human' && !isMemberWeightHidden(m))
    .map((m) => {
      if (preferBatchInputs) {
        const matchedInput = batchInputs.find((inp) => inp.dataset.memberId === String(m.id));
        const rawBatch = matchedInput ? matchedInput.value.trim() : '';
        if (rawBatch) {
          const parsed = parseWeightValue(rawBatch, { required: false });
          if (!parsed.error && parsed.displayValue !== null) {
            return {
              id: m.id,
              name: String(m.name ?? ''),
              displayValue: parsed.displayValue.toFixed(2).replace(/\.?0+$/, ''),
              unitLabel
            };
          }
        }
      }
      const recs = getMemberRecords(m.id);
      const latest = recs[recs.length - 1];
      if (!latest) return null;
      return {
        id: m.id,
        name: String(m.name ?? ''),
        displayValue: formatWeightNumber(latest.weight_kg, { trimTrailingZeros: true }),
        unitLabel
      };
    })
    .filter(Boolean);
}

function renderQuickOwnerChips(container, ownerInput, { preferBatchInputs = false, onPicked = () => {} } = {}) {
  if (!container) return;
  const owners = getQuickOwnerWeights({ preferBatchInputs });
  if (owners.length === 0) {
    container.classList.add('hidden');
    container.replaceChildren();
    return;
  }

  container.classList.remove('hidden');
  const label = createEl('span', 'text-[11px] text-ink-400', t('record.petCalcQuickOwner'));
  const chips = owners.map((owner) => {
    const btn = createEl(
      'button',
      'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-linen hover:bg-sage-50 text-ink-700 hover:text-sage-700 border border-oat-200 hover:border-sage-200 transition tabular-nums',
      `${owner.name} ${owner.displayValue} ${owner.unitLabel}`
    );
    btn.type = 'button';
    btn.onclick = () => {
      ownerInput.value = owner.displayValue;
      setWeightInputErrorState(ownerInput, false);
      onPicked();
    };
    return btn;
  });
  container.replaceChildren(label, ...chips);
}

function applyPetHoldCalculation({ withInput, ownerInput, targetInput, feedbackEl }) {
  if (!withInput || !ownerInput || !targetInput || !feedbackEl) return;
  const result = computePetHoldWeight(withInput.value, ownerInput.value);

  if (result.status === 'incomplete') {
    setWeightInputErrorState(withInput, false);
    setWeightInputErrorState(ownerInput, false);
    feedbackEl.textContent = t('record.petCalcHint');
    feedbackEl.className = 'text-[11px] text-ink-400 leading-snug tabular-nums';
    return;
  }

  if (result.status === 'error') {
    setWeightInputErrorState(withInput, true);
    setWeightInputErrorState(ownerInput, false);
    feedbackEl.textContent = result.error;
    feedbackEl.className = 'text-[11px] text-rosewood-600 leading-snug tabular-nums';
    return;
  }

  setWeightInputErrorState(withInput, false);
  setWeightInputErrorState(ownerInput, false);
  targetInput.value = result.inputValue;
  setWeightInputErrorState(targetInput, false);
  feedbackEl.textContent = t('record.petCalcResult', {
    withVal: result.withPet.toFixed(2).replace(/\.?0+$/, ''),
    ownerVal: result.owner.toFixed(2).replace(/\.?0+$/, ''),
    petVal: result.inputValue,
    unit: result.unitLabel
  });
  feedbackEl.className = 'text-[11px] text-sage-700 font-medium leading-snug tabular-nums';
}

function syncSinglePetCalcUI({ reset = false, animate = false } = {}) {
  const select = document.getElementById('rec-member');
  const wrap = document.getElementById('rec-pet-calc-wrap');
  const toggleBtn = document.getElementById('btn-rec-pet-calc-toggle');
  const chevron = document.getElementById('rec-pet-calc-chevron');
  const panel = document.getElementById('rec-pet-calc-panel');
  const quickOwners = document.getElementById('rec-pet-quick-owners');
  const withLabel = document.getElementById('rec-pet-with-label');
  const ownerLabel = document.getElementById('rec-pet-owner-label');
  const withInput = document.getElementById('rec-pet-with-weight');
  const ownerInput = document.getElementById('rec-pet-owner-weight');
  const feedbackEl = document.getElementById('rec-pet-calc-feedback');
  const targetInput = document.getElementById('rec-weight');
  if (!select || !wrap) return;

  const member = getMemberById(select.value);
  const isPet = isPetType(member?.type);
  const unitLabel = getWeightUnitLabel();

  if (withLabel) withLabel.textContent = t('record.petCalcWithLabel', { unit: unitLabel });
  if (ownerLabel) ownerLabel.textContent = t('record.petCalcOwnerLabel', { unit: unitLabel });

  if (reset || !isPet) {
    singlePetCalcExpanded = false;
    if (withInput) {
      withInput.value = '';
      setWeightInputErrorState(withInput, false);
    }
    if (ownerInput) {
      ownerInput.value = '';
      setWeightInputErrorState(ownerInput, false);
    }
    if (feedbackEl) {
      feedbackEl.textContent = t('record.petCalcHint');
      feedbackEl.className = 'text-[11px] text-ink-400 leading-snug tabular-nums';
    }
  }

  wrap.classList.toggle('hidden', !isPet);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', singlePetCalcExpanded ? 'true' : 'false');
  if (chevron) chevron.classList.toggle('rotate-180', singlePetCalcExpanded);
  if (panel) {
    panel.classList.toggle('hidden', !singlePetCalcExpanded);
    if (singlePetCalcExpanded && animate) {
      playSoftFade(panel);
    }
  }

  if (isPet && singlePetCalcExpanded) {
    renderQuickOwnerChips(quickOwners, ownerInput, {
      preferBatchInputs: false,
      onPicked: () => applyPetHoldCalculation({ withInput, ownerInput, targetInput, feedbackEl })
    });
    applyPetHoldCalculation({ withInput, ownerInput, targetInput, feedbackEl });
  }
}

function updateSingleWeightInputMask({ resetReveal = false } = {}) {
  const select = document.getElementById('rec-member');
  const weightInput = document.getElementById('rec-weight');
  const toggleBtn = document.getElementById('btn-rec-weight-visibility');
  if (!select || !weightInput) return;
  if (resetReveal) singleWeightRevealed = false;

  const member = getMemberById(select.value);
  const masked = isMemberWeightHidden(member);
  const unitLabel = getWeightUnitLabel();

  weightInput.inputMode = 'decimal';
  weightInput.autocomplete = 'off';

  if (masked) {
    weightInput.type = singleWeightRevealed ? 'text' : 'password';
    weightInput.placeholder = t('record.weightPlaceholderHidden');
    weightInput.classList.add('pr-10');
    if (toggleBtn) {
      toggleBtn.classList.remove('hidden');
      syncWeightVisibilityButton(toggleBtn, singleWeightRevealed);
    }
  } else {
    singleWeightRevealed = false;
    weightInput.type = 'text';
    weightInput.placeholder = t('record.weightPlaceholder', { unit: unitLabel });
    weightInput.classList.remove('pr-10');
    if (toggleBtn) {
      toggleBtn.classList.add('hidden');
      toggleBtn.replaceChildren();
    }
  }
}

function syncSingleHeightInputUI({ reset = false } = {}) {
  const select = document.getElementById('rec-member');
  const wrap = document.getElementById('rec-height-wrap');
  const input = document.getElementById('rec-height');
  if (!select || !wrap || !input) return;

  const member = getMemberById(select.value);
  const showHeight = Boolean(member && member.type === 'human' && member.track_height);
  wrap.classList.toggle('hidden', !showHeight);

  if (reset || !showHeight) {
    input.value = '';
    setWeightInputErrorState(input, false);
  }
  if (showHeight) {
    const hRecs = getMemberHeightRecords(member.id);
    const latestH = hRecs[hRecs.length - 1]?.height_cm ?? member.height_cm;
    input.placeholder = latestH !== null && latestH !== undefined && Number.isFinite(Number(latestH))
      ? `${Number(Number(latestH).toFixed(1))} cm`
      : t('record.heightPlaceholder');
  }
}

function setRecordModalMode(mode, animate = false) {
  recordModalMode = mode === 'single' ? 'single' : 'batch';
  const isBatch = recordModalMode === 'batch';

  const batchFields = document.getElementById('rec-batch-fields');
  const singleFields = document.getElementById('rec-single-fields');
  batchFields.classList.toggle('hidden', !isBatch);
  singleFields.classList.toggle('hidden', isBatch);
  if (animate) {
    playSoftFade(isBatch ? batchFields : singleFields);
  }

  const batchBtn = document.getElementById('btn-rec-mode-batch');
  const singleBtn = document.getElementById('btn-rec-mode-single');
  batchBtn.className = isBatch
    ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-linen text-sage-700 shadow-sm'
    : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-ink-500';
  singleBtn.className = !isBatch
    ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-linen text-sage-700 shadow-sm'
    : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-ink-500';

  document.getElementById('btn-rec-submit').textContent = isBatch
    ? t('record.saveBatch')
    : t('record.saveSingle');
  if (!isBatch) {
    updateSingleWeightInputMask({ resetReveal: true });
    syncSingleHeightInputUI({ reset: false });
    syncSinglePetCalcUI({ reset: false });
  }
}

function renderBatchMemberRows() {
  const container = document.getElementById('batch-member-rows');
  const unitLabel = getWeightUnitLabel();
  const rows = state.appData.members.map((m) => {
    const recs = getMemberRecords(m.id);
    const latest = recs[recs.length - 1];
    const isHidden = isMemberWeightHidden(m);
    const isPet = isPetType(m.type);
    const isHeightTracked = !isPet && Boolean(m.track_height);

    const rowWrap = createEl('div', 'py-2.5');
    const row = createEl('div', 'flex items-center justify-between gap-2.5');
    const leftGroup = createEl('div', 'flex items-center gap-2.5 min-w-0 flex-1');
    const labelWrap = createEl('div', 'min-w-0 flex-1');
    const subtitleText = isHidden
      ? (latest ? `${MASKED_WEIGHT} ${unitLabel}` : t('settings.privacyHideSuffix'))
      : (latest ? formatWeight(latest.weight_kg, { trimTrailingZeros: true }) : t('overview.noRecords'));

    const subLine = createEl('div', 'flex flex-wrap items-center gap-1.5 mt-0.5');
    subLine.append(createEl('span', 'text-fluid-label text-ink-400 tabular-nums', subtitleText));

    labelWrap.append(
      createEl('div', 'font-medium text-sm text-ink leading-snug break-words', String(m.name ?? '')),
      subLine
    );
    leftGroup.append(createAvatarNode(resolveMemberAvatar(m), 'w-8 h-8'), labelWrap);

    const inputWrap = createEl('div', 'flex items-center gap-1.5 shrink-0');
    const input = document.createElement('input');
    input.type = isHidden ? 'password' : 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    const latestDisplay = latest ? formatWeightNumber(latest.weight_kg, { trimTrailingZeros: true }) : '';
    input.placeholder = isHidden
      ? t('record.batchPlaceholderHidden', { unit: unitLabel })
      : (latestDisplay || t('record.batchPlaceholder', { unit: unitLabel }));
    input.dataset.memberId = String(m.id);
    input.dataset.memberName = String(m.name ?? '');
    input.className = isHidden
      ? 'batch-weight-input w-28 border rounded-xl pl-2.5 pr-8 py-1.5 text-sm text-right tabular-nums'
      : 'batch-weight-input w-24 border rounded-xl px-2.5 py-1.5 text-sm text-right tabular-nums';
    attachWeightInputGuard(input);

    if (isHidden) {
      let revealed = false;
      const fieldBox = createEl('div', 'relative');
      const eyeBtn = createEl(
        'button',
        'absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-ink-400 hover:text-ink-700 hover:bg-oat-100'
      );
      eyeBtn.type = 'button';
      syncWeightVisibilityButton(eyeBtn, revealed);
      eyeBtn.onclick = () => {
        revealed = !revealed;
        input.type = revealed ? 'text' : 'password';
        syncWeightVisibilityButton(eyeBtn, revealed);
      };
      fieldBox.append(input, eyeBtn);
      inputWrap.append(fieldBox, createEl('span', 'text-xs text-ink-400', unitLabel));
    } else {
      inputWrap.append(input, createEl('span', 'text-xs text-ink-400', unitLabel));
    }

    row.append(leftGroup, inputWrap);
    rowWrap.append(row);

    if (isHeightTracked) {
      const hRecs = getMemberHeightRecords(m.id);
      const latestHeightVal = hRecs[hRecs.length - 1]?.height_cm ?? m.height_cm;
      const heightRow = createEl('div', 'flex items-center justify-between gap-2.5 mt-2 pl-10');
      const heightHintText = latestHeightVal !== null && latestHeightVal !== undefined && Number.isFinite(Number(latestHeightVal))
        ? `${t('overview.latestHeight')} ${formatHeightCm(latestHeightVal)}`
        : t('record.batchHeightPlaceholder');
      heightRow.append(
        createEl('span', 'text-fluid-label text-sage-700/80 tabular-nums truncate', heightHintText)
      );

      const hWrap = createEl('div', 'flex items-center gap-1.5 shrink-0');
      const hInput = document.createElement('input');
      hInput.type = 'text';
      hInput.inputMode = 'decimal';
      hInput.autocomplete = 'off';
      hInput.placeholder = latestHeightVal !== null && latestHeightVal !== undefined && Number.isFinite(Number(latestHeightVal))
        ? String(Number(Number(latestHeightVal).toFixed(1)))
        : t('record.batchHeightPlaceholder');
      hInput.dataset.memberId = String(m.id);
      hInput.dataset.memberName = String(m.name ?? '');
      hInput.className = 'batch-height-input w-24 border rounded-xl px-2.5 py-1.5 text-sm text-right tabular-nums';
      attachHeightInputGuard(hInput);
      hWrap.append(hInput, createEl('span', 'text-xs text-ink-400', 'cm'));
      heightRow.append(hWrap);
      rowWrap.append(heightRow);
    }

    if (isPet) {
      let calcOpen = false;
      const calcToggleBtn = createEl(
        'button',
        'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-sage-50 hover:bg-sage-100 text-sage-700 border border-sage-200/80 transition',
        t('record.petCalcShortBtn')
      );
      calcToggleBtn.type = 'button';
      calcToggleBtn.setAttribute('aria-expanded', 'false');
      subLine.append(calcToggleBtn);

      const calcPanel = createEl('div', 'hidden mt-2 bg-oat-50 border border-oat-200 rounded-xl p-2.5 space-y-2');
      const quickOwnersEl = createEl('div', 'hidden flex flex-wrap items-center gap-1.5');
      const grid = createEl('div', 'grid grid-cols-2 gap-2');

      const withBox = createEl('div');
      withBox.append(createEl('label', 'block text-[11px] text-ink-500', t('record.petCalcWithLabel', { unit: unitLabel })));
      const withInput = document.createElement('input');
      withInput.type = 'text';
      withInput.inputMode = 'decimal';
      withInput.autocomplete = 'off';
      withInput.placeholder = t('record.petCalcWithPlaceholder');
      withInput.className = 'w-full border rounded-lg px-2 py-1.5 text-xs tabular-nums mt-1 bg-linen';
      attachWeightInputGuard(withInput);
      withBox.append(withInput);

      const ownerBox = createEl('div');
      ownerBox.append(createEl('label', 'block text-[11px] text-ink-500', t('record.petCalcOwnerLabel', { unit: unitLabel })));
      const ownerInput = document.createElement('input');
      ownerInput.type = 'text';
      ownerInput.inputMode = 'decimal';
      ownerInput.autocomplete = 'off';
      ownerInput.placeholder = t('record.petCalcOwnerPlaceholder');
      ownerInput.className = 'w-full border rounded-lg px-2 py-1.5 text-xs tabular-nums mt-1 bg-linen';
      attachWeightInputGuard(ownerInput);
      ownerBox.append(ownerInput);

      grid.append(withBox, ownerBox);
      const feedbackEl = createEl('p', 'text-[11px] text-ink-400 leading-snug tabular-nums', t('record.petCalcHint'));
      calcPanel.append(quickOwnersEl, grid, feedbackEl);
      rowWrap.append(calcPanel);

      const recalc = () =>
        applyPetHoldCalculation({ withInput, ownerInput, targetInput: input, feedbackEl });

      withInput.addEventListener('input', recalc);
      ownerInput.addEventListener('input', recalc);

      calcToggleBtn.onclick = () => {
        calcOpen = !calcOpen;
        calcToggleBtn.setAttribute('aria-expanded', calcOpen ? 'true' : 'false');
        calcPanel.classList.toggle('hidden', !calcOpen);
        if (calcOpen) {
          renderQuickOwnerChips(quickOwnersEl, ownerInput, {
            preferBatchInputs: true,
            onPicked: recalc
          });
          playSoftFade(calcPanel);
          recalc();
        }
      };
    }

    return rowWrap;
  });

  container.replaceChildren(...rows);
}

export function openRecordModal(preselectedMemberId = null, mode = 'batch') {
  if (state.appData.members.length === 0) return showToast(t('record.noMembers'), true);
  syncModalDynamicLabels();
  const today = getLocalTodayDate();

  const select = document.getElementById('rec-member');
  const options = state.appData.members.map((m) => {
    const opt = document.createElement('option');
    opt.value = String(m.id);
    opt.textContent = `${m.name ?? ''} (${getMemberTypeLabel(m.type)})`;
    return opt;
  });
  select.replaceChildren(...options);

  if (preselectedMemberId && state.appData.members.some((m) => m.id === preselectedMemberId)) {
    select.value = String(preselectedMemberId);
  }

  const singleWeightInput = document.getElementById('rec-weight');
  singleWeightInput.value = '';
  setWeightInputErrorState(singleWeightInput, false);
  singleWeightRevealed = false;
  syncSingleHeightInputUI({ reset: true });
  syncSinglePetCalcUI({ reset: true });
  document.getElementById('rec-note').value = '';
  document.getElementById('rec-date').value = today;

  document.getElementById('batch-date').value = today;
  renderBatchMemberRows();

  setRecordModalMode(mode);
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
  openModal('modal-record');
}

export function initRecordModal() {
  document.getElementById('btn-rec-mode-batch').onclick = () => setRecordModalMode('batch', true);
  document.getElementById('btn-rec-mode-single').onclick = () => setRecordModalMode('single', true);
  document.getElementById('rec-member').onchange = () => {
    updateSingleWeightInputMask({ resetReveal: true });
    syncSingleHeightInputUI({ reset: true });
    syncSinglePetCalcUI({ reset: true });
  };

  const singleVisBtn = document.getElementById('btn-rec-weight-visibility');
  if (singleVisBtn) {
    singleVisBtn.onclick = () => {
      singleWeightRevealed = !singleWeightRevealed;
      updateSingleWeightInputMask();
    };
  }

  const recPetCalcToggle = document.getElementById('btn-rec-pet-calc-toggle');
  if (recPetCalcToggle) {
    recPetCalcToggle.onclick = () => {
      singlePetCalcExpanded = !singlePetCalcExpanded;
      syncSinglePetCalcUI({ reset: false, animate: true });
    };
  }

  const recPetWithInput = document.getElementById('rec-pet-with-weight');
  const recPetOwnerInput = document.getElementById('rec-pet-owner-weight');
  const recPetFeedback = document.getElementById('rec-pet-calc-feedback');
  const recWeightInput = document.getElementById('rec-weight');
  if (recPetWithInput && recPetOwnerInput) {
    attachWeightInputGuard(recPetWithInput);
    attachWeightInputGuard(recPetOwnerInput);
    const recalcSinglePet = () =>
      applyPetHoldCalculation({
        withInput: recPetWithInput,
        ownerInput: recPetOwnerInput,
        targetInput: recWeightInput,
        feedbackEl: recPetFeedback
      });
    recPetWithInput.addEventListener('input', recalcSinglePet);
    recPetOwnerInput.addEventListener('input', recalcSinglePet);
  }
  attachWeightInputGuard(recWeightInput);
  attachHeightInputGuard(document.getElementById('rec-height'));

  document.getElementById('btn-open-record-modal').onclick = () => {
    openRecordModal(state.selectedMemberId, 'batch');
  };

  const getLatestWeightForMember = (memberId) => {
    const recs = getMemberRecords(memberId);
    return recs.length > 0 ? recs[recs.length - 1].weight_kg : null;
  };

  document.getElementById('form-record').onsubmit = async (e) => {
    e.preventDefault();
    if (isRecordSubmitting) return;
    isRecordSubmitting = true;
    const unitLabel = getWeightUnitLabel();

    try {
      if (recordModalMode === 'batch') {
        const batchDate = document.getElementById('batch-date').value.trim();
        if (!isValidRecordedDate(batchDate)) return showToast(t('record.errInvalidDate'), true);

        const weightInputs = Array.from(document.querySelectorAll('#batch-member-rows .batch-weight-input'));
        const heightInputs = Array.from(document.querySelectorAll('#batch-member-rows .batch-height-input'));
        const weightsToSubmit = [];
        const heightsToSubmit = [];

        for (const input of weightInputs) {
          const raw = input.value.trim();
          if (raw === '') {
            setWeightInputErrorState(input, false);
            continue;
          }
          const memberId = input.dataset.memberId || '';
          const memberName = input.dataset.memberName || t('memberType.human');
          if (!isValidResourceId(memberId)) return showToast(t('val.invalidMemberId'), true);

          const parsed = parseWeightValue(raw, {
            required: true,
            label: `${memberName} ${t('record.weightLabel', { unit: unitLabel })}`
          });
          if (parsed.error) {
            setWeightInputErrorState(input, true);
            input.focus();
            return showToast(parsed.error, true);
          }
          setWeightInputErrorState(input, false);

          const member = getMemberById(memberId);
          const warning = checkWeightAnomaly({
            member,
            weightKg: parsed.value,
            latestWeightKg: getLatestWeightForMember(memberId),
            isHidden: isMemberWeightHidden(member)
          });
          if (warning) {
            const confirmed = await showConfirmDialog({
              title: t('confirm.defaultTitle'),
              message: warning,
              confirmLabel: t('confirm.continueBtn'),
              danger: false
            });
            if (!confirmed) {
              input.focus();
              return;
            }
          }

          weightsToSubmit.push({
            member_id: memberId,
            weight_kg: parsed.value,
            recorded_at: batchDate,
            note: ''
          });
        }

        for (const hInput of heightInputs) {
          const raw = hInput.value.trim();
          if (raw === '') {
            setWeightInputErrorState(hInput, false);
            continue;
          }
          const memberId = hInput.dataset.memberId || '';
          const memberName = hInput.dataset.memberName || t('memberType.human');
          if (!isValidResourceId(memberId)) return showToast(t('val.invalidMemberId'), true);

          const parsed = parseHeightValue(raw, {
            required: true,
            label: `${memberName} ${t('record.heightLabel')}`
          });
          if (parsed.error) {
            setWeightInputErrorState(hInput, true);
            hInput.focus();
            return showToast(parsed.error, true);
          }
          setWeightInputErrorState(hInput, false);

          heightsToSubmit.push({
            member_id: memberId,
            height_cm: parsed.value,
            recorded_at: batchDate,
            note: ''
          });
        }

        const totalCount = weightsToSubmit.length + heightsToSubmit.length;
        if (totalCount === 0) {
          return showToast(t('record.errNoBatchEntries'), true);
        }

        closeModal('modal-record');
        e.target.reset();
        weightsToSubmit.forEach((payload) => optimisticAddRecord(payload));
        heightsToSubmit.forEach((payload) => optimisticAddHeightRecord(payload));
        showToast(
          heightsToSubmit.length > 0
            ? t('record.savedBatchMixed', { count: totalCount })
            : t('record.savedBatch', { count: totalCount })
        );
        return;
      }

      // 單筆模式
      const memberId = document.getElementById('rec-member').value.trim();
      const weightInput = document.getElementById('rec-weight');
      const heightInput = document.getElementById('rec-height');
      const recordedAt = document.getElementById('rec-date').value.trim();
      const note = document.getElementById('rec-note').value.trim();

      if (!isValidResourceId(memberId)) return showToast(t('record.errMember'), true);
      if (!isValidRecordedDate(recordedAt)) return showToast(t('record.errInvalidDate'), true);
      if (note.length > 200) return showToast(t('record.errNoteLength'), true);

      const member = getMemberById(memberId);
      const isHeightTracked = Boolean(member && member.type === 'human' && member.track_height);
      const weightRaw = weightInput.value.trim();
      const heightRaw = isHeightTracked && heightInput ? heightInput.value.trim() : '';

      if (isHeightTracked && !weightRaw && !heightRaw) {
        return showToast(t('record.errNoSingleEntry'), true);
      }

      let weightValue = null;
      if (!isHeightTracked || weightRaw !== '') {
        const weightParsed = parseWeightValue(weightRaw, {
          required: true,
          label: t('record.weightLabel', { unit: unitLabel })
        });
        if (weightParsed.error) {
          setWeightInputErrorState(weightInput, true);
          weightInput.focus();
          return showToast(weightParsed.error, true);
        }
        setWeightInputErrorState(weightInput, false);

        const warning = checkWeightAnomaly({
          member,
          weightKg: weightParsed.value,
          latestWeightKg: getLatestWeightForMember(memberId),
          isHidden: isMemberWeightHidden(member)
        });
        if (warning) {
          const confirmed = await showConfirmDialog({
            title: t('confirm.defaultTitle'),
            message: warning,
            confirmLabel: t('confirm.continueBtn'),
            danger: false
          });
          if (!confirmed) {
            weightInput.focus();
            return;
          }
        }
        weightValue = weightParsed.value;
      } else {
        setWeightInputErrorState(weightInput, false);
      }

      let heightValue = null;
      if (isHeightTracked && heightRaw !== '') {
        const heightParsed = parseHeightValue(heightRaw, {
          required: true,
          label: t('record.heightLabel')
        });
        if (heightParsed.error) {
          setWeightInputErrorState(heightInput, true);
          heightInput.focus();
          return showToast(heightParsed.error, true);
        }
        setWeightInputErrorState(heightInput, false);
        heightValue = heightParsed.value;
      } else if (heightInput) {
        setWeightInputErrorState(heightInput, false);
      }

      singleWeightRevealed = false;
      closeModal('modal-record');
      e.target.reset();

      if (weightValue !== null) {
        optimisticAddRecord({
          member_id: memberId,
          weight_kg: weightValue,
          recorded_at: recordedAt,
          note
        });
      }
      if (heightValue !== null) {
        optimisticAddHeightRecord({
          member_id: memberId,
          height_cm: heightValue,
          recorded_at: recordedAt,
          note
        });
      }

      if (weightValue !== null && heightValue !== null) {
        showToast(t('record.savedSingleBoth'));
      } else if (heightValue !== null) {
        showToast(t('record.savedSingleHeight'));
      } else {
        showToast(t('record.savedSingle'));
      }
    } finally {
      isRecordSubmitting = false;
    }
  };
}
