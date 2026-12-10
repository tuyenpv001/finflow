/**
 * FinFlow — Pure Purpose / Fund Tracking Domain Logic & Analytics Rules.
 * Zero DOM dependencies, strict division-by-zero guards, immutable outputs.
 */

import {
    FORMAT_DEFAULTS,
    normalizeSafeNumber,
    sanitizeText,
} from './format.rules.js';
import {
    TRANSACTION_TYPES,
    calculateSafeRatio,
    evaluateBudgetHealth,
} from './finance.rules.js';

export const PURPOSE_STATUSES = Object.freeze({
    ACTIVE: 'active',
    COMPLETED: 'completed',
    ARCHIVED: 'archived',
});

export const DEFAULT_PURPOSES = Object.freeze([
    Object.freeze({
        id: 'purpose_weight_loss',
        name: 'Chiến dịch Giảm cân',
        icon: 'flame',
        color: '#10b981',
        budgetLimit: 5000000,
        status: PURPOSE_STATUSES.ACTIVE,
        createdAt: '2026-12-01T00:00:00.000Z',
        subCategories: Object.freeze([
            Object.freeze({ id: 'sub_wl_food', name: 'Nguyên liệu thực phẩm sạch', icon: 'salad', color: '#10b981' }),
            Object.freeze({ id: 'sub_wl_supplement', name: 'Thực phẩm bổ sung', icon: 'pill', color: '#0ea5e9' }),
            Object.freeze({ id: 'sub_wl_gear', name: 'Dụng cụ tập', icon: 'dumbbell', color: '#f59e0b' }),
            Object.freeze({ id: 'sub_wl_gym', name: 'Phòng tập / PT', icon: 'activity', color: '#8b5cf6' }),
        ]),
    }),
    Object.freeze({
        id: 'purpose_courses_skills',
        name: 'Khóa học & Kỹ năng',
        icon: 'graduation-cap',
        color: '#4f46e5',
        budgetLimit: 8000000,
        status: PURPOSE_STATUSES.ACTIVE,
        createdAt: '2026-12-01T00:00:00.000Z',
        subCategories: Object.freeze([
            Object.freeze({ id: 'sub_cs_tuition', name: 'Học phí', icon: 'book-open', color: '#4f46e5' }),
            Object.freeze({ id: 'sub_cs_books', name: 'Tài liệu / Sách', icon: 'library', color: '#0ea5e9' }),
            Object.freeze({ id: 'sub_cs_tools', name: 'Phần mềm / Tools', icon: 'laptop', color: '#ec4899' }),
            Object.freeze({ id: 'sub_cs_exam', name: 'Lệ phí chứng chỉ', icon: 'award', color: '#f59e0b' }),
        ]),
    }),
]);

/**
 * Checks whether a transaction record has a valid type and strictly positive finite amount.
 * @param {unknown} tx
 * @returns {boolean}
 */
