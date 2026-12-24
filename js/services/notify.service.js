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
 * Khóa riêng tương ứng nằm trong Secrets của Edge Function `send-reminders` (xem README mục 6).
 * Đổi khóa này thì phải đổi cả khóa riêng; các máy đã bật sẽ tự đăng ký lại khi mở ứng dụng.
 */
export const VAPID_PUBLIC_KEY =
  'BCU3_GHxHbeZL5OHuXi402DHVtDLe9MurAbXjB6qMpq8MJnj0jN0FALzDWfxp2uZzH-dAFoQzbqKygo96M1h3E8';

const NOTIFY_TABLES = Object.freeze({
  NOTIFICATIONS: 'os_notifications',
  PUSH_SUBSCRIPTIONS: 'os_push_subscriptions',
  NOTIFY_SETTINGS: 'os_notify_settings',
});

const APP_ID_SET = new Set(NOTIFY_APP_IDS);

/** Bật/tắt nhắc việc là chuyện của từng máy, nên lưu tại máy. */
const DEVICE_NOTIFY_KEY = 'life-os:device-notify';

function setDeviceNotifyFlag(isOn) {
  try {
    if (isOn) window.localStorage.setItem(DEVICE_NOTIFY_KEY, 'on');
    else window.localStorage.removeItem(DEVICE_NOTIFY_KEY);
  } catch {
    // Trình duyệt chặn lưu trữ: coi như chưa bật.
  }
}

/** Máy này đã bật nhắc việc và trình duyệt vẫn còn cho phép hay không. */
export function isDeviceNotifyEnabled() {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  try {
    return (
      window.Notification.permission === 'granted' &&
      window.localStorage.getItem(DEVICE_NOTIFY_KEY) === 'on'
    );
  } catch {
    return false;
  }
}

/**
 * Hiện một thông báo của hệ điều hành ngay trên máy này.
 * Phải đi qua Service Worker vì Chrome Android và iOS không cho dùng `new Notification()`.
 */
async function showDeviceNotification(row) {
  try {
    const reg = await registerServiceWorker();
    if (!reg) return false;
    await navigator.serviceWorker.ready;
    await reg.showNotification(row.title, {
      body: row.body || '',
      tag: row.dedupe_key,
      data: { action_payload: row.action_payload || {} },
    });
    return true;
  } catch (err) {
    console.warn('[Life OS] Không thể hiện thông báo trên máy:', err);
    return false;
  }
}

async function getDeviceEndpoint() {
  try {
    const reg = await navigator.serviceWorker.getRegistration('./');
    const subscription = await reg?.pushManager?.getSubscription();
    return subscription?.endpoint || '';
  } catch {
    return '';
  }
}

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
 * Tạo thông báo mới theo `(user_id, dedupe_key)` và hiện lên máy này nếu đã bật nhắc việc.
 * Trả về `null` khi thông báo đã có sẵn, để không báo lại và không làm mất trạng thái đã đọc.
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
 * @returns {Promise<Record<string, unknown> | null>}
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

  const showHere = isDeviceNotifyEnabled();
  const endpoint = showHere ? await getDeviceEndpoint() : '';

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
    // Máy chủ bỏ qua `shown_on` để máy này không bị báo hai lần.
    channels_sent: { web_push: false, telegram: false, ...(endpoint ? { shown_on: endpoint } : {}) },
    scheduled_at: payload?.scheduled_at || new Date().toISOString(),
  };

  const { data, error } = await client
    .from(NOTIFY_TABLES.NOTIFICATIONS)
    .upsert(row, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true })
    .select();

  if (error) {
    throw new Error(`Không thể tạo thông báo: ${error.message}`);
  }
  const created = Array.isArray(data) ? data[0] : null;
  if (!created) return null;
  if (showHere) await showDeviceNotification(created);
  return created;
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

