/**
 * FinFlow — Shared transaction list, month switcher & category/wallet resolvers.
 * Dùng chung cho Tổng quan và Sổ giao dịch để mọi dòng giao dịch hiển thị giống nhau.
 */

import { TRANSACTION_TYPES, groupTransactionsByDate } from '../rules/finance.rules.js';
import {
  formatCurrencyVND,
  formatDate,
  formatMonthLabel,
  formatVietnameseDateHeading,
  getCurrentMonthKey,
} from '../rules/format.rules.js';

const HIDDEN_AMOUNT = '••••••';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Shift a `YYYY-MM` month key by `delta` months.
 * @param {string} monthKey
 * @param {number} delta
 * @returns {string}
 */
export function shiftMonthKey(monthKey, delta) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  const base = match ? new Date(Number(match[1]), Number(match[2]) - 1, 1) : new Date();
  return getCurrentMonthKey(new Date(base.getFullYear(), base.getMonth() + delta, 1));
}

/**
 * Resolve icon badge & progress bar styles from a hex color or a Tailwind class list.
 * @param {string} color
 * @param {string} [chartHex]
 * @returns {{ badgeClass: string, badgeStyle: string, barStyle: string }}
 */
export function resolveColorStyle(color, chartHex) {
  const rawColor = typeof color === 'string' ? color.trim() : '';
  const rawHex = typeof chartHex === 'string' ? chartHex.trim() : '';
  const hex = rawHex.startsWith('#') ? rawHex : rawColor.startsWith('#') ? rawColor : '';

  if (hex) {
    return {
      badgeClass: '',
      badgeStyle: `background-color: ${hex}1a; color: ${hex};`,
      barStyle: `background-color: ${hex};`,
    };
  }
  return {
    badgeClass: rawColor || 'bg-slate-100 text-slate-600',
    badgeStyle: '',
    barStyle: 'background-color: #64748b;',
  };
}

export function resolveCategory(catOrId, categoryMap, fallbackType) {
  const isIncome = fallbackType === TRANSACTION_TYPES.INCOME;
  const given = catOrId && typeof catOrId === 'object' ? catOrId : null;
  const id = given ? given.id || '' : typeof catOrId === 'string' ? catOrId : '';
  const mapped = id ? categoryMap.get(id) : null;
  if (mapped) return mapped;

  return {
    id: id || 'other',
    // Không bao giờ hiện mã danh mục thô ra giao diện.
    name: given?.name && given.name !== id ? given.name : isIncome ? 'Thu khác' : 'Chi khác',
    icon: given?.icon || (isIncome ? 'arrow-down-left' : 'tag'),
    color: given?.color || '',
    chartHex: given?.chartHex || (isIncome ? '#10b981' : '#64748b'),
    type: given?.type || fallbackType || TRANSACTION_TYPES.EXPENSE,
  };
}

export function resolveWallet(walletOrId, walletMap) {
  const given = walletOrId && typeof walletOrId === 'object' ? walletOrId : null;
  const id = given ? given.id || '' : typeof walletOrId === 'string' ? walletOrId : '';
  const mapped = id ? walletMap.get(id) : null;
  if (mapped) return mapped;
  return {
    id: id || 'default',
    name: given?.name || 'Ví tiền',
    icon: given?.icon || 'wallet',
    color: given?.color || '#047857',
  };
}

/**
 * Centered month switcher shared by every screen that filters by month.
 * @param {string} monthKey
 * @param {{ tone?: 'light' | 'dark' }} [options]
 * @returns {string}
 */
export function renderMonthSwitcherHtml(monthKey, { tone = 'light' } = {}) {
  const isDark = tone === 'dark';
  const btnCls = `w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center active:scale-95 transition ${
    isDark ? 'text-white hover:bg-white/10' : 'text-slate-600 hover:bg-slate-100'
  }`;
  const isCurrent = monthKey === getCurrentMonthKey(new Date());
  return `
    <div class="flex items-center justify-between gap-1 ${
      isDark ? '' : 'bg-white border border-slate-200/80 rounded-[6px] shadow-card'
    }">
      <button type="button" data-month-shift="-1" aria-label="Tháng trước" class="${btnCls}">
        <i data-lucide="chevron-left" class="w-5 h-5"></i>
      </button>
      <button
        type="button"
        data-month-current
        ${isCurrent ? 'disabled' : ''}
        class="min-h-[44px] px-3 inline-flex items-center gap-2 text-[15px] font-bold whitespace-nowrap ${
          isDark ? 'text-white' : 'text-slate-900'
        }"
      >
        <span>${escapeHtml(formatMonthLabel(monthKey))}</span>
        ${
          isCurrent
            ? ''
            : `<span class="text-[13px] font-semibold ${isDark ? 'text-emerald-200' : 'text-emerald-700'}">Về tháng này</span>`
        }
      </button>
      <button type="button" data-month-shift="1" aria-label="Tháng sau" class="${btnCls}">
        <i data-lucide="chevron-right" class="w-5 h-5"></i>
      </button>
    </div>
  `;
}

/**
 * Bind events for `renderMonthSwitcherHtml`.
 * @param {HTMLElement} root
 * @param {string} monthKey
 * @param {(nextMonthKey: string) => void} onChange
 */
