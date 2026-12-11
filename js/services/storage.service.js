/**
 * FinFlow — Supabase Relational Persistence & Legacy LocalStorage Migration Service.
 * Kết nối trực tiếp tới 10 bảng PostgreSQL trên Supabase kèm ánh xạ chuẩn 2 chiều
 * `snake_case` (DB) <-> `camelCase` (App State).
 */

import { supabase, isSupabaseConfigured } from '../config/supabase.config.js';
import { DEFAULT_WALLETS, DEFAULT_CATEGORIES } from '../rules/finance.rules.js';
import { DEFAULT_PURPOSES, PURPOSE_STATUSES } from '../rules/purpose.rules.js';
import { PSYCHOLOGY_DEFAULTS, COOLING_STATUSES } from '../rules/psychology.rules.js';
import { REVIEW_DOMAINS, REVIEW_VERDICTS } from '../rules/review.rules.js';

export const TABLES = Object.freeze({
    USER_PROFILES: 'user_profiles',
    WALLETS: 'wallets',
    CATEGORIES: 'categories',
    BUDGETS: 'budgets',
    SAVING_GOALS: 'saving_goals',
    PURPOSES: 'purposes',
    PURPOSE_SUB_CATEGORIES: 'purpose_sub_categories',
    TRANSACTIONS: 'transactions',
    TRANSACTION_ITEMS: 'transaction_items',
    COOLING_VAULT: 'cooling_vault',
    PERSONAL_REVIEWS: 'personal_reviews',
});

export const STORAGE_KEYS = Object.freeze({
    AUTH_META: 'finflow_v1_auth_meta',
    SESSION: 'finflow_v1_session',
    VAULT: 'finflow_v1_vault',
    PREFERENCES: 'finflow_v1_preferences',
    MIGRATED_AT: 'finflow_v1_supabase_migrated_at',
});

const LEGACY_STATE_PREFIX = 'finflow_v1_state_';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_IDLE_MS = 15 * 60 * 1000;

// ============================================================================
// Internal Helpers & Type Guards
// ============================================================================

function getDefaultStorage() {
    try {
        return globalThis.localStorage || null;
    } catch {
        return null;
    }
}

function isUuid(value) {
    return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function generateUuid() {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

function toFiniteNumber(value, fallback = 0) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : fallback;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
}

function normalizeHexColor(value, fallback = '#64748b') {
    if (typeof value === 'string' && HEX_COLOR_REGEX.test(value.trim())) {
        return value.trim();
    }
    return fallback;
}

function normalizeIsoDate(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim().slice(0, 10);
    return ISO_DATE_REGEX.test(trimmed) ? trimmed : null;
}

function normalizeMonthKey(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed) ? trimmed : '';
}

function cleanText(value, maxLen = 500) {
    if (value === null || value === undefined) return '';
    return String(value).trim().slice(0, maxLen);
}

function requireSupabase() {
    if (!isSupabaseConfigured() || !supabase) {
        throw new Error(
            'Chưa cấu hình Supabase. Vui lòng điền SUPABASE_URL và SUPABASE_ANON_KEY trong js/config/supabase.config.js.'
        );
    }
    return supabase;
}

async function resolveUserId(explicitUserId = null) {
    if (typeof explicitUserId === 'string' && explicitUserId.trim()) {
        return explicitUserId.trim();
    }
    const client = requireSupabase();
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user?.id) {
        throw new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.');
    }
    return data.user.id;
}

function assertSupabaseResult(result, contextLabel) {
    if (result?.error) {
        const msg = result.error.message || 'Lỗi kết nối cơ sở dữ liệu.';
        const err = new Error(`${contextLabel}: ${msg}`);
        err.code = result.error.code;
        err.details = result.error.details;
        throw err;
    }
    return result?.data;
}

function isMissingTableError(error, tableName = '') {
    if (!error) return false;
    const code = String(error.code || '').toUpperCase();
    if (code === '42P01' || code === 'PGRST205') {
        return true;
    }
    const msg = String(error.message || '');
    if (tableName && msg.toLowerCase().includes(tableName.toLowerCase())) {
        return /does not exist|could not find the table|relation/i.test(msg);
    }
    return /could not find the table|relation .* does not exist/i.test(msg);
}

function normalizePositiveHourlyWage(value) {
    const num = toFiniteNumber(value, 0);
    return num > 0 ? Math.round(num) : PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
}

function normalizeIsoTimestamp(value, fallbackIso) {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return value.toISOString();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return new Date(value).toISOString();
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = new Date(value.trim());
        if (Number.isFinite(parsed.getTime())) {
            return parsed.toISOString();
        }
    }
    return fallbackIso;
}

// ============================================================================
// Bidirectional Mappers: snake_case (PostgreSQL) <-> camelCase (App State)
// ============================================================================

