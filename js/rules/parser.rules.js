/**
 * FinFlow V2 — One-Line Natural Language Quick Transaction Parser (BR-NLP-*).
 * Pure ES6+ module: zero DOM dependencies, zero external AI API calls, deterministic outputs.
 */

import {
    FORMAT_DEFAULTS,
    formatCurrency,
    formatDate,
    formatMonthKey,
    sanitizeText,
} from './format.rules.js';
import {
    TRANSACTION_TYPES,
    DEFAULT_WALLETS,
    DEFAULT_CATEGORIES,
} from './finance.rules.js';

/**
 * Dictionary mapping FinFlow category codes to accent-free Vietnamese keywords (BR-NLP-05).
 */
export const KEYWORD_CATEGORY_MAP = Object.freeze({
    food: Object.freeze([
        'cf', 'ca phe', 'coffee', 'com', 'pho', 'bun', 'hu tieu', 'banh mi', 'an', 'an sang',
        'an trua', 'an toi', 'tra sua', 'uc ga', 'rau', 'thit', 'ca', 'trung', 'sua',
        'sieu thi', 'cho', 'nhau', 'nuoc', 'do an', 'trai cay', 'gao', 'mi tom',
    ]),
    transport: Object.freeze([
        'xang', 'do xang', 'grab', 'be', 'xanh sm', 'taxi', 'xe', 'gui xe', 've xe',
        'bus', 'xe buyt', 'metro', 'sua xe', 'rua xe', 've may bay', 'tau',
    ]),
    housing: Object.freeze([
        'tien nha', 'thue nha', 'dien', 'nuoc', 'tien dien', 'tien nuoc', 'internet',
        'wifi', 'mang', 'dien thoai', 'hoa don', 'gas', 'phi quan ly', 'rac',
    ]),
    shopping: Object.freeze([
        'ao', 'quan', 'giay', 'dep', 'mua sam', 'shopee', 'lazada', 'tiki', 'tiktok shop',
        'my pham', 'do dung', 'phu kien', 'tui', 'dong ho', 'do gia dung',
    ]),
    health: Object.freeze([
        'thuoc', 'kham', 'benh vien', 'nha khoa', 'gym', 'pt', 'whey', 'vitamin',
        'suc khoe', 'y te', 'bao hiem', 'thuc pham bo sung', 'tap',
    ]),
    entertainment: Object.freeze([
        'phim', 've phim', 'chieu phim', 'netflix', 'spotify', 'game', 'du lich',
        'karaoke', 'ca nhac', 'giai tri', 'bar', 'pub', 'bida', 'bowling',
    ]),
    education: Object.freeze([
        'sach', 'khoa hoc', 'hoc phi', 'udemy', 'coursera', 'tai lieu', 'thi',
        'chung chi', 'ielts', 'toeic', 'hoc', 'vo', 'but', 'phan mem',
    ]),
    savings: Object.freeze([
        'tiet kiem', 'gui tiet kiem', 'tich luy', 'du phong', 'vang', 'heo dat',
    ]),
    salary: Object.freeze([
        'luong', 'salary', 'tien cong', 'tam ung', 'thanh toan luong',
    ]),
    bonus: Object.freeze([
        'thuong', 'bonus', 'kpi', 'hoa hong', 'li xi', 'thuong tet',
    ]),
    investment: Object.freeze([
        'co tuc', 'lai', 'tien lai', 'chung khoan', 'crypto', 'dau tu', 'ban co phieu',
    ]),
    side_income: Object.freeze([
        'freelance', 'job ngoai', 'lam them', 'thu nhap phu', 'ban hang', 'hoan tien', 'cashback',
    ]),
});

/**
 * Wallet alias tags mapping `-<tag>` tokens to default FinFlow wallet codes (BR-NLP-03).
 */
