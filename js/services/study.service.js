/**
 * Sách & Flashcard V9 — Supabase Persistence & OS Notify Integration.
 * Kết nối trực tiếp 4 bảng `study_*` trên Supabase + `os_notifications`.
 * ZERO AUDIO: Không tích hợp phát âm hay nhận diện giọng nói.
 */

import { supabase, isSupabaseConfigured } from '../config/supabase.config.js';
import { createNotification, getNotifySettings } from './notify.service.js';
import { evaluateStudyNotificationCandidates, isQuietHours } from '../rules/notify.rules.js';
import {
  STARTER_BOOK_HIGHLIGHTS,
  STARTER_FLASHCARDS,
  STUDY_XP_REWARDS,
  computeNextSrsState,
  formatLocalDateISO,
  parseAndValidateStudyImportJson,
} from '../rules/study.rules.js';

export const STUDY_TABLES = Object.freeze({
  FLASHCARDS: 'study_flashcards',
  BOOKS: 'study_books',
  BOOK_HIGHLIGHTS: 'study_book_highlights',
  DAILY_LOGS: 'study_daily_logs',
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
    throw new Error('Chưa cấu hình Supabase cho Sách & Flashcard.');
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

export function mapFlashcardFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    userId: row.user_id,
    front: row.front ?? '',
    back: row.back ?? '',
    phonetic: row.phonetic ?? '',
    example: row.example ?? '',
    deck: row.deck || 'Giao tiếp',
    tags: Array.isArray(row.tags) ? row.tags : [],
    box: Math.max(1, Math.min(5, Math.trunc(toFiniteNumber(row.box, 1)))),
    intervalDays: Math.max(0, Math.trunc(toFiniteNumber(row.interval_days, 0))),
    easeFactor: Math.max(1.3, Math.min(3.5, toFiniteNumber(row.ease_factor, 2.5))),
    nextReviewAt: row.next_review_at ?? row.created_at ?? new Date().toISOString(),
    lastReviewedAt: row.last_reviewed_at ?? null,
    reviewCount: Math.max(0, Math.trunc(toFiniteNumber(row.review_count, 0))),
    lapseCount: Math.max(0, Math.trunc(toFiniteNumber(row.lapse_count, 0))),
    isArchived: Boolean(row.is_archived),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapFlashcardToDb(card = {}, userId = null) {
  const tags = Array.isArray(card.tags)
    ? card.tags.map((t) => cleanText(t, 40)).filter(Boolean)
    : [];
  const payload = {
    front: cleanText(card.front, 300) || 'Mẫu câu mới',
    back: cleanText(card.back, 500) || 'Chưa có nghĩa',
    phonetic: cleanText(card.phonetic, 1200),
    example: cleanText(card.example, 600),
    deck: cleanText(card.deck, 80) || 'Giao tiếp',
    tags,
    box: Math.max(1, Math.min(5, Math.trunc(toFiniteNumber(card.box, 1)))),
    interval_days: Math.max(0, Math.trunc(toFiniteNumber(card.intervalDays, 0))),
    ease_factor: Math.max(1.3, Math.min(3.5, toFiniteNumber(card.easeFactor, 2.5))),
    next_review_at: card.nextReviewAt || new Date().toISOString(),
    last_reviewed_at: card.lastReviewedAt || null,
    review_count: Math.max(0, Math.trunc(toFiniteNumber(card.reviewCount, 0))),
    lapse_count: Math.max(0, Math.trunc(toFiniteNumber(card.lapseCount, 0))),
    is_archived: Boolean(card.isArchived),
  };
  if (userId || card.userId) payload.user_id = userId || card.userId;
  if (isUuid(card.id)) payload.id = card.id.trim();
  return payload;
}

export function mapBookFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title ?? '',
    author: row.author ?? '',
    sourceType: row.source_type || 'book',
    coverColor: HEX_COLOR_REGEX.test(row.cover_color || '') ? row.cover_color : '#F6F4EC',
    note: row.note ?? '',
    isArchived: Boolean(row.is_archived),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapBookHighlightFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  const rawHighlights = Array.isArray(row.highlights) ? row.highlights : [];
  return {
    id: row.id,
    userId: row.user_id,
    bookId: row.book_id ?? null,
    bookTitle: row.book_title ?? '',
    chapterLabel: row.chapter_label || 'Ý đúc kết cốt lõi',
    pageContent: row.page_content ?? '',
    highlights: rawHighlights
      .filter((h) => h && typeof h === 'object' && typeof h.text === 'string' && h.text.trim())
      .map((h) => ({
        text: h.text.trim(),
        color: typeof h.color === 'string' ? h.color : '#CCFF00',
        markedAt: h.marked_at || h.markedAt || null,
      })),
    actionNote: row.action_note ?? '',
    personalNote: row.personal_note ?? '',
    isHighlighted: Boolean(row.is_highlighted),
    highlightedAt: row.highlighted_at ?? null,
    reviewCount: Math.max(0, Math.trunc(toFiniteNumber(row.review_count, 0))),
    nextReviewAt: row.next_review_at ?? row.created_at ?? new Date().toISOString(),
    isArchived: Boolean(row.is_archived),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapBookHighlightToDb(item = {}, userId = null) {
  const highlights = Array.isArray(item.highlights)
    ? item.highlights
        .filter((h) => h && typeof h === 'object' && cleanText(h.text, 500))
        .map((h) => ({
          text: cleanText(h.text, 500),
          color: HEX_COLOR_REGEX.test(h.color || '') ? h.color : '#CCFF00',
          marked_at: h.markedAt || h.marked_at || new Date().toISOString(),
        }))
    : [];

  const payload = {
    book_id: isUuid(item.bookId) ? item.bookId.trim() : null,
    book_title: cleanText(item.bookTitle, 200) || 'Sổ tay đọc sách',
    chapter_label: cleanText(item.chapterLabel, 160) || 'Ý đúc kết cốt lõi',
    page_content: cleanText(item.pageContent, 2500) || 'Trích dẫn mới',
    highlights,
    action_note: cleanText(item.actionNote, 1000),
    personal_note: cleanText(item.personalNote, 1000),
    is_highlighted: Boolean(item.isHighlighted),
    highlighted_at: item.isHighlighted ? item.highlightedAt || new Date().toISOString() : null,
    review_count: Math.max(0, Math.trunc(toFiniteNumber(item.reviewCount, 0))),
    next_review_at: item.nextReviewAt || new Date().toISOString(),
    is_archived: Boolean(item.isArchived),
  };
  if (userId || item.userId) payload.user_id = userId || item.userId;
  if (isUuid(item.id)) payload.id = item.id.trim();
  return payload;
}

export function mapDailyLogFromDb(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    userId: row.user_id,
    studyDate: typeof row.study_date === 'string' ? row.study_date.slice(0, 10) : '',
    cardsReviewed: Math.max(0, Math.trunc(toFiniteNumber(row.cards_reviewed, 0))),
    booksHighlighted: Math.max(0, Math.trunc(toFiniteNumber(row.books_highlighted, 0))),
    reflexPassed: Math.max(0, Math.trunc(toFiniteNumber(row.reflex_passed, 0))),
    xpEarned: Math.max(0, Math.trunc(toFiniteNumber(row.xp_earned, 0))),
    bestCombo: Math.max(0, Math.trunc(toFiniteNumber(row.best_combo, 0))),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

// ============================================================================
// Bundle Loader
// ============================================================================

/**
 * Tải toàn bộ dữ liệu Sách & Flashcard V9 song song từ 4 bảng Supabase.
 * Trả `schemaMissing: true` nếu các bảng `study_*` chưa được khởi tạo.
 * @param {string|null} [userId=null]
 */
export async function loadStudyBundle(userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);

  const [fcRes, booksRes, hlRes, logsRes] = await Promise.all([
    client
      .from(STUDY_TABLES.FLASHCARDS)
      .select('*')
      .eq('user_id', uid)
      .eq('is_archived', false)
      .order('next_review_at', { ascending: true })
      .order('created_at', { ascending: false }),
    client
      .from(STUDY_TABLES.BOOKS)
      .select('*')
      .eq('user_id', uid)
      .eq('is_archived', false)
      .order('updated_at', { ascending: false }),
    client
      .from(STUDY_TABLES.BOOK_HIGHLIGHTS)
      .select('*')
      .eq('user_id', uid)
      .eq('is_archived', false)
      .order('created_at', { ascending: false }),
    client
      .from(STUDY_TABLES.DAILY_LOGS)
      .select('*')
      .eq('user_id', uid)
      .order('study_date', { ascending: false })
      .limit(180),
  ]);

  const missing =
    isMissingTableError(fcRes.error, STUDY_TABLES.FLASHCARDS) ||
    isMissingTableError(booksRes.error, STUDY_TABLES.BOOKS) ||
    isMissingTableError(hlRes.error, STUDY_TABLES.BOOK_HIGHLIGHTS) ||
    isMissingTableError(logsRes.error, STUDY_TABLES.DAILY_LOGS);

  if (missing) {
    return {
      flashcards: [],
      books: [],
      bookHighlights: [],
      dailyLogs: [],
      schemaMissing: true,
    };
  }

  return {
    flashcards: (assertResult(fcRes, 'Lỗi tải kho Flashcard') || []).map(mapFlashcardFromDb),
    books: (assertResult(booksRes, 'Lỗi tải danh mục sách') || []).map(mapBookFromDb),
    bookHighlights: (assertResult(hlRes, 'Lỗi tải ghi chú sách') || []).map(mapBookHighlightFromDb),
    dailyLogs: (assertResult(logsRes, 'Lỗi tải nhật ký học tập') || []).map(mapDailyLogFromDb),
    schemaMissing: false,
  };
}

// ============================================================================
// Daily Log / XP Upsert Helper
// ============================================================================

async function incrementStudyDailyLog(
  client,
  uid,
  dateStr,
  { cardsReviewedDelta = 0, booksHighlightedDelta = 0, reflexPassedDelta = 0, xpDelta = 0, comboCount = 0 } = {}
) {
  const { data: existingRow, error: fetchErr } = await client
    .from(STUDY_TABLES.DAILY_LOGS)
    .select('*')
    .eq('user_id', uid)
    .eq('study_date', dateStr)
    .maybeSingle();

  if (fetchErr) {
    throw new Error(`Lỗi đọc nhật ký học tập: ${fetchErr.message}`);
  }

  const nextRow = {
    user_id: uid,
    study_date: dateStr,
    cards_reviewed: Math.max(0, (existingRow?.cards_reviewed || 0) + cardsReviewedDelta),
    books_highlighted: Math.max(0, (existingRow?.books_highlighted || 0) + booksHighlightedDelta),
    reflex_passed: Math.max(0, (existingRow?.reflex_passed || 0) + reflexPassedDelta),
    xp_earned: Math.max(0, (existingRow?.xp_earned || 0) + xpDelta),
    best_combo: Math.max(existingRow?.best_combo || 0, Math.max(0, Math.trunc(Number(comboCount) || 0))),
  };

  const { data, error } = await client
    .from(STUDY_TABLES.DAILY_LOGS)
    .upsert(nextRow, { onConflict: 'user_id,study_date' })
    .select()
    .single();

  if (error) {
    throw new Error(`Lỗi cập nhật tiến độ ngày: ${error.message}`);
  }
  return mapDailyLogFromDb(data);
}

// ============================================================================
// Flashcards CRUD & SRS Review
// ============================================================================

export async function createFlashcard(payload, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const dbPayload = mapFlashcardToDb(payload, uid);
  delete dbPayload.id;

  const res = await client
    .from(STUDY_TABLES.FLASHCARDS)
    .insert(dbPayload)
    .select()
    .single();

  return mapFlashcardFromDb(assertResult(res, 'Không thể tạo thẻ Flashcard'));
}

export async function updateFlashcard(id, updates, userId = null) {
  if (!isUuid(id)) throw new Error('Mã thẻ Flashcard không hợp lệ.');
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const dbPayload = mapFlashcardToDb({ ...updates, id }, uid);
  delete dbPayload.id;
  delete dbPayload.user_id;

  const res = await client
    .from(STUDY_TABLES.FLASHCARDS)
    .update(dbPayload)
    .eq('id', id)
    .eq('user_id', uid)
    .select()
    .single();

  return mapFlashcardFromDb(assertResult(res, 'Không thể cập nhật thẻ Flashcard'));
}

export async function deleteFlashcard(id, userId = null) {
  if (!isUuid(id)) throw new Error('Mã thẻ Flashcard không hợp lệ.');
  const client = requireSupabase();
  const uid = await resolveUserId(userId);

  const res = await client
    .from(STUDY_TABLES.FLASHCARDS)
    .delete()
    .eq('id', id)
    .eq('user_id', uid);

  assertResult(res, 'Không thể xóa thẻ Flashcard');
  return true;
}

export async function recordFlashcardReview(card, rating, { userId = null, nowDate = new Date() } = {}) {
  if (!card?.id || !isUuid(card.id)) throw new Error('Mã thẻ Flashcard không hợp lệ.');
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const srsNext = computeNextSrsState(card, rating, nowDate);

  const updRes = await client
    .from(STUDY_TABLES.FLASHCARDS)
    .update({
      box: srsNext.box,
      interval_days: srsNext.intervalDays,
      ease_factor: srsNext.easeFactor,
      review_count: srsNext.reviewCount,
      lapse_count: srsNext.lapseCount,
      next_review_at: srsNext.nextReviewAt,
      last_reviewed_at: srsNext.lastReviewedAt,
    })
    .eq('id', card.id)
    .eq('user_id', uid)
    .select()
    .single();

  const updatedCard = mapFlashcardFromDb(assertResult(updRes, 'Không thể lưu tiến độ SRS thẻ'));
  const xpAwarded = rating === 'master' ? STUDY_XP_REWARDS.FLASHCARD_MASTER : 0;
  const dateStr = formatLocalDateISO(nowDate);
  const dailyLog = await incrementStudyDailyLog(client, uid, dateStr, {
    cardsReviewedDelta: 1,
    xpDelta: xpAwarded,
  });

  return { card: updatedCard, dailyLog, xpAwarded };
}

// ============================================================================
// Books & Highlights CRUD + Highlighter Action
// ============================================================================

export async function findOrCreateBookByTitle(title, userId = null, metadata = {}) {
  const cleanTitle = cleanText(title, 200);
  if (!cleanTitle) throw new Error('Tên sách không được để trống.');
  const cleanAuthor = cleanText(metadata?.author, 160);
  const cleanNote = cleanText(metadata?.note, 500);
  const client = requireSupabase();
  const uid = await resolveUserId(userId);

  const { data: existingList, error: findErr } = await client
    .from(STUDY_TABLES.BOOKS)
    .select('*')
    .eq('user_id', uid)
    .eq('is_archived', false)
    .ilike('title', cleanTitle)
    .limit(5);

  if (findErr) {
    throw new Error(`Lỗi tra cứu sách: ${findErr.message}`);
  }

  const exact = (existingList || []).find(
    (b) => String(b.title || '').trim().toLowerCase() === cleanTitle.toLowerCase()
  );
  if (exact) {
    const patch = {};
    if (cleanAuthor && !cleanText(exact.author, 160)) patch.author = cleanAuthor;
    if (cleanNote && !cleanText(exact.note, 500)) patch.note = cleanNote;
    if (Object.keys(patch).length > 0) {
      const { data: updatedBook } = await client
        .from(STUDY_TABLES.BOOKS)
        .update(patch)
        .eq('id', exact.id)
        .eq('user_id', uid)
        .select()
        .maybeSingle();
      if (updatedBook) return mapBookFromDb(updatedBook);
    }
    return mapBookFromDb(exact);
  }

  const insertRes = await client
    .from(STUDY_TABLES.BOOKS)
    .insert({
      user_id: uid,
      title: cleanTitle,
      author: cleanAuthor,
      note: cleanNote,
      source_type: 'book',
      cover_color: '#F6F4EC',
    })
    .select()
    .single();

  if (insertRes.error) {
    // Xử lý race-condition nếu có unique violation
    if (String(insertRes.error.code || '') === '23505') {
      const retry = await client
        .from(STUDY_TABLES.BOOKS)
        .select('*')
        .eq('user_id', uid)
        .eq('is_archived', false)
        .ilike('title', cleanTitle)
        .limit(1)
        .maybeSingle();
      if (retry.data) return mapBookFromDb(retry.data);
    }
    throw new Error(`Không thể lưu đầu sách: ${insertRes.error.message}`);
  }

  return mapBookFromDb(insertRes.data);
}

export async function createBookHighlight(payload, userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const book = await findOrCreateBookByTitle(payload?.bookTitle, uid);

  const initialHighlights = [];
  const hlText = cleanText(payload?.highlightText, 500);
  if (hlText) {
    initialHighlights.push({
      text: hlText,
      color: '#CCFF00',
      markedAt: new Date().toISOString(),
    });
  }

  const dbPayload = mapBookHighlightToDb(
    {
      ...payload,
      bookId: book.id,
      bookTitle: book.title,
      highlights: Array.isArray(payload?.highlights) && payload.highlights.length > 0
        ? payload.highlights
        : initialHighlights,
    },
    uid
  );
  delete dbPayload.id;

  const res = await client
    .from(STUDY_TABLES.BOOK_HIGHLIGHTS)
    .insert(dbPayload)
    .select()
    .single();

  return {
    book,
    highlight: mapBookHighlightFromDb(assertResult(res, 'Không thể lưu ý đúc kết sách')),
  };
}

export async function updateBookHighlight(id, updates, userId = null) {
  if (!isUuid(id)) throw new Error('Mã ghi chú sách không hợp lệ.');
  const client = requireSupabase();
  const uid = await resolveUserId(userId);

  let book = null;
  if (cleanText(updates?.bookTitle, 200)) {
    book = await findOrCreateBookByTitle(updates.bookTitle, uid);
  }

  const nextHighlights = Array.isArray(updates?.highlights)
    ? updates.highlights
    : cleanText(updates?.highlightText, 500)
      ? [{ text: cleanText(updates.highlightText, 500), color: '#CCFF00', markedAt: new Date().toISOString() }]
      : [];

  const dbPayload = mapBookHighlightToDb(
    {
      ...updates,
      id,
      bookId: book?.id || updates?.bookId || null,
      bookTitle: book?.title || updates?.bookTitle,
      highlights: nextHighlights,
    },
    uid
  );
  delete dbPayload.id;
  delete dbPayload.user_id;

  const res = await client
    .from(STUDY_TABLES.BOOK_HIGHLIGHTS)
    .update(dbPayload)
    .eq('id', id)
    .eq('user_id', uid)
    .select()
    .single();

  return {
    book,
    highlight: mapBookHighlightFromDb(assertResult(res, 'Không thể cập nhật ý đúc kết sách')),
  };
}

export async function deleteBookHighlight(id, userId = null) {
  if (!isUuid(id)) throw new Error('Mã ghi chú sách không hợp lệ.');
  const client = requireSupabase();
  const uid = await resolveUserId(userId);

  const res = await client
    .from(STUDY_TABLES.BOOK_HIGHLIGHTS)
    .delete()
    .eq('id', id)
    .eq('user_id', uid);

  assertResult(res, 'Không thể xóa ý đúc kết sách');
  return true;
}

export async function markBookHighlighted(
  highlightItem,
  highlightText = '',
  { userId = null, nowDate = new Date() } = {}
) {
  if (!highlightItem?.id || !isUuid(highlightItem.id)) {
    throw new Error('Mã trang sách không hợp lệ.');
  }
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const now = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const nowIso = now.toISOString();
  const nextReviewIso = new Date(now.getTime() + 3 * 86400000).toISOString();

  const existingList = Array.isArray(highlightItem.highlights) ? highlightItem.highlights : [];
  const cleanTarget = cleanText(highlightText, 500);
  const merged = existingList.map((h) => ({
    text: cleanText(h.text, 500),
    color: HEX_COLOR_REGEX.test(h.color || '') ? h.color : '#CCFF00',
    marked_at: h.markedAt || h.marked_at || nowIso,
  }));

  if (
    cleanTarget &&
    !merged.some((h) => h.text.toLowerCase() === cleanTarget.toLowerCase())
  ) {
    merged.push({
      text: cleanTarget,
      color: '#CCFF00',
      marked_at: nowIso,
    });
  }

  const isFirstTime = !highlightItem.isHighlighted;
  const updRes = await client
    .from(STUDY_TABLES.BOOK_HIGHLIGHTS)
    .update({
      highlights: merged,
      is_highlighted: true,
      highlighted_at: highlightItem.highlightedAt || nowIso,
      review_count: Math.max(0, (Number(highlightItem.reviewCount) || 0) + 1),
      next_review_at: nextReviewIso,
    })
    .eq('id', highlightItem.id)
    .eq('user_id', uid)
    .select()
    .single();

  const updatedHighlight = mapBookHighlightFromDb(
    assertResult(updRes, 'Không thể lưu dấu bút dạ quang')
  );
  const xpAwarded = isFirstTime
    ? STUDY_XP_REWARDS.BOOK_HIGHLIGHT
    : STUDY_XP_REWARDS.BOOK_REVIEW;
  const dailyLog = await incrementStudyDailyLog(client, uid, formatLocalDateISO(now), {
    booksHighlightedDelta: 1,
    xpDelta: xpAwarded,
  });

  return { highlight: updatedHighlight, dailyLog, xpAwarded };
}

// ============================================================================
// Reflex 5s Progress
// ============================================================================

export async function recordReflexPass(comboCount = 1, { userId = null, nowDate = new Date() } = {}) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const xpAwarded = STUDY_XP_REWARDS.REFLEX_PASS;
  const dailyLog = await incrementStudyDailyLog(client, uid, formatLocalDateISO(nowDate), {
    reflexPassedDelta: 1,
    xpDelta: xpAwarded,
    comboCount,
  });

  return { dailyLog, xpAwarded };
}

// ============================================================================
// Starter Data Seeding (1-Tap Empty State)
// ============================================================================

export async function seedStarterStudyData(userId = null) {
  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const nowIso = new Date().toISOString();

  const fcRows = STARTER_FLASHCARDS.map((card) =>
    mapFlashcardToDb(
      {
        ...card,
        nextReviewAt: nowIso,
      },
      uid
    )
  );

  const fcInsert = await client.from(STUDY_TABLES.FLASHCARDS).insert(fcRows);
  assertResult(fcInsert, 'Không thể nạp bộ thẻ Flashcard mẫu');

  for (const item of STARTER_BOOK_HIGHLIGHTS) {
    await createBookHighlight(item, uid);
  }

  return loadStudyBundle(uid);
}

// ============================================================================
// Batch JSON Import (Books, Book Pages, Flashcards, Reflex Quizzes, Speaking)
// ============================================================================

async function batchInsertRows(client, tableName, rows, contextLabel, chunkSize = 50) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const inserted = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const res = await client.from(tableName).insert(chunk).select();
    if (isMissingTableError(res.error, tableName)) {
      throw new Error(
        `Chưa khởi tạo bảng "${tableName}". Vui lòng chạy supabase_schema_v5_study.sql trước khi import.`
      );
    }
    const data = assertResult(res, contextLabel);
    if (Array.isArray(data)) {
      inserted.push(...data);
    }
  }
  return inserted;
}

