/**
 * FinFlow — Pure Authentication, Brute-Force Lockout & Session Timeout Rules.
 * Zero DOM dependencies, deterministic via explicit `now` timestamp injection.
 */

export const AUTH_POLICY = Object.freeze({
    PIN_MIN_LENGTH: 4,
    PIN_MAX_LENGTH: 6,
    MAX_FAILED_ATTEMPTS: 5,
    LOCKOUT_DURATION_MS: 5 * 60 * 1000,
    SESSION_TIMEOUT_MS: 15 * 60 * 1000,
});

export const WEAK_PINS = Object.freeze(
    new Set([
        '0000',
        '1111',
        '2222',
        '3333',
        '4444',
        '5555',
        '6666',
        '7777',
        '8888',
        '9999',
        '1234',
        '4321',
        '1212',
        '1004',
        '2000',
        '2580',
        '1122',
        '00000',
        '12345',
        '54321',
        '000000',
        '111111',
        '222222',
        '333333',
        '444444',
        '555555',
        '666666',
        '777777',
        '888888',
        '999999',
        '123456',
        '654321',
        '121212',
        '123123',
        '112233',
        '010101',
        '101010',
        '159753',
    ])
);

/**
 * Normalizes a timestamp value to a finite non-negative integer.
 * @param {number} value
 * @returns {number}
 */
function resolveSafeNow(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
}

/**
 * Resolves effective lockout policy bounds safely.
 * @param {Partial<typeof AUTH_POLICY>} [policy]
 * @returns {{ maxAttempts: number, lockoutDurationMs: number }}
 */
function resolveLockoutPolicy(policy = AUTH_POLICY) {
    const rawMax = policy?.MAX_FAILED_ATTEMPTS;
    const rawDuration = policy?.LOCKOUT_DURATION_MS;
    const maxAttempts =
        typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax >= 1
            ? Math.floor(rawMax)
            : AUTH_POLICY.MAX_FAILED_ATTEMPTS;
    const lockoutDurationMs =
        typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
            ? rawDuration
            : AUTH_POLICY.LOCKOUT_DURATION_MS;
    return { maxAttempts, lockoutDurationMs };
}

/**
 * Checks whether a PIN is trivially guessable (repeated digits, sequential digits, or blacklisted).
 *
 * @rule Security — Weak PIN Detection: Rejects non-string inputs, identical-digit sequences
 *       (e.g. "0000", "111111"), strictly ascending/descending step-1 sequences (e.g. "1234", "654321"),
 *       and common weak PINs in WEAK_PINS.
 * @param {string} pin
 * @returns {boolean} True if the PIN is considered weak.
 */
export function checkWeakPin(pin) {
    if (typeof pin !== 'string' || pin.length === 0 || !/^\d+$/.test(pin)) {
        return true;
    }

    if (WEAK_PINS.has(pin)) {
        return true;
    }

    if (/^(\d)\1+$/.test(pin)) {
        return true;
    }

    if (pin.length >= 2) {
        let isAscending = true;
        let isDescending = true;
        for (let i = 1; i < pin.length; i += 1) {
            const diff = Number(pin[i]) - Number(pin[i - 1]);
            if (diff !== 1) isAscending = false;
            if (diff !== -1) isDescending = false;
        }
        if (isAscending || isDescending) {
            return true;
        }
    }

    return false;
}

/**
 * Validates a PIN string against length, numeric character, and optional strength requirements.
 *
 * @rule Auth — PIN Format & Policy Validation: PIN must be a string containing only ASCII digits
 *       with length within [minLength, maxLength] (default 4..6). When `rejectWeak` is true,
 *       weak PINs fail validation with code `WEAK_PIN`.
 * @param {string} pin
 * @param {{ minLength?: number, maxLength?: number, rejectWeak?: boolean }} [options={}]
 * @returns {{ valid: boolean, code: string | null, message: string, isWeak: boolean }}
 */
