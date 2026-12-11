/**
 * FinFlow V2 — Psychological Friction & 48-Hour Cooling-Off Vault Rules (BR-COOL-*).
 * Pure ES6+ module: zero DOM dependencies, division-by-zero guards, immutable outputs.
 */

import {
    FORMAT_DEFAULTS,
    normalizeSafeNumber,
    parseDateLocal,
} from './format.rules.js';
import { calculateSafeRatio } from './finance.rules.js';

export const PSYCHOLOGY_DEFAULTS = Object.freeze({
    DEFAULT_HOURLY_WAGE: 100_000,
    MONTHLY_WORK_HOURS: 176,
    WARN_LABOR_HOURS_THRESHOLD: 2,
    COOLING_DURATION_HOURS: 48,
    COOLING_DURATION_MS: 48 * 60 * 60 * 1000,
});

export const COOLING_STATUSES = Object.freeze({
    FROZEN: 'frozen',
    CANCELLED_SAVED: 'cancelled_saved',
    PURCHASED: 'purchased',
});

/**
 * Resolves the effective hourly wage from an explicit profile setting or monthly income fallback.
 *
 * @rule BR-COOL-01 — Hourly Wage Derivation:
 *       Uses positive `hourlyWage` when configured; otherwise derives `monthlyIncome / 176`
 *       hours when `monthlyIncome > 0`; falls back to `DEFAULT_HOURLY_WAGE` (100,000 VND/h).
 * @param {unknown} hourlyWage
 * @param {unknown} [monthlyIncome=0]
 * @returns {number}
 */
export function deriveHourlyWage(hourlyWage, monthlyIncome = 0) {
    const safeHourly = normalizeSafeNumber(hourlyWage, 0);
    if (safeHourly > 0 && safeHourly <= FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        return Math.round(safeHourly);
    }

    const safeMonthlyIncome = normalizeSafeNumber(monthlyIncome, 0);
    if (safeMonthlyIncome > 0 && safeMonthlyIncome <= FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) {
        const derived = Math.round(safeMonthlyIncome / PSYCHOLOGY_DEFAULTS.MONTHLY_WORK_HOURS);
        if (derived > 0) return derived;
    }

    return PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE;
}

/**
 * Converts a spending amount into equivalent working hours and determines whether to show friction warning.
 *
 * @rule BR-COOL-01 — Labor Hour Equivalent:
 *       Computes `hours = amount / hourlyWage` rounded to 1 decimal place (strictly guarding
 *       `hourlyWage <= 0` and `amount <= 0`). Flags `shouldWarn = true` when equivalent work
 *       exceeds `2` hours (`rawHours > 2`) and returns a Vietnamese display label.
 * @param {number} amount
 * @param {number} [hourlyWage=PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE]
 * @returns {{ hours: number, formattedLabel: string, shouldWarn: boolean }}
 */
export function calculateLaborHoursEquivalent(
    amount,
    hourlyWage = PSYCHOLOGY_DEFAULTS.DEFAULT_HOURLY_WAGE
) {
    const safeAmount = normalizeSafeNumber(amount, 0);
    const safeWage = normalizeSafeNumber(hourlyWage, 0);

    if (
        safeAmount <= 0 ||
        safeAmount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT ||
        safeWage <= 0 ||
        safeWage > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT
    ) {
        return {
            hours: 0,
            formattedLabel: '',
            shouldWarn: false,
        };
    }

    const rawHours = safeAmount / safeWage;
    const hours = calculateSafeRatio(safeAmount, safeWage, {
        asPercent: false,
        decimals: 1,
        fallback: 0,
    });

    const shouldWarn = rawHours > PSYCHOLOGY_DEFAULTS.WARN_LABOR_HOURS_THRESHOLD;
    const displayHours = String(hours);
    const formattedLabel = `Tương đương ${displayHours} giờ làm việc của bạn`;

    return {
        hours,
        formattedLabel,
        shouldWarn,
    };
}

