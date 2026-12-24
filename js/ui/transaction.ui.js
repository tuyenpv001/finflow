import {
  TRANSACTION_TYPES,
  DEFAULT_WALLETS,
  DEFAULT_CATEGORIES,
  validateTransactionPayload,
} from '../rules/finance.rules.js';
import {
  formatCurrencyVND,
  parseRawCurrencyInput,
} from '../rules/format.rules.js';
import {
  PURPOSE_STATUSES,
  validatePurposeTransactionScope,
  calculateLineItemsTotal,
  validateTransactionLineItems,
} from '../rules/purpose.rules.js';

import { findItemPriceHistory } from '../rules/price.rules.js';
import {
  calculateLaborHoursEquivalent,
  PSYCHOLOGY_DEFAULTS,
} from '../rules/psychology.rules.js';

const MODAL_ID = 'finflow-tx-modal';
const AMOUNT_PRESETS = [
  { label: '50k', value: 50000 },
  { label: '100k', value: 100000 },
  { label: '200k', value: 200000 },
  { label: '500k', value: 500000 },
  { label: '1tr', value: 1000000 },
];

let activeCleanup = null;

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

function getLocalDateISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function generateTransactionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateLineItemId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `item_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function parseDecimalQuantity(rawValue) {
  if (typeof rawValue === 'number') {
    return Number.isFinite(rawValue) && rawValue > 0 ? rawValue : 0;
  }
  const normalized = String(rawValue ?? '')
    .trim()
    .replace(/,/g, '.')
    .replace(/[^\d.]/g, '');
  if (!normalized) return 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function createBlankLineItem(defaultSubCategoryId = '') {
  return {
    id: generateLineItemId(),
    itemName: '',
    subCategoryId: defaultSubCategoryId || '',
    vendorOrNote: '',
    quantity: 1,
    unitPrice: 0,
    subtotal: 0,
  };
}

function resolveColorStyle(color, chartHex) {
  const rawColor = typeof color === 'string' ? color.trim() : '';
  const rawHex = typeof chartHex === 'string' ? chartHex.trim() : '';

  if (rawHex.startsWith('#')) {
    return {
      badgeClass: '',
      badgeStyle: `background-color: ${rawHex}1a; color: ${rawHex};`,
    };
  }

  if (rawColor.startsWith('#')) {
    return {
      badgeClass: '',
      badgeStyle: `background-color: ${rawColor}1a; color: ${rawColor};`,
    };
  }

  if (rawColor) {
    return {
      badgeClass: rawColor,
      badgeStyle: '',
    };
  }

  return {
    badgeClass: 'bg-slate-100 text-slate-600',
    badgeStyle: '',
  };
}

function extractInitialId(rawValue) {
  if (typeof rawValue === 'string') return rawValue;
  if (rawValue && typeof rawValue === 'object') return rawValue.id || '';
  return '';
}

function normalizeValidationErrors(errors) {
  const fieldMap = {};
  const messages = [];

  if (Array.isArray(errors)) {
    for (const err of errors) {
      if (typeof err === 'string' && err.trim()) {
        messages.push(err.trim());
      } else if (err && typeof err === 'object') {
        const msg = err.message || err.error || '';
        if (err.field && msg) {
          fieldMap[err.field] = msg;
        }
        if (msg) {
          messages.push(msg);
        }
      }
    }
  } else if (errors && typeof errors === 'object') {
    for (const [key, val] of Object.entries(errors)) {
      if (typeof val === 'string' && val.trim()) {
        fieldMap[key] = val.trim();
        messages.push(val.trim());
      }
    }
  }

  return { fieldMap, messages };
}

export function openTransactionModal(state = {}, editingTx = null, onSave = null, options = {}) {
  if (typeof activeCleanup === 'function') {
    activeCleanup();
  }
  const existingModal = document.getElementById(MODAL_ID);
  if (existingModal) {
    existingModal.remove();
  }

  const categories = Array.isArray(state?.categories) && state.categories.length
    ? state.categories
    : DEFAULT_CATEGORIES;
  const wallets = Array.isArray(state?.wallets) && state.wallets.length
    ? state.wallets
    : DEFAULT_WALLETS;
  const allPurposes = Array.isArray(state?.purposes) ? state.purposes : [];

  const isEdit = Boolean(editingTx);
  const requestedPurposeId =
    (typeof editingTx?.purposeId === 'string' && editingTx.purposeId.trim()) ||
    (!isEdit && typeof options?.defaultPurposeId === 'string' ? options.defaultPurposeId.trim() : '') ||
    '';
  const selectablePurposes = allPurposes.filter(
    (p) => p && (p.status === PURPOSE_STATUSES.ACTIVE || !p.status || p.id === requestedPurposeId)
  );
  const initialPurpose = selectablePurposes.find((p) => p.id === requestedPurposeId) || null;
  const initialPurposeId = initialPurpose ? initialPurpose.id : '';
  const initialSubCategoryId = initialPurpose
    ? (typeof editingTx?.subCategoryId === 'string' ? editingTx.subCategoryId.trim() : '')
    : '';

  const initialType = editingTx?.type || TRANSACTION_TYPES.EXPENSE;
  const matchingInitialCategories = categories.filter((c) => c.type === initialType);
  const initialCategoryId =
    extractInitialId(editingTx?.categoryId ?? editingTx?.category) ||
    matchingInitialCategories[0]?.id ||
    categories[0]?.id ||
    '';
  const initialWalletId =
    extractInitialId(editingTx?.walletId ?? editingTx?.wallet) ||
    wallets[0]?.id ||
    '';
  const prefillAmount = !isEdit ? Number(options?.defaultAmount) || 0 : 0;
  const initialAmount =
    typeof editingTx?.amount === 'number'
      ? editingTx.amount
      : prefillAmount > 0
        ? prefillAmount
        : parseRawCurrencyInput(editingTx?.amount || '');
  const initialDate = editingTx?.date
    ? String(editingTx.date).slice(0, 10)
    : getLocalDateISO(0);
  const initialNote =
    editingTx?.note || (!isEdit && typeof options?.defaultNote === 'string' ? options.defaultNote : '');

  const initialRawLineItems =
    initialPurpose && Array.isArray(editingTx?.lineItems) && editingTx.lineItems.length > 0
      ? editingTx.lineItems.map((item) => {
          const qty = parseDecimalQuantity(item?.quantity) || 1;
          const unitPrice =
            typeof item?.unitPrice === 'number'
              ? Math.max(0, Math.round(item.unitPrice))
              : parseRawCurrencyInput(item?.unitPrice || '');
          const subtotal = qty > 0 && unitPrice > 0 ? Math.round(qty * unitPrice) : Math.max(0, Math.round(Number(item?.subtotal) || 0));
          return {
            id: typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : generateLineItemId(),
            itemName: typeof item?.itemName === 'string' ? item.itemName : '',
            subCategoryId:
              typeof item?.subCategoryId === 'string' && item.subCategoryId.trim()
                ? item.subCategoryId.trim()
                : initialSubCategoryId,
            vendorOrNote: typeof item?.vendorOrNote === 'string' ? item.vendorOrNote : '',
            quantity: qty,
            unitPrice,
            subtotal,
          };
        })
      : [];

  const formState = {
    type: initialType,
    purposeId: initialPurposeId,
    subCategoryId: initialSubCategoryId,
    categoryId: initialCategoryId,
    walletId: initialWalletId,
    isItemized: initialRawLineItems.length > 0,
    lineItems: initialRawLineItems,
  };

  const previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const modalOverlay = document.createElement('div');
  modalOverlay.id = MODAL_ID;
  modalOverlay.setAttribute('role', 'dialog');
  modalOverlay.setAttribute('aria-modal', 'true');
  modalOverlay.setAttribute('aria-labelledby', 'tx-modal-title');
  modalOverlay.className =
    'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4';

  modalOverlay.innerHTML = `
    <div
      data-modal-panel
      class="w-full sm:max-w-lg max-h-[90dvh] bg-white rounded-t-[6px] sm:rounded-[6px] shadow-2xl flex flex-col overflow-hidden"
    >
      <!-- Fixed Header -->
      <div class="px-4 pt-2 pb-1.5 border-b border-slate-100 shrink-0 bg-white">
        <div class="w-10 h-1 rounded-full bg-slate-200 mx-auto mb-1 sm:hidden" aria-hidden="true"></div>
        <div class="flex items-center justify-between gap-2">
          <h2 id="tx-modal-title" class="min-w-0 truncate text-lg font-bold text-slate-900">
            ${isEdit ? 'Sửa giao dịch' : 'Thêm giao dịch'}
          </h2>
          <button
            type="button"
            data-action="close-modal"
            aria-label="Đóng"
            class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-500 hover:text-slate-700 hover:bg-slate-100 active:scale-95 flex items-center justify-center shrink-0 transition"
          >
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>
      </div>

      <!-- Scrollable Form Body -->
      <form id="finflow-tx-form" class="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-4 py-4 space-y-5" novalidate>
        <div
          id="tx-error-banner"
          class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
        ></div>

        <!-- Type Switcher -->
        <div class="grid grid-cols-2 gap-2 p-1 rounded-[6px] bg-slate-100" id="tx-type-switcher">
          <button
            type="button"
            data-tx-type="${escapeHtml(TRANSACTION_TYPES.EXPENSE)}"
            class="min-h-[44px] h-11 py-2.5 rounded-[6px] text-[15px] font-semibold active:scale-95 transition flex items-center justify-center gap-1.5"
          >
            <i data-lucide="arrow-up-right" class="w-4 h-4"></i>
            <span>Chi tiêu</span>
          </button>
          <button
            type="button"
            data-tx-type="${escapeHtml(TRANSACTION_TYPES.INCOME)}"
            class="min-h-[44px] h-11 py-2.5 rounded-[6px] text-[15px] font-semibold active:scale-95 transition flex items-center justify-center gap-1.5"
          >
            <i data-lucide="arrow-down-left" class="w-4 h-4"></i>
            <span>Thu nhập</span>
          </button>
        </div>

        <!-- Amount Input -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <label for="tx-amount-input" class="block text-[15px] font-semibold text-slate-700">
              Số tiền
            </label>
            <span
              id="tx-amount-auto-badge"
              class="hidden inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-2 py-0.5 rounded-[6px] bg-emerald-50 text-emerald-800 text-[13px] font-semibold"
            >
              <i data-lucide="calculator" class="w-3.5 h-3.5"></i>
              <span>Tự động từ món</span>
            </span>
          </div>
          <div class="relative">
            <input
              id="tx-amount-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              placeholder="0"
              value="${initialAmount > 0 ? escapeHtml(formatCurrencyVND(initialAmount, false)) : ''}"
              class="w-full min-w-0 pr-12 pl-4 py-3.5 rounded-[6px] bg-slate-50 border border-slate-200 text-2xl font-bold tabular-nums text-slate-900 placeholder:text-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition"
            />
            <span class="absolute right-4 top-1/2 -translate-y-1/2 text-lg font-bold text-slate-500 pointer-events-none">₫</span>
          </div>
          <p id="tx-error-amount" class="hidden text-[13px] font-medium text-rose-600"></p>
          <div
            id="tx-labor-hours-label"
            class="hidden rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] font-medium text-amber-800"
          ></div>

          <!-- Quick Presets -->
          <div class="flex items-center gap-2 overflow-x-auto snap-x no-scrollbar pt-0.5" id="tx-amount-presets">
            ${AMOUNT_PRESETS.map(
              (preset) => `
                <button
                  type="button"
                  data-preset-amount="${preset.value}"
                  class="shrink-0 whitespace-nowrap snap-start min-h-[44px] h-11 px-3.5 py-2 rounded-[6px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95 text-[15px] font-semibold text-slate-700 transition"
                >
                  ${escapeHtml(preset.label)}
                </button>
              `
            ).join('')}
          </div>
        </div>

        <!-- Itemized Line Items Section (Purpose Mode Only) -->
        <div id="tx-itemized-section" class="hidden space-y-3">
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              id="tx-itemized-toggle-btn"
              class="min-w-0 max-w-full min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 active:scale-95 text-[15px] font-semibold text-emerald-800 transition"
            >
              <i data-lucide="list-plus" class="w-4 h-4"></i>
              <span class="truncate">Tách từng món</span>
            </button>
            <span id="tx-line-items-count-badge" class="hidden text-[13px] font-semibold text-slate-500 shrink-0"></span>
          </div>

          <div
            id="tx-line-items-wrapper"
            class="hidden rounded-[6px] border border-slate-200 bg-slate-50/70 p-3 space-y-3"
          >
            <p id="tx-error-line-items" class="hidden text-[13px] font-medium text-rose-600"></p>
            <div id="tx-line-items-list" class="space-y-3"></div>
            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                id="tx-add-line-item-btn"
                class="shrink-0 whitespace-nowrap min-h-[44px] min-w-[44px] h-11 inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-50 active:scale-95 text-[15px] font-semibold transition"
              >
                <i data-lucide="plus" class="w-4 h-4"></i>
                <span>Thêm món</span>
              </button>
              <span id="tx-line-items-summary" class="ml-auto text-[15px] font-bold text-slate-800 tabular-nums whitespace-nowrap"></span>
            </div>
          </div>
        </div>

          <div
            id="tx-purpose-hint"
            class="hidden rounded-[6px] bg-emerald-50/80 border border-emerald-200/80 px-3 py-2 flex items-center justify-between gap-2 text-[13px] text-emerald-900"
          ></div>

        <!-- Category Grid -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div id="tx-category-heading" class="flex items-center gap-2 min-w-0">
              <span class="text-[15px] font-semibold text-slate-700">Danh mục</span>
            </div>
            <p id="tx-error-category" class="hidden text-[13px] font-medium text-rose-600"></p>
          </div>
          <div id="tx-category-grid" class="grid grid-cols-3 gap-2"></div>
        </div>

        <!-- Wallet Selector -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[15px] font-semibold text-slate-700">Ví thanh toán</span>
            <p id="tx-error-wallet" class="hidden text-[13px] font-medium text-rose-600"></p>
          </div>
          <div id="tx-wallet-list" class="grid grid-cols-2 gap-2"></div>
        </div>

        <!-- Date Input -->
        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label for="tx-date-input" class="whitespace-nowrap text-[15px] font-semibold text-slate-700">
              Ngày
            </label>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                data-date-offset="0"
                class="min-h-[44px] h-11 px-3 py-1.5 whitespace-nowrap rounded-[6px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95 text-[13px] font-semibold text-slate-600 transition"
              >Hôm nay</button>
              <button
                type="button"
                data-date-offset="-1"
                class="min-h-[44px] h-11 px-3 py-1.5 whitespace-nowrap rounded-[6px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 active:scale-95 text-[13px] font-semibold text-slate-600 transition"
              >Hôm qua</button>
            </div>
          </div>
          <input
            id="tx-date-input"
            type="date"
            value="${escapeHtml(initialDate)}"
            class="w-full min-h-[44px] h-11 px-3.5 py-2.5 rounded-[6px] bg-slate-50 border border-slate-200 text-base font-medium text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition"
          />
          <p id="tx-error-date" class="hidden text-[13px] font-medium text-rose-600"></p>
        </div>

        <!-- Note Input -->
        <div class="space-y-2">
          <label for="tx-note-input" class="block text-[15px] font-semibold text-slate-700">
            Ghi chú
          </label>
          <input
            id="tx-note-input"
            type="text"
            maxlength="200"
            value="${escapeHtml(initialNote)}"
            placeholder="Ví dụ: Ăn trưa cùng đồng nghiệp..."
            class="w-full min-h-[44px] h-11 px-3.5 py-2.5 rounded-[6px] bg-slate-50 border border-slate-200 text-base text-slate-800 placeholder:text-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition"
          />
          <p id="tx-error-note" class="hidden text-[13px] font-medium text-rose-600"></p>
        </div>

        <!-- Purpose Selector (Optional) -->
        <div class="space-y-2 ${selectablePurposes.length ? '' : 'hidden'}">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[15px] font-semibold text-slate-700">Gắn vào mục đích riêng</span>
            <p id="tx-error-purpose" class="hidden text-[13px] font-medium text-rose-600"></p>
          </div>
          <div id="tx-purpose-selector" class="flex items-center gap-2 overflow-x-auto snap-x pb-1 no-scrollbar"></div>
        </div>
      </form>

      <!-- Pinned Sticky Footer -->
      <div class="sticky bottom-0 z-10 shrink-0 px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white flex items-center justify-end gap-3">
        ${
          isEdit && typeof options?.onDelete === 'function'
            ? `<button
                type="button"
                id="tx-delete-btn"
                class="whitespace-nowrap min-h-[44px] h-12 px-4 inline-flex items-center gap-1.5 rounded-[6px] bg-rose-50 hover:bg-rose-100 active:scale-95 text-rose-700 text-base font-semibold transition"
              >
                <i data-lucide="trash-2" class="w-4 h-4"></i>
                <span>Xóa</span>
              </button>`
            : ''
        }
        <button
          type="submit"
          form="finflow-tx-form"
          id="tx-submit-btn"
          class="min-h-[44px] h-12 flex-1 whitespace-nowrap px-5 py-2.5 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 disabled:cursor-not-allowed text-white text-base font-semibold shadow-sm active:scale-95 transition"
        >
          ${isEdit ? 'Lưu thay đổi' : 'Lưu giao dịch'}
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modalOverlay);

  const form = modalOverlay.querySelector('#finflow-tx-form');
  const errorBanner = modalOverlay.querySelector('#tx-error-banner');
  const purposeSelector = modalOverlay.querySelector('#tx-purpose-selector');
  const purposeHint = modalOverlay.querySelector('#tx-purpose-hint');
  const typeSwitcher = modalOverlay.querySelector('#tx-type-switcher');
  const amountInput = modalOverlay.querySelector('#tx-amount-input');
  const laborHoursLabel = modalOverlay.querySelector('#tx-labor-hours-label');
  const amountAutoBadge = modalOverlay.querySelector('#tx-amount-auto-badge');
  const amountPresets = modalOverlay.querySelector('#tx-amount-presets');
  const itemizedSection = modalOverlay.querySelector('#tx-itemized-section');
  const itemizedToggleBtn = modalOverlay.querySelector('#tx-itemized-toggle-btn');
  const lineItemsCountBadge = modalOverlay.querySelector('#tx-line-items-count-badge');
  const lineItemsWrapper = modalOverlay.querySelector('#tx-line-items-wrapper');
  const lineItemsList = modalOverlay.querySelector('#tx-line-items-list');
  const lineItemsErrorEl = modalOverlay.querySelector('#tx-error-line-items');
  const addLineItemBtn = modalOverlay.querySelector('#tx-add-line-item-btn');
  const lineItemsSummary = modalOverlay.querySelector('#tx-line-items-summary');
  const categoryHeading = modalOverlay.querySelector('#tx-category-heading');
  const categoryGrid = modalOverlay.querySelector('#tx-category-grid');
  const walletList = modalOverlay.querySelector('#tx-wallet-list');
  const dateInput = modalOverlay.querySelector('#tx-date-input');
  const noteInput = modalOverlay.querySelector('#tx-note-input');
  const submitBtn = modalOverlay.querySelector('#tx-submit-btn');

  const fieldErrorElements = {
    amount: modalOverlay.querySelector('#tx-error-amount'),
    lineItems: lineItemsErrorEl,
    categoryId: modalOverlay.querySelector('#tx-error-category'),
    subCategoryId: modalOverlay.querySelector('#tx-error-category'),
    category: modalOverlay.querySelector('#tx-error-category'),
    purposeId: modalOverlay.querySelector('#tx-error-purpose'),
    walletId: modalOverlay.querySelector('#tx-error-wallet'),
    wallet: modalOverlay.querySelector('#tx-error-wallet'),
    date: modalOverlay.querySelector('#tx-error-date'),
    note: modalOverlay.querySelector('#tx-error-note'),
  };

  function getActivePurpose() {
    if (!formState.purposeId) return null;
    return selectablePurposes.find((p) => p.id === formState.purposeId) || null;
  }

  function clearErrors() {
    if (errorBanner) {
      errorBanner.textContent = '';
      errorBanner.classList.add('hidden');
    }
    Object.values(fieldErrorElements).forEach((el) => {
      if (el) {
        el.textContent = '';
        el.classList.add('hidden');
      }
    });
  }

  function showErrors(errors) {
    clearErrors();
    const { fieldMap, messages } = normalizeValidationErrors(errors);

    let firstShown = null;
    Object.entries(fieldMap).forEach(([field, msg]) => {
      const target =
        fieldErrorElements[field] ||
        (field.startsWith('item_') ? lineItemsErrorEl : null);
      if (target && target.classList.contains('hidden')) {
        target.textContent = msg;
        target.classList.remove('hidden');
        firstShown = firstShown || target;
      }
    });

    // Lỗi đã hiện ngay tại ô nhập thì không lặp lại ở đầu form.
    if (!firstShown && messages.length > 0 && errorBanner) {
      errorBanner.textContent = messages.join(' • ');
      errorBanner.classList.remove('hidden');
      firstShown = errorBanner;
    }
    firstShown?.scrollIntoView({ block: 'center' });
  }

  function renderTypeSwitcher() {
    if (!typeSwitcher) return;
    typeSwitcher.querySelectorAll('[data-tx-type]').forEach((btn) => {
      const btnType = btn.getAttribute('data-tx-type');
      const isSelected = btnType === formState.type;
      if (isSelected) {
        btn.className =
          btnType === TRANSACTION_TYPES.EXPENSE
            ? 'min-h-[44px] h-11 py-2.5 rounded-[6px] text-[15px] font-semibold active:scale-95 transition flex items-center justify-center gap-1.5 bg-white text-rose-600 shadow-sm'
            : 'min-h-[44px] h-11 py-2.5 rounded-[6px] text-[15px] font-semibold active:scale-95 transition flex items-center justify-center gap-1.5 bg-white text-emerald-700 shadow-sm';
      } else {
        btn.className =
          'min-h-[44px] h-11 py-2.5 rounded-[6px] text-[15px] font-semibold active:scale-95 transition flex items-center justify-center gap-1.5 text-slate-500 hover:text-slate-700';
      }
    });
  }

  function renderPurposeSelector() {
    if (!purposeSelector) return;

    const isGeneral = !formState.purposeId;
    const generalPill = `
      <button
        type="button"
        data-purpose-id=""
        class="shrink-0 whitespace-nowrap snap-start min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border text-[15px] font-semibold active:scale-95 transition ${
          isGeneral
            ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
        }"
      >
        <i data-lucide="layers" class="w-4 h-4"></i>
        <span>Thu chi chung</span>
      </button>
    `;

    const purposePills = selectablePurposes
      .map((purpose) => {
        const selected = purpose.id === formState.purposeId;
        const style = resolveColorStyle(purpose.color, purpose.color);
        return `
          <button
            type="button"
            data-purpose-id="${escapeHtml(purpose.id)}"
            class="shrink-0 whitespace-nowrap snap-start min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border text-[15px] font-semibold active:scale-95 transition ${
              selected
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-600/20 shadow-sm'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }"
          >
            <span
              class="w-5 h-5 shrink-0 rounded-[6px] flex items-center justify-center ${escapeHtml(style.badgeClass)}"
              style="${escapeHtml(style.badgeStyle)}"
            >
              <i data-lucide="${escapeHtml(purpose.icon || 'sparkles')}" class="w-3 h-3"></i>
            </span>
            <span class="max-w-[160px] truncate">${escapeHtml(purpose.name)}</span>
          </button>
        `;
      })
      .join('');

    purposeSelector.innerHTML = generalPill + purposePills;

    const activePurpose = getActivePurpose();
    if (purposeHint) {
      if (activePurpose) {
        purposeHint.innerHTML = `
          <span class="min-w-0 truncate">Đang ghi vào mục đích: <strong>${escapeHtml(activePurpose.name)}</strong></span>
          <button
            type="button"
            data-purpose-id=""
            class="shrink-0 whitespace-nowrap font-semibold text-emerald-700 hover:text-emerald-900 underline underline-offset-2"
          >
            Về thu chi chung
          </button>
        `;
        purposeHint.classList.remove('hidden');
      } else {
        purposeHint.innerHTML = '';
        purposeHint.classList.add('hidden');
      }
    }

    refreshLucideIcons();
  }

  function renderCategoryGrid() {
    if (!categoryGrid) return;

    const activePurpose = getActivePurpose();

    if (activePurpose) {
      const subCategories = Array.isArray(activePurpose.subCategories)
        ? activePurpose.subCategories
        : [];

      if (!subCategories.some((sc) => sc.id === formState.subCategoryId)) {
        formState.subCategoryId = subCategories[0]?.id || '';
      }

      if (categoryHeading) {
        categoryHeading.innerHTML = `
          <span class="min-w-0 truncate text-[15px] font-semibold text-slate-700">
            Danh mục con · ${escapeHtml(activePurpose.name)}
          </span>
          <span class="px-2 py-0.5 shrink-0 whitespace-nowrap rounded-[6px] bg-emerald-50 text-emerald-800 text-[13px] font-semibold">
            Mục đích riêng
          </span>
        `;
      }

      if (subCategories.length === 0) {
        categoryGrid.innerHTML = `
          <div class="col-span-full rounded-[6px] border border-dashed border-slate-200 p-4 text-center text-[15px] text-slate-500">
            Mục đích này chưa có danh mục con.
          </div>
        `;
      } else {
        categoryGrid.innerHTML = subCategories
          .map((sc) => {
            const selected = sc.id === formState.subCategoryId;
            const style = resolveColorStyle(sc.color, sc.color);
            return `
              <button
                type="button"
                data-subcategory-id="${escapeHtml(sc.id)}"
                class="min-w-0 min-h-[44px] p-2.5 rounded-[6px] border text-center flex flex-col items-center gap-1.5 active:scale-95 transition ${
                  selected
                    ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                    : 'border-slate-200/80 bg-white hover:border-slate-300'
                }"
              >
                <span class="w-9 h-9 rounded-[6px] flex items-center justify-center ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
                  <i data-lucide="${escapeHtml(sc.icon || 'tag')}" class="w-4 h-4"></i>
                </span>
                <span class="w-full min-w-0 text-[13px] leading-tight font-medium text-slate-700 line-clamp-2 break-words">${escapeHtml(sc.name)}</span>
              </button>
            `;
          })
          .join('');
      }

      refreshLucideIcons();
      return;
    }

    if (categoryHeading) {
      categoryHeading.innerHTML = `
        <span class="text-[15px] font-semibold text-slate-700">Danh mục</span>
      `;
    }

    const filtered = categories.filter((c) => !c.type || c.type === formState.type);
    const list = filtered.length ? filtered : categories;

    if (!list.some((c) => c.id === formState.categoryId)) {
      formState.categoryId = list[0]?.id || '';
    }

    categoryGrid.innerHTML = list
      .map((cat) => {
        const selected = cat.id === formState.categoryId;
        const style = resolveColorStyle(cat.color, cat.chartHex);
        return `
          <button
            type="button"
            data-category-id="${escapeHtml(cat.id)}"
            class="min-w-0 min-h-[44px] p-2.5 rounded-[6px] border text-center flex flex-col items-center gap-1.5 active:scale-95 transition ${
              selected
                ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                : 'border-slate-200/80 bg-white hover:border-slate-300'
            }"
          >
            <span class="w-9 h-9 rounded-[6px] flex items-center justify-center ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
              <i data-lucide="${escapeHtml(cat.icon || 'tag')}" class="w-4 h-4"></i>
            </span>
            <span class="w-full min-w-0 text-[13px] leading-tight font-medium text-slate-700 line-clamp-2 break-words">${escapeHtml(cat.name)}</span>
          </button>
        `;
      })
      .join('');

    refreshLucideIcons();
  }

  function renderWalletList() {
    if (!walletList) return;
    walletList.innerHTML = wallets
      .map((wallet) => {
        const selected = wallet.id === formState.walletId;
        const style = resolveColorStyle(wallet.color, wallet.color);
        return `
          <button
            type="button"
            data-wallet-id="${escapeHtml(wallet.id)}"
            class="min-w-0 min-h-[44px] h-11 px-3 py-2 rounded-[6px] border flex items-center gap-2 text-left active:scale-95 transition ${
              selected
                ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                : 'border-slate-200/80 bg-white hover:border-slate-300'
            }"
          >
            <span class="w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
              <i data-lucide="${escapeHtml(wallet.icon || 'wallet')}" class="w-3.5 h-3.5"></i>
            </span>
            <span class="min-w-0 text-[15px] font-semibold text-slate-700 truncate">${escapeHtml(wallet.name)}</span>
          </button>
        `;
      })
      .join('');

    refreshLucideIcons();
  }

  function formatAmountField() {
    if (!amountInput) return;
    const numeric = parseRawCurrencyInput(amountInput.value);
    amountInput.value = numeric > 0 ? formatCurrencyVND(numeric, false) : '';
  }

  function buildPriceHintHtml(rawName) {
    const name = String(rawName || '').trim();
    if (name.length < 2 || formState.type !== TRANSACTION_TYPES.EXPENSE) return '';
    const historyTransactions = (Array.isArray(state?.transactions) ? state.transactions : []).filter(
      (tx) => !(isEdit && tx && tx.id === editingTx?.id)
    );
    const history = findItemPriceHistory(name, historyTransactions);
    if (!history?.hasHistory) return '';

    const parts = [
      `<span class="font-semibold">Giá gần nhất: ${escapeHtml(formatCurrencyVND(history.latestPrice))}</span>`,
    ];
    if (history.bestVendor && history.vendors.length > 1) {
      const saving = history.savingPerUnit > 0
        ? ` (rẻ hơn ${escapeHtml(formatCurrencyVND(history.savingPerUnit))}/đơn vị)`
        : '';
      parts.push(
        `Rẻ nhất tại <span class="font-semibold">${escapeHtml(history.bestVendor.vendor)}</span> · TB ${escapeHtml(
          formatCurrencyVND(history.bestVendor.avgPrice)
        )}${saving}`
      );
    } else if (history.bestVendor?.vendor) {
      parts.push(`Mua tại ${escapeHtml(history.bestVendor.vendor)}`);
    }
    const surge = history.isSurge
      ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded-[6px] bg-rose-100 text-rose-700 font-semibold">Tăng ${escapeHtml(
          String(Math.round(history.priceChangePercent * 10) / 10)
        )}%</span>`
      : '';
    return `<div class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[6px] bg-sky-50 border border-sky-100 px-2.5 py-2 text-[13px] text-sky-800">${parts.join(
      '<span class="text-sky-300">•</span>'
    )}${surge}</div>`;
  }

  function updateLaborHoursLabel() {
    if (!laborHoursLabel) return;
    const amount = parseRawCurrencyInput(amountInput?.value || '');
    const wage = Number(state?.hourlyWage) > 0 ? Number(state.hourlyWage) : PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
    const result =
      formState.type === TRANSACTION_TYPES.EXPENSE
        ? calculateLaborHoursEquivalent(amount, wage)
        : { shouldWarn: false, hours: 0 };
    if (!result.shouldWarn) {
      laborHoursLabel.classList.add('hidden');
      laborHoursLabel.innerHTML = '';
      return;
    }
    laborHoursLabel.innerHTML = `<span class="inline-flex items-start gap-2"><i data-lucide="hourglass" class="w-4 h-4 shrink-0 mt-0.5"></i><span>Tương đương <strong>${escapeHtml(
      result.hours.toLocaleString('vi-VN')
    )} giờ</strong> làm việc của bạn</span></span>`;
    laborHoursLabel.classList.remove('hidden');
    refreshLucideIcons();
  }

  function syncAmountLockAndTotal() {
    const activePurpose = getActivePurpose();
    const locked = Boolean(activePurpose && formState.isItemized);

    if (amountInput) {
      amountInput.readOnly = locked;
      if (locked) {
        const autoTotal = calculateLineItemsTotal(formState.lineItems);
        amountInput.value = autoTotal > 0 ? formatCurrencyVND(autoTotal, false) : '';
        amountInput.className =
          'w-full min-w-0 pr-12 pl-4 py-3.5 rounded-[6px] bg-slate-100 border border-slate-200 text-2xl font-bold tabular-nums text-slate-600 cursor-not-allowed placeholder:text-slate-500 focus:outline-none transition';
      } else {
        amountInput.className =
          'w-full min-w-0 pr-12 pl-4 py-3.5 rounded-[6px] bg-slate-50 border border-slate-200 text-2xl font-bold tabular-nums text-slate-900 placeholder:text-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 transition';
      }
    }

    if (amountAutoBadge) {
      amountAutoBadge.classList.toggle('hidden', !locked);
    }
    if (amountPresets) {
      amountPresets.classList.toggle('hidden', locked);
    }
    if (lineItemsSummary && locked) {
      const total = calculateLineItemsTotal(formState.lineItems);
      lineItemsSummary.textContent = `Tổng ${formState.lineItems.length} món: ${formatCurrencyVND(total)}`;
    }
    updateLaborHoursLabel();
  }

  function renderItemizedSection() {
    if (!itemizedSection) return;
    const activePurpose = getActivePurpose();
    if (!activePurpose) {
      itemizedSection.classList.add('hidden');
      if (lineItemsWrapper) lineItemsWrapper.classList.add('hidden');
      syncAmountLockAndTotal();
      return;
    }

    itemizedSection.classList.remove('hidden');
    const subCategories = Array.isArray(activePurpose.subCategories)
      ? activePurpose.subCategories
      : [];

    if (itemizedToggleBtn) {
      if (formState.isItemized) {
        itemizedToggleBtn.className =
          'min-w-0 max-w-full min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 active:scale-95 text-[15px] font-semibold text-slate-600 transition';
        itemizedToggleBtn.innerHTML = `
          <i data-lucide="x" class="w-4 h-4"></i>
          <span class="truncate">Bỏ tách món</span>
        `;
      } else {
        itemizedToggleBtn.className =
          'min-w-0 max-w-full min-h-[44px] h-11 inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 active:scale-95 text-[15px] font-semibold text-emerald-800 transition';
        itemizedToggleBtn.innerHTML = `
          <i data-lucide="list-plus" class="w-4 h-4"></i>
          <span class="truncate">Tách từng món</span>
        `;
      }
    }

    if (lineItemsCountBadge) {
      if (formState.isItemized) {
        lineItemsCountBadge.textContent = `${formState.lineItems.length} món`;
        lineItemsCountBadge.classList.remove('hidden');
      } else {
        lineItemsCountBadge.classList.add('hidden');
      }
    }

    if (!lineItemsWrapper || !lineItemsList) {
      syncAmountLockAndTotal();
      return;
    }

    if (!formState.isItemized) {
      lineItemsWrapper.classList.add('hidden');
      lineItemsList.innerHTML = '';
      syncAmountLockAndTotal();
      refreshLucideIcons();
      return;
    }

    lineItemsWrapper.classList.remove('hidden');
    lineItemsList.innerHTML = formState.lineItems
      .map((item, idx) => {
        const subId = subCategories.some((sc) => sc.id === item.subCategoryId)
          ? item.subCategoryId
          : (formState.subCategoryId || subCategories[0]?.id || '');
        item.subCategoryId = subId;
        const unitPriceVal =
          item.unitPrice > 0 ? formatCurrencyVND(item.unitPrice, false) : '';
        const qtyVal = item.quantity > 0 ? String(item.quantity) : '1';
        const subTotal =
          item.quantity > 0 && item.unitPrice > 0
            ? Math.round(item.quantity * item.unitPrice)
            : 0;
        item.subtotal = subTotal;
        const priceHintHtml = buildPriceHintHtml(item.itemName);

        return `
          <div data-line-item-index="${idx}" class="rounded-[6px] bg-white border border-slate-200/90 p-3 space-y-2.5 shadow-2xs overflow-hidden">
            <!-- Row 1: Item Name + Remove Button -->
            <div class="flex items-end gap-2 min-w-0">
              <div class="flex-1 min-w-0">
                <label class="block text-[13px] font-semibold text-slate-600 mb-1">
                  #${idx + 1} · Tên món *
                </label>
                <input
                  type="text"
                  data-item-field="itemName"
                  maxlength="100"
                  placeholder="VD: Ức gà / Khóa học A"
                  value="${escapeHtml(item.itemName || '')}"
                  class="w-full min-w-0 min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-3 py-2 text-base text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
              <button
                type="button"
                data-remove-line-item="${idx}"
                aria-label="Xóa món ${idx + 1}"
                class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-500 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center shrink-0 transition"
              >
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            </div>

            <!-- Price memory hint (BR-PRICE) -->
            <div data-item-price-hint="${idx}" class="${priceHintHtml ? '' : 'hidden'}">${priceHintHtml}</div>

            <!-- Row 2: Vendor + Qty + Unit Price (No horizontal overflow on 375px) -->
            <div class="grid grid-cols-2 sm:grid-cols-12 gap-2 min-w-0">
              <div class="col-span-2 sm:col-span-4 min-w-0">
                <label class="block text-[13px] font-semibold text-slate-600 mb-1 truncate">Nơi mua</label>
                <input
                  type="text"
                  data-item-field="vendorOrNote"
                  maxlength="100"
                  placeholder="Chỗ B..."
                  value="${escapeHtml(item.vendorOrNote || '')}"
                  class="w-full min-w-0 min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-2.5 py-2 text-base text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
              <div class="col-span-1 sm:col-span-3 min-w-0">
                <label class="block text-[13px] font-semibold text-slate-600 mb-1 truncate">SL</label>
                <input
                  type="text"
                  inputmode="decimal"
                  data-item-field="quantity"
                  placeholder="1"
                  value="${escapeHtml(qtyVal)}"
                  class="w-full min-w-0 min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-2 py-2 text-base font-semibold tabular-nums text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
              <div class="col-span-1 sm:col-span-5 min-w-0">
                <label class="block text-[13px] font-semibold text-slate-600 mb-1 truncate">Đơn giá (₫)</label>
                <input
                  type="text"
                  inputmode="numeric"
                  data-item-field="unitPrice"
                  placeholder="0"
                  value="${escapeHtml(unitPriceVal)}"
                  class="w-full min-w-0 min-h-[44px] h-11 rounded-[6px] border border-slate-200 px-2.5 py-2 text-base font-semibold tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
            </div>

            <!-- Compact Sub-category & Subtotal Footer -->
            <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 min-w-0">
              <select
                data-item-field="subCategoryId"
                aria-label="Danh mục con món ${idx + 1}"
                class="min-w-0 flex-1 min-h-[44px] h-11 rounded-[6px] border border-slate-200 bg-slate-50 px-2.5 py-2 text-[15px] font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 truncate"
              >
                ${subCategories
                  .map(
                    (sc) => `
                      <option value="${escapeHtml(sc.id)}" ${sc.id === subId ? 'selected' : ''}>
                        ${escapeHtml(sc.name)}
                      </option>
                    `
                  )
                  .join('')}
              </select>
              <div class="shrink-0 whitespace-nowrap text-right">
                <span class="text-[13px] font-medium text-slate-500 mr-1">Tạm tính:</span>
                <span
                  data-item-subtotal="${idx}"
                  class="text-base font-bold text-emerald-800 tabular-nums whitespace-nowrap"
                >
                  ${escapeHtml(formatCurrencyVND(subTotal))}
                </span>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    syncAmountLockAndTotal();
    refreshLucideIcons();
  }

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', handleKeyDown);
    document.body.style.overflow = previousBodyOverflow;
    modalOverlay.remove();
    if (activeCleanup === close) {
      activeCleanup = null;
    }
  }

  function readFormSnapshot() {
    return JSON.stringify([
      formState,
      amountInput?.value || '',
      dateInput?.value || '',
      (noteInput?.value || '').trim(),
    ]);
  }

  let pristineSnapshot = '';
  let isAskingToClose = false;

  /** Đóng theo thao tác người dùng: hỏi lại nếu đã nhập dở. */
  async function requestClose() {
    if (closed || isAskingToClose || submitBtn?.disabled) return;
    if (readFormSnapshot() !== pristineSnapshot && typeof options?.confirm === 'function') {
      isAskingToClose = true;
      const discard = await options.confirm(
        'Bỏ thay đổi?',
        'Những gì bạn vừa nhập sẽ không được lưu.',
        'Bỏ thay đổi'
      );
      isAskingToClose = false;
      if (!discard) return;
    }
    close();
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      requestClose();
    }
  }

  activeCleanup = close;
  document.addEventListener('keydown', handleKeyDown);

  modalOverlay.addEventListener('click', (event) => {
    if (event.target === modalOverlay || event.target.closest('[data-action="close-modal"]')) {
      requestClose();
    }
  });

  modalOverlay.querySelector('#tx-delete-btn')?.addEventListener('click', async () => {
    if (await options.onDelete(editingTx)) {
      close();
    }
  });

  function handlePurposeSelection(nextPurposeId) {
    formState.purposeId = nextPurposeId || '';
    if (formState.purposeId) {
      const targetPurpose = selectablePurposes.find((p) => p.id === formState.purposeId);
      const subs = Array.isArray(targetPurpose?.subCategories) ? targetPurpose.subCategories : [];
      if (!subs.some((sc) => sc.id === formState.subCategoryId)) {
        formState.subCategoryId = subs[0]?.id || '';
      }
      if (formState.isItemized) {
        formState.lineItems = formState.lineItems.map((item) => ({
          ...item,
          subCategoryId: subs.some((sc) => sc.id === item.subCategoryId)
            ? item.subCategoryId
            : formState.subCategoryId,
        }));
      }
    } else {
      formState.subCategoryId = '';
      formState.isItemized = false;
      formState.lineItems = [];
    }
    clearErrors();
    renderPurposeSelector();
    renderCategoryGrid();
    renderItemizedSection();
  }

  purposeSelector?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-purpose-id]');
    if (!btn) return;
    handlePurposeSelection(btn.getAttribute('data-purpose-id') || '');
    // Danh mục phía trên đổi theo mục đích nên đưa người dùng về đó để chọn lại.
    categoryHeading?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  purposeHint?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-purpose-id]');
    if (!btn) return;
    handlePurposeSelection(btn.getAttribute('data-purpose-id') || '');
  });

  typeSwitcher?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-tx-type]');
    if (!btn) return;
    const nextType = btn.getAttribute('data-tx-type');
    if (nextType && nextType !== formState.type) {
      formState.type = nextType;
      clearErrors();
      renderTypeSwitcher();
      renderCategoryGrid();
      updateLaborHoursLabel();
    }
  });

  amountInput?.addEventListener('input', () => {
    if (amountInput.readOnly) return;
    clearErrors();
    formatAmountField();
    updateLaborHoursLabel();
  });

  itemizedToggleBtn?.addEventListener('click', () => {
    const activePurpose = getActivePurpose();
    if (!activePurpose) return;
    clearErrors();
    formState.isItemized = !formState.isItemized;
    if (formState.isItemized && formState.lineItems.length === 0) {
      formState.lineItems.push(createBlankLineItem(formState.subCategoryId));
    } else if (!formState.isItemized) {
      formState.lineItems = [];
    }
    renderItemizedSection();
    if (formState.isItemized) {
      const firstNameInput = lineItemsList?.querySelector('[data-line-item-index="0"] [data-item-field="itemName"]');
      firstNameInput?.focus();
    }
  });

  addLineItemBtn?.addEventListener('click', () => {
    const activePurpose = getActivePurpose();
    if (!activePurpose || !formState.isItemized) return;
    clearErrors();
    formState.lineItems.push(createBlankLineItem(formState.subCategoryId));
    const newIdx = formState.lineItems.length - 1;
    renderItemizedSection();
    const nextInput = lineItemsList?.querySelector(
      `[data-line-item-index="${newIdx}"] [data-item-field="itemName"]`
    );
    nextInput?.focus();
  });

  lineItemsList?.addEventListener('click', (event) => {
    const removeBtn = event.target.closest('[data-remove-line-item]');
    if (!removeBtn) return;
    const idx = Number(removeBtn.getAttribute('data-remove-line-item'));
    if (Number.isNaN(idx)) return;
    clearErrors();
    if (formState.lineItems.length <= 1) {
      formState.isItemized = false;
      formState.lineItems = [];
    } else {
      formState.lineItems.splice(idx, 1);
    }
    renderItemizedSection();
  });

  const handleLineItemFieldMutation = (event) => {
    const fieldEl = event.target.closest('[data-item-field]');
    const cardEl = event.target.closest('[data-line-item-index]');
    if (!fieldEl || !cardEl) return;
    const idx = Number(cardEl.getAttribute('data-line-item-index'));
    const item = formState.lineItems[idx];
    if (!item) return;

    clearErrors();
    const fieldName = fieldEl.getAttribute('data-item-field');
    if (fieldName === 'itemName') {
      item.itemName = fieldEl.value;
      const hintEl = cardEl.querySelector(`[data-item-price-hint="${idx}"]`);
      if (hintEl) {
        const hintHtml = buildPriceHintHtml(item.itemName);
        hintEl.innerHTML = hintHtml;
        hintEl.classList.toggle('hidden', !hintHtml);
      }
    } else if (fieldName === 'vendorOrNote') {
      item.vendorOrNote = fieldEl.value;
    } else if (fieldName === 'subCategoryId') {
      item.subCategoryId = fieldEl.value;
    } else if (fieldName === 'quantity') {
      item.quantity = parseDecimalQuantity(fieldEl.value);
    } else if (fieldName === 'unitPrice') {
      const numericPrice = parseRawCurrencyInput(fieldEl.value);
      item.unitPrice = numericPrice;
      fieldEl.value = numericPrice > 0 ? formatCurrencyVND(numericPrice, false) : '';
    }

    item.subtotal =
      item.quantity > 0 && item.unitPrice > 0
        ? Math.round(item.quantity * item.unitPrice)
        : 0;
    const subtotalEl = cardEl.querySelector(`[data-item-subtotal="${idx}"]`);
    if (subtotalEl) {
      subtotalEl.textContent = formatCurrencyVND(item.subtotal);
    }
    syncAmountLockAndTotal();
  };

  lineItemsList?.addEventListener('input', handleLineItemFieldMutation);
  lineItemsList?.addEventListener('change', handleLineItemFieldMutation);

  amountPresets?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-preset-amount]');
    if (!btn || !amountInput) return;
    const presetVal = Number(btn.getAttribute('data-preset-amount')) || 0;
    amountInput.value = presetVal > 0 ? formatCurrencyVND(presetVal, false) : '';
    clearErrors();
    updateLaborHoursLabel();
  });

  categoryGrid?.addEventListener('click', (event) => {
    const subBtn = event.target.closest('[data-subcategory-id]');
    if (subBtn) {
      formState.subCategoryId = subBtn.getAttribute('data-subcategory-id') || '';
      clearErrors();
      renderCategoryGrid();
      return;
    }
    const btn = event.target.closest('[data-category-id]');
    if (!btn) return;
    formState.categoryId = btn.getAttribute('data-category-id') || '';
    clearErrors();
    renderCategoryGrid();
  });

  walletList?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-wallet-id]');
    if (!btn) return;
    formState.walletId = btn.getAttribute('data-wallet-id') || '';
    clearErrors();
    renderWalletList();
  });

  modalOverlay.querySelectorAll('[data-date-offset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!dateInput) return;
      const offset = Number(btn.getAttribute('data-date-offset')) || 0;
      dateInput.value = getLocalDateISO(offset);
      clearErrors();
    });
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();

    const activePurpose = getActivePurpose();
    const resolvedCategoryId = activePurpose
      ? (formState.type === TRANSACTION_TYPES.INCOME ? 'other_income' : 'other_expense')
      : formState.categoryId;

    const preparedLineItems =
      activePurpose && formState.isItemized
        ? formState.lineItems.map((item) => {
            const qty = Number(item.quantity) || 0;
            const unitPrice = Math.max(0, Math.round(Number(item.unitPrice) || 0));
            return {
              id: item.id || generateLineItemId(),
              itemName: String(item.itemName || '').trim(),
              subCategoryId: item.subCategoryId || formState.subCategoryId || null,
              vendorOrNote: String(item.vendorOrNote || '').trim(),
              quantity: qty,
              unitPrice,
              subtotal: qty > 0 && unitPrice > 0 ? Math.round(qty * unitPrice) : 0,
            };
          })
        : [];

    const parsedAmount =
      activePurpose && formState.isItemized
        ? calculateLineItemsTotal(preparedLineItems)
        : parseRawCurrencyInput(amountInput?.value || '');

    const payload = {
      ...(isEdit ? { ...editingTx } : {}),
      id: editingTx?.id || generateTransactionId(),
      type: formState.type,
      amount: parsedAmount,
      categoryId: resolvedCategoryId,
      purposeId: activePurpose ? activePurpose.id : null,
      subCategoryId: activePurpose
        ? (formState.subCategoryId || preparedLineItems[0]?.subCategoryId || null)
        : null,
      lineItems: preparedLineItems,
      walletId: formState.walletId,
      date: (dateInput?.value || '').trim(),
      note: (noteInput?.value || '').trim(),
      createdAt: editingTx?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const lineItemsValidation =
      activePurpose && formState.isItemized
        ? validateTransactionLineItems(preparedLineItems, activePurpose)
        : { isValid: true, errors: {} };
    const validation = validateTransactionPayload(payload);
    const scopeValidation = validatePurposeTransactionScope(payload, activePurpose);
    if (!lineItemsValidation?.isValid || !validation?.isValid || !scopeValidation?.isValid) {
      const mergedErrors = {
        ...(lineItemsValidation?.errors || {}),
        ...(validation?.errors || {}),
        ...(scopeValidation && !scopeValidation.isValid && scopeValidation.error
          ? { subCategoryId: scopeValidation.error }
          : {}),
      };
      showErrors(mergedErrors);
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang lưu...';
    }

    try {
      if (typeof onSave === 'function') {
        await onSave(payload, isEdit);
      }
      if (!isEdit && typeof options?.onSaved === 'function') {
        try {
          await options.onSaved(payload);
        } catch (_afterSaveError) {
          /* giao dịch đã lưu; lỗi hậu xử lý không chặn việc đóng form */
        }
      }
      close();
    } catch (error) {
      showErrors([error?.message || 'Không thể lưu giao dịch. Vui lòng thử lại.']);
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = isEdit ? 'Lưu thay đổi' : 'Lưu giao dịch';
      }
    }
  });

  renderPurposeSelector();
  renderTypeSwitcher();
  renderCategoryGrid();
  renderItemizedSection();
  renderWalletList();
  updateLaborHoursLabel();
  refreshLucideIcons();
  pristineSnapshot = readFormSnapshot();

  if (amountInput && !isEdit && !formState.isItemized) {
    amountInput.focus();
  }

  return { close };
}