function isComputablePurposeTx(tx) {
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
 * Validates a Purpose Fund creation/update payload including its dedicated sub-categories.
 *
 * @rule BR-PUR-01 & BR-PUR-02 — Purpose & Sub-Category Validation:
 *       Requires `name` between 2 and 80 characters, finite `budgetLimit > 0` within `MAX_SAFE_AMOUNT`,
 *       and at least one valid sub-category with unique non-empty names (<= 60 characters).
 * @param {{ name?: string, budgetLimit?: number, subCategories?: Array<object> }} [payload={}]
 * @returns {{ isValid: boolean, errors: Record<string, string> }}
 */
export function validatePurposePayload({ name, budgetLimit, subCategories } = {}) {
    const errors = {};

    const cleanName = sanitizeText(name, 80);
    if (cleanName.length < 2 || cleanName.length > 80) {
        errors.name = 'Tên mục đích cần từ 2 đến 80 ký tự.';
    }

    if (typeof budgetLimit !== 'number' || !Number.isFinite(budgetLimit) || budgetLimit <= 0) {
        errors.budgetLimit = 'Hạn mức ngân sách phải lớn hơn 0.';
    } else if (budgetLimit > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        errors.budgetLimit = 'Hạn mức ngân sách vượt quá giới hạn cho phép.';
    }

    if (!Array.isArray(subCategories) || subCategories.length === 0) {
        errors.subCategories = 'Cần ít nhất 1 danh mục con cho mục đích riêng.';
    } else {
        const seenNames = new Set();
        for (const item of subCategories) {
            if (!item || typeof item !== 'object') {
                errors.subCategories = 'Danh mục con không hợp lệ.';
                break;
            }
            const rawSubName = typeof item.name === 'string' ? item.name.trim() : '';
            if (rawSubName.length === 0) {
                errors.subCategories = 'Tên danh mục con không được để trống.';
                break;
            }
            if (rawSubName.length > 60) {
                errors.subCategories = 'Tên danh mục con không vượt quá 60 ký tự.';
                break;
            }
            const normalizedKey = rawSubName.toLowerCase();
            if (seenNames.has(normalizedKey)) {
                errors.subCategories = 'Tên các danh mục con không được trùng nhau.';
                break;
            }
            seenNames.add(normalizedKey);
        }
    }

    return {
        isValid: Object.keys(errors).length === 0,
        errors,
    };
}

/**
 * Validates that a transaction's `purposeId` and `subCategoryId` belong together cleanly.
 *
 * @rule BR-PUR-02 & BR-PUR-03 — Purpose Transaction Scope Integrity:
 *       General transactions (`purposeId` empty/null) must not specify `subCategoryId`.
 *       Purpose-scoped transactions must reference an existing matching `purpose` and a valid
 *       `subCategoryId` defined inside `purpose.subCategories`.
 * @param {object | null | undefined} tx
 * @param {object | null | undefined} purpose
 * @returns {{ isValid: boolean, error: string | null }}
 */
export function validatePurposeTransactionScope(tx, purpose) {
    if (!tx || typeof tx !== 'object') {
        return { isValid: false, error: 'Dữ liệu giao dịch không hợp lệ.' };
    }

    const purposeId = typeof tx.purposeId === 'string' && tx.purposeId.trim() ? tx.purposeId.trim() : null;
    const subCategoryId =
        typeof tx.subCategoryId === 'string' && tx.subCategoryId.trim() ? tx.subCategoryId.trim() : null;

    if (!purposeId) {
        if (subCategoryId) {
            return {
                isValid: false,
                error: 'Không thể chọn danh mục con khi giao dịch không thuộc mục đích riêng.',
            };
        }
        return { isValid: true, error: null };
    }

    if (!purpose || typeof purpose !== 'object' || purpose.id !== purposeId) {
        return {
            isValid: false,
            error: 'Mục đích riêng không tồn tại hoặc không khớp.',
        };
    }

    if (!subCategoryId) {
        return {
            isValid: false,
            error: 'Vui lòng chọn danh mục con thuộc mục đích này.',
        };
    }

    const subCategories = Array.isArray(purpose.subCategories) ? purpose.subCategories : [];
    const matched = subCategories.some((sc) => sc && sc.id === subCategoryId);
    if (!matched) {
        return {
            isValid: false,
            error: 'Danh mục con không thuộc mục đích riêng đã chọn.',
        };
    }

    return { isValid: true, error: null };
}

/**
 * Computes isolated cashflow and budget health metrics for a single Purpose Fund.
 *
 * @rule BR-PUR-03 — Purpose Scope Cashflow & Budget Health:
 *       Filters strictly to `tx.purposeId === purpose.id`, computes `totalExpense`, `totalIncome`,
 *       `netSpent`, and evaluates `remainingBudget`, `percentUsed`, and `status` using
 *       `evaluateBudgetHealth` (70%/90%/100% thresholds with zero-limit guard).
 * @param {Array<object>} transactions
 * @param {object | null | undefined} purpose
 * @returns {{ totalExpense: number, totalIncome: number, netSpent: number, remainingBudget: number, percentUsed: number, status: 'safe' | 'warning' | 'danger' | 'exceeded' }}
 */
export function calculatePurposeMetrics(transactions, purpose) {
    const purposeId = purpose && typeof purpose === 'object' && typeof purpose.id === 'string'
        ? purpose.id.trim()
        : '';

    let totalExpense = 0;
    let totalIncome = 0;

    if (purposeId && Array.isArray(transactions)) {
        for (const tx of transactions) {
            if (!isComputablePurposeTx(tx)) continue;
            if (tx.purposeId !== purposeId) continue;

            if (tx.type === TRANSACTION_TYPES.EXPENSE) {
                totalExpense += tx.amount;
            } else if (tx.type === TRANSACTION_TYPES.INCOME) {
                totalIncome += tx.amount;
            }
        }
    }

    const rawNet = totalExpense - totalIncome;
    const netSpent = rawNet === 0 ? 0 : rawNet;
    const budgetLimit = Math.max(0, normalizeSafeNumber(purpose?.budgetLimit, 0));
    const health = evaluateBudgetHealth(totalExpense, budgetLimit);

    return {
        totalExpense,
        totalIncome,
        netSpent,
        remainingBudget: health.remaining,
        percentUsed: health.percent,
        status: health.status,
    };
}

/**
 * Resolves the effective quantity of a line item (defaults to 1 when omitted).
 * @param {object} item
 * @returns {number}
 */
function resolveLineItemQuantity(item) {
    if (!item || typeof item !== 'object') return 0;
    const rawQty = item.quantity;
    if (rawQty === undefined || rawQty === null || rawQty === '') {
        return 1;
    }
    return normalizeSafeNumber(rawQty, 0);
}

/**
 * Computes a single line item's rounded subtotal using `Math.round(quantity * unitPrice)`.
 * @param {object} item
 * @returns {number}
 */
function computeLineItemSubtotal(item) {
    if (!item || typeof item !== 'object') return 0;
    if (item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== '') {
        const qty = resolveLineItemQuantity(item);
        const price = normalizeSafeNumber(item.unitPrice, 0);
        if (qty > 0 && price > 0) {
            const subtotal = Math.round(qty * price);
            return Number.isFinite(subtotal) && subtotal > 0 ? subtotal : 0;
        }
        return 0;
    }
    if (typeof item.subtotal === 'number' && Number.isFinite(item.subtotal) && item.subtotal > 0) {
        return Math.round(item.subtotal);
    }
    return 0;
}

/**
 * Calculates the auto-summed total amount across itemized transaction line items.
 *
 * @rule BR-ITEM-01 & BR-ITEM-02 — Line Items Auto-Sum:
 *       Computes each item's `subtotal = Math.round(quantity * unitPrice)` (defaulting `quantity = 1`
 *       when omitted) and returns the rounded non-negative grand total across all valid items.
 * @param {Array<object> | null | undefined} lineItems
 * @returns {number}
 */
export function calculateLineItemsTotal(lineItems) {
    if (!Array.isArray(lineItems) || lineItems.length === 0) {
        return 0;
    }
    let total = 0;
    for (const item of lineItems) {
        total += computeLineItemSubtotal(item);
    }
    return Number.isFinite(total) && total > 0 ? Math.round(total) : 0;
}

/**
 * Validates itemized line items attached to a Purpose-scoped transaction.
 *
 * @rule BR-ITEM-01 & BR-ITEM-02 — Itemized Line Items Validation:
 *       Ensures each line item has non-empty `itemName` (<= 100 chars), positive `quantity`
 *       (default 1), positive `unitPrice` within `MAX_SAFE_AMOUNT`, matching `subtotal`, valid
 *       `subCategoryId` inside `purpose.subCategories`, and safe cumulative total.
 * @param {Array<object> | null | undefined} lineItems
 * @param {object | null | undefined} purpose
 * @returns {{ isValid: boolean, errors: Record<string, string> }}
 */
export function validateTransactionLineItems(lineItems, purpose) {
    if (lineItems === null || lineItems === undefined) {
        return { isValid: true, errors: {} };
    }
    if (!Array.isArray(lineItems)) {
        return {
            isValid: false,
            errors: { lineItems: 'Danh sách chi tiết món không hợp lệ.' },
        };
    }
    if (lineItems.length === 0) {
        return { isValid: true, errors: {} };
    }

    const errors = {};
    const hasPurposeSubs = Boolean(
        purpose && typeof purpose === 'object' && Array.isArray(purpose.subCategories)
    );
    const validSubIds = new Set();
    if (hasPurposeSubs) {
        for (const sc of purpose.subCategories) {
            if (sc && typeof sc.id === 'string' && sc.id.trim()) {
                validSubIds.add(sc.id.trim());
            }
        }
    }

    for (let i = 0; i < lineItems.length; i += 1) {
        const item = lineItems[i];
        const prefix = `Món #${i + 1}`;
        if (!item || typeof item !== 'object') {
            errors[`item_${i}_name`] = `${prefix}: Dữ liệu món không hợp lệ.`;
            continue;
        }

        const rawName = typeof item.itemName === 'string' ? item.itemName.trim() : '';
        if (rawName.length === 0) {
            errors[`item_${i}_name`] = `${prefix}: Vui lòng nhập tên món.`;
        } else if (rawName.length > 100) {
            errors[`item_${i}_name`] = `${prefix}: Tên món không vượt quá 100 ký tự.`;
        }

        if (typeof item.vendorOrNote === 'string' && item.vendorOrNote.trim().length > 100) {
            errors[`item_${i}_vendor`] = `${prefix}: Nơi mua/ghi chú không vượt quá 100 ký tự.`;
        }

        const rawQty = item.quantity;
        const qty = rawQty === undefined || rawQty === null ? 1 : rawQty;
        if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) {
            errors[`item_${i}_quantity`] = `${prefix}: Số lượng phải lớn hơn 0.`;
        }

        const unitPrice = item.unitPrice;
        if (typeof unitPrice !== 'number' || !Number.isFinite(unitPrice) || unitPrice <= 0) {
            errors[`item_${i}_unitPrice`] = `${prefix}: Đơn giá phải lớn hơn 0.`;
        } else if (unitPrice > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
            errors[`item_${i}_unitPrice`] = `${prefix}: Đơn giá vượt quá giới hạn cho phép.`;
        }

        if (!errors[`item_${i}_quantity`] && !errors[`item_${i}_unitPrice`]) {
            const expectedSubtotal = Math.round(qty * unitPrice);
            if (expectedSubtotal <= 0 || expectedSubtotal > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
                errors[`item_${i}_subtotal`] = `${prefix}: Thành tiền không hợp lệ.`;
            } else if (
                item.subtotal !== undefined &&
                item.subtotal !== null &&
                (typeof item.subtotal !== 'number' ||
                    !Number.isFinite(item.subtotal) ||
                    Math.round(item.subtotal) !== expectedSubtotal)
            ) {
                errors[`item_${i}_subtotal`] = `${prefix}: Thành tiền không khớp với SL × Đơn giá.`;
            }
        }

        if (hasPurposeSubs) {
            const subId = typeof item.subCategoryId === 'string' ? item.subCategoryId.trim() : '';
            if (!subId || !validSubIds.has(subId)) {
                errors[`item_${i}_subCategoryId`] = `${prefix}: Danh mục con không thuộc mục đích đã chọn.`;
            }
        }
    }

    const total = calculateLineItemsTotal(lineItems);
    if (total > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        errors.lineItems = 'Tổng thành tiền các món vượt quá giới hạn cho phép.';
    } else if (Object.keys(errors).length === 0 && total <= 0) {
        errors.lineItems = 'Tổng thành tiền các món phải lớn hơn 0.';
    }

    return {
        isValid: Object.keys(errors).length === 0,
        errors,
    };
}

