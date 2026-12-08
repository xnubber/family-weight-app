// 彈窗共用工具模組（輸入防呆、生日三欄控制、目標體重微調、隱私表單控制、性別與父母身高解析）
import { createEl } from '../../utils/dom.js';
import { createIcon } from '../../utils/icons.js';
import {
  getUnlockedPin,
  isMemberPrivacyEnabled,
  isMemberUnlocked,
  memberHasPrivacyPin,
  sanitizePinInputValue,
  validatePinConfirmation
} from '../../utils/privacy.js';
import {
  adjustWeightInputValue,
  isValidBirthDate,
  parseBirthDateParts,
  parseHeightValue,
  parseWeightValue,
  sanitizeDatePartDigits,
  sanitizeHeightInputValue,
  sanitizeWeightInputValue
} from '../../utils/validation.js';
import { t } from '../../utils/i18n.js';
import { getWeightInputBounds, getWeightUnitLabel } from '../../utils/units.js';

const CAT_FACTOR_DEFS = [
  { value: '1.2', key: 'petFactor.cat12' },
  { value: '1.4', key: 'petFactor.cat14' },
  { value: '0.8', key: 'petFactor.cat08' },
  { value: '2.5', key: 'petFactor.cat25' }
];

const DOG_FACTOR_DEFS = [
  { value: '1.6', key: 'petFactor.dog16' },
  { value: '1.8', key: 'petFactor.dog18' },
  { value: '1.0', key: 'petFactor.dog10' },
  { value: '2.0', key: 'petFactor.dog20' },
  { value: '3.0', key: 'petFactor.dog30' }
];

export const VALID_MEMBER_TYPES = new Set(['human', 'cat', 'dog']);
export const VALID_GENDERS = new Set(['male', 'female']);

const BCS_OPTION_KEYS = [
  { value: '', key: 'bcsOpt.none' },
  { value: '1', key: 'bcsOpt.1' },
  { value: '2', key: 'bcsOpt.2' },
  { value: '3', key: 'bcsOpt.3' },
  { value: '4', key: 'bcsOpt.4' },
  { value: '5', key: 'bcsOpt.5' },
  { value: '6', key: 'bcsOpt.6' },
  { value: '7', key: 'bcsOpt.7' },
  { value: '8', key: 'bcsOpt.8' },
  { value: '9', key: 'bcsOpt.9' }
];

const TARGET_WEIGHT_STEPS = [-1, -0.5, -0.1, 0.1, 0.5, 1];

export function getBcsOptions() {
  return BCS_OPTION_KEYS.map((item) => ({ value: item.value, label: t(item.key) }));
}

export function getGenderOptions() {
  return [
    { value: '', label: t('common.unset') },
    { value: 'male', label: t('gender.male') },
    { value: 'female', label: t('gender.female') }
  ];
}

export function getGenderLabel(gender) {
  if (gender === 'male') return t('gender.male');
  if (gender === 'female') return t('gender.female');
  return t('common.unset');
}

export function getMemberTypeLabel(type) {
  if (type === 'cat') return t('memberType.cat');
  if (type === 'dog') return t('memberType.dog');
  return t('memberType.human');
}

export function isPetType(type) {
  return type === 'cat' || type === 'dog';
}

export function getPetFactors(type) {
  const defs = type === 'dog' ? DOG_FACTOR_DEFS : CAT_FACTOR_DEFS;
  return defs.map((d) => ({ value: d.value, label: t(d.key) }));
}

export function getDefaultPetFactorNumber(type) {
  return type === 'dog' ? 1.6 : 1.2;
}

export function getSavedPetFactor(member, type) {
  const factors = getPetFactors(type);
  const defaultFactor = String(getDefaultPetFactorNumber(type).toFixed(1));
  if (member?.pet_activity_factor !== null && member?.pet_activity_factor !== undefined) {
    const cloudVal = Number(member.pet_activity_factor).toFixed(1);
    if (factors.some((f) => f.value === cloudVal)) return cloudVal;
  }
  const memberId = member?.id;
  const saved = memberId
    ? (localStorage.getItem(`petFactor:${memberId}`) ||
      (type === 'cat' ? localStorage.getItem(`catFactor:${memberId}`) : null))
    : null;
  return factors.some((f) => f.value === saved) ? saved : defaultFactor;
}

