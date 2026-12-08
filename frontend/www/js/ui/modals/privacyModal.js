// 個人體重隱私設定彈窗與 4 位數 PIN 解鎖彈窗模組
import { state, getMemberById } from '../../state.js';
import { DataService } from '../../services/dataService.js';
import { optimisticUpdateMember } from '../../services/syncQueue.js';
import { openModal, closeModal, showToast } from '../../utils/dom.js';
import {
  isMemberPrivacyEnabled,
  isMemberUnlocked,
  isValidPinFormat,
  memberHasPrivacyPin,
  sanitizePinInputValue,
  unlockMember,
  verifyLocalPin
} from '../../utils/privacy.js';
import { isTempId, isValidResourceId } from '../../utils/validation.js';
import { t } from '../../utils/i18n.js';
import {
  bindPrivacyControlEvents,
  extractPrivacySubmitPayload,
  showPrivacyPinSubmitError,
  syncPrivacyFormUI
} from './shared.js';

let activePinRequest = null; // { member, onUnlocked }
let onRefreshOpenProfileCallback = () => {};

export function clearActivePinRequest() {
  activePinRequest = null;
}

// 請求解鎖受隱私保護的成員（無 PIN 直接暫時顯示；有 PIN 則彈出 4 位數驗證視窗）
export function requestMemberUnlock(member, onUnlocked = null) {
  if (!member) return;
  if (!isMemberPrivacyEnabled(member) || isMemberUnlocked(member.id)) {
    if (onUnlocked) onUnlocked();
    return;
  }

  if (!memberHasPrivacyPin(member)) {
    unlockMember(member.id, null);
    showToast(t('privacy.tempUnlockedToast'));
    if (onUnlocked) onUnlocked();
    return;
  }

  activePinRequest = { member, onUnlocked };
  const titleEl = document.getElementById('pin-modal-title');
  const descEl = document.getElementById('pin-modal-desc');
  const inputEl = document.getElementById('input-pin-verify');
  const errEl = document.getElementById('pin-modal-error');
  const submitBtn = document.getElementById('btn-pin-submit');

  titleEl.textContent = t('pinModal.titleMember', { name: member.name || t('memberType.human') });
  descEl.textContent = t('pinModal.desc');
  inputEl.value = '';
  errEl.textContent = '';
  errEl.classList.add('hidden');
  submitBtn.disabled = false;
  submitBtn.textContent = t('pinModal.submit');

  openModal('modal-pin');
  inputEl.focus();
}

export function openPrivacySettingsModal(memberId) {
  const m = getMemberById(memberId);
  if (!m) return;

  const isLockedWithPin = memberHasPrivacyPin(m) && !isMemberUnlocked(m.id);
  document.getElementById('priv-member-id').value = m.id;
  document.getElementById('priv-modal-subtitle').textContent = m.name
    ? t('privacy.modalSubtitleMember', { name: m.name })
    : t('privacy.modalSubtitle');
  syncPrivacyFormUI('priv', m);
  document.getElementById('btn-priv-submit')?.classList.toggle('hidden', isLockedWithPin);

  document.getElementById('btn-priv-unlock').onclick = () => {
    requestMemberUnlock(m, () => {
      syncPrivacyFormUI('priv', m);
      document.getElementById('btn-priv-submit')?.classList.remove('hidden');
      onRefreshOpenProfileCallback(m.id);
    });
  };

  openModal('modal-privacy');
}

export function initPrivacyModals({ onRefreshOpenProfile = () => {} } = {}) {
  onRefreshOpenProfileCallback = onRefreshOpenProfile;

  const pinInput = document.getElementById('input-pin-verify');
  pinInput.oninput = () => {
    pinInput.value = sanitizePinInputValue(pinInput.value);
    document.getElementById('pin-modal-error').classList.add('hidden');
  };

  document.getElementById('btn-pin-cancel').onclick = () => {
    closeModal('modal-pin');
    activePinRequest = null;
  };

  document.getElementById('form-pin').onsubmit = async (e) => {
    e.preventDefault();
    if (!activePinRequest) return;
    const { member, onUnlocked } = activePinRequest;
    const pin = pinInput.value.trim();
    const errEl = document.getElementById('pin-modal-error');
    const submitBtn = document.getElementById('btn-pin-submit');

    if (!isValidPinFormat(pin)) {
      errEl.textContent = t('pinModal.errFormat');
      errEl.classList.remove('hidden');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = t('pinModal.verifying');

    try {
      let verified = false;
      if (isTempId(member.id)) {
        verified = await verifyLocalPin(member.id, pin);
      } else {
        const res = await DataService.verifyMemberPin(state.familyCode, member.id, pin);
        if (res?.has_privacy_pin === false) {
          verified = await verifyLocalPin(member.id, pin);
        } else {
          verified = Boolean(res?.verified);
        }
      }

      if (!verified) {
        errEl.textContent = t('pinModal.errIncorrect');
        errEl.classList.remove('hidden');
        pinInput.value = '';
        pinInput.focus();
        return;
      }

      closeModal('modal-pin');
      activePinRequest = null;
      unlockMember(member.id, pin);
      showToast(t('privacy.pinUnlockedToast'));
      if (onUnlocked) onUnlocked();
    } catch (err) {
      errEl.textContent = err.message || t('pinModal.errFailed');
      errEl.classList.remove('hidden');
      pinInput.value = '';
      pinInput.focus();
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = t('pinModal.submit');
    }
  };

  bindPrivacyControlEvents('mem');
  bindPrivacyControlEvents('prof');
  bindPrivacyControlEvents('priv');

  document.getElementById('btn-priv-cancel').onclick = () => {
    closeModal('modal-privacy');
  };

  document.getElementById('form-privacy').onsubmit = (e) => {
    e.preventDefault();
    const id = document.getElementById('priv-member-id').value.trim();
    if (!isValidResourceId(id)) return showToast(t('val.invalidMemberId'), true);
    const member = getMemberById(id);
    if (!member) return showToast(t('val.memberNotFound'), true);

    const privacyData = extractPrivacySubmitPayload('priv', member);
    if (privacyData.locked) {
      syncPrivacyFormUI('priv', member);
      document.getElementById('btn-priv-submit')?.classList.add('hidden');
      return showToast(t('privacy.sessionExpired'), true);
    }
    if (privacyData.error) {
      showPrivacyPinSubmitError('priv', privacyData.error, privacyData.focusField);
      return showToast(privacyData.error, true);
    }

    const updatePayload = {
      hide_weight: privacyData.hide_weight
    };
    if (privacyData.privacy_pin !== undefined) updatePayload.privacy_pin = privacyData.privacy_pin;
    if (privacyData.current_pin) updatePayload.current_pin = privacyData.current_pin;

    closeModal('modal-privacy');
    optimisticUpdateMember(id, updatePayload);

    if (!updatePayload.hide_weight) {
      showToast(t('privacy.disabledToast'));
    } else if (updatePayload.privacy_pin) {
      showToast(t('privacy.savedWithPinToast'));
    } else if (updatePayload.privacy_pin === null) {
      showToast(t('privacy.clearedPinToast'));
    } else {
      showToast(t('privacy.updatedToast'));
    }

    onRefreshOpenProfileCallback(id);
  };
}
