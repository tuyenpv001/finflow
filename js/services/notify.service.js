/**
 * Personal Life OS — Notification & Web Push Service.
 * Kết nối Supabase (`os_notifications`, `os_push_subscriptions`, `os_notify_settings`)
 * và điều phối Service Worker / PushManager cho PWA.
 */

import { supabase, isSupabaseConfigured } from '../config/supabase.config.js';
import {
  NOTIFY_APP_IDS,
  buildDedupeKey,
  normalizeNotifySettings,
  normalizeTimeHHMM,
  urlBase64ToUint8Array,
} from '../rules/notify.rules.js';

/**
 * VAPID Public Key cho Web Push (Base64URL).
 * Hướng dẫn cấu hình:
 * 1. Chạy `npx web-push generate-vapid-keys` để tạo cặp Public/Private Key.
 * 2. Dán Public Key vào hằng số `VAPID_PUBLIC_KEY` bên dưới.
 * 3. Lưu Private Key vào Supabase Edge Function Secrets khi triển khai push server.
 * Lưu ý: Khi để trống, tính năng In-App vẫn chạy bình thường và UI sẽ báo nhẹ khi bật Web Push.
 */
export const VAPID_PUBLIC_KEY = '';

const NOTIFY_TABLES = Object.freeze({
  NOTIFICATIONS: 'os_notifications',
  PUSH_SUBSCRIPTIONS: 'os_push_subscriptions',
  NOTIFY_SETTINGS: 'os_notify_settings',
});

const APP_ID_SET = new Set(NOTIFY_APP_IDS);

async function getClientAndUser() {
  if (!isSupabaseConfigured() || !supabase) {
    throw new Error('Chưa cấu hình Supabase cho hệ thống thông báo.');
  }
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) {
    throw new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  }
  return { client: supabase, userId: data.user.id };
}

function arrayBufferToBase64(buffer) {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof globalThis.btoa === 'function') {
    return globalThis.btoa(binary);
  }
  return '';
}

function extractSubscriptionKeys(subscription) {
  const json = typeof subscription?.toJSON === 'function' ? subscription.toJSON() : {};
  const keys = json?.keys && typeof json.keys === 'object' ? json.keys : {};
  const p256dh =
    keys.p256dh ||
    (typeof subscription?.getKey === 'function'
      ? arrayBufferToBase64(subscription.getKey('p256dh'))
      : '');
  const auth =
    keys.auth ||
    (typeof subscription?.getKey === 'function'
      ? arrayBufferToBase64(subscription.getKey('auth'))
      : '');

  return {
    endpoint: typeof subscription?.endpoint === 'string' ? subscription.endpoint : '',
    p256dh: String(p256dh || ''),
    auth: String(auth || ''),
  };
}

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  const mediaMatch =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(window.navigator?.standalone);
  return Boolean(mediaMatch || iosStandalone);
}

function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAppleMobile = /iPad|iPhone|iPod/i.test(ua);
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isAppleMobile || isIpadOs;
}

function detectDeviceName() {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  const standalone = isStandaloneMode();

  if (isIosDevice()) {
    return standalone ? 'iOS PWA' : 'iOS Safari';
  }
  if (/Android/i.test(ua)) {
    const browser = /EdgA/i.test(ua)
      ? 'Edge'
      : /Firefox/i.test(ua)
        ? 'Firefox'
        : 'Chrome';
    return standalone ? `Android PWA (${browser})` : `Android ${browser}`;
  }
  const os = /Mac OS X/i.test(ua)
    ? 'macOS'
    : /Windows/i.test(ua)
      ? 'Windows'
      : /Linux/i.test(ua)
        ? 'Linux'
        : 'Desktop';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Firefox\//i.test(ua)
      ? 'Firefox'
      : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
        ? 'Safari'
        : 'Chrome';
  return `${os} ${browser}`;
}

/**
 * Lấy danh sách thông báo của người dùng hiện tại (mới nhất trước).
 * @param {{ limit?: number }} [options={}]
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
export async function fetchNotifications(options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 50;
  const { client, userId } = await getClientAndUser();

  const { data, error } = await client
    .from(NOTIFY_TABLES.NOTIFICATIONS)
    .select('*')
    .eq('user_id', userId)
    .order('scheduled_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(`Không thể tải thông báo: ${error.message}`);
  }
  return Array.isArray(data) ? data : [];
}

/**
 * Đếm số lượng thông báo chưa đọc của người dùng hiện tại.
 * Trả về 0 an toàn nếu chưa đăng nhập hoặc chưa cấu hình Supabase.
 * @returns {Promise<number>}
 */
export async function getUnreadCount() {
  if (!isSupabaseConfigured() || !supabase) return 0;
  try {
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData?.user?.id;
    if (!userId) return 0;

    const { count, error } = await supabase
      .from(NOTIFY_TABLES.NOTIFICATIONS)
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('is_read', false);

    if (error) return 0;
    return typeof count === 'number' && Number.isFinite(count) ? count : 0;
  } catch {
    return 0;
  }
}

