import {
  TRANSACTION_TYPES,
  DEFAULT_CATEGORIES,
  DEFAULT_WALLETS,
  calculateDashboardMetrics,
  calculateCategoryBreakdown,
} from '../rules/finance.rules.js';
import {
  formatCurrencyVND,
  getCurrentMonthKey,
  formatMonthLabel,
} from '../rules/format.rules.js';
import { detectRecurringSubscriptions, aggregateMicroLeakages } from '../rules/leakage.rules.js';

const FALLBACK_CHART_PALETTE = [
  '#4f46e5',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#8b5cf6',
  '#14b8a6',
  '#ec4899',
];

let donutChartInstance = null;
let trendChartInstance = null;
let activeReportType = TRANSACTION_TYPES.EXPENSE;
let localSelectedMonth = null;

/**
 * Escape HTML special characters to prevent XSS in template strings.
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
 * Destroy existing Chart.js instances before re-rendering canvases.
 */
function destroyCharts() {
  if (donutChartInstance && typeof donutChartInstance.destroy === 'function') {
    donutChartInstance.destroy();
    donutChartInstance = null;
  }
  if (trendChartInstance && typeof trendChartInstance.destroy === 'function') {
    trendChartInstance.destroy();
    trendChartInstance = null;
  }
}

/**
 * Shift a YYYY-MM month key by deltaMonths.
 * @param {string} monthKey
 * @param {number} deltaMonths
 * @returns {string}
 */
function shiftMonthKey(monthKey, deltaMonths) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  const baseDate = match
    ? new Date(Number(match[1]), Number(match[2]) - 1 + deltaMonths, 1)
    : new Date();
  if (!match) {
    baseDate.setMonth(baseDate.getMonth() + deltaMonths);
  }
  return getCurrentMonthKey(baseDate);
}

/**
 * Build an ordered array of N consecutive YYYY-MM month keys ending at endMonthKey.
 * @param {string} endMonthKey
 * @param {number} count
 * @returns {string[]}
 */
function getTrailingMonthKeys(endMonthKey, count = 6) {
  const keys = [];
  for (let offset = -(count - 1); offset <= 0; offset += 1) {
    keys.push(shiftMonthKey(endMonthKey, offset));
  }
  return keys;
}

/**
 * Format short month label like "T12/26" for chart axis ticks.
 * @param {string} monthKey
 * @returns {string}
 */
function formatShortMonthTick(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  if (!match) return monthKey;
  return `T${Number(match[2])}/${match[1].slice(-2)}`;
}

/**
 * Extract YYYY-MM from a transaction date field defensively.
 * @param {object} tx
 * @returns {string}
 */
function getTxMonthKey(tx) {
  const rawDate = String(tx?.date || tx?.createdAt || '');
  const isoPrefix = /^(\d{4}-\d{2})/.exec(rawDate);
  if (isoPrefix) return isoPrefix[1];
  const parsed = new Date(rawDate);
  if (!Number.isNaN(parsed.getTime())) {
    return getCurrentMonthKey(parsed);
  }
  return '';
}

/**
 * Resolve category metadata from breakdown item or defaults.
 * @param {object} item
 * @param {Array} categories
 * @param {number} index
 * @returns {{ id: string, name: string, icon: string, chartHex: string, colorClass: string }}
 */
function resolveCategoryMeta(item, categories, index) {
  const rawCat = item?.category && typeof item.category === 'object' ? item.category : null;
  const rawId = rawCat?.id || item?.categoryId || (typeof item?.category === 'string' ? item.category : '');
  const matched = categories.find((c) => c.id === rawId) || rawCat || {};
  const hex =
    matched.chartHex && /^#/.test(matched.chartHex)
      ? matched.chartHex
      : FALLBACK_CHART_PALETTE[index % FALLBACK_CHART_PALETTE.length];

  return {
    id: matched.id || rawId || `cat-${index}`,
    name: matched.name || item?.name || 'Khác',
    icon: matched.icon || 'tag',
    chartHex: hex,
    colorClass: matched.color && !/^#/.test(matched.color) ? matched.color : 'bg-slate-100 text-slate-600',
  };
}

