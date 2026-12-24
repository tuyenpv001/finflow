/**
 * Lịch & Bảo Trì V4 — Pure Calendar, Maintenance & Habit Rules.
 * Pure ES6+ module: KHÔNG truy cập DOM, window hay localStorage.
 */

const MS_PER_DAY = 86400000;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const CALENDAR_EVENT_CATEGORIES = Object.freeze({
  personal: Object.freeze({
    key: 'personal',
    label: 'Cá nhân',
    color: '#4f46e5',
    finflowCategoryCode: 'other_expense',
  }),
  work: Object.freeze({
    key: 'work',
    label: 'Công việc',
    color: '#0ea5e9',
    finflowCategoryCode: 'other_expense',
  }),
  health: Object.freeze({
    key: 'health',
    label: 'Thể chất & Sức khỏe',
    color: '#10b981',
    finflowCategoryCode: 'health',
  }),
  study: Object.freeze({
    key: 'study',
    label: 'Học tập',
    color: '#8b5cf6',
    finflowCategoryCode: 'education',
  }),
  finance: Object.freeze({
    key: 'finance',
    label: 'Tài chính',
    color: '#f59e0b',
    finflowCategoryCode: 'other_expense',
  }),
  maintenance: Object.freeze({
    key: 'maintenance',
    label: 'Bảo trì',
    color: '#f43f5e',
    finflowCategoryCode: 'other_expense',
  }),
  other: Object.freeze({
    key: 'other',
    label: 'Khác',
    color: '#64748b',
    finflowCategoryCode: 'other_expense',
  }),
});

export const RECURRENCE_RULES = Object.freeze({
  none: Object.freeze({ key: 'none', label: 'Không lặp' }),
  daily: Object.freeze({ key: 'daily', label: 'Hàng ngày' }),
  weekdays: Object.freeze({ key: 'weekdays', label: 'Thứ 2 – Thứ 6' }),
  weekly: Object.freeze({ key: 'weekly', label: 'Hàng tuần' }),
  monthly: Object.freeze({ key: 'monthly', label: 'Hàng tháng' }),
});

export const DAILY_PULSE_LEVELS = Object.freeze({
  high: Object.freeze({ key: 'high', emoji: '🔥', label: 'Đỉnh' }),
  mid: Object.freeze({ key: 'mid', emoji: '⚡', label: 'Ổn định' }),
  low: Object.freeze({ key: 'low', emoji: '🔋', label: 'Hơi mệt' }),
});

export const DISCIPLINE_XP_REWARDS = Object.freeze({
  EVENT_COMPLETE: 20,
  MAINTENANCE_RECHARGE: 25,
  DAILY_PULSE: 10,
  GAP_FILLER: 15,
});

export const MAINTENANCE_HP_THRESHOLDS = Object.freeze({
  CRITICAL: 15,
  NOTIFY_LOW: 20,
  WARNING: 50,
});

export const MAINTENANCE_CATEGORY_OPTIONS = Object.freeze([
  Object.freeze({ code: 'other_expense', label: 'Chi khác' }),
  Object.freeze({ code: 'transport', label: 'Di chuyển / Xe cộ' }),
  Object.freeze({ code: 'housing', label: 'Nhà ở & Hóa đơn' }),
  Object.freeze({ code: 'health', label: 'Sức khỏe' }),
  Object.freeze({ code: 'food', label: 'Ăn uống / Thú cưng' }),
  Object.freeze({ code: 'shopping', label: 'Mua sắm / Đồ dùng' }),
  Object.freeze({ code: 'entertainment', label: 'Giải trí' }),
  Object.freeze({ code: 'education', label: 'Giáo dục' }),
]);

const WEEKDAY_LABELS_MON_FIRST = Object.freeze(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);

