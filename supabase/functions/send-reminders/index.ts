// @ts-nocheck

// js/rules/calendar.rules.js
var MS_PER_DAY = 864e5;
var ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
var CALENDAR_EVENT_CATEGORIES = Object.freeze({
  personal: Object.freeze({
    key: "personal",
    label: "Cá nhân",
    color: "#4f46e5",
    finflowCategoryCode: "other_expense"
  }),
  work: Object.freeze({
    key: "work",
    label: "Công việc",
    color: "#0ea5e9",
    finflowCategoryCode: "other_expense"
  }),
  health: Object.freeze({
    key: "health",
    label: "Thể chất & Sức khỏe",
    color: "#10b981",
    finflowCategoryCode: "health"
  }),
  study: Object.freeze({
    key: "study",
    label: "Học tập",
    color: "#8b5cf6",
    finflowCategoryCode: "education"
  }),
  finance: Object.freeze({
    key: "finance",
    label: "Tài chính",
    color: "#f59e0b",
    finflowCategoryCode: "other_expense"
  }),
  maintenance: Object.freeze({
    key: "maintenance",
    label: "Bảo trì",
    color: "#f43f5e",
    finflowCategoryCode: "other_expense"
  }),
  other: Object.freeze({
    key: "other",
    label: "Khác",
    color: "#64748b",
    finflowCategoryCode: "other_expense"
  })
});
var RECURRENCE_RULES = Object.freeze({
  none: Object.freeze({ key: "none", label: "Không lặp" }),
  daily: Object.freeze({ key: "daily", label: "Hàng ngày" }),
  weekdays: Object.freeze({ key: "weekdays", label: "Thứ 2 – Thứ 6" }),
  weekly: Object.freeze({ key: "weekly", label: "Hàng tuần" }),
  monthly: Object.freeze({ key: "monthly", label: "Hàng tháng" })
});
var DAILY_PULSE_LEVELS = Object.freeze({
  high: Object.freeze({ key: "high", emoji: "🔥", label: "Đỉnh" }),
  mid: Object.freeze({ key: "mid", emoji: "⚡", label: "Ổn định" }),
  low: Object.freeze({ key: "low", emoji: "🔋", label: "Hơi mệt" })
});
var DISCIPLINE_XP_REWARDS = Object.freeze({
  EVENT_COMPLETE: 20,
  MAINTENANCE_RECHARGE: 25,
  DAILY_PULSE: 10,
  GAP_FILLER: 15
});
var MAINTENANCE_HP_THRESHOLDS = Object.freeze({
  CRITICAL: 15,
  NOTIFY_LOW: 20,
  WARNING: 50
});
var MAINTENANCE_CATEGORY_OPTIONS = Object.freeze([
  Object.freeze({ code: "other_expense", label: "Chi khác" }),
  Object.freeze({ code: "transport", label: "Di chuyển / Xe cộ" }),
  Object.freeze({ code: "housing", label: "Nhà ở & Hóa đơn" }),
  Object.freeze({ code: "health", label: "Sức khỏe" }),
  Object.freeze({ code: "food", label: "Ăn uống / Thú cưng" }),
  Object.freeze({ code: "shopping", label: "Mua sắm / Đồ dùng" }),
  Object.freeze({ code: "entertainment", label: "Giải trí" }),
  Object.freeze({ code: "education", label: "Giáo dục" })
]);
var WEEKDAY_LABELS_MON_FIRST = Object.freeze(["T2", "T3", "T4", "T5", "T6", "T7", "CN"]);
function toDateObj(dateInput = /* @__PURE__ */ new Date()) {
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return dateInput;
  }
  if (typeof dateInput === "number" && Number.isFinite(dateInput)) {
    const d = new Date(dateInput);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof dateInput === "string" && dateInput.trim()) {
    const trimmed = dateInput.trim();
    if (ISO_DATE_REGEX.test(trimmed)) {
      const [y, m, d] = trimmed.split("-").map(Number);
      return new Date(y, m - 1, d, 0, 0, 0, 0);
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return /* @__PURE__ */ new Date();
}
function parseIsoDateLocal(dateStr) {
  if (typeof dateStr !== "string") return null;
  const trimmed = dateStr.trim().slice(0, 10);
  if (!ISO_DATE_REGEX.test(trimmed)) return null;
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}
function formatLocalDateISO(dateInput = /* @__PURE__ */ new Date()) {
  if (typeof dateInput === "string" && ISO_DATE_REGEX.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = toDateObj(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function formatTimeHHMM(value, fallback = "09:00") {
  if (typeof value !== "string") return fallback;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
function parseTimeToMinutes(hhmm) {
  if (typeof hhmm !== "string") return null;
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}
function formatVnd(amount) {
  const num = Number(amount);
  const safe = Number.isFinite(num) ? Math.round(num) : 0;
  return `${new Intl.NumberFormat("vi-VN").format(safe)} ₫`;
}
function matchesRecurrenceOnDate(event, targetDateStr) {
  if (!event || typeof event !== "object") return false;
  const baseDateStr = formatLocalDateISO(event.eventDate || "");
  const target = parseIsoDateLocal(targetDateStr);
  const base = parseIsoDateLocal(baseDateStr);
  if (!target || !base) return false;
  if (baseDateStr === targetDateStr) return true;
  const rule = event.recurrenceRule || "none";
  if (rule === "none") return false;
  if (targetDateStr < baseDateStr) return false;
  if (event.recurrenceEndDate && targetDateStr > formatLocalDateISO(event.recurrenceEndDate)) {
    return false;
  }
  if (rule === "daily") return true;
  if (rule === "weekdays") {
    const dow = target.getDay();
    return dow >= 1 && dow <= 5;
  }
  if (rule === "weekly") {
    return target.getDay() === base.getDay();
  }
  if (rule === "monthly") {
    const lastDayOfTargetMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    const expectedDay = Math.min(base.getDate(), lastDayOfTargetMonth);
    return target.getDate() === expectedDay;
  }
  return false;
}
function getEventsForDate(events, targetDateStr) {
  const list = Array.isArray(events) ? events : [];
  const overriddenParentIds = /* @__PURE__ */ new Set();
  for (const ev of list) {
    if (ev && ev.eventDate === targetDateStr && ev.parentEventId) {
      overriddenParentIds.add(ev.parentEventId);
    }
  }
  const resolved = [];
  for (const ev of list) {
    if (!ev || typeof ev !== "object") continue;
    if (ev.eventDate === targetDateStr) {
      resolved.push({
        ...ev,
        startTime: formatTimeHHMM(ev.startTime, "09:00"),
        endTime: ev.endTime ? formatTimeHHMM(ev.endTime, "") : "",
        isVirtualOccurrence: false
      });
      continue;
    }
    if (ev.recurrenceRule && ev.recurrenceRule !== "none" && !overriddenParentIds.has(ev.id) && matchesRecurrenceOnDate(ev, targetDateStr)) {
      resolved.push({
        ...ev,
        eventDate: targetDateStr,
        sourceTemplateId: ev.id,
        isCompleted: false,
        completedAt: null,
        isSyncedFinflow: false,
        syncedTransactionId: null,
        startTime: formatTimeHHMM(ev.startTime, "09:00"),
        endTime: ev.endTime ? formatTimeHHMM(ev.endTime, "") : "",
        isVirtualOccurrence: true
      });
    }
  }
  resolved.sort((a, b) => a.startTime.localeCompare(b.startTime));
  return resolved;
}
function computeMaintenanceHealth(item, nowDate = /* @__PURE__ */ new Date()) {
  const now = toDateObj(nowDate);
  const rawCycle = Number(item?.cycleDays ?? item?.cycle_days ?? 1);
  const cycleDays = Number.isFinite(rawCycle) && rawCycle >= 1 ? Math.round(rawCycle) : 1;
  const lastDoneRaw = item?.lastDoneAt ?? item?.last_done_at ?? now.toISOString();
  const lastDoneMs = toDateObj(lastDoneRaw).getTime();
  const elapsedDays = Math.max(0, (now.getTime() - lastDoneMs) / MS_PER_DAY);
  const remainingExact = cycleDays - elapsedDays;
  const daysLeft = remainingExact >= 0 ? Math.ceil(remainingExact) : Math.floor(remainingExact);
  const rawPct = Math.round(remainingExact / cycleDays * 100);
  const healthPct = Math.max(0, Math.min(100, rawPct));
  const statusTier = healthPct > MAINTENANCE_HP_THRESHOLDS.WARNING ? "healthy" : healthPct > MAINTENANCE_HP_THRESHOLDS.CRITICAL ? "warning" : "critical";
  let statusText;
  if (remainingExact < 0) {
    const overdueDays = Math.max(1, Math.ceil(Math.abs(remainingExact)));
    statusText = `Cạn • Trễ ${overdueDays} ngày`;
  } else if (daysLeft === 0) {
    statusText = "Đến hạn hôm nay";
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
    statusText
  };
}
var DAY_ARC_WINDOW = Object.freeze({ START: 5 * 60, END: 23 * 60 });

// js/rules/study.rules.js
var ISO_DATE_REGEX2 = /^\d{4}-\d{2}-\d{2}$/;
var STUDY_XP_REWARDS = Object.freeze({
  BOOK_HIGHLIGHT: 25,
  BOOK_REVIEW: 10
});
var SRS_LIMITS = Object.freeze({
  MIN_BOX: 1,
  MAX_BOX: 5,
  MIN_EASE: 1.3,
  MAX_EASE: 3.5,
  DEFAULT_EASE: 2.5,
  AGAIN_DELAY_MINUTES: 10
});
var STUDY_IMPORT_TAGS = Object.freeze({
  REFLEX_QUIZ: "reflex-quiz",
  SPEAKING_DRILL: "speaking-drill"
});
var STUDY_JSON_IMPORT_TEMPLATE = Object.freeze({
  book: Object.freeze({
    title: "Same as Ever",
    author: "Morgan Housel",
    category: "Tư duy & Tài chính"
  }),
  book_pages: Object.freeze([
    Object.freeze({
      chapter: 1,
      title: "Những thứ không bao giờ thay đổi",
      content: "Thay vì cố dự đoán 10 năm tới điều gì sẽ thay đổi, hãy tập trung vào những hành vi con người không bao giờ thay đổi như lòng tham, nỗi sợ và kỳ vọng.",
      highlight_text: "những hành vi con người không bao giờ thay đổi",
      note: "Luôn ưu tiên nguyên tắc gốc trước khi chạy theo xu hướng mới."
    })
  ]),
  flashcards: Object.freeze([
    Object.freeze({
      chapter: 1,
      front: "Stand the test of time",
      back: "Trường tồn cùng thời gian / Đứng vững qua thử thách",
      phonetic_tip: "Nối âm: test-of -> /ˈtestəv/",
      example: "Simple habits often stand the test of time.",
      tags: ["SameAsEver", "Ch1"]
    })
  ]),
  reflex_quizzes: Object.freeze([
    Object.freeze({
      chapter: 1,
      question: "Theo tư duy dài hạn, ta nên đặt cược vào yếu tố nào?",
      options: [
        "Xu hướng công nghệ thay đổi từng tháng",
        "Hành vi con người lặp lại qua nhiều thế hệ",
        "Dự báo thị trường ngắn hạn"
      ],
      correct_index: 1,
      explanation: "Hành vi và tâm lý con người ít thay đổi nhất theo thời gian."
    })
  ]),
  speaking_drills: Object.freeze([
    Object.freeze({
      chapter: 1,
      sentence_en: "Focus on what never changes.",
      connected_speech_tip: "Nối âm Focus_on -> /ˈfəʊkəsɒn/, nuốt nhẹ âm /t/ ở what",
      meaning_vi: "Hãy tập trung vào những gì không bao giờ thay đổi."
    })
  ])
});
var STARTER_FLASHCARDS = Object.freeze([
  Object.freeze({
    deck: "Giao tiếp",
    front: "Could you give me a hand?",
    phonetic: "/kʊdʒu ˈɡɪmi ə hænd/",
    back: "Bạn giúp tôi một tay được không?",
    example: "Hey, this box is heavy. Could you give me a hand?",
    tags: ["giao-tiep", "nho-va"],
    box: 1
  }),
  Object.freeze({
    deck: "Giao tiếp",
    front: "It slipped my mind",
    phonetic: "/ɪt slɪpt maɪ maɪnd/",
    back: "Tôi lỡ quên khuấy mất",
    example: "Sorry I didn’t call back, it completely slipped my mind.",
    tags: ["giao-tiep", "thanh-ngu"],
    box: 2
  }),
  Object.freeze({
    deck: "Du lịch",
    front: "How far is it on foot?",
    phonetic: "/haʊ fɑːrɪzɪt ɒn fʊt/",
    back: "Đi bộ tới đó mất bao xa?",
    example: "Excuse me, how far is the station on foot?",
    tags: ["du-lich", "hoi-duong"],
    box: 3
  }),
  Object.freeze({
    deck: "Công việc",
    front: "Let’s touch base tomorrow",
    phonetic: "/lets tʌtʃ beɪs təˈmɒrəʊ/",
    back: "Mai chúng ta trao đổi nhanh lại nhé",
    example: "Let’s touch base tomorrow morning.",
    tags: ["cong-viec", "hop-nhom"],
    box: 2
  })
]);
var STARTER_BOOK_HIGHLIGHTS = Object.freeze([
  Object.freeze({
    bookTitle: "Tâm Lý Học Về Tiền",
    chapterLabel: "Ý đúc kết cốt lõi",
    pageContent: "Chi tiêu để khoe với mọi người mình giàu có là cách nhanh nhất để trở nên nghèo đi. Sự giàu có thực sự là số tiền bạn KHÔNG tiêu, chứ không phải món đồ đắt tiền bạn trưng ra.",
    highlightText: "Sự giàu có thực sự là số tiền bạn KHÔNG tiêu",
    actionNote: "Mọi món muốn mua ngẫu hứng trên 200k hôm nay sẽ cho vào Kho đóng băng 48h trước khi quẹt ví."
  }),
  Object.freeze({
    bookTitle: "Same As Ever",
    chapterLabel: "Tư duy dài hạn",
    pageContent: "Thay vì cố đoán 10 năm tới cái gì thay đổi, hãy tập trung vào những thứ KHÔNG BAO GIỜ thay đổi.",
    highlightText: "những thứ KHÔNG BAO GIỜ thay đổi",
    actionNote: "Duy trì 1 thói quen gốc (ngủ sớm, tập luyện, tiết kiệm) bất kể hoàn cảnh."
  }),
  Object.freeze({
    bookTitle: "Tâm Lý Học Về Tiền",
    chapterLabel: "Tự do thời gian",
    pageContent: "Kiểm soát thời gian của chính mình là cổ tức lớn nhất mà tiền bạc mang lại.",
    highlightText: "Kiểm soát thời gian của chính mình là cổ tức lớn nhất",
    actionNote: "Bảo vệ 30 phút buổi tối không mạng xã hội để phát triển bản thân."
  })
]);
function toValidDate(dateInput = /* @__PURE__ */ new Date()) {
  if (dateInput instanceof Date) {
    return Number.isNaN(dateInput.getTime()) ? /* @__PURE__ */ new Date() : new Date(dateInput.getTime());
  }
  if (typeof dateInput === "string" && ISO_DATE_REGEX2.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().split("-").map(Number);
    return new Date(y, m - 1, d, 12, 0, 0, 0);
  }
  const parsed = new Date(dateInput ?? Date.now());
  return Number.isNaN(parsed.getTime()) ? /* @__PURE__ */ new Date() : parsed;
}
function formatLocalDateISO2(dateInput = /* @__PURE__ */ new Date()) {
  if (typeof dateInput === "string" && ISO_DATE_REGEX2.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = toValidDate(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function addDaysISO(dateStr, deltaDays) {
  const base = toValidDate(dateStr);
  base.setDate(base.getDate() + Math.trunc(Number(deltaDays) || 0));
  return formatLocalDateISO2(base);
}
function isCardDueForSrs(card, nowDate = /* @__PURE__ */ new Date()) {
  if (!card || card.isArchived) return false;
  const nowMs = toValidDate(nowDate).getTime();
  if (!card.nextReviewAt) return true;
  const dueMs = new Date(card.nextReviewAt).getTime();
  if (!Number.isFinite(dueMs)) return true;
  return dueMs <= nowMs;
}
function isStudyDayCompleted(log) {
  if (!log || typeof log !== "object") return false;
  const actions = (Number(log.cardsReviewed) || 0) + (Number(log.booksHighlighted) || 0) + (Number(log.reflexPassed) || 0);
  const xp = Number(log.xpEarned) || 0;
  return actions > 0 || xp > 0;
}
function computeStudyProgressStats(dailyLogs = [], nowDate = /* @__PURE__ */ new Date()) {
  const todayStr = formatLocalDateISO2(nowDate);
  const logs = Array.isArray(dailyLogs) ? dailyLogs : [];
  const logByDate = /* @__PURE__ */ new Map();
  let totalXp = 0;
  for (const log of logs) {
    if (!log || !log.studyDate) continue;
    const dateKey = formatLocalDateISO2(log.studyDate);
    logByDate.set(dateKey, log);
    totalXp += Math.max(0, Math.trunc(Number(log.xpEarned) || 0));
  }
  const todayLog = logByDate.get(todayStr) || null;
  const studiedToday = isStudyDayCompleted(todayLog);
  const yesterdayStr = addDaysISO(todayStr, -1);
  let currentStreak = 0;
  let cursorDate = studiedToday ? todayStr : isStudyDayCompleted(logByDate.get(yesterdayStr)) ? yesterdayStr : "";
  while (cursorDate && isStudyDayCompleted(logByDate.get(cursorDate))) {
    currentStreak += 1;
    cursorDate = addDaysISO(cursorDate, -1);
  }
  const completedDates = Array.from(logByDate.entries()).filter(([, log]) => isStudyDayCompleted(log)).map(([dateKey]) => dateKey).sort();
  let longestStreak = 0;
  let run = 0;
  let prevDate = "";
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
    todayReflexPassed: Math.max(0, Math.trunc(Number(todayLog?.reflexPassed) || 0))
  };
}
var WEEK_LABELS_MON_FIRST = Object.freeze(["T2", "T3", "T4", "T5", "T6", "T7", "CN"]);
function forecastDueCards(flashcards = [], nowDate = /* @__PURE__ */ new Date()) {
  const now = toValidDate(nowDate);
  const todayStr = formatLocalDateISO2(now);
  const tomorrowStr = addDaysISO(todayStr, 1);
  const forecast = { dueNow: 0, dueLaterToday: 0, dueTomorrow: 0, newCount: 0 };
  for (const card of Array.isArray(flashcards) ? flashcards : []) {
    if (!card || card.isArchived) continue;
    if (!(Number(card.reviewCount) > 0)) {
      forecast.newCount += 1;
      continue;
    }
    if (isCardDueForSrs(card, now)) {
      forecast.dueNow += 1;
      continue;
    }
    const dueDate = formatLocalDateISO2(card.nextReviewAt);
    if (dueDate === todayStr) forecast.dueLaterToday += 1;
    else if (dueDate === tomorrowStr) forecast.dueTomorrow += 1;
  }
  return forecast;
}

// js/rules/notify.rules.js
var NOTIFY_APP_IDS = Object.freeze(["finflow", "calendar", "study", "reviews", "os"]);
var NOTIFY_SETTINGS_APP_KEYS = Object.freeze(["finflow", "calendar", "study", "reviews"]);
var NOTIFY_APP_META = Object.freeze({
  finflow: Object.freeze({
    key: "finflow",
    label: "Thu Chi FinFlow",
    shortLabel: "FinFlow",
    icon: "wallet",
    iconWrapClass: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30",
    badgeClass: "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30",
    accentDotClass: "bg-emerald-400"
  }),
  calendar: Object.freeze({
    key: "calendar",
    label: "Lịch & Bảo Trì",
    shortLabel: "Lịch & Bảo Trì",
    icon: "calendar-clock",
    iconWrapClass: "bg-indigo-500/20 text-indigo-300 border border-indigo-500/30",
    badgeClass: "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30",
    accentDotClass: "bg-indigo-400"
  }),
  study: Object.freeze({
    key: "study",
    label: "Học Tập Reels",
    shortLabel: "Học Tập",
    icon: "sparkles",
    iconWrapClass: "bg-[#CCFF00]/20 text-[#CCFF00] border border-[#CCFF00]/40",
    badgeClass: "bg-[#CCFF00]/15 text-[#CCFF00] border border-[#CCFF00]/30",
    accentDotClass: "bg-[#CCFF00]"
  }),
  reviews: Object.freeze({
    key: "reviews",
    label: "Sổ Đánh Giá",
    shortLabel: "Đánh Giá",
    icon: "bookmark-check",
    iconWrapClass: "bg-rose-500/20 text-rose-300 border border-rose-500/30",
    badgeClass: "bg-rose-500/15 text-rose-300 border border-rose-500/30",
    accentDotClass: "bg-rose-400"
  }),
  os: Object.freeze({
    key: "os",
    label: "Life OS",
    shortLabel: "Hệ thống",
    icon: "layers",
    iconWrapClass: "bg-sky-500/20 text-sky-300 border border-sky-500/30",
    badgeClass: "bg-sky-500/15 text-sky-300 border border-sky-500/30",
    accentDotClass: "bg-sky-400"
  })
});
var DEFAULT_NOTIFY_SETTINGS = Object.freeze({
  web_push_enabled: false,
  telegram_enabled: false,
  telegram_chat_id: "",
  quiet_start: "22:30",
  quiet_end: "07:00",
  app_preferences: Object.freeze({
    finflow: true,
    calendar: true,
    study: true,
    reviews: true
  })
});
function sanitizeDedupeSegment(value, fallback = "") {
  if (value === null || value === void 0) return fallback;
  const normalized = String(value).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || fallback;
}
function formatLocalDateYYYYMMDD(dateInput = /* @__PURE__ */ new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    const now = /* @__PURE__ */ new Date();
    const y2 = now.getFullYear();
    const m2 = String(now.getMonth() + 1).padStart(2, "0");
    const day2 = String(now.getDate()).padStart(2, "0");
    return `${y2}-${m2}-${day2}`;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function parseTimeToMinutes2(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}
function buildDedupeKey(appId, type, sourceId = "", dateStr = "") {
  const safeApp = sanitizeDedupeSegment(appId, "os");
  const safeType = sanitizeDedupeSegment(type, "notify");
  const safeSource = sanitizeDedupeSegment(sourceId, "");
  const safeDate = typeof dateStr === "string" && dateStr.trim() ? sanitizeDedupeSegment(dateStr, formatLocalDateYYYYMMDD()) : formatLocalDateYYYYMMDD();
  return [safeApp, safeType, safeSource, safeDate].filter(Boolean).join("_");
}
function isQuietHours(nowDate, quietStart, quietEnd) {
  const startMins = parseTimeToMinutes2(quietStart);
  const endMins = parseTimeToMinutes2(quietEnd);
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
  return nowMins >= startMins || nowMins < endMins;
}
function normalizeTimeHHMM(value, fallback = "22:30") {
  const mins = parseTimeToMinutes2(value);
  if (mins === null) return fallback;
  const h = String(Math.floor(mins / 60)).padStart(2, "0");
  const m = String(mins % 60).padStart(2, "0");
  return `${h}:${m}`;
}
function normalizeNotifySettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const rawPrefs = source.app_preferences && typeof source.app_preferences === "object" ? source.app_preferences : {};
  return {
    web_push_enabled: Boolean(source.web_push_enabled),
    telegram_enabled: Boolean(source.telegram_enabled),
    telegram_chat_id: typeof source.telegram_chat_id === "string" ? source.telegram_chat_id.trim() : "",
    quiet_start: normalizeTimeHHMM(source.quiet_start, DEFAULT_NOTIFY_SETTINGS.quiet_start),
    quiet_end: normalizeTimeHHMM(source.quiet_end, DEFAULT_NOTIFY_SETTINGS.quiet_end),
    app_preferences: {
      finflow: rawPrefs.finflow !== void 0 ? Boolean(rawPrefs.finflow) : true,
      calendar: rawPrefs.calendar !== void 0 ? Boolean(rawPrefs.calendar) : true,
      study: rawPrefs.study !== void 0 ? Boolean(rawPrefs.study) : true,
      reviews: rawPrefs.reviews !== void 0 ? Boolean(rawPrefs.reviews) : true
    }
  };
}
var CALENDAR_NOTIFY_TYPES = Object.freeze({
  MAINT_LOW_HP: "maint_low_hp",
  EVENT_UPCOMING: "event_upcoming",
  DAILY_PULSE_REMINDER: "daily_pulse_reminder"
});
function evaluateCalendarNotificationCandidates({
  events = [],
  maintenanceItems = [],
  todayPulse = null,
  nowDate = /* @__PURE__ */ new Date()
} = {}) {
  const now = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date(nowDate ?? Date.now());
  const todayStr = formatLocalDateISO(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const scheduledAtIso = now.toISOString();
  const candidates = [];
  for (const item of Array.isArray(maintenanceItems) ? maintenanceItems : []) {
    if (!item || item.isArchived || !item.id) continue;
    const health = computeMaintenanceHealth(item, now);
    if (health.isLowHpNotify) {
      candidates.push({
        app_id: "calendar",
        type: CALENDAR_NOTIFY_TYPES.MAINT_LOW_HP,
        dedupe_key: buildDedupeKey("calendar", CALENDAR_NOTIFY_TYPES.MAINT_LOW_HP, item.id, todayStr),
        title: `Bảo trì sắp cạn: ${item.title}`,
        body: `${health.statusText.replace("Cạn • ", "")}. Làm xong nhớ bấm "Đã làm" để tính lại chu kỳ.`,
        action_payload: {
          app: "calendar",
          app_id: "calendar",
          view: "maintenance",
          focusId: item.id
        },
        scheduled_at: scheduledAtIso
      });
    }
  }
  const todayEvents = getEventsForDate(events, todayStr);
  for (const ev of todayEvents) {
    if (!ev || ev.isCompleted) continue;
    const startHHMM = formatTimeHHMM(ev.startTime, "");
    const startMins = parseTimeToMinutes(startHHMM);
    if (startMins === null) continue;
    const diffMins = startMins - nowMins;
    if (diffMins > 0 && diffMins <= 30) {
      const sourceId = ev.sourceTemplateId || ev.id;
      const costHint = Number(ev.estimatedCost) > 0 ? ` • Dự chi ${formatVnd(ev.estimatedCost)}` : "";
      candidates.push({
        app_id: "calendar",
        type: CALENDAR_NOTIFY_TYPES.EVENT_UPCOMING,
        dedupe_key: buildDedupeKey(
          "calendar",
          CALENDAR_NOTIFY_TYPES.EVENT_UPCOMING,
          `${sourceId}_${startHHMM.replace(":", "")}`,
          todayStr
        ),
        title: `Sắp diễn ra (${startHHMM}): ${ev.title}`,
        body: `Còn ${diffMins} phút nữa bắt đầu${costHint}.`,
        action_payload: {
          app: "calendar",
          app_id: "calendar",
          view: "timeline",
          date: todayStr,
          focusId: ev.id
        },
        scheduled_at: scheduledAtIso
      });
    }
  }
  const hasTodayPulse = Boolean(todayPulse && todayPulse.pulseLevel);
  if (nowMins >= 20 * 60 + 30 && !hasTodayPulse) {
    const [, mm, dd] = todayStr.split("-");
    candidates.push({
      app_id: "calendar",
      type: CALENDAR_NOTIFY_TYPES.DAILY_PULSE_REMINDER,
      dedupe_key: buildDedupeKey("calendar", CALENDAR_NOTIFY_TYPES.DAILY_PULSE_REMINDER, "today", todayStr),
      title: "Hôm nay bạn thấy sao?",
      body: `Chạm 1 lần để lưu nhịp năng lượng ngày ${dd}/${mm} và giữ chuỗi kỷ luật.`,
      action_payload: {
        app: "calendar",
        app_id: "calendar",
        view: "pulse",
        date: todayStr
      },
      scheduled_at: scheduledAtIso
    });
  }
  return candidates;
}
var STUDY_NOTIFY_TYPES = Object.freeze({
  SRS_DUE: "srs_due",
  STREAK_AT_RISK: "streak_at_risk"
});
function evaluateStudyNotificationCandidates({
  flashcards = [],
  dailyLogs = [],
  nowDate = /* @__PURE__ */ new Date()
} = {}) {
  const now = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date(nowDate ?? Date.now());
  const todayStr = formatLocalDateISO2(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const scheduledAtIso = now.toISOString();
  const candidates = [];
  const activeFlashcards = (Array.isArray(flashcards) ? flashcards : []).filter(
    (card) => card && !card.isArchived
  );
  const { dueNow, newCount } = forecastDueCards(activeFlashcards, now);
  if (dueNow > 0 || newCount > 0) {
    const minutes = Math.max(1, Math.round(dueNow * 15 / 60));
    candidates.push({
      app_id: "study",
      type: STUDY_NOTIFY_TYPES.SRS_DUE,
      dedupe_key: buildDedupeKey("study", STUDY_NOTIFY_TYPES.SRS_DUE, "daily", todayStr),
      title: dueNow > 0 ? `${dueNow} thẻ sắp quên` : `${newCount} thẻ mới chờ bạn`,
      body: dueNow > 0 ? `Ôn đúng lúc này nhớ lâu nhất, khoảng ${minutes} phút.` : "Học thử vài thẻ, khoảng 2 phút.",
      action_payload: {
        app: "study",
        app_id: "study",
        view: "feed",
        mode: "srs_due"
      },
      scheduled_at: scheduledAtIso
    });
  }
  const stats = computeStudyProgressStats(dailyLogs, now);
  if (nowMins >= 20 * 60 && !stats.studiedToday && (stats.currentStreak > 0 || activeFlashcards.length > 0)) {
    const title = stats.currentStreak > 0 ? `Giữ chuỗi ${stats.currentStreak} ngày học hôm nay 🔥` : "Chưa lướt học hôm nay (+20 XP)";
    candidates.push({
      app_id: "study",
      type: STUDY_NOTIFY_TYPES.STREAK_AT_RISK,
      dedupe_key: buildDedupeKey("study", STUDY_NOTIFY_TYPES.STREAK_AT_RISK, "daily", todayStr),
      title,
      body: "Chỉ cần ôn 1 thẻ Flashcard hoặc quẹt 1 trang sách trước khi hết ngày.",
      action_payload: {
        app: "study",
        app_id: "study",
        view: "feed",
        mode: "keep_streak"
      },
      scheduled_at: scheduledAtIso
    });
  }
  return candidates;
}

// js/config/supabase.config.js
var SUPABASE_URL = "https://qscrkpjprkkvcuvkrvyk.supabase.co";
var SUPABASE_ANON_KEY = "sb_publishable_98r6ENgNLE46OlLhP5taZg_r964qpr_";
function isSupabaseConfigured() {
  return Boolean(
    typeof SUPABASE_URL === "string" && SUPABASE_URL.trim().length > 0 && typeof SUPABASE_ANON_KEY === "string" && SUPABASE_ANON_KEY.trim().length > 0
  );
}
var supabase = typeof window !== "undefined" && window.supabase && typeof window.supabase.createClient === "function" && isSupabaseConfigured() ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// js/rules/format.rules.js
var FORMAT_DEFAULTS = Object.freeze({
  LOCALE: "vi-VN",
  CURRENCY: "VND",
  CURRENCY_SYMBOL: "₫",
  MAX_SAFE_AMOUNT: 999999999999999
});
var VIETNAMESE_WEEKDAYS = Object.freeze([
  "Chủ Nhật",
  "Thứ Hai",
  "Thứ Ba",
  "Thứ Tư",
  "Thứ Năm",
  "Thứ Sáu",
  "Thứ Bảy"
]);

// js/rules/finance.rules.js
var TRANSACTION_TYPES = Object.freeze({
  INCOME: "income",
  EXPENSE: "expense"
});
var BUDGET_STATUS = Object.freeze({
  SAFE: "safe",
  WARNING: "warning",
  EXCEEDED: "exceeded",
  UNSET: "unset"
});
var DEFAULT_BUDGET_THRESHOLDS = Object.freeze({
  WARNING_PERCENT: 80,
  EXCEEDED_PERCENT: 100
});
var BUDGET_THRESHOLDS = Object.freeze({
  WARNING_PERCENT: 70,
  DANGER_PERCENT: 90,
  EXCEEDED_PERCENT: 100
});
var DEFAULT_WALLETS = Object.freeze([
  Object.freeze({ id: "cash", name: "Tiền mặt", icon: "banknote", color: "#10b981" }),
  Object.freeze({ id: "bank", name: "Ngân hàng", icon: "landmark", color: "#3b82f6" }),
  Object.freeze({ id: "ewallet", name: "Ví điện tử", icon: "smartphone", color: "#8b5cf6" }),
  Object.freeze({ id: "credit", name: "Thẻ tín dụng", icon: "credit-card", color: "#f59e0b" })
]);
var DEFAULT_CATEGORIES = Object.freeze([
  Object.freeze({ id: "salary", name: "Lương", type: TRANSACTION_TYPES.INCOME, icon: "wallet", color: "#10b981", chartHex: "#10b981" }),
  Object.freeze({ id: "bonus", name: "Thưởng", type: TRANSACTION_TYPES.INCOME, icon: "gift", color: "#059669", chartHex: "#059669" }),
  Object.freeze({ id: "investment", name: "Đầu tư", type: TRANSACTION_TYPES.INCOME, icon: "trending-up", color: "#0d9488", chartHex: "#0d9488" }),
  Object.freeze({ id: "side_income", name: "Thu nhập phụ", type: TRANSACTION_TYPES.INCOME, icon: "briefcase", color: "#14b8a6", chartHex: "#14b8a6" }),
  Object.freeze({ id: "other_income", name: "Thu khác", type: TRANSACTION_TYPES.INCOME, icon: "plus-circle", color: "#34d399", chartHex: "#34d399" }),
  Object.freeze({ id: "food", name: "Ăn uống", type: TRANSACTION_TYPES.EXPENSE, icon: "utensils", color: "#f97316", chartHex: "#f97316" }),
  Object.freeze({ id: "transport", name: "Di chuyển", type: TRANSACTION_TYPES.EXPENSE, icon: "car", color: "#3b82f6", chartHex: "#3b82f6" }),
  Object.freeze({ id: "housing", name: "Nhà ở & Hóa đơn", type: TRANSACTION_TYPES.EXPENSE, icon: "home", color: "#6366f1", chartHex: "#6366f1" }),
  Object.freeze({ id: "shopping", name: "Mua sắm", type: TRANSACTION_TYPES.EXPENSE, icon: "shopping-bag", color: "#ec4899", chartHex: "#ec4899" }),
  Object.freeze({ id: "health", name: "Sức khỏe", type: TRANSACTION_TYPES.EXPENSE, icon: "heart-pulse", color: "#ef4444", chartHex: "#ef4444" }),
  Object.freeze({ id: "entertainment", name: "Giải trí", type: TRANSACTION_TYPES.EXPENSE, icon: "film", color: "#8b5cf6", chartHex: "#8b5cf6" }),
  Object.freeze({ id: "education", name: "Giáo dục", type: TRANSACTION_TYPES.EXPENSE, icon: "book-open", color: "#0ea5e9", chartHex: "#0ea5e9" }),
  Object.freeze({ id: "savings", name: "Tiết kiệm", type: TRANSACTION_TYPES.EXPENSE, icon: "piggy-bank", color: "#14b8a6", chartHex: "#14b8a6" }),
  Object.freeze({ id: "other_expense", name: "Chi khác", type: TRANSACTION_TYPES.EXPENSE, icon: "more-horizontal", color: "#64748b", chartHex: "#64748b" })
]);

// js/rules/purpose.rules.js
var PURPOSE_STATUSES = Object.freeze({
  ACTIVE: "active",
  COMPLETED: "completed",
  ARCHIVED: "archived"
});
var DEFAULT_PURPOSES = Object.freeze([
  Object.freeze({
    id: "purpose_weight_loss",
    name: "Chiến dịch Giảm cân",
    icon: "flame",
    color: "#10b981",
    budgetLimit: 5e6,
    status: PURPOSE_STATUSES.ACTIVE,
    createdAt: "2026-12-01T00:00:00.000Z",
    subCategories: Object.freeze([
      Object.freeze({ id: "sub_wl_food", name: "Nguyên liệu thực phẩm sạch", icon: "salad", color: "#10b981" }),
      Object.freeze({ id: "sub_wl_supplement", name: "Thực phẩm bổ sung", icon: "pill", color: "#0ea5e9" }),
      Object.freeze({ id: "sub_wl_gear", name: "Dụng cụ tập", icon: "dumbbell", color: "#f59e0b" }),
      Object.freeze({ id: "sub_wl_gym", name: "Phòng tập / PT", icon: "activity", color: "#8b5cf6" })
    ])
  }),
  Object.freeze({
    id: "purpose_courses_skills",
    name: "Khóa học & Kỹ năng",
    icon: "graduation-cap",
    color: "#4f46e5",
    budgetLimit: 8e6,
    status: PURPOSE_STATUSES.ACTIVE,
    createdAt: "2026-12-01T00:00:00.000Z",
    subCategories: Object.freeze([
      Object.freeze({ id: "sub_cs_tuition", name: "Học phí", icon: "book-open", color: "#4f46e5" }),
      Object.freeze({ id: "sub_cs_books", name: "Tài liệu / Sách", icon: "library", color: "#0ea5e9" }),
      Object.freeze({ id: "sub_cs_tools", name: "Phần mềm / Tools", icon: "laptop", color: "#ec4899" }),
      Object.freeze({ id: "sub_cs_exam", name: "Lệ phí chứng chỉ", icon: "award", color: "#f59e0b" })
    ])
  })
]);

// js/rules/psychology.rules.js
var PSYCHOLOGY_DEFAULTS = Object.freeze({
  DEFAULT_HOURLY_WAGE: 1e5,
  MONTHLY_WORK_HOURS: 176,
  WARN_LABOR_HOURS_THRESHOLD: 2,
  COOLING_DURATION_HOURS: 48,
  COOLING_DURATION_MS: 48 * 60 * 60 * 1e3
});
var COOLING_STATUSES = Object.freeze({
  FROZEN: "frozen",
  CANCELLED_SAVED: "cancelled_saved",
  PURCHASED: "purchased"
});

// js/rules/review.rules.js
var REVIEW_DOMAINS = Object.freeze({
  FOOD: "food",
  PRODUCT: "product",
  PLACE: "place"
});
var REVIEW_VERDICTS = Object.freeze({
  REPEAT: "repeat",
  NEUTRAL: "neutral",
  AVOID: "avoid"
});
var REVIEW_DOMAIN_LABELS = Object.freeze({
  food: "Món ăn",
  product: "Sản phẩm",
  place: "Địa điểm"
});
var REVIEW_VERDICT_LABELS = Object.freeze({
  repeat: "Chân ái",
  neutral: "Tạm ổn",
  avoid: "Né gấp"
});
var VALID_DOMAIN_SET = new Set(Object.values(REVIEW_DOMAINS));
var VALID_VERDICT_SET = new Set(Object.values(REVIEW_VERDICTS));

// js/services/storage.service.js
var TABLES = Object.freeze({
  USER_PROFILES: "user_profiles",
  WALLETS: "wallets",
  CATEGORIES: "categories",
  BUDGETS: "budgets",
  SAVING_GOALS: "saving_goals",
  PURPOSES: "purposes",
  PURPOSE_SUB_CATEGORIES: "purpose_sub_categories",
  TRANSACTIONS: "transactions",
  TRANSACTION_ITEMS: "transaction_items",
  COOLING_VAULT: "cooling_vault",
  PERSONAL_REVIEWS: "personal_reviews"
});
var STORAGE_KEYS = Object.freeze({
  AUTH_META: "finflow_v1_auth_meta",
  SESSION: "finflow_v1_session",
  VAULT: "finflow_v1_vault",
  PREFERENCES: "finflow_v1_preferences",
  MIGRATED_AT: "finflow_v1_supabase_migrated_at"
});
var SESSION_IDLE_MS = 15 * 60 * 1e3;

// js/services/notify.service.js
var NOTIFY_TABLES = Object.freeze({
  NOTIFICATIONS: "os_notifications",
  PUSH_SUBSCRIPTIONS: "os_push_subscriptions",
  NOTIFY_SETTINGS: "os_notify_settings"
});
var APP_ID_SET = new Set(NOTIFY_APP_IDS);

// js/services/calendar.service.js
var CALENDAR_TABLES = Object.freeze({
  EVENTS: "calendar_events",
  MAINTENANCE_ITEMS: "calendar_maintenance_items",
  MAINTENANCE_LOGS: "calendar_maintenance_logs",
  DAILY_PULSES: "calendar_daily_pulses"
});
var HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}
function mapCalendarEventFromDb(row) {
  if (!row || typeof row !== "object") return null;
  const catKey = CALENDAR_EVENT_CATEGORIES[row.category] ? row.category : "personal";
  const recKey = RECURRENCE_RULES[row.recurrence_rule] ? row.recurrence_rule : "none";
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title ?? "",
    note: row.note ?? "",
    eventDate: typeof row.event_date === "string" ? row.event_date.slice(0, 10) : "",
    startTime: formatTimeHHMM(row.start_time, "09:00"),
    endTime: row.end_time ? formatTimeHHMM(row.end_time, "") : "",
    category: catKey,
    color: HEX_COLOR_REGEX.test(row.color || "") ? row.color : CALENDAR_EVENT_CATEGORIES[catKey].color,
    estimatedCost: Math.max(0, toFiniteNumber(row.estimated_cost, 0)),
    isCompleted: Boolean(row.is_completed),
    completedAt: row.completed_at ?? null,
    recurrenceRule: recKey,
    recurrenceEndDate: row.recurrence_end_date ? String(row.recurrence_end_date).slice(0, 10) : null,
    parentEventId: row.parent_event_id ?? null,
    isSyncedFinflow: Boolean(row.is_synced_finflow),
    syncedTransactionId: row.synced_transaction_id ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}
function mapMaintenanceItemFromDb(row) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title ?? "",
    cycleDays: Math.max(1, Math.trunc(toFiniteNumber(row.cycle_days, 30))),
    lastDoneAt: row.last_done_at ?? row.created_at ?? (/* @__PURE__ */ new Date()).toISOString(),
    estimatedCost: Math.max(0, toFiniteNumber(row.estimated_cost, 0)),
    defaultCategoryCode: row.default_category_code || "other_expense",
    note: row.note ?? "",
    isArchived: Boolean(row.is_archived),
    sortOrder: Math.trunc(toFiniteNumber(row.sort_order, 0)),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}
function mapDailyPulseFromDb(row) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id,
    userId: row.user_id,
    pulseDate: typeof row.pulse_date === "string" ? row.pulse_date.slice(0, 10) : "",
    pulseLevel: DAILY_PULSE_LEVELS[row.pulse_level] ? row.pulse_level : null,
    completedEventsCount: Math.max(0, Math.trunc(toFiniteNumber(row.completed_events_count, 0))),
    totalEventsCount: Math.max(0, Math.trunc(toFiniteNumber(row.total_events_count, 0))),
    maintenanceRechargesCount: Math.max(
      0,
      Math.trunc(toFiniteNumber(row.maintenance_recharges_count, 0))
    ),
    xpEarned: Math.max(0, Math.trunc(toFiniteNumber(row.xp_earned, 0))),
    heatmapLevel: Math.max(0, Math.min(3, Math.trunc(toFiniteNumber(row.heatmap_level, 0)))),
    note: row.note ?? "",
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}

// js/rules/study.engine.js
var STUDY_MODES = Object.freeze({
  FLIP: "flip",
  REVERSE: "reverse",
  CHOICE: "choice",
  CLOZE: "cloze",
  BUILD: "build",
  SPEED: "speed",
  QUIZ: "quiz",
  VERDICT: "verdict",
  PICK: "pick",
  GAP: "gap",
  PAIRS: "pairs"
});
var MODE_XP = Object.freeze({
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
  speed: 16
});
var FILLER_WORDS = new Set(
  "và là của những các một để thì mà có không được cho với trong này đó bạn tôi khi như từ ra vào the a an to of is are and in on it you".split(" ")
);

// js/services/study.service.js
var STUDY_TABLES = Object.freeze({
  FLASHCARDS: "study_flashcards",
  BOOKS: "study_books",
  BOOK_HIGHLIGHTS: "study_book_highlights",
  DAILY_LOGS: "study_daily_logs"
});
function toFiniteNumber2(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}
function mapFlashcardFromDb(row) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id,
    userId: row.user_id,
    front: row.front ?? "",
    back: row.back ?? "",
    phonetic: row.phonetic ?? "",
    example: row.example ?? "",
    deck: row.deck || "Giao tiếp",
    tags: Array.isArray(row.tags) ? row.tags : [],
    box: Math.max(1, Math.min(5, Math.trunc(toFiniteNumber2(row.box, 1)))),
    intervalDays: Math.max(0, Math.trunc(toFiniteNumber2(row.interval_days, 0))),
    easeFactor: Math.max(1.3, Math.min(3.5, toFiniteNumber2(row.ease_factor, 2.5))),
    nextReviewAt: row.next_review_at ?? row.created_at ?? (/* @__PURE__ */ new Date()).toISOString(),
    lastReviewedAt: row.last_reviewed_at ?? null,
    reviewCount: Math.max(0, Math.trunc(toFiniteNumber2(row.review_count, 0))),
    lapseCount: Math.max(0, Math.trunc(toFiniteNumber2(row.lapse_count, 0))),
    isArchived: Boolean(row.is_archived),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}
function mapDailyLogFromDb(row) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id,
    userId: row.user_id,
    studyDate: typeof row.study_date === "string" ? row.study_date.slice(0, 10) : "",
    cardsReviewed: Math.max(0, Math.trunc(toFiniteNumber2(row.cards_reviewed, 0))),
    booksHighlighted: Math.max(0, Math.trunc(toFiniteNumber2(row.books_highlighted, 0))),
    reflexPassed: Math.max(0, Math.trunc(toFiniteNumber2(row.reflex_passed, 0))),
    xpEarned: Math.max(0, Math.trunc(toFiniteNumber2(row.xp_earned, 0))),
    bestCombo: Math.max(0, Math.trunc(toFiniteNumber2(row.best_combo, 0))),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}

// supabase/src/web-push.js
var encoder = new TextEncoder();
function fromBase64Url(value) {
  const base64 = String(value).replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
}
function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}
async function encryptPayload(text, p256dh, auth, fixed = {}) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const receiverPublic = fromBase64Url(p256dh);
  const senderKeys = fixed.keys || await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", senderKeys.publicKey));
  const receiverKey = await crypto.subtle.importKey("raw", receiverPublic, curve, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: receiverKey }, senderKeys.privateKey, 256)
  );
  const ikm = await hkdf(
    fromBase64Url(auth),
    shared,
    concat(encoder.encode("WebPush: info\0"), receiverPublic, senderPublic),
    32
  );
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      aesKey,
      concat(encoder.encode(text), new Uint8Array([2]))
    )
  );
  const recordSize = new Uint8Array([0, 0, 16, 0]);
  return concat(salt, recordSize, new Uint8Array([senderPublic.length]), senderPublic, cipher);
}
async function buildVapidHeader(endpoint, vapid) {
  const publicBytes = fromBase64Url(vapid.publicKey);
  const key = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(publicBytes.slice(1, 33)),
      y: toBase64Url(publicBytes.slice(33, 65)),
      d: vapid.privateKey
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const encode = (value) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1e3) + 12 * 3600,
    sub: vapid.subject
  })}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(unsigned)
  );
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${vapid.publicKey}`;
}
async function sendWebPush(subscription, payload, vapid) {
  if (!String(subscription.endpoint).startsWith("https://")) return "gone";
  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: await buildVapidHeader(subscription.endpoint, vapid),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "1800",
      Urgency: "high"
    },
    body: await encryptPayload(JSON.stringify(payload), subscription.p256dh, subscription.auth),
    signal: AbortSignal.timeout(1e4)
  });
  if (res.ok) return "sent";
  if (res.status === 404 || res.status === 410) return "gone";
  console.error(`Máy chủ đẩy trả về ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return "failed";
}