export function parseOptionalBcsInput(rawValue) {
  const trimmed = String(rawValue ?? '').trim();
  if (trimmed === '') return { value: null };
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 9) {
    return { error: t('val.bcsInvalid') };
  }
  return { value: num };
}

export function parseOptionalBirthDateInput(rawValue) {
  const trimmed = String(rawValue ?? '').trim();
  if (trimmed === '') return { value: null };
  if (!isValidBirthDate(trimmed)) {
    return { error: t('val.birthDateInvalid') };
  }
  return { value: trimmed };
}

export function parseOptionalGenderInput(rawValue) {
  const trimmed = String(rawValue ?? '').trim();
  if (trimmed === '') return { value: null };
  if (!VALID_GENDERS.has(trimmed)) {
    return { error: t('val.genderInvalid') };
  }
  return { value: trimmed };
}

export function parseOptionalParentHeightInput(rawValue, label) {
  return parseHeightValue(rawValue, {
    required: false,
    min: 100,
    max: 250,
    label
  });
}

export function formatParentHeightsDisplay(member) {
  const f = member?.father_height_cm !== null && member?.father_height_cm !== undefined && Number.isFinite(Number(member.father_height_cm))
    ? Number(Number(member.father_height_cm).toFixed(1))
    : null;
  const m = member?.mother_height_cm !== null && member?.mother_height_cm !== undefined && Number.isFinite(Number(member.mother_height_cm))
    ? Number(Number(member.mother_height_cm).toFixed(1))
    : null;
  if (f === null && m === null) return t('common.unset');
  if (f !== null && m !== null) {
    return t('profile.parentHeightsBoth', { father: f, mother: m });
  }
  if (f !== null) return t('profile.parentHeightsFatherOnly', { father: f });
  return t('profile.parentHeightsMotherOnly', { mother: m });
}

export function syncParentHeightsVisibility(prefix) {
  const trackEl = document.getElementById(`${prefix}-track-height`);
  const wrapEl = document.getElementById(`${prefix}-parent-heights-wrap`);
  if (!wrapEl) return;
  wrapEl.classList.toggle('hidden', !Boolean(trackEl?.checked));
}

// 綁定獨立「年／月／日」數字輸入格
export function wireBirthDateInputs(yearEl, monthEl, dayEl, { onEnter = null, onEscape = null } = {}) {
  if (!yearEl || !monthEl || !dayEl) return;

  const setupPart = (el, maxLen, { nextEl = null, prevEl = null, padTo2 = false } = {}) => {
    el.addEventListener('input', () => {
      const cleaned = sanitizeDatePartDigits(el.value, maxLen);
      if (el.value !== cleaned) el.value = cleaned;
      if (nextEl && cleaned.length >= maxLen) {
        nextEl.focus();
      }
    });

    if (padTo2) {
      el.addEventListener('blur', () => {
        const cleaned = sanitizeDatePartDigits(el.value, 2);
        if (cleaned.length === 1 && Number(cleaned) >= 1) {
          el.value = cleaned.padStart(2, '0');
        }
      });
    }

    el.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && el.value === '' && prevEl) {
        prevEl.focus();
        return;
      }
      if (e.key === 'Enter' && typeof onEnter === 'function') {
        e.preventDefault();
        e.stopPropagation();
        onEnter();
      } else if (e.key === 'Escape' && typeof onEscape === 'function') {
        e.preventDefault();
        e.stopPropagation();
        onEscape();
      }
    });
  };

  setupPart(yearEl, 4, { nextEl: monthEl });
  setupPart(monthEl, 2, { nextEl: dayEl, prevEl: yearEl, padTo2: true });
  setupPart(dayEl, 2, { prevEl: monthEl, padTo2: true });
}

export function setBirthDateGroupValue(prefix, isoDate) {
  const yearEl = document.getElementById(`${prefix}-birth-year`);
  const monthEl = document.getElementById(`${prefix}-birth-month`);
  const dayEl = document.getElementById(`${prefix}-birth-day`);
  if (!yearEl || !monthEl || !dayEl) return;

  const iso = String(isoDate || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-');
    yearEl.value = y;
    monthEl.value = m;
    dayEl.value = d;
  } else {
    yearEl.value = '';
    monthEl.value = '';
    dayEl.value = '';
  }
}