/**
 * Calculates expense breakdown across dedicated sub-categories within a single Purpose Fund.
 *
 * @rule BR-PUR-02, BR-PUR-03 & BR-ITEM-03 — Purpose Sub-Category Breakdown (Itemized Priority):
 *       Aggregates valid expense transactions with `tx.purposeId === purpose.id`. When a transaction
 *       contains itemized `lineItems`, allocates each item's `subtotal` directly to `item.subCategoryId`
 *       (falling back to `tx.subCategoryId`); otherwise allocates `tx.amount` to `tx.subCategoryId`.
 * @param {Array<object>} transactions
 * @param {object | null | undefined} purpose
 * @returns {Array<{ subCategory: { id: string, name: string, icon: string, color: string }, amount: number, percentage: number }>}
 */
export function calculatePurposeSubCategoryBreakdown(transactions, purpose) {
    if (!purpose || typeof purpose !== 'object' || typeof purpose.id !== 'string' || !purpose.id.trim()) {
        return [];
    }

    const purposeId = purpose.id.trim();
    const subCategoryMap = new Map();
    if (Array.isArray(purpose.subCategories)) {
        for (const sc of purpose.subCategories) {
            if (sc && typeof sc.id === 'string' && sc.id.trim()) {
                subCategoryMap.set(sc.id.trim(), sc);
            }
        }
    }

    const totals = new Map();
    let totalExpense = 0;

    if (Array.isArray(transactions)) {
        for (const tx of transactions) {
            if (!isComputablePurposeTx(tx)) continue;
            if (tx.purposeId !== purposeId || tx.type !== TRANSACTION_TYPES.EXPENSE) continue;

            const fallbackSubId =
                typeof tx.subCategoryId === 'string' && tx.subCategoryId.trim()
                    ? tx.subCategoryId.trim()
                    : 'uncategorized';

            const lineItems = Array.isArray(tx.lineItems) ? tx.lineItems : [];
            let allocatedFromItems = 0;

            if (lineItems.length > 0) {
                const pendingAllocations = [];
                for (const item of lineItems) {
                    const subAmount = computeLineItemSubtotal(item);
                    if (subAmount <= 0) continue;
                    const itemSubId =
                        typeof item?.subCategoryId === 'string' && item.subCategoryId.trim()
                            ? item.subCategoryId.trim()
                            : fallbackSubId;
                    pendingAllocations.push({ subId: itemSubId, amount: subAmount });
                    allocatedFromItems += subAmount;
                }

                if (allocatedFromItems > 0) {
                    for (const entry of pendingAllocations) {
                        totals.set(entry.subId, (totals.get(entry.subId) || 0) + entry.amount);
                        totalExpense += entry.amount;
                    }
                    continue;
                }
            }

            totals.set(fallbackSubId, (totals.get(fallbackSubId) || 0) + tx.amount);
            totalExpense += tx.amount;
        }
    }

    const result = [];
    for (const [subId, amount] of totals.entries()) {
        const meta = subCategoryMap.get(subId);
        result.push({
            subCategory: {
                id: meta?.id || subId,
                name: meta?.name || (subId === 'uncategorized' ? 'Chưa phân loại' : subId),
                icon: meta?.icon || 'tag',
                color: meta?.color || '#64748b',
            },
            amount,
            percentage: calculateSafeRatio(amount, totalExpense, {
                asPercent: true,
                decimals: 1,
                fallback: 0,
            }),
        });
    }

    return result.sort((a, b) => b.amount - a.amount);
}