async function saveWebPushFlag(isOn) {
  const { client, userId } = await getClientAndUser();
  const { error } = await client
    .from(NOTIFY_TABLES.NOTIFY_SETTINGS)
    .upsert(
      { user_id: userId, web_push_enabled: isOn, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    );
  if (error) throw new Error(`Không thể lưu cài đặt thông báo: ${error.message}`);
}

async function savePushSubscription(subscription) {
  const keys = extractSubscriptionKeys(subscription);
  if (!keys.endpoint || !keys.p256dh || !keys.auth) {
    throw new Error('Trình duyệt trả về đăng ký thông báo không đầy đủ.');
  }
  const { client, userId } = await getClientAndUser();
  const { error } = await client.from(NOTIFY_TABLES.PUSH_SUBSCRIPTIONS).upsert(
    {
      user_id: userId,
      endpoint: keys.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      device_name: detectDeviceName(),
    },
    { onConflict: 'endpoint' }
  );
  if (error) throw new Error(`Không thể lưu thiết bị nhận thông báo: ${error.message}`);
}

/** Đăng ký máy này với máy chủ đẩy của trình duyệt rồi lưu lại để Edge Function gửi tới. */
async function registerPushDevice() {
  const support = getWebPushSupportStatus();
  if (!support.supported || !support.hasVapidKey) {
    throw new Error('Trình duyệt này không hỗ trợ nhận thông báo khi đã đóng ứng dụng.');
  }
  const reg = await registerServiceWorker();
  if (!reg?.pushManager) throw new Error('Service Worker chưa sẵn sàng.');
  await navigator.serviceWorker.ready;

  const applicationServerKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY.trim());
  const subscribe = () =>
    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });

  let subscription = await reg.pushManager.getSubscription();
  const currentKey = subscription?.options?.applicationServerKey;
  if (currentKey && arrayBufferToBase64(currentKey) !== arrayBufferToBase64(applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (!subscription) subscription = await subscribe();

  try {
    await savePushSubscription(subscription);
  } catch {
    // Địa chỉ cũ có thể thuộc tài khoản khác từng đăng nhập trên máy này: xin địa chỉ mới.
    await subscription.unsubscribe();
    await savePushSubscription(await subscribe());
  }
}

/**
 * Bật nhắc việc trên máy này. Gọi trực tiếp từ thao tác chạm để trình duyệt cho hỏi quyền.
 * @returns {Promise<{ ok: boolean, code?: string, message: string, pushReady?: boolean }>}
 */
export async function subscribeWebPush() {
  const support = getWebPushSupportStatus();

  if (!support.hasNotification || !support.hasServiceWorker) {
    return {
      ok: false,
      code: 'UNSUPPORTED',
      message:
        support.isIos && !support.isStandalone
          ? 'Trên iPhone, hãy mở bằng Safari, bấm Chia sẻ rồi Thêm vào Màn hình chính, sau đó bật lại từ biểu tượng mới.'
          : 'Trình duyệt này không hỗ trợ thông báo.',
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
        permission === 'denied'
          ? 'Trình duyệt đang chặn thông báo của trang này. Mở cài đặt trang web, cho phép Thông báo rồi thử lại.'
          : 'Bạn chưa cho phép thông báo.',
    };
  }

  setDeviceNotifyFlag(true);
  try {
    await registerPushDevice();
    await saveWebPushFlag(true);
    return { ok: true, pushReady: true, message: 'Đã bật nhắc việc trên máy này.' };
  } catch (err) {
    console.warn('[Life OS] Không đăng ký được thông báo đẩy:', err);
    return {
      ok: true,
      pushReady: false,
      message: 'Đã bật, nhưng máy này chỉ được nhắc khi ứng dụng đang mở.',
    };
  }
}

/** Làm mới đăng ký khi mở ứng dụng, vì trình duyệt có thể tự đổi địa chỉ nhận. */
export async function refreshPushDevice() {
  if (!isDeviceNotifyEnabled()) return;
  try {
    await registerPushDevice();
  } catch (err) {
    console.warn('[Life OS] Không làm mới được đăng ký thông báo đẩy:', err);
  }
}

/**
 * Tắt nhắc việc trên máy này; các máy khác vẫn nhận bình thường.
 * @returns {Promise<{ ok: boolean, message: string, hasOtherDevices: boolean }>}
 */
export async function unsubscribeWebPush() {
  setDeviceNotifyFlag(false);

  const endpoint = await getDeviceEndpoint();
  if (endpoint) {
    const reg = await navigator.serviceWorker.getRegistration('./');
    const subscription = await reg?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  }

  const { client, userId } = await getClientAndUser();
  if (endpoint) {
    await client
      .from(NOTIFY_TABLES.PUSH_SUBSCRIPTIONS)
      .delete()
      .eq('user_id', userId)
      .eq('endpoint', endpoint);
  }

  const { data } = await client
    .from(NOTIFY_TABLES.PUSH_SUBSCRIPTIONS)
    .select('id')
    .eq('user_id', userId);
  const hasOtherDevices = Array.isArray(data) && data.length > 0;
  await saveWebPushFlag(hasOtherDevices);

  return { ok: true, hasOtherDevices, message: 'Đã tắt nhắc việc trên máy này.' };
}
