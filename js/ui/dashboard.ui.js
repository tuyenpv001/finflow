import {
  TRANSACTION_TYPES,
  DEFAULT_WALLETS,
  DEFAULT_CATEGORIES,
  calculateDashboardMetrics,
  groupTransactionsByDate,
  calculateCategoryBreakdown,
} from '../rules/finance.rules.js';
import {
  formatCurrencyVND,
  splitCurrencyDisplayParts,
  getCurrentMonthKey,
  formatVietnameseDateHeading,
  formatMonthLabel,
} from '../rules/format.rules.js';
import { parseQuickTransactionText } from '../rules/parser.rules.js';
import {
  SAFE_SPEND_STATUS,
  calculateDailySafeToSpend,
} from '../rules/safespend.rules.js';
import { detectRecurringSubscriptions } from '../rules/leakage.rules.js';

let isBalanceHidden = false;
let fallbackMonthKey = '';
let filterType = 'all';
let filterWalletId = 'all';
let searchQuery = '';
let quickAddDraft = '';
let isQuickAddSubmitting = false;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function refreshLucideIcons() {
  if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function shiftMonthKey(monthKey, delta) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  if (!match) {
    const now = new Date();
    const shifted = new Date(now.getFullYear(), now.getMonth() + delta, 1);
    return getCurrentMonthKey(shifted);
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const shifted = new Date(year, monthIndex + delta, 1);
  return getCurrentMonthKey(shifted);
}

function resolveColorStyle(color, chartHex) {
  const rawColor = typeof color === 'string' ? color.trim() : '';
  const rawHex = typeof chartHex === 'string' ? chartHex.trim() : '';

  if (rawHex.startsWith('#')) {
    return {
      badgeClass: '',
      badgeStyle: `background-color: ${rawHex}1a; color: ${rawHex};`,
      barStyle: `background-color: ${rawHex};`,
    };
  }

  if (rawColor.startsWith('#')) {
    return {
      badgeClass: '',
      badgeStyle: `background-color: ${rawColor}1a; color: ${rawColor};`,
      barStyle: `background-color: ${rawColor};`,
    };
  }

  if (rawColor) {
    return {
      badgeClass: rawColor,
      badgeStyle: '',
      barStyle: 'background-color: #4f46e5;',
    };
  }

  return {
    badgeClass: 'bg-slate-100 text-slate-600',
    badgeStyle: '',
    barStyle: 'background-color: #64748b;',
  };
}

function resolveCategory(catOrId, categoryMap, fallbackType) {
  if (catOrId && typeof catOrId === 'object') {
    const id = catOrId.id || '';
    const mapped = id ? categoryMap.get(id) : null;
    return {
      id: id || mapped?.id || 'other',
      name: catOrId.name || mapped?.name || 'Khác',
      icon: catOrId.icon || mapped?.icon || 'tag',
      color: catOrId.color || mapped?.color || '',
      chartHex: catOrId.chartHex || mapped?.chartHex || '',
      type: catOrId.type || mapped?.type || fallbackType || TRANSACTION_TYPES.EXPENSE,
    };
  }

  const key = typeof catOrId === 'string' ? catOrId : '';
  const mapped = key ? categoryMap.get(key) : null;
  if (mapped) {
    return mapped;
  }

  return {
    id: key || 'other',
    name: key || 'Khác',
    icon: fallbackType === TRANSACTION_TYPES.INCOME ? 'arrow-down-left' : 'tag',
    color: '',
    chartHex: fallbackType === TRANSACTION_TYPES.INCOME ? '#10b981' : '#64748b',
    type: fallbackType || TRANSACTION_TYPES.EXPENSE,
  };
}

function resolveWallet(walletOrId, walletMap) {
  if (walletOrId && typeof walletOrId === 'object') {
    const id = walletOrId.id || '';
    const mapped = id ? walletMap.get(id) : null;
    return {
      id: id || mapped?.id || 'default',
      name: walletOrId.name || mapped?.name || 'Ví tiền',
      icon: walletOrId.icon || mapped?.icon || 'wallet',
      color: walletOrId.color || mapped?.color || '#4f46e5',
    };
  }

  const key = typeof walletOrId === 'string' ? walletOrId : '';
  const mapped = key ? walletMap.get(key) : null;
  if (mapped) {
    return mapped;
  }

  return {
    id: key || 'default',
    name: key || 'Ví tiền',
    icon: 'wallet',
    color: '#4f46e5',
  };
}

function computeWalletBalances(wallets, transactions) {
  const balances = new Map();
  for (const wallet of wallets) {
    const initial = Number(wallet?.initialBalance) || 0;
    balances.set(wallet.id, initial);
  }

  for (const tx of transactions) {
    if (!tx) continue;
    const wId = typeof tx.walletId === 'string'
      ? tx.walletId
      : (typeof tx.wallet === 'string' ? tx.wallet : tx.wallet?.id);
    if (!wId || !balances.has(wId)) continue;

    const amount = Number(tx.amount) || 0;
    const prev = balances.get(wId) || 0;
    if (tx.type === TRANSACTION_TYPES.INCOME) {
      balances.set(wId, prev + amount);
    } else if (tx.type === TRANSACTION_TYPES.EXPENSE) {
      balances.set(wId, prev - amount);
    }
  }

  return balances;
}

function formatMaskedAmount(formattedStr, hidden) {
  return hidden ? '••••••••' : formattedStr;
}

function getTxCategoryId(tx) {
  if (typeof tx?.categoryId === 'string') return tx.categoryId;
  if (typeof tx?.category === 'string') return tx.category;
  return tx?.category?.id || '';
}

function getTxWalletId(tx) {
  if (typeof tx?.walletId === 'string') return tx.walletId;
  if (typeof tx?.wallet === 'string') return tx.wallet;
  return tx?.wallet?.id || '';
}

function renderBalancePartsHtml(amount, hidden) {
  if (hidden) {
    return '<span class="tracking-widest">••••••••</span><span class="ml-1.5 text-lg font-medium opacity-80">₫</span>';
  }
  const numericAmount = Number(amount) || 0;
  const isNegative = numericAmount < 0;
  const parts = splitCurrencyDisplayParts(Math.abs(numericAmount));
  const numberPart = escapeHtml(parts?.numberPart ?? '0');
  const symbolPart = escapeHtml(parts?.symbolPart ?? '₫');
  return `${isNegative ? '<span>-</span>' : ''}<span>${numberPart}</span><span class="ml-1.5 text-lg font-semibold opacity-85 shrink-0">${symbolPart}</span>`;
}

function renderSafeSpendCardHtml(safeSpend, hidden, canNavigateBudgets) {
  if (!safeSpend?.hasBudget) {
    return `
      <section id="dashboard-safe-spend-card" class="bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-sm space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-8 h-8 rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <i data-lucide="shield-check" class="w-4 h-4"></i>
            </span>
            <h2 class="text-lg font-bold text-slate-900 truncate">Hạn mức an toàn hôm nay</h2>
          </div>
          <span class="px-2.5 py-1 rounded-[6px] bg-slate-100 text-slate-600 text-[13px] font-semibold shrink-0 whitespace-nowrap">
            Chưa có ngân sách
          </span>
        </div>
        <p class="text-[15px] text-slate-600 leading-relaxed">
          Thiết lập ngân sách chi tiêu tháng để hệ thống tự động chia hạn mức mỗi ngày và bù trừ phần chênh lệch hôm qua.
        </p>
        ${
          canNavigateBudgets
            ? `<button
                type="button"
                data-action="go-budgets"
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[15px] font-semibold inline-flex items-center justify-center gap-2 active:scale-95 transition"
              >
                <i data-lucide="sliders-horizontal" class="w-4 h-4"></i>
                <span>Thiết lập ngân sách</span>
              </button>`
            : ''
        }
      </section>
    `;
  }

  const statusConfigMap = {
    [SAFE_SPEND_STATUS.SAFE]: {
      label: 'An toàn',
      icon: 'shield-check',
      cardBorder: 'border-emerald-200/90',
      iconBox: 'bg-emerald-50 text-emerald-600',
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200/80',
      metricColor: 'text-emerald-600',
      barColor: 'bg-emerald-500',
    },
    [SAFE_SPEND_STATUS.TIGHT]: {
      label: 'Sát hạn mức',
      icon: 'alert-triangle',
      cardBorder: 'border-amber-200/90',
      iconBox: 'bg-amber-50 text-amber-600',
      badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200/80',
      metricColor: 'text-amber-600',
      barColor: 'bg-amber-500',
    },
    [SAFE_SPEND_STATUS.OVER_DAILY]: {
      label: 'Vượt hạn mức',
      icon: 'flame',
      cardBorder: 'border-rose-200/90',
      iconBox: 'bg-rose-50 text-rose-600',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200/80',
      metricColor: 'text-rose-600',
      barColor: 'bg-rose-500',
    },
  };

  const theme = statusConfigMap[safeSpend.status] || statusConfigMap[SAFE_SPEND_STATUS.SAFE];
  const isOverRemaining = safeSpend.remainingToday < 0;
  const remainingDisplay = isOverRemaining
    ? `-${formatCurrencyVND(Math.abs(safeSpend.remainingToday))}`
    : formatCurrencyVND(safeSpend.remainingToday);
  const progressPct =
    safeSpend.dailyLimit > 0
      ? Math.min(100, Math.max(0, Math.round((safeSpend.spentToday / safeSpend.dailyLimit) * 100)))
      : safeSpend.spentToday > 0
        ? 100
        : 0;

  let rolloverFooterHtml = '';
  if (safeSpend.status === SAFE_SPEND_STATUS.OVER_DAILY) {
    const overText =
      safeSpend.overDailyAmount > 0
        ? `Đã chi vượt hôm nay ${formatMaskedAmount(formatCurrencyVND(safeSpend.overDailyAmount), hidden)}.`
        : 'Ngân sách tháng đã vượt mức trước hôm nay.';
    const tomorrowText =
      safeSpend.remainingDays > 1
        ? `Ngày mai dự kiến còn ${formatMaskedAmount(formatCurrencyVND(safeSpend.projectedTomorrowLimit), hidden)}/ngày${
            safeSpend.tomorrowDelta < 0
              ? ` (giảm ${formatMaskedAmount(formatCurrencyVND(Math.abs(safeSpend.tomorrowDelta)), hidden)})`
              : ''
          }.`
        : 'Hôm nay là ngày cuối cùng của chu kỳ ngân sách tháng.';
    rolloverFooterHtml = `
      <div class="rounded-[6px] p-3 bg-rose-50 border border-rose-200/80 text-[13px] text-rose-800 space-y-1">
        <p class="font-semibold">${escapeHtml(overText)}</p>
        <p>${escapeHtml(tomorrowText)}</p>
      </div>
    `;
  } else if (safeSpend.remainingDays > 1) {
    const deltaHtml =
      safeSpend.tomorrowDelta > 0
        ? `<span class="text-emerald-700 font-semibold tabular-nums shrink-0 whitespace-nowrap">+${escapeHtml(
            formatMaskedAmount(formatCurrencyVND(safeSpend.tomorrowDelta), hidden)
          )}</span>`
        : safeSpend.tomorrowDelta < 0
          ? `<span class="text-amber-700 font-semibold tabular-nums shrink-0 whitespace-nowrap">-${escapeHtml(
              formatMaskedAmount(formatCurrencyVND(Math.abs(safeSpend.tomorrowDelta)), hidden)
            )}</span>`
          : '';
    rolloverFooterHtml = `
      <div class="rounded-[6px] p-3 bg-slate-50 border border-slate-200/70 text-[13px] text-slate-600 flex items-center justify-between gap-2">
        <span class="min-w-0">Dự kiến ngày mai: <strong class="text-slate-900 tabular-nums">${escapeHtml(
          formatMaskedAmount(formatCurrencyVND(safeSpend.projectedTomorrowLimit), hidden)
        )}</strong>/ngày</span>
        ${deltaHtml}
      </div>
    `;
  } else {
    rolloverFooterHtml = `
      <div class="rounded-[6px] p-3 bg-slate-50 border border-slate-200/70 text-[13px] text-slate-600">
        Hôm nay là ngày cuối cùng của chu kỳ ngân sách tháng này.
      </div>
    `;
  }

  return `
    <section id="dashboard-safe-spend-card" class="bg-white border ${theme.cardBorder} rounded-[6px] p-4 shadow-sm space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-8 h-8 rounded-[6px] ${theme.iconBox} flex items-center justify-center shrink-0">
            <i data-lucide="${escapeHtml(theme.icon)}" class="w-4 h-4"></i>
          </span>
          <h2 class="text-lg font-bold text-slate-900 truncate">Hạn mức an toàn hôm nay</h2>
        </div>
        <span class="px-2.5 py-1 rounded-[6px] ${theme.badgeClass} text-[13px] font-semibold shrink-0 whitespace-nowrap">
          ${escapeHtml(theme.label)}
        </span>
      </div>

      <div class="flex items-end justify-between gap-3">
        <div class="min-w-0">
          <p class="text-[13px] font-medium text-slate-500">
            ${isOverRemaining ? 'Cân đối còn lại hôm nay' : 'Còn được chi hôm nay'}
          </p>
          <p class="mt-0.5 text-[clamp(0.95rem,4.5vw,1.125rem)] font-extrabold tabular-nums ${theme.metricColor} truncate">
            ${escapeHtml(formatMaskedAmount(remainingDisplay, hidden))}
          </p>
        </div>
        <div class="text-right shrink-0">
          <p class="text-[13px] font-medium text-slate-500">Hạn mức ngày</p>
          <p class="mt-0.5 text-base font-bold tabular-nums whitespace-nowrap text-slate-900">
            ${escapeHtml(formatMaskedAmount(formatCurrencyVND(safeSpend.dailyLimit), hidden))}
          </p>
        </div>
      </div>

      <div class="space-y-1.5">
        <div class="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full rounded-full ${theme.barColor} transition-all duration-300" style="width: ${progressPct}%;"></div>
        </div>
        <div class="flex items-center justify-between gap-2 text-[13px] text-slate-600">
          <span class="min-w-0">Đã chi hôm nay: <strong class="text-slate-900 tabular-nums">${escapeHtml(
            formatMaskedAmount(formatCurrencyVND(safeSpend.spentToday), hidden)
          )}</strong></span>
          <span class="tabular-nums shrink-0 whitespace-nowrap">Còn <strong class="text-slate-900">${safeSpend.remainingDays}</strong> ngày</span>
        </div>
      </div>

      ${rolloverFooterHtml}
    </section>
  `;
}

/**
 * Banner warning about recurring charges due within the alert window (BR-LEAK-01).
 * @param {Array<object>} dueSoon
 * @param {boolean} hidden
 * @returns {string}
 */
function renderSubscriptionBannerHtml(dueSoon, hidden) {
  if (!Array.isArray(dueSoon) || dueSoon.length === 0) return '';
  const first = dueSoon[0];
  const urgent = first.daysUntilNext <= 2;
  const when =
    first.daysUntilNext < 0 ? 'đã quá hạn' : first.daysUntilNext === 0 ? 'hôm nay' : `còn ${first.daysUntilNext} ngày`;
  const extra = dueSoon.length > 1 ? ` và ${dueSoon.length - 1} khoản khác` : '';
  return `
      <button type="button" data-action="go-report-radar" id="dashboard-subscription-banner" class="w-full min-h-[44px] text-left flex items-start gap-3 p-4 rounded-[6px] border ${
        urgent ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-amber-50 border-amber-200 text-amber-800'
      }">
        <i data-lucide="bell-ring" class="w-5 h-5 shrink-0 mt-0.5"></i>
        <span class="min-w-0">
          <span class="block text-[15px] font-bold">Sắp đến kỳ thanh toán định kỳ</span>
          <span class="block text-[13px]">${escapeHtml(first.name)} (${escapeHtml(
            formatMaskedAmount(formatCurrencyVND(first.avgAmount), hidden)
          )}) ${when}${escapeHtml(extra)}. Chạm để xem Radar.</span>
        </span>
      </button>
  `;
}

export function renderDashboardView(container, state = {}, callbacks = {}) {
  if (!container) return;

  const transactions = Array.isArray(state?.transactions) ? state.transactions : [];
  const categories = Array.isArray(state?.categories) && state.categories.length
    ? state.categories
    : DEFAULT_CATEGORIES;
  const wallets = Array.isArray(state?.wallets) && state.wallets.length
    ? state.wallets
    : DEFAULT_WALLETS;
  const budgets = Array.isArray(state?.budgets) ? state.budgets : [];
  const purposes = Array.isArray(state?.purposes) ? state.purposes : [];

  const effectiveBalanceHidden =
    typeof callbacks.onToggleBalanceVisibility === 'function'
      ? Boolean(state?.isBalanceHidden)
      : isBalanceHidden;

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const purposeMap = new Map(purposes.map((p) => [p.id, p]));

  const currentRealMonth = getCurrentMonthKey(new Date());
  if (!fallbackMonthKey) {
    fallbackMonthKey = state?.selectedMonth || state?.currentMonth || currentRealMonth;
  }
  const activeMonthKey = state?.selectedMonth || state?.currentMonth || fallbackMonthKey;

  const metrics = calculateDashboardMetrics(transactions, activeMonthKey) || {
    totalBalance: 0,
    monthlyIncome: 0,
    monthlyExpense: 0,
    savingRate: 0,
  };
  const dueSubscriptions = detectRecurringSubscriptions(transactions, new Date()).filter((sub) => sub.isDueSoon);
  const safeSpend = calculateDailySafeToSpend({
    budgets,
    transactions,
    referenceDate: new Date(),
  });

  const walletBalances = computeWalletBalances(wallets, transactions);
  const expenseBreakdown = calculateCategoryBreakdown(
    transactions,
    TRANSACTION_TYPES.EXPENSE,
    activeMonthKey
  ) || [];
  const topBreakdown = expenseBreakdown.slice(0, 4);

  const addCallback =
    callbacks.onAddTransaction || callbacks.onOpenAddModal || callbacks.onCreateTransaction;
  const quickSaveCallback =
    typeof callbacks.onQuickAddTransaction === 'function'
      ? callbacks.onQuickAddTransaction
      : typeof callbacks.onSaveTransaction === 'function'
        ? callbacks.onSaveTransaction
        : null;
  const editCallback =
    callbacks.onEditTransaction || callbacks.onSelectTransaction;
  const deleteCallback = callbacks.onDeleteTransaction;

  const isViewingCurrentMonth = activeMonthKey === currentRealMonth;
  const savingRateDisplay = Number.isFinite(Number(metrics.savingRate))
    ? Math.round(Number(metrics.savingRate))
    : 0;

  container.innerHTML = `
    <div class="space-y-5 pb-24">
      <!-- Month Selector -->
      <div class="flex items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-[6px] px-2.5 py-2 shadow-sm">
        <button
          type="button"
          data-action="prev-month"
          aria-label="Tháng trước"
          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition"
        >
          <i data-lucide="chevron-left" class="w-5 h-5"></i>
        </button>

        <div class="flex items-center gap-2 min-w-0">
          <i data-lucide="calendar" class="w-4 h-4 text-indigo-600 shrink-0"></i>
          <span class="text-[15px] font-semibold text-slate-800 truncate">${escapeHtml(formatMonthLabel(activeMonthKey))}</span>
          ${
            !isViewingCurrentMonth
              ? `<button
                  type="button"
                  data-action="current-month"
                  class="ml-1 min-h-[44px] h-11 px-3 inline-flex items-center rounded-[6px] bg-indigo-50 text-indigo-600 hover:bg-indigo-100 active:scale-95 text-[13px] font-semibold transition shrink-0"
                >Tháng này</button>`
              : ''
          }
        </div>

        <button
          type="button"
          data-action="next-month"
          aria-label="Tháng sau"
          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition"
        >
          <i data-lucide="chevron-right" class="w-5 h-5"></i>
        </button>
      </div>

      <!-- Hero Balance Card -->
      <section class="relative overflow-hidden rounded-[6px] bg-gradient-to-br from-indigo-600 via-indigo-700 to-slate-900 text-white p-4 shadow-lg shadow-indigo-500/20">
        <div class="flex items-center justify-between gap-3">
          <span class="text-[13px] font-medium uppercase tracking-wider text-indigo-100/80">Tổng số dư</span>
          <button
            type="button"
            data-action="toggle-balance"
            aria-label="${effectiveBalanceHidden ? 'Hiện số dư' : 'Ẩn số dư'}"
            class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center transition"
          >
            <i data-lucide="${effectiveBalanceHidden ? 'eye-off' : 'eye'}" class="w-4 h-4 text-white"></i>
          </button>
        </div>

        <div class="mt-2 flex items-baseline whitespace-nowrap tabular-nums text-[clamp(1.5rem,8vw,2.25rem)] font-extrabold tracking-tight">
          ${renderBalancePartsHtml(metrics.totalBalance, effectiveBalanceHidden)}
        </div>

        <div class="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-white/10 text-[13px] font-medium text-indigo-100">
          <i data-lucide="piggy-bank" class="w-3.5 h-3.5"></i>
          <span>Tỷ lệ tiết kiệm: ${savingRateDisplay}%</span>
        </div>

        <div class="mt-4 grid grid-cols-2 gap-3">
          <div class="rounded-[6px] bg-white/10 backdrop-blur-sm p-3.5 border border-white/10">
            <div class="flex items-center gap-1.5 text-[13px] text-emerald-200 font-medium">
              <span class="w-6 h-6 rounded-[6px] bg-emerald-400/20 flex items-center justify-center">
                <i data-lucide="arrow-down-left" class="w-3.5 h-3.5 text-emerald-300"></i>
              </span>
              <span>Thu nhập</span>
            </div>
            <p class="mt-1.5 text-[clamp(0.875rem,4.2vw,1.125rem)] font-bold tabular-nums text-white whitespace-nowrap">
              ${escapeHtml(formatMaskedAmount(formatCurrencyVND(metrics.monthlyIncome || 0), effectiveBalanceHidden))}
            </p>
          </div>

          <div class="rounded-[6px] bg-white/10 backdrop-blur-sm p-3.5 border border-white/10">
            <div class="flex items-center gap-1.5 text-[13px] text-rose-200 font-medium">
              <span class="w-6 h-6 rounded-[6px] bg-rose-400/20 flex items-center justify-center">
                <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-rose-300"></i>
              </span>
              <span>Chi tiêu</span>
            </div>
            <p class="mt-1.5 text-[clamp(0.875rem,4.2vw,1.125rem)] font-bold tabular-nums text-white whitespace-nowrap">
              ${escapeHtml(formatMaskedAmount(formatCurrencyVND(metrics.monthlyExpense || 0), effectiveBalanceHidden))}
            </p>
          </div>
        </div>
      </section>

      <!-- Dynamic Daily Safe-to-Spend Card (BR-SAFE-*) -->
      ${renderSafeSpendCardHtml(
        safeSpend,
        effectiveBalanceHidden,
        typeof callbacks.onNavigate === 'function'
      )}

      ${renderSubscriptionBannerHtml(dueSubscriptions, effectiveBalanceHidden)}

      <!-- One-Line Natural Language Quick Add Bar (BR-NLP-*) -->
      <section id="dashboard-quick-add" class="bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-sm space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-lg font-bold text-slate-900 flex items-center gap-2 min-w-0">
            <span class="w-8 h-8 rounded-[6px] bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <i data-lucide="zap" class="w-4 h-4"></i>
            </span>
            <span class="truncate">Nhập nhanh 1 dòng</span>
          </h2>
          <span class="hidden sm:inline shrink-0 whitespace-nowrap text-[13px] font-medium text-slate-500">Không cần mở form</span>
        </div>

        <form id="dashboard-quick-add-form" class="flex items-stretch gap-2" novalidate>
          <input
            id="dashboard-quick-add-input"
            type="text"
            autocomplete="off"
            enterkeyhint="done"
            value="${escapeHtml(quickAddDraft)}"
            placeholder="VD: cf sáng 35k -tm, +lương 15tr -bank..."
            aria-label="Nhập giao dịch nhanh một dòng"
            class="flex-1 min-w-0 min-h-[44px] h-11 px-3.5 rounded-[6px] bg-slate-50 border border-slate-200 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition"
          />
          <button
            id="dashboard-quick-add-submit"
            type="submit"
            disabled
            class="min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-[15px] font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 transition shrink-0"
          >
            Lưu
          </button>
        </form>

        <div id="dashboard-quick-add-preview" aria-live="polite"></div>
      </section>

      <!-- Wallets Strip -->
      <section class="space-y-3">
        <div class="flex items-center justify-between gap-2 px-0.5">
          <h2 class="min-w-0 truncate text-lg font-bold text-slate-900">Ví của bạn</h2>
          ${
            filterWalletId !== 'all'
              ? `<button
                  type="button"
                  data-action="clear-wallet-filter"
                  class="min-h-[44px] h-11 px-2.5 shrink-0 whitespace-nowrap inline-flex items-center rounded-[6px] text-[15px] font-medium text-indigo-600 hover:text-indigo-700 active:scale-95 transition"
                >Hiện tất cả ví</button>`
              : ''
          }
        </div>
        <div class="flex gap-3 overflow-x-auto snap-x pb-1 no-scrollbar" id="dashboard-wallets-strip">
          ${wallets
            .map((wallet) => {
              const isSelected = filterWalletId === wallet.id;
              const style = resolveColorStyle(wallet.color, wallet.color);
              const balance = walletBalances.get(wallet.id) || 0;
              return `
                <button
                  type="button"
                  data-wallet-id="${escapeHtml(wallet.id)}"
                  class="shrink-0 snap-start min-w-[152px] max-w-[240px] text-left rounded-[6px] p-4 border active:scale-95 transition ${
                    isSelected
                      ? 'bg-indigo-50/70 border-indigo-500 ring-2 ring-indigo-500/20 shadow-sm'
                      : 'bg-white border-slate-200/80 hover:border-slate-300 shadow-sm'
                  }"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="w-8 h-8 shrink-0 rounded-[6px] flex items-center justify-center ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
                      <i data-lucide="${escapeHtml(wallet.icon || 'wallet')}" class="w-4 h-4"></i>
                    </span>
                    <span class="text-[13px] font-medium text-slate-600 truncate">${escapeHtml(wallet.name)}</span>
                  </div>
                  <p class="mt-2 text-base font-bold tabular-nums text-slate-900 truncate">
                    ${escapeHtml(formatMaskedAmount(formatCurrencyVND(balance), effectiveBalanceHidden))}
                  </p>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>

      <!-- Top Expense Breakdown -->
      ${
        topBreakdown.length > 0
          ? `
            <section class="bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-sm space-y-3">
              <div class="flex items-center justify-between gap-2">
                <h2 class="min-w-0 truncate text-lg font-bold text-slate-900">Chi tiêu nổi bật</h2>
                ${
                  typeof callbacks.onNavigate === 'function'
                    ? `<button
                        type="button"
                        data-action="go-report"
                        class="min-h-[44px] h-11 px-2.5 shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-[6px] text-[15px] font-medium text-indigo-600 hover:text-indigo-700 active:scale-95 transition"
                      >
                        <span>Chi tiết</span>
                        <i data-lucide="arrow-right" class="w-4 h-4"></i>
                      </button>`
                    : ''
                }
              </div>

              <div class="space-y-3">
                ${topBreakdown
                  .map((item) => {
                    const cat = resolveCategory(
                      item.category ?? item.categoryId,
                      categoryMap,
                      TRANSACTION_TYPES.EXPENSE
                    );
                    const pct = Math.max(0, Math.min(100, Math.round(Number(item.percentage) || 0)));
                    const style = resolveColorStyle(cat.color, cat.chartHex);
                    return `
                      <div class="space-y-1.5">
                        <div class="flex items-center justify-between gap-2">
                          <div class="flex items-center gap-2 min-w-0">
                            <span class="w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
                              <i data-lucide="${escapeHtml(cat.icon)}" class="w-4 h-4"></i>
                            </span>
                            <span class="text-[15px] font-semibold text-slate-800 truncate">${escapeHtml(cat.name)}</span>
                            <span class="text-[13px] text-slate-400 tabular-nums shrink-0 whitespace-nowrap">${pct}%</span>
                          </div>
                          <span class="text-base font-bold text-slate-900 tabular-nums shrink-0">
                            ${escapeHtml(formatMaskedAmount(formatCurrencyVND(item.amount || 0), effectiveBalanceHidden))}
                          </span>
                        </div>
                        <div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div class="h-full rounded-full transition-all duration-300" style="width: ${pct}%; ${escapeHtml(style.barStyle)}"></div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `
          : ''
      }

      <!-- Transaction History Section -->
      <section class="space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <h2 class="min-w-0 truncate text-lg font-bold text-slate-900">Lịch sử giao dịch</h2>
            <span id="dashboard-tx-count" class="shrink-0 text-[13px] font-semibold px-2 py-0.5 rounded-[6px] bg-slate-100 text-slate-600 tabular-nums">0</span>
          </div>
          ${
            typeof addCallback === 'function'
              ? `<button
                  type="button"
                  data-action="add-tx"
                  class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-600 hover:bg-indigo-700 text-white text-[15px] font-semibold shadow-sm active:scale-95 transition"
                >
                  <i data-lucide="plus" class="w-4 h-4"></i>
                  <span>Thêm</span>
                </button>`
              : ''
          }
        </div>

        <!-- Search & Filter Controls -->
        <div class="space-y-3">
          <div class="relative">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              id="dashboard-tx-search"
              type="search"
              value="${escapeHtml(searchQuery)}"
              placeholder="Tìm theo ghi chú, danh mục, ví hoặc số tiền..."
              class="w-full min-h-[44px] h-11 pl-10 pr-4 py-2.5 rounded-[6px] bg-white border border-slate-200 text-base text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition"
            />
          </div>

          <div class="flex items-center gap-2 overflow-x-auto snap-x no-scrollbar py-0.5">
            <div class="flex items-center gap-2 shrink-0" id="dashboard-type-filters">
              <button type="button" data-filter-type="all" class="shrink-0 whitespace-nowrap snap-start min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] text-[15px] font-medium active:scale-95 transition">Tất cả</button>
              <button type="button" data-filter-type="${escapeHtml(TRANSACTION_TYPES.EXPENSE)}" class="shrink-0 whitespace-nowrap snap-start min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] text-[15px] font-medium active:scale-95 transition">Chi tiêu</button>
              <button type="button" data-filter-type="${escapeHtml(TRANSACTION_TYPES.INCOME)}" class="shrink-0 whitespace-nowrap snap-start min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] text-[15px] font-medium active:scale-95 transition">Thu nhập</button>
            </div>
            <div id="dashboard-wallet-chip" class="shrink-0"></div>
          </div>
        </div>

        <div id="dashboard-tx-list" class="space-y-3"></div>
      </section>
    </div>
  `;

  const searchInput = container.querySelector('#dashboard-tx-search');
  const txListEl = container.querySelector('#dashboard-tx-list');
  const txCountEl = container.querySelector('#dashboard-tx-count');
  const typeFilterContainer = container.querySelector('#dashboard-type-filters');
  const walletChipContainer = container.querySelector('#dashboard-wallet-chip');
  const walletsStrip = container.querySelector('#dashboard-wallets-strip');
  const quickAddForm = container.querySelector('#dashboard-quick-add-form');
  const quickAddInput = container.querySelector('#dashboard-quick-add-input');
  const quickAddSubmitBtn = container.querySelector('#dashboard-quick-add-submit');
  const quickAddPreviewEl = container.querySelector('#dashboard-quick-add-preview');

  function updateQuickAddPreview() {
    if (!quickAddPreviewEl || !quickAddSubmitBtn) return;

    const trimmed = quickAddDraft.trim();
    if (!trimmed) {
      quickAddSubmitBtn.disabled = true;
      quickAddSubmitBtn.textContent = isQuickAddSubmitting ? 'Đang lưu...' : 'Lưu';
      quickAddPreviewEl.innerHTML = `
        <p class="text-[13px] text-slate-500 leading-relaxed">
          Cú pháp: <span class="font-medium text-slate-700">+</span> thu nhập,
          <span class="font-medium text-slate-700">mục đích:</span> gắn quỹ,
          <span class="font-medium text-slate-700">-tm/-bank</span> ví,
          <span class="font-medium text-slate-700">@nơi mua</span>,
          <span class="font-medium text-slate-700">,</span> tách nhiều món.
        </p>
      `;
      return;
    }

    const parsedResult = parseQuickTransactionText(quickAddDraft, {
      wallets,
      categories,
      purposes,
      referenceDate: new Date(),
    });

    if (!parsedResult.isValid || !parsedResult.parsedTx) {
      quickAddSubmitBtn.disabled = true;
      quickAddSubmitBtn.textContent = isQuickAddSubmitting ? 'Đang lưu...' : 'Lưu';
      quickAddPreviewEl.innerHTML = `
        <div class="rounded-[6px] p-3 bg-amber-50 border border-amber-200/80 text-amber-800 text-[13px] flex items-start gap-2">
          <i data-lucide="alert-circle" class="w-4 h-4 shrink-0 mt-0.5"></i>
          <span>${escapeHtml(parsedResult.error || 'Chưa nhận diện được giao dịch hợp lệ.')}</span>
        </div>
      `;
      refreshLucideIcons();
      return;
    }

    const { parsedTx, previewSummary } = parsedResult;
    const isIncome = parsedTx.type === TRANSACTION_TYPES.INCOME;
    const resolvedCat = resolveCategory(parsedTx.categoryId, categoryMap, parsedTx.type);
    const resolvedWallet = resolveWallet(parsedTx.walletId, walletMap);
    const resolvedPurpose = parsedTx.purposeId ? purposeMap.get(parsedTx.purposeId) : null;
    const lineItems = Array.isArray(parsedTx.lineItems) ? parsedTx.lineItems : [];

    quickAddSubmitBtn.disabled = isQuickAddSubmitting || typeof quickSaveCallback !== 'function';
    quickAddSubmitBtn.textContent = isQuickAddSubmitting ? 'Đang lưu...' : 'Lưu';

    const boxToneClass = isIncome
      ? 'bg-emerald-50/70 border-emerald-200/90'
      : 'bg-indigo-50/60 border-indigo-200/90';
    const typeBadgeClass = isIncome
      ? 'bg-emerald-100 text-emerald-800'
      : 'bg-rose-100 text-rose-800';

    const lineItemsHtml =
      lineItems.length > 0
        ? `
          <div class="pt-2 border-t border-slate-200/70 space-y-1.5">
            ${lineItems
              .map((item) => {
                const vendorSuffix = item.vendorOrNote
                  ? ` <span class="text-slate-500">@${escapeHtml(item.vendorOrNote)}</span>`
                  : '';
                return `
                  <div class="flex items-center justify-between gap-2 text-[13px]">
                    <span class="min-w-0 text-slate-700 truncate">${escapeHtml(item.itemName)}${vendorSuffix}</span>
                    <span class="font-semibold tabular-nums whitespace-nowrap text-slate-900 shrink-0">${escapeHtml(
                      formatCurrencyVND(item.subtotal || 0)
                    )}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : '';

    quickAddPreviewEl.innerHTML = `
      <div class="rounded-[6px] p-3 border ${boxToneClass} space-y-2">
        <div class="flex items-start justify-between gap-2">
          <p class="min-w-0 break-words text-[15px] font-semibold text-slate-900 leading-snug">${escapeHtml(previewSummary)}</p>
          <span class="px-2 py-0.5 rounded-[6px] ${typeBadgeClass} text-[13px] font-semibold shrink-0 whitespace-nowrap">
            ${isIncome ? 'Thu nhập' : 'Chi tiêu'}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-1.5 text-[13px]">
          <span class="inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-[6px] bg-white border border-slate-200 text-slate-700 font-medium">
            <i data-lucide="wallet" class="w-3.5 h-3.5 text-indigo-600"></i>
            <span class="truncate">${escapeHtml(resolvedWallet.name)}</span>
          </span>
          <span class="inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-[6px] bg-white border border-slate-200 text-slate-700 font-medium">
            <i data-lucide="${escapeHtml(resolvedCat.icon || 'tag')}" class="w-3.5 h-3.5 text-slate-600"></i>
            <span class="truncate">${escapeHtml(resolvedCat.name)}</span>
          </span>
          ${
            resolvedPurpose
              ? `<span class="inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-[6px] bg-white border border-indigo-200 text-indigo-700 font-semibold">
                  <i data-lucide="target" class="w-3.5 h-3.5"></i>
                  <span class="truncate">${escapeHtml(resolvedPurpose.name)}</span>
                </span>`
              : ''
          }
        </div>

        ${lineItemsHtml}
      </div>
    `;
    refreshLucideIcons();
  }

  function updateFilterControlsUI() {
    if (typeFilterContainer) {
      const buttons = typeFilterContainer.querySelectorAll('[data-filter-type]');
      buttons.forEach((btn) => {
        const typeVal = btn.getAttribute('data-filter-type');
        const active = typeVal === filterType;
        btn.className = active
          ? 'shrink-0 whitespace-nowrap snap-start min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] text-[15px] font-semibold bg-slate-900 text-white shadow-sm active:scale-95 transition'
          : 'shrink-0 whitespace-nowrap snap-start min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] text-[15px] font-medium bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 active:scale-95 transition';
      });
    }

    if (walletsStrip) {
      walletsStrip.querySelectorAll('[data-wallet-id]').forEach((card) => {
        const wId = card.getAttribute('data-wallet-id');
        const isSelected = wId === filterWalletId;
        card.className = `shrink-0 snap-start min-w-[152px] max-w-[240px] text-left rounded-[6px] p-4 border active:scale-95 transition ${
          isSelected
            ? 'bg-indigo-50/70 border-indigo-500 ring-2 ring-indigo-500/20 shadow-sm'
            : 'bg-white border-slate-200/80 hover:border-slate-300 shadow-sm'
        }`;
      });
    }

    if (walletChipContainer) {
      if (filterWalletId !== 'all') {
        const activeWallet = walletMap.get(filterWalletId);
        const walletName = activeWallet ? activeWallet.name : filterWalletId;
        walletChipContainer.innerHTML = `
          <button
            type="button"
            data-action="clear-wallet-filter"
            class="shrink-0 whitespace-nowrap max-w-[220px] snap-start min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 rounded-[6px] bg-indigo-50 text-indigo-700 text-[15px] font-medium hover:bg-indigo-100 active:scale-95 transition"
          >
            <span class="truncate">Ví: ${escapeHtml(walletName)}</span>
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        `;
      } else {
        walletChipContainer.innerHTML = '';
      }
    }
  }

  function renderTransactionListSection() {
    updateFilterControlsUI();
    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filteredTransactions = transactions.filter((tx) => {
      if (!tx) return false;
      const dateStr = String(tx.date || '');
      if (activeMonthKey && !dateStr.startsWith(activeMonthKey)) {
        return false;
      }
      if (filterType !== 'all' && tx.type !== filterType) {
        return false;
      }
      const wId = getTxWalletId(tx);
      if (filterWalletId !== 'all' && wId !== filterWalletId) {
        return false;
      }
      if (normalizedQuery) {
        const cat = resolveCategory(tx.category ?? tx.categoryId, categoryMap, tx.type);
        const wallet = resolveWallet(tx.wallet ?? tx.walletId, walletMap);
        const haystack = [
          tx.note || '',
          cat.name || '',
          wallet.name || '',
          String(tx.amount ?? ''),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) {
          return false;
        }
      }
      return true;
    });

    if (txCountEl) {
      txCountEl.textContent = String(filteredTransactions.length);
    }

    if (!txListEl) return;

    const hasActiveFilter =
      filterType !== 'all' || filterWalletId !== 'all' || normalizedQuery.length > 0;

    if (filteredTransactions.length === 0) {
      txListEl.innerHTML = `
        <div class="bg-white border border-dashed border-slate-200 rounded-[6px] p-6 text-center space-y-3">
          <div class="w-12 h-12 rounded-[6px] bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <i data-lucide="receipt" class="w-6 h-6"></i>
          </div>
          <div class="space-y-1">
            <p class="text-base font-bold text-slate-800">
              ${hasActiveFilter ? 'Không tìm thấy giao dịch phù hợp' : 'Chưa có giao dịch trong tháng này'}
            </p>
            <p class="text-[15px] text-slate-500">
              ${
                hasActiveFilter
                  ? 'Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm.'
                  : 'Ghi lại khoản thu hoặc chi đầu tiên để theo dõi dòng tiền.'
              }
            </p>
          </div>
          ${
            hasActiveFilter
              ? `<button
                  type="button"
                  data-action="reset-filters"
                  class="whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-slate-100 hover:bg-slate-200 text-slate-700 text-[15px] font-semibold active:scale-95 transition"
                >Xóa bộ lọc</button>`
              : typeof addCallback === 'function'
                ? `<button
                    type="button"
                    data-action="add-tx"
                    class="whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-indigo-600 hover:bg-indigo-700 text-white text-[15px] font-semibold shadow-sm active:scale-95 transition"
                  >
                    <i data-lucide="plus" class="w-4 h-4"></i>
                    <span>Thêm giao dịch</span>
                  </button>`
                : ''
          }
        </div>
      `;
      refreshLucideIcons();
      return;
    }

    const groups = groupTransactionsByDate(filteredTransactions) || [];
    const txById = new Map(filteredTransactions.map((tx) => [String(tx.id), tx]));

    txListEl.innerHTML = groups
      .map((group) => {
        const headingText = group.heading || formatVietnameseDateHeading(group.date);
        const dailyTotal = Number(group.dailyTotal) || 0;
        const dailySign = dailyTotal > 0 ? '+' : dailyTotal < 0 ? '-' : '';
        const dailyColor =
          dailyTotal > 0 ? 'text-emerald-600' : dailyTotal < 0 ? 'text-rose-600' : 'text-slate-500';
        const items = Array.isArray(group.items) ? group.items : [];

        return `
          <div class="bg-white border border-slate-200/80 rounded-[6px] shadow-sm overflow-hidden">
            <div class="px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 flex items-center justify-between gap-2">
              <span class="min-w-0 truncate text-[13px] font-semibold text-slate-600">${escapeHtml(headingText)}</span>
              <span class="shrink-0 whitespace-nowrap text-[15px] font-bold tabular-nums ${dailyColor}">
                ${escapeHtml(
                  effectiveBalanceHidden
                    ? '••••••••'
                    : `${dailySign}${formatCurrencyVND(Math.abs(dailyTotal))}`
                )}
              </span>
            </div>
            <div class="divide-y divide-slate-100">
              ${items
                .map((tx) => {
                  const cat = resolveCategory(
                    tx.category ?? getTxCategoryId(tx),
                    categoryMap,
                    tx.type
                  );
                  const wallet = resolveWallet(tx.wallet ?? getTxWalletId(tx), walletMap);
                  const style = resolveColorStyle(cat.color, cat.chartHex);
                  const isIncome = tx.type === TRANSACTION_TYPES.INCOME;
                  const amountPrefix = isIncome ? '+' : '-';
                  const amountColor = isIncome ? 'text-emerald-600' : 'text-rose-600';
                  const noteText = (tx.note || '').trim();
                  const subtitle = noteText ? `${noteText} • ${wallet.name}` : wallet.name;

                  return `
                    <div
                      data-tx-id="${escapeHtml(tx.id)}"
                      class="group p-3.5 sm:px-4 flex items-center justify-between gap-2.5 sm:gap-3 hover:bg-slate-50/70 transition cursor-pointer"
                    >
                      <div class="flex items-center gap-3 min-w-0 flex-1">
                        <span class="w-10 h-10 rounded-[6px] flex items-center justify-center shrink-0 ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
                          <i data-lucide="${escapeHtml(cat.icon)}" class="w-5 h-5"></i>
                        </span>
                        <div class="min-w-0">
                          <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(cat.name)}</p>
                          <p class="text-[13px] text-slate-500 truncate">${escapeHtml(subtitle)}</p>
                        </div>
                      </div>

                      <div class="flex items-center gap-1.5 shrink-0">
                        <span class="text-base font-bold tabular-nums whitespace-nowrap ${amountColor}">
                          ${escapeHtml(
                            effectiveBalanceHidden
                              ? '••••••••'
                              : `${amountPrefix}${formatCurrencyVND(Math.abs(Number(tx.amount) || 0))}`
                          )}
                        </span>
                        <div class="flex items-center gap-0.5">
                          ${
                            typeof editCallback === 'function'
                              ? `<button
                                  type="button"
                                  data-action="edit-tx"
                                  data-tx-id="${escapeHtml(tx.id)}"
                                  aria-label="Sửa giao dịch"
                                  class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 active:scale-95 flex items-center justify-center transition"
                                >
                                  <i data-lucide="pencil" class="w-4 h-4"></i>
                                </button>`
                              : ''
                          }
                          ${
                            typeof deleteCallback === 'function'
                              ? `<button
                                  type="button"
                                  data-action="delete-tx"
                                  data-tx-id="${escapeHtml(tx.id)}"
                                  aria-label="Xóa giao dịch"
                                  class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center transition"
                                >
                                  <i data-lucide="trash-2" class="w-4 h-4"></i>
                                </button>`
                              : ''
                          }
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      })
      .join('');

    txListEl.onclick = (event) => {
      const resetBtn = event.target.closest('[data-action="reset-filters"]');
      if (resetBtn) {
        filterType = 'all';
        filterWalletId = 'all';
        searchQuery = '';
        if (searchInput) searchInput.value = '';
        renderTransactionListSection();
        return;
      }

      const addEmptyBtn = event.target.closest('[data-action="add-tx"]');
      if (addEmptyBtn && typeof addCallback === 'function') {
        addCallback();
        return;
      }

      const deleteBtn = event.target.closest('[data-action="delete-tx"]');
      if (deleteBtn) {
        event.stopPropagation();
        const txId = deleteBtn.getAttribute('data-tx-id');
        const tx = txById.get(String(txId));
        if (typeof deleteCallback === 'function') {
          deleteCallback(tx?.id ?? txId, tx);
        }
        return;
      }

      const editBtn = event.target.closest('[data-action="edit-tx"]');
      if (editBtn) {
        event.stopPropagation();
        const txId = editBtn.getAttribute('data-tx-id');
        const tx = txById.get(String(txId));
        if (tx && typeof editCallback === 'function') {
          editCallback(tx);
        }
        return;
      }

      const row = event.target.closest('[data-tx-id]');
      if (row) {
        const txId = row.getAttribute('data-tx-id');
        const tx = txById.get(String(txId));
        if (tx && typeof editCallback === 'function') {
          editCallback(tx);
        }
      }
    };

    refreshLucideIcons();
  }

  function handleMonthChange(nextMonthKey) {
    fallbackMonthKey = nextMonthKey;
    if (typeof callbacks.onMonthChange === 'function') {
      callbacks.onMonthChange(nextMonthKey);
    } else {
      renderDashboardView(container, { ...state, selectedMonth: nextMonthKey }, callbacks);
    }
  }

  container.querySelector('[data-action="prev-month"]')?.addEventListener('click', () => {
    handleMonthChange(shiftMonthKey(activeMonthKey, -1));
  });

  container.querySelector('[data-action="next-month"]')?.addEventListener('click', () => {
    handleMonthChange(shiftMonthKey(activeMonthKey, 1));
  });

  container.querySelector('[data-action="current-month"]')?.addEventListener('click', () => {
    handleMonthChange(currentRealMonth);
  });

  container.querySelector('[data-action="toggle-balance"]')?.addEventListener('click', () => {
    if (typeof callbacks.onToggleBalanceVisibility === 'function') {
      callbacks.onToggleBalanceVisibility();
    } else {
      isBalanceHidden = !isBalanceHidden;
      renderDashboardView(container, state, callbacks);
    }
  });

  container.querySelector('[data-action="go-budgets"]')?.addEventListener('click', () => {
    callbacks.onNavigate?.('plan', 'budgets');
  });

  quickAddInput?.addEventListener('input', (event) => {
    quickAddDraft = event.target.value || '';
    updateQuickAddPreview();
  });

  quickAddForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isQuickAddSubmitting || typeof quickSaveCallback !== 'function') return;

    const parsed = parseQuickTransactionText(quickAddDraft, {
      wallets,
      categories,
      purposes,
      referenceDate: new Date(),
    });
    if (!parsed.isValid || !parsed.parsedTx) {
      updateQuickAddPreview();
      return;
    }

    isQuickAddSubmitting = true;
    if (quickAddInput) quickAddInput.disabled = true;
    if (quickAddSubmitBtn) {
      quickAddSubmitBtn.disabled = true;
      quickAddSubmitBtn.textContent = 'Đang lưu...';
    }

    try {
      await quickSaveCallback(parsed.parsedTx);
      quickAddDraft = '';
      if (quickAddInput) {
        quickAddInput.value = '';
        quickAddInput.disabled = false;
      }
      isQuickAddSubmitting = false;
      updateQuickAddPreview();
    } catch {
      isQuickAddSubmitting = false;
      if (quickAddInput) {
        quickAddInput.disabled = false;
      }
      updateQuickAddPreview();
    }
  });

  container.querySelector('[data-action="go-report-radar"]')?.addEventListener('click', () => {
    callbacks.onNavigate?.('report');
  });

  container.querySelector('[data-action="go-report"]')?.addEventListener('click', () => {
    callbacks.onNavigate?.('report');
  });

  container.querySelector('[data-action="add-tx"]')?.addEventListener('click', () => {
    addCallback?.();
  });

  container.querySelectorAll('[data-action="clear-wallet-filter"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterWalletId = 'all';
      renderTransactionListSection();
    });
  });

  walletsStrip?.addEventListener('click', (event) => {
    const card = event.target.closest('[data-wallet-id]');
    if (!card) return;
    const clickedId = card.getAttribute('data-wallet-id');
    filterWalletId = filterWalletId === clickedId ? 'all' : clickedId;
    renderTransactionListSection();
  });

  typeFilterContainer?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-filter-type]');
    if (!btn) return;
    filterType = btn.getAttribute('data-filter-type') || 'all';
    renderTransactionListSection();
  });

  walletChipContainer?.addEventListener('click', (event) => {
    const clearBtn = event.target.closest('[data-action="clear-wallet-filter"]');
    if (!clearBtn) return;
    filterWalletId = 'all';
    renderTransactionListSection();
  });

  searchInput?.addEventListener('input', (event) => {
    searchQuery = event.target.value || '';
    renderTransactionListSection();
  });

  updateQuickAddPreview();
  renderTransactionListSection();
  refreshLucideIcons();
}

