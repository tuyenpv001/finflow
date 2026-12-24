/**
 * FinFlow V2 — Dynamic Daily Safe-to-Spend & Rollover Rules (BR-SAFE-*).
 * Pure ES6+ module: zero DOM dependencies, division-by-zero guards, immutable outputs.
 */

import {
    FORMAT_DEFAULTS,
    normalizeSafeNumber,
    parseDateLocal,
    formatDate,
    formatMonthKey,
} from './format.rules.js';
import { TRANSACTION_TYPES } from './finance.rules.js';

export const SAFE_SPEND_STATUS = Object.freeze({
    SAFE: 'safe',
    TIGHT: 'tight',
    OVER_DAILY: 'over_daily',
});

/**
 * Eliminates negative zero (`-0`) from rounded numeric results.
 * @param {number} value
 * @returns {number}
 */
function cleanZero(value) {
    return value === 0 ? 0 : value;
}

/**
 * Resolves the total deduplicated monthly budget for `monthKey` and which categories it covers.
 * `categoryIds` is `null` when a budget without a category exists (budget applies to all spending).
 * @param {Array<object>} budgets
 * @param {string} monthKey
 * @returns {{ total: number, categoryIds: Set<string> | null }}
 */
function resolveMonthlyBudgetScope(budgets, monthKey) {
    if (!Array.isArray(budgets) || budgets.length === 0) return { total: 0, categoryIds: new Set() };

    const deduped = new Map();
    let hasGeneralBudget = false;
    for (let i = 0; i < budgets.length; i += 1) {
        const b = budgets[i];
        if (!b || typeof b !== 'object') continue;

        const rawMonth = b.monthKey ?? b.month_key;
        if (typeof rawMonth === 'string' && rawMonth.trim().length > 0) {
            if (formatMonthKey(rawMonth, '') !== monthKey) continue;
        }

        const rawLimit = normalizeSafeNumber(b.limitAmount ?? b.limit ?? b.amount, 0);
        if (rawLimit <= 0 || rawLimit > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) continue;

        const rawCatId = b.categoryId ?? b.category_id;
        const hasCategory = typeof rawCatId === 'string' && rawCatId.trim().length > 0;
        if (!hasCategory) hasGeneralBudget = true;
        const key = hasCategory ? rawCatId.trim() : `__budget_${i}`;

        deduped.set(key, Math.round(rawLimit));
    }

    let total = 0;
    for (const limit of deduped.values()) {
        total += limit;
    }
    return { total, categoryIds: hasGeneralBudget ? null : new Set(deduped.keys()) };
}

/**
 * Calculates today's dynamic safe-to-spend limit, remaining balance, tomorrow projection, and status.
 *
 * @rule BR-SAFE-01..04 — Dynamic Daily Safe-to-Spend & Automatic Rollover:
 *       1) `dailyLimit = (totalMonthlyBudget - spentBeforeToday) / remainingDays` with `remainingDays >= 1` (BR-SAFE-01).
 *       2) `remainingToday = dailyLimit - spentToday` (BR-SAFE-02).
 *       3) Rollover adjustment automatically lowers or stretches remaining daily limits for the rest of
 *          the month and projects `projectedTomorrowLimit` when `remainingDays > 1` (BR-SAFE-03).
 *       4) Classifies daily health: `safe` (`<= 80%`), `tight` (`80% < spent <= 100%`), or
 *          `over_daily` (`spentToday > dailyLimit` or monthly budget already exceeded) (BR-SAFE-04).
 * @param {{ budgets?: Array<object>, transactions?: Array<object>, referenceDate?: Date | string | number }} [params={}]
 * @returns {{
 *   dailyLimit: number,
 *   spentToday: number,
 *   remainingToday: number,
 *   projectedTomorrowLimit: number,
 *   remainingDays: number,
 *   status: 'safe' | 'tight' | 'over_daily',
 *   totalMonthlyBudget: number,
 *   spentBeforeToday: number,
 *   overDailyAmount: number,
 *   tomorrowDelta: number,
 *   hasBudget: boolean,
 *   monthKey: string,
 *   referenceDate: string
 * }}
 */
