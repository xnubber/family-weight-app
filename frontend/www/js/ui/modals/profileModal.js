// 個人資訊與編輯彈窗模組（含原地單欄編輯、快捷頭像抽屜、BMI／毛孩熱量／WHO 成長曲線指標卡）
import {
  state,
  getMemberById,
  getMemberRecords,
  getMemberHeightRecords
} from '../../state.js';
import { optimisticUpdateMember } from '../../services/syncQueue.js';
import {
  createEl,
  openModal,
  closeModal,
  isModalOpen,
  playSoftFade,
  showToast
} from '../../utils/dom.js';
import { createIcon } from '../../utils/icons.js';
import {
  createAvatarNode,
  isValidAvatarId,
  renderAvatarPicker,
  resolveMemberAvatar
} from '../../utils/avatars.js';
import {
  MASKED_WEIGHT,
  getUnlockedPin,
  isMemberPrivacyEnabled,
  isMemberUnlocked,
  isMemberWeightHidden,
  lockMember,
  memberHasPrivacyPin
} from '../../utils/privacy.js';
import {
  calculateAgeInfo,
  calculateBmi,
  calculateGoalProgress,
  calculateHealthyWeightRange,
  calculatePetCalories,
  calculateWeeklyWeightChangePct,
  getBcsMeta,
  getLocalTodayDate
} from '../../utils/metrics.js';
import {
  isValidResourceId,
  parseStrictNumber,
  parseWeightValue
} from '../../utils/validation.js';
import { t } from '../../utils/i18n.js';
import {
  formatWeight,
  formatWeightDelta,
  formatWeightNumber,
  getWeightUnitLabel
} from '../../utils/units.js';
import { buildChildGrowthCard } from '../growthCard.js';
import {
  VALID_GENDERS,
  attachHeightInputGuard,
  attachWeightInputGuard,
  createBirthDateInlineControl,
  extractPrivacySubmitPayload,
  formatParentHeightsDisplay,
  getBcsOptions,
  getGenderLabel,
  getGenderOptions,
  getMemberTypeLabel,
  getPetFactors,
  getSavedPetFactor,
  isPetType,
  parseOptionalBcsInput,
  parseOptionalBirthDateInput,
  parseOptionalGenderInput,
  parseOptionalParentHeightInput,
  readBirthDateGroup,
  renderTargetWeightStepper,
  setBirthDateGroupValue,
  setWeightInputErrorState,
  showPrivacyPinSubmitError,
  syncModalDynamicLabels,
  syncParentHeightsVisibility,
  syncPrivacyFormUI,
  wireBirthDateInputs
} from './shared.js';
import { openPrivacySettingsModal, requestMemberUnlock } from './privacyModal.js';
import { openRecordModal } from './recordModal.js';

let hasProfileHealthCard = false;
let activeProfileContext = null; // { memberId, onNavigateToChart }
let activeProfileInlineField = null;
let isInlineAvatarDrawerOpen = false;

function setInlineAvatarDrawer(isOpen) {
  isInlineAvatarDrawerOpen = Boolean(isOpen);
  const drawer = document.getElementById('prof-inline-avatar-drawer');
  if (!drawer) return;
  drawer.classList.toggle('hidden', !isInlineAvatarDrawerOpen);
  if (isInlineAvatarDrawerOpen) {
    playSoftFade(drawer);
  }
}

export function clearProfileModalState() {
  activeProfileContext = null;
  activeProfileInlineField = null;
  setInlineAvatarDrawer(false);
}

export function handleProfileBackAction() {
  if (isInlineAvatarDrawerOpen) {
    setInlineAvatarDrawer(false);
    return true;
  }
  if (activeProfileInlineField && activeProfileContext) {
    activeProfileInlineField = null;
    openProfileModal(activeProfileContext.memberId, {
      onNavigateToChart: activeProfileContext.onNavigateToChart
    });
    return true;
  }
  const editFields = document.getElementById('prof-edit-fields');
  if (editFields && !editFields.classList.contains('hidden')) {
    document.getElementById('btn-prof-cancel-edit')?.click?.();
    return true;
  }
  clearProfileModalState();
  return false;
}

export function refreshOpenProfileModalIfAny(targetMemberId = null) {
  if (!isModalOpen('modal-profile') || !activeProfileContext) return;
  if (targetMemberId !== null && activeProfileContext.memberId !== targetMemberId) return;
  const stillExists = Boolean(getMemberById(activeProfileContext.memberId));
  if (!stillExists) {
    closeModal('modal-profile');
    activeProfileContext = null;
    return;
  }
  openProfileModal(activeProfileContext.memberId, {
    onNavigateToChart: activeProfileContext.onNavigateToChart
  });
}