/**
 * Validate và import hàng loạt dữ liệu Sách, Flashcard, Reflex Quiz & Speaking Drill từ JSON vào Supabase.
 * @param {string|Record<string, unknown>} rawInput
 * @param {{ userId?: string|null, nowDate?: Date|string|number }} [options={}]
 */
export async function importStudyJsonBatch(rawInput, { userId = null, nowDate = new Date() } = {}) {
  const parsed = parseAndValidateStudyImportJson(rawInput, { nowDate });
  if (!parsed.ok) {
    throw new Error(parsed.errors[0] || 'Dữ liệu JSON không hợp lệ.');
  }

  const client = requireSupabase();
  const uid = await resolveUserId(userId);
  const bookCache = new Map();
  let primaryBook = null;

  if (parsed.data.book?.title) {
    primaryBook = await findOrCreateBookByTitle(parsed.data.book.title, uid, {
      author: parsed.data.book.author,
      note: parsed.data.book.note,
    });
    bookCache.set(primaryBook.title.toLowerCase(), primaryBook);
  }

  const highlightRows = [];
  for (const page of parsed.data.bookHighlights) {
    const titleKey = String(page.bookTitle || '').trim().toLowerCase();
    let targetBook = bookCache.get(titleKey) || null;
    if (!targetBook && page.bookTitle) {
      targetBook = await findOrCreateBookByTitle(page.bookTitle, uid);
      bookCache.set(titleKey, targetBook);
    }
    const dbRow = mapBookHighlightToDb(
      {
        ...page,
        bookId: targetBook?.id || primaryBook?.id || null,
        bookTitle: targetBook?.title || page.bookTitle,
      },
      uid
    );
    delete dbRow.id;
    highlightRows.push(dbRow);
  }

  const allCardModels = [
    ...parsed.data.flashcards,
    ...parsed.data.reflexQuizzes,
    ...parsed.data.speakingDrills,
  ];
  const cardRows = allCardModels.map((card) => {
    const dbRow = mapFlashcardToDb(card, uid);
    delete dbRow.id;
    return dbRow;
  });

  const [rawInsertedHighlights, rawInsertedCards] = await Promise.all([
    highlightRows.length > 0
      ? batchInsertRows(
          client,
          STUDY_TABLES.BOOK_HIGHLIGHTS,
          highlightRows,
          'Không thể import danh sách trang sách'
        )
      : Promise.resolve([]),
    cardRows.length > 0
      ? batchInsertRows(
          client,
          STUDY_TABLES.FLASHCARDS,
          cardRows,
          'Không thể import danh sách Flashcard & bài tập'
        )
      : Promise.resolve([]),
  ]);

  const insertedBookHighlights = rawInsertedHighlights.map(mapBookHighlightFromDb).filter(Boolean);
  const insertedFlashcards = rawInsertedCards.map(mapFlashcardFromDb).filter(Boolean);

  return {
    book: primaryBook,
    insertedBookHighlights,
    insertedFlashcards,
    summary: {
      bookTitle: primaryBook?.title || parsed.summary.bookTitle,
      bookPagesCount: insertedBookHighlights.length,
      flashcardsCount: parsed.summary.flashcardsCount,
      reflexQuizzesCount: parsed.summary.reflexQuizzesCount,
      speakingDrillsCount: parsed.summary.speakingDrillsCount,
      totalInserted: insertedBookHighlights.length + insertedFlashcards.length,
    },
    warnings: parsed.warnings,
  };
}

// ============================================================================
// OS Notify Sync (Dedupe-Safe)
// ============================================================================

/**
 * Đánh giá và đẩy các thông báo SRS / Streak của Study V9 vào `os_notifications`.
 * Tuân thủ cấu hình `app_preferences.study` và Giờ Yên Lặng (`quiet_start..quiet_end`).
 */
export async function syncStudyNotifications({
  flashcards = [],
  dailyLogs = [],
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
    if (settings.app_preferences?.study === false) {
      return { skipped: true, reason: 'app_disabled', created: [] };
    }
    if (isQuietHours(nowDate, settings.quiet_start, settings.quiet_end)) {
      return { skipped: true, reason: 'quiet_hours', created: [] };
    }
  }

  const candidates = evaluateStudyNotificationCandidates({
    flashcards,
    dailyLogs,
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

