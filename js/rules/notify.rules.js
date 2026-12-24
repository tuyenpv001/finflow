/**
 * Personal Life OS — Notification Pure Business Rules.
 * Pure ES6+ module: KHÔNG truy cập DOM, window hay localStorage.
 */

import {
  computeMaintenanceHealth,
  formatLocalDateISO,
  formatTimeHHMM,
  formatVnd,
  getEventsForDate,
  parseTimeToMinutes as parseCalTimeToMinutes,
} from './calendar.rules.js';
import {
  computeStudyProgressStats,
  forecastDueCards,
  formatLocalDateISO as formatStudyDateISO,
} from './study.rules.js';

export const NOTIFY_APP_IDS = Object.freeze(['finflow', 'calendar', 'study', 'reviews', 'os']);
export const NOTIFY_SETTINGS_APP_KEYS = Object.freeze(['finflow', 'calendar', 'study', 'reviews']);

export const NOTIFY_APP_META = Object.freeze({
  finflow: Object.freeze({
    key: 'finflow',
    label: 'Thu Chi FinFlow',
    shortLabel: 'FinFlow',
    icon: 'wallet',
    iconWrapClass: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
    accentDotClass: 'bg-emerald-400',
  }),
  calendar: Object.freeze({
    key: 'calendar',
    label: 'Lịch & Bảo Trì',
    shortLabel: 'Lịch & Bảo Trì',
    icon: 'calendar-clock',
    iconWrapClass: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30',
    accentDotClass: 'bg-indigo-400',
  }),
  study: Object.freeze({
    key: 'study',
    label: 'Học Tập Reels',
    shortLabel: 'Học Tập',
    icon: 'sparkles',
    iconWrapClass: 'bg-[#CCFF00]/20 text-[#CCFF00] border border-[#CCFF00]/40',
    badgeClass: 'bg-[#CCFF00]/15 text-[#CCFF00] border border-[#CCFF00]/30',
    accentDotClass: 'bg-[#CCFF00]',
  }),
  reviews: Object.freeze({
    key: 'reviews',
    label: 'Sổ Đánh Giá',
    shortLabel: 'Đánh Giá',
    icon: 'bookmark-check',
    iconWrapClass: 'bg-rose-500/20 text-rose-300 border border-rose-500/30',
    badgeClass: 'bg-rose-500/15 text-rose-300 border border-rose-500/30',
    accentDotClass: 'bg-rose-400',
  }),
  os: Object.freeze({
    key: 'os',
    label: 'Life OS',
    shortLabel: 'Hệ thống',
    icon: 'layers',
    iconWrapClass: 'bg-sky-500/20 text-sky-300 border border-sky-500/30',
    badgeClass: 'bg-sky-500/15 text-sky-300 border border-sky-500/30',
    accentDotClass: 'bg-sky-400',
  }),
});

export const DEFAULT_NOTIFY_SETTINGS = Object.freeze({
  web_push_enabled: false,
  telegram_enabled: false,
  telegram_chat_id: '',
  quiet_start: '22:30',
  quiet_end: '07:00',
  app_preferences: Object.freeze({
    finflow: true,
    calendar: true,
    study: true,
    reviews: true,
  }),
});

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function sanitizeDedupeSegment(value, fallback = '') {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || fallback;
}

function formatLocalDateYYYYMMDD(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseTimeToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function decodeBase64Pure(base64) {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = BASE64_CHARS.indexOf(clean[i]);
    const c2 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c3 = clean[i + 2] === '=' ? -1 : BASE64_CHARS.indexOf(clean[i + 2]);
    const c4 = clean[i + 3] === '=' ? -1 : BASE64_CHARS.indexOf(clean[i + 3]);
    if (c1 < 0 || c2 < 0) break;

    const triple = (c1 << 18) | (c2 << 12) | ((c3 >= 0 ? c3 : 0) << 6) | (c4 >= 0 ? c4 : 0);
    bytes.push((triple >> 16) & 0xff);
    if (c3 >= 0) bytes.push((triple >> 8) & 0xff);
    if (c4 >= 0) bytes.push(triple & 0xff);
  }
  return new Uint8Array(bytes);
}