/** 1. user_profiles */
export function mapUserProfileFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    return {
        id: row.id,
        fullName: row.full_name ?? '',
        themeMode: row.theme_mode ?? 'light',
        currencyCode: row.currency_code ?? 'VND',
        hideBalances: Boolean(row.hide_balances),
        hourlyWage: normalizePositiveHourlyWage(row.hourly_wage),
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapUserProfileToDb(profile = {}, userId = null) {
    const id = profile.id || userId;
    const payload = {
        full_name: cleanText(profile.fullName ?? profile.displayName ?? '', 120),
        theme_mode: ['light', 'dark', 'system'].includes(profile.themeMode ?? profile.theme)
            ? (profile.themeMode ?? profile.theme)
            : 'light',
        currency_code:
            typeof (profile.currencyCode ?? profile.currency) === 'string' &&
            /^[A-Z]{3}$/.test((profile.currencyCode ?? profile.currency).trim())
                ? (profile.currencyCode ?? profile.currency).trim()
                : 'VND',
        hide_balances: Boolean(profile.hideBalances ?? profile.isBalanceHidden),
        hourly_wage: normalizePositiveHourlyWage(profile.hourlyWage ?? profile.hourly_wage),
    };
    if (id) payload.id = id;
    return payload;
}

/** 2. wallets */
export function mapWalletFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    return {
        id: row.id,
        userId: row.user_id,
        code: row.code ?? null,
        name: row.name ?? '',
        initialBalance: toFiniteNumber(row.initial_balance, 0),
        icon: row.icon ?? 'wallet',
        color: row.color ?? '#10b981',
        isDefault: Boolean(row.is_default),
        isArchived: Boolean(row.is_archived),
        sortOrder: toFiniteNumber(row.sort_order, 0),
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapWalletToDb(wallet = {}, userId = null) {
    const payload = {
        name: cleanText(wallet.name, 80) || 'Ví tiền',
        initial_balance: toFiniteNumber(wallet.initialBalance, 0),
        icon: cleanText(wallet.icon, 50) || 'wallet',
        color: normalizeHexColor(wallet.color, '#10b981'),
        is_default: Boolean(wallet.isDefault),
        is_archived: Boolean(wallet.isArchived),
        sort_order: Math.trunc(toFiniteNumber(wallet.sortOrder, 0)),
    };
    if (userId || wallet.userId) payload.user_id = userId || wallet.userId;
    if (isUuid(wallet.id)) payload.id = wallet.id.trim();
    if (wallet.code !== undefined) {
        payload.code = typeof wallet.code === 'string' && wallet.code.trim() ? wallet.code.trim() : null;
    }
    return payload;
}

/** 3. categories */
export function mapCategoryFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    return {
        id: row.id,
        userId: row.user_id,
        code: row.code ?? null,
        name: row.name ?? '',
        type: row.type === 'income' ? 'income' : 'expense',
        icon: row.icon ?? 'tag',
        color: row.color ?? '#64748b',
        chartHex: row.chart_hex ?? row.color ?? '#64748b',
        isDefault: Boolean(row.is_default),
        sortOrder: toFiniteNumber(row.sort_order, 0),
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapCategoryToDb(category = {}, userId = null) {
    const safeColor = normalizeHexColor(category.color, '#64748b');
    const payload = {
        name: cleanText(category.name, 80) || 'Danh mục',
        type: category.type === 'income' ? 'income' : 'expense',
        icon: cleanText(category.icon, 50) || 'tag',
        color: safeColor,
        chart_hex: normalizeHexColor(category.chartHex ?? category.color, safeColor),
        is_default: Boolean(category.isDefault),
        sort_order: Math.trunc(toFiniteNumber(category.sortOrder, 0)),
    };
    if (userId || category.userId) payload.user_id = userId || category.userId;
    if (isUuid(category.id)) payload.id = category.id.trim();
    if (category.code !== undefined) {
        payload.code = typeof category.code === 'string' && category.code.trim() ? category.code.trim() : null;
    }
    return payload;
}

/** 4. budgets */
export function mapBudgetFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    const limitAmount = toFiniteNumber(row.limit_amount, 0);
    return {
        id: row.id,
        userId: row.user_id,
        categoryId: row.category_id,
        monthKey: row.month_key ?? '',
        limitAmount,
        limit: limitAmount,
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapBudgetToDb(budget = {}, userId = null) {
    const limitAmount = toFiniteNumber(budget.limitAmount ?? budget.limit ?? budget.amount, 0);
    const payload = {
        category_id: budget.categoryId,
        month_key: normalizeMonthKey(budget.monthKey),
        limit_amount: limitAmount,
    };
    if (userId || budget.userId) payload.user_id = userId || budget.userId;
    if (isUuid(budget.id)) payload.id = budget.id.trim();
    return payload;
}

/** 5. saving_goals */
export function mapSavingGoalFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    const title = row.title ?? '';
    return {
        id: row.id,
        userId: row.user_id,
        title,
        name: title,
        targetAmount: toFiniteNumber(row.target_amount, 0),
        currentAmount: toFiniteNumber(row.current_amount, 0),
        deadline: row.deadline ?? '',
        status: row.status ?? 'active',
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapSavingGoalToDb(goal = {}, userId = null) {
    const validStatus = ['active', 'completed', 'cancelled'].includes(goal.status)
        ? goal.status
        : 'active';
    const payload = {
        title: cleanText(goal.title ?? goal.name, 120) || 'Mục tiêu tiết kiệm',
        target_amount: toFiniteNumber(goal.targetAmount, 0),
        current_amount: Math.max(0, toFiniteNumber(goal.currentAmount, 0)),
        deadline: normalizeIsoDate(goal.deadline),
        status: validStatus,
    };
    if (userId || goal.userId) payload.user_id = userId || goal.userId;
    if (isUuid(goal.id)) payload.id = goal.id.trim();
    return payload;
}

/** 6. purposes */
export function mapPurposeFromDb(row, subCategories = []) {
    if (!row || typeof row !== 'object') return null;
    return {
        id: row.id,
        userId: row.user_id,
        name: row.name ?? '',
        icon: row.icon ?? 'target',
        color: row.color ?? '#4f46e5',
        budgetLimit: toFiniteNumber(row.budget_limit, 0),
        status: row.status ?? PURPOSE_STATUSES.ACTIVE,
        subCategories: Array.isArray(subCategories) ? subCategories : [],
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapPurposeToDb(purpose = {}, userId = null) {
    const validStatus = Object.values(PURPOSE_STATUSES).includes(purpose.status)
        ? purpose.status
        : PURPOSE_STATUSES.ACTIVE;
    const payload = {
        name: cleanText(purpose.name, 100) || 'Mục đích riêng',
        icon: cleanText(purpose.icon, 50) || 'target',
        color: normalizeHexColor(purpose.color, '#4f46e5'),
        budget_limit: Math.max(0, toFiniteNumber(purpose.budgetLimit, 0)),
        status: validStatus,
    };
    if (userId || purpose.userId) payload.user_id = userId || purpose.userId;
    if (isUuid(purpose.id)) payload.id = purpose.id.trim();
    return payload;
}

/** 7. purpose_sub_categories */
export function mapPurposeSubCategoryFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    return {
        id: row.id,
        userId: row.user_id,
        purposeId: row.purpose_id,
        name: row.name ?? '',
        icon: row.icon ?? 'tag',
        color: row.color ?? '#6366f1',
        sortOrder: toFiniteNumber(row.sort_order, 0),
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapPurposeSubCategoryToDb(subCat = {}, purposeId = null, userId = null, sortOrder = 0) {
    const payload = {
        purpose_id: purposeId || subCat.purposeId,
        name: cleanText(subCat.name, 80) || 'Danh mục con',
        icon: cleanText(subCat.icon, 50) || 'tag',
        color: normalizeHexColor(subCat.color, '#6366f1'),
        sort_order: Math.trunc(toFiniteNumber(subCat.sortOrder, sortOrder)),
    };
    if (userId || subCat.userId) payload.user_id = userId || subCat.userId;
    if (isUuid(subCat.id)) payload.id = subCat.id.trim();
    return payload;
}

/** 8. transactions */
export function mapTransactionFromDb(row, lineItems = []) {
    if (!row || typeof row !== 'object') return null;
    const txDate = typeof row.tx_date === 'string' ? row.tx_date.slice(0, 10) : '';
    const subCatId = row.purpose_sub_category_id ?? null;
    return {
        id: row.id,
        userId: row.user_id,
        walletId: row.wallet_id,
        categoryId: row.category_id,
        purposeId: row.purpose_id ?? null,
        subCategoryId: subCatId,
        purposeSubCategoryId: subCatId,
        type: row.type === 'income' ? 'income' : 'expense',
        amount: toFiniteNumber(row.amount, 0),
        date: txDate,
        txDate,
        monthKey: txDate ? txDate.slice(0, 7) : '',
        note: row.note ?? '',
        lineItems: Array.isArray(lineItems) ? lineItems : [],
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapTransactionToDb(tx = {}, userId = null) {
    const purposeId =
        typeof tx.purposeId === 'string' && tx.purposeId.trim() ? tx.purposeId.trim() : null;
    const rawSubId = tx.subCategoryId ?? tx.purposeSubCategoryId;
    const purposeSubCategoryId =
        purposeId && typeof rawSubId === 'string' && rawSubId.trim() ? rawSubId.trim() : null;
    const txDate = normalizeIsoDate(tx.txDate ?? tx.date) || new Date().toISOString().slice(0, 10);

    const payload = {
        wallet_id: tx.walletId,
        category_id: tx.categoryId,
        purpose_id: purposeId,
        purpose_sub_category_id: purposeSubCategoryId,
        type: tx.type === 'income' ? 'income' : 'expense',
        amount: toFiniteNumber(tx.amount, 0),
        tx_date: txDate,
        note: cleanText(tx.note, 500),
    };
    if (userId || tx.userId) payload.user_id = userId || tx.userId;
    if (isUuid(tx.id)) payload.id = tx.id.trim();
    return payload;
}

/** 9. transaction_items (Lưu ý: tuyệt đối bỏ qua `subtotal` vì là GENERATED ALWAYS STORED) */
export function mapTransactionItemFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    const subCatId = row.purpose_sub_category_id ?? null;
    return {
        id: row.id,
        userId: row.user_id,
        transactionId: row.transaction_id,
        subCategoryId: subCatId,
        purposeSubCategoryId: subCatId,
        itemName: row.item_name ?? '',
        vendorOrNote: row.vendor_or_note ?? '',
        quantity: toFiniteNumber(row.quantity, 1),
        unitPrice: toFiniteNumber(row.unit_price, 0),
        subtotal: toFiniteNumber(row.subtotal, 0),
        sortOrder: toFiniteNumber(row.sort_order, 0),
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapTransactionItemToDb(item = {}, transactionId = null, userId = null, sortOrder = 0) {
    const rawSubId = item.subCategoryId ?? item.purposeSubCategoryId;
    const payload = {
        transaction_id: transactionId || item.transactionId,
        purpose_sub_category_id:
            typeof rawSubId === 'string' && rawSubId.trim() ? rawSubId.trim() : null,
        item_name: cleanText(item.itemName, 120) || 'Món chi tiết',
        vendor_or_note: cleanText(item.vendorOrNote, 160),
        quantity: Math.max(0.001, toFiniteNumber(item.quantity, 1)),
        unit_price: Math.max(0.01, toFiniteNumber(item.unitPrice, 0)),
        sort_order: Math.trunc(toFiniteNumber(item.sortOrder, sortOrder)),
    };
    if (userId || item.userId) payload.user_id = userId || item.userId;
    if (isUuid(item.id)) payload.id = item.id.trim();
    return payload;
}

/** 10. cooling_vault */
export function mapCoolingVaultItemFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    const validStatuses = Object.values(COOLING_STATUSES);
    const status = validStatuses.includes(row.status) ? row.status : COOLING_STATUSES.FROZEN;
    const note = row.note ?? '';
    return {
        id: row.id,
        userId: row.user_id,
        itemName: row.item_name ?? '',
        amount: toFiniteNumber(row.amount, 0),
        categoryId: row.category_id ?? null,
        note,
        reason: note,
        status,
        unlockAt: row.unlock_at ?? null,
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapCoolingVaultItemToDb(item = {}, userId = null) {
    const validStatuses = Object.values(COOLING_STATUSES);
    const status = validStatuses.includes(item.status) ? item.status : COOLING_STATUSES.FROZEN;
    const defaultUnlockIso = new Date(Date.now() + PSYCHOLOGY_DEFAULTS.COOLING_DURATION_MS).toISOString();
    const rawCatId = item.categoryId ?? item.category_id;
    const payload = {
        item_name: cleanText(item.itemName ?? item.item_name ?? item.name, 120) || 'Món đồ cần suy nghĩ',
        amount: Math.max(0.01, toFiniteNumber(item.amount, 0)),
        category_id: isUuid(rawCatId) ? rawCatId.trim() : null,
        note: cleanText(item.note ?? item.reason ?? '', 500),
        status,
        unlock_at: normalizeIsoTimestamp(item.unlockAt ?? item.unlock_at, defaultUnlockIso),
    };
    if (userId || item.userId) payload.user_id = userId || item.userId;
    if (isUuid(item.id)) payload.id = item.id.trim();
    return payload;
}

/** 11. personal_reviews */
export function mapPersonalReviewFromDb(row) {
    if (!row || typeof row !== 'object') return null;
    const validDomains = Object.values(REVIEW_DOMAINS);
    const validVerdicts = Object.values(REVIEW_VERDICTS);
    const domain = validDomains.includes(row.domain) ? row.domain : REVIEW_DOMAINS.FOOD;
    const verdict = validVerdicts.includes(row.verdict) ? row.verdict : REVIEW_VERDICTS.REPEAT;
    return {
        id: row.id,
        userId: row.user_id,
        itemName: row.item_name ?? '',
        domain,
        verdict,
        price: Math.max(0, toFiniteNumber(row.price, 0)),
        vendorOrLocation: row.vendor_or_location ?? '',
        prosConsNote: row.pros_cons_note ?? '',
        usesCount: Math.max(1, Math.trunc(toFiniteNumber(row.uses_count, 1))),
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
    };
}

export function mapPersonalReviewToDb(review = {}, userId = null) {
    const validDomains = Object.values(REVIEW_DOMAINS);
    const validVerdicts = Object.values(REVIEW_VERDICTS);
    const domain = validDomains.includes(review.domain) ? review.domain : REVIEW_DOMAINS.FOOD;
    const verdict = validVerdicts.includes(review.verdict) ? review.verdict : REVIEW_VERDICTS.REPEAT;
    const payload = {
        item_name: cleanText(review.itemName ?? review.item_name ?? review.name, 160) || 'Mục đánh giá',
        domain,
        verdict,
        price: Math.max(0, toFiniteNumber(review.price, 0)),
        vendor_or_location: cleanText(
            review.vendorOrLocation ?? review.vendor_or_location ?? review.vendor,
            200
        ),
        pros_cons_note: cleanText(review.prosConsNote ?? review.pros_cons_note ?? review.note, 1000),
        uses_count: Math.max(1, Math.trunc(toFiniteNumber(review.usesCount ?? review.uses_count ?? review.uses, 1))),
    };
    if (userId || review.userId) payload.user_id = userId || review.userId;
    if (isUuid(review.id)) payload.id = review.id.trim();
    return payload;
}

// ============================================================================
// Supabase Auth Session & Profile Helpers
// ============================================================================

export async function getCurrentAuthUser() {
    const client = requireSupabase();
    const { data, error } = await client.auth.getUser();
    if (error) return null;
    return data?.user || null;
}

export async function getCurrentAuthSession() {
    const client = requireSupabase();
    const { data, error } = await client.auth.getSession();
    if (error) return null;
    return data?.session || null;
}

export async function signOutSupabase() {
    const client = requireSupabase();
    const { error } = await client.auth.signOut();
    if (error) {
        throw new Error(`Không thể đăng xuất: ${error.message}`);
    }
}

export async function getUserProfile(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.USER_PROFILES)
        .select('*')
        .eq('id', uid)
        .maybeSingle();
    const data = assertSupabaseResult(res, 'Không thể tải hồ sơ người dùng');
    return data ? mapUserProfileFromDb(data) : null;
}

/**
 * Đảm bảo người dùng luôn có bản ghi trong `user_profiles` sau khi đăng nhập/đăng ký.
 */
export async function ensureUserProfile(user, defaults = {}) {
    const client = requireSupabase();
    const uid = user?.id || (await resolveUserId());
    const existing = await getUserProfile(uid);
    if (existing) {
        return existing;
    }

    const fallbackName =
        cleanText(defaults.fullName ?? user?.user_metadata?.full_name, 120) ||
        cleanText(user?.email ? String(user.email).split('@')[0] : '', 120) ||
        'Người dùng FinFlow';

    const payload = mapUserProfileToDb(
        {
            id: uid,
            fullName: fallbackName,
            themeMode: defaults.themeMode || 'light',
            currencyCode: defaults.currencyCode || 'VND',
            hideBalances: Boolean(defaults.hideBalances),
            hourlyWage: defaults.hourlyWage ?? PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE,
        },
        uid
    );

    const res = await client
        .from(TABLES.USER_PROFILES)
        .upsert(payload, { onConflict: 'id' })
        .select('*')
        .single();
    const row = assertSupabaseResult(res, 'Không thể khởi tạo hồ sơ người dùng');
    return mapUserProfileFromDb(row);
}

export async function updateUserProfile(updates = {}, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const current = (await getUserProfile(uid)) || { id: uid };
    const merged = mapUserProfileToDb({ ...current, ...updates }, uid);

    const res = await client
        .from(TABLES.USER_PROFILES)
        .upsert(merged, { onConflict: 'id' })
        .select('*')
        .single();
    const row = assertSupabaseResult(res, 'Không thể cập nhật hồ sơ người dùng');
    return mapUserProfileFromDb(row);
}

export async function updateHourlyWage(hourlyWage, userId = null) {
    const numericWage = toFiniteNumber(hourlyWage, 0);
    if (numericWage <= 0) {
        throw new Error('Mức thu nhập theo giờ phải lớn hơn 0.');
    }
    return updateUserProfile({ hourlyWage: Math.round(numericWage) }, userId);
}

// ============================================================================
// Concurrent Full State Hydration (`Promise.all` across 10 tables)
// ============================================================================

/**
 * Tải đồng bộ toàn bộ dữ liệu tài chính của người dùng từ 10 bảng PostgreSQL bằng `Promise.all`.
 * @param {string | null} [userId=null]
 */
export async function loadAllUserData(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const [
        profileRes,
        walletsRes,
        categoriesRes,
        budgetsRes,
        goalsRes,
        purposesRes,
        subCategoriesRes,
        transactionsRes,
        itemsRes,
        coolingVaultRes,
        personalReviewsRes,
    ] = await Promise.all([
        client.from(TABLES.USER_PROFILES).select('*').eq('id', uid).maybeSingle(),
        client
            .from(TABLES.WALLETS)
            .select('*')
            .eq('user_id', uid)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
        client
            .from(TABLES.CATEGORIES)
            .select('*')
            .eq('user_id', uid)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
        client
            .from(TABLES.BUDGETS)
            .select('*')
            .eq('user_id', uid)
            .order('month_key', { ascending: false }),
        client
            .from(TABLES.SAVING_GOALS)
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: true }),
        client
            .from(TABLES.PURPOSES)
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: false }),
        client
            .from(TABLES.PURPOSE_SUB_CATEGORIES)
            .select('*')
            .eq('user_id', uid)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
        client
            .from(TABLES.TRANSACTIONS)
            .select('*')
            .eq('user_id', uid)
            .order('tx_date', { ascending: false })
            .order('created_at', { ascending: false }),
        client
            .from(TABLES.TRANSACTION_ITEMS)
            .select('*')
            .eq('user_id', uid)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
        client
            .from(TABLES.COOLING_VAULT)
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: false }),
        client
            .from(TABLES.PERSONAL_REVIEWS)
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: false }),
    ]);

    const rawProfile = assertSupabaseResult(profileRes, 'Lỗi tải user_profiles');
    const rawWallets = assertSupabaseResult(walletsRes, 'Lỗi tải wallets') || [];
    const rawCategories = assertSupabaseResult(categoriesRes, 'Lỗi tải categories') || [];
    const rawBudgets = assertSupabaseResult(budgetsRes, 'Lỗi tải budgets') || [];
    const rawGoals = assertSupabaseResult(goalsRes, 'Lỗi tải saving_goals') || [];
    const rawPurposes = assertSupabaseResult(purposesRes, 'Lỗi tải purposes') || [];
    const rawSubCategories = assertSupabaseResult(subCategoriesRes, 'Lỗi tải purpose_sub_categories') || [];
    const rawTransactions = assertSupabaseResult(transactionsRes, 'Lỗi tải transactions') || [];
    const rawItems = assertSupabaseResult(itemsRes, 'Lỗi tải transaction_items') || [];

    let rawCoolingVault = [];
    if (coolingVaultRes?.error) {
        if (isMissingTableError(coolingVaultRes.error, TABLES.COOLING_VAULT)) {
            console.warn('[FinFlow] Bảng cooling_vault chưa được tạo trên Supabase. Sử dụng danh sách rỗng.');
        } else {
            assertSupabaseResult(coolingVaultRes, 'Lỗi tải cooling_vault');
        }
    } else {
        rawCoolingVault = coolingVaultRes?.data || [];
    }

    let rawPersonalReviews = [];
    if (personalReviewsRes?.error) {
        if (isMissingTableError(personalReviewsRes.error, TABLES.PERSONAL_REVIEWS)) {
            console.warn('[LifeOS] Bảng personal_reviews chưa được tạo trên Supabase. Sử dụng danh sách rỗng.');
        } else {
            assertSupabaseResult(personalReviewsRes, 'Lỗi tải personal_reviews');
        }
    } else {
        rawPersonalReviews = personalReviewsRes?.data || [];
    }

    const profile = rawProfile ? mapUserProfileFromDb(rawProfile) : null;
    const wallets = rawWallets.map(mapWalletFromDb);
    const categories = rawCategories.map(mapCategoryFromDb);
    const budgets = rawBudgets.map(mapBudgetFromDb);
    const savingGoals = rawGoals.map(mapSavingGoalFromDb);
    const purposeSubCategories = rawSubCategories.map(mapPurposeSubCategoryFromDb);
    const transactionItems = rawItems.map(mapTransactionItemFromDb);
    const coolingVault = rawCoolingVault.map(mapCoolingVaultItemFromDb);
    const personalReviews = rawPersonalReviews.map(mapPersonalReviewFromDb);

    const subCatsByPurpose = new Map();
    for (const sc of purposeSubCategories) {
        if (!subCatsByPurpose.has(sc.purposeId)) {
            subCatsByPurpose.set(sc.purposeId, []);
        }
        subCatsByPurpose.get(sc.purposeId).push(sc);
    }
    const purposes = rawPurposes.map((row) =>
        mapPurposeFromDb(row, subCatsByPurpose.get(row.id) || [])
    );

    const itemsByTx = new Map();
    for (const item of transactionItems) {
        if (!itemsByTx.has(item.transactionId)) {
            itemsByTx.set(item.transactionId, []);
        }
        itemsByTx.get(item.transactionId).push(item);
    }
    const transactions = rawTransactions.map((row) =>
        mapTransactionFromDb(row, itemsByTx.get(row.id) || [])
    );

    const preferences = {
        theme: profile?.themeMode || 'light',
        currency: profile?.currencyCode || 'VND',
        hideBalances: Boolean(profile?.hideBalances),
        isBalanceHidden: Boolean(profile?.hideBalances),
        fullName: profile?.fullName || '',
        displayName: profile?.fullName || '',
        hourlyWage: profile?.hourlyWage ?? PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE,
    };

    return {
        profile,
        preferences,
        wallets,
        categories,
        budgets,
        goals: savingGoals,
        savingGoals,
        purposes,
        purposeSubCategories,
        transactions,
        transactionItems,
        coolingVault,
        personalReviews,
    };
}

export const fetchAllUserData = loadAllUserData;

// ============================================================================
// Reference Resolution Helpers (code / id -> UUID)
// ============================================================================

async function resolveWalletUuid(client, uid, walletIdOrCode) {
    if (isUuid(walletIdOrCode)) return walletIdOrCode.trim();
    const { data, error } = await client
        .from(TABLES.WALLETS)
        .select('id, code, is_default')
        .eq('user_id', uid)
        .order('sort_order', { ascending: true });
    if (error) throw new Error(`Không thể tra cứu ví: ${error.message}`);
    const list = data || [];
    const byCode = list.find((w) => w.code && w.code === walletIdOrCode);
    if (byCode) return byCode.id;
    const first = list.find((w) => w.is_default) || list[0];
    if (!first) {
        throw new Error('Tài khoản chưa có ví tiền nào để hạch toán giao dịch.');
    }
    return first.id;
}

async function resolveCategoryUuid(client, uid, categoryIdOrCode, txType = 'expense') {
    if (isUuid(categoryIdOrCode)) return categoryIdOrCode.trim();
    const { data, error } = await client
        .from(TABLES.CATEGORIES)
        .select('id, code, type')
        .eq('user_id', uid)
        .eq('type', txType === 'income' ? 'income' : 'expense')
        .order('sort_order', { ascending: true });
    if (error) throw new Error(`Không thể tra cứu danh mục: ${error.message}`);
    const list = data || [];
    const byCode = list.find((c) => c.code && c.code === categoryIdOrCode);
    if (byCode) return byCode.id;
    const fallbackCode = txType === 'income' ? 'other_income' : 'other_expense';
    const byFallback = list.find((c) => c.code === fallbackCode) || list[0];
    if (!byFallback) {
        throw new Error('Tài khoản chưa có danh mục phù hợp với loại giao dịch này.');
    }
    return byFallback.id;
}

// ============================================================================
// CRUD: Wallets
// ============================================================================

export async function getWallets(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.WALLETS)
        .select('*')
        .eq('user_id', uid)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
    return (assertSupabaseResult(res, 'Lỗi tải danh sách ví') || []).map(mapWalletFromDb);
}

export async function createWallet(wallet, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapWalletToDb(wallet, uid);
    const res = await client.from(TABLES.WALLETS).insert(payload).select('*').single();
    return mapWalletFromDb(assertSupabaseResult(res, 'Không thể tạo ví mới'));
}

export async function updateWallet(walletId, updates, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapWalletToDb({ ...updates, id: undefined }, uid);
    delete payload.user_id;
    const res = await client
        .from(TABLES.WALLETS)
        .update(payload)
        .eq('id', walletId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapWalletFromDb(assertSupabaseResult(res, 'Không thể cập nhật ví'));
}

export async function deleteWallet(walletId, userId = null, options = {}) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const { archiveIfHasTransactions = true } = options;

    const { error } = await client
        .from(TABLES.WALLETS)
        .delete()
        .eq('id', walletId)
        .eq('user_id', uid);

    if (!error) {
        return { deleted: true, archived: false };
    }

    if (archiveIfHasTransactions && error.code === '23503') {
        const res = await client
            .from(TABLES.WALLETS)
            .update({ is_archived: true })
            .eq('id', walletId)
            .eq('user_id', uid)
            .select('*')
            .single();
        return {
            deleted: false,
            archived: true,
            wallet: mapWalletFromDb(assertSupabaseResult(res, 'Không thể lưu trữ ví')),
        };
    }

    throw new Error(`Không thể xóa ví: ${error.message}`);
}

// ============================================================================
// CRUD: Categories
// ============================================================================

export async function getCategories(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.CATEGORIES)
        .select('*')
        .eq('user_id', uid)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
    return (assertSupabaseResult(res, 'Lỗi tải danh mục') || []).map(mapCategoryFromDb);
}

export async function createCategory(category, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapCategoryToDb(category, uid);
    const res = await client.from(TABLES.CATEGORIES).insert(payload).select('*').single();
    return mapCategoryFromDb(assertSupabaseResult(res, 'Không thể tạo danh mục'));
}

export async function updateCategory(categoryId, updates, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapCategoryToDb({ ...updates, id: undefined }, uid);
    delete payload.user_id;
    const res = await client
        .from(TABLES.CATEGORIES)
        .update(payload)
        .eq('id', categoryId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapCategoryFromDb(assertSupabaseResult(res, 'Không thể cập nhật danh mục'));
}

export async function deleteCategory(categoryId, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.CATEGORIES)
        .delete()
        .eq('id', categoryId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa danh mục (có thể danh mục đã phát sinh giao dịch)');
    return true;
}

// ============================================================================
// CRUD: Budgets
// ============================================================================

export async function getBudgets(userId = null, monthKey = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    let query = client.from(TABLES.BUDGETS).select('*').eq('user_id', uid);
    if (monthKey) {
        query = query.eq('month_key', monthKey);
    }
    const res = await query.order('month_key', { ascending: false });
    return (assertSupabaseResult(res, 'Lỗi tải ngân sách') || []).map(mapBudgetFromDb);
}

export async function upsertBudget(budget, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const resolvedCategoryId = await resolveCategoryUuid(client, uid, budget.categoryId, 'expense');
    const payload = mapBudgetToDb({ ...budget, categoryId: resolvedCategoryId }, uid);
    delete payload.id;

    const res = await client
        .from(TABLES.BUDGETS)
        .upsert(payload, { onConflict: 'user_id,category_id,month_key' })
        .select('*')
        .single();
    return mapBudgetFromDb(assertSupabaseResult(res, 'Không thể lưu ngân sách'));
}

export async function deleteBudget(budgetIdOrCategoryId, monthKey = null, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    if (monthKey) {
        const resolvedCatId = await resolveCategoryUuid(client, uid, budgetIdOrCategoryId, 'expense');
        const res = await client
            .from(TABLES.BUDGETS)
            .delete()
            .eq('user_id', uid)
            .eq('category_id', resolvedCatId)
            .eq('month_key', monthKey);
        assertSupabaseResult(res, 'Không thể xóa ngân sách');
        return true;
    }

    const res = await client
        .from(TABLES.BUDGETS)
        .delete()
        .eq('id', budgetIdOrCategoryId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa ngân sách');
    return true;
}

// ============================================================================
// CRUD: Saving Goals
// ============================================================================

export async function getSavingGoals(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.SAVING_GOALS)
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: true });
    return (assertSupabaseResult(res, 'Lỗi tải mục tiêu tiết kiệm') || []).map(mapSavingGoalFromDb);
}

