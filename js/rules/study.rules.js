/**
 * Sách & Flashcard V9 — Pure SRS, Learning Reels, Knowledge Vault & Streak Rules.
 * Pure ES6+ module: KHÔNG truy cập DOM, window hay localStorage.
 * ZERO AUDIO: Không chứa bất kỳ logic phát âm hay nhận diện giọng nói nào.
 */

const MS_PER_MINUTE = 60000;
const MS_PER_DAY = 86400000;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const STUDY_XP_REWARDS = Object.freeze({
  FLASHCARD_MASTER: 20,
  BOOK_HIGHLIGHT: 25,
  BOOK_REVIEW: 10,
  REFLEX_PASS: 30,
});

export const SRS_LIMITS = Object.freeze({
  MIN_BOX: 1,
  MAX_BOX: 5,
  MIN_EASE: 1.3,
  MAX_EASE: 3.5,
  DEFAULT_EASE: 2.5,
  AGAIN_DELAY_MINUTES: 10,
});

export const STUDY_IMPORT_TAGS = Object.freeze({
  REFLEX_QUIZ: 'reflex-quiz',
  SPEAKING_DRILL: 'speaking-drill',
});

export const STUDY_BOOK_ALL = 'ALL';
export const STUDY_BOOK_FALLBACK = 'Khác';

export const REFLEX_QUIZ_META_PREFIX = 'RQ1:';

export const STUDY_JSON_IMPORT_TEMPLATE = Object.freeze({
  book: Object.freeze({
    title: 'Same as Ever',
    author: 'Morgan Housel',
    category: 'Tư duy & Tài chính',
  }),
  book_pages: Object.freeze([
    Object.freeze({
      chapter: 1,
      title: 'Những thứ không bao giờ thay đổi',
      content:
        'Thay vì cố dự đoán 10 năm tới điều gì sẽ thay đổi, hãy tập trung vào những hành vi con người không bao giờ thay đổi như lòng tham, nỗi sợ và kỳ vọng.',
      highlight_text: 'những hành vi con người không bao giờ thay đổi',
      note: 'Luôn ưu tiên nguyên tắc gốc trước khi chạy theo xu hướng mới.',
    }),
  ]),
  flashcards: Object.freeze([
    Object.freeze({
      chapter: 1,
      front: 'Stand the test of time',
      back: 'Trường tồn cùng thời gian / Đứng vững qua thử thách',
      phonetic_tip: 'Nối âm: test-of -> /ˈtestəv/',
      example: 'Simple habits often stand the test of time.',
      tags: ['SameAsEver', 'Ch1'],
    }),
  ]),
  reflex_quizzes: Object.freeze([
    Object.freeze({
      chapter: 1,
      question: 'Theo tư duy dài hạn, ta nên đặt cược vào yếu tố nào?',
      options: [
        'Xu hướng công nghệ thay đổi từng tháng',
        'Hành vi con người lặp lại qua nhiều thế hệ',
        'Dự báo thị trường ngắn hạn',
      ],
      correct_index: 1,
      explanation: 'Hành vi và tâm lý con người ít thay đổi nhất theo thời gian.',
    }),
  ]),
  speaking_drills: Object.freeze([
    Object.freeze({
      chapter: 1,
      sentence_en: 'Focus on what never changes.',
      connected_speech_tip: 'Nối âm Focus_on -> /ˈfəʊkəsɒn/, nuốt nhẹ âm /t/ ở what',
      meaning_vi: 'Hãy tập trung vào những gì không bao giờ thay đổi.',
    }),
  ]),
});

export const STARTER_FLASHCARDS = Object.freeze([
  Object.freeze({
    deck: 'Giao tiếp',
    front: 'Could you give me a hand?',
    phonetic: '/kʊdʒu ˈɡɪmi ə hænd/',
    back: 'Bạn giúp tôi một tay được không?',
    example: 'Hey, this box is heavy. Could you give me a hand?',
    tags: ['giao-tiep', 'nho-va'],
    box: 1,
  }),
  Object.freeze({
    deck: 'Giao tiếp',
    front: 'It slipped my mind',
    phonetic: '/ɪt slɪpt maɪ maɪnd/',
    back: 'Tôi lỡ quên khuấy mất',
    example: 'Sorry I didn’t call back, it completely slipped my mind.',
    tags: ['giao-tiep', 'thanh-ngu'],
    box: 2,
  }),
  Object.freeze({
    deck: 'Du lịch',
    front: 'How far is it on foot?',
    phonetic: '/haʊ fɑːrɪzɪt ɒn fʊt/',
    back: 'Đi bộ tới đó mất bao xa?',
    example: 'Excuse me, how far is the station on foot?',
    tags: ['du-lich', 'hoi-duong'],
    box: 3,
  }),
  Object.freeze({
    deck: 'Công việc',
    front: 'Let’s touch base tomorrow',
    phonetic: '/lets tʌtʃ beɪs təˈmɒrəʊ/',
    back: 'Mai chúng ta trao đổi nhanh lại nhé',
    example: 'Let’s touch base tomorrow morning.',
    tags: ['cong-viec', 'hop-nhom'],
    box: 2,
  }),
]);

export const STARTER_BOOK_HIGHLIGHTS = Object.freeze([
  Object.freeze({
    bookTitle: 'Tâm Lý Học Về Tiền',
    chapterLabel: 'Ý đúc kết cốt lõi',
    pageContent:
      'Chi tiêu để khoe với mọi người mình giàu có là cách nhanh nhất để trở nên nghèo đi. Sự giàu có thực sự là số tiền bạn KHÔNG tiêu, chứ không phải món đồ đắt tiền bạn trưng ra.',
    highlightText: 'Sự giàu có thực sự là số tiền bạn KHÔNG tiêu',
    actionNote:
      'Mọi món muốn mua ngẫu hứng trên 200k hôm nay sẽ cho vào Kho đóng băng 48h trước khi quẹt ví.',
  }),
  Object.freeze({
    bookTitle: 'Same As Ever',
    chapterLabel: 'Tư duy dài hạn',
    pageContent:
      'Thay vì cố đoán 10 năm tới cái gì thay đổi, hãy tập trung vào những thứ KHÔNG BAO GIỜ thay đổi.',
    highlightText: 'những thứ KHÔNG BAO GIỜ thay đổi',
    actionNote: 'Duy trì 1 thói quen gốc (ngủ sớm, tập luyện, tiết kiệm) bất kể hoàn cảnh.',
  }),
  Object.freeze({
    bookTitle: 'Tâm Lý Học Về Tiền',
    chapterLabel: 'Tự do thời gian',
    pageContent:
      'Kiểm soát thời gian của chính mình là cổ tức lớn nhất mà tiền bạc mang lại.',
    highlightText: 'Kiểm soát thời gian của chính mình là cổ tức lớn nhất',
    actionNote: 'Bảo vệ 30 phút buổi tối không mạng xã hội để phát triển bản thân.',
  }),
]);