/**
 * Tạo dedupe_key chuẩn hóa chống bắn trùng thông báo.
 * @param {string} appId
 * @param {string} type
 * @param {string|number} [sourceId]
 * @param {string} [dateStr]
 * @returns {string}
 */
export function buildDedupeKey(appId, type, sourceId = '', dateStr = '') {
  const safeApp = sanitizeDedupeSegment(appId, 'os');
  const safeType = sanitizeDedupeSegment(type, 'notify');
  const safeSource = sanitizeDedupeSegment(sourceId, '');
  const safeDate =
    typeof dateStr === 'string' && dateStr.trim()
      ? sanitizeDedupeSegment(dateStr, formatLocalDateYYYYMMDD())
      : formatLocalDateYYYYMMDD();

  return [safeApp, safeType, safeSource, safeDate].filter(Boolean).join('_');
}

/**
 * Kiểm tra thời điểm `nowDate` có nằm trong khung giờ yên lặng hay không.
 * Hỗ trợ chính xác cả khung qua đêm (VD: `22:30` -> `07:00`).
 * @param {Date|string|number} nowDate
 * @param {string} quietStart
 * @param {string} quietEnd
 * @returns {boolean}
 */
export function isQuietHours(nowDate, quietStart, quietEnd) {
  const startMins = parseTimeToMinutes(quietStart);
  const endMins = parseTimeToMinutes(quietEnd);
  if (startMins === null || endMins === null || startMins === endMins) {
    return false;
  }

  const d = nowDate instanceof Date ? nowDate : new Date(nowDate ?? Date.now());
  if (Number.isNaN(d.getTime())) {
    return false;
  }

  const nowMins = d.getHours() * 60 + d.getMinutes();

  if (startMins < endMins) {
    return nowMins >= startMins && nowMins < endMins;
  }

  // Overnight window (e.g. 22:30 -> 07:00)
  return nowMins >= startMins || nowMins < endMins;
}

/**
 * Định dạng thời gian tương đối ngắn gọn bằng tiếng Việt.
 * @param {string|Date|number} isoString
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {string}
 */
export function formatRelativeTime(isoString, nowDate = new Date()) {
  if (!isoString) return '';
  const target = isoString instanceof Date ? isoString : new Date(isoString);
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  if (Number.isNaN(target.getTime()) || Number.isNaN(now.getTime())) {
    return '';
  }

  const diffSec = Math.floor((now.getTime() - target.getTime()) / 1000);
  if (diffSec < 60) {
    return 'Vừa xong';
  }
  if (diffSec < 3600) {
    return `${Math.floor(diffSec / 60)} phút trước`;
  }
  if (diffSec < 86400) {
    return `${Math.floor(diffSec / 3600)} giờ trước`;
  }
  if (diffSec < 7 * 86400) {
    return `${Math.floor(diffSec / 86400)} ngày trước`;
  }

  const day = String(target.getDate()).padStart(2, '0');
  const month = String(target.getMonth() + 1).padStart(2, '0');
  if (target.getFullYear() === now.getFullYear()) {
    return `${day}/${month}`;
  }
  return `${day}/${month}/${target.getFullYear()}`;
}

/**
 * Chuyển đổi VAPID Public Key dạng Base64URL sang Uint8Array cho PushManager.
 * @param {string} base64String
 * @returns {Uint8Array}
 */
export function urlBase64ToUint8Array(base64String) {
  if (typeof base64String !== 'string' || !base64String.trim()) {
    return new Uint8Array(0);
  }

  const trimmed = base64String.trim().replace(/\s+/g, '');
  const padding = '='.repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, '+').replace(/_/g, '/');

  if (typeof globalThis.atob === 'function') {
    const rawData = globalThis.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i += 1) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  return decodeBase64Pure(base64);
}

/**
 * Chuẩn hóa chuỗi giờ `HH:MM:SS` hoặc `HH:MM` về `HH:MM`.
 * @param {string} value
 * @param {string} [fallback='22:30']
 * @returns {string}
 */