/**
 * Tạo hoặc upsert thông báo mới theo `(user_id, dedupe_key)`.
 * @param {{
 *   app_id?: string,
 *   type?: string,
 *   dedupe_key?: string,
 *   source_id?: string | number,
 *   date_str?: string,
 *   title: string,
 *   body?: string,
 *   action_payload?: Record<string, unknown>,
 *   scheduled_at?: string
 * }} payload
 * @returns {Promise<Record<string, unknown>>}
 */
export async function createNotification(payload) {
  const { client, userId } = await getClientAndUser();
  const safeAppId = APP_ID_SET.has(payload?.app_id) ? payload.app_id : 'os';
  const safeType =
    typeof payload?.type === 'string' && payload.type.trim()
      ? payload.type.trim()
      : 'general';
  const safeTitle =
    typeof payload?.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : 'Thông báo Personal Life OS';
  const safeBody = typeof payload?.body === 'string' ? payload.body.trim() : '';
  const dedupeKey =
    typeof payload?.dedupe_key === 'string' && payload.dedupe_key.trim()
      ? payload.dedupe_key.trim()
      : buildDedupeKey(
          safeAppId,
          safeType,
          payload?.source_id || String(Date.now()),
          payload?.date_str || ''
        );

  const row = {
    user_id: userId,
    app_id: safeAppId,
    type: safeType,
    dedupe_key: dedupeKey,
    title: safeTitle,
    body: safeBody,
    action_payload:
      payload?.action_payload && typeof payload.action_payload === 'object'
        ? payload.action_payload
        : {},
    is_read: false,
    scheduled_at: payload?.scheduled_at || new Date().toISOString(),
  };

  const { data, error } = await client
    .from(NOTIFY_TABLES.NOTIFICATIONS)
    .upsert(row, { onConflict: 'user_id,dedupe_key' })
    .select()
    .single();

  if (error) {
    throw new Error(`Không thể tạo thông báo: ${error.message}`);
  }
  return data;
}

/**
 * Đánh dấu một thông báo là đã đọc.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function markAsRead(id) {
  if (!id) return;
  const { client, userId } = await getClientAndUser();

  const { error } = await client
    .from(NOTIFY_TABLES.NOTIFICATIONS)
    .update({ is_read: true })
    .eq('id', id)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Không thể đánh dấu đã đọc: ${error.message}`);
  }
}

/**
 * Đánh dấu toàn bộ thông báo chưa đọc là đã đọc.
 * @returns {Promise<void>}
 */
export async function markAllAsRead() {
  const { client, userId } = await getClientAndUser();

  const { error } = await client
    .from(NOTIFY_TABLES.NOTIFICATIONS)
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  if (error) {
    throw new Error(`Không thể đánh dấu tất cả đã đọc: ${error.message}`);
  }
}

/**
 * Lấy cấu hình thông báo cá nhân từ `os_notify_settings`.
 * @returns {Promise<ReturnType<typeof normalizeNotifySettings>>}
 */
