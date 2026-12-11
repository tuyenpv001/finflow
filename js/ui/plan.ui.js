import {
  TRANSACTION_TYPES,
  BUDGET_THRESHOLDS,
  DEFAULT_CATEGORIES,
  DEFAULT_WALLETS,
  calculateCategoryBreakdown,
  evaluateBudgetHealth,
  evaluateGoalProgress,
  groupTransactionsByDate,
} from '../rules/finance.rules.js';
import {
  formatCurrencyVND,
  parseRawCurrencyInput,
  getCurrentMonthKey,
  formatMonthLabel,
  formatVietnameseDateHeading,
} from '../rules/format.rules.js';
import { SECURITY_POLICY } from '../rules/auth.rules.js';
import {
  PURPOSE_STATUSES,
  validatePurposePayload,
  calculatePurposeMetrics,
  calculatePurposeSubCategoryBreakdown,
  aggregatePurposeItemInsights,
} from '../rules/purpose.rules.js';
import {
  PSYCHOLOGY_DEFAULTS,
  COOLING_STATUSES,
  calculateLaborHoursEquivalent,
  evaluateCoolingItemStatus,
  calculateTotalResistedSpend,
} from '../rules/psychology.rules.js';
import { supabase } from '../config/supabase.config.js';
import { hasLegacyLocalData, migrateLocalDataToSupabase } from '../services/storage.service.js';
import { showToast } from './components.ui.js';

const PLAN_MODAL_ID = 'finflow-plan-modal';
const PURPOSE_ICON_CHOICES = [
  'flame',
  'graduation-cap',
  'dumbbell',
  'plane',
  'heart-pulse',
  'home',
  'sparkles',
  'shopping-bag',
  'laptop',
  'fish',
];
const PURPOSE_COLOR_CHOICES = [
  '#10b981',
  '#4f46e5',
  '#0ea5e9',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#ef4444',
  '#14b8a6',
];
const SUB_CATEGORY_ICON_CYCLE = [
  'tag',
  'shopping-bag',
  'package',
  'book-open',
  'wrench',
  'sparkles',
];

let activeSubTab = 'budgets';
let localPlanMonth = null;
let lastStateSubTab = null;
let selectedPurposeId = null;
let purposeChartInstance = null;
const expandedPurposeTxIds = new Set();

/**
 * Resolve the effective hourly wage from view state.
 * @param {object} state
 * @returns {number}
 */
function resolveHourlyWage(state) {
  const wage = Number(state?.hourlyWage);
  return wage > 0 ? wage : PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
}

/**
 * Render the hourly wage setting card (BR-COOL-01).
 * @param {{ hourlyWage: number }} params
 * @returns {string}
 */
function renderHourlyWageCardHtml({ hourlyWage }) {
  return `
    <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
      <div class="flex items-center gap-2.5">
        <span class="w-9 h-9 rounded-[6px] bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
          <i data-lucide="hourglass" class="w-4 h-4"></i>
        </span>
        <div class="min-w-0">
          <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Mức thu nhập theo giờ</h3>
          <p class="text-[13px] text-slate-500">Dùng để quy đổi khoản chi sang số giờ làm việc</p>
        </div>
      </div>
      <form data-hourly-wage-form class="space-y-2">
        <div id="hourly-wage-error" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-700"></div>
        <div class="flex items-stretch gap-2">
          <div class="relative flex-1 min-w-0">
            <input
              id="hourly-wage-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              aria-label="Mức thu nhập theo giờ (VNĐ)"
              value="${escapeHtml(formatCurrencyVND(hourlyWage, false).trim())}"
              class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 pl-3.5 pr-14 py-2.5 text-base font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-[13px] font-medium text-slate-400 pointer-events-none">₫/giờ</span>
          </div>
          <button
            type="submit"
            class="shrink-0 min-h-[44px] h-11 px-4 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 transition disabled:opacity-60"
          >
            Lưu
          </button>
        </div>
        <p class="text-[13px] text-slate-500">Khoản chi trên ${escapeHtml(String(PSYCHOLOGY_DEFAULTS.WARN_LABOR_HOURS_THRESHOLD))} giờ công sẽ hiện nhãn cảnh báo khi nhập giao dịch.</p>
      </form>
    </section>
  `;
}

/**
 * Render the 48h Cooling-Off Vault tab (BR-COOL-02).
 * @param {{ state: object, coolingVault: Array<object>, isBalanceHidden: boolean }} params
 * @returns {string}
 */
function renderCoolingTabHtml({ state, coolingVault, isBalanceHidden }) {
  const hourlyWage = resolveHourlyWage(state);
  const now = Date.now();
  const resisted = calculateTotalResistedSpend(coolingVault);
  const money = (value) => (isBalanceHidden ? '•••••• ₫' : formatCurrencyVND(value));

  const statusRank = { [COOLING_STATUSES.FROZEN]: 0, [COOLING_STATUSES.PURCHASED]: 1, [COOLING_STATUSES.CANCELLED_SAVED]: 2 };
  const items = coolingVault
    .filter((item) => item && typeof item === 'object')
    .slice()
    .sort((a, b) => (statusRank[a.status] ?? 3) - (statusRank[b.status] ?? 3));

  const itemsHtml = items
    .map((item) => {
      const evalResult = evaluateCoolingItemStatus(item, now);
      const labor = calculateLaborHoursEquivalent(Number(item.amount) || 0, hourlyWage);
      const isFrozen = item.status === COOLING_STATUSES.FROZEN;
      const safeId = escapeHtml(item.id);
      let badge = '';
      if (item.status === COOLING_STATUSES.CANCELLED_SAVED) {
        badge = '<span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-emerald-50 text-emerald-700 text-[13px] font-semibold">Đã chiến thắng</span>';
      } else if (item.status === COOLING_STATUSES.PURCHASED) {
        badge = '<span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-slate-100 text-slate-600 text-[13px] font-semibold">Đã mua</span>';
      } else if (evalResult.isUnlocked) {
        badge = '<span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-amber-50 text-amber-700 text-[13px] font-semibold">Đã mở khóa</span>';
      } else {
        badge = `<span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-sky-50 text-sky-700 text-[13px] font-semibold">Còn ${escapeHtml(evalResult.formattedCountdown)}</span>`;
      }

      const actions = isFrozen
        ? `
          <div class="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              data-cooling-convert="${safeId}"
              ${evalResult.isUnlocked ? '' : 'disabled'}
              title="${evalResult.isUnlocked ? 'Chuyển thành giao dịch chi tiêu' : 'Đang bị khóa trong 48 giờ'}"
              class="whitespace-nowrap min-h-[44px] h-11 rounded-[6px] border border-slate-200 text-[15px] font-semibold flex items-center justify-center gap-1.5 transition ${
                evalResult.isUnlocked
                  ? 'bg-white text-slate-700 hover:bg-slate-50 active:scale-95'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }"
            >
              <i data-lucide="${evalResult.isUnlocked ? 'shopping-cart' : 'lock'}" class="w-4 h-4"></i>
              <span>${evalResult.isUnlocked ? 'Mua thật' : 'Đang khóa'}</span>
            </button>
            <button
              type="button"
              data-cooling-cancel="${safeId}"
              class="whitespace-nowrap min-h-[44px] h-11 rounded-[6px] bg-emerald-600 text-white text-[15px] font-semibold hover:bg-emerald-700 active:scale-95 transition flex items-center justify-center gap-1.5"
            >
              <i data-lucide="trophy" class="w-4 h-4"></i>
              <span>Tôi đã chiến thắng</span>
            </button>
          </div>`
        : '';

      return `
        <article class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-2">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h4 class="text-base font-bold text-slate-900 truncate">${escapeHtml(item.itemName || 'Món chưa đặt tên')}</h4>
              ${item.reason ? `<p class="text-[13px] text-slate-500 break-words">${escapeHtml(item.reason)}</p>` : ''}
            </div>
            <button
              type="button"
              data-cooling-delete="${safeId}"
              aria-label="Xóa khỏi kho đóng băng"
              class="w-11 h-11 min-w-[44px] -mt-1 -mr-1 rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center shrink-0 transition"
            >
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="text-base font-bold text-slate-900 tabular-nums whitespace-nowrap">${escapeHtml(money(Number(item.amount) || 0))}</span>
            ${badge}
          </div>
          ${labor.hours > 0 ? `<p class="text-[13px] text-amber-700">Tương đương ${escapeHtml(String(labor.hours))} giờ làm việc của bạn</p>` : ''}
          ${actions}
        </article>
      `;
    })
    .join('');

  return `
    <div class="space-y-5">
      <section class="bg-gradient-to-br from-emerald-600 to-teal-600 rounded-[6px] p-4 text-white shadow-sm">
        <p class="text-[13px] text-emerald-50 font-medium">Tổng tiền giữ lại được nhờ kiềm chế</p>
        <p class="text-2xl font-bold tabular-nums mt-1">${escapeHtml(money(resisted.totalSavedAmount))}</p>
        <p class="text-[13px] text-emerald-50 mt-1">${escapeHtml(String(resisted.resistedCount))} lần bạn đã thắng cám dỗ</p>
      </section>

      ${renderHourlyWageCardHtml({ hourlyWage })}

      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div class="flex items-center gap-2.5">
          <span class="w-9 h-9 rounded-[6px] bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
            <i data-lucide="snowflake" class="w-4 h-4"></i>
          </span>
          <div class="min-w-0">
            <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Kho đóng băng 48 giờ</h3>
            <p class="text-[13px] text-slate-500">Muốn mua bốc đồng? Cất vào đây, 48 giờ sau hãy quyết định</p>
          </div>
        </div>
        <form data-cooling-form class="space-y-3">
          <div id="cooling-form-error" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-700"></div>
          <input
            id="cooling-name-input"
            type="text"
            maxlength="100"
            autocomplete="off"
            placeholder="Món muốn mua (VD: Tai nghe mới)"
            aria-label="Tên món muốn mua"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <input
            id="cooling-amount-input"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            placeholder="Giá dự kiến (VNĐ)"
            aria-label="Giá dự kiến"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base font-bold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <input
            id="cooling-reason-input"
            type="text"
            maxlength="200"
            autocomplete="off"
            placeholder="Lý do muốn mua (tuỳ chọn)"
            aria-label="Lý do muốn mua"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p id="cooling-labor-preview" class="hidden text-[13px] font-medium text-amber-700"></p>
          <button
            type="submit"
            class="w-full min-h-[44px] h-11 rounded-[6px] bg-sky-600 text-white text-[15px] font-semibold hover:bg-sky-700 active:scale-95 transition flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            <i data-lucide="snowflake" class="w-4 h-4"></i>
            <span>Đóng băng 48 giờ</span>
          </button>
        </form>
      </section>

      <section class="space-y-3">
        <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Danh sách đã đóng băng</h3>
        ${
          itemsHtml
            ? `<div class="flex flex-col gap-3">${itemsHtml}</div>`
            : '<div class="bg-white rounded-[6px] border border-dashed border-slate-300 p-4 text-center text-[15px] text-slate-500">Kho đang trống. Lần tới muốn mua gì bốc đồng, hãy cất vào đây trước.</div>'
        }
      </section>
    </div>
  `;
}

/**
 * Bind events for the hourly wage form and the cooling vault tab.
 * @param {HTMLElement} container
 * @param {object} state
 * @param {object} callbacks
 */
function bindCoolingAndWageEvents(container, state, callbacks) {
  const coolingVault = Array.isArray(state.coolingVault) ? state.coolingVault : [];
  const hourlyWage = resolveHourlyWage(state);

  const wageForm = container.querySelector('[data-hourly-wage-form]');
  if (wageForm) {
    const wageInput = wageForm.querySelector('#hourly-wage-input');
    attachCurrencyInputMask(wageInput);
    wageForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorBox = wageForm.querySelector('#hourly-wage-error');
      const submitBtn = wageForm.querySelector('button[type="submit"]');
      const value = parseRawCurrencyInput(wageInput?.value || '');
      if (value <= 0) {
        if (errorBox) {
          errorBox.textContent = 'Mức thu nhập theo giờ phải lớn hơn 0.';
          errorBox.classList.remove('hidden');
        }
        return;
      }
      errorBox?.classList.add('hidden');
      if (submitBtn) submitBtn.disabled = true;
      try {
        await callbacks.onSaveHourlyWage?.(value);
      } catch (err) {
        if (errorBox) {
          errorBox.textContent = err?.message || 'Không thể lưu mức thu nhập theo giờ.';
          errorBox.classList.remove('hidden');
        }
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  const coolingForm = container.querySelector('[data-cooling-form]');
  if (coolingForm) {
    const nameInput = coolingForm.querySelector('#cooling-name-input');
    const amountInput = coolingForm.querySelector('#cooling-amount-input');
    const reasonInput = coolingForm.querySelector('#cooling-reason-input');
    const laborPreview = coolingForm.querySelector('#cooling-labor-preview');
    attachCurrencyInputMask(amountInput);
    amountInput?.addEventListener('input', () => {
      const labor = calculateLaborHoursEquivalent(parseRawCurrencyInput(amountInput.value), hourlyWage);
      if (laborPreview) {
        laborPreview.textContent = labor.hours > 0 ? labor.formattedLabel : '';
        laborPreview.classList.toggle('hidden', labor.hours <= 0);
      }
    });

    coolingForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorBox = coolingForm.querySelector('#cooling-form-error');
      const submitBtn = coolingForm.querySelector('button[type="submit"]');
      const itemName = (nameInput?.value || '').trim();
      const amount = parseRawCurrencyInput(amountInput?.value || '');
      if (!itemName || amount <= 0) {
        if (errorBox) {
          errorBox.textContent = 'Vui lòng nhập tên món và giá dự kiến lớn hơn 0.';
          errorBox.classList.remove('hidden');
        }
        return;
      }
      errorBox?.classList.add('hidden');
      if (submitBtn) submitBtn.disabled = true;
      try {
        await callbacks.onCreateCoolingItem?.({
          itemName,
          amount,
          reason: (reasonInput?.value || '').trim(),
          note: (reasonInput?.value || '').trim(),
          status: COOLING_STATUSES.FROZEN,
        });
      } catch (err) {
        if (errorBox) {
          errorBox.textContent = err?.message || 'Không thể đóng băng món này.';
          errorBox.classList.remove('hidden');
        }
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  container.querySelectorAll('[data-cooling-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const itemId = btn.getAttribute('data-cooling-cancel');
      if (itemId) callbacks.onUpdateCoolingItemStatus?.(itemId, COOLING_STATUSES.CANCELLED_SAVED);
    });
  });

  container.querySelectorAll('[data-cooling-convert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const itemId = btn.getAttribute('data-cooling-convert');
      const item = coolingVault.find((entry) => entry && entry.id === itemId);
      if (!item) return;
      // BR-COOL-02: khóa chuyển giao dịch khi chưa đủ 48 giờ (kiểm tra lại ở thời điểm bấm).
      if (!evaluateCoolingItemStatus(item, Date.now()).isUnlocked) return;
      callbacks.onAddTransaction?.({
        defaultAmount: Number(item.amount) || 0,
        defaultNote: item.itemName || '',
        onSaved: () => callbacks.onUpdateCoolingItemStatus?.(itemId, COOLING_STATUSES.PURCHASED),
      });
    });
  });

  container.querySelectorAll('[data-cooling-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const itemId = btn.getAttribute('data-cooling-delete');
      if (itemId) callbacks.onDeleteCoolingItem?.(itemId);
    });
  });
}

