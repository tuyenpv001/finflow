/**
 * FinFlow V2 — Personal Price Inflation & Best Vendor Tracker (BR-PRICE-*).
 * Pure ES6+ module: zero DOM dependencies, division-by-zero guards, immutable outputs.
 */

import {
    FORMAT_DEFAULTS,
    normalizeSafeNumber,
    formatDate,
    sanitizeText,
} from './format.rules.js';
import { TRANSACTION_TYPES, calculateSafeRatio } from './finance.rules.js';
import { normalizeVietnameseSlug } from './parser.rules.js';

export const PRICE_SURGE_THRESHOLD_PERCENT = 10;
export const PRICE_BASELINE_WINDOW_SIZE = 3;

const MEASUREMENT_SUFFIX_REGEX =
    /-\d+(?:-\d+)?(?:-(?:kg|g|gr|mg|ml|l|lit|hop|goi|cai|vi|chai|bo|tui|lon|thung|ky|lang)|(?:kg|g|gr|mg|ml|l|lit|hop|goi|cai|vi|chai|bo|tui|lon|thung|ky|lang))$/;

/**
 * Strips trailing quantity/unit suffixes from a normalized item slug (e.g. `uc-ga-2kg` -> `uc-ga`).
 * @param {string} slug
 * @returns {string}
 */
function toCoreItemSlug(slug) {
    if (!slug) return '';
    let core = slug;
    while (MEASUREMENT_SUFFIX_REGEX.test(core)) {
        const stripped = core.replace(MEASUREMENT_SUFFIX_REGEX, '');
        if (!stripped || stripped === core) break;
        core = stripped;
    }
    return core;
}

/**
 * Checks whole-token boundary containment on hyphen-delimited slugs (`uc-ga` matches `uc-ga-phi-le`, not `gao`).
 * @param {string} fullSlug
 * @param {string} subSlug
 * @returns {boolean}
 */
function containsSlugTokens(fullSlug, subSlug) {
    if (!fullSlug || !subSlug) return false;
    return (
        fullSlug === subSlug ||
        fullSlug.startsWith(`${subSlug}-`) ||
        fullSlug.endsWith(`-${subSlug}`) ||
        fullSlug.includes(`-${subSlug}-`)
    );
}

/**
 * Determines whether a line item's normalized slug matches the queried item's slug.
 * @param {string} itemSlug
 * @param {string} itemCore
 * @param {string} querySlug
 * @param {string} queryCore
 * @returns {boolean}
 */
function isMatchingItemSlug(itemSlug, itemCore, querySlug, queryCore) {
    if (!itemSlug || !querySlug) return false;
    if (itemSlug === querySlug || itemCore === queryCore) return true;

    if (queryCore.length >= 3 && containsSlugTokens(itemCore, queryCore)) {
        return true;
    }
    if (itemCore.length >= 3 && containsSlugTokens(queryCore, itemCore)) {
        return true;
    }
    return false;
}

/**
 * Resolves a finite positive unit price from an itemized line record.
 * @param {object} item
 * @returns {number}
 */
function resolveItemUnitPrice(item) {
    const unitPrice = normalizeSafeNumber(item?.unitPrice ?? item?.unit_price, 0);
    if (unitPrice > 0 && unitPrice <= FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        return Math.round(unitPrice);
    }
    const subtotal = normalizeSafeNumber(item?.subtotal, 0);
    const qty = normalizeSafeNumber(item?.quantity, 1);
    if (subtotal > 0 && qty > 0) {
        const derived = Math.round(subtotal / qty);
        return derived > 0 && derived <= FORMAT_DEFAULTS.MAX_SAFE_AMOUNT ? derived : 0;
    }
    return 0;
}

/**
 * Analyzes purchase history across `transaction_items` (`tx.lineItems`) to compare vendor prices
 * and detect personal price inflation.
 *
 * @rule BR-PRICE-01..03 — Personal Price Inflation & Vendor Comparison:
 *       1) Normalizes and groups matching item names via `normalizeVietnameseSlug` (stripping unit
 *          suffixes like `2kg`, `500g` so `"Ức gà"` matches `"ức gà 2kg"`) (BR-PRICE-01).
 *       2) Groups purchases by `vendorOrNote`, computes `avgPrice` and `latestPrice` per vendor,
 *          identifies `bestVendor`, and calculates `savingPerUnit` vs the costliest vendor (BR-PRICE-02).
 *       3) Compares `latestPrice` against the mean of up to 3 preceding purchases; flags
 *          `isSurge = true` when `priceChangePercent >= 10%` (BR-PRICE-03).
 * @param {string} itemNameQuery
 * @param {Array<object>} [allTransactions=[]]
 * @returns {{
 *   hasHistory: boolean,
 *   itemName: string,
 *   bestVendor: { vendor: string, avgPrice: number, latestPrice: number, avgUnitPrice: number, latestUnitPrice: number, buyCount: number } | null,
 *   vendors: Array<{ vendor: string, avgPrice: number, latestPrice: number, avgUnitPrice: number, latestUnitPrice: number, buyCount: number }>,
 *   priceChangePercent: number,
 *   isSurge: boolean,
 *   priceSurge: boolean,
 *   savingPerUnit: number,
 *   latestPrice: number,
 *   previousAvgPrice: number,
 *   totalBuyCount: number
 * }}
 */
