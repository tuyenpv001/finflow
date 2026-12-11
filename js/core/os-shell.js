/**
 * Life OS Shell — Multi-App Independent Switcher & Viewport Coordinator.
 * Manages activeApp persistence, shared OS Switcher button/overlay, and isolated app mounting.
 */

import { refreshIcons } from '../ui/components.ui.js';

const OS_STORAGE_KEY = 'life_os_active_app';
const DEFAULT_APP_KEY = 'finflow';
const VALID_APP_KEYS = ['finflow', 'calendar', 'study', 'reviews'];
const VALID_APP_SET = new Set(VALID_APP_KEYS);

const BODY_THEME_CLASSES = [
  'bg-slate-50',
  'bg-[#F1F5F9]',
  'bg-[#050505]',
  'text-slate-900',
  'text-white',
];

export const OS_APP_META = {
  finflow: {
    key: 'finflow',
    name: 'Thu Chi FinFlow',
    subtitle: 'Tài chính cá nhân',
    badge: 'Sáng',
    theme: 'light',
    icon: 'wallet',
    bodyBg: 'bg-slate-50',
    bodyText: 'text-slate-900',
    themeColor: '#f8fafc',
  },
  calendar: {
    key: 'calendar',
    name: 'Lịch & Bảo Trì',
    subtitle: 'Lịch trình định kỳ',
    badge: 'Sáng',
    theme: 'light',
    icon: 'calendar-clock',
    bodyBg: 'bg-[#F1F5F9]',
    bodyText: 'text-slate-900',
    themeColor: '#f1f5f9',
  },
  study: {
    key: 'study',
    name: 'Học Tập Reels',
    subtitle: 'Lướt học & Sách',
    badge: 'Tối',
    theme: 'dark',
    icon: 'sparkles',
    bodyBg: 'bg-[#050505]',
    bodyText: 'text-white',
    themeColor: '#050505',
  },
  reviews: {
    key: 'reviews',
    name: 'Sổ Đánh Giá',
    subtitle: 'Chân ái & Né gấp',
    badge: 'Sáng',
    theme: 'light',
    icon: 'bookmark-check',
    bodyBg: 'bg-[#F1F5F9]',
    bodyText: 'text-slate-900',
    themeColor: '#f1f5f9',
  },
};

function readPersistedApp() {
  try {
    const saved = globalThis.localStorage?.getItem(OS_STORAGE_KEY);
    return VALID_APP_SET.has(saved) ? saved : DEFAULT_APP_KEY;
  } catch {
    return DEFAULT_APP_KEY;
  }
}