export function calculateDailySafeToSpend({
    budgets = [],
    transactions = [],
    referenceDate = new Date(),
} = {}) {
    const refDate = parseDateLocal(referenceDate) || new Date();
    const year = refDate.getFullYear();
    const monthIndex = refDate.getMonth();
    const day = refDate.getDate();

    const monthKey = formatMonthKey(refDate, '');
    const todayStr = formatDate(refDate, 'yyyy-MM-dd', '');
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const remainingDays = Math.max(1, daysInMonth - day + 1);

    const { total: totalMonthlyBudget, categoryIds: budgetedCategoryIds } = resolveMonthlyBudgetScope(
        budgets,
        monthKey
    );

    let spentBeforeToday = 0;
    let spentToday = 0;

    if (Array.isArray(transactions)) {
        for (const tx of transactions) {
            if (!tx || typeof tx !== 'object') continue;
            if (tx.type !== TRANSACTION_TYPES.EXPENSE) continue;
            // Chỉ tính khoản chi thuộc danh mục có ngân sách, khớp với màn Kế hoạch > Ngân sách.
            if (
                totalMonthlyBudget > 0 &&
                budgetedCategoryIds &&
                !budgetedCategoryIds.has(String(tx.categoryId ?? tx.category?.id ?? tx.category ?? ''))
            ) {
                continue;
            }

            const amount = normalizeSafeNumber(tx.amount, 0);
            if (amount <= 0 || amount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) continue;

            const txDateStr = formatDate(tx.date ?? tx.txDate ?? tx.tx_date, 'yyyy-MM-dd', '');
            if (!txDateStr) continue;

            const txMonthKey = formatMonthKey(txDateStr, '');
            if (txMonthKey !== monthKey) continue;

            if (txDateStr < todayStr) {
                spentBeforeToday += amount;
            } else if (txDateStr === todayStr) {
                spentToday += amount;
            }
        }
    }

    spentBeforeToday = Math.round(spentBeforeToday);
    spentToday = Math.round(spentToday);

    const hasBudget = totalMonthlyBudget > 0;
    const remainingBudgetBeforeToday = totalMonthlyBudget - spentBeforeToday;

    const dailyLimit = hasBudget
        ? cleanZero(Math.max(0, Math.round(remainingBudgetBeforeToday / remainingDays)))
        : 0;

    const remainingToday = cleanZero(Math.round(dailyLimit - spentToday));

    const remainingBudgetAfterToday = remainingBudgetBeforeToday - spentToday;
    const projectedTomorrowLimit =
        hasBudget && remainingDays > 1
            ? cleanZero(Math.max(0, Math.round(remainingBudgetAfterToday / (remainingDays - 1))))
            : 0;

    let status = SAFE_SPEND_STATUS.SAFE;
    if ((hasBudget && remainingBudgetBeforeToday < 0) || spentToday > dailyLimit) {
        status = SAFE_SPEND_STATUS.OVER_DAILY;
    } else if (dailyLimit > 0 && spentToday > dailyLimit * 0.8) {
        status = SAFE_SPEND_STATUS.TIGHT;
    }

    const overDailyAmount = cleanZero(Math.max(0, Math.round(spentToday - dailyLimit)));
    const tomorrowDelta =
        hasBudget && remainingDays > 1
            ? cleanZero(Math.round(projectedTomorrowLimit - dailyLimit))
            : 0;

    return {
        dailyLimit,
        spentToday,
        remainingToday,
        projectedTomorrowLimit,
        remainingDays,
        status,
        totalMonthlyBudget,
        spentBeforeToday,
        overDailyAmount,
        tomorrowDelta,
        hasBudget,
        monthKey,
        referenceDate: todayStr,
    };
}

