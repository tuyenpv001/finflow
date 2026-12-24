import { supabase, isSupabaseConfigured } from './config/supabase.config.js';
import {
  formatCurrencyVND,
  getCurrentMonthKey,
  parseRawCurrencyInput,
} from './rules/format.rules.js';
import { isUserSessionExpired } from './rules/auth.rules.js';
import { DEFAULT_WALLETS, DEFAULT_CATEGORIES, normalizeSearchText } from './rules/finance.rules.js';
import { PURPOSE_STATUSES } from './rules/purpose.rules.js';
import { PSYCHOLOGY_DEFAULTS, COOLING_STATUSES } from './rules/psychology.rules.js';
import { sortReviewsDesc } from './rules/review.rules.js';
import {
  encryptJsonWithPassword,
  decryptJsonWithPassword,
} from './services/crypto.service.js';
import {
  TABLES,
  ensureUserProfile,
  updateUserProfile,
  updateHourlyWage,
  loadAllUserData,
  createTransaction,
  updateTransaction,
  deleteTransaction,
  createCoolingVaultItem,
  updateCoolingVaultItem,
  updateCoolingVaultStatus,
  deleteCoolingVaultItem,
  createPersonalReview,
  updatePersonalReview,
  incrementPersonalReviewUses,
  deletePersonalReview,
  upsertBudget,
  deleteBudget,
  createSavingGoal,
  updateSavingGoal,
  contributeSavingGoal,
  deleteSavingGoal,
  createPurpose,
  updatePurpose,
  updatePurposeStatus,
  deletePurpose,
  migrateLocalDataToSupabase,
} from './services/storage.service.js';
import {
  mountAuthGatekeeper,
  lockAppShell,
  openNewPasswordDialog,
  unlockAppShell,
} from './ui/auth.ui.js';
import { showToast as showComponentToast } from './ui/components.ui.js';
import {
  initOsShell,
  renderOsSwitcherButton,
  switchApp,
  resetOsShellForAuth,
  refreshOsUnreadCount,
} from './core/os-shell.js';
import { refreshPushDevice } from './services/notify.service.js';
import { startReminders, stopReminders } from './services/reminder.service.js';
import { mountCalendarApp } from './ui/calendar.ui.js';
import { mountStudyApp } from './ui/study.ui.js';
import { setGlance } from './core/os-glance.js';
import { mountReviewApp } from './ui/review.ui.js';
import { renderDashboardView } from './ui/dashboard.ui.js';
import { openTransactionModal } from './ui/transaction.ui.js';
import {
  bindMonthSwitcher,
  renderMonthSwitcherHtml,
  renderRecentTransactionsHtml,
  renderTransactionGroupsHtml,
  resolveCategory,
  resolveWallet,
} from './ui/tx-list.ui.js';
import { renderReportView } from './ui/report.ui.js';
import { renderPlanAndSettingsView } from './ui/plan.ui.js';

const APP_ROOT_ID = 'app-root';
const FINFLOW_CONTAINER_ID = 'app-container-finflow';
const AUTH_ROOT_ID = 'auth-root';
const CONFIRM_MODAL_ID = 'finflow-confirm-modal';
const IDLE_LOCK_KEY = 'life-os:idle-lock';
const LAST_ACTIVITY_KEY = 'life-os:last-activity';

let appRootEl = null;
let authRootEl = null;
let currentUser = null;
let currentSession = null;
let appState = null;
let hydratingUserId = null;
let activeAuthController = null;
let authStateSubscription = null;

const PLAN_SUB_TABS = new Set(['budgets', 'goals', 'purposes']);
const GUARD_SUB_TABS = new Set(['cooling', 'radar', 'price']);

let currentRoute = 'dashboard';
let currentPlanSubTab = 'budgets';
let currentGuardSubTab = 'cooling';
let shouldScrollToRadar = false;
let isInternalHashUpdate = false;
let txFilterType = 'all';
let txFilterWalletId = 'all';
let txSearchQuery = '';
let priceCalcAmount = '';
let priceCalcLabel = '';
let selectedMonth = getCurrentMonthKey(new Date());
let isHashListenerBound = false;
let activeTxModalController = null;

/**
 * Escape HTML special characters to prevent XSS.
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Clone plain default arrays safely.
 * @param {Array} items
 * @returns {Array}
 */
function cloneDefaults(items) {
  return (Array.isArray(items) ? items : []).map((item) => ({ ...item }));
}

/**
 * Deep-clone purposes and their nested subCategories safely.
 * @param {Array} purposes
 * @returns {Array}
 */
function clonePurposes(purposes) {
  return (Array.isArray(purposes) ? purposes : []).map((purpose) => ({
    ...purpose,
    subCategories: Array.isArray(purpose?.subCategories)
      ? purpose.subCategories.map((sc) => ({ ...sc }))
      : [],
  }));
}

/**
 * Sort transactions descending by date then createdAt.
 * @param {Array} list
 * @returns {Array}
 */
function sortTransactionsDesc(list) {
  return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
    const dateA = String(a?.date || a?.txDate || '');
    const dateB = String(b?.date || b?.txDate || '');
    if (dateA !== dateB) {
      return dateB.localeCompare(dateA);
    }
    const createdA = String(a?.createdAt || '');
    const createdB = String(b?.createdAt || '');
    return createdB.localeCompare(createdA);
  });
}

/**
 * Sort cooling vault entries descending by createdAt then unlockAt.
 * @param {Array} list
 * @returns {Array}
 */
function sortCoolingVaultDesc(list) {
  return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
    const createdA = String(a?.createdAt || '');
    const createdB = String(b?.createdAt || '');
    if (createdA !== createdB) {
      return createdB.localeCompare(createdA);
    }
    const unlockA = String(a?.unlockAt || '');
    const unlockB = String(b?.unlockAt || '');
    return unlockB.localeCompare(unlockA);
  });
}

/**
 * Normalize and guarantee complete FinFlow application state shape.
 * @param {object|null|undefined} raw
 * @returns {object}
 */
function normalizeAppState(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawTransactions = Array.isArray(source.transactions) ? source.transactions : [];
  const transactions = sortTransactionsDesc(
    rawTransactions.map((tx) =>
      tx && typeof tx === 'object'
        ? {
            ...tx,
            purposeId:
              typeof tx.purposeId === 'string' && tx.purposeId.trim() ? tx.purposeId.trim() : null,
            subCategoryId:
              typeof tx.purposeId === 'string' &&
              tx.purposeId.trim() &&
              typeof tx.subCategoryId === 'string' &&
              tx.subCategoryId.trim()
                ? tx.subCategoryId.trim()
                : null,
            lineItems: Array.isArray(tx.lineItems)
              ? tx.lineItems.map((item) => ({ ...item }))
              : [],
          }
        : tx
    )
  );

  const hideBalances = Boolean(
    source.preferences?.hideBalances ??
      source.preferences?.isBalanceHidden ??
      source.profile?.hideBalances ??
      source.isBalanceHidden
  );
  const fullName =
    source.profile?.fullName ??
    source.preferences?.fullName ??
    source.preferences?.displayName ??
    '';

  const rawHourlyWage = Number(
    source.profile?.hourlyWage ?? source.preferences?.hourlyWage ?? source.hourlyWage
  );
  const hourlyWage =
    Number.isFinite(rawHourlyWage) && rawHourlyWage > 0
      ? Math.round(rawHourlyWage)
      : PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;

  const rawCoolingVault = Array.isArray(source.coolingVault)
    ? source.coolingVault
    : Array.isArray(source.coolingItems)
      ? source.coolingItems
      : [];
  const coolingVault = sortCoolingVaultDesc(
    rawCoolingVault
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({ ...item }))
  );

  const rawPersonalReviews = Array.isArray(source.personalReviews) ? source.personalReviews : [];
  const personalReviews = sortReviewsDesc(
    rawPersonalReviews
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({ ...item }))
  );

  return {
    profile: source.profile ? { ...source.profile, hourlyWage } : null,
    transactions,
    wallets:
      Array.isArray(source.wallets) && source.wallets.length > 0
        ? source.wallets
        : cloneDefaults(DEFAULT_WALLETS),
    categories:
      Array.isArray(source.categories) && source.categories.length > 0
        ? source.categories
        : cloneDefaults(DEFAULT_CATEGORIES),
    budgets: Array.isArray(source.budgets) ? source.budgets : [],
    goals: Array.isArray(source.goals)
      ? source.goals
      : Array.isArray(source.savingGoals)
        ? source.savingGoals
        : [],
    purposes: Array.isArray(source.purposes) ? clonePurposes(source.purposes) : [],
    coolingVault,
    personalReviews,
    preferences: {
      theme: source.preferences?.theme || source.profile?.themeMode || 'light',
      currency: source.preferences?.currency || source.profile?.currencyCode || 'VND',
      hideBalances,
      isBalanceHidden: hideBalances,
      fullName,
      displayName: fullName,
      hourlyWage,
    },
  };
}

/**
 * Resolve `#app-root` mount container.
 * @returns {HTMLElement}
 */
function resolveAppRoot() {
  if (appRootEl && document.body.contains(appRootEl)) {
    return appRootEl;
  }

  let mount = document.getElementById(APP_ROOT_ID) || document.getElementById('app');
  if (!mount) {
    mount = document.createElement('div');
    mount.id = APP_ROOT_ID;
    mount.className = 'h-[100dvh] w-full overflow-hidden m-0 p-0';
    document.body.appendChild(mount);
  }

  appRootEl = mount;
  return appRootEl;
}

/**
 * Resolve `#app-container-finflow` inside `#app-root`, preserving `#os-external-app-root`.
 * @returns {HTMLElement}
 */
function resolveFinFlowContainer() {
  const appRoot = resolveAppRoot();
  let container = document.getElementById(FINFLOW_CONTAINER_ID);
  if (!container || !appRoot.contains(container)) {
    container = document.createElement('div');
    container.id = FINFLOW_CONTAINER_ID;
    container.className =
      'app-container flex flex-col h-[100dvh] w-full max-w-md mx-auto overflow-hidden relative bg-slate-50 text-slate-900 md:border-x md:border-slate-200/80 md:shadow-sm';
    appRoot.prepend(container);
  }
  if (!document.getElementById('os-external-app-root')) {
    const extRoot = document.createElement('div');
    extRoot.id = 'os-external-app-root';
    extRoot.className = 'hidden h-[100dvh] w-full overflow-hidden m-0 p-0';
    appRoot.appendChild(extRoot);
  }
  return container;
}

/**
 * Resolve `#auth-root` mount container.
 * @returns {HTMLElement}
 */
function resolveAuthRoot() {
  if (authRootEl && document.body.contains(authRootEl)) {
    return authRootEl;
  }

  let mount = document.getElementById(AUTH_ROOT_ID);
  if (!mount) {
    mount = document.createElement('div');
    mount.id = AUTH_ROOT_ID;
    mount.className = 'ff-auth-bg min-h-screen w-full flex flex-col items-center justify-center p-4 sm:p-6';
    document.body.prepend(mount);
  }

  authRootEl = mount;
  return authRootEl;
}

/**
 * Display toast notification via `components.ui.js`.
 * @param {string | { title?: string, message: string, type?: 'info'|'success'|'warning'|'error', duration?: number }} messageOrOpts
 * @param {'info'|'success'|'warning'|'error'} [type='info']
 * @param {number} [duration=3500]
 */
function showToast(messageOrOpts, type = 'info', duration = 3500) {
  showComponentToast(messageOrOpts, type, duration);
}

/**
 * Format network/API/JWT errors cleanly in Vietnamese for Toast display.
 * @param {unknown} error
 * @param {string} [fallbackMessage='Đã xảy ra lỗi khi đồng bộ dữ liệu.']
 * @returns {string}
 */