/**
 * Destroy active Purpose breakdown Chart.js instance if present.
 */
function destroyPurposeChart() {
  if (purposeChartInstance && typeof purposeChartInstance.destroy === 'function') {
    purposeChartInstance.destroy();
    purposeChartInstance = null;
  }
}

/**
 * Escape HTML special characters for safe template interpolation.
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
 * Remove any existing plan modal from the DOM and restore scroll.
 */
function cleanupPlanModal() {
  const existing = document.getElementById(PLAN_MODAL_ID);
  if (existing) {
    existing.remove();
  }
  document.body.classList.remove('overflow-hidden');
}

/**
 * Bind live VND currency formatting to a text input element.
 * @param {HTMLInputElement|null} inputEl
 */
function attachCurrencyInputMask(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('input', () => {
    const num = parseRawCurrencyInput(inputEl.value);
    inputEl.value = num > 0 ? formatCurrencyVND(num, false).trim() : '';
  });
}

/**
 * Return UI badge & bar styles mapped to evaluateBudgetHealth status.
 * @param {'safe'|'warning'|'danger'|'exceeded'} status
 */
function getBudgetStatusStyle(status) {
  switch (status) {
    case 'exceeded':
      return {
        label: 'Vượt hạn mức',
        badgeClass: 'bg-rose-100 text-rose-700 border-rose-200',
        barColor: 'bg-rose-600',
        textClass: 'text-rose-600',
      };
    case 'danger':
      return {
        label: `Nguy hiểm (>=${BUDGET_THRESHOLDS.DANGER_PERCENT}%)`,
        badgeClass: 'bg-orange-100 text-orange-700 border-orange-200',
        barColor: 'bg-orange-500',
        textClass: 'text-orange-600',
      };
    case 'warning':
      return {
        label: `Cảnh báo (>=${BUDGET_THRESHOLDS.WARNING_PERCENT}%)`,
        badgeClass: 'bg-amber-100 text-amber-700 border-amber-200',
        barColor: 'bg-amber-500',
        textClass: 'text-amber-600',
      };
    default:
      return {
        label: 'An toàn',
        badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
        barColor: 'bg-emerald-500',
        textClass: 'text-emerald-600',
      };
  }
}

/**
 * Open Budget Create/Edit Modal.
 */
function openBudgetModal({ categories, activeMonth, existingBudget = null, onSaveBudget }) {
  cleanupPlanModal();

  const expenseCategories = categories.filter((c) => !c.type || c.type === TRANSACTION_TYPES.EXPENSE);
  const initialCategoryId = existingBudget?.categoryId || expenseCategories[0]?.id || '';
  const initialLimit = Number(existingBudget?.limit || existingBudget?.amount) || 0;

  const modal = document.createElement('div');
  modal.id = PLAN_MODAL_ID;
  modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4';
  modal.innerHTML = `
    <div class="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-t-[6px] sm:rounded-[6px] shadow-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">
            ${existingBudget ? 'Cập nhật ngân sách' : 'Thiết lập ngân sách mới'}
          </h3>
          <p class="text-[13px] text-slate-500">${escapeHtml(formatMonthLabel(activeMonth))}</p>
        </div>
        <button type="button" data-modal-close aria-label="Đóng" class="w-11 h-11 shrink-0 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200 active:scale-95 transition">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <form id="budget-modal-form" class="space-y-4">
        <div id="budget-modal-error" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-700"></div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="budget-category-select">Danh mục chi tiêu</label>
          <select
            id="budget-category-select"
            ${existingBudget ? 'disabled' : ''}
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 bg-slate-50 px-3 py-2.5 text-base font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-70"
          >
            ${expenseCategories
              .map(
                (cat) => `
                  <option value="${escapeHtml(cat.id)}" ${cat.id === initialCategoryId ? 'selected' : ''}>
                    ${escapeHtml(cat.name)}
                  </option>
                `
              )
              .join('')}
          </select>
        </div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="budget-limit-input">Hạn mức chi tiêu (VNĐ)</label>
          <div class="relative">
            <input
              id="budget-limit-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              placeholder="Ví dụ: 3.000.000"
              value="${initialLimit > 0 ? escapeHtml(formatCurrencyVND(initialLimit, false).trim()) : ''}"
              class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <span class="absolute right-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-slate-400">₫</span>
          </div>
          <div class="flex flex-wrap gap-2 mt-2">
            ${[1_000_000, 2_000_000, 5_000_000, 10_000_000]
              .map(
                (preset) => `
                  <button
                    type="button"
                    data-budget-preset="${preset}"
                    class="min-h-[44px] h-11 px-3 py-2 rounded-[6px] bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 active:scale-95 text-[15px] font-semibold text-slate-600 transition"
                  >
                    ${preset / 1_000_000}tr
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="flex items-center gap-2 pt-1">
          <button type="button" data-modal-close class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] border border-slate-200 text-base font-semibold text-slate-600 hover:bg-slate-50 active:scale-95 transition">
            Hủy
          </button>
          <button type="submit" class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] bg-indigo-600 text-white text-base font-semibold hover:bg-indigo-700 active:scale-95 transition">
            Lưu ngân sách
          </button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);
  document.body.classList.add('overflow-hidden');
  window.lucide?.createIcons();

  const limitInput = modal.querySelector('#budget-limit-input');
  attachCurrencyInputMask(limitInput);
  limitInput?.focus();

  modal.querySelectorAll('[data-budget-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.getAttribute('data-budget-preset')) || 0;
      if (limitInput) {
        limitInput.value = formatCurrencyVND(val, false).trim();
      }
    });
  });

  const close = () => cleanupPlanModal();
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  modal.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));

  modal.querySelector('#budget-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const categoryId = existingBudget?.categoryId || modal.querySelector('#budget-category-select')?.value;
    const limit = parseRawCurrencyInput(limitInput?.value || '');
    const errorBox = modal.querySelector('#budget-modal-error');
    const submitBtn = modal.querySelector('#budget-modal-form button[type="submit"]');

    if (!categoryId || limit <= 0) {
      if (errorBox) {
        errorBox.textContent = 'Vui lòng chọn danh mục và nhập hạn mức lớn hơn 0.';
        errorBox.classList.remove('hidden');
      }
      return;
    }

    if (errorBox) errorBox.classList.add('hidden');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang lưu...';
    }

    try {
      await onSaveBudget?.({ categoryId, limit, monthKey: activeMonth });
      close();
    } catch (err) {
      if (errorBox) {
        errorBox.textContent = err?.message || 'Không thể lưu ngân sách. Vui lòng thử lại.';
        errorBox.classList.remove('hidden');
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Lưu ngân sách';
      }
    }
  });
}

/**
 * Open Goal Create/Edit Modal.
 */