// supabase/src/send-reminders.js
var SEND_WINDOW_MS = 30 * 60 * 1e3;
var env = (name) => globalThis.Deno.env.get(name) || "";
function getServiceKey() {
  if (env("SUPABASE_SERVICE_ROLE_KEY")) return env("SUPABASE_SERVICE_ROLE_KEY");
  try {
    return JSON.parse(env("SUPABASE_SECRET_KEYS")).default || "";
  } catch {
    return "";
  }
}
async function rest(path, { method = "GET", query = {}, body, prefer } = {}) {
  const key = getServiceKey();
  const url = new URL(`${env("SUPABASE_URL")}/rest/v1/${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const res = await fetch(url, {
    method,
    headers: {
      apikey: key,
      ...key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {},
      ...body ? { "Content-Type": "application/json" } : {},
      ...prefer ? { Prefer: prefer } : {}
    },
    body: body ? JSON.stringify(body) : void 0,
    signal: AbortSignal.timeout(1e4)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : [];
}
function toWallClock(input, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric"
    }).formatToParts(new Date(input)).map((p) => [p.type, Number(p.value)])
  );
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}
async function collectCandidates(userId, settings, wallNow, timeZone) {
  const mine = { user_id: `eq.${userId}`, select: "*" };
  const wallIso = (value) => toWallClock(value, timeZone).toISOString();
  const jobs = [];
  if (settings.app_preferences.calendar) {
    jobs.push(async () => {
      const today = formatLocalDateISO(wallNow);
      const [events, items, pulses] = await Promise.all([
        rest("calendar_events", {
          query: { ...mine, or: `(event_date.eq.${today},recurrence_rule.neq.none)` }
        }),
        rest("calendar_maintenance_items", { query: { ...mine, is_archived: "is.false" } }),
        rest("calendar_daily_pulses", { query: { ...mine, pulse_date: `eq.${today}` } })
      ]);
      return evaluateCalendarNotificationCandidates({
        events: events.map(mapCalendarEventFromDb),
        maintenanceItems: items.map(mapMaintenanceItemFromDb).map((item) => ({ ...item, lastDoneAt: wallIso(item.lastDoneAt) })),
        todayPulse: pulses.map(mapDailyPulseFromDb)[0] || null,
        nowDate: wallNow
      });
    });
  }
  if (settings.app_preferences.study) {
    jobs.push(async () => {
      const [cards, logs] = await Promise.all([
        rest("study_flashcards", { query: { ...mine, is_archived: "is.false" } }),
        rest("study_daily_logs", { query: { ...mine, order: "study_date.desc", limit: "180" } })
      ]);
      return evaluateStudyNotificationCandidates({
        flashcards: cards.map(mapFlashcardFromDb).map((card) => ({ ...card, nextReviewAt: wallIso(card.nextReviewAt) })),
        dailyLogs: logs.map(mapDailyLogFromDb),
        nowDate: wallNow
      });
    });
  }
  const results = await Promise.allSettled(jobs.map((job) => job()));
  results.filter((r) => r.status === "rejected").forEach((r) => console.error("Không đọc được dữ liệu:", r.reason?.message));
  return results.flatMap((r) => r.status === "fulfilled" ? r.value : []);
}
async function deliver(row, subscriptions, vapid) {
  const setSent = (isSent, extra = {}) => rest("os_notifications", {
    method: "PATCH",
    query: { id: `eq.${row.id}`, ...extra },
    body: { channels_sent: { ...row.channels_sent, web_push: isSent } },
    prefer: "return=representation"
  });
  const claimed = await setSent(true, { "channels_sent->>web_push": "eq.false" });
  if (claimed.length === 0) return 0;
  const payload = {
    title: row.title,
    body: row.body,
    tag: row.dedupe_key,
    action_payload: row.action_payload || {}
  };
  const targets = subscriptions.filter((s) => s.endpoint !== row.channels_sent?.shown_on);
  const outcomes = await Promise.all(
    targets.map(async (sub) => {
      const outcome = await sendWebPush(sub, payload, vapid).catch((err) => {
        console.error("Không gửi được:", err?.message);
        return "failed";
      });
      if (outcome === "gone") {
        await rest("os_push_subscriptions", { method: "DELETE", query: { id: `eq.${sub.id}` } });
      }
      return outcome;
    })
  );
  const sent = outcomes.filter((o) => o === "sent").length;
  if (sent === 0 && outcomes.includes("failed")) await setSent(false);
  return sent;
}
async function remindUser(userId, subscriptions, vapid, timeZone) {
  const now = /* @__PURE__ */ new Date();
  const wallNow = toWallClock(now, timeZone);
  const [rawSettings] = await rest("os_notify_settings", {
    query: { user_id: `eq.${userId}`, select: "*" }
  });
  const settings = normalizeNotifySettings(rawSettings);
  if (isQuietHours(wallNow, settings.quiet_start, settings.quiet_end)) return 0;
  const candidates = await collectCandidates(userId, settings, wallNow, timeZone);
  if (candidates.length > 0) {
    await rest("os_notifications", {
      method: "POST",
      query: { on_conflict: "user_id,dedupe_key" },
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: candidates.map((c) => ({ ...c, user_id: userId, scheduled_at: now.toISOString() }))
    });
  }
  const rows = await rest("os_notifications", {
    query: {
      user_id: `eq.${userId}`,
      is_read: "is.false",
      "channels_sent->>web_push": "eq.false",
      scheduled_at: `gte.${new Date(now.getTime() - SEND_WINDOW_MS).toISOString()}`,
      select: "*"
    }
  });
  let sent = 0;
  for (const row of rows) sent += await deliver(row, subscriptions, vapid);
  return sent;
}
var json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
async function handleRequest(req) {
  if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) {
    return json(401, { error: "Sai hoặc thiếu CRON_SECRET." });
  }
  const vapid = {
    publicKey: env("VAPID_PUBLIC_KEY"),
    privateKey: env("VAPID_PRIVATE_KEY"),
    subject: env("VAPID_SUBJECT")
  };
  const missing = Object.keys(vapid).filter((name) => !vapid[name]);
  if (missing.length > 0) return json(500, { error: `Thiếu cấu hình VAPID: ${missing.join(", ")}` });
  try {
    const timeZone = env("APP_TIMEZONE") || "Asia/Ho_Chi_Minh";
    const byUser = /* @__PURE__ */ new Map();
    for (const sub of await rest("os_push_subscriptions", { query: { select: "*" } })) {
      byUser.set(sub.user_id, [...byUser.get(sub.user_id) || [], sub]);
    }
    let sent = 0;
    let failedUsers = 0;
    for (const [userId, subscriptions] of byUser) {
      try {
        sent += await remindUser(userId, subscriptions, vapid, timeZone);
      } catch (err) {
        failedUsers += 1;
        console.error("Lỗi khi nhắc việc:", err?.message);
      }
    }
    return json(failedUsers > 0 ? 500 : 200, { users: byUser.size, sent, failedUsers });
  } catch (err) {
    console.error(err?.message);
    return json(500, { error: "Không đọc được danh sách thiết bị." });
  }
}
globalThis.Deno.serve(handleRequest);
export {
  handleRequest,
  toWallClock
};
