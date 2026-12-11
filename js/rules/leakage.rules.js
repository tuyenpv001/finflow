/**
 * FinFlow V2 — Subscription & Micro-Leakage Radar (BR-LEAK-*).
 * Pure ES6+ module: zero DOM dependencies, zero network calls, deterministic outputs.
 */

import { formatDate } from './format.rules.js';
import { normalizeVietnameseSlug } from './parser.rules.js';

/**
 * Policy constants for the leakage radar.
 * @rule BR-LEAK-01 & BR-LEAK-02 — thresholds shared by both detectors.
 */
export const LEAKAGE_POLICY = Object.freeze({
    MAX_MICRO_AMOUNT: 60000,
    MIN_MICRO_COUNT_30D: 4,
    LOOKBACK_DAYS: 90,
    UPCOMING_ALERT_DAYS: 5,
    AMOUNT_TOLERANCE: 0.05,
    MICRO_WINDOW_DAYS: 30,
    MONTHLY_GAP_RANGE: Object.freeze([25, 35]),
    WEEKLY_GAP_RANGE: Object.freeze([6, 8]),
    MAX_MICRO_GROUPS: 3,
});

/**
 * Micro-leakage keyword dictionary (accent-free slugs, matched on token boundaries).
 */
const MICRO_KEYWORD_GROUPS = Object.freeze([
    { label: 'Tiền ship', keys: ['ship', 'freeship', 'phi-ship', 'giao-hang', 'phi-giao-hang'] },
    { label: 'Cà phê', keys: ['cf', 'ca-phe', 'cafe', 'coffee', 'cphe'] },
    { label: 'Trà sữa', keys: ['tra-sua', 'tra-dao', 'tra-chanh', 'tra-da', 'bubble-tea', 'matcha'] },
    { label: 'Gửi xe', keys: ['gui-xe', 'giu-xe', 'gui-xe-may', 'parking', 'phi-gui-xe'] },
    { label: 'Nước uống', keys: ['nuoc', 'nuoc-ngot', 'nuoc-suoi', 'nuoc-mia', 'sinh-to', 'bia', 'tra-dac'] },
    { label: 'Ăn vặt', keys: ['snack', 'an-vat', 'banh-trang', 'keo', 'banh-ngot', 'xien-que', 'kem'] },
]);

const MS_PER_DAY = 86400000;

/**
 * Converts any date input to a UTC day index (integer days), or null if invalid.
 * @param {unknown} input
 * @returns {number|null}
 */
function toDayIndex(input) {
    const str = formatDate(input, 'yyyy-MM-dd', '');
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (!m) return null;
    return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY);
}

/**
 * @param {number} dayIndex
 * @returns {string} yyyy-MM-dd
 */