export const WALLET_ALIAS_MAP = Object.freeze({
    tm: 'cash',
    tienmat: 'cash',
    cash: 'cash',
    bank: 'bank',
    nh: 'bank',
    nganhang: 'bank',
    ck: 'bank',
    chuyenkhoan: 'bank',
    vcb: 'bank',
    tcb: 'bank',
    mb: 'bank',
    acb: 'bank',
    bidv: 'bank',
    vib: 'bank',
    tpb: 'bank',
    momo: 'ewallet',
    zalo: 'ewallet',
    zalopay: 'ewallet',
    vnpay: 'ewallet',
    vi: 'ewallet',
    ewallet: 'ewallet',
    vidientu: 'ewallet',
    shopeepay: 'ewallet',
    credit: 'credit',
    the: 'credit',
    thetindung: 'credit',
    card: 'credit',
    td: 'credit',
    visa: 'credit',
    mastercard: 'credit',
});

/**
 * Supplementary keyword hints for inferring Purpose Sub-Categories from item names.
 */
const SUB_CATEGORY_KEYWORD_HINTS = Object.freeze([
    Object.freeze({ subSlugHints: ['thuc-pham-sach', 'nguyen-lieu', 'thuc-pham'], itemKeywords: ['uc ga', 'rau', 'thit', 'ca', 'trung', 'yen mach', 'khoai', 'salad', 'trai cay', 'gao lut', 'dau hu'] }),
    Object.freeze({ subSlugHints: ['thuc-pham-bo-sung', 'bo-sung', 'supplement'], itemKeywords: ['whey', 'protein', 'vitamin', 'creatine', 'bcaa', 'omega', 'dau ca', 'collagen'] }),
    Object.freeze({ subSlugHints: ['dung-cu-tap', 'dung-cu', 'gear'], itemKeywords: ['ta', 'tham', 'day nhay', 'binh nuoc', 'gang tay', 'con lan', 'giay tap'] }),
    Object.freeze({ subSlugHints: ['phong-tap', 'pt', 'gym'], itemKeywords: ['gym', 'pt', 'yoga', 'pilates', 'boi', 'the tap', 'goi tap'] }),
    Object.freeze({ subSlugHints: ['hoc-phi', 'tuition'], itemKeywords: ['hoc phi', 'khoa hoc', 'udemy', 'coursera', 'lop', 'mentoring'] }),
    Object.freeze({ subSlugHints: ['tai-lieu', 'sach', 'books'], itemKeywords: ['sach', 'tai lieu', 'ebook', 'giao trinh', 'pdf'] }),
    Object.freeze({ subSlugHints: ['phan-mem', 'tools'], itemKeywords: ['phan mem', 'tool', 'app', 'chatgpt', 'copilot', 'notion', 'figma', 'license'] }),
    Object.freeze({ subSlugHints: ['le-phi-chung-chi', 'chung-chi', 'exam'], itemKeywords: ['le phi', 'chung chi', 'thi', 'ielts', 'toeic', 'aws', 'exam'] }),
]);

/**
 * Strips Vietnamese diacritics and produces an ASCII kebab-case slug.
 *
 * @rule BR-NLP-02 & BR-PRICE-01 — Vietnamese Slug Normalization:
 *       Removes Unicode combining diacritics, maps `đ`/`Đ` to `d`, lowercases, replaces
 *       non-alphanumeric runs with `-`, and trims leading/trailing hyphens.
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeVietnameseSlug(text) {
    if (typeof text !== 'string') return '';
    const trimmed = text.trim();
    if (!trimmed) return '';

    return trimmed
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Strips Vietnamese accents while preserving spaces for keyword matching.
 * @param {unknown} text
 * @returns {string}
 */