export function normalizeTimeHHMM(value, fallback = '22:30') {
  const mins = parseTimeToMinutes(value);
  if (mins === null) return fallback;
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Chuẩn hóa object cài đặt thông báo từ Supabase hoặc input form.
 * @param {Record<string, unknown>|null|undefined} raw
 * @returns {{
 *   web_push_enabled: boolean,
 *   telegram_enabled: boolean,
 *   telegram_chat_id: string,
 *   quiet_start: string,
 *   quiet_end: string,
 *   app_preferences: { finflow: boolean, calendar: boolean, study: boolean, reviews: boolean }
 * }}
 */
export function normalizeNotifySettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawPrefs =
    source.app_preferences && typeof source.app_preferences === 'object'
      ? source.app_preferences
      : {};

  return {
    web_push_enabled: Boolean(source.web_push_enabled),
    telegram_enabled: Boolean(source.telegram_enabled),
    telegram_chat_id:
      typeof source.telegram_chat_id === 'string' ? source.telegram_chat_id.trim() : '',
    quiet_start: normalizeTimeHHMM(source.quiet_start, DEFAULT_NOTIFY_SETTINGS.quiet_start),
    quiet_end: normalizeTimeHHMM(source.quiet_end, DEFAULT_NOTIFY_SETTINGS.quiet_end),
    app_preferences: {
      finflow: rawPrefs.finflow !== undefined ? Boolean(rawPrefs.finflow) : true,
      calendar: rawPrefs.calendar !== undefined ? Boolean(rawPrefs.calendar) : true,
      study: rawPrefs.study !== undefined ? Boolean(rawPrefs.study) : true,
      reviews: rawPrefs.reviews !== undefined ? Boolean(rawPrefs.reviews) : true,
    },
  };
}

/**
 * Đọc `os_action` từ query string hoặc hash URL khi mở lại PWA từ thông báo.
 * @param {string} [searchStr='']
 * @param {string} [hashStr='']
 * @returns {{ appId: string, actionPayload: Record<string, unknown> } | null}
 */