export async function createSavingGoal(goal, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapSavingGoalToDb(goal, uid);
    const res = await client.from(TABLES.SAVING_GOALS).insert(payload).select('*').single();
    return mapSavingGoalFromDb(assertSupabaseResult(res, 'Không thể tạo mục tiêu tiết kiệm'));
}

export async function updateSavingGoal(goalId, updates, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapSavingGoalToDb({ ...updates, id: undefined }, uid);
    delete payload.user_id;
    const res = await client
        .from(TABLES.SAVING_GOALS)
        .update(payload)
        .eq('id', goalId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapSavingGoalFromDb(assertSupabaseResult(res, 'Không thể cập nhật mục tiêu tiết kiệm'));
}

export async function contributeSavingGoal(goalId, addAmount, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const delta = toFiniteNumber(addAmount, 0);
    if (delta <= 0) {
        throw new Error('Số tiền nạp thêm phải lớn hơn 0.');
    }

    const currentRes = await client
        .from(TABLES.SAVING_GOALS)
        .select('*')
        .eq('id', goalId)
        .eq('user_id', uid)
        .single();
    const currentRow = assertSupabaseResult(currentRes, 'Không tìm thấy mục tiêu tiết kiệm');
    const nextCurrent = toFiniteNumber(currentRow.current_amount, 0) + delta;
    const targetAmount = toFiniteNumber(currentRow.target_amount, 0);
    const nextStatus =
        targetAmount > 0 && nextCurrent >= targetAmount ? 'completed' : currentRow.status;

    const res = await client
        .from(TABLES.SAVING_GOALS)
        .update({ current_amount: nextCurrent, status: nextStatus })
        .eq('id', goalId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapSavingGoalFromDb(assertSupabaseResult(res, 'Không thể nạp tiền vào mục tiêu'));
}

export async function deleteSavingGoal(goalId, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.SAVING_GOALS)
        .delete()
        .eq('id', goalId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa mục tiêu tiết kiệm');
    return true;
}

// ============================================================================
// CRUD: Purposes & Purpose Sub-Categories
// ============================================================================

export async function getPurposes(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const [purposesRes, subCatsRes] = await Promise.all([
        client
            .from(TABLES.PURPOSES)
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: false }),
        client
            .from(TABLES.PURPOSE_SUB_CATEGORIES)
            .select('*')
            .eq('user_id', uid)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
    ]);

    const rawPurposes = assertSupabaseResult(purposesRes, 'Lỗi tải mục đích riêng') || [];
    const rawSubs = (assertSupabaseResult(subCatsRes, 'Lỗi tải danh mục con') || []).map(
        mapPurposeSubCategoryFromDb
    );

    const byPurpose = new Map();
    for (const sc of rawSubs) {
        if (!byPurpose.has(sc.purposeId)) byPurpose.set(sc.purposeId, []);
        byPurpose.get(sc.purposeId).push(sc);
    }

    return rawPurposes.map((row) => mapPurposeFromDb(row, byPurpose.get(row.id) || []));
}