export function validatePin(pin, options = {}) {
    const minLength =
        typeof options.minLength === 'number' && Number.isFinite(options.minLength) && options.minLength >= 1
            ? Math.floor(options.minLength)
            : AUTH_POLICY.PIN_MIN_LENGTH;
    const maxLength =
        typeof options.maxLength === 'number' && Number.isFinite(options.maxLength) && options.maxLength >= minLength
            ? Math.floor(options.maxLength)
            : AUTH_POLICY.PIN_MAX_LENGTH;
    const rejectWeak = Boolean(options.rejectWeak);

    if (typeof pin !== 'string' || pin.trim().length === 0) {
        return {
            valid: false,
            code: 'PIN_REQUIRED',
            message: 'Vui lòng nhập mã PIN.',
            isWeak: true,
        };
    }

    if (!/^\d+$/.test(pin)) {
        return {
            valid: false,
            code: 'PIN_NON_NUMERIC',
            message: 'Mã PIN chỉ được chứa chữ số từ 0 đến 9.',
            isWeak: true,
        };
    }

    if (pin.length < minLength || pin.length > maxLength) {
        return {
            valid: false,
            code: 'PIN_INVALID_LENGTH',
            message: `Mã PIN phải có từ ${minLength} đến ${maxLength} chữ số.`,
            isWeak: true,
        };
    }

    const isWeak = checkWeakPin(pin);
    if (rejectWeak && isWeak) {
        return {
            valid: false,
            code: 'WEAK_PIN',
            message: 'Mã PIN quá đơn giản hoặc dễ đoán. Vui lòng chọn mã PIN khác.',
            isWeak: true,
        };
    }

    return {
        valid: true,
        code: null,
        message: '',
        isWeak,
    };
}

/**
 * Validates initial PIN creation or PIN change with confirmation matching and weak-PIN rejection.
 *
 * @rule Auth — PIN Setup Validation: Enforces strong PIN policy (`rejectWeak: true`) and requires
 *       `confirmPin` to match `pin` byte-for-byte.
 * @param {string} pin
 * @param {string} confirmPin
 * @param {{ minLength?: number, maxLength?: number, rejectWeak?: boolean }} [options={}]
 * @returns {{ valid: boolean, code: string | null, message: string }}
 */
export function validatePinSetup(pin, confirmPin, options = {}) {
    const baseResult = validatePin(pin, { rejectWeak: true, ...options });
    if (!baseResult.valid) {
        return {
            valid: false,
            code: baseResult.code,
            message: baseResult.message,
        };
    }

    if (typeof confirmPin !== 'string' || pin !== confirmPin) {
        return {
            valid: false,
            code: 'PIN_MISMATCH',
            message: 'Mã PIN xác nhận không khớp.',
        };
    }

    return {
        valid: true,
        code: null,
        message: '',
    };
}

/**
 * Creates a clean, unlocked authentication attempt state.
 *
 * @rule Security — Initial Attempt State: Initializes failed attempts to 0 with no active lockout.
 * @returns {{ failedAttempts: number, lockedUntil: number | null, lastFailedAt: number | null }}
 */
export function createInitialAuthAttemptState() {
    return {
        failedAttempts: 0,
        lockedUntil: null,
        lastFailedAt: null,
    };
}

/**
 * Evaluates whether authentication is currently locked out due to excessive failed attempts.
 *
 * @rule Security — Brute-Force Lockout Evaluation: Blocks authentication while `now < lockedUntil`.
 *       Once `now >= lockedUntil`, treats the previous lockout as expired (`lockExpired: true`)
 *       and resets remaining attempts to `MAX_FAILED_ATTEMPTS`.
 * @param {{ failedAttempts?: number, lockedUntil?: number | null, lastFailedAt?: number | null } | null} attemptState
 * @param {number} [now=Date.now()]
 * @param {typeof AUTH_POLICY} [policy=AUTH_POLICY]
 * @returns {{ isLocked: boolean, remainingMs: number, remainingSeconds: number, failedAttempts: number, remainingAttempts: number, lockExpired: boolean }}
 */