export function readBirthDateGroup(prefix) {
  const yearEl = document.getElementById(`${prefix}-birth-year`);
  const monthEl = document.getElementById(`${prefix}-birth-month`);
  const dayEl = document.getElementById(`${prefix}-birth-day`);
  return parseBirthDateParts(yearEl?.value ?? '', monthEl?.value ?? '', dayEl?.value ?? '');
}

export function createBirthDateInlineControl(initialIso, { onEnter, onEscape } = {}) {
  const grid = createEl('div', 'grid grid-cols-[1.45fr_1fr_1fr] gap-2');
  const buildBox = (maxLen, placeholderKey, unitKey, ariaKey, padRightCls) => {
    const box = createEl('div', 'relative');
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.maxLength = maxLen;
    input.autocomplete = 'off';
    input.placeholder = t(placeholderKey);
    input.setAttribute('aria-label', t(ariaKey));
    input.className = `w-full border border-sage-500/50 rounded-xl pl-2 ${padRightCls} py-2 text-sm text-center bg-linen text-ink tabular-nums`;
    const unit = createEl(
      'span',
      'pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-ink-400',
      t(unitKey)
    );
    box.append(input, unit);
    return { box, input };
  };

  const yPart = buildBox(4, 'birthInput.yearPlaceholder', 'birthInput.yearUnit', 'birthInput.yearAria', 'pr-6');
  const mPart = buildBox(2, 'birthInput.monthPlaceholder', 'birthInput.monthUnit', 'birthInput.monthAria', 'pr-6');
  const dPart = buildBox(2, 'birthInput.dayPlaceholder', 'birthInput.dayUnit', 'birthInput.dayAria', 'pr-6');

  const iso = String(initialIso || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-');
    yPart.input.value = y;
    mPart.input.value = m;
    dPart.input.value = d;
  }

  wireBirthDateInputs(yPart.input, mPart.input, dPart.input, { onEnter, onEscape });
  grid.append(yPart.box, mPart.box, dPart.box);

  return {
    el: grid,
    yearInput: yPart.input,
    readParsed: () => parseBirthDateParts(yPart.input.value, mPart.input.value, dPart.input.value)
  };
}

export function setWeightInputErrorState(input, hasError) {
  if (!input?.classList) return;
  input.classList.toggle('border-rosewood-500', Boolean(hasError));
}

export function attachWeightInputGuard(input) {
  if (!input || input.dataset?.weightGuardBound === 'true') return;
  if (input.dataset) input.dataset.weightGuardBound = 'true';

  input.addEventListener('input', () => {
    const bounds = getWeightInputBounds();
    const cleaned = sanitizeWeightInputValue(input.value);
    if (input.value !== cleaned) {
      input.value = cleaned;
    }
    if (cleaned === '') {
      setWeightInputErrorState(input, false);
      return;
    }
    const num = Number(cleaned);
    setWeightInputErrorState(input, Number.isFinite(num) && num > bounds.max);
  });

  input.addEventListener('blur', () => {
    const raw = input.value.trim();
    if (raw === '') {
      setWeightInputErrorState(input, false);
      return;
    }
    const parsed = parseWeightValue(raw, { required: false });
    setWeightInputErrorState(input, Boolean(parsed.error));
  });
}

export function attachHeightInputGuard(input) {
  if (!input || input.dataset?.heightGuardBound === 'true') return;
  if (input.dataset) input.dataset.heightGuardBound = 'true';

  input.addEventListener('input', () => {
    const cleaned = sanitizeHeightInputValue(input.value);
    if (input.value !== cleaned) {
      input.value = cleaned;
    }
    if (cleaned === '') {
      setWeightInputErrorState(input, false);
      return;
    }
    const num = Number(cleaned);
    setWeightInputErrorState(input, Number.isFinite(num) && num > 300);
  });

  input.addEventListener('blur', () => {
    const raw = input.value.trim();
    if (raw === '') {
      setWeightInputErrorState(input, false);
      return;
    }
    const parsed = parseHeightValue(raw, { required: false });
    setWeightInputErrorState(input, Boolean(parsed.error));
  });
}