export async function createPurpose(purpose, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const purposePayload = mapPurposeToDb(purpose, uid);
    const purposeRes = await client
        .from(TABLES.PURPOSES)
        .insert(purposePayload)
        .select('*')
        .single();
    const createdPurpose = assertSupabaseResult(purposeRes, 'Không thể tạo mục đích riêng');

    const rawSubs = Array.isArray(purpose?.subCategories) ? purpose.subCategories : [];
    let createdSubs = [];
    if (rawSubs.length > 0) {
        const subPayloads = rawSubs.map((sc, idx) =>
            mapPurposeSubCategoryToDb(sc, createdPurpose.id, uid, idx + 1)
        );
        const subRes = await client
            .from(TABLES.PURPOSE_SUB_CATEGORIES)
            .insert(subPayloads)
            .select('*');
        createdSubs = (assertSupabaseResult(subRes, 'Không thể tạo danh mục con') || []).map(
            mapPurposeSubCategoryFromDb
        );
    }

    return mapPurposeFromDb(createdPurpose, createdSubs);
}

export async function updatePurpose(purposeId, purpose, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const purposePayload = mapPurposeToDb({ ...purpose, id: undefined }, uid);
    delete purposePayload.user_id;
    const purposeRes = await client
        .from(TABLES.PURPOSES)
        .update(purposePayload)
        .eq('id', purposeId)
        .eq('user_id', uid)
        .select('*')
        .single();
    const updatedPurpose = assertSupabaseResult(purposeRes, 'Không thể cập nhật mục đích riêng');

    if (!Array.isArray(purpose?.subCategories)) {
        const existingSubsRes = await client
            .from(TABLES.PURPOSE_SUB_CATEGORIES)
            .select('*')
            .eq('purpose_id', purposeId)
            .eq('user_id', uid)
            .order('sort_order', { ascending: true });
        const subs = (assertSupabaseResult(existingSubsRes, 'Lỗi tải danh mục con') || []).map(
            mapPurposeSubCategoryFromDb
        );
        return mapPurposeFromDb(updatedPurpose, subs);
    }

    const existingRes = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .select('*')
        .eq('purpose_id', purposeId)
        .eq('user_id', uid);
    const existingRows = assertSupabaseResult(existingRes, 'Lỗi đọc danh mục con hiện có') || [];
    const existingIds = new Set(existingRows.map((r) => r.id));

    const incoming = purpose.subCategories;
    const keptExistingIds = new Set(
        incoming.filter((sc) => isUuid(sc.id) && existingIds.has(sc.id)).map((sc) => sc.id)
    );

    const idsToDelete = existingRows.filter((r) => !keptExistingIds.has(r.id)).map((r) => r.id);
    if (idsToDelete.length > 0) {
        const delRes = await client
            .from(TABLES.PURPOSE_SUB_CATEGORIES)
            .delete()
            .in('id', idsToDelete)
            .eq('user_id', uid);
        assertSupabaseResult(
            delRes,
            'Không thể xóa danh mục con đã phát sinh giao dịch'
        );
    }

    for (let idx = 0; idx < incoming.length; idx += 1) {
        const sc = incoming[idx];
        const rowPayload = mapPurposeSubCategoryToDb(sc, purposeId, uid, idx + 1);
        if (isUuid(sc.id) && existingIds.has(sc.id)) {
            delete rowPayload.user_id;
            delete rowPayload.purpose_id;
            delete rowPayload.id;
            const updRes = await client
                .from(TABLES.PURPOSE_SUB_CATEGORIES)
                .update(rowPayload)
                .eq('id', sc.id)
                .eq('user_id', uid);
            assertSupabaseResult(updRes, 'Không thể cập nhật danh mục con');
        } else {
            delete rowPayload.id;
            const insRes = await client.from(TABLES.PURPOSE_SUB_CATEGORIES).insert(rowPayload);
            assertSupabaseResult(insRes, 'Không thể thêm danh mục con mới');
        }
    }

    const finalSubsRes = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .select('*')
        .eq('purpose_id', purposeId)
        .eq('user_id', uid)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
    const finalSubs = (assertSupabaseResult(finalSubsRes, 'Lỗi đồng bộ danh mục con') || []).map(
        mapPurposeSubCategoryFromDb
    );

    return mapPurposeFromDb(updatedPurpose, finalSubs);
}

