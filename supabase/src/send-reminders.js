/**
 * Edge Function `send-reminders`: pg_cron gọi 5 phút một lần để nhắc việc khi ứng dụng đã đóng.
 * Dùng chung quy tắc trong `js/rules` với ứng dụng nên hai bên luôn nhắc giống nhau.
 *
 * Sửa file này hoặc `js/rules` xong thì đóng gói lại rồi triển khai lại:
 *   npx esbuild@0.25 supabase/src/send-reminders.js --bundle --format=esm --charset=utf8 \
 *     --outfile=supabase/functions/send-reminders/index.ts --banner:js="// @ts-nocheck"
 */

import {
  evaluateCalendarNotificationCandidates,
  evaluateStudyNotificationCandidates,
  isQuietHours,
  normalizeNotifySettings,
} from '../../js/rules/notify.rules.js';
import { formatLocalDateISO } from '../../js/rules/calendar.rules.js';
import {
  mapCalendarEventFromDb,
  mapDailyPulseFromDb,
  mapMaintenanceItemFromDb,
} from '../../js/services/calendar.service.js';
import { mapDailyLogFromDb, mapFlashcardFromDb } from '../../js/services/study.service.js';
import { sendWebPush } from './web-push.js';

/** Bỏ qua thông báo đã quá cũ, ví dụ sau khi hết giờ yên lặng. */
const SEND_WINDOW_MS = 30 * 60 * 1000;

const env = (name) => globalThis.Deno.env.get(name) || '';

function getServiceKey() {
  if (env('SUPABASE_SERVICE_ROLE_KEY')) return env('SUPABASE_SERVICE_ROLE_KEY');
  try {
    return JSON.parse(env('SUPABASE_SECRET_KEYS')).default || '';
  } catch {
    return '';
  }
}

