/**
 * FinFlow — Web Crypto API Service (PBKDF2-SHA256 + AES-GCM-256).
 * Zero DOM dependencies, zero Node-only APIs, relies strictly on `globalThis.crypto`.
 */

export const CRYPTO_CONFIG = Object.freeze({
    PBKDF2_ITERATIONS: 210_000,
    HASH_ALGORITHM: 'SHA-256',
    CIPHER_ALGORITHM: 'AES-GCM',
    KEY_LENGTH_BITS: 256,
    SALT_BYTES: 16,
    IV_BYTES: 12,
    VERIFIER_DOMAIN: 'FINFLOW_PIN_VERIFIER_V1',
    ENVELOPE_VERSION: 1,
});

const BASE64_CHUNK_SIZE = 8192;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Typed error raised by crypto service operations with stable machine-readable error codes.
 */
export class CryptoServiceError extends Error {
    /**
     * @rule Security — Typed Crypto Errors: Exposes deterministic `.code` identifiers for UI
     *       and storage error handling without leaking raw key material.
     * @param {string} code
     * @param {string} message
     * @param {unknown} [cause]
     */
    constructor(code, message, cause) {
        super(message);
        this.name = 'CryptoServiceError';
        this.code = code;
        if (cause !== undefined) {
            this.cause = cause;
        }
    }
}

/**
 * Checks whether the runtime provides Web Crypto API (`crypto.subtle` and `getRandomValues`).
 *
 * @rule Security — Web Crypto Capability Guard: Verifies both CSPRNG and SubtleCrypto availability
 *       before attempting key derivation or encryption.
 * @returns {boolean}
 */
export function isCryptoSupported() {
    const cryptoObj = globalThis.crypto;
    return Boolean(
        cryptoObj &&
            cryptoObj.subtle &&
            typeof cryptoObj.getRandomValues === 'function' &&
            typeof cryptoObj.subtle.importKey === 'function' &&
            typeof cryptoObj.subtle.deriveBits === 'function' &&
            typeof cryptoObj.subtle.deriveKey === 'function' &&
            typeof cryptoObj.subtle.encrypt === 'function' &&
            typeof cryptoObj.subtle.decrypt === 'function'
    );
}

/**
 * Returns the active Web Crypto instance or throws `CRYPTO_UNAVAILABLE`.
 * @returns {Crypto}
 */
function requireCrypto() {
    if (!isCryptoSupported()) {
        throw new CryptoServiceError(
            'CRYPTO_UNAVAILABLE',
            'Trình duyệt không hỗ trợ Web Crypto API an toàn.'
        );
    }
    return globalThis.crypto;
}

/**
 * Validates that a CryptoKey is an AES-GCM secret key.
 * @param {unknown} key
 * @returns {CryptoKey}
 */
function assertValidAesKey(key) {
    if (
        !key ||
        typeof key !== 'object' ||
        key.type !== 'secret' ||
        key.algorithm?.name !== CRYPTO_CONFIG.CIPHER_ALGORITHM
    ) {
        throw new CryptoServiceError('INVALID_KEY', 'Khóa mã hóa AES-GCM không hợp lệ.');
    }
    return key;
}

/**
 * Generates cryptographically secure random bytes using `crypto.getRandomValues`.
 *
 * @rule Security — CSPRNG Byte Generation: Validates a positive integer byte length and sources
 *       entropy exclusively from `globalThis.crypto.getRandomValues`.
 * @param {number} length
 * @returns {Uint8Array}
 */
export function generateRandomBytes(length) {
    if (typeof length !== 'number' || !Number.isInteger(length) || length <= 0 || length > 65536) {
        throw new CryptoServiceError('INVALID_SECRET', 'Độ dài byte ngẫu nhiên không hợp lệ.');
    }
    const cryptoObj = requireCrypto();
    const buffer = new Uint8Array(length);
    cryptoObj.getRandomValues(buffer);
    return buffer;
}

/**
 * Generates a random base64-encoded salt for PBKDF2 key derivation.
 *
 * @rule Security — Unique Random Salt: Produces 16 random bytes (128 bits) by default encoded as base64.
 * @param {number} [length=CRYPTO_CONFIG.SALT_BYTES]
 * @returns {string}
 */
export function generateSalt(length = CRYPTO_CONFIG.SALT_BYTES) {
    return bytesToBase64(generateRandomBytes(length));
}

/**
 * Generates a fresh random Initialization Vector (IV) for AES-GCM encryption.
 *
 * @rule Security — Unique AES-GCM Nonce: Produces a 12-byte (96-bit) random IV per encryption call.
 * @param {number} [length=CRYPTO_CONFIG.IV_BYTES]
 * @returns {Uint8Array}
 */