export async function getNotifySettings() {
  const { client, userId } = await getClientAndUser();

  const { data, error } = await client
    .from(NOTIFY_TABLES.NOTIFY_SETTINGS)
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Không thể tải cài đặt thông báo: ${error.message}`);
  }
  return normalizeNotifySettings(data);
}

/**
 * Lưu cấu hình thông báo cá nhân vào `os_notify_settings`.
 * @param {Record<string, unknown>} settings
 * @returns {Promise<ReturnType<typeof normalizeNotifySettings>>}
 */
export async function saveNotifySettings(settings) {
  const { client, userId } = await getClientAndUser();
  const normalized = normalizeNotifySettings(settings);

  const row = {
    user_id: userId,
    web_push_enabled: normalized.web_push_enabled,
    telegram_enabled: normalized.telegram_enabled,
    telegram_chat_id: normalized.telegram_chat_id || null,
    quiet_start: `${normalizeTimeHHMM(normalized.quiet_start, '22:30')}:00`,
    quiet_end: `${normalizeTimeHHMM(normalized.quiet_end, '07:00')}:00`,
    app_preferences: normalized.app_preferences,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await client
    .from(NOTIFY_TABLES.NOTIFY_SETTINGS)
    .upsert(row, { onConflict: 'user_id' })
    .select()
    .single();

  if (error) {
    throw new Error(`Không thể lưu cài đặt thông báo: ${error.message}`);
  }
  return normalizeNotifySettings(data);
}

/**
 * Kiểm tra khả năng hỗ trợ Web Push của trình duyệt hiện tại.
 */
export function getWebPushSupportStatus() {
  const hasServiceWorker =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const hasPushManager =
    typeof window !== 'undefined' && 'PushManager' in window;
  const hasNotification =
    typeof window !== 'undefined' && 'Notification' in window;

  return {
    supported: Boolean(hasServiceWorker && hasPushManager && hasNotification),
    hasServiceWorker,
    hasPushManager,
    hasNotification,
    permission: hasNotification ? window.Notification.permission : 'unsupported',
    isIos: isIosDevice(),
    isStandalone: isStandaloneMode(),
    hasVapidKey: Boolean(typeof VAPID_PUBLIC_KEY === 'string' && VAPID_PUBLIC_KEY.trim()),
  };
}

/**
 * Đăng ký Service Worker `./sw.js` dùng đường dẫn tương đối cho GitHub Pages.
 * @returns {Promise<ServiceWorkerRegistration | null>}
 */
export async function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
    });
    return registration;
  } catch (err) {
    console.warn('[Life OS] Không thể đăng ký Service Worker:', err);
    return null;
  }
}

/**
 * Đăng ký nhận Web Push và lưu subscription vào `os_push_subscriptions`.
 * Không crash nếu `VAPID_PUBLIC_KEY` chưa được điền.
 * @returns {Promise<{ ok: boolean, code?: string, message?: string, deviceName?: string }>}
 */
export async function subscribeWebPush() {
  const support = getWebPushSupportStatus();

  if (!support.supported) {
    const iosHint =
      support.isIos && !support.isStandalone
        ? ' Trên iOS, hãy mở bằng Safari → Chia sẻ → Thêm vào Màn hình chính trước.'
        : '';
    return {
      ok: false,
      code: 'UNSUPPORTED',
      message: `Trình duyệt hiện tại chưa hỗ trợ Web Push.${iosHint}`,
    };
  }

  if (!support.hasVapidKey) {
    return {
      ok: false,
      code: 'MISSING_VAPID_KEY',
      message:
        'Chưa điền VAPID_PUBLIC_KEY trong js/services/notify.service.js. Vui lòng cấu hình key để kích hoạt Web Push.',
    };
  }

  let permission = window.Notification.permission;
  if (permission === 'default') {
    permission = await window.Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      message:
        'Bạn chưa cấp quyền thông báo cho trình duyệt. Hãy bật lại quyền Thông báo trong cài đặt trình duyệt.',
    };
  }

  const reg = (await registerServiceWorker()) || (await navigator.serviceWorker.ready);
  if (!reg?.pushManager) {
    return {
      ok: false,
      code: 'NO_PUSH_MANAGER',
      message: 'Service Worker chưa sẵn sàng để tạo Push Subscription.',
    };
  }

  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    const applicationServerKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY.trim());
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  const keys = extractSubscriptionKeys(subscription);
  if (!keys.endpoint || !keys.p256dh || !keys.auth) {
    throw new Error('Dữ liệu PushSubscription không đầy đủ.');
  }

  const { client, userId } = await getClientAndUser();
  const deviceName = detectDeviceName();

  const { error: subError } = await client
    .from(NOTIFY_TABLES.PUSH_SUBSCRIPTIONS)
    .upsert(
      {
        user_id: userId,
        endpoint: keys.endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        device_name: deviceName,
      },
      { onConflict: 'endpoint' }
    );

  if (subError) {
    throw new Error(`Không thể lưu thiết bị Web Push: ${subError.message}`);
  }

  const currentSettings = await getNotifySettings().catch(() => normalizeNotifySettings(null));
  await saveNotifySettings({ ...currentSettings, web_push_enabled: true });

  return {
    ok: true,
    deviceName,
    message: `Đã bật Web Push trên ${deviceName}.`,
  };
}

/**
 * Hủy đăng ký Web Push của thiết bị hiện tại và xóa khỏi `os_push_subscriptions`.
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function unsubscribeWebPush() {
  let endpointToDelete = '';

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg =
        (await navigator.serviceWorker.getRegistration('./')) ||
        (await navigator.serviceWorker.ready);
      const subscription = await reg?.pushManager?.getSubscription();
      if (subscription) {
        endpointToDelete = subscription.endpoint || '';
        await subscription.unsubscribe();
      }
    } catch (err) {
      console.warn('[Life OS] Lỗi khi hủy PushSubscription cục bộ:', err);
    }
  }

  const { client, userId } = await getClientAndUser();

  if (endpointToDelete) {
    await client
      .from(NOTIFY_TABLES.PUSH_SUBSCRIPTIONS)
      .delete()
      .eq('user_id', userId)
      .eq('endpoint', endpointToDelete);
  }

  const currentSettings = await getNotifySettings().catch(() => normalizeNotifySettings(null));
  await saveNotifySettings({ ...currentSettings, web_push_enabled: false });

  return {
    ok: true,
    message: 'Đã tắt Web Push trên thiết bị này.',
  };
}