function formatApiError(error, fallbackMessage = 'Đã xảy ra lỗi khi đồng bộ dữ liệu.') {
  const rawMessage = String(error?.message || error || '').trim();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (
    isOffline ||
    /failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected|timeout|network/i.test(
      rawMessage
    )
  ) {
    return 'Mất kết nối mạng hoặc không thể kết nối tới máy chủ. Vui lòng kiểm tra Internet và thử lại.';
  }

  if (/jwt expired|invalid jwt|pgrst301|session.*expired|auth session missing/i.test(rawMessage)) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }

  return rawMessage || fallbackMessage;
}

/**
 * Create an in-memory Web Storage shim for safely migrating decrypted JSON backups via `migrateLocalDataToSupabase`.
 * @param {Record<string, string>} initialEntries
 */
function createMemoryStorage(initialEntries = {}) {
  const store = new Map(Object.entries(initialEntries));
  return {
    get length() {
      return store.size;
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

/**
 * Show an accessible confirmation dialog and resolve true/false.
 * @param {string} title
 * @param {string} message
 * @param {string} confirmLabel
 * @returns {Promise<boolean>}
 */
function confirmAction(title, message, confirmLabel = 'Xác nhận') {
  return new Promise((resolve) => {
    document.getElementById(CONFIRM_MODAL_ID)?.remove();

    const modal = document.createElement('div');
    modal.id = CONFIRM_MODAL_ID;
    modal.setAttribute('role', 'alertdialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'finflow-confirm-title');
    const previousFocus = document.activeElement;
    modal.className =
      'fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4';
    modal.innerHTML = `
      <div class="w-full max-w-sm bg-white rounded-[6px] shadow-2xl p-4 space-y-4">
        <div class="space-y-1.5">
          <h2 id="finflow-confirm-title" class="text-lg font-bold text-slate-900">${escapeHtml(title)}</h2>
          <p class="text-[15px] text-slate-600 leading-relaxed">${escapeHtml(message)}</p>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" data-confirm-cancel class="flex-1 min-h-[44px] h-11 rounded-[6px] border border-slate-200 text-[15px] font-semibold text-slate-600 hover:bg-slate-50 active:scale-95 transition">
            Hủy
          </button>
          <button type="button" data-confirm-ok class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-rose-600 text-white text-[15px] font-semibold hover:bg-rose-700 active:scale-95 transition">
            ${escapeHtml(confirmLabel)}
          </button>
        </div>
      </div>
    `;

    const finish = (result) => {
      window.removeEventListener('keydown', handleEscape, true);
      modal.remove();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
      resolve(result);
    };
    // Bắt Escape ở pha capture để không đóng luôn form nằm phía dưới.
    function handleEscape(event) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      finish(false);
    }
    window.addEventListener('keydown', handleEscape, true);

    modal.addEventListener('click', (e) => {
      if (e.target === modal) finish(false);
    });
    modal.querySelector('[data-confirm-cancel]')?.addEventListener('click', () => finish(false));
    modal.querySelector('[data-confirm-ok]')?.addEventListener('click', () => finish(true));

    document.body.appendChild(modal);
    modal.querySelector('[data-confirm-cancel]')?.focus();
  });
}

/**
 * Clean up any open modal overlays when locking or resetting screens.
 */
function closeTransientModals() {
  if (activeTxModalController && typeof activeTxModalController.close === 'function') {
    activeTxModalController.close();
    activeTxModalController = null;
  }
  document.getElementById('finflow-tx-modal')?.remove();
  document.getElementById('finflow-plan-modal')?.remove();
  document.getElementById(CONFIRM_MODAL_ID)?.remove();
}

/**
 * Destroy active auth gatekeeper UI controller if mounted.
 */
function destroyAuthGatekeeper() {
  if (activeAuthController && typeof activeAuthController.destroy === 'function') {
    activeAuthController.destroy();
  }
  activeAuthController = null;
}

/**
 * Render loading indicator inside `#auth-root` while `#app-root` remains locked.
 * @param {string} message
 */
function renderAuthLoadingState(message = 'Đang kết nối...') {
  const authRoot = resolveAuthRoot();
  const appRoot = resolveAppRoot();
  destroyAuthGatekeeper();
  lockAppShell({ authRoot, appRoot });

  authRoot.innerHTML = `
    <div class="w-full max-w-sm mx-auto bg-white rounded-[6px] border border-slate-200/90 shadow-soft p-4 text-center space-y-3">
      <div class="w-12 h-12 rounded-[6px] bg-emerald-50 text-emerald-700 mx-auto flex items-center justify-center">
        <i data-lucide="loader-2" class="w-6 h-6 ff-spin"></i>
      </div>
      <div class="space-y-1">
        <h2 class="text-lg font-bold text-slate-900">FinFlow</h2>
        <p class="text-[15px] text-slate-500">${escapeHtml(message)}</p>
      </div>
    </div>
  `;
  window.lucide?.createIcons();
}

/**
 * Render recoverable error screen inside `#auth-root` when initial session/data fetch fails.
 * @param {string} message
 * @param {Function} onRetry
 */
function renderBootErrorState(message, onRetry) {
  const authRoot = resolveAuthRoot();
  const appRoot = resolveAppRoot();
  destroyAuthGatekeeper();
  lockAppShell({ authRoot, appRoot });

  authRoot.innerHTML = `
    <div class="w-full max-w-md mx-auto bg-white rounded-[6px] border border-rose-200/90 shadow-soft p-4 space-y-4">
      <div class="flex items-start gap-3">
        <div class="w-10 h-10 rounded-[6px] bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
          <i data-lucide="wifi-off" class="w-5 h-5"></i>
        </div>
        <div class="space-y-1">
          <h2 class="text-lg font-bold text-slate-900">Không thể tải dữ liệu</h2>
          <p class="text-[15px] text-slate-600 leading-relaxed">${escapeHtml(message)}</p>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          id="boot-retry-btn"
          class="flex-1 min-h-[44px] h-11 px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white text-[15px] font-semibold transition"
        >
          Thử lại
        </button>
        ${
          currentUser
            ? `<button
                type="button"
                id="boot-signout-btn"
                class="min-h-[44px] h-11 px-4 rounded-[6px] border border-slate-200 hover:bg-slate-50 active:scale-95 text-slate-700 text-[15px] font-semibold transition"
              >
                Đăng xuất
              </button>`
            : ''
        }
      </div>
    </div>
  `;
  window.lucide?.createIcons();

  authRoot.querySelector('#boot-retry-btn')?.addEventListener('click', () => {
    onRetry?.();
  });
  authRoot.querySelector('#boot-signout-btn')?.addEventListener('click', () => {
    performLogout({ noticeMessage: 'Đã đăng xuất tài khoản.' });
  });
}

/**
 * Replace URL hash silently without triggering a hashchange event.
 * @param {string} nextHash
 */
function replaceHashSilently(nextHash) {
  if (!nextHash) return;
  try {
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  } catch {
    setHashProgrammatically(nextHash);
  }
}

/**
 * Update window.location.hash without re-entering the hashchange handler.
 * @param {string} nextHash
 */
function setHashProgrammatically(nextHash) {
  if (!nextHash || window.location.hash === nextHash) return;
  isInternalHashUpdate = true;
  window.location.hash = nextHash;
  window.setTimeout(() => {
    isInternalHashUpdate = false;
  }, 0);
}

/**
 * Parse route & optional sub-tab from URL hash (including legacy hash aliases).
 */
function syncRouteFromHash() {
  const hash = String(window.location.hash || '').replace(/^#\/?/, '').toLowerCase();
  if (hash === 'report') {
    currentRoute = 'report';
  } else if (hash === 'transactions') {
    currentRoute = 'transactions';
  } else if (hash === 'plan' || hash === 'plan/budgets' || hash === 'budgets') {
    currentRoute = 'plan';
    currentPlanSubTab = 'budgets';
  } else if (hash === 'goals' || hash === 'plan/goals') {
    currentRoute = 'plan';
    currentPlanSubTab = 'goals';
  } else if (hash === 'purposes' || hash === 'plan/purposes') {
    currentRoute = 'plan';
    currentPlanSubTab = 'purposes';
  } else if (hash === 'cooling') {
    currentRoute = 'guard';
    currentGuardSubTab = 'cooling';
    replaceHashSilently('#guard/cooling');
  } else if (hash === 'guard' || hash.startsWith('guard/')) {
    const sub = hash.split('/')[1] || 'cooling';
    currentRoute = 'guard';
    currentGuardSubTab = GUARD_SUB_TABS.has(sub) ? sub : 'cooling';
    if (hash === 'guard' || !GUARD_SUB_TABS.has(sub)) {
      replaceHashSilently(`#guard/${currentGuardSubTab}`);
    }
  } else if (hash === 'settings') {
    currentRoute = 'me';
    replaceHashSilently('#me');
  } else if (hash === 'me') {
    currentRoute = 'me';
  } else {
    currentRoute = 'dashboard';
  }
}

/**
 * Navigate between SPA routes and update hash.
 * @param {string} route
 * @param {string|null} subTab
 */
function navigateTo(route, subTab = null) {
  if (route === 'report') {
    currentRoute = 'report';
    shouldScrollToRadar = subTab === 'radar';
    setHashProgrammatically('#report');
  } else if (route === 'transactions') {
    currentRoute = 'transactions';
    setHashProgrammatically('#transactions');
  } else if (route === 'plan') {
    if (subTab === 'cooling') {
      return navigateTo('guard', 'cooling');
    }
    if (subTab === 'settings') {
      return navigateTo('me');
    }
    currentRoute = 'plan';
    const nextSub =
      subTab && PLAN_SUB_TABS.has(subTab)
        ? subTab
        : PLAN_SUB_TABS.has(currentPlanSubTab)
          ? currentPlanSubTab
          : 'budgets';
    currentPlanSubTab = nextSub;
    setHashProgrammatically(
      nextSub === 'goals' ? '#goals' : nextSub === 'purposes' ? '#purposes' : '#plan'
    );
  } else if (route === 'cooling') {
    return navigateTo('guard', 'cooling');
  } else if (route === 'guard') {
    currentRoute = 'guard';
    const nextGuardSub =
      subTab && GUARD_SUB_TABS.has(subTab)
        ? subTab
        : GUARD_SUB_TABS.has(currentGuardSubTab)
          ? currentGuardSubTab
          : 'cooling';
    currentGuardSubTab = nextGuardSub;
    setHashProgrammatically(`#guard/${nextGuardSub}`);
  } else if (route === 'settings' || route === 'me') {
    currentRoute = 'me';
    setHashProgrammatically('#me');
  } else {
    currentRoute = 'dashboard';
    setHashProgrammatically('#dashboard');
  }

  renderAuthenticatedShell();
}

/**
 * Trigger browser file download cleanly.
 * @param {string} filename
 * @param {string} content
 * @param {string} mimeType
 */
function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Resolve friendly display name for the active Supabase user.
 * @returns {string}
 */
function getDisplayName() {
  return (
    appState?.profile?.fullName ||
    currentUser?.user_metadata?.full_name ||
    (currentUser?.email ? String(currentUser.email).split('@')[0] : '') ||
    'Người dùng FinFlow'
  );
}

/**
 * Build state snapshot object expected by UI view modules.
 */
function buildViewState() {
  const hourlyWage =
    appState?.profile?.hourlyWage ??
    appState?.preferences?.hourlyWage ??
    PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
  return {
    ...appState,
    user: currentUser,
    profile: appState?.profile || null,
    coolingVault: Array.isArray(appState?.coolingVault) ? appState.coolingVault : [],
    hourlyWage,
    selectedMonth,
    isBalanceHidden: Boolean(appState?.preferences?.isBalanceHidden),
    planSubTab: PLAN_SUB_TABS.has(currentPlanSubTab) ? currentPlanSubTab : 'budgets',
    guardSubTab: currentGuardSubTab,
    isIdleLockEnabled: isIdleLockEnabled(),
    currentRoute,
    authMeta: {
      username: getDisplayName(),
      email: currentUser?.email || '',
    },
  };
}

/**
 * Reload all 10 Supabase tables for the authenticated user and refresh the UI.
 * @param {{ rerenderShell?: boolean }} [options={}]
 */
async function reloadUserState(options = {}) {
  if (!currentUser?.id) return null;
  const loaded = await loadAllUserData(currentUser.id);
  appState = normalizeAppState(loaded);
  if (options.rerenderShell) {
    renderAuthenticatedShell();
  } else {
    renderCurrentRouteView();
  }
  return appState;
}

/**
 * Async save handler shared for creating and editing a transaction via Supabase.
 */
async function handleSaveTransaction(payload, isEdit) {
  if (!appState || !currentUser?.id) {
    throw new Error('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.');
  }

  try {
    if (isEdit && payload?.id) {
      const updated = await updateTransaction(payload.id, payload, currentUser.id);
      const idx = appState.transactions.findIndex((t) => t.id === updated.id || t.id === payload.id);
      if (idx !== -1) {
        appState.transactions[idx] = updated;
      } else {
        appState.transactions.unshift(updated);
      }
      appState.transactions = sortTransactionsDesc(appState.transactions);
      showToast('Đã lưu thay đổi.', 'success');
    } else {
      const created = await createTransaction(payload, currentUser.id);
      appState.transactions = sortTransactionsDesc([created, ...appState.transactions]);
      showToast('Đã lưu giao dịch.', 'success');
    }

    renderCurrentRouteView();
  } catch (error) {
    const msg = formatApiError(error, 'Không thể lưu giao dịch.');
    showToast({ title: 'Lỗi lưu giao dịch', message: msg, type: 'error', duration: 5000 });
    throw new Error(msg);
  }
}

/**
 * Open the transaction form with shared confirm/delete handlers.
 * @param {object | null} editingTx
 * @param {object} [options={}]
 */
function showTransactionForm(editingTx = null, options = {}) {
  activeTxModalController = openTransactionModal(buildViewState(), editingTx, handleSaveTransaction, {
    ...options,
    confirm: confirmAction,
    onDelete: (tx) => buildViewCallbacks().onDeleteTransaction(tx),
  });
}

/**
 * Build shared callbacks passed into all authenticated UI views.
 */
function buildViewCallbacks() {
  return {
    onAddTransaction(options = {}) {
      showTransactionForm(null, options);
    },

    onOpenWallet(walletId) {
      txFilterWalletId = walletId || 'all';
      txFilterType = 'all';
      txSearchQuery = '';
      navigateTo('transactions');
    },

    async onQuickAddTransaction(parsedTx) {
      if (!parsedTx || typeof parsedTx !== 'object') return;
      if (parsedTx.monthKey && parsedTx.monthKey !== selectedMonth) {
        selectedMonth = parsedTx.monthKey;
      }
      await handleSaveTransaction(parsedTx, false);
    },

    async onSaveHourlyWage(hourlyWage) {
      if (!appState || !currentUser?.id) return;
      try {
        const updatedProfile = await updateHourlyWage(hourlyWage, currentUser.id);
        appState.profile = updatedProfile;
        appState.preferences.hourlyWage = updatedProfile.hourlyWage;
        showToast('Đã cập nhật mức thu nhập theo giờ.', 'success');
        renderCurrentRouteView();
        return updatedProfile;
      } catch (error) {
        const msg = formatApiError(error, 'Không thể cập nhật mức thu nhập theo giờ.');
        showToast({ title: 'Lỗi cập nhật lương/giờ', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onCreateCoolingItem(payload) {
      if (!payload || !appState || !currentUser?.id) return;
      if (!Array.isArray(appState.coolingVault)) {
        appState.coolingVault = [];
      }
      try {
        const created = await createCoolingVaultItem(payload, currentUser.id);
        appState.coolingVault = sortCoolingVaultDesc([created, ...appState.coolingVault]);
        showToast('Đã thêm vào kho đóng băng 48 giờ.', 'success');
        renderCurrentRouteView();
        return created;
      } catch (error) {
        const msg = formatApiError(error, 'Không thể thêm vào kho đóng băng 48 giờ.');
        showToast({ title: 'Lỗi kho đóng băng', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onUpdateCoolingItem(itemId, updates) {
      if (!itemId || !appState || !currentUser?.id) return;
      try {
        const updated = await updateCoolingVaultItem(itemId, updates, currentUser.id);
        const idx = (appState.coolingVault || []).findIndex((item) => item.id === itemId);
        if (idx !== -1) {
          appState.coolingVault[idx] = updated;
        } else {
          appState.coolingVault = sortCoolingVaultDesc([updated, ...(appState.coolingVault || [])]);
        }
        showToast('Đã cập nhật mục đóng băng.', 'success');
        renderCurrentRouteView();
        return updated;
      } catch (error) {
        const msg = formatApiError(error, 'Không thể cập nhật mục trong kho đóng băng.');
        showToast({ title: 'Lỗi kho đóng băng', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onUpdateCoolingItemStatus(itemId, nextStatus) {
      if (!itemId || !nextStatus || !appState || !currentUser?.id) return;
      try {
        const updated = await updateCoolingVaultStatus(itemId, nextStatus, currentUser.id);
        const idx = (appState.coolingVault || []).findIndex((item) => item.id === itemId);
        if (idx !== -1) {
          appState.coolingVault[idx] = updated;
        } else {
          appState.coolingVault = sortCoolingVaultDesc([updated, ...(appState.coolingVault || [])]);
        }
        if (nextStatus === COOLING_STATUSES.CANCELLED_SAVED) {
          showToast('Tuyệt vời! Đã ghi nhận khoản tiền bạn kiềm chế được.', 'success');
        } else if (nextStatus === COOLING_STATUSES.PURCHASED) {
          showToast('Đã cập nhật trạng thái đã mua.', 'info');
        } else {
          showToast('Đã cập nhật trạng thái kho đóng băng.', 'success');
        }
        renderCurrentRouteView();
        return updated;
      } catch (error) {
        const msg = formatApiError(error, 'Không thể cập nhật trạng thái kho đóng băng.');
        showToast({ title: 'Lỗi kho đóng băng', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onDeleteCoolingItem(itemId) {
      if (!itemId || !appState || !currentUser?.id) return;
      const confirmed = await confirmAction(
        'Xóa khỏi kho đóng băng?',
        'Mục này sẽ bị xóa khỏi danh sách theo dõi 48 giờ của bạn.',
        'Xóa'
      );
      if (!confirmed) return;

      try {
        await deleteCoolingVaultItem(itemId, currentUser.id);
        appState.coolingVault = (appState.coolingVault || []).filter((item) => item.id !== itemId);
        showToast('Đã xóa mục khỏi kho đóng băng.', 'info');
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi xóa mục đóng băng',
          message: formatApiError(error, 'Không thể xóa mục khỏi kho đóng băng.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    onEditTransaction(txOrId) {
      const targetId = typeof txOrId === 'string' ? txOrId : txOrId?.id;
      const found =
        (typeof txOrId === 'object' && txOrId !== null ? txOrId : null) ||
        appState.transactions.find((t) => t.id === targetId);
      if (!found) return;
      showTransactionForm(found);
    },

    async onDeleteTransaction(txOrId) {
      const targetId = typeof txOrId === 'string' ? txOrId : txOrId?.id;
      if (!targetId || !currentUser?.id) return false;
      const confirmed = await confirmAction(
        'Xóa giao dịch?',
        'Giao dịch đã xóa không thể khôi phục, trừ khi bạn có bản sao lưu.',
        'Xóa'
      );
      if (!confirmed) return false;

      try {
        await deleteTransaction(targetId, currentUser.id);
        appState.transactions = appState.transactions.filter((t) => t.id !== targetId);
        showToast('Đã xóa giao dịch.', 'info');
        renderCurrentRouteView();
        return true;
      } catch (error) {
        showToast({
          title: 'Lỗi xóa giao dịch',
          message: formatApiError(error, 'Không thể xóa giao dịch.'),
          type: 'error',
          duration: 5000,
        });
        return false;
      }
    },

    onMonthChange(nextMonth) {
      if (nextMonth) {
        selectedMonth = nextMonth;
        renderCurrentRouteView();
      }
    },

    async onToggleBalanceVisibility() {
      if (!appState || !currentUser?.id) return;
      const nextHidden = !Boolean(appState.preferences?.isBalanceHidden);
      try {
        const updatedProfile = await updateUserProfile({ hideBalances: nextHidden }, currentUser.id);
        appState.profile = updatedProfile;
        appState.preferences.hideBalances = Boolean(updatedProfile.hideBalances);
        appState.preferences.isBalanceHidden = Boolean(updatedProfile.hideBalances);
        renderPrivacyButton();
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi cập nhật cài đặt',
          message: formatApiError(error, 'Không thể cập nhật trạng thái ẩn số dư.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    onNavigate(route, subTab = null) {
      navigateTo(route, subTab);
    },

    onSubTabChange(tab) {
      if (tab === 'cooling') {
        navigateTo('guard', 'cooling');
        return;
      }
      if (tab === 'settings') {
        navigateTo('me');
        return;
      }
      if (GUARD_SUB_TABS.has(tab) && currentRoute === 'guard') {
        navigateTo('guard', tab);
        return;
      }
      navigateTo('plan', PLAN_SUB_TABS.has(tab) ? tab : 'budgets');
    },

    async onSaveBudget({ categoryId, limit, monthKey }) {
      if (!appState || !currentUser?.id) return;
      const targetMonth = monthKey || selectedMonth;
      try {
        const saved = await upsertBudget(
          {
            categoryId,
            limitAmount: Number(limit) || 0,
            monthKey: targetMonth,
          },
          currentUser.id
        );
        const idx = appState.budgets.findIndex(
          (b) =>
            b.id === saved.id ||
            (b.categoryId === saved.categoryId && b.monthKey === saved.monthKey)
        );
        if (idx !== -1) {
          appState.budgets[idx] = saved;
        } else {
          appState.budgets.push(saved);
        }
        showToast('Đã lưu hạn mức ngân sách.', 'success');
        renderCurrentRouteView();
      } catch (error) {
        const msg = formatApiError(error, 'Không thể lưu hạn mức ngân sách.');
        showToast({ title: 'Lỗi lưu ngân sách', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onDeleteBudget(categoryId, monthKey) {
      if (!appState || !currentUser?.id) return;
      const targetMonth = monthKey || selectedMonth;
      const confirmed = await confirmAction(
        'Xóa ngân sách?',
        'Bạn có chắc muốn gỡ hạn mức ngân sách cho danh mục này?',
        'Xóa'
      );
      if (!confirmed) return;

      try {
        await deleteBudget(categoryId, targetMonth, currentUser.id);
        appState.budgets = appState.budgets.filter(
          (b) => !(b.categoryId === categoryId && (!b.monthKey || b.monthKey === targetMonth))
        );
        showToast('Đã xóa ngân sách.', 'info');
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi xóa ngân sách',
          message: formatApiError(error, 'Không thể xóa ngân sách.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    async onSaveGoal(payload, isEdit) {
      if (!payload || !appState || !currentUser?.id) return;
      try {
        if (isEdit && payload.id) {
          const updated = await updateSavingGoal(payload.id, payload, currentUser.id);
          const idx = appState.goals.findIndex((g) => g.id === updated.id || g.id === payload.id);
          if (idx !== -1) {
            appState.goals[idx] = updated;
          } else {
            appState.goals.push(updated);
          }
          showToast('Đã cập nhật mục tiêu.', 'success');
        } else {
          const created = await createSavingGoal(payload, currentUser.id);
          appState.goals.push(created);
          showToast('Đã thêm mục tiêu mới.', 'success');
        }
        renderCurrentRouteView();
      } catch (error) {
        const msg = formatApiError(error, 'Không thể lưu mục tiêu tiết kiệm.');
        showToast({ title: 'Lỗi lưu mục tiêu', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onContributeGoal(goalId, amount) {
      if (!appState || !currentUser?.id) return;
      const addVal = Number(amount) || 0;
      if (addVal <= 0) return;

      try {
        const updated = await contributeSavingGoal(goalId, addVal, currentUser.id);
        const idx = appState.goals.findIndex((g) => g.id === goalId);
        if (idx !== -1) {
          appState.goals[idx] = updated;
        }
        showToast('Đã nạp tiền vào mục tiêu.', 'success');
        renderCurrentRouteView();
      } catch (error) {
        const msg = formatApiError(error, 'Không thể nạp tiền vào mục tiêu.');
        showToast({ title: 'Lỗi nạp mục tiêu', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onDeleteGoal(goalId) {
      if (!appState || !currentUser?.id) return;
      const confirmed = await confirmAction(
        'Xóa mục tiêu?',
        'Tiến độ mục tiêu tiết kiệm này sẽ bị xóa khỏi danh sách.',
        'Xóa'
      );
      if (!confirmed) return;

      try {
        await deleteSavingGoal(goalId, currentUser.id);
        appState.goals = appState.goals.filter((g) => g.id !== goalId);
        showToast('Đã xóa mục tiêu.', 'info');
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi xóa mục tiêu',
          message: formatApiError(error, 'Không thể xóa mục tiêu tiết kiệm.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    async onSavePurpose(payload, isEdit) {
      if (!payload || !appState || !currentUser?.id) return;
      if (!Array.isArray(appState.purposes)) {
        appState.purposes = [];
      }

      try {
        if (isEdit && payload.id) {
          const updated = await updatePurpose(payload.id, payload, currentUser.id);
          const idx = appState.purposes.findIndex((p) => p.id === updated.id || p.id === payload.id);
          if (idx !== -1) {
            appState.purposes[idx] = updated;
          } else {
            appState.purposes.unshift(updated);
          }
          showToast('Đã cập nhật mục đích riêng.', 'success');
        } else {
          const created = await createPurpose(payload, currentUser.id);
          appState.purposes.unshift(created);
          showToast('Đã tạo mục đích riêng mới.', 'success');
        }
        renderCurrentRouteView();
      } catch (error) {
        const msg = formatApiError(error, 'Không thể lưu mục đích riêng.');
        showToast({ title: 'Lỗi lưu mục đích riêng', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onUpdatePurposeStatus(purposeId, nextStatus) {
      if (!purposeId || !nextStatus || !Array.isArray(appState?.purposes) || !currentUser?.id) return;
      try {
        const updated = await updatePurposeStatus(purposeId, nextStatus, currentUser.id);
        const idx = appState.purposes.findIndex((p) => p && p.id === purposeId);
        if (idx !== -1) {
          appState.purposes[idx] = updated;
        }
        showToast('Đã cập nhật trạng thái mục đích.', 'success');
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi cập nhật trạng thái',
          message: formatApiError(error, 'Không thể cập nhật trạng thái mục đích.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    async onDeletePurpose(purposeId) {
      if (!purposeId || !Array.isArray(appState?.purposes) || !currentUser?.id) return;
      const target = appState.purposes.find((p) => p && p.id === purposeId);
      if (!target) return;

      const hasTx = appState.transactions.some((tx) => tx && tx.purposeId === purposeId);
      if (hasTx) {
        if (target.status === PURPOSE_STATUSES.ARCHIVED) {
          showToast('Mục đích này đã có giao dịch và đang ở trạng thái lưu trữ.', 'info');
          return;
        }
        const confirmed = await confirmAction(
          'Lưu trữ mục đích riêng?',
          'Mục đích này đã phát sinh giao dịch nên không thể xóa cứng để bảo toàn lịch sử. Bạn có muốn chuyển sang trạng thái Lưu trữ?',
          'Lưu trữ'
        );
        if (!confirmed) return;

        try {
          const archived = await updatePurposeStatus(
            purposeId,
            PURPOSE_STATUSES.ARCHIVED,
            currentUser.id
          );
          const idx = appState.purposes.findIndex((p) => p && p.id === purposeId);
          if (idx !== -1) {
            appState.purposes[idx] = archived;
          }
          showToast('Đã chuyển mục đích sang trạng thái lưu trữ.', 'info');
          renderCurrentRouteView();
        } catch (error) {
          showToast({
            title: 'Lỗi lưu trữ mục đích',
            message: formatApiError(error, 'Không thể lưu trữ mục đích riêng.'),
            type: 'error',
            duration: 5000,
          });
        }
        return;
      }

      const confirmed = await confirmAction(
        'Xóa mục đích riêng?',
        `Bạn có chắc muốn xóa mục đích "${target.name}"?`,
        'Xóa'
      );
      if (!confirmed) return;

      try {
        const result = await deletePurpose(purposeId, currentUser.id);
        if (result?.archived && result.purpose) {
          const idx = appState.purposes.findIndex((p) => p && p.id === purposeId);
          if (idx !== -1) appState.purposes[idx] = result.purpose;
          showToast('Mục đích đã có giao dịch nên được chuyển sang lưu trữ.', 'info');
        } else {
          appState.purposes = appState.purposes.filter((p) => p.id !== purposeId);
          showToast('Đã xóa mục đích riêng.', 'info');
        }
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi xóa mục đích riêng',
          message: formatApiError(error, 'Không thể xóa mục đích riêng.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    async onExportEncrypted(password) {
      try {
        const backupPayload = {
          app: 'FinFlow',
          version: 1,
          exportedAt: new Date().toISOString(),
          state: appState,
        };
        const encryptedString = await encryptJsonWithPassword(backupPayload, password);
        const stamp = new Date().toISOString().slice(0, 10);
        downloadTextFile(
          `finflow-backup-${stamp}.json`,
          encryptedString,
          'application/json;charset=utf-8'
        );
        showToast('Đã xuất bản sao lưu mã hóa.', 'success');
      } catch (error) {
        const msg = formatApiError(error, 'Không thể xuất bản sao lưu mã hóa.');
        showToast({ title: 'Lỗi xuất sao lưu', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    async onImportEncrypted(fileText, password) {
      if (!currentUser?.id) return;
      try {
        const decrypted = await decryptJsonWithPassword(fileText, password);
        const candidateState =
          decrypted?.state && typeof decrypted.state === 'object' ? decrypted.state : decrypted;
        if (!candidateState || !Array.isArray(candidateState.transactions)) {
          throw new Error('Cấu trúc dữ liệu sao lưu không hợp lệ.');
        }

        const memStorage = createMemoryStorage({
          finflow_v1_state_import: JSON.stringify(candidateState),
        });
        await migrateLocalDataToSupabase(currentUser.id, { storage: memStorage });
        await reloadUserState({ rerenderShell: true });
        showToast('Khôi phục dữ liệu thành công.', 'success');
      } catch (error) {
        const msg = formatApiError(error, 'Sai mật khẩu hoặc không thể khôi phục dữ liệu.');
        showToast({ title: 'Lỗi khôi phục dữ liệu', message: msg, type: 'error', duration: 5000 });
        throw new Error(msg);
      }
    },

    onExportCSV() {
      const catMap = new Map(appState.categories.map((c) => [c.id, c.name]));
      const walletMap = new Map(appState.wallets.map((w) => [w.id, w.name]));
      const purposeMap = new Map((appState.purposes || []).map((p) => [p.id, p]));
      const header = [
        'Ngày',
        'Loại',
        'Danh mục',
        'Mục đích riêng',
        'Danh mục con',
        'Ví',
        'Số tiền (VND)',
        'Ghi chú',
      ];
      const escapeCsvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

      const lines = [header.map(escapeCsvCell).join(',')];
      appState.transactions.forEach((tx) => {
        const catName = catMap.get(tx.categoryId) || tx.category?.name || tx.categoryId || '';
        const purpose = tx.purposeId ? purposeMap.get(tx.purposeId) : null;
        const purposeName = purpose?.name || tx.purposeId || '';
        const subCategoryName =
          purpose && tx.subCategoryId
            ? (purpose.subCategories || []).find((sc) => sc.id === tx.subCategoryId)?.name ||
              tx.subCategoryId
            : '';
        const walletName = walletMap.get(tx.walletId) || tx.wallet?.name || tx.walletId || '';
        const row = [
          tx.date || '',
          tx.type === 'income' ? 'Thu nhập' : 'Chi tiêu',
          catName,
          purposeName,
          subCategoryName,
          walletName,
          Number(tx.amount) || 0,
          tx.note || '',
        ];
        lines.push(row.map(escapeCsvCell).join(','));
      });

      const bom = '\uFEFF';
      const stamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(
        `finflow-transactions-${stamp}.csv`,
        `${bom}${lines.join('\n')}`,
        'text/csv;charset=utf-8'
      );
      showToast('Đã xuất tệp CSV giao dịch.', 'success');
    },

    async onResetData() {
      if (!currentUser?.id || !supabase) return;
      const confirmed = await confirmAction(
        'Đặt lại toàn bộ dữ liệu?',
        'Tất cả giao dịch, ngân sách, mục tiêu và mục đích riêng sẽ bị xóa vĩnh viễn. Tài khoản đăng nhập, ví và danh mục mặc định vẫn được giữ nguyên.',
        'Đặt lại ngay'
      );
      if (!confirmed) return;

      try {
        const uid = currentUser.id;
        const tablesToClear = [
          TABLES.TRANSACTION_ITEMS,
          TABLES.TRANSACTIONS,
          TABLES.BUDGETS,
          TABLES.SAVING_GOALS,
          TABLES.PURPOSE_SUB_CATEGORIES,
          TABLES.PURPOSES,
          TABLES.COOLING_VAULT,
        ];
        for (const table of tablesToClear) {
          const { error } = await supabase.from(table).delete().eq('user_id', uid);
          if (error) {
            const code = String(error.code || '').toUpperCase();
            const isMissingCoolingTable =
              table === TABLES.COOLING_VAULT &&
              (code === '42P01' ||
                code === 'PGRST205' ||
                /does not exist|could not find the table|relation/i.test(String(error.message || '')));
            if (!isMissingCoolingTable) {
              throw new Error(`Không thể xóa dữ liệu ở bảng ${table}: ${error.message}`);
            }
          }
        }

        await reloadUserState({ rerenderShell: true });
        showToast('Đã đặt lại dữ liệu tài chính về mặc định.', 'warning');
      } catch (error) {
        showToast({
          title: 'Lỗi đặt lại dữ liệu',
          message: formatApiError(error, 'Không thể đặt lại dữ liệu.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    async onReloadState() {
      try {
        await reloadUserState({ rerenderShell: true });
      } catch (error) {
        showToast({
          title: 'Lỗi tải lại dữ liệu',
          message: formatApiError(error, 'Không thể làm mới dữ liệu.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    onToggleIdleLock() {
      setIdleLockEnabled(!isIdleLockEnabled());
      renderCurrentRouteView();
    },

    async onLogout() {
      const confirmed = await confirmAction(
        'Đăng xuất?',
        'Bạn sẽ cần nhập lại mật khẩu để vào ứng dụng.',
        'Đăng xuất'
      );
      if (confirmed) await performLogout();
    },
  };
}

/**
 * Format currency in VND (respecting privacy mask).
 * @param {number} amount
 * @param {boolean} [isHidden=false]
 * @returns {string}
 */
function formatVnd(amount, isHidden = false) {
  return isHidden ? '••••••' : formatCurrencyVND(Math.round(Number(amount) || 0));
}

/**
 * Format a short decimal with Vietnamese separators (VD: 1,5).
 * @param {number} value
 * @returns {string}
 */
function formatDecimal(value) {
  return (Number(value) || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 });
}

/**
 * Render dedicated Transactions route with month filter, search and tappable rows.
 */
function renderTransactionsRouteView(viewRoot, viewState, callbacks) {
  const isHidden = Boolean(viewState.isBalanceHidden);
  const month = viewState.selectedMonth || getCurrentMonthKey(new Date());
  const wallets = viewState.wallets || [];
  const categoryMap = new Map((viewState.categories || []).map((c) => [c.id, c]));
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const purposeMap = new Map((viewState.purposes || []).map((p) => [p.id, p]));
  if (txFilterWalletId !== 'all' && !walletMap.has(txFilterWalletId)) txFilterWalletId = 'all';

  const monthTxs = (viewState.transactions || []).filter((tx) =>
    String(tx?.date || tx?.txDate || '').startsWith(month)
  );

  const typeFilters = [
    { id: 'all', label: 'Tất cả' },
    { id: 'expense', label: 'Chi' },
    { id: 'income', label: 'Thu' },
  ];

  viewRoot.innerHTML = `
    <div class="space-y-4">
      ${renderMonthSwitcherHtml(month)}

      <section id="tx-summary" class="grid grid-cols-2 divide-x divide-slate-100 bg-white border border-slate-200/80 rounded-[6px] shadow-card"></section>

      <section class="space-y-2">
        <div class="relative">
          <i data-lucide="search" class="w-5 h-5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="search"
            id="tx-search-input"
            value="${escapeHtml(txSearchQuery)}"
            placeholder="Tìm ghi chú, danh mục, số tiền"
            aria-label="Tìm giao dịch"
            class="w-full min-h-[44px] h-11 pl-10 pr-3 rounded-[6px] border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
          />
        </div>
        <div class="flex items-center gap-2">
          <div class="flex-1 min-w-0 grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-[6px]" role="group" aria-label="Lọc theo loại">
            ${typeFilters
              .map(
                (f) => `<button type="button" data-tx-filter="${f.id}" class="min-h-[44px] rounded-[6px] text-[15px] font-semibold whitespace-nowrap transition"></button>`
              )
              .join('')}
          </div>
          ${
            wallets.length > 1
              ? `<select id="tx-wallet-filter" aria-label="Lọc theo ví" class="w-[40%] min-w-0 h-[52px] px-2.5 rounded-[6px] border border-slate-200 bg-white text-base font-medium text-slate-700 truncate focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600">
                  <option value="all">Mọi ví</option>
                  ${wallets
                    .map(
                      (w) =>
                        `<option value="${escapeHtml(w.id)}" ${w.id === txFilterWalletId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`
                    )
                    .join('')}
                </select>`
              : ''
          }
        </div>
      </section>

      <div id="tx-list-root" class="space-y-4" aria-live="polite"></div>
    </div>
  `;

  const listRoot = viewRoot.querySelector('#tx-list-root');
  const summaryRoot = viewRoot.querySelector('#tx-summary');
  const searchInput = viewRoot.querySelector('#tx-search-input');
  const walletSelect = viewRoot.querySelector('#tx-wallet-filter');

  // Chỉ vẽ lại danh sách, giữ nguyên ô tìm kiếm để bộ gõ tiếng Việt không bị ngắt.
  const renderList = () => {
    viewRoot.querySelectorAll('[data-tx-filter]').forEach((btn) => {
      const id = btn.getAttribute('data-tx-filter');
      const active = id === txFilterType;
      btn.textContent = typeFilters.find((f) => f.id === id)?.label || '';
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      ['bg-white', 'text-emerald-700', 'shadow-sm'].forEach((cls) => btn.classList.toggle(cls, active));
      btn.classList.toggle('text-slate-600', !active);
    });

    const walletTxs = monthTxs.filter(
      (tx) => txFilterWalletId === 'all' || (tx.walletId ?? tx.wallet?.id) === txFilterWalletId
    );
    const sumOf = (type) =>
      walletTxs.reduce((sum, tx) => (tx.type === type ? sum + (Number(tx.amount) || 0) : sum), 0);
    const income = sumOf('income');
    const expense = sumOf('expense');
    const net = income - expense;
    const cell = (label, value, tone) => `
      <div class="px-3 py-3 min-w-0">
        <p class="text-[13px] text-slate-600">${label}</p>
        <p class="mt-0.5 text-[clamp(0.95rem,4.4vw,1.125rem)] font-bold tabular-nums whitespace-nowrap ${tone}">${escapeHtml(formatVnd(value, isHidden))}</p>
      </div>`;
    summaryRoot.innerHTML = `
      ${cell('Thu', income, 'text-emerald-700')}
      ${cell('Chi', expense, 'text-slate-900')}
      <p class="col-span-2 !border-l-0 border-t border-slate-100 px-3 py-2.5 text-[13px] text-slate-600">
        ${net >= 0 ? 'Còn lại' : 'Chi vượt thu'} <b class="font-bold tabular-nums ${net >= 0 ? 'text-slate-900' : 'text-rose-600'}">${escapeHtml(formatVnd(Math.abs(net), isHidden))}</b>
      </p>`;

    const query = normalizeSearchText(txSearchQuery.trim());
    const digits = txSearchQuery.replace(/[^\d]/g, '');
    const filtered = walletTxs.filter((tx) => {
      if (txFilterType !== 'all' && tx.type !== txFilterType) return false;
      if (!query) return true;
      const haystack = normalizeSearchText(
        [
          tx.note,
          resolveCategory(tx.categoryId ?? tx.category, categoryMap, tx.type).name,
          resolveWallet(tx.walletId ?? tx.wallet, walletMap).name,
          purposeMap.get(tx.purposeId)?.name,
        ]
          .filter(Boolean)
          .join(' ')
      );
      return haystack.includes(query) || (digits.length >= 2 && String(tx.amount ?? '').includes(digits));
    });

    const hasFilter = Boolean(query) || txFilterType !== 'all' || txFilterWalletId !== 'all';
    listRoot.innerHTML = filtered.length
      ? renderTransactionGroupsHtml(filtered, { categoryMap, walletMap, purposeMap, isHidden })
      : `<div class="bg-white border border-dashed border-slate-300 rounded-[6px] p-6 text-center space-y-3">
          <div class="space-y-1">
            <p class="text-base font-bold text-slate-800">${hasFilter ? 'Không tìm thấy giao dịch' : 'Tháng này chưa có giao dịch'}</p>
            <p class="text-[15px] text-slate-600">${hasFilter ? 'Thử từ khóa khác hoặc bỏ bộ lọc.' : 'Bấm nút bên dưới để ghi khoản đầu tiên.'}</p>
          </div>
          <button
            type="button"
            data-tx-empty="${hasFilter ? 'reset' : 'add'}"
            class="min-h-[44px] h-11 px-4 rounded-[6px] text-[15px] font-semibold active:scale-95 transition ${
              hasFilter ? 'bg-slate-100 text-slate-800' : 'bg-emerald-700 text-white'
            }"
          >${hasFilter ? 'Bỏ bộ lọc' : 'Thêm giao dịch'}</button>
        </div>`;
    window.lucide?.createIcons();
  };

  bindMonthSwitcher(viewRoot, month, callbacks.onMonthChange);
  viewRoot.querySelectorAll('[data-tx-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      txFilterType = btn.getAttribute('data-tx-filter') || 'all';
      renderList();
    });
  });
  walletSelect?.addEventListener('change', () => {
    txFilterWalletId = walletSelect.value || 'all';
    renderList();
  });
  searchInput?.addEventListener('input', () => {
    txSearchQuery = searchInput.value || '';
    renderList();
  });
  listRoot.addEventListener('click', (event) => {
    const row = event.target.closest('[data-tx-open]');
    if (row) {
      callbacks.onEditTransaction(row.getAttribute('data-tx-open'));
      return;
    }
    const emptyBtn = event.target.closest('[data-tx-empty]');
    if (!emptyBtn) return;
    if (emptyBtn.getAttribute('data-tx-empty') === 'add') {
      callbacks.onAddTransaction();
      return;
    }
    txFilterType = 'all';
    txFilterWalletId = 'all';
    txSearchQuery = '';
    if (searchInput) searchInput.value = '';
    if (walletSelect) walletSelect.value = 'all';
    renderList();
  });

  renderList();
}

/**
 * Render Plan route strictly with 3 sub-tabs: budgets | goals | purposes.
 */
function renderPlanRouteView(viewRoot, viewState, callbacks) {
  const safeSubTab = PLAN_SUB_TABS.has(currentPlanSubTab) ? currentPlanSubTab : 'budgets';
  currentPlanSubTab = safeSubTab;
  renderPlanAndSettingsView(viewRoot, { ...viewState, planSubTab: safeSubTab }, callbacks);
}

/**
 * Render Guard (Kiểm soát) route with 3 sub-tabs: cooling | radar | price.
 */
function renderGuardRouteView(viewRoot, viewState, callbacks) {
  const sub = GUARD_SUB_TABS.has(currentGuardSubTab) ? currentGuardSubTab : 'cooling';
  currentGuardSubTab = sub;
  const guardTabs = [
    { id: 'cooling', label: 'Đóng băng' },
    { id: 'radar', label: 'Cảnh báo' },
    { id: 'price', label: 'Giờ công' },
  ];

  viewRoot.innerHTML = `
    <div class="space-y-4">
      <div class="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-[6px]" role="tablist" aria-label="Công cụ kiểm soát">
        ${guardTabs
          .map(
            (tab) => `
            <button
              type="button"
              role="tab"
              aria-selected="${sub === tab.id ? 'true' : 'false'}"
              data-guard-tab="${tab.id}"
              class="min-h-[44px] px-1 rounded-[6px] text-[15px] font-semibold whitespace-nowrap transition active:scale-95 ${
                sub === tab.id ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }"
            >${tab.label}</button>`
          )
          .join('')}
      </div>
      <div id="guard-subview-root"></div>
    </div>
  `;

  viewRoot.querySelectorAll('[data-guard-tab]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo('guard', btn.getAttribute('data-guard-tab')));
  });

  const subRoot = viewRoot.querySelector('#guard-subview-root');
  if (sub === 'cooling') {
    renderPlanAndSettingsView(subRoot, { ...viewState, planSubTab: 'cooling' }, callbacks);
  } else if (sub === 'radar') {
    renderGuardRadarView(subRoot, viewState, callbacks);
  } else {
    renderGuardPriceView(subRoot, viewState, callbacks);
  }
}

/**
 * Guard > Cảnh báo: spending pressure of the selected month.
 */
function renderGuardRadarView(subRoot, viewState, callbacks) {
  const isHidden = Boolean(viewState.isBalanceHidden);
  const hourlyWage = Number(viewState.hourlyWage) || PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
  const month = viewState.selectedMonth || getCurrentMonthKey(new Date());
  const categoryMap = new Map((viewState.categories || []).map((c) => [c.id, c]));
  const walletMap = new Map((viewState.wallets || []).map((w) => [w.id, w]));
  const purposeMap = new Map((viewState.purposes || []).map((p) => [p.id, p]));

  const expenses = (viewState.transactions || []).filter(
    (tx) => tx?.type === 'expense' && String(tx?.date || tx?.txDate || '').startsWith(month)
  );
  const totalExpense = expenses.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
  const savedItems = (viewState.coolingVault || []).filter(
    (item) => item?.status === COOLING_STATUSES.CANCELLED_SAVED
  );
  const savedAmount = savedItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

  const spentByCat = new Map();
  expenses.forEach((tx) => {
    spentByCat.set(tx.categoryId, (spentByCat.get(tx.categoryId) || 0) + (Number(tx.amount) || 0));
  });
  const monthBudgets = (viewState.budgets || []).filter((b) => !b.monthKey || b.monthKey === month);
  const budgetAlerts = monthBudgets
    .map((b) => {
      const limit = Number(b.limitAmount ?? b.limit) || 0;
      const spent = spentByCat.get(b.categoryId) || 0;
      return {
        name: resolveCategory(b.categoryId, categoryMap, 'expense').name,
        limit,
        spent,
        ratio: limit > 0 ? spent / limit : 0,
      };
    })
    .filter((item) => item.ratio >= 0.8)
    .sort((a, b) => b.ratio - a.ratio);
  const topExpenses = [...expenses]
    .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .slice(0, 5);

  const alertsHtml = budgetAlerts
    .map((a) => {
      const over = a.ratio >= 1;
      return `
        <div class="p-3.5 rounded-[6px] border ${over ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'} flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[15px] font-semibold text-slate-900 truncate">${escapeHtml(a.name)}</p>
            <p class="text-[13px] text-slate-600 tabular-nums">${escapeHtml(formatVnd(a.spent, isHidden))} / ${escapeHtml(formatVnd(a.limit, isHidden))}</p>
          </div>
          <span class="shrink-0 text-lg font-bold tabular-nums ${over ? 'text-rose-700' : 'text-amber-800'}">${Math.round(a.ratio * 100)}%</span>
        </div>`;
    })
    .join('');

  subRoot.innerHTML = `
    <div class="space-y-4">
      ${renderMonthSwitcherHtml(month)}

      <section class="bg-white border border-slate-200/80 rounded-[6px] shadow-card divide-y divide-slate-100">
        <div class="p-4">
          <p class="text-[13px] text-slate-600">Tổng chi trong tháng</p>
          <p class="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">${escapeHtml(formatVnd(totalExpense, isHidden))}</p>
          <p class="mt-1 text-[13px] text-slate-600">${expenses.length} khoản chi${isHidden ? '' : `, tương đương ${formatDecimal(totalExpense / hourlyWage)} giờ làm việc`}</p>
        </div>
        <div class="px-4 py-3 flex items-center justify-between gap-3 text-[15px]">
          <span class="min-w-0 text-slate-700">Đã kiềm chế ${savedItems.length} lần</span>
          <b class="shrink-0 font-bold text-emerald-700 tabular-nums">${escapeHtml(formatVnd(savedAmount, isHidden))}</b>
        </div>
      </section>

      <section class="space-y-2">
        <h2 class="text-base font-bold text-slate-900">Ngân sách sắp hết</h2>
        ${
          alertsHtml ||
          (monthBudgets.length
            ? '<p class="text-[15px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-[6px] p-3.5">Chưa danh mục nào dùng quá 80% ngân sách.</p>'
            : `<button type="button" data-radar-budget class="w-full min-h-[44px] text-left text-[15px] text-slate-700 bg-white border border-dashed border-slate-300 rounded-[6px] p-3.5">Tháng này chưa có ngân sách. <b class="font-semibold text-emerald-700">Đặt ngân sách</b></button>`)
        }
      </section>

      <section class="space-y-2">
        <h2 class="text-base font-bold text-slate-900">Khoản chi lớn nhất</h2>
        ${
          topExpenses.length
            ? renderRecentTransactionsHtml(topExpenses, { categoryMap, walletMap, purposeMap, isHidden })
            : '<p class="text-[15px] text-slate-600 bg-white border border-dashed border-slate-300 rounded-[6px] p-3.5">Tháng này chưa có khoản chi nào.</p>'
        }
      </section>
    </div>
  `;

  bindMonthSwitcher(subRoot, month, callbacks.onMonthChange);
  subRoot.querySelector('[data-radar-budget]')?.addEventListener('click', () => navigateTo('plan', 'budgets'));
  subRoot.querySelectorAll('[data-tx-open]').forEach((row) => {
    row.addEventListener('click', () => callbacks.onEditTransaction(row.getAttribute('data-tx-open')));
  });
}

/**
 * Advice for a price converted to working hours.
 * @param {number} amount
 * @param {number} hours
 */
function getPriceAdvice(amount, hours) {
  if (amount <= 0) {
    return { cls: 'bg-slate-50 border-slate-200 text-slate-600', text: 'Nhập giá món đồ để xem bạn phải làm bao lâu mới mua được.' };
  }
  if (hours < 2) {
    return { cls: 'bg-emerald-50 border-emerald-200 text-emerald-800', text: 'Dưới 2 giờ công. Nếu cần và còn ngân sách thì cứ mua.' };
  }
  if (hours < 8) {
    return { cls: 'bg-amber-50 border-amber-200 text-amber-800', text: 'Từ 2 đến 8 giờ công. Xem lại ngân sách trước khi mua.' };
  }
  return { cls: 'bg-rose-50 border-rose-200 text-rose-800', text: 'Hơn một ngày công. Nên đóng băng 48 giờ rồi hãy quyết định.' };
}

/**
 * Guard > Giờ công: convert a price into working hours.
 */
function renderGuardPriceView(subRoot, viewState, callbacks) {
  const hourlyWage = Number(viewState.hourlyWage) || PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
  const inputCls =
    'w-full min-w-0 min-h-[44px] h-12 px-3.5 rounded-[6px] border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600';
  const presets = [
    { label: '200k', value: 200000 },
    { label: '500k', value: 500000 },
    { label: '1tr', value: 1000000 },
    { label: '5tr', value: 5000000 },
  ];
  const formatInput = (value) => (value > 0 ? formatCurrencyVND(value, false).trim() : '');

  subRoot.innerHTML = `
    <div class="space-y-4">
      <section class="bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-card space-y-3">
        <h2 class="text-base font-bold text-slate-900">Món này đáng mấy giờ làm?</h2>
        <input type="text" id="price-calc-label" maxlength="100" value="${escapeHtml(priceCalcLabel)}" placeholder="Tên món (không bắt buộc)" aria-label="Tên món đồ" class="${inputCls}" />
        <div class="relative">
          <input type="text" inputmode="numeric" autocomplete="off" id="price-calc-amount" value="${escapeHtml(formatInput(parseRawCurrencyInput(priceCalcAmount)))}" placeholder="Giá tiền" aria-label="Giá tiền" class="${inputCls} pr-10 font-bold tabular-nums" />
          <span class="absolute right-3.5 top-1/2 -translate-y-1/2 text-base text-slate-500 pointer-events-none">₫</span>
        </div>
        <div class="grid grid-cols-4 gap-2">
          ${presets
            .map(
              (preset) =>
                `<button type="button" data-price-preset="${preset.value}" class="min-h-[44px] rounded-[6px] bg-slate-100 text-[15px] font-semibold text-slate-700 active:scale-95 transition">${preset.label}</button>`
            )
            .join('')}
        </div>

        <div class="grid grid-cols-3 divide-x divide-slate-200 rounded-[6px] bg-slate-50 border border-slate-200/80 text-center">
          <div class="px-1 py-3"><p id="price-out-hours" class="text-lg font-bold text-slate-900 tabular-nums"></p><p class="text-[13px] text-slate-600">giờ làm</p></div>
          <div class="px-1 py-3"><p id="price-out-days" class="text-lg font-bold text-slate-900 tabular-nums"></p><p class="text-[13px] text-slate-600">ngày công</p></div>
          <div class="px-1 py-3"><p id="price-out-pct" class="text-lg font-bold text-slate-900 tabular-nums"></p><p class="text-[13px] text-slate-600">tháng lương</p></div>
        </div>
        <p id="price-out-advice"></p>

        <div class="grid grid-cols-2 gap-2">
          <button type="button" id="price-add-tx" class="min-h-[44px] h-12 rounded-[6px] bg-slate-100 text-slate-800 text-[15px] font-semibold active:scale-95 transition">Ghi khoản chi</button>
          <button type="button" id="price-go-cooling" class="min-h-[44px] h-12 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 text-white text-[15px] font-semibold active:scale-95 transition">Đóng băng 48h</button>
        </div>
      </section>

      <form id="guard-wage-form" class="bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-card space-y-3">
        <div>
          <label for="guard-wage-input" class="block text-base font-bold text-slate-900">Thu nhập mỗi giờ</label>
          <p class="text-[13px] text-slate-600">Dùng để đổi giá tiền ra giờ làm việc.</p>
        </div>
        <div class="flex gap-2">
          <div class="relative flex-1 min-w-0">
            <input type="text" inputmode="numeric" autocomplete="off" id="guard-wage-input" value="${escapeHtml(formatInput(hourlyWage))}" class="${inputCls} pr-14 font-bold tabular-nums" />
            <span class="absolute right-3.5 top-1/2 -translate-y-1/2 text-[13px] text-slate-500 pointer-events-none">₫/giờ</span>
          </div>
          <button type="submit" class="shrink-0 min-h-[44px] h-12 px-5 rounded-[6px] bg-slate-100 text-slate-800 text-[15px] font-semibold active:scale-95 transition">Lưu</button>
        </div>
      </form>
    </div>
  `;

  const amountInput = subRoot.querySelector('#price-calc-amount');
  const wageInput = subRoot.querySelector('#guard-wage-input');

  const updatePriceOutputs = () => {
    const amount = parseRawCurrencyInput(priceCalcAmount);
    const hours = amount / hourlyWage;
    const advice = getPriceAdvice(amount, hours);
    subRoot.querySelector('#price-out-hours').textContent = formatDecimal(hours);
    subRoot.querySelector('#price-out-days').textContent = formatDecimal(hours / 8);
    subRoot.querySelector('#price-out-pct').textContent = `${formatDecimal((hours / 160) * 100)}%`;
    const adviceEl = subRoot.querySelector('#price-out-advice');
    adviceEl.className = `rounded-[6px] border p-3 text-[15px] leading-relaxed ${advice.cls}`;
    adviceEl.textContent = advice.text;
  };
  updatePriceOutputs();

  amountInput?.addEventListener('input', () => {
    priceCalcAmount = String(parseRawCurrencyInput(amountInput.value) || '');
    amountInput.value = formatInput(Number(priceCalcAmount));
    updatePriceOutputs();
  });
  wageInput?.addEventListener('input', () => {
    wageInput.value = formatInput(parseRawCurrencyInput(wageInput.value));
  });
  subRoot.querySelector('#price-calc-label')?.addEventListener('input', (e) => {
    priceCalcLabel = e.target.value || '';
  });
  subRoot.querySelectorAll('[data-price-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      priceCalcAmount = btn.getAttribute('data-price-preset') || '';
      amountInput.value = formatInput(Number(priceCalcAmount));
      updatePriceOutputs();
    });
  });
  subRoot.querySelector('#guard-wage-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = parseRawCurrencyInput(wageInput?.value || '');
    if (value <= 0) {
      showToast('Nhập thu nhập mỗi giờ lớn hơn 0.', 'warning');
      return;
    }
    try {
      await callbacks.onSaveHourlyWage(value);
    } catch {
      // onSaveHourlyWage đã báo lỗi bằng toast.
    }
  });

  // Mang theo tên và giá đã nhập để không phải gõ lại.
  subRoot.querySelector('#price-go-cooling')?.addEventListener('click', () => {
    navigateTo('guard', 'cooling');
    const fill = (id, value) => {
      const input = document.getElementById(id);
      if (!input || !value) return;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill('cooling-name-input', priceCalcLabel);
    fill('cooling-amount-input', formatInput(parseRawCurrencyInput(priceCalcAmount)));
  });
  subRoot.querySelector('#price-add-tx')?.addEventListener('click', () => {
    callbacks.onAddTransaction({
      defaultAmount: parseRawCurrencyInput(priceCalcAmount),
      defaultNote: priceCalcLabel,
    });
  });
}

/**
 * Render Me (Tôi) route: account, preferences and backups.
 */
function renderMeRouteView(viewRoot, viewState, callbacks) {
  renderPlanAndSettingsView(viewRoot, { ...viewState, planSubTab: 'settings' }, callbacks);
}

/**
 * Render Report as its own screen; `#report/radar` jumps to recurring charges.
 */
function renderReportRouteView(viewRoot, viewState, callbacks) {
  renderReportView(viewRoot, viewState, callbacks);
  if (shouldScrollToRadar) {
    shouldScrollToRadar = false;
    window.requestAnimationFrame(() => {
      document.getElementById('report-leakage-radar')?.scrollIntoView({ block: 'start' });
    });
  }
}

/**
 * Render only the active SPA route inside #finflow-view-root.
 */
function renderCurrentRouteView() {
  const viewRoot = document.getElementById('finflow-view-root');
  if (!viewRoot || !appState) return;

  const viewState = buildViewState();
  const callbacks = buildViewCallbacks();

  if (currentRoute === 'transactions') {
    renderTransactionsRouteView(viewRoot, viewState, callbacks);
  } else if (currentRoute === 'plan') {
    renderPlanRouteView(viewRoot, viewState, callbacks);
  } else if (currentRoute === 'guard') {
    renderGuardRouteView(viewRoot, viewState, callbacks);
  } else if (currentRoute === 'report') {
    renderReportRouteView(viewRoot, viewState, callbacks);
  } else if (currentRoute === 'me') {
    renderMeRouteView(viewRoot, viewState, callbacks);
  } else {
    renderDashboardView(viewRoot, viewState, callbacks);
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const todayCount = (appState.transactions || []).filter((tx) => String(tx.date || '').slice(0, 10) === todayKey).length;
    setGlance('finflow', todayCount > 0 ? `${todayCount} giao dịch hôm nay` : 'Hôm nay chưa ghi gì');
  }

  window.lucide?.createIcons();
}

/**
 * Keep the header eye button in sync with the privacy preference.
 */
function renderPrivacyButton() {
  const btn = document.querySelector('#app-container-finflow [data-action="toggle-privacy"]');
  if (!btn) return;
  const isHidden = Boolean(appState?.preferences?.isBalanceHidden);
  btn.setAttribute('aria-label', isHidden ? 'Hiện số tiền' : 'Ẩn số tiền');
  btn.innerHTML = `<i data-lucide="${isHidden ? 'eye-off' : 'eye'}" class="w-5 h-5"></i>`;
  window.lucide?.createIcons();
}

/**
 * Render the authenticated responsive SPA shell (desktop sidebar, header, main view root, mobile bottom nav).
 */
function renderAuthenticatedShell() {
  if (!currentUser || !appState) return;
  const mount = resolveFinFlowContainer();
  const displayName = getDisplayName();

  const navItems = [
    { id: 'dashboard', icon: 'layout-dashboard', label: 'Tổng quan' },
    { id: 'transactions', icon: 'arrow-left-right', label: 'Giao dịch' },
    { id: 'plan', icon: 'target', label: 'Kế hoạch' },
    { id: 'guard', icon: 'shield-check', label: 'Kiểm soát' },
  ];
  // Màn con: không nằm trên thanh dưới nên cần nút quay lại.
  const childTitles = { report: 'Báo cáo', me: 'Tôi' };
  const childTitle = childTitles[currentRoute];
  const title = childTitle || navItems.find((item) => item.id === currentRoute)?.label || 'Tổng quan';

  const renderNavButton = (item) => {
    const active = currentRoute === item.id || (item.id === 'dashboard' && currentRoute === 'report');
    return `
      <button
        type="button"
        data-nav-route="${item.id}"
        ${active ? 'aria-current="page"' : ''}
        class="min-w-0 min-h-[52px] rounded-[6px] flex flex-col items-center justify-center gap-1 text-[12px] leading-none whitespace-nowrap active:scale-95 transition ${
          active ? 'text-emerald-700 font-bold' : 'text-slate-500 font-medium'
        }"
      >
        <i data-lucide="${item.icon}" class="w-[22px] h-[22px] shrink-0"></i>
        <span>${item.label}</span>
      </button>`;
  };

  const isCurrentlyHidden = mount.classList.contains('hidden');
  mount.className = `${isCurrentlyHidden ? 'hidden ' : ''}app-container flex flex-col h-[100dvh] w-full max-w-md mx-auto overflow-hidden relative bg-slate-100 text-slate-900 md:border-x md:border-slate-200/80 md:shadow-sm`;

  mount.innerHTML = `
    <!-- Top Header (Tier 1) -->
    <header class="shrink-0 z-30 w-full pt-[env(safe-area-inset-top)] bg-white border-b border-slate-200/80">
      <div class="w-full pl-2 pr-3 h-14 flex items-center gap-1">
        ${
          childTitle
            ? `<button type="button" data-nav-route="dashboard" aria-label="Quay lại Tổng quan" class="w-11 h-11 rounded-[6px] text-slate-700 hover:bg-slate-100 active:scale-95 inline-flex items-center justify-center shrink-0 transition">
                <i data-lucide="arrow-left" class="w-5 h-5"></i>
              </button>`
            : renderOsSwitcherButton('light')
        }
        <div class="min-w-0 flex-1 px-1.5">
          <h1 class="text-lg font-bold text-slate-900 truncate leading-tight">${escapeHtml(title)}</h1>
          ${
            currentRoute === 'dashboard'
              ? `<p class="text-[13px] text-slate-500 truncate leading-tight">Xin chào, ${escapeHtml(displayName)}</p>`
              : ''
          }
        </div>
        <button
          type="button"
          data-action="toggle-privacy"
          class="w-11 h-11 rounded-[6px] text-slate-600 hover:bg-slate-100 active:scale-95 inline-flex items-center justify-center shrink-0 transition"
        ></button>
        ${
          currentRoute === 'me'
            ? ''
            : `<button type="button" data-nav-route="me" aria-label="Tài khoản và cài đặt" class="w-11 h-11 inline-flex items-center justify-center shrink-0 active:scale-95 transition">
                <span class="w-9 h-9 rounded-full bg-emerald-700 text-white text-[15px] font-bold inline-flex items-center justify-center">${escapeHtml(displayName.slice(0, 1).toUpperCase())}</span>
              </button>`
        }
      </div>
    </header>

    <!-- Main View Root (Tier 2) -->
    <main id="finflow-view-root" class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden px-4 pt-4 pb-6"></main>

    <!-- Bottom Navigation with center "+" (Tier 3) -->
    <nav id="mobile-bottom-nav" aria-label="Điều hướng chính" class="shrink-0 z-30 w-full bg-white border-t border-slate-200/90 pb-[env(safe-area-inset-bottom)]">
      <div class="w-full px-1 py-1 grid grid-cols-5 items-center">
        ${navItems.slice(0, 2).map(renderNavButton).join('')}
        <button
          type="button"
          id="fab-add-transaction"
          data-action="open-add-transaction"
          aria-label="Thêm giao dịch"
          class="mx-auto w-14 h-12 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 text-white shadow-md inline-flex items-center justify-center active:scale-95 transition"
        >
          <i data-lucide="plus" class="w-6 h-6"></i>
        </button>
        ${navItems.slice(2).map(renderNavButton).join('')}
      </div>
    </nav>
  `;

  mount.querySelectorAll('[data-nav-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const route = btn.getAttribute('data-nav-route');
      if (route) navigateTo(route);
    });
  });

  mount.querySelector('[data-action="open-add-transaction"]')?.addEventListener('click', () => {
    showTransactionForm();
  });

  mount.querySelector('[data-action="toggle-privacy"]')?.addEventListener('click', () => {
    buildViewCallbacks().onToggleBalanceVisibility();
  });

  renderPrivacyButton();
  renderCurrentRouteView();
}

/**
 * Create a new personal review item in Supabase & update appState.
 * @param {object} payload
 * @returns {Promise<object>}
 */
async function handleCreatePersonalReview(payload) {
  if (!payload || !appState || !currentUser?.id) {
    throw new Error('Phiên đăng nhập chưa sẵn sàng để lưu đánh giá.');
  }
  if (!Array.isArray(appState.personalReviews)) {
    appState.personalReviews = [];
  }
  try {
    const created = await createPersonalReview(payload, currentUser.id);
    appState.personalReviews = sortReviewsDesc([created, ...appState.personalReviews]);
    return created;
  } catch (error) {
    const msg = formatApiError(error, 'Không thể lưu đánh giá mới.');
    showToast({ title: 'Lỗi Sổ Đánh Giá', message: msg, type: 'error', duration: 5000 });
    throw new Error(msg);
  }
}

/**
 * Update an existing personal review item in Supabase & update appState.
 * @param {string} reviewId
 * @param {object} updates
 * @returns {Promise<object>}
 */
async function handleUpdatePersonalReview(reviewId, updates) {
  if (!reviewId || !appState || !currentUser?.id) {
    throw new Error('Không tìm thấy đánh giá cần cập nhật.');
  }
  try {
    const updated = await updatePersonalReview(reviewId, updates, currentUser.id);
    const list = Array.isArray(appState.personalReviews) ? appState.personalReviews : [];
    const idx = list.findIndex((item) => item.id === reviewId);
    if (idx !== -1) {
      const nextList = [...list];
      nextList[idx] = updated;
      appState.personalReviews = sortReviewsDesc(nextList);
    } else {
      appState.personalReviews = sortReviewsDesc([updated, ...list]);
    }
    showToast('Đã cập nhật đánh giá.', 'success');
    return updated;
  } catch (error) {
    const msg = formatApiError(error, 'Không thể cập nhật đánh giá.');
    showToast({ title: 'Lỗi Sổ Đánh Giá', message: msg, type: 'error', duration: 5000 });
    throw new Error(msg);
  }
}

/**
 * Increment uses_count for a Chân ái review item in Supabase & update appState.
 * @param {string} reviewId
 * @returns {Promise<object>}
 */
async function handleIncrementPersonalReviewUses(reviewId) {
  if (!reviewId || !appState || !currentUser?.id) {
    throw new Error('Không tìm thấy đánh giá để tăng lượt dùng.');
  }
  const list = Array.isArray(appState.personalReviews) ? appState.personalReviews : [];
  const current = list.find((item) => item.id === reviewId);
  const nextUses = current ? Math.max(1, Number(current.usesCount || 1)) + 1 : null;

  try {
    const updated = await incrementPersonalReviewUses(reviewId, nextUses, currentUser.id);
    const idx = list.findIndex((item) => item.id === reviewId);
    if (idx !== -1) {
      const nextList = [...list];
      nextList[idx] = updated;
      appState.personalReviews = sortReviewsDesc(nextList);
    } else {
      appState.personalReviews = sortReviewsDesc([updated, ...list]);
    }
    return updated;
  } catch (error) {
    const msg = formatApiError(error, 'Không thể tăng số lần dùng.');
    showToast({ title: 'Lỗi Sổ Đánh Giá', message: msg, type: 'error', duration: 5000 });
    throw new Error(msg);
  }
}

/**
 * Confirm & delete a personal review item from Supabase and appState.
 * @param {string} reviewId
 * @returns {Promise<boolean>}
 */
async function handleDeletePersonalReview(reviewId) {
  if (!reviewId || !appState || !currentUser?.id) return false;
  const confirmed = await confirmAction(
    'Xóa đánh giá này?',
    'Mục đánh giá sẽ bị xóa khỏi Sổ Đánh Giá của bạn.',
    'Xóa'
  );
  if (!confirmed) return false;

  try {
    await deletePersonalReview(reviewId, currentUser.id);
    appState.personalReviews = (appState.personalReviews || []).filter(
      (item) => item.id !== reviewId
    );
    showToast('Đã xóa mục khỏi Sổ Đánh Giá.', 'info');
    return true;
  } catch (error) {
    showToast({
      title: 'Lỗi xóa đánh giá',
      message: formatApiError(error, 'Không thể xóa mục đánh giá.'),
      type: 'error',
      duration: 5000,
    });
    return false;
  }
}

/**
 * Merge a transaction synced from Lịch & Bảo Trì into FinFlow's in-memory `appState`.
 * @param {object} createdTx
 */
function handleCalendarTransactionSynced(createdTx) {
  if (!createdTx || !appState) return;
  const existing = Array.isArray(appState.transactions) ? appState.transactions : [];
  const filtered = existing.filter((t) => t.id !== createdTx.id);
  appState.transactions = sortTransactionsDesc([createdTx, ...filtered]);
}

/**
 * Adopt an already-authenticated Supabase user & hydrated state, unlock shell, and render SPA.
 */
function adoptAuthenticatedSession(user, session, loadedState, profile = null) {
  if (!user?.id) return;
  if (currentUser?.id === user.id && appState) {
    currentSession = session || currentSession;
    return;
  }

  currentUser = user;
  currentSession = session || null;
  hydratingUserId = null;
  writeLastActivity();
  appState = normalizeAppState(profile ? { ...loadedState, profile } : loadedState);

  destroyAuthGatekeeper();
  unlockAppShell({ authRoot: resolveAuthRoot(), appRoot: resolveAppRoot() });
  syncRouteFromHash();
  renderAuthenticatedShell();

  initOsShell({
    externalApps: {
      calendar: (container, shellCtx) =>
        mountCalendarApp(container, {
          ...shellCtx,
          getState: () => appState,
          onFinFlowTransactionSynced: handleCalendarTransactionSynced,
          showToast,
          confirmAction,
        }),
      study: (container, shellCtx) =>
        mountStudyApp(container, {
          ...shellCtx,
          getState: () => appState,
          showToast,
          confirmAction,
        }),
      reviews: (container, shellCtx) =>
        mountReviewApp(container, {
          ...shellCtx,
          getState: () => appState,
          onCreateReview: handleCreatePersonalReview,
          onUpdateReview: handleUpdatePersonalReview,
          onIncrementReviewUses: handleIncrementPersonalReviewUses,
          onDeleteReview: handleDeletePersonalReview,
          showToast,
        }),
    },
    onFinFlowShow: () => {
      if (!document.getElementById('finflow-view-root') && currentUser && appState) {
        renderAuthenticatedShell();
      }
    },
    onOpenSettings: () => {
      switchApp('finflow');
      navigateTo('me');
    },
  });

  startReminders({ userId: user.id, onCreated: refreshOsUnreadCount });
  refreshPushDevice();
}

/**
 * Mount the Supabase Authentication Gatekeeper inside `#auth-root` and lock `#app-root`.
 * @param {string} [initialNotice='']
 */
function showAuthGatekeeper(initialNotice = '') {
  const authRoot = resolveAuthRoot();
  const appRoot = resolveAppRoot();

  closeTransientModals();
  destroyAuthGatekeeper();
  stopReminders();
  resetOsShellForAuth();
  lockAppShell({ authRoot, appRoot });

  activeAuthController = mountAuthGatekeeper({
    authRoot,
    appRoot,
    initialNotice,
    onAuthenticated: ({ user, session, profile, appState: loadedState }) => {
      adoptAuthenticatedSession(user, session, loadedState, profile);
    },
  });
}

/**
 * Hydrate `user_profiles` and all 9 Supabase tables for an active session user.
 */
async function hydrateAuthenticatedUser(user, session) {
  if (!user?.id) return;
  if (currentUser?.id === user.id && appState) {
    currentSession = session || currentSession;
    return;
  }
  if (hydratingUserId === user.id) return;

  hydratingUserId = user.id;
  if (!activeAuthController) {
    renderAuthLoadingState('Đang tải dữ liệu của bạn...');
  }

  try {
    const profile = await ensureUserProfile(user);
    const loaded = await loadAllUserData(user.id);
    if (hydratingUserId !== user.id) return;
    adoptAuthenticatedSession(user, session, loaded, profile);
  } catch (error) {
    if (hydratingUserId !== user.id) return;
    hydratingUserId = null;
    const msg = formatApiError(error, 'Không thể tải dữ liệu.');
    showToast({ title: 'Lỗi tải dữ liệu', message: msg, type: 'error', duration: 5500 });
    renderBootErrorState(msg, () => {
      hydrateAuthenticatedUser(user, session);
    });
  }
}

/**
 * Transition UI back to logged-out Gatekeeper state cleanly.
 * @param {string} [noticeMessage='']
 * @param {'info'|'warning'} [noticeType='info']
 */
function handleSignedOut(noticeMessage = '', noticeType = 'info') {
  const wasLoggedIn = Boolean(currentUser || appState);
  hydratingUserId = null;
  currentUser = null;
  currentSession = null;
  appState = null;

  closeTransientModals();
  resetOsShellForAuth();

  // Thông báo khóa đã nằm sẵn trong khung đăng nhập nên không hiện thêm thông báo nổi.
  if (noticeMessage && wasLoggedIn && noticeType !== 'warning') {
    showToast(noticeMessage, noticeType);
  }

  showAuthGatekeeper(noticeType === 'warning' ? noticeMessage : '');
}

/** Khóa khi không dùng: cài đặt lưu theo từng thiết bị, mặc định bật. */
function isIdleLockEnabled() {
  try {
    return window.localStorage.getItem(IDLE_LOCK_KEY) !== 'off';
  } catch {
    return true;
  }
}

function setIdleLockEnabled(enabled) {
  try {
    window.localStorage.setItem(IDLE_LOCK_KEY, enabled ? 'on' : 'off');
  } catch {
    showToast('Trình duyệt không cho lưu cài đặt này.', 'warning');
  }
}

function writeLastActivity() {
  try {
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  } catch {
    // Không lưu được thì bỏ qua: tính năng khóa sẽ không hoạt động trên trình duyệt này.
  }
}

function hasIdledOut() {
  if (!isIdleLockEnabled()) return false;
  let last = 0;
  try {
    last = Number(window.localStorage.getItem(LAST_ACTIVITY_KEY)) || 0;
  } catch {
    return false;
  }
  return last > 0 && isUserSessionExpired(last, Date.now());
}

/**
 * Sign out when the session has been idle past `IDLE_TIMEOUT_MINUTES`.
 * @returns {boolean} true when the lock was triggered
 */
function lockIfIdle() {
  if (!currentUser || !hasIdledOut()) return false;
  performLogout({ isIdle: true });
  return true;
}

function bindIdleLock() {
  let lastWrite = 0;
  const onActivity = () => {
    if (!currentUser || Date.now() - lastWrite < 5000 || lockIfIdle()) return;
    lastWrite = Date.now();
    writeLastActivity();
  };
  ['pointerdown', 'keydown', 'scroll'].forEach((type) => {
    window.addEventListener(type, onActivity, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') lockIfIdle();
  });
  window.setInterval(lockIfIdle, 30_000);
}

/**
 * Sign out of Supabase Auth and lock the application shell.
 * @param {{ noticeMessage?: string, isIdle?: boolean }} [options={}]
 */
async function performLogout(options = {}) {
  const isIdle = Boolean(options.isIdle);
  const noticeMessage = isIdle
    ? 'Ứng dụng đã khóa vì 15 phút không sử dụng. Hãy đăng nhập lại.'
    : options.noticeMessage || 'Đã đăng xuất.';

  if (isIdle) {
    // Khóa màn hình ngay, không chờ mạng. Mốc hoạt động cũ vẫn còn nên tải lại trang cũng bị khóa.
    handleSignedOut(noticeMessage, 'warning');
  }

  if (isSupabaseConfigured() && supabase) {
    try {
      const { error } = await supabase.auth.signOut(isIdle ? { scope: 'local' } : undefined);
      if (error) {
        throw error;
      }
    } catch (error) {
      if (isIdle) return;
      showToast({
        title: 'Lỗi đăng xuất',
        message: formatApiError(error, 'Không thể đăng xuất.'),
        type: 'error',
        duration: 5000,
      });
      return;
    }
  }

  if (!isIdle) handleSignedOut(noticeMessage, 'info');
}

/**
 * Handle Supabase auth state transitions outside synchronous GoTrue callback execution.
 */
function handleAuthStateChange(event, session) {
  if (event === 'SIGNED_OUT') {
    // Đã ở màn đăng nhập thì giữ nguyên để không xóa mất thông báo.
    if (!currentUser && activeAuthController) return;
    handleSignedOut('Phiên đăng nhập đã kết thúc.', 'info');
    return;
  }

  if (event === 'PASSWORD_RECOVERY' && session?.user) {
    openNewPasswordDialog();
    if (!appState) hydrateAuthenticatedUser(session.user, session);
    return;
  }

  if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
    currentSession = session || null;
    if (session?.user) {
      currentUser = session.user;
    }
    return;
  }

  if (event === 'SIGNED_IN' && session?.user) {
    if (currentUser?.id === session.user.id && appState) {
      currentSession = session;
      return;
    }
    if (!activeAuthController && hydratingUserId !== session.user.id) {
      hydrateAuthenticatedUser(session.user, session);
    }
  }
}

/**
 * Subscribe once to `supabase.auth.onAuthStateChange`.
 */
function bindAuthStateListener() {
  if (authStateSubscription || !isSupabaseConfigured() || !supabase) return;
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => {
      handleAuthStateChange(event, session);
    }, 0);
  });
  authStateSubscription = data?.subscription || null;
}

/**
 * Application entry point: check Supabase session, subscribe to auth state changes, and boot UI.
 */
async function bootApplication() {
  if (!isHashListenerBound) {
    window.addEventListener('hashchange', () => {
      if (isInternalHashUpdate || !currentUser || !appState) return;
      syncRouteFromHash();
      renderAuthenticatedShell();
    });
    bindIdleLock();
    isHashListenerBound = true;
  }

  if (!isSupabaseConfigured() || !supabase) {
    showAuthGatekeeper();
    return;
  }

  renderAuthLoadingState('Đang kiểm tra phiên đăng nhập...');
  bindAuthStateListener();

  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      throw error;
    }

    if (data?.session?.user && hasIdledOut()) {
      await performLogout({ isIdle: true });
      return;
    }

    if (data?.session?.user) {
      await hydrateAuthenticatedUser(data.session.user, data.session);
      return;
    }

    showAuthGatekeeper();
  } catch (error) {
    const msg = formatApiError(error, 'Không thể kiểm tra phiên đăng nhập.');
    showToast({ title: 'Lỗi kết nối', message: msg, type: 'error', duration: 5500 });
    renderBootErrorState(msg, bootApplication);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApplication);
} else {
  bootApplication();
}