export function syncWeightVisibilityButton(btn, revealed) {
  if (!btn) return;
  const label = revealed ? t('record.toggleHideWeight') : t('record.toggleShowWeight');
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.replaceChildren(createIcon(revealed ? 'eyeOff' : 'eye', 'w-4 h-4'));
}

export function renderTargetWeightStepper(container, inputEl, { getFallbackDisplayValue = () => null } = {}) {
  if (!container || !inputEl) return;
  const unitLabel = getWeightUnitLabel();
  const buttons = TARGET_WEIGHT_STEPS.map((step) => {
    const isPositive = step > 0;
    const label = `${isPositive ? '+' : ''}${step}`;
    const btn = createEl(
      'button',
      isPositive
        ? 'py-1.5 px-0.5 rounded-lg text-[11px] font-medium tabular-nums bg-sage-50 hover:bg-sage-100 text-sage-700 border border-sage-200 transition'
        : 'py-1.5 px-0.5 rounded-lg text-[11px] font-medium tabular-nums bg-oat-100 hover:bg-oat-200/80 text-ink-700 border border-oat-200 transition',
      label
    );
    btn.type = 'button';
    btn.setAttribute('aria-label', t('memberModal.targetStepperAria', { delta: label, unit: unitLabel }));
    btn.onclick = () => {
      inputEl.value = adjustWeightInputValue(inputEl.value, step, {
        fallbackDisplayValue: getFallbackDisplayValue()
      });
      setWeightInputErrorState(inputEl, false);
    };
    return btn;
  });
  container.replaceChildren(...buttons);
}

// 同步各彈窗的體重單位標籤（kg / lb）、BCS 與性別下拉選項
export function syncModalDynamicLabels() {
  const unitLabel = getWeightUnitLabel();
  const memTargetLabel = document.getElementById('mem-target-label');
  const profTargetLabel = document.getElementById('prof-target-label');
  const recWeightLabel = document.getElementById('rec-weight-label');
  const recPetWithLabel = document.getElementById('rec-pet-with-label');
  const recPetOwnerLabel = document.getElementById('rec-pet-owner-label');
  if (memTargetLabel) memTargetLabel.textContent = t('memberModal.targetWeight', { unit: unitLabel });
  if (profTargetLabel) profTargetLabel.textContent = t('memberModal.targetWeight', { unit: unitLabel });
  if (recWeightLabel) recWeightLabel.textContent = t('record.weightLabel', { unit: unitLabel });
  if (recPetWithLabel) recPetWithLabel.textContent = t('record.petCalcWithLabel', { unit: unitLabel });
  if (recPetOwnerLabel) recPetOwnerLabel.textContent = t('record.petCalcOwnerLabel', { unit: unitLabel });

  const bcsOpts = getBcsOptions();
  ['mem-bcs', 'prof-bcs'].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prevVal = sel.value;
    sel.replaceChildren(
      ...bcsOpts.map((item) => {
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        return opt;
      })
    );
    sel.value = prevVal;
  });

  const genderOpts = getGenderOptions();
  ['mem-gender', 'prof-gender'].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prevVal = sel.value;
    sel.replaceChildren(
      ...genderOpts.map((item) => {
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        return opt;
      })
    );
    sel.value = prevVal;
  });
}

function setPinFeedbackMessage(feedbackEl, message = '', tone = 'muted') {
  if (!feedbackEl) return;
  if (!message) {
    feedbackEl.textContent = '';
    feedbackEl.className = 'hidden text-[11px] mt-1 leading-snug';
    return;
  }
  const toneClass =
    tone === 'error'
      ? 'text-rosewood-600'
      : tone === 'success'
        ? 'text-sage-700'
        : 'text-ink-400';
  feedbackEl.textContent = message;
  feedbackEl.className = `text-[11px] mt-1 leading-snug ${toneClass}`;
}

