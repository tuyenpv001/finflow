/**
 * Personal Life OS — Vòng nhắc việc khi ứng dụng đang mở.
 * Mỗi phút xét lại lịch và thẻ học trong bộ nhớ, chỉ gọi mạng khi có việc cần nhắc
 * hoặc khi dữ liệu đã cũ. Lúc ứng dụng đóng, Edge Function `send-reminders` làm thay.
 */

import {
  evaluateCalendarNotificationCandidates,
  evaluateStudyNotificationCandidates,
} from '../rules/notify.rules.js';
import { formatLocalDateISO } from '../rules/calendar.rules.js';
import { loadCalendarBundle, syncCalendarNotifications } from './calendar.service.js';
import { loadStudyBundle, syncStudyNotifications } from './study.service.js';

const TICK_MS = 60 * 1000;
const RELOAD_MS = 10 * 60 * 1000;
const FRESH_MS = 15 * 1000;
const RETRY_MS = 5 * 60 * 1000;

const SOURCES = [
  {
    load: loadCalendarBundle,
    sync: syncCalendarNotifications,
    evaluate: (bundle, nowDate) => {
      const today = formatLocalDateISO(nowDate);
      return evaluateCalendarNotificationCandidates({
        events: bundle.events,
        maintenanceItems: bundle.maintenanceItems,
        todayPulse: bundle.dailyPulses.find((p) => p.pulseDate === today) || null,
        nowDate,
      });
    },
  },
  {
    load: loadStudyBundle,
    sync: syncStudyNotifications,
    evaluate: (bundle, nowDate) =>
      evaluateStudyNotificationCandidates({
        flashcards: bundle.flashcards,
        dailyLogs: bundle.dailyLogs,
        nowDate,
      }),
  },
];

let run = null;

async function checkSource(source, current) {
  const state = current.states.get(source);
  if (Date.now() < state.pausedUntil) return 0;

  const reload = async () => {
    state.bundle = await source.load(current.userId);
    state.loadedAt = Date.now();
  };
  const pending = () =>
    state.bundle.schemaMissing
      ? []
      : source.evaluate(state.bundle, new Date()).filter((c) => !current.handled.has(c.dedupe_key));

  if (!state.bundle || Date.now() - state.loadedAt > RELOAD_MS) await reload();
  if (pending().length === 0) return 0;

  // Sắp nhắc thì lấy dữ liệu mới, tránh nhắc việc vừa làm xong.
  if (Date.now() - state.loadedAt > FRESH_MS) await reload();
  const due = pending();
  if (due.length === 0 || run !== current) return 0;

  const result = await source.sync({ ...state.bundle, nowDate: new Date() });
  if (result.skipped || result.failed) {
    state.pausedUntil = Date.now() + RETRY_MS;
  } else {
    due.forEach((c) => current.handled.add(c.dedupe_key));
  }
  return result.created.length;
}

async function tick() {
  const current = run;
  if (!current || current.busy) return;
  current.busy = true;
  try {
    const results = await Promise.allSettled(SOURCES.map((source) => checkSource(source, current)));
    const created = results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? r.value : 0), 0);
    if (created > 0 && run === current) await current.onCreated();
  } catch {
    // Nhắc việc không được làm gián đoạn ứng dụng; lượt sau sẽ thử lại.
  } finally {
    current.busy = false;
  }
}

function handleVisibility() {
  if (document.visibilityState === 'visible') tick();
}

/**
 * @param {{ userId: string, onCreated: () => (void | Promise<void>) }} options
 */
export function startReminders({ userId, onCreated }) {
  stopReminders();
  run = {
    userId,
    onCreated,
    busy: false,
    handled: new Set(),
    states: new Map(SOURCES.map((s) => [s, { bundle: null, loadedAt: 0, pausedUntil: 0 }])),
    timerId: window.setInterval(tick, TICK_MS),
  };
  document.addEventListener('visibilitychange', handleVisibility);
  tick();
}

export function stopReminders() {
  if (!run) return;
  window.clearInterval(run.timerId);
  document.removeEventListener('visibilitychange', handleVisibility);
  run = null;
}
