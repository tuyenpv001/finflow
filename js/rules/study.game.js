/**
 * Học tập — Luật chơi quanh màn học: cấp độ, việc hôm nay, rương, bộ màu và hạng của từng bộ thẻ.
 * Hàm thuần. Mọi thứ suy ra từ nhật ký ngày và thẻ sẵn có, không cần thêm cột nào.
 */

import { addDaysISO, extractUniqueBooks, filterStudyItems, formatLocalDateISO } from './study.rules.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function hashText(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

// ---------------------------------------------------------------- Cấp độ

const LEVEL_TITLES = ['Nhập môn', 'Ham học', 'Nhớ dai', 'Bộ nhớ thép', 'Bách khoa', 'Huyền thoại'];
const xpToReach = (level) => 40 * level * (level - 1);

/** Cấp đầu lên nhanh, càng về sau càng dài. */
export function getLevel(totalXp = 0) {
  const xp = Math.max(0, Number(totalXp) || 0);
  const level = Math.floor((1 + Math.sqrt(1 + xp / 10)) / 2);
  const from = xpToReach(level);
  const to = xpToReach(level + 1);
  return {
    level,
    title: LEVEL_TITLES[Math.min(LEVEL_TITLES.length - 1, Math.floor((level - 1) / 4))],
    percent: clamp(Math.floor(((xp - from) / (to - from)) * 100), 0, 100),
    remaining: to - xp,
  };
}

// ---------------------------------------------------------------- Việc hôm nay và rương

const GOAL_POOL = Object.freeze({
  cards: { targets: [12, 16, 20], field: 'cardsReviewed', label: (n) => `Trả lời ${n} câu` },
  combo: { targets: [5, 7, 9], field: 'bestCombo', label: (n) => `Đúng liền ${n} câu` },
  xp: { targets: [120, 160, 200], field: 'xpEarned', label: (n) => `Kiếm ${n} XP` },
  reflex: { targets: [2, 3, 4], field: 'reflexPassed', label: (n) => `Đúng ${n} câu Chớp nhoáng` },
});

/** Ba việc của một ngày. Cùng một ngày luôn ra cùng ba việc. */
export function getDailyGoals(dateStr, log = null) {
  const seed = hashText(`goals:${dateStr}`);
  const kinds = ['cards', 'combo', seed % 2 ? 'xp' : 'reflex'];
  return kinds.map((kind, idx) => {
    const { targets, field, label } = GOAL_POOL[kind];
    const target = targets[Math.floor(seed / 7 ** (idx + 1)) % targets.length];
    const value = Math.max(0, Number(log?.[field]) || 0);
    return { kind, label: label(target), target, value: Math.min(value, target), isDone: value >= target };
  });
}

export function countEarnedChests(dailyLogs = []) {
  return dailyLogs.filter((log) => log?.studyDate && getDailyGoals(formatLocalDateISO(log.studyDate), log).every((g) => g.isDone))
    .length;
}

export const STUDY_SKINS = Object.freeze([
  { id: 'lime', name: 'Chanh neon', rgb: '204 255 0' },
  { id: 'ice', name: 'Xanh băng', rgb: '0 240 255' },
  { id: 'coral', name: 'San hô', rgb: '255 146 125' },
  { id: 'lavender', name: 'Oải hương', rgb: '199 172 255' },
  { id: 'honey', name: 'Mật ong', rgb: '255 200 40' },
  { id: 'mint', name: 'Bạc hà', rgb: '94 255 177' },
  { id: 'candy', name: 'Kẹo hồng', rgb: '255 145 218' },
  { id: 'dawn', name: 'Trời sớm', rgb: '140 196 255' },
  { id: 'ember', name: 'Than hồng', rgb: '255 160 60' },
  { id: 'moon', name: 'Ánh trăng', rgb: '226 232 255' },
  { id: 'leaf', name: 'Lá non', rgb: '160 240 90' },
  { id: 'ruby', name: 'Hồng ngọc', rgb: '255 132 160' },
]);

/** Thứ tự mở màu khác nhau ở mỗi người, nên không đoán trước được rương sau có gì. */
export function listSkinOrder(userId = '') {
  const [first, ...rest] = STUDY_SKINS;
  return [first, ...rest.sort((a, b) => hashText(userId + a.id) - hashText(userId + b.id))];
}

// ---------------------------------------------------------------- Hạng của bộ thẻ

const RANKS = Object.freeze([
  { name: 'Mới', from: 0, color: '#a1a1aa' },
  { name: 'Đồng', from: 0.1, color: '#e0915a' },
  { name: 'Bạc', from: 0.3, color: '#cbd5e1' },
  { name: 'Vàng', from: 0.55, color: '#fcd34d' },
  { name: 'Kim cương', from: 0.8, color: '#67e8f9' },
]);

/** Mỗi thẻ có 4 nấc nhớ để leo; hạng của bộ là phần nấc đã leo được. */
export function getDeckRank(cards = []) {
  const total = cards.length * 4;
  const steps = cards.reduce((sum, c) => sum + clamp(Math.trunc(Number(c.box) || 1), 1, 5) - 1, 0);
  const ratio = total > 0 ? steps / total : 0;
  const index = RANKS.findLastIndex((r) => ratio >= r.from);
  const next = RANKS[index + 1] || null;
  return {
    ...RANKS[index],
    index,
    percent: Math.round(ratio * 100),
    next: next ? { ...next, steps: Math.max(1, Math.ceil(next.from * total - 1e-9) - steps) } : null,
  };
}

/** Bộ sắp lên hạng đứng trước. */
export function listDecks(flashcards = []) {
  return extractUniqueBooks(flashcards)
    .map(({ name }) => {
      const cards = filterStudyItems(flashcards, name);
      return { name, count: cards.length, rank: getDeckRank(cards) };
    })
    .sort((a, b) => (a.rank.next?.steps ?? 999) - (b.rank.next?.steps ?? 999));
}

// ---------------------------------------------------------------- Đua với chính mình

/** Điểm hôm nay so với ngày học gần nhất trước đó. */
export function getSelfRace(dailyLogs = [], nowDate = new Date()) {
  const today = formatLocalDateISO(nowDate);
  const xpOf = (log) => Math.max(0, Number(log?.xpEarned) || 0);
  const past = dailyLogs
    .filter((l) => l?.studyDate && formatLocalDateISO(l.studyDate) < today && xpOf(l) > 0)
    .sort((a, b) => (formatLocalDateISO(a.studyDate) < formatLocalDateISO(b.studyDate) ? 1 : -1));
  const rival = past[0];
  if (!rival) return null;
  const isYesterday = formatLocalDateISO(rival.studyDate) === addDaysISO(today, -1);
  return {
    todayXp: xpOf(dailyLogs.find((l) => l?.studyDate && formatLocalDateISO(l.studyDate) === today)),
    rivalXp: xpOf(rival),
    rivalLabel: isYesterday ? 'Hôm qua' : 'Lần trước',
  };
}
