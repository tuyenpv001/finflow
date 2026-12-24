/**
 * Học tập — Bộ máy học thích ứng. Hàm thuần: không đụng DOM, mạng hay localStorage.
 *
 * 1. Trí nhớ: ước lượng khả năng còn nhớ của từng thẻ theo đường cong quên (công thức FSRS v4),
 *    dùng lại các cột sẵn có: `interval_days` là độ bền trí nhớ, `ease_factor` là độ dễ.
 * 2. Kiểu hỏi: câu nào cũng phải ra tay, thẻ càng nhớ chắc thì hỏi càng khó, không lặp một kiểu liên tiếp.
 *    Thẻ mới được hỏi trước khi dạy: đoán rồi mới xem đáp án giúp nhớ lâu hơn đọc suông.
 * 3. Màn chơi: ngắn, có đích, chọn từng bước theo kết quả vừa rồi; thẻ sai và thẻ mới quay lại sau vài bước.
 */

import {
  SRS_LIMITS,
  filterStudyItems,
  isCardDueForSrs,
  isReflexQuizCard,
  normalizeSearchText,
  parseReflexQuizCard,
} from './study.rules.js';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

export const STUDY_MODES = Object.freeze({
  FLIP: 'flip',
  REVERSE: 'reverse',
  CHOICE: 'choice',
  CLOZE: 'cloze',
  BUILD: 'build',
  SPEED: 'speed',
  QUIZ: 'quiz',
  VERDICT: 'verdict',
  PICK: 'pick',
  GAP: 'gap',
  PAIRS: 'pairs',
});

/** Dưới mức này mà vẫn nhớ ra thì coi là vừa cứu kịp. */
const RESCUE_RECALL = 0.85;