function persistActiveApp(appKey) {
  try {
    globalThis.localStorage?.setItem(OS_STORAGE_KEY, appKey);
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

let activeApp = readPersistedApp();
let registeredExternalApps = {};
let registeredOnFinFlowShow = null;
let registeredOnOpenSettings = null;
let currentExternalCleanup = null;
let globalListenersBound = false;
let overlayRendered = false;

/**
 * Return currently active OS application key.
 * @returns {'finflow' | 'calendar' | 'study' | 'reviews'}
 */
export function getActiveApp() {
  return activeApp;
}

/**
 * Render reusable 36x36px OS Switcher button adapting to light or dark app headers.
 * @param {'light' | 'dark'} [theme='light']
 * @returns {string}
 */
export function renderOsSwitcherButton(theme = 'light') {
  const themeCls =
    theme === 'dark'
      ? 'bg-zinc-900 border-zinc-700 text-white hover:border-[#CCFF00]'
      : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200';

  return `
    <button
      type="button"
      data-os-switcher-open
      class="w-9 h-9 rounded-[6px] border ${themeCls} inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition-all"
      title="Chuyển ứng dụng Life OS"
      aria-label="Mở trình chuyển ứng dụng Life OS"
    >
      <i data-lucide="layout-grid" class="w-4 h-4"></i>
    </button>
  `;
}

function buildSwitcherOverlayMarkup() {
  return `
    <div
      data-os-switcher-panel
      class="animate-sheet w-full max-w-md bg-slate-900 text-white border border-slate-800 rounded-t-[6px] md:rounded-[6px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-4 space-y-4 shadow-2xl"
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-8 h-8 rounded-[6px] bg-white text-slate-950 flex items-center justify-center shrink-0">
            <i data-lucide="layers" class="w-4 h-4"></i>
          </div>
          <div class="min-w-0">
            <h2 class="text-[15px] font-extrabold tracking-tight text-white truncate">Life OS • Chuyển ứng dụng</h2>
            <p class="text-[13px] text-slate-400 truncate">Mỗi ứng dụng chạy giao diện độc lập</p>
          </div>
        </div>
        <button
          type="button"
          data-os-switcher-close
          class="w-9 h-9 rounded-[6px] bg-slate-800 hover:bg-slate-700 text-slate-300 inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition"
          aria-label="Đóng trình chuyển ứng dụng"
        >
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          data-os-switch-app="finflow"
          id="card-app-finflow"
          class="p-3.5 rounded-[6px] bg-slate-800/90 border border-slate-700 hover:border-emerald-400 text-left space-y-2.5 transition-all active:scale-95"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="w-9 h-9 rounded-[6px] bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <i data-lucide="wallet" class="w-5 h-5"></i>
            </div>
            <span class="px-2 py-0.5 rounded-[6px] bg-emerald-500/15 text-emerald-300 text-[13px] font-bold whitespace-nowrap shrink-0">Sáng</span>
          </div>
          <div class="min-w-0">
            <div class="text-[15px] font-extrabold text-white truncate">Thu Chi FinFlow</div>
            <div class="text-[13px] text-emerald-400 font-semibold truncate mt-0.5">Tài chính cá nhân</div>
          </div>
        </button>

        <button
          type="button"
          data-os-switch-app="calendar"
          id="card-app-calendar"
          class="p-3.5 rounded-[6px] bg-slate-800/90 border border-slate-700 hover:border-indigo-400 text-left space-y-2.5 transition-all active:scale-95"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="w-9 h-9 rounded-[6px] bg-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
              <i data-lucide="calendar-clock" class="w-5 h-5"></i>
            </div>
            <span class="px-2 py-0.5 rounded-[6px] bg-indigo-500/20 text-indigo-300 text-[13px] font-bold whitespace-nowrap shrink-0">Sáng</span>
          </div>
          <div class="min-w-0">
            <div class="text-[15px] font-extrabold text-white truncate">Lịch &amp; Bảo Trì</div>
            <div class="text-[13px] text-indigo-300 font-semibold truncate mt-0.5">Lịch trình định kỳ</div>
          </div>
        </button>

        <button
          type="button"
          data-os-switch-app="study"
          id="card-app-study"
          class="p-3.5 rounded-[6px] bg-[#050505] border border-zinc-700 hover:border-[#CCFF00] text-left space-y-2.5 transition-all active:scale-95"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="w-9 h-9 rounded-[6px] bg-[#CCFF00] text-black flex items-center justify-center shrink-0">
              <i data-lucide="sparkles" class="w-5 h-5"></i>
            </div>
            <span class="px-2 py-0.5 rounded-[6px] bg-[#CCFF00]/20 text-[#CCFF00] text-[13px] font-extrabold whitespace-nowrap shrink-0">Tối</span>
          </div>
          <div class="min-w-0">
            <div class="text-[15px] font-extrabold text-[#CCFF00] truncate">Học Tập Reels</div>
            <div class="text-[13px] text-zinc-300 font-semibold truncate mt-0.5">Lướt học &amp; Sách</div>
          </div>
        </button>

        <button
          type="button"
          data-os-switch-app="reviews"
          id="card-app-reviews"
          class="p-3.5 rounded-[6px] bg-slate-800/90 border border-slate-700 hover:border-rose-400 text-left space-y-2.5 transition-all active:scale-95"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="w-9 h-9 rounded-[6px] bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
              <i data-lucide="bookmark-check" class="w-5 h-5"></i>
            </div>
            <span class="px-2 py-0.5 rounded-[6px] bg-amber-500/20 text-amber-300 text-[13px] font-bold whitespace-nowrap shrink-0">Sáng</span>
          </div>
          <div class="min-w-0">
            <div class="text-[15px] font-extrabold text-white truncate">Sổ Đánh Giá</div>
            <div class="text-[13px] text-amber-300 font-semibold truncate mt-0.5">Chân ái &amp; Né gấp</div>
          </div>
        </button>
      </div>

      <div class="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[13px] text-slate-400">
        <span class="truncate">Life OS • 4 ứng dụng độc lập</span>
        <button
          type="button"
          data-os-open-settings
          class="text-[13px] text-white font-bold hover:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
        >
          <i data-lucide="settings" class="w-3.5 h-3.5"></i>
          <span>Cài đặt</span>
        </button>
      </div>
    </div>
  `;
}

function ensureSwitcherOverlay() {
  if (typeof document === 'undefined' || !document.body) return null;
  let overlay = document.getElementById('os-switcher-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'os-switcher-overlay';
    overlay.className =
      'hidden fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Life OS — Chuyển ứng dụng');
    document.body.appendChild(overlay);
  }

  if (!overlayRendered || !overlay.querySelector('[data-os-switcher-panel]')) {
    overlay.innerHTML = buildSwitcherOverlayMarkup();
    overlayRendered = true;
    bindOverlayEvents(overlay);
    syncActiveCardRing();
    refreshIcons(overlay);
  }

  return overlay;
}

function bindOverlayEvents(overlay) {
  if (!overlay || overlay.dataset.osBound === 'true') return;
  overlay.dataset.osBound = 'true';

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      closeOsSwitcher();
      return;
    }

    const closeBtn = event.target.closest('[data-os-switcher-close]');
    if (closeBtn) {
      closeOsSwitcher();
      return;
    }

    const cardBtn = event.target.closest('[data-os-switch-app]');
    if (cardBtn) {
      const targetApp = cardBtn.getAttribute('data-os-switch-app');
      if (targetApp) {
        switchApp(targetApp);
      }
      return;
    }

    const settingsBtn = event.target.closest('[data-os-open-settings]');
    if (settingsBtn) {
      closeOsSwitcher();
      if (typeof registeredOnOpenSettings === 'function') {
        registeredOnOpenSettings();
      }
    }
  });
}

