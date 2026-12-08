// 新增／編輯成員彈窗模組（含頭像選擇器、性別／父母身高、毛孩品種／BCS、刪除成員自訂確認框）
import { getMemberById, getMemberRecords } from '../../state.js';
import {
  optimisticAddMember,
  optimisticUpdateMember,
  optimisticDeleteMember
} from '../../services/syncQueue.js';
import { openModal, closeModal, showConfirmDialog, showToast } from '../../utils/dom.js';
import {
  getDefaultAvatarForType,
  isValidAvatarId,
  renderAvatarPicker,
  resolveMemberAvatar
} from '../../utils/avatars.js';
import {
  isMemberUnlocked,
  isMemberWeightHidden,
  memberHasPrivacyPin
} from '../../utils/privacy.js';
import { getLocalTodayDate } from '../../utils/metrics.js';
import {
  isValidResourceId,
  parseStrictNumber,
  parseWeightValue
} from '../../utils/validation.js';
import { t } from '../../utils/i18n.js';
import { formatWeightNumber, getWeightUnitLabel } from '../../utils/units.js';
import {
  VALID_GENDERS,
  VALID_MEMBER_TYPES,
  attachHeightInputGuard,
  attachWeightInputGuard,
  extractPrivacySubmitPayload,
  getDefaultPetFactorNumber,
  isPetType,
  parseOptionalBcsInput,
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
import { requestMemberUnlock } from './privacyModal.js';

let memberAvatarManuallyPicked = false;

function setMemberModalAvatar(avatarId) {
  const input = document.getElementById('mem-avatar');
  const picker = document.getElementById('mem-avatar-picker');
  const validId = isValidAvatarId(avatarId) ? avatarId : 'human-short';
  input.value = validId;
  renderAvatarPicker(picker, validId, (picked) => {
    memberAvatarManuallyPicked = true;
    input.value = picked;
  });
}

export function openMemberModal(member = null) {
  syncModalDynamicLabels();
  const form = document.getElementById('form-member');
  const titleEl = document.getElementById('mem-modal-title');
  const submitBtn = document.getElementById('btn-mem-submit');
  const idInput = document.getElementById('mem-id');
  const nameInput = document.getElementById('mem-name');
  const typeSelect = document.getElementById('mem-type');
  const breedWrap = document.getElementById('mem-breed-wrap');
  const breedInput = document.getElementById('mem-breed');
  const genderSelect = document.getElementById('mem-gender');
  const heightWrap = document.getElementById('mem-height-wrap');
  const heightInput = document.getElementById('mem-height');
  const trackHeightCheckbox = document.getElementById('mem-track-height');
  const fatherHeightInput = document.getElementById('mem-father-height');
  const motherHeightInput = document.getElementById('mem-mother-height');
  const bcsWrap = document.getElementById('mem-bcs-wrap');
  const bcsSelect = document.getElementById('mem-bcs');
  const targetInput = document.getElementById('mem-target');
  const deleteWrap = document.getElementById('mem-delete-wrap');
  const deleteBtn = document.getElementById('btn-mem-delete');

  form.reset();

  if (member) {
    const isPet = isPetType(member.type);
    const isLockedWithPin = memberHasPrivacyPin(member) && !isMemberUnlocked(member.id);
    const targetDisplay = member.target_weight !== null && member.target_weight !== undefined
      ? formatWeightNumber(member.target_weight, { trimTrailingZeros: true })
      : '';
    memberAvatarManuallyPicked = true;
    titleEl.textContent = t('memberModal.editTitle');
    submitBtn.textContent = t('common.saveChanges');
    idInput.value = member.id;
    nameInput.value = member.name || '';
    typeSelect.value = VALID_MEMBER_TYPES.has(member.type) ? member.type : 'human';
    typeSelect.disabled = true;
    breedWrap.classList.toggle('hidden', !isPet);
    breedInput.value = isPet ? (member.breed || '') : '';
    setBirthDateGroupValue('mem', member.birth_date);
    heightWrap.classList.toggle('hidden', isPet);
    if (genderSelect) genderSelect.value = !isPet && VALID_GENDERS.has(member.gender) ? member.gender : '';
    heightInput.value = isPet ? '' : (member.height_cm ?? '');
    if (trackHeightCheckbox) trackHeightCheckbox.checked = !isPet && Boolean(member.track_height);
    if (fatherHeightInput) {
      fatherHeightInput.value = !isPet && member.father_height_cm !== null && member.father_height_cm !== undefined
        ? String(member.father_height_cm)
        : '';
      setWeightInputErrorState(fatherHeightInput, false);
    }
    if (motherHeightInput) {
      motherHeightInput.value = !isPet && member.mother_height_cm !== null && member.mother_height_cm !== undefined
        ? String(member.mother_height_cm)
        : '';
      setWeightInputErrorState(motherHeightInput, false);
    }
    syncParentHeightsVisibility('mem');
    bcsWrap.classList.toggle('hidden', !isPet);
    bcsSelect.value = isPet && member.bcs_score ? String(member.bcs_score) : '';
    targetInput.value = isLockedWithPin ? '' : targetDisplay;
    setMemberModalAvatar(resolveMemberAvatar(member));
    syncPrivacyFormUI('mem', member);

    document.getElementById('btn-mem-unlock').onclick = () => {
      requestMemberUnlock(member, () => {
        targetInput.value = targetDisplay;
        syncPrivacyFormUI('mem', member);
      });
    };

    if (deleteWrap) deleteWrap.classList.remove('hidden');
    if (deleteBtn) {
      deleteBtn.onclick = async () => {
        const executeDelete = async () => {
          const confirmed = await showConfirmDialog({
            title: t('confirm.deleteTitle'),
            message: t('settings.deleteMemberConfirm'),
            confirmLabel: t('confirm.deleteBtn'),
            danger: true
          });
          if (!confirmed) return;
          optimisticDeleteMember(member.id);
          closeModal('modal-member');
          showToast(t('settings.memberDeleted'));
        };

        if (memberHasPrivacyPin(member) && !isMemberUnlocked(member.id)) {
          requestMemberUnlock(member, () => {
            targetInput.value = targetDisplay;
            syncPrivacyFormUI('mem', member);
            executeDelete();
          });
          return;
        }
        await executeDelete();
      };
    }
  } else {
    memberAvatarManuallyPicked = false;
    titleEl.textContent = t('memberModal.addTitle');
    submitBtn.textContent = t('common.add');
    idInput.value = '';
    typeSelect.value = 'human';
    typeSelect.disabled = false;
    breedWrap.classList.add('hidden');
    breedInput.value = '';
    setBirthDateGroupValue('mem', null);
    heightWrap.classList.remove('hidden');
    if (genderSelect) genderSelect.value = '';
    if (trackHeightCheckbox) trackHeightCheckbox.checked = false;
    if (fatherHeightInput) {
      fatherHeightInput.value = '';
      setWeightInputErrorState(fatherHeightInput, false);
    }
    if (motherHeightInput) {
      motherHeightInput.value = '';
      setWeightInputErrorState(motherHeightInput, false);
    }
    syncParentHeightsVisibility('mem');
    bcsWrap.classList.add('hidden');
    bcsSelect.value = '';
    setMemberModalAvatar(getDefaultAvatarForType('human'));
    syncPrivacyFormUI('mem', null);
    if (deleteWrap) deleteWrap.classList.add('hidden');
    if (deleteBtn) deleteBtn.onclick = null;
  }

  renderTargetWeightStepper(document.getElementById('mem-target-stepper'), targetInput, {
    getFallbackDisplayValue: () => {
      if (!member || isMemberWeightHidden(member)) return null;
      const memberRecs = getMemberRecords(member.id);
      const latestRec = memberRecs[memberRecs.length - 1];
      return latestRec ? formatWeightNumber(latestRec.weight_kg, { trimTrailingZeros: true }) : null;
    }
  });

  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
  openModal('modal-member');
}

export function initMemberModal() {
  attachHeightInputGuard(document.getElementById('mem-father-height'));
  attachHeightInputGuard(document.getElementById('mem-mother-height'));
  attachWeightInputGuard(document.getElementById('mem-target'));
  wireBirthDateInputs(
    document.getElementById('mem-birth-year'),
    document.getElementById('mem-birth-month'),
    document.getElementById('mem-birth-day')
  );

  const memTrackHeightEl = document.getElementById('mem-track-height');
  if (memTrackHeightEl) {
    memTrackHeightEl.onchange = () => syncParentHeightsVisibility('mem');
  }

  document.getElementById('mem-type').onchange = (e) => {
    const nextType = e.target.value;
    const isPet = isPetType(nextType);
    document.getElementById('mem-height-wrap').classList.toggle('hidden', isPet);
    document.getElementById('mem-breed-wrap').classList.toggle('hidden', !isPet);
    document.getElementById('mem-bcs-wrap').classList.toggle('hidden', !isPet);
    if (isPet) {
      document.getElementById('mem-height').value = '';
      const genderEl = document.getElementById('mem-gender');
      if (genderEl) genderEl.value = '';
      const trackEl = document.getElementById('mem-track-height');
      if (trackEl) trackEl.checked = false;
      const fatherEl = document.getElementById('mem-father-height');
      if (fatherEl) fatherEl.value = '';
      const motherEl = document.getElementById('mem-mother-height');
      if (motherEl) motherEl.value = '';
      syncParentHeightsVisibility('mem');
    } else {
      document.getElementById('mem-breed').value = '';
      document.getElementById('mem-bcs').value = '';
    }
    if (!memberAvatarManuallyPicked) {
      setMemberModalAvatar(getDefaultAvatarForType(nextType));
    }
  };

  document.getElementById('btn-open-member-modal').onclick = () => {
    openMemberModal(null);
  };

  document.getElementById('form-member').onsubmit = (e) => {
    e.preventDefault();
    const unitLabel = getWeightUnitLabel();
    const editId = document.getElementById('mem-id').value.trim();
    const existingMember = editId ? getMemberById(editId) : null;
    const name = document.getElementById('mem-name').value.trim();
    const type = document.getElementById('mem-type').value;
    const rawAvatar = document.getElementById('mem-avatar').value.trim();
    const avatar = isValidAvatarId(rawAvatar) ? rawAvatar : getDefaultAvatarForType(type);
    const isPet = isPetType(type);
    const rawBreed = isPet ? document.getElementById('mem-breed').value.trim() : '';
    const breed = isPet ? (rawBreed || null) : null;
    const birthParsed = readBirthDateGroup('mem');
    const genderParsed = isPet
      ? { value: null }
      : parseOptionalGenderInput(document.getElementById('mem-gender')?.value ?? '');
    const bcsParsed = isPet ? parseOptionalBcsInput(document.getElementById('mem-bcs').value) : { value: null };
    const heightParsed = isPet
      ? { value: null }
      : parseStrictNumber(document.getElementById('mem-height').value, {
          required: false,
          min: 20,
          max: 300,
          label: t('memberModal.height')
        });
    const memFatherInput = document.getElementById('mem-father-height');
    const memMotherInput = document.getElementById('mem-mother-height');
    const fatherHeightParsed = isPet
      ? { value: null }
      : parseOptionalParentHeightInput(memFatherInput?.value ?? '', t('memberModal.fatherHeight'));
    const motherHeightParsed = isPet
      ? { value: null }
      : parseOptionalParentHeightInput(memMotherInput?.value ?? '', t('memberModal.motherHeight'));

    const privacyData = extractPrivacySubmitPayload('mem', existingMember);
    if (privacyData.error) {
      showPrivacyPinSubmitError('mem', privacyData.error, privacyData.focusField);
      return showToast(privacyData.error, true);
    }

    const memTargetInput = document.getElementById('mem-target');
    const targetParsed = privacyData.locked
      ? { value: undefined }
      : parseWeightValue(memTargetInput.value, {
          required: false,
          label: t('memberModal.targetWeight', { unit: unitLabel })
        });

    if (!name || name.length > 50) return showToast(t('val.nameLength'), true);
    if (!VALID_MEMBER_TYPES.has(type)) return showToast(t('val.memberTypeInvalid'), true);
    if (rawBreed.length > 40) return showToast(t('val.breedLength'), true);
    if (birthParsed.error) return showToast(birthParsed.error, true);
    if (genderParsed.error) return showToast(genderParsed.error, true);
    if (bcsParsed.error) return showToast(bcsParsed.error, true);
    if (heightParsed.error) return showToast(heightParsed.error, true);
    if (fatherHeightParsed.error) {
      setWeightInputErrorState(memFatherInput, true);
      memFatherInput?.focus?.();
      return showToast(fatherHeightParsed.error, true);
    }
    setWeightInputErrorState(memFatherInput, false);
    if (motherHeightParsed.error) {
      setWeightInputErrorState(memMotherInput, true);
      memMotherInput?.focus?.();
      return showToast(motherHeightParsed.error, true);
    }
    setWeightInputErrorState(memMotherInput, false);
    if (targetParsed.error) {
      setWeightInputErrorState(memTargetInput, true);
      memTargetInput.focus();
      return showToast(targetParsed.error, true);
    }
    setWeightInputErrorState(memTargetInput, false);

    if (editId) {
      if (!isValidResourceId(editId)) return showToast(t('val.invalidMemberId'), true);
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
        updatePayload.track_height = Boolean(document.getElementById('mem-track-height')?.checked);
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

      closeModal('modal-member');
      e.target.reset();
      optimisticUpdateMember(editId, updatePayload);
      showToast(t('memberModal.updated'));
    } else {
      const addPayload = {
        name,
        type,
        avatar,
        birth_date: birthParsed.value,
        hide_weight: privacyData.hide_weight,
        height_cm: heightParsed.value,
        target_weight: targetParsed.value,
        target_effective_date: getLocalTodayDate()
      };
      if (isPet) {
        addPayload.breed = breed;
        addPayload.bcs_score = bcsParsed.value;
        addPayload.pet_activity_factor = getDefaultPetFactorNumber(type);
      } else {
        addPayload.gender = genderParsed.value;
        addPayload.track_height = Boolean(document.getElementById('mem-track-height')?.checked);
        addPayload.father_height_cm = fatherHeightParsed.value;
        addPayload.mother_height_cm = motherHeightParsed.value;
      }
      if (privacyData.privacy_pin) addPayload.privacy_pin = privacyData.privacy_pin;

      closeModal('modal-member');
      e.target.reset();
      optimisticAddMember(addPayload);
      showToast(t('memberModal.added'));
    }
  };
}