export function bindMonthSwitcher(root, monthKey, onChange) {
  root.querySelectorAll('[data-month-shift]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onChange(shiftMonthKey(monthKey, Number(btn.getAttribute('data-month-shift')) || 0));
    });
  });
  root.querySelector('[data-month-current]')?.addEventListener('click', () => {
    onChange(getCurrentMonthKey(new Date()));
  });
}

function getRelativeDayLabel(isoDate) {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (isoDate === formatDate(today, 'yyyy-MM-dd')) return 'Hôm nay';
  if (isoDate === formatDate(yesterday, 'yyyy-MM-dd')) return 'Hôm qua';
  return '';
}

/**
 * One tappable transaction row (opens the edit sheet via `data-tx-open`).
 */
function renderTransactionRowHtml(tx, { categoryMap, walletMap, purposeMap, isHidden, showDate }) {
  const isIncome = tx.type === TRANSACTION_TYPES.INCOME;
  const cat = resolveCategory(tx.category ?? tx.categoryId, categoryMap, tx.type);
  const wallet = resolveWallet(tx.wallet ?? tx.walletId, walletMap);
  const purpose = tx.purposeId ? purposeMap?.get(tx.purposeId) : null;
  const style = resolveColorStyle(cat.color, cat.chartHex);
  const note = String(tx.note || '').trim();
  const isoDate = String(tx.date || tx.txDate || '').slice(0, 10);
  const dateLabel = getRelativeDayLabel(isoDate) || formatDate(isoDate, 'dd/MM');
  const amount = isHidden
    ? HIDDEN_AMOUNT
    : `${isIncome ? '+' : '-'}${formatCurrencyVND(Math.abs(Number(tx.amount) || 0))}`;
  // Ghi chú là thứ người dùng nhớ nhất nên làm dòng chính; danh mục và ví xuống dòng phụ.
  const title = note || cat.name;
  const meta = [note ? cat.name : '', wallet.name, purpose?.name || ''].filter(Boolean).join(' · ');

  return `
    <button
      type="button"
      data-tx-open="${escapeHtml(tx.id)}"
      class="w-full min-h-[44px] p-3.5 flex items-center gap-3 text-left hover:bg-slate-50 active:bg-slate-100 transition"
    >
      <span class="w-10 h-10 rounded-[6px] flex items-center justify-center shrink-0 ${escapeHtml(style.badgeClass)}" style="${escapeHtml(style.badgeStyle)}">
        <i data-lucide="${escapeHtml(cat.icon || 'tag')}" class="w-5 h-5"></i>
      </span>
      <span class="min-w-0 flex-1">
        <span class="block text-[15px] font-semibold text-slate-900 truncate">${escapeHtml(title)}</span>
        <span class="block text-[13px] text-slate-500 truncate">${escapeHtml(meta)}</span>
      </span>
      <span class="shrink-0 text-right">
        <span class="block text-[15px] font-bold tabular-nums whitespace-nowrap ${
          isIncome ? 'text-emerald-700' : 'text-slate-900'
        }">${escapeHtml(amount)}</span>
        ${showDate ? `<span class="block text-[13px] text-slate-500">${escapeHtml(dateLabel)}</span>` : ''}
      </span>
    </button>
  `;
}

/**
 * Flat card of the latest transactions (dashboard).
 */
export function renderRecentTransactionsHtml(transactions, context) {
  return `
    <div class="bg-white border border-slate-200/80 rounded-[6px] shadow-card overflow-hidden divide-y divide-slate-100">
      ${transactions.map((tx) => renderTransactionRowHtml(tx, { ...context, showDate: true })).join('')}
    </div>
  `;
}

/**
 * Transactions grouped by day with a daily total (Sổ giao dịch).
 */
export function renderTransactionGroupsHtml(transactions, context) {
  return (groupTransactionsByDate(transactions) || [])
    .map((group) => {
      const total = Number(group.dailyTotal) || 0;
      const totalText = context.isHidden
        ? HIDDEN_AMOUNT
        : `${total > 0 ? '+' : total < 0 ? '-' : ''}${formatCurrencyVND(Math.abs(total))}`;
      const relative = getRelativeDayLabel(String(group.date || '').slice(0, 10));
      const heading = relative
        ? `${relative}, ${formatDate(group.date, 'dd/MM')}`
        : formatVietnameseDateHeading(group.date);
      return `
        <section class="space-y-2">
          <div class="px-0.5 flex items-center justify-between gap-2 text-[13px]">
            <h3 class="min-w-0 truncate font-semibold text-slate-600">${escapeHtml(heading)}</h3>
            <span class="shrink-0 font-semibold tabular-nums whitespace-nowrap ${
              total > 0 ? 'text-emerald-700' : 'text-slate-600'
            }">${escapeHtml(totalText)}</span>
          </div>
          <div class="bg-white border border-slate-200/80 rounded-[6px] shadow-card overflow-hidden divide-y divide-slate-100">
            ${(group.items || []).map((tx) => renderTransactionRowHtml(tx, context)).join('')}
          </div>
        </section>
      `;
    })
    .join('');
}
