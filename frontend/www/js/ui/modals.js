// 全站彈窗整合入口（Facade）：統一匯出各彈窗 API 並管理逐層返回堆疊（含自訂確認彈窗）
import {
  closeActiveConfirmDialog,
  closeModal,
  isConfirmDialogOpen,
  isModalOpen
} from '../utils/dom.js';
import { syncModalDynamicLabels } from './modals/shared.js';
import {
  clearActivePinRequest,
  initPrivacyModals,
  openPrivacySettingsModal,
  requestMemberUnlock
} from './modals/privacyModal.js';
import { initRecordModal, openRecordModal } from './modals/recordModal.js';
import { initMemberModal, openMemberModal } from './modals/memberModal.js';
import {
  clearProfileModalState,
  handleProfileBackAction,
  initProfileModal,
  openProfileModal,
  refreshOpenProfileModalIfAny
} from './modals/profileModal.js';

export {
  syncModalDynamicLabels,
  requestMemberUnlock,
  openPrivacySettingsModal,
  openRecordModal,
  openMemberModal,
  openProfileModal,
  refreshOpenProfileModalIfAny
};

const MODAL_BACK_STACK = [
  'modal-about',
  'modal-legal',
  'modal-pin',
  'modal-privacy',
  'modal-record',
  'modal-member',
  'modal-profile'
];

export function hasOpenModal() {
  return isConfirmDialogOpen() || MODAL_BACK_STACK.some((id) => isModalOpen(id));
}

// 統一返回動作（供手機左／右滑返回、Android 系統返回鍵與 Esc 鍵共用）
export function handleModalBackAction() {
  if (closeActiveConfirmDialog()) {
    return true;
  }

  for (const id of MODAL_BACK_STACK) {
    if (!isModalOpen(id)) continue;

    if (id === 'modal-profile') {
      if (handleProfileBackAction()) {
        return true;
      }
    }

    closeModal(id);
    if (id === 'modal-pin') clearActivePinRequest();
    return true;
  }
  return false;
}

export function initModals() {
  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.onclick = () => {
      const modal = btn.closest('.fixed');
      closeModal(modal);
      if (modal?.id === 'modal-profile') clearProfileModalState();
    };
  });

  MODAL_BACK_STACK.forEach((id) => {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeModal(modal);
        if (id === 'modal-profile') clearProfileModalState();
        if (id === 'modal-pin') clearActivePinRequest();
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    handleModalBackAction();
  });

  initPrivacyModals({
    onRefreshOpenProfile: (memberId) => refreshOpenProfileModalIfAny(memberId)
  });
  initRecordModal();
  initMemberModal();
  initProfileModal();
}
