/**
 * Lịch & Bảo Trì V4 — Supabase Persistence, FinFlow Expense Sync & OS Notify Integration.
 * Kết nối trực tiếp 4 bảng `calendar_*` trên Supabase + `transactions` (FinFlow) + `os_notifications`.
 */

import { supabase, isSupabaseConfigured } from '../config/supabase.config.js';
import { createTransaction } from './storage.service.js';
import { createNotification, getNotifySettings } from './notify.service.js';
import { evaluateCalendarNotificationCandidates, isQuietHours } from '../rules/notify.rules.js';
import {
  CALENDAR_EVENT_CATEGORIES,
  DAILY_PULSE_LEVELS,
  DISCIPLINE_XP_REWARDS,
  RECURRENCE_RULES,
  computeDailyHeatmapLevel,
  formatLocalDateISO,
  formatTimeHHMM,
  getEventsForDate,
} from '../rules/calendar.rules.js';

export const CALENDAR_TABLES = Object.freeze({
  EVENTS: 'calendar_events',
  MAINTENANCE_ITEMS: 'calendar_maintenance_items',
  MAINTENANCE_LOGS: 'calendar_maintenance_logs',
  DAILY_PULSES: 'calendar_daily_pulses',
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function cleanText(value, maxLen = 500) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLen);
}

function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function requireSupabase() {
  if (!isSupabaseConfigured() || !supabase) {
    throw new Error('Chưa cấu hình Supabase cho Lịch & Bảo Trì.');
  }
  return supabase;
}

async function resolveUserId(explicitUserId = null) {
  if (typeof explicitUserId === 'string' && explicitUserId.trim()) {
    return explicitUserId.trim();
  }
  const client = requireSupabase();
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user?.id) {
    throw new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  }
  return data.user.id;
}

function isMissingTableError(error, tableName = '') {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  const msg = String(error.message || '');
  if (tableName && msg.toLowerCase().includes(tableName.toLowerCase())) {
    return /does not exist|could not find the table|relation/i.test(msg);
  }
  return /could not find the table|relation .* does not exist/i.test(msg);
}

function assertResult(res, contextLabel) {
  if (res?.error) {
    const err = new Error(`${contextLabel}: ${res.error.message || 'Lỗi Supabase.'}`);
    err.code = res.error.code;
    throw err;
  }
  return res?.data;
}

// ============================================================================
// Bidirectional Mappers (snake_case DB <-> camelCase App)
// ============================================================================

export function mapCalendarEventFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  const catKey = CALENDAR_EVENT_CATEGORIES[row.category] ? row.category : 'personal';
  const recKey = RECURRENCE_RULES[row.recurrence_rule] ? row.recurrence_rule : 'none';
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title ?? '',
    note: row.note ?? '',
    eventDate: typeof row.event_date === 'string' ? row.event_date.slice(0, 10) : '',
    startTime: formatTimeHHMM(row.start_time, '09:00'),
    endTime: row.end_time ? formatTimeHHMM(row.end_time, '') : '',
    category: catKey,
    color: HEX_COLOR_REGEX.test(row.color || '')
      ? row.color
      : CALENDAR_EVENT_CATEGORIES[catKey].color,
    estimatedCost: Math.max(0, toFiniteNumber(row.estimated_cost, 0)),
    isCompleted: Boolean(row.is_completed),
    completedAt: row.completed_at ?? null,
    recurrenceRule: recKey,
    recurrenceEndDate: row.recurrence_end_date ? String(row.recurrence_end_date).slice(0, 10) : null,
    parentEventId: row.parent_event_id ?? null,
    isSyncedFinflow: Boolean(row.is_synced_finflow),
    syncedTransactionId: row.synced_transaction_id ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapCalendarEventToDb(ev = {}, userId = null) {
  const catKey = CALENDAR_EVENT_CATEGORIES[ev.category] ? ev.category : 'personal';
  const catMeta = CALENDAR_EVENT_CATEGORIES[catKey];
  const recKey = RECURRENCE_RULES[ev.recurrenceRule] ? ev.recurrenceRule : 'none';
  const startTime = formatTimeHHMM(ev.startTime, '09:00');
  const rawEnd = ev.endTime ? formatTimeHHMM(ev.endTime, '') : '';
  const endTime = rawEnd && rawEnd >= startTime ? `${rawEnd}:00` : null;

  const payload = {
    title: cleanText(ev.title, 160) || 'Sự kiện mới',
    note: cleanText(ev.note, 1000),
    event_date: formatLocalDateISO(ev.eventDate || new Date()),
    start_time: `${startTime}:00`,
    end_time: endTime,
    category: catKey,
    color: HEX_COLOR_REGEX.test(ev.color || '') ? ev.color : catMeta.color,
    estimated_cost: Math.max(0, toFiniteNumber(ev.estimatedCost, 0)),
    is_completed: Boolean(ev.isCompleted),
    completed_at: ev.isCompleted ? ev.completedAt || new Date().toISOString() : null,
    recurrence_rule: recKey,
    recurrence_end_date: ev.recurrenceEndDate ? formatLocalDateISO(ev.recurrenceEndDate) : null,
    parent_event_id: isUuid(ev.parentEventId) ? ev.parentEventId.trim() : null,
    is_synced_finflow: Boolean(ev.isSyncedFinflow),
    synced_transaction_id:
      ev.isSyncedFinflow && isUuid(ev.syncedTransactionId) ? ev.syncedTransactionId.trim() : null,
  };
  if (userId || ev.userId) payload.user_id = userId || ev.userId;
  if (isUuid(ev.id)) payload.id = ev.id.trim();
  return payload;
}

