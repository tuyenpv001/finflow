import { supabase, isSupabaseConfigured } from './config/supabase.config.js';
import { getCurrentMonthKey } from './rules/format.rules.js';
import { DEFAULT_WALLETS, DEFAULT_CATEGORIES } from './rules/finance.rules.js';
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
  unlockAppShell,
} from './ui/auth.ui.js';
import { showToast as showComponentToast } from './ui/components.ui.js';
import {
  initOsShell,
  renderOsSwitcherButton,
  switchApp,
  resetOsShellForAuth,
} from './core/os-shell.js';
import { mountCalendarApp } from './ui/calendar.ui.js';
import { mountStudyApp } from './ui/study.ui.js';
import { mountReviewApp } from './ui/review.ui.js';
import { renderDashboardView } from './ui/dashboard.ui.js';
import { openTransactionModal } from './ui/transaction.ui.js';
import { renderReportView } from './ui/report.ui.js';
import { renderPlanAndSettingsView } from './ui/plan.ui.js';

const APP_ROOT_ID = 'app-root';
const FINFLOW_CONTAINER_ID = 'app-container-finflow';
const AUTH_ROOT_ID = 'auth-root';
const CONFIRM_MODAL_ID = 'finflow-confirm-modal';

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
let isDashboardReportExpanded = false;
let shouldScrollToReport = false;
let isInternalHashUpdate = false;
let txFilterType = 'all';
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
    container.className = 'min-h-[100dvh] w-full bg-slate-50 text-slate-900';
    appRoot.prepend(container);
  }
  if (!document.getElementById('os-external-app-root')) {
    const extRoot = document.createElement('div');
    extRoot.id = 'os-external-app-root';
    extRoot.className = 'hidden min-h-[100dvh] w-full';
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
 * @param {string} [fallbackMessage='Đã xảy ra lỗi khi đồng bộ dữ liệu với Supabase.']
 * @returns {string}
 */
function formatApiError(error, fallbackMessage = 'Đã xảy ra lỗi khi đồng bộ dữ liệu với Supabase.') {
  const rawMessage = String(error?.message || error || '').trim();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (
    isOffline ||
    /failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected|timeout|network/i.test(
      rawMessage
    )
  ) {
    return 'Mất kết nối mạng hoặc không thể kết nối tới máy chủ Supabase. Vui lòng kiểm tra Internet và thử lại.';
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
    modal.className =
      'fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4';
    modal.innerHTML = `
      <div class="w-full max-w-sm bg-white rounded-[6px] shadow-2xl p-4 space-y-4">
        <div class="space-y-1.5">
          <h3 class="text-lg font-bold text-slate-900">${escapeHtml(title)}</h3>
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
      modal.remove();
      resolve(result);
    };

    modal.addEventListener('click', (e) => {
      if (e.target === modal) finish(false);
    });
    modal.querySelector('[data-confirm-cancel]')?.addEventListener('click', () => finish(false));
    modal.querySelector('[data-confirm-ok]')?.addEventListener('click', () => finish(true));

    document.body.appendChild(modal);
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
  document.body.classList.remove('overflow-hidden');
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
function renderAuthLoadingState(message = 'Đang kết nối Supabase Cloud...') {
  const authRoot = resolveAuthRoot();
  const appRoot = resolveAppRoot();
  destroyAuthGatekeeper();
  lockAppShell({ authRoot, appRoot });

  authRoot.innerHTML = `
    <div class="w-full max-w-sm mx-auto bg-white rounded-[6px] border border-slate-200/90 shadow-soft p-4 text-center space-y-3">
      <div class="w-12 h-12 rounded-[6px] bg-emerald-50 text-emerald-600 mx-auto flex items-center justify-center">
        <i data-lucide="loader-2" class="w-6 h-6 ff-spin"></i>
      </div>
      <div class="space-y-1">
        <h2 class="text-lg font-bold text-slate-900">FinFlow Cloud</h2>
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
          <h2 class="text-lg font-bold text-slate-900">Không thể tải dữ liệu Cloud</h2>
          <p class="text-[15px] text-slate-600 leading-relaxed">${escapeHtml(message)}</p>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          id="boot-retry-btn"
          class="flex-1 min-h-[44px] h-11 px-4 rounded-[6px] bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-[15px] font-semibold transition"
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
    currentRoute = 'dashboard';
    isDashboardReportExpanded = true;
    shouldScrollToReport = true;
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
    isDashboardReportExpanded = false;
    shouldScrollToReport = false;
  }
}

/**
 * Navigate between SPA routes and update hash.
 * @param {string} route
 * @param {string|null} subTab
 */
function navigateTo(route, subTab = null) {
  if (route === 'report') {
    currentRoute = 'dashboard';
    isDashboardReportExpanded = true;
    shouldScrollToReport = true;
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
    isDashboardReportExpanded = false;
    shouldScrollToReport = false;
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
    currentRoute,
    authMeta: {
      username: getDisplayName(),
      email: currentUser?.email || '',
      provider: 'Supabase Auth',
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
      showToast('Đã cập nhật giao dịch trên Cloud.', 'success');
    } else {
      const created = await createTransaction(payload, currentUser.id);
      appState.transactions = sortTransactionsDesc([created, ...appState.transactions]);
      showToast('Đã ghi chép giao dịch mới lên Cloud.', 'success');
    }

    renderCurrentRouteView();
  } catch (error) {
    const msg = formatApiError(error, 'Không thể lưu giao dịch lên Supabase.');
    showToast({ title: 'Lỗi lưu giao dịch', message: msg, type: 'error', duration: 5000 });
    throw new Error(msg);
  }
}

/**
 * Build shared callbacks passed into all authenticated UI views.
 */
function buildViewCallbacks() {
  return {
    onAddTransaction(options = {}) {
      activeTxModalController = openTransactionModal(
        buildViewState(),
        null,
        handleSaveTransaction,
        options
      );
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
      activeTxModalController = openTransactionModal(buildViewState(), found, handleSaveTransaction);
    },

    async onDeleteTransaction(txOrId) {
      const targetId = typeof txOrId === 'string' ? txOrId : txOrId?.id;
      if (!targetId || !currentUser?.id) return;
      const confirmed = await confirmAction(
        'Xóa giao dịch?',
        'Giao dịch đã xóa khỏi Cloud sẽ không thể khôi phục trừ khi bạn có bản sao lưu.',
        'Xóa'
      );
      if (!confirmed) return;

      try {
        await deleteTransaction(targetId, currentUser.id);
        appState.transactions = appState.transactions.filter((t) => t.id !== targetId);
        showToast('Đã xóa giao dịch.', 'info');
        renderCurrentRouteView();
      } catch (error) {
        showToast({
          title: 'Lỗi xóa giao dịch',
          message: formatApiError(error, 'Không thể xóa giao dịch.'),
          type: 'error',
          duration: 5000,
        });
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
        showToast('Khôi phục và đồng bộ dữ liệu lên Cloud thành công.', 'success');
      } catch (error) {
        const msg = formatApiError(error, 'Sai mật khẩu hoặc không thể khôi phục dữ liệu lên Cloud.');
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
        'Tất cả giao dịch, ngân sách, mục tiêu và mục đích riêng trên Cloud sẽ bị xóa vĩnh viễn. Tài khoản đăng nhập, ví và danh mục mặc định vẫn được giữ nguyên.',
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
        showToast('Đã đặt lại dữ liệu tài chính trên Cloud về mặc định.', 'warning');
      } catch (error) {
        showToast({
          title: 'Lỗi đặt lại dữ liệu',
          message: formatApiError(error, 'Không thể đặt lại dữ liệu trên Supabase.'),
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
          message: formatApiError(error, 'Không thể làm mới dữ liệu từ Supabase.'),
          type: 'error',
          duration: 5000,
        });
      }
    },

    async onLogout(options = {}) {
      await performLogout({
        noticeMessage: 'Đã đăng xuất tài khoản.',
        alreadySignedOut: Boolean(options?.alreadySignedOut),
      });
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
  if (isHidden) return '••••••';
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(Number(amount) || 0))} đ`;
}

/**
 * Prune legacy sub-tabs rendered by plan.ui.js when displaying Plan (3 sub-tabs only)
 * or solo embedded sections (#guard/cooling and #me).
 * @param {HTMLElement} container
 * @param {'plan'|'solo'} mode
 */
function pruneLegacyPlanTabBar(container, mode) {
  if (!container) return;
  const tabAttrs = ['data-subtab', 'data-sub-tab', 'data-plan-tab', 'data-tab', 'data-plan-subtab'];
  const knownTabs = new Set(['budgets', 'goals', 'purposes', 'cooling', 'settings']);
  const matched = [];

  container.querySelectorAll('button, a').forEach((el) => {
    let val = '';
    for (const attr of tabAttrs) {
      const candidate = el.getAttribute(attr);
      if (candidate && knownTabs.has(candidate.toLowerCase())) {
        val = candidate.toLowerCase();
        break;
      }
    }
    if (val) {
      matched.push({ el, val });
    }
  });

  if (mode === 'solo') {
    if (matched.length >= 2) {
      const firstParent = matched[0].el.parentElement;
      if (firstParent && matched.every((item) => item.el.parentElement === firstParent)) {
        firstParent.classList.add('hidden');
        return;
      }
    }
    matched.forEach(({ el }) => el.classList.add('hidden'));
    container.querySelectorAll('div, nav').forEach((bar) => {
      const children = Array.from(bar.children).filter((c) => c.tagName === 'BUTTON' || c.tagName === 'A');
      if (children.length >= 3) {
        const joined = children.map((c) => c.textContent.trim()).join(' | ');
        if (joined.includes('Ngân sách') && (joined.includes('Đóng băng') || joined.includes('Cài đặt'))) {
          bar.classList.add('hidden');
        }
      }
    });
    return;
  }

  matched.forEach(({ el, val }) => {
    if (val === 'cooling' || val === 'settings') {
      el.classList.add('hidden');
    }
  });

  container.querySelectorAll('div, nav').forEach((bar) => {
    const children = Array.from(bar.children).filter((c) => c.tagName === 'BUTTON' || c.tagName === 'A');
    if (children.length >= 4) {
      const joined = children.map((c) => c.textContent.trim()).join(' | ');
      if (joined.includes('Ngân sách')) {
        children.forEach((btn) => {
          const txt = btn.textContent.trim().toLowerCase();
          if (txt.includes('đóng băng') || txt.includes('48h') || txt.includes('cài đặt')) {
            btn.classList.add('hidden');
          }
        });
      }
    }
  });
}

/**
 * Render Dashboard with embedded Report section toggled via "Xem báo cáo" or #report.
 */
function renderDashboardRouteView(viewRoot, viewState, callbacks) {
  viewRoot.innerHTML = `
    <div id="dashboard-main-slot"></div>
    <section id="dashboard-report-section" class="mt-6 space-y-4">
      <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 flex flex-wrap items-center justify-between gap-3 shadow-card">
        <div class="min-w-0">
          <h2 class="text-[15px] font-bold text-slate-900">Báo cáo tài chính</h2>
          <p class="text-[13px] text-slate-500">Phân tích dòng tiền và xu hướng chi tiêu ngay trong Tổng quan</p>
        </div>
        <button
          type="button"
          id="btn-toggle-dashboard-report"
          class="min-h-[44px] h-11 px-4 rounded-[6px] text-[13px] font-semibold inline-flex items-center gap-2 active:scale-95 transition ${
            isDashboardReportExpanded
              ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              : 'bg-indigo-600 hover:bg-indigo-700 text-white'
          }"
        >
          <i data-lucide="${isDashboardReportExpanded ? 'chevron-up' : 'bar-chart-3'}" class="w-4 h-4"></i>
          <span>${isDashboardReportExpanded ? 'Ẩn báo cáo' : 'Xem báo cáo'}</span>
        </button>
      </div>
      <div id="dashboard-report-slot" class="${isDashboardReportExpanded ? '' : 'hidden'}"></div>
    </section>
  `;

  const dashboardSlot = viewRoot.querySelector('#dashboard-main-slot');
  const reportSlot = viewRoot.querySelector('#dashboard-report-slot');

  if (dashboardSlot) {
    renderDashboardView(dashboardSlot, viewState, callbacks);
  }

  if (isDashboardReportExpanded && reportSlot) {
    renderReportView(reportSlot, viewState, callbacks);
    if (shouldScrollToReport) {
      shouldScrollToReport = false;
      window.requestAnimationFrame(() => {
        document.getElementById('dashboard-report-section')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      });
    }
  }

  viewRoot.querySelector('#btn-toggle-dashboard-report')?.addEventListener('click', () => {
    if (isDashboardReportExpanded) {
      isDashboardReportExpanded = false;
      shouldScrollToReport = false;
      if (window.location.hash === '#report') {
        replaceHashSilently('#dashboard');
      }
    } else {
      isDashboardReportExpanded = true;
      shouldScrollToReport = true;
    }
    renderCurrentRouteView();
  });
}

/**
 * Render dedicated Transactions route with month filter, search, summary, and edit/delete actions.
 */
function renderTransactionsRouteView(viewRoot, viewState, callbacks) {
  const isHidden = Boolean(viewState.isBalanceHidden);
  const month = viewState.selectedMonth || getCurrentMonthKey(new Date());
  const catMap = new Map((viewState.categories || []).map((c) => [c.id, c]));
  const walletMap = new Map((viewState.wallets || []).map((w) => [w.id, w]));
  const purposeMap = new Map((viewState.purposes || []).map((p) => [p.id, p]));

  const monthTxs = (viewState.transactions || []).filter((tx) =>
    String(tx?.date || tx?.txDate || '').startsWith(month)
  );

  let totalIncome = 0;
  let totalExpense = 0;
  monthTxs.forEach((tx) => {
    const amt = Number(tx?.amount) || 0;
    if (tx?.type === 'income') totalIncome += amt;
    else totalExpense += amt;
  });

  const query = txSearchQuery.trim().toLowerCase();
  const filteredTxs = monthTxs.filter((tx) => {
    if (txFilterType !== 'all' && tx?.type !== txFilterType) return false;
    if (!query) return true;
    const catName = String(catMap.get(tx.categoryId)?.name || tx.category?.name || '').toLowerCase();
    const walletName = String(walletMap.get(tx.walletId)?.name || tx.wallet?.name || '').toLowerCase();
    const purposeName = String(purposeMap.get(tx.purposeId)?.name || '').toLowerCase();
    const note = String(tx.note || '').toLowerCase();
    return (
      note.includes(query) ||
      catName.includes(query) ||
      walletName.includes(query) ||
      purposeName.includes(query)
    );
  });

  const filterBtnClass = (active) =>
    `min-h-[44px] px-3.5 rounded-[6px] text-[13px] font-semibold transition active:scale-95 ${
      active
        ? 'bg-emerald-600 text-white shadow-sm'
        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
    }`;

  const rowsHtml = filteredTxs
    .map((tx) => {
      const isIncome = tx.type === 'income';
      const catName = catMap.get(tx.categoryId)?.name || tx.category?.name || (isIncome ? 'Thu nhập' : 'Chi tiêu');
      const walletName = walletMap.get(tx.walletId)?.name || tx.wallet?.name || '';
      const purpose = tx.purposeId ? purposeMap.get(tx.purposeId) : null;
      const dateText = String(tx.date || tx.txDate || '').slice(0, 10);
      const amountText = `${isIncome ? '+' : '-'}${formatVnd(tx.amount, isHidden)}`;

      return `
        <div class="bg-white border border-slate-200/80 rounded-[6px] p-3.5 flex items-center justify-between gap-3">
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[15px] font-bold text-slate-900 truncate">${escapeHtml(catName)}</span>
              ${
                purpose
                  ? `<span class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-indigo-50 text-indigo-700 text-[13px] font-medium">${escapeHtml(purpose.name)}</span>`
                  : ''
              }
            </div>
            ${
              tx.note
                ? `<p class="text-[13px] text-slate-600 truncate">${escapeHtml(tx.note)}</p>`
                : ''
            }
            <p class="text-[13px] text-slate-500">
              ${escapeHtml(dateText)}${walletName ? ` • ${escapeHtml(walletName)}` : ''}
            </p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span class="text-[15px] font-bold tabular-nums mr-1 ${
              isIncome ? 'text-emerald-600' : 'text-rose-600'
            }">${escapeHtml(amountText)}</span>
            <button
              type="button"
              data-tx-edit="${escapeHtml(tx.id)}"
              aria-label="Sửa giao dịch"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] border border-slate-200 text-slate-600 hover:bg-slate-50 active:scale-95 inline-flex items-center justify-center transition"
            >
              <i data-lucide="pencil" class="w-4 h-4"></i>
            </button>
            <button
              type="button"
              data-tx-delete="${escapeHtml(tx.id)}"
              aria-label="Xóa giao dịch"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] border border-slate-200 text-rose-600 hover:bg-rose-50 active:scale-95 inline-flex items-center justify-center transition"
            >
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  viewRoot.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 space-y-3 shadow-card">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-bold text-slate-900">Sổ giao dịch</h2>
            <p class="text-[13px] text-slate-500">${monthTxs.length} giao dịch trong tháng ${escapeHtml(month)}</p>
          </div>
          <div class="flex items-center gap-2">
            <input
              type="month"
              id="tx-month-input"
              value="${escapeHtml(month)}"
              class="min-h-[44px] px-3 rounded-[6px] border border-slate-200 bg-white text-[13px] font-semibold text-slate-700"
            />
            <button
              type="button"
              id="tx-add-btn"
              class="min-h-[44px] px-4 rounded-[6px] bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition"
            >
              <i data-lucide="plus" class="w-4 h-4"></i>
              <span>Thêm</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-3 gap-2">
          <div class="rounded-[6px] bg-emerald-50/70 border border-emerald-200/60 p-2.5">
            <p class="text-[13px] text-emerald-700">Thu nhập</p>
            <p class="text-[15px] font-bold text-emerald-700 tabular-nums">${escapeHtml(formatVnd(totalIncome, isHidden))}</p>
          </div>
          <div class="rounded-[6px] bg-rose-50/70 border border-rose-200/60 p-2.5">
            <p class="text-[13px] text-rose-700">Chi tiêu</p>
            <p class="text-[15px] font-bold text-rose-700 tabular-nums">${escapeHtml(formatVnd(totalExpense, isHidden))}</p>
          </div>
          <div class="rounded-[6px] bg-slate-50 border border-slate-200/80 p-2.5">
            <p class="text-[13px] text-slate-600">Chênh lệch</p>
            <p class="text-[15px] font-bold text-slate-900 tabular-nums">${escapeHtml(formatVnd(totalIncome - totalExpense, isHidden))}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button type="button" data-tx-filter="all" class="${filterBtnClass(txFilterType === 'all')}">Tất cả</button>
          <button type="button" data-tx-filter="expense" class="${filterBtnClass(txFilterType === 'expense')}">Chi tiêu</button>
          <button type="button" data-tx-filter="income" class="${filterBtnClass(txFilterType === 'income')}">Thu nhập</button>
          <input
            type="search"
            id="tx-search-input"
            value="${escapeHtml(txSearchQuery)}"
            placeholder="Tìm ghi chú, danh mục, ví..."
            class="flex-1 min-w-[180px] min-h-[44px] px-3 rounded-[6px] border border-slate-200 text-[15px] text-slate-800 placeholder:text-slate-400"
          />
        </div>
      </div>

      ${
        filteredTxs.length > 0
          ? `<div class="space-y-2.5">${rowsHtml}</div>`
          : `<div class="bg-white border border-slate-200/80 rounded-[6px] p-6 text-center space-y-3">
              <p class="text-[15px] font-semibold text-slate-700">Chưa có giao dịch phù hợp</p>
              <p class="text-[13px] text-slate-500">Thử đổi bộ lọc hoặc thêm giao dịch mới cho tháng ${escapeHtml(month)}.</p>
              <button
                type="button"
                id="tx-empty-add-btn"
                class="min-h-[44px] px-4 rounded-[6px] bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition"
              >
                <i data-lucide="plus" class="w-4 h-4"></i>
                <span>Ghi giao dịch đầu tiên</span>
              </button>
            </div>`
      }
    </div>
  `;

  viewRoot.querySelector('#tx-month-input')?.addEventListener('change', (e) => {
    callbacks.onMonthChange(e.target.value);
  });
  viewRoot.querySelector('#tx-add-btn')?.addEventListener('click', () => {
    callbacks.onAddTransaction();
  });
  viewRoot.querySelector('#tx-empty-add-btn')?.addEventListener('click', () => {
    callbacks.onAddTransaction();
  });
  viewRoot.querySelectorAll('[data-tx-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      txFilterType = btn.getAttribute('data-tx-filter') || 'all';
      renderCurrentRouteView();
    });
  });
  viewRoot.querySelector('#tx-search-input')?.addEventListener('input', (e) => {
    txSearchQuery = e.target.value || '';
    const cursorPos = e.target.selectionStart;
    renderCurrentRouteView();
    const nextInput = document.getElementById('tx-search-input');
    if (nextInput) {
      nextInput.focus();
      if (typeof cursorPos === 'number') {
        nextInput.setSelectionRange(cursorPos, cursorPos);
      }
    }
  });
  viewRoot.querySelectorAll('[data-tx-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onEditTransaction(btn.getAttribute('data-tx-edit'));
    });
  });
  viewRoot.querySelectorAll('[data-tx-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onDeleteTransaction(btn.getAttribute('data-tx-delete'));
    });
  });
}

/**
 * Render Plan route strictly with 3 sub-tabs: budgets | goals | purposes.
 */
function renderPlanRouteView(viewRoot, viewState, callbacks) {
  const safeSubTab = PLAN_SUB_TABS.has(currentPlanSubTab) ? currentPlanSubTab : 'budgets';
  currentPlanSubTab = safeSubTab;
  renderPlanAndSettingsView(viewRoot, { ...viewState, planSubTab: safeSubTab }, callbacks);
  pruneLegacyPlanTabBar(viewRoot, 'plan');
}

/**
 * Render Guard (Kiểm soát) route with 3 sub-tabs: cooling | radar | price.
 */
function renderGuardRouteView(viewRoot, viewState, callbacks) {
  const sub = GUARD_SUB_TABS.has(currentGuardSubTab) ? currentGuardSubTab : 'cooling';
  currentGuardSubTab = sub;
  const isHidden = Boolean(viewState.isBalanceHidden);
  const hourlyWage = Number(viewState.hourlyWage) || PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
  const month = viewState.selectedMonth || getCurrentMonthKey(new Date());

  const guardTabs = [
    { id: 'cooling', icon: 'snowflake', label: 'Đóng băng' },
    { id: 'radar', icon: 'radar', label: 'Radar chi' },
    { id: 'price', icon: 'clock', label: 'Giá theo giờ' },
  ];

  viewRoot.innerHTML = `
    <div class="space-y-4">
      <div class="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-[6px]" role="tablist" aria-label="Công cụ kiểm soát">
        ${guardTabs
          .map(
            (tab) => `
            <button
              type="button"
              role="tab"
              aria-selected="${sub === tab.id ? 'true' : 'false'}"
              data-guard-tab="${tab.id}"
              class="min-h-[44px] px-2 rounded-[6px] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition active:scale-95 ${
                sub === tab.id
                  ? 'bg-white text-indigo-600 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }"
            >
              <i data-lucide="${tab.icon}" class="w-4 h-4 shrink-0"></i>
              <span class="truncate">${tab.label}</span>
            </button>`
          )
          .join('')}
      </div>
      <div id="guard-subview-root"></div>
    </div>
  `;

  viewRoot.querySelectorAll('[data-guard-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextSub = btn.getAttribute('data-guard-tab');
      if (nextSub) navigateTo('guard', nextSub);
    });
  });

  const subRoot = viewRoot.querySelector('#guard-subview-root');
  if (!subRoot) return;

  if (sub === 'cooling') {
    renderPlanAndSettingsView(subRoot, { ...viewState, planSubTab: 'cooling' }, callbacks);
    pruneLegacyPlanTabBar(subRoot, 'solo');
    return;
  }

  if (sub === 'radar') {
    const expenses = (viewState.transactions || []).filter(
      (tx) => tx?.type === 'expense' && String(tx?.date || tx?.txDate || '').startsWith(month)
    );
    const totalExpense = expenses.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
    const totalHours = hourlyWage > 0 ? totalExpense / hourlyWage : 0;
    const savedItems = (viewState.coolingVault || []).filter(
      (item) => item?.status === COOLING_STATUSES.CANCELLED_SAVED
    );
    const savedAmount = savedItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

    const catMap = new Map((viewState.categories || []).map((c) => [c.id, c.name]));
    const spentByCat = new Map();
    expenses.forEach((tx) => {
      const cid = tx.categoryId;
      spentByCat.set(cid, (spentByCat.get(cid) || 0) + (Number(tx.amount) || 0));
    });

    const budgetAlerts = (viewState.budgets || [])
      .filter((b) => !b.monthKey || b.monthKey === month)
      .map((b) => {
        const limit = Number(b.limitAmount ?? b.limit) || 0;
        const spent = spentByCat.get(b.categoryId) || 0;
        const ratio = limit > 0 ? spent / limit : 0;
        return {
          name: catMap.get(b.categoryId) || b.categoryId || 'Danh mục',
          limit,
          spent,
          ratio,
        };
      })
      .filter((item) => item.limit > 0 && item.ratio >= 0.8)
      .sort((a, b) => b.ratio - a.ratio);

    const topExpenses = [...expenses]
      .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
      .slice(0, 5);

    subRoot.innerHTML = `
      <div class="space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="bg-white border border-slate-200/80 rounded-[6px] p-4">
            <p class="text-[13px] text-slate-500">Tổng chi tháng ${escapeHtml(month)}</p>
            <p class="text-lg font-bold text-rose-600 tabular-nums mt-1">${escapeHtml(formatVnd(totalExpense, isHidden))}</p>
            <p class="text-[13px] text-slate-500 mt-1">≈ ${totalHours.toFixed(1)} giờ công</p>
          </div>
          <div class="bg-white border border-slate-200/80 rounded-[6px] p-4">
            <p class="text-[13px] text-slate-500">Số khoản chi tiêu</p>
            <p class="text-lg font-bold text-slate-900 tabular-nums mt-1">${expenses.length} giao dịch</p>
            <p class="text-[13px] text-slate-500 mt-1">Theo dõi mật độ chi</p>
          </div>
          <div class="bg-white border border-slate-200/80 rounded-[6px] p-4">
            <p class="text-[13px] text-slate-500">Đã kiềm chế được</p>
            <p class="text-lg font-bold text-emerald-600 tabular-nums mt-1">${escapeHtml(formatVnd(savedAmount, isHidden))}</p>
            <p class="text-[13px] text-slate-500 mt-1">${savedItems.length} lần hoãn mua</p>
          </div>
        </div>

        <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[15px] font-bold text-slate-900">Cảnh báo ngân sách (>= 80%)</h3>
            <button
              type="button"
              id="radar-open-cooling"
              class="min-h-[44px] px-3.5 rounded-[6px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[13px] font-semibold transition"
            >
              Mở kho đóng băng 48h
            </button>
          </div>
          ${
            budgetAlerts.length > 0
              ? budgetAlerts
                  .map((a) => {
                    const pct = Math.round(a.ratio * 100);
                    const over = a.ratio >= 1;
                    return `
                      <div class="p-3 rounded-[6px] border ${
                        over ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'
                      } flex items-center justify-between gap-3">
                        <div class="min-w-0">
                          <p class="text-[15px] font-semibold text-slate-900 truncate">${escapeHtml(a.name)}</p>
                          <p class="text-[13px] text-slate-600">Đã chi ${escapeHtml(formatVnd(a.spent, isHidden))} / ${escapeHtml(formatVnd(a.limit, isHidden))}</p>
                        </div>
                        <span class="px-2.5 py-1 rounded-[6px] text-[13px] font-bold ${
                          over ? 'bg-rose-600 text-white' : 'bg-amber-500 text-white'
                        }">${pct}%</span>
                      </div>`;
                  })
                  .join('')
              : `<p class="text-[13px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-[6px] p-3">Các danh mục ngân sách trong tháng đang ở ngưỡng an toàn.</p>`
          }
        </div>

        <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 space-y-3">
          <h3 class="text-[15px] font-bold text-slate-900">Top chi tiêu tác động lớn</h3>
          ${
            topExpenses.length > 0
              ? topExpenses
                  .map((tx) => {
                    const amt = Number(tx.amount) || 0;
                    const hrs = hourlyWage > 0 ? amt / hourlyWage : 0;
                    const name = catMap.get(tx.categoryId) || tx.category?.name || 'Chi tiêu';
                    return `
                      <div class="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-b-0">
                        <div class="min-w-0">
                          <p class="text-[15px] font-semibold text-slate-800 truncate">${escapeHtml(name)}${tx.note ? ` — ${escapeHtml(tx.note)}` : ''}</p>
                          <p class="text-[13px] text-slate-500">${escapeHtml(String(tx.date || tx.txDate || '').slice(0, 10))}</p>
                        </div>
                        <div class="text-right shrink-0">
                          <p class="text-[15px] font-bold text-rose-600 tabular-nums">${escapeHtml(formatVnd(amt, isHidden))}</p>
                          <p class="text-[13px] text-slate-500">${hrs.toFixed(1)} giờ công</p>
                        </div>
                      </div>`;
                  })
                  .join('')
              : `<p class="text-[13px] text-slate-500">Chưa có khoản chi tiêu nào trong tháng ${escapeHtml(month)}.</p>`
          }
        </div>
      </div>
    `;

    subRoot.querySelector('#radar-open-cooling')?.addEventListener('click', () => {
      navigateTo('guard', 'cooling');
    });
    return;
  }

  // sub === 'price'
  const parsedAmount = Math.max(0, Number(String(priceCalcAmount).replace(/[^\d]/g, '')) || 0);
  const workHours = hourlyWage > 0 ? parsedAmount / hourlyWage : 0;
  const workDays = workHours / 8;
  const monthPct = (workHours / 160) * 100;
  const advice =
    parsedAmount <= 0
      ? { cls: 'bg-slate-50 border-slate-200 text-slate-600', text: 'Nhập giá món đồ để quy đổi ra thời gian lao động của bạn.' }
      : workHours < 2
        ? { cls: 'bg-emerald-50 border-emerald-200 text-emerald-800', text: 'Tác động nhẹ (< 2 giờ công). Nếu cần thiết và đúng ngân sách, bạn có thể cân nhắc mua.' }
        : workHours < 8
          ? { cls: 'bg-amber-50 border-amber-200 text-amber-800', text: 'Cần cân nhắc (2–8 giờ công). Hãy kiểm tra mục tiêu và ngân sách trước khi chốt đơn.' }
          : { cls: 'bg-rose-50 border-rose-200 text-rose-800', text: 'Chi phí cao (>= 1 ngày công). Khuyến nghị đưa vào Kho đóng băng 48 giờ để tránh mua bốc đồng.' };

  subRoot.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-[15px] font-bold text-slate-900">Mức thu nhập theo giờ</h3>
            <p class="text-[13px] text-slate-500">Hiện tại: <span class="font-bold text-slate-800">${escapeHtml(formatVnd(hourlyWage, false))}/giờ</span></p>
          </div>
          <form id="guard-wage-form" class="flex items-center gap-2">
            <input
              type="number"
              id="guard-wage-input"
              min="1000"
              step="1000"
              value="${escapeHtml(hourlyWage)}"
              class="w-36 min-h-[44px] px-3 rounded-[6px] border border-slate-200 text-[15px] font-semibold text-slate-800"
              aria-label="Lương theo giờ (VND)"
            />
            <button
              type="submit"
              class="min-h-[44px] px-4 rounded-[6px] bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold active:scale-95 transition"
            >
              Lưu
            </button>
          </form>
        </div>
      </div>

      <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 space-y-4">
        <h3 class="text-[15px] font-bold text-slate-900">Quy đổi giá món đồ sang giờ làm việc</h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="text"
            id="price-calc-label"
            value="${escapeHtml(priceCalcLabel)}"
            placeholder="Tên món đồ (VD: Tai nghe mới)"
            class="min-h-[44px] px-3 rounded-[6px] border border-slate-200 text-[15px] text-slate-800"
          />
          <input
            type="number"
            id="price-calc-amount"
            min="0"
            step="1000"
            value="${escapeHtml(priceCalcAmount)}"
            placeholder="Giá tiền (VND)"
            class="min-h-[44px] px-3 rounded-[6px] border border-slate-200 text-[15px] font-semibold text-slate-800"
          />
        </div>

        <div class="flex flex-wrap gap-2">
          ${[
            { label: '200k', value: 200000 },
            { label: '500k', value: 500000 },
            { label: '1 triệu', value: 1000000 },
            { label: '5 triệu', value: 5000000 },
          ]
            .map(
              (preset) => `
              <button
                type="button"
                data-price-preset="${preset.value}"
                class="min-h-[44px] px-3.5 rounded-[6px] border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[13px] font-semibold text-slate-700 active:scale-95 transition"
              >
                ${preset.label}
              </button>`
            )
            .join('')}
        </div>

        <div class="grid grid-cols-3 gap-2">
          <div class="rounded-[6px] bg-indigo-50 border border-indigo-200/80 p-3">
            <p class="text-[13px] text-indigo-700">Số giờ làm</p>
            <p id="price-out-hours" class="text-lg font-bold text-indigo-700 tabular-nums">${workHours.toFixed(1)} giờ</p>
          </div>
          <div class="rounded-[6px] bg-slate-50 border border-slate-200/80 p-3">
            <p class="text-[13px] text-slate-600">Ngày công (8h)</p>
            <p id="price-out-days" class="text-lg font-bold text-slate-900 tabular-nums">${workDays.toFixed(1)} ngày</p>
          </div>
          <div class="rounded-[6px] bg-slate-50 border border-slate-200/80 p-3">
            <p class="text-[13px] text-slate-600">% tháng (160h)</p>
            <p id="price-out-pct" class="text-lg font-bold text-slate-900 tabular-nums">${monthPct.toFixed(1)}%</p>
          </div>
        </div>

        <div id="price-out-advice" class="rounded-[6px] border p-3 text-[13px] leading-relaxed ${advice.cls}">
          ${escapeHtml(advice.text)}
        </div>

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            id="price-go-cooling"
            class="min-h-[44px] px-4 rounded-[6px] bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-semibold active:scale-95 transition"
          >
            Vào kho đóng băng 48h
          </button>
          <button
            type="button"
            id="price-add-tx"
            class="min-h-[44px] px-4 rounded-[6px] border border-slate-200 hover:bg-slate-50 text-slate-700 text-[13px] font-semibold active:scale-95 transition"
          >
            Ghi giao dịch
          </button>
        </div>
      </div>
    </div>
  `;

  subRoot.querySelector('#guard-wage-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = Number(subRoot.querySelector('#guard-wage-input')?.value);
    if (!Number.isFinite(val) || val <= 0) {
      showToast('Vui lòng nhập mức thu nhập theo giờ hợp lệ.', 'warning');
      return;
    }
    await callbacks.onSaveHourlyWage(val);
  });

  subRoot.querySelector('#price-calc-label')?.addEventListener('input', (e) => {
    priceCalcLabel = e.target.value || '';
  });

  const updatePriceOutputs = () => {
    const amt = Math.max(0, Number(String(priceCalcAmount).replace(/[^\d]/g, '')) || 0);
    const hrs = hourlyWage > 0 ? amt / hourlyWage : 0;
    const days = hrs / 8;
    const pct = (hrs / 160) * 100;
    const adv =
      amt <= 0
        ? { cls: 'bg-slate-50 border-slate-200 text-slate-600', text: 'Nhập giá món đồ để quy đổi ra thời gian lao động của bạn.' }
        : hrs < 2
          ? { cls: 'bg-emerald-50 border-emerald-200 text-emerald-800', text: 'Tác động nhẹ (< 2 giờ công). Nếu cần thiết và đúng ngân sách, bạn có thể cân nhắc mua.' }
          : hrs < 8
            ? { cls: 'bg-amber-50 border-amber-200 text-amber-800', text: 'Cần cân nhắc (2–8 giờ công). Hãy kiểm tra mục tiêu và ngân sách trước khi chốt đơn.' }
            : { cls: 'bg-rose-50 border-rose-200 text-rose-800', text: 'Chi phí cao (>= 1 ngày công). Khuyến nghị đưa vào Kho đóng băng 48 giờ để tránh mua bốc đồng.' };

    const hoursEl = subRoot.querySelector('#price-out-hours');
    const daysEl = subRoot.querySelector('#price-out-days');
    const pctEl = subRoot.querySelector('#price-out-pct');
    const advEl = subRoot.querySelector('#price-out-advice');
    if (hoursEl) hoursEl.textContent = `${hrs.toFixed(1)} giờ`;
    if (daysEl) daysEl.textContent = `${days.toFixed(1)} ngày`;
    if (pctEl) pctEl.textContent = `${pct.toFixed(1)}%`;
    if (advEl) {
      advEl.className = `rounded-[6px] border p-3 text-[13px] leading-relaxed ${adv.cls}`;
      advEl.textContent = adv.text;
    }
  };

  subRoot.querySelector('#price-calc-amount')?.addEventListener('input', (e) => {
    priceCalcAmount = e.target.value || '';
    updatePriceOutputs();
  });

  subRoot.querySelectorAll('[data-price-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      priceCalcAmount = btn.getAttribute('data-price-preset') || '';
      const input = subRoot.querySelector('#price-calc-amount');
      if (input) input.value = priceCalcAmount;
      updatePriceOutputs();
    });
  });

  subRoot.querySelector('#price-go-cooling')?.addEventListener('click', () => {
    navigateTo('guard', 'cooling');
  });
  subRoot.querySelector('#price-add-tx')?.addEventListener('click', () => {
    callbacks.onAddTransaction();
  });
}