export function findItemPriceHistory(itemNameQuery, allTransactions = []) {
    const cleanQuery = sanitizeText(itemNameQuery, 120);
    const querySlug = normalizeVietnameseSlug(cleanQuery);
    const queryCore = toCoreItemSlug(querySlug);

    const emptyResult = {
        hasHistory: false,
        itemName: cleanQuery,
        bestVendor: null,
        vendors: [],
        priceChangePercent: 0,
        isSurge: false,
        priceSurge: false,
        savingPerUnit: 0,
        latestPrice: 0,
        previousAvgPrice: 0,
        totalBuyCount: 0,
    };

    if (!querySlug || !Array.isArray(allTransactions) || allTransactions.length === 0) {
        return emptyResult;
    }

    const matchedPurchases = [];
    let orderCounter = 0;

    for (const tx of allTransactions) {
        if (!tx || typeof tx !== 'object') continue;
        if (tx.type && tx.type !== TRANSACTION_TYPES.EXPENSE) continue;

        const items = Array.isArray(tx.lineItems)
            ? tx.lineItems
            : Array.isArray(tx.transaction_items)
              ? tx.transaction_items
              : [];
        if (items.length === 0) continue;

        const txDateStr = formatDate(tx.date ?? tx.txDate ?? tx.tx_date, 'yyyy-MM-dd', '');
        const createdAt = typeof tx.createdAt === 'string'
            ? tx.createdAt
            : typeof tx.created_at === 'string'
              ? tx.created_at
              : '';

        for (const item of items) {
            if (!item || typeof item !== 'object') continue;

            const rawName = sanitizeText(item.itemName ?? item.item_name, 120);
            if (!rawName) continue;

            const itemSlug = normalizeVietnameseSlug(rawName);
            const itemCore = toCoreItemSlug(itemSlug);
            if (!isMatchingItemSlug(itemSlug, itemCore, querySlug, queryCore)) continue;

            const unitPrice = resolveItemUnitPrice(item);
            if (unitPrice <= 0) continue;

            const rawVendor = sanitizeText(item.vendorOrNote ?? item.vendor_or_note, 160);
            const vendorLabel = rawVendor || 'Không rõ nơi mua';

            matchedPurchases.push({
                itemName: rawName,
                vendor: vendorLabel,
                vendorKey: vendorLabel.toLowerCase(),
                unitPrice,
                txDateStr,
                createdAt,
                order: orderCounter,
            });
            orderCounter += 1;
        }
    }

    if (matchedPurchases.length === 0) {
        return emptyResult;
    }

    // Sort chronologically (oldest -> newest) so latestPrice and 3-purchase baseline are accurate
    matchedPurchases.sort((a, b) => {
        if (a.txDateStr !== b.txDateStr) {
            return a.txDateStr < b.txDateStr ? -1 : 1;
        }
        if (a.createdAt !== b.createdAt) {
            return a.createdAt < b.createdAt ? -1 : 1;
        }
        return a.order - b.order;
    });

    const vendorMap = new Map();
    for (const purchase of matchedPurchases) {
        const existing = vendorMap.get(purchase.vendorKey);
        if (existing) {
            existing.totalUnitPrice += purchase.unitPrice;
            existing.buyCount += 1;
            existing.latestPrice = purchase.unitPrice;
        } else {
            vendorMap.set(purchase.vendorKey, {
                vendor: purchase.vendor,
                totalUnitPrice: purchase.unitPrice,
                buyCount: 1,
                latestPrice: purchase.unitPrice,
            });
        }
    }

    const vendors = Array.from(vendorMap.values())
        .map((entry) => {
            const avgPrice = Math.round(entry.totalUnitPrice / entry.buyCount);
            return {
                vendor: entry.vendor,
                avgPrice,
                latestPrice: entry.latestPrice,
                avgUnitPrice: avgPrice,
                latestUnitPrice: entry.latestPrice,
                buyCount: entry.buyCount,
            };
        })
        .sort((a, b) => {
            if (a.avgPrice !== b.avgPrice) return a.avgPrice - b.avgPrice;
            if (a.latestPrice !== b.latestPrice) return a.latestPrice - b.latestPrice;
            return b.buyCount - a.buyCount;
        });

    const bestVendor = vendors[0] || null;
    const highestVendorAvgPrice =
        vendors.length > 0 ? Math.max(...vendors.map((v) => v.avgPrice)) : 0;
    const savingPerUnit =
        vendors.length >= 2 && bestVendor
            ? Math.max(0, highestVendorAvgPrice - bestVendor.avgPrice)
            : 0;

    const latestPurchase = matchedPurchases[matchedPurchases.length - 1];
    const latestPrice = latestPurchase.unitPrice;

    let previousAvgPrice = latestPrice;
    let priceChangePercent = 0;
    let isSurge = false;

    if (matchedPurchases.length >= 2) {
        const baselineStart = Math.max(0, matchedPurchases.length - 1 - PRICE_BASELINE_WINDOW_SIZE);
        const baselineWindow = matchedPurchases.slice(baselineStart, matchedPurchases.length - 1);
        const baselineSum = baselineWindow.reduce((sum, p) => sum + p.unitPrice, 0);
        const baselineMean = baselineSum / baselineWindow.length;

        previousAvgPrice = Math.round(baselineMean);
        priceChangePercent = calculateSafeRatio(latestPrice - baselineMean, baselineMean, {
            asPercent: true,
            decimals: 1,
            fallback: 0,
        });
        isSurge = priceChangePercent >= PRICE_SURGE_THRESHOLD_PERCENT;
    }

    return {
        hasHistory: true,
        itemName: latestPurchase.itemName || cleanQuery,
        bestVendor,
        vendors,
        priceChangePercent,
        isSurge,
        priceSurge: isSurge,
        savingPerUnit,
        latestPrice,
        previousAvgPrice,
        totalBuyCount: matchedPurchases.length,
    };
}