export function generateIv(length = CRYPTO_CONFIG.IV_BYTES) {
    return generateRandomBytes(length);
}

/**
 * Converts a `Uint8Array` or `ArrayBuffer` into a base64 string without stack overflow on large payloads.
 *
 * @rule Security — Chunked Base64 Encoding: Processes binary buffers in 8192-byte chunks so large
 *       vault ciphertexts never exceed `Function.prototype.apply` argument limits.
 * @param {Uint8Array | ArrayBuffer} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
    let view;
    if (bytes instanceof Uint8Array) {
        view = bytes;
    } else if (bytes instanceof ArrayBuffer) {
        view = new Uint8Array(bytes);
    } else {
        throw new CryptoServiceError('INVALID_BASE64', 'Dữ liệu nhị phân đầu vào không hợp lệ.');
    }

    let binary = '';
    for (let offset = 0; offset < view.length; offset += BASE64_CHUNK_SIZE) {
        const chunk = view.subarray(offset, offset + BASE64_CHUNK_SIZE);
        binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
}

/**
 * Decodes a base64 string into a `Uint8Array`.
 *
 * @rule Security — Strict Base64 Decoding: Rejects non-strings, blank inputs, and malformed base64
 *       characters with `CryptoServiceError('INVALID_BASE64')`.
 * @param {string} base64
 * @returns {Uint8Array}
 */
export function base64ToBytes(base64) {
    if (typeof base64 !== 'string') {
        throw new CryptoServiceError('INVALID_BASE64', 'Chuỗi base64 không hợp lệ.');
    }
    const trimmed = base64.trim();
    if (trimmed.length === 0 || trimmed.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
        throw new CryptoServiceError('INVALID_BASE64', 'Định dạng chuỗi base64 không hợp lệ.');
    }

    try {
        const binary = atob(trimmed);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    } catch (err) {
        throw new CryptoServiceError('INVALID_BASE64', 'Không thể giải mã chuỗi base64.', err);
    }
}

/**
 * Compares two strings or byte arrays in constant time to prevent timing side-channels.
 *
 * @rule Security — Constant-Time Comparison: Evaluates all positions up to the maximum input length
 *       without short-circuiting on content mismatch.
 * @param {string | Uint8Array} a
 * @param {string | Uint8Array} b
 * @returns {boolean}
 */
export function constantTimeEqual(a, b) {
    if (typeof a === 'string' && typeof b === 'string') {
        const maxLen = Math.max(a.length, b.length);
        let diff = a.length ^ b.length;
        for (let i = 0; i < maxLen; i += 1) {
            const charA = i < a.length ? a.charCodeAt(i) : 0;
            const charB = i < b.length ? b.charCodeAt(i) : 0;
            diff |= charA ^ charB;
        }
        return diff === 0;
    }

    if (a instanceof Uint8Array && b instanceof Uint8Array) {
        const maxLen = Math.max(a.length, b.length);
        let diff = a.length ^ b.length;
        for (let i = 0; i < maxLen; i += 1) {
            const byteA = i < a.length ? a[i] : 0;
            const byteB = i < b.length ? b[i] : 0;
            diff |= byteA ^ byteB;
        }
        return diff === 0;
    }

    return false;
}

/**
 * Generates a collision-resistant identifier using Web Crypto randomness.
 *
 * @rule Security — Unpredictable Record IDs: Uses `crypto.randomUUID()` when available, falling back
 *       to 16 cryptographically random bytes formatted as hexadecimal.
 * @param {string} [prefix='ff']
 * @returns {string}
 */
export function generateSecureId(prefix = 'ff') {
    const safePrefix =
        typeof prefix === 'string' && prefix.trim().length > 0
            ? prefix.trim().replace(/[^a-zA-Z0-9_-]/g, '')
            : 'ff';

    const cryptoObj = globalThis.crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
        const uuid = cryptoObj.randomUUID();
        return safePrefix ? `${safePrefix}_${uuid}` : uuid;
    }

    const bytes = generateRandomBytes(16);
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
        hex += bytes[i].toString(16).padStart(2, '0');
    }
    return safePrefix ? `${safePrefix}_${hex}` : hex;
}

/**
 * Imports a secret string as raw PBKDF2 key material.
 * @param {string} secret
 * @returns {Promise<CryptoKey>}
 */