function dayIndexToIso(dayIndex) {
    return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * @param {unknown} v
 * @returns {number}
 */
function toPositiveNumber(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Flattens expense transactions into scan entries. Both `tx.note` and every element of
 * `tx.lineItems` are scanned: a note only becomes its own entry when there are no line items,
 * or for the residual amount (tx.amount - sum(items)) not already covered by line items.
 *
 * @rule BR-LEAK-01 & BR-LEAK-02 — scan single transactions AND itemized lines so small items bought
 *       inside split receipts are not missed, without double counting the same money.
 * @param {Array<object>} transactions
 * @returns {Array<{ name: string, slug: string, amount: number, day: number }>}
 */
function collectEntries(transactions) {
    const entries = [];
    if (!Array.isArray(transactions)) return entries;

    for (const tx of transactions) {
        if (!tx || typeof tx !== 'object') continue;
        if (tx.type && tx.type !== 'expense') continue;

        const day = toDayIndex(tx.date ?? tx.txDate ?? tx.tx_date);
        if (day === null) continue;

        const items = Array.isArray(tx.lineItems)
            ? tx.lineItems
            : Array.isArray(tx.transaction_items)
              ? tx.transaction_items
              : [];

        let itemsTotal = 0;
        for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            const name = String(item.itemName ?? item.item_name ?? '').trim();
            const qty = toPositiveNumber(item.quantity) || 1;
            const amount =
                toPositiveNumber(item.subtotal) || toPositiveNumber(item.unitPrice ?? item.unit_price) * qty;
            itemsTotal += amount;
            const slug = normalizeVietnameseSlug(name);
            if (!slug || amount <= 0) continue;
            entries.push({ name, slug, amount, day });
        }

        const note = String(tx.note ?? '').trim();
        const slug = normalizeVietnameseSlug(note);
        if (!slug) continue;
        const txAmount = toPositiveNumber(tx.amount);
        const residual = items.length > 0 ? txAmount - itemsTotal : txAmount;
        if (residual > 0) entries.push({ name: note, slug, amount: residual, day });
    }
    return entries;
}

/**
 * Splits amounts (sorted ascending) into clusters whose spread is within the tolerance.
 * @param {Array<{amount:number}>} sorted
 * @returns {Array<Array<object>>}
 */
function clusterByAmount(sorted) {
    const clusters = [];
    let current = [];
    for (const entry of sorted) {
        if (current.length === 0) {
            current.push(entry);
            continue;
        }
        const min = current[0].amount;
        if ((entry.amount - min) / entry.amount <= LEAKAGE_POLICY.AMOUNT_TOLERANCE) {
            current.push(entry);
        } else {
            clusters.push(current);
            current = [entry];
        }
    }
    if (current.length > 0) clusters.push(current);
    return clusters;
}

/**
 * Detects silent recurring subscriptions in the last 90 days.
 *
 * @rule BR-LEAK-01 — Group expenses by normalized name (`normalizeVietnameseSlug(note | itemName)`)
 *       with amounts within 5%. Recurring when it appears in >= 2 distinct months and every gap between
 *       consecutive charges is 25–35 days (monthly) or 6–8 days (weekly). Predict `nextExpectedDate`
 *       and flag `isDueSoon` when <= 5 days remain.
 * @param {Array<object>} transactions
 * @param {Date|string|number} [referenceDate]
 * @returns {Array<{ name: string, avgAmount: number, cycleDays: number, lastDate: string,
 *   nextExpectedDate: string, daysUntilNext: number, isDueSoon: boolean, count: number }>}
 */
export function detectRecurringSubscriptions(transactions, referenceDate = new Date()) {
    const refDay = toDayIndex(referenceDate) ?? toDayIndex(new Date());
    const windowStart = refDay - LEAKAGE_POLICY.LOOKBACK_DAYS;

    const bySlug = new Map();
    for (const entry of collectEntries(transactions)) {
        if (entry.day < windowStart || entry.day > refDay) continue;
        if (!bySlug.has(entry.slug)) bySlug.set(entry.slug, []);
        bySlug.get(entry.slug).push(entry);
    }

    const [monthMin, monthMax] = LEAKAGE_POLICY.MONTHLY_GAP_RANGE;
    const [weekMin, weekMax] = LEAKAGE_POLICY.WEEKLY_GAP_RANGE;
    const results = [];

    for (const group of bySlug.values()) {
        const clusters = clusterByAmount([...group].sort((a, b) => a.amount - b.amount));
        for (const cluster of clusters) {
            if (cluster.length < 2) continue;
            const chrono = [...cluster].sort((a, b) => a.day - b.day);

            const months = new Set(chrono.map((e) => dayIndexToIso(e.day).slice(0, 7)));
            if (months.size < 2) continue;

            const gaps = [];
            for (let i = 1; i < chrono.length; i += 1) gaps.push(chrono[i].day - chrono[i - 1].day);
            const isMonthly = gaps.every((g) => g >= monthMin && g <= monthMax);
            const isWeekly = gaps.every((g) => g >= weekMin && g <= weekMax);
            if (!isMonthly && !isWeekly) continue;

            const cycleDays = Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length);
            const last = chrono[chrono.length - 1];
            const nextDay = last.day + cycleDays;
            const daysUntilNext = nextDay - refDay;
            // Overdue by more than the alert window means the subscription is likely cancelled.
            if (daysUntilNext < -LEAKAGE_POLICY.UPCOMING_ALERT_DAYS) continue;

            results.push({
                name: last.name,
                avgAmount: Math.round(chrono.reduce((s, e) => s + e.amount, 0) / chrono.length),
                cycleDays,
                lastDate: dayIndexToIso(last.day),
                nextExpectedDate: dayIndexToIso(nextDay),
                daysUntilNext,
                isDueSoon: daysUntilNext <= LEAKAGE_POLICY.UPCOMING_ALERT_DAYS,
                count: chrono.length,
            });
        }
    }

    return results.sort((a, b) => a.daysUntilNext - b.daysUntilNext || b.avgAmount - a.avgAmount);
}

/**
 * Finds the micro-leakage keyword group of a slug.
 * @param {string} slug
 * @returns {{label:string, keys:string[]}|null}
 */
function matchMicroGroup(slug) {
    const padded = `-${slug}-`;
    for (const group of MICRO_KEYWORD_GROUPS) {
        if (group.keys.some((k) => padded.includes(`-${k}-`))) return group;
    }
    return null;
}

/**
 * Aggregates small repeated spends ("Latte Factor") over the last 30 days.
 *
 * @rule BR-LEAK-02 — Keep spends <= 60.000 ₫ (single transactions and each line item), group by
 *       normalized keyword, keep groups with >= 4 occurrences in 30 days, compute
 *       `annualizedImpact = total30d * 12`, sort descending and return the top 3 leaks.
 * @param {Array<object>} transactions
 * @param {Date|string|number} [referenceDate]
 * @returns {Array<{ keywordLabel: string, count30d: number, total30d: number,
 *   annualizedImpact: number, avgPerTime: number }>}
 */
export function aggregateMicroLeakages(transactions, referenceDate = new Date()) {
    const refDay = toDayIndex(referenceDate) ?? toDayIndex(new Date());
    const groups = new Map();

    for (const entry of collectEntries(transactions)) {
        const age = refDay - entry.day;
        if (age < 0 || age >= LEAKAGE_POLICY.MICRO_WINDOW_DAYS) continue;
        if (entry.amount > LEAKAGE_POLICY.MAX_MICRO_AMOUNT) continue;
        const group = matchMicroGroup(entry.slug);
        if (!group) continue;
        const acc = groups.get(group.label) || { count: 0, total: 0 };
        acc.count += 1;
        acc.total += entry.amount;
        groups.set(group.label, acc);
    }

    const result = [];
    for (const [keywordLabel, acc] of groups) {
        if (acc.count < LEAKAGE_POLICY.MIN_MICRO_COUNT_30D) continue;
        result.push({
            keywordLabel,
            count30d: acc.count,
            total30d: Math.round(acc.total),
            annualizedImpact: Math.round(acc.total * 12),
            avgPerTime: Math.round(acc.total / acc.count),
        });
    }

    return result
        .sort((a, b) => b.annualizedImpact - a.annualizedImpact)
        .slice(0, LEAKAGE_POLICY.MAX_MICRO_GROUPS);
}

