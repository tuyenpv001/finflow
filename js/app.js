import { supabase, isSupabaseConfigured } from './config/supabase.config.js';
import { getCurrentMonthKey } from './rules/format.rules.js';
import { DEFAULT_WALLETS, DEFAULT_CATEGORIES } from './rules/finance.rules.js';
import { PURPOSE_STATUSES } from './rules/purpose.rules.js';
import {
  encryptJsonWithPassword,
  decryptJsonWithPassword,
} from './services/crypto.service.js';
import {
  TABLES,
  ensureUserProfile,
  updateUserProfile,
  loadAllUserData,
  createTransaction,
  updateTransaction,
  deleteTransaction,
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
import { renderDashboardView } from './ui/dashboard.ui.js';
import { openTransactionModal } from './ui/transaction.ui.js';
import { renderReportView } from './ui/report.ui.js';
import { renderPlanAndSettingsView } from './ui/plan.ui.js';

const APP_ROOT_ID = 'app-root';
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

let currentRoute = 'dashboard';
let currentPlanSubTab = 'budgets';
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

  return {
    profile: source.profile || null,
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
    preferences: {
      theme: source.preferences?.theme || source.profile?.themeMode || 'light',
      currency: source.preferences?.currency || source.profile?.currencyCode || 'VND',
      hideBalances,
      isBalanceHidden: hideBalances,
      fullName,
      displayName: fullName,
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
 * Parse route & optional plan sub-tab from URL hash.
 */
function syncRouteFromHash() {
  const hash = String(window.location.hash || '').replace(/^#\/?/, '').toLowerCase();
  if (hash === 'report') {
    currentRoute = 'report';
  } else if (hash === 'plan') {
    currentRoute = 'plan';
    if (currentPlanSubTab === 'settings') {
      currentPlanSubTab = 'budgets';
    }
  } else if (hash === 'settings') {
    currentRoute = 'plan';
    currentPlanSubTab = 'settings';
  } else if (hash === 'goals') {
    currentRoute = 'plan';
    currentPlanSubTab = 'goals';
  } else if (hash === 'purposes') {
    currentRoute = 'plan';
    currentPlanSubTab = 'purposes';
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
  if (route === 'settings') {
    currentRoute = 'plan';
    currentPlanSubTab = 'settings';
    window.location.hash = '#settings';
  } else if (route === 'plan') {
    currentRoute = 'plan';
    currentPlanSubTab = subTab || (currentPlanSubTab === 'settings' ? 'budgets' : currentPlanSubTab);
    window.location.hash =
      currentPlanSubTab === 'settings'
        ? '#settings'
        : currentPlanSubTab === 'purposes'
          ? '#purposes'
          : currentPlanSubTab === 'goals'
            ? '#goals'
            : '#plan';
  } else if (route === 'report') {
    currentRoute = 'report';
    window.location.hash = '#report';
  } else {
    currentRoute = 'dashboard';
    window.location.hash = '#dashboard';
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
  return {
    ...appState,
    user: currentUser,
    profile: appState?.profile || null,
    selectedMonth,
    isBalanceHidden: Boolean(appState?.preferences?.isBalanceHidden),
    planSubTab: currentPlanSubTab,
    authMeta: {
      username: getDisplayName(),
      email: currentUser?.email || '',
      provider: 'Supabase Auth',
    },
  };
}

/**
 * Reload all 9 Supabase tables for the authenticated user and refresh the UI.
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
      currentPlanSubTab = tab || 'budgets';
      window.location.hash =
        currentPlanSubTab === 'settings'
          ? '#settings'
          : currentPlanSubTab === 'purposes'
            ? '#purposes'
            : currentPlanSubTab === 'goals'
              ? '#goals'
              : '#plan';
      renderAuthenticatedShell();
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
        ];
        for (const table of tablesToClear) {
          const { error } = await supabase.from(table).delete().eq('user_id', uid);
          if (error) {
            throw new Error(`Không thể xóa dữ liệu ở bảng ${table}: ${error.message}`);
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
 * Render only the active SPA route inside #finflow-view-root.
 */
function renderCurrentRouteView() {
  const viewRoot = document.getElementById('finflow-view-root');
  if (!viewRoot || !appState) return;

  const viewState = buildViewState();
  const callbacks = buildViewCallbacks();

  if (currentRoute === 'report') {
    renderReportView(viewRoot, viewState, callbacks);
  } else if (currentRoute === 'plan') {
    renderPlanAndSettingsView(viewRoot, viewState, callbacks);
  } else {
    renderDashboardView(viewRoot, viewState, callbacks);
  }

  window.lucide?.createIcons();
}

/**
 * Render the authenticated mobile-first SPA shell (header, main view root, bottom nav).
 */
function renderAuthenticatedShell() {
  if (!currentUser || !appState) return;
  const mount = resolveAppRoot();
  const displayName = getDisplayName();
  const isSettingsActive = currentRoute === 'plan' && currentPlanSubTab === 'settings';
  const isPlanActive = currentRoute === 'plan' && currentPlanSubTab !== 'settings';

  const navBtnClass = (active) =>
    `min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1.5 px-2 rounded-[6px] active:scale-95 transition ${
      active ? 'text-indigo-600 font-bold' : 'text-slate-400 hover:text-slate-600 font-medium'
    }`;

  mount.innerHTML = `
    <div class="min-h-[100dvh] bg-slate-50 text-slate-900 flex flex-col">
      <!-- Layer 1: Fixed/Sticky Top Header -->
      <header class="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div class="max-w-lg mx-auto px-4 h-14 flex items-center justify-between">
          <button type="button" data-nav-route="dashboard" class="min-h-[44px] flex items-center gap-2.5 text-left active:scale-95 transition">
            <span class="w-9 h-9 rounded-[6px] bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm">
              <i data-lucide="wallet" class="w-4 h-4"></i>
            </span>
            <div>
              <span class="text-lg font-extrabold tracking-tight text-slate-900 leading-tight">FinFlow</span>
              <span class="block text-[13px] font-medium text-emerald-600 leading-none">Cloud Sync</span>
            </div>
          </button>

          <div class="flex items-center gap-2">
            <span class="hidden xs:inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-slate-100 text-slate-700 text-[13px] font-semibold max-w-[140px] truncate">
              <i data-lucide="user" class="w-3.5 h-3.5 text-indigo-600 shrink-0"></i>
              <span class="truncate">${escapeHtml(displayName)}</span>
            </span>
            <button
              type="button"
              id="header-lock-btn"
              title="Đăng xuất"
              aria-label="Đăng xuất"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-100 text-slate-600 hover:bg-rose-50 hover:text-rose-600 active:scale-95 flex items-center justify-center transition"
            >
              <i data-lucide="log-out" class="w-4 h-4"></i>
            </button>
          </div>
        </div>
      </header>

      <!-- Layer 2: Smooth Scrollable Content Region -->
      <main id="finflow-view-root" class="flex-1 w-full max-w-lg mx-auto px-4 pt-4 pb-28"></main>

      <!-- Layer 3: Floating Bottom Navigation -->
      <nav aria-label="Điều hướng chính" class="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 pb-[env(safe-area-inset-bottom)]">
        <div class="max-w-lg mx-auto px-2 h-16 grid grid-cols-5 items-center">
          <button type="button" data-nav-route="dashboard" class="${navBtnClass(currentRoute === 'dashboard')}">
            <i data-lucide="layout-dashboard" class="w-5 h-5"></i>
            <span class="text-[10px]">Tổng quan</span>
          </button>

          <button type="button" data-nav-route="report" class="${navBtnClass(currentRoute === 'report')}">
            <i data-lucide="bar-chart-3" class="w-5 h-5"></i>
            <span class="text-[10px]">Báo cáo</span>
          </button>

          <div class="flex items-center justify-center">
            <button
              type="button"
              id="fab-add-transaction"
              aria-label="Ghi chép giao dịch mới"
              class="-mt-6 w-14 h-14 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-500/30 flex items-center justify-center hover:brightness-110 active:scale-95 transition"
            >
              <i data-lucide="plus" class="w-6 h-6"></i>
            </button>
          </div>

          <button type="button" data-nav-route="plan" class="${navBtnClass(isPlanActive)}">
            <i data-lucide="target" class="w-5 h-5"></i>
            <span class="text-[10px]">Kế hoạch</span>
          </button>

          <button type="button" data-nav-route="settings" class="${navBtnClass(isSettingsActive)}">
            <i data-lucide="settings" class="w-5 h-5"></i>
            <span class="text-[10px]">Cài đặt</span>
          </button>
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

  mount.querySelector('#fab-add-transaction')?.addEventListener('click', () => {
    activeTxModalController = openTransactionModal(buildViewState(), null, handleSaveTransaction);
  });

  mount.querySelector('#header-lock-btn')?.addEventListener('click', () => {
    performLogout({ noticeMessage: 'Đã đăng xuất tài khoản.' });
  });

  renderCurrentRouteView();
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
  if (appRoot) {
    appRoot.innerHTML = '';
  }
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
  const appRoot = resolveAppRoot();
  if (appRoot) {
    appRoot.innerHTML = '';
  }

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
      if (!currentUser || !appState) return;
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