export const SESSION_GOAL = 8;
const MIN_SESSION = 5;
const MAX_NEW_WITH_DUE = 4;
const MAX_NEW_ALONE = 6;
const RETRY_GAP = 2;
/** Thẻ mới đáp đúng vẫn được hỏi thêm một lần, cách ra vài bước. */
const CONFIRM_GAP = 3;
const MIN_PAIRS = 3;
const MAX_PAIRS = 4;
const MAX_RETRIES = 2;
/** Sai chừng này lượt thì rút ngắn vòng: thôi đưa thẻ mới, mỗi thẻ chỉ hỏi lại một lần. */
const HARD_ROUND_MISSES = 4;
const MAX_INTERVAL_DAYS = 365;
/** Thẻ đến hạn từ 4 giờ sáng, để buổi sáng mở ra là có thẻ dù hôm trước học lúc khuya. */
const DAY_START_HOUR = 4;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function toDate(value) {
  const d = value instanceof Date ? value : new Date(value ?? Date.now());
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export function isNewCard(card) {
  return !(Number(card?.reviewCount) > 0);
}

// ============================================================================
// 1. Trí nhớ
// ============================================================================

/** Thẻ vừa quên có độ bền làm tròn về 0; coi như vài giờ để công thức vẫn chạy. */
function getStability(card) {
  return Math.max(0.2, Number(card?.intervalDays) || 0);
}

/** Độ khó 1 (dễ) đến 10 (khó), quy đổi từ `easeFactor`. */
function getDifficulty(ease) {
  const { MIN_EASE, MAX_EASE } = SRS_LIMITS;
  return 10 - ((ease - MIN_EASE) / (MAX_EASE - MIN_EASE)) * 9;
}

/**
 * Khả năng còn nhớ thẻ lúc này, 0 đến 1. Đúng hẹn ôn thì khoảng 0,9.
 * Thẻ chưa học trả về 0.
 */
export function getRetrievability(card, nowDate = new Date()) {
  if (isNewCard(card)) return 0;
  const lastMs = new Date(card.lastReviewedAt || card.updatedAt || nowDate).getTime();
  const elapsedDays = Math.max(0, (toDate(nowDate).getTime() - lastMs) / MS_PER_DAY) || 0;
  return 1 / (1 + elapsedDays / (9 * getStability(card)));
}

/** Tỷ lệ kho thẻ còn nhớ được tại một thời điểm, 0 đến 100. */
export function estimateRetention(flashcards = [], nowDate = new Date()) {
  const cards = flashcards.filter((c) => c && !c.isArchived);
  if (cards.length === 0) return 0;
  const sum = cards.reduce((acc, card) => acc + getRetrievability(card, nowDate), 0);
  return Math.round((sum / cards.length) * 100);
}

function stabilityToBox(days) {
  if (days < 1) return 1;
  if (days < 4) return 2;
  if (days < 11) return 3;
  if (days < 30) return 4;
  return 5;
}

function hashUnit(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967295;
}

/** Xê dịch nhẹ để các thẻ học cùng lúc không dồn về cùng một ngày. */
function spreadInterval(days, card) {
  if (days < 5) return days;
  const shift = (hashUnit(`${card.id}:${card.reviewCount}`) - 0.5) * 0.16;
  return Math.round(days * (1 + shift));
}

function dueAtDayStart(now, days) {
  const due = new Date(now);
  // Học lúc 1 giờ sáng vẫn tính là buổi tối hôm trước.
  due.setHours(due.getHours() - DAY_START_HOUR);
  due.setDate(due.getDate() + days);
  due.setHours(DAY_START_HOUR, 0, 0, 0);
  return due;
}

/**
 * Trạng thái trí nhớ sau một lần ôn.
 * Càng gần quên mà vẫn nhớ thì trí nhớ càng bền thêm; ôn quá sớm gần như không đổi gì.
 *
 * @param {Record<string, unknown>} card
 * @param {'again'|'hard'|'master'|'easy'} grade
 * @param {Date|string|number} [nowDate]
 */
export function computeNextSrsState(card = {}, grade = 'master', nowDate = new Date()) {
  const now = toDate(nowDate);
  const { MIN_EASE, MAX_EASE, DEFAULT_EASE, AGAIN_DELAY_MINUTES } = SRS_LIMITS;
  const ease = clamp(Number(card.easeFactor) || DEFAULT_EASE, MIN_EASE, MAX_EASE);
  const prevBox = clamp(Math.trunc(Number(card.box) || 1), SRS_LIMITS.MIN_BOX, SRS_LIMITS.MAX_BOX);
  const prevDays = Math.max(0, Math.trunc(Number(card.intervalDays) || 0));
  const isNew = isNewCard(card);
  const recall = getRetrievability(card, now);
  const difficulty = getDifficulty(ease);
  const stability = getStability(card);
  const isTooEarly = !isNew && recall > 0.97;

  const base = {
    reviewCount: Math.max(0, Math.trunc(Number(card.reviewCount) || 0)) + 1,
    lapseCount: Math.max(0, Math.trunc(Number(card.lapseCount) || 0)),
    lastReviewedAt: now.toISOString(),
  };
  const easeWith = (delta) => clamp(Math.round((ease + delta) * 100) / 100, MIN_EASE, MAX_EASE);

  if (grade === 'again') {
    // Quên một thẻ đã bền không có nghĩa là về vạch xuất phát.
    const kept = isNew
      ? 0
      : 2.18 * difficulty ** -0.05 * ((stability + 1) ** 0.34 - 1) * Math.exp(1.26 * (1 - recall));
    const intervalDays = Math.min(prevDays, Math.floor(kept));
    return {
      ...base,
      box: Math.min(Math.max(1, prevBox - 1), stabilityToBox(intervalDays)),
      intervalDays,
      easeFactor: isTooEarly ? ease : easeWith(-0.2),
      lapseCount: base.lapseCount + (isNew ? 0 : 1),
      nextReviewAt: new Date(now.getTime() + AGAIN_DELAY_MINUTES * MS_PER_MINUTE).toISOString(),
    };
  }

  let days;
  if (isNew) {
    days = grade === 'easy' ? 3 : 1;
  } else {
    const gradeWeight = { hard: 0.5, master: 1, easy: 1.25 }[grade] ?? 1;
    const growth =
      Math.exp(1.49) *
      (11 - difficulty) *
      stability ** -0.14 *
      (Math.exp(0.94 * (1 - recall)) - 1) *
      gradeWeight;
    days = Math.max(1, prevDays, Math.round(stability * (1 + Math.min(7, growth))));
    if (days > prevDays) days = Math.max(prevDays, spreadInterval(days, card));
  }
  const intervalDays = Math.min(MAX_INTERVAL_DAYS, days);
  const easeDelta = { hard: -0.05, master: 0.02, easy: 0.1 }[grade] ?? 0;

  return {
    ...base,
    box: Math.max(prevBox, stabilityToBox(intervalDays)),
    intervalDays,
    easeFactor: isTooEarly ? ease : easeWith(easeDelta),
    nextReviewAt: dueAtDayStart(now, intervalDays).toISOString(),
  };
}

/**
 * Suy ra mức nhớ từ cách trả lời, để người học chỉ cần chọn thuộc hoặc chưa.
 * @param {{ mode: string, correct: boolean, ms: number, textLength?: number, mistakes?: number, timedOut?: boolean }} answer
 * @returns {'again'|'hard'|'master'|'easy'}
 */
export function gradeAnswer({ mode, correct, ms, textLength = 0, mistakes = 0, timedOut = false }) {
  if (!correct) return 'again';
  // Đúng/sai có nửa phần may mắn nên chỉ tính là nhớ mang máng.
  if (mistakes > 0 || timedOut || mode === STUDY_MODES.VERDICT) return 'hard';
  // Quá lâu thường là vừa bỏ máy xuống, không nói lên điều gì.
  if (!Number.isFinite(ms) || ms > 90_000) return 'master';
  const readingMs = 900 + textLength * 45;
  if (ms > readingMs + 12_000) return 'hard';
  // Chọn đáp án là nhận ra chứ chưa phải tự nhớ, nên không tính là "dễ".
  const isRecognition = mode !== STUDY_MODES.FLIP && mode !== STUDY_MODES.REVERSE && mode !== STUDY_MODES.BUILD;
  if (!isRecognition && ms < readingMs + 1_800) return 'easy';
  return 'master';
}

const MODE_XP = Object.freeze({
  flip: 10,
  verdict: 8,
  choice: 10,
  pairs: 10,
  pick: 12,
  gap: 12,
  quiz: 12,
  reverse: 14,
  cloze: 14,
  build: 16,
  speed: 16,
});

/** Đúng liền càng dài, điểm nhân càng cao. */
export function getComboMultiplier(combo) {
  return combo >= 8 ? 3 : combo >= 4 ? 2 : 1;
}

/**
 * Điểm theo công sức thật: thẻ sắp quên được nhiều, ôn quá sớm được ít.
 * Nhận "chưa thuộc" vẫn có điểm để không ai phải tự chấm sai.
 */
export function computeReviewXp({ mode, grade, recall, isNew }) {
  if (grade === 'again') return 4;
  if (isNew) return MODE_XP[mode] ?? 10;
  if (recall > 0.97) return 3;
  return (MODE_XP[mode] ?? 10) + Math.min(20, Math.round((1 - recall) * 50));
}

// ============================================================================
// 2. Kiểu hỏi
// ============================================================================

const MAX_ANSWER_LENGTH = 400;

const stripEndPunctuation = (text) => String(text || '').trim().replace(/[.!?…]+$/, '');

function shuffle(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Thẻ dạng câu/từ (có phiên âm hoặc ví dụ chứa chính nó) thì hỏi ngược được; thẻ kiến thức thì không. */
function splitExample(card) {
  const phrase = stripEndPunctuation(card.front);
  const example = String(card.example || '');
  const at = phrase ? example.toLowerCase().indexOf(phrase.toLowerCase()) : -1;
  if (at < 0 || example.length < phrase.length + 6) return null;
  const end = at + phrase.length;
  return { before: example.slice(0, at), phrase: example.slice(at, end), after: example.slice(end) };
}

function getPhraseWords(card) {
  return stripEndPunctuation(card.front).split(/\s+/).filter(Boolean);
}

/** Chọn đáp án nhiễu giống đáp án đúng: cùng chủ đề, độ dài gần nhau, có từ chung. */
export function pickDistractors(card, pool, field, count, rng = Math.random) {
  const answer = String(card[field] || '');
  const answerWords = new Set(normalizeSearchText(answer).split(/\s+/));
  const seen = new Set([normalizeSearchText(answer)]);
  const scored = [];
  for (const other of pool) {
    const text = String(other?.[field] || '').trim();
    const key = normalizeSearchText(text);
    if (!text || text.length > MAX_ANSWER_LENGTH || seen.has(key) || other.id === card.id || isReflexQuizCard(other)) {
      continue;
    }
    seen.add(key);
    const shared = key.split(/\s+/).filter((w) => answerWords.has(w)).length;
    const lengthGap = Math.abs(text.length - answer.length) / Math.max(text.length, answer.length, 1);
    scored.push({ text, score: (other.deck === card.deck ? 1.5 : 0) + Math.min(2, shared * 0.5) - lengthGap * 2 });
  }
  scored.sort((a, b) => b.score - a.score);
  return shuffle(scored.slice(0, count * 2), rng).slice(0, count).map((s) => s.text);
}

/** Cắt gọn ở ranh giới từ để đáp án dài vẫn vừa một nút bấm. */
function clipText(text, max) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[,;:.]$/, '')}…`;
}

const FILLER_WORDS = new Set(
  'và là của những các một để thì mà có không được cho với trong này đó bạn tôi khi như từ ra vào the a an to of is are and in on it you'.split(' ')
);

/** Những cặp từ liền nhau đủ nghĩa để đục lỗ trong một câu. */
function listKeyChunks(text) {
  const chunks = [];
  const pattern = /[\p{L}\d]+(?:[-’'][\p{L}\d]+)*/gu;
  const words = [...String(text || '').matchAll(pattern)];
  for (let i = 0; i + 1 < words.length; i += 1) {
    const start = words[i].index;
    const end = words[i + 1].index + words[i + 1][0].length;
    const phrase = String(text).slice(start, end);
    const isAdjacent = /^\S+ \S+$/.test(phrase) && !/[,;:.]/.test(phrase);
    const isFiller = [words[i][0], words[i + 1][0]].some((w) => FILLER_WORDS.has(w.toLowerCase()));
    if (isAdjacent && !isFiller) chunks.push({ start, end, phrase });
  }
  return chunks;
}

/** Đục một chỗ trong đáp án; dùng được cả cho thẻ kiến thức không có ví dụ. */
function buildGap(card, pool, rng) {
  const text = String(card.back || '');
  if (text.length > 240 || text.split(/\s+/).length < 6) return null;
  const chunks = listKeyChunks(text);
  if (chunks.length === 0) return null;
  const target = chunks[Math.floor(rng() * chunks.length)];
  const own = normalizeSearchText(text);
  const seen = new Set();
  const wrong = shuffle(
    pool.filter((c) => c.id !== card.id && !isReflexQuizCard(c)).flatMap((c) => listKeyChunks(c.back).map((x) => x.phrase)),
    rng
  ).filter((phrase) => {
    const key = normalizeSearchText(phrase);
    if (own.includes(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (wrong.length < 2) return null;
  return {
    cloze: { before: text.slice(0, target.start), phrase: target.phrase, after: text.slice(target.end) },
    answer: target.phrase,
    wrong: wrong.slice(0, 3),
  };
}

/** Thẻ là câu/từ để nói, khác với thẻ kiến thức dạng hỏi đáp. */
function isPhraseCard(card) {
  return Boolean(card.phonetic || splitExample(card));
}

function listAvailableModes(card, pool) {
  const { FLIP, REVERSE, CHOICE, CLOZE, BUILD, SPEED, VERDICT, PICK, GAP } = STUDY_MODES;
  const modes = new Set([FLIP]);
  const wrongBacks = pickDistractors(card, pool, 'back', 2, () => 0).length;
  const wrongFronts = pickDistractors(card, pool, 'front', 2, () => 0).length;
  if (String(card.back).length <= MAX_ANSWER_LENGTH) {
    if (wrongBacks >= 1) modes.add(VERDICT);
    if (wrongBacks >= 2) modes.add(CHOICE).add(SPEED);
  }
  if (wrongFronts >= 2) modes.add(PICK);
  if (buildGap(card, pool, () => 0)) modes.add(GAP);
  if (!isPhraseCard(card)) return modes;

  modes.add(REVERSE);
  const wordCount = getPhraseWords(card).length;
  if (wordCount >= 3 && wordCount <= 9) modes.add(BUILD);
  if (splitExample(card) && wrongFronts >= 2) modes.add(CLOZE);
  return modes;
}

const MODE_TIERS = [
  ['choice', 'verdict', 'gap'],
  ['pick', 'choice', 'gap', 'cloze'],
  ['build', 'cloze', 'gap', 'pick', 'speed'],
  ['speed', 'build', 'reverse', 'cloze', 'pick'],
];

/** `low`: đang sai nhiều, cần dễ hơn. `high`: đang đúng liền, cần thử thách hơn. */
export function readFlow(history = []) {
  const recent = history.slice(-5);
  if (recent.length < 3) return 'steady';
  const correct = recent.filter((h) => h.grade !== 'again').length;
  if (correct / recent.length <= 0.6) return 'low';
  if (recent.length === 5 && correct === 5) return 'high';
  return 'steady';
}

export function pickMode(card, { pool = [], flow = 'steady', isRetry = false, usedModes = [], rng = Math.random } = {}) {
  if (isReflexQuizCard(card)) return STUDY_MODES.QUIZ;
  const isGuess = isNewCard(card) && !isRetry;
  const days = Number(card.intervalDays) || 0;
  let tier = days < 2 ? 0 : days < 6 ? 1 : days < 15 ? 2 : 3;
  if (flow === 'low') tier -= 1;
  if (flow === 'high') tier += 1;
  if (isRetry) tier = days >= 1 ? 1 : 0;
  if (isGuess) tier = 0;

  const available = listAvailableModes(card, pool);
  let options = MODE_TIERS[clamp(tier, 0, 3)].filter((m) => available.has(m));
  if (isGuess) options = options.filter((m) => m !== STUDY_MODES.GAP);
  if (options.length === 0) options = MODE_TIERS.flat().filter((m) => available.has(m));
  // Lật thẻ chỉ còn là đường lùi khi kho chưa đủ thẻ để ra câu hỏi.
  if (options.length === 0) options = [STUDY_MODES.FLIP];
  const lastMode = usedModes.at(-1);
  const fresh = options.filter((m) => m !== lastMode);
  if (fresh.length > 0) options = fresh;

  // Ưu tiên kiểu ít gặp nhất trong vòng này; bằng nhau thì bốc ngẫu nhiên.
  const timesUsed = (m) => usedModes.filter((u) => u === m).length;
  const least = Math.min(...options.map(timesUsed));
  const pick = options.filter((m) => timesUsed(m) === least);
  return pick[Math.floor(rng() * pick.length)];
}

function buildQuestion(card, mode, pool, rng) {
  const { CHOICE, SPEED, CLOZE, BUILD, QUIZ, VERDICT, PICK, GAP } = STUDY_MODES;
  const toOptions = (answer, wrong) =>
    shuffle(
      [{ text: clipText(answer, 110), correct: true }, ...wrong.map((text) => ({ text: clipText(text, 110), correct: false }))],
      rng
    );

  if (mode === QUIZ) {
    const quiz = parseReflexQuizCard(card);
    return { prompt: quiz.question, options: shuffle(quiz.options, rng), note: quiz.explanation, isTimed: true };
  }
  if (mode === CHOICE || mode === SPEED) {
    return {
      prompt: card.front,
      options: toOptions(card.back, pickDistractors(card, pool, 'back', 3, rng)),
      note: card.example || '',
      isTimed: mode === SPEED,
    };
  }
  if (mode === VERDICT) {
    const isTrue = rng() < 0.5;
    const [wrong] = pickDistractors(card, pool, 'back', 1, rng);
    return { prompt: card.front, claim: isTrue ? card.back : wrong, isTrue, note: card.example || '' };
  }
  if (mode === PICK) {
    return {
      prompt: card.back,
      options: toOptions(card.front, pickDistractors(card, pool, 'front', 3, rng)),
      note: card.example || '',
      isTimed: false,
    };
  }
  if (mode === GAP) {
    const { cloze, answer, wrong } = buildGap(card, pool, rng);
    return { prompt: card.front, cloze, options: toOptions(answer, wrong), note: card.example || '', isTimed: false };
  }
  if (mode === CLOZE) {
    const answer = stripEndPunctuation(card.front);
    const wrong = pickDistractors(card, pool, 'front', 3, rng).map(stripEndPunctuation);
    return {
      prompt: card.back,
      cloze: splitExample(card),
      options: toOptions(answer, wrong),
      note: '',
      isTimed: false,
    };
  }
  if (mode === BUILD) {
    const words = getPhraseWords(card);
    let tiles = shuffle(words, rng);
    if (tiles.join(' ') === words.join(' ')) tiles = [...tiles.slice(1), tiles[0]];
    return { prompt: card.back, words, tiles };
  }
  return {};
}

// ============================================================================
// 3. Vòng học
// ============================================================================

/** Tránh hai thẻ cùng chủ đề đứng liền nhau: xen kẽ giúp nhớ lâu hơn học dồn. */
function interleaveDecks(cards) {
  const rest = [...cards];
  const out = [];
  while (rest.length > 0) {
    const lastDeck = out.at(-1)?.deck;
    const idx = rest.findIndex((c) => c.deck !== lastDeck);
    out.push(...rest.splice(Math.max(0, idx), 1));
  }
  return out;
}

function orderBooks(books, nowMs) {
  const dueMs = (b) => new Date(b.nextReviewAt || 0).getTime() || 0;
  return books
    .filter((b) => !b.isHighlighted || dueMs(b) <= nowMs)
    .sort((a, b) => Number(Boolean(a.isHighlighted)) - Number(Boolean(b.isHighlighted)) || dueMs(a) - dueMs(b));
}

/**
 * Lên kế hoạch một vòng: mở đầu bằng thẻ dễ, phần giữa là thẻ sắp quên và thẻ mới, kết bằng thẻ vừa sức.
 * @param {{
 *   flashcards: Array<object>, bookHighlights?: Array<object>, nowDate?: Date,
 *   selectedBook?: string, focusId?: string|null, goal?: number, rng?: () => number
 * }} options
 */
export function createStudySession({
  flashcards = [],
  bookHighlights = [],
  nowDate = new Date(),
  selectedBook,
  focusId = null,
  goal = SESSION_GOAL,
  startCombo = 0,
  rng = Math.random,
}) {
  const now = toDate(nowDate);
  const recallOf = (c) => getRetrievability(c, now);
  const usable = filterStudyItems(flashcards, selectedBook).filter(
    (c) => !isReflexQuizCard(c) || parseReflexQuizCard(c)
  );
  const byRecall = (a, b) => recallOf(a) - recallOf(b);
  const reviewed = usable.filter((c) => !isNewCard(c));
  const due = reviewed.filter((c) => isCardDueForSrs(c, now)).sort(byRecall);
  const ahead = reviewed.filter((c) => !isCardDueForSrs(c, now)).sort(byRecall);
  const fresh = usable.filter(isNewCard);

  // Nhiều thẻ đến hạn thì vẫn chừa một chỗ cho thẻ mới, nhưng không để thẻ mới lấn át.
  const newSlots = Math.min(fresh.length, clamp(goal - due.length, 1, due.length > 0 ? MAX_NEW_WITH_DUE : MAX_NEW_ALONE));
  const dueCards = due.slice(0, Math.max(0, goal - newSlots));
  const newCards = fresh.slice(0, newSlots);
  const missing = Math.min(MIN_SESSION, goal) - dueCards.length - newCards.length;
  const extra = missing > 0 ? ahead.slice(0, missing) : [];

  const known = [...dueCards, ...extra].sort(byRecall);
  const warmUp = known.length >= 2 ? [known.pop()] : [];
  const finale = known.length >= 3 ? [known.pop()] : [];
  const middle = interleaveDecks(known);
  newCards.forEach((card, i) => middle.splice(Math.min(middle.length, 1 + i * 2), 0, card));
  let cards = [...warmUp, ...middle, ...finale];

  let books = orderBooks(filterStudyItems(bookHighlights, selectedBook), now.getTime());
  const focus = focusId ? String(focusId) : '';
  const focusCard = focus && usable.find((c) => String(c.id) === focus);
  const focusBook =
    focus && filterStudyItems(bookHighlights, selectedBook).find((b) => String(b.id) === focus);
  if (focusCard) cards = [focusCard, ...cards.filter((c) => c !== focusCard)].slice(0, goal);

  const plan = cards.map((c) => ({ type: 'card', id: c.id, canSkip: isNewCard(c) && c !== focusCard }));
  if (plan.length === 0) {
    if (books.length === 0) books = filterStudyItems(bookHighlights, selectedBook);
    books.slice(0, MIN_SESSION).forEach((b) => plan.push({ type: 'book', id: b.id }));
  } else {
    // Trang sách là nhịp nghỉ giữa các thẻ.
    books
      .filter((b) => b !== focusBook)
      .slice(0, plan.length >= 6 ? 2 : 1)
      .forEach((b, i) => plan.splice(Math.min(plan.length, 3 + i * 4), 0, { type: 'book', id: b.id }));
  }
  if (focusBook) {
    plan.unshift({ type: 'book', id: focusBook.id });
  }

  return {
    goal: plan.length,
    plan,
    retries: [],
    step: 0,
    settled: new Map(),
    history: [],
    usedModes: [],
    combo: startCombo,
    bestCombo: startCombo,
    hasPairs: false,
    hasFinale: false,
    // So theo ngày mai: ngay sau khi xem đáp án thì thẻ nào cũng có vẻ nhớ.
    retentionBefore: estimateRetention(flashcards, now.getTime() + MS_PER_DAY),
    startedAt: now.getTime(),
    rng,
  };
}

function isHardRound(session) {
  return session.history.filter((h) => h.grade === 'again').length >= HARD_ROUND_MISSES;
}

function takeNextEntry(session) {
  if (isHardRound(session)) {
    // Thẻ mới để dành vòng sau: đang mệt mà học thêm thì chỉ thêm nản.
    const kept = session.plan.filter((p) => !p.canSkip);
    session.goal -= session.plan.length - kept.length;
    session.plan = kept;
  }
  const readyIdx = session.retries.findIndex((r) => r.readyAt <= session.step);
  if (readyIdx >= 0) return session.retries.splice(readyIdx, 1)[0];
  if (session.plan.length > 0) {
    // Đang đuối thì lùi thẻ mới lại, đưa thẻ đã biết lên trước.
    if (session.plan[0].canSkip && readFlow(session.history) === 'low') {
      const knownIdx = session.plan.findIndex((p) => !p.canSkip);
      if (knownIdx > 0) return session.plan.splice(knownIdx, 1)[0];
    }
    return session.plan.shift();
  }
  return session.retries.shift() || null;
}

/**
 * Gom vài thẻ thành một lượt ghép cặp, mỗi màn một lần.
 * Ưu tiên thẻ vừa sai và thẻ mới, thiếu thì mượn thẻ đã biết đang chờ.
 */
function takePairs(session, flashcards) {
  if (session.hasPairs || session.step < 3) return null;
  const seen = new Set();
  const toPair = (entry) => {
    const card = entry.type === 'card' && !entry.canSkip && flashcards.find((c) => String(c.id) === String(entry.id));
    if (!card || isReflexQuizCard(card) || card.front.length > 90 || card.back.length > 90) return null;
    const keys = [normalizeSearchText(card.front), normalizeSearchText(card.back)];
    if (keys.some((k) => seen.has(k))) return null;
    keys.forEach((k) => seen.add(k));
    return { entry, card };
  };
  const waiting = session.retries.map(toPair).filter(Boolean).slice(0, MAX_PAIRS);
  const missing = MIN_PAIRS - waiting.length;
  const known = missing > 0 ? session.plan.map(toPair).filter(Boolean) : [];
  if (known.length <= missing && missing > 0) return null;
  const chosen = [...waiting, ...known.slice(0, Math.max(0, missing))];
  const taken = new Set(chosen.map((x) => x.entry));
  session.plan = session.plan.filter((e) => !taken.has(e));
  session.retries = session.retries.filter((e) => !taken.has(e));
  session.hasPairs = true;
  return chosen;
}

/**
 * Lấy bước tiếp theo của màn, hoặc `null` khi đã hết.
 * @returns {object|null}
 */
export function nextStudySlide(session, { flashcards = [], bookHighlights = [], nowDate = new Date() }) {
  const pairs = takePairs(session, flashcards);
  if (pairs) {
    session.step += 1;
    session.usedModes.push(STUDY_MODES.PAIRS);
    const side = (field) =>
      shuffle(pairs.map(({ card }) => ({ cardId: card.id, text: clipText(card[field], 70) })), session.rng);
    return {
      id: `study-${session.startedAt}-${session.step}`,
      type: 'pairs',
      mode: STUDY_MODES.PAIRS,
      entries: pairs.map(({ entry, card }) => ({
        card,
        mode: STUDY_MODES.PAIRS,
        isRetry: Boolean(entry.isRetry),
        isConfirm: Boolean(entry.isConfirm),
        tries: entry.tries || 0,
        isNew: isNewCard(card),
      })),
      left: side('front'),
      right: side('back'),
    };
  }

  for (;;) {
    const entry = takeNextEntry(session);
    if (!entry) return null;
    const source = entry.type === 'book' ? bookHighlights : flashcards;
    const item = source.find((x) => String(x?.id) === String(entry.id));
    if (!item) {
      if (!session.settled.has(String(entry.id))) session.goal -= 1;
      continue;
    }

    session.step += 1;
    const id = `study-${session.startedAt}-${session.step}`;
    if (entry.type === 'book') return { id, type: 'book', highlight: item };

    const isRetry = Boolean(entry.isRetry);
    // Câu cuối màn ăn điểm đôi: kết thúc ở chỗ hồi hộp nhất.
    const isFinale = !session.hasFinale && session.step > 3 && session.plan.length === 0 && session.retries.length === 0;
    if (isFinale) session.hasFinale = true;
    const mode = pickMode(item, {
      pool: flashcards,
      flow: isFinale ? 'high' : readFlow(session.history),
      isRetry,
      usedModes: session.usedModes,
      rng: session.rng,
    });
    session.usedModes.push(mode);
    return {
      id,
      type: 'card',
      mode,
      card: item,
      isRetry,
      isConfirm: Boolean(entry.isConfirm),
      isFinale,
      tries: entry.tries || 0,
      isNew: isNewCard(item),
      isPhrase: isPhraseCard(item),
      isDue: !isNewCard(item) && isCardDueForSrs(item, nowDate),
      ...buildQuestion(item, mode, flashcards, session.rng),
    };
  }
}

/** Bộ bài cho một lượt Chớp nhoáng: xáo hết một vòng mới lặp lại thẻ. */
export function shuffleBlitzDeck(cards, lastId = null, rng = Math.random) {
  const deck = shuffle(cards, rng);
  if (deck.length > 1 && deck[0].id === lastId) deck.push(deck.shift());
  return deck;
}

/** Một câu đúng/sai cho lượt Chớp nhoáng. */
export function createBlitzSlide(card, flashcards, rng = Math.random) {
  return {
    id: `blitz-${card.id}`,
    type: 'card',
    mode: STUDY_MODES.VERDICT,
    card,
    isPhrase: isPhraseCard(card),
    ...buildQuestion(card, STUDY_MODES.VERDICT, flashcards, rng),
  };
}

/** Chớp nhoáng cần câu đọc lướt được; ưu tiên thẻ đã học, thiếu thì lấy cả thẻ mới. */
export function listBlitzCards(flashcards = []) {
  const short = flashcards.filter(
    (c) =>
      !isReflexQuizCard(c) &&
      String(c.front).length <= 90 &&
      String(c.back).length <= 120 &&
      pickDistractors(c, flashcards, 'back', 1, () => 0).length > 0
  );
  const learned = short.filter((c) => !isNewCard(c));
  return learned.length >= 12 ? learned : short;
}

/**
 * Ghi kết quả một thẻ vào màn chơi và trả về điều đáng nói nhất về lần trả lời này.
 * @returns {{ kind: string, recall: number, xp: number, multiplier: number, after: object }}
 */
export function recordStudyAnswer(session, slide, grade, nowDate = new Date()) {
  const { card, mode } = slide;
  const key = String(card.id);
  const recall = getRetrievability(card, nowDate);
  const isNew = isNewCard(card);
  const isGuess = isNew && !slide.isRetry;
  const after = computeNextSrsState(card, grade, nowDate);
  const isCorrect = grade !== 'again';
  const isRescued = isCorrect && !isNew && !slide.isRetry && recall < RESCUE_RECALL;

  // Đoán sai một thẻ chưa từng học thì không đứt mạch.
  if (isCorrect) session.combo += 1;
  else if (!isGuess) session.combo = 0;
  session.bestCombo = Math.max(session.bestCombo, session.combo);

  const multiplier = isCorrect ? getComboMultiplier(session.combo) * (slide.isFinale ? 2 : 1) : 1;
  const xp = computeReviewXp({ mode, grade, recall, isNew: isNew || Boolean(slide.isConfirm) }) * multiplier;
  session.history.push({
    id: card.id,
    grade,
    isRetry: slide.isRetry,
    isRescued,
    xp,
    boxBefore: Number(card.box) || 1,
    boxAfter: after.box,
  });

  const maxRetries = isHardRound(session) ? 1 : MAX_RETRIES;
  const askAgain = (extra, gap) =>
    session.retries.push({ type: 'card', id: card.id, isRetry: true, readyAt: session.step + gap, ...extra });
  if (isGuess && isCorrect) askAgain({ tries: 0, isConfirm: true }, CONFIRM_GAP);
  else if (isCorrect || slide.tries >= maxRetries) session.settled.set(key, isCorrect ? 'ok' : 'again');
  else askAgain({ tries: slide.tries + 1, isConfirm: isNew || Boolean(slide.isConfirm) }, RETRY_GAP);

  let kind = 'ok';
  if (isGuess) kind = isCorrect ? 'guessed' : 'taught';
  else if (!isCorrect) kind = 'again';
  else if (isRescued) kind = 'rescued';
  else if (slide.isConfirm) kind = 'confirmed';
  else if (after.box > (Number(card.box) || 1)) kind = 'level';
  return { kind, recall, xp, multiplier, after };
}

/** Phần màn đã đi qua, từ 0 đến 1. Thẻ đang chờ hỏi lại tính một nửa. */
export function getSessionProgress(session) {
  if (!session?.goal) return 0;
  return clamp((session.settled.size + session.retries.length * 0.5) / session.goal, 0, 1);
}

export function settleBook(session, highlightId) {
  session.settled.set(String(highlightId), 'book');
}

function listUpgradedIds(history) {
  const first = new Map();
  const last = new Map();
  for (const h of history) {
    if (!first.has(h.id)) first.set(h.id, h.boxBefore);
    last.set(h.id, h.boxAfter);
  }
  return [...last.keys()].filter((id) => last.get(id) > first.get(id));
}

/** Tổng kết vòng học. `missedIds`: các thẻ đã sai ít nhất một lần, xếp theo số lần sai. */
export function summarizeSession(session, flashcards = [], nowDate = new Date()) {
  const missed = new Map();
  for (const h of session.history) {
    if (h.grade === 'again') missed.set(h.id, (missed.get(h.id) || 0) + 1);
  }
  const firstTries = session.history.filter((h) => !h.isRetry);
  return {
    answered: firstTries.length,
    firstTryCorrect: firstTries.filter((h) => h.grade !== 'again').length,
    rescued: session.history.filter((h) => h.isRescued).length,
    xp: session.history.reduce((sum, h) => sum + h.xp, 0),
    bestCombo: session.bestCombo,
    upgradedIds: listUpgradedIds(session.history),
    missedIds: [...missed.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id),
    retentionBefore: session.retentionBefore,
    retentionAfter: estimateRetention(flashcards, toDate(nowDate).getTime() + MS_PER_DAY),
  };
}
