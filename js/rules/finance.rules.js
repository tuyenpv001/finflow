/**
 * FinFlow — Pure Personal Finance Domain Logic & Analytics Rules.
 * Zero DOM dependencies, strict division-by-zero guards, immutable outputs.
 */

import {
    FORMAT_DEFAULTS,
    normalizeSafeNumber,
    parseDateLocal,
    formatDate,
    formatMonthKey,
    formatVietnameseDateHeading,
    sanitizeText,
} from './format.rules.js';

export const TRANSACTION_TYPES = Object.freeze({
    INCOME: 'income',
    EXPENSE: 'expense',
});

export const BUDGET_STATUS = Object.freeze({
    SAFE: 'safe',
    WARNING: 'warning',
    EXCEEDED: 'exceeded',
    UNSET: 'unset',
});

export const DEFAULT_BUDGET_THRESHOLDS = Object.freeze({
    WARNING_PERCENT: 80,
    EXCEEDED_PERCENT: 100,
});

export const BUDGET_THRESHOLDS = Object.freeze({
    WARNING_PERCENT: 70,
    DANGER_PERCENT: 90,
    EXCEEDED_PERCENT: 100,
});

export const DEFAULT_WALLETS = Object.freeze([
    Object.freeze({ id: 'cash', name: 'Tiền mặt', icon: 'banknote', color: '#10b981' }),
    Object.freeze({ id: 'bank', name: 'Ngân hàng', icon: 'landmark', color: '#3b82f6' }),
    Object.freeze({ id: 'ewallet', name: 'Ví điện tử', icon: 'smartphone', color: '#8b5cf6' }),
    Object.freeze({ id: 'credit', name: 'Thẻ tín dụng', icon: 'credit-card', color: '#f59e0b' }),
]);

export const DEFAULT_CATEGORIES = Object.freeze([
    Object.freeze({ id: 'salary', name: 'Lương', type: TRANSACTION_TYPES.INCOME, icon: 'wallet', color: '#10b981', chartHex: '#10b981' }),
    Object.freeze({ id: 'bonus', name: 'Thưởng', type: TRANSACTION_TYPES.INCOME, icon: 'gift', color: '#059669', chartHex: '#059669' }),
    Object.freeze({ id: 'investment', name: 'Đầu tư', type: TRANSACTION_TYPES.INCOME, icon: 'trending-up', color: '#0d9488', chartHex: '#0d9488' }),
    Object.freeze({ id: 'side_income', name: 'Thu nhập phụ', type: TRANSACTION_TYPES.INCOME, icon: 'briefcase', color: '#14b8a6', chartHex: '#14b8a6' }),
    Object.freeze({ id: 'other_income', name: 'Thu khác', type: TRANSACTION_TYPES.INCOME, icon: 'plus-circle', color: '#34d399', chartHex: '#34d399' }),
    Object.freeze({ id: 'food', name: 'Ăn uống', type: TRANSACTION_TYPES.EXPENSE, icon: 'utensils', color: '#f97316', chartHex: '#f97316' }),
    Object.freeze({ id: 'transport', name: 'Di chuyển', type: TRANSACTION_TYPES.EXPENSE, icon: 'car', color: '#3b82f6', chartHex: '#3b82f6' }),
    Object.freeze({ id: 'housing', name: 'Nhà ở & Hóa đơn', type: TRANSACTION_TYPES.EXPENSE, icon: 'home', color: '#6366f1', chartHex: '#6366f1' }),
    Object.freeze({ id: 'shopping', name: 'Mua sắm', type: TRANSACTION_TYPES.EXPENSE, icon: 'shopping-bag', color: '#ec4899', chartHex: '#ec4899' }),
    Object.freeze({ id: 'health', name: 'Sức khỏe', type: TRANSACTION_TYPES.EXPENSE, icon: 'heart-pulse', color: '#ef4444', chartHex: '#ef4444' }),
    Object.freeze({ id: 'entertainment', name: 'Giải trí', type: TRANSACTION_TYPES.EXPENSE, icon: 'film', color: '#8b5cf6', chartHex: '#8b5cf6' }),
    Object.freeze({ id: 'education', name: 'Giáo dục', type: TRANSACTION_TYPES.EXPENSE, icon: 'book-open', color: '#0ea5e9', chartHex: '#0ea5e9' }),
    Object.freeze({ id: 'savings', name: 'Tiết kiệm', type: TRANSACTION_TYPES.EXPENSE, icon: 'piggy-bank', color: '#14b8a6', chartHex: '#14b8a6' }),
    Object.freeze({ id: 'other_expense', name: 'Chi khác', type: TRANSACTION_TYPES.EXPENSE, icon: 'more-horizontal', color: '#64748b', chartHex: '#64748b' }),
]);

/**
 * Normalizes a string for accent-insensitive and case-insensitive Vietnamese search.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeSearchText(value) {
    if (typeof value !== 'string') return '';
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .trim();
}

/**
 * Checks whether a transaction record has a valid type and strictly positive finite amount.
 * @param {unknown} tx
 * @returns {boolean}
 */
function isComputableTransaction(tx) {
    if (!tx || typeof tx !== 'object') return false;
    const validType = tx.type === TRANSACTION_TYPES.INCOME || tx.type === TRANSACTION_TYPES.EXPENSE;
    const validAmount =
        typeof tx.amount === 'number' &&
        Number.isFinite(tx.amount) &&
        tx.amount > 0 &&
        tx.amount <= FORMAT_DEFAULTS.MAX_SAFE_AMOUNT;
    return validType && validAmount;
}

/**
 * Builds a lookup map from category ID to category metadata.
 * @param {Array<object>} [categories=DEFAULT_CATEGORIES]
 * @returns {Map<string, object>}
 */
function buildCategoryMap(categories = DEFAULT_CATEGORIES) {
    const map = new Map();
    const list = Array.isArray(categories) ? categories : DEFAULT_CATEGORIES;
    for (const cat of list) {
        if (cat && typeof cat.id === 'string' && cat.id.trim().length > 0) {
            map.set(cat.id, cat);
        }
    }
    return map;
}