function renderProfileHealthCard(member, latest, { onCompleteProfile = null } = {}) {
  const card = document.getElementById('prof-health-card');
  const isHuman = member.type === 'human';
  const isHidden = isMemberWeightHidden(member);

  if (isHuman) {
    const heightRecs = member.track_height ? getMemberHeightRecords(member.id) : [];
    const growthCardEl = member.track_height
      ? buildChildGrowthCard({
          member,
          heightRecords: heightRecs,
          onCompleteProfile,
          variant: 'embedded'
        })
      : null;

    const bmiRes = latest && member.height_cm ? calculateBmi(latest.weight_kg, member.height_cm) : null;
    const range = member.height_cm ? calculateHealthyWeightRange(member.height_cm) : null;

    if (!growthCardEl && !bmiRes && !range) {
      hasProfileHealthCard = false;
      card.classList.add('hidden');
      card.replaceChildren();
      return;
    }

    hasProfileHealthCard = true;
    card.className = 'rounded-2xl p-3.5 text-sm space-y-2.5 border bg-sage-50/75 border-sage-200';

    const children = [];
    if (growthCardEl) {
      children.push(growthCardEl);
    }

    if (bmiRes || range) {
      const bmiSection = createEl(
        'div',
        growthCardEl ? 'pt-2.5 border-t border-sage-200/80 space-y-2' : 'space-y-2'
      );
      const header = createEl('div', 'flex flex-wrap justify-between items-center gap-1.5');
      const titleWrap = createEl('span', 'font-medium text-sage-700 text-xs inline-flex items-center gap-1.5');
      titleWrap.append(
        createIcon('leaf', 'w-3.5 h-3.5 shrink-0'),
        createEl('span', '', t('health.humanTitle'))
      );
      header.appendChild(titleWrap);

      if (bmiRes) {
        const badgeClass = bmiRes.statusKey === 'normal'
          ? 'bg-sage-100 text-sage-700 border border-sage-200'
          : bmiRes.statusKey === 'under'
            ? 'bg-oat-100 text-ink-700 border border-oat-200'
            : 'bg-ochre-100 text-ochre-700 border border-ochre-200';
        const badgeText = isHidden
          ? bmiRes.status
          : `BMI ${bmiRes.bmi.toFixed(1)} · ${bmiRes.status}`;
        header.appendChild(
          createEl('span', `text-xs font-medium px-2 py-0.5 rounded-full tabular-nums whitespace-nowrap ${badgeClass}`, badgeText)
        );
      }

      bmiSection.appendChild(header);
      if (range) {
        const minDisp = formatWeightNumber(range.minKg, { decimals: 1, trimTrailingZeros: true });
        const maxDisp = formatWeight(range.maxKg, { decimals: 1, trimTrailingZeros: true });
        const row = createEl('div', 'flex flex-wrap justify-between items-baseline gap-x-2 gap-y-0.5 text-xs text-ink-500');
        row.append(
          createEl('span', '', 'BMI 18.5–24.0'),
          createEl('strong', 'text-ink font-semibold tabular-nums whitespace-nowrap', `${minDisp}–${maxDisp}`)
        );
        bmiSection.appendChild(row);
      }
      children.push(bmiSection);
    }

    card.replaceChildren(...children);
    return;
  }

  const bcsMeta = getBcsMeta(member.bcs_score);
  if (!latest && !bcsMeta) {
    hasProfileHealthCard = false;
    card.classList.add('hidden');
    card.replaceChildren();
    return;
  }

  const isDog = member.type === 'dog';
  hasProfileHealthCard = true;
  card.className = isDog
    ? 'rounded-2xl p-3.5 text-sm space-y-2.5 border bg-ochre-50/80 border-ochre-200'
    : 'rounded-2xl p-3.5 text-sm space-y-2.5 border bg-clay-50/80 border-clay-200';

  const children = [];

  if (latest) {
    const header = createEl('div', 'flex flex-wrap justify-between items-center gap-2');
    const titleWrap = createEl(
      'span',
      `font-medium text-xs shrink-0 inline-flex items-center gap-1.5 ${isDog ? 'text-ochre-700' : 'text-clay-700'}`
    );
    titleWrap.append(
      createIcon('paw', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', isDog ? t('health.dogTitle') : t('health.catTitle'))
    );
    header.appendChild(titleWrap);

    if (isHidden) {
      children.push(
        header,
        createEl('p', 'text-xs text-ink-500 leading-relaxed', t('health.petHiddenHint'))
      );
    } else {
      const factors = getPetFactors(member.type);
      const factorSelect = document.createElement('select');
      factorSelect.className = `max-w-full border rounded-lg px-2 py-1 text-xs bg-linen text-ink-700 ${isDog ? 'border-ochre-200' : 'border-clay-200'}`;
      factors.forEach((optCfg) => {
        const opt = document.createElement('option');
        opt.value = optCfg.value;
        opt.textContent = optCfg.label;
        factorSelect.appendChild(opt);
      });
      factorSelect.value = getSavedPetFactor(member, member.type);

      const resultGrid = createEl('div', 'grid grid-cols-2 gap-2 bg-linen/90 border border-oat-200/70 rounded-xl p-2.5 text-center');
      const renderPetResult = () => {
        const res = calculatePetCalories(latest.weight_kg, factorSelect.value);
        if (!res) return;
        const colRer = createEl('div', 'min-w-0');
        colRer.append(
          createEl('div', 'text-fluid-label text-ink-400', t('health.rerLabel')),
          createEl('div', 'text-fluid-metric font-semibold text-ink tabular-nums whitespace-nowrap mt-0.5', `${res.rer} kcal`)
        );
        const colDer = createEl('div', 'min-w-0');
        colDer.append(
          createEl('div', 'text-fluid-label text-ink-400', t('health.derLabel')),
          createEl('div', `text-fluid-metric font-semibold tabular-nums whitespace-nowrap mt-0.5 ${isDog ? 'text-ochre-700' : 'text-clay-700'}`, `${res.der} kcal`)
        );
        resultGrid.replaceChildren(colRer, colDer);
      };

      factorSelect.onchange = () => {
        const nextFactor = Number(factorSelect.value);
        localStorage.setItem(`petFactor:${member.id}`, factorSelect.value);
        renderPetResult();
        if (Number.isFinite(nextFactor)) {
          optimisticUpdateMember(member.id, { pet_activity_factor: nextFactor });
        }
      };

      header.appendChild(factorSelect);
      renderPetResult();
      children.push(header, resultGrid);
    }
  }

  if (bcsMeta) {
    const bcsBox = createEl(
      'div',
      latest ? 'pt-2 border-t border-oat-200/80 space-y-1' : 'space-y-1'
    );
    const bcsHead = createEl('div', 'flex flex-wrap items-center justify-between gap-1.5');
    bcsHead.append(
      createEl('span', `text-xs font-medium ${isDog ? 'text-ochre-700' : 'text-clay-700'}`, t('profile.fieldBcs')),
      createEl('span', `text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${bcsMeta.badgeClass}`, bcsMeta.compact)
    );
    bcsBox.append(
      bcsHead,
      createEl('p', 'text-fluid-label text-ink-500 leading-relaxed', bcsMeta.guide)
    );
    children.push(bcsBox);
  }

  card.replaceChildren(...children);
}

function setProfileEditMode(isEditing, animate = false) {
  const viewFields = document.getElementById('prof-view-fields');
  const editFields = document.getElementById('prof-edit-fields');
  if (isEditing) {
    activeProfileInlineField = null;
    setInlineAvatarDrawer(false);
  }
  viewFields.classList.toggle('hidden', isEditing);
  document.getElementById('prof-view-actions').classList.toggle('hidden', isEditing);
  document.getElementById('btn-prof-add-record').classList.toggle('hidden', isEditing);
  document.getElementById('prof-health-card').classList.toggle('hidden', isEditing || !hasProfileHealthCard);
  editFields.classList.toggle('hidden', !isEditing);
  document.getElementById('prof-edit-actions').classList.toggle('hidden', !isEditing);

  if (animate) {
    playSoftFade(isEditing ? editFields : viewFields);
  }

  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
}

export function openProfileModal(memberId, { onNavigateToChart, initialInlineField = null } = {}) {
  const m = getMemberById(memberId);
  if (!m) return;
  syncModalDynamicLabels();
  activeProfileContext = { memberId, onNavigateToChart };
  activeProfileInlineField = initialInlineField || null;
  setInlineAvatarDrawer(false);

  const recs = getMemberRecords(m.id);
  const latest = recs[recs.length - 1];
  const isPet = isPetType(m.type);
  const initialAvatar = resolveMemberAvatar(m);
  const isPrivacyOn = isMemberPrivacyEnabled(m);
  const isHidden = isMemberWeightHidden(m);
  const hasPin = memberHasPrivacyPin(m);
  const isLockedWithPin = hasPin && !isMemberUnlocked(m.id);
  const ageInfo = calculateAgeInfo(m.birth_date, m.type);
  const bcsMeta = isPet ? getBcsMeta(m.bcs_score) : null;
  const weeklyPct = isPet ? calculateWeeklyWeightChangePct(recs) : null;
  const unitLabel = getWeightUnitLabel();
  const targetDisplay = m.target_weight !== null && m.target_weight !== undefined
    ? formatWeightNumber(m.target_weight, { trimTrailingZeros: true })
    : '';

  const renderProfileAvatarPreview = (avatarId) => {
    const slot = document.getElementById('prof-avatar-slot');
    if (slot) {
      const editDot = createEl(
        'span',
        'absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-linen border border-oat-200 text-ink-500 flex items-center justify-center shadow-sm'
      );
      editDot.appendChild(createIcon('edit', 'w-2.5 h-2.5'));
      slot.replaceChildren(createAvatarNode(avatarId, 'w-11 h-11'), editDot);
    }
  };

  const renderInlineAvatarPicker = () => {
    const picker = document.getElementById('prof-inline-avatar-picker');
    if (!picker) return;
    renderAvatarPicker(picker, resolveMemberAvatar(m), (picked) => {
      if (picked === resolveMemberAvatar(m)) {
        setInlineAvatarDrawer(false);
        return;
      }
      optimisticUpdateMember(m.id, { avatar: picked });
      showToast(t('profile.avatarUpdated'));
      openProfileModal(m.id, { onNavigateToChart });
    });
  };

  const avatarSlotBtn = document.getElementById('prof-avatar-slot');
  if (avatarSlotBtn) {
    avatarSlotBtn.onclick = () => {
      if (!document.getElementById('prof-edit-fields').classList.contains('hidden')) return;
      if (!isInlineAvatarDrawerOpen) {
        activeProfileInlineField = null;
        renderProfileViewFields();
        renderInlineAvatarPicker();
      }
      setInlineAvatarDrawer(!isInlineAvatarDrawerOpen);
    };
  }
  const closeAvatarDrawerBtn = document.getElementById('btn-prof-close-avatar-drawer');
  if (closeAvatarDrawerBtn) {
    closeAvatarDrawerBtn.onclick = () => setInlineAvatarDrawer(false);
  }

  const fillEditInputs = () => {
    document.getElementById('prof-name').value = m.name || '';
    document.getElementById('prof-breed').value = isPet ? (m.breed || '') : '';
    setBirthDateGroupValue('prof', m.birth_date);
    const profGenderEl = document.getElementById('prof-gender');
    if (profGenderEl) profGenderEl.value = !isPet && VALID_GENDERS.has(m.gender) ? m.gender : '';
    document.getElementById('prof-height').value = isPet ? '' : (m.height_cm ?? '');
    const profTrackHeightEl = document.getElementById('prof-track-height');
    if (profTrackHeightEl) profTrackHeightEl.checked = !isPet && Boolean(m.track_height);
    const profFatherEl = document.getElementById('prof-father-height');
    if (profFatherEl) {
      profFatherEl.value = !isPet && m.father_height_cm !== null && m.father_height_cm !== undefined
        ? String(m.father_height_cm)
        : '';
      setWeightInputErrorState(profFatherEl, false);
    }
    const profMotherEl = document.getElementById('prof-mother-height');
    if (profMotherEl) {
      profMotherEl.value = !isPet && m.mother_height_cm !== null && m.mother_height_cm !== undefined
        ? String(m.mother_height_cm)
        : '';
      setWeightInputErrorState(profMotherEl, false);
    }
    syncParentHeightsVisibility('prof');
    document.getElementById('prof-bcs').value = isPet && m.bcs_score ? String(m.bcs_score) : '';
    const profTargetEl = document.getElementById('prof-target');
    profTargetEl.value = isLockedWithPin ? '' : targetDisplay;
    renderTargetWeightStepper(document.getElementById('prof-target-stepper'), profTargetEl, {
      getFallbackDisplayValue: () =>
        !isMemberWeightHidden(m) && latest
          ? formatWeightNumber(latest.weight_kg, { trimTrailingZeros: true })
          : null
    });
    document.getElementById('prof-avatar').value = initialAvatar;
    renderProfileAvatarPreview(initialAvatar);
    renderAvatarPicker(document.getElementById('prof-avatar-picker'), initialAvatar, (picked) => {
      document.getElementById('prof-avatar').value = picked;
      renderProfileAvatarPreview(picked);
    });
    syncPrivacyFormUI('prof', m);
  };

  function renderProfileViewFields() {
    const container = document.getElementById('prof-view-fields');
    if (!container) return;

    const fieldDefs = [
      {
        key: 'name',
        label: t('profile.fieldName'),
        value: m.name || '--',
        editable: true,
        valueClass: 'font-medium text-ink text-right break-words min-w-0'
      },
      {
        key: 'type',
        label: t('profile.fieldType'),
        value: getMemberTypeLabel(m.type),
        editable: false,
        valueClass: 'font-medium text-ink-500 text-right break-words min-w-0'
      }
    ];

    if (isPet) {
      fieldDefs.push({
        key: 'breed',
        label: t('profile.fieldBreed'),
        value: m.breed ? String(m.breed).trim() : t('common.unset'),
        isEmpty: !m.breed,
        editable: true,
        valueClass: 'font-medium text-right break-words min-w-0'
      });
    }

    fieldDefs.push({
      key: 'birth_date',
      label: t('profile.fieldBirthDate'),
      value: ageInfo ? ageInfo.displayText : t('common.unset'),
      isEmpty: !ageInfo,
      editable: true,
      valueClass: 'font-medium text-right tabular-nums whitespace-nowrap'
    });

    if (!isPet) {
      fieldDefs.push(
        {
          key: 'gender',
          label: t('profile.fieldGender'),
          value: getGenderLabel(m.gender),
          isEmpty: !VALID_GENDERS.has(m.gender),
          editable: true,
          valueClass: 'font-medium text-right whitespace-nowrap'
        },
        {
          key: 'height_cm',
          label: t('profile.fieldHeight'),
          value: m.height_cm ? `${m.height_cm} cm` : t('common.unset'),
          isEmpty: !m.height_cm,
          editable: true,
          valueClass: 'font-medium text-right tabular-nums whitespace-nowrap'
        },
        {
          key: 'track_height',
          label: t('profile.fieldTrackHeight'),
          value: m.track_height ? t('profile.trackHeightOn') : t('profile.trackHeightOff'),
          isEmpty: !m.track_height,
          editable: true,
          valueClass: `font-medium text-right whitespace-nowrap ${m.track_height ? 'text-sage-700' : ''}`.trim()
        }
      );
      if (m.track_height) {
        const hasParentHeights =
          (m.father_height_cm !== null && m.father_height_cm !== undefined) ||
          (m.mother_height_cm !== null && m.mother_height_cm !== undefined);
        fieldDefs.push({
          key: 'parent_heights',
          label: t('profile.fieldParentHeights'),
          value: formatParentHeightsDisplay(m),
          isEmpty: !hasParentHeights,
          editable: true,
          valueClass: 'font-medium text-right tabular-nums whitespace-nowrap'
        });
      }
    }

    if (isPet) {
      fieldDefs.push({
        key: 'bcs_score',
        label: t('profile.fieldBcs'),
        value: bcsMeta ? bcsMeta.compact : t('common.unrated'),
        isEmpty: !bcsMeta,
        editable: true,
        valueClass: `font-medium text-right whitespace-nowrap ${bcsMeta ? bcsMeta.colorClass : ''}`
      });
    }

    fieldDefs.push(
      {
        key: 'target_weight',
        label: t('profile.fieldTargetWeight'),
        value: isHidden
          ? (m.target_weight ? `${MASKED_WEIGHT} ${unitLabel}` : t('common.unset'))
          : (m.target_weight ? formatWeight(m.target_weight, { trimTrailingZeros: true }) : t('common.unset')),
        isEmpty: !m.target_weight,
        editable: true,
        valueClass: `font-medium text-right tabular-nums whitespace-nowrap ${isHidden && m.target_weight ? 'text-ink-400' : ''}`.trim()
      },
      {
        key: 'privacy',
        label: t('profile.fieldPrivacy'),
        value: !isPrivacyOn
          ? t('profile.privacyPublic')
          : (hasPin ? t('profile.privacyHiddenPin') : t('profile.privacyHiddenClick')),
        editable: true,
        valueClass: 'font-medium text-ink text-right break-words min-w-0'
      }
    );

    const startInlineEdit = (fieldKey) => {
      setInlineAvatarDrawer(false);
      if (fieldKey === 'track_height' && !isPet) {
        if (activeProfileInlineField) {
          activeProfileInlineField = null;
        }
        const nextVal = !Boolean(m.track_height);
        optimisticUpdateMember(m.id, { track_height: nextVal });
        showToast(t(nextVal ? 'profile.trackHeightEnabledToast' : 'profile.trackHeightDisabledToast'));
        return;
      }
      if (fieldKey === 'privacy') {
        if (activeProfileInlineField) {
          activeProfileInlineField = null;
          renderProfileViewFields();
        }
        if (isLockedWithPin) {
          requestMemberUnlock(m, () => {
            openProfileModal(m.id, { onNavigateToChart });
            openPrivacySettingsModal(m.id);
          });
          return;
        }
        openPrivacySettingsModal(m.id);
        return;
      }
      if (fieldKey === 'target_weight' && isHidden) {
        requestMemberUnlock(m, () =>
          openProfileModal(m.id, { onNavigateToChart, initialInlineField: 'target_weight' })
        );
        return;
      }
      activeProfileInlineField = fieldKey;
      renderProfileViewFields();
    };

    const commitInlineField = (fieldKey, rawVal) => {
      let payload = null;
      let toastMsg = t('common.updated');

      if (fieldKey === 'name') {
        const nextName = String(rawVal ?? '').trim();
        if (!nextName || nextName.length > 50) {
          showToast(t('val.nameLength'), true);
          return false;
        }
        payload = { name: nextName };
        toastMsg = t('profile.nameUpdated');
      } else if (fieldKey === 'breed') {
        const nextBreed = String(rawVal ?? '').trim();
        if (nextBreed.length > 40) {
          showToast(t('val.breedLength'), true);
          return false;
        }
        payload = { breed: nextBreed || null };
        toastMsg = t('profile.breedUpdated');
      } else if (fieldKey === 'birth_date') {
        const parsed = rawVal && typeof rawVal === 'object' && ('value' in rawVal || 'error' in rawVal)
          ? rawVal
          : parseOptionalBirthDateInput(rawVal);
        if (parsed.error) {
          showToast(parsed.error, true);
          return false;
        }
        payload = { birth_date: parsed.value };
        toastMsg = parsed.value ? t('profile.birthUpdated') : t('profile.birthCleared');
      } else if (fieldKey === 'gender') {
        const parsed = parseOptionalGenderInput(rawVal);
        if (parsed.error) {
          showToast(parsed.error, true);
          return false;
        }
        payload = { gender: parsed.value };
        toastMsg = parsed.value ? t('profile.genderUpdated') : t('profile.genderCleared');
      } else if (fieldKey === 'height_cm') {
        const parsed = parseStrictNumber(rawVal, {
          required: false,
          min: 20,
          max: 300,
          label: t('memberModal.height')
        });
        if (parsed.error) {
          showToast(parsed.error, true);
          return false;
        }
        payload = { height_cm: parsed.value };
        toastMsg = t('profile.heightUpdated');
      } else if (fieldKey === 'parent_heights') {
        const fatherRaw = rawVal && typeof rawVal === 'object' ? rawVal.father : '';
        const motherRaw = rawVal && typeof rawVal === 'object' ? rawVal.mother : '';
        const fatherParsed = parseOptionalParentHeightInput(fatherRaw, t('memberModal.fatherHeight'));
        if (fatherParsed.error) {
          showToast(fatherParsed.error, true);
          return false;
        }
        const motherParsed = parseOptionalParentHeightInput(motherRaw, t('memberModal.motherHeight'));
        if (motherParsed.error) {
          showToast(motherParsed.error, true);
          return false;
        }
        payload = {
          father_height_cm: fatherParsed.value,
          mother_height_cm: motherParsed.value
        };
        toastMsg = fatherParsed.value !== null || motherParsed.value !== null
          ? t('profile.parentHeightsUpdated')
          : t('profile.parentHeightsCleared');
      } else if (fieldKey === 'bcs_score') {
        const parsed = parseOptionalBcsInput(rawVal);
        if (parsed.error) {
          showToast(parsed.error, true);
          return false;
        }
        payload = { bcs_score: parsed.value };
        toastMsg = parsed.value ? t('profile.bcsUpdated') : t('profile.bcsCleared');
      } else if (fieldKey === 'target_weight') {
        const parsed = parseWeightValue(rawVal, {
          required: false,
          label: t('memberModal.targetWeight', { unit: unitLabel })
        });
        if (parsed.error) {
          showToast(parsed.error, true);
          return false;
        }
        payload = {
          target_weight: parsed.value,
          target_effective_date: getLocalTodayDate()
        };
        if (hasPin) {
          const currentPin = getUnlockedPin(m.id);
          if (currentPin) payload.current_pin = currentPin;
        }
        toastMsg = parsed.value !== null ? t('profile.targetUpdated') : t('profile.targetCleared');
      }

      if (!payload) return false;
      activeProfileInlineField = null;
      optimisticUpdateMember(m.id, payload);
      showToast(toastMsg);
      openProfileModal(m.id, { onNavigateToChart });
      return true;
    };

    const nodes = fieldDefs.map((field) => {
      if (field.editable && activeProfileInlineField === field.key) {
        const editRow = createEl('div', 'px-2 py-3 space-y-2');
        const labelRow = createEl('div', 'flex items-center justify-between gap-2');
        labelRow.appendChild(createEl('span', 'text-xs font-medium text-sage-700', field.label));

        let controlEl;
        let birthDateInline = null;
        let parentHeightsInline = null;
        if (field.key === 'birth_date') {
          birthDateInline = createBirthDateInlineControl(m.birth_date, {
            onEnter: () => commitInlineField('birth_date', birthDateInline.readParsed()),
            onEscape: () => {
              activeProfileInlineField = null;
              renderProfileViewFields();
            }
          });
          controlEl = birthDateInline.el;
        } else if (field.key === 'gender') {
          controlEl = document.createElement('select');
          controlEl.className = 'w-full border border-sage-500/50 rounded-xl px-2.5 py-2 text-sm bg-linen text-ink';
          getGenderOptions().forEach((optCfg) => {
            const opt = document.createElement('option');
            opt.value = optCfg.value;
            opt.textContent = optCfg.label;
            controlEl.appendChild(opt);
          });
          controlEl.value = VALID_GENDERS.has(m.gender) ? m.gender : '';
        } else if (field.key === 'parent_heights') {
          const grid = createEl('div', 'grid grid-cols-2 gap-2');
          const makeParentBox = (labelText, placeholderText, initialVal) => {
            const box = createEl('div');
            box.appendChild(createEl('label', 'block text-[11px] text-ink-500 mb-1', labelText));
            const input = document.createElement('input');
            input.type = 'text';
            input.inputMode = 'decimal';
            input.autocomplete = 'off';
            input.placeholder = placeholderText;
            input.value = initialVal !== null && initialVal !== undefined ? String(initialVal) : '';
            input.className = 'w-full border border-sage-500/50 rounded-xl px-2.5 py-2 text-sm bg-linen text-ink tabular-nums';
            attachHeightInputGuard(input);
            box.appendChild(input);
            return { box, input };
          };
          const fBox = makeParentBox(
            t('memberModal.fatherHeight'),
            t('memberModal.fatherHeightPlaceholder'),
            m.father_height_cm
          );
          const mBox = makeParentBox(
            t('memberModal.motherHeight'),
            t('memberModal.motherHeightPlaceholder'),
            m.mother_height_cm
          );
          const readParents = () => ({ father: fBox.input.value, mother: mBox.input.value });
          [fBox.input, mBox.input].forEach((inp) => {
            inp.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                commitInlineField('parent_heights', readParents());
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                activeProfileInlineField = null;
                renderProfileViewFields();
              }
            });
          });
          grid.append(fBox.box, mBox.box);
          parentHeightsInline = { el: grid, fatherInput: fBox.input, readValue: readParents };
          controlEl = grid;
        } else if (field.key === 'bcs_score') {
          controlEl = document.createElement('select');
          controlEl.className = 'w-full border border-sage-500/50 rounded-xl px-2.5 py-2 text-sm bg-linen text-ink';
          getBcsOptions().forEach((optCfg) => {
            const opt = document.createElement('option');
            opt.value = optCfg.value;
            opt.textContent = optCfg.label;
            controlEl.appendChild(opt);
          });
          controlEl.value = m.bcs_score ? String(m.bcs_score) : '';
        } else {
          controlEl = document.createElement('input');
          controlEl.className = 'w-full border border-sage-500/50 rounded-xl px-2.5 py-2 text-sm bg-linen text-ink';
          if (field.key === 'name') {
            controlEl.type = 'text';
            controlEl.maxLength = 50;
            controlEl.placeholder = t('profile.namePlaceholder');
            controlEl.value = m.name || '';
          } else if (field.key === 'breed') {
            controlEl.type = 'text';
            controlEl.maxLength = 40;
            controlEl.placeholder = t('memberModal.breedPlaceholder');
            controlEl.value = m.breed || '';
          } else if (field.key === 'height_cm') {
            controlEl.type = 'number';
            controlEl.min = '20';
            controlEl.max = '300';
            controlEl.step = '0.1';
            controlEl.placeholder = t('profile.heightInlinePlaceholder');
            controlEl.value = m.height_cm ?? '';
          } else if (field.key === 'target_weight') {
            controlEl.type = 'text';
            controlEl.inputMode = 'decimal';
            controlEl.autocomplete = 'off';
            controlEl.placeholder = t('profile.targetInlinePlaceholder', {
              sample: unitLabel === 'lb' ? '145.0' : '65.0'
            });
            controlEl.value = targetDisplay;
            attachWeightInputGuard(controlEl);
          }
        }

        if (!birthDateInline && !parentHeightsInline) {
          controlEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              commitInlineField(field.key, controlEl.value);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              activeProfileInlineField = null;
              renderProfileViewFields();
            }
          });
        }

        const btnRow = createEl('div', 'flex items-center justify-end gap-1.5');
        const hasParentVal = Boolean(m.father_height_cm || m.mother_height_cm);
        if (
          (field.key === 'birth_date' && m.birth_date) ||
          (field.key === 'target_weight' && m.target_weight) ||
          (field.key === 'parent_heights' && hasParentVal)
        ) {
          const clearBtn = createEl(
            'button',
            'mr-auto text-xs text-rosewood-600 hover:bg-rosewood-50 px-2.5 py-1.5 rounded-xl font-medium',
            t('common.clear')
          );
          clearBtn.type = 'button';
          clearBtn.onclick = () =>
            commitInlineField(
              field.key,
              field.key === 'parent_heights' ? { father: '', mother: '' } : ''
            );
          btnRow.appendChild(clearBtn);
        }

        const cancelBtn = createEl(
          'button',
          'text-xs bg-oat-100 text-ink-700 px-3 py-1.5 rounded-xl font-medium',
          t('common.cancel')
        );
        cancelBtn.type = 'button';
        cancelBtn.onclick = () => {
          activeProfileInlineField = null;
          renderProfileViewFields();
        };

        const saveBtn = createEl(
          'button',
          'text-xs bg-sage-600 text-linen px-3.5 py-1.5 rounded-xl font-medium',
          t('common.save')
        );
        saveBtn.type = 'button';
        saveBtn.onclick = () =>
          commitInlineField(
            field.key,
            birthDateInline
              ? birthDateInline.readParsed()
              : parentHeightsInline
                ? parentHeightsInline.readValue()
                : controlEl.value
          );

        btnRow.append(cancelBtn, saveBtn);
        editRow.append(labelRow, controlEl);

        if (field.key === 'target_weight') {
          const stepperRow = createEl('div', 'grid grid-cols-6 gap-1');
          renderTargetWeightStepper(stepperRow, controlEl, {
            getFallbackDisplayValue: () =>
              !isMemberWeightHidden(m) && latest
                ? formatWeightNumber(latest.weight_kg, { trimTrailingZeros: true })
                : null
          });
          editRow.append(stepperRow);
        }

        editRow.append(btnRow);

        if (field.key === 'birth_date' && birthDateInline?.yearInput) {
          queueMicrotask(() => birthDateInline.yearInput.focus());
        } else if (field.key === 'parent_heights' && parentHeightsInline?.fatherInput) {
          queueMicrotask(() => parentHeightsInline.fatherInput.focus());
        } else if (field.key !== 'bcs_score' && field.key !== 'gender' && field.key !== 'target_weight') {
          queueMicrotask(() => {
            if (typeof controlEl.focus === 'function') {
              controlEl.focus();
            }
          });
        }
        return editRow;
      }

      if (!field.editable) {
        const staticRow = createEl('div', 'px-2 py-2.5 flex justify-between items-baseline gap-3');
        staticRow.append(
          createEl('span', 'text-ink-500 shrink-0 whitespace-nowrap', field.label),
          createEl('span', field.valueClass, field.value)
        );
        return staticRow;
      }

      const rowBtn = createEl(
        'button',
        'w-full text-left px-2 py-2.5 flex justify-between items-center gap-3 cursor-pointer hover:bg-oat-100/70 active:bg-oat-100 rounded-xl transition-colors'
      );
      rowBtn.type = 'button';
      rowBtn.dataset.inlineField = field.key;
      rowBtn.setAttribute('aria-label', t('profile.editFieldAria', { label: field.label }));

      const rightWrap = createEl('span', 'flex items-center justify-end gap-1.5 min-w-0');
      const valColor = field.isEmpty
        ? 'text-ink-400'
        : field.valueClass.includes('text-')
          ? ''
          : 'text-ink';
      rightWrap.append(
        createEl('span', `${field.valueClass} ${valColor}`.trim(), field.value),
        createIcon('chevronRight', 'w-3.5 h-3.5 shrink-0 text-ink-400/70')
      );

      rowBtn.append(
        createEl('span', 'text-ink-500 shrink-0 whitespace-nowrap', field.label),
        rightWrap
      );
      rowBtn.onclick = () => startInlineEdit(field.key);
      return rowBtn;
    });

    container.replaceChildren(...nodes);
  }

  document.getElementById('prof-id').value = m.id;
  document.getElementById('prof-title').textContent = m.name || t('profile.titleFallback');

  const subtitleParts = [getMemberTypeLabel(m.type)];
  if (isPet && m.breed) subtitleParts.push(String(m.breed).trim());
  if (isPet && ageInfo?.lifeStage) {
    subtitleParts.push(ageInfo.lifeStage);
  } else if (!isPet && ageInfo?.shortText) {
    subtitleParts.push(ageInfo.shortText);
  }
  document.getElementById('prof-subtitle').textContent =
    subtitleParts.length > 1 ? subtitleParts.join(' · ') : t('profile.fileSubtitle', { type: subtitleParts[0] });

  const toggleBtn = document.getElementById('btn-prof-privacy-toggle');
  if (isPrivacyOn) {
    toggleBtn.classList.remove('hidden');
    toggleBtn.replaceChildren(
      createIcon(isHidden ? (hasPin ? 'lock' : 'eye') : 'eyeOff', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', isHidden ? t('profile.viewToggleShow') : t('profile.viewToggleHide'))
    );
    toggleBtn.onclick = () => {
      if (isHidden) {
        requestMemberUnlock(m, () => openProfileModal(m.id, { onNavigateToChart }));
      } else {
        lockMember(m.id);
        showToast(t('privacy.relockedToast'));
        openProfileModal(m.id, { onNavigateToChart });
      }
    };
  } else {
    toggleBtn.classList.add('hidden');
    toggleBtn.replaceChildren();
  }

  renderProfileViewFields();
  renderProfileHealthCard(m, latest, {
    onCompleteProfile: (fieldKey) => {
      activeProfileInlineField = fieldKey;
      renderProfileViewFields();
    }
  });

  document.getElementById('prof-breed-wrap').classList.toggle('hidden', !isPet);
  document.getElementById('prof-height-wrap').classList.toggle('hidden', isPet);
  document.getElementById('prof-bcs-wrap').classList.toggle('hidden', !isPet);
  fillEditInputs();
  setProfileEditMode(false);

  document.getElementById('btn-prof-unlock-edit').onclick = () => {
    requestMemberUnlock(m, () => {
      document.getElementById('prof-target').value = targetDisplay;
      syncPrivacyFormUI('prof', m);
    });
  };

  let metricLabel = t('profile.targetGap');
  let metricVal = '--';
  let metricColor = 'text-sage-700';
  const bmiRes = !isPet && latest && m.height_cm ? calculateBmi(latest.weight_kg, m.height_cm) : null;
  const goalProgress = calculateGoalProgress(recs, m.target_weight);
  if (isPet) {
    if (bcsMeta) {
      metricLabel = t('overview.bcs');
      metricVal = bcsMeta.compact;
      metricColor = bcsMeta.colorClass;
    } else if (weeklyPct) {
      metricLabel = t('overview.weeklyChange');
      metricVal = weeklyPct.signedText;
      metricColor = weeklyPct.isAlert
        ? 'text-rosewood-600'
        : weeklyPct.pct > 0
          ? 'text-ochre-600'
          : weeklyPct.pct < 0
            ? 'text-sage-700'
            : 'text-ink-700';
    } else if (isHidden) {
      metricLabel = t('overview.goalProgress');
      metricVal = goalProgress ? (goalProgress.isAchieved ? t('overview.achieved') : `${goalProgress.percent}%`) : '--';
    } else if (latest && m.target_weight) {
      const gapNum = Number((Number(latest.weight_kg) - Number(m.target_weight)).toFixed(2));
      metricVal = formatWeightDelta(gapNum);
    }
  } else if (isHidden) {
    if (bmiRes) {
      metricLabel = t('profile.bodyStatus');
      metricVal = bmiRes.status;
    } else if (goalProgress) {
      metricLabel = t('overview.goalProgress');
      metricVal = goalProgress.isAchieved ? t('overview.achieved') : `${goalProgress.percent}%`;
    } else {
      metricLabel = t('overview.goalProgress');
      metricVal = '--';
    }
  } else if (bmiRes) {
    metricLabel = t('overview.bmi');
    metricVal = bmiRes.bmi.toFixed(1);
  } else if (latest && m.target_weight) {
    const gapNum = Number((Number(latest.weight_kg) - Number(m.target_weight)).toFixed(2));
    metricVal = formatWeightDelta(gapNum);
  }

  const summary = document.getElementById('prof-summary');
  const col1 = createEl('div');
  col1.append(
    createEl('div', 'text-xs text-ink-400', t('profile.latestWeight')),
    createEl(
      'div',
      `font-semibold text-base tabular-nums mt-0.5 ${isHidden ? 'text-ink-400' : 'text-ink'}`,
      latest
        ? (isHidden ? `${MASKED_WEIGHT} ${unitLabel}` : formatWeight(latest.weight_kg, { trimTrailingZeros: true }))
        : '--'
    )
  );
  const col2 = createEl('div');
  col2.append(
    createEl('div', 'text-xs text-ink-400', metricLabel),
    createEl('div', `font-semibold text-base tabular-nums mt-0.5 ${metricColor}`, metricVal)
  );
  summary.replaceChildren(col1, col2);

  document.getElementById('btn-prof-to-chart').onclick = () => {
    state.selectedMemberId = m.id;
    state.historyPage = 1;
    closeModal('modal-profile');
    activeProfileContext = null;
    if (typeof onNavigateToChart === 'function') onNavigateToChart();
  };

  document.getElementById('btn-prof-add-record').onclick = () => {
    closeModal('modal-profile');
    activeProfileContext = null;
    openRecordModal(m.id, 'single');
  };

  document.getElementById('btn-prof-edit').onclick = () => setProfileEditMode(true, true);
  document.getElementById('btn-prof-cancel-edit').onclick = () => {
    fillEditInputs();
    setProfileEditMode(false, true);
  };

  openModal('modal-profile');
}

