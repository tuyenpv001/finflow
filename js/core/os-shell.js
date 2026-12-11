/**
 * Life OS Shell — Multi-App Independent Switcher & Viewport Coordinator.
 * Manages activeApp persistence, shared OS Switcher button/overlay, and isolated app mounting.
 */

import { refreshIcons } from '../ui/components.ui.js';
import { registerServiceWorker } from '../services/notify.service.js';
import { parseOsActionFromUrl } from '../rules/notify.rules.js';
import {
  initOsNotifyUi,
  openNotifyDrawer,
  refreshUnreadCount,
  resetNotifyUi,
} from '../ui/os-notify-ui.js';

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
let swMessageListenerBound = false;
let overlayRendered = false;
let osUnreadCount = 0;

function formatBadgeCount(count) {
  return count > 99 ? '99+' : String(count);
}

function syncOsUnreadBadges(count) {
  osUnreadCount = Math.max(0, Number(count) || 0);
  if (typeof document === 'undefined') return;

  const badgeText = osUnreadCount > 0 ? formatBadgeCount(osUnreadCount) : '';

  document.querySelectorAll('[data-os-switcher-badge]').forEach((el) => {
    el.textContent = badgeText;
    el.classList.toggle('hidden', osUnreadCount <= 0);
  });

  document.querySelectorAll('[data-os-switcher-notify-badge]').forEach((el) => {
    el.textContent = badgeText;
    el.classList.toggle('hidden', osUnreadCount <= 0);
  });
}

export { refreshUnreadCount as refreshOsUnreadCount };

/**
 * Return currently active OS application key.
 * @returns {'finflow' | 'calendar' | 'study' | 'reviews'}
 */
export function getActiveApp() {
  return activeApp;
}

/**
 * Render reusable 44x44px OS Switcher button adapting to light or dark app headers,
 * with unread notification badge when `osUnreadCount > 0`.
 * @param {'light' | 'dark'} [theme='light']
 * @returns {string}
 */
export function renderOsSwitcherButton(theme = 'light') {
  const themeCls =
    theme === 'dark'
      ? 'bg-zinc-900 border-zinc-700 text-white hover:border-[#CCFF00]'
      : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200';
  const ringCls = theme === 'dark' ? 'ring-[#050505]' : 'ring-white';
  const badgeText = osUnreadCount > 0 ? formatBadgeCount(osUnreadCount) : '';

  return `
    <button
      type="button"
      data-os-switcher-open
      class="relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] border ${themeCls} inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition-all"
      title="Chuyển ứng dụng Life OS"
      aria-label="Mở trình chuyển ứng dụng Life OS"
    >
      <i data-lucide="layout-grid" class="w-4 h-4"></i>
      <span
        data-os-switcher-badge
        class="${osUnreadCount > 0 ? '' : 'hidden '}absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-[6px] bg-rose-500 text-white text-[13px] font-extrabold leading-none inline-flex items-center justify-center whitespace-nowrap shrink-0 ring-2 ${ringCls} pointer-events-none"
      >${badgeText}</span>
    </button>
  `;
}