export function mapMaintenanceItemFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title ?? '',
    cycleDays: Math.max(1, Math.trunc(toFiniteNumber(row.cycle_days, 30))),
    lastDoneAt: row.last_done_at ?? row.created_at ?? new Date().toISOString(),
    estimatedCost: Math.max(0, toFiniteNumber(row.estimated_cost, 0)),
    defaultCategoryCode: row.default_category_code || 'other_expense',
    note: row.note ?? '',
    isArchived: Boolean(row.is_archived),
    sortOrder: Math.trunc(toFiniteNumber(row.sort_order, 0)),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapMaintenanceItemToDb(item = {}, userId = null) {
  const payload = {
    title: cleanText(item.title, 160) || 'Hạng mục bảo trì',
    cycle_days: Math.max(1, Math.min(3650, Math.trunc(toFiniteNumber(item.cycleDays, 30)))),
    last_done_at: item.lastDoneAt || new Date().toISOString(),
    estimated_cost: Math.max(0, toFiniteNumber(item.estimatedCost, 0)),
    default_category_code: cleanText(item.defaultCategoryCode, 50) || 'other_expense',
    note: cleanText(item.note, 1000),
    is_archived: Boolean(item.isArchived),
    sort_order: Math.trunc(toFiniteNumber(item.sortOrder, 0)),
  };
  if (userId || item.userId) payload.user_id = userId || item.userId;
  if (isUuid(item.id)) payload.id = item.id.trim();
  return payload;
}

export function mapMaintenanceLogFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    userId: row.user_id,
    maintenanceItemId: row.maintenance_item_id,
    rechargedAt: row.recharged_at ?? row.created_at ?? new Date().toISOString(),
    actualCost: Math.max(0, toFiniteNumber(row.actual_cost, 0)),
    note: row.note ?? '',
    isSyncedFinflow: Boolean(row.is_synced_finflow),
    syncedTransactionId: row.synced_transaction_id ?? null,
    createdAt: row.created_at ?? null,
  };
}

export function mapDailyPulseFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    userId: row.user_id,
    pulseDate: typeof row.pulse_date === 'string' ? row.pulse_date.slice(0, 10) : '',
    pulseLevel: DAILY_PULSE_LEVELS[row.pulse_level] ? row.pulse_level : null,
    completedEventsCount: Math.max(0, Math.trunc(toFiniteNumber(row.completed_events_count, 0))),
    totalEventsCount: Math.max(0, Math.trunc(toFiniteNumber(row.total_events_count, 0))),
    maintenanceRechargesCount: Math.max(
      0,
      Math.trunc(toFiniteNumber(row.maintenance_recharges_count, 0))
    ),
    xpEarned: Math.max(0, Math.trunc(toFiniteNumber(row.xp_earned, 0))),
    heatmapLevel: Math.max(0, Math.min(3, Math.trunc(toFiniteNumber(row.heatmap_level, 0)))),
    note: row.note ?? '',
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

// ============================================================================
// Bundle Loader
// ============================================================================