async function importPbkdf2Material(secret) {
    const cryptoObj = requireCrypto();
    if (typeof secret !== 'string' || secret.length === 0) {
        throw new CryptoServiceError('INVALID_SECRET', 'Mã PIN không được để trống.');
    }
    return cryptoObj.subtle.importKey(
        'raw',
        textEncoder.encode(secret),
        { name: 'PBKDF2' },
        false,
        ['deriveBits', 'deriveKey']
    );
}

/**
 * Derives a domain-separated PBKDF2-SHA256 verifier hash for a PIN.
 *
 * @rule Security — Domain-Separated PIN Hashing: Prepends `VERIFIER_DOMAIN` before PBKDF2-SHA256
 *       derivation (default 210,000 iterations) so the stored PIN verifier cannot be equated with
 *       the AES-GCM vault encryption key derived from the raw PIN and separate data salt.
 * @param {string} pin
 * @param {string | null} [saltBase64=null]
 * @param {number} [iterations=CRYPTO_CONFIG.PBKDF2_ITERATIONS]
 * @returns {Promise<{ hash: string, salt: string, iterations: number, algorithm: string }>}
 */
export async function hashPin(
    pin,
    saltBase64 = null,
    iterations = CRYPTO_CONFIG.PBKDF2_ITERATIONS
) {
    const cryptoObj = requireCrypto();
    if (typeof pin !== 'string' || pin.length === 0) {
        throw new CryptoServiceError('INVALID_SECRET', 'Mã PIN không hợp lệ.');
    }
    if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1) {
        throw new CryptoServiceError('INVALID_SECRET', 'Số vòng lặp PBKDF2 không hợp lệ.');
    }

    const effectiveSalt =
        typeof saltBase64 === 'string' && saltBase64.trim().length > 0
            ? saltBase64.trim()
            : generateSalt(CRYPTO_CONFIG.SALT_BYTES);
    const saltBytes = base64ToBytes(effectiveSalt);

    const keyMaterial = await importPbkdf2Material(`${CRYPTO_CONFIG.VERIFIER_DOMAIN}:${pin}`);
    const derivedBits = await cryptoObj.subtle.deriveBits(
        {
            name: 'PBKDF2',
            salt: saltBytes,
            iterations,
            hash: CRYPTO_CONFIG.HASH_ALGORITHM,
        },
        keyMaterial,
        CRYPTO_CONFIG.KEY_LENGTH_BITS
    );

    return {
        hash: bytesToBase64(derivedBits),
        salt: effectiveSalt,
        iterations,
        algorithm: 'PBKDF2-SHA256',
    };
}

/**
 * Verifies a candidate PIN against a stored PBKDF2 verifier in constant time.
 *
 * @rule Security — Constant-Time PIN Verification: Re-computes the PBKDF2 verifier using the
 *       stored salt and iteration count and compares hashes via `constantTimeEqual`. Returns
 *       `false` cleanly on malformed inputs without throwing.
 * @param {string} pin
 * @param {{ hash?: string, salt?: string, iterations?: number } | null | undefined} storedVerifier
 * @returns {Promise<boolean>}
 */
export async function verifyPinHash(pin, storedVerifier) {
    if (
        !isCryptoSupported() ||
        typeof pin !== 'string' ||
        pin.length === 0 ||
        !storedVerifier ||
        typeof storedVerifier !== 'object' ||
        typeof storedVerifier.hash !== 'string' ||
        typeof storedVerifier.salt !== 'string' ||
        typeof storedVerifier.iterations !== 'number' ||
        !Number.isInteger(storedVerifier.iterations) ||
        storedVerifier.iterations < 1
    ) {
        return false;
    }

    try {
        const candidate = await hashPin(pin, storedVerifier.salt, storedVerifier.iterations);
        return constantTimeEqual(candidate.hash, storedVerifier.hash);
    } catch {
        return false;
    }
}

/**
 * Derives a non-extractable AES-GCM 256-bit CryptoKey from a user PIN and data salt.
 *
 * @rule Security — Non-Extractable Vault Key Derivation: Uses PBKDF2-SHA256 to derive an
 *       `extractable: false` AES-GCM-256 `CryptoKey` limited to `['encrypt', 'decrypt']`.
 * @param {string} pin
 * @param {string} saltBase64
 * @param {number} [iterations=CRYPTO_CONFIG.PBKDF2_ITERATIONS]
 * @returns {Promise<CryptoKey>}
 */