/**
 * Computes a ratio or percentage safely with strict division-by-zero and non-finite guards.
 *
 * @rule Finance — Safe Division Guard: Returns `fallback` whenever `denominator === 0` or either
 *       operand is non-finite. Supports percentage scaling, rounding precision, upper capping, and
 *       `-0` elimination.
 * @param {number} numerator
 * @param {number} denominator
 * @param {{ asPercent?: boolean, decimals?: number, fallback?: number, cap?: number | null }} [options={}]
 * @returns {number}
 */
export function calculateSafeRatio(numerator, denominator, options = {}) {
    const {
        asPercent = false,
        decimals = 2,
        fallback = 0,
        cap = null,
    } = options;

    if (
        typeof numerator !== 'number' ||
        !Number.isFinite(numerator) ||
        typeof denominator !== 'number' ||
        !Number.isFinite(denominator) ||
        denominator === 0
    ) {
        return fallback;
    }

    const safeDecimals =
        typeof decimals === 'number' && Number.isFinite(decimals)
            ? Math.min(6, Math.max(0, Math.floor(decimals)))
            : 2;

    let result = (numerator / denominator) * (asPercent ? 100 : 1);
    if (!Number.isFinite(result)) return fallback;

    if (typeof cap === 'number' && Number.isFinite(cap)) {
        result = Math.min(cap, result);
    }

    const factor = 10 ** safeDecimals;
    const rounded = Math.round(result * factor) / factor;
    return rounded === 0 ? 0 : rounded;
}

/**
 * Normalizes a single itemized line-item record without mutating the source object.
 *
 * @rule BR-ITEM-01 — Line Item Normalization: Computes `subtotal = Math.round(quantity * unitPrice)`
 *       with default `quantity = 1` when omitted and sanitizes `itemName` and `vendorOrNote`.
 * @param {object} item
 * @param {string | null} [fallbackSubCategoryId=null]
 * @returns {{ id: string, itemName: string, subCategoryId: string | null, vendorOrNote: string, quantity: number, unitPrice: number, subtotal: number }}
 */
function normalizeLineItemRecord(item, fallbackSubCategoryId = null) {
    const rawQty = item?.quantity;
    const quantity =
        rawQty === undefined || rawQty === null || rawQty === ''
            ? 1
            : Math.max(0, normalizeSafeNumber(rawQty, 0));
    const unitPrice = Math.max(0, Math.round(normalizeSafeNumber(item?.unitPrice, 0)));
    const subtotal = quantity > 0 && unitPrice > 0 ? Math.round(quantity * unitPrice) : 0;
    const rawSubId =
        typeof item?.subCategoryId === 'string' && item.subCategoryId.trim().length > 0
            ? item.subCategoryId.trim()
            : fallbackSubCategoryId || null;

    return {
        id: typeof item?.id === 'string' ? item.id.trim() : '',
        itemName: sanitizeText(item?.itemName, 100),
        subCategoryId: rawSubId,
        vendorOrNote: sanitizeText(item?.vendorOrNote, 100),
        quantity,
        unitPrice,
        subtotal,
    };
}

/**
 * Validates and normalizes a transaction payload before persistence.
 *
 * @rule Finance — Transaction Integrity: Requires `type` in `['income', 'expense']`, finite
 *       `amount > 0` within `MAX_SAFE_AMOUNT`, non-empty `categoryId` (matching `validCategories`
 *       when supplied), an exact valid `YYYY-MM-DD` calendar date, and BR-ITEM-02 auto-sum match
 *       when `lineItems` are provided.
 * @param {object | null | undefined} transaction
 * @param {Array<{ id: string, type?: string }> | null} [validCategories=null]
 * @returns {{ valid: boolean, errors: Record<string, string>, normalized: object | null }}
 */