function openGoalModal({ existingGoal = null, onSaveGoal }) {
  cleanupPlanModal();

  const targetInitial = Number(existingGoal?.targetAmount) || 0;
  const currentInitial = Number(existingGoal?.currentAmount) || 0;

  const modal = document.createElement('div');
  modal.id = PLAN_MODAL_ID;
  modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4';
  modal.innerHTML = `
    <div class="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-t-[6px] sm:rounded-[6px] shadow-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4">
      <div class="flex items-center justify-between gap-2">
        <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">
          ${existingGoal ? 'Chỉnh sửa mục tiêu' : 'Thêm mục tiêu tiết kiệm'}
        </h3>
        <button type="button" data-modal-close aria-label="Đóng" class="w-11 h-11 shrink-0 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200 active:scale-95 transition">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <form id="goal-modal-form" class="space-y-4">
        <div id="goal-modal-error" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-700"></div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="goal-name-input">Tên mục tiêu</label>
          <input
            id="goal-name-input"
            type="text"
            maxlength="80"
            placeholder="Ví dụ: Quỹ dự phòng 6 tháng"
            value="${escapeHtml(existingGoal?.name || '')}"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="goal-target-input">Số tiền mục tiêu (VNĐ)</label>
          <input
            id="goal-target-input"
            type="text"
            inputmode="numeric"
            placeholder="Ví dụ: 50.000.000"
            value="${targetInitial > 0 ? escapeHtml(formatCurrencyVND(targetInitial, false).trim()) : ''}"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="goal-current-input">Đã tích lũy (VNĐ)</label>
          <input
            id="goal-current-input"
            type="text"
            inputmode="numeric"
            placeholder="0"
            value="${currentInitial > 0 ? escapeHtml(formatCurrencyVND(currentInitial, false).trim()) : ''}"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="goal-deadline-input">Hạn hoàn thành (tuỳ chọn)</label>
          <input
            id="goal-deadline-input"
            type="date"
            value="${escapeHtml(existingGoal?.deadline || '')}"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div class="flex items-center gap-2 pt-2">
          <button type="button" data-modal-close class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] border border-slate-200 text-base font-semibold text-slate-600 hover:bg-slate-50 active:scale-95 transition">
            Hủy
          </button>
          <button type="submit" class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] bg-indigo-600 text-white text-base font-semibold hover:bg-indigo-700 active:scale-95 transition">
            ${existingGoal ? 'Cập nhật' : 'Tạo mục tiêu'}
          </button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);
  document.body.classList.add('overflow-hidden');
  window.lucide?.createIcons();

  const targetInput = modal.querySelector('#goal-target-input');
  const currentInput = modal.querySelector('#goal-current-input');
  attachCurrencyInputMask(targetInput);
  attachCurrencyInputMask(currentInput);

  const close = () => cleanupPlanModal();
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  modal.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));

  modal.querySelector('#goal-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = modal.querySelector('#goal-name-input')?.value.trim() || '';
    const targetAmount = parseRawCurrencyInput(targetInput?.value || '');
    const currentAmount = parseRawCurrencyInput(currentInput?.value || '');
    const deadline = modal.querySelector('#goal-deadline-input')?.value || '';
    const errorBox = modal.querySelector('#goal-modal-error');
    const submitBtn = modal.querySelector('#goal-modal-form button[type="submit"]');

    if (!name || targetAmount <= 0) {
      if (errorBox) {
        errorBox.textContent = 'Vui lòng nhập tên mục tiêu và số tiền mục tiêu lớn hơn 0.';
        errorBox.classList.remove('hidden');
      }
      return;
    }

    const payload = {
      ...(existingGoal || {}),
      id: existingGoal?.id || `goal-${Date.now()}`,
      name,
      targetAmount,
      currentAmount,
      deadline,
    };

    if (errorBox) errorBox.classList.add('hidden');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang lưu...';
    }

    try {
      await onSaveGoal?.(payload, Boolean(existingGoal));
      close();
    } catch (err) {
      if (errorBox) {
        errorBox.textContent = err?.message || 'Không thể lưu mục tiêu. Vui lòng thử lại.';
        errorBox.classList.remove('hidden');
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = existingGoal ? 'Cập nhật' : 'Tạo mục tiêu';
      }
    }
  });
}

/**
 * Open Goal Contribution Modal (+ Nạp tiền).
 */
function openContributeGoalModal({ goal, onContributeGoal }) {
  cleanupPlanModal();

  const modal = document.createElement('div');
  modal.id = PLAN_MODAL_ID;
  modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4';
  modal.innerHTML = `
    <div class="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-t-[6px] sm:rounded-[6px] shadow-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Nạp tiền vào mục tiêu</h3>
          <p class="text-[13px] text-slate-500 truncate">${escapeHtml(goal?.name || '')}</p>
        </div>
        <button type="button" data-modal-close aria-label="Đóng" class="w-11 h-11 shrink-0 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200 active:scale-95 transition">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <form id="goal-contribute-form" class="space-y-4">
        <div id="goal-contribute-error" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-700"></div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="goal-deposit-input">Số tiền nạp thêm (VNĐ)</label>
          <input
            id="goal-deposit-input"
            type="text"
            inputmode="numeric"
            placeholder="Ví dụ: 500.000"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base font-bold text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <div class="flex flex-wrap gap-2 mt-2">
            ${[200_000, 500_000, 1_000_000, 2_000_000]
              .map(
                (preset) => `
                  <button
                    type="button"
                    data-deposit-preset="${preset}"
                    class="min-h-[44px] h-11 px-3 py-2 rounded-[6px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95 text-[15px] font-semibold text-slate-600 transition"
                  >
                    +${preset >= 1_000_000 ? `${preset / 1_000_000}tr` : `${preset / 1_000}k`}
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button type="button" data-modal-close class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] border border-slate-200 text-base font-semibold text-slate-600 hover:bg-slate-50 active:scale-95 transition">
            Hủy
          </button>
          <button type="submit" class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] bg-emerald-600 text-white text-base font-semibold hover:bg-emerald-700 active:scale-95 transition">
            Xác nhận nạp
          </button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);
  document.body.classList.add('overflow-hidden');
  window.lucide?.createIcons();

  const depositInput = modal.querySelector('#goal-deposit-input');
  attachCurrencyInputMask(depositInput);
  depositInput?.focus();

  modal.querySelectorAll('[data-deposit-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.getAttribute('data-deposit-preset')) || 0;
      if (depositInput) {
        depositInput.value = formatCurrencyVND(val, false).trim();
      }
    });
  });

  const close = () => cleanupPlanModal();
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  modal.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));

  modal.querySelector('#goal-contribute-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = parseRawCurrencyInput(depositInput?.value || '');
    const errorBox = modal.querySelector('#goal-contribute-error');
    const submitBtn = modal.querySelector('#goal-contribute-form button[type="submit"]');
    if (amount <= 0) {
      if (errorBox) {
        errorBox.textContent = 'Vui lòng nhập số tiền nạp lớn hơn 0.';
        errorBox.classList.remove('hidden');
      }
      return;
    }

    if (errorBox) errorBox.classList.add('hidden');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang nạp...';
    }

    try {
      await onContributeGoal?.(goal.id, amount);
      close();
    } catch (err) {
      if (errorBox) {
        errorBox.textContent = err?.message || 'Không thể nạp tiền vào mục tiêu.';
        errorBox.classList.remove('hidden');
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Xác nhận nạp';
      }
    }
  });
}

/**
 * Render Budgets Sub-tab markup.
 */
function renderBudgetsTabHtml({ activeMonth, budgets, categories, breakdown, isBalanceHidden }) {
  const formatMaybeHidden = (amt) => (isBalanceHidden ? '•••••••• ₫' : formatCurrencyVND(amt));

  const monthBudgets = budgets.filter((b) => !b.monthKey || b.monthKey === activeMonth);
  const spentByCategory = new Map();
  breakdown.forEach((item) => {
    const cid = item?.category?.id || item?.categoryId || item?.category || '';
    spentByCategory.set(cid, (spentByCategory.get(cid) || 0) + (Number(item?.amount) || 0));
  });

  let totalLimit = 0;
  let totalSpent = 0;
  const rows = monthBudgets.map((budget) => {
    const limit = Number(budget.limit ?? budget.amount) || 0;
    const spent = spentByCategory.get(budget.categoryId) || 0;
    totalLimit += limit;
    totalSpent += spent;
    const cat = categories.find((c) => c.id === budget.categoryId) || {
      id: budget.categoryId,
      name: 'Danh mục',
      icon: 'tag',
      color: 'bg-slate-100 text-slate-600',
    };
    const health = evaluateBudgetHealth(spent, limit) || { percent: 0, status: 'safe', remaining: limit - spent };
    return { budget, cat, limit, spent, health };
  });

  const overallHealth =
    totalLimit > 0
      ? evaluateBudgetHealth(totalSpent, totalLimit)
      : { percent: 0, status: 'safe', remaining: 0 };
  const overallStyle = getBudgetStatusStyle(overallHealth.status);

  return `
    <div class="space-y-5">
      <!-- Month bar + Add button -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="inline-flex items-center gap-1 bg-white border border-slate-200 rounded-[6px] p-1 shadow-sm">
          <button type="button" data-plan-action="prev-month" aria-label="Tháng trước" class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition">
            <i data-lucide="chevron-left" class="w-4 h-4"></i>
          </button>
          <span class="px-2 whitespace-nowrap text-[15px] font-semibold text-slate-800">${escapeHtml(formatMonthLabel(activeMonth))}</span>
          <button type="button" data-plan-action="next-month" aria-label="Tháng sau" class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition">
            <i data-lucide="chevron-right" class="w-4 h-4"></i>
          </button>
        </div>

        <button
          type="button"
          data-plan-action="add-budget"
          class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 transition shadow-sm"
        >
          <i data-lucide="plus" class="w-4 h-4"></i>
          Thêm ngân sách
        </button>
      </div>

      <!-- Overall Budget Banner -->
      <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[13px] font-medium text-slate-500">Tổng ngân sách ${escapeHtml(formatMonthLabel(activeMonth))}</p>
            <p class="text-lg font-bold tabular-nums whitespace-nowrap text-slate-900 mt-0.5">${escapeHtml(formatMaybeHidden(totalLimit))}</p>
          </div>
          <span class="px-2.5 py-1 shrink-0 whitespace-nowrap rounded-[6px] text-[13px] font-semibold border ${overallStyle.badgeClass}">
            ${escapeHtml(overallStyle.label)}
          </span>
        </div>

        <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
          <div
            class="h-full rounded-full ${overallStyle.barColor} transition-all duration-300"
            style="width: ${Math.min(100, Math.max(0, Number(overallHealth.percent) || 0))}%;"
          ></div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[13px] text-slate-600">
          <span class="whitespace-nowrap">Đã chi: <strong class="text-slate-900">${escapeHtml(formatMaybeHidden(totalSpent))}</strong></span>
          <span class="whitespace-nowrap">
            ${Number(overallHealth.remaining) >= 0 ? 'Còn lại:' : 'Vượt:'}
            <strong class="whitespace-nowrap ${overallStyle.textClass}">
              ${escapeHtml(formatMaybeHidden(Math.abs(Number(overallHealth.remaining) || 0)))}
            </strong>
          </span>
        </div>
      </div>

      <!-- Budget Cards -->
      ${
        rows.length === 0
          ? `
          <div class="bg-white rounded-[6px] border border-dashed border-slate-200 p-6 text-center">
            <div class="w-11 h-11 rounded-[6px] bg-indigo-50 text-indigo-600 mx-auto flex items-center justify-center mb-3">
              <i data-lucide="wallet-cards" class="w-5 h-5"></i>
            </div>
            <p class="text-base font-bold text-slate-800">Chưa có ngân sách nào cho tháng này</p>
            <p class="text-[15px] text-slate-500 mt-1">Đặt hạn mức theo từng danh mục để nhận cảnh báo khi sắp vượt chi tiêu.</p>
          </div>
        `
          : `
          <div class="space-y-3">
            ${rows
              .map(({ cat, limit, spent, health }) => {
                const style = getBudgetStatusStyle(health.status);
                const pct = Math.min(100, Math.max(0, Number(health.percent) || 0));
                const iconClass = cat.color && !/^#/.test(cat.color) ? cat.color : 'bg-slate-100 text-slate-600';
                return `
                  <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex items-center gap-2.5 min-w-0">
                        <span class="w-10 h-10 rounded-[6px] ${escapeHtml(iconClass)} flex items-center justify-center shrink-0">
                          <i data-lucide="${escapeHtml(cat.icon || 'tag')}" class="w-5 h-5"></i>
                        </span>
                        <div class="min-w-0">
                          <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(cat.name)}</p>
                          <p class="text-[13px] text-slate-500">
                            <span class="whitespace-nowrap">${escapeHtml(formatMaybeHidden(spent))}</span> / <span class="whitespace-nowrap">${escapeHtml(formatMaybeHidden(limit))}</span>
                          </p>
                        </div>
                      </div>

                      <div class="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-edit-budget="${escapeHtml(cat.id)}"
                          aria-label="Sửa ngân sách"
                          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 active:scale-95 flex items-center justify-center transition"
                        >
                          <i data-lucide="pencil" class="w-4 h-4"></i>
                        </button>
                        <button
                          type="button"
                          data-delete-budget="${escapeHtml(cat.id)}"
                          aria-label="Xóa ngân sách"
                          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center transition"
                        >
                          <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                      </div>
                    </div>

                    <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div class="h-full rounded-full ${style.barColor} transition-all" style="width: ${pct}%;"></div>
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[13px]">
                      <span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] font-semibold border ${style.badgeClass}">
                        ${escapeHtml(style.label)} · ${Number(health.percent || 0).toFixed(0)}%
                      </span>
                      <span class="font-semibold whitespace-nowrap ${style.textClass}">
                        ${Number(health.remaining) >= 0 ? 'Còn ' : 'Vượt '}${escapeHtml(formatMaybeHidden(Math.abs(Number(health.remaining) || 0)))}
                      </span>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
      }
    </div>
  `;
}

/**
 * Render Savings Goals Sub-tab markup.
 */
function renderGoalsTabHtml({ goals, isBalanceHidden }) {
  const formatMaybeHidden = (amt) => (isBalanceHidden ? '•••••••• ₫' : formatCurrencyVND(amt));

  let totalCurrent = 0;
  let totalTarget = 0;
  let completedCount = 0;

  const enrichedGoals = goals.map((goal) => {
    const current = Number(goal.currentAmount) || 0;
    const target = Number(goal.targetAmount) || 0;
    totalCurrent += current;
    totalTarget += target;
    const progress = evaluateGoalProgress(current, target) || {
      percent: 0,
      remaining: Math.max(0, target - current),
      isCompleted: current >= target && target > 0,
    };
    if (progress.isCompleted) completedCount += 1;
    return { goal, current, target, progress };
  });

  const overallProgress = evaluateGoalProgress(totalCurrent, totalTarget) || { percent: 0 };

  return `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="text-[13px] font-medium text-slate-500">Tiến độ tích lũy</p>
          <p class="text-base font-bold text-slate-900 break-words">${completedCount}/${goals.length} mục tiêu hoàn thành</p>
        </div>
        <button
          type="button"
          data-plan-action="add-goal"
          class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 transition shadow-sm"
        >
          <i data-lucide="plus" class="w-4 h-4"></i>
          Thêm mục tiêu
        </button>
      </div>

      <!-- Overview Banner -->
      <div class="bg-gradient-to-br from-indigo-600 to-violet-600 rounded-[6px] p-4 text-white shadow-md space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[13px] text-indigo-100">Tổng quỹ đã tích lũy</p>
            <p class="text-[clamp(1.125rem,6vw,1.25rem)] font-bold tabular-nums whitespace-nowrap mt-0.5">${escapeHtml(formatMaybeHidden(totalCurrent))}</p>
          </div>
          <div class="w-10 h-10 rounded-[6px] bg-white/15 flex items-center justify-center">
            <i data-lucide="target" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="w-full h-2 rounded-full bg-white/20 overflow-hidden">
          <div class="h-full rounded-full bg-emerald-300" style="width: ${Math.min(100, Math.max(0, Number(overallProgress.percent) || 0))}%;"></div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-x-3 text-[13px] text-indigo-100">
          <span class="whitespace-nowrap">Mục tiêu: ${escapeHtml(formatMaybeHidden(totalTarget))}</span>
          <span class="font-semibold text-white">${Number(overallProgress.percent || 0).toFixed(1)}%</span>
        </div>
      </div>

      <!-- Goal List -->
      ${
        enrichedGoals.length === 0
          ? `
          <div class="bg-white rounded-[6px] border border-dashed border-slate-200 p-6 text-center">
            <div class="w-11 h-11 rounded-[6px] bg-emerald-50 text-emerald-600 mx-auto flex items-center justify-center mb-3">
              <i data-lucide="sparkles" class="w-5 h-5"></i>
            </div>
            <p class="text-base font-bold text-slate-800">Chưa có mục tiêu tiết kiệm</p>
            <p class="text-[15px] text-slate-500 mt-1">Tạo mục tiêu (quỹ dự phòng, mua xe, du lịch...) để theo dõi tiến độ mỗi tháng.</p>
          </div>
        `
          : `
          <div class="space-y-3">
            ${enrichedGoals
              .map(({ goal, current, target, progress }) => {
                const pct = Math.min(100, Math.max(0, Number(progress.percent) || 0));
                return `
                  <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <h3 class="min-w-0 max-w-full text-base font-bold text-slate-900 truncate">${escapeHtml(goal.name || 'Mục tiêu')}</h3>
                          ${
                            progress.isCompleted
                              ? '<span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-emerald-100 text-emerald-700 text-[13px] font-bold shrink-0">Hoàn thành</span>'
                              : ''
                          }
                        </div>
                        <p class="text-[15px] text-slate-600 mt-0.5">
                          <span class="whitespace-nowrap">${escapeHtml(formatMaybeHidden(current))}</span> / <span class="whitespace-nowrap">${escapeHtml(formatMaybeHidden(target))}</span>
                        </p>
                        ${
                          goal.deadline
                            ? `<p class="text-[13px] text-slate-500 mt-0.5">Hạn: ${escapeHtml(goal.deadline)}</p>`
                            : ''
                        }
                      </div>

                      <div class="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-edit-goal="${escapeHtml(goal.id)}"
                          aria-label="Sửa mục tiêu"
                          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 active:scale-95 flex items-center justify-center transition"
                        >
                          <i data-lucide="pencil" class="w-4 h-4"></i>
                        </button>
                        <button
                          type="button"
                          data-delete-goal="${escapeHtml(goal.id)}"
                          aria-label="Xóa mục tiêu"
                          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center transition"
                        >
                          <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                      </div>
                    </div>

                    <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        class="h-full rounded-full ${progress.isCompleted ? 'bg-emerald-500' : 'bg-indigo-600'} transition-all"
                        style="width: ${pct}%;"
                      ></div>
                    </div>

                    <div class="flex items-center justify-between gap-2 pt-0.5">
                      <span class="min-w-0 text-[13px] font-medium text-slate-500">
                        ${
                          progress.isCompleted
                            ? 'Đã đạt 100% mục tiêu'
                            : `Còn thiếu ${escapeHtml(formatMaybeHidden(progress.remaining))} (${pct.toFixed(0)}%)`
                        }
                      </span>
                      <button
                        type="button"
                        data-contribute-goal="${escapeHtml(goal.id)}"
                        class="shrink-0 whitespace-nowrap inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] h-11 px-3.5 py-2 rounded-[6px] bg-emerald-50 text-emerald-700 hover:bg-emerald-100 active:scale-95 text-[15px] font-semibold transition"
                      >
                        <i data-lucide="plus-circle" class="w-4 h-4"></i>
                        Nạp tiền
                      </button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
      }
    </div>
  `;
}

/**
 * Render Settings & Security Sub-tab markup.
 */
function renderSettingsTabHtml({ state }) {
  const authMeta = state.authMeta || {};
  const displayName =
    state.profile?.fullName ||
    authMeta.username ||
    state.user?.email ||
    'Người dùng FinFlow';
  const accountSubtitle =
    state.user?.email || authMeta.email || 'Đã đồng bộ Supabase Cloud';
  const isBalanceHidden = Boolean(state.isBalanceHidden);
  const showLegacyMigration = hasLegacyLocalData();

  return `
    <div class="space-y-5">
      <!-- Account & Cloud Sync Status Card -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-base shrink-0">
            ${escapeHtml(displayName.slice(0, 1).toUpperCase())}
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="min-w-0 max-w-full text-base font-bold text-slate-900 truncate">${escapeHtml(displayName)}</h3>
            <p class="text-[13px] text-slate-500 truncate">${escapeHtml(accountSubtitle)}</p>
          </div>
          <span class="px-2.5 py-1 rounded-[6px] bg-emerald-50 text-emerald-700 text-[13px] font-semibold shrink-0 whitespace-nowrap">
            Cloud Sync
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-center">
          <div class="p-2.5 rounded-[6px] bg-slate-50">
            <p class="text-[13px] text-slate-500">Xác thực</p>
            <p class="text-[13px] font-bold text-slate-800 mt-0.5">Supabase Auth</p>
          </div>
          <div class="p-2.5 rounded-[6px] bg-slate-50">
            <p class="text-[13px] text-slate-500">Lưu trữ</p>
            <p class="text-[13px] font-bold text-slate-800 mt-0.5">PostgreSQL RLS</p>
          </div>
          <div class="p-2.5 rounded-[6px] bg-slate-50">
            <p class="text-[13px] text-slate-500">Mật khẩu</p>
            <p class="text-[13px] font-bold text-slate-800 mt-0.5">≥ ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự</p>
          </div>
        </div>
      </section>

      ${
        showLegacyMigration
          ? `
      <!-- Legacy Browser Data Migration to Supabase Cloud -->
      <section class="bg-white rounded-[6px] border border-emerald-200/90 p-4 shadow-sm space-y-3">
        <div class="flex items-start gap-2.5">
          <span class="w-9 h-9 rounded-[6px] bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <i data-lucide="hard-drive-upload" class="w-4 h-4"></i>
          </span>
          <div>
            <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Đồng bộ dữ liệu cũ lên Cloud</h3>
            <p class="text-[13px] text-slate-500 leading-relaxed mt-0.5">
              Phát hiện dữ liệu tài chính cũ lưu trên trình duyệt này. Bấm nút bên dưới để chuyển toàn bộ giao dịch, ví, danh mục, ngân sách, mục tiêu và mục đích riêng lên tài khoản Supabase của bạn.
            </p>
          </div>
        </div>
        <div id="settings-migrate-msg" class="hidden rounded-[6px] px-3 py-2 text-[13px]"></div>
        <button
          type="button"
          data-plan-action="migrate-legacy-data"
          class="w-full min-h-[44px] h-11 py-2.5 px-4 rounded-[6px] bg-emerald-600 text-white text-[15px] font-semibold hover:bg-emerald-700 active:scale-95 transition flex items-center justify-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <i data-lucide="cloud-upload" class="w-4 h-4"></i>
          <span>Đồng bộ dữ liệu cũ từ trình duyệt lên Cloud</span>
        </button>
      </section>
      `
          : ''
      }

      ${renderHourlyWageCardHtml({ hourlyWage: resolveHourlyWage(state) })}

      <!-- Encrypted Backup Export -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div class="flex items-center gap-2.5">
          <span class="w-9 h-9 rounded-[6px] bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <i data-lucide="shield-check" class="w-4 h-4"></i>
          </span>
          <div>
            <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Sao lưu mã hóa (AES-GCM)</h3>
            <p class="text-[13px] text-slate-500">Xuất toàn bộ dữ liệu thành tệp JSON đã mã hóa bằng mật khẩu</p>
          </div>
        </div>

        <form id="settings-export-encrypted-form" class="space-y-3">
          <div id="settings-export-msg" class="hidden rounded-[6px] px-3 py-2 text-[13px]"></div>
          <input
            id="export-backup-password"
            type="password"
            autocomplete="new-password"
            placeholder="Nhập mật khẩu mã hóa (tối thiểu ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự)"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="submit"
            class="w-full min-h-[44px] h-11 py-2.5 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 transition flex items-center justify-center gap-1.5"
          >
            <i data-lucide="download" class="w-4 h-4"></i>
            Tải bản sao lưu mã hóa (.json)
          </button>
        </form>
      </section>

      <!-- Encrypted Backup Restore -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div class="flex items-center gap-2.5">
          <span class="w-9 h-9 rounded-[6px] bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <i data-lucide="upload-cloud" class="w-4 h-4"></i>
          </span>
          <div>
            <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Khôi phục dữ liệu từ bản sao lưu</h3>
            <p class="text-[13px] text-slate-500">Chọn tệp .json đã xuất trước đó và nhập mật khẩu giải mã</p>
          </div>
        </div>

        <form id="settings-import-encrypted-form" class="space-y-3">
          <div id="settings-import-msg" class="hidden rounded-[6px] px-3 py-2 text-[13px]"></div>
          <input
            id="import-backup-file"
            type="file"
            accept=".json,application/json"
            class="block w-full min-h-[44px] text-[15px] text-slate-600 file:mr-3 file:py-2.5 file:px-3.5 file:rounded-[6px] file:border-0 file:text-[13px] file:font-semibold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
          />
          <input
            id="import-backup-password"
            type="password"
            autocomplete="current-password"
            placeholder="Mật khẩu giải mã bản sao lưu"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="submit"
            class="w-full min-h-[44px] h-11 py-2.5 rounded-[6px] bg-emerald-600 text-white text-[15px] font-semibold hover:bg-emerald-700 active:scale-95 transition flex items-center justify-center gap-1.5"
          >
            <i data-lucide="rotate-ccw" class="w-4 h-4"></i>
            Giải mã &amp; Khôi phục dữ liệu
          </button>
        </form>
      </section>

      <!-- Preferences & Account Actions -->
      <section class="bg-white rounded-[6px] border border-slate-200/80 p-2 shadow-sm divide-y divide-slate-100">
        <button
          type="button"
          data-plan-action="toggle-balance"
          class="w-full min-h-[44px] flex items-center justify-between gap-3 p-3.5 text-left hover:bg-slate-50 active:scale-95 rounded-[6px] transition"
        >
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <span class="w-9 h-9 rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <i data-lucide="${isBalanceHidden ? 'eye' : 'eye-off'}" class="w-4 h-4"></i>
            </span>
            <div class="min-w-0">
              <p class="text-[15px] font-semibold text-slate-800">Ẩn số dư mặc định</p>
              <p class="text-[13px] text-slate-500">${isBalanceHidden ? 'Đang bật chế độ riêng tư' : 'Đang hiển thị số tiền'}</p>
            </div>
          </div>
          <span class="px-2.5 py-1 shrink-0 whitespace-nowrap rounded-[6px] text-[13px] font-semibold ${isBalanceHidden ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}">
            ${isBalanceHidden ? 'Bật' : 'Tắt'}
          </span>
        </button>

        <button
          type="button"
          data-plan-action="export-csv"
          class="w-full min-h-[44px] flex items-center justify-between gap-3 p-3.5 text-left hover:bg-slate-50 active:scale-95 rounded-[6px] transition"
        >
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <span class="w-9 h-9 rounded-[6px] bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            </span>
            <div class="min-w-0">
              <p class="text-[15px] font-semibold text-slate-800">Xuất giao dịch ra CSV</p>
              <p class="text-[13px] text-slate-500">Mở trực tiếp bằng Excel hoặc Google Sheets</p>
            </div>
          </div>
          <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i>
        </button>

        <button
          type="button"
          data-plan-action="reset-data"
          class="w-full min-h-[44px] flex items-center justify-between gap-3 p-3.5 text-left hover:bg-rose-50/70 active:scale-95 rounded-[6px] transition"
        >
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <span class="w-9 h-9 rounded-[6px] bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </span>
            <div class="min-w-0">
              <p class="text-[15px] font-semibold text-rose-600">Đặt lại toàn bộ dữ liệu tài chính</p>
              <p class="text-[13px] text-slate-500">Xóa giao dịch, ngân sách, mục tiêu (giữ lại tài khoản)</p>
            </div>
          </div>
          <i data-lucide="chevron-right" class="w-4 h-4 text-rose-400"></i>
        </button>

        <button
          type="button"
          data-plan-action="logout"
          class="w-full min-h-[44px] flex items-center justify-between gap-3 p-3.5 text-left hover:bg-slate-50 active:scale-95 rounded-[6px] transition"
        >
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <span class="w-9 h-9 rounded-[6px] bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <i data-lucide="log-out" class="w-4 h-4"></i>
            </span>
            <div class="min-w-0">
              <p class="text-[15px] font-semibold text-slate-800">Đăng xuất tài khoản</p>
              <p class="text-[13px] text-slate-500">Kết thúc phiên làm việc trên Supabase</p>
            </div>
          </div>
          <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i>
        </button>
      </section>
    </div>
  `;
}

/**
 * Return UI badge style for Purpose status (`active`, `completed`, `archived`).
 * @param {string} status
 */
function getPurposeStatusMeta(status) {
  switch (status) {
    case PURPOSE_STATUSES.COMPLETED:
      return {
        label: 'Hoàn thành',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case PURPOSE_STATUSES.ARCHIVED:
      return {
        label: 'Đã lưu trữ',
        badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    default:
      return {
        label: 'Đang hoạt động',
        badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
  }
}

/**
 * Resolve hex color safely for inline soft-tint styling.
 * @param {string} rawColor
 * @param {string} [fallback='#4f46e5']
 * @returns {string}
 */
function resolveSafeHexColor(rawColor, fallback = '#4f46e5') {
  const val = typeof rawColor === 'string' ? rawColor.trim() : '';
  return /^#[0-9a-fA-F]{3,8}$/.test(val) ? val : fallback;
}

/**
 * Open Purpose Create/Edit Modal with dynamic sub-category editor.
 */
function openPurposeModal({ existingPurpose = null, transactions = [], onSavePurpose }) {
  cleanupPlanModal();

  const isEdit = Boolean(existingPurpose);
  const initialLimit = Number(existingPurpose?.budgetLimit) || 0;
  let chosenIcon = existingPurpose?.icon || PURPOSE_ICON_CHOICES[0];
  let chosenColor = resolveSafeHexColor(existingPurpose?.color, PURPOSE_COLOR_CHOICES[0]);

  const usedSubIds = new Set();
  if (isEdit && existingPurpose?.id) {
    transactions.forEach((tx) => {
      if (tx && tx.purposeId === existingPurpose.id) {
        if (tx.subCategoryId) {
          usedSubIds.add(tx.subCategoryId);
        }
        if (Array.isArray(tx.lineItems)) {
          tx.lineItems.forEach((li) => {
            if (li && li.subCategoryId) {
              usedSubIds.add(li.subCategoryId);
            }
          });
        }
      }
    });
  }

  let subRows =
    Array.isArray(existingPurpose?.subCategories) && existingPurpose.subCategories.length > 0
      ? existingPurpose.subCategories.map((sc, idx) => ({
          id: sc.id || `sub_${Date.now()}_${idx}`,
          name: sc.name || '',
          icon: sc.icon || SUB_CATEGORY_ICON_CYCLE[idx % SUB_CATEGORY_ICON_CYCLE.length],
          color: resolveSafeHexColor(sc.color, PURPOSE_COLOR_CHOICES[idx % PURPOSE_COLOR_CHOICES.length]),
          locked: usedSubIds.has(sc.id),
        }))
      : [
          { id: `sub_${Date.now()}_0`, name: '', icon: SUB_CATEGORY_ICON_CYCLE[0], color: PURPOSE_COLOR_CHOICES[0], locked: false },
          { id: `sub_${Date.now()}_1`, name: '', icon: SUB_CATEGORY_ICON_CYCLE[1], color: PURPOSE_COLOR_CHOICES[2], locked: false },
        ];

  const modal = document.createElement('div');
  modal.id = PLAN_MODAL_ID;
  modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4';
  modal.innerHTML = `
    <div class="w-full max-w-lg max-h-[90dvh] bg-white rounded-t-[6px] sm:rounded-[6px] shadow-2xl flex flex-col overflow-hidden">
      <div class="px-4 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <div>
          <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">
            ${isEdit ? 'Chỉnh sửa Mục đích riêng' : 'Tạo Mục đích riêng mới'}
          </h3>
          <p class="text-[13px] text-slate-500">Quỹ theo dõi ngân sách &amp; danh mục con chuyên biệt</p>
        </div>
        <button type="button" data-modal-close aria-label="Đóng" class="w-11 h-11 shrink-0 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200 active:scale-95 transition">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <form id="purpose-modal-form" class="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-4 py-4 space-y-4">
        <div id="purpose-modal-error" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-700"></div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="purpose-name-input">Tên mục đích</label>
          <input
            id="purpose-name-input"
            type="text"
            maxlength="80"
            placeholder="Ví dụ: Chiến dịch Giảm cân, Nuôi cá cảnh..."
            value="${escapeHtml(existingPurpose?.name || '')}"
            class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="purpose-budget-input">Ngân sách dự kiến (VNĐ)</label>
          <div class="relative">
            <input
              id="purpose-budget-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              placeholder="Ví dụ: 5.000.000"
              value="${initialLimit > 0 ? escapeHtml(formatCurrencyVND(initialLimit, false).trim()) : ''}"
              class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3.5 py-2.5 pr-10 text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <span class="absolute right-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-slate-400">₫</span>
          </div>
          <div class="flex flex-wrap gap-2 mt-2">
            ${[2_000_000, 5_000_000, 10_000_000, 20_000_000]
              .map(
                (preset) => `
                  <button
                    type="button"
                    data-purpose-preset="${preset}"
                    class="min-h-[44px] h-11 px-3 py-2 rounded-[6px] bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 active:scale-95 text-[15px] font-semibold text-slate-600 transition"
                  >
                    ${preset / 1_000_000}tr
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <span class="block text-[15px] font-semibold text-slate-700 mb-1.5">Biểu tượng</span>
            <div id="purpose-icon-picker" class="flex flex-wrap gap-2"></div>
          </div>
          <div>
            <span class="block text-[15px] font-semibold text-slate-700 mb-1.5">Màu sắc</span>
            <div id="purpose-color-picker" class="flex flex-wrap gap-2.5 pt-0.5"></div>
          </div>
        </div>

        ${
          isEdit
            ? `
            <div>
              <label class="block text-[15px] font-semibold text-slate-700 mb-1.5" for="purpose-status-select">Trạng thái</label>
              <select
                id="purpose-status-select"
                class="w-full min-h-[44px] h-11 rounded-[6px] border border-slate-200 bg-slate-50 px-3 py-2.5 text-base font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="${PURPOSE_STATUSES.ACTIVE}" ${existingPurpose.status === PURPOSE_STATUSES.ACTIVE ? 'selected' : ''}>Đang hoạt động</option>
                <option value="${PURPOSE_STATUSES.COMPLETED}" ${existingPurpose.status === PURPOSE_STATUSES.COMPLETED ? 'selected' : ''}>Hoàn thành</option>
                <option value="${PURPOSE_STATUSES.ARCHIVED}" ${existingPurpose.status === PURPOSE_STATUSES.ARCHIVED ? 'selected' : ''}>Lưu trữ</option>
              </select>
            </div>
          `
            : ''
        }

        <div class="space-y-2 pt-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[15px] font-semibold text-slate-700">Danh mục con chuyên biệt</span>
            <button
              type="button"
              id="add-purpose-sub-btn"
              class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1 px-3 py-2 rounded-[6px] bg-indigo-50 text-indigo-700 hover:bg-indigo-100 active:scale-95 text-[15px] font-semibold transition"
            >
              <i data-lucide="plus" class="w-4 h-4"></i>
              Thêm danh mục con
            </button>
          </div>
          <div id="purpose-subcategories-list" class="space-y-2.5"></div>
        </div>
      </form>

      <div class="sticky bottom-0 z-10 px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white flex items-center gap-3 shrink-0">
        <button type="button" data-modal-close class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] border border-slate-200 text-base font-semibold text-slate-600 hover:bg-slate-50 active:scale-95 transition">
          Hủy
        </button>
        <button type="submit" form="purpose-modal-form" class="flex-1 whitespace-nowrap min-h-[44px] h-11 py-2.5 rounded-[6px] bg-indigo-600 text-white text-base font-semibold hover:bg-indigo-700 active:scale-95 transition">
          ${isEdit ? 'Lưu thay đổi' : 'Tạo mục đích'}
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  document.body.classList.add('overflow-hidden');

  const budgetInput = modal.querySelector('#purpose-budget-input');
  attachCurrencyInputMask(budgetInput);

  const iconPicker = modal.querySelector('#purpose-icon-picker');
  const colorPicker = modal.querySelector('#purpose-color-picker');
  const subListEl = modal.querySelector('#purpose-subcategories-list');

  function renderIconPicker() {
    if (!iconPicker) return;
    iconPicker.innerHTML = PURPOSE_ICON_CHOICES.map((ic) => {
      const selected = ic === chosenIcon;
      return `
        <button
          type="button"
          data-pick-icon="${escapeHtml(ic)}"
          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] border flex items-center justify-center active:scale-95 transition ${
            selected
              ? 'border-indigo-500 bg-indigo-50 text-indigo-600 ring-2 ring-indigo-500/20'
              : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'
          }"
        >
          <i data-lucide="${escapeHtml(ic)}" class="w-4 h-4"></i>
        </button>
      `;
    }).join('');
    window.lucide?.createIcons();
  }

  function renderColorPicker() {
    if (!colorPicker) return;
    colorPicker.innerHTML = PURPOSE_COLOR_CHOICES.map((hex) => {
      const selected = hex.toLowerCase() === chosenColor.toLowerCase();
      return `
        <button
          type="button"
          data-pick-color="${escapeHtml(hex)}"
          aria-label="Chọn màu ${escapeHtml(hex)}"
          class="w-8 h-8 rounded-[6px] active:scale-95 transition ${
            selected ? 'ring-2 ring-offset-2 ring-slate-900 scale-110' : 'hover:scale-105'
          }"
          style="background-color: ${escapeHtml(hex)};"
        ></button>
      `;
    }).join('');
  }

  function syncSubRowsFromInputs() {
    if (!subListEl) return;
    subListEl.querySelectorAll('[data-sub-index]').forEach((row) => {
      const idx = Number(row.getAttribute('data-sub-index'));
      const input = row.querySelector('input[data-sub-name]');
      if (subRows[idx] && input) {
        subRows[idx].name = input.value;
      }
    });
  }

  function renderSubRows() {
    if (!subListEl) return;
    subListEl.innerHTML = subRows
      .map((row, idx) => {
        const disableDelete = row.locked || subRows.length <= 1;
        const deleteTitle = row.locked
          ? 'Đang có giao dịch, chỉ có thể đổi tên'
          : 'Xóa danh mục con';
        return `
          <div data-sub-index="${idx}" class="flex items-center gap-2">
            <span
              class="w-3 h-3 rounded-full shrink-0"
              style="background-color: ${escapeHtml(row.color)};"
            ></span>
            <input
              type="text"
              data-sub-name
              maxlength="60"
              placeholder="Tên danh mục con ${idx + 1}..."
              value="${escapeHtml(row.name)}"
              class="flex-1 min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3 py-2 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="button"
              data-remove-sub="${idx}"
              title="${escapeHtml(deleteTitle)}"
              ${disableDelete ? 'disabled' : ''}
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 flex items-center justify-center shrink-0 transition"
            >
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
        `;
      })
      .join('');
    window.lucide?.createIcons();
  }

  renderIconPicker();
  renderColorPicker();
  renderSubRows();

  iconPicker?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    chosenIcon = btn.getAttribute('data-pick-icon') || chosenIcon;
    renderIconPicker();
  });

  colorPicker?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-color]');
    if (!btn) return;
    chosenColor = btn.getAttribute('data-pick-color') || chosenColor;
    renderColorPicker();
  });

  modal.querySelectorAll('[data-purpose-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.getAttribute('data-purpose-preset')) || 0;
      if (budgetInput) {
        budgetInput.value = formatCurrencyVND(val, false).trim();
      }
    });
  });

  modal.querySelector('#add-purpose-sub-btn')?.addEventListener('click', () => {
    syncSubRowsFromInputs();
    const nextIdx = subRows.length;
    subRows.push({
      id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      icon: SUB_CATEGORY_ICON_CYCLE[nextIdx % SUB_CATEGORY_ICON_CYCLE.length],
      color: PURPOSE_COLOR_CHOICES[nextIdx % PURPOSE_COLOR_CHOICES.length],
      locked: false,
    });
    renderSubRows();
    const lastInput = subListEl?.querySelector(`[data-sub-index="${nextIdx}"] input`);
    lastInput?.focus();
  });

  subListEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-sub]');
    if (!btn || btn.disabled) return;
    const idx = Number(btn.getAttribute('data-remove-sub'));
    if (Number.isNaN(idx) || subRows.length <= 1 || subRows[idx]?.locked) return;
    syncSubRowsFromInputs();
    subRows.splice(idx, 1);
    renderSubRows();
  });

  const close = () => cleanupPlanModal();
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  modal.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));

  modal.querySelector('#purpose-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncSubRowsFromInputs();

    const name = modal.querySelector('#purpose-name-input')?.value.trim() || '';
    const budgetLimit = parseRawCurrencyInput(budgetInput?.value || '');
    const status = isEdit
      ? (modal.querySelector('#purpose-status-select')?.value || existingPurpose.status || PURPOSE_STATUSES.ACTIVE)
      : PURPOSE_STATUSES.ACTIVE;
    const errorBox = modal.querySelector('#purpose-modal-error');

    const cleanedSubCategories = subRows.map((row, idx) => ({
      id: row.id || `sub_${Date.now()}_${idx}`,
      name: String(row.name || '').trim(),
      icon: row.icon || 'tag',
      color: resolveSafeHexColor(row.color, PURPOSE_COLOR_CHOICES[idx % PURPOSE_COLOR_CHOICES.length]),
    }));

    const validation = validatePurposePayload({
      name,
      budgetLimit,
      subCategories: cleanedSubCategories,
    });

    if (!validation.isValid) {
      if (errorBox) {
        errorBox.textContent = Object.values(validation.errors).join(' • ');
        errorBox.classList.remove('hidden');
      }
      return;
    }

    const payload = {
      ...(existingPurpose || {}),
      id: existingPurpose?.id || `purpose_${Date.now()}`,
      name,
      icon: chosenIcon,
      color: chosenColor,
      budgetLimit,
      status,
      createdAt: existingPurpose?.createdAt || new Date().toISOString(),
      subCategories: cleanedSubCategories,
    };

    const submitBtn = modal.querySelector('button[form="purpose-modal-form"][type="submit"]');
    if (errorBox) errorBox.classList.add('hidden');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang lưu...';
    }

    try {
      await onSavePurpose?.(payload, isEdit);
      close();
    } catch (err) {
      if (errorBox) {
        errorBox.textContent = err?.message || 'Không thể lưu mục đích riêng. Vui lòng thử lại.';
        errorBox.classList.remove('hidden');
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = isEdit ? 'Lưu thay đổi' : 'Tạo mục đích';
      }
    }
  });
}

/**
 * Render Purposes List Sub-tab markup.
 */
function renderPurposesListHtml({ purposes, transactions, isBalanceHidden }) {
  const formatMaybeHidden = (amt) => (isBalanceHidden ? '•••••••• ₫' : formatCurrencyVND(amt));

  const activeAndCompleted = purposes.filter((p) => p && p.status !== PURPOSE_STATUSES.ARCHIVED);
  const archivedPurposes = purposes.filter((p) => p && p.status === PURPOSE_STATUSES.ARCHIVED);

  const activeOnly = purposes.filter((p) => p && p.status === PURPOSE_STATUSES.ACTIVE);
  let totalBudget = 0;
  let totalSpent = 0;
  activeOnly.forEach((p) => {
    totalBudget += Number(p.budgetLimit) || 0;
    const m = calculatePurposeMetrics(transactions, p);
    totalSpent += m.totalExpense;
  });

  const overallHealth =
    totalBudget > 0
      ? evaluateBudgetHealth(totalSpent, totalBudget)
      : { percent: 0, status: 'safe', remaining: 0 };
  const overallStyle = getBudgetStatusStyle(overallHealth.status);

  const renderPurposeCard = (purpose, muted = false) => {
    const metrics = calculatePurposeMetrics(transactions, purpose);
    const style = getBudgetStatusStyle(metrics.status);
    const statusMeta = getPurposeStatusMeta(purpose.status);
    const hex = resolveSafeHexColor(purpose.color, '#4f46e5');
    const pct = Math.min(100, Math.max(0, Number(metrics.percentUsed) || 0));
    const subCategories = Array.isArray(purpose.subCategories) ? purpose.subCategories : [];

    return `
      <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3 ${muted ? 'opacity-75' : ''}">
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-10 h-10 rounded-[6px] flex items-center justify-center shrink-0"
              style="background-color: ${escapeHtml(hex)}1a; color: ${escapeHtml(hex)};"
            >
              <i data-lucide="${escapeHtml(purpose.icon || 'sparkles')}" class="w-5 h-5"></i>
            </span>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <h3 class="min-w-0 max-w-full text-base font-bold text-slate-900 truncate">${escapeHtml(purpose.name)}</h3>
                <span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] text-[13px] font-semibold border ${statusMeta.badgeClass}">
                  ${escapeHtml(statusMeta.label)}
                </span>
              </div>
              <p class="text-[13px] text-slate-500 mt-0.5">
                Đã chi <span class="whitespace-nowrap">${escapeHtml(formatMaybeHidden(metrics.totalExpense))}</span> / <span class="whitespace-nowrap">${escapeHtml(formatMaybeHidden(purpose.budgetLimit || 0))}</span>
              </p>
            </div>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-edit-purpose="${escapeHtml(purpose.id)}"
              aria-label="Sửa mục đích"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 active:scale-95 flex items-center justify-center transition"
            >
              <i data-lucide="pencil" class="w-4 h-4"></i>
            </button>
            <button
              type="button"
              data-delete-purpose="${escapeHtml(purpose.id)}"
              aria-label="Xóa hoặc lưu trữ mục đích"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center transition"
            >
              <i data-lucide="${muted ? 'archive' : 'trash-2'}" class="w-4 h-4"></i>
            </button>
          </div>
        </div>

        <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full rounded-full ${style.barColor} transition-all" style="width: ${pct}%;"></div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[13px]">
          <span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] font-semibold border ${style.badgeClass}">
            ${escapeHtml(style.label)} · ${Number(metrics.percentUsed || 0).toFixed(0)}%
          </span>
          <div class="min-w-0 text-right">
            ${
              metrics.totalIncome > 0
                ? `<span class="text-emerald-600 font-semibold mr-2 whitespace-nowrap">+Thu riêng ${escapeHtml(formatMaybeHidden(metrics.totalIncome))}</span>`
                : ''
            }
            <span class="font-semibold whitespace-nowrap ${style.textClass}">
              ${Number(metrics.remainingBudget) >= 0 ? 'Còn ' : 'Vượt '}${escapeHtml(formatMaybeHidden(Math.abs(Number(metrics.remainingBudget) || 0)))}
            </span>
          </div>
        </div>

        ${
          subCategories.length > 0
            ? `
            <div class="flex items-center gap-1.5 overflow-x-auto snap-x no-scrollbar pt-0.5">
              ${subCategories
                .slice(0, 4)
                .map(
                  (sc) => `
                    <span class="shrink-0 snap-start px-2.5 py-1 rounded-[6px] bg-slate-100 text-slate-600 text-[13px] font-medium">
                      ${escapeHtml(sc.name)}
                    </span>
                  `
                )
                .join('')}
              ${
                subCategories.length > 4
                  ? `<span class="shrink-0 snap-start px-2.5 py-1 rounded-[6px] bg-slate-100 text-slate-500 text-[13px] font-medium">+${subCategories.length - 4}</span>`
                  : ''
              }
            </div>
          `
            : ''
        }

        <div class="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
          <button
            type="button"
            data-open-purpose="${escapeHtml(purpose.id)}"
            class="min-w-0 whitespace-nowrap min-h-[44px] h-11 inline-flex items-center gap-1 text-[15px] font-semibold text-indigo-600 hover:text-indigo-700 active:scale-95 transition"
          >
            <span>Xem chi tiết &amp; biểu đồ</span>
            <i data-lucide="chevron-right" class="w-4 h-4"></i>
          </button>
          ${
            !muted
              ? `
              <button
                type="button"
                data-add-purpose-tx="${escapeHtml(purpose.id)}"
                class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-50 text-indigo-700 hover:bg-indigo-100 active:scale-95 text-[15px] font-semibold transition"
              >
                <i data-lucide="plus-circle" class="w-4 h-4"></i>
                Ghi giao dịch
              </button>
            `
              : ''
          }
        </div>
      </div>
    `;
  };

  return `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="text-[13px] font-medium text-slate-500">Quỹ chiến dịch &amp; mục đích riêng</p>
          <p class="text-base font-bold text-slate-900">${activeOnly.length} mục đích đang chạy / ${purposes.length} tổng cộng</p>
        </div>
        <button
          type="button"
          data-plan-action="add-purpose"
          class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 transition shadow-sm"
        >
          <i data-lucide="plus" class="w-4 h-4"></i>
          Tạo mục đích
        </button>
      </div>

      ${
        activeAndCompleted.length > 0
          ? `
          <div class="flex items-center gap-2 overflow-x-auto snap-x no-scrollbar py-0.5">
            ${activeAndCompleted
              .map((p) => {
                const pHex = resolveSafeHexColor(p.color, '#4f46e5');
                return `
                  <button
                    type="button"
                    data-open-purpose="${escapeHtml(p.id)}"
                    class="shrink-0 snap-start min-h-[44px] h-11 px-3.5 rounded-[6px] bg-white border border-slate-200/80 shadow-xs inline-flex items-center gap-2 text-[15px] font-semibold text-slate-700 hover:border-indigo-300 active:scale-95 transition"
                  >
                    <span
                      class="w-6 h-6 rounded-[6px] flex items-center justify-center shrink-0"
                      style="background-color: ${escapeHtml(pHex)}1a; color: ${escapeHtml(pHex)};"
                    >
                      <i data-lucide="${escapeHtml(p.icon || 'sparkles')}" class="w-3.5 h-3.5"></i>
                    </span>
                    <span class="max-w-[140px] truncate">${escapeHtml(p.name)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `
          : ''
      }

      <!-- Overall Active Purposes Banner -->
      <div class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[13px] font-medium text-slate-500">Tổng ngân sách các mục đích đang chạy</p>
            <p class="text-lg font-bold tabular-nums whitespace-nowrap text-slate-900 mt-0.5">${escapeHtml(formatMaybeHidden(totalBudget))}</p>
          </div>
          <span class="px-2.5 py-1 shrink-0 whitespace-nowrap rounded-[6px] text-[13px] font-semibold border ${overallStyle.badgeClass}">
            ${escapeHtml(overallStyle.label)}
          </span>
        </div>

        <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
          <div
            class="h-full rounded-full ${overallStyle.barColor} transition-all duration-300"
            style="width: ${Math.min(100, Math.max(0, Number(overallHealth.percent) || 0))}%;"
          ></div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[13px] text-slate-600">
          <span class="whitespace-nowrap">Đã chi: <strong class="text-slate-900">${escapeHtml(formatMaybeHidden(totalSpent))}</strong></span>
          <span class="whitespace-nowrap">
            ${Number(overallHealth.remaining) >= 0 ? 'Còn lại:' : 'Vượt:'}
            <strong class="whitespace-nowrap ${overallStyle.textClass}">
              ${escapeHtml(formatMaybeHidden(Math.abs(Number(overallHealth.remaining) || 0)))}
            </strong>
          </span>
        </div>
      </div>

      <!-- Active & Completed Purposes -->
      ${
        activeAndCompleted.length === 0
          ? `
          <div class="bg-white rounded-[6px] border border-dashed border-slate-200 p-6 text-center">
            <div class="w-11 h-11 rounded-[6px] bg-indigo-50 text-indigo-600 mx-auto flex items-center justify-center mb-3">
              <i data-lucide="sparkles" class="w-5 h-5"></i>
            </div>
            <p class="text-base font-bold text-slate-800">Chưa có mục đích riêng nào</p>
            <p class="text-[15px] text-slate-500 mt-1">Tạo quỹ riêng cho chiến dịch giảm cân, khóa học, hoặc sở thích cá nhân.</p>
          </div>
        `
          : `<div class="space-y-3">${activeAndCompleted.map((p) => renderPurposeCard(p, false)).join('')}</div>`
      }

      <!-- Archived Purposes -->
      ${
        archivedPurposes.length > 0
          ? `
          <div class="space-y-2.5 pt-2">
            <p class="text-[13px] font-semibold uppercase tracking-wider text-slate-400">Đã lưu trữ (${archivedPurposes.length})</p>
            <div class="space-y-3">
              ${archivedPurposes.map((p) => renderPurposeCard(p, true)).join('')}
            </div>
          </div>
        `
          : ''
      }
    </div>
  `;
}

/**
 * Render Purpose Detail view (budget progress card, sub-category doughnut chart, and purpose transaction list).
 */
function renderPurposeDetailHtml({ purpose, transactions, wallets, isBalanceHidden }) {
  const formatMaybeHidden = (amt) => (isBalanceHidden ? '•••••••• ₫' : formatCurrencyVND(amt));
  const metrics = calculatePurposeMetrics(transactions, purpose);
  const style = getBudgetStatusStyle(metrics.status);
  const statusMeta = getPurposeStatusMeta(purpose.status);
  const hex = resolveSafeHexColor(purpose.color, '#4f46e5');
  const pct = Math.min(100, Math.max(0, Number(metrics.percentUsed) || 0));
  const breakdown = calculatePurposeSubCategoryBreakdown(transactions, purpose);
  const itemInsights = aggregatePurposeItemInsights(transactions, purpose.id);
  const purposeTransactions = transactions.filter((tx) => tx && tx.purposeId === purpose.id);
  const groups = groupTransactionsByDate(purposeTransactions) || [];

  const topItems = Array.isArray(itemInsights?.topItems) ? itemInsights.topItems.slice(0, 6) : [];
  const byVendor = Array.isArray(itemInsights?.byVendor) ? itemInsights.byVendor.slice(0, 6) : [];
  const hasItemInsights = topItems.length > 0 || byVendor.length > 0;

  const subCatMap = new Map(
    (Array.isArray(purpose.subCategories) ? purpose.subCategories : []).map((sc) => [sc.id, sc])
  );
  const walletMap = new Map((Array.isArray(wallets) ? wallets : DEFAULT_WALLETS).map((w) => [w.id, w]));

  const isArchived = purpose.status === PURPOSE_STATUSES.ARCHIVED;
  const nextToggleStatus =
    purpose.status === PURPOSE_STATUSES.COMPLETED ? PURPOSE_STATUSES.ACTIVE : PURPOSE_STATUSES.COMPLETED;
  const toggleLabel =
    purpose.status === PURPOSE_STATUSES.COMPLETED ? 'Kích hoạt lại' : 'Đánh dấu hoàn thành';

  return {
    breakdown,
    html: `
      <div class="space-y-5">
        <!-- Detail Top Bar -->
        <div class="flex items-center justify-between gap-2">
          <button
            type="button"
            data-purpose-action="back-to-list"
            class="min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-white border border-slate-200 text-[15px] font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 shadow-sm transition"
          >
            <i data-lucide="arrow-left" class="w-4 h-4"></i>
            <span>Danh sách</span>
          </button>

          <div class="flex items-center gap-1.5">
            ${
              !isArchived
                ? `
                <button
                  type="button"
                  data-add-purpose-tx="${escapeHtml(purpose.id)}"
                  class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-600 text-white text-[15px] font-semibold hover:bg-indigo-700 active:scale-95 shadow-sm transition"
                >
                  <i data-lucide="plus" class="w-4 h-4"></i>
                  <span>Giao dịch</span>
                </button>
              `
                : ''
            }
            <button
              type="button"
              data-edit-purpose="${escapeHtml(purpose.id)}"
              aria-label="Sửa mục đích"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-white border border-slate-200 text-slate-600 hover:text-indigo-600 active:scale-95 flex items-center justify-center transition"
            >
              <i data-lucide="pencil" class="w-4 h-4"></i>
            </button>
            <button
              type="button"
              data-delete-purpose="${escapeHtml(purpose.id)}"
              aria-label="Xóa hoặc lưu trữ mục đích"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-white border border-slate-200 text-slate-600 hover:text-rose-600 active:scale-95 flex items-center justify-center transition"
            >
              <i data-lucide="${isArchived ? 'archive' : 'trash-2'}" class="w-4 h-4"></i>
            </button>
          </div>
        </div>

        <!-- Purpose Budget Progress Card -->
        <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-3.5">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-3 min-w-0">
              <span
                class="w-11 h-11 rounded-[6px] flex items-center justify-center shrink-0"
                style="background-color: ${escapeHtml(hex)}1a; color: ${escapeHtml(hex)};"
              >
                <i data-lucide="${escapeHtml(purpose.icon || 'sparkles')}" class="w-5 h-5"></i>
              </span>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h2 class="text-lg font-bold text-slate-900 truncate">${escapeHtml(purpose.name)}</h2>
                  <span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] text-[13px] font-semibold border ${statusMeta.badgeClass}">
                    ${escapeHtml(statusMeta.label)}
                  </span>
                </div>
                <p class="text-[13px] text-slate-500 mt-0.5">
                  Hạn mức: <strong class="text-slate-800">${escapeHtml(formatMaybeHidden(purpose.budgetLimit || 0))}</strong>
                </p>
              </div>
            </div>

            ${
              !isArchived
                ? `
                <button
                  type="button"
                  data-toggle-purpose-status="${escapeHtml(purpose.id)}"
                  data-next-status="${escapeHtml(nextToggleStatus)}"
                  class="shrink-0 min-h-[44px] h-11 px-3 py-2 rounded-[6px] bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 active:scale-95 text-[13px] font-semibold text-slate-700 transition"
                >
                  ${escapeHtml(toggleLabel)}
                </button>
              `
                : ''
            }
          </div>

          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[13px]">
              <span class="text-slate-600">
                Đã chi: <strong class="text-slate-900">${escapeHtml(formatMaybeHidden(metrics.totalExpense))}</strong>
              </span>
              <span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] text-[13px] font-semibold border ${style.badgeClass}">
                ${escapeHtml(style.label)} · ${Number(metrics.percentUsed || 0).toFixed(1)}%
              </span>
            </div>
            <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
              <div class="h-full rounded-full ${style.barColor} transition-all" style="width: ${pct}%;"></div>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <div class="rounded-[6px] bg-slate-50 p-3">
              <p class="text-[13px] font-medium text-slate-500">
                ${Number(metrics.remainingBudget) >= 0 ? 'Còn lại' : 'Vượt hạn mức'}
              </p>
              <p class="text-base font-bold ${style.textClass} mt-0.5 truncate">
                ${escapeHtml(formatMaybeHidden(Math.abs(Number(metrics.remainingBudget) || 0)))}
              </p>
            </div>
            <div class="rounded-[6px] bg-slate-50 p-3">
              <p class="text-[13px] font-medium text-slate-500">Thu / Tài trợ</p>
              <p class="text-base font-bold text-emerald-600 mt-0.5 truncate">
                ${escapeHtml(formatMaybeHidden(metrics.totalIncome))}
              </p>
            </div>
            <div class="rounded-[6px] bg-slate-50 p-3">
              <p class="text-[13px] font-medium text-slate-500">Chi ròng</p>
              <p class="text-base font-bold text-slate-900 mt-0.5 truncate">
                ${escapeHtml(formatMaybeHidden(metrics.netSpent))}
              </p>
            </div>
          </div>
        </section>

        <!-- Sub-category Breakdown Chart & Legend -->
        <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0">
              <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Cơ cấu chi tiêu theo danh mục con</h3>
              <p class="text-[13px] text-slate-500">Phân bổ chi tiêu trong ${escapeHtml(purpose.name)}</p>
            </div>
          </div>

          ${
            breakdown.length === 0
              ? `
              <div class="rounded-[6px] border border-dashed border-slate-200 p-6 text-center space-y-2.5">
                <p class="text-base font-bold text-slate-800">Chưa có khoản chi nào cho mục đích này</p>
                <p class="text-[13px] text-slate-500">Ghi giao dịch để xem biểu đồ tỷ trọng từng danh mục con.</p>
                ${
                  !isArchived
                    ? `
                    <button
                      type="button"
                      data-add-purpose-tx="${escapeHtml(purpose.id)}"
                      class="min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-indigo-50 text-indigo-700 text-[15px] font-semibold hover:bg-indigo-100 active:scale-95 transition"
                    >
                      <i data-lucide="plus" class="w-4 h-4"></i>
                      Ghi giao dịch đầu tiên
                    </button>
                  `
                    : ''
                }
              </div>
            `
              : `
              <div class="relative h-48 flex items-center justify-center">
                <canvas id="purpose-subcategory-chart"></canvas>
              </div>
              <div class="space-y-3">
                ${breakdown
                  .map((item) => {
                    const sc = item.subCategory || {};
                    const scHex = resolveSafeHexColor(sc.color, '#64748b');
                    const itemPct = Math.min(100, Math.max(0, Number(item.percentage) || 0));
                    return `
                      <div class="space-y-1.5">
                        <div class="flex items-center justify-between gap-2">
                          <div class="flex items-center gap-2 min-w-0">
                            <span
                              class="w-8 h-8 rounded-[6px] flex items-center justify-center shrink-0"
                              style="background-color: ${escapeHtml(scHex)}1a; color: ${escapeHtml(scHex)};"
                            >
                              <i data-lucide="${escapeHtml(sc.icon || 'tag')}" class="w-4 h-4"></i>
                            </span>
                            <span class="text-[15px] font-semibold text-slate-800 truncate">${escapeHtml(sc.name || 'Khác')}</span>
                          </div>
                          <div class="text-right shrink-0">
                            <span class="text-base font-bold text-slate-900 tabular-nums whitespace-nowrap">${escapeHtml(formatMaybeHidden(item.amount))}</span>
                            <span class="text-[13px] text-slate-500 ml-1 whitespace-nowrap">(${Number(item.percentage || 0).toFixed(1)}%)</span>
                          </div>
                        </div>
                        <div class="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div class="h-full rounded-full" style="width: ${itemPct}%; background-color: ${escapeHtml(scHex)};"></div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
          }
        </section>

        <!-- Itemized Line Items & Vendor Insights (BR-ITEM-03) -->
        <section class="bg-white rounded-[6px] border border-slate-200/80 p-4 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0">
              <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Chi tiêu theo Món &amp; Nơi mua</h3>
              <p class="text-[13px] text-slate-500">Tổng hợp từ các giao dịch đã tách chi tiết món</p>
            </div>
            <span class="w-9 h-9 rounded-[6px] bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <i data-lucide="receipt" class="w-4 h-4"></i>
            </span>
          </div>

          ${
            !hasItemInsights
              ? `
              <div class="rounded-[6px] border border-dashed border-slate-200 p-5 text-center space-y-1.5">
                <p class="text-base font-bold text-slate-800">Chưa có dữ liệu tách món</p>
                <p class="text-[13px] text-slate-500">
                  Khi thêm giao dịch, bật <strong>+ Tách chi tiết từng món / Combo</strong> để theo dõi giá &amp; nơi mua.
                </p>
              </div>
            `
              : `
              <div class="space-y-4">
                ${
                  topItems.length > 0
                    ? `
                    <div class="space-y-2.5">
                      <p class="text-[13px] font-bold uppercase tracking-wider text-slate-500">Top món chi nhiều nhất</p>
                      <div class="divide-y divide-slate-100 rounded-[6px] border border-slate-100 bg-slate-50/50">
                        ${topItems
                          .map(
                            (entry, idx) => `
                              <div class="p-3.5 flex items-center justify-between gap-2">
                                <div class="flex items-center gap-2.5 min-w-0">
                                  <span class="w-6 h-6 rounded-[6px] bg-indigo-100 text-indigo-700 text-[13px] font-bold flex items-center justify-center shrink-0">
                                    ${idx + 1}
                                  </span>
                                  <div class="min-w-0">
                                    <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(entry.itemName)}</p>
                                    <div class="flex items-center gap-1.5 flex-wrap mt-0.5 text-[13px] text-slate-500">
                                      ${
                                        entry.vendorOrNote
                                          ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-white border border-slate-200/80 text-slate-600 font-medium max-w-[160px] truncate"><i data-lucide="map-pin" class="w-3 h-3 shrink-0 text-indigo-500"></i>${escapeHtml(entry.vendorOrNote)}</span>`
                                          : ''
                                      }
                                      <span>SL: <strong class="text-slate-700">${escapeHtml(entry.totalQty)}</strong></span>
                                    </div>
                                  </div>
                                </div>
                                <span class="text-base font-bold text-slate-900 tabular-nums shrink-0 whitespace-nowrap">
                                  ${escapeHtml(formatMaybeHidden(entry.totalSpent))}
                                </span>
                              </div>
                            `
                          )
                          .join('')}
                      </div>
                    </div>
                  `
                    : ''
                }

                ${
                  byVendor.length > 0
                    ? `
                    <div class="space-y-2.5">
                      <p class="text-[13px] font-bold uppercase tracking-wider text-slate-500">Phân bổ theo nơi mua / nguồn</p>
                      <div class="space-y-3">
                        ${byVendor
                          .map((v) => {
                            const vendorPct = Math.min(100, Math.max(0, Number(v.percent) || 0));
                            return `
                              <div class="space-y-1.5">
                                <div class="flex items-center justify-between gap-2">
                                  <div class="flex items-center gap-2 min-w-0">
                                    <span class="w-7 h-7 rounded-[6px] bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                                      <i data-lucide="store" class="w-4 h-4"></i>
                                    </span>
                                    <span class="text-[15px] font-semibold text-slate-800 truncate">${escapeHtml(v.vendor)}</span>
                                  </div>
                                  <div class="text-right shrink-0">
                                    <span class="text-base font-bold text-slate-900 tabular-nums whitespace-nowrap">${escapeHtml(formatMaybeHidden(v.totalSpent))}</span>
                                    <span class="text-[13px] text-slate-500 ml-1 whitespace-nowrap">(${Number(v.percent || 0).toFixed(1)}%)</span>
                                  </div>
                                </div>
                                <div class="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                  <div class="h-full rounded-full bg-indigo-500" style="width: ${vendorPct}%;"></div>
                                </div>
                              </div>
                            `;
                          })
                          .join('')}
                      </div>
                    </div>
                  `
                    : ''
                }
              </div>
            `
          }
        </section>

        <!-- Purpose Transaction List -->
        <section class="space-y-3">
          <div class="flex items-center justify-between px-0.5">
            <h3 class="min-w-0 break-words text-lg font-bold text-slate-900">Giao dịch thuộc mục đích này</h3>
            <span class="px-2.5 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-slate-200/70 text-slate-700 text-[13px] font-semibold">
              ${purposeTransactions.length}
            </span>
          </div>

          ${
            groups.length === 0
              ? `
              <div class="bg-white rounded-[6px] border border-dashed border-slate-200 p-6 text-center">
                <p class="text-base font-bold text-slate-800">Chưa có giao dịch nào</p>
                <p class="text-[13px] text-slate-500 mt-1">Các khoản thu/chi gắn mục đích này sẽ xuất hiện tại đây.</p>
              </div>
            `
              : `
              <div class="space-y-3">
                ${groups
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
                              isBalanceHidden
                                ? '••••••••'
                                : `${dailySign}${formatCurrencyVND(Math.abs(dailyTotal))}`
                            )}
                          </span>
                        </div>
                        <div class="divide-y divide-slate-100">
                          ${items
                            .map((tx) => {
                              const sc = subCatMap.get(tx.subCategoryId) || {
                                name: tx.subCategoryId || 'Khác',
                                icon: 'tag',
                                color: '#64748b',
                              };
                              const scHex = resolveSafeHexColor(sc.color, '#64748b');
                              const wallet = walletMap.get(tx.walletId) || { name: 'Ví tiền' };
                              const isIncome = tx.type === TRANSACTION_TYPES.INCOME;
                              const lineItems = Array.isArray(tx.lineItems) ? tx.lineItems : [];
                              const hasLineItems = lineItems.length > 0;
                              const isExpanded = hasLineItems && expandedPurposeTxIds.has(tx.id);
                              return `
                                <div class="p-3.5 sm:px-4 space-y-2.5">
                                  <div class="flex items-center justify-between gap-2">
                                    <div class="flex items-center gap-3 min-w-0">
                                      <span
                                        class="w-10 h-10 rounded-[6px] flex items-center justify-center shrink-0"
                                        style="background-color: ${escapeHtml(scHex)}1a; color: ${escapeHtml(scHex)};"
                                      >
                                        <i data-lucide="${escapeHtml(sc.icon || 'tag')}" class="w-4 h-4"></i>
                                      </span>
                                      <div class="min-w-0">
                                        <div class="flex items-center gap-1.5 flex-wrap">
                                          <p class="text-base font-bold text-slate-900 truncate">${escapeHtml(sc.name)}</p>
                                          ${
                                            hasLineItems
                                              ? `
                                              <button
                                                type="button"
                                                data-toggle-tx-items="${escapeHtml(tx.id)}"
                                                aria-expanded="${isExpanded ? 'true' : 'false'}"
                                                class="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[13px] font-semibold active:scale-95 transition"
                                              >
                                                <i data-lucide="list" class="w-3 h-3"></i>
                                                <span>${lineItems.length} món</span>
                                                <span data-chevron class="inline-flex transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}">
                                                  <i data-lucide="chevron-down" class="w-3 h-3"></i>
                                                </span>
                                              </button>
                                            `
                                              : ''
                                          }
                                        </div>
                                        <p class="text-[13px] text-slate-500 truncate">
                                          ${escapeHtml(tx.note || wallet.name)}
                                          ${tx.note ? ` · ${escapeHtml(wallet.name)}` : ''}
                                        </p>
                                      </div>
                                    </div>

                                    <div class="flex items-center gap-1 shrink-0">
                                      <span class="text-base font-bold tabular-nums whitespace-nowrap ${isIncome ? 'text-emerald-600' : 'text-rose-600'} mr-0.5">
                                        ${escapeHtml(
                                          isBalanceHidden
                                            ? '•••••• ₫'
                                            : `${isIncome ? '+' : '-'}${formatCurrencyVND(tx.amount)}`
                                        )}
                                      </span>
                                      <button
                                        type="button"
                                        data-purpose-edit-tx="${escapeHtml(tx.id)}"
                                        aria-label="Sửa giao dịch"
                                        class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 active:scale-95 flex items-center justify-center transition"
                                      >
                                        <i data-lucide="pencil" class="w-4 h-4"></i>
                                      </button>
                                      <button
                                        type="button"
                                        data-purpose-delete-tx="${escapeHtml(tx.id)}"
                                        aria-label="Xóa giao dịch"
                                        class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center transition"
                                      >
                                        <i data-lucide="trash-2" class="w-4 h-4"></i>
                                      </button>
                                    </div>
                                  </div>

                                  ${
                                    hasLineItems
                                      ? `
                                      <div
                                        data-tx-items-panel="${escapeHtml(tx.id)}"
                                        class="${isExpanded ? '' : 'hidden'} ml-0 sm:ml-12 rounded-[6px] bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/60"
                                      >
                                        ${lineItems
                                          .map((li) => {
                                            const itemSub = subCatMap.get(li?.subCategoryId) || sc;
                                            const itemSubHex = resolveSafeHexColor(itemSub?.color, scHex);
                                            const qtyDisplay = Number(li?.quantity) || 1;
                                            const unitDisplay = Number(li?.unitPrice) || 0;
                                            const subDisplay = Number(li?.subtotal) || Math.round(qtyDisplay * unitDisplay);
                                            return `
                                              <div class="p-3 flex items-start justify-between gap-2 text-[13px]">
                                                <div class="min-w-0 space-y-0.5">
                                                  <div class="flex items-center gap-1.5 flex-wrap">
                                                    <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${escapeHtml(itemSubHex)};"></span>
                                                    <span class="min-w-0 break-words text-[15px] font-semibold text-slate-800">${escapeHtml(li?.itemName || 'Món')}</span>
                                                    ${
                                                      li?.vendorOrNote
                                                        ? `<span class="px-1.5 py-0.5 max-w-full truncate rounded-[6px] bg-white border border-slate-200 text-[13px] text-slate-600">${escapeHtml(li.vendorOrNote)}</span>`
                                                        : ''
                                                    }
                                                  </div>
                                                  <p class="text-[13px] text-slate-500 pl-3.5">
                                                    ${escapeHtml(itemSub?.name || 'Khác')} · SL ${escapeHtml(qtyDisplay)} × ${escapeHtml(
                                              isBalanceHidden ? '••••' : formatCurrencyVND(unitDisplay)
                                            )}
                                                  </p>
                                                </div>
                                                <span class="text-[15px] font-bold text-slate-900 tabular-nums shrink-0 whitespace-nowrap">
                                                  ${escapeHtml(isBalanceHidden ? '•••••• ₫' : formatCurrencyVND(subDisplay))}
                                                </span>
                                              </div>
                                            `;
                                          })
                                          .join('')}
                                      </div>
                                    `
                                      : ''
                                  }
                                </div>
                              `;
                            })
                            .join('')}
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
          }
        </section>
      </div>
    `,
  };
}

/**
 * Render the Plan (Budgets & Goals) and Settings view.
 * @param {HTMLElement} container
 * @param {object} state
 * @param {object} callbacks
 */
export function renderPlanAndSettingsView(container, state = {}, callbacks = {}) {
  if (!container) return;

  cleanupPlanModal();
  destroyPurposeChart();

  if (state.planSubTab && state.planSubTab !== lastStateSubTab) {
    activeSubTab = state.planSubTab;
    lastStateSubTab = state.planSubTab;
  }

  const transactions = Array.isArray(state.transactions) ? state.transactions : [];
  const categories =
    Array.isArray(state.categories) && state.categories.length > 0 ? state.categories : DEFAULT_CATEGORIES;
  const wallets = Array.isArray(state.wallets) && state.wallets.length > 0 ? state.wallets : DEFAULT_WALLETS;
  const budgets = Array.isArray(state.budgets) ? state.budgets : [];
  const goals = Array.isArray(state.goals) ? state.goals : [];
  const purposes = Array.isArray(state.purposes) ? state.purposes : [];
  const activeMonth = state.selectedMonth || localPlanMonth || getCurrentMonthKey(new Date());
  localPlanMonth = activeMonth;
  const isBalanceHidden = Boolean(state.isBalanceHidden);

  const breakdown = calculateCategoryBreakdown(transactions, TRANSACTION_TYPES.EXPENSE, activeMonth) || [];

  const subTabs = [
    { id: 'budgets', label: 'Ngân sách', icon: 'pie-chart' },
    { id: 'purposes', label: 'Mục đích riêng', icon: 'sparkles' },
    { id: 'goals', label: 'Mục tiêu', icon: 'target' },
    { id: 'cooling', label: 'Kho đóng băng', icon: 'snowflake' },
    { id: 'settings', label: 'Cài đặt', icon: 'settings' },
  ];

  const selectedPurpose = selectedPurposeId
    ? purposes.find((p) => p && p.id === selectedPurposeId) || null
    : null;
  if (selectedPurposeId && !selectedPurpose) {
    selectedPurposeId = null;
  }

  let bodyHtml = '';
  let purposeDetailBreakdown = [];

  if (activeSubTab === 'purposes') {
    if (selectedPurpose) {
      const detail = renderPurposeDetailHtml({
        purpose: selectedPurpose,
        transactions,
        wallets,
        isBalanceHidden,
      });
      bodyHtml = detail.html;
      purposeDetailBreakdown = detail.breakdown;
    } else {
      bodyHtml = renderPurposesListHtml({ purposes, transactions, isBalanceHidden });
    }
  } else if (activeSubTab === 'goals') {
    bodyHtml = renderGoalsTabHtml({ goals, isBalanceHidden });
  } else if (activeSubTab === 'cooling') {
    bodyHtml = renderCoolingTabHtml({
      state,
      coolingVault: Array.isArray(state.coolingVault) ? state.coolingVault : [],
      isBalanceHidden,
    });
  } else if (activeSubTab === 'settings') {
    bodyHtml = renderSettingsTabHtml({ state });
  } else {
    bodyHtml = renderBudgetsTabHtml({ activeMonth, budgets, categories, breakdown, isBalanceHidden });
  }

  container.innerHTML = `
    <div class="space-y-5 pb-24">
      <section class="space-y-3">
        <div>
          <h1 class="text-lg font-bold text-slate-900 tracking-tight">Kế hoạch &amp; Cài đặt</h1>
          <p class="text-[13px] text-slate-500 mt-0.5">Kiểm soát hạn mức, mục đích riêng, tích lũy và bảo mật dữ liệu</p>
        </div>

        <div class="flex md:grid md:grid-cols-5 gap-1.5 overflow-x-auto snap-x no-scrollbar bg-slate-200/70 p-1 rounded-[6px]">
          ${subTabs
            .map((tab) => {
              const isSelected = activeSubTab === tab.id;
              return `
                <button
                  type="button"
                  data-plan-tab="${tab.id}"
                  class="shrink-0 snap-start min-h-[44px] min-w-[44px] h-11 flex items-center justify-center gap-1.5 py-2 px-3 sm:px-2 rounded-[6px] text-[15px] font-semibold whitespace-nowrap active:scale-95 transition ${
                    isSelected ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }"
                >
                  <i data-lucide="${tab.icon}" class="w-4 h-4 shrink-0"></i>
                  <span>${tab.label}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>

      ${bodyHtml}
    </div>
  `;

  if (
    activeSubTab === 'purposes' &&
    selectedPurpose &&
    purposeDetailBreakdown.length > 0 &&
    typeof window.Chart === 'function'
  ) {
    const purposeCanvas = container.querySelector('#purpose-subcategory-chart');
    if (purposeCanvas) {
      purposeChartInstance = new window.Chart(purposeCanvas.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: purposeDetailBreakdown.map((item) => item.subCategory?.name || 'Khác'),
          datasets: [
            {
              data: purposeDetailBreakdown.map((item) => Number(item.amount) || 0),
              backgroundColor: purposeDetailBreakdown.map((item) =>
                resolveSafeHexColor(item.subCategory?.color, '#64748b')
              ),
              borderWidth: 2,
              borderColor: '#ffffff',
              hoverOffset: 6,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '68%',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const val = Number(ctx.raw) || 0;
                  const pct = purposeDetailBreakdown[ctx.dataIndex]?.percentage ?? 0;
                  const valStr = isBalanceHidden ? '•••••• ₫' : formatCurrencyVND(val);
                  return ` ${ctx.label}: ${valStr} (${Number(pct).toFixed(1)}%)`;
                },
              },
            },
          },
        },
      });
    }
  }

  // Sub-tab switching
  container.querySelectorAll('[data-plan-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.getAttribute('data-plan-tab');
      if (nextTab && nextTab !== activeSubTab) {
        activeSubTab = nextTab;
        lastStateSubTab = nextTab;
        if (nextTab !== 'purposes') {
          selectedPurposeId = null;
        }
        destroyPurposeChart();
        if (typeof callbacks.onSubTabChange === 'function') {
          callbacks.onSubTabChange(nextTab);
        } else {
          renderPlanAndSettingsView(container, { ...state, planSubTab: nextTab }, callbacks);
        }
      }
    });
  });

  // Hourly wage + Cooling-Off Vault
  bindCoolingAndWageEvents(container, state, callbacks);

  // Purpose CRUD & Detail navigation
  container.querySelector('[data-plan-action="add-purpose"]')?.addEventListener('click', () => {
    openPurposeModal({
      existingPurpose: null,
      transactions,
      onSavePurpose: callbacks.onSavePurpose,
    });
  });

  container.querySelectorAll('[data-open-purpose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPurposeId = btn.getAttribute('data-open-purpose') || null;
      renderPlanAndSettingsView(container, { ...state, planSubTab: 'purposes' }, callbacks);
    });
  });

  container.querySelector('[data-purpose-action="back-to-list"]')?.addEventListener('click', () => {
    selectedPurposeId = null;
    destroyPurposeChart();
    renderPlanAndSettingsView(container, { ...state, planSubTab: 'purposes' }, callbacks);
  });

  container.querySelectorAll('[data-edit-purpose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pId = btn.getAttribute('data-edit-purpose');
      const existingPurpose = purposes.find((p) => p && p.id === pId);
      if (existingPurpose) {
        openPurposeModal({
          existingPurpose,
          transactions,
          onSavePurpose: callbacks.onSavePurpose,
        });
      }
    });
  });

  container.querySelectorAll('[data-delete-purpose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pId = btn.getAttribute('data-delete-purpose');
      if (pId) {
        callbacks.onDeletePurpose?.(pId);
      }
    });
  });

  container.querySelectorAll('[data-toggle-purpose-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pId = btn.getAttribute('data-toggle-purpose-status');
      const nextStatus = btn.getAttribute('data-next-status');
      if (pId && nextStatus) {
        callbacks.onUpdatePurposeStatus?.(pId, nextStatus);
      }
    });
  });

  container.querySelectorAll('[data-add-purpose-tx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pId = btn.getAttribute('data-add-purpose-tx');
      if (pId) {
        callbacks.onAddTransaction?.({ defaultPurposeId: pId });
      }
    });
  });

  container.querySelectorAll('[data-purpose-edit-tx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const txId = btn.getAttribute('data-purpose-edit-tx');
      if (txId) {
        callbacks.onEditTransaction?.(txId);
      }
    });
  });

  container.querySelectorAll('[data-purpose-delete-tx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const txId = btn.getAttribute('data-purpose-delete-tx');
      if (txId) {
        callbacks.onDeleteTransaction?.(txId);
      }
    });
  });

  container.querySelectorAll('[data-toggle-tx-items]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const txId = btn.getAttribute('data-toggle-tx-items');
      if (!txId) return;
      const panel = Array.from(container.querySelectorAll('[data-tx-items-panel]')).find(
        (el) => el.getAttribute('data-tx-items-panel') === txId
      );
      if (!panel) return;
      const willExpand = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !willExpand);
      if (willExpand) {
        expandedPurposeTxIds.add(txId);
      } else {
        expandedPurposeTxIds.delete(txId);
      }
      btn.setAttribute('aria-expanded', willExpand ? 'true' : 'false');
      const chevron = btn.querySelector('[data-chevron]');
      if (chevron) {
        chevron.classList.toggle('rotate-180', willExpand);
      }
    });
  });

  // Month navigation inside Budgets tab
  const changeMonth = (nextMonth) => {
    localPlanMonth = nextMonth;
    if (typeof callbacks.onMonthChange === 'function') {
      callbacks.onMonthChange(nextMonth);
    } else {
      renderPlanAndSettingsView(container, { ...state, selectedMonth: nextMonth }, callbacks);
    }
  };
  container.querySelector('[data-plan-action="prev-month"]')?.addEventListener('click', () => {
    changeMonth(shiftMonthKey(activeMonth, -1));
  });
  container.querySelector('[data-plan-action="next-month"]')?.addEventListener('click', () => {
    changeMonth(shiftMonthKey(activeMonth, 1));
  });

  // Budget CRUD actions
  container.querySelector('[data-plan-action="add-budget"]')?.addEventListener('click', () => {
    openBudgetModal({
      categories,
      activeMonth,
      existingBudget: null,
      onSaveBudget: callbacks.onSaveBudget,
    });
  });

  container.querySelectorAll('[data-edit-budget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const categoryId = btn.getAttribute('data-edit-budget');
      const existing = budgets.find(
        (b) => b.categoryId === categoryId && (!b.monthKey || b.monthKey === activeMonth)
      );
      openBudgetModal({
        categories,
        activeMonth,
        existingBudget: existing || { categoryId, limit: 0 },
        onSaveBudget: callbacks.onSaveBudget,
      });
    });
  });

  container.querySelectorAll('[data-delete-budget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const categoryId = btn.getAttribute('data-delete-budget');
      if (categoryId) {
        callbacks.onDeleteBudget?.(categoryId, activeMonth);
      }
    });
  });

  // Goal CRUD actions
  container.querySelector('[data-plan-action="add-goal"]')?.addEventListener('click', () => {
    openGoalModal({ existingGoal: null, onSaveGoal: callbacks.onSaveGoal });
  });

  container.querySelectorAll('[data-edit-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const goalId = btn.getAttribute('data-edit-goal');
      const existingGoal = goals.find((g) => g.id === goalId);
      if (existingGoal) {
        openGoalModal({ existingGoal, onSaveGoal: callbacks.onSaveGoal });
      }
    });
  });

  container.querySelectorAll('[data-delete-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const goalId = btn.getAttribute('data-delete-goal');
      if (goalId) {
        callbacks.onDeleteGoal?.(goalId);
      }
    });
  });

  container.querySelectorAll('[data-contribute-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const goalId = btn.getAttribute('data-contribute-goal');
      const goal = goals.find((g) => g.id === goalId);
      if (goal) {
        openContributeGoalModal({ goal, onContributeGoal: callbacks.onContributeGoal });
      }
    });
  });

  // Settings actions
  const showInlineMessage = (selector, text, isError = false) => {
    const el = container.querySelector(selector);
    if (!el) return;
    el.textContent = text;
    el.className = `rounded-[6px] px-3 py-2 text-[13px] border ${
      isError ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'
    }`;
  };

  container.querySelector('#settings-export-encrypted-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = container.querySelector('#export-backup-password')?.value || '';
    if (password.length < SECURITY_POLICY.MIN_PASSWORD_LENGTH) {
      showInlineMessage(
        '#settings-export-msg',
        `Mật khẩu mã hóa cần ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.`,
        true
      );
      return;
    }
    try {
      await callbacks.onExportEncrypted?.(password);
      showInlineMessage('#settings-export-msg', 'Đã tạo và tải xuống tệp sao lưu mã hóa.', false);
      const input = container.querySelector('#export-backup-password');
      if (input) input.value = '';
    } catch (err) {
      showInlineMessage('#settings-export-msg', err?.message || 'Không thể mã hóa dữ liệu.', true);
    }
  });

  container.querySelector('#settings-import-encrypted-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fileInput = container.querySelector('#import-backup-file');
    const password = container.querySelector('#import-backup-password')?.value || '';
    const file = fileInput?.files?.[0];
    if (!file) {
      showInlineMessage('#settings-import-msg', 'Vui lòng chọn tệp sao lưu .json.', true);
      return;
    }
    if (!password) {
      showInlineMessage('#settings-import-msg', 'Vui lòng nhập mật khẩu giải mã.', true);
      return;
    }
    try {
      const content = await file.text();
      await callbacks.onImportEncrypted?.(content, password);
      showInlineMessage('#settings-import-msg', 'Khôi phục dữ liệu thành công.', false);
    } catch (err) {
      showInlineMessage('#settings-import-msg', err?.message || 'Sai mật khẩu hoặc tệp sao lưu không hợp lệ.', true);
    }
  });

  container.querySelector('[data-plan-action="migrate-legacy-data"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!btn || btn.disabled) return;

    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 ff-spin"></i><span>Đang đồng bộ dữ liệu lên Cloud...</span>`;
    window.lucide?.createIcons();

    try {
      const result = await migrateLocalDataToSupabase(state.user?.id || null);
      const txCount = Number(result?.counts?.transactions) || 0;
      const budgetCount = Number(result?.counts?.budgets) || 0;
      const goalCount = Number(result?.counts?.savingGoals) || 0;
      const summary = result?.skipped
        ? result.message
        : `Đã chuyển ${txCount} giao dịch, ${budgetCount} ngân sách và ${goalCount} mục tiêu lên Supabase Cloud.`;

      showToast({
        title: 'Đồng bộ thành công',
        message: summary,
        type: 'success',
      });
      await callbacks.onReloadState?.();
    } catch (err) {
      const msg = err?.message || 'Không thể đồng bộ dữ liệu cũ lên Supabase.';
      showInlineMessage('#settings-migrate-msg', msg, true);
      showToast({
        title: 'Lỗi đồng bộ dữ liệu',
        message: msg,
        type: 'error',
        duration: 5000,
      });
      btn.disabled = false;
      btn.innerHTML = originalHtml;
      window.lucide?.createIcons();
    }
  });

  container.querySelector('[data-plan-action="toggle-balance"]')?.addEventListener('click', () => {
    callbacks.onToggleBalanceVisibility?.();
  });
  container.querySelector('[data-plan-action="export-csv"]')?.addEventListener('click', () => {
    callbacks.onExportCSV?.();
  });
  container.querySelector('[data-plan-action="reset-data"]')?.addEventListener('click', () => {
    callbacks.onResetData?.();
  });
  container.querySelector('[data-plan-action="logout"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn) btn.disabled = true;
    try {
      if (supabase?.auth) {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      }
      await callbacks.onLogout?.({ alreadySignedOut: true });
    } catch (err) {
      if (btn) btn.disabled = false;
      showToast({
        title: 'Lỗi đăng xuất',
        message: err?.message || 'Không thể đăng xuất khỏi Supabase.',
        type: 'error',
        duration: 5000,
      });
    }
  });

  window.lucide?.createIcons();
}

