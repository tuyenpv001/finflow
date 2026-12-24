/**
 * Học tập — sảnh, màn chơi, Chớp nhoáng 60 giây, Kho Báu và thêm nhanh. Không âm thanh.
 * Hỏi thẻ nào, hỏi kiểu gì, khi nào hỏi lại: `js/rules/study.engine.js`.
 * Cấp độ, việc hôm nay, rương, hạng: `js/rules/study.game.js`.
 * File này chỉ dựng trang, nhận thao tác và lưu kết quả ở phía sau để không bắt người học chờ.
 */

import {
  SESSION_GOAL,
  STUDY_MODES,
  createBlitzSlide,
  createStudySession,
  estimateRetention,
  getComboMultiplier,
  getSessionProgress,
  gradeAnswer,
  listBlitzCards,
  nextStudySlide,
  recordStudyAnswer,
  settleBook,
  shuffleBlitzDeck,
  summarizeSession,
} from '../rules/study.engine.js';
import {
  countEarnedChests,
  getDailyGoals,
  getLevel,
  getSelfRace,
  listDecks,
  listSkinOrder,
} from '../rules/study.game.js';
import { loadStudyPrefs, saveStudyPrefs } from '../services/study-prefs.service.js';
import {
  renderBuildSlide,
  renderChoiceSlide,
  renderMemoryDots,
  renderPairsSlide,
  renderRecallSlide,
  renderVerdictSlide,
} from './study-slides.ui.js';
import { renderChestOverlay, renderHome, renderResult } from './study-home.ui.js';
import { renderOsSwitcherButton } from '../core/os-shell.js';
import { setGlance } from '../core/os-glance.js';
import { escapeHtml, refreshIcons } from './components.ui.js';
import { bindSwipeCards, flySwipeCard, hapticTap } from './swipe.ui.js';
import {
  STUDY_BOOK_ALL,
  STUDY_JSON_IMPORT_TEMPLATE,
  buildMemoryLadder,
  buildStudyWeek,
  computeStudyProgressStats,
  extractUniqueBooks,
  filterVaultItems,
  forecastDueCards,
  formatLocalDateISO,
  formatNextReviewLabel,
  getStudyItemBookName,
  isCardDueForSrs,
  isReflexQuizCard,
  isSpeakingDrillCard,
  parseAndValidateStudyImportJson,
  parseReflexQuizCard,
  splitBookQuoteForHighlight,
} from '../rules/study.rules.js';
import {
  createBookHighlight,
  createFlashcard,
  deleteBookHighlight,
  deleteFlashcard,
  importStudyJsonBatch,
  loadStudyBundle,
  markBookHighlighted,
  recordFlashcardReview,
  seedStarterStudyData,
  syncStudyNotifications,
  updateBookHighlight,
  updateFlashcard,
} from '../services/study.service.js';

const CONFETTI_COLORS = ['#00F0FF', '#ff5c8a', '#ffd166', '#ffffff'];
/** Ghép sai tới lần này thì cho xem đáp án. */
const MAX_BUILD_MISTAKES = 3;
const PRAISES = ['Chuẩn!', 'Đúng rồi!', 'Chính xác!', 'Trúng phóc!', 'Nhớ tốt!'];
const MIN_BLITZ_CARDS = 4;
const BLITZ_SECONDS = 60;
const BLITZ_COUNTDOWN = 3;

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/**
 * Mount Sách & Flashcard V9 UI into `container`.
 * @param {HTMLElement} container
 * @param {{
 *   getState?: () => object | null,
 *   switchApp?: (appKey: string, payload?: object) => void,
 *   openOsSwitcher?: () => void,
 *   actionPayload?: Record<string, unknown> | null,
 *   deepLinkParams?: Record<string, unknown> | null,
 *   refreshUnreadCount?: () => Promise<number>,
 *   showToast?: (msg: string | object, type?: string) => void,
 *   confirmAction?: (title: string, msg: string, confirmLabel?: string) => Promise<boolean>
 * }} [ctx={}]
 * @returns {() => void} Cleanup callback invoked by OS Shell on unmount.
 */