export function syncPrivacyPinConfirmState(prefix) {
  const hideCheckbox = document.getElementById(`${prefix}-hide-weight`);
  const clearCheckbox = document.getElementById(`${prefix}-clear-pin`);
  const pinInput = document.getElementById(`${prefix}-pin`);
  const pinConfirmWrap = document.getElementById(`${prefix}-pin-confirm-wrap`);
  const pinConfirmInput = document.getElementById(`${prefix}-pin-confirm`);
  const feedbackEl = document.getElementById(`${prefix}-pin-feedback`);
  if (!pinInput || !pinConfirmWrap || !pinConfirmInput) return;

  pinInput.classList.remove('border-rosewood-500');
  pinConfirmInput.classList.remove('border-rosewood-500');

  if (!hideCheckbox?.checked || clearCheckbox?.checked) {
    pinConfirmWrap.classList.add('hidden');
    setPinFeedbackMessage(feedbackEl, '');
    return;
  }

  const pin = pinInput.value;
  const confirmVal = pinConfirmInput.value;
  const shouldShowConfirm = pin.length > 0 || confirmVal.length > 0;
  pinConfirmWrap.classList.toggle('hidden', !shouldShowConfirm);

  if (!shouldShowConfirm) {
    setPinFeedbackMessage(feedbackEl, '');
    return;
  }

  if (pin.length === 0 && confirmVal.length > 0) {
    pinInput.classList.add('border-rosewood-500');
    setPinFeedbackMessage(feedbackEl, t('privacy.pinFirstRequired'), 'error');
  } else if (pin.length < 4 && confirmVal.length > 0) {
    pinInput.classList.add('border-rosewood-500');
    setPinFeedbackMessage(feedbackEl, t('privacy.pinMustBe4'), 'error');
  } else if (pin.length < 4) {
    setPinFeedbackMessage(feedbackEl, t('privacy.pinProgress', { count: pin.length }), 'muted');
  } else if (confirmVal.length === 0) {
    setPinFeedbackMessage(feedbackEl, t('privacy.pinConfirmRequired'), 'muted');
  } else if (confirmVal.length === 4 && confirmVal === pin) {
    setPinFeedbackMessage(feedbackEl, t('privacy.pinMatched'), 'success');
  } else if (!pin.startsWith(confirmVal) || confirmVal.length === 4) {
    pinConfirmInput.classList.add('border-rosewood-500');
    setPinFeedbackMessage(feedbackEl, t('privacy.pinMismatch'), 'error');
  } else {
    setPinFeedbackMessage(feedbackEl, t('privacy.pinConfirmProgress', { count: confirmVal.length }), 'muted');
  }
}

export function showPrivacyPinSubmitError(prefix, errorMessage, focusField) {
  const pinInput = document.getElementById(`${prefix}-pin`);
  const pinConfirmWrap = document.getElementById(`${prefix}-pin-confirm-wrap`);
  const pinConfirmInput = document.getElementById(`${prefix}-pin-confirm`);
  const feedbackEl = document.getElementById(`${prefix}-pin-feedback`);
  if (!pinInput || !pinConfirmInput) return;

  if (pinConfirmWrap && (focusField === 'confirm' || pinInput.value.length > 0 || pinConfirmInput.value.length > 0)) {
    pinConfirmWrap.classList.remove('hidden');
  }
  const targetIsConfirm = focusField === 'confirm';
  pinInput.classList.toggle('border-rosewood-500', !targetIsConfirm);
  pinConfirmInput.classList.toggle('border-rosewood-500', targetIsConfirm);
  setPinFeedbackMessage(feedbackEl, errorMessage, 'error');
  (targetIsConfirm ? pinConfirmInput : pinInput).focus();
}

