/**
 * FinFlow — Pure Formatting, Parsing & Text Normalization Rules.
 * Zero DOM dependencies, safe against NaN, Infinity, -0, invalid dates, and timezone drift.
 */

export const FORMAT_DEFAULTS = Object.freeze({
    LOCALE: 'vi-VN',
    CURRENCY: 'VND',
    CURRENCY_SYMBOL: '₫',
    MAX_SAFE_AMOUNT: 999_999_999_999_999,
});

/**
 * Normalizes any input into a finite number, eliminating NaN, ±Infinity, and -0.
 *
 * @rule Format — Safe Numeric Normalization: Converts finite numbers or trimmed numeric strings
 *       into finite numbers. Non-finite values, booleans, objects, and blank strings resolve to `fallback`.
 *       Negative zero (`-0`) is normalized to `0`.
 * @param {unknown} value
 * @param {number} [fallback=0]
 * @returns {number}
 */
export function normalizeSafeNumber(value, fallback = 0) {
    const safeFallback =
        typeof fallback === 'number' && Number.isFinite(fallback)
            ? fallback === 0
                ? 0
                : fallback
            : 0;

    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return safeFallback;
        return value === 0 ? 0 : value;
    }

    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length === 0) return safeFallback;
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) return safeFallback;
        return parsed === 0 ? 0 : parsed;
    }

    return safeFallback;
}

/**
 * Formats an amount as Vietnamese Dong (or configured locale/currency) with privacy masking support.
 *
 * @rule Format — Currency Display: Sanitizes invalid numbers to `0`, eliminates `-0`, supports
 *       optional sign prefix (`+`/`-`), privacy masking (`••••••`), and configurable symbol/decimals.
 * @param {unknown} amount
 * @param {{ showSymbol?: boolean, showSign?: boolean, mask?: boolean, locale?: string, symbol?: string, decimals?: number }} [options={}]
 * @returns {string}
 */
export function formatCurrency(amount, options = {}) {
    const {
        showSymbol = true,
        showSign = false,
        mask = false,
        locale = FORMAT_DEFAULTS.LOCALE,
        symbol = FORMAT_DEFAULTS.CURRENCY_SYMBOL,
        decimals = 0,
    } = options;

    if (mask) {
        return showSymbol ? `•••••• ${symbol}` : '••••••';
    }

    const safeDecimals =
        typeof decimals === 'number' && Number.isFinite(decimals)
            ? Math.min(6, Math.max(0, Math.floor(decimals)))
            : 0;

    const raw = normalizeSafeNumber(amount, 0);
    const factor = 10 ** safeDecimals;
    const rounded = Math.round(raw * factor) / factor;
    const normalized = rounded === 0 ? 0 : rounded;

    const absFormatted = new Intl.NumberFormat(locale, {
        minimumFractionDigits: safeDecimals,
        maximumFractionDigits: safeDecimals,
    }).format(Math.abs(normalized));

    let signPrefix = '';
    if (normalized < 0) {
        signPrefix = '-';
    } else if (normalized > 0 && showSign) {
        signPrefix = '+';
    }

    return showSymbol ? `${signPrefix}${absFormatted} ${symbol}` : `${signPrefix}${absFormatted}`;
}

/**
 * Formats large currency values into compact Vietnamese labels (`k`, `tr`, `tỷ`) for charts and cards.
 *
 * @rule Format — Compact Currency Scaling: Scales `>= 1e9` to `tỷ`, `>= 1e6` to `tr`, `>= 1e3` to `k`,
 *       and keeps values `< 1e3` as integers. Trims redundant `.0` / `,0` decimals and handles negative/invalid numbers.
 * @param {unknown} amount
 * @param {{ showSymbol?: boolean, showSign?: boolean, locale?: string, symbol?: string }} [options={}]
 * @returns {string}
 */
