import { createIcon } from './icons.js';
import { t } from './i18n.js';

// 建立純文字 DOM 元素的共用輔助函式，徹底避免使用 innerHTML 導致 XSS
export function createEl(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

// 非阻塞式頂部同步狀態指示器（使用文青細線 SVG 圖示，不遮罩畫面）
export function updateSyncIndicator({ pendingCount = 0, isFetching = false } = {}) {
  const btn = document.getElementById('btn-refresh');
  if (!btn) return;

  if (pendingCount > 0) {
    btn.className = 'inline-flex items-center gap-1.5 text-xs bg-sage-50 text-sage-700 border border-sage-200 px-3 py-1.5 rounded-full font-medium transition';
    btn.replaceChildren(
      createIcon('cloud', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', t('header.syncingCount', { count: pendingCount }))
    );
  } else if (isFetching) {
    btn.className = 'inline-flex items-center gap-1.5 text-xs bg-oat-100 text-ink-500 border border-oat-200 px-3 py-1.5 rounded-full font-medium transition';
    btn.replaceChildren(
      createIcon('refresh', 'w-3.5 h-3.5 shrink-0 animate-spin'),
      createEl('span', '', t('header.syncing'))
    );
  } else {
    btn.className = 'inline-flex items-center gap-1.5 text-xs bg-linen hover:bg-oat-100 text-ink-700 border border-oat-200 px-3 py-1.5 rounded-full font-medium transition';
    btn.replaceChildren(
      createIcon('refresh', 'w-3.5 h-3.5 shrink-0'),
      createEl('span', '', t('header.sync'))
    );
  }
}

// 彈窗平滑進出場、無障礙焦點陷阱（Focus Trap）與背景捲動鎖定
const modalCloseTimers = new WeakMap();
const MODAL_EXIT_MS = 220;
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

const openModalOrder = [];
let lastFocusedBeforeModal = null;
let focusTrapBound = false;

function resolveModalEl(modalOrId) {
  return typeof modalOrId === 'string' ? document.getElementById(modalOrId) : modalOrId;
}

function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.closest?.('.hidden')) return false;
    return !el.disabled && el.tabIndex !== -1;
  });
}

function syncBodyScrollLock() {
  if (typeof document === 'undefined' || !document.body) return;
  const hasAnyOpen = openModalOrder.length > 0;
  document.body.classList.toggle('modal-scroll-locked', hasAnyOpen);
}

function bindGlobalFocusTrap() {
  if (focusTrapBound || typeof document === 'undefined') return;
  focusTrapBound = true;

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || openModalOrder.length === 0) return;
    const topModal = openModalOrder[openModalOrder.length - 1];
    if (!topModal || !isModalOpen(topModal)) return;

    const focusables = getFocusableElements(topModal);
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (!topModal.contains(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }

    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

export function isModalOpen(modalOrId) {
  const modal = resolveModalEl(modalOrId);
  if (!modal) return false;
  return !modal.classList.contains('hidden') && (modal.classList.contains('is-open') || modal.dataset.modalOpen === '1');
}

export function openModal(modalOrId) {
  const modal = resolveModalEl(modalOrId);
  if (!modal) return;
  bindGlobalFocusTrap();

  const prevTimer = modalCloseTimers.get(modal);
  if (prevTimer) {
    clearTimeout(prevTimer);
    modalCloseTimers.delete(modal);
  }

  const alreadyVisible = !modal.classList.contains('hidden') && (modal.classList.contains('is-open') || modal.dataset.modalOpen === '1');
  if (openModalOrder.length === 0 && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
    lastFocusedBeforeModal = document.activeElement;
  }

  const existingIdx = openModalOrder.indexOf(modal);
  if (existingIdx !== -1) openModalOrder.splice(existingIdx, 1);
  openModalOrder.push(modal);
  syncBodyScrollLock();

  modal.classList.remove('hidden');
  modal.dataset.modalOpen = '1';
  if (alreadyVisible) return;

  // 同步通知導覽狀態更新，確保瀏覽器／PWA 的 history.pushState 落在原生使用者點擊手勢內，不會被 Chrome 略過
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('app:nav-state-change'));
  }

  modal.classList.remove('is-open');
  const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => fn();
  nextFrame(() => {
    nextFrame(() => {
      if (modal.dataset.modalOpen === '1') {
        modal.classList.add('is-open');
      }
    });
  });
}

export function closeModal(modalOrId) {
  const modal = resolveModalEl(modalOrId);
  if (!modal || modal.classList.contains('hidden')) return;
  const prevTimer = modalCloseTimers.get(modal);
  if (prevTimer) clearTimeout(prevTimer);

  const idx = openModalOrder.indexOf(modal);
  if (idx !== -1) openModalOrder.splice(idx, 1);
  syncBodyScrollLock();

  delete modal.dataset.modalOpen;
  modal.classList.remove('is-open');
  const timer = setTimeout(() => {
    modalCloseTimers.delete(modal);
    if (!modal.classList.contains('is-open') && modal.dataset.modalOpen !== '1') {
      modal.classList.add('hidden');
    }
  }, MODAL_EXIT_MS);
  modalCloseTimers.set(modal, timer);

  if (openModalOrder.length === 0 && lastFocusedBeforeModal) {
    const restoreTarget = lastFocusedBeforeModal;
    lastFocusedBeforeModal = null;
    if (restoreTarget.isConnected && typeof restoreTarget.focus === 'function') {
      queueMicrotask(() => {
        if (openModalOrder.length === 0) {
          restoreTarget.focus();
        }
      });
    }
  }
}

// 統一非同步確認對話框（全面取代原生 window.confirm，適配 4 主題與嚴格 CSP）
let activeConfirmResolver = null;
let confirmListenersBound = false;