export async function deriveEncryptionKey(
    pin,
    saltBase64,
    iterations = CRYPTO_CONFIG.PBKDF2_ITERATIONS
) {
    const cryptoObj = requireCrypto();
    if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1) {
        throw new CryptoServiceError('INVALID_SECRET', 'Số vòng lặp PBKDF2 không hợp lệ.');
    }

    const saltBytes = base64ToBytes(saltBase64);
    if (saltBytes.length === 0) {
        throw new CryptoServiceError('INVALID_SECRET', 'Salt mã hóa không được rỗng.');
    }

    const keyMaterial = await importPbkdf2Material(pin);
    return cryptoObj.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: saltBytes,
            iterations,
            hash: CRYPTO_CONFIG.HASH_ALGORITHM,
        },
        keyMaterial,
        {
            name: CRYPTO_CONFIG.CIPHER_ALGORITHM,
            length: CRYPTO_CONFIG.KEY_LENGTH_BITS,
        },
        false,
        ['encrypt', 'decrypt']
    );
}

/**
 * Encrypts a JSON-serializable payload with AES-GCM-256 using a fresh random 12-byte IV.
 *
 * @rule Security — Authenticated Encryption Envelope: Serializes `data` as UTF-8 JSON, generates
 *       a fresh 96-bit random IV per call, and returns `{ v: 1, alg: 'AES-GCM', iv, ct }`.
 * @param {unknown} data
 * @param {CryptoKey} key
 * @returns {Promise<{ v: number, alg: string, iv: string, ct: string }>}
 */
export async function encryptData(data, key) {
    const cryptoObj = requireCrypto();
    const aesKey = assertValidAesKey(key);

    if (data === undefined) {
        throw new CryptoServiceError('INVALID_PLAINTEXT', 'Dữ liệu cần mã hóa không được undefined.');
    }

    let serialized;
    try {
        serialized = JSON.stringify(data);
    } catch (err) {
        throw new CryptoServiceError('INVALID_PLAINTEXT', 'Không thể tuần tự hóa dữ liệu thành JSON.', err);
    }

    if (typeof serialized !== 'string') {
        throw new CryptoServiceError('INVALID_PLAINTEXT', 'Dữ liệu không thể tuần tự hóa thành JSON.');
    }

    const iv = generateIv(CRYPTO_CONFIG.IV_BYTES);
    const plaintextBytes = textEncoder.encode(serialized);

    try {
        const cipherBuffer = await cryptoObj.subtle.encrypt(
            {
                name: CRYPTO_CONFIG.CIPHER_ALGORITHM,
                iv,
            },
            aesKey,
            plaintextBytes
        );

        return {
            v: CRYPTO_CONFIG.ENVELOPE_VERSION,
            alg: CRYPTO_CONFIG.CIPHER_ALGORITHM,
            iv: bytesToBase64(iv),
            ct: bytesToBase64(new Uint8Array(cipherBuffer)),
        };
    } catch (err) {
        throw new CryptoServiceError('ENCRYPTION_FAILED', 'Mã hóa dữ liệu thất bại.', err);
    }
}

/**
 * Decrypts and verifies an AES-GCM envelope back into its original JavaScript value.
 *
 * @rule Security — Authenticated Decryption & Tamper Rejection: Validates envelope structure and
 *       12-byte IV before AES-GCM decryption. Wrong keys or tampered ciphertexts/IVs fail with
 *       `CryptoServiceError('DECRYPTION_FAILED')`.
 * @param {{ v?: number, alg?: string, iv?: string, ct?: string } | null | undefined} envelope
 * @param {CryptoKey} key
 * @returns {Promise<any>}
 */
export async function decryptData(envelope, key) {
    const cryptoObj = requireCrypto();
    const aesKey = assertValidAesKey(key);

    if (
        !envelope ||
        typeof envelope !== 'object' ||
        envelope.v !== CRYPTO_CONFIG.ENVELOPE_VERSION ||
        envelope.alg !== CRYPTO_CONFIG.CIPHER_ALGORITHM ||
        typeof envelope.iv !== 'string' ||
        typeof envelope.ct !== 'string'
    ) {
        throw new CryptoServiceError('INVALID_ENVELOPE', 'Cấu trúc gói dữ liệu mã hóa không hợp lệ.');
    }

    let ivBytes;
    let cipherBytes;
    try {
        ivBytes = base64ToBytes(envelope.iv);
        cipherBytes = base64ToBytes(envelope.ct);
    } catch (err) {
        throw new CryptoServiceError('INVALID_ENVELOPE', 'Gói dữ liệu mã hóa bị hỏng base64.', err);
    }

    if (ivBytes.length !== CRYPTO_CONFIG.IV_BYTES || cipherBytes.length === 0) {
        throw new CryptoServiceError('INVALID_ENVELOPE', 'IV hoặc ciphertext có độ dài không hợp lệ.');
    }

    try {
        const plainBuffer = await cryptoObj.subtle.decrypt(
            {
                name: CRYPTO_CONFIG.CIPHER_ALGORITHM,
                iv: ivBytes,
            },
            aesKey,
            cipherBytes
        );
        const jsonText = textDecoder.decode(new Uint8Array(plainBuffer));
        return JSON.parse(jsonText);
    } catch (err) {
        throw new CryptoServiceError(
            'DECRYPTION_FAILED',
            'Giải mã thất bại: sai mã PIN hoặc dữ liệu đã bị thay đổi.',
            err
        );
    }
}