/**
 * Compute per-wallet inflow, outflow, and net cashflow for a given month.
 * @param {Array} transactions
 * @param {Array} wallets
 * @param {string} monthKey
 */
function buildWalletCashflowSummary(transactions, wallets, monthKey) {
  const map = new Map();
  wallets.forEach((w) => {
    map.set(w.id, {
      wallet: w,
      income: 0,
      expense: 0,
      count: 0,
    });
  });

  transactions.forEach((tx) => {
    if (getTxMonthKey(tx) !== monthKey) return;
    const wId = tx?.walletId || tx?.wallet?.id || wallets[0]?.id;
    if (!map.has(wId)) {
      map.set(wId, {
        wallet: { id: wId, name: tx?.wallet?.name || 'Ví khác', icon: 'wallet', color: 'bg-slate-100 text-slate-600' },
        income: 0,
        expense: 0,
        count: 0,
      });
    }
    const entry = map.get(wId);
    const amount = Number(tx?.amount) || 0;
    if (tx?.type === TRANSACTION_TYPES.INCOME) {
      entry.income += amount;
    } else {
      entry.expense += amount;
    }
    entry.count += 1;
  });

  return Array.from(map.values());
}

/**
 * Render the Subscription & Micro-Leakage Radar block (BR-LEAK-*).
 * @param {Array<object>} transactions
 * @param {boolean} hidden
 * @returns {string}
 */
function renderLeakageRadarHtml(transactions, hidden) {
  const subscriptions = detectRecurringSubscriptions(transactions, new Date());
  const leaks = aggregateMicroLeakages(transactions, new Date());
  const money = (amount) => escapeHtml(hidden ? '•••••••• ₫' : formatCurrencyVND(amount));

  const subsHtml = subscriptions.length
    ? subscriptions
        .map((sub) => {
          const overdue = sub.daysUntilNext < 0;
          const badge = sub.isDueSoon
            ? `<span class="inline-flex items-center shrink-0 whitespace-nowrap h-6 px-2 rounded-[6px] text-[13px] font-semibold ${
                sub.daysUntilNext <= 2 ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-700'
              }">${overdue ? 'Quá hạn' : sub.daysUntilNext === 0 ? 'Hôm nay' : `Còn ${sub.daysUntilNext} ngày`}</span>`
            : `<span class="inline-flex items-center shrink-0 whitespace-nowrap h-6 px-2 rounded-[6px] text-[13px] font-medium bg-slate-100 text-slate-600">Còn ${sub.daysUntilNext} ngày</span>`;
          const cycleLabel = sub.cycleDays <= 10 ? 'Hàng tuần' : 'Hàng tháng';
          const [y, m, d] = sub.nextExpectedDate.split('-');
          return `
            <div class="p-4 rounded-[6px] border ${sub.isDueSoon ? 'border-amber-200 bg-amber-50/40' : 'border-slate-100 bg-slate-50/80'}">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(sub.name)}</p>
                  <p class="text-[13px] text-slate-500">${cycleLabel} · ${sub.count} lần ghi nhận</p>
                </div>
                <p class="text-base font-bold text-slate-900 tabular-nums shrink-0 whitespace-nowrap">${money(sub.avgAmount)}</p>
              </div>
              <div class="flex items-center justify-between gap-3 mt-2">
                <p class="min-w-0 text-[13px] text-slate-500">Dự kiến trừ tiếp: <strong class="text-slate-700">${d}/${m}/${y}</strong></p>
                ${badge}
              </div>
            </div>`;
        })
        .join('')
    : `<p class="text-[15px] text-slate-500">Chưa phát hiện khoản chi định kỳ nào trong 90 ngày qua.</p>`;

  const leaksHtml = leaks.length
    ? leaks
        .map(
          (leak) => `
            <div class="p-4 rounded-[6px] border border-rose-100 bg-rose-50/40">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(leak.keywordLabel)}</p>
                  <p class="text-[13px] text-slate-500">${leak.count30d} lần · TB ${money(leak.avgPerTime)}/lần</p>
                </div>
                <p class="text-base font-bold text-slate-900 tabular-nums shrink-0 whitespace-nowrap">${money(leak.total30d)}</p>
              </div>
              <p class="text-[15px] font-bold text-rose-600 mt-2">Tương đương ${money(leak.annualizedImpact)} / năm</p>
            </div>`
        )
        .join('')
    : `<p class="text-[15px] text-slate-500">Chưa có nhóm chi lặt vặt nào lặp từ 4 lần trở lên trong 30 ngày qua.</p>`;

  return `
      <section id="report-leakage-radar" class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">Radar Rò Rỉ Tiền &amp; Định Kỳ</h2>
          <p class="text-[13px] text-slate-500">Tự động quét 90 ngày giao dịch, gồm cả món lẻ trong hóa đơn tách món</p>
        </div>
        <div class="space-y-3">
          <h3 class="text-[15px] font-bold text-slate-800">Chi phí định kỳ phát hiện tự động</h3>
          ${subsHtml}
        </div>
        <div class="space-y-3 pt-1">
          <h3 class="text-[15px] font-bold text-slate-800">Top Rò Rỉ Vi Mô (30 ngày qua)</h3>
          ${leaksHtml}
        </div>
      </section>
  `;
}