export function initProfileModal() {
  attachHeightInputGuard(document.getElementById('prof-father-height'));
  attachHeightInputGuard(document.getElementById('prof-mother-height'));
  attachWeightInputGuard(document.getElementById('prof-target'));
  wireBirthDateInputs(
    document.getElementById('prof-birth-year'),
    document.getElementById('prof-birth-month'),
    document.getElementById('prof-birth-day')
  );

  const profTrackHeightEl = document.getElementById('prof-track-height');
  if (profTrackHeightEl) {
    profTrackHeightEl.onchange = () => syncParentHeightsVisibility('prof');
  }

  document.getElementById('form-profile').onsubmit = (e) => {
    e.preventDefault();
    const unitLabel = getWeightUnitLabel();
    const id = document.getElementById('prof-id').value.trim();
    const member = getMemberById(id);
    const isPet = isPetType(member?.type);
    const name = document.getElementById('prof-name').value.trim();
    const rawAvatar = document.getElementById('prof-avatar').value.trim();
    const avatar = isValidAvatarId(rawAvatar) ? rawAvatar : resolveMemberAvatar(member);
    const rawBreed = isPet ? document.getElementById('prof-breed').value.trim() : '';
    const breed = isPet ? (rawBreed || null) : null;
    const birthParsed = readBirthDateGroup('prof');
    const genderParsed = isPet
      ? { value: null }
      : parseOptionalGenderInput(document.getElementById('prof-gender')?.value ?? '');
    const bcsParsed = isPet ? parseOptionalBcsInput(document.getElementById('prof-bcs').value) : { value: null };
    const heightParsed = isPet
      ? { value: null }
      : parseStrictNumber(document.getElementById('prof-height').value, {
          required: false,
          min: 20,
          max: 300,
          label: t('memberModal.height')
        });
    const profFatherInput = document.getElementById('prof-father-height');
    const profMotherInput = document.getElementById('prof-mother-height');
    const fatherHeightParsed = isPet
      ? { value: null }
      : parseOptionalParentHeightInput(profFatherInput?.value ?? '', t('memberModal.fatherHeight'));
    const motherHeightParsed = isPet
      ? { value: null }
      : parseOptionalParentHeightInput(profMotherInput?.value ?? '', t('memberModal.motherHeight'));

    const privacyData = extractPrivacySubmitPayload('prof', member);
    if (privacyData.error) {
      showPrivacyPinSubmitError('prof', privacyData.error, privacyData.focusField);
      return showToast(privacyData.error, true);
    }

    const profTargetInput = document.getElementById('prof-target');
    const targetParsed = privacyData.locked
      ? { value: undefined }
      : parseWeightValue(profTargetInput.value, {
          required: false,
          label: t('memberModal.targetWeight', { unit: unitLabel })
        });

    if (!isValidResourceId(id)) return showToast(t('val.invalidMemberId'), true);
    if (!name || name.length > 50) return showToast(t('val.nameLength'), true);
    if (rawBreed.length > 40) return showToast(t('val.breedLength'), true);
    if (birthParsed.error) return showToast(birthParsed.error, true);
    if (genderParsed.error) return showToast(genderParsed.error, true);
    if (bcsParsed.error) return showToast(bcsParsed.error, true);
    if (heightParsed.error) return showToast(heightParsed.error, true);
    if (fatherHeightParsed.error) {
      setWeightInputErrorState(profFatherInput, true);
      profFatherInput?.focus?.();
      return showToast(fatherHeightParsed.error, true);
    }
    setWeightInputErrorState(profFatherInput, false);
    if (motherHeightParsed.error) {
      setWeightInputErrorState(profMotherInput, true);
      profMotherInput?.focus?.();
      return showToast(motherHeightParsed.error, true);
    }
    setWeightInputErrorState(profMotherInput, false);
    if (targetParsed.error) {
      setWeightInputErrorState(profTargetInput, true);
      profTargetInput.focus();
      return showToast(targetParsed.error, true);
    }
    setWeightInputErrorState(profTargetInput, false);

    const updatePayload = {
      name,
      avatar,
      birth_date: birthParsed.value,
      height_cm: heightParsed.value
    };
    if (isPet) {
      updatePayload.breed = breed;
      updatePayload.bcs_score = bcsParsed.value;
    } else {
      updatePayload.gender = genderParsed.value;
      updatePayload.track_height = Boolean(document.getElementById('prof-track-height')?.checked);
      updatePayload.father_height_cm = fatherHeightParsed.value;
      updatePayload.mother_height_cm = motherHeightParsed.value;
    }
    if (!privacyData.locked) {
      updatePayload.target_weight = targetParsed.value;
      updatePayload.target_effective_date = getLocalTodayDate();
      updatePayload.hide_weight = privacyData.hide_weight;
      if (privacyData.privacy_pin !== undefined) updatePayload.privacy_pin = privacyData.privacy_pin;
      if (privacyData.current_pin) updatePayload.current_pin = privacyData.current_pin;
    }

    closeModal('modal-profile');
    activeProfileContext = null;
    optimisticUpdateMember(id, updatePayload);
    showToast(t('profile.updated'));
  };
}