/**
 * Tải toàn bộ dữ liệu Lịch & Bảo Trì V4 song song từ 4 bảng Supabase.
 * Tự động trả `schemaMissing: true` nếu bảng chưa được tạo.
 * @param {string|null} [userId=null]
 */
export async function loadCalendarBundle(userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);

  const [evRes, maintRes, logsRes, pulsesRes] = await Promise.all([
    client
      .from(CALENDAR_TABLES.EVENTS)
      .select('*')
      .eq('user_id', uid)
      .order('event_date', { ascending: true })
      .order('start_time', { ascending: true }),
    client
      .from(CALENDAR_TABLES.MAINTENANCE_ITEMS)
      .select('*')
      .eq('user_id', uid)
      .eq('is_archived', false)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    client
      .from(CALENDAR_TABLES.MAINTENANCE_LOGS)
      .select('*')
      .eq('user_id', uid)
      .order('recharged_at', { ascending: false })
      .limit(50),
    client
      .from(CALENDAR_TABLES.DAILY_PULSES)
      .select('*')
      .eq('user_id', uid)
      .order('pulse_date', { ascending: false })
      .limit(120),
  ]);

  const missing =
    isMissingTableError(evRes.error, CALENDAR_TABLES.EVENTS) ||
    isMissingTableError(maintRes.error, CALENDAR_TABLES.MAINTENANCE_ITEMS) ||
    isMissingTableError(logsRes.error, CALENDAR_TABLES.MAINTENANCE_LOGS) ||
    isMissingTableError(pulsesRes.error, CALENDAR_TABLES.DAILY_PULSES);

  if (missing) {
    return {
      events: [],
      maintenanceItems: [],
      maintenanceLogs: [],
      dailyPulses: [],
      schemaMissing: true,
    };
  }

  return {
    events: (assertResult(evRes, 'Lỗi tải lịch trình') || []).map(mapCalendarEventFromDb),
    maintenanceItems: (assertResult(maintRes, 'Lỗi tải hạng mục bảo trì') || []).map(
      mapMaintenanceItemFromDb
    ),
    maintenanceLogs: (assertResult(logsRes, 'Lỗi tải lịch sử bảo trì') || []).map(
      mapMaintenanceLogFromDb
    ),
    dailyPulses: (assertResult(pulsesRes, 'Lỗi tải nhật ký kỷ luật') || []).map(
      mapDailyPulseFromDb
    ),
    schemaMissing: false,
  };
}

// ============================================================================
// Daily Pulse / XP Upsert Helper
// ============================================================================

async function upsertPulseMetrics(client, uid, dateStr, patch = {}) {
  const { data: existingRow, error: fetchErr } = await client
    .from(CALENDAR_TABLES.DAILY_PULSES)
    .select('*')
    .eq('user_id', uid)
    .eq('pulse_date', dateStr)
    .maybeSingle();

  if (fetchErr) {
    throw new Error(`Lỗi đọc nhật ký ngày ${dateStr}: ${fetchErr.message}`);
  }

  const existing = existingRow ? mapDailyPulseFromDb(existingRow) : null;
  const completedCount =
    patch.completedEventsCount !== undefined
      ? Math.max(0, Math.trunc(patch.completedEventsCount))
      : existing?.completedEventsCount || 0;
  const totalCount =
    patch.totalEventsCount !== undefined
      ? Math.max(0, Math.trunc(patch.totalEventsCount))
      : existing?.totalEventsCount || 0;
  const rechargesCount = Math.max(
    0,
    (existing?.maintenanceRechargesCount || 0) + Math.trunc(patch.deltaRecharges || 0)
  );
  const pulseLevel = patch.pulseLevel !== undefined ? patch.pulseLevel : existing?.pulseLevel || null;
  const xpEarned = Math.max(
    0,
    (existing?.xpEarned || 0) + Math.trunc(patch.deltaXP || 0)
  );
  const heatmapLevel = computeDailyHeatmapLevel({
    completedCount,
    totalCount,
    rechargesCount,
    pulseLevel,
  });

  const payload = {
    user_id: uid,
    pulse_date: dateStr,
    pulse_level: pulseLevel,
    completed_events_count: completedCount,
    total_events_count: totalCount,
    maintenance_recharges_count: rechargesCount,
    xp_earned: xpEarned,
    heatmap_level: heatmapLevel,
    note: patch.note !== undefined ? cleanText(patch.note, 500) : existing?.note || '',
  };

  const res = await client
    .from(CALENDAR_TABLES.DAILY_PULSES)
    .upsert(payload, { onConflict: 'user_id,pulse_date' })
    .select('*')
    .single();

  return mapDailyPulseFromDb(assertResult(res, 'Không thể lưu nhịp kỷ luật ngày'));
}