async function rest(path, { method = 'GET', query = {}, body, prefer } = {}) {
  const key = getServiceKey();
  const url = new URL(`${env('SUPABASE_URL')}/rest/v1/${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const res = await fetch(url, {
    method,
    headers: {
      apikey: key,
      ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : [];
}

/**
 * Các quy tắc đọc giờ địa phương của máy, còn máy chủ chạy giờ UTC.
 * Đổi mọi mốc thời gian sang "giờ trên đồng hồ" của người dùng trước khi xét.
 */
export function toWallClock(input, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(new Date(input))
      .map((p) => [p.type, Number(p.value)])
  );
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

async function collectCandidates(userId, settings, wallNow, timeZone) {
  const mine = { user_id: `eq.${userId}`, select: '*' };
  const wallIso = (value) => toWallClock(value, timeZone).toISOString();
  const jobs = [];

  if (settings.app_preferences.calendar) {
    jobs.push(async () => {
      const today = formatLocalDateISO(wallNow);
      const [events, items, pulses] = await Promise.all([
        rest('calendar_events', {
          query: { ...mine, or: `(event_date.eq.${today},recurrence_rule.neq.none)` },
        }),
        rest('calendar_maintenance_items', { query: { ...mine, is_archived: 'is.false' } }),
        rest('calendar_daily_pulses', { query: { ...mine, pulse_date: `eq.${today}` } }),
      ]);
      return evaluateCalendarNotificationCandidates({
        events: events.map(mapCalendarEventFromDb),
        maintenanceItems: items
          .map(mapMaintenanceItemFromDb)
          .map((item) => ({ ...item, lastDoneAt: wallIso(item.lastDoneAt) })),
        todayPulse: pulses.map(mapDailyPulseFromDb)[0] || null,
        nowDate: wallNow,
      });
    });
  }

  if (settings.app_preferences.study) {
    jobs.push(async () => {
      const [cards, logs] = await Promise.all([
        rest('study_flashcards', { query: { ...mine, is_archived: 'is.false' } }),
        rest('study_daily_logs', { query: { ...mine, order: 'study_date.desc', limit: '180' } }),
      ]);
      return evaluateStudyNotificationCandidates({
        flashcards: cards
          .map(mapFlashcardFromDb)
          .map((card) => ({ ...card, nextReviewAt: wallIso(card.nextReviewAt) })),
        dailyLogs: logs.map(mapDailyLogFromDb),
        nowDate: wallNow,
      });
    });
  }

  // Một ứng dụng lỗi (ví dụ chưa tạo bảng) không được chặn nhắc việc của ứng dụng kia.
  const results = await Promise.allSettled(jobs.map((job) => job()));
  results
    .filter((r) => r.status === 'rejected')
    .forEach((r) => console.error('Không đọc được dữ liệu:', r.reason?.message));
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

async function deliver(row, subscriptions, vapid) {
  // Nhận phần gửi trước, để hai lượt chạy chồng nhau không gửi trùng.
  const setSent = (isSent, extra = {}) =>
    rest('os_notifications', {
      method: 'PATCH',
      query: { id: `eq.${row.id}`, ...extra },
      body: { channels_sent: { ...row.channels_sent, web_push: isSent } },
      prefer: 'return=representation',
    });
  const claimed = await setSent(true, { 'channels_sent->>web_push': 'eq.false' });
  if (claimed.length === 0) return 0;

  const payload = {
    title: row.title,
    body: row.body,
    tag: row.dedupe_key,
    action_payload: row.action_payload || {},
  };
  const targets = subscriptions.filter((s) => s.endpoint !== row.channels_sent?.shown_on);
  const outcomes = await Promise.all(
    targets.map(async (sub) => {
      const outcome = await sendWebPush(sub, payload, vapid).catch((err) => {
        console.error('Không gửi được:', err?.message);
        return 'failed';
      });
      if (outcome === 'gone') {
        await rest('os_push_subscriptions', { method: 'DELETE', query: { id: `eq.${sub.id}` } });
      }
      return outcome;
    })
  );

  const sent = outcomes.filter((o) => o === 'sent').length;
  if (sent === 0 && outcomes.includes('failed')) await setSent(false); // Lượt sau thử lại.
  return sent;
}

async function remindUser(userId, subscriptions, vapid, timeZone) {
  const now = new Date();
  const wallNow = toWallClock(now, timeZone);
  const [rawSettings] = await rest('os_notify_settings', {
    query: { user_id: `eq.${userId}`, select: '*' },
  });
  const settings = normalizeNotifySettings(rawSettings);
  if (isQuietHours(wallNow, settings.quiet_start, settings.quiet_end)) return 0;

  const candidates = await collectCandidates(userId, settings, wallNow, timeZone);
  if (candidates.length > 0) {
    await rest('os_notifications', {
      method: 'POST',
      query: { on_conflict: 'user_id,dedupe_key' },
      prefer: 'resolution=ignore-duplicates,return=minimal',
      body: candidates.map((c) => ({ ...c, user_id: userId, scheduled_at: now.toISOString() })),
    });
  }

  const rows = await rest('os_notifications', {
    query: {
      user_id: `eq.${userId}`,
      is_read: 'is.false',
      'channels_sent->>web_push': 'eq.false',
      scheduled_at: `gte.${new Date(now.getTime() - SEND_WINDOW_MS).toISOString()}`,
      select: '*',
    },
  });
  let sent = 0;
  for (const row of rows) sent += await deliver(row, subscriptions, vapid);
  return sent;
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function handleRequest(req) {
  if (!env('CRON_SECRET') || req.headers.get('x-cron-secret') !== env('CRON_SECRET')) {
    return json(401, { error: 'Sai hoặc thiếu CRON_SECRET.' });
  }
  const vapid = {
    publicKey: env('VAPID_PUBLIC_KEY'),
    privateKey: env('VAPID_PRIVATE_KEY'),
    subject: env('VAPID_SUBJECT'),
  };
  const missing = Object.keys(vapid).filter((name) => !vapid[name]);
  if (missing.length > 0) return json(500, { error: `Thiếu cấu hình VAPID: ${missing.join(', ')}` });

  try {
    const timeZone = env('APP_TIMEZONE') || 'Asia/Ho_Chi_Minh';
    const byUser = new Map();
    for (const sub of await rest('os_push_subscriptions', { query: { select: '*' } })) {
      byUser.set(sub.user_id, [...(byUser.get(sub.user_id) || []), sub]);
    }

    let sent = 0;
    let failedUsers = 0;
    for (const [userId, subscriptions] of byUser) {
      try {
        sent += await remindUser(userId, subscriptions, vapid, timeZone);
      } catch (err) {
        failedUsers += 1;
        console.error('Lỗi khi nhắc việc:', err?.message);
      }
    }
    return json(failedUsers > 0 ? 500 : 200, { users: byUser.size, sent, failedUsers });
  } catch (err) {
    console.error(err?.message);
    return json(500, { error: 'Không đọc được danh sách thiết bị.' });
  }
}

globalThis.Deno.serve(handleRequest);