/**
 * Aggregates itemized expense insights (top purchased items and vendor breakdown) for a Purpose Fund.
 *
 * @rule BR-ITEM-03 — Purpose Item & Vendor Insights:
 *       Scans computable expense transactions belonging to `purposeId` that contain `lineItems`,
 *       aggregates spent totals and quantities grouped by `(itemName, vendorOrNote)`, computes vendor
 *       totals and safe percentage shares (`'Không rõ nơi mua'` fallback when vendor omitted), and
 *       sorts descending by spent amount.
 * @param {Array<object>} transactions
 * @param {string | null | undefined} purposeId
 * @returns {{ topItems: Array<{ itemName: string, vendorOrNote: string, totalQty: number, totalSpent: number }>, byVendor: Array<{ vendor: string, totalSpent: number, percent: number }> }}
 */
export function aggregatePurposeItemInsights(transactions, purposeId) {
    const targetPurposeId = typeof purposeId === 'string' ? purposeId.trim() : '';
    if (!targetPurposeId || !Array.isArray(transactions) || transactions.length === 0) {
        return { topItems: [], byVendor: [] };
    }

    const itemMap = new Map();
    const vendorMap = new Map();
    let grandTotalSpent = 0;

    for (const tx of transactions) {
        if (!isComputablePurposeTx(tx)) continue;
        if (tx.purposeId !== targetPurposeId || tx.type !== TRANSACTION_TYPES.EXPENSE) continue;
        if (!Array.isArray(tx.lineItems) || tx.lineItems.length === 0) continue;

        for (const item of tx.lineItems) {
            if (!item || typeof item !== 'object') continue;
            const cleanName = sanitizeText(item.itemName, 100);
            if (!cleanName) continue;

            const qty = resolveLineItemQuantity(item);
            const subtotal = computeLineItemSubtotal(item);
            if (qty <= 0 || subtotal <= 0) continue;

            const cleanVendor = sanitizeText(item.vendorOrNote, 100);
            const itemKey = `${cleanName.toLowerCase()}::${cleanVendor.toLowerCase()}`;
            const existingItem = itemMap.get(itemKey);
            if (existingItem) {
                existingItem.totalQty = Math.round((existingItem.totalQty + qty) * 1000) / 1000;
                existingItem.totalSpent += subtotal;
            } else {
                itemMap.set(itemKey, {
                    itemName: cleanName,
                    vendorOrNote: cleanVendor,
                    totalQty: Math.round(qty * 1000) / 1000,
                    totalSpent: subtotal,
                });
            }

            const vendorLabel = cleanVendor || 'Không rõ nơi mua';
            const vendorKey = vendorLabel.toLowerCase();
            const existingVendor = vendorMap.get(vendorKey);
            if (existingVendor) {
                existingVendor.totalSpent += subtotal;
            } else {
                vendorMap.set(vendorKey, {
                    vendor: vendorLabel,
                    totalSpent: subtotal,
                });
            }

            grandTotalSpent += subtotal;
        }
    }

    const topItems = Array.from(itemMap.values()).sort((a, b) => {
        if (b.totalSpent !== a.totalSpent) return b.totalSpent - a.totalSpent;
        if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
        return a.itemName.localeCompare(b.itemName);
    });

    const byVendor = Array.from(vendorMap.values())
        .map((entry) => ({
            vendor: entry.vendor,
            totalSpent: entry.totalSpent,
            percent: calculateSafeRatio(entry.totalSpent, grandTotalSpent, {
                asPercent: true,
                decimals: 1,
                fallback: 0,
            }),
        }))
        .sort((a, b) => b.totalSpent - a.totalSpent);

    return { topItems, byVendor };
}