export function evaluateLockoutStatus(attemptState, now = Date.now(), policy = AUTH_POLICY) {
    const safeNow = resolveSafeNow(now);
    const { maxAttempts } = resolveLockoutPolicy(policy);

    const rawLockedUntil = attemptState?.lockedUntil;
    const hasLockedUntil = typeof rawLockedUntil === 'number' && Number.isFinite(rawLockedUntil);
    const rawFailed = attemptState?.failedAttempts;
    const clampedAttempts =
        typeof rawFailed === 'number' && Number.isFinite(rawFailed) && rawFailed > 0
            ? Math.min(maxAttempts, Math.floor(rawFailed))
            : 0;

    if (hasLockedUntil && safeNow < rawLockedUntil) {
        const remainingMs = Math.max(0, rawLockedUntil - safeNow);
        return {
            isLocked: true,
            remainingMs,
            remainingSeconds: Math.ceil(remainingMs / 1000),
            failedAttempts: clampedAttempts || maxAttempts,
            remainingAttempts: 0,
            lockExpired: false,
        };
    }

    if (hasLockedUntil && safeNow >= rawLockedUntil) {
        return {
            isLocked: false,
            remainingMs: 0,
            remainingSeconds: 0,
            failedAttempts: 0,
            remainingAttempts: maxAttempts,
            lockExpired: true,
        };
    }

    const remainingAttempts = Math.max(0, maxAttempts - clampedAttempts);
    return {
        isLocked: false,
        remainingMs: 0,
        remainingSeconds: 0,
        failedAttempts: clampedAttempts,
        remainingAttempts,
        lockExpired: false,
    };
}

/**
 * Records a failed PIN verification attempt and triggers lockout after exceeding the threshold.
 *
 * @rule Security — 5-Attempt Lockout Enforcement: Increments `failedAttempts` by 1 without mutating
 *       input state. Reaching `MAX_FAILED_ATTEMPTS` (default 5) locks further attempts for
 *       `LOCKOUT_DURATION_MS` (default 5 minutes). Calls made while already locked preserve the
 *       existing lock window without shortening or extending it.
 * @param {{ failedAttempts?: number, lockedUntil?: number | null, lastFailedAt?: number | null } | null} attemptState
 * @param {number} [now=Date.now()]
 * @param {typeof AUTH_POLICY} [policy=AUTH_POLICY]
 * @returns {{ state: { failedAttempts: number, lockedUntil: number | null, lastFailedAt: number | null }, isLocked: boolean, remainingAttempts: number, remainingMs: number, justLocked: boolean }}
 */
export function recordFailedAttempt(attemptState, now = Date.now(), policy = AUTH_POLICY) {
    const safeNow = resolveSafeNow(now);
    const { maxAttempts, lockoutDurationMs } = resolveLockoutPolicy(policy);
    const currentStatus = evaluateLockoutStatus(attemptState, safeNow, policy);

    if (currentStatus.isLocked) {
        const preservedLockedUntil =
            typeof attemptState?.lockedUntil === 'number' && Number.isFinite(attemptState.lockedUntil)
                ? attemptState.lockedUntil
                : safeNow + currentStatus.remainingMs;

        return {
            state: {
                failedAttempts: currentStatus.failedAttempts,
                lockedUntil: preservedLockedUntil,
                lastFailedAt:
                    typeof attemptState?.lastFailedAt === 'number' && Number.isFinite(attemptState.lastFailedAt)
                        ? attemptState.lastFailedAt
                        : safeNow,
            },
            isLocked: true,
            remainingAttempts: 0,
            remainingMs: currentStatus.remainingMs,
            justLocked: false,
        };
    }

    const baseAttempts = currentStatus.lockExpired ? 0 : currentStatus.failedAttempts;
    const nextAttempts = baseAttempts + 1;
    const shouldLock = nextAttempts >= maxAttempts;

    const nextState = {
        failedAttempts: nextAttempts,
        lockedUntil: shouldLock ? safeNow + lockoutDurationMs : null,
        lastFailedAt: safeNow,
    };

    return {
        state: nextState,
        isLocked: shouldLock,
        remainingAttempts: shouldLock ? 0 : Math.max(0, maxAttempts - nextAttempts),
        remainingMs: shouldLock ? lockoutDurationMs : 0,
        justLocked: shouldLock,
    };
}