function normalizePlainVietnamese(text) {
    if (typeof text !== 'string') return '';
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Parses a single Vietnamese currency token into an integer VND amount or `null`.
 *
 * @rule BR-NLP-04 — Vietnamese Currency Token Parsing:
 *       Supports decimal separators `.` or `,` with unit suffixes `k`/`nghìn`/`ngàn` (×1,000),
 *       `tr`/`triệu`/`m`/`củ` (×1,000,000), and `tỷ`/`tỉ` (×1,000,000,000), as well as plain
 *       integers `>= 1000` (including thousands-grouped forms like `50.000` or `1.250.000`).
 *       Rejects quantities (`2kg`), tags (`-bank`), vendors (`@chợ`), and bare integers `< 1000`.
 * @param {unknown} token
 * @returns {number | null}
 */
export function parseVietnameseAmountToken(token) {
    if (typeof token === 'number') {
        if (!Number.isFinite(token) || token < 1000 || token > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
            return null;
        }
        return Math.round(token);
    }

    if (typeof token !== 'string') return null;

    const trimmed = token.trim();
    if (!trimmed || trimmed.startsWith('-') || trimmed.startsWith('@')) {
        return null;
    }

    let normalized = normalizePlainVietnamese(trimmed).replace(/\s+/g, '');
    if (!normalized) return null;

    // Strip trailing currency symbols/codes when attached to numbers or unit suffixes
    normalized = normalized.replace(/(?:₫|vnd|d)$/, '');
    if (!normalized) return null;

    const unitMatch = /^(\d+(?:[.,]\d+)?)(k|nghin|ngan|tr|trieu|m|cu|ty|ti)$/.exec(normalized);
    if (unitMatch) {
        const numericPart = Number(unitMatch[1].replace(',', '.'));
        if (!Number.isFinite(numericPart) || numericPart <= 0) return null;

        const unit = unitMatch[2];
        let multiplier = 1;
        if (unit === 'k' || unit === 'nghin' || unit === 'ngan') {
            multiplier = 1_000;
        } else if (unit === 'tr' || unit === 'trieu' || unit === 'm' || unit === 'cu') {
            multiplier = 1_000_000;
        } else if (unit === 'ty' || unit === 'ti') {
            multiplier = 1_000_000_000;
        }

        const amount = Math.round(numericPart * multiplier);
        if (!Number.isFinite(amount) || amount <= 0 || amount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
            return null;
        }
        return amount;
    }

    // Plain integer >= 1000 without unit suffix
    if (/^\d+$/.test(normalized)) {
        const amount = Number(normalized);
        if (!Number.isFinite(amount) || amount < 1000 || amount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
            return null;
        }
        return Math.round(amount);
    }

    // Thousands-grouped integer (e.g. 50.000, 50,000, 1.250.000)
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(normalized)) {
        const amount = Number(normalized.replace(/[.,]/g, ''));
        if (!Number.isFinite(amount) || amount < 1000 || amount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
            return null;
        }
        return Math.round(amount);
    }

    return null;
}

/**
 * Extracts an amount token from a whitespace-delimited phrase (scanning right-to-left).
 * @param {string} text
 * @returns {{ amount: number | null, remainingText: string }}
 */
function extractAmountFromPhrase(text) {
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
        const cleanedToken = tokens[i].replace(/^[([{]+|[)\]}.,;!?]+$/g, '');
        const parsed = parseVietnameseAmountToken(cleanedToken);
        if (parsed !== null) {
            const remainingTokens = tokens.slice(0, i).concat(tokens.slice(i + 1));
            return {
                amount: parsed,
                remainingText: remainingTokens.join(' ').trim(),
            };
        }
    }
    return { amount: null, remainingText: text.trim() };
}

/**
 * Resolves a wallet from `wallets` using a `-tag` alias or falls back to the default wallet.
 * @param {string | null} walletTag
 * @param {Array<object>} wallets
 * @returns {{ walletId: string, walletName: string }}
 */