export function parseOsActionFromUrl(searchStr = '', hashStr = '') {
  let rawAction = '';

  if (typeof searchStr === 'string' && searchStr.trim()) {
    try {
      const params = new URLSearchParams(searchStr.startsWith('?') ? searchStr : `?${searchStr}`);
      rawAction = params.get('os_action') || '';
    } catch {
      rawAction = '';
    }
  }

  if (!rawAction && typeof hashStr === 'string' && hashStr.includes('os_action=')) {
    try {
      const qIndex = hashStr.indexOf('?');
      const fragmentQuery = qIndex >= 0 ? hashStr.slice(qIndex) : hashStr.replace(/^#/, '');
      const params = new URLSearchParams(fragmentQuery);
      rawAction = params.get('os_action') || '';
    } catch {
      rawAction = '';
    }
  }

  if (!rawAction) return null;

  try {
    const parsed = JSON.parse(rawAction);
    if (!parsed || typeof parsed !== 'object') return null;
    const rawApp =
      typeof parsed.app_id === 'string'
        ? parsed.app_id
        : typeof parsed.app === 'string'
          ? parsed.app
          : '';
    const appId = NOTIFY_APP_IDS.includes(rawApp) ? rawApp : '';
    return {
      appId,
      actionPayload: parsed,
    };
  } catch {
    return null;
  }
}

export const CALENDAR_NOTIFY_TYPES = Object.freeze({
  MAINT_LOW_HP: 'maint_low_hp',
  EVENT_UPCOMING: 'event_upcoming',
  DAILY_PULSE_REMINDER: 'daily_pulse_reminder',
});

/**
 * Đánh giá các sự kiện, bảo trì & Daily Pulse của Lịch & Bảo Trì V4
 * để sinh danh sách thông báo chuẩn hóa kèm `dedupe_key` chống bắn trùng.
 * Pure function — không đụng DOM/network.
 *
 * @param {{
 *   events?: Array<Record<string, unknown>>,
 *   maintenanceItems?: Array<Record<string, unknown>>,
 *   todayPulse?: Record<string, unknown> | null,
 *   nowDate?: Date | string | number
 * }} [params={}]
 * @returns {Array<{
 *   app_id: 'calendar',
 *   type: string,
 *   dedupe_key: string,
 *   title: string,
 *   body: string,
 *   action_payload: Record<string, unknown>,
 *   scheduled_at: string
 * }>}
 */
export function evaluateCalendarNotificationCandidates({
  events = [],
  maintenanceItems = [],
  todayPulse = null,
  nowDate = new Date(),
} = {}) {
  const now = nowDate instanceof Date && !Number.isNaN(nowDate.getTime())
    ? nowDate
    : new Date(nowDate ?? Date.now());
  const todayStr = formatLocalDateISO(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const scheduledAtIso = now.toISOString();
  const candidates = [];

  // 1. Bảo trì chu kỳ: Thanh Sinh Lực (HP) tụt dưới 20%
  for (const item of Array.isArray(maintenanceItems) ? maintenanceItems : []) {
    if (!item || item.isArchived || !item.id) continue;
    const health = computeMaintenanceHealth(item, now);
    if (health.isLowHpNotify) {
      candidates.push({
        app_id: 'calendar',
        type: CALENDAR_NOTIFY_TYPES.MAINT_LOW_HP,
        dedupe_key: buildDedupeKey('calendar', CALENDAR_NOTIFY_TYPES.MAINT_LOW_HP, item.id, todayStr),
        title: `Bảo trì sắp cạn: ${item.title}`,
        body: `${health.statusText.replace('Cạn • ', '')}. Làm xong nhớ bấm "Đã làm" để tính lại chu kỳ.`,
        action_payload: {
          app: 'calendar',
          app_id: 'calendar',
          view: 'maintenance',
          focusId: item.id,
        },
        scheduled_at: scheduledAtIso,
      });
    }
  }

  // 2. Sự kiện sắp diễn ra trong cửa sổ 15–30 phút (bắt gọn từ <= 30p và > 0p để không lọt nhịp polling)
  const todayEvents = getEventsForDate(events, todayStr);
  for (const ev of todayEvents) {
    if (!ev || ev.isCompleted) continue;
    const startHHMM = formatTimeHHMM(ev.startTime, '');
    const startMins = parseCalTimeToMinutes(startHHMM);
    if (startMins === null) continue;
    const diffMins = startMins - nowMins;
    if (diffMins > 0 && diffMins <= 30) {
      const sourceId = ev.sourceTemplateId || ev.id;
      const costHint = Number(ev.estimatedCost) > 0 ? ` • Dự chi ${formatVnd(ev.estimatedCost)}` : '';
      candidates.push({
        app_id: 'calendar',
        type: CALENDAR_NOTIFY_TYPES.EVENT_UPCOMING,
        dedupe_key: buildDedupeKey(
          'calendar',
          CALENDAR_NOTIFY_TYPES.EVENT_UPCOMING,
          `${sourceId}_${startHHMM.replace(':', '')}`,
          todayStr
        ),
        title: `Sắp diễn ra (${startHHMM}): ${ev.title}`,
        body: `Còn ${diffMins} phút nữa bắt đầu${costHint}.`,
        action_payload: {
          app: 'calendar',
          app_id: 'calendar',
          view: 'timeline',
          date: todayStr,
          focusId: ev.id,
        },
        scheduled_at: scheduledAtIso,
      });
    }
  }

  // 3. Nhắc chấm Daily Pulse cuối ngày (từ 20:30 khi chưa chốt năng lượng hôm nay)
  const hasTodayPulse = Boolean(todayPulse && todayPulse.pulseLevel);
  if (nowMins >= 20 * 60 + 30 && !hasTodayPulse) {
    const [, mm, dd] = todayStr.split('-');
    candidates.push({
      app_id: 'calendar',
      type: CALENDAR_NOTIFY_TYPES.DAILY_PULSE_REMINDER,
      dedupe_key: buildDedupeKey('calendar', CALENDAR_NOTIFY_TYPES.DAILY_PULSE_REMINDER, 'today', todayStr),
      title: 'Hôm nay bạn thấy sao?',
      body: `Chạm 1 lần để lưu nhịp năng lượng ngày ${dd}/${mm} và giữ chuỗi kỷ luật.`,
      action_payload: {
        app: 'calendar',
        app_id: 'calendar',
        view: 'pulse',
        date: todayStr,
      },
      scheduled_at: scheduledAtIso,
    });
  }

  return candidates;
}

export const STUDY_NOTIFY_TYPES = Object.freeze({
  SRS_DUE: 'srs_due',
  STREAK_AT_RISK: 'streak_at_risk',
});

/**
 * Đánh giá các thẻ Flashcard đến hạn SRS & trạng thái giữ Streak cuối ngày
 * để sinh thông báo chuẩn hóa kèm `dedupe_key` chống bắn trùng.
 * Pure function — không đụng DOM/network.
 *
 * @param {{
 *   flashcards?: Array<Record<string, unknown>>,
 *   dailyLogs?: Array<Record<string, unknown>>,
 *   nowDate?: Date | string | number
 * }} [params={}]
 * @returns {Array<{
 *   app_id: 'study',
 *   type: string,
 *   dedupe_key: string,
 *   title: string,
 *   body: string,
 *   action_payload: Record<string, unknown>,
 *   scheduled_at: string
 * }>}
 */
export function evaluateStudyNotificationCandidates({
  flashcards = [],
  dailyLogs = [],
  nowDate = new Date(),
} = {}) {
  const now =
    nowDate instanceof Date && !Number.isNaN(nowDate.getTime())
      ? nowDate
      : new Date(nowDate ?? Date.now());
  const todayStr = formatStudyDateISO(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const scheduledAtIso = now.toISOString();
  const candidates = [];

  const activeFlashcards = (Array.isArray(flashcards) ? flashcards : []).filter(
    (card) => card && !card.isArchived
  );

  // 1. Có thẻ Flashcard đến hạn ôn tập SRS
  const { dueNow, newCount } = forecastDueCards(activeFlashcards, now);
  if (dueNow > 0 || newCount > 0) {
    // Ước lượng 15 giây một thẻ; vòng học đầu tiên chỉ dài khoảng 2 phút.
    const minutes = Math.max(1, Math.round((dueNow * 15) / 60));
    candidates.push({
      app_id: 'study',
      type: STUDY_NOTIFY_TYPES.SRS_DUE,
      dedupe_key: buildDedupeKey('study', STUDY_NOTIFY_TYPES.SRS_DUE, 'daily', todayStr),
      title: dueNow > 0 ? `${dueNow} thẻ sắp quên` : `${newCount} thẻ mới chờ bạn`,
      body:
        dueNow > 0
          ? `Ôn đúng lúc này nhớ lâu nhất, khoảng ${minutes} phút.`
          : 'Học thử vài thẻ, khoảng 2 phút.',
      action_payload: {
        app: 'study',
        app_id: 'study',
        view: 'feed',
        mode: 'srs_due',
      },
      scheduled_at: scheduledAtIso,
    });
  }

  // 2. Nhắc giữ Streak cuối ngày (từ 20:00 trở đi nếu hôm nay chưa học)
  const stats = computeStudyProgressStats(dailyLogs, now);
  if (nowMins >= 20 * 60 && !stats.studiedToday && (stats.currentStreak > 0 || activeFlashcards.length > 0)) {
    const title =
      stats.currentStreak > 0
        ? `Giữ chuỗi ${stats.currentStreak} ngày học hôm nay 🔥`
        : 'Chưa lướt học hôm nay (+20 XP)';
    candidates.push({
      app_id: 'study',
      type: STUDY_NOTIFY_TYPES.STREAK_AT_RISK,
      dedupe_key: buildDedupeKey('study', STUDY_NOTIFY_TYPES.STREAK_AT_RISK, 'daily', todayStr),
      title,
      body: 'Chỉ cần ôn 1 thẻ Flashcard hoặc quẹt 1 trang sách trước khi hết ngày.',
      action_payload: {
        app: 'study',
        app_id: 'study',
        view: 'feed',
        mode: 'keep_streak',
      },
      scheduled_at: scheduledAtIso,
    });
  }

  return candidates;
}