/**
 * Resets authentication attempt tracking after a successful PIN verification.
 *
 * @rule Security — Attempt Reset on Success: Clears all failed-attempt counters and lock timestamps.
 * @returns {{ failedAttempts: number, lockedUntil: number | null, lastFailedAt: number | null }}
 */
export function resetAuthAttempts() {
    return createInitialAuthAttemptState();
}

/**
 * Creates a new authenticated session with a sliding 15-minute expiration window.
 *
 * @rule Security — Session Creation: Starts an authenticated session whose expiry is set to
 *       `now + timeoutMs` (default 15 minutes).
 * @param {number} [now=Date.now()]
 * @param {number} [timeoutMs=AUTH_POLICY.SESSION_TIMEOUT_MS]
 * @returns {{ isAuthenticated: boolean, startedAt: number, lastActivityAt: number, expiresAt: number }}
 */
export function createSession(now = Date.now(), timeoutMs = AUTH_POLICY.SESSION_TIMEOUT_MS) {
    const safeNow = resolveSafeNow(now);
    const safeTimeout =
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
            ? timeoutMs
            : AUTH_POLICY.SESSION_TIMEOUT_MS;

    return {
        isAuthenticated: true,
        startedAt: safeNow,
        lastActivityAt: safeNow,
        expiresAt: safeNow + safeTimeout,
    };
}

/**
 * Evaluates whether a session is active or has expired due to inactivity.
 *
 * @rule Security — 15-Minute Session Timeout: A session expires strictly when
 *       `(now - lastActivityAt) >= timeoutMs` or `now >= expiresAt` (exact boundary included).
 *       Malformed or unauthenticated sessions are always rejected.
 * @param {{ isAuthenticated?: boolean, startedAt?: number | null, lastActivityAt?: number | null, expiresAt?: number | null } | null} session
 * @param {number} [now=Date.now()]
 * @param {number} [timeoutMs=AUTH_POLICY.SESSION_TIMEOUT_MS]
 * @returns {{ isValid: boolean, isExpired: boolean, reason: string | null, remainingMs: number, remainingSeconds: number }}
 */
export function evaluateSessionStatus(session, now = Date.now(), timeoutMs = AUTH_POLICY.SESSION_TIMEOUT_MS) {
    const safeNow = resolveSafeNow(now);
    const safeTimeout =
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
            ? timeoutMs
            : AUTH_POLICY.SESSION_TIMEOUT_MS;

    if (!session || session.isAuthenticated !== true) {
        return {
            isValid: false,
            isExpired: false,
            reason: 'UNAUTHENTICATED',
            remainingMs: 0,
            remainingSeconds: 0,
        };
    }

    if (typeof session.lastActivityAt !== 'number' || !Number.isFinite(session.lastActivityAt)) {
        return {
            isValid: false,
            isExpired: true,
            reason: 'INVALID_SESSION',
            remainingMs: 0,
            remainingSeconds: 0,
        };
    }

    const elapsed = Math.max(0, safeNow - session.lastActivityAt);
    const hasExplicitExpiry = typeof session.expiresAt === 'number' && Number.isFinite(session.expiresAt);
    const expiredByInactivity = elapsed >= safeTimeout;
    const expiredByAbsoluteBound = hasExplicitExpiry && safeNow >= session.expiresAt;

    if (expiredByInactivity || expiredByAbsoluteBound) {
        return {
            isValid: false,
            isExpired: true,
            reason: 'SESSION_EXPIRED',
            remainingMs: 0,
            remainingSeconds: 0,
        };
    }

    const inactivityRemaining = Math.max(0, safeTimeout - elapsed);
    const remainingMs = hasExplicitExpiry
        ? Math.min(inactivityRemaining, Math.max(0, session.expiresAt - safeNow))
        : inactivityRemaining;

    return {
        isValid: true,
        isExpired: false,
        reason: null,
        remainingMs,
        remainingSeconds: Math.ceil(remainingMs / 1000),
    };
}