export function syncPrivacyFormUI(prefix, member) {
  const isLockedWithPin = Boolean(member && memberHasPrivacyPin(member) && !isMemberUnlocked(member.id));
  const hideEnabled = member ? isMemberPrivacyEnabled(member) : false;
  const hasPin = member ? memberHasPrivacyPin(member) : false;

  const targetWrap = document.getElementById(`${prefix}-target-wrap`);
  const lockedBox = document.getElementById(`${prefix}-privacy-locked-box`);
  const controls = document.getElementById(`${prefix}-privacy-controls`);
  const hideCheckbox = document.getElementById(`${prefix}-hide-weight`);
  const pinWrap = document.getElementById(`${prefix}-pin-wrap`);
  const pinLabel = document.getElementById(`${prefix}-pin-label`);
  const pinInput = document.getElementById(`${prefix}-pin`);
  const pinConfirmInput = document.getElementById(`${prefix}-pin-confirm`);
  const clearWrap = document.getElementById(`${prefix}-clear-pin-wrap`);
  const clearCheckbox = document.getElementById(`${prefix}-clear-pin`);

  if (targetWrap) targetWrap.classList.toggle('hidden', isLockedWithPin);
  lockedBox.classList.toggle('hidden', !isLockedWithPin);
  controls.classList.toggle('hidden', isLockedWithPin);

  hideCheckbox.checked = hideEnabled;
  pinInput.value = '';
  if (pinConfirmInput) {
    pinConfirmInput.value = '';
    pinConfirmInput.disabled = false;
  }
  clearCheckbox.checked = false;
  pinInput.disabled = false;

  pinLabel.textContent = hasPin ? t('privacy.pinLabelChange') : t('privacy.pinLabelNew');
  pinInput.placeholder = hasPin ? t('privacy.pinPlaceholderChange') : t('privacy.pinPlaceholderNew');

  pinWrap.classList.toggle('hidden', !hideEnabled);
  clearWrap.classList.toggle('hidden', !hideEnabled || !hasPin);
  syncPrivacyPinConfirmState(prefix);
}

export function bindPrivacyControlEvents(prefix) {
  const hideCheckbox = document.getElementById(`${prefix}-hide-weight`);
  const pinWrap = document.getElementById(`${prefix}-pin-wrap`);
  const pinInput = document.getElementById(`${prefix}-pin`);
  const pinConfirmInput = document.getElementById(`${prefix}-pin-confirm`);
  const clearCheckbox = document.getElementById(`${prefix}-clear-pin`);

  hideCheckbox.onchange = () => {
    pinWrap.classList.toggle('hidden', !hideCheckbox.checked);
    if (!hideCheckbox.checked) {
      pinInput.value = '';
      if (pinConfirmInput) {
        pinConfirmInput.value = '';
        pinConfirmInput.disabled = false;
      }
      clearCheckbox.checked = false;
      pinInput.disabled = false;
    }
    syncPrivacyPinConfirmState(prefix);
  };

  clearCheckbox.onchange = () => {
    const clearing = clearCheckbox.checked;
    pinInput.disabled = clearing;
    if (pinConfirmInput) pinConfirmInput.disabled = clearing;
    if (clearing) {
      pinInput.value = '';
      if (pinConfirmInput) pinConfirmInput.value = '';
    }
    syncPrivacyPinConfirmState(prefix);
  };

  pinInput.oninput = () => {
    pinInput.value = sanitizePinInputValue(pinInput.value);
    syncPrivacyPinConfirmState(prefix);
  };

  if (pinConfirmInput) {
    pinConfirmInput.oninput = () => {
      pinConfirmInput.value = sanitizePinInputValue(pinConfirmInput.value);
      syncPrivacyPinConfirmState(prefix);
    };
  }
}

export function extractPrivacySubmitPayload(prefix, existingMember) {
  const isLockedWithPin = Boolean(
    existingMember && memberHasPrivacyPin(existingMember) && !isMemberUnlocked(existingMember.id)
  );
  if (isLockedWithPin) {
    return { locked: true };
  }

  const hideWeight = document.getElementById(`${prefix}-hide-weight`).checked;
  const rawPin = document.getElementById(`${prefix}-pin`).value.trim();
  const rawPinConfirm = document.getElementById(`${prefix}-pin-confirm`)?.value.trim() ?? '';
  const clearPin = document.getElementById(`${prefix}-clear-pin`).checked;

  let validatedPin = null;
  if (hideWeight && !clearPin) {
    const pinCheck = validatePinConfirmation(rawPin, rawPinConfirm);
    if (pinCheck.error) {
      return { error: pinCheck.error, focusField: pinCheck.focusField };
    }
    validatedPin = pinCheck.pin;
  }

  const result = {
    locked: false,
    hide_weight: hideWeight
  };

  if (!hideWeight) {
    if (existingMember && memberHasPrivacyPin(existingMember)) {
      result.privacy_pin = null;
    }
  } else if (clearPin) {
    result.privacy_pin = null;
  } else if (validatedPin) {
    result.privacy_pin = validatedPin;
  }

  if (existingMember && memberHasPrivacyPin(existingMember)) {
    const currentPin = getUnlockedPin(existingMember.id);
    if (currentPin) result.current_pin = currentPin;
  }

  return result;
}