function resolveWallet(walletTag, wallets) {
    const rawList = Array.isArray(wallets) && wallets.length > 0 ? wallets : DEFAULT_WALLETS;
    const activeWallets = rawList.filter((w) => w && !w.isArchived);
    const pool = activeWallets.length > 0 ? activeWallets : rawList;

    if (walletTag) {
        const tagSlug = normalizeVietnameseSlug(walletTag);
        const tagCompact = tagSlug.replace(/-/g, '');
        const mappedCode = WALLET_ALIAS_MAP[tagCompact] || WALLET_ALIAS_MAP[tagSlug] || null;

        let matched = null;
        if (mappedCode) {
            matched = pool.find(
                (w) =>
                    w &&
                    ((typeof w.code === 'string' && w.code.toLowerCase() === mappedCode) ||
                        (typeof w.id === 'string' && w.id.toLowerCase() === mappedCode))
            );
        }

        if (!matched) {
            matched = pool.find((w) => {
                if (!w) return false;
                const wNameSlug = normalizeVietnameseSlug(w.name || '');
                const wNameCompact = wNameSlug.replace(/-/g, '');
                const wCode = normalizeVietnameseSlug(w.code || '');
                const wId = normalizeVietnameseSlug(w.id || '');
                return (
                    wCode === tagSlug ||
                    wId === tagSlug ||
                    wNameSlug === tagSlug ||
                    wNameCompact === tagCompact ||
                    (tagCompact.length >= 2 && (wNameCompact.includes(tagCompact) || wNameSlug.includes(tagSlug)))
                );
            });
        }

        if (matched) {
            return {
                walletId: matched.id,
                walletName: matched.name || matched.id,
            };
        }
    }

    const defaultWallet = pool.find((w) => w && w.isDefault) || pool[0];
    return {
        walletId: defaultWallet?.id || 'cash',
        walletName: defaultWallet?.name || 'Tiền mặt',
    };
}

/**
 * Fuzzily matches a `prefix:` string against active `purposes`.
 * @param {string} prefix
 * @param {Array<object>} purposes
 * @returns {object | null}
 */