/**
 * Refreshes an active session's activity timestamp and sliding expiration deadline.
 *
 * @rule Security — Non-Resurrecting Sliding Refresh: Only extends an active, non-expired session.
 *       If the session is already expired or invalid, returns an invalidated session with
 *       `refreshed: false` and never resurrects it.
 * @param {{ isAuthenticated?: boolean, startedAt?: number | null, lastActivityAt?: number | null, expiresAt?: number | null } | null} session
 * @param {number} [now=Date.now()]
 * @param {number} [timeoutMs=AUTH_POLICY.SESSION_TIMEOUT_MS]
 * @returns {{ session: { isAuthenticated: boolean, startedAt: number | null, lastActivityAt: number | null, expiresAt: number | null }, refreshed: boolean, reason: string | null }}
 */
export function touchSession(session, now = Date.now(), timeoutMs = AUTH_POLICY.SESSION_TIMEOUT_MS) {
    const safeNow = resolveSafeNow(now);
    const safeTimeout =
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
            ? timeoutMs
            : AUTH_POLICY.SESSION_TIMEOUT_MS;

    const status = evaluateSessionStatus(session, safeNow, safeTimeout);
    if (!status.isValid) {
        return {
            session: invalidateSession(),
            refreshed: false,
            reason: status.reason,
        };
    }

    return {
        session: {
            isAuthenticated: true,
            startedAt:
                typeof session.startedAt === 'number' && Number.isFinite(session.startedAt)
                    ? session.startedAt
                    : safeNow,
            lastActivityAt: safeNow,
            expiresAt: safeNow + safeTimeout,
        },
        refreshed: true,
        reason: null,
    };
}

/**
 * Returns an explicit logged-out session object.
 *
 * @rule Security — Explicit Session Invalidation: Clears authentication flags and timestamps.
 * @returns {{ isAuthenticated: boolean, startedAt: null, lastActivityAt: null, expiresAt: null }}
 */
export function invalidateSession() {
    return {
        isAuthenticated: false,
        startedAt: null,
        lastActivityAt: null,
        expiresAt: null,
    };
}

export const SECURITY_POLICY = Object.freeze({
    MIN_USERNAME_LENGTH: 3,
    MIN_PASSWORD_LENGTH: 6,
    IDLE_TIMEOUT_MINUTES: 15,
    MAX_FAILED_ATTEMPTS: 5,
    LOCKOUT_DURATION_MINUTES: 5,
});

/**
 * Validates account registration input according to `SECURITY_POLICY`.
 *
 * @rule Auth — Account Setup Validation: Enforces minimum username/password lengths and confirmation match.
 * @param {{ username?: string, password?: string, confirmPassword?: string, recoveryHint?: string }} [payload={}]
 * @returns {{ isValid: boolean, errors: Record<string, string> }}
 */