export function mountStudyApp(container, ctx = {}) {
  if (!container) return () => {};

  const getState = typeof ctx.getState === 'function' ? ctx.getState : () => ({});
  const notifyToast = typeof ctx.showToast === 'function' ? ctx.showToast : () => {};
  const deepLink = ctx.deepLinkParams || ctx.actionPayload || null;

  let isMounted = true;
  const activeTimers = new Set();
  const activeFxNodes = new Set();

  let isLoading = true;
  let loadError = '';
  let schemaMissing = false;
  let isSeeding = false;

  let flashcards = [];
  let bookHighlights = [];
  let dailyLogs = [];
  let session = null; // Màn đang chơi, do study.engine.js điều phối
  let ownerId = getState()?.user?.id || null;
  let prefs = loadStudyPrefs(ownerId);

  // View & filter state
  let activeView = deepLink?.view === 'vault' ? 'vault' : 'feed';
  let screen = 'home'; // Trong tab chơi: 'home' | 'round' | 'blitz' | 'result'
  let selectedBook = STUDY_BOOK_ALL;
  let vaultFilter = 'all';
  let vaultSearchQuery = '';
  let activeFocusId =
    deepLink?.focusId !== null && deepLink?.focusId !== undefined && String(deepLink.focusId).trim()
      ? String(deepLink.focusId).trim()
      : null;

  // Smart Gap Filler state
  const isGapFiller = deepLink?.source === 'calendar_gap_filler';
  const suggestedCards = Math.max(1, Number(deepLink?.suggestedCards) || 5);
  const gapLabel = typeof deepLink?.gapLabel === 'string' ? deepLink.gapLabel : '';

  // Câu đang hỏi
  let slide = null;
  let answer = null; // { tone, headline, detail, xp, pickedIndex }
  let play = null; // Thao tác dở trên câu đang hỏi: { isFlipped, build, pairs, isTimedOut, thinkMs }
  let slideShownAt = 0;
  let slideTimerId = null;
  let nextStepTimerId = null;

  // Màn đang chơi
  let roundStart = null;
  let roundDeck = STUDY_BOOK_ALL;
  let carriedCombo = 0; // Mạch đúng liền nối từ màn trước sang màn sau
  let result = null;
  let blitz = null;
  let pendingSaves = 0;
  let saveChain = Promise.resolve();
  const inFlightIds = new Set();

  // Quick Add / Edit / Import Modal state
  let modalOpen = false;
  let modalTab = 'fc'; // 'fc' | 'bk' | 'import'
  let editingFcId = null;
  let editingBkId = null;
  let isSavingModal = false;
  let importJsonText = '';
  let importPreview = null;
  let isImportingJson = false;

  // Two-layer DOM shell: keep #study-modal outside #study-app-shell (outside scroll-snap & transform cards)
  container.innerHTML = `
    <div id="study-app-shell" style="--st:204 255 0" class="app-container flex flex-col h-[100dvh] w-full max-w-md mx-auto overflow-hidden relative bg-[#050505] text-[#FAFAFA] md:border-x md:border-zinc-900"></div>
    <div
      id="study-modal"
      class="fixed inset-0 z-50 bg-black/80 backdrop-blur-[2px] hidden items-end md:items-center justify-center p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-hidden="true"
      aria-label="Nạp kiến thức mới"
    >
      <div id="study-modal-dialog" class="animate-sheet w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-t-[6px] md:rounded-[6px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-4 space-y-4 max-h-[92dvh] overflow-y-auto shadow-2xl"></div>
    </div>
  `;
  const appShellEl = container.querySelector('#study-app-shell');
  const modalEl = container.querySelector('#study-modal');
  const modalDialogEl = container.querySelector('#study-modal-dialog');

  // ==========================================================================
  // Timers, Visual FX & Cleanup Helpers (ZERO AUDIO)
  // ==========================================================================

  function trackTimeout(fn, delayMs) {
    const id = window.setTimeout(() => {
      activeTimers.delete(id);
      if (isMounted) fn();
    }, delayMs);
    activeTimers.add(id);
    return id;
  }

  function appendFxNode(node, lifetimeMs) {
    if (!isMounted) return;
    // Nằm trong container để ăn theo bộ màu đang mặc.
    container.appendChild(node);
    activeFxNodes.add(node);
    trackTimeout(() => {
      activeFxNodes.delete(node);
      node.remove();
    }, lifetimeMs);
  }

  function spawnXpFloat(text, originEl) {
    if (prefersReducedMotion()) return;
    const rect = originEl?.getBoundingClientRect?.();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top - 10 : window.innerHeight / 2;

    const el = document.createElement('div');
    el.className =
      'xp-float px-2.5 py-1 rounded-[6px] bg-[rgb(var(--st))] text-black font-display text-[14px] font-extrabold shadow-xl whitespace-nowrap';
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    appendFxNode(el, 850);
  }

  function spawnConfetti(originEl, count = 16) {
    if (prefersReducedMotion()) return;
    const rect = originEl?.getBoundingClientRect?.();
    const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;

    for (let i = 0; i < count; i += 1) {
      const p = document.createElement('div');
      p.className = 'particle';
      const size = 6 + (i % 4) * 2;
      p.style.width = `${size}px`;
      p.style.height = `${size}px`;
      p.style.backgroundColor = i % 3 === 0 ? 'rgb(var(--st, 204 255 0))' : CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      p.style.left = `${cx}px`;
      p.style.top = `${cy}px`;

      const angle = (Math.PI * 2 * i) / count + (i % 3) * 0.12;
      const dist = 48 + (i % 5) * (count > 16 ? 42 : 18);
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist - 22;

      appendFxNode(p, 760);
      window.requestAnimationFrame(() => {
        p.style.transform = `translate(${dx}px, ${dy}px) rotate(${i * 42}deg)`;
        p.style.opacity = '0';
      });
    }
  }

  function getUserId() {
    return getState()?.user?.id || null;
  }

  function getProgressStats() {
    return computeStudyProgressStats(dailyLogs, new Date());
  }

  function updateHeaderStatsDom() {
    const stats = getProgressStats();
    const xpEl = container.querySelector('[data-study-xp-text]');
    if (xpEl) {
      xpEl.textContent = `${stats.totalXp} XP`;
    }
    const streakWrap = container.querySelector('[data-study-streak-badge]');
    if (streakWrap) {
      if (stats.currentStreak > 0) {
        streakWrap.classList.remove('hidden');
        streakWrap.textContent = `🔥 ${stats.currentStreak}`;
      } else {
        streakWrap.classList.add('hidden');
      }
    }
  }

  function mergeDailyLogIntoState(nextLog) {
    if (!nextLog?.studyDate) return;
    const idx = dailyLogs.findIndex((l) => l.studyDate === nextLog.studyDate);
    if (idx !== -1) {
      dailyLogs[idx] = nextLog;
    } else {
      dailyLogs.unshift(nextLog);
    }
  }

  function reconcileSelectedBook() {
    if (!selectedBook || selectedBook === STUDY_BOOK_ALL) {
      selectedBook = STUDY_BOOK_ALL;
      return;
    }
    const books = extractUniqueBooks([...bookHighlights, ...flashcards]);
    const match = books.find((b) => b.name.toLowerCase() === String(selectedBook).toLowerCase());
    if (match) {
      selectedBook = match.name;
    } else {
      selectedBook = STUDY_BOOK_ALL;
    }
  }

  // ==========================================================================
  // Vào màn, ra câu, kết màn
  // ==========================================================================

  function startRound({ focusId = null, deck = STUDY_BOOK_ALL } = {}) {
    roundDeck = deck;
    session = createStudySession({
      flashcards,
      bookHighlights,
      nowDate: new Date(),
      selectedBook: deck,
      focusId,
      goal: isGapFiller ? suggestedCards : deepLink?.mode === 'keep_streak' ? 4 : SESSION_GOAL,
      startCombo: carriedCombo,
    });
    roundStart = { totalXp: getProgressStats().totalXp };
    activeFocusId = null;
    slide = null;
    openRound();
  }

  function openRound() {
    activeView = 'feed';
    screen = 'round';
    if (slide) render();
    else nextStep();
  }

  function nextStep() {
    clearStepTimers();
    if (screen === 'blitz') {
      nextBlitzStep();
      return;
    }
    slide = nextStudySlide(session, { flashcards, bookHighlights, nowDate: new Date() });
    if (!slide) {
      finishRound();
      return;
    }
    resetPlay();
    if (container.querySelector('[data-study-stage]')) {
      drawSlide(true);
      updateStageBar();
    } else {
      render();
    }
  }

  function resetPlay() {
    answer = null;
    play = {
      isFlipped: false,
      isTimedOut: false,
      thinkMs: null,
      build: { placed: [], wrongTile: null, mistakes: 0 },
      pairs: { matched: new Set(), picked: null, wrong: null, mistakes: new Map() },
    };
  }

  function clearStepTimers() {
    window.clearTimeout(slideTimerId);
    window.clearTimeout(nextStepTimerId);
  }

  function nextStepAfter(ms) {
    window.clearTimeout(nextStepTimerId);
    nextStepTimerId = window.setTimeout(() => {
      if (isMounted) nextStep();
    }, ms);
  }

  function renderSlide() {
    if (slide.type === 'book') return renderBookSlide();
    const state = { answer, isTimedOut: play.isTimedOut };
    switch (slide.mode) {
      case STUDY_MODES.PAIRS:
        return renderPairsSlide(slide, { ...state, pairs: play.pairs });
      case STUDY_MODES.BUILD:
        return renderBuildSlide(slide, { ...state, build: play.build });
      case STUDY_MODES.VERDICT:
        return renderVerdictSlide(slide, { ...state, isBlitz: screen === 'blitz' });
      case STUDY_MODES.FLIP:
      case STUDY_MODES.REVERSE:
        return renderRecallSlide(slide, { ...state, isFlipped: play.isFlipped });
      default:
        return renderChoiceSlide(slide, state);
    }
  }

  function drawSlide(isEntering = false) {
    const stage = container.querySelector('[data-study-stage]');
    if (!stage) return;
    const hadFocus = stage.contains(document.activeElement);
    stage.innerHTML = `<div class="flex min-h-0 flex-1 flex-col ${isEntering ? 'stage-enter' : ''}">${renderSlide()}</div>`;
    refreshIcons(stage);
    if (hadFocus) stage.querySelector('[data-study-next], button:not([disabled])')?.focus({ preventScroll: true });
    if (isEntering) startSlideClock();
  }

  /** Đo thời gian trả lời và đếm giờ câu trả lời nhanh. */
  function startSlideClock() {
    slideShownAt = performance.now();
    window.clearTimeout(slideTimerId);
    if (!slide?.isTimed || answer || modalOpen) return;
    const textLength = slide.prompt.length + slide.options.reduce((sum, o) => sum + o.text.length, 0);
    const durationMs = Math.max(6000, Math.min(15000, 3500 + textLength * 45));
    const timerBar = container.querySelector('[data-study-timer-bar]');
    if (timerBar) {
      timerBar.style.setProperty('--study-timer', `${durationMs}ms`);
      timerBar.classList.add('is-running');
    }
    slideTimerId = window.setTimeout(() => {
      if (!isMounted || answer) return;
      play.isTimedOut = true;
      drawSlide();
    }, durationMs);
  }

  function updateStageBar() {
    const fill = container.querySelector('[data-study-progress] > div');
    if (!fill || !session) return;
    const percent = Math.round(getSessionProgress(session) * 100);
    fill.style.width = `${percent}%`;
    fill.parentElement.setAttribute('aria-valuenow', String(percent));

    const multiplier = getComboMultiplier(session.combo);
    container.querySelector('[data-heat]')?.setAttribute('data-heat', String(multiplier));
    const badge = container.querySelector('[data-study-multiplier]');
    const text = multiplier > 1 ? `x${multiplier}` : session.combo > 1 ? String(session.combo) : '';
    if (badge.textContent === text) return;
    badge.textContent = text;
    badge.setAttribute('aria-label', text ? `Đúng liền ${session.combo}, điểm nhân ${multiplier}` : '');
    badge.classList.remove('is-bump');
    void badge.offsetWidth;
    badge.classList.add('is-bump');
  }

  function finishRound() {
    const now = new Date();
    const summary = summarizeSession(session, flashcards, now);
    const forecast = forecastDueCards(flashcards, now);
    const before = getLevel(roundStart.totalXp);
    const stats = getProgressStats();
    carriedCombo = session.combo;
    session = null;
    slide = null;

    const facts = [];
    const [upgradedId] = summary.upgradedIds;
    const upgraded = flashcards.find((c) => c.id === upgradedId);
    if (summary.rescued > 0) facts.push({ icon: 'life-buoy', text: `Cứu ${summary.rescued} thẻ đúng lúc sắp quên` });
    if (upgraded) {
      const others = summary.upgradedIds.length - 1;
      facts.push({ icon: 'trending-up', text: `“${upgraded.front}” ${others > 0 ? `và ${others} thẻ nữa ` : ''}nhớ chắc hơn` });
    }
    if (summary.retentionAfter > summary.retentionBefore) {
      facts.push({ icon: 'brain', text: `Ngày mai còn nhớ ${summary.retentionAfter}% kho thẻ, trước màn này là ${summary.retentionBefore}%` });
    }
    if (carriedCombo >= 3) facts.push({ icon: 'flame', text: `Đang giữ mạch ${carriedCombo} câu, nối sang màn sau` });

    const isPerfect = summary.answered > 0 && summary.missedIds.length === 0;
    const waiting = flashcards.filter((c) => isCardDueForSrs(c, now) && c.reviewCount > 0);
    showResult({
      title: isPerfect ? 'Sạch bóng, không sai câu nào' : summary.answered > 0 && summary.firstTryCorrect === 0 ? 'Màn này khó thật' : 'Xong màn',
      big: stats.totalXp - roundStart.totalXp,
      bigLabel: 'XP kiếm được',
      levelBefore: before,
      facts,
      missed: pickCards(summary.missedIds),
      againLabel: 'Màn tiếp',
      teaser: waiting.length > 0 ? `“${waiting[0].front}” sắp bị quên` : forecast.newCount > 0 ? `${forecast.newCount} thẻ mới chưa mở` : 'Ôn sớm cho chắc',
      restNote:
        forecast.dueNow === 0 && forecast.newCount === 0
          ? 'Hết thẻ cần ôn rồi. Nghỉ tới mai rồi ôn lại sẽ nhớ lâu hơn.'
          : '',
      isPerfect,
    });
  }

  function pickCards(ids) {
    return ids
      .map((id) => flashcards.find((c) => c.id === id))
      .filter(Boolean)
      .slice(0, 3);
  }

  function showResult({ levelBefore, ...rest }) {
    const level = getLevel(getProgressStats().totalXp);
    result = {
      ...rest,
      level,
      levelFrom: levelBefore.percent,
      isLevelUp: level.level > levelBefore.level,
    };
    screen = 'result';
    render();
    hapticTap(30);
    animateResult();
    if (result.isLevelUp || result.isPerfect || result.isRecord) {
      trackTimeout(() => spawnConfetti(container.querySelector('[data-count-to]')), 500);
    }
  }

  function animateResult() {
    const fill = container.querySelector('[data-level-fill]');
    trackTimeout(() => fill && (fill.style.width = `${fill.dataset.to}%`), 350);
    const el = container.querySelector('[data-count-to]');
    const target = Number(el?.dataset.countTo) || 0;
    if (!el || target <= 0 || prefersReducedMotion()) return;
    const startedAt = performance.now();
    const tick = (now) => {
      if (!isMounted || !el.isConnected) return;
      const t = Math.min(1, (now - startedAt) / 800);
      el.textContent = String(Math.round(target * (1 - (1 - t) ** 3)));
      if (t < 1) window.requestAnimationFrame(tick);
    };
    el.textContent = '0';
    window.requestAnimationFrame(tick);
  }

  // ==========================================================================
  // Chớp nhoáng 60 giây
  // ==========================================================================

  function startBlitz() {
    clearStepTimers();
    session = null;
    slide = null;
    screen = 'blitz';
    blitz = { score: 0, combo: 0, answered: 0, countdown: BLITZ_COUNTDOWN, endsAt: 0, savedIds: new Set(), missedIds: [], cards: listBlitzCards(flashcards), deck: [], lastId: null };
    roundStart = { totalXp: getProgressStats().totalXp };
    render();
    tickCountdown(blitz);
  }

  function tickCountdown(run) {
    trackTimeout(() => {
      if (blitz !== run || screen !== 'blitz') return;
      run.countdown -= 1;
      if (run.countdown > 0) {
        const el = container.querySelector('[data-blitz-countdown]');
        if (el) el.textContent = String(run.countdown);
        hapticTap(10);
        tickCountdown(run);
        return;
      }
      run.endsAt = performance.now() + BLITZ_SECONDS * 1000;
      hapticTap(30);
      nextBlitzStep();
      tickBlitzClock(run);
    }, 800);
  }

  function tickBlitzClock(run) {
    if (!isMounted || blitz !== run || screen !== 'blitz') return;
    const leftMs = run.endsAt - performance.now();
    if (leftMs <= 0) {
      finishBlitz();
      return;
    }
    const clock = container.querySelector('[data-blitz-clock]');
    const seconds = Math.ceil(leftMs / 1000);
    if (clock && clock.textContent !== String(seconds)) {
      clock.textContent = String(seconds);
      clock.classList.toggle('text-rose-300', seconds <= 10);
      const fill = container.querySelector('[data-study-progress] > div');
      if (fill) fill.style.width = `${(leftMs / (BLITZ_SECONDS * 1000)) * 100}%`;
    }
    trackTimeout(() => tickBlitzClock(run), 100);
  }

  function nextBlitzStep() {
    if (!blitz?.endsAt) return;
    if (blitz.deck.length === 0) blitz.deck = shuffleBlitzDeck(blitz.cards, blitz.lastId);
    const card = blitz.deck.shift();
    blitz.lastId = card.id;
    slide = createBlitzSlide(card, flashcards);
    resetPlay();
    drawSlide(true);
  }

  function answerBlitz(isCorrect, originEl) {
    const { card } = slide;
    blitz.answered += 1;
    blitz.combo = isCorrect ? blitz.combo + 1 : 0;
    blitz.score += isCorrect ? 1 : 0;
    if (!isCorrect && !blitz.missedIds.includes(card.id)) blitz.missedIds.push(card.id);
    // Mỗi thẻ chỉ tính vào lịch ôn một lần mỗi lượt.
    if (!blitz.savedIds.has(card.id)) {
      blitz.savedIds.add(card.id);
      const holder = { ...createStudySession({ flashcards: [] }), combo: blitz.combo - (isCorrect ? 1 : 0) };
      saveAnswer(holder, { ...slide, isRetry: true }, isCorrect ? 'hard' : 'again', isCorrect);
    }
    answer = { tone: isCorrect ? 'good' : 'bad', headline: isCorrect ? 'Đúng' : slide.isTrue ? 'Câu này đúng mà' : 'Câu này sai', detail: '', xp: 1 };
    const scoreEl = container.querySelector('[data-blitz-score]');
    if (scoreEl) scoreEl.textContent = String(blitz.score);
    container.querySelector('[data-heat]')?.setAttribute('data-heat', String(getComboMultiplier(blitz.combo)));
    hapticTap(isCorrect ? 12 : 40);
    if (isCorrect) {
      spawnXpFloat('+1', originEl);
      nextStepAfter(140);
    } else {
      drawSlide();
      nextStepAfter(1300);
    }
  }

  function finishBlitz() {
    clearStepTimers();
    const { score, answered, missedIds } = blitz;
    const isRecord = score > prefs.blitzBest;
    const previousBest = prefs.blitzBest;
    if (isRecord) updatePrefs({ blitzBest: score });
    blitz = null;
    slide = null;
    const short = previousBest - score;
    const earned = getProgressStats().totalXp - roundStart.totalXp;
    showResult({
      title: isRecord && previousBest > 0 ? 'Kỷ lục mới!' : short >= 0 && short <= 3 && previousBest > 0 ? (short === 0 ? 'Bằng kỷ lục' : `Thiếu ${short} câu là bằng kỷ lục`) : 'Hết giờ',
      big: score,
      bigLabel: `câu đúng trong ${BLITZ_SECONDS} giây`,
      levelBefore: getLevel(roundStart.totalXp),
      facts: [
        ...(previousBest > 0 ? [{ icon: 'trophy', text: isRecord ? `Kỷ lục cũ là ${previousBest}` : `Kỷ lục đang là ${previousBest}` }] : []),
        ...(answered > 0 ? [{ icon: 'crosshair', text: `Chính xác ${Math.round((score / answered) * 100)}%` }] : []),
        ...(earned > 0 ? [{ icon: 'star', text: `Thêm ${earned} XP` }] : []),
      ],
      missed: pickCards(missedIds),
      againLabel: 'Thử lại',
      teaser: `Mốc cần vượt: ${Math.max(score, previousBest)}`,
      restNote: '',
      isBlitz: true,
      isRecord: isRecord && score > 0,
    });
  }

  // ==========================================================================
  // Rương và bộ màu
  // ==========================================================================

  function updatePrefs(changes) {
    prefs = { ...prefs, ...changes };
    saveStudyPrefs(ownerId, prefs);
  }

  function getSkins() {
    const skins = listSkinOrder(ownerId || '');
    return { skins, unlockedCount: Math.min(skins.length, 1 + prefs.chestsOpened) };
  }

  function applySkin() {
    const { skins, unlockedCount } = getSkins();
    const skin = skins.slice(0, unlockedCount).find((s) => s.id === prefs.skin) || skins[0];
    container.style.setProperty('--st', skin.rgb);
    appShellEl.style.setProperty('--st', skin.rgb);
    return skin.id;
  }

  function countUnopenedChests() {
    return Math.max(0, countEarnedChests(dailyLogs) - prefs.chestsOpened);
  }

  function openChest() {
    if (countUnopenedChests() === 0 || container.querySelector('.chest-overlay')) return;
    const { skins } = getSkins();
    const skin = skins[prefs.chestsOpened + 1] || null;
    updatePrefs({ chestsOpened: prefs.chestsOpened + 1 });
    container.insertAdjacentHTML('beforeend', renderChestOverlay(skin));
    const overlay = container.querySelector('.chest-overlay');
    refreshIcons(overlay);
    hapticTap(20);
    trackTimeout(() => {
      hapticTap(60);
      spawnConfetti(overlay.querySelector('.chest-burst'), 40);
      overlay.querySelector('button')?.focus({ preventScroll: true });
    }, prefersReducedMotion() ? 0 : 850);
  }

  function closeChest() {
    container.querySelector('.chest-overlay')?.remove();
    render();
  }

  // ==========================================================================
  // Render Builders
  // ==========================================================================

  function renderHeader(stats) {
    const isFeed = activeView === 'feed';
    const modeBtnCls = (active) =>
      active
        ? 'min-h-[44px] px-2.5 rounded-[6px] bg-[rgb(var(--st))] text-black text-[12px] sm:text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-all'
        : 'min-h-[44px] px-2.5 rounded-[6px] text-zinc-400 hover:text-white text-[12px] sm:text-[13px] font-bold whitespace-nowrap shrink-0 transition-all';

    return `
      <header class="shrink-0 z-30 w-full pt-[env(safe-area-inset-top)] bg-[#050505]/95 backdrop-blur-md border-b border-zinc-900">
        <div class="w-full px-2.5 h-14 flex items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5 shrink-0">
            ${renderOsSwitcherButton('dark')}
          </div>

          <div class="flex items-center gap-1 p-1 rounded-[6px] bg-zinc-900 border border-zinc-800 shrink-0">
            <button
              type="button"
              data-study-view="feed"
              class="${modeBtnCls(isFeed)}"
            >Chơi</button>
            <button
              type="button"
              data-study-view="vault"
              class="${modeBtnCls(!isFeed)}"
            >Kho Báu</button>
          </div>

          <div class="flex items-center gap-1.5 min-w-0">
            <div class="${stats.currentStreak > 0 ? '' : 'max-[389px]:hidden '}h-10 px-2 rounded-[6px] bg-zinc-900 border border-zinc-800 flex items-center gap-1 whitespace-nowrap min-w-0 overflow-hidden">
              <span
                data-study-streak-badge
                class="${stats.currentStreak > 0 ? '' : 'hidden '}text-[12px] font-extrabold text-amber-400 tabular-nums whitespace-nowrap"
              >🔥 ${stats.currentStreak}</span>
              <span class="max-[389px]:hidden w-2 h-2 rounded-full bg-[rgb(var(--st))] shrink-0"></span>
              <span data-study-xp-text class="max-[389px]:hidden font-display text-[12px] sm:text-[13px] font-bold text-[rgb(var(--st))] tabular-nums whitespace-nowrap">${stats.totalXp} XP</span>
            </div>
            <button
              type="button"
              data-study-open-add
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-[rgb(var(--st))] text-black inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition"
              title="Nạp kiến thức mới"
              aria-label="Nạp kiến thức mới"
            >
              <i data-lucide="plus" class="w-5 h-5 stroke-[2.5]"></i>
            </button>
          </div>
        </div>
      </header>
    `;
  }

  function renderBookFilterBar() {
    if (activeView !== 'vault' || isLoading || schemaMissing || loadError) return '';
    if (flashcards.length === 0 && bookHighlights.length === 0) return '';

    const books = extractUniqueBooks([...bookHighlights, ...flashcards]);
    if (books.length === 0) return '';

    const totalCount = books.reduce((sum, b) => sum + b.count, 0);
    const activeCls =
      'min-h-[44px] h-11 px-3 rounded-[6px] bg-[rgb(var(--st)/0.15)] border border-[rgb(var(--st))] text-[rgb(var(--st))] text-[13px] font-extrabold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:scale-95 transition';
    const inactiveCls =
      'min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-950 border border-zinc-800 hover:border-zinc-700 text-zinc-300 text-[13px] font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:scale-95 transition';

    const isAllActive = !selectedBook || selectedBook === STUDY_BOOK_ALL;
    const bookPillsHtml = books
      .map((b) => {
        const isActive = !isAllActive && b.name.toLowerCase() === String(selectedBook).toLowerCase();
        return `
          <button
            type="button"
            data-study-select-book="${escapeHtml(b.name)}"
            class="${isActive ? activeCls : inactiveCls}"
          >
            <span>${escapeHtml(b.name)}</span>
            <span class="px-1.5 py-0.5 rounded-[4px] ${isActive ? 'bg-[rgb(var(--st))] text-black' : 'bg-zinc-900 text-zinc-400'} text-[11px] font-extrabold tabular-nums">${b.count}</span>
          </button>
        `;
      })
      .join('');

    return `
      <div data-study-book-bar class="shrink-0 z-20 w-full bg-[#050505] border-b border-zinc-900 px-2.5 py-1.5">
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            data-study-select-book="${STUDY_BOOK_ALL}"
            class="${isAllActive ? activeCls : inactiveCls}"
          >
            <i data-lucide="book-open" class="w-3.5 h-3.5 shrink-0"></i>
            <span>Tất cả</span>
            <span class="px-1.5 py-0.5 rounded-[4px] ${isAllActive ? 'bg-[rgb(var(--st))] text-black' : 'bg-zinc-900 text-zinc-400'} text-[11px] font-extrabold tabular-nums">${totalCount}</span>
          </button>
          ${bookPillsHtml}
        </div>
      </div>
    `;
  }

  function renderGapFillerStrip() {
    if (!isGapFiller) return '';
    return `
      <div class="px-3 py-2 rounded-[6px] bg-zinc-900 border border-[rgb(var(--st)/0.4)] flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1 flex items-center gap-2">
          <span class="px-2 py-0.5 rounded-[6px] bg-[rgb(var(--st))] text-black text-[12px] font-extrabold whitespace-nowrap shrink-0">Ôn nhanh</span>
          <span class="text-[13px] text-zinc-200 font-semibold truncate">
            ${gapLabel ? `Trống ${escapeHtml(gapLabel)} • ` : ''}${suggestedCards} thẻ vừa vặn
          </span>
        </div>
        <button
          type="button"
          data-study-back-calendar
          class="min-h-[44px] px-2.5 rounded-[6px] bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-white text-[13px] font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 active:scale-95 transition"
        >
          <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
          <span>Lịch</span>
        </button>
      </div>
    `;
  }

  /** Sân chơi chiếm trọn màn hình, không còn thanh tab hay bộ lọc để phân tâm. */
  function renderStage() {
    const isBlitz = screen === 'blitz';
    return `
      <div class="study-stage flex min-h-0 flex-1 flex-col pt-[env(safe-area-inset-top)]" data-heat="1">
        <div class="flex h-14 shrink-0 items-center gap-3 pl-1 pr-4">
          <button type="button" data-study-exit class="inline-flex h-12 w-12 shrink-0 items-center justify-center text-zinc-300 active:scale-90 transition" aria-label="Về sảnh"><i data-lucide="x" class="h-6 w-6"></i></button>
          <div data-study-progress class="h-3 flex-1 overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-label="${isBlitz ? 'Thời gian còn lại' : 'Tiến độ màn'}" aria-valuemin="0" aria-valuemax="100">
            <div class="h-full rounded-full bg-[rgb(var(--st))] transition-[width] duration-300" style="width:${isBlitz ? 100 : 0}%"></div>
          </div>
          ${
            isBlitz
              ? `<span class="shrink-0 font-display text-[20px] font-bold tabular-nums text-white"><span data-blitz-clock>${BLITZ_SECONDS}</span><span class="text-zinc-500"> · </span><span data-blitz-score class="text-[rgb(var(--st))]">0</span></span>`
              : '<span data-study-multiplier class="study-multiplier min-w-[28px] shrink-0 text-right font-display tabular-nums"></span>'
          }
        </div>
        <main data-study-stage class="flex min-h-0 flex-1 flex-col overflow-hidden">${
          isBlitz && blitz.countdown > 0
            ? `<div class="flex flex-1 flex-col items-center justify-center gap-6 px-8 text-center">
                <p data-blitz-countdown class="font-display text-[120px] font-bold leading-none text-[rgb(var(--st))] tabular-nums">${blitz.countdown}</p>
                <p class="text-[20px] font-bold leading-snug text-white">Vế dưới có đúng với vế trên không?</p>
                <p class="text-[15px] leading-relaxed text-zinc-300">Vuốt phải là đúng, vuốt trái là sai. Càng nhiều câu đúng càng tốt.</p>
              </div>`
            : ''
        }</main>
      </div>
    `;
  }

  function renderBookSlide() {
    const b = slide.highlight;
    const isSettled = session.settled.has(String(b.id));
    const segments = splitBookQuoteForHighlight(b.pageContent, b.highlights);
    const targetSegment = segments.find((s) => s.isTarget);
    const targetHighlightText = targetSegment ? targetSegment.text : b.pageContent;
    const isAlreadyHighlighted = Boolean(b.isHighlighted);
    const isBusy = inFlightIds.has(String(b.id));

    const quoteMarkup = segments
      .map((seg) =>
        seg.isTarget
          ? `<span data-study-hl-ink class="highlight-ink ${isAlreadyHighlighted ? 'active ' : ''}px-1 rounded-[4px]">${escapeHtml(seg.text)}</span>`
          : escapeHtml(seg.text)
      )
      .join('');

    return `
      <section
        class="relative flex min-h-0 flex-1 flex-col justify-between gap-3 bg-[#F6F4EC] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 text-zinc-950"
        data-slide-id="${escapeHtml(slide.id)}"
        data-mode="book"
        data-book-hl-id="${escapeHtml(b.id)}"
      >
        <div class="flex items-center justify-between text-[13px] text-zinc-600 border-b border-zinc-300/80 pb-2 gap-2">
          <span class="font-display font-bold uppercase tracking-widest text-zinc-900 whitespace-nowrap shrink-0">Trang sách</span>
          <span class="min-w-0 truncate font-semibold text-zinc-700">${escapeHtml(b.bookTitle)}</span>
        </div>

        <div class="my-auto min-h-0 space-y-4 relative py-2 overflow-y-auto no-scrollbar">
          <p class="text-[13px] font-bold uppercase tracking-widest text-zinc-600 truncate">${escapeHtml(b.chapterLabel || 'Ý đúc kết cốt lõi')}</p>

          <blockquote class="font-book text-[22px] sm:text-[24px] leading-[1.38] text-zinc-900 font-semibold break-words">
            “${quoteMarkup}”
          </blockquote>

          <div
            data-study-book-stamp
            class="${isAlreadyHighlighted ? 'study-stamp-active ' : 'hidden '}inline-flex items-center px-3 py-1 rounded-[6px] border-2 border-emerald-600 text-emerald-700 font-display text-[13px] font-extrabold uppercase tracking-widest bg-[#F6F4EC]/95"
          >ĐÃ LƯU VÀO NÃO ✓</div>

          ${
            b.actionNote
              ? `
                <div class="p-3.5 rounded-[6px] bg-white border border-zinc-300/80 shadow-sm space-y-1">
                  <div class="flex items-center gap-1.5 text-[12px] font-extrabold text-zinc-900 uppercase tracking-wider">
                    <i data-lucide="arrow-up-right" class="w-4 h-4 text-emerald-600 shrink-0"></i>
                    <span>Áp dụng ngay hôm nay</span>
                  </div>
                  <p class="text-[14px] text-zinc-700 leading-relaxed break-words">${escapeHtml(b.actionNote)}</p>
                </div>
              `
              : ''
          }
          ${
            b.personalNote
              ? `<p class="text-[13px] text-zinc-600 italic break-words">Ghi chú: ${escapeHtml(b.personalNote)}</p>`
              : ''
          }
        </div>

        <button
          type="button"
          data-study-trigger-hl
          data-book-hl-id="${escapeHtml(b.id)}"
          data-hl-text="${escapeHtml(targetHighlightText)}"
          ${isBusy ? 'disabled' : ''}
          class="w-full min-h-[48px] h-12 px-4 rounded-[6px] bg-zinc-950 text-[rgb(var(--st))] text-[15px] font-extrabold flex items-center justify-center gap-2 active:scale-95 transition-all shadow-lg whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <i data-lucide="highlighter" class="w-5 h-5 shrink-0"></i>
          <span data-study-hl-btn-label>${isSettled ? 'Đã lưu, đi tiếp' : isAlreadyHighlighted ? 'Vẫn nhớ ý này' : 'Quẹt bút dạ quang'}</span>
        </button>
      </section>
    `;
  }

  function renderWeekRow() {
    return `
      <div class="grid grid-cols-7 gap-1.5" role="img" aria-label="Các ngày đã học trong tuần">
        ${buildStudyWeek(dailyLogs, new Date())
          .map(
            (d) => `
              <div class="flex flex-col items-center gap-1.5">
                <span class="w-9 h-9 rounded-[6px] inline-flex items-center justify-center ${
                  d.studied
                    ? 'bg-[rgb(var(--st))] text-black'
                    : d.isToday
                      ? 'border-2 border-[rgb(var(--st))]'
                      : d.isFuture
                        ? 'border border-dashed border-zinc-700'
                        : 'bg-zinc-900'
                }">${d.studied ? '<i data-lucide="check" class="w-5 h-5 stroke-[3]"></i>' : ''}</span>
                <span class="text-[13px] ${d.isToday ? 'font-bold text-white' : 'text-zinc-400'}">${d.label}</span>
              </div>
            `
          )
          .join('')}
      </div>
    `;
  }

  function renderHomeView(stats) {
    const now = new Date();
    const today = formatLocalDateISO(now);
    return renderHome({
      level: getLevel(stats.totalXp),
      streak: stats.currentStreak,
      forecast: forecastDueCards(flashcards, now),
      resume: session ? Math.max(1, Math.round(getSessionProgress(session) * 100)) : 0,
      blitz: { isReady: listBlitzCards(flashcards).length >= MIN_BLITZ_CARDS, best: prefs.blitzBest },
      goals: getDailyGoals(today, dailyLogs.find((l) => l.studyDate === today)),
      unopenedChests: countUnopenedChests(),
      race: getSelfRace(dailyLogs, now),
      decks: listDecks(flashcards),
      ...getSkins(),
      activeSkin: applySkin(),
      weekHtml: renderWeekRow(),
      topHtml: renderGapFillerStrip(),
    });
  }

  function renderResultView() {
    const today = formatLocalDateISO(new Date());
    const goals = getDailyGoals(today, dailyLogs.find((l) => l.studyDate === today));
    return renderResult({
      ...result,
      isGapFiller,
      hasChest: countUnopenedChests() > 0,
      nextGoal: goals.filter((g) => !g.isDone).sort((a, b) => b.value / b.target - a.value / a.target)[0] || null,
    });
  }

  /** Cập nhật mọi thứ quanh câu hỏi sau một kết quả. */
  function afterProgress() {
    updateStageBar();
    updateGlance();
  }

  function updateGlance() {
    if (isLoading || schemaMissing || loadError) return;
    const { dueNow, newCount } = forecastDueCards(flashcards, new Date());
    setGlance(
      'study',
      dueNow > 0 ? `${dueNow} thẻ sắp quên` : newCount > 0 ? `${newCount} thẻ mới` : flashcards.length ? 'Đã ôn xong' : 'Chưa có thẻ nào'
    );
  }

  function renderFeedView(stats) {
    if (flashcards.length === 0 && bookHighlights.length === 0) {
      return `
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center justify-center">
          <div class="w-full p-6 rounded-[6px] bg-zinc-950 border border-zinc-800 text-center space-y-4">
            <div class="w-12 h-12 rounded-[6px] bg-[rgb(var(--st)/0.15)] border border-[rgb(var(--st)/0.4)] text-[rgb(var(--st))] mx-auto flex items-center justify-center">
              <i data-lucide="book-open" class="w-6 h-6"></i>
            </div>
            <div class="space-y-1.5">
              <h2 class="font-display text-lg font-bold text-white">Kho học tập đang trống</h2>
              <p class="text-[14px] text-zinc-400 leading-relaxed">
                Nạp nhanh bộ mẫu khởi động (4 Flashcard + 3 Ý đúc kết sách) hoặc tự tạo thẻ đầu tiên của bạn.
              </p>
            </div>
            <div class="space-y-2.5 pt-1">
              <button
                type="button"
                data-study-seed-starter
                ${isSeeding ? 'disabled' : ''}
                class="w-full min-h-[48px] h-12 px-4 rounded-[6px] bg-[rgb(var(--st))] text-black text-[15px] font-extrabold whitespace-nowrap active:scale-95 transition disabled:opacity-50"
              >${isSeeding ? 'Đang nạp bộ mẫu...' : 'Nạp bộ mẫu khởi động'}</button>
              <button
                type="button"
                data-study-open-add
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-[14px] font-bold whitespace-nowrap active:scale-95 transition"
              >+ Tạo thẻ đầu tiên</button>
              <button
                type="button"
                data-study-open-import
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-zinc-900 border border-[rgb(var(--st)/0.4)] hover:border-[rgb(var(--st))] text-[rgb(var(--st))] text-[14px] font-bold whitespace-nowrap active:scale-95 transition"
              >Nhập nhiều thẻ từ tệp</button>
            </div>
          </div>
        </main>
      `;
    }

    return screen === 'result' && result ? renderResultView() : renderHomeView(stats);
  }

  function renderMemoryCard(vaultStats) {
    const cards = selectedBook === STUDY_BOOK_ALL ? flashcards : filterVaultItems({ flashcards, selectedBook }).flashcards;
    if (!cards.length) return '';
    const ladder = buildMemoryLadder(cards);
    const max = Math.max(1, ...ladder.map((step) => step.count));
    const strong = ladder[3].count + ladder[4].count;
    const colors = ['#fb7185', '#fbbf24', '#facc15', '#a3e635', '#CCFF00'];
    return `
      <section class="rounded-[6px] border border-zinc-800 bg-zinc-950 p-4 space-y-4">
        <div>
          <h2 class="text-[17px] font-extrabold text-white">Trí nhớ của bạn</h2>
          <p class="mt-0.5 text-[13px] text-zinc-300">${
            strong > 0 ? `${strong} trong ${cards.length} thẻ đã nhớ chắc` : `${cards.length} thẻ đang được luyện`
          }. Lúc này còn nhớ khoảng <span class="font-bold text-[rgb(var(--st))] tabular-nums">${estimateRetention(cards, new Date())}%</span>.</p>
        </div>
        <div class="flex items-end gap-2" role="img" aria-label="Số thẻ theo độ nhớ từ mới đến nhớ chắc: ${ladder.map((step) => step.count).join(', ')}">
          ${ladder
            .map(
              (step, idx) => `
                <div class="flex flex-1 flex-col items-center gap-1.5">
                  <span class="font-display text-[15px] font-bold tabular-nums ${step.count ? 'text-white' : 'text-zinc-400'}">${step.count}</span>
                  <span class="grow-up w-full rounded-[4px]" style="height:${step.count ? 14 + Math.round((step.count / max) * 58) : 4}px;background:${step.count ? colors[idx] : '#27272a'};animation-delay:${idx * 60}ms"></span>
                </div>`
            )
            .join('')}
        </div>
        <div class="flex justify-between text-[13px] text-zinc-400"><span>Mới</span><span>Nhớ chắc</span></div>
        ${
          vaultStats.dueCount > 0
            ? `<button type="button" data-study-play class="h-12 w-full rounded-[6px] bg-[rgb(var(--st))] text-black text-[15px] font-extrabold active:scale-[0.98] transition">Ôn ${vaultStats.dueCount} thẻ sắp quên</button>`
            : '<p class="text-[13px] font-semibold text-[rgb(var(--st))]">Không có thẻ nào sắp quên</p>'
        }
      </section>
    `;
  }

  function renderVaultView() {
    const filtered = filterVaultItems({
      flashcards,
      bookHighlights,
      filter: vaultFilter,
      query: vaultSearchQuery,
      selectedBook,
      nowDate: new Date(),
    });

    const filterBtnCls = (key) =>
      vaultFilter === key
        ? 'min-h-[44px] h-11 px-3.5 rounded-[6px] bg-[rgb(var(--st))] text-black text-[13px] font-extrabold whitespace-nowrap shrink-0'
        : 'min-h-[44px] h-11 px-3.5 rounded-[6px] bg-zinc-900 border border-zinc-800 text-zinc-300 text-[13px] font-bold whitespace-nowrap shrink-0';

    const cardsHtml = filtered.flashcards
      .map((c) => {
        const due = isCardDueForSrs(c, new Date());
        const isQuiz = isReflexQuizCard(c);
        const isSpeaking = !isQuiz && isSpeakingDrillCard(c);
        const parsedQuiz = isQuiz ? parseReflexQuizCard(c) : null;

        let cardBodyHtml = '';
        if (isQuiz && parsedQuiz) {
          cardBodyHtml = `
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-1.5 py-0.5 rounded-[6px] bg-[#00F0FF]/15 text-[#00F0FF] text-[12px] font-extrabold whitespace-nowrap shrink-0">PHẢN XẠ 5S</span>
              ${renderMemoryDots(c.box)}
              <span class="px-1.5 py-0.5 rounded-[6px] bg-zinc-800 text-zinc-300 text-[12px] font-semibold whitespace-nowrap shrink-0">${escapeHtml(c.deck)}</span>
              ${due ? '<span class="px-1.5 py-0.5 rounded-[6px] bg-amber-500/20 text-amber-300 text-[12px] font-bold whitespace-nowrap shrink-0">Đến hạn</span>' : ''}
            </div>
            <h4 class="text-[15px] font-bold text-white break-words pt-1">${escapeHtml(parsedQuiz.question)}</h4>
            <div class="space-y-1 pt-1">
              ${parsedQuiz.options
                .map(
                  (opt) => `
                    <p class="text-[13px] px-2.5 py-1 rounded-[6px] break-words ${
                      opt.correct
                        ? 'bg-[rgb(var(--st)/0.15)] border border-[rgb(var(--st)/0.4)] text-[rgb(var(--st))] font-bold'
                        : 'bg-zinc-950 border border-zinc-800 text-zinc-400'
                    }">${opt.correct ? '✓ ' : '• '}${escapeHtml(opt.text)}</p>
                  `
                )
                .join('')}
            </div>
            ${
              parsedQuiz.explanation
                ? `<p class="text-[13px] text-zinc-400 italic break-words pt-0.5">Giải thích: ${escapeHtml(parsedQuiz.explanation)}</p>`
                : ''
            }
          `;
        } else if (isSpeaking) {
          cardBodyHtml = `
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-1.5 py-0.5 rounded-[6px] bg-[#00F0FF]/15 text-[#00F0FF] text-[12px] font-extrabold whitespace-nowrap shrink-0">LUYỆN NÓI</span>
              ${renderMemoryDots(c.box)}
              <span class="px-1.5 py-0.5 rounded-[6px] bg-zinc-800 text-zinc-300 text-[12px] font-semibold whitespace-nowrap shrink-0">${escapeHtml(c.deck)}</span>
              ${due ? '<span class="px-1.5 py-0.5 rounded-[6px] bg-amber-500/20 text-amber-300 text-[12px] font-bold whitespace-nowrap shrink-0">Đến hạn</span>' : ''}
            </div>
            <h4 class="text-[15px] font-bold text-white break-words pt-1">${escapeHtml(c.front)}</h4>
            ${
              c.phonetic
                ? `<p class="text-[13px] font-mono text-[#00F0FF]/90 break-words">Nối âm: ${escapeHtml(c.phonetic)}</p>`
                : ''
            }
            <p class="text-[14px] text-zinc-300 break-words">${escapeHtml(c.back)}</p>
          `;
        } else {
          cardBodyHtml = `
            <div class="flex items-center gap-1.5 flex-wrap">
              ${renderMemoryDots(c.box)}
              <span class="px-1.5 py-0.5 rounded-[6px] bg-zinc-800 text-zinc-300 text-[12px] font-semibold whitespace-nowrap shrink-0">${escapeHtml(c.deck)}</span>
              ${due ? '<span class="px-1.5 py-0.5 rounded-[6px] bg-amber-500/20 text-amber-300 text-[12px] font-bold whitespace-nowrap shrink-0">Đến hạn</span>' : ''}
            </div>
            <h4 class="text-[15px] font-bold text-white break-words pt-1">${escapeHtml(c.front)}</h4>
            <p class="text-[14px] text-zinc-300 break-words">${escapeHtml(c.back)}</p>
            ${c.phonetic ? `<p class="text-[13px] font-mono text-zinc-400 break-words">${escapeHtml(c.phonetic)}</p>` : ''}
          `;
        }

        return `
          <div class="p-3.5 rounded-[6px] bg-zinc-900 border border-zinc-800 space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1 space-y-0.5">
                ${cardBodyHtml}
              </div>
            </div>
            <div class="flex items-center justify-end gap-1.5 pt-1 border-t border-zinc-800/80">
              <button
                type="button"
                data-study-focus-item="${escapeHtml(c.id)}"
                class="min-h-[44px] h-11 px-3 rounded-[6px] bg-[rgb(var(--st)/0.15)] hover:bg-[rgb(var(--st)/0.25)] text-[rgb(var(--st))] text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
              >Ôn ngay</button>
              <button
                type="button"
                data-action="edit"
                data-edit-type="fc"
                data-item-id="${escapeHtml(c.id)}"
                class="min-w-[44px] min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[13px] font-semibold whitespace-nowrap shrink-0 active:scale-95 transition"
              >Sửa</button>
              <button
                type="button"
                data-study-delete-fc="${escapeHtml(c.id)}"
                class="min-w-[44px] min-h-[44px] h-11 px-2.5 rounded-[6px] bg-zinc-800 hover:bg-rose-500/20 hover:text-rose-400 text-zinc-400 text-[13px] font-semibold whitespace-nowrap shrink-0 active:scale-95 transition"
              >Xóa</button>
            </div>
          </div>
        `;
      })
      .join('');

    const booksHtml = filtered.bookHighlights
      .map(
        (b) => `
          <div class="p-3.5 rounded-[6px] bg-[#F6F4EC] text-zinc-950 border border-zinc-300 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[13px] font-extrabold uppercase tracking-wider text-zinc-600 truncate">${escapeHtml(b.bookTitle)}</span>
              <span class="px-2 py-0.5 rounded-[6px] bg-zinc-900 text-[rgb(var(--st))] text-[12px] font-bold whitespace-nowrap shrink-0">
                ${b.isHighlighted ? 'ĐÃ QUẸT ✓' : 'SÁCH'}
              </span>
            </div>
            <p class="font-book text-[16px] font-semibold leading-relaxed text-zinc-900 break-words">“${escapeHtml(b.pageContent)}”</p>
            ${
              b.actionNote
                ? `<p class="text-[13px] text-zinc-700 bg-white/90 border border-zinc-300/80 rounded-[6px] px-2.5 py-1.5 break-words">→ ${escapeHtml(b.actionNote)}</p>`
                : ''
            }
            <div class="flex items-center justify-end gap-1.5 pt-1 border-t border-zinc-300/70">
              <button
                type="button"
                data-study-focus-item="${escapeHtml(b.id)}"
                class="min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-950 text-[rgb(var(--st))] text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
              >Đọc lại</button>
              <button
                type="button"
                data-action="edit"
                data-edit-type="bk"
                data-item-id="${escapeHtml(b.id)}"
                class="min-w-[44px] min-h-[44px] h-11 px-3 rounded-[6px] bg-white border border-zinc-300 text-zinc-800 text-[13px] font-semibold whitespace-nowrap shrink-0 active:scale-95 transition"
              >Sửa</button>
              <button
                type="button"
                data-study-delete-bk="${escapeHtml(b.id)}"
                class="min-w-[44px] min-h-[44px] h-11 px-2.5 rounded-[6px] bg-white border border-zinc-300 hover:border-rose-400 hover:text-rose-600 text-zinc-600 text-[13px] font-semibold whitespace-nowrap shrink-0 active:scale-95 transition"
              >Xóa</button>
            </div>
          </div>
        `
      )
      .join('');

    const listMarkup =
      cardsHtml || booksHtml
        ? `${cardsHtml}${booksHtml}`
        : `
          <div class="p-6 rounded-[6px] bg-zinc-950 border border-zinc-800 text-center space-y-2">
            <p class="text-[14px] text-zinc-400">Không tìm thấy mục nào khớp.</p>
            ${
              flashcards.length === 0 && bookHighlights.length === 0
                ? `<button type="button" data-study-seed-starter class="min-h-[44px] h-11 px-4 rounded-[6px] bg-[rgb(var(--st))] text-black text-[14px] font-extrabold whitespace-nowrap">Nạp bộ mẫu khởi động</button>`
                : ''
            }
          </div>
        `;

    return `
      <main id="study-view-vault" class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden px-4 pt-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] space-y-4">
        ${renderGapFillerStrip()}

        ${renderMemoryCard(filtered.stats)}

        <div class="space-y-2.5">
          <div class="flex items-center gap-2">
            <div class="relative flex-1 min-w-0">
              <i data-lucide="search" class="w-4 h-4 text-zinc-400 absolute left-3.5 top-3.5 pointer-events-none"></i>
              <input
                id="study-vault-search"
                type="text"
                value="${escapeHtml(vaultSearchQuery)}"
                placeholder="Tìm từ, tên sách"
                class="w-full h-11 pl-10 pr-4 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
              />
            </div>
            <button
              type="button"
              data-study-open-import
              class="min-h-[44px] h-11 px-3 rounded-[6px] bg-[rgb(var(--st)/0.15)] border border-[rgb(var(--st)/0.4)] hover:bg-[rgb(var(--st)/0.25)] text-[rgb(var(--st))] text-[13px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition"
            >
              <i data-lucide="file-json" class="w-4 h-4 shrink-0"></i>
              <span>Nhập tệp</span>
            </button>
          </div>

          <div class="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button type="button" data-study-vault-filter="all" class="${filterBtnCls('all')}">Tất cả</button>
            <button type="button" data-study-vault-filter="flashcard" class="${filterBtnCls('flashcard')}">Thẻ nhớ ${filtered.stats.totalFlashcards}</button>
            <button type="button" data-study-vault-filter="book" class="${filterBtnCls('book')}">Ý sách ${filtered.stats.totalBooks}</button>
            ${
              filtered.stats.totalReflexQuizzes > 0
                ? `<button type="button" data-study-vault-filter="reflex" class="${filterBtnCls('reflex')}">Phản xạ</button>`
                : ''
            }
            ${
              filtered.stats.totalSpeakingDrills > 0
                ? `<button type="button" data-study-vault-filter="speaking" class="${filterBtnCls('speaking')}">Luyện nói</button>`
                : ''
            }
          </div>
        </div>

        <div id="study-vault-list" class="space-y-2.5">
          ${listMarkup}
        </div>
      </main>
    `;
  }

  function renderImportPreviewMarkup(preview, rawText) {
    if (!String(rawText || '').trim()) {
      return `
        <div class="p-3 rounded-[6px] bg-zinc-900/70 border border-zinc-800 text-[13px] text-zinc-400 space-y-1">
          <p class="font-bold text-zinc-300">Cấu trúc JSON hỗ trợ:</p>
          <p class="leading-relaxed break-words">
            <code class="text-[rgb(var(--st))]">book</code>,
            <code class="text-[rgb(var(--st))]">book_pages</code>,
            <code class="text-[rgb(var(--st))]">flashcards</code>,
            <code class="text-[rgb(var(--st))]">reflex_quizzes</code>,
            <code class="text-[rgb(var(--st))]">speaking_drills</code>
            (có thể khuyết/rỗng mảng tùy đợt).
          </p>
        </div>
      `;
    }

    if (!preview || !preview.ok) {
      const errs = Array.isArray(preview?.errors) && preview.errors.length > 0
        ? preview.errors
        : ['Nội dung JSON không hợp lệ.'];
      return `
        <div class="p-3 rounded-[6px] bg-rose-500/10 border border-rose-500/40 space-y-1">
          <p class="text-[13px] font-extrabold text-rose-400">Không thể đọc JSON</p>
          ${errs.map((err) => `<p class="text-[13px] text-rose-300 break-words">• ${escapeHtml(err)}</p>`).join('')}
        </div>
      `;
    }

    const s = preview.summary;
    const warnings = Array.isArray(preview.warnings) ? preview.warnings : [];
    const shownWarnings = warnings.slice(0, 3);
    const remainingWarnings = warnings.length - shownWarnings.length;

    return `
      <div class="p-3 rounded-[6px] bg-zinc-900 border border-[rgb(var(--st)/0.4)] space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[13px] font-extrabold text-[rgb(var(--st))] truncate">
              ${s.bookTitle ? escapeHtml(s.bookTitle) : 'Sẵn sàng import dữ liệu'}
            </p>
            ${
              s.bookAuthor || s.bookCategory
                ? `<p class="text-[12px] text-zinc-400 truncate">${escapeHtml(
                    [s.bookAuthor, s.bookCategory].filter(Boolean).join(' • ')
                  )}</p>`
                : ''
            }
          </div>
          <span class="px-2 py-0.5 rounded-[6px] bg-[rgb(var(--st))] text-black text-[12px] font-extrabold whitespace-nowrap shrink-0 tabular-nums">
            ${s.totalItems} mục
          </span>
        </div>

        <div class="grid grid-cols-2 gap-1.5 text-[12px]">
          <div class="px-2.5 py-1.5 rounded-[6px] bg-zinc-950 border border-zinc-800 flex items-center justify-between gap-2">
            <span class="text-zinc-400 truncate">Trang sách</span>
            <span class="font-bold text-white tabular-nums shrink-0">${s.bookPagesCount}</span>
          </div>
          <div class="px-2.5 py-1.5 rounded-[6px] bg-zinc-950 border border-zinc-800 flex items-center justify-between gap-2">
            <span class="text-zinc-400 truncate">Flashcard</span>
            <span class="font-bold text-white tabular-nums shrink-0">${s.flashcardsCount}</span>
          </div>
          <div class="px-2.5 py-1.5 rounded-[6px] bg-zinc-950 border border-zinc-800 flex items-center justify-between gap-2">
            <span class="text-zinc-400 truncate">Phản xạ 5s</span>
            <span class="font-bold text-[#00F0FF] tabular-nums shrink-0">${s.reflexQuizzesCount}</span>
          </div>
          <div class="px-2.5 py-1.5 rounded-[6px] bg-zinc-950 border border-zinc-800 flex items-center justify-between gap-2">
            <span class="text-zinc-400 truncate">Luyện nói</span>
            <span class="font-bold text-[#00F0FF] tabular-nums shrink-0">${s.speakingDrillsCount}</span>
          </div>
        </div>

        ${
          warnings.length > 0
            ? `
              <div class="p-2.5 rounded-[6px] bg-amber-500/10 border border-amber-500/40 space-y-1">
                <p class="text-[12px] font-extrabold text-amber-300">Bỏ qua ${warnings.length} mục thiếu trường:</p>
                ${shownWarnings.map((w) => `<p class="text-[12px] text-amber-200/90 break-words">• ${escapeHtml(w)}</p>`).join('')}
                ${
                  remainingWarnings > 0
                    ? `<p class="text-[12px] text-amber-300/80 font-semibold">+${remainingWarnings} cảnh báo khác</p>`
                    : ''
                }
              </div>
            `
            : ''
        }
      </div>
    `;
  }

  function updateImportPreviewDom() {
    const previewEl = container.querySelector('#study-import-preview');
    if (previewEl) {
      previewEl.innerHTML = renderImportPreviewMarkup(importPreview, importJsonText);
    }
    const submitBtn = container.querySelector('#study-import-submit');
    if (submitBtn) {
      const canSubmit = Boolean(importPreview?.ok) && !isImportingJson;
      submitBtn.disabled = !canSubmit;
      submitBtn.textContent = isImportingJson
        ? 'Đang import...'
        : importPreview?.ok
          ? `Import (${importPreview.summary.totalItems})`
          : 'Import ngay';
    }
  }

  function buildModalDialogMarkup() {
    const editingFc = editingFcId
      ? flashcards.find((f) => String(f?.id ?? '') === String(editingFcId)) || null
      : null;
    const editingBk = editingBkId
      ? bookHighlights.find((b) => String(b?.id ?? '') === String(editingBkId)) || null
      : null;
    const isEditing = Boolean(editingFc || editingBk);

    const tabCls = (active) =>
      active
        ? 'min-h-[44px] h-11 px-1.5 rounded-[6px] bg-[rgb(var(--st))] text-black text-[13px] font-extrabold whitespace-nowrap min-w-0 truncate'
        : 'min-h-[44px] h-11 px-1.5 rounded-[6px] text-zinc-400 text-[13px] font-bold whitespace-nowrap min-w-0 truncate';

    const existingHighlightText =
      Array.isArray(editingBk?.highlights) && editingBk.highlights[0]?.text
        ? String(editingBk.highlights[0].text)
        : '';
    const fcPhoneticValue = isReflexQuizCard(editingFc) ? '' : String(editingFc?.phonetic ?? '');

    let modalBodyHtml = '';
    if (!isEditing && modalTab === 'import') {
      const canSubmitImport = Boolean(importPreview?.ok) && !isImportingJson;
      modalBodyHtml = `
        <form id="study-form-import" class="space-y-3">
          <div class="flex items-center gap-2">
            <label class="flex-1 min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 hover:border-[rgb(var(--st)/0.6)] text-zinc-200 text-[13px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap min-w-0">
              <i data-lucide="upload" class="w-4 h-4 shrink-0 text-[rgb(var(--st))]"></i>
              <span class="truncate">Chọn file .json</span>
              <input id="study-import-file" type="file" accept=".json,application/json" class="sr-only" />
            </label>
            <button
              type="button"
              data-study-import-sample
              class="min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[rgb(var(--st))] text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
            >Dán mẫu</button>
            <button
              type="button"
              data-study-import-clear
              class="min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-400 text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
            >Xóa</button>
          </div>

          <div>
            <label for="study-import-textarea" class="block text-[13px] font-semibold text-zinc-400 mb-1">
              Dán JSON hàng loạt (Sách, Trang sách, Flashcard, Phản xạ, Luyện nói)
            </label>
            <textarea
              id="study-import-textarea"
              rows="7"
              spellcheck="false"
              placeholder='{ "book": { "title": "Same as Ever", ... }, "flashcards": [...] }'
              class="w-full p-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-zinc-100 font-mono text-[13px] leading-relaxed focus:outline-none focus:border-[rgb(var(--st))]"
            >${escapeHtml(importJsonText)}</textarea>
          </div>

          <div id="study-import-preview">
            ${renderImportPreviewMarkup(importPreview, importJsonText)}
          </div>

          <div class="flex gap-2 pt-1">
            <button
              type="button"
              data-study-close-modal
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-zinc-900 border border-zinc-800 text-zinc-300 text-[15px] font-bold whitespace-nowrap"
            >Hủy</button>
            <button
              id="study-import-submit"
              type="submit"
              ${canSubmitImport ? '' : 'disabled'}
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-[rgb(var(--st))] text-black text-[15px] font-extrabold whitespace-nowrap disabled:opacity-45"
            >${
              isImportingJson
                ? 'Đang import...'
                : importPreview?.ok
                  ? `Import (${importPreview.summary.totalItems})`
                  : 'Import ngay'
            }</button>
          </div>
        </form>
      `;
    } else if (modalTab === 'fc') {
      const defaultDeck =
        editingFc?.deck !== undefined && editingFc?.deck !== null
          ? String(editingFc.deck)
          : selectedBook && selectedBook !== STUDY_BOOK_ALL
            ? selectedBook
            : 'Giao tiếp';
      modalBodyHtml = `
        <form id="study-form-fc" class="space-y-3">
          <div>
            <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Từ vựng / Mẫu câu *</label>
            <input
              name="front"
              type="text"
              required
              maxlength="300"
              value="${escapeHtml(String(editingFc?.front ?? ''))}"
              placeholder="VD: Could you give me a hand?"
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
            />
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Nghĩa tiếng Việt *</label>
            <input
              name="back"
              type="text"
              required
              maxlength="500"
              value="${escapeHtml(String(editingFc?.back ?? ''))}"
              placeholder="VD: Bạn giúp tôi một tay được không?"
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
            />
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Phiên âm (đọc mắt)</label>
              <input
                name="phonetic"
                type="text"
                maxlength="300"
                value="${escapeHtml(fcPhoneticValue)}"
                placeholder="/kʊdʒu ˈɡɪmi/"
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
              />
            </div>
            <div>
              <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Chủ đề / Sách</label>
              <input
                name="deck"
                type="text"
                maxlength="80"
                value="${escapeHtml(defaultDeck)}"
                placeholder="Giao tiếp"
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
              />
            </div>
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Câu ví dụ thực tế (tùy chọn)</label>
            <input
              name="example"
              type="text"
              maxlength="600"
              value="${escapeHtml(String(editingFc?.example ?? ''))}"
              placeholder="VD: Hey, this box is heavy. Could you give me a hand?"
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
            />
          </div>
          <div class="flex gap-2 pt-1">
            <button
              type="button"
              data-study-close-modal
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-zinc-900 border border-zinc-800 text-zinc-300 text-[15px] font-bold whitespace-nowrap"
            >Hủy</button>
            <button
              type="submit"
              data-study-modal-submit
              ${isSavingModal ? 'disabled' : ''}
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-[rgb(var(--st))] text-black text-[15px] font-extrabold whitespace-nowrap disabled:opacity-50"
            >${isSavingModal ? 'Đang lưu...' : isEditing ? 'Cập nhật' : 'Lưu thẻ'}</button>
          </div>
        </form>
      `;
    } else {
      const defaultBookTitle =
        editingBk?.bookTitle !== undefined && editingBk?.bookTitle !== null
          ? String(editingBk.bookTitle)
          : selectedBook && selectedBook !== STUDY_BOOK_ALL
            ? selectedBook
            : '';
      modalBodyHtml = `
        <form id="study-form-bk" class="space-y-3">
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Tên cuốn sách *</label>
              <input
                name="bookTitle"
                type="text"
                required
                maxlength="200"
                value="${escapeHtml(defaultBookTitle)}"
                placeholder="Tâm Lý Học Về Tiền"
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
              />
            </div>
            <div>
              <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Nhãn chương</label>
              <input
                name="chapterLabel"
                type="text"
                maxlength="160"
                value="${escapeHtml(String(editingBk?.chapterLabel ?? 'Ý đúc kết cốt lõi'))}"
                placeholder="Ý đúc kết cốt lõi"
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
              />
            </div>
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Nội dung trang sách / Ý đúc kết *</label>
            <textarea
              name="pageContent"
              rows="3"
              required
              maxlength="2500"
              placeholder="Nhập đoạn trích hoặc ý đúc kết cốt lõi..."
              class="w-full p-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
            >${escapeHtml(String(editingBk?.pageContent ?? ''))}</textarea>
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Đoạn muốn tô bút dạ quang (tùy chọn)</label>
            <input
              name="highlightText"
              type="text"
              maxlength="500"
              value="${escapeHtml(existingHighlightText)}"
              placeholder="Sao chép cụm câu trọng tâm từ đoạn trên..."
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
            />
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-zinc-400 mb-1">Hành động áp dụng ngay hôm nay</label>
            <input
              name="actionNote"
              type="text"
              maxlength="1000"
              value="${escapeHtml(String(editingBk?.actionNote ?? ''))}"
              placeholder="VD: Đưa món mua trên 200k vào Kho đóng băng 48h..."
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[rgb(var(--st))]"
            />
          </div>
          <div class="flex gap-2 pt-1">
            <button
              type="button"
              data-study-close-modal
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-zinc-900 border border-zinc-800 text-zinc-300 text-[15px] font-bold whitespace-nowrap"
            >Hủy</button>
            <button
              type="submit"
              data-study-modal-submit
              ${isSavingModal ? 'disabled' : ''}
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-[rgb(var(--st))] text-black text-[15px] font-extrabold whitespace-nowrap disabled:opacity-50"
            >${isSavingModal ? 'Đang lưu...' : isEditing ? 'Cập nhật' : 'Lưu ý sách'}</button>
          </div>
        </form>
      `;
    }

    return `
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-lg font-bold text-white truncate">
          ${isEditing ? (editingBk ? 'Chỉnh sửa ý đúc kết sách' : 'Chỉnh sửa Flashcard') : 'Nạp kiến thức mới'}
        </h3>
        <button
          type="button"
          data-study-close-modal
          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-zinc-400 hover:bg-zinc-900 flex items-center justify-center shrink-0"
          aria-label="Đóng hộp thoại"
        >
          <i data-lucide="x" class="w-5 h-5"></i>
        </button>
      </div>

      ${
        !isEditing
          ? `
            <div class="grid grid-cols-3 gap-1 p-1 bg-zinc-900 rounded-[6px]">
              <button type="button" data-study-modal-tab="fc" class="${tabCls(modalTab === 'fc')}">Flashcard</button>
              <button type="button" data-study-modal-tab="bk" class="${tabCls(modalTab === 'bk')}">Trang sách</button>
              <button type="button" data-study-modal-tab="import" class="${tabCls(modalTab === 'import')}">Import JSON</button>
            </div>
          `
          : ''
      }

      ${modalBodyHtml}
    `;
  }

  function syncModalDom() {
    if (!modalEl || !modalDialogEl || !isMounted) return;

    if (!modalOpen) {
      modalEl.classList.add('hidden');
      modalEl.classList.remove('flex');
      modalEl.setAttribute('aria-hidden', 'true');
      modalDialogEl.innerHTML = '';
      return;
    }

    try {
      modalDialogEl.innerHTML = buildModalDialogMarkup();
      modalEl.classList.remove('hidden');
      modalEl.classList.add('flex');
      modalEl.setAttribute('aria-hidden', 'false');
      refreshIcons(modalEl);
    } catch {
      modalOpen = false;
      editingFcId = null;
      editingBkId = null;
      isSavingModal = false;
      modalEl.classList.add('hidden');
      modalEl.classList.remove('flex');
      modalEl.setAttribute('aria-hidden', 'true');
      modalDialogEl.innerHTML = '';
      notifyToast('Không thể mở hộp thoại chỉnh sửa.', 'error');
    }
  }

  function openAddModal(tab = 'fc') {
    editingFcId = null;
    editingBkId = null;
    isSavingModal = false;
    modalTab = tab === 'bk' ? 'bk' : tab === 'import' ? 'import' : 'fc';
    if (modalTab === 'import' && importJsonText.trim() && !importPreview) {
      importPreview = parseAndValidateStudyImportJson(importJsonText);
    }
    modalOpen = true;
    syncModalDom();
  }

  function openEditModal(editType, rawId) {
    try {
      const idStr = String(rawId ?? '').trim();
      if (!idStr) {
        notifyToast('Không xác định được mã mục cần sửa.', 'error');
        return;
      }

      if (editType === 'bk') {
        const foundBk = bookHighlights.find((b) => String(b?.id ?? '') === idStr);
        if (!foundBk) {
          notifyToast('Không tìm thấy mục sách cần sửa.', 'error');
          return;
        }
        editingBkId = String(foundBk.id);
        editingFcId = null;
        modalTab = 'bk';
      } else {
        const foundFc = flashcards.find((c) => String(c?.id ?? '') === idStr);
        if (!foundFc) {
          notifyToast('Không tìm thấy thẻ cần sửa.', 'error');
          return;
        }
        editingFcId = String(foundFc.id);
        editingBkId = null;
        modalTab = 'fc';
      }

      isSavingModal = false;
      modalOpen = true;
      syncModalDom();
    } catch {
      notifyToast('Không thể mở form chỉnh sửa mục này.', 'error');
    }
  }

  function closeModal() {
    modalOpen = false;
    editingFcId = null;
    editingBkId = null;
    isSavingModal = false;
    syncModalDom();
  }

  function setModalSavingState(saving) {
    isSavingModal = Boolean(saving);
    const submitBtn = modalDialogEl?.querySelector('[data-study-modal-submit]');
    if (!submitBtn) return;
    submitBtn.disabled = isSavingModal;
    const isEditing = Boolean(editingFcId || editingBkId);
    submitBtn.textContent = isSavingModal
      ? 'Đang lưu...'
      : isEditing
        ? 'Cập nhật'
        : modalTab === 'bk'
          ? 'Lưu ý sách'
          : 'Lưu thẻ';
  }

  // ==========================================================================
  // Main Render
  // ==========================================================================

  function render() {
    if (!isMounted || !appShellEl) return;
    clearStepTimers();
    const stats = getProgressStats();
    const isPlaying = activeView === 'feed' && (screen === 'round' || screen === 'blitz') && !isLoading;
    if (isPlaying) {
      appShellEl.innerHTML = renderStage();
      refreshIcons(appShellEl);
      if (slide) drawSlide(true);
      updateStageBar();
      return;
    }

    let bodyMarkup = '';
    if (isLoading) {
      bodyMarkup = `
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-center">
          <div class="w-full p-6 rounded-[6px] bg-zinc-950 border border-zinc-800 text-center space-y-3">
            <div class="w-11 h-11 rounded-[6px] bg-[rgb(var(--st)/0.15)] text-[rgb(var(--st))] mx-auto flex items-center justify-center">
              <i data-lucide="loader-2" class="w-5 h-5 ff-spin"></i>
            </div>
            <p class="text-[15px] font-semibold text-zinc-300">Đang mở sảnh...</p>
          </div>
        </main>
      `;
    } else if (schemaMissing) {
      bodyMarkup = `
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-center">
          <div class="w-full p-5 rounded-[6px] bg-zinc-950 border border-amber-500/40 space-y-3">
            <div class="flex items-start gap-3">
              <div class="w-10 h-10 rounded-[6px] bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                <i data-lucide="database" class="w-5 h-5"></i>
              </div>
              <div class="min-w-0 space-y-1">
                <h2 class="text-base font-extrabold text-white">Chưa khởi tạo bảng Sách &amp; Flashcard</h2>
                <p class="text-[14px] text-zinc-300 leading-relaxed">
                  Vui lòng chạy script <code class="px-1.5 py-0.5 rounded bg-zinc-900 text-[rgb(var(--st))]">supabase_schema_v5_study.sql</code> trong Supabase SQL Editor để dùng Học tập.
                </p>
              </div>
            </div>
            <button
              type="button"
              data-study-reload
              class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-[rgb(var(--st))] text-black text-[14px] font-extrabold whitespace-nowrap active:scale-95 transition"
            >Thử tải lại</button>
          </div>
        </main>
      `;
    } else if (loadError) {
      bodyMarkup = `
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-center">
          <div class="w-full p-5 rounded-[6px] bg-zinc-950 border border-rose-500/40 space-y-3">
            <h2 class="text-base font-extrabold text-rose-400">Không thể tải dữ liệu học tập</h2>
            <p class="text-[14px] text-zinc-300">${escapeHtml(loadError)}</p>
            <button
              type="button"
              data-study-reload
              class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-zinc-900 border border-zinc-700 text-white text-[14px] font-bold whitespace-nowrap active:scale-95 transition"
            >Thử lại</button>
          </div>
        </main>
      `;
    } else {
      bodyMarkup = activeView === 'vault' ? renderVaultView() : renderFeedView(stats);
    }

    appShellEl.innerHTML = `
      ${renderHeader(stats)}
      ${renderBookFilterBar()}
      ${bodyMarkup}
    `;

    refreshIcons(appShellEl);
    updateGlance();
  }

  function renderVaultListOnly() {
    const listEl = container.querySelector('#study-vault-list');
    if (!listEl) {
      render();
      return;
    }

    const tempWrap = document.createElement('div');
    tempWrap.innerHTML = renderVaultView();
    const nextListEl = tempWrap.querySelector('#study-vault-list');
    if (nextListEl) {
      listEl.innerHTML = nextListEl.innerHTML;
      refreshIcons(listEl);
    }
  }

  // ==========================================================================
  // Data Loader & Notify Sync
  // ==========================================================================

  async function refreshData() {
    isLoading = true;
    loadError = '';
    render();

    try {
      const bundle = await loadStudyBundle(getUserId());
      if (!isMounted) return;
      schemaMissing = Boolean(bundle.schemaMissing);
      flashcards = Array.isArray(bundle.flashcards) ? bundle.flashcards : [];
      bookHighlights = Array.isArray(bundle.bookHighlights) ? bundle.bookHighlights : [];
      dailyLogs = Array.isArray(bundle.dailyLogs) ? bundle.dailyLogs : [];
      reconcileSelectedBook();
      ownerId = bundle.userId || ownerId;
      prefs = loadStudyPrefs(ownerId);
      applySkin();
      isLoading = false;
      // Mở từ nhắc việc hoặc từ Lịch thì vào thẳng màn chơi.
      const isDirectStart = Boolean(activeFocusId || isGapFiller || deepLink?.mode);
      if (isDirectStart && activeView === 'feed' && !schemaMissing && flashcards.length + bookHighlights.length > 0) {
        startRound({ focusId: activeFocusId });
      } else {
        render();
      }

      if (!schemaMissing) {
        syncStudyNotifications({ flashcards, dailyLogs, nowDate: new Date() })
          .then((res) => {
            if (isMounted && res?.created?.length > 0) {
              ctx.refreshUnreadCount?.();
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      if (!isMounted) return;
      isLoading = false;
      loadError = err?.message || 'Không thể tải dữ liệu Sách & Flashcard.';
      render();
    }
  }

  // ==========================================================================
  // Interactive Action Handlers
  // ==========================================================================

  function describeAnswer({ kind, after, multiplier, xp }, card) {
    const detail = formatNextReviewLabel(after.intervalDays);
    const bonus = multiplier > 1 ? `Điểm nhân ${multiplier}` : '';
    if (kind === 'taught') return { tone: 'bad', headline: 'Giờ thì biết rồi', detail: 'Không tính là sai, lát nữa gặp lại', xp };
    if (kind === 'again') {
      const willRetry = session.retries.some((e) => e.id === card.id);
      return {
        tone: 'bad',
        headline: willRetry ? 'Chưa đúng, gỡ lại ngay' : 'Thẻ này khó thật',
        detail: willRetry ? 'Thẻ quay lại sau vài câu' : 'Để mai gặp lại',
        xp,
      };
    }
    const headline = {
      guessed: 'Đoán trúng!',
      rescued: 'Suýt quên, cứu kịp!',
      confirmed: 'Thuộc rồi đấy',
      level: 'Nhớ chắc hơn rồi',
    }[kind];
    return { tone: 'good', headline: headline || PRAISES[session.combo % PRAISES.length], detail: kind === 'guessed' ? bonus || 'Lát nữa hỏi lại cho chắc' : bonus || detail, xp };
  }

  /**
   * Cộng ngay vào nhật ký trên máy để con số nhảy tức thì, bản trên máy chủ theo sau.
   * `count = -1` để rút lại điểm đã cộng trước khi lưu hỏng.
   */
  function addToTodayLog({ xp, reflexPassed, comboCount }, count = 1) {
    const studyDate = formatLocalDateISO(new Date());
    const log = dailyLogs.find((l) => l.studyDate === studyDate) || { studyDate };
    mergeDailyLogIntoState({
      ...log,
      cardsReviewed: (log.cardsReviewed || 0) + count,
      reflexPassed: (log.reflexPassed || 0) + (reflexPassed ? count : 0),
      booksHighlighted: log.booksHighlighted || 0,
      xpEarned: (log.xpEarned || 0) + xp * count,
      bestCombo: Math.max(log.bestCombo || 0, comboCount),
    });
  }

  /**
   * Lưu lần lượt ở phía sau, không bắt người học chờ mạng.
   * Lưu nối tiếp vì nhật ký ngày được đọc rồi cộng thêm, chạy song song sẽ mất điểm.
   */
  function queueSave(cardBefore, cardAfter, grade, options) {
    pendingSaves += 1;
    saveChain = saveChain.then(async () => {
      try {
        const log = await recordFlashcardReview(cardBefore, grade, options);
        if (isMounted && pendingSaves === 1) {
          mergeDailyLogIntoState(log);
          updateHeaderStatsDom();
        }
      } catch {
        const idx = flashcards.indexOf(cardAfter);
        if (idx !== -1) flashcards[idx] = cardBefore;
        if (isMounted) {
          addToTodayLog(options, -1);
          updateHeaderStatsDom();
        }
        notifyToast(`Chưa lưu được kết quả thẻ “${cardBefore.front}”. Kiểm tra mạng, thẻ sẽ được hỏi lại.`, 'error');
      } finally {
        pendingSaves -= 1;
      }
    });
  }

  /** Ghi một câu trả lời vào màn, vào kho thẻ trên máy và xếp hàng lưu. */
  function saveAnswer(round, step, grade, reflexPassed) {
    const cardIdx = flashcards.findIndex((c) => c.id === step.card.id);
    if (cardIdx === -1) return null;
    const now = new Date();
    const cardBefore = flashcards[cardIdx];
    const outcome = recordStudyAnswer(round, { ...step, card: cardBefore }, grade, now);
    const cardAfter = { ...cardBefore, ...outcome.after };
    flashcards[cardIdx] = cardAfter;
    const options = { userId: getUserId(), nowDate: now, xp: outcome.xp, reflexPassed, comboCount: round.combo };
    addToTodayLog(options);
    queueSave(cardBefore, cardAfter, grade, options);
    return outcome;
  }

  function answerCard(grade, { originEl = null, pickedIndex = null } = {}) {
    if (!slide || answer) return;
    window.clearTimeout(slideTimerId);
    const reflexPassed = Boolean(slide.isTimed) && grade !== 'again' && !play.isTimedOut;
    const outcome = saveAnswer(session, slide, grade, reflexPassed);
    if (!outcome) {
      nextStep();
      return;
    }
    answer = { ...describeAnswer(outcome, slide.card), pickedIndex };
    showAnswer(originEl, outcome);
  }

  function showAnswer(originEl, { kind, xp, multiplier }) {
    const originRect = originEl?.getBoundingClientRect();
    const isGood = answer.tone === 'good';
    drawSlide();
    afterProgress();
    hapticTap(isGood ? 18 : 40);
    // Sai thì chờ người học đọc đáp án rồi tự bấm tiếp.
    if (!isGood) return;
    const origin = originRect ? { getBoundingClientRect: () => originRect } : container;
    spawnXpFloat(`+${xp}`, origin);
    // Pháo giấy chỉ dành cho lúc đáng mừng, dùng mỗi câu sẽ hết ý nghĩa.
    const isNewMultiplier = multiplier > 1 && (session.combo === 4 || session.combo === 8);
    if (kind === 'rescued' || isNewMultiplier) spawnConfetti(origin);
    nextStepAfter(kind === 'rescued' || kind === 'guessed' ? 1100 : 800);
  }

  function rateRecall(side) {
    answerCard(gradeAnswer({ mode: slide.mode, correct: side === 'right', ms: play.thinkMs, textLength: slide.card.front.length }));
  }

  function revealRecall() {
    if (!slide || answer || play.isFlipped) return;
    play.isFlipped = true;
    play.thinkMs = performance.now() - slideShownAt;
    hapticTap();
    drawSlide();
  }

  function pickVerdict(saysTrue, originEl) {
    if (!slide || answer) return;
    const isCorrect = saysTrue === slide.isTrue;
    if (screen === 'blitz') answerBlitz(isCorrect, originEl);
    else answerCard(gradeAnswer({ mode: slide.mode, correct: isCorrect, ms: performance.now() - slideShownAt }), { originEl });
  }

  function pickOption(optBtn) {
    if (!slide || answer) return;
    const pickedIndex = Number(optBtn.getAttribute('data-study-option'));
    const grade = gradeAnswer({
      mode: slide.mode,
      correct: slide.options[pickedIndex].correct,
      ms: performance.now() - slideShownAt,
      textLength: slide.prompt.length + slide.options.reduce((sum, o) => sum + o.text.length, 0),
      timedOut: play.isTimedOut,
    });
    answerCard(grade, { originEl: optBtn, pickedIndex });
  }

  function placeTile(tileBtn) {
    if (!slide || answer) return;
    const tileIdx = Number(tileBtn.getAttribute('data-study-tile'));
    const { build } = play;
    if (slide.tiles[tileIdx] === slide.words[build.placed.length]) {
      build.placed.push(tileIdx);
      build.wrongTile = null;
      hapticTap(8);
    } else {
      build.mistakes += 1;
      build.wrongTile = tileIdx;
      hapticTap(30);
    }

    const isDone = build.placed.length === slide.words.length;
    if (!isDone && build.mistakes < MAX_BUILD_MISTAKES) {
      drawSlide();
      return;
    }
    const grade = gradeAnswer({
      mode: slide.mode,
      correct: isDone,
      mistakes: build.mistakes,
      ms: performance.now() - slideShownAt,
      // Ghép từng mảnh tốn thêm thời gian chạm, không phải vì nhớ chậm.
      textLength: slide.prompt.length + slide.words.length * 20,
    });
    answerCard(grade, { originEl: tileBtn });
  }

  function pickPairTile(tileBtn) {
    if (!slide || answer) return;
    const side = tileBtn.getAttribute('data-study-pair');
    const cardId = tileBtn.getAttribute('data-pair-id');
    const { pairs } = play;
    const { picked } = pairs;
    pairs.wrong = null;
    if (!picked || picked.side === side) {
      pairs.picked = picked?.cardId === cardId ? null : { side, cardId };
      hapticTap(8);
      drawSlide();
      return;
    }
    pairs.picked = null;
    if (picked.cardId !== cardId) {
      const leftId = side === 'left' ? cardId : picked.cardId;
      pairs.wrong = { [side]: cardId, [picked.side]: picked.cardId };
      pairs.mistakes.set(leftId, (pairs.mistakes.get(leftId) || 0) + 1);
      hapticTap(30);
      drawSlide();
      return;
    }

    pairs.matched.add(cardId);
    const mistakes = pairs.mistakes.get(cardId) || 0;
    const entry = slide.entries.find((x) => String(x.card.id) === cardId);
    const outcome = saveAnswer(session, entry, mistakes > 1 ? 'again' : mistakes === 1 ? 'hard' : 'master', false);
    pairs.xp = (pairs.xp || 0) + (outcome?.xp || 0);
    const rect = tileBtn.getBoundingClientRect();
    hapticTap(18);
    if (outcome) spawnXpFloat(`+${outcome.xp}`, { getBoundingClientRect: () => rect });
    if (pairs.matched.size === slide.entries.length) {
      const isClean = pairs.mistakes.size === 0;
      answer = { tone: 'good', headline: isClean ? 'Khớp hết, không sai cặp nào' : 'Khớp hết rồi', detail: '', xp: pairs.xp };
      if (isClean) spawnConfetti(container.querySelector('[data-study-stage]'));
      nextStepAfter(1100);
    }
    drawSlide();
    afterProgress();
  }

  async function handleTriggerHighlighter(btnEl) {
    const hlId = String(btnEl?.getAttribute('data-book-hl-id') ?? '').trim();
    const hlText = btnEl?.getAttribute('data-hl-text') || '';
    if (!hlId || inFlightIds.has(hlId)) return;

    const item = bookHighlights.find((b) => String(b?.id ?? '') === hlId);
    if (!item) return;

    const slideEl = btnEl.closest('[data-slide-id]');
    if (session.settled.has(hlId)) {
      nextStep();
      return;
    }

    const inkEl = slideEl?.querySelector('[data-study-hl-ink]');
    const stampEl = slideEl?.querySelector('[data-study-book-stamp]');
    const labelEl = btnEl.querySelector('[data-study-hl-btn-label]');

    if (inkEl) inkEl.classList.add('active');
    inFlightIds.add(hlId);
    btnEl.disabled = true;

    try {
      await saveChain;
      const res = await markBookHighlighted(item, hlText, {
        userId: getUserId(),
        nowDate: new Date(),
      });
      if (!isMounted) return;

      const idx = bookHighlights.findIndex((b) => String(b?.id ?? '') === String(res.highlight.id));
      if (idx !== -1) bookHighlights[idx] = res.highlight;
      mergeDailyLogIntoState(res.dailyLog);
      // Đã thoát ra sảnh trong lúc chờ lưu thì chỉ ghi nhận, không đổi trang.
      if (session) settleBook(session, hlId);
      if (slide?.highlight?.id !== res.highlight.id) return;
      slide.highlight = res.highlight;
      afterProgress();
      hapticTap(20);
      if (labelEl) labelEl.textContent = 'Đã lưu, đi tiếp';

      trackTimeout(() => {
        if (stampEl) {
          stampEl.classList.remove('hidden');
          stampEl.classList.add('study-stamp-active');
        }
        spawnXpFloat(`+${res.xpAwarded}`, btnEl);
        spawnConfetti(btnEl);
      }, 280);

      nextStepAfter(1150);
    } catch (err) {
      if (inkEl) inkEl.classList.remove('active');
      notifyToast(err?.message || 'Không thể lưu dấu bút dạ quang.', 'error');
    } finally {
      inFlightIds.delete(hlId);
      if (isMounted) btnEl.disabled = false;
    }
  }

  async function handleSeedStarter(btnEl) {
    if (isSeeding) return;
    isSeeding = true;
    if (btnEl) btnEl.disabled = true;
    render();

    try {
      const bundle = await seedStarterStudyData(getUserId());
      if (!isMounted) return;
      flashcards = bundle.flashcards;
      bookHighlights = bundle.bookHighlights;
      dailyLogs = bundle.dailyLogs;
      schemaMissing = bundle.schemaMissing;
      reconcileSelectedBook();
      session = null;
      notifyToast('Đã nạp bộ mẫu 4 Flashcard & 3 Ý sách.', 'success');
    } catch (err) {
      notifyToast(err?.message || 'Không thể nạp dữ liệu mẫu.', 'error');
    } finally {
      isSeeding = false;
      if (isMounted) render();
    }
  }

  function handleSelectBook(nextBook) {
    selectedBook = String(nextBook || '').trim() || STUDY_BOOK_ALL;
    reconcileSelectedBook();
    render();
    const vault = container.querySelector('#study-view-vault');
    if (vault) vault.scrollTop = 0;
  }

  /** Kho thẻ vừa đổi thì màn dở không còn khớp; điểm đã lưu theo từng câu nên không mất gì. */
  function dropRound() {
    session = null;
    slide = null;
    if (screen !== 'home') screen = 'home';
  }

  async function handleDeleteFlashcard(id) {
    const idKey = String(id ?? '').trim();
    if (!idKey || inFlightIds.has(idKey)) return;
    if (typeof ctx.confirmAction === 'function') {
      const ok = await ctx.confirmAction(
        'Xóa Flashcard',
        'Bạn có chắc chắn muốn xóa thẻ từ vựng này khỏi Kho Báu?',
        'Xóa thẻ'
      );
      if (!ok || !isMounted) return;
    }

    inFlightIds.add(idKey);
    try {
      await deleteFlashcard(idKey, getUserId());
      if (!isMounted) return;
      flashcards = flashcards.filter((c) => String(c?.id ?? '') !== idKey);
      reconcileSelectedBook();
      dropRound();
      notifyToast('Đã xóa thẻ Flashcard.', 'success');
      render();
    } catch (err) {
      notifyToast(err?.message || 'Không thể xóa thẻ Flashcard.', 'error');
    } finally {
      inFlightIds.delete(idKey);
    }
  }

  async function handleDeleteBookHighlight(id) {
    const idKey = String(id ?? '').trim();
    if (!idKey || inFlightIds.has(idKey)) return;
    if (typeof ctx.confirmAction === 'function') {
      const ok = await ctx.confirmAction(
        'Xóa ý đúc kết sách',
        'Bạn có chắc chắn muốn xóa trích dẫn sách này khỏi Kho Báu?',
        'Xóa trích dẫn'
      );
      if (!ok || !isMounted) return;
    }

    inFlightIds.add(idKey);
    try {
      await deleteBookHighlight(idKey, getUserId());
      if (!isMounted) return;
      bookHighlights = bookHighlights.filter((b) => String(b?.id ?? '') !== idKey);
      reconcileSelectedBook();
      dropRound();
      notifyToast('Đã xóa ý đúc kết sách.', 'success');
      render();
    } catch (err) {
      notifyToast(err?.message || 'Không thể xóa ý đúc kết sách.', 'error');
    } finally {
      inFlightIds.delete(idKey);
    }
  }

  async function handleFormSubmit(form) {
    if (isSavingModal) return;
    const fd = new FormData(form);
    const vaultScrollTop = container.querySelector('#study-view-vault')?.scrollTop || 0;
    setModalSavingState(true);

    try {
      if (form.id === 'study-form-fc') {
        const payload = {
          front: String(fd.get('front') || '').trim(),
          back: String(fd.get('back') || '').trim(),
          phonetic: String(fd.get('phonetic') || '').trim(),
          deck: String(fd.get('deck') || '').trim() || 'Giao tiếp',
          example: String(fd.get('example') || '').trim(),
        };

        if (editingFcId) {
          const existing = flashcards.find((c) => String(c?.id ?? '') === String(editingFcId)) || {};
          const nextPayload = isReflexQuizCard(existing)
            ? { ...existing, ...payload, phonetic: existing.phonetic }
            : { ...existing, ...payload };
          const updated = await updateFlashcard(editingFcId, nextPayload, getUserId());
          if (!isMounted) return;
          const idx = flashcards.findIndex((c) => String(c?.id ?? '') === String(updated.id));
          if (idx !== -1) flashcards[idx] = updated;
          notifyToast('Đã cập nhật Flashcard.', 'success');
        } else {
          const created = await createFlashcard(payload, getUserId());
          if (!isMounted) return;
          flashcards.unshift(created);
          activeFocusId = String(created.id);
          if (
            selectedBook !== STUDY_BOOK_ALL &&
            getStudyItemBookName(created).toLowerCase() !== String(selectedBook).toLowerCase()
          ) {
            selectedBook = STUDY_BOOK_ALL;
          }
          notifyToast('Đã lưu Flashcard mới.', 'success');
        }
      } else if (form.id === 'study-form-bk') {
        const payload = {
          bookTitle: String(fd.get('bookTitle') || '').trim(),
          chapterLabel: String(fd.get('chapterLabel') || '').trim() || 'Ý đúc kết cốt lõi',
          pageContent: String(fd.get('pageContent') || '').trim(),
          highlightText: String(fd.get('highlightText') || '').trim(),
          actionNote: String(fd.get('actionNote') || '').trim(),
        };

        if (editingBkId) {
          const existing = bookHighlights.find((b) => String(b?.id ?? '') === String(editingBkId)) || {};
          const { highlight } = await updateBookHighlight(
            editingBkId,
            {
              ...existing,
              ...payload,
              highlights: payload.highlightText
                ? [{ text: payload.highlightText, color: '#CCFF00', markedAt: new Date().toISOString() }]
                : existing.highlights,
            },
            getUserId()
          );
          if (!isMounted) return;
          const idx = bookHighlights.findIndex((b) => String(b?.id ?? '') === String(highlight.id));
          if (idx !== -1) bookHighlights[idx] = highlight;
          notifyToast('Đã cập nhật ý đúc kết sách.', 'success');
        } else {
          const { highlight } = await createBookHighlight(payload, getUserId());
          if (!isMounted) return;
          bookHighlights.unshift(highlight);
          activeFocusId = String(highlight.id);
          if (
            selectedBook !== STUDY_BOOK_ALL &&
            getStudyItemBookName(highlight).toLowerCase() !== String(selectedBook).toLowerCase()
          ) {
            selectedBook = STUDY_BOOK_ALL;
          }
          notifyToast('Đã lưu ý đúc kết sách mới.', 'success');
        }
      }

      closeModal();
      reconcileSelectedBook();
      dropRound();
      render();
      if (activeView === 'vault') {
        const vault = container.querySelector('#study-view-vault');
        if (vault) vault.scrollTop = vaultScrollTop;
      }
    } catch (err) {
      if (isMounted) setModalSavingState(false);
      notifyToast(err?.message || 'Không thể lưu dữ liệu.', 'error');
    }
  }

  async function handleImportJsonSubmit() {
    if (isImportingJson) return;
    const preview = parseAndValidateStudyImportJson(importJsonText, { nowDate: new Date() });
    importPreview = preview;
    if (!preview.ok) {
      updateImportPreviewDom();
      notifyToast(preview.errors[0] || 'Dữ liệu JSON chưa hợp lệ.', 'error');
      return;
    }

    isImportingJson = true;
    updateImportPreviewDom();

    try {
      const result = await importStudyJsonBatch(importJsonText, {
        userId: getUserId(),
        nowDate: new Date(),
      });
      if (!isMounted) return;

      if (result.insertedBookHighlights.length > 0) {
        bookHighlights = [...result.insertedBookHighlights, ...bookHighlights];
      }
      if (result.insertedFlashcards.length > 0) {
        flashcards = [...result.insertedFlashcards, ...flashcards];
      }

      const firstFocusItem = result.insertedFlashcards[0] || result.insertedBookHighlights[0] || null;
      if (firstFocusItem?.id) {
        activeFocusId = String(firstFocusItem.id);
      }

      if (selectedBook !== STUDY_BOOK_ALL) {
        selectedBook = result.book?.title || STUDY_BOOK_ALL;
      }

      isImportingJson = false;
      importJsonText = '';
      importPreview = null;
      closeModal();
      reconcileSelectedBook();
      dropRound();
      render();

      const parts = [];
      if (result.summary.bookPagesCount > 0) parts.push(`${result.summary.bookPagesCount} trang sách`);
      if (result.summary.flashcardsCount > 0) parts.push(`${result.summary.flashcardsCount} flashcard`);
      if (result.summary.reflexQuizzesCount > 0) parts.push(`${result.summary.reflexQuizzesCount} phản xạ`);
      if (result.summary.speakingDrillsCount > 0) parts.push(`${result.summary.speakingDrillsCount} luyện nói`);
      const summaryText = parts.length > 0 ? parts.join(', ') : `${result.summary.totalInserted} mục`;
      notifyToast(`Đã import thành công: ${summaryText}.`, 'success');
    } catch (err) {
      isImportingJson = false;
      if (isMounted) updateImportPreviewDom();
      notifyToast(err?.message || 'Không thể import dữ liệu JSON.', 'error');
    }
  }

  // ==========================================================================
  // Single Event Delegation (Attached Once on Mount)
  // ==========================================================================

  function goHome() {
    clearStepTimers();
    // Đang xem kết quả câu vừa trả lời thì khi quay lại sẽ sang câu kế.
    if (answer) slide = null;
    blitz = null;
    result = null;
    screen = 'home';
    render();
  }

  const onClick = (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    const editBtn = target.closest('[data-action="edit"]');
    if (editBtn) {
      e.preventDefault();
      e.stopPropagation();
      const editType = editBtn.getAttribute('data-edit-type') || 'fc';
      const itemId = editBtn.getAttribute('data-item-id') || '';
      openEditModal(editType, itemId);
      return;
    }

    if (target.id === 'study-modal' || target.closest('[data-study-close-modal]')) {
      e.preventDefault();
      e.stopPropagation();
      closeModal();
      return;
    }

    const selectBookBtn = target.closest('[data-study-select-book]');
    if (selectBookBtn) {
      e.preventDefault();
      handleSelectBook(selectBookBtn.getAttribute('data-study-select-book') || STUDY_BOOK_ALL);
      return;
    }

    const viewBtn = target.closest('[data-study-view]');
    if (viewBtn) {
      const nextView = viewBtn.getAttribute('data-study-view');
      if (nextView === 'feed' || nextView === 'vault') {
        activeView = nextView;
        if (nextView === 'feed') screen = 'home';
        render();
      }
      return;
    }

    if (target.closest('[data-study-back-calendar]') && typeof ctx.switchApp === 'function') {
      ctx.switchApp('calendar');
      return;
    }

    if (target.closest('[data-study-open-add]')) {
      e.preventDefault();
      openAddModal('fc');
      return;
    }

    if (target.closest('[data-study-open-import]')) {
      e.preventDefault();
      openAddModal('import');
      return;
    }

    const modalTabBtn = target.closest('[data-study-modal-tab]');
    if (modalTabBtn) {
      e.preventDefault();
      const nextTab = modalTabBtn.getAttribute('data-study-modal-tab');
      modalTab = nextTab === 'bk' ? 'bk' : nextTab === 'import' ? 'import' : 'fc';
      if (modalTab === 'import' && importJsonText.trim() && !importPreview) {
        importPreview = parseAndValidateStudyImportJson(importJsonText);
      }
      syncModalDom();
      return;
    }

    if (target.closest('[data-study-import-sample]')) {
      importJsonText = JSON.stringify(STUDY_JSON_IMPORT_TEMPLATE, null, 2);
      importPreview = parseAndValidateStudyImportJson(importJsonText);
      const textarea = container.querySelector('#study-import-textarea');
      if (textarea) textarea.value = importJsonText;
      updateImportPreviewDom();
      return;
    }

    if (target.closest('[data-study-import-clear]')) {
      importJsonText = '';
      importPreview = null;
      const textarea = container.querySelector('#study-import-textarea');
      if (textarea) textarea.value = '';
      updateImportPreviewDom();
      return;
    }

    if (target.closest('[data-study-reload]')) {
      refreshData();
      return;
    }

    const seedBtn = target.closest('[data-study-seed-starter]');
    if (seedBtn) {
      handleSeedStarter(seedBtn);
      return;
    }

    if (target.closest('[data-study-play]')) {
      if (session && screen === 'home') openRound();
      else startRound({ focusId: activeFocusId, deck: screen === 'result' ? roundDeck : STUDY_BOOK_ALL });
      return;
    }

    const deckBtn = target.closest('[data-study-play-deck]');
    if (deckBtn) {
      startRound({ deck: deckBtn.getAttribute('data-study-play-deck') });
      return;
    }

    if (target.closest('[data-study-blitz]')) {
      startBlitz();
      return;
    }

    if (target.closest('[data-study-exit], [data-study-home]')) {
      goHome();
      return;
    }

    if (target.closest('[data-study-open-chest]')) {
      openChest();
      return;
    }

    if (target.closest('[data-study-close-chest]')) {
      closeChest();
      return;
    }

    const skinBtn = target.closest('[data-study-skin]');
    if (skinBtn) {
      updatePrefs({ skin: skinBtn.getAttribute('data-study-skin') });
      hapticTap(18);
      const scrollTop = container.querySelector('#study-home')?.scrollTop || 0;
      applySkin();
      closeChest();
      container.querySelector('#study-home')?.scrollTo({ top: scrollTop, behavior: 'instant' });
      return;
    }

    if (target.closest('[data-study-reveal], [data-study-reveal-area]')) {
      revealRecall();
      return;
    }

    if (target.closest('[data-study-next]')) {
      nextStep();
      return;
    }

    const rateBtn = target.closest('[data-study-rate]');
    if (rateBtn) {
      rateRecall(rateBtn.getAttribute('data-study-rate') === 'again' ? 'left' : 'right');
      return;
    }

    const verdictBtn = target.closest('[data-study-verdict]');
    if (verdictBtn) {
      const saysTrue = verdictBtn.getAttribute('data-study-verdict') === 'true';
      const cardEl = container.querySelector('[data-study-swipe="verdict"]');
      if (cardEl && saysTrue === slide?.isTrue && !answer && !prefersReducedMotion()) flySwipeCard(cardEl, saysTrue ? 'right' : 'left');
      pickVerdict(saysTrue, verdictBtn);
      return;
    }

    const pairBtn = target.closest('[data-study-pair]');
    if (pairBtn) {
      pickPairTile(pairBtn);
      return;
    }

    const hlBtn = target.closest('[data-study-trigger-hl]');
    if (hlBtn) {
      handleTriggerHighlighter(hlBtn);
      return;
    }

    const optionBtn = target.closest('[data-study-option]');
    if (optionBtn) {
      pickOption(optionBtn);
      return;
    }

    const tileBtn = target.closest('[data-study-tile]');
    if (tileBtn) {
      placeTile(tileBtn);
      return;
    }

    const giveUpBtn = target.closest('[data-study-give-up]');
    if (giveUpBtn) {
      answerCard('again');
      return;
    }

    const vaultFilterBtn = target.closest('[data-study-vault-filter]');
    if (vaultFilterBtn) {
      vaultFilter = vaultFilterBtn.getAttribute('data-study-vault-filter') || 'all';
      render();
      return;
    }

    const focusBtn = target.closest('[data-study-focus-item]');
    if (focusBtn) {
      startRound({ focusId: focusBtn.getAttribute('data-study-focus-item') });
      return;
    }

    const delFcBtn = target.closest('[data-study-delete-fc]');
    if (delFcBtn) {
      e.preventDefault();
      e.stopPropagation();
      handleDeleteFlashcard(delFcBtn.getAttribute('data-study-delete-fc'));
      return;
    }

    const delBkBtn = target.closest('[data-study-delete-bk]');
    if (delBkBtn) {
      e.preventDefault();
      e.stopPropagation();
      handleDeleteBookHighlight(delBkBtn.getAttribute('data-study-delete-bk'));
    }
  };

  const onInput = (e) => {
    if (e.target?.id === 'study-vault-search') {
      vaultSearchQuery = e.target.value || '';
      renderVaultListOnly();
      return;
    }
    if (e.target?.id === 'study-import-textarea') {
      importJsonText = e.target.value || '';
      importPreview = importJsonText.trim() ? parseAndValidateStudyImportJson(importJsonText) : null;
      updateImportPreviewDom();
    }
  };

  const onChange = async (e) => {
    if (e.target?.id !== 'study-import-file') return;
    const fileInput = e.target;
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      if (!isMounted) return;
      importJsonText = content;
      importPreview = importJsonText.trim() ? parseAndValidateStudyImportJson(importJsonText) : null;
      const textarea = container.querySelector('#study-import-textarea');
      if (textarea) textarea.value = importJsonText;
      updateImportPreviewDom();
      if (importPreview?.ok) {
        notifyToast(`Đã nạp file "${file.name}" (${importPreview.summary.totalItems} mục).`, 'info');
      }
    } catch {
      notifyToast('Không thể đọc nội dung tệp JSON đã chọn.', 'error');
    } finally {
      fileInput.value = '';
    }
  };

  const onSubmit = (e) => {
    if (e.target?.id === 'study-form-fc' || e.target?.id === 'study-form-bk') {
      e.preventDefault();
      handleFormSubmit(e.target);
      return;
    }
    if (e.target?.id === 'study-form-import') {
      e.preventDefault();
      handleImportJsonSubmit();
    }
  };

  const onKeyDown = (e) => {
    if (e.key !== 'Escape') return;
    if (modalOpen) closeModal();
    else if (container.querySelector('.chest-overlay')) closeChest();
  };

  container.addEventListener('click', onClick);
  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('submit', onSubmit);
  const unbindSwipe = bindSwipeCards(container, {
    selector: '[data-study-swipe]',
    canSwipe: (card) => !answer && (card.getAttribute('data-study-swipe') === 'verdict' || play.isFlipped),
    onCommit: (card, side) => {
      if (card.getAttribute('data-study-swipe') === 'verdict') pickVerdict(side === 'right', card);
      else rateRecall(side);
    },
  });
  document.addEventListener('keydown', onKeyDown);

  refreshData();

  return () => {
    isMounted = false;
    clearStepTimers();
    unbindSwipe();
    activeTimers.forEach((id) => window.clearTimeout(id));
    activeTimers.clear();
    activeFxNodes.forEach((node) => node.remove());
    activeFxNodes.clear();
    container.removeEventListener('click', onClick);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('submit', onSubmit);
    document.removeEventListener('keydown', onKeyDown);
  };
}