/**
 * Convenience wrapper that derives a key from `pin` and encrypts `data` into a self-contained envelope.
 *
 * @rule Security — Standalone PIN Encryption: Binds KDF metadata (`kdf`, `iterations`, `salt`)
 *       into the encrypted envelope for portable self-contained decryption.
 * @param {unknown} data
 * @param {string} pin
 * @param {string | null} [saltBase64=null]
 * @param {number} [iterations=CRYPTO_CONFIG.PBKDF2_ITERATIONS]
 * @returns {Promise<{ v: number, alg: string, iv: string, ct: string, kdf: string, iterations: number, salt: string }>}
 */
export async function encryptWithPin(
    data,
    pin,
    saltBase64 = null,
    iterations = CRYPTO_CONFIG.PBKDF2_ITERATIONS
) {
    const salt =
        typeof saltBase64 === 'string' && saltBase64.trim().length > 0
            ? saltBase64.trim()
            : generateSalt(CRYPTO_CONFIG.SALT_BYTES);
    const key = await deriveEncryptionKey(pin, salt, iterations);
    const envelope = await encryptData(data, key);
    return {
        ...envelope,
        kdf: 'PBKDF2-SHA256',
        iterations,
        salt,
    };
}

/**
 * Convenience wrapper that derives the key from a self-contained PIN envelope and decrypts it.
 *
 * @rule Security — Standalone PIN Decryption: Validates embedded KDF salt/iterations before
 *       deriving the key and decrypting via `decryptData`.
 * @param {{ v?: number, alg?: string, iv?: string, ct?: string, salt?: string, iterations?: number } | null | undefined} envelope
 * @param {string} pin
 * @returns {Promise<any>}
 */
export async function decryptWithPin(envelope, pin) {
    if (
        !envelope ||
        typeof envelope !== 'object' ||
        typeof envelope.salt !== 'string' ||
        typeof envelope.iterations !== 'number' ||
        !Number.isInteger(envelope.iterations) ||
        envelope.iterations < 1
    ) {
        throw new CryptoServiceError('INVALID_ENVELOPE', 'Thiếu thông tin KDF trong gói mã hóa.');
    }

    const key = await deriveEncryptionKey(pin, envelope.salt, envelope.iterations);
    return decryptData(envelope, key);
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest of a UTF-8 string.
 *
 * @rule Security — SHA-256 Digest: Uses Web Crypto `subtle.digest` with zero external dependencies.
 * @param {string} plainText
 * @returns {Promise<string>}
 */
export async function hashTextSHA256(plainText) {
    const cryptoObj = requireCrypto();
    const bytes = textEncoder.encode(String(plainText ?? ''));
    const digest = await cryptoObj.subtle.digest(CRYPTO_CONFIG.HASH_ALGORITHM, bytes);
    const view = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < view.length; i += 1) {
        hex += view[i].toString(16).padStart(2, '0');
    }
    return hex;
}

/**
 * Encrypts a JSON-serializable object using a user password and returns a serialized envelope string.
 *
 * @rule Security — Portable Password Encryption: Wraps `encryptWithPin` into JSON string output.
 * @param {unknown} dataObj
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function encryptJsonWithPassword(dataObj, password) {
    const envelope = await encryptWithPin(dataObj, String(password ?? ''));
    return JSON.stringify(envelope);
}

/**
 * Decrypts a serialized AES-GCM JSON payload back into its original JavaScript object.
 *
 * @rule Security — Portable Password Decryption: Parses envelope JSON and delegates to `decryptWithPin`.
 * @param {string | object} encryptedPayloadString
 * @param {string} password
 * @returns {Promise<any>}
 */
export async function decryptJsonWithPassword(encryptedPayloadString, password) {
    let envelope = encryptedPayloadString;
    if (typeof encryptedPayloadString === 'string') {
        try {
            envelope = JSON.parse(encryptedPayloadString);
        } catch (err) {
            throw new CryptoServiceError('INVALID_ENVELOPE', 'Tệp sao lưu không phải định dạng JSON hợp lệ.', err);
        }
    }
    return decryptWithPin(envelope, String(password ?? ''));
}

