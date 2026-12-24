import {
  TRANSACTION_TYPES,
  DEFAULT_WALLETS,
  DEFAULT_CATEGORIES,
  calculateDashboardMetrics,
  calculateCategoryBreakdown,
} from '../rules/finance.rules.js';
import {
  formatCurrencyVND,
  splitCurrencyDisplayParts,
  getCurrentMonthKey,
} from '../rules/format.rules.js';
import { parseQuickTransactionText } from '../rules/parser.rules.js';
import {
  SAFE_SPEND_STATUS,
  calculateDailySafeToSpend,
} from '../rules/safespend.rules.js';
import { detectRecurringSubscriptions } from '../rules/leakage.rules.js';
import {
  bindMonthSwitcher,
  escapeHtml,
  renderMonthSwitcherHtml,
  renderRecentTransactionsHtml,
  resolveCategory,
  resolveColorStyle,
  resolveWallet,
} from './tx-list.ui.js';

const RECENT_TRANSACTION_LIMIT = 5;
const TOP_CATEGORY_LIMIT = 4;

let fallbackMonthKey = '';
let quickAddDraft = '';
let isQuickAddSubmitting = false;

function refreshLucideIcons() {
  if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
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

const SAFE_SPEND_THEMES = {
  [SAFE_SPEND_STATUS.SAFE]: {
    label: 'An toàn',
    badge: 'bg-emerald-50 text-emerald-800',
    metric: 'text-emerald-700',
    bar: 'bg-emerald-500',
  },
  [SAFE_SPEND_STATUS.TIGHT]: {
    label: 'Sắp hết',
    badge: 'bg-amber-50 text-amber-800',
    metric: 'text-amber-700',
    bar: 'bg-amber-500',
  },
  [SAFE_SPEND_STATUS.OVER_DAILY]: {
    label: 'Vượt mức',
    badge: 'bg-rose-50 text-rose-700',
    metric: 'text-rose-600',
    bar: 'bg-rose-500',
  },
};

/**
 * Card "Hạn mức hôm nay" (BR-SAFE-01..04).
 */
function renderSafeSpendCardHtml(safeSpend, hidden, canNavigateBudgets) {
  const cardCls = 'bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-card';
  if (!safeSpend?.hasBudget) {
    return `
      <section id="dashboard-safe-spend-card" class="${cardCls} space-y-3">
        <div class="space-y-1">
          <h2 class="text-base font-bold text-slate-900">Hạn mức hôm nay</h2>
          <p class="text-[15px] text-slate-600 leading-relaxed">Đặt ngân sách tháng để biết mỗi ngày còn được chi bao nhiêu.</p>
        </div>
        ${
          canNavigateBudgets
            ? `<button
                type="button"
                data-action="go-budgets"
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-[15px] font-semibold active:scale-95 transition"
              >Đặt ngân sách</button>`
            : ''
        }
      </section>
    `;
  }

  const theme = SAFE_SPEND_THEMES[safeSpend.status] || SAFE_SPEND_THEMES[SAFE_SPEND_STATUS.SAFE];
  const money = (value) => escapeHtml(formatMaskedAmount(formatCurrencyVND(Math.abs(Number(value) || 0)), hidden));
  const isOver = safeSpend.remainingToday < 0;
  const progressPct =
    safeSpend.dailyLimit > 0
      ? Math.min(100, Math.max(0, Math.round((safeSpend.spentToday / safeSpend.dailyLimit) * 100)))
      : safeSpend.spentToday > 0
        ? 100
        : 0;
  const outlook =
    safeSpend.remainingDays > 1
      ? `Từ mai còn khoảng <b class="font-semibold text-slate-900 tabular-nums">${money(safeSpend.projectedTomorrowLimit)}</b> mỗi ngày.`
      : 'Hôm nay là ngày cuối của ngân sách tháng này.';

  return `
    <section id="dashboard-safe-spend-card" class="${cardCls} space-y-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-[13px] font-medium text-slate-600">${isOver ? 'Hôm nay đã chi vượt' : 'Hôm nay còn được chi'}</h2>
          <p class="mt-0.5 text-2xl font-extrabold tracking-tight tabular-nums whitespace-nowrap ${theme.metric}">${money(safeSpend.remainingToday)}</p>
        </div>
        <span class="px-2.5 py-1 rounded-[6px] ${theme.badge} text-[13px] font-semibold shrink-0 whitespace-nowrap">${theme.label}</span>
      </div>
      <div class="space-y-1.5">
        <div class="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full rounded-full ${theme.bar}" style="width: ${progressPct}%;"></div>
        </div>
        <p class="text-[13px] text-slate-600 tabular-nums">Đã chi ${money(safeSpend.spentToday)} trên hạn mức ${money(safeSpend.dailyLimit)}</p>
      </div>
      <p class="pt-3 border-t border-slate-100 text-[13px] text-slate-600 leading-relaxed">${outlook} Chỉ tính danh mục có ngân sách.</p>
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
          )}) ${when}${escapeHtml(extra)}. Chạm để xem.</span>
        </span>
      </button>
  `;
}

function renderSectionHeaderHtml(title, action, actionLabel) {
  return `
    <div class="flex items-center justify-between gap-2 min-h-[44px]">
      <h2 class="min-w-0 truncate text-base font-bold text-slate-900">${title}</h2>
      ${
        action
          ? `<button
              type="button"
              data-action="${action}"
              class="min-h-[44px] pl-3 shrink-0 whitespace-nowrap inline-flex items-center gap-1 text-[15px] font-semibold text-emerald-700 active:scale-95 transition"
            >
              <span>${actionLabel}</span>
              <i data-lucide="chevron-right" class="w-4 h-4"></i>
            </button>`
          : ''
      }
    </div>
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
  const isHidden = Boolean(state?.isBalanceHidden);
  const canNavigate = typeof callbacks.onNavigate === 'function';

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const purposeMap = new Map(purposes.map((p) => [p.id, p]));

  if (!fallbackMonthKey) {
    fallbackMonthKey = getCurrentMonthKey(new Date());
  }
  const activeMonthKey = state?.selectedMonth || state?.currentMonth || fallbackMonthKey;

  const metrics = calculateDashboardMetrics(transactions, activeMonthKey);
  const dueSubscriptions = detectRecurringSubscriptions(transactions, new Date()).filter((sub) => sub.isDueSoon);
  const safeSpend = calculateDailySafeToSpend({ budgets, transactions, referenceDate: new Date() });
  const walletBalances = computeWalletBalances(wallets, transactions);
  const topBreakdown = calculateCategoryBreakdown(
    transactions,
    TRANSACTION_TYPES.EXPENSE,
    activeMonthKey,
    categories
  ).slice(0, TOP_CATEGORY_LIMIT);
  const recentTransactions = transactions
    .filter((tx) => String(tx?.date || tx?.txDate || '').startsWith(activeMonthKey))
    .slice(0, RECENT_TRANSACTION_LIMIT);

  const quickSaveCallback =
    typeof callbacks.onQuickAddTransaction === 'function' ? callbacks.onQuickAddTransaction : null;
  const savingRate = Math.round(Number(metrics.savingRate) || 0);
  const money = (value) => escapeHtml(formatMaskedAmount(formatCurrencyVND(value || 0), isHidden));

  container.innerHTML = `
    <div class="space-y-4">
      <!-- Hero: tháng, số dư, thu và chi -->
      <section class="rounded-[6px] bg-gradient-to-br from-emerald-700 via-emerald-800 to-slate-900 text-white shadow-soft overflow-hidden">
        <div class="px-1 pt-1">${renderMonthSwitcherHtml(activeMonthKey, { tone: 'dark' })}</div>
        <div class="px-4 pt-1 pb-4 text-center">
          <p class="text-[13px] font-medium text-emerald-100">Tổng số dư</p>
          <p class="mt-0.5 flex items-baseline justify-center whitespace-nowrap tabular-nums text-[clamp(1.75rem,9vw,2.25rem)] font-extrabold tracking-tight">
            ${renderBalancePartsHtml(metrics.totalBalance, isHidden)}
          </p>
        </div>
        <div class="grid grid-cols-2 divide-x divide-white/15 border-t border-white/15 bg-black/10">
          <div class="px-3 py-3 min-w-0">
            <p class="flex items-center gap-1 text-[13px] text-emerald-100"><i data-lucide="arrow-down-left" class="w-4 h-4 shrink-0"></i>Thu trong tháng</p>
            <p class="mt-0.5 text-[clamp(0.95rem,4.4vw,1.125rem)] font-bold tabular-nums whitespace-nowrap">${money(metrics.monthlyIncome)}</p>
          </div>
          <div class="px-3 py-3 min-w-0">
            <p class="flex items-center gap-1 text-[13px] text-emerald-100"><i data-lucide="arrow-up-right" class="w-4 h-4 shrink-0"></i>Chi trong tháng</p>
            <p class="mt-0.5 text-[clamp(0.95rem,4.4vw,1.125rem)] font-bold tabular-nums whitespace-nowrap">${money(metrics.monthlyExpense)}</p>
          </div>
        </div>
        ${
          metrics.monthlyIncome > 0
            ? `<p class="px-4 py-2.5 border-t border-white/15 bg-black/10 text-center text-[13px] text-emerald-100">${
                savingRate >= 0
                  ? `Để dành được <b class="font-bold text-white">${savingRate}%</b> thu nhập tháng này`
                  : 'Tháng này đang chi nhiều hơn thu'
              }</p>`
            : ''
        }
      </section>

      <!-- One-Line Natural Language Quick Add Bar (BR-NLP-*) -->
      <section id="dashboard-quick-add">
        <form id="dashboard-quick-add-form" class="flex items-stretch gap-2 p-1.5 bg-white border border-slate-200/80 rounded-[6px] shadow-card focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-600/20 transition" novalidate>
          <span class="pl-2 flex items-center text-emerald-700 shrink-0"><i data-lucide="zap" class="w-5 h-5"></i></span>
          <input
            id="dashboard-quick-add-input"
            type="text"
            autocomplete="off"
            enterkeyhint="done"
            value="${escapeHtml(quickAddDraft)}"
            placeholder="Ghi nhanh: cf sáng 35k -tm"
            aria-label="Nhập giao dịch nhanh một dòng"
            class="flex-1 min-w-0 min-h-[44px] h-11 px-1 bg-transparent text-base text-slate-900 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            id="dashboard-quick-add-submit"
            type="submit"
            disabled
            class="min-h-[44px] min-w-[44px] h-11 px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-100 disabled:text-slate-500 text-white text-[15px] font-semibold active:scale-95 transition shrink-0"
          >Lưu</button>
        </form>
        <div id="dashboard-quick-add-preview" aria-live="polite"></div>
      </section>

      ${renderSafeSpendCardHtml(safeSpend, isHidden, canNavigate)}

      ${renderSubscriptionBannerHtml(dueSubscriptions, isHidden)}

      <!-- Wallets Strip -->
      <section>
        ${renderSectionHeaderHtml('Ví của bạn')}
        <div class="-mx-4 px-4 flex gap-3 overflow-x-auto snap-x scroll-px-4 pb-1 no-scrollbar" id="dashboard-wallets-strip">
          ${wallets
            .map((wallet) => {
              const style = resolveColorStyle(wallet.color, wallet.color);
              return `
                <button
                  type="button"
                  data-wallet-id="${escapeHtml(wallet.id)}"
                  class="shrink-0 snap-start min-w-[148px] max-w-[240px] text-left rounded-[6px] p-3.5 bg-white border border-slate-200/80 shadow-card active:scale-95 transition"
                >
                  <span class="flex items-center gap-2 min-w-0">
                    <span class="w-8 h-8 shrink-0 rounded-[6px] flex items-center justify-center ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
                      <i data-lucide="${escapeHtml(wallet.icon || 'wallet')}" class="w-4 h-4"></i>
                    </span>
                    <span class="text-[13px] font-medium text-slate-600 truncate">${escapeHtml(wallet.name)}</span>
                  </span>
                  <span class="mt-2 block text-base font-bold tabular-nums whitespace-nowrap text-slate-900">${money(walletBalances.get(wallet.id))}</span>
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
            <section>
              ${renderSectionHeaderHtml('Chi nhiều nhất', canNavigate ? 'go-report' : '', 'Báo cáo')}
              <div class="bg-white border border-slate-200/80 rounded-[6px] p-4 shadow-card space-y-4">
                ${topBreakdown
                  .map((item) => {
                    const cat = resolveCategory(item.category ?? item.categoryId, categoryMap, TRANSACTION_TYPES.EXPENSE);
                    const pct = Math.max(0, Math.min(100, Math.round(Number(item.percentage) || 0)));
                    const style = resolveColorStyle(cat.color, cat.chartHex);
                    return `
                      <div class="flex items-center gap-3">
                        <span class="w-9 h-9 rounded-[6px] flex items-center justify-center shrink-0 ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
                          <i data-lucide="${escapeHtml(cat.icon || 'tag')}" class="w-4 h-4"></i>
                        </span>
                        <div class="min-w-0 flex-1 space-y-1.5">
                          <div class="flex items-baseline justify-between gap-2">
                            <span class="min-w-0 truncate text-[15px] font-medium text-slate-800">${escapeHtml(cat.name)}</span>
                            <span class="shrink-0 text-[15px] font-bold text-slate-900 tabular-nums">${money(item.amount)}</span>
                          </div>
                          <div class="flex items-center gap-2">
                            <div class="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden">
                              <div class="h-full rounded-full" style="width: ${pct}%; ${escapeHtml(style.barStyle)}"></div>
                            </div>
                            <span class="w-9 text-right text-[13px] text-slate-500 tabular-nums">${pct}%</span>
                          </div>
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

      <!-- Recent Transactions -->
      <section>
        ${renderSectionHeaderHtml('Giao dịch gần đây', canNavigate && recentTransactions.length ? 'go-transactions' : '', 'Xem tất cả')}
        ${
          recentTransactions.length > 0
            ? renderRecentTransactionsHtml(recentTransactions, { categoryMap, walletMap, purposeMap, isHidden })
            : `<div class="bg-white border border-dashed border-slate-300 rounded-[6px] p-6 text-center space-y-3">
                <div class="space-y-1">
                  <p class="text-base font-bold text-slate-800">Tháng này chưa có giao dịch</p>
                  <p class="text-[15px] text-slate-600">Ghi khoản thu hoặc chi đầu tiên để theo dõi dòng tiền.</p>
                </div>
                <button
                  type="button"
                  data-action="add-tx"
                  class="min-h-[44px] h-11 inline-flex items-center gap-1.5 px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 text-white text-[15px] font-semibold active:scale-95 transition"
                >
                  <i data-lucide="plus" class="w-4 h-4"></i>
                  <span>Thêm giao dịch</span>
                </button>
              </div>`
        }
      </section>
    </div>
  `;

  isQuickAddSubmitting = false;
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
      // Hướng dẫn cú pháp chỉ hiện khi đang gõ để màn Tổng quan gọn.
      quickAddPreviewEl.innerHTML =
        document.activeElement === quickAddInput
          ? `
        <p class="pt-2 text-[13px] text-slate-600 leading-relaxed">
          Gõ <b>+</b> cho khoản thu, <b>-tm</b> hoặc <b>-bank</b> để chọn ví, <b>@nơi mua</b>,
          <b>mục đích:</b> để gắn quỹ, dấu phẩy để tách nhiều món.
        </p>
      `
          : '';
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
        <div class="mt-2 rounded-[6px] p-3 bg-amber-50 border border-amber-200/80 text-amber-800 text-[13px] flex items-start gap-2">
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
      : 'bg-emerald-50/60 border-emerald-200/90';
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
      <div class="mt-2 rounded-[6px] p-3 border ${boxToneClass} space-y-2">
        <div class="flex items-start justify-between gap-2">
          <p class="min-w-0 break-words text-[15px] font-semibold text-slate-900 leading-snug">${escapeHtml(previewSummary)}</p>
          <span class="px-2 py-0.5 rounded-[6px] ${typeBadgeClass} text-[13px] font-semibold shrink-0 whitespace-nowrap">
            ${isIncome ? 'Thu nhập' : 'Chi tiêu'}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-1.5 text-[13px]">
          <span class="inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-[6px] bg-white border border-slate-200 text-slate-700 font-medium">
            <i data-lucide="wallet" class="w-3.5 h-3.5 text-emerald-700"></i>
            <span class="truncate">${escapeHtml(resolvedWallet.name)}</span>
          </span>
          <span class="inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-[6px] bg-white border border-slate-200 text-slate-700 font-medium">
            <i data-lucide="${escapeHtml(resolvedCat.icon || 'tag')}" class="w-3.5 h-3.5 text-slate-600"></i>
            <span class="truncate">${escapeHtml(resolvedCat.name)}</span>
          </span>
          ${
            resolvedPurpose
              ? `<span class="inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-[6px] bg-white border border-emerald-200 text-emerald-800 font-semibold">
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

  bindMonthSwitcher(container, activeMonthKey, (nextMonthKey) => {
    if (typeof callbacks.onMonthChange === 'function') {
      callbacks.onMonthChange(nextMonthKey);
      return;
    }
    fallbackMonthKey = nextMonthKey;
    renderDashboardView(container, { ...state, selectedMonth: nextMonthKey }, callbacks);
  });

  quickAddInput?.addEventListener('input', (event) => {
    quickAddDraft = event.target.value || '';
    updateQuickAddPreview();
  });
  quickAddInput?.addEventListener('focus', updateQuickAddPreview);
  quickAddInput?.addEventListener('blur', updateQuickAddPreview);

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

    // Lưu xong màn hình được vẽ lại ngay, nên xóa nháp trước và chỉ trả lại khi lưu lỗi.
    const submittedDraft = quickAddDraft;
    quickAddDraft = '';
    try {
      await quickSaveCallback(parsed.parsedTx);
      if (quickAddInput) {
        quickAddInput.value = '';
        quickAddInput.disabled = false;
      }
      isQuickAddSubmitting = false;
      updateQuickAddPreview();
    } catch {
      quickAddDraft = submittedDraft;
      isQuickAddSubmitting = false;
      if (quickAddInput) {
        quickAddInput.disabled = false;
      }
      updateQuickAddPreview();
    }
  });

  const bindAction = (action, handler) => {
    container.querySelector(`[data-action="${action}"]`)?.addEventListener('click', handler);
  };
  bindAction('go-budgets', () => callbacks.onNavigate?.('plan', 'budgets'));
  bindAction('go-report-radar', () => callbacks.onNavigate?.('report', 'radar'));
  bindAction('go-report', () => callbacks.onNavigate?.('report'));
  bindAction('go-transactions', () => callbacks.onNavigate?.('transactions'));
  bindAction('add-tx', () => callbacks.onAddTransaction?.());

  container.querySelectorAll('[data-wallet-id]').forEach((card) => {
    card.addEventListener('click', () => callbacks.onOpenWallet?.(card.getAttribute('data-wallet-id')));
  });
  container.querySelectorAll('[data-tx-open]').forEach((row) => {
    row.addEventListener('click', () => callbacks.onEditTransaction?.(row.getAttribute('data-tx-open')));
  });

  updateQuickAddPreview();
  refreshLucideIcons();
}