export async function updatePurposeStatus(purposeId, status, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    if (!Object.values(PURPOSE_STATUSES).includes(status)) {
        throw new Error('Trạng thái mục đích không hợp lệ.');
    }

    const res = await client
        .from(TABLES.PURPOSES)
        .update({ status })
        .eq('id', purposeId)
        .eq('user_id', uid)
        .select('*')
        .single();
    const updated = assertSupabaseResult(res, 'Không thể cập nhật trạng thái mục đích');

    const subsRes = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .select('*')
        .eq('purpose_id', purposeId)
        .eq('user_id', uid)
        .order('sort_order', { ascending: true });
    const subs = (assertSupabaseResult(subsRes, 'Lỗi tải danh mục con') || []).map(
        mapPurposeSubCategoryFromDb
    );
    return mapPurposeFromDb(updated, subs);
}

export async function deletePurpose(purposeId, userId = null, options = {}) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const { archiveIfHasTransactions = true } = options;

    const countRes = await client
        .from(TABLES.TRANSACTIONS)
        .select('id', { count: 'exact', head: true })
        .eq('user_id', uid)
        .eq('purpose_id', purposeId);
    if (countRes.error) {
        throw new Error(`Không thể kiểm tra giao dịch liên quan: ${countRes.error.message}`);
    }

    if ((countRes.count || 0) > 0) {
        if (!archiveIfHasTransactions) {
            throw new Error('Mục đích này đã phát sinh giao dịch nên không thể xóa cứng (BR-PUR-04).');
        }
        const archivedPurpose = await updatePurposeStatus(purposeId, PURPOSE_STATUSES.ARCHIVED, uid);
        return { deleted: false, archived: true, purpose: archivedPurpose };
    }

    const delRes = await client
        .from(TABLES.PURPOSES)
        .delete()
        .eq('id', purposeId)
        .eq('user_id', uid);
    assertSupabaseResult(delRes, 'Không thể xóa mục đích riêng');
    return { deleted: true, archived: false };
}

export async function createPurposeSubCategory(purposeId, subCategory, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapPurposeSubCategoryToDb(subCategory, purposeId, uid);
    const res = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .insert(payload)
        .select('*')
        .single();
    return mapPurposeSubCategoryFromDb(assertSupabaseResult(res, 'Không thể tạo danh mục con'));
}

export async function updatePurposeSubCategory(subCategoryId, updates, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = mapPurposeSubCategoryToDb(
        { ...updates, id: undefined },
        updates.purposeId,
        uid
    );
    delete payload.user_id;
    if (!updates.purposeId) delete payload.purpose_id;

    const res = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .update(payload)
        .eq('id', subCategoryId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapPurposeSubCategoryFromDb(
        assertSupabaseResult(res, 'Không thể cập nhật danh mục con')
    );
}

export async function deletePurposeSubCategory(subCategoryId, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .delete()
        .eq('id', subCategoryId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa danh mục con (đã có giao dịch sử dụng)');
    return true;
}

// ============================================================================
// CRUD: Transactions & Transaction Items
// ============================================================================

export async function getTransactions(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const [txRes, itemsRes] = await Promise.all([
        client
            .from(TABLES.TRANSACTIONS)
            .select('*')
            .eq('user_id', uid)
            .order('tx_date', { ascending: false })
            .order('created_at', { ascending: false }),
        client
            .from(TABLES.TRANSACTION_ITEMS)
            .select('*')
            .eq('user_id', uid)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true }),
    ]);

    const rawTxs = assertSupabaseResult(txRes, 'Lỗi tải giao dịch') || [];
    const rawItems = (assertSupabaseResult(itemsRes, 'Lỗi tải chi tiết món') || []).map(
        mapTransactionItemFromDb
    );

    const byTx = new Map();
    for (const item of rawItems) {
        if (!byTx.has(item.transactionId)) byTx.set(item.transactionId, []);
        byTx.get(item.transactionId).push(item);
    }

    return rawTxs.map((row) => mapTransactionFromDb(row, byTx.get(row.id) || []));
}

export async function createTransaction(tx, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const [walletId, categoryId] = await Promise.all([
        resolveWalletUuid(client, uid, tx.walletId),
        resolveCategoryUuid(client, uid, tx.categoryId, tx.type),
    ]);

    const txPayload = mapTransactionToDb({ ...tx, walletId, categoryId }, uid);
    const txRes = await client.from(TABLES.TRANSACTIONS).insert(txPayload).select('*').single();
    const createdTx = assertSupabaseResult(txRes, 'Không thể lưu giao dịch');

    const rawItems = Array.isArray(tx?.lineItems) ? tx.lineItems : [];
    let createdItems = [];
    if (rawItems.length > 0) {
        const itemPayloads = rawItems.map((item, idx) => {
            const mapped = mapTransactionItemToDb(item, createdTx.id, uid, idx + 1);
            if (createdTx.purpose_id) {
                if (!mapped.purpose_sub_category_id) {
                    mapped.purpose_sub_category_id = createdTx.purpose_sub_category_id || null;
                }
            } else {
                mapped.purpose_sub_category_id = null;
            }
            return mapped;
        });

        const itemRes = await client
            .from(TABLES.TRANSACTION_ITEMS)
            .insert(itemPayloads)
            .select('*');
        createdItems = (assertSupabaseResult(itemRes, 'Không thể lưu chi tiết món') || []).map(
            mapTransactionItemFromDb
        );

        const refreshedRes = await client
            .from(TABLES.TRANSACTIONS)
            .select('*')
            .eq('id', createdTx.id)
            .single();
        const refreshedTx = assertSupabaseResult(refreshedRes, 'Lỗi đồng bộ tổng tiền giao dịch');
        return mapTransactionFromDb(refreshedTx, createdItems);
    }

    return mapTransactionFromDb(createdTx, createdItems);
}

export async function updateTransaction(txId, tx, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const [walletId, categoryId] = await Promise.all([
        resolveWalletUuid(client, uid, tx.walletId),
        resolveCategoryUuid(client, uid, tx.categoryId, tx.type),
    ]);

    const hasLineItemsUpdate = Array.isArray(tx?.lineItems);
    if (hasLineItemsUpdate) {
        const clearRes = await client
            .from(TABLES.TRANSACTION_ITEMS)
            .delete()
            .eq('transaction_id', txId)
            .eq('user_id', uid);
        assertSupabaseResult(clearRes, 'Không thể làm mới chi tiết món của giao dịch');
    }

    const txPayload = mapTransactionToDb({ ...tx, id: undefined, walletId, categoryId }, uid);
    delete txPayload.user_id;

    const txRes = await client
        .from(TABLES.TRANSACTIONS)
        .update(txPayload)
        .eq('id', txId)
        .eq('user_id', uid)
        .select('*')
        .single();
    let updatedTx = assertSupabaseResult(txRes, 'Không thể cập nhật giao dịch');

    let finalItems = [];
    if (hasLineItemsUpdate && tx.lineItems.length > 0) {
        const itemPayloads = tx.lineItems.map((item, idx) => {
            const mapped = mapTransactionItemToDb(item, txId, uid, idx + 1);
            delete mapped.id;
            if (updatedTx.purpose_id) {
                if (!mapped.purpose_sub_category_id) {
                    mapped.purpose_sub_category_id = updatedTx.purpose_sub_category_id || null;
                }
            } else {
                mapped.purpose_sub_category_id = null;
            }
            return mapped;
        });

        const itemRes = await client
            .from(TABLES.TRANSACTION_ITEMS)
            .insert(itemPayloads)
            .select('*');
        finalItems = (assertSupabaseResult(itemRes, 'Không thể cập nhật chi tiết món') || []).map(
            mapTransactionItemFromDb
        );

        const refreshedRes = await client
            .from(TABLES.TRANSACTIONS)
            .select('*')
            .eq('id', txId)
            .single();
        updatedTx = assertSupabaseResult(refreshedRes, 'Lỗi đồng bộ tổng tiền giao dịch');
    } else if (!hasLineItemsUpdate) {
        const existingItemsRes = await client
            .from(TABLES.TRANSACTION_ITEMS)
            .select('*')
            .eq('transaction_id', txId)
            .eq('user_id', uid)
            .order('sort_order', { ascending: true });
        finalItems = (
            assertSupabaseResult(existingItemsRes, 'Lỗi tải chi tiết món') || []
        ).map(mapTransactionItemFromDb);
    }

    return mapTransactionFromDb(updatedTx, finalItems);
}

export async function deleteTransaction(txId, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.TRANSACTIONS)
        .delete()
        .eq('id', txId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa giao dịch');
    return true;
}

// ============================================================================
// CRUD: Cooling Vault (48h Impulse Freeze)
// ============================================================================

export async function getCoolingVaultItems(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.COOLING_VAULT)
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: false });
    return (assertSupabaseResult(res, 'Lỗi tải kho đóng băng 48 giờ') || []).map(
        mapCoolingVaultItemFromDb
    );
}

export async function createCoolingVaultItem(item = {}, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const itemName = cleanText(item?.itemName ?? item?.item_name ?? item?.name, 120);
    if (!itemName) {
        throw new Error('Vui lòng nhập tên món đồ cần đóng băng.');
    }

    const amount = toFiniteNumber(item?.amount, 0);
    if (amount <= 0) {
        throw new Error('Số tiền đóng băng phải lớn hơn 0.');
    }

    const rawCatId = item?.categoryId ?? item?.category_id;
    let resolvedCategoryId = null;
    if (typeof rawCatId === 'string' && rawCatId.trim()) {
        resolvedCategoryId = isUuid(rawCatId)
            ? rawCatId.trim()
            : await resolveCategoryUuid(client, uid, rawCatId.trim(), 'expense');
    }

    const payload = mapCoolingVaultItemToDb(
        {
            ...item,
            itemName,
            amount,
            categoryId: resolvedCategoryId,
            status: COOLING_STATUSES.FROZEN,
        },
        uid
    );
    delete payload.id;

    const res = await client.from(TABLES.COOLING_VAULT).insert(payload).select('*').single();
    return mapCoolingVaultItemFromDb(assertSupabaseResult(res, 'Không thể thêm vào kho đóng băng 48 giờ'));
}