export function formatCompactCurrency(amount, options = {}) {
    const {
        showSymbol = false,
        showSign = false,
        locale = FORMAT_DEFAULTS.LOCALE,
        symbol = FORMAT_DEFAULTS.CURRENCY_SYMBOL,
    } = options;

    const value = normalizeSafeNumber(amount, 0);
    const abs = Math.abs(value);

    let signPrefix = '';
    if (value < 0) {
        signPrefix = '-';
    } else if (value > 0 && showSign) {
        signPrefix = '+';
    }

    const formatter = new Intl.NumberFormat(locale, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 1,
    });

    let body;
    if (abs >= 1e9) {
        const scaled = Math.round((abs / 1e9) * 10) / 10;
        body = `${formatter.format(scaled)} tỷ`;
    } else if (abs >= 1e6) {
        const scaled = Math.round((abs / 1e6) * 10) / 10;
        body = `${formatter.format(scaled)} tr`;
    } else if (abs >= 1e3) {
        const scaled = Math.round((abs / 1e3) * 10) / 10;
        body = `${formatter.format(scaled)}k`;
    } else {
        body = new Intl.NumberFormat(locale, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
        }).format(Math.round(abs));
    }

    return showSymbol ? `${signPrefix}${body} ${symbol}` : `${signPrefix}${body}`;
}

/**
 * Parses a user-entered currency string or number into a safe clamped integer amount.
 *
 * @rule Format — Currency Input Parsing: Strips formatting separators and currency symbols while
 *       preserving an optional leading minus sign (only when `allowNegative` is true), returns `0`
 *       if no digits are present, and clamps within safe bounds.
 * @param {unknown} input
 * @param {{ allowNegative?: boolean, maxAmount?: number }} [options={}]
 * @returns {number}
 */
export function parseCurrencyInput(input, options = {}) {
    const {
        allowNegative = false,
        maxAmount = FORMAT_DEFAULTS.MAX_SAFE_AMOUNT,
    } = options;

    const safeMax =
        typeof maxAmount === 'number' && Number.isFinite(maxAmount) && maxAmount > 0
            ? maxAmount
            : FORMAT_DEFAULTS.MAX_SAFE_AMOUNT;

    if (typeof input === 'number') {
        if (!Number.isFinite(input)) return 0;
        const clamped = Math.min(safeMax, Math.max(allowNegative ? -safeMax : 0, Math.round(input)));
        return clamped === 0 ? 0 : clamped;
    }

    if (typeof input !== 'string') {
        return 0;
    }

    const trimmed = input.trim();
    if (trimmed.length === 0) return 0;

    const isNegative = allowNegative && trimmed.startsWith('-');
    const digitsOnly = trimmed.replace(/\D/g, '');
    if (digitsOnly.length === 0) return 0;

    const numeric = Number(digitsOnly);
    if (!Number.isFinite(numeric)) {
        return isNegative ? -safeMax : safeMax;
    }

    const signed = isNegative ? -numeric : numeric;
    const clamped = Math.min(safeMax, Math.max(allowNegative ? -safeMax : 0, signed));
    return clamped === 0 ? 0 : clamped;
}

/**
 * Formats a numeric value or ratio as a percentage string.
 *
 * @rule Format — Percentage Display: Safely converts non-finite inputs to `0`, optionally scales
 *       ratios `[0..1]` by `100` when `isRatio` is true, eliminates `-0`, and appends `%`.
 * @param {unknown} value
 * @param {{ isRatio?: boolean, decimals?: number, showSign?: boolean, trimTrailingZeros?: boolean, locale?: string }} [options={}]
 * @returns {string}
 */
export function formatPercent(value, options = {}) {
    const {
        isRatio = false,
        decimals = 1,
        showSign = false,
        trimTrailingZeros = true,
        locale = FORMAT_DEFAULTS.LOCALE,
    } = options;

    const safeDecimals =
        typeof decimals === 'number' && Number.isFinite(decimals)
            ? Math.min(4, Math.max(0, Math.floor(decimals)))
            : 1;

    const raw = normalizeSafeNumber(value, 0);
    const scaled = isRatio ? raw * 100 : raw;
    const factor = 10 ** safeDecimals;
    const rounded = Math.round(scaled * factor) / factor;
    const normalized = rounded === 0 ? 0 : rounded;

    const formatted = new Intl.NumberFormat(locale, {
        minimumFractionDigits: trimTrailingZeros ? 0 : safeDecimals,
        maximumFractionDigits: safeDecimals,
    }).format(Math.abs(normalized));

    let signPrefix = '';
    if (normalized < 0) {
        signPrefix = '-';
    } else if (normalized > 0 && showSign) {
        signPrefix = '+';
    }

    return `${signPrefix}${formatted}%`;
}

/**
 * Parses a date string, timestamp, or Date instance into a valid local Date without UTC shift.
 *
 * @rule Format — Timezone-Safe Local Date Parsing: `YYYY-MM-DD` strings are parsed into local
 *       calendar dates and strictly verified against calendar rollover (rejecting e.g. `2026-02-30`).
 * @param {Date | number | string | null | undefined} dateInput
 * @returns {Date | null}
 */