export function validateTransaction(transaction, validCategories = null) {
    const errors = {};

    if (!transaction || typeof transaction !== 'object') {
        return {
            valid: false,
            errors: { form: 'Dữ liệu giao dịch không hợp lệ.' },
            normalized: null,
        };
    }

    const type = transaction.type;
    if (type !== TRANSACTION_TYPES.INCOME && type !== TRANSACTION_TYPES.EXPENSE) {
        errors.type = 'Loại giao dịch phải là thu nhập hoặc chi tiêu.';
    }

    const amount = transaction.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        errors.amount = 'Số tiền phải lớn hơn 0.';
    } else if (amount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        errors.amount = 'Số tiền vượt quá giới hạn cho phép.';
    }

    const rawCategoryId = typeof transaction.categoryId === 'string' ? transaction.categoryId.trim() : '';
    const purposeId =
        typeof transaction.purposeId === 'string' && transaction.purposeId.trim().length > 0
            ? transaction.purposeId.trim()
            : null;
    let subCategoryId =
        typeof transaction.subCategoryId === 'string' && transaction.subCategoryId.trim().length > 0
            ? transaction.subCategoryId.trim()
            : null;

    const hasRawLineItemsField = transaction.lineItems !== undefined && transaction.lineItems !== null;
    if (hasRawLineItemsField && !Array.isArray(transaction.lineItems)) {
        errors.lineItems = 'Danh sách chi tiết món không hợp lệ.';
    }
    const rawLineItems = Array.isArray(transaction.lineItems) ? transaction.lineItems : [];

    if (rawLineItems.length > 0) {
        if (!purposeId) {
            errors.lineItems = 'Chỉ hỗ trợ tách chi tiết món cho giao dịch thuộc mục đích riêng.';
        }

        let itemsTotal = 0;
        for (let i = 0; i < rawLineItems.length; i += 1) {
            const item = rawLineItems[i];
            if (!item || typeof item !== 'object') {
                errors.lineItems = `Món #${i + 1} không hợp lệ.`;
                break;
            }
            const cleanItemName = sanitizeText(item.itemName, 100);
            if (!cleanItemName) {
                errors.lineItems = `Vui lòng nhập tên cho món #${i + 1}.`;
                break;
            }
            const qty =
                item.quantity === undefined || item.quantity === null || item.quantity === ''
                    ? 1
                    : item.quantity;
            if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) {
                errors.lineItems = `Số lượng của "${cleanItemName}" phải lớn hơn 0.`;
                break;
            }
            const unitPrice = item.unitPrice;
            if (
                typeof unitPrice !== 'number' ||
                !Number.isFinite(unitPrice) ||
                unitPrice <= 0 ||
                unitPrice > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT
            ) {
                errors.lineItems = `Đơn giá của "${cleanItemName}" phải lớn hơn 0.`;
                break;
            }
            const itemSubtotal = Math.round(qty * unitPrice);
            if (itemSubtotal <= 0 || itemSubtotal > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
                errors.lineItems = `Thành tiền của "${cleanItemName}" không hợp lệ.`;
                break;
            }
            if (!subCategoryId && typeof item.subCategoryId === 'string' && item.subCategoryId.trim()) {
                subCategoryId = item.subCategoryId.trim();
            }
            itemsTotal += itemSubtotal;
        }

        if (!errors.lineItems) {
            if (itemsTotal <= 0 || itemsTotal > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
                errors.amount = 'Tổng tiền các món đã tách vượt quá giới hạn hoặc không hợp lệ.';
            } else if (!errors.amount && Math.round(amount) !== itemsTotal) {
                errors.amount = 'Tổng tiền giao dịch phải khớp tổng thành tiền các món đã tách.';
            }
        }
    }

    let effectiveCategoryId = rawCategoryId;
    if (purposeId) {
        if (!subCategoryId) {
            errors.subCategoryId = 'Vui lòng chọn danh mục con của mục đích riêng.';
        }
        if (effectiveCategoryId.length === 0) {
            effectiveCategoryId =
                type === TRANSACTION_TYPES.INCOME ? 'other_income' : 'other_expense';
        }
    } else {
        if (subCategoryId) {
            errors.subCategoryId = 'Danh mục con chỉ áp dụng khi đã chọn mục đích riêng.';
        }
        if (effectiveCategoryId.length === 0) {
            errors.categoryId = 'Vui lòng chọn danh mục.';
        }
    }

    if (effectiveCategoryId.length > 0 && Array.isArray(validCategories)) {
        const matched = validCategories.find(
            (cat) => cat && cat.id === effectiveCategoryId && (!cat.type || !type || cat.type === type)
        );
        if (!matched) {
            errors.categoryId = 'Danh mục không tồn tại hoặc không khớp loại giao dịch.';
        }
    }

    const rawDate = typeof transaction.date === 'string' ? transaction.date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || !parseDateLocal(rawDate)) {
        errors.date = 'Ngày giao dịch không hợp lệ (định dạng YYYY-MM-DD).';
    }

    const note = sanitizeText(transaction.note, 200);

    if (Object.keys(errors).length > 0) {
        return {
            valid: false,
            errors,
            normalized: null,
        };
    }

    const normalized = normalizeTransaction({
        ...transaction,
        type,
        amount: Math.round(amount),
        categoryId: effectiveCategoryId,
        purposeId,
        subCategoryId,
        lineItems: rawLineItems,
        date: rawDate,
        note,
    });

    return {
        valid: true,
        errors: {},
        normalized,
    };
}

/**
 * Produces a clean, immutable transaction record with normalized fields and timestamps.
 *
 * @rule Finance — Transaction Normalization: Ensures consistent `monthKey`, sanitized `note`,
 *       rounded positive `amount`, normalized `lineItems`, and ISO timestamps without mutating input.
 * @param {object} transaction
 * @param {string} [nowIso=new Date().toISOString()]
 * @returns {{ id: string, type: string, amount: number, categoryId: string, purposeId: string | null, subCategoryId: string | null, lineItems: Array<object>, date: string, monthKey: string, note: string, createdAt: string, updatedAt: string }}
 */
export function normalizeTransaction(transaction, nowIso = new Date().toISOString()) {
    const safeDateStr = formatDate(transaction?.date, 'yyyy-MM-dd', '');
    const monthKey = formatMonthKey(safeDateStr, '');
    const safeAmount = Math.max(0, Math.round(normalizeSafeNumber(transaction?.amount, 0)));
    const safeNowIso = typeof nowIso === 'string' && nowIso.trim().length > 0 ? nowIso : new Date().toISOString();
    const purposeId =
        typeof transaction?.purposeId === 'string' && transaction.purposeId.trim().length > 0
            ? transaction.purposeId.trim()
            : null;
    const subCategoryId =
        purposeId && typeof transaction?.subCategoryId === 'string' && transaction.subCategoryId.trim().length > 0
            ? transaction.subCategoryId.trim()
            : null;
    const lineItems =
        purposeId && Array.isArray(transaction?.lineItems) && transaction.lineItems.length > 0
            ? transaction.lineItems
                  .filter((item) => item && typeof item === 'object')
                  .map((item) => normalizeLineItemRecord(item, subCategoryId))
            : [];

    const normalized = {
        id: typeof transaction?.id === 'string' ? transaction.id.trim() : '',
        type: transaction?.type === TRANSACTION_TYPES.INCOME ? TRANSACTION_TYPES.INCOME : TRANSACTION_TYPES.EXPENSE,
        amount: safeAmount,
        categoryId: typeof transaction?.categoryId === 'string' ? transaction.categoryId.trim() : '',
        purposeId,
        subCategoryId,
        lineItems,
        date: safeDateStr,
        monthKey,
        note: sanitizeText(transaction?.note, 200),
        createdAt:
            typeof transaction?.createdAt === 'string' && transaction.createdAt.trim().length > 0
                ? transaction.createdAt
                : safeNowIso,
        updatedAt: safeNowIso,
    };

    if (typeof transaction?.walletId === 'string' && transaction.walletId.trim().length > 0) {
        normalized.walletId = transaction.walletId.trim();
    }

    return normalized;
}