export async function updateCoolingVaultItem(itemId, updates = {}, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = {};

    const rawName = updates?.itemName ?? updates?.item_name ?? updates?.name;
    if (rawName !== undefined) {
        const cleanedName = cleanText(rawName, 120);
        if (!cleanedName) {
            throw new Error('Tên món đồ không được để trống.');
        }
        payload.item_name = cleanedName;
    }

    if (updates?.amount !== undefined) {
        const numericAmount = toFiniteNumber(updates.amount, 0);
        if (numericAmount <= 0) {
            throw new Error('Số tiền đóng băng phải lớn hơn 0.');
        }
        payload.amount = numericAmount;
    }

    const rawCatId = updates?.categoryId ?? updates?.category_id;
    if (rawCatId !== undefined) {
        if (typeof rawCatId === 'string' && rawCatId.trim()) {
            payload.category_id = isUuid(rawCatId)
                ? rawCatId.trim()
                : await resolveCategoryUuid(client, uid, rawCatId.trim(), 'expense');
        } else {
            payload.category_id = null;
        }
    }

    const rawNote = updates?.note ?? updates?.reason;
    if (rawNote !== undefined) {
        payload.note = cleanText(rawNote, 500);
    }

    if (updates?.status !== undefined) {
        if (!Object.values(COOLING_STATUSES).includes(updates.status)) {
            throw new Error('Trạng thái kho đóng băng không hợp lệ.');
        }
        payload.status = updates.status;
    }

    const rawUnlockAt = updates?.unlockAt ?? updates?.unlock_at;
    if (rawUnlockAt !== undefined) {
        const normalizedUnlock = normalizeIsoTimestamp(rawUnlockAt, '');
        if (!normalizedUnlock) {
            throw new Error('Thời điểm mở khóa không hợp lệ.');
        }
        payload.unlock_at = normalizedUnlock;
    }

    if (Object.keys(payload).length === 0) {
        throw new Error('Không có thông tin thay đổi để cập nhật.');
    }

    const res = await client
        .from(TABLES.COOLING_VAULT)
        .update(payload)
        .eq('id', itemId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapCoolingVaultItemFromDb(assertSupabaseResult(res, 'Không thể cập nhật mục trong kho đóng băng'));
}

export async function updateCoolingVaultStatus(itemId, status, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    if (!Object.values(COOLING_STATUSES).includes(status)) {
        throw new Error('Trạng thái kho đóng băng không hợp lệ.');
    }

    const res = await client
        .from(TABLES.COOLING_VAULT)
        .update({ status })
        .eq('id', itemId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapCoolingVaultItemFromDb(
        assertSupabaseResult(res, 'Không thể cập nhật trạng thái kho đóng băng')
    );
}

export async function deleteCoolingVaultItem(itemId, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.COOLING_VAULT)
        .delete()
        .eq('id', itemId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa mục khỏi kho đóng băng');
    return true;
}

// ============================================================================
// CRUD: Personal Reviews (Sổ Tay Đánh Giá)
// ============================================================================

export async function getPersonalReviews(userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.PERSONAL_REVIEWS)
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: false });
    return (assertSupabaseResult(res, 'Lỗi tải danh sách đánh giá') || []).map(
        mapPersonalReviewFromDb
    );
}

export async function createPersonalReview(review = {}, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    const itemName = cleanText(review?.itemName ?? review?.item_name ?? review?.name, 160);
    if (!itemName) {
        throw new Error('Vui lòng nhập tên món ăn, sản phẩm hoặc địa điểm.');
    }

    const payload = mapPersonalReviewToDb({ ...review, itemName }, uid);
    delete payload.id;

    const res = await client
        .from(TABLES.PERSONAL_REVIEWS)
        .insert(payload)
        .select('*')
        .single();
    return mapPersonalReviewFromDb(assertSupabaseResult(res, 'Không thể lưu đánh giá mới'));
}

export async function updatePersonalReview(reviewId, updates = {}, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const payload = {};

    const rawName = updates?.itemName ?? updates?.item_name ?? updates?.name;
    if (rawName !== undefined) {
        const cleaned = cleanText(rawName, 160);
        if (!cleaned) {
            throw new Error('Tên mục đánh giá không được để trống.');
        }
        payload.item_name = cleaned;
    }

    if (updates?.domain !== undefined) {
        if (!Object.values(REVIEW_DOMAINS).includes(updates.domain)) {
            throw new Error('Phân loại đánh giá không hợp lệ.');
        }
        payload.domain = updates.domain;
    }

    if (updates?.verdict !== undefined) {
        if (!Object.values(REVIEW_VERDICTS).includes(updates.verdict)) {
            throw new Error('Quyết định đánh giá không hợp lệ.');
        }
        payload.verdict = updates.verdict;
    }

    if (updates?.price !== undefined) {
        payload.price = Math.max(0, toFiniteNumber(updates.price, 0));
    }

    const rawVendor = updates?.vendorOrLocation ?? updates?.vendor_or_location ?? updates?.vendor;
    if (rawVendor !== undefined) {
        payload.vendor_or_location = cleanText(rawVendor, 200);
    }

    const rawNote = updates?.prosConsNote ?? updates?.pros_cons_note ?? updates?.note;
    if (rawNote !== undefined) {
        payload.pros_cons_note = cleanText(rawNote, 1000);
    }

    const rawUses = updates?.usesCount ?? updates?.uses_count ?? updates?.uses;
    if (rawUses !== undefined) {
        payload.uses_count = Math.max(1, Math.trunc(toFiniteNumber(rawUses, 1)));
    }

    if (Object.keys(payload).length === 0) {
        throw new Error('Không có thông tin thay đổi để cập nhật.');
    }

    const res = await client
        .from(TABLES.PERSONAL_REVIEWS)
        .update(payload)
        .eq('id', reviewId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapPersonalReviewFromDb(assertSupabaseResult(res, 'Không thể cập nhật đánh giá'));
}

export async function incrementPersonalReviewUses(reviewId, nextUsesCount = null, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);

    let targetUses;
    const explicitUses = Number(nextUsesCount);
    if (Number.isFinite(explicitUses) && explicitUses >= 1) {
        targetUses = Math.trunc(explicitUses);
    } else {
        const currentRes = await client
            .from(TABLES.PERSONAL_REVIEWS)
            .select('uses_count')
            .eq('id', reviewId)
            .eq('user_id', uid)
            .single();
        const currentRow = assertSupabaseResult(currentRes, 'Không tìm thấy mục đánh giá');
        const currentUses = Math.max(1, Math.trunc(toFiniteNumber(currentRow?.uses_count, 1)));
        targetUses = currentUses + 1;
    }

    const res = await client
        .from(TABLES.PERSONAL_REVIEWS)
        .update({ uses_count: targetUses })
        .eq('id', reviewId)
        .eq('user_id', uid)
        .select('*')
        .single();
    return mapPersonalReviewFromDb(assertSupabaseResult(res, 'Không thể tăng số lần sử dụng'));
}

export async function deletePersonalReview(reviewId, userId = null) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const res = await client
        .from(TABLES.PERSONAL_REVIEWS)
        .delete()
        .eq('id', reviewId)
        .eq('user_id', uid);
    assertSupabaseResult(res, 'Không thể xóa mục đánh giá');
    return true;
}

// ============================================================================
// Legacy LocalStorage Detection & One-Click Migration to Supabase
// ============================================================================

function collectLegacyLocalSnapshots(storage = getDefaultStorage()) {
    if (!storage || typeof storage.getItem !== 'function') {
        return { authMeta: null, preferences: null, states: [] };
    }

    const authMeta = readJson(STORAGE_KEYS.AUTH_META, null, storage);
    const preferences = readJson(STORAGE_KEYS.PREFERENCES, null, storage);
    const states = [];
    const seenKeys = new Set();

    if (authMeta && typeof authMeta.userHash === 'string' && authMeta.userHash.trim()) {
        const scopedKey = `${LEGACY_STATE_PREFIX}${authMeta.userHash.trim()}`;
        const scopedState = readJson(scopedKey, null, storage);
        if (scopedState && typeof scopedState === 'object') {
            states.push({ key: scopedKey, data: scopedState });
            seenKeys.add(scopedKey);
        }
    }

    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
        for (let i = 0; i < storage.length; i += 1) {
            const key = storage.key(i);
            if (!key || !key.startsWith(LEGACY_STATE_PREFIX) || seenKeys.has(key)) continue;
            const parsed = readJson(key, null, storage);
            if (parsed && typeof parsed === 'object') {
                states.push({ key, data: parsed });
                seenKeys.add(key);
            }
        }
    }

    return { authMeta, preferences, states };
}

function hasSubstantiveStateData(stateObj) {
    if (!stateObj || typeof stateObj !== 'object') return false;
    const hasTxs = Array.isArray(stateObj.transactions) && stateObj.transactions.length > 0;
    const hasBudgets = Array.isArray(stateObj.budgets) && stateObj.budgets.length > 0;
    const hasGoals = Array.isArray(stateObj.goals) && stateObj.goals.length > 0;
    const defaultPurposeIds = new Set(DEFAULT_PURPOSES.map((p) => p.id));
    const hasCustomPurposes =
        Array.isArray(stateObj.purposes) &&
        stateObj.purposes.some((p) => p && (!defaultPurposeIds.has(p.id) || p.status !== 'active'));
    const hasCustomWallets =
        Array.isArray(stateObj.wallets) &&
        stateObj.wallets.some((w) => w && toFiniteNumber(w.initialBalance, 0) !== 0);

    return hasTxs || hasBudgets || hasGoals || hasCustomPurposes || hasCustomWallets;
}

/**
 * Kiểm tra xem trình duyệt có dữ liệu LocalStorage cũ cần đẩy lên Supabase hay không.
 * @param {Storage | null} [storage=getDefaultStorage()]
 * @returns {boolean}
 */