export function parseDateLocal(dateInput) {
    if (dateInput instanceof Date) {
        return Number.isNaN(dateInput.getTime()) ? null : new Date(dateInput.getTime());
    }

    if (typeof dateInput === 'number') {
        if (!Number.isFinite(dateInput)) return null;
        const d = new Date(dateInput);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    if (typeof dateInput !== 'string') {
        return null;
    }

    const trimmed = dateInput.trim();
    if (trimmed.length === 0) return null;

    const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (ymdMatch) {
        const year = Number(ymdMatch[1]);
        const month = Number(ymdMatch[2]);
        const day = Number(ymdMatch[3]);
        const candidate = new Date(year, month - 1, day);
        if (
            candidate.getFullYear() !== year ||
            candidate.getMonth() !== month - 1 ||
            candidate.getDate() !== day
        ) {
            return null;
        }
        return candidate;
    }

    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats a date input according to a supported display or storage pattern.
 *
 * @rule Format — Date Formatting: Uses timezone-safe `parseDateLocal` and returns `fallback` when
 *       the input cannot be parsed as a valid date.
 * @param {Date | number | string | null | undefined} dateInput
 * @param {'dd/MM/yyyy' | 'dd/MM' | 'MM/yyyy' | 'yyyy-MM-dd' | 'dd/MM/yyyy HH:mm'} [pattern='dd/MM/yyyy']
 * @param {string} [fallback='']
 * @returns {string}
 */
export function formatDate(dateInput, pattern = 'dd/MM/yyyy', fallback = '') {
    const date = parseDateLocal(dateInput);
    if (!date) return fallback;

    const yyyy = String(date.getFullYear()).padStart(4, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');

    switch (pattern) {
        case 'dd/MM':
            return `${dd}/${mm}`;
        case 'MM/yyyy':
            return `${mm}/${yyyy}`;
        case 'yyyy-MM-dd':
            return `${yyyy}-${mm}-${dd}`;
        case 'dd/MM/yyyy HH:mm':
            return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
        case 'dd/MM/yyyy':
        default:
            return `${dd}/${mm}/${yyyy}`;
    }
}

/**
 * Converts a date or `YYYY-MM` string into a normalized `YYYY-MM` month key.
 *
 * @rule Format — Month Key Normalization: Accepts valid `YYYY-MM` strings directly or extracts the
 *       local year-month from any valid date input.
 * @param {Date | number | string | null | undefined} dateInput
 * @param {string} [fallback='']
 * @returns {string}
 */
export function formatMonthKey(dateInput, fallback = '') {
    if (typeof dateInput === 'string') {
        const trimmed = dateInput.trim();
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) {
            return trimmed;
        }
    }

    const date = parseDateLocal(dateInput);
    if (!date) return fallback;

    const yyyy = String(date.getFullYear()).padStart(4, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}`;
}

/**
 * Formats a `YYYY-MM` month key into a human-readable Vietnamese month label.
 *
 * @rule Format — Month Label Display: Converts `2026-12` to `Tháng 12/2026` (or `T12/2026` when
 *       `short` is true), returning `''` for malformed month keys.
 * @param {string} monthKey
 * @param {{ short?: boolean }} [options={}]
 * @returns {string}
 */
export function formatMonthLabel(monthKey, options = {}) {
    if (typeof monthKey !== 'string') return '';
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthKey.trim());
    if (!match) return '';

    const year = match[1];
    const monthNum = Number(match[2]);
    return options.short ? `T${monthNum}/${year}` : `Tháng ${monthNum}/${year}`;
}

/**
 * Formats a remaining duration in milliseconds as an `MM:SS` countdown timer.
 *
 * @rule Format — Countdown Timer: Uses `Math.ceil` so any positive sub-second duration displays at
 *       least `00:01`, returns `00:00` for `<= 0` or non-finite inputs, and preserves minutes `>= 60`.
 * @param {number} remainingMs
 * @returns {string}
 */
export function formatCountdown(remainingMs) {
    if (typeof remainingMs !== 'number' || !Number.isFinite(remainingMs) || remainingMs <= 0) {
        return '00:00';
    }

    const totalSeconds = Math.ceil(remainingMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats a date relative to `now` as `Hôm nay`, `Hôm qua`, or `dd/MM/yyyy`.
 *
 * @rule Format — Relative Day Grouping: Compares local calendar midnight boundaries without
 *       modifying input dates.
 * @param {Date | number | string | null | undefined} dateInput
 * @param {number} [now=Date.now()]
 * @returns {string}
 */
export function formatRelativeDayLabel(dateInput, now = Date.now()) {
    const target = parseDateLocal(dateInput);
    if (!target) return '';

    const ref = parseDateLocal(now) || new Date();
    const targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
    const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
    const diffDays = Math.round((refMidnight - targetMidnight) / 86_400_000);

    if (diffDays === 0) return 'Hôm nay';
    if (diffDays === 1) return 'Hôm qua';
    return formatDate(target, 'dd/MM/yyyy');
}

/**
 * Sanitizes free-text user input by removing control characters, normalizing spaces, and truncating.
 *
 * @rule Format — Safe Text Sanitization: Strips ASCII control characters `[\u0000-\u001F\u007F]`,
 *       collapses repeated whitespace, trims ends, and bounds output length to `maxLength`.
 * @param {unknown} input
 * @param {number} [maxLength=200]
 * @returns {string}
 */
export function sanitizeText(input, maxLength = 200) {
    if (typeof input !== 'string') return '';

    const safeMaxLength =
        typeof maxLength === 'number' && Number.isFinite(maxLength) && maxLength >= 0
            ? Math.floor(maxLength)
            : 200;

    if (safeMaxLength === 0) return '';

    const cleaned = input
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    return cleaned.slice(0, safeMaxLength);
}

/**
 * Formats an amount in Vietnamese Dong with optional currency symbol.
 *
 * @rule Format — Spec Currency Alias: Delegates to `formatCurrency` with `showSymbol`.
 * @param {unknown} amount
 * @param {boolean} [includeSymbol=true]
 * @returns {string}
 */
export function formatCurrencyVND(amount, includeSymbol = true) {
    return formatCurrency(amount, { showSymbol: Boolean(includeSymbol) });
}

/**
 * Splits formatted VND currency into numeric part and symbol part for hero typography.
 *
 * @rule Format — Split Currency Display: Separates formatted digits from `₫` cleanly.
 * @param {unknown} amount
 * @returns {{ numberPart: string, symbolPart: string }}
 */
export function splitCurrencyDisplayParts(amount) {
    return {
        numberPart: formatCurrency(amount, { showSymbol: false }),
        symbolPart: FORMAT_DEFAULTS.CURRENCY_SYMBOL,
    };
}

/**
 * Parses a raw formatted or numeric currency string into a safe integer.
 *
 * @rule Format — Raw Currency Input Alias: Strips separators via `parseCurrencyInput`.
 * @param {unknown} rawValue
 * @returns {number}
 */
export function parseRawCurrencyInput(rawValue) {
    return parseCurrencyInput(rawValue);
}

/**
 * Returns the local `YYYY-MM` month key for a given Date object (default: today).
 *
 * @rule Format — Month Key Extraction: Formats local year and month without UTC shift.
 * @param {Date | number | string} [dateObj=new Date()]
 * @returns {string}
 */
export function getCurrentMonthKey(dateObj = new Date()) {
    return formatMonthKey(dateObj || new Date(), '');
}

const VIETNAMESE_WEEKDAYS = Object.freeze([
    'Chủ Nhật',
    'Thứ Hai',
    'Thứ Ba',
    'Thứ Tư',
    'Thứ Năm',
    'Thứ Sáu',
    'Thứ Bảy',
]);

/**
 * Formats a `YYYY-MM-DD` date string into a full Vietnamese weekday heading (e.g. "Thứ Tư, 09/12/2026").
 *
 * @rule Format — Vietnamese Date Heading: Uses timezone-safe `parseDateLocal` and `dd/MM/yyyy`.
 * @param {string} isoDateStr
 * @returns {string}
 */
export function formatVietnameseDateHeading(isoDateStr) {
    const parsed = parseDateLocal(isoDateStr);
    if (!parsed) return String(isoDateStr || '');
    const weekday = VIETNAMESE_WEEKDAYS[parsed.getDay()] || '';
    const formatted = formatDate(parsed, 'dd/MM/yyyy', '');
    return weekday && formatted ? `${weekday}, ${formatted}` : formatted || String(isoDateStr || '');
}