/**
 * Filters and sorts transactions without mutating the source array.
 *
 * @rule Finance — Pure Transaction Querying: Filters by type, category, monthKey, date range,
 *       amount range, and accent-insensitive keyword across `note` and `categoryId`, then sorts
 *       by `date` and `createdAt`.
 * @param {Array<object>} transactions
 * @param {{ type?: string, categoryId?: string, monthKey?: string, startDate?: string, endDate?: string, minAmount?: number, maxAmount?: number, keyword?: string, sortOrder?: 'asc' | 'desc' }} [criteria={}]
 * @returns {Array<object>}
 */
export function filterTransactions(transactions, criteria = {}) {
    if (!Array.isArray(transactions)) return [];

    const {
        type = null,
        categoryId = null,
        purposeId = undefined,
        subCategoryId = null,
        monthKey = null,
        startDate = null,
        endDate = null,
        minAmount = null,
        maxAmount = null,
        keyword = '',
        sortOrder = 'desc',
    } = criteria || {};

    const normalizedKeyword = normalizeSearchText(keyword);
    const hasMin = typeof minAmount === 'number' && Number.isFinite(minAmount);
    const hasMax = typeof maxAmount === 'number' && Number.isFinite(maxAmount);

    const filtered = transactions.filter((tx) => {
        if (!tx || typeof tx !== 'object') return false;
        if (type && tx.type !== type) return false;
        if (categoryId && tx.categoryId !== categoryId) return false;
        if (purposeId !== undefined && (tx.purposeId || null) !== (purposeId || null)) return false;
        if (subCategoryId && tx.subCategoryId !== subCategoryId) return false;

        const txMonthKey = tx.monthKey || formatMonthKey(tx.date, '');
        if (monthKey && txMonthKey !== monthKey) return false;

        const txDate = typeof tx.date === 'string' ? tx.date : '';
        if (startDate && txDate < startDate) return false;
        if (endDate && txDate > endDate) return false;

        const amount = normalizeSafeNumber(tx.amount, 0);
        if (hasMin && amount < minAmount) return false;
        if (hasMax && amount > maxAmount) return false;

        if (normalizedKeyword.length > 0) {
            const lineItemsText = Array.isArray(tx.lineItems)
                ? tx.lineItems
                      .map((li) => `${normalizeSearchText(li?.itemName)} ${normalizeSearchText(li?.vendorOrNote)}`)
                      .join(' ')
                : '';
            const haystack = `${normalizeSearchText(tx.note)} ${normalizeSearchText(tx.categoryId)} ${lineItemsText}`;
            if (!haystack.includes(normalizedKeyword)) return false;
        }

        return true;
    });

    const direction = sortOrder === 'asc' ? 1 : -1;
    return filtered.slice().sort((a, b) => {
        const dateA = typeof a.date === 'string' ? a.date : '';
        const dateB = typeof b.date === 'string' ? b.date : '';
        if (dateA !== dateB) {
            return dateA < dateB ? -1 * direction : 1 * direction;
        }
        const createdA = typeof a.createdAt === 'string' ? a.createdAt : '';
        const createdB = typeof b.createdAt === 'string' ? b.createdAt : '';
        if (createdA !== createdB) {
            return createdA < createdB ? -1 * direction : 1 * direction;
        }
        return 0;
    });
}

/**
 * Calculates total income, total expense, net balance, and safe savings/expense ratios.
 *
 * @rule Finance — Cashflow Summary & Zero-Income Guard: Aggregates only valid positive transactions.
 *       When `totalIncome === 0`, `savingsRate` and `expenseRatio` safely resolve to `0` instead of
 *       `NaN` or `Infinity`.
 * @param {Array<object>} transactions
 * @returns {{ totalIncome: number, totalExpense: number, netBalance: number, savingsRate: number, expenseRatio: number, incomeCount: number, expenseCount: number, totalCount: number, hasIncome: boolean }}
 */
export function calculateCashflowSummary(transactions) {
    if (!Array.isArray(transactions) || transactions.length === 0) {
        return {
            totalIncome: 0,
            totalExpense: 0,
            netBalance: 0,
            savingsRate: 0,
            expenseRatio: 0,
            incomeCount: 0,
            expenseCount: 0,
            totalCount: 0,
            hasIncome: false,
        };
    }

    let totalIncome = 0;
    let totalExpense = 0;
    let incomeCount = 0;
    let expenseCount = 0;

    for (const tx of transactions) {
        if (!isComputableTransaction(tx)) continue;
        if (tx.type === TRANSACTION_TYPES.INCOME) {
            totalIncome += tx.amount;
            incomeCount += 1;
        } else {
            totalExpense += tx.amount;
            expenseCount += 1;
        }
    }

    const netBalance = totalIncome - totalExpense;
    const savingsRate = calculateSafeRatio(netBalance, totalIncome, {
        asPercent: true,
        decimals: 1,
        fallback: 0,
    });
    const expenseRatio = calculateSafeRatio(totalExpense, totalIncome, {
        asPercent: true,
        decimals: 1,
        fallback: 0,
    });

    return {
        totalIncome,
        totalExpense,
        netBalance: netBalance === 0 ? 0 : netBalance,
        savingsRate,
        expenseRatio,
        incomeCount,
        expenseCount,
        totalCount: incomeCount + expenseCount,
        hasIncome: totalIncome > 0,
    };
}

/**
 * Aggregates transaction totals and percentage shares by category for a given type.
 *
 * @rule Finance — Category Breakdown: Sums valid transactions matching `type`, computes share
 *       percentages safely (returning `0` when grand total is `0`), enriches with category metadata,
 *       and sorts descending by total amount.
 * @param {Array<object>} transactions
 * @param {'income' | 'expense'} [type=TRANSACTION_TYPES.EXPENSE]
 * @param {Array<object>} [categories=DEFAULT_CATEGORIES]
 * @returns {Array<{ categoryId: string, name: string, icon: string, color: string, total: number, count: number, percent: number }>}
 */