export function hasLegacyLocalData(storage = getDefaultStorage()) {
    if (!storage || typeof storage.getItem !== 'function') {
        return false;
    }

    if (readJson(STORAGE_KEYS.MIGRATED_AT, null, storage)) {
        return false;
    }

    const { states } = collectLegacyLocalSnapshots(storage);
    if (states.some((entry) => hasSubstantiveStateData(entry.data))) {
        return true;
    }

    const rawVault = readJson(STORAGE_KEYS.VAULT, null, storage);
    return Boolean(rawVault && typeof rawVault === 'object');
}

/**
 * Đẩy toàn bộ dữ liệu cũ từ `localStorage` lên 9 bảng Supabase theo đúng thứ tự khóa ngoại:
 * `user_profiles` -> `wallets` & `categories` -> `purposes` -> `purpose_sub_categories` ->
 * `transactions` -> `transaction_items` -> `budgets` & `saving_goals`.
 *
 * @param {string | null} [userId=null]
 * @param {{ storage?: Storage | null, clearLegacyAfterSuccess?: boolean, force?: boolean }} [options={}]
 * @returns {Promise<{ ok: boolean, skipped?: boolean, message: string, counts: Record<string, number> }>}
 */
export async function migrateLocalDataToSupabase(userId = null, options = {}) {
    const client = requireSupabase();
    const uid = await resolveUserId(userId);
    const storage = options.storage ?? getDefaultStorage();
    const clearLegacyAfterSuccess = Boolean(options.clearLegacyAfterSuccess);

    const counts = {
        profiles: 0,
        wallets: 0,
        categories: 0,
        purposes: 0,
        purposeSubCategories: 0,
        transactions: 0,
        transactionItems: 0,
        budgets: 0,
        savingGoals: 0,
    };

    const { authMeta, preferences, states } = collectLegacyLocalSnapshots(storage);
    const mergedSource = states[0]?.data || null;

    if (!mergedSource) {
        return {
            ok: true,
            skipped: true,
            message: 'Không tìm thấy dữ liệu LocalStorage cũ để đồng bộ.',
            counts,
        };
    }

    // 1. user_profiles
    const profilePayload = mapUserProfileToDb(
        {
            id: uid,
            fullName: authMeta?.username || preferences?.displayName || preferences?.fullName || '',
            themeMode: preferences?.theme || 'light',
            currencyCode: preferences?.currency || 'VND',
            hideBalances: Boolean(
                mergedSource?.preferences?.isBalanceHidden ??
                    mergedSource?.isBalanceHidden ??
                    preferences?.hideBalances
            ),
        },
        uid
    );
    const profRes = await client
        .from(TABLES.USER_PROFILES)
        .upsert(profilePayload, { onConflict: 'id' });
    assertSupabaseResult(profRes, 'Lỗi đồng bộ user_profiles');
    counts.profiles = 1;

    // 2. wallets & categories (tận dụng các bản ghi mặc định đã auto-seed theo code hoặc tên)
    const [existingWalletsRes, existingCategoriesRes] = await Promise.all([
        client.from(TABLES.WALLETS).select('*').eq('user_id', uid),
        client.from(TABLES.CATEGORIES).select('*').eq('user_id', uid),
    ]);
    const dbWallets = assertSupabaseResult(existingWalletsRes, 'Lỗi đọc wallets') || [];
    const dbCategories = assertSupabaseResult(existingCategoriesRes, 'Lỗi đọc categories') || [];

    const walletIdMap = new Map();
    const findDbWallet = (legacyW) =>
        dbWallets.find(
            (dw) =>
                (legacyW.id && (dw.id === legacyW.id || dw.code === legacyW.id)) ||
                (legacyW.name && dw.name.trim().toLowerCase() === String(legacyW.name).trim().toLowerCase())
        );

    const legacyWallets =
        Array.isArray(mergedSource.wallets) && mergedSource.wallets.length > 0
            ? mergedSource.wallets
            : DEFAULT_WALLETS;

    for (let i = 0; i < legacyWallets.length; i += 1) {
        const lw = legacyWallets[i];
        if (!lw || typeof lw !== 'object') continue;
        const matched = findDbWallet(lw);
        if (matched) {
            walletIdMap.set(lw.id, matched.id);
            const initBal = toFiniteNumber(lw.initialBalance, 0);
            if (initBal !== toFiniteNumber(matched.initial_balance, 0)) {
                await client
                    .from(TABLES.WALLETS)
                    .update({ initial_balance: initBal })
                    .eq('id', matched.id)
                    .eq('user_id', uid);
                counts.wallets += 1;
            }
        } else {
            const payload = mapWalletToDb({ ...lw, sortOrder: i + 1 }, uid);
            const ins = await client.from(TABLES.WALLETS).insert(payload).select('*').single();
            const created = assertSupabaseResult(ins, 'Lỗi đồng bộ ví');
            walletIdMap.set(lw.id, created.id);
            dbWallets.push(created);
            counts.wallets += 1;
        }
    }

    const categoryIdMap = new Map();
    const categoryTypeMap = new Map();
    for (const dc of dbCategories) {
        categoryTypeMap.set(dc.id, dc.type);
    }

    const findDbCategory = (legacyC) =>
        dbCategories.find(
            (dc) =>
                (legacyC.id && (dc.id === legacyC.id || dc.code === legacyC.id)) ||
                (legacyC.name &&
                    dc.type === (legacyC.type === 'income' ? 'income' : 'expense') &&
                    dc.name.trim().toLowerCase() === String(legacyC.name).trim().toLowerCase())
        );

    const legacyCategories =
        Array.isArray(mergedSource.categories) && mergedSource.categories.length > 0
            ? mergedSource.categories
            : DEFAULT_CATEGORIES;

    for (let i = 0; i < legacyCategories.length; i += 1) {
        const lc = legacyCategories[i];
        if (!lc || typeof lc !== 'object') continue;
        const matched = findDbCategory(lc);
        if (matched) {
            categoryIdMap.set(lc.id, matched.id);
            categoryTypeMap.set(matched.id, matched.type);
        } else {
            const payload = mapCategoryToDb({ ...lc, sortOrder: i + 1 }, uid);
            const ins = await client.from(TABLES.CATEGORIES).insert(payload).select('*').single();
            const created = assertSupabaseResult(ins, 'Lỗi đồng bộ danh mục');
            categoryIdMap.set(lc.id, created.id);
            categoryTypeMap.set(created.id, created.type);
            dbCategories.push(created);
            counts.categories += 1;
        }
    }

    // 3. purposes & 4. purpose_sub_categories
    const existingPurposesRes = await client.from(TABLES.PURPOSES).select('*').eq('user_id', uid);
    const dbPurposes = assertSupabaseResult(existingPurposesRes, 'Lỗi đọc purposes') || [];
    const existingSubRes = await client
        .from(TABLES.PURPOSE_SUB_CATEGORIES)
        .select('*')
        .eq('user_id', uid);
    const dbSubs = assertSupabaseResult(existingSubRes, 'Lỗi đọc purpose_sub_categories') || [];

    const purposeIdMap = new Map();
    const subCategoryIdMap = new Map();
    const subCategoryPurposeMap = new Map();

    const legacyPurposes = Array.isArray(mergedSource.purposes) ? mergedSource.purposes : [];
    for (const lp of legacyPurposes) {
        if (!lp || typeof lp !== 'object' || !lp.name) continue;
        const normName = String(lp.name).trim().toLowerCase();
        let targetPurpose = dbPurposes.find(
            (dp) =>
                (isUuid(lp.id) && dp.id === lp.id) ||
                (dp.status !== 'archived' && dp.name.trim().toLowerCase() === normName)
        );

        if (!targetPurpose) {
            const payload = mapPurposeToDb(lp, uid);
            const ins = await client.from(TABLES.PURPOSES).insert(payload).select('*').single();
            targetPurpose = assertSupabaseResult(ins, 'Lỗi đồng bộ mục đích riêng');
            dbPurposes.push(targetPurpose);
            counts.purposes += 1;
        }
        purposeIdMap.set(lp.id, targetPurpose.id);

        const legacySubs = Array.isArray(lp.subCategories) ? lp.subCategories : [];
        for (let idx = 0; idx < legacySubs.length; idx += 1) {
            const lsc = legacySubs[idx];
            if (!lsc || typeof lsc !== 'object' || !lsc.name) continue;
            const normSubName = String(lsc.name).trim().toLowerCase();
            let targetSub = dbSubs.find(
                (ds) =>
                    ds.purpose_id === targetPurpose.id &&
                    ((isUuid(lsc.id) && ds.id === lsc.id) ||
                        ds.name.trim().toLowerCase() === normSubName)
            );
            if (!targetSub) {
                const subPayload = mapPurposeSubCategoryToDb(lsc, targetPurpose.id, uid, idx + 1);
                const insSub = await client
                    .from(TABLES.PURPOSE_SUB_CATEGORIES)
                    .insert(subPayload)
                    .select('*')
                    .single();
                targetSub = assertSupabaseResult(insSub, 'Lỗi đồng bộ danh mục con');
                dbSubs.push(targetSub);
                counts.purposeSubCategories += 1;
            }
            subCategoryIdMap.set(lsc.id, targetSub.id);
            subCategoryPurposeMap.set(targetSub.id, targetPurpose.id);
        }
    }

    const defaultWalletId = dbWallets.find((w) => w.is_default)?.id || dbWallets[0]?.id;
    const defaultExpenseCatId =
        dbCategories.find((c) => c.code === 'other_expense')?.id ||
        dbCategories.find((c) => c.type === 'expense')?.id;
    const defaultIncomeCatId =
        dbCategories.find((c) => c.code === 'other_income')?.id ||
        dbCategories.find((c) => c.type === 'income')?.id;

    // 5. transactions & 6. transaction_items
    const legacyTxs = Array.isArray(mergedSource.transactions) ? mergedSource.transactions : [];
    for (const ltx of legacyTxs) {
        if (!ltx || typeof ltx !== 'object') continue;
        const amount = toFiniteNumber(ltx.amount, 0);
        if (amount <= 0) continue;

        const txType = ltx.type === 'income' ? 'income' : 'expense';
        const resolvedWalletId = walletIdMap.get(ltx.walletId) || defaultWalletId;
        let resolvedCategoryId = categoryIdMap.get(ltx.categoryId);
        if (!resolvedCategoryId || categoryTypeMap.get(resolvedCategoryId) !== txType) {
            resolvedCategoryId = txType === 'income' ? defaultIncomeCatId : defaultExpenseCatId;
        }
        if (!resolvedWalletId || !resolvedCategoryId) continue;

        const resolvedPurposeId = ltx.purposeId ? purposeIdMap.get(ltx.purposeId) || null : null;
        let resolvedSubCatId =
            resolvedPurposeId && ltx.subCategoryId
                ? subCategoryIdMap.get(ltx.subCategoryId) || null
                : null;
        if (
            resolvedSubCatId &&
            subCategoryPurposeMap.get(resolvedSubCatId) !== resolvedPurposeId
        ) {
            resolvedSubCatId = null;
        }

        const txUuid = isUuid(ltx.id) ? ltx.id : generateUuid();
        const txPayload = mapTransactionToDb(
            {
                ...ltx,
                id: txUuid,
                walletId: resolvedWalletId,
                categoryId: resolvedCategoryId,
                purposeId: resolvedPurposeId,
                subCategoryId: resolvedSubCatId,
                type: txType,
                amount,
            },
            uid
        );
        txPayload.id = txUuid;

        const txRes = await client
            .from(TABLES.TRANSACTIONS)
            .upsert(txPayload, { onConflict: 'id' })
            .select('*')
            .single();
        const savedTx = assertSupabaseResult(txRes, 'Lỗi đồng bộ giao dịch');
        counts.transactions += 1;

        const rawItems = Array.isArray(ltx.lineItems) ? ltx.lineItems : [];
        if (rawItems.length > 0 && savedTx.purpose_id) {
            await client
                .from(TABLES.TRANSACTION_ITEMS)
                .delete()
                .eq('transaction_id', savedTx.id)
                .eq('user_id', uid);

            const itemPayloads = rawItems
                .filter((item) => item && typeof item === 'object' && cleanText(item.itemName))
                .map((item, idx) => {
                    let mappedSubId = item.subCategoryId
                        ? subCategoryIdMap.get(item.subCategoryId) || null
                        : null;
                    if (
                        mappedSubId &&
                        subCategoryPurposeMap.get(mappedSubId) !== savedTx.purpose_id
                    ) {
                        mappedSubId = savedTx.purpose_sub_category_id || null;
                    }
                    const mapped = mapTransactionItemToDb(
                        { ...item, id: isUuid(item.id) ? item.id : undefined, subCategoryId: mappedSubId },
                        savedTx.id,
                        uid,
                        idx + 1
                    );
                    delete mapped.id;
                    return mapped;
                });

            if (itemPayloads.length > 0) {
                const itemsRes = await client
                    .from(TABLES.TRANSACTION_ITEMS)
                    .insert(itemPayloads);
                assertSupabaseResult(itemsRes, 'Lỗi đồng bộ chi tiết món');
                counts.transactionItems += itemPayloads.length;
            }
        }
    }

    // 7. budgets & saving_goals
    const legacyBudgets = Array.isArray(mergedSource.budgets) ? mergedSource.budgets : [];
    const budgetPayloads = [];
    for (const lb of legacyBudgets) {
        if (!lb || typeof lb !== 'object') continue;
        const resolvedCatId = categoryIdMap.get(lb.categoryId);
        const monthKey = normalizeMonthKey(lb.monthKey);
        const limitAmount = toFiniteNumber(lb.limitAmount ?? lb.limit ?? lb.amount, 0);
        if (!resolvedCatId || !monthKey || limitAmount <= 0) continue;
        const payload = mapBudgetToDb({ categoryId: resolvedCatId, monthKey, limitAmount }, uid);
        delete payload.id;
        budgetPayloads.push(payload);
    }
    if (budgetPayloads.length > 0) {
        const bRes = await client
            .from(TABLES.BUDGETS)
            .upsert(budgetPayloads, { onConflict: 'user_id,category_id,month_key' });
        assertSupabaseResult(bRes, 'Lỗi đồng bộ ngân sách');
        counts.budgets = budgetPayloads.length;
    }

    const legacyGoals = Array.isArray(mergedSource.goals)
        ? mergedSource.goals
        : Array.isArray(mergedSource.savingGoals)
          ? mergedSource.savingGoals
          : [];
    const existingGoalsRes = await client.from(TABLES.SAVING_GOALS).select('*').eq('user_id', uid);
    const dbGoals = assertSupabaseResult(existingGoalsRes, 'Lỗi đọc mục tiêu tiết kiệm') || [];

    for (const lg of legacyGoals) {
        if (!lg || typeof lg !== 'object') continue;
        const title = cleanText(lg.title ?? lg.name, 120);
        const targetAmount = toFiniteNumber(lg.targetAmount, 0);
        if (!title || targetAmount <= 0) continue;

        const existingGoal = dbGoals.find(
            (dg) =>
                (isUuid(lg.id) && dg.id === lg.id) ||
                dg.title.trim().toLowerCase() === title.toLowerCase()
        );
        const payload = mapSavingGoalToDb(
            {
                ...lg,
                id: existingGoal ? existingGoal.id : isUuid(lg.id) ? lg.id : undefined,
                title,
                targetAmount,
            },
            uid
        );

        if (existingGoal) {
            delete payload.user_id;
            const upd = await client
                .from(TABLES.SAVING_GOALS)
                .update(payload)
                .eq('id', existingGoal.id)
                .eq('user_id', uid);
            assertSupabaseResult(upd, 'Lỗi cập nhật mục tiêu tiết kiệm');
        } else {
            const ins = await client.from(TABLES.SAVING_GOALS).insert(payload);
            assertSupabaseResult(ins, 'Lỗi thêm mục tiêu tiết kiệm');
        }
        counts.savingGoals += 1;
    }

    writeJson(STORAGE_KEYS.MIGRATED_AT, { userId: uid, migratedAt: new Date().toISOString() }, storage);

    if (clearLegacyAfterSuccess && storage) {
        for (const entry of states) {
            removeKey(entry.key, storage);
        }
        removeKey(STORAGE_KEYS.VAULT, storage);
        removeKey(STORAGE_KEYS.AUTH_META, storage);
        removeKey(STORAGE_KEYS.SESSION, storage);
    }

    return {
        ok: true,
        skipped: false,
        message: 'Đã đồng bộ dữ liệu cũ lên Supabase thành công.',
        counts,
    };
}