function toValidDate(dateInput = new Date()) {
  if (dateInput instanceof Date) {
    return Number.isNaN(dateInput.getTime()) ? new Date() : new Date(dateInput.getTime());
  }
  if (typeof dateInput === 'string' && ISO_DATE_REGEX.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0, 0);
  }
  const parsed = new Date(dateInput ?? Date.now());
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function roundTwoDecimals(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toTimestampMs(value) {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function cleanImportString(value, maxLen = 500) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLen);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stripJsonCodeFence(rawText) {
  const trimmed = String(rawText || '').trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function mergeNormalizedTags(rawTags, extraTags = []) {
  const result = [];
  const seen = new Set();
  const pushTag = (raw) => {
    const clean = cleanImportString(raw, 40);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(clean);
  };
  for (const tag of extraTags) pushTag(tag);
  if (Array.isArray(rawTags)) {
    for (const tag of rawTags) pushTag(tag);
  }
  return result;
}

function buildChapterTag(chapter) {
  if (typeof chapter === 'number' && Number.isFinite(chapter)) {
    return `Ch${Math.trunc(chapter)}`;
  }
  const clean = cleanImportString(chapter, 20);
  if (!clean) return '';
  return /^ch/i.test(clean) ? clean : `Ch${clean}`;
}

function buildChapterLabel(chapter, title) {
  const cleanTitle = cleanImportString(title, 120);
  const hasNum = typeof chapter === 'number' && Number.isFinite(chapter);
  const chapterStr = hasNum ? String(Math.trunc(chapter)) : cleanImportString(chapter, 30);
  if (chapterStr && cleanTitle) {
    return cleanImportString(`Chương ${chapterStr} • ${cleanTitle}`, 160);
  }
  if (chapterStr) {
    return cleanImportString(`Chương ${chapterStr}`, 160);
  }
  return cleanTitle || 'Ý đúc kết cốt lõi';
}

/**
 * Kiểm tra thẻ thuộc dạng câu hỏi phản xạ 5 giây được import từ JSON.
 * @param {Record<string, unknown>|null|undefined} card
 * @returns {boolean}
 */
export function isReflexQuizCard(card) {
  return Boolean(card && Array.isArray(card.tags) && card.tags.includes(STUDY_IMPORT_TAGS.REFLEX_QUIZ));
}

/**
 * Kiểm tra thẻ thuộc dạng luyện nói nối âm được import từ JSON.
 * @param {Record<string, unknown>|null|undefined} card
 * @returns {boolean}
 */
export function isSpeakingDrillCard(card) {
  return Boolean(card && Array.isArray(card.tags) && card.tags.includes(STUDY_IMPORT_TAGS.SPEAKING_DRILL));
}

/**
 * Mã hóa danh sách đáp án trắc nghiệm phản xạ vào trường phonetic (tương thích schema hiện tại).
 * @param {Array<string>} [options=[]]
 * @param {number} [correctIndex=0]
 * @returns {string}
 */
export function encodeReflexQuizMeta(options = [], correctIndex = 0) {
  const cleanOptions = (Array.isArray(options) ? options : [])
    .map((o) => cleanImportString(o, 180))
    .filter(Boolean)
    .slice(0, 6);
  const maxIdx = Math.max(0, cleanOptions.length - 1);
  const parsedIdx = Number.isInteger(Number(correctIndex)) ? Math.trunc(Number(correctIndex)) : 0;
  const safeIdx = clamp(parsedIdx, 0, maxIdx);
  return `${REFLEX_QUIZ_META_PREFIX}${JSON.stringify({ o: cleanOptions, c: safeIdx })}`;
}

/**
 * Giải mã thẻ Reflex Quiz thành cấu trúc trắc nghiệm phản xạ 5 giây.
 * @param {Record<string, unknown>|null|undefined} card
 * @returns {{
 *   id: unknown,
 *   question: string,
 *   options: Array<{ text: string, correct: boolean }>,
 *   correctIndex: number,
 *   explanation: string,
 *   deck: string
 * } | null}
 */
export function parseReflexQuizCard(card) {
  if (!isReflexQuizCard(card)) return null;
  const raw = typeof card.phonetic === 'string' ? card.phonetic.trim() : '';
  if (!raw.startsWith(REFLEX_QUIZ_META_PREFIX)) return null;

  try {
    const parsed = JSON.parse(raw.slice(REFLEX_QUIZ_META_PREFIX.length));
    if (!isPlainObject(parsed) || !Array.isArray(parsed.o) || parsed.o.length < 2) {
      return null;
    }
    const cleanOptions = parsed.o.map((opt) => cleanImportString(opt, 180)).filter(Boolean);
    if (cleanOptions.length < 2) return null;
    const rawIdx = Number.isInteger(Number(parsed.c)) ? Math.trunc(Number(parsed.c)) : 0;
    const correctIndex = clamp(rawIdx, 0, cleanOptions.length - 1);
    return {
      id: card.id,
      question: String(card.front || ''),
      options: cleanOptions.map((text, idx) => ({
        text,
        correct: idx === correctIndex,
      })),
      correctIndex,
      explanation: String(card.example || ''),
      deck: String(card.deck || 'Phản xạ'),
    };
  } catch {
    return null;
  }
}

/**
 * Validate & chuyển đổi JSON import hàng loạt sang các model chuẩn của Study V9.
 * Pure JS: không đụng DOM hay network; tự bóc markdown code fence nếu có.
 *
 * @param {string|Record<string, unknown>} rawInput
 * @param {{ nowDate?: Date|string|number }} [options={}]
 * @returns {{
 *   ok: boolean,
 *   errors: string[],
 *   warnings: string[],
 *   summary: {
 *     bookTitle: string,
 *     bookAuthor: string,
 *     bookCategory: string,
 *     bookPagesCount: number,
 *     flashcardsCount: number,
 *     reflexQuizzesCount: number,
 *     speakingDrillsCount: number,
 *     totalItems: number
 *   },
 *   data: {
 *     book: { title: string, author: string, category: string, note: string } | null,
 *     bookHighlights: Array<Record<string, unknown>>,
 *     flashcards: Array<Record<string, unknown>>,
 *     reflexQuizzes: Array<Record<string, unknown>>,
 *     speakingDrills: Array<Record<string, unknown>>
 *   }
 * }}
 */
export function parseAndValidateStudyImportJson(rawInput, { nowDate = new Date() } = {}) {
  const nowIso = toValidDate(nowDate).toISOString();
  const errors = [];
  const warnings = [];

  let root = rawInput;
  if (typeof rawInput === 'string') {
    const cleaned = stripJsonCodeFence(rawInput);
    if (!cleaned) {
      errors.push('Vui lòng dán nội dung JSON hoặc chọn tệp .json.');
    } else {
      try {
        root = JSON.parse(cleaned);
      } catch (err) {
        errors.push(`JSON không đúng cú pháp: ${err?.message || 'Lỗi parse JSON.'}`);
      }
    }
  }

  if (errors.length === 0 && !isPlainObject(root)) {
    errors.push('Dữ liệu JSON gốc phải là một object {...} hợp lệ.');
  }

  const emptyResult = () => ({
    ok: false,
    errors,
    warnings,
    summary: {
      bookTitle: '',
      bookAuthor: '',
      bookCategory: '',
      bookPagesCount: 0,
      flashcardsCount: 0,
      reflexQuizzesCount: 0,
      speakingDrillsCount: 0,
      totalItems: 0,
    },
    data: {
      book: null,
      bookHighlights: [],
      flashcards: [],
      reflexQuizzes: [],
      speakingDrills: [],
    },
  });

  if (errors.length > 0) {
    return emptyResult();
  }

  if (root.book !== undefined && root.book !== null && !isPlainObject(root.book)) {
    errors.push('Trường "book" phải là một object { title, author, category }.');
  }
  for (const arrayKey of ['book_pages', 'flashcards', 'reflex_quizzes', 'speaking_drills']) {
    if (root[arrayKey] !== undefined && root[arrayKey] !== null && !Array.isArray(root[arrayKey])) {
      errors.push(`Trường "${arrayKey}" phải là một mảng [...].`);
    }
  }

  if (errors.length > 0) {
    return emptyResult();
  }

  const hasBookObj = isPlainObject(root.book);
  const bookTitle = hasBookObj ? cleanImportString(root.book.title, 200) : '';
  const bookAuthor = hasBookObj ? cleanImportString(root.book.author, 160) : '';
  const bookCategory = hasBookObj ? cleanImportString(root.book.category, 120) : '';
  const explicitBookNote = hasBookObj ? cleanImportString(root.book.note, 500) : '';
  const bookNote = explicitBookNote || (bookCategory ? cleanImportString(`Thể loại: ${bookCategory}`, 500) : '');

  const rawPages = Array.isArray(root.book_pages) ? root.book_pages : [];
  const rawFlashcards = Array.isArray(root.flashcards) ? root.flashcards : [];
  const rawQuizzes = Array.isArray(root.reflex_quizzes) ? root.reflex_quizzes : [];
  const rawSpeaking = Array.isArray(root.speaking_drills) ? root.speaking_drills : [];

  if (hasBookObj && !bookTitle && rawPages.length > 0) {
    errors.push('Trường "book.title" không được để trống khi có dữ liệu "book_pages".');
    return emptyResult();
  }

  const bookData = bookTitle
    ? {
        title: bookTitle,
        author: bookAuthor,
        category: bookCategory,
        note: bookNote,
      }
    : null;

  const defaultDeck = bookTitle || bookCategory;

  const bookHighlights = [];
  rawPages.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      warnings.push(`book_pages[${idx}]: Không phải object, đã bỏ qua.`);
      return;
    }
    const content = cleanImportString(item.content ?? item.pageContent, 2500);
    if (!content) {
      warnings.push(`book_pages[${idx}]: Thiếu "content", đã bỏ qua.`);
      return;
    }
    const hlText = cleanImportString(item.highlight_text ?? item.highlightText, 500);
    const pageBookTitle = bookTitle || cleanImportString(item.book_title ?? item.bookTitle, 200) || 'Sổ tay đọc sách';
    bookHighlights.push({
      bookTitle: pageBookTitle,
      chapterLabel: buildChapterLabel(item.chapter, item.title ?? item.chapterLabel),
      pageContent: content,
      highlights: hlText
        ? [
            {
              text: hlText,
              color: '#CCFF00',
              markedAt: nowIso,
            },
          ]
        : [],
      actionNote: cleanImportString(item.action_note ?? item.actionNote, 1000),
      personalNote: cleanImportString(item.note ?? item.personalNote, 1000),
      isHighlighted: false,
      reviewCount: 0,
      nextReviewAt: nowIso,
    });
  });

  const flashcards = [];
  rawFlashcards.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      warnings.push(`flashcards[${idx}]: Không phải object, đã bỏ qua.`);
      return;
    }
    const front = cleanImportString(item.front, 300);
    const back = cleanImportString(item.back, 500);
    if (!front || !back) {
      warnings.push(`flashcards[${idx}]: Thiếu "front" hoặc "back", đã bỏ qua.`);
      return;
    }
    const chTag = buildChapterTag(item.chapter);
    flashcards.push({
      front,
      back,
      phonetic: cleanImportString(item.phonetic_tip ?? item.phonetic, 300),
      example: cleanImportString(item.example, 600),
      deck: cleanImportString(item.deck, 80) || defaultDeck || 'Giao tiếp',
      tags: mergeNormalizedTags(item.tags, chTag ? [chTag] : []),
      box: SRS_LIMITS.MIN_BOX,
      intervalDays: 0,
      easeFactor: SRS_LIMITS.DEFAULT_EASE,
      nextReviewAt: nowIso,
    });
  });

  const reflexQuizzes = [];
  rawQuizzes.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      warnings.push(`reflex_quizzes[${idx}]: Không phải object, đã bỏ qua.`);
      return;
    }
    const question = cleanImportString(item.question, 300);
    const rawOptions = Array.isArray(item.options) ? item.options.map((opt) => cleanImportString(opt, 180)) : [];
    const correctIndex = item.correct_index;

    if (!question) {
      warnings.push(`reflex_quizzes[${idx}]: Thiếu "question", đã bỏ qua.`);
      return;
    }
    if (rawOptions.length < 2 || rawOptions.some((opt) => !opt)) {
      warnings.push(`reflex_quizzes[${idx}]: "options" cần ít nhất 2 đáp án hợp lệ, đã bỏ qua.`);
      return;
    }
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= rawOptions.length) {
      warnings.push(`reflex_quizzes[${idx}]: "correct_index" không hợp lệ, đã bỏ qua.`);
      return;
    }

    const cappedOptions = rawOptions.slice(0, 6);
    if (correctIndex >= cappedOptions.length) {
      warnings.push(`reflex_quizzes[${idx}]: "correct_index" vượt quá 6 đáp án hỗ trợ, đã bỏ qua.`);
      return;
    }

    const chTag = buildChapterTag(item.chapter);
    reflexQuizzes.push({
      front: question,
      back: cappedOptions[correctIndex],
      phonetic: encodeReflexQuizMeta(cappedOptions, correctIndex),
      example: cleanImportString(item.explanation, 600),
      deck: cleanImportString(item.deck, 80) || defaultDeck || 'Phản xạ',
      tags: mergeNormalizedTags(item.tags, [
        STUDY_IMPORT_TAGS.REFLEX_QUIZ,
        ...(chTag ? [chTag] : []),
      ]),
      box: SRS_LIMITS.MIN_BOX,
      intervalDays: 0,
      easeFactor: SRS_LIMITS.DEFAULT_EASE,
      nextReviewAt: nowIso,
    });
  });

  const speakingDrills = [];
  rawSpeaking.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      warnings.push(`speaking_drills[${idx}]: Không phải object, đã bỏ qua.`);
      return;
    }
    const sentenceEn = cleanImportString(item.sentence_en, 300);
    const meaningVi = cleanImportString(item.meaning_vi, 500);
    if (!sentenceEn || !meaningVi) {
      warnings.push(`speaking_drills[${idx}]: Thiếu "sentence_en" hoặc "meaning_vi", đã bỏ qua.`);
      return;
    }
    const tip = cleanImportString(item.connected_speech_tip, 300);
    const explicitExample = cleanImportString(item.example, 600);
    const chTag = buildChapterTag(item.chapter);
    speakingDrills.push({
      front: sentenceEn,
      back: meaningVi,
      phonetic: tip,
      example: explicitExample || (tip ? cleanImportString(`Mẹo nối âm: ${tip}`, 600) : ''),
      deck: cleanImportString(item.deck, 80) || defaultDeck || 'Luyện nói',
      tags: mergeNormalizedTags(item.tags, [
        STUDY_IMPORT_TAGS.SPEAKING_DRILL,
        ...(chTag ? [chTag] : []),
      ]),
      box: SRS_LIMITS.MIN_BOX,
      intervalDays: 0,
      easeFactor: SRS_LIMITS.DEFAULT_EASE,
      nextReviewAt: nowIso,
    });
  });

  const totalItems =
    bookHighlights.length + flashcards.length + reflexQuizzes.length + speakingDrills.length;

  if (totalItems === 0 && !bookData?.title) {
    errors.push('Không tìm thấy dữ liệu hợp lệ nào để import.');
    return emptyResult();
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      bookTitle: bookData?.title || '',
      bookAuthor: bookData?.author || '',
      bookCategory: bookData?.category || '',
      bookPagesCount: bookHighlights.length,
      flashcardsCount: flashcards.length,
      reflexQuizzesCount: reflexQuizzes.length,
      speakingDrillsCount: speakingDrills.length,
      totalItems,
    },
    data: {
      book: bookData,
      bookHighlights,
      flashcards,
      reflexQuizzes,
      speakingDrills,
    },
  };
}