/**
 * Render Me (Tôi) route: compact profile header + legacy settings view.
 */
function renderMeRouteView(viewRoot, viewState, callbacks) {
  const displayName = getDisplayName();
  const email = currentUser?.email || '';
  const isHidden = Boolean(viewState.isBalanceHidden);

  viewRoot.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 flex flex-wrap items-center justify-between gap-3 shadow-card">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <i data-lucide="user" class="w-5 h-5"></i>
          </div>
          <div class="min-w-0">
            <h2 class="text-[15px] font-bold text-slate-900 truncate">${escapeHtml(displayName)}</h2>
            <p class="text-[13px] text-slate-500 truncate">${escapeHtml(email || 'Tài khoản FinFlow Cloud')}</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            id="me-toggle-privacy"
            class="min-h-[44px] px-3.5 rounded-[6px] border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-semibold text-slate-700 inline-flex items-center gap-1.5 active:scale-95 transition"
          >
            <i data-lucide="${isHidden ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>
            <span>${isHidden ? 'Hiện số dư' : 'Ẩn số dư'}</span>
          </button>
          <button
            type="button"
            id="me-logout-btn"
            class="min-h-[44px] px-3.5 rounded-[6px] bg-rose-50 hover:bg-rose-100 text-rose-700 text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition"
          >
            <i data-lucide="log-out" class="w-4 h-4"></i>
            <span>Đăng xuất</span>
          </button>
        </div>
      </div>
      <div id="me-settings-root"></div>
    </div>
  `;

  viewRoot.querySelector('#me-toggle-privacy')?.addEventListener('click', () => {
    callbacks.onToggleBalanceVisibility();
  });
  viewRoot.querySelector('#me-logout-btn')?.addEventListener('click', () => {
    callbacks.onLogout();
  });

  const settingsRoot = viewRoot.querySelector('#me-settings-root');
  if (settingsRoot) {
    renderPlanAndSettingsView(settingsRoot, { ...viewState, planSubTab: 'settings' }, callbacks);
    pruneLegacyPlanTabBar(settingsRoot, 'solo');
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
  } else if (currentRoute === 'me') {
    renderMeRouteView(viewRoot, viewState, callbacks);
  } else {
    renderDashboardRouteView(viewRoot, viewState, callbacks);
  }

  window.lucide?.createIcons();
}

/**
 * Render the authenticated responsive SPA shell (desktop sidebar, header, main view root, mobile bottom nav).
 */
function renderAuthenticatedShell() {
  if (!currentUser || !appState) return;
  const mount = resolveFinFlowContainer();
  const displayName = getDisplayName();
  const isHidden = Boolean(appState?.preferences?.isBalanceHidden);

  const navItems = [
    { id: 'dashboard', icon: 'layout-dashboard', label: 'Tổng quan', title: 'Tổng quan tài chính' },
    { id: 'transactions', icon: 'arrow-left-right', label: 'Giao dịch', title: 'Sổ giao dịch' },
    { id: 'plan', icon: 'target', label: 'Kế hoạch', title: 'Kế hoạch & Ngân sách' },
    { id: 'guard', icon: 'shield-alert', label: 'Kiểm soát', title: 'Kiểm soát chi tiêu' },
    { id: 'me', icon: 'user', label: 'Tôi', title: 'Tài khoản & Cài đặt' },
  ];
  const activeNav = navItems.find((item) => item.id === currentRoute) || navItems[0];

  const desktopNavClass = (active) =>
    `w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-[6px] text-[15px] transition ${
      active
        ? 'bg-emerald-50 text-emerald-700 font-bold'
        : 'font-medium text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
    }`;

  const mobileNavClass = (active) =>
    `min-w-[44px] min-h-[44px] rounded-[6px] flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 text-[13px] leading-tight active:scale-95 transition ${
      active ? 'text-emerald-600 font-bold' : 'text-slate-500 hover:text-slate-800 font-medium'
    }`;

  mount.innerHTML = `
    <div class="min-h-[100dvh] bg-slate-50 text-slate-900 flex flex-col">
      <!-- Desktop Fixed Sidebar -->
      <aside
        class="hidden md:flex md:flex-col md:w-64 lg:w-72 md:fixed md:inset-y-0 bg-white border-r border-slate-200/80 z-30"
        aria-label="Thanh điều hướng máy tính"
      >
        <div class="px-4 pt-6 pb-5 border-b border-slate-100">
          <div class="flex items-center gap-2.5">
            ${renderOsSwitcherButton('light')}
            <div class="w-10 h-10 rounded-[6px] bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <i data-lucide="wallet" class="w-5 h-5"></i>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <span class="whitespace-nowrap text-lg font-extrabold tracking-tight text-slate-900">FinFlow</span>
                <span class="inline-flex shrink-0 whitespace-nowrap items-center px-1.5 py-0.5 rounded-[6px] text-[13px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200/70">Cloud</span>
              </div>
              <p class="text-[13px] text-slate-500 truncate">${escapeHtml(displayName)}</p>
            </div>
          </div>

          <button
            type="button"
            data-action="open-add-transaction"
            class="mt-5 w-full min-h-[44px] h-11 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[6px] bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-[15px] font-semibold shadow-sm transition"
          >
            <i data-lucide="plus" class="w-4 h-4"></i>
            <span>Thêm giao dịch</span>
          </button>
        </div>

        <nav class="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Menu chính">
          ${navItems
            .map(
              (item) => `
              <button
                type="button"
                data-nav-route="${item.id}"
                class="${desktopNavClass(currentRoute === item.id)}"
              >
                <i data-lucide="${item.icon}" class="w-5 h-5 shrink-0"></i>
                <span>${item.label}</span>
              </button>`
            )
            .join('')}
        </nav>

        <div class="p-4 border-t border-slate-100 space-y-2.5 bg-slate-50/70">
          <button
            type="button"
            data-action="toggle-privacy"
            class="w-full min-h-[44px] h-11 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-[6px] bg-white border border-slate-200 hover:bg-slate-100 text-[13px] font-semibold text-slate-700 transition"
          >
            <i data-lucide="${isHidden ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>
            <span>${isHidden ? 'Hiện số dư' : 'Ẩn số dư'}</span>
          </button>
          <button
            type="button"
            data-action="logout"
            class="w-full min-h-[44px] h-11 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-[6px] bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-600 text-[13px] font-semibold text-slate-700 transition"
          >
            <i data-lucide="log-out" class="w-4 h-4"></i>
            <span>Đăng xuất</span>
          </button>
        </div>
      </aside>

      <!-- Main Column -->
      <div class="md:pl-64 lg:pl-72 min-h-[100dvh] flex flex-col">
        <!-- Mobile Top Header -->
        <header class="md:hidden sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-white/90 backdrop-blur-md border-b border-slate-200/80">
          <div class="px-4 h-14 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              ${renderOsSwitcherButton('light')}
              <button type="button" data-nav-route="dashboard" class="min-h-[44px] flex items-center gap-2.5 text-left active:scale-95 transition min-w-0">
                <span class="w-9 h-9 rounded-[6px] bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shrink-0">
                  <i data-lucide="wallet" class="w-4 h-4"></i>
                </span>
                <span class="text-lg font-bold text-slate-900 truncate">${escapeHtml(activeNav.label)}</span>
              </button>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-action="toggle-privacy"
                aria-label="${isHidden ? 'Hiện số dư' : 'Ẩn số dư'}"
                class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-600 hover:bg-slate-100 active:scale-95 flex items-center justify-center transition"
              >
                <i data-lucide="${isHidden ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>
              </button>
              <button
                type="button"
                id="header-lock-btn"
                data-action="logout"
                title="Đăng xuất"
                aria-label="Đăng xuất"
                class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-100 text-slate-600 hover:bg-rose-50 hover:text-rose-600 active:scale-95 flex items-center justify-center transition"
              >
                <i data-lucide="log-out" class="w-4 h-4"></i>
              </button>
            </div>
          </div>
        </header>

        <!-- Desktop Top Bar -->
        <header class="hidden md:flex sticky top-0 z-20 bg-white/85 backdrop-blur-md border-b border-slate-200/80">
          <div class="w-full max-w-5xl mx-auto px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <h1 class="text-xl font-bold tracking-tight text-slate-900 truncate">${escapeHtml(activeNav.title)}</h1>
            <div class="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                data-action="toggle-privacy"
                class="min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-semibold text-slate-700 transition"
              >
                <i data-lucide="${isHidden ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>
                <span>${isHidden ? 'Hiện số dư' : 'Ẩn số dư'}</span>
              </button>
              <button
                type="button"
                data-action="logout"
                class="min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-[13px] font-semibold text-slate-700 transition"
              >
                <i data-lucide="log-out" class="w-4 h-4"></i>
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </header>

        <!-- Main View Root -->
        <main id="finflow-view-root" class="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-36 md:pb-8"></main>
      </div>

      <!-- Mobile Bottom Navigation with Floating Center "+" Button -->
      <nav aria-label="Điều hướng chính" class="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 pb-[env(safe-area-inset-bottom)]">
        <div class="pointer-events-none absolute -top-14 inset-x-0 flex justify-center">
          <button
            type="button"
            id="fab-add-transaction"
            data-action="open-add-transaction"
            aria-label="Ghi chép giao dịch mới"
            class="pointer-events-auto w-12 h-12 min-w-[44px] min-h-[44px] rounded-[6px] bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg ring-4 ring-white flex items-center justify-center active:scale-95 transition"
          >
            <i data-lucide="plus" class="w-6 h-6"></i>
          </button>
        </div>
        <div class="max-w-lg mx-auto px-1 py-1 grid grid-cols-5 items-center">
          ${navItems
            .map(
              (item) => `
              <button type="button" data-nav-route="${item.id}" class="${mobileNavClass(currentRoute === item.id)}">
                <i data-lucide="${item.icon}" class="w-5 h-5"></i>
                <span class="text-[13px] leading-tight whitespace-nowrap truncate max-w-full">${item.label}</span>
              </button>`
            )
            .join('')}
        </div>
      </nav>
    </div>
  `;

  mount.querySelectorAll('[data-nav-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const route = btn.getAttribute('data-nav-route');
      if (route) navigateTo(route);
    });
  });

  mount.querySelectorAll('[data-action="open-add-transaction"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTxModalController = openTransactionModal(buildViewState(), null, handleSaveTransaction);
    });
  });

  mount.querySelectorAll('[data-action="toggle-privacy"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      buildViewCallbacks().onToggleBalanceVisibility();
    });
  });

  mount.querySelectorAll('[data-action="logout"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      performLogout({ noticeMessage: 'Đã đăng xuất tài khoản.' });
    });
  });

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
    const msg = formatApiError(error, 'Không thể lưu đánh giá mới lên Supabase.');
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
  appState = normalizeAppState(profile ? { ...loadedState, profile } : loadedState);

  destroyAuthGatekeeper();
  unlockAppShell({ authRoot: resolveAuthRoot(), appRoot: resolveAppRoot() });
  syncRouteFromHash();
  renderAuthenticatedShell();

  initOsShell({
    externalApps: {
      calendar: mountCalendarApp,
      study: mountStudyApp,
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
    renderAuthLoadingState('Đang tải dữ liệu tài chính từ Supabase...');
  }

  try {
    const profile = await ensureUserProfile(user);
    const loaded = await loadAllUserData(user.id);
    if (hydratingUserId !== user.id) return;
    adoptAuthenticatedSession(user, session, loaded, profile);
  } catch (error) {
    if (hydratingUserId !== user.id) return;
    hydratingUserId = null;
    const msg = formatApiError(error, 'Không thể tải dữ liệu từ Supabase.');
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

  if (noticeMessage && wasLoggedIn) {
    showToast(noticeMessage, noticeType);
  }

  showAuthGatekeeper(wasLoggedIn && noticeType === 'warning' ? noticeMessage : '');
}

/**
 * Sign out of Supabase Auth and lock the application shell.
 * @param {{ noticeMessage?: string, alreadySignedOut?: boolean }} [options={}]
 */
async function performLogout(options = {}) {
  const noticeMessage = options.noticeMessage || 'Đã đăng xuất tài khoản.';
  const alreadySignedOut = Boolean(options.alreadySignedOut);

  if (!alreadySignedOut && isSupabaseConfigured() && supabase) {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        throw error;
      }
    } catch (error) {
      showToast({
        title: 'Lỗi đăng xuất',
        message: formatApiError(error, 'Không thể đăng xuất khỏi Supabase.'),
        type: 'error',
        duration: 5000,
      });
      return;
    }
  }

  handleSignedOut(noticeMessage, 'info');
}

/**
 * Handle Supabase auth state transitions outside synchronous GoTrue callback execution.
 */
function handleAuthStateChange(event, session) {
  if (event === 'SIGNED_OUT') {
    handleSignedOut('Phiên đăng nhập đã kết thúc.', 'info');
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

    if (data?.session?.user) {
      await hydrateAuthenticatedUser(data.session.user, data.session);
      return;
    }

    showAuthGatekeeper();
  } catch (error) {
    const msg = formatApiError(error, 'Không thể kiểm tra phiên đăng nhập Supabase.');
    showToast({ title: 'Lỗi kết nối', message: msg, type: 'error', duration: 5500 });
    renderBootErrorState(msg, bootApplication);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApplication);
} else {
  bootApplication();
}