// ============================================================================
// LocalStorage Utilities & Legacy Compatibility Shims
// ============================================================================

export function isStorageAvailable(storage = getDefaultStorage()) {
    if (
        !storage ||
        typeof storage.getItem !== 'function' ||
        typeof storage.setItem !== 'function' ||
        typeof storage.removeItem !== 'function'
    ) {
        return false;
    }
    const probeKey = '__finflow_storage_probe__';
    try {
        storage.setItem(probeKey, '1');
        const readBack = storage.getItem(probeKey);
        storage.removeItem(probeKey);
        return readBack === '1';
    } catch {
        return false;
    }
}

export function readJson(key, fallback = null, storage = getDefaultStorage()) {
    if (!storage || typeof storage.getItem !== 'function' || typeof key !== 'string' || !key) {
        return fallback;
    }
    try {
        const raw = storage.getItem(key);
        if (raw === null || raw === undefined || raw === '') return fallback;
        return JSON.parse(raw);
    } catch {
        return fallback;
    }
}

export function writeJson(key, value, storage = getDefaultStorage()) {
    if (!storage || typeof storage.setItem !== 'function' || typeof key !== 'string' || !key) {
        return { ok: false, code: 'STORAGE_UNAVAILABLE' };
    }
    try {
        const serialized = JSON.stringify(value);
        storage.setItem(key, serialized);
        return { ok: true };
    } catch (error) {
        return { ok: false, code: 'WRITE_ERROR', error };
    }
}

export function removeKey(key, storage = getDefaultStorage()) {
    if (!storage || typeof storage.removeItem !== 'function' || typeof key !== 'string' || !key) {
        return false;
    }
    try {
        storage.removeItem(key);
        return true;
    } catch {
        return false;
    }
}

export function hasExistingAccount(storage = getDefaultStorage()) {
    const meta = readJson(STORAGE_KEYS.AUTH_META, null, storage);
    return Boolean(meta && typeof meta === 'object' && (meta.username || meta.pinVerifier));
}

export function getAuthMeta(storage = getDefaultStorage()) {
    const meta = readJson(STORAGE_KEYS.AUTH_META, null, storage);
    return meta && typeof meta === 'object' ? meta : null;
}

export function saveAuthMeta(meta, storage = getDefaultStorage()) {
    if (!meta || typeof meta !== 'object') {
        return { ok: false, code: 'INVALID_AUTH_META' };
    }
    return writeJson(STORAGE_KEYS.AUTH_META, meta, storage);
}

export function createSession(userHash, storage = getDefaultStorage()) {
    const now = Date.now();
    const session = {
        isAuthenticated: true,
        userHash: String(userHash || ''),
        startedAt: now,
        lastActivity: now,
        lastActivityAt: now,
        expiresAt: now + SESSION_IDLE_MS,
    };
    writeJson(STORAGE_KEYS.SESSION, session, storage);
    return session;
}

export function getValidSession(storage = getDefaultStorage()) {
    const session = readJson(STORAGE_KEYS.SESSION, null, storage);
    if (!session || session.isAuthenticated === false) return null;
    const now = Date.now();
    const lastTs = session.lastActivity ?? session.lastActivityAt ?? null;
    if (typeof lastTs !== 'number' || now - lastTs >= SESSION_IDLE_MS) return null;
    if (typeof session.expiresAt === 'number' && now >= session.expiresAt) return null;
    return session;
}

export function touchSessionActivity(storage = getDefaultStorage()) {
    const session = getValidSession(storage);
    if (!session) return null;
    const now = Date.now();
    const updated = {
        ...session,
        lastActivity: now,
        lastActivityAt: now,
        expiresAt: now + SESSION_IDLE_MS,
    };
    writeJson(STORAGE_KEYS.SESSION, updated, storage);
    return updated;
}

export function clearSession(storage = getDefaultStorage()) {
    return removeKey(STORAGE_KEYS.SESSION, storage);
}

export function getAppState(userHash, storage = getDefaultStorage()) {
    const scope = typeof userHash === 'string' && userHash.trim() ? userHash.trim() : 'default';
    const stored = readJson(`${LEGACY_STATE_PREFIX}${scope}`, null, storage);
    return stored && typeof stored === 'object' ? stored : null;
}

export function saveAppState(userHash, state, storage = getDefaultStorage()) {
    const scope = typeof userHash === 'string' && userHash.trim() ? userHash.trim() : 'default';
    return writeJson(`${LEGACY_STATE_PREFIX}${scope}`, state, storage);
}