function matchActivePurpose(prefix, purposes) {
    if (!Array.isArray(purposes) || purposes.length === 0) return null;

    const prefixSlug = normalizeVietnameseSlug(prefix);
    const prefixCompact = prefixSlug.replace(/-/g, '');
    if (!prefixCompact) return null;

    const activePurposes = purposes.filter(
        (p) => p && typeof p === 'object' && (!p.status || p.status === 'active')
    );

    let bestMatch = null;
    let bestScore = 0;

    for (const purpose of activePurposes) {
        const nameSlug = normalizeVietnameseSlug(purpose.name || '');
        const nameCompact = nameSlug.replace(/-/g, '');
        const idSlug = normalizeVietnameseSlug(purpose.id || '');
        const codeSlug = normalizeVietnameseSlug(purpose.code || '');

        let score = 0;
        if (prefixSlug === nameSlug || prefixCompact === nameCompact || prefixSlug === idSlug || prefixSlug === codeSlug) {
            score = 100;
        } else if (nameCompact.endsWith(prefixCompact) && prefixCompact.length >= 4) {
            score = 85;
        } else if (nameCompact.includes(prefixCompact) && prefixCompact.length >= 3) {
            score = 75;
        } else if (prefixCompact.includes(nameCompact) && nameCompact.length >= 3) {
            score = 65;
        } else {
            const nameTokens = nameSlug.split('-').filter(Boolean);
            const initials = nameTokens.map((t) => t[0]).join('');
            if (initials.length >= 2 && initials === prefixCompact) {
                score = 60;
            } else {
                const prefixTokens = prefixSlug.split('-').filter((t) => t.length >= 2);
                if (prefixTokens.length > 0 && prefixTokens.every((pt) => nameTokens.some((nt) => nt.startsWith(pt)))) {
                    score = 50;
                }
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestMatch = purpose;
        }
    }

    return bestScore > 0 ? bestMatch : null;
}

/**
 * Infers the best matching `subCategoryId` within a matched Purpose for an item name.
 * @param {string} itemName
 * @param {string} vendorOrNote
 * @param {object | null} purpose
 * @returns {string | null}
 */
function inferPurposeSubCategoryId(itemName, vendorOrNote, purpose) {
    const subCategories = Array.isArray(purpose?.subCategories) ? purpose.subCategories : [];
    if (subCategories.length === 0) return null;

    const itemPlain = normalizePlainVietnamese(`${itemName} ${vendorOrNote}`);
    const itemSlug = normalizeVietnameseSlug(`${itemName} ${vendorOrNote}`);
    const itemTokens = itemSlug.split('-').filter((t) => t.length >= 2);

    let bestId = null;
    let bestScore = 0;

    for (const sc of subCategories) {
        if (!sc || !sc.id) continue;
        const scSlug = normalizeVietnameseSlug(sc.name || '');
        const scTokens = scSlug.split('-').filter((t) => t.length >= 2);

        let score = 0;
        for (const token of itemTokens) {
            if (scTokens.includes(token)) {
                score += 15;
            } else if (scSlug.includes(token) && token.length >= 3) {
                score += 8;
            }
        }

        for (const hintGroup of SUB_CATEGORY_KEYWORD_HINTS) {
            const matchesSub = hintGroup.subSlugHints.some((h) => scSlug.includes(h));
            if (!matchesSub) continue;

            for (const kw of hintGroup.itemKeywords) {
                if (hasKeywordMatch(itemPlain, kw)) {
                    score += 20 + kw.length;
                }
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestId = sc.id;
        }
    }

    return bestId || subCategories[0].id || null;
}

/**
 * Checks whether an accent-free plain phrase contains a keyword on word boundaries.
 * @param {string} haystackPlain
 * @param {string} keywordPlain
 * @returns {boolean}
 */
function hasKeywordMatch(haystackPlain, keywordPlain) {
    if (!haystackPlain || !keywordPlain) return false;
    const escaped = keywordPlain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
    return regex.test(haystackPlain);
}

/**
 * Infers the best matching category ID from `categories` for a transaction type and description.
 * @param {string} textForClassification
 * @param {'income' | 'expense'} txType
 * @param {Array<object>} categories
 * @param {boolean} hasPurpose
 * @returns {{ categoryId: string, categoryName: string }}
 */
function inferCategory(textForClassification, txType, categories, hasPurpose) {
    const rawList = Array.isArray(categories) && categories.length > 0 ? categories : DEFAULT_CATEGORIES;
    const typedCategories = rawList.filter((c) => c && (!c.type || c.type === txType));
    const pool = typedCategories.length > 0 ? typedCategories : rawList;

    const plainText = normalizePlainVietnamese(textForClassification);
    const fallbackCode = txType === TRANSACTION_TYPES.INCOME ? 'other_income' : 'other_expense';

    const findCategoryByCodeOrId = (code) =>
        pool.find(
            (c) =>
                (typeof c.code === 'string' && c.code === code) ||
                (typeof c.id === 'string' && c.id === code)
        ) || null;

    if (plainText) {
        let bestCat = null;
        let bestScore = 0;

        for (const [code, keywords] of Object.entries(KEYWORD_CATEGORY_MAP)) {
            const matchedCat = findCategoryByCodeOrId(code);
            if (!matchedCat) continue;

            let score = 0;
            for (const kw of keywords) {
                if (hasKeywordMatch(plainText, kw)) {
                    score = Math.max(score, kw.includes(' ') ? 30 + kw.length : 15 + kw.length);
                }
            }

            if (score > bestScore) {
                bestScore = score;
                bestCat = matchedCat;
            }
        }

        // Also match directly against user-defined category names
        for (const cat of pool) {
            const catPlain = normalizePlainVietnamese(cat.name || '');
            if (catPlain && hasKeywordMatch(plainText, catPlain)) {
                const score = 35 + catPlain.length;
                if (score > bestScore) {
                    bestScore = score;
                    bestCat = cat;
                }
            }
        }

        if (bestCat) {
            return {
                categoryId: bestCat.id,
                categoryName: bestCat.name || bestCat.id,
            };
        }
    }

    const fallbackCat = findCategoryByCodeOrId(fallbackCode) || pool[0];
    return {
        categoryId: fallbackCat?.id || fallbackCode,
        categoryName:
            fallbackCat?.name ||
            (hasPurpose ? (txType === TRANSACTION_TYPES.INCOME ? 'Thu khác' : 'Chi khác') : 'Khác'),
    };
}

/**
 * Parses a single-line natural Vietnamese quick-entry string into a normalized FinFlow transaction draft.
 *
 * @rule BR-NLP-01..05 — One-Line Natural Language Quick Parser:
 *       1) Leading `+` marks `income`; otherwise `expense` (BR-NLP-01).
 *       2) `<prefix>:` fuzzily matches active `purposes` to attach `purposeId` (BR-NLP-02).
 *       3) `-<wallet>` tag maps to `walletId`, defaulting to the default/first wallet (BR-NLP-03).
 *       4) Parses Vietnamese unit amounts (`k`, `nghìn`, `tr`, `triệu`, `m`, `củ`, `tỷ`, or `>= 1000`) (BR-NLP-04).
 *       5) Splits multiple items by `,` (not inside decimals) or `+`, separates `@vendor` into
 *          `vendorOrNote`, auto-infers `purposeSubCategoryId` or `categoryId`, and sums `amount` (BR-NLP-05).
 * @param {string} rawInput
 * @param {{ wallets?: Array<object>, categories?: Array<object>, purposes?: Array<object>, referenceDate?: Date | string | number }} [context={}]
 * @returns {{ isValid: boolean, error: string | null, parsedTx: object | null, previewSummary: string }}
 */
export function parseQuickTransactionText(rawInput, context = {}) {
    if (typeof rawInput !== 'string' || rawInput.trim().length === 0) {
        return {
            isValid: false,
            error: 'Vui lòng nhập nội dung giao dịch (VD: cf sáng 35k -tm).',
            parsedTx: null,
            previewSummary: '',
        };
    }

    const {
        wallets = DEFAULT_WALLETS,
        categories = DEFAULT_CATEGORIES,
        purposes = [],
        referenceDate = new Date(),
    } = context || {};

    let workingText = rawInput.trim();

    // BR-NLP-01: Transaction type
    let type = TRANSACTION_TYPES.EXPENSE;
    if (workingText.startsWith('+')) {
        type = TRANSACTION_TYPES.INCOME;
        workingText = workingText.slice(1).trim();
    }

    if (!workingText) {
        return {
            isValid: false,
            error: 'Vui lòng nhập tên giao dịch và số tiền sau dấu +.',
            parsedTx: null,
            previewSummary: '',
        };
    }

    // BR-NLP-03: Wallet tag extraction (standalone -tag token)
    let walletTag = null;
    const walletTagRegex = /(?:^|\s)-([a-zA-ZÀ-ỹ][a-zA-Z0-9À-ỹ_]*)(?=\s|$|,|\+)/;
    const walletMatch = walletTagRegex.exec(workingText);
    if (walletMatch) {
        walletTag = walletMatch[1];
        workingText = workingText.replace(walletTagRegex, ' ').replace(/\s+/g, ' ').trim();
    }
    const { walletId, walletName } = resolveWallet(walletTag, wallets);

    // BR-NLP-02: Purpose prefix extraction (<prefix>:)
    let matchedPurpose = null;
    const colonMatch = /^([^:]+?):\s*(.*)$/.exec(workingText);
    if (colonMatch && /[a-zA-ZÀ-ỹ]/.test(colonMatch[1])) {
        const candidatePurpose = matchActivePurpose(colonMatch[1], purposes);
        if (candidatePurpose) {
            matchedPurpose = candidatePurpose;
            workingText = colonMatch[2].trim();
        }
    }

    if (!workingText) {
        return {
            isValid: false,
            error: 'Vui lòng nhập chi tiết món và số tiền sau dấu hai chấm.',
            parsedTx: null,
            previewSummary: '',
        };
    }

    // BR-NLP-05: Split multiple items on non-numeric commas or `+`
    const rawSegments = workingText
        .split(/(?:,(?!\d)|\+)/)
        .map((seg) => seg.trim())
        .filter(Boolean);

    if (rawSegments.length === 0) {
        return {
            isValid: false,
            error: 'Không tìm thấy nội dung giao dịch hợp lệ.',
            parsedTx: null,
            previewSummary: '',
        };
    }

    const parsedItems = [];
    let hasExplicitVendor = false;

    for (let i = 0; i < rawSegments.length; i += 1) {
        const seg = rawSegments[i];
        const atIndex = seg.indexOf('@');

        let beforeAt = seg;
        let afterAt = '';
        if (atIndex !== -1) {
            beforeAt = seg.slice(0, atIndex).trim();
            afterAt = seg.slice(atIndex + 1).trim();
        }

        let { amount, remainingText: cleanBeforeAt } = extractAmountFromPhrase(beforeAt);
        let cleanAfterAt = afterAt;

        // Support order variation like "ức gà @chỗ B 140k"
        if (amount === null && afterAt) {
            const afterExtracted = extractAmountFromPhrase(afterAt);
            if (afterExtracted.amount !== null) {
                amount = afterExtracted.amount;
                cleanAfterAt = afterExtracted.remainingText;
            }
        }

        if (amount === null || amount <= 0) {
            return {
                isValid: false,
                error:
                    rawSegments.length > 1
                        ? `Món #${i + 1} ("${sanitizeText(seg, 40)}") chưa có số tiền hợp lệ (VD: 35k, 1.5tr, 50000).`
                        : 'Không tìm thấy số tiền hợp lệ (VD: 35k, 1.5tr, 50000).',
                parsedTx: null,
                previewSummary: '',
            };
        }

        const itemName = sanitizeText(cleanBeforeAt, 100);
        const vendorOrNote = sanitizeText(cleanAfterAt, 100);
        if (vendorOrNote) {
            hasExplicitVendor = true;
        }

        if (!itemName && !vendorOrNote) {
            return {
                isValid: false,
                error: 'Vui lòng nhập mô tả giao dịch kèm số tiền (VD: cf sáng 35k).',
                parsedTx: null,
                previewSummary: '',
            };
        }

        const effectiveItemName = itemName || vendorOrNote;
        const subCatId = matchedPurpose
            ? inferPurposeSubCategoryId(effectiveItemName, vendorOrNote, matchedPurpose)
            : null;

        parsedItems.push({
            itemName: effectiveItemName,
            vendorOrNote,
            quantity: 1,
            unitPrice: amount,
            subtotal: amount,
            subCategoryId: subCatId,
            purposeSubCategoryId: subCatId,
        });
    }

    const totalAmount = parsedItems.reduce((sum, item) => sum + item.subtotal, 0);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0 || totalAmount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        return {
            isValid: false,
            error: 'Tổng số tiền giao dịch không hợp lệ hoặc vượt quá giới hạn.',
            parsedTx: null,
            previewSummary: '',
        };
    }

    const purposeId = matchedPurpose ? matchedPurpose.id : null;
    const primarySubCategoryId =
        purposeId && parsedItems.length > 0 ? parsedItems[0].purposeSubCategoryId : null;

    const classificationText = parsedItems.map((item) => item.itemName).join(' ');
    const { categoryId, categoryName } = inferCategory(
        classificationText,
        type,
        categories,
        Boolean(purposeId)
    );

    const todayFallback = formatDate(new Date(), 'yyyy-MM-dd', '');
    const txDate = formatDate(referenceDate || new Date(), 'yyyy-MM-dd', todayFallback);
    const monthKey = formatMonthKey(txDate, '');

    const noteParts = parsedItems.map((item) =>
        item.vendorOrNote ? `${item.itemName} (@${item.vendorOrNote})` : item.itemName
    );
    const note = sanitizeText(noteParts.join(', '), 200);

    const shouldAttachLineItems =
        Boolean(purposeId) || parsedItems.length > 1 || hasExplicitVendor;

    const parsedTx = {
        type,
        amount: Math.round(totalAmount),
        walletId,
        categoryId,
        purposeId,
        subCategoryId: primarySubCategoryId,
        purposeSubCategoryId: primarySubCategoryId,
        date: txDate,
        txDate,
        monthKey,
        note,
        lineItems: shouldAttachLineItems ? parsedItems : [],
    };

    const typeLabel = type === TRANSACTION_TYPES.INCOME ? 'Thu' : 'Chi';
    const scopeLabel = matchedPurpose ? matchedPurpose.name : categoryName;
    const amountLabel = formatCurrency(parsedTx.amount);
    const itemCountLabel =
        parsedTx.lineItems.length > 1 ? ` • ${parsedTx.lineItems.length} món` : '';
    const previewSummary = `[${typeLabel}] ${scopeLabel}${itemCountLabel} • ${amountLabel} • ${walletName}`;

    return {
        isValid: true,
        error: null,
        parsedTx,
        previewSummary,
    };
}