// ============================================================================
// CRUD: Calendar Events
// ============================================================================

export async function createCalendarEvent(eventPayload, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const payload = mapCalendarEventToDb({ ...eventPayload, id: undefined }, uid);
  const res = await client.from(CALENDAR_TABLES.EVENTS).insert(payload).select('*').single();
  return mapCalendarEventFromDb(assertResult(res, 'Không thể tạo sự kiện lịch'));
}

export async function updateCalendarEvent(eventId, updates, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const payload = mapCalendarEventToDb({ ...updates, id: undefined }, uid);
  delete payload.user_id;
  const res = await client
    .from(CALENDAR_TABLES.EVENTS)
    .update(payload)
    .eq('id', eventId)
    .eq('user_id', uid)
    .select('*')
    .single();
  return mapCalendarEventFromDb(assertResult(res, 'Không thể cập nhật sự kiện lịch'));
}

export async function deleteCalendarEvent(eventId, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const res = await client
    .from(CALENDAR_TABLES.EVENTS)
    .delete()
    .eq('id', eventId)
    .eq('user_id', uid);
  assertResult(res, 'Không thể xóa sự kiện lịch');
  return true;
}

/**
 * Đánh dấu hoàn thành / hoàn tác một sự kiện.
 * Nếu là occurrence ảo của sự kiện lặp lại, tự động materialize bản ghi con riêng cho ngày đó.
 */
export async function toggleCalendarEventComplete(
  targetEvent,
  nextCompleted,
  { allEvents = [], userId = null } = {}
) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const completedBool = Boolean(nextCompleted);
  const completedAt = completedBool ? new Date().toISOString() : null;
  let savedEvent;

  if (targetEvent?.isVirtualOccurrence) {
    const instancePayload = mapCalendarEventToDb(
      {
        title: targetEvent.title,
        note: targetEvent.note,
        eventDate: targetEvent.eventDate,
        startTime: targetEvent.startTime,
        endTime: targetEvent.endTime,
        category: targetEvent.category,
        color: targetEvent.color,
        estimatedCost: targetEvent.estimatedCost,
        isCompleted: completedBool,
        completedAt,
        recurrenceRule: 'none',
        parentEventId: targetEvent.sourceTemplateId || targetEvent.id,
      },
      uid
    );
    const insRes = await client
      .from(CALENDAR_TABLES.EVENTS)
      .insert(instancePayload)
      .select('*')
      .single();
    savedEvent = mapCalendarEventFromDb(
      assertResult(insRes, 'Không thể lưu trạng thái sự kiện lặp lại')
    );
  } else {
    const updRes = await client
      .from(CALENDAR_TABLES.EVENTS)
      .update({
        is_completed: completedBool,
        completed_at: completedAt,
      })
      .eq('id', targetEvent.id)
      .eq('user_id', uid)
      .select('*')
      .single();
    savedEvent = mapCalendarEventFromDb(
      assertResult(updRes, 'Không thể cập nhật trạng thái sự kiện')
    );
  }

  const eventDate = savedEvent.eventDate;
  const mergedEvents = allEvents.some((e) => e.id === savedEvent.id)
    ? allEvents.map((e) => (e.id === savedEvent.id ? savedEvent : e))
    : [...allEvents, savedEvent];
  const dayEvents = getEventsForDate(mergedEvents, eventDate);
  const completedEventsCount = dayEvents.filter((e) => e.isCompleted).length;
  const deltaXP = completedBool ? DISCIPLINE_XP_REWARDS.EVENT_COMPLETE : 0;

  const updatedPulse = await upsertPulseMetrics(client, uid, eventDate, {
    completedEventsCount,
    totalEventsCount: dayEvents.length,
    deltaXP,
  });

  return {
    event: savedEvent,
    pulse: updatedPulse,
    awardedXP: deltaXP,
  };
}

// ============================================================================
// CRUD: Maintenance Items & 100% Recharge
// ============================================================================