export function aggregateByCategory(
    transactions,
    type = TRANSACTION_TYPES.EXPENSE,
    categories = DEFAULT_CATEGORIES
) {
    if (!Array.isArray(transactions) || transactions.length === 0) return [];

    const categoryMap = buildCategoryMap(categories);
    const totals = new Map();
    let grandTotal = 0;

    for (const tx of transactions) {
        if (!isComputableTransaction(tx) || tx.type !== type) continue;
        const catId = typeof tx.categoryId === 'string' && tx.categoryId.trim().length > 0
            ? tx.categoryId.trim()
            : 'uncategorized';

        const existing = totals.get(catId) || { total: 0, count: 0 };
        existing.total += tx.amount;
        existing.count += 1;
        totals.set(catId, existing);
        grandTotal += tx.amount;
    }

    const result = [];
    for (const [categoryId, stats] of totals.entries()) {
        const meta = categoryMap.get(categoryId);
        result.push({
            categoryId,
            name: meta?.name || categoryId,
            icon: meta?.icon || 'tag',
            color: meta?.color || '#64748b',
            total: stats.total,
            count: stats.count,
            percent: calculateSafeRatio(stats.total, grandTotal, {
                asPercent: true,
                decimals: 1,
                fallback: 0,
            }),
        });
    }

    return result.sort((a, b) => b.total - a.total);
}

/**
 * Evaluates spending progress against a budget limit with warning and exceeded thresholds.
 *
 * @rule Finance — Budget Thresholds & Zero-Limit Guard: When `limit <= 0`, returns status `unset`
 *       with `0%` usage instead of dividing by zero. Marks `warning` at `>= 80%` and `exceeded`
 *       when `spent > limit` or `usedPercent >= 100%`.
 * @param {number} spentAmount
 * @param {number} limitAmount
 * @param {{ WARNING_PERCENT?: number, EXCEEDED_PERCENT?: number }} [thresholds=DEFAULT_BUDGET_THRESHOLDS]
 * @returns {{ status: string, spent: number, limit: number, remaining: number, overAmount: number, usedPercent: number, progressBarPercent: number, isExceeded: boolean, isWarning: boolean }}
 */
export function evaluateBudgetProgress(
    spentAmount,
    limitAmount,
    thresholds = DEFAULT_BUDGET_THRESHOLDS
) {
    const spent = Math.max(0, normalizeSafeNumber(spentAmount, 0));
    const limit = normalizeSafeNumber(limitAmount, 0);

    if (limit <= 0) {
        return {
            status: BUDGET_STATUS.UNSET,
            spent,
            limit: 0,
            remaining: 0,
            overAmount: 0,
            usedPercent: 0,
            progressBarPercent: 0,
            isExceeded: false,
            isWarning: false,
        };
    }

    const warningThreshold =
        typeof thresholds?.WARNING_PERCENT === 'number' && Number.isFinite(thresholds.WARNING_PERCENT)
            ? thresholds.WARNING_PERCENT
            : DEFAULT_BUDGET_THRESHOLDS.WARNING_PERCENT;
    const exceededThreshold =
        typeof thresholds?.EXCEEDED_PERCENT === 'number' && Number.isFinite(thresholds.EXCEEDED_PERCENT)
            ? thresholds.EXCEEDED_PERCENT
            : DEFAULT_BUDGET_THRESHOLDS.EXCEEDED_PERCENT;

    const usedPercent = calculateSafeRatio(spent, limit, {
        asPercent: true,
        decimals: 1,
        fallback: 0,
    });
    const progressBarPercent = Math.min(100, Math.max(0, usedPercent));
    const remaining = Math.max(0, limit - spent);
    const overAmount = Math.max(0, spent - limit);

    const isExceeded = spent > limit || usedPercent >= exceededThreshold;
    const isWarning = !isExceeded && usedPercent >= warningThreshold;
    const status = isExceeded
        ? BUDGET_STATUS.EXCEEDED
        : isWarning
          ? BUDGET_STATUS.WARNING
          : BUDGET_STATUS.SAFE;

    return {
        status,
        spent,
        limit,
        remaining,
        overAmount,
        usedPercent,
        progressBarPercent,
        isExceeded,
        isWarning,
    };
}

/**
 * Validates a monthly category budget definition before saving.
 *
 * @rule Finance — Budget Input Validation: Requires non-empty `categoryId`, valid `YYYY-MM`
 *       `monthKey`, and finite `limit > 0` within `MAX_SAFE_AMOUNT`.
 * @param {object | null | undefined} budget
 * @returns {{ valid: boolean, errors: Record<string, string>, normalized: { categoryId: string, monthKey: string, limit: number } | null }}
 */
export function validateBudget(budget) {
    const errors = {};

    if (!budget || typeof budget !== 'object') {
        return {
            valid: false,
            errors: { form: 'Dữ liệu ngân sách không hợp lệ.' },
            normalized: null,
        };
    }

    const categoryId = typeof budget.categoryId === 'string' ? budget.categoryId.trim() : '';
    if (categoryId.length === 0) {
        errors.categoryId = 'Vui lòng chọn danh mục ngân sách.';
    }

    const monthKey = typeof budget.monthKey === 'string' ? budget.monthKey.trim() : '';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
        errors.monthKey = 'Tháng ngân sách không hợp lệ (YYYY-MM).';
    }

    const limit = budget.limit;
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) {
        errors.limit = 'Hạn mức ngân sách phải lớn hơn 0.';
    } else if (limit > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        errors.limit = 'Hạn mức ngân sách vượt quá giới hạn cho phép.';
    }

    if (Object.keys(errors).length > 0) {
        return {
            valid: false,
            errors,
            normalized: null,
        };
    }

    return {
        valid: true,
        errors: {},
        normalized: {
            categoryId,
            monthKey,
            limit: Math.round(limit),
        },
    };
}

/**
 * Evaluates all category budgets for a specific month alongside overall progress and unbudgeted spending.
 *
 * @rule Finance — Monthly Budget Aggregation: Matches expense transactions and budgets for
 *       `monthKey`, deduplicating budgets per `categoryId` (last valid entry wins), and surfaces
 *       overall progress plus unbudgeted expense categories.
 * @param {Array<object>} transactions
 * @param {Array<object>} budgets
 * @param {string} monthKey
 * @param {Array<object>} [categories=DEFAULT_CATEGORIES]
 * @param {{ WARNING_PERCENT?: number, EXCEEDED_PERCENT?: number }} [thresholds=DEFAULT_BUDGET_THRESHOLDS]
 * @returns {{ monthKey: string, items: Array<object>, overallProgress: object, totalMonthExpense: number, warningCount: number, exceededCount: number, unbudgetedCategories: Array<object> }}
 */