/**
 * Render the interactive Reports & Analytics view.
 * @param {HTMLElement} container
 * @param {object} state
 * @param {object} callbacks
 */
export function renderReportView(container, state = {}, callbacks = {}) {
  if (!container) return;

  destroyCharts();

  const transactions = Array.isArray(state.transactions) ? state.transactions : [];
  const categories =
    Array.isArray(state.categories) && state.categories.length > 0 ? state.categories : DEFAULT_CATEGORIES;
  const wallets = Array.isArray(state.wallets) && state.wallets.length > 0 ? state.wallets : DEFAULT_WALLETS;
  const currentSystemMonth = getCurrentMonthKey(new Date());
  const activeMonth = state.selectedMonth || localSelectedMonth || currentSystemMonth;
  localSelectedMonth = activeMonth;

  const isBalanceHidden = Boolean(state.isBalanceHidden);
  const formatMaybeHidden = (amount) => (isBalanceHidden ? '•••••••• ₫' : formatCurrencyVND(amount));

  const metrics = calculateDashboardMetrics(transactions, activeMonth) || {
    totalBalance: 0,
    monthlyIncome: 0,
    monthlyExpense: 0,
    savingRate: 0,
  };
  const netCashflow = (Number(metrics.monthlyIncome) || 0) - (Number(metrics.monthlyExpense) || 0);
  const savingRateValue = Number(metrics.savingRate) || 0;

  const breakdown = calculateCategoryBreakdown(transactions, activeReportType, activeMonth) || [];
  const breakdownTotal = breakdown.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);

  // Count transactions per category for the active month & type
  const categoryTxCountMap = new Map();
  transactions.forEach((tx) => {
    if (getTxMonthKey(tx) !== activeMonth) return;
    if (tx?.type !== activeReportType) return;
    const cid = tx?.categoryId || tx?.category?.id || tx?.category || '';
    categoryTxCountMap.set(cid, (categoryTxCountMap.get(cid) || 0) + 1);
  });

  const trailingMonths = getTrailingMonthKeys(activeMonth, 6);
  const trendSeries = trailingMonths.map((mk) => {
    const m = calculateDashboardMetrics(transactions, mk) || {};
    return {
      monthKey: mk,
      label: formatShortMonthTick(mk),
      income: Number(m.monthlyIncome) || 0,
      expense: Number(m.monthlyExpense) || 0,
    };
  });

  const walletFlows = buildWalletCashflowSummary(transactions, wallets, activeMonth);
  const isExpenseTab = activeReportType === TRANSACTION_TYPES.EXPENSE;

  container.innerHTML = `
    <div class="space-y-5 pb-24">
      <!-- Header & Month Switcher -->
      <section class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-lg font-bold text-slate-900 tracking-tight">Báo cáo &amp; Phân tích</h1>
          <p class="text-[13px] text-slate-500 mt-0.5">Theo dõi cơ cấu danh mục và xu hướng dòng tiền</p>
        </div>

        <div class="flex items-center gap-1.5 bg-white border border-slate-200 rounded-[6px] p-1 shadow-sm">
          <button
            type="button"
            data-report-action="prev-month"
            aria-label="Tháng trước"
            class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition"
          >
            <i data-lucide="chevron-left" class="w-4 h-4"></i>
          </button>
          <button
            type="button"
            data-report-action="current-month"
            title="Về tháng hiện tại"
            class="min-h-[44px] h-11 px-3 py-1 rounded-[6px] text-[15px] font-semibold text-slate-800 hover:bg-slate-100 active:scale-95 transition whitespace-nowrap"
          >
            ${escapeHtml(formatMonthLabel(activeMonth))}
          </button>
          <button
            type="button"
            data-report-action="next-month"
            aria-label="Tháng sau"
            class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition"
          >
            <i data-lucide="chevron-right" class="w-4 h-4"></i>
          </button>
        </div>
      </section>

      <!-- KPI Summary Cards -->
      <section class="grid grid-cols-2 gap-3">
        <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[13px] font-medium text-slate-500">Tổng thu tháng</span>
            <span class="w-8 h-8 shrink-0 rounded-[6px] bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <i data-lucide="arrow-down-left" class="w-4 h-4"></i>
            </span>
          </div>
          <p class="text-[clamp(0.875rem,4.2vw,1.125rem)] font-bold tabular-nums text-emerald-600 mt-2 whitespace-nowrap">${escapeHtml(formatMaybeHidden(metrics.monthlyIncome))}</p>
        </div>

        <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[13px] font-medium text-slate-500">Tổng chi tháng</span>
            <span class="w-8 h-8 shrink-0 rounded-[6px] bg-rose-50 text-rose-600 flex items-center justify-center">
              <i data-lucide="arrow-up-right" class="w-4 h-4"></i>
            </span>
          </div>
          <p class="text-[clamp(0.875rem,4.2vw,1.125rem)] font-bold tabular-nums text-rose-600 mt-2 whitespace-nowrap">${escapeHtml(formatMaybeHidden(metrics.monthlyExpense))}</p>
        </div>

        <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[13px] font-medium text-slate-500">Dòng tiền ròng</span>
            <span class="w-8 h-8 shrink-0 rounded-[6px] ${netCashflow >= 0 ? 'bg-indigo-50 text-indigo-600' : 'bg-amber-50 text-amber-600'} flex items-center justify-center">
              <i data-lucide="scale" class="w-4 h-4"></i>
            </span>
          </div>
          <p class="text-[clamp(0.875rem,4.2vw,1.125rem)] font-bold tabular-nums ${netCashflow >= 0 ? 'text-slate-900' : 'text-rose-600'} mt-2 whitespace-nowrap">
            ${netCashflow > 0 && !isBalanceHidden ? '+' : ''}${escapeHtml(formatMaybeHidden(netCashflow))}
          </p>
        </div>

        <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[13px] font-medium text-slate-500">Tỷ lệ tiết kiệm</span>
            <span class="w-8 h-8 shrink-0 rounded-[6px] bg-sky-50 text-sky-600 flex items-center justify-center">
              <i data-lucide="piggy-bank" class="w-4 h-4"></i>
            </span>
          </div>
          <p class="tabular-nums whitespace-nowrap text-base font-bold ${savingRateValue >= 20 ? 'text-emerald-600' : savingRateValue >= 0 ? 'text-slate-900' : 'text-rose-600'} mt-2">
            ${escapeHtml(`${savingRateValue.toFixed(1)}%`)}
          </p>
        </div>
      </section>

      <!-- Category Structure Donut Chart -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 class="text-lg font-bold text-slate-900">Cơ cấu theo danh mục</h2>
            <p class="text-[13px] text-slate-500">${escapeHtml(formatMonthLabel(activeMonth))}</p>
          </div>
          <div class="inline-flex bg-slate-100 p-1 rounded-[6px]">
            <button
              type="button"
              data-report-type="${TRANSACTION_TYPES.EXPENSE}"
              class="whitespace-nowrap min-h-[44px] h-11 px-3.5 py-2 rounded-[6px] text-[15px] font-semibold active:scale-95 transition ${
                isExpenseTab ? 'bg-white text-rose-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }"
            >
              Chi tiêu
            </button>
            <button
              type="button"
              data-report-type="${TRANSACTION_TYPES.INCOME}"
              class="whitespace-nowrap min-h-[44px] h-11 px-3.5 py-2 rounded-[6px] text-[15px] font-semibold active:scale-95 transition ${
                !isExpenseTab ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }"
            >
              Thu nhập
            </button>
          </div>
        </div>

        ${
          breakdown.length === 0
            ? `
            <div class="py-8 px-4 text-center rounded-[6px] bg-slate-50 border border-dashed border-slate-200">
              <div class="w-11 h-11 rounded-[6px] bg-white shadow-sm mx-auto flex items-center justify-center text-slate-400 mb-3">
                <i data-lucide="pie-chart" class="w-5 h-5"></i>
              </div>
              <p class="text-base font-bold text-slate-800">Chưa có dữ liệu ${isExpenseTab ? 'chi tiêu' : 'thu nhập'}</p>
              <p class="text-[15px] text-slate-500 mt-1">Ghi chép giao dịch trong ${escapeHtml(formatMonthLabel(activeMonth))} để xem biểu đồ phân tích.</p>
              ${
                typeof callbacks.onAddTransaction === 'function'
                  ? `<button type="button" data-report-action="add-tx" class="mt-4 min-h-[44px] h-11 inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 transition">
                      <i data-lucide="plus" class="w-4 h-4"></i>
                      Ghi chép ngay
                    </button>`
                  : ''
              }
            </div>
          `
            : `
            <div class="relative mx-auto w-56 h-56 my-2">
              <canvas id="report-donut-chart"></canvas>
              <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                <span class="text-[13px] font-medium text-slate-400 uppercase tracking-wider">
                  ${isExpenseTab ? 'Tổng chi' : 'Tổng thu'}
                </span>
                <span class="text-base font-bold tabular-nums whitespace-nowrap text-slate-900 mt-0.5 leading-tight">
                  ${escapeHtml(formatMaybeHidden(breakdownTotal))}
                </span>
              </div>
            </div>

            <!-- Category Detail Rows -->
            <div class="mt-5 space-y-3">
              ${breakdown
                .map((item, idx) => {
                  const meta = resolveCategoryMeta(item, categories, idx);
                  const pct = Number(item?.percentage) || 0;
                  const amount = Number(item?.amount) || 0;
                  const txCount = categoryTxCountMap.get(meta.id) || 0;
                  return `
                    <div class="space-y-1.5">
                      <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-2.5 min-w-0">
                          <span class="w-9 h-9 rounded-[6px] ${escapeHtml(meta.colorClass)} flex items-center justify-center shrink-0">
                            <i data-lucide="${escapeHtml(meta.icon)}" class="w-4 h-4"></i>
                          </span>
                          <div class="min-w-0">
                            <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(meta.name)}</p>
                            <p class="text-[13px] text-slate-500">${txCount > 0 ? `${txCount} giao dịch` : `${pct.toFixed(1)}% tổng số`}</p>
                          </div>
                        </div>
                        <div class="text-right shrink-0">
                          <p class="text-base font-bold text-slate-900 tabular-nums whitespace-nowrap">${escapeHtml(formatMaybeHidden(amount))}</p>
                          <p class="text-[13px] font-medium text-slate-500">${pct.toFixed(1)}%</p>
                        </div>
                      </div>
                      <div class="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          class="h-full rounded-full transition-all duration-300"
                          style="width: ${Math.min(100, Math.max(2, pct))}%; background-color: ${escapeHtml(meta.chartHex)};"
                        ></div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
        }
      </section>

      <!-- 6-Month Cashflow Trend Chart -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
        <div class="flex items-center justify-between gap-3 mb-3">
          <div class="min-w-0">
            <h2 class="text-lg font-bold text-slate-900">Xu hướng thu chi 6 tháng</h2>
            <p class="text-[13px] text-slate-500">So sánh dòng tiền qua các tháng gần đây</p>
          </div>
          <div class="flex items-center gap-3 text-[13px] font-medium text-slate-600 shrink-0">
            <span class="inline-flex items-center gap-1">
              <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>Thu
            </span>
            <span class="inline-flex items-center gap-1">
              <span class="w-2.5 h-2.5 rounded-full bg-rose-500"></span>Chi
            </span>
          </div>
        </div>
        <div class="h-52 w-full">
          <canvas id="report-trend-chart"></canvas>
        </div>
      </section>

      <!-- Subscription & Micro-Leakage Radar (BR-LEAK-*) -->
      ${renderLeakageRadarHtml(transactions, isBalanceHidden)}

      <!-- Wallet Cashflow Summary -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm">
        <div class="flex items-center justify-between gap-2 mb-3">
          <h2 class="min-w-0 truncate text-lg font-bold text-slate-900">Dòng tiền theo ví (${escapeHtml(formatShortMonthTick(activeMonth))})</h2>
          <span class="shrink-0 whitespace-nowrap text-[13px] text-slate-500">${walletFlows.length} ví</span>
        </div>
        <div class="space-y-3">
          ${walletFlows
            .map(({ wallet, income, expense, count }) => {
              const net = income - expense;
              const badgeColor =
                wallet.color && !/^#/.test(wallet.color) ? wallet.color : 'bg-indigo-50 text-indigo-600';
              return `
                <div class="flex items-center justify-between gap-3 p-3.5 rounded-[6px] bg-slate-50/80 border border-slate-100">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-9 h-9 rounded-[6px] ${escapeHtml(badgeColor)} flex items-center justify-center shrink-0">
                      <i data-lucide="${escapeHtml(wallet.icon || 'wallet')}" class="w-4 h-4"></i>
                    </span>
                    <div class="min-w-0">
                      <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(wallet.name || 'Ví')}</p>
                      <p class="text-[13px] text-slate-500">${count} giao dịch trong tháng</p>
                    </div>
                  </div>
                  <div class="text-right shrink-0">
                    <p class="text-base font-bold tabular-nums whitespace-nowrap ${net >= 0 ? 'text-emerald-600' : 'text-rose-600'}">
                      ${net > 0 && !isBalanceHidden ? '+' : ''}${escapeHtml(formatMaybeHidden(net))}
                    </p>
                    <p class="text-[13px] text-slate-500 whitespace-nowrap">
                      Thu ${escapeHtml(isBalanceHidden ? '•••' : formatCurrencyVND(income))}
                    </p>
                    <p class="text-[13px] text-slate-500 whitespace-nowrap">Chi ${escapeHtml(isBalanceHidden ? '•••' : formatCurrencyVND(expense))}</p>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    </div>
  `;

  // Initialize Chart.js instances if CDN library is loaded
  if (typeof window.Chart === 'function') {
    const donutCanvas = container.querySelector('#report-donut-chart');
    if (donutCanvas && breakdown.length > 0) {
      const labels = breakdown.map((item, idx) => resolveCategoryMeta(item, categories, idx).name);
      const dataValues = breakdown.map((item) => Number(item?.amount) || 0);
      const colors = breakdown.map((item, idx) => resolveCategoryMeta(item, categories, idx).chartHex);

      donutChartInstance = new window.Chart(donutCanvas.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels,
          datasets: [
            {
              data: dataValues,
              backgroundColor: colors,
              borderWidth: 2,
              borderColor: '#ffffff',
              hoverOffset: 6,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '70%',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const val = Number(ctx.raw) || 0;
                  const pct = breakdown[ctx.dataIndex]?.percentage ?? 0;
                  const valStr = isBalanceHidden ? '•••••• ₫' : formatCurrencyVND(val);
                  return ` ${ctx.label}: ${valStr} (${Number(pct).toFixed(1)}%)`;
                },
              },
            },
          },
        },
      });
    }

    const trendCanvas = container.querySelector('#report-trend-chart');
    if (trendCanvas) {
      trendChartInstance = new window.Chart(trendCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: trendSeries.map((s) => s.label),
          datasets: [
            {
              label: 'Thu nhập',
              data: trendSeries.map((s) => s.income),
              backgroundColor: '#10b981',
              borderRadius: 6,
              maxBarThickness: 18,
            },
            {
              label: 'Chi tiêu',
              data: trendSeries.map((s) => s.expense),
              backgroundColor: '#f43f5e',
              borderRadius: 6,
              maxBarThickness: 18,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const val = Number(ctx.raw) || 0;
                  const valStr = isBalanceHidden ? '•••••• ₫' : formatCurrencyVND(val);
                  return ` ${ctx.dataset.label}: ${valStr}`;
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { font: { size: 12 }, color: '#64748b' },
            },
            y: {
              beginAtZero: true,
              grid: { color: '#f1f5f9' },
              ticks: {
                font: { size: 12 },
                color: '#94a3b8',
                callback(value) {
                  if (isBalanceHidden) return '•••';
                  const num = Number(value) || 0;
                  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(num % 1_000_000 === 0 ? 0 : 1)}tr`;
                  if (num >= 1_000) return `${Math.round(num / 1_000)}k`;
                  return `${num}`;
                },
              },
            },
          },
        },
      });
    }
  }

  // Bind UI controls
  const updateMonth = (nextMonth) => {
    localSelectedMonth = nextMonth;
    if (typeof callbacks.onMonthChange === 'function') {
      callbacks.onMonthChange(nextMonth);
    } else {
      renderReportView(container, { ...state, selectedMonth: nextMonth }, callbacks);
    }
  };

  container.querySelector('[data-report-action="prev-month"]')?.addEventListener('click', () => {
    updateMonth(shiftMonthKey(activeMonth, -1));
  });
  container.querySelector('[data-report-action="next-month"]')?.addEventListener('click', () => {
    updateMonth(shiftMonthKey(activeMonth, 1));
  });
  container.querySelector('[data-report-action="current-month"]')?.addEventListener('click', () => {
    updateMonth(getCurrentMonthKey(new Date()));
  });

  container.querySelectorAll('[data-report-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextType = btn.getAttribute('data-report-type');
      if (nextType && nextType !== activeReportType) {
        activeReportType = nextType;
        renderReportView(container, state, callbacks);
      }
    });
  });

  container.querySelector('[data-report-action="add-tx"]')?.addEventListener('click', () => {
    callbacks.onAddTransaction?.();
  });

  window.lucide?.createIcons();
}