function buildSwitcherOverlayMarkup() {
  const badgeText = osUnreadCount > 0 ? formatBadgeCount(osUnreadCount) : '';

  return `
    <div
      data-os-switcher-panel
      class="animate-sheet w-full max-w-md max-h-[90dvh] overflow-y-auto bg-slate-900 text-white border border-slate-800 rounded-t-[6px] md:rounded-[6px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-4 space-y-4 shadow-2xl overflow-x-hidden"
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
          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-800 hover:bg-slate-700 text-slate-300 inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition"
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

      <button
        type="button"
        data-os-open-notifications
        class="w-full min-h-[44px] px-3.5 py-2.5 rounded-[6px] bg-slate-800/90 hover:bg-slate-800 border border-slate-700 hover:border-rose-400/70 flex items-center justify-between gap-2 transition active:scale-[0.99]"
      >
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 rounded-[6px] bg-rose-500/20 text-rose-300 flex items-center justify-center shrink-0">
            <i data-lucide="bell" class="w-4 h-4"></i>
          </div>
          <div class="text-left min-w-0 flex-1">
            <div class="text-[14px] font-bold text-white truncate">Thông báo</div>
            <div class="text-[13px] text-slate-400 truncate">In-App, Web Push &amp; Giờ yên lặng</div>
          </div>
        </div>
        <span
          data-os-switcher-notify-badge
          class="${osUnreadCount > 0 ? '' : 'hidden '}px-2 py-0.5 rounded-[6px] bg-rose-500 text-white text-[13px] font-extrabold whitespace-nowrap shrink-0"
        >${badgeText}</span>
      </button>

      <div class="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[13px] text-slate-400">
        <span class="truncate">Life OS • 4 ứng dụng độc lập</span>
        <button
          type="button"
          data-os-open-settings
          class="min-h-[44px] px-2 text-[13px] text-white font-bold hover:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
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

    const notifyBtn = event.target.closest('[data-os-open-notifications]');
    if (notifyBtn) {
      closeOsSwitcher();
      openNotifyDrawer('list');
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
  document.body.classList.remove(...BODY_THEME_CLASSES, 'overflow-x-hidden');
  document.body.classList.add(
    meta.bodyBg,
    meta.bodyText,
    'h-[100dvh]',
    'w-full',
    'overflow-hidden',
    'm-0',
    'p-0'
  );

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
  syncOsUnreadBadges(osUnreadCount);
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

function resolveSwitchOptions(optionsOrPayload) {
  if (!optionsOrPayload || typeof optionsOrPayload !== 'object') {
    return { animate: true, actionPayload: null };
  }

  const animate = optionsOrPayload.animate !== false;
  if ('actionPayload' in optionsOrPayload) {
    return {
      animate,
      actionPayload: optionsOrPayload.actionPayload || null,
    };
  }

  const keys = Object.keys(optionsOrPayload).filter((k) => k !== 'animate');
  return {
    animate,
    actionPayload: keys.length > 0 ? optionsOrPayload : null,
  };
}

/**
 * Switch active application with instant unmount/hide & mount/show lifecycle.
 * @param {'finflow' | 'calendar' | 'study' | 'reviews' | 'os'} appKey
 * @param {{ animate?: boolean, actionPayload?: Record<string, unknown> } | Record<string, unknown>} [optionsOrPayload={}]
 */
export function switchApp(appKey, optionsOrPayload = {}) {
  const { animate, actionPayload } = resolveSwitchOptions(optionsOrPayload);
  const nextApp = VALID_APP_SET.has(appKey)
    ? appKey
    : appKey === 'os'
      ? activeApp
      : DEFAULT_APP_KEY;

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
      registeredOnFinFlowShow(actionPayload);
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
          actionPayload,
          deepLinkParams: actionPayload,
          refreshUnreadCount,
        });
        if (typeof cleanup === 'function') {
          currentExternalCleanup = cleanup;
        }
      }
      refreshIcons(externalRoot);
    }
  }

  syncOsUnreadBadges(osUnreadCount);

  if (actionPayload && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('os:action-payload', {
        detail: { appId: nextApp, actionPayload },
      })
    );
  }

  const activeRoot = nextApp === 'finflow' ? finflowEl : externalRoot;
  const mainScroller = activeRoot?.querySelector('main');
  if (mainScroller) {
    mainScroller.scrollTop = 0;
  }

  if (animate && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function bindServiceWorkerNavigationListener() {
  if (
    swMessageListenerBound ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return;
  }
  swMessageListenerBound = true;

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event?.data?.type !== 'OS_NOTIFICATION_CLICK') return;
    const payload =
      event.data.action_payload && typeof event.data.action_payload === 'object'
        ? event.data.action_payload
        : {};
    const targetApp =
      typeof payload.app_id === 'string'
        ? payload.app_id
        : typeof payload.app === 'string'
          ? payload.app
          : activeApp;
    switchApp(targetApp, { actionPayload: payload });
  });
}

function consumeInitialUrlAction() {
  if (typeof window === 'undefined') return null;
  const parsed = parseOsActionFromUrl(window.location.search, window.location.hash);
  if (!parsed) return null;

  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('os_action')) {
      url.searchParams.delete('os_action');
      window.history?.replaceState?.({}, '', url.pathname + url.search + url.hash);
    }
  } catch {
    // Ignore history cleanup failures.
  }

  return parsed;
}

/**
 * Initialize OS Shell after authentication succeeds and restore persisted activeApp.
 * @param {{
 *   externalApps?: Record<string, (container: HTMLElement, ctx?: object) => (void | (() => void))>,
 *   onFinFlowShow?: (actionPayload?: Record<string, unknown> | null) => void,
 *   onOpenSettings?: () => void
 * }} [options={}]
 */
export function initOsShell(options = {}) {
  registeredExternalApps = options.externalApps || {};
  registeredOnFinFlowShow =
    typeof options.onFinFlowShow === 'function' ? options.onFinFlowShow : null;
  registeredOnOpenSettings =
    typeof options.onOpenSettings === 'function' ? options.onOpenSettings : null;

  initOsNotifyUi({
    onNavigate: (appId, actionPayload) => {
      switchApp(appId || activeApp, { actionPayload });
    },
    onUnreadCountChange: syncOsUnreadBadges,
  });

  bindGlobalSwitcherListeners();
  bindServiceWorkerNavigationListener();
  ensureSwitcherOverlay();

  const initialAction = consumeInitialUrlAction();
  if (initialAction) {
    const targetApp = initialAction.appId || readPersistedApp();
    switchApp(targetApp, { animate: false, actionPayload: initialAction.actionPayload });
  } else {
    activeApp = readPersistedApp();
    switchApp(activeApp, { animate: false });
  }

  registerServiceWorker().catch(() => {});
  refreshUnreadCount().catch(() => {});
}

/**
 * Reset OS Shell containers & light theme safely when locking/signing out to Auth Gatekeeper.
 */
export function resetOsShellForAuth() {
  closeOsSwitcher();
  resetNotifyUi();
  syncOsUnreadBadges(0);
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