export async function createMaintenanceItem(itemPayload, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const payload = mapMaintenanceItemToDb({ ...itemPayload, id: undefined }, uid);
  const res = await client
    .from(CALENDAR_TABLES.MAINTENANCE_ITEMS)
    .insert(payload)
    .select('*')
    .single();
  return mapMaintenanceItemFromDb(assertResult(res, 'Không thể tạo hạng mục bảo trì'));
}

export async function updateMaintenanceItem(itemId, updates, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const payload = mapMaintenanceItemToDb({ ...updates, id: undefined }, uid);
  delete payload.user_id;
  const res = await client
    .from(CALENDAR_TABLES.MAINTENANCE_ITEMS)
    .update(payload)
    .eq('id', itemId)
    .eq('user_id', uid)
    .select('*')
    .single();
  return mapMaintenanceItemFromDb(assertResult(res, 'Không thể cập nhật hạng mục bảo trì'));
}

export async function deleteMaintenanceItem(itemId, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const res = await client
    .from(CALENDAR_TABLES.MAINTENANCE_ITEMS)
    .delete()
    .eq('id', itemId)
    .eq('user_id', uid);
  assertResult(res, 'Không thể xóa hạng mục bảo trì');
  return true;
}

/**
 * Nạp lại 100% Sinh Lực bảo trì: tạo log lịch sử, đặt lại `last_done_at = NOW()` và cộng +25 ĐKL.
 */
export async function rechargeMaintenanceItem(
  item,
  { actualCost, note = '', todayEvents = [], userId = null } = {}
) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const nowIso = new Date().toISOString();
  const todayStr = formatLocalDateISO(new Date());
  const cost = Math.max(0, toFiniteNumber(actualCost ?? item?.estimatedCost, 0));

  const logRes = await client
    .from(CALENDAR_TABLES.MAINTENANCE_LOGS)
    .insert({
      user_id: uid,
      maintenance_item_id: item.id,
      recharged_at: nowIso,
      actual_cost: cost,
      note: cleanText(note || item.note, 500),
      is_synced_finflow: false,
    })
    .select('*')
    .single();
  const createdLog = mapMaintenanceLogFromDb(
    assertResult(logRes, 'Không thể lưu lịch sử bảo trì')
  );

  const itemRes = await client
    .from(CALENDAR_TABLES.MAINTENANCE_ITEMS)
    .update({ last_done_at: nowIso })
    .eq('id', item.id)
    .eq('user_id', uid)
    .select('*')
    .single();
  const updatedItem = mapMaintenanceItemFromDb(
    assertResult(itemRes, 'Không thể cập nhật chu kỳ bảo trì')
  );

  const completedCount = todayEvents.filter((e) => e.isCompleted).length;
  const updatedPulse = await upsertPulseMetrics(client, uid, todayStr, {
    completedEventsCount: completedCount,
    totalEventsCount: todayEvents.length,
    deltaRecharges: 1,
    deltaXP: DISCIPLINE_XP_REWARDS.MAINTENANCE_RECHARGE,
  });

  return {
    updatedItem,
    createdLog,
    updatedPulse,
    awardedXP: DISCIPLINE_XP_REWARDS.MAINTENANCE_RECHARGE,
  };
}

// ============================================================================
// Daily Pulse & Gap Filler XP
// ============================================================================

export async function saveDailyPulseCheckIn(
  pulseDateStr,
  pulseLevel,
  { dayEvents = [], existingPulse = null, userId = null } = {}
) {
  if (!DAILY_PULSE_LEVELS[pulseLevel]) {
    throw new Error('Mức năng lượng Daily Pulse không hợp lệ.');
  }
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const isFirstOfDay = !(existingPulse && existingPulse.pulseLevel);
  const awardedXP = isFirstOfDay ? DISCIPLINE_XP_REWARDS.DAILY_PULSE : 0;

  const pulse = await upsertPulseMetrics(client, uid, pulseDateStr, {
    pulseLevel,
    completedEventsCount: dayEvents.filter((e) => e.isCompleted).length,
    totalEventsCount: dayEvents.length,
    deltaXP: awardedXP,
  });

  return { pulse, awardedXP };
}

export async function awardGapFillerXP(
  todayDateStr,
  { dayEvents = [], userId = null } = {}
) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  return upsertPulseMetrics(client, uid, todayDateStr, {
    completedEventsCount: dayEvents.filter((e) => e.isCompleted).length,
    totalEventsCount: dayEvents.length,
    deltaXP: DISCIPLINE_XP_REWARDS.GAP_FILLER,
  });
}