function bindGlobalSwitcherListeners() {
  if (globalListenersBound || typeof document === 'undefined') return;
  globalListenersBound = true;

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-os-switcher-open]');
    if (trigger) {
      event.preventDefault();
      openOsSwitcher();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const overlay = document.getElementById('os-switcher-overlay');
    if (overlay && !overlay.classList.contains('hidden')) {
      event.preventDefault();
      closeOsSwitcher();
    }
  });
}

function syncActiveCardRing() {
  VALID_APP_KEYS.forEach((key) => {
    const card = document.getElementById(`card-app-${key}`);
    if (!card) return;
    const isActive = key === activeApp;
    card.classList.remove('ring-2', 'ring-white', 'ring-[#CCFF00]');
    if (isActive) {
      card.classList.add('ring-2', key === 'study' ? 'ring-[#CCFF00]' : 'ring-white');
    }
  });
}

function applyBodyTheme(appKey) {
  if (typeof document === 'undefined' || !document.body) return;
  const meta = OS_APP_META[appKey] || OS_APP_META[DEFAULT_APP_KEY];
  document.body.classList.remove(...BODY_THEME_CLASSES);
  document.body.classList.add(meta.bodyBg, meta.bodyText, 'overflow-x-hidden');

  const themeMetaEl = document.querySelector('meta[name="theme-color"]');
  if (themeMetaEl && meta.themeColor) {
    themeMetaEl.setAttribute('content', meta.themeColor);
  }
}

function retriggerMountAnimation(el) {
  if (!el) return;
  el.classList.remove('animate-app-mount');
  void el.offsetWidth;
  el.classList.add('animate-app-mount');
}

function cleanupExternalApp() {
  if (typeof currentExternalCleanup === 'function') {
    try {
      currentExternalCleanup();
    } catch {
      // Ignore cleanup errors from unmounted app.
    }
  }
  currentExternalCleanup = null;
}