function settleConfirmDialog(accepted) {
  const resolver = activeConfirmResolver;
  activeConfirmResolver = null;
  closeModal('modal-confirm');
  if (typeof resolver === 'function') {
    resolver(Boolean(accepted));
  }
}

function bindConfirmDialogEvents() {
  if (confirmListenersBound || typeof document === 'undefined') return;
  const modal = document.getElementById('modal-confirm');
  const cancelBtn = document.getElementById('btn-confirm-cancel');
  const okBtn = document.getElementById('btn-confirm-ok');
  if (!modal || !cancelBtn || !okBtn) return;

  confirmListenersBound = true;
  cancelBtn.onclick = () => settleConfirmDialog(false);
  okBtn.onclick = () => settleConfirmDialog(true);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      settleConfirmDialog(false);
    }
  });
}

export function isConfirmDialogOpen() {
  return Boolean(activeConfirmResolver) || isModalOpen('modal-confirm');
}

export function closeActiveConfirmDialog() {
  if (!isConfirmDialogOpen()) return false;
  settleConfirmDialog(false);
  return true;
}

export function showConfirmDialog({
  title = '',
  message = '',
  confirmLabel = '',
  cancelLabel = '',
  danger = false
} = {}) {
  const modal = typeof document !== 'undefined' ? document.getElementById('modal-confirm') : null;
  const titleEl = typeof document !== 'undefined' ? document.getElementById('confirm-modal-title') : null;
  const msgEl = typeof document !== 'undefined' ? document.getElementById('confirm-modal-message') : null;
  const cancelBtn = typeof document !== 'undefined' ? document.getElementById('btn-confirm-cancel') : null;
  const okBtn = typeof document !== 'undefined' ? document.getElementById('btn-confirm-ok') : null;

  if (!modal || !titleEl || !msgEl || !cancelBtn || !okBtn) {
    return Promise.resolve(false);
  }

  bindConfirmDialogEvents();

  // 若前一個確認框尚未結算，先安全取消避免 Promise 懸掛
  if (activeConfirmResolver) {
    const prev = activeConfirmResolver;
    activeConfirmResolver = null;
    prev(false);
  }

  titleEl.textContent = title || t(danger ? 'confirm.deleteTitle' : 'confirm.defaultTitle');
  msgEl.textContent = String(message ?? '');
  cancelBtn.textContent = cancelLabel || t('common.cancel');
  okBtn.textContent = confirmLabel || t(danger ? 'confirm.deleteBtn' : 'confirm.continueBtn');
  okBtn.className = danger
    ? 'flex-1 py-2.5 bg-rosewood-600 text-linen rounded-xl text-sm font-medium'
    : 'flex-1 py-2.5 bg-sage-600 text-linen rounded-xl text-sm font-medium';

  openModal(modal);
  queueMicrotask(() => {
    // 危險操作預設將焦點放在「取消」鍵防誤觸 Enter，一般確認則聚焦確認鍵
    (danger ? cancelBtn : okBtn).focus();
  });

  return new Promise((resolve) => {
    activeConfirmResolver = resolve;
  });
}

// 內容區塊柔和浮現（供分頁翻頁、表單模式切換使用）
export function playSoftFade(el) {
  if (!el || !el.classList) return;
  el.classList.remove('soft-fade-in');
  if (typeof el.offsetWidth === 'number') {
    // 觸發重排以重新播放 CSS 動畫
    void el.offsetWidth;
  }
  el.classList.add('soft-fade-in');
}

let toastHideTimer = null;
let toastCleanupTimer = null;

export function showToast(msg, isError = false, durationMs = 2400) {
  const el = document.getElementById('toast');
  if (!el) return;
  if (toastHideTimer) clearTimeout(toastHideTimer);
  if (toastCleanupTimer) clearTimeout(toastCleanupTimer);

  el.textContent = msg;
  el.className = `toast-banner fixed top-16 left-1/2 z-50 max-w-[calc(100vw-2rem)] break-words text-center px-4 py-2 rounded-2xl text-xs font-medium leading-relaxed tracking-wide text-linen shadow-soft ${isError ? 'bg-rosewood-600' : 'bg-ink'}`;

  const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => fn();
  nextFrame(() => {
    el.classList.add('is-visible');
  });

  toastHideTimer = setTimeout(() => {
    el.classList.remove('is-visible');
    toastCleanupTimer = setTimeout(() => {
      if (!el.classList.contains('is-visible')) {
        el.classList.add('hidden');
      }
    }, 240);
  }, durationMs);
}

// 統一點擊回饋：確保手機上快速輕點（<50ms）也能呈現完整的按壓縮放與回彈手感
export function initTapFeedback() {
  const MIN_PRESS_MS = 110;
  let activeEl = null;
  let pressedAt = 0;

  const release = () => {
    if (!activeEl) return;
    const el = activeEl;
    activeEl = null;
    const elapsed = Date.now() - pressedAt;
    const remaining = Math.max(0, MIN_PRESS_MS - elapsed);
    if (remaining === 0) {
      el.classList.remove('is-pressed');
    } else {
      setTimeout(() => el.classList.remove('is-pressed'), remaining);
    }
  };

  document.addEventListener('pointerdown', (e) => {
    const target = e.target?.closest?.('button:not(:disabled), .member-card');
    if (!target) return;
    if (activeEl && activeEl !== target) {
      activeEl.classList.remove('is-pressed');
    }
    activeEl = target;
    pressedAt = Date.now();
    target.classList.add('is-pressed');
  });

  ['pointerup', 'pointercancel', 'pointerleave'].forEach((evt) => {
    document.addEventListener(evt, release);
  });
}