// ============================================================================
// One-Tap FinFlow Expense Sync
// ============================================================================

/**
 * Đồng bộ 1 chạm chi phí từ Bảo trì hoặc Sự kiện Lịch sang bảng `transactions` của FinFlow,
 * đồng thời cập nhật cờ `is_synced_finflow` + `synced_transaction_id` để chống ghi trùng.
 */
export async function syncCalendarExpenseToFinFlow({
  sourceType,
  sourceId,
  title,
  amount,
  txDate,
  categoryCode = 'other_expense',
  walletId = 'cash',
  note = '',
  userId = null,
}) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const safeAmount = toFiniteNumber(amount, 0);
  if (safeAmount <= 0) {
    throw new Error('Số tiền chi phí phải lớn hơn 0 ₫ để ghi sang FinFlow.');
  }

  const prefix = sourceType === 'maintenance_log' ? '[Bảo trì]' : '[Lịch trình]';
  const txNote = cleanText(note ? `${prefix} ${title} — ${note}` : `${prefix} ${title}`, 500);

  const createdTx = await createTransaction(
    {
      type: 'expense',
      amount: safeAmount,
      txDate: formatLocalDateISO(txDate || new Date()),
      walletId: walletId || 'cash',
      categoryId: categoryCode || 'other_expense',
      note: txNote,
    },
    uid
  );

  if (sourceType === 'maintenance_log' && isUuid(sourceId)) {
    const updRes = await client
      .from(CALENDAR_TABLES.MAINTENANCE_LOGS)
      .update({
        actual_cost: safeAmount,
        is_synced_finflow: true,
        synced_transaction_id: createdTx.id,
      })
      .eq('id', sourceId)
      .eq('user_id', uid);
    assertResult(updRes, 'Đã ghi FinFlow nhưng không cập nhật được log bảo trì');
  } else if (sourceType === 'event' && isUuid(sourceId)) {
    const updRes = await client
      .from(CALENDAR_TABLES.EVENTS)
      .update({
        is_synced_finflow: true,
        synced_transaction_id: createdTx.id,
      })
      .eq('id', sourceId)
      .eq('user_id', uid);
    assertResult(updRes, 'Đã ghi FinFlow nhưng không cập nhật được sự kiện lịch');
  }

  return { transaction: createdTx };
}

// ============================================================================
// OS Notify Sync (Dedupe-Safe)
// ============================================================================

/**
 * Đánh giá và đẩy các thông báo Lịch & Bảo Trì vào `os_notifications`.
 * Tuân thủ cấu hình `app_preferences.calendar` và Giờ Yên Lặng (`quiet_start..quiet_end`).
 */
export async function syncCalendarNotifications({
  events = [],
  maintenanceItems = [],
  dailyPulses = [],
  nowDate = new Date(),
} = {}) {
  if (!isSupabaseConfigured() || !supabase) {
    return { skipped: true, reason: 'unconfigured', created: [] };
  }

  let settings = null;
  try {
    settings = await getNotifySettings();
  } catch {
    settings = null;
  }

  if (settings) {
    if (settings.app_preferences?.calendar === false) {
      return { skipped: true, reason: 'app_disabled', created: [] };
    }
    if (isQuietHours(nowDate, settings.quiet_start, settings.quiet_end)) {
      return { skipped: true, reason: 'quiet_hours', created: [] };
    }
  }

  const todayStr = formatLocalDateISO(nowDate);
  const todayPulse =
    (Array.isArray(dailyPulses) ? dailyPulses : []).find(
      (p) => p && formatLocalDateISO(p.pulseDate) === todayStr
    ) || null;

  const candidates = evaluateCalendarNotificationCandidates({
    events,
    maintenanceItems,
    todayPulse,
    nowDate,
  });

  if (candidates.length === 0) {
    return { skipped: false, created: [] };
  }

  const results = await Promise.allSettled(
    candidates.map((cand) => createNotification(cand))
  );
  const created = results
    .filter((r) => r.status === 'fulfilled' && r.value)
    .map((r) => r.value);
  const failure = results.find((r) => r.status === 'rejected');
  if (failure) console.warn('[Life OS] Không tạo được thông báo:', failure.reason);

  return { skipped: false, created, failed: Boolean(failure) };
}