/**
 * Định dạng ngày theo giờ local dạng YYYY-MM-DD.
 * @param {Date|string|number} [dateInput=new Date()]
 * @returns {string}
 */
export function formatLocalDateISO(dateInput = new Date()) {
  if (typeof dateInput === 'string' && ISO_DATE_REGEX.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = toValidDate(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Cộng/trừ số ngày trên chuỗi YYYY-MM-DD (an toàn múi giờ local).
 * @param {string} dateStr
 * @param {number} deltaDays
 * @returns {string}
 */
export function addDaysISO(dateStr, deltaDays) {
  const base = toValidDate(dateStr);
  base.setDate(base.getDate() + Math.trunc(Number(deltaDays) || 0));
  return formatLocalDateISO(base);
}

/**
 * Chuẩn hóa chuỗi tìm kiếm tiếng Việt không dấu, chữ thường.
 * @param {unknown} str
 * @returns {string}
 */
export function normalizeSearchText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Kiểm tra thẻ Flashcard có đang đến hạn ôn tập SRS tại `nowDate` hay không.
 * @param {Record<string, unknown>} card
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {boolean}
 */
export function isCardDueForSrs(card, nowDate = new Date()) {
  if (!card || card.isArchived) return false;
  const nowMs = toValidDate(nowDate).getTime();
  if (!card.nextReviewAt) return true;
  const dueMs = new Date(card.nextReviewAt).getTime();
  if (!Number.isFinite(dueMs)) return true;
  return dueMs <= nowMs;
}

/**
 * Lấy danh sách thẻ đến hạn SRS, ưu tiên thẻ quá hạn lâu nhất và Box thấp nhất.
 * @param {Array<Record<string, unknown>>} [flashcards=[]]
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {Array<Record<string, unknown>>}
 */
export function getDueFlashcards(flashcards = [], nowDate = new Date()) {
  const list = Array.isArray(flashcards) ? flashcards : [];
  return list
    .filter((card) => isCardDueForSrs(card, nowDate))
    .sort((a, b) => {
      const dueDiff = toTimestampMs(a.nextReviewAt) - toTimestampMs(b.nextReviewAt);
      if (dueDiff !== 0) return dueDiff;
      const boxDiff = (Number(a.box) || 1) - (Number(b.box) || 1);
      if (boxDiff !== 0) return boxDiff;
      return toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
    });
}

/**
 * Thuật toán SRS (kết hợp SM-2 & Box 1-5) tính trạng thái ôn tập tiếp theo.
 * @param {Record<string, unknown>} card
 * @param {'again'|'master'} rating
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{
 *   box: number,
 *   intervalDays: number,
 *   easeFactor: number,
 *   reviewCount: number,
 *   lapseCount: number,
 *   nextReviewAt: string,
 *   lastReviewedAt: string
 * }}
 */
export function computeNextSrsState(card = {}, rating = 'master', nowDate = new Date()) {
  const now = toValidDate(nowDate);
  const nowMs = now.getTime();
  const prevBox = clamp(Math.trunc(Number(card.box) || SRS_LIMITS.MIN_BOX), SRS_LIMITS.MIN_BOX, SRS_LIMITS.MAX_BOX);
  const prevInterval = Math.max(0, Math.trunc(Number(card.intervalDays) || 0));
  const rawEase = Number(card.easeFactor);
  const prevEase = clamp(
    Number.isFinite(rawEase) ? rawEase : SRS_LIMITS.DEFAULT_EASE,
    SRS_LIMITS.MIN_EASE,
    SRS_LIMITS.MAX_EASE
  );
  const prevReviews = Math.max(0, Math.trunc(Number(card.reviewCount) || 0));
  const prevLapses = Math.max(0, Math.trunc(Number(card.lapseCount) || 0));

  if (rating === 'again') {
    const nextEase = clamp(roundTwoDecimals(prevEase - 0.2), SRS_LIMITS.MIN_EASE, SRS_LIMITS.MAX_EASE);
    return {
      box: SRS_LIMITS.MIN_BOX,
      intervalDays: 0,
      easeFactor: nextEase,
      reviewCount: prevReviews + 1,
      lapseCount: prevLapses + 1,
      nextReviewAt: new Date(nowMs + SRS_LIMITS.AGAIN_DELAY_MINUTES * MS_PER_MINUTE).toISOString(),
      lastReviewedAt: now.toISOString(),
    };
  }

  const nextBox = clamp(prevBox + 1, SRS_LIMITS.MIN_BOX, SRS_LIMITS.MAX_BOX);
  const nextEase = clamp(roundTwoDecimals(prevEase + 0.1), SRS_LIMITS.MIN_EASE, SRS_LIMITS.MAX_EASE);
  let intervalDays = 1;
  if (prevInterval <= 0) {
    intervalDays = 1;
  } else if (prevInterval === 1) {
    intervalDays = 3;
  } else {
    intervalDays = Math.max(4, Math.round(prevInterval * nextEase));
  }

  return {
    box: nextBox,
    intervalDays,
    easeFactor: nextEase,
    reviewCount: prevReviews + 1,
    lapseCount: prevLapses,
    nextReviewAt: new Date(nowMs + intervalDays * MS_PER_DAY).toISOString(),
    lastReviewedAt: now.toISOString(),
  };
}

/**
 * Tạo thử thách Phản xạ 5 giây từ kho thẻ Flashcard (không đụng DOM/Audio).
 * @param {Array<Record<string, unknown>>} [flashcards=[]]
 * @param {Record<string, unknown>|null} [targetCard=null]
 * @param {number} [seedIndex=0]
 * @returns {{ target: Record<string, unknown>, options: Array<{ text: string, correct: boolean }> } | null}
 */
export function buildReflexChallenge(flashcards = [], targetCard = null, seedIndex = 0) {
  const active = (Array.isArray(flashcards) ? flashcards : []).filter(
    (c) => c && !c.isArchived && c.front && c.back
  );
  if (active.length < 2) return null;

  const seed = Math.max(0, Math.trunc(Number(seedIndex) || 0));
  const target =
    targetCard && targetCard.front && targetCard.back
      ? targetCard
      : active[seed % active.length];

  const decoys = active.filter(
    (c) => c.id !== target.id && normalizeSearchText(c.back) !== normalizeSearchText(target.back)
  );
  if (decoys.length === 0) return null;

  const pickedDecoys = [];
  const maxDecoys = Math.min(2, decoys.length);
  for (let i = 0; i < maxDecoys; i += 1) {
    pickedDecoys.push(decoys[(seed + i) % decoys.length]);
  }

  const rawOptions = [
    { text: String(target.back), correct: true },
    ...pickedDecoys.map((d) => ({ text: String(d.back), correct: false })),
  ];

  // Xoay vòng ổn định theo seedIndex thay vì Math.random() để đảm bảo hàm thuần deterministic
  const shift = seed % rawOptions.length;
  const options = rawOptions.map((_, idx) => rawOptions[(idx + shift) % rawOptions.length]);

  return { target, options };
}

/**
 * Trích xuất tên sách chuẩn hóa từ một mục học tập (Flashcard hoặc Book Highlight).
 * Fallback về 'Khác' nếu chưa gắn sách / chủ đề.
 * @param {Record<string, unknown>|null|undefined} item
 * @returns {string}
 */
export function getStudyItemBookName(item) {
  if (!item || typeof item !== 'object') return STUDY_BOOK_FALLBACK;
  const bookField = typeof item.book === 'string' ? item.book : item.book?.title;
  const candidates = [item.bookTitle, item.book_title, bookField, item.deck];
  for (const val of candidates) {
    if (val === null || val === undefined) continue;
    const clean = String(val).trim().replace(/\s+/g, ' ');
    if (clean) return clean;
  }
  return STUDY_BOOK_FALLBACK;
}

/**
 * Trích xuất danh sách tên sách duy nhất (loại bỏ trùng lặp theo không phân biệt hoa thường)
 * kèm số lượng mục của mỗi sách, giữ 'Khác' ở cuối danh sách.
 * @param {Array<Record<string, unknown>>} [items=[]]
 * @returns {Array<{ name: string, count: number }>}
 */
export function extractUniqueBooks(items = []) {
  const list = Array.isArray(items) ? items : [];
  const bookMap = new Map();

  for (const item of list) {
    if (!item || typeof item !== 'object' || item.isArchived) continue;
    const name = getStudyItemBookName(item);
    const key = name.toLowerCase();
    const existing = bookMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      bookMap.set(key, { name, count: 1 });
    }
  }

  return Array.from(bookMap.values()).sort((a, b) => {
    const aIsFallback = a.name.toLowerCase() === STUDY_BOOK_FALLBACK.toLowerCase();
    const bIsFallback = b.name.toLowerCase() === STUDY_BOOK_FALLBACK.toLowerCase();
    if (aIsFallback !== bIsFallback) return aIsFallback ? 1 : -1;
    return a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' });
  });
}

/**
 * Lọc danh sách mục học tập (active, chưa archive) theo tên sách đang chọn hoặc 'ALL'.
 * @param {Array<Record<string, unknown>>} [items=[]]
 * @param {string} [selectedBook='ALL']
 * @returns {Array<Record<string, unknown>>}
 */
export function filterStudyItems(items = [], selectedBook = STUDY_BOOK_ALL) {
  const active = (Array.isArray(items) ? items : []).filter(
    (item) => item && typeof item === 'object' && !item.isArchived
  );
  const selected = String(selectedBook || '').trim();
  if (!selected || selected.toUpperCase() === STUDY_BOOK_ALL) {
    return active;
  }
  const targetKey = selected.toLowerCase();
  return active.filter((item) => getStudyItemBookName(item).toLowerCase() === targetKey);
}

/**
 * Trộn hàng đợi Learning Reels (Zero Audio): xen kẽ Flashcard 3D, Trang sách giấy, Phản xạ 5 giây.
 * Ưu tiên focusId, các thẻ đến hạn SRS, và hỗ trợ lọc theo Tên Sách hoặc phiên ôn nhanh Calendar.
 *
 * @param {Array<Record<string, unknown>>} [flashcards=[]]
 * @param {Array<Record<string, unknown>>} [bookHighlights=[]]
 * @param {{
 *   nowDate?: Date|string|number,
 *   mode?: string,
 *   source?: string,
 *   suggestedCards?: number,
 *   focusId?: string|number|null,
 *   selectedBook?: string,
 *   maxSlides?: number
 * }} [options={}]
 * @returns {Array<Record<string, unknown>>}
 */
export function buildLearningReelsQueue(flashcards = [], bookHighlights = [], options = {}) {
  const now = toValidDate(options.nowDate);
  const maxSlides = clamp(Math.trunc(Number(options.maxSlides) || 12), 1, 30);
  const focusId =
    options.focusId !== null && options.focusId !== undefined && String(options.focusId).trim()
      ? String(options.focusId).trim()
      : null;
  const selectedBook = options.selectedBook ?? STUDY_BOOK_ALL;
  const isGapFiller = options.source === 'calendar_gap_filler' || options.mode === 'flashcard';
  const targetCardsCount = clamp(Math.trunc(Number(options.suggestedCards) || 5), 1, 15);

  const activeCards = filterStudyItems(flashcards, selectedBook);
  const normalCards = activeCards.filter((c) => !isReflexQuizCard(c));
  const reflexQuizCards = activeCards.filter((c) => isReflexQuizCard(c) && Boolean(parseReflexQuizCard(c)));

  const orderCardsBySrs = (cardsList) => {
    const due = getDueFlashcards(cardsList, now);
    const dueSet = new Set(due.map((c) => c.id));
    const nonDue = cardsList
      .filter((c) => !dueSet.has(c.id))
      .sort((a, b) => {
        const boxDiff = (Number(a.box) || 1) - (Number(b.box) || 1);
        if (boxDiff !== 0) return boxDiff;
        return toTimestampMs(a.nextReviewAt) - toTimestampMs(b.nextReviewAt);
      });
    return { ordered: [...due, ...nonDue], dueSet };
  };

  const { ordered: initialNormalCards, dueSet: dueIdSet } = orderCardsBySrs(normalCards);
  let orderedNormalCards = initialNormalCards;
  if (focusId) {
    const focusedCard = orderedNormalCards.find((c) => String(c.id) === String(focusId));
    if (focusedCard) {
      orderedNormalCards = [focusedCard, ...orderedNormalCards.filter((c) => String(c.id) !== String(focusId))];
    }
  }

  const { ordered: initialReflexQuizzes } = orderCardsBySrs(reflexQuizCards);
  let orderedReflexQuizzes = initialReflexQuizzes;
  if (focusId) {
    const focusedQuiz = orderedReflexQuizzes.find((c) => String(c.id) === String(focusId));
    if (focusedQuiz) {
      orderedReflexQuizzes = [focusedQuiz, ...orderedReflexQuizzes.filter((c) => String(c.id) !== String(focusId))];
    }
  }

  const activeBooks = filterStudyItems(bookHighlights, selectedBook).sort((a, b) => {
    if (Boolean(a.isHighlighted) !== Boolean(b.isHighlighted)) {
      return a.isHighlighted ? 1 : -1;
    }
    const dueDiff = toTimestampMs(a.nextReviewAt) - toTimestampMs(b.nextReviewAt);
    if (dueDiff !== 0) return dueDiff;
    return toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
  });

  let orderedBooks = [...activeBooks];
  if (focusId) {
    const focusedBook = orderedBooks.find((b) => String(b.id) === String(focusId));
    if (focusedBook) {
      orderedBooks = [focusedBook, ...orderedBooks.filter((b) => String(b.id) !== String(focusId))];
    }
  }

  const slides = [];
  let cardIdx = 0;
  let bookIdx = 0;
  let reflexQuizIdx = 0;
  let reflexSeed = 0;
  let slideSeq = 1;

  const pushFlashcardSlide = () => {
    if (cardIdx >= orderedNormalCards.length) return false;
    const card = orderedNormalCards[cardIdx];
    cardIdx += 1;
    slides.push({
      id: `reel-fc-${card.id}-${slideSeq}`,
      type: 'flashcard',
      badgeIndex: String(slideSeq).padStart(2, '0'),
      isDue: dueIdSet.has(card.id),
      card,
    });
    slideSeq += 1;
    return true;
  };

  const pushBookSlide = () => {
    if (bookIdx >= orderedBooks.length) return false;
    const highlight = orderedBooks[bookIdx];
    bookIdx += 1;
    slides.push({
      id: `reel-bk-${highlight.id}-${slideSeq}`,
      type: 'book',
      badgeIndex: String(slideSeq).padStart(2, '0'),
      highlight,
    });
    slideSeq += 1;
    return true;
  };

  const pushReflexSlide = () => {
    while (reflexQuizIdx < orderedReflexQuizzes.length) {
      const quizCard = orderedReflexQuizzes[reflexQuizIdx];
      reflexQuizIdx += 1;
      const parsed = parseReflexQuizCard(quizCard);
      if (!parsed) continue;
      slides.push({
        id: `reel-rf-${quizCard.id}-${slideSeq}`,
        type: 'reflex',
        badgeIndex: String(slideSeq).padStart(2, '0'),
        challenge: {
          target: {
            id: quizCard.id,
            front: parsed.question,
            back: quizCard.back,
          },
          options: parsed.options,
          explanation: parsed.explanation,
          deck: quizCard.deck || parsed.deck,
          isCustomQuiz: true,
        },
      });
      slideSeq += 1;
      return true;
    }

    if (normalCards.length < 2 || orderedNormalCards.length === 0) return false;
    const refCard = orderedNormalCards[(reflexSeed + 1) % orderedNormalCards.length] || orderedNormalCards[0];
    const challenge = buildReflexChallenge(normalCards, refCard, reflexSeed + 1);
    if (!challenge) return false;
    reflexSeed += 1;
    slides.push({
      id: `reel-rf-${challenge.target.id}-${slideSeq}`,
      type: 'reflex',
      badgeIndex: String(slideSeq).padStart(2, '0'),
      challenge,
    });
    slideSeq += 1;
    return true;
  };

  // Nếu có focusId là Book highlight hoặc Reflex Quiz thì ưu tiên đặt lên slide đầu tiên
  if (focusId && orderedBooks[0] && String(orderedBooks[0].id) === String(focusId)) {
    pushBookSlide();
  } else if (focusId && orderedReflexQuizzes[0] && String(orderedReflexQuizzes[0].id) === String(focusId)) {
    pushReflexSlide();
  }

  if (isGapFiller && orderedNormalCards.length > 0) {
    // Phiên ôn nhanh từ Smart Gap Filler: ưu tiên đủ số lượng Flashcard + Reflex xen kẽ Book
    const cardCap = Math.min(targetCardsCount, orderedNormalCards.length);
    while (
      slides.length < maxSlides &&
      (cardIdx < cardCap || bookIdx < Math.min(1, orderedBooks.length) || reflexQuizIdx < orderedReflexQuizzes.length)
    ) {
      if (cardIdx < cardCap) pushFlashcardSlide();
      if (slides.length >= maxSlides) break;
      if ((cardIdx >= 2 && reflexSeed === 0) || reflexQuizIdx < orderedReflexQuizzes.length) pushReflexSlide();
      if (slides.length >= maxSlides) break;
      if (bookIdx === 0 && orderedBooks.length > 0 && cardIdx >= Math.min(2, cardCap)) {
        pushBookSlide();
      }
      if (
        cardIdx >= cardCap &&
        bookIdx >= Math.min(1, orderedBooks.length) &&
        reflexQuizIdx >= orderedReflexQuizzes.length
      ) {
        break;
      }
    }
  } else {
    while (
      slides.length < maxSlides &&
      (cardIdx < orderedNormalCards.length || bookIdx < orderedBooks.length || reflexQuizIdx < orderedReflexQuizzes.length)
    ) {
      const addedFc = pushFlashcardSlide();
      if (slides.length >= maxSlides) break;

      const addedBk = pushBookSlide();
      if (slides.length >= maxSlides) break;

      const canPushReflex =
        reflexQuizIdx < orderedReflexQuizzes.length || (normalCards.length >= 2 && slides.length >= 2);
      const addedRf = canPushReflex ? pushReflexSlide() : false;
      if (slides.length >= maxSlides) break;

      if (!addedFc && !addedBk && !addedRf) break;
    }
  }

  return slides;
}

export const buildReelsFeed = buildLearningReelsQueue;

/**
 * Tách nội dung trang sách thành các đoạn text thuần (chưa HTML) để render highlight an toàn XSS.
 * @param {string} [pageContent='']
 * @param {Array<{ text?: string }>|string} [highlights=[]]
 * @returns {Array<{ text: string, isTarget: boolean }>}
 */
export function splitBookQuoteForHighlight(pageContent = '', highlights = []) {
  const content = String(pageContent || '');
  if (!content) return [];

  let targetText = '';
  if (typeof highlights === 'string') {
    targetText = highlights.trim();
  } else if (Array.isArray(highlights)) {
    const first = highlights.find((h) => h && typeof h.text === 'string' && h.text.trim());
    if (first) targetText = first.text.trim();
  }

  if (targetText) {
    const lowerContent = content.toLowerCase();
    const lowerTarget = targetText.toLowerCase();
    const idx = lowerContent.indexOf(lowerTarget);
    if (idx !== -1) {
      const parts = [];
      if (idx > 0) {
        parts.push({ text: content.slice(0, idx), isTarget: false });
      }
      parts.push({
        text: content.slice(idx, idx + targetText.length),
        isTarget: true,
      });
      const tail = content.slice(idx + targetText.length);
      if (tail) {
        parts.push({ text: tail, isTarget: false });
      }
      return parts;
    }
  }

  // Tự chọn câu / mệnh đề trọng tâm khi người dùng chưa chỉ định cụm highlight riêng
  const sentenceMatch = content.match(/^(.+?[.!?]\s+)(.+)$/);
  if (sentenceMatch && sentenceMatch[2].trim().length >= 12) {
    return [
      { text: sentenceMatch[1], isTarget: false },
      { text: sentenceMatch[2], isTarget: true },
    ];
  }

  return [{ text: content, isTarget: true }];
}

/**
 * Lọc dữ liệu Kho Báu (Knowledge Vault) hỗ trợ lọc theo tên sách & tìm kiếm tiếng Việt không dấu.
 * @param {{
 *   flashcards?: Array<Record<string, unknown>>,
 *   bookHighlights?: Array<Record<string, unknown>>,
 *   filter?: 'all' | 'flashcard' | 'book' | 'reflex' | 'speaking',
 *   query?: string,
 *   selectedBook?: string,
 *   nowDate?: Date|string|number
 * }} [params={}]
 */
export function filterVaultItems({
  flashcards = [],
  bookHighlights = [],
  filter = 'all',
  query = '',
  selectedBook = STUDY_BOOK_ALL,
  nowDate = new Date(),
} = {}) {
  const activeCards = filterStudyItems(flashcards, selectedBook);
  const activeBooks = filterStudyItems(bookHighlights, selectedBook);
  const q = normalizeSearchText(query);

  const matchedCards =
    filter === 'book'
      ? []
      : activeCards.filter((c) => {
          if (filter === 'reflex' && !isReflexQuizCard(c)) return false;
          if (filter === 'speaking' && !isSpeakingDrillCard(c)) return false;
          if (!q) return true;
          const tagsText = Array.isArray(c.tags) ? c.tags.join(' ') : '';
          const parsedQuiz = isReflexQuizCard(c) ? parseReflexQuizCard(c) : null;
          const extraMetaText = parsedQuiz
            ? parsedQuiz.options.map((opt) => opt.text).join(' ')
            : c.phonetic || '';
          const haystack = normalizeSearchText(
            `${c.front || ''} ${c.back || ''} ${extraMetaText} ${c.deck || ''} ${c.example || ''} ${tagsText}`
          );
          return haystack.includes(q);
        });

  const matchedBooks =
    filter === 'flashcard' || filter === 'reflex' || filter === 'speaking'
      ? []
      : activeBooks.filter((b) => {
          if (!q) return true;
          const hlText = Array.isArray(b.highlights)
            ? b.highlights.map((h) => h?.text || '').join(' ')
            : '';
          const haystack = normalizeSearchText(
            `${b.bookTitle || ''} ${b.chapterLabel || ''} ${b.pageContent || ''} ${b.actionNote || ''} ${b.personalNote || ''} ${hlText}`
          );
          return haystack.includes(q);
        });

  return {
    flashcards: matchedCards,
    bookHighlights: matchedBooks,
    stats: {
      totalFlashcards: activeCards.length,
      dueCount: getDueFlashcards(activeCards, nowDate).length,
      totalBooks: activeBooks.length,
      highlightedCount: activeBooks.filter((b) => b.isHighlighted).length,
      totalReflexQuizzes: activeCards.filter(isReflexQuizCard).length,
      totalSpeakingDrills: activeCards.filter(isSpeakingDrillCard).length,
    },
  };
}

/**
 * Kiểm tra 1 bản ghi study_daily_logs có được tính là đã học trong ngày hay không.
 * @param {Record<string, unknown>|null|undefined} log
 * @returns {boolean}
 */
export function isStudyDayCompleted(log) {
  if (!log || typeof log !== 'object') return false;
  const actions =
    (Number(log.cardsReviewed) || 0) +
    (Number(log.booksHighlighted) || 0) +
    (Number(log.reflexPassed) || 0);
  const xp = Number(log.xpEarned) || 0;
  return actions > 0 || xp > 0;
}

/**
 * Tính Streak (chuỗi ngày học liên tiếp), tổng XP & trạng thái nguy cơ mất Streak.
 * @param {Array<Record<string, unknown>>} [dailyLogs=[]]
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{
 *   currentStreak: number,
 *   longestStreak: number,
 *   totalXp: number,
 *   todayXp: number,
 *   studiedToday: boolean,
 *   isStreakAtRisk: boolean,
 *   todayCardsReviewed: number,
 *   todayBooksHighlighted: number,
 *   todayReflexPassed: number
 * }}
 */
export function computeStudyProgressStats(dailyLogs = [], nowDate = new Date()) {
  const todayStr = formatLocalDateISO(nowDate);
  const logs = Array.isArray(dailyLogs) ? dailyLogs : [];
  const logByDate = new Map();

  let totalXp = 0;
  for (const log of logs) {
    if (!log || !log.studyDate) continue;
    const dateKey = formatLocalDateISO(log.studyDate);
    logByDate.set(dateKey, log);
    totalXp += Math.max(0, Math.trunc(Number(log.xpEarned) || 0));
  }

  const todayLog = logByDate.get(todayStr) || null;
  const studiedToday = isStudyDayCompleted(todayLog);

  const yesterdayStr = addDaysISO(todayStr, -1);
  let currentStreak = 0;
  let cursorDate = studiedToday ? todayStr : isStudyDayCompleted(logByDate.get(yesterdayStr)) ? yesterdayStr : '';

  while (cursorDate && isStudyDayCompleted(logByDate.get(cursorDate))) {
    currentStreak += 1;
    cursorDate = addDaysISO(cursorDate, -1);
  }

  const completedDates = Array.from(logByDate.entries())
    .filter(([, log]) => isStudyDayCompleted(log))
    .map(([dateKey]) => dateKey)
    .sort();

  let longestStreak = 0;
  let run = 0;
  let prevDate = '';
  for (const d of completedDates) {
    if (prevDate && addDaysISO(prevDate, 1) === d) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prevDate = d;
  }

  return {
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    totalXp,
    todayXp: Math.max(0, Math.trunc(Number(todayLog?.xpEarned) || 0)),
    studiedToday,
    isStreakAtRisk: !studiedToday && currentStreak > 0,
    todayCardsReviewed: Math.max(0, Math.trunc(Number(todayLog?.cardsReviewed) || 0)),
    todayBooksHighlighted: Math.max(0, Math.trunc(Number(todayLog?.booksHighlighted) || 0)),
    todayReflexPassed: Math.max(0, Math.trunc(Number(todayLog?.reflexPassed) || 0)),
  };
}


const WEEK_LABELS_MON_FIRST = Object.freeze(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);

/**
 * Bảy ngày của tuần hiện tại (thứ 2 đến chủ nhật) kèm trạng thái đã học.
 * @param {Array<Record<string, unknown>>} [dailyLogs=[]]
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {Array<{ label: string, dateStr: string, studied: boolean, isToday: boolean, isFuture: boolean }>}
 */
export function buildStudyWeek(dailyLogs = [], nowDate = new Date()) {
  const now = toValidDate(nowDate);
  const todayStr = formatLocalDateISO(now);
  const mondayStr = addDaysISO(todayStr, -((now.getDay() + 6) % 7));
  const studiedDates = new Set(
    (Array.isArray(dailyLogs) ? dailyLogs : [])
      .filter((log) => log?.studyDate && isStudyDayCompleted(log))
      .map((log) => formatLocalDateISO(log.studyDate))
  );
  return WEEK_LABELS_MON_FIRST.map((label, idx) => {
    const dateStr = addDaysISO(mondayStr, idx);
    return {
      label,
      dateStr,
      studied: studiedDates.has(dateStr),
      isToday: dateStr === todayStr,
      isFuture: dateStr > todayStr,
    };
  });
}

/**
 * Số thẻ ở từng mức nhớ (hộp 1 đến 5).
 * @param {Array<Record<string, unknown>>} [flashcards=[]]
 * @returns {Array<{ box: number, count: number }>}
 */
export function buildMemoryLadder(flashcards = []) {
  const counts = new Array(SRS_LIMITS.MAX_BOX).fill(0);
  for (const card of Array.isArray(flashcards) ? flashcards : []) {
    if (!card) continue;
    const box = clamp(Math.trunc(Number(card.box) || 1), SRS_LIMITS.MIN_BOX, SRS_LIMITS.MAX_BOX);
    counts[box - 1] += 1;
  }
  return counts.map((count, idx) => ({ box: idx + 1, count }));
}

/**
 * Số thẻ đang đến hạn và số thẻ sẽ đến hạn thêm trong ngày mai.
 * @param {Array<Record<string, unknown>>} [flashcards=[]]
 * @param {Date|string|number} [nowDate=new Date()]
 * @returns {{ dueNow: number, dueLaterToday: number, dueTomorrow: number }}
 */
export function forecastDueCards(flashcards = [], nowDate = new Date()) {
  const now = toValidDate(nowDate);
  const todayStr = formatLocalDateISO(now);
  const tomorrowStr = addDaysISO(todayStr, 1);
  let dueNow = 0;
  let dueLaterToday = 0;
  let dueTomorrow = 0;
  for (const card of Array.isArray(flashcards) ? flashcards : []) {
    if (!card) continue;
    if (isCardDueForSrs(card, now)) {
      dueNow += 1;
      continue;
    }
    const dueDate = card.nextReviewAt ? formatLocalDateISO(card.nextReviewAt) : '';
    if (dueDate === todayStr) dueLaterToday += 1;
    else if (dueDate === tomorrowStr) dueTomorrow += 1;
  }
  return { dueNow, dueLaterToday, dueTomorrow };
}

/**
 * Diễn đạt khoảng cách tới lần ôn kế tiếp.
 * @param {number} intervalDays
 * @returns {string}
 */
export function formatNextReviewLabel(intervalDays) {
  const days = Math.max(0, Math.trunc(Number(intervalDays) || 0));
  if (days === 0) return `Gặp lại sau ${SRS_LIMITS.AGAIN_DELAY_MINUTES} phút`;
  if (days === 1) return 'Gặp lại ngày mai';
  return `Gặp lại sau ${days} ngày`;
}
