/**
 * Gửi Web Push bằng WebCrypto có sẵn trong Deno, không cần thư viện ngoài.
 * Mã hóa nội dung theo RFC 8291 (aes128gcm), xác thực máy chủ theo RFC 8292 (VAPID).
 */

const encoder = new TextEncoder();

export function fromBase64Url(value) {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
}

export function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

/** `fixed` chỉ dùng khi kiểm tra với bộ số mẫu của RFC. */
export async function encryptPayload(text, p256dh, auth, fixed = {}) {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const receiverPublic = fromBase64Url(p256dh);
  const senderKeys = fixed.keys || (await crypto.subtle.generateKey(curve, true, ['deriveBits']));
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey('raw', senderKeys.publicKey));
  const receiverKey = await crypto.subtle.importKey('raw', receiverPublic, curve, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: receiverKey }, senderKeys.privateKey, 256)
  );

  const ikm = await hkdf(
    fromBase64Url(auth),
    shared,
    concat(encoder.encode('WebPush: info\0'), receiverPublic, senderPublic),
    32
  );
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      concat(encoder.encode(text), new Uint8Array([2]))
    )
  );
  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, recordSize, new Uint8Array([senderPublic.length]), senderPublic, cipher);
}

async function buildVapidHeader(endpoint, vapid) {
  const publicBytes = fromBase64Url(vapid.publicKey);
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: toBase64Url(publicBytes.slice(1, 33)),
      y: toBase64Url(publicBytes.slice(33, 65)),
      d: vapid.privateKey,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const encode = (value) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: vapid.subject,
  })}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(unsigned)
  );
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${vapid.publicKey}`;
}

/**
 * @returns {Promise<'sent'|'gone'|'failed'>} `gone`: máy đã hủy đăng ký, nên xóa khỏi danh sách.
 */
export async function sendWebPush(subscription, payload, vapid) {
  if (!String(subscription.endpoint).startsWith('https://')) return 'gone';
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await buildVapidHeader(subscription.endpoint, vapid),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '1800',
      Urgency: 'high',
    },
    body: await encryptPayload(JSON.stringify(payload), subscription.p256dh, subscription.auth),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return 'sent';
  if (res.status === 404 || res.status === 410) return 'gone';
  console.error(`Máy chủ đẩy trả về ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return 'failed';
}