export function evaluateMonthlyBudgets(
    transactions,
    budgets,
    monthKey,
    categories = DEFAULT_CATEGORIES,
    thresholds = DEFAULT_BUDGET_THRESHOLDS
) {
    const safeMonthKey = formatMonthKey(monthKey, '');
    const categoryMap = buildCategoryMap(categories);

    const monthExpenses = Array.isArray(transactions)
        ? transactions.filter((tx) => {
              if (!isComputableTransaction(tx) || tx.type !== TRANSACTION_TYPES.EXPENSE) return false;
              const txMonth = tx.monthKey || formatMonthKey(tx.date, '');
              return safeMonthKey.length > 0 && txMonth === safeMonthKey;
          })
        : [];

    const spentByCategory = new Map();
    let totalMonthExpense = 0;
    for (const tx of monthExpenses) {
        const catId = typeof tx.categoryId === 'string' ? tx.categoryId.trim() : '';
        if (!catId) continue;
        spentByCategory.set(catId, (spentByCategory.get(catId) || 0) + tx.amount);
        totalMonthExpense += tx.amount;
    }

    const dedupedBudgets = new Map();
    if (Array.isArray(budgets) && safeMonthKey.length > 0) {
        for (const b of budgets) {
            if (!b || typeof b !== 'object' || b.monthKey !== safeMonthKey) continue;
            const validation = validateBudget(b);
            if (validation.valid && validation.normalized) {
                dedupedBudgets.set(validation.normalized.categoryId, validation.normalized);
            }
        }
    }

    const items = [];
    let totalLimit = 0;
    let totalBudgetedSpent = 0;
    let warningCount = 0;
    let exceededCount = 0;

    for (const [categoryId, budget] of dedupedBudgets.entries()) {
        const spent = spentByCategory.get(categoryId) || 0;
        const progress = evaluateBudgetProgress(spent, budget.limit, thresholds);
        const meta = categoryMap.get(categoryId);

        totalLimit += budget.limit;
        totalBudgetedSpent += spent;
        if (progress.isWarning) warningCount += 1;
        if (progress.isExceeded) exceededCount += 1;

        items.push({
            categoryId,
            monthKey: safeMonthKey,
            name: meta?.name || categoryId,
            icon: meta?.icon || 'tag',
            color: meta?.color || '#64748b',
            ...progress,
        });
    }

    items.sort((a, b) => b.usedPercent - a.usedPercent);

    const unbudgetedCategories = [];
    for (const [categoryId, spent] of spentByCategory.entries()) {
        if (dedupedBudgets.has(categoryId)) continue;
        const meta = categoryMap.get(categoryId);
        unbudgetedCategories.push({
            categoryId,
            name: meta?.name || categoryId,
            icon: meta?.icon || 'tag',
            color: meta?.color || '#64748b',
            spent,
        });
    }
    unbudgetedCategories.sort((a, b) => b.spent - a.spent);

    const overallProgress = evaluateBudgetProgress(totalBudgetedSpent, totalLimit, thresholds);

    return {
        monthKey: safeMonthKey,
        items,
        overallProgress,
        totalMonthExpense,
        warningCount,
        exceededCount,
        unbudgetedCategories,
    };
}

/**
 * Compares a single cashflow metric between current and previous periods safely.
 * @param {number} currentRaw
 * @param {number} previousRaw
 * @returns {{ current: number, previous: number, delta: number, percentChange: number | null, trend: 'up' | 'down' | 'flat', isComparable: boolean }}
 */
function compareMetric(currentRaw, previousRaw) {
    const current = normalizeSafeNumber(currentRaw, 0);
    const previous = normalizeSafeNumber(previousRaw, 0);
    const delta = current - previous;

    if (previous === 0 && current === 0) {
        return {
            current: 0,
            previous: 0,
            delta: 0,
            percentChange: 0,
            trend: 'flat',
            isComparable: true,
        };
    }

    if (previous === 0) {
        return {
            current,
            previous: 0,
            delta,
            percentChange: null,
            trend: current > 0 ? 'up' : 'down',
            isComparable: false,
        };
    }

    const percentChange = calculateSafeRatio(delta, Math.abs(previous), {
        asPercent: true,
        decimals: 1,
        fallback: 0,
    });
    const trend = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';

    return {
        current,
        previous,
        delta: delta === 0 ? 0 : delta,
        percentChange,
        trend,
        isComparable: true,
    };
}

/**
 * Computes period-over-period comparison for income, expense, and net balance.
 *
 * @rule Finance — Safe Month-over-Month Comparison: Guards against zero previous-period baselines
 *       by returning `percentChange: null` and `isComparable: false` when `previous === 0` and
 *       `current !== 0`, or `0%` (`flat`) when both are `0`.
 * @param {{ totalIncome?: number, totalExpense?: number, netBalance?: number } | null} currentSummary
 * @param {{ totalIncome?: number, totalExpense?: number, netBalance?: number } | null} previousSummary
 * @returns {{ income: object, expense: object, netBalance: object }}
 */
export function calculateMonthlyComparison(currentSummary, previousSummary) {
    return {
        income: compareMetric(currentSummary?.totalIncome, previousSummary?.totalIncome),
        expense: compareMetric(currentSummary?.totalExpense, previousSummary?.totalExpense),
        netBalance: compareMetric(currentSummary?.netBalance, previousSummary?.netBalance),
    };
}