function toDateObj(dateInput = new Date()) {
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return dateInput;
  }
  if (typeof dateInput === 'number' && Number.isFinite(dateInput)) {
    const d = new Date(dateInput);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof dateInput === 'string' && dateInput.trim()) {
    const trimmed = dateInput.trim();
    if (ISO_DATE_REGEX.test(trimmed)) {
      const [y, m, d] = trimmed.split('-').map(Number);
      return new Date(y, m - 1, d, 0, 0, 0, 0);
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function parseIsoDateLocal(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim().slice(0, 10);
  if (!ISO_DATE_REGEX.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}

/**
 * Format local date as YYYY-MM-DD (safe against UTC timezone drift).
 * @param {Date|string|number} [dateInput=new Date()]
 * @returns {string}
 */
export function formatLocalDateISO(dateInput = new Date()) {
  if (typeof dateInput === 'string' && ISO_DATE_REGEX.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = toDateObj(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Add or subtract days from a YYYY-MM-DD string in local calendar time.
 * @param {string} dateStr
 * @param {number} deltaDays
 * @returns {string}
 */
export function addDaysISO(dateStr, deltaDays) {
  const base = parseIsoDateLocal(dateStr) || toDateObj(new Date());
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + Math.trunc(deltaDays || 0));
  return formatLocalDateISO(next);
}

/**
 * Return Monday YYYY-MM-DD of the week containing `dateStr`.
 * @param {string} dateStr
 * @returns {string}
 */
export function getWeekStartMondayISO(dateStr) {
  const base = parseIsoDateLocal(dateStr) || toDateObj(new Date());
  const dayOfWeek = base.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDaysISO(formatLocalDateISO(base), diffToMonday);
}

/**
 * Normalize HH:MM or HH:MM:SS into HH:MM.
 * @param {string} value
 * @param {string} [fallback='09:00']
 * @returns {string}
 */
export function formatTimeHHMM(value, fallback = '09:00') {
  if (typeof value !== 'string') return fallback;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Parse HH:MM (or HH:MM:SS) into minutes since midnight [0..1439].
 * @param {string} hhmm
 * @returns {number|null}
 */
export function parseTimeToMinutes(hhmm) {
  if (typeof hhmm !== 'string') return null;
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

/**
 * Format Vietnamese Dong currency cleanly.
 * @param {number|string} amount
 * @returns {string}
 */
export function formatVnd(amount) {
  const num = Number(amount);
  const safe = Number.isFinite(num) ? Math.round(num) : 0;
  return `${new Intl.NumberFormat('vi-VN').format(safe)} ₫`;
}

/**
 * Format short DD/MM label from YYYY-MM-DD.
 * @param {string} dateStr
 * @returns {string}
 */
export function formatShortDayMonth(dateStr) {
  const dt = parseIsoDateLocal(dateStr);
  if (!dt) return '';
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  return `${d}/${m}`;
}

/**
 * Format Vietnamese month/year heading ("Tháng 12, 2026").
 * @param {string} dateStr
 * @returns {string}
 */
export function formatMonthYearHeading(dateStr) {
  const dt = parseIsoDateLocal(dateStr) || toDateObj(new Date());
  return `Tháng ${dt.getMonth() + 1}, ${dt.getFullYear()}`;
}

/**
 * Check whether an event occurs on `targetDateStr` (including recurrence rules).
 * @param {object} event
 * @param {string} targetDateStr
 * @returns {boolean}
 */
export function matchesRecurrenceOnDate(event, targetDateStr) {
  if (!event || typeof event !== 'object') return false;
  const baseDateStr = formatLocalDateISO(event.eventDate || '');
  const target = parseIsoDateLocal(targetDateStr);
  const base = parseIsoDateLocal(baseDateStr);
  if (!target || !base) return false;

  if (baseDateStr === targetDateStr) return true;

  const rule = event.recurrenceRule || 'none';
  if (rule === 'none') return false;
  if (targetDateStr < baseDateStr) return false;
  if (event.recurrenceEndDate && targetDateStr > formatLocalDateISO(event.recurrenceEndDate)) {
    return false;
  }

  if (rule === 'daily') return true;
  if (rule === 'weekdays') {
    const dow = target.getDay();
    return dow >= 1 && dow <= 5;
  }
  if (rule === 'weekly') {
    return target.getDay() === base.getDay();
  }
  if (rule === 'monthly') {
    const lastDayOfTargetMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    const expectedDay = Math.min(base.getDate(), lastDayOfTargetMonth);
    return target.getDate() === expectedDay;
  }
  return false;
}

/**
 * Resolve all events occurring on `targetDateStr`, overriding recurring parent
 * when a concrete instance exists for that date (`parentEventId`).
 * @param {Array<object>} events
 * @param {string} targetDateStr
 * @returns {Array<object>}
 */
export function getEventsForDate(events, targetDateStr) {
  const list = Array.isArray(events) ? events : [];
  const overriddenParentIds = new Set();

  for (const ev of list) {
    if (ev && ev.eventDate === targetDateStr && ev.parentEventId) {
      overriddenParentIds.add(ev.parentEventId);
    }
  }

  const resolved = [];
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;

    if (ev.eventDate === targetDateStr) {
      resolved.push({
        ...ev,
        startTime: formatTimeHHMM(ev.startTime, '09:00'),
        endTime: ev.endTime ? formatTimeHHMM(ev.endTime, '') : '',
        isVirtualOccurrence: false,
      });
      continue;
    }

    if (
      ev.recurrenceRule &&
      ev.recurrenceRule !== 'none' &&
      !overriddenParentIds.has(ev.id) &&
      matchesRecurrenceOnDate(ev, targetDateStr)
    ) {
      resolved.push({
        ...ev,
        eventDate: targetDateStr,
        sourceTemplateId: ev.id,
        isCompleted: false,
        completedAt: null,
        isSyncedFinflow: false,
        syncedTransactionId: null,
        startTime: formatTimeHHMM(ev.startTime, '09:00'),
        endTime: ev.endTime ? formatTimeHHMM(ev.endTime, '') : '',
        isVirtualOccurrence: true,
      });
    }
  }

  resolved.sort((a, b) => a.startTime.localeCompare(b.startTime));
  return resolved;
}

/**
 * Find the next uncompleted event today and compute live countdown parts.
 * @param {Array<object>} events
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{
 *   event: object,
 *   remainingSec: number,
 *   hh: string,
 *   mm: string,
 *   ss: string,
 *   formattedCountdown: string,
 *   isOngoing: boolean,
 *   isOverdue: boolean
 * } | null}
 */
export function getNextUpcomingEvent(events, nowDate = new Date()) {
  const now = toDateObj(nowDate);
  const todayStr = formatLocalDateISO(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const todayEvents = getEventsForDate(events, todayStr).filter((ev) => !ev.isCompleted);

  if (todayEvents.length === 0) return null;

  // Prefer the earliest upcoming (or currently ongoing) uncompleted event
  let candidate = todayEvents.find((ev) => {
    const startMins = parseTimeToMinutes(ev.startTime);
    const endMins = ev.endTime ? parseTimeToMinutes(ev.endTime) : null;
    if (startMins === null) return false;
    if (startMins >= nowMinutes) return true;
    return endMins !== null && endMins > nowMinutes;
  });

  if (!candidate) {
    // All uncompleted events today already started earlier (overdue today) -> show earliest pending
    candidate = todayEvents[0];
  }

  const startMins = parseTimeToMinutes(candidate.startTime) ?? nowMinutes;
  const startH = Math.floor(startMins / 60);
  const startM = startMins % 60;
  const targetDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), startH, startM, 0, 0);
  const diffSec = Math.max(0, Math.floor((targetDt.getTime() - now.getTime()) / 1000));

  const endMins = candidate.endTime ? parseTimeToMinutes(candidate.endTime) : null;
  // Đã qua giờ mà chưa đánh dấu xong thì không được báo là "đang diễn ra".
  const isOverdue = startMins < nowMinutes && (endMins === null || endMins <= nowMinutes);

  const hh = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const ss = String(diffSec % 60).padStart(2, '0');

  return {
    event: candidate,
    remainingSec: diffSec,
    hh,
    mm,
    ss,
    formattedCountdown: `${hh}:${mm}:${ss}`,
    isOngoing: diffSec === 0 && !isOverdue,
    isOverdue,
  };
}

/**
 * Build chronological timeline for `selectedDateStr` and compute exact `HIỆN TẠI` marker slot.
 * @param {Array<object>} events
 * @param {string} selectedDateStr
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{
 *   events: Array<object>,
 *   isToday: boolean,
 *   nowTimeLabel: string,
 *   nowInsertIndex: number
 * }}
 */
export function buildDayTimelineWithNowMarker(events, selectedDateStr, nowDate = new Date()) {
  const now = toDateObj(nowDate);
  const todayStr = formatLocalDateISO(now);
  const isToday = selectedDateStr === todayStr;
  const nowHH = String(now.getHours()).padStart(2, '0');
  const nowMM = String(now.getMinutes()).padStart(2, '0');
  const nowTimeLabel = `${nowHH}:${nowMM}`;
  const dayEvents = getEventsForDate(events, selectedDateStr);

  if (!isToday) {
    return {
      events: dayEvents,
      isToday: false,
      nowTimeLabel,
      nowInsertIndex: -1,
    };
  }

  const idx = dayEvents.findIndex((ev) => ev.startTime > nowTimeLabel);
  return {
    events: dayEvents,
    isToday: true,
    nowTimeLabel,
    nowInsertIndex: idx === -1 ? dayEvents.length : idx,
  };
}

/**
 * Compute Health Gauge (HP%) and urgency status for a cyclic maintenance item.
 * @param {object} item
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{
 *   cycleDays: number,
 *   elapsedDays: number,
 *   daysLeft: number,
 *   healthPct: number,
 *   statusTier: 'healthy' | 'warning' | 'critical',
 *   isCritical: boolean,
 *   isLowHpNotify: boolean,
 *   statusText: string
 * }}
 */
export function computeMaintenanceHealth(item, nowDate = new Date()) {
  const now = toDateObj(nowDate);
  const rawCycle = Number(item?.cycleDays ?? item?.cycle_days ?? 1);
  const cycleDays = Number.isFinite(rawCycle) && rawCycle >= 1 ? Math.round(rawCycle) : 1;

  const lastDoneRaw = item?.lastDoneAt ?? item?.last_done_at ?? now.toISOString();
  const lastDoneMs = toDateObj(lastDoneRaw).getTime();
  const elapsedDays = Math.max(0, (now.getTime() - lastDoneMs) / MS_PER_DAY);
  const remainingExact = cycleDays - elapsedDays;

  // Use Math.floor when negative/overdue so -0.2 days displays as overdue or 0 day cleanly
  const daysLeft =
    remainingExact >= 0 ? Math.ceil(remainingExact) : Math.floor(remainingExact);

  const rawPct = Math.round((remainingExact / cycleDays) * 100);
  const healthPct = Math.max(0, Math.min(100, rawPct));

  const statusTier =
    healthPct > MAINTENANCE_HP_THRESHOLDS.WARNING
      ? 'healthy'
      : healthPct > MAINTENANCE_HP_THRESHOLDS.CRITICAL
        ? 'warning'
        : 'critical';

  let statusText;
  if (remainingExact < 0) {
    const overdueDays = Math.max(1, Math.ceil(Math.abs(remainingExact)));
    statusText = `Cạn • Trễ ${overdueDays} ngày`;
  } else if (daysLeft === 0) {
    statusText = 'Đến hạn hôm nay';
  } else {
    statusText = `Còn ${daysLeft}/${cycleDays} ngày`;
  }

  return {
    cycleDays,
    elapsedDays,
    daysLeft,
    healthPct,
    statusTier,
    isCritical: healthPct <= MAINTENANCE_HP_THRESHOLDS.CRITICAL,
    isLowHpNotify: healthPct < MAINTENANCE_HP_THRESHOLDS.NOTIFY_LOW,
    statusText,
  };
}

/**
 * Enrich and sort active maintenance items from lowest HP% to highest.
 * @param {Array<object>} items
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {Array<object>}
 */
export function sortMaintenanceByUrgency(items, nowDate = new Date()) {
  const list = Array.isArray(items) ? items : [];
  return list
    .filter((item) => item && !item.isArchived)
    .map((item) => ({
      ...item,
      health: computeMaintenanceHealth(item, nowDate),
    }))
    .sort((a, b) => {
      if (a.health.healthPct !== b.health.healthPct) {
        return a.health.healthPct - b.health.healthPct;
      }
      return (a.sortOrder || 0) - (b.sortOrder || 0);
    });
}

/**
 * Detect a free gap before the next upcoming event today for Smart Gap Filler.
 * @param {Array<object>} events
 * @param {Date|string|number} [nowDate=new Date()]
 * @param {number} [minGapMinutes=25]
 * @returns {{
 *   gapMinutes: number,
 *   gapLabel: string,
 *   nextEvent: object,
 *   suggestedCards: number,
 *   headline: string,
 *   subline: string
 * } | null}
 */
export function detectSmartGap(events, nowDate = new Date(), minGapMinutes = 25) {
  const now = toDateObj(nowDate);
  const todayStr = formatLocalDateISO(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const dayEvents = getEventsForDate(events, todayStr);

  // If user is currently in an event with explicit endTime, measure gap after it ends
  let effectiveStartMinutes = nowMinutes;
  for (const ev of dayEvents) {
    if (ev.isCompleted) continue;
    const s = parseTimeToMinutes(ev.startTime);
    const e = ev.endTime ? parseTimeToMinutes(ev.endTime) : null;
    if (s !== null && e !== null && s <= nowMinutes && e > nowMinutes) {
      effectiveStartMinutes = e;
    }
  }

  const nextUpcoming = dayEvents.find((ev) => {
    if (ev.isCompleted) return false;
    const s = parseTimeToMinutes(ev.startTime);
    return s !== null && s > effectiveStartMinutes;
  });

  if (!nextUpcoming) return null;

  const nextStartMinutes = parseTimeToMinutes(nextUpcoming.startTime);
  const gapMinutes = nextStartMinutes - effectiveStartMinutes;
  if (gapMinutes < minGapMinutes) return null;

  const hours = Math.floor(gapMinutes / 60);
  const mins = gapMinutes % 60;
  const gapLabel = hours > 0 ? (mins > 0 ? `${hours}h${mins}p` : `${hours}h`) : `${mins}p`;
  const suggestedCards = gapMinutes >= 120 ? 8 : gapMinutes >= 45 ? 5 : 3;

  return {
    gapMinutes,
    gapLabel,
    nextEvent: nextUpcoming,
    suggestedCards,
    headline: `Trống ${gapLabel} tới giờ ${nextUpcoming.title}`,
    subline: `Đủ để ôn ${suggestedCards} thẻ`,
  };
}

/**
 * Compute daily Heatmap level (0..3) from completion, maintenance recharges & pulse.
 * @param {{
 *   completedCount?: number,
 *   totalCount?: number,
 *   rechargesCount?: number,
 *   pulseLevel?: string | null
 * }} metrics
 * @returns {0 | 1 | 2 | 3}
 */
export function computeDailyHeatmapLevel({
  completedCount = 0,
  totalCount = 0,
  rechargesCount = 0,
  pulseLevel = null,
} = {}) {
  const done = Math.max(0, Number(completedCount) || 0);
  const total = Math.max(0, Number(totalCount) || 0);
  const recharges = Math.max(0, Number(rechargesCount) || 0);
  const hasPulse = Boolean(pulseLevel);

  if (done === 0 && recharges === 0 && !hasPulse) {
    return 0;
  }

  const baseRatio = total > 0 ? done / total : done > 0 ? 1 : 0;
  const bonus = recharges * 0.25 + (hasPulse ? 0.15 : 0);
  const score = baseRatio + bonus;

  if (score >= 0.9) return 3;
  if (score >= 0.5) return 2;
  return 1;
}

/**
 * Build the 14-day discipline heatmap ending on `todayDateStr`.
 * @param {Array<object>} pulses
 * @param {Array<object>} todayEvents
 * @param {string} todayDateStr
 * @returns {{
 *   days: Array<{
 *     dateStr: string,
 *     label: string,
 *     level: number,
 *     isToday: boolean,
 *     completedCount: number,
 *     totalCount: number,
 *     pulseLevel: string | null
 *   }>,
 *   todayDone: number,
 *   todayTotal: number,
 *   todayPct: number
 * }}
 */
export function build14DayHeatmap(pulses, todayEvents, todayDateStr) {
  const pulseMap = new Map();
  for (const p of Array.isArray(pulses) ? pulses : []) {
    if (p && p.pulseDate) {
      pulseMap.set(formatLocalDateISO(p.pulseDate), p);
    }
  }

  const evs = Array.isArray(todayEvents) ? todayEvents : [];
  const todayTotal = evs.length;
  const todayDone = evs.filter((e) => e.isCompleted).length;
  const todayPulseRow = pulseMap.get(todayDateStr) || null;
  const todayRecharges = Number(todayPulseRow?.maintenanceRechargesCount || 0);
  const todayPct =
    todayTotal > 0
      ? Math.round((todayDone / todayTotal) * 100)
      : todayRecharges > 0 || todayPulseRow?.pulseLevel
        ? 100
        : 0;

  const days = [];
  for (let offset = -13; offset <= 0; offset += 1) {
    const dateStr = addDaysISO(todayDateStr, offset);
    const isToday = offset === 0;
    const row = pulseMap.get(dateStr) || null;
    const level = isToday
      ? computeDailyHeatmapLevel({
          completedCount: todayDone,
          totalCount: todayTotal,
          rechargesCount: todayRecharges,
          pulseLevel: row?.pulseLevel || null,
        })
      : Math.max(0, Math.min(3, Number(row?.heatmapLevel ?? 0)));

    days.push({
      dateStr,
      label: formatShortDayMonth(dateStr),
      level,
      isToday,
      completedCount: isToday ? todayDone : Number(row?.completedEventsCount || 0),
      totalCount: isToday ? todayTotal : Number(row?.totalEventsCount || 0),
      pulseLevel: row?.pulseLevel || null,
    });
  }

  return {
    days,
    todayDone,
    todayTotal,
    todayPct,
  };
}

/**
 * Compute Discipline XP, Level and active Streak days across pulse history.
 * @param {Array<object>} pulses
 * @param {string} todayDateStr
 * @param {number} [todayLiveLevel=0]
 * @returns {{ totalXP: number, level: number, streakDays: number }}
 */
export function computeDisciplineStats(pulses, todayDateStr, todayLiveLevel = 0) {
  const list = Array.isArray(pulses) ? pulses : [];
  const pulseMap = new Map();
  let totalXP = 0;

  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    totalXP += Math.max(0, Number(p.xpEarned) || 0);
    if (p.pulseDate) {
      pulseMap.set(formatLocalDateISO(p.pulseDate), p);
    }
  }

  const level = Math.floor(totalXP / 100) + 1;

  const isDateActive = (dateStr) => {
    if (dateStr === todayDateStr && todayLiveLevel >= 1) return true;
    const row = pulseMap.get(dateStr);
    return Boolean(row && (Number(row.heatmapLevel) >= 1 || Number(row.xpEarned) > 0 || row.pulseLevel));
  };

  let cursor = isDateActive(todayDateStr) ? todayDateStr : addDaysISO(todayDateStr, -1);
  let streakDays = 0;
  for (let i = 0; i < 365; i += 1) {
    if (!isDateActive(cursor)) break;
    streakDays += 1;
    cursor = addDaysISO(cursor, -1);
  }

  return {
    totalXP,
    level,
    streakDays,
  };
}

/**
 * Build the 7-day Week Strip (Mon–Sun) around `anchorDateStr`.
 * @param {string} anchorDateStr
 * @param {string} selectedDateStr
 * @param {string} todayDateStr
 * @param {Array<object>} events
 * @returns {Array<{
 *   label: string,
 *   dayNum: number,
 *   dateStr: string,
 *   isSelected: boolean,
 *   isToday: boolean,
 *   hasEvents: boolean,
 *   hasPending: boolean
 * }>}
 */
export function buildWeekStripDays(anchorDateStr, selectedDateStr, todayDateStr, events) {
  const mondayStr = getWeekStartMondayISO(anchorDateStr);
  return WEEKDAY_LABELS_MON_FIRST.map((label, idx) => {
    const dateStr = addDaysISO(mondayStr, idx);
    const dt = parseIsoDateLocal(dateStr);
    const dayEvs = getEventsForDate(events, dateStr);
    return {
      label,
      dayNum: dt ? dt.getDate() : 1,
      dateStr,
      isSelected: dateStr === selectedDateStr,
      isToday: dateStr === todayDateStr,
      hasEvents: dayEvs.length > 0,
      hasPending: dayEvs.some((e) => !e.isCompleted),
    };
  });
}


/** Khung giờ hiển thị trên "bầu trời" của ngày (phút tính từ 0h). */
export const DAY_ARC_WINDOW = Object.freeze({ START: 5 * 60, END: 23 * 60 });

/**
 * Đổi các việc trong ngày thành vị trí trên cung mặt trời (0 = 5h sáng, 1 = 23h).
 * @param {Array<object>} dayEvents Việc của ngày hôm nay (đã qua getEventsForDate).
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{
 *   nowT: number,
 *   phase: 'dawn' | 'day' | 'dusk' | 'night',
 *   beads: Array<{ id: string, t: number, done: boolean }>,
 *   doneCount: number,
 *   totalCount: number,
 *   allDone: boolean
 * }}
 */
export function buildDayArc(dayEvents, nowDate = new Date()) {
  const now = toDateObj(nowDate);
  const { START, END } = DAY_ARC_WINDOW;
  const toT = (minutes) => Math.max(0, Math.min(1, (minutes - START) / (END - START)));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const list = (Array.isArray(dayEvents) ? dayEvents : []).filter(Boolean);

  const beads = [];
  for (const ev of list) {
    const minutes = parseTimeToMinutes(ev.startTime);
    if (minutes === null) continue;
    beads.push({ id: String(ev.id ?? ''), t: toT(minutes), done: Boolean(ev.isCompleted) });
  }

  const hour = now.getHours();
  const phase = hour < 5 || hour >= 19 ? 'night' : hour < 9 ? 'dawn' : hour < 16 ? 'day' : 'dusk';
  const doneCount = list.filter((ev) => ev.isCompleted).length;

  return {
    nowT: toT(nowMinutes),
    phase,
    beads,
    doneCount,
    totalCount: list.length,
    allDone: list.length > 0 && doneCount === list.length,
  };
}

/**
 * So sánh 7 ngày gần nhất (tính cả hôm nay) với 7 ngày liền trước.
 * @param {Array<object>} pulses
 * @param {{ completedCount?: number, level?: number }} today Số liệu sống của hôm nay.
 * @param {string} todayDateStr
 * @returns {{ doneCount: number, previousDoneCount: number, activeDays: number }}
 */
export function summarizeRecentWeek(pulses, today, todayDateStr) {
  const byDate = new Map();
  for (const p of Array.isArray(pulses) ? pulses : []) {
    if (p?.pulseDate) byDate.set(formatLocalDateISO(p.pulseDate), p);
  }
  let doneCount = Math.max(0, Number(today?.completedCount) || 0);
  let activeDays = Number(today?.level) >= 1 ? 1 : 0;
  let previousDoneCount = 0;
  for (let offset = 1; offset < 14; offset += 1) {
    const row = byDate.get(addDaysISO(todayDateStr, -offset));
    if (!row) continue;
    const done = Math.max(0, Number(row.completedEventsCount) || 0);
    if (offset < 7) {
      doneCount += done;
      if (Number(row.heatmapLevel) >= 1 || row.pulseLevel) activeDays += 1;
    } else {
      previousDoneCount += done;
    }
  }
  return { doneCount, previousDoneCount, activeDays };
}