export function validateAccountSetup({ username, password, confirmPassword, recoveryHint } = {}) {
    const errors = {};
    const cleanUser = typeof username === 'string' ? username.trim() : '';
    const rawPass = typeof password === 'string' ? password : '';
    const rawConfirm = typeof confirmPassword === 'string' ? confirmPassword : '';
    const cleanHint = typeof recoveryHint === 'string' ? recoveryHint.trim() : '';

    if (cleanUser.length < SECURITY_POLICY.MIN_USERNAME_LENGTH) {
        errors.username = `Tên đăng nhập phải có ít nhất ${SECURITY_POLICY.MIN_USERNAME_LENGTH} ký tự.`;
    }
    if (rawPass.length < SECURITY_POLICY.MIN_PASSWORD_LENGTH) {
        errors.password = `Mật khẩu phải có ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.`;
    }
    if (rawPass !== rawConfirm) {
        errors.confirmPassword = 'Mật khẩu xác nhận không khớp.';
    }
    if (cleanHint.length > 120) {
        errors.recoveryHint = 'Gợi ý khôi phục tối đa 120 ký tự.';
    }

    return {
        isValid: Object.keys(errors).length === 0,
        errors,
    };
}

/**
 * Evaluates login lockout state for username/password authentication.
 *
 * @rule Security — Login Lockout Check: Blocks login while `nowTimestamp < lockedUntilTimestamp`.
 * @param {number} failedAttempts
 * @param {number | null | undefined} lockedUntilTimestamp
 * @param {number} [nowTimestamp=Date.now()]
 * @returns {{ isLocked: boolean, remainingMinutes: number, message: string }}
 */
export function evaluateLoginLockoutStatus(
    failedAttempts,
    lockedUntilTimestamp,
    nowTimestamp = Date.now()
) {
    const safeNow = resolveSafeNow(nowTimestamp);
    const hasLock = typeof lockedUntilTimestamp === 'number' && Number.isFinite(lockedUntilTimestamp);

    if (hasLock && safeNow < lockedUntilTimestamp) {
        const remainingMs = Math.max(0, lockedUntilTimestamp - safeNow);
        const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
        return {
            isLocked: true,
            remainingMinutes,
            message: `Tài khoản bị khóa tạm thời. Vui lòng thử lại sau ${remainingMinutes} phút.`,
        };
    }

    return {
        isLocked: false,
        remainingMinutes: 0,
        message: '',
    };
}

/**
 * Computes next failed-attempt count and lockout timestamp on login failure.
 *
 * @rule Security — Login Attempt Escalation: Locks account for `LOCKOUT_DURATION_MINUTES` upon reaching `MAX_FAILED_ATTEMPTS`.
 * @param {number} currentFailedAttempts
 * @param {number} [nowTimestamp=Date.now()]
 * @returns {{ failedAttempts: number, lockedUntil: number | null }}
 */
export function computeNextFailedLoginState(currentFailedAttempts, nowTimestamp = Date.now()) {
    const safeNow = resolveSafeNow(nowTimestamp);
    const prev =
        typeof currentFailedAttempts === 'number' && Number.isFinite(currentFailedAttempts) && currentFailedAttempts > 0
            ? Math.floor(currentFailedAttempts)
            : 0;
    const failedAttempts = prev + 1;
    const lockedUntil =
        failedAttempts >= SECURITY_POLICY.MAX_FAILED_ATTEMPTS
            ? safeNow + SECURITY_POLICY.LOCKOUT_DURATION_MINUTES * 60_000
            : null;

    return { failedAttempts, lockedUntil };
}

/**
 * Determines whether a session timestamp has exceeded `IDLE_TIMEOUT_MINUTES`.
 *
 * @rule Security — Idle Timeout Check: Expires strictly when elapsed inactivity >= 15 minutes.
 * @param {number | null | undefined} lastActivityTimestamp
 * @param {number} [nowTimestamp=Date.now()]
 * @returns {boolean}
 */
export function isUserSessionExpired(lastActivityTimestamp, nowTimestamp = Date.now()) {
    if (typeof lastActivityTimestamp !== 'number' || !Number.isFinite(lastActivityTimestamp)) {
        return true;
    }
    const safeNow = resolveSafeNow(nowTimestamp);
    const timeoutMs = SECURITY_POLICY.IDLE_TIMEOUT_MINUTES * 60_000;
    return safeNow - lastActivityTimestamp >= timeoutMs;
}