/**
 * Builds a contiguous chronological series of monthly cashflow summaries ending at `referenceMonthKey`.
 *
 * @rule Finance — Chronological Trend Series: Generates `monthCount` consecutive `YYYY-MM` buckets
 *       handling year rollovers cleanly and returns `[]` if `monthCount <= 0` or `referenceMonthKey`
 *       is invalid.
 * @param {Array<object>} transactions
 * @param {string} referenceMonthKey
 * @param {number} [monthCount=6]
 * @returns {Array<{ monthKey: string, totalIncome: number, totalExpense: number, netBalance: number, count: number }>}
 */
export function buildMonthlyTrendSeries(transactions, referenceMonthKey, monthCount = 6) {
    if (typeof referenceMonthKey !== 'string') return [];
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(referenceMonthKey.trim());
    if (!match) return [];

    const safeCount =
        typeof monthCount === 'number' && Number.isFinite(monthCount) ? Math.floor(monthCount) : 6;
    if (safeCount <= 0) return [];

    const refYear = Number(match[1]);
    const refMonth = Number(match[2]);

    const buckets = new Map();
    const orderedKeys = [];
    for (let offset = safeCount - 1; offset >= 0; offset -= 1) {
        const d = new Date(refYear, refMonth - 1 - offset, 1);
        const key = formatMonthKey(d, '');
        if (!key) continue;
        orderedKeys.push(key);
        buckets.set(key, {
            monthKey: key,
            totalIncome: 0,
            totalExpense: 0,
            netBalance: 0,
            count: 0,
        });
    }

    if (Array.isArray(transactions)) {
        for (const tx of transactions) {
            if (!isComputableTransaction(tx)) continue;
            const txMonth = tx.monthKey || formatMonthKey(tx.date, '');
            const bucket = buckets.get(txMonth);
            if (!bucket) continue;
            if (tx.type === TRANSACTION_TYPES.INCOME) {
                bucket.totalIncome += tx.amount;
            } else {
                bucket.totalExpense += tx.amount;
            }
            bucket.count += 1;
            bucket.netBalance = bucket.totalIncome - bucket.totalExpense;
        }
    }

    return orderedKeys.map((key) => buckets.get(key));
}

/**
 * Forecasts end-of-month spending and safe daily allowance for remaining days in a month.
 *
 * @rule Finance — Daily Spending Forecast & Day-Zero Guards: Derives `elapsedDays` and
 *       `remainingDays` relative to `now` (handling past, current, and future months) and guards
 *       against division by zero when `elapsedDays === 0` or `remainingDays === 0`.
 * @param {Array<object>} transactions
 * @param {string} monthKey
 * @param {number} [monthlyLimit=0]
 * @param {number} [now=Date.now()]
 * @returns {{ monthKey: string, daysInMonth: number, elapsedDays: number, remainingDays: number, totalExpense: number, dailyAverage: number, projectedTotal: number, monthlyLimit: number, remainingBudget: number, safeDailyAllowance: number }}
 */
export function calculateDailySpendingForecast(
    transactions,
    monthKey,
    monthlyLimit = 0,
    now = Date.now()
) {
    const safeLimit = Math.max(0, normalizeSafeNumber(monthlyLimit, 0));
    const match = typeof monthKey === 'string' ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthKey.trim()) : null;
    if (!match) {
        return {
            monthKey: '',
            daysInMonth: 0,
            elapsedDays: 0,
            remainingDays: 0,
            totalExpense: 0,
            dailyAverage: 0,
            projectedTotal: 0,
            monthlyLimit: safeLimit,
            remainingBudget: safeLimit,
            safeDailyAllowance: 0,
        };
    }

    const normalizedMonthKey = match[0];
    const year = Number(match[1]);
    const month = Number(match[2]);
    const daysInMonth = new Date(year, month, 0).getDate();

    const refDate = parseDateLocal(now) || new Date();
    const currentMonthKey = formatMonthKey(refDate);

    let elapsedDays;
    let remainingDays;
    if (normalizedMonthKey < currentMonthKey) {
        elapsedDays = daysInMonth;
        remainingDays = 0;
    } else if (normalizedMonthKey > currentMonthKey) {
        elapsedDays = 0;
        remainingDays = daysInMonth;
    } else {
        elapsedDays = Math.min(daysInMonth, Math.max(1, refDate.getDate()));
        remainingDays = Math.max(0, daysInMonth - elapsedDays);
    }

    let totalExpense = 0;
    if (Array.isArray(transactions)) {
        for (const tx of transactions) {
            if (!isComputableTransaction(tx) || tx.type !== TRANSACTION_TYPES.EXPENSE) continue;
            const txMonth = tx.monthKey || formatMonthKey(tx.date, '');
            if (txMonth === normalizedMonthKey) {
                totalExpense += tx.amount;
            }
        }
    }

    const dailyAverage = calculateSafeRatio(totalExpense, elapsedDays, {
        decimals: 0,
        fallback: 0,
    });
    const projectedTotal = elapsedDays > 0 ? Math.round(dailyAverage * daysInMonth) : totalExpense;
    const remainingBudget = safeLimit > 0 ? Math.max(0, safeLimit - totalExpense) : 0;
    const safeDailyAllowance =
        remainingDays > 0
            ? Math.floor(
                  calculateSafeRatio(remainingBudget, remainingDays, {
                      decimals: 0,
                      fallback: 0,
                  })
              )
            : 0;

    return {
        monthKey: normalizedMonthKey,
        daysInMonth,
        elapsedDays,
        remainingDays,
        totalExpense,
        dailyAverage,
        projectedTotal,
        monthlyLimit: safeLimit,
        remainingBudget,
        safeDailyAllowance,
    };
}

/**
 * Groups valid transactions by calendar date (`YYYY-MM-DD`) in descending chronological order.
 *
 * @rule Finance — Daily Transaction Grouping: Aggregates daily income, expense, and net totals
 *       while preserving transaction items without mutating inputs.
 * @param {Array<object>} transactions
 * @returns {Array<{ date: string, totalIncome: number, totalExpense: number, net: number, items: Array<object> }>}
 */