/**
 * Evaluates the 48-hour lock status and remaining countdown of a cooling vault item.
 *
 * @rule BR-COOL-02 — 48-Hour Cooling-Off Lock & Countdown:
 *       Compares `nowTimestamp` against `unlockAt` (or `createdAt + 48h` when `unlockAt` is
 *       omitted). Locks spending conversion while `now < unlockAt` and formats remaining time
 *       as `HHh MMm` using `Math.ceil` per minute so sub-minute locks remain visible (`00h 01m`).
 * @param {object | null | undefined} item
 * @param {number | Date | string} [nowTimestamp=Date.now()]
 * @returns {{ isUnlocked: boolean, remainingHours: number, remainingMinutes: number, formattedCountdown: string }}
 */
export function evaluateCoolingItemStatus(item, nowTimestamp = Date.now()) {
    if (!item || typeof item !== 'object') {
        return {
            isUnlocked: false,
            remainingHours: PSYCHOLOGY_DEFAULTS.COOLING_DURATION_HOURS,
            remainingMinutes: 0,
            formattedCountdown: `${String(PSYCHOLOGY_DEFAULTS.COOLING_DURATION_HOURS).padStart(2, '0')}h 00m`,
        };
    }

    let unlockMs = null;
    const unlockDate = parseDateLocal(item.unlockAt ?? item.unlock_at);
    if (unlockDate) {
        unlockMs = unlockDate.getTime();
    } else {
        const createdDate = parseDateLocal(item.createdAt ?? item.created_at);
        if (createdDate) {
            unlockMs = createdDate.getTime() + PSYCHOLOGY_DEFAULTS.COOLING_DURATION_MS;
        }
    }

    if (unlockMs === null || !Number.isFinite(unlockMs)) {
        return {
            isUnlocked: false,
            remainingHours: PSYCHOLOGY_DEFAULTS.COOLING_DURATION_HOURS,
            remainingMinutes: 0,
            formattedCountdown: `${String(PSYCHOLOGY_DEFAULTS.COOLING_DURATION_HOURS).padStart(2, '0')}h 00m`,
        };
    }

    let nowMs;
    if (typeof nowTimestamp === 'number' && Number.isFinite(nowTimestamp)) {
        nowMs = nowTimestamp;
    } else {
        const parsedNow = parseDateLocal(nowTimestamp);
        nowMs = parsedNow ? parsedNow.getTime() : Date.now();
    }

    const remainingMs = unlockMs - nowMs;
    if (remainingMs <= 0) {
        return {
            isUnlocked: true,
            remainingHours: 0,
            remainingMinutes: 0,
            formattedCountdown: 'Đã mở khóa',
        };
    }

    const totalMinutes = Math.ceil(remainingMs / 60_000);
    const remainingHours = Math.floor(totalMinutes / 60);
    const remainingMinutes = totalMinutes % 60;
    const formattedCountdown = `${String(remainingHours).padStart(2, '0')}h ${String(remainingMinutes).padStart(2, '0')}m`;

    return {
        isUnlocked: false,
        remainingHours,
        remainingMinutes,
        formattedCountdown,
    };
}

/**
 * Aggregates total money saved and resisted impulse purchase count from the cooling vault.
 *
 * @rule BR-COOL-02 — Total Resisted Spend Aggregation:
 *       Sums rounded positive `amount` exclusively for items with `status === 'cancelled_saved'`,
 *       ignoring `frozen` and `purchased` items.
 * @param {Array<object>} [coolingItems=[]]
 * @returns {{ totalSavedAmount: number, resistedCount: number }}
 */
export function calculateTotalResistedSpend(coolingItems = []) {
    if (!Array.isArray(coolingItems) || coolingItems.length === 0) {
        return {
            totalSavedAmount: 0,
            resistedCount: 0,
        };
    }

    let totalSavedAmount = 0;
    let resistedCount = 0;

    for (const item of coolingItems) {
        if (!item || typeof item !== 'object') continue;
        if (item.status !== COOLING_STATUSES.CANCELLED_SAVED) continue;

        const amount = normalizeSafeNumber(item.amount, 0);
        if (amount <= 0 || amount > FORMAT_DEFAULTS.MAX_SAFE_AMOUNT) continue;

        totalSavedAmount += Math.round(amount);
        resistedCount += 1;
    }

    return {
        totalSavedAmount,
        resistedCount,
    };
}