/**
 * Open the OS App Switcher overlay.
 */
export function openOsSwitcher() {
  const overlay = ensureSwitcherOverlay();
  if (!overlay) return;
  syncActiveCardRing();
  overlay.classList.remove('hidden');
  refreshIcons(overlay);
}

/**
 * Close the OS App Switcher overlay.
 */
export function closeOsSwitcher() {
  const overlay = document.getElementById('os-switcher-overlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
}

/**
 * Switch active application with instant unmount/hide & mount/show lifecycle.
 * @param {'finflow' | 'calendar' | 'study' | 'reviews'} appKey
 * @param {{ animate?: boolean }} [options={}]
 */
export function switchApp(appKey, options = {}) {
  const nextApp = VALID_APP_SET.has(appKey) ? appKey : DEFAULT_APP_KEY;
  const animate = options.animate !== false;

  activeApp = nextApp;
  persistActiveApp(nextApp);
  closeOsSwitcher();
  applyBodyTheme(nextApp);
  syncActiveCardRing();

  cleanupExternalApp();

  const finflowEl = document.getElementById('app-container-finflow');
  const externalRoot = document.getElementById('os-external-app-root');

  if (nextApp === 'finflow') {
    if (externalRoot) {
      externalRoot.classList.add('hidden');
      externalRoot.classList.remove('animate-app-mount');
      externalRoot.innerHTML = '';
    }
    if (finflowEl) {
      finflowEl.classList.remove('hidden');
      if (animate) {
        retriggerMountAnimation(finflowEl);
      }
    }
    if (typeof registeredOnFinFlowShow === 'function') {
      registeredOnFinFlowShow();
    }
    if (finflowEl) {
      refreshIcons(finflowEl);
    }
  } else {
    if (finflowEl) {
      finflowEl.classList.add('hidden');
      finflowEl.classList.remove('animate-app-mount');
    }
    if (externalRoot) {
      externalRoot.innerHTML = '';
      externalRoot.classList.remove('hidden');
      if (animate) {
        retriggerMountAnimation(externalRoot);
      }
      const mounter = registeredExternalApps[nextApp];
      if (typeof mounter === 'function') {
        const cleanup = mounter(externalRoot, {
          switchApp,
          openOsSwitcher,
        });
        if (typeof cleanup === 'function') {
          currentExternalCleanup = cleanup;
        }
      }
      refreshIcons(externalRoot);
    }
  }

  if (animate && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

/**
 * Initialize OS Shell after authentication succeeds and restore persisted activeApp.
 * @param {{
 *   externalApps?: Record<string, (container: HTMLElement, ctx?: object) => (void | (() => void))>,
 *   onFinFlowShow?: () => void,
 *   onOpenSettings?: () => void
 * }} [options={}]
 */
export function initOsShell(options = {}) {
  registeredExternalApps = options.externalApps || {};
  registeredOnFinFlowShow =
    typeof options.onFinFlowShow === 'function' ? options.onFinFlowShow : null;
  registeredOnOpenSettings =
    typeof options.onOpenSettings === 'function' ? options.onOpenSettings : null;

  bindGlobalSwitcherListeners();
  ensureSwitcherOverlay();
  activeApp = readPersistedApp();
  switchApp(activeApp, { animate: false });
}

/**
 * Reset OS Shell containers & light theme safely when locking/signing out to Auth Gatekeeper.
 */
export function resetOsShellForAuth() {
  closeOsSwitcher();
  cleanupExternalApp();

  const externalRoot = document.getElementById('os-external-app-root');
  if (externalRoot) {
    externalRoot.innerHTML = '';
    externalRoot.classList.add('hidden');
    externalRoot.classList.remove('animate-app-mount');
  }

  const finflowEl = document.getElementById('app-container-finflow');
  if (finflowEl) {
    finflowEl.innerHTML = '';
    finflowEl.classList.remove('hidden', 'animate-app-mount');
  }

  applyBodyTheme(DEFAULT_APP_KEY);
}