export function groupTransactionsByDate(transactions) {
    if (!Array.isArray(transactions) || transactions.length === 0) return [];

    const groups = new Map();
    const sorted = filterTransactions(transactions, { sortOrder: 'desc' });

    for (const tx of sorted) {
        if (!isComputableTransaction(tx)) continue;
        const dateKey = formatDate(tx.date, 'yyyy-MM-dd', '');
        if (!dateKey) continue;

        let group = groups.get(dateKey);
        if (!group) {
            group = {
                date: dateKey,
                heading: formatVietnameseDateHeading(dateKey),
                totalIncome: 0,
                totalExpense: 0,
                net: 0,
                dailyTotal: 0,
                items: [],
            };
            groups.set(dateKey, group);
        }

        if (tx.type === TRANSACTION_TYPES.INCOME) {
            group.totalIncome += tx.amount;
        } else {
            group.totalExpense += tx.amount;
        }
        group.net = group.totalIncome - group.totalExpense;
        group.dailyTotal = group.net;
        group.items.push(tx);
    }

    return Array.from(groups.values()).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/**
 * Validates a transaction payload and returns `{ isValid, errors }`.
 *
 * @rule Finance — Spec Validation Contract: Delegates to `validateTransaction`.
 * @param {object | null | undefined} tx
 * @returns {{ isValid: boolean, errors: Record<string, string> }}
 */
export function validateTransactionPayload(tx) {
    const result = validateTransaction(tx);
    return {
        isValid: Boolean(result.valid),
        errors: result.errors || {},
    };
}

/**
 * Calculates overall net balance alongside monthly income, expense, and saving rate.
 *
 * @rule Finance — Dashboard Metrics: Computes all-time net balance and month-scoped cashflow metrics.
 * @param {Array<object>} transactions
 * @param {string} [monthKey]
 * @returns {{ totalBalance: number, monthlyIncome: number, monthlyExpense: number, savingRate: number }}
 */
export function calculateDashboardMetrics(transactions, monthKey) {
    const safeList = Array.isArray(transactions) ? transactions : [];
    const allSummary = calculateCashflowSummary(safeList);
    const scoped = monthKey ? filterTransactions(safeList, { monthKey }) : safeList;
    const monthSummary = calculateCashflowSummary(scoped);

    return {
        totalBalance: allSummary.netBalance,
        monthlyIncome: monthSummary.totalIncome,
        monthlyExpense: monthSummary.totalExpense,
        savingRate: monthSummary.savingsRate,
    };
}

/**
 * Calculates category breakdown for a transaction type and optional `YYYY-MM` monthKey.
 *
 * @rule Finance — Month-Scoped Category Breakdown: Filters by `monthKey` when provided and enriches
 *       each bucket with full category metadata (`{ category, amount, percentage }`).
 * @param {Array<object>} transactions
 * @param {'income' | 'expense'} [type=TRANSACTION_TYPES.EXPENSE]
 * @param {string | null} [monthKey=null]
 * @param {Array<object>} [categories=DEFAULT_CATEGORIES]
 * @returns {Array<{ category: object, categoryId: string, amount: number, percentage: number, count: number }>}
 */
export function calculateCategoryBreakdown(
    transactions,
    type = TRANSACTION_TYPES.EXPENSE,
    monthKey = null,
    categories = DEFAULT_CATEGORIES
) {
    const safeList = Array.isArray(transactions) ? transactions : [];
    const scoped = monthKey ? filterTransactions(safeList, { monthKey, type }) : safeList;
    const rawBreakdown = aggregateByCategory(scoped, type, categories);

    return rawBreakdown.map((item) => ({
        category: {
            id: item.categoryId,
            name: item.name,
            icon: item.icon,
            color: item.color,
            chartHex: item.color,
        },
        categoryId: item.categoryId,
        amount: item.total,
        percentage: item.percent,
        count: item.count,
    }));
}

/**
 * Evaluates budget spending health across 4 statuses (`safe`, `warning`, `danger`, `exceeded`).
 *
 * @rule Finance — Budget Health Evaluation: Uses `BUDGET_THRESHOLDS` (70%/90%/100%) with zero-limit guard.
 * @param {number} spentAmount
 * @param {number} limitAmount
 * @returns {{ percent: number, status: 'safe' | 'warning' | 'danger' | 'exceeded', remaining: number }}
 */
export function evaluateBudgetHealth(spentAmount, limitAmount) {
    const spent = Math.max(0, normalizeSafeNumber(spentAmount, 0));
    const limit = normalizeSafeNumber(limitAmount, 0);

    if (limit <= 0) {
        return {
            percent: 0,
            status: 'safe',
            remaining: -spent,
        };
    }

    const percent = calculateSafeRatio(spent, limit, {
        asPercent: true,
        decimals: 1,
        fallback: 0,
    });
    const remaining = limit - spent;

    let status = 'safe';
    if (spent > limit || percent >= BUDGET_THRESHOLDS.EXCEEDED_PERCENT) {
        status = 'exceeded';
    } else if (percent >= BUDGET_THRESHOLDS.DANGER_PERCENT) {
        status = 'danger';
    } else if (percent >= BUDGET_THRESHOLDS.WARNING_PERCENT) {
        status = 'warning';
    }

    return {
        percent,
        status,
        remaining: remaining === 0 ? 0 : remaining,
    };
}

/**
 * Evaluates savings goal progress safely against division by zero.
 *
 * @rule Finance — Savings Goal Progress: Caps percentage at 100% and computes remaining amount cleanly.
 * @param {number} currentAmount
 * @param {number} targetAmount
 * @returns {{ percent: number, remaining: number, isCompleted: boolean }}
 */
export function evaluateGoalProgress(currentAmount, targetAmount) {
    const current = Math.max(0, normalizeSafeNumber(currentAmount, 0));
    const target = normalizeSafeNumber(targetAmount, 0);

    if (target <= 0) {
        return {
            percent: 0,
            remaining: 0,
            isCompleted: false,
        };
    }

    const percent = calculateSafeRatio(current, target, {
        asPercent: true,
        decimals: 1,
        fallback: 0,
        cap: 100,
    });

    return {
        percent,
        remaining: Math.max(0, target - current),
        isCompleted: current >= target,
    };
}

