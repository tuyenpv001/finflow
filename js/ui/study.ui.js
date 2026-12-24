/**
 * Sách & Flashcard V9 — Independent Dark Neon Life OS App (Zero Audio).
 * Full-viewport #050505 theme with #CCFF00 accent, #F6F4EC paper quotes,
 * Learning Reels (Flashcard 3D, Highlighter Swipe, 5s Reflex), Knowledge Vault & Quick Add.
 * Lật thẻ rồi vuốt phải = đã thuộc, vuốt trái = ôn lại. Mỗi thẻ chấm một lần mỗi vòng; hết vòng có màn tổng kết.
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { setGlance } from '../core/os-glance.js';
import { escapeHtml, refreshIcons } from './components.ui.js';
import { bindSwipeCards, flySwipeCard, hapticTap, resetSwipeCard } from './swipe.ui.js';
import {
  STUDY_BOOK_ALL,
  STUDY_JSON_IMPORT_TEMPLATE,
  buildLearningReelsQueue,
  buildMemoryLadder,
  buildStudyWeek,
  computeStudyProgressStats,
  extractUniqueBooks,
  filterVaultItems,
  forecastDueCards,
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
  recordReflexPass,
  seedStarterStudyData,
  syncStudyNotifications,
  updateBookHighlight,
  updateFlashcard,
} from '../services/study.service.js';

const CONFETTI_COLORS = ['#CCFF00', '#00F0FF', '#10b981', '#f59e0b'];
const REFLEX_DURATION_MS = 5000;
const REFLEX_TICK_MS = 50;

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
  let reelsQueue = [];

  // View & filter state
  let activeView = deepLink?.view === 'vault' ? 'vault' : 'feed';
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
  let gapSessionReviewed = 0;

  // Interactive Reels state
  const flippedCardSlideIds = new Set();
  const doneSlides = new Map(); // slideId -> 'master' | 'again' | 'book' | 'reflex'
  const nextReviewLabels = new Map(); // slideId -> câu hẹn lần ôn kế tiếp
  let currentSlideIndex = 0;
  let hasCelebratedRound = false;
  const inFlightIds = new Set();
  let reflexCombo = 0;
  let activeReflexSlideId = null;
  let reflexIntervalId = null;
  let reflexRemainingMs = REFLEX_DURATION_MS;
  let reflexObserver = null;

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
    <div id="study-app-shell" class="app-container flex flex-col h-[100dvh] w-full max-w-md mx-auto overflow-hidden relative bg-[#050505] text-[#FAFAFA] md:border-x md:border-zinc-900"></div>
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
    if (!document.body || !isMounted) return;
    document.body.appendChild(node);
    activeFxNodes.add(node);
    trackTimeout(() => {
      activeFxNodes.delete(node);
      node.remove();
    }, lifetimeMs);
  }

  function spawnXpFloat(pts, originEl) {
    if (!pts || prefersReducedMotion()) return;
    const rect = originEl?.getBoundingClientRect?.();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top - 10 : window.innerHeight / 2;

    const el = document.createElement('div');
    el.className =
      'xp-float px-2.5 py-1 rounded-[6px] bg-[#CCFF00] text-black font-display text-[14px] font-extrabold shadow-xl whitespace-nowrap';
    el.textContent = `+${pts} XP`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    appendFxNode(el, 850);
  }

  function spawnConfetti(originEl) {
    if (prefersReducedMotion()) return;
    const rect = originEl?.getBoundingClientRect?.();
    const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;

    for (let i = 0; i < 16; i += 1) {
      const p = document.createElement('div');
      p.className = 'particle';
      const size = 6 + (i % 4) * 2;
      p.style.width = `${size}px`;
      p.style.height = `${size}px`;
      p.style.backgroundColor = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      p.style.left = `${cx}px`;
      p.style.top = `${cy}px`;

      const angle = (Math.PI * 2 * i) / 16 + (i % 3) * 0.12;
      const dist = 48 + (i % 5) * 18;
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
    const gapEl = container.querySelector('[data-study-gap-progress]');
    if (gapEl) {
      gapEl.textContent = `${gapSessionReviewed}/${suggestedCards} thẻ`;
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

  function rebuildQueue() {
    reelsQueue = buildLearningReelsQueue(flashcards, bookHighlights, {
      nowDate: new Date(),
      mode: deepLink?.mode || '',
      source: deepLink?.source || '',
      suggestedCards,
      focusId: activeFocusId,
      selectedBook,
      maxSlides: 14,
    });
    flippedCardSlideIds.clear();
    doneSlides.clear();
    nextReviewLabels.clear();
    currentSlideIndex = 0;
    hasCelebratedRound = false;
  }

  // ==========================================================================
  // Reflex 5s Timer & IntersectionObserver Management
  // ==========================================================================

  function stopReflexCountdown() {
    if (reflexIntervalId) {
      window.clearInterval(reflexIntervalId);
      reflexIntervalId = null;
    }
  }

  function disconnectReflexObserver() {
    stopReflexCountdown();
    activeReflexSlideId = null;
    if (reflexObserver) {
      reflexObserver.disconnect();
      reflexObserver = null;
    }
  }

  function setReflexBarVisual(slideEl, pct, expired = false) {
    const bar = slideEl?.querySelector('[data-study-reflex-bar]');
    if (bar) {
      bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      bar.classList.toggle('bg-[#00F0FF]', !expired);
      bar.classList.toggle('bg-rose-500', expired);
    }
  }

  function startReflexCountdown(slideEl) {
    if (!slideEl || activeView !== 'feed' || modalOpen) return;
    const slideId = slideEl.getAttribute('data-slide-id');
    if (!slideId || slideEl.dataset.reflexResolved === 'true') return;

    stopReflexCountdown();
    activeReflexSlideId = slideId;
    reflexRemainingMs = REFLEX_DURATION_MS;
    setReflexBarVisual(slideEl, 100, false);

    const retryBox = slideEl.querySelector('[data-study-reflex-timeout]');
    if (retryBox) retryBox.classList.add('hidden');
    slideEl.querySelectorAll('[data-study-reflex-opt]').forEach((btn) => {
      btn.disabled = false;
      btn.classList.remove('opacity-50');
    });

    reflexIntervalId = window.setInterval(() => {
      if (!isMounted || activeView !== 'feed' || modalOpen || activeReflexSlideId !== slideId) {
        stopReflexCountdown();
        return;
      }
      reflexRemainingMs = Math.max(0, reflexRemainingMs - REFLEX_TICK_MS);
      const pct = (reflexRemainingMs / REFLEX_DURATION_MS) * 100;
      setReflexBarVisual(slideEl, pct, reflexRemainingMs <= 0);

      if (reflexRemainingMs <= 0) {
        stopReflexCountdown();
        if (retryBox) retryBox.classList.remove('hidden');
        slideEl.querySelectorAll('[data-study-reflex-opt]').forEach((btn) => {
          btn.disabled = true;
          btn.classList.add('opacity-50');
        });
      }
    }, REFLEX_TICK_MS);
  }

  function setupReflexObserver() {
    disconnectReflexObserver();
    if (activeView !== 'feed') return;
    const feedEl = container.querySelector('#study-view-feed');
    if (!feedEl || typeof window.IntersectionObserver !== 'function') return;

    const reflexSlides = feedEl.querySelectorAll('[data-slide-type="reflex"]');
    if (reflexSlides.length === 0) return;

    reflexObserver = new window.IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const slideEl = entry.target;
          const slideId = slideEl.getAttribute('data-slide-id');
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            if (slideEl.dataset.reflexResolved !== 'true') {
              startReflexCountdown(slideEl);
            }
          } else if (activeReflexSlideId === slideId) {
            stopReflexCountdown();
            activeReflexSlideId = null;
          }
        }
      },
      { root: feedEl, threshold: [0.25, 0.65] }
    );

    reflexSlides.forEach((el) => reflexObserver.observe(el));
  }

  function scrollToNextSlide(fromSlideEl) {
    const feed = container.querySelector('#study-view-feed');
    if (!feed) return;
    const nextSlide = fromSlideEl?.nextElementSibling;
    if (nextSlide && nextSlide.classList.contains('study-reel-slide')) {
      nextSlide.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    } else {
      feed.scrollBy({
        top: feed.clientHeight,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
  }

  // ==========================================================================
  // Render Builders
  // ==========================================================================

  function renderHeader(stats) {
    const isFeed = activeView === 'feed';
    const modeBtnCls = (active) =>
      active
        ? 'min-h-[44px] px-2.5 rounded-[6px] bg-[#CCFF00] text-black text-[12px] sm:text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-all'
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
            >Lướt Học</button>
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
              <span class="max-[389px]:hidden w-2 h-2 rounded-full bg-[#CCFF00] shrink-0"></span>
              <span data-study-xp-text class="max-[389px]:hidden font-display text-[12px] sm:text-[13px] font-bold text-[#CCFF00] tabular-nums whitespace-nowrap">${stats.totalXp} XP</span>
            </div>
            <button
              type="button"
              data-study-open-add
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-[#CCFF00] hover:bg-[#d9ff33] text-black inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition"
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
    if (isLoading || schemaMissing || loadError) return '';
    if (flashcards.length === 0 && bookHighlights.length === 0) return '';

    const books = extractUniqueBooks([...bookHighlights, ...flashcards]);
    if (books.length === 0) return '';

    const totalCount = books.reduce((sum, b) => sum + b.count, 0);
    const activeCls =
      'min-h-[44px] h-11 px-3 rounded-[6px] bg-[#CCFF00]/15 border border-[#CCFF00] text-[#CCFF00] text-[13px] font-extrabold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:scale-95 transition';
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
            <span class="px-1.5 py-0.5 rounded-[4px] ${isActive ? 'bg-[#CCFF00] text-black' : 'bg-zinc-900 text-zinc-400'} text-[11px] font-extrabold tabular-nums">${b.count}</span>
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
            <span class="px-1.5 py-0.5 rounded-[4px] ${isAllActive ? 'bg-[#CCFF00] text-black' : 'bg-zinc-900 text-zinc-400'} text-[11px] font-extrabold tabular-nums">${totalCount}</span>
          </button>
          ${bookPillsHtml}
        </div>
      </div>
    `;
  }

  function renderGapFillerStrip() {
    if (!isGapFiller) return '';
    return `
      <div class="px-3 py-2 rounded-[6px] bg-zinc-900 border border-[#CCFF00]/40 flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1 flex items-center gap-2">
          <span class="px-2 py-0.5 rounded-[6px] bg-[#CCFF00] text-black text-[12px] font-extrabold whitespace-nowrap shrink-0">Ôn nhanh</span>
          <span class="text-[13px] text-zinc-200 font-semibold truncate">
            ${gapLabel ? `Trống ${escapeHtml(gapLabel)} • ` : ''}<span data-study-gap-progress class="text-[#CCFF00] font-bold tabular-nums">${gapSessionReviewed}/${suggestedCards} thẻ</span>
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

  function renderProgressStrip() {
    if (activeView !== 'feed' || isLoading || schemaMissing || loadError || reelsQueue.length === 0) return '';
    return `
      <div data-study-progress class="shrink-0 flex gap-1 px-4 pt-2.5 bg-[#050505]" role="progressbar" aria-label="Tiến độ vòng học" aria-valuemin="0" aria-valuemax="${reelsQueue.length}">
        ${reelsQueue
          .map(() => '<span class="h-1 flex-1 rounded-full bg-zinc-800 overflow-hidden"><span class="block h-full w-0 rounded-full transition-all duration-300"></span></span>')
          .join('')}
      </div>
    `;
  }

  /** Tô các vạch tiến độ: việc đã làm sáng màu, thẻ đang xem sáng nửa vạch. */
  function updateProgressDom() {
    const strip = container.querySelector('[data-study-progress]');
    if (!strip) return;
    reelsQueue.forEach((slide, idx) => {
      const fill = strip.children[idx]?.firstElementChild;
      if (!fill) return;
      const result = doneSlides.get(slide.id);
      const color = result === 'again' ? '#fbbf24' : result ? '#CCFF00' : '#a1a1aa';
      fill.style.backgroundColor = color;
      fill.style.width = result ? '100%' : idx === currentSlideIndex ? '45%' : idx < currentSlideIndex ? '100%' : '0%';
      if (!result && idx < currentSlideIndex) fill.style.backgroundColor = '#52525b';
    });
    strip.setAttribute('aria-valuenow', String(doneSlides.size));
  }

  function renderMemoryDots(box, animateLast = false) {
    const level = Math.max(1, Math.min(5, Number(box) || 1));
    return `
      <span class="inline-flex items-center gap-1" role="img" aria-label="Độ nhớ ${level} trên 5">
        ${[1, 2, 3, 4, 5]
          .map(
            (n) =>
              `<span class="w-2 h-2 rounded-full ${n <= level ? 'bg-[#CCFF00]' : 'bg-zinc-700'} ${
                animateLast && n === level ? 'memory-dot-new' : ''
              }"></span>`
          )
          .join('')}
      </span>
    `;
  }

  function renderRatedNote(slideId) {
    const result = doneSlides.get(slideId);
    if (!result) return '';
    const isMaster = result === 'master';
    return `
      <button type="button" data-study-next class="w-full h-12 shrink-0 rounded-[6px] border text-[15px] font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition ${
        isMaster ? 'border-[#CCFF00]/50 bg-[#CCFF00]/10 text-[#CCFF00]' : 'border-amber-400/50 bg-amber-400/10 text-amber-300'
      }">
        <i data-lucide="${isMaster ? 'check' : 'rotate-ccw'}" class="w-5 h-5"></i>
        <span>${escapeHtml(nextReviewLabels.get(slideId) || (isMaster ? 'Đã thuộc' : 'Sẽ ôn lại'))}</span>
      </button>
    `;
  }

  function renderFlashcardActions(slide) {
    if (doneSlides.has(slide.id)) return renderRatedNote(slide.id);
    const isFlipped = flippedCardSlideIds.has(slide.id);
    const id = escapeHtml(slide.card.id);
    return `
      <button
        type="button"
        data-study-reveal
        class="${isFlipped ? 'hidden ' : ''}w-full h-12 shrink-0 rounded-[6px] bg-[#CCFF00] text-black text-[15px] font-extrabold active:scale-[0.98] transition"
      >Lật xem nghĩa</button>
      <div data-study-rate-row class="${isFlipped ? '' : 'hidden '}grid grid-cols-2 gap-2.5 shrink-0">
        <button
          type="button"
          data-study-fc-rate="again"
          data-card-id="${id}"
          class="h-12 px-3 rounded-[6px] bg-zinc-900 border border-amber-400/50 text-amber-300 text-[15px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-50"
        ><i data-lucide="arrow-left" class="w-4 h-4"></i>Chưa thuộc</button>
        <button
          type="button"
          data-study-fc-rate="master"
          data-card-id="${id}"
          class="h-12 px-3 rounded-[6px] bg-[#CCFF00] text-black text-[15px] font-extrabold whitespace-nowrap inline-flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-50"
        >Đã thuộc<i data-lucide="arrow-right" class="w-4 h-4"></i></button>
      </div>
    `;
  }

  function renderFlashcardSlide(slide, isFirstSlide) {
    const c = slide.card;
    const isFlipped = flippedCardSlideIds.has(slide.id);
    const isSpeaking = isSpeakingDrillCard(c);
    const editBtn = `
      <button
        type="button"
        data-action="edit"
        data-edit-type="fc"
        data-item-id="${escapeHtml(c.id)}"
        class="w-11 h-11 -mr-2 -mt-2 rounded-[6px] text-zinc-400 inline-flex items-center justify-center shrink-0 active:scale-95 transition"
        aria-label="Sửa thẻ"
      ><i data-lucide="pencil" class="w-4 h-4"></i></button>
    `;

    return `
      <section
        class="study-reel-slide h-full min-h-full snap-start snap-always pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] px-4 flex flex-col justify-between gap-3 relative overflow-hidden"
        data-slide-id="${escapeHtml(slide.id)}"
        data-slide-type="flashcard"
        data-card-id="${escapeHtml(c.id)}"
      >
        ${isFirstSlide ? renderGapFillerStrip() : ''}

        <div class="flex items-center justify-between gap-3 text-[13px]">
          <span class="min-w-0 truncate font-semibold text-zinc-300">${isSpeaking ? 'Luyện nói' : escapeHtml(c.deck || 'Thẻ nhớ')}${
            slide.isDue ? ' <span class="text-[#CCFF00]">· đến hạn</span>' : ''
          }</span>
          <span class="inline-flex items-center gap-2 shrink-0 text-zinc-400">Độ nhớ <span data-fc-memory>${renderMemoryDots(c.box)}</span></span>
        </div>

        <div
          data-study-holo-card
          data-slide-id="${escapeHtml(slide.id)}"
          class="swipe-card flip-scene ${isFlipped ? 'is-flipped' : ''} relative w-full flex-1 min-h-0 cursor-pointer"
        >
          <span class="swipe-stamp swipe-stamp-right text-[#CCFF00] bg-black/70" aria-hidden="true">THUỘC</span>
          <span class="swipe-stamp swipe-stamp-left text-amber-300 bg-black/70" aria-hidden="true">ÔN LẠI</span>
          <div class="flip-inner">
            <div data-holo-front class="flip-face holo-card rounded-[6px] border border-zinc-800 p-5 flex flex-col shadow-2xl" ${isFlipped ? 'inert' : ''}>
              <div class="holo-glare absolute inset-0 pointer-events-none"></div>
              <div class="relative flex justify-end">${editBtn}</div>
              <div class="relative my-auto min-h-0 overflow-y-auto no-scrollbar space-y-3">
                <h2 class="text-[32px] font-extrabold tracking-tight text-white leading-[1.2] break-words">${escapeHtml(c.front)}</h2>
                ${
                  c.phonetic
                    ? `<p class="font-mono text-[15px] text-zinc-400 break-words">${isSpeaking ? '<span class="text-[#00F0FF] font-bold">Nối âm:</span> ' : ''}${escapeHtml(c.phonetic)}</p>`
                    : ''
                }
              </div>
              <p class="relative pt-3 text-center text-[13px] text-zinc-400">Nhớ lại nghĩa rồi chạm để lật</p>
            </div>

            <div data-holo-back class="flip-face flip-face-back holo-card rounded-[6px] border border-[#CCFF00]/40 p-5 flex flex-col shadow-2xl" ${isFlipped ? '' : 'inert'}>
              <div class="holo-glare absolute inset-0 pointer-events-none"></div>
              <div class="relative flex items-start justify-between gap-2">
                <p class="min-w-0 text-[15px] font-semibold text-zinc-300 break-words line-clamp-2">${escapeHtml(c.front)}</p>
                ${editBtn}
              </div>
              <div class="relative my-auto min-h-0 overflow-y-auto no-scrollbar space-y-4">
                <h2 class="text-[28px] font-extrabold text-[#CCFF00] leading-[1.25] break-words">${escapeHtml(c.back)}</h2>
                ${c.example ? `<p class="border-l-2 border-zinc-600 pl-3 text-[15px] text-zinc-200 leading-relaxed break-words">${escapeHtml(c.example)}</p>` : ''}
              </div>
              <p data-fc-hint class="relative pt-3 text-center text-[13px] text-zinc-400">${doneSlides.has(slide.id) ? '' : 'Vuốt phải nếu đã thuộc, trái để ôn lại'}</p>
            </div>
          </div>
        </div>

        <div data-fc-actions class="shrink-0">${renderFlashcardActions(slide)}</div>
      </section>
    `;
  }

  function renderBookSlide(slide, isFirstSlide) {
    const b = slide.highlight;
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
        class="study-reel-slide h-full min-h-full snap-start snap-always pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] px-4 flex flex-col justify-between gap-3 bg-[#F6F4EC] text-zinc-950 relative"
        data-slide-id="${escapeHtml(slide.id)}"
        data-slide-type="book"
        data-book-hl-id="${escapeHtml(b.id)}"
      >
        ${isFirstSlide ? renderGapFillerStrip() : ''}

        <div class="flex items-center justify-between text-[13px] text-zinc-600 border-b border-zinc-300/80 pb-2 gap-2">
          <span class="font-display font-bold uppercase tracking-widest text-zinc-900 whitespace-nowrap shrink-0">Trang sách</span>
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="font-semibold text-zinc-700 truncate">${escapeHtml(b.bookTitle)}</span>
            <button
              type="button"
              data-action="edit"
              data-edit-type="bk"
              data-item-id="${escapeHtml(b.id)}"
              class="min-w-[44px] min-h-[44px] h-11 px-2.5 rounded-[6px] bg-white/90 border border-zinc-300 hover:border-zinc-900 text-zinc-800 text-[12px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 active:scale-95 transition"
              aria-label="Sửa trang sách"
            >
              <i data-lucide="pencil" class="w-3.5 h-3.5 shrink-0"></i>
              <span>Sửa</span>
            </button>
          </div>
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
          class="w-full min-h-[48px] h-12 px-4 rounded-[6px] bg-zinc-950 text-[#CCFF00] text-[15px] font-extrabold flex items-center justify-center gap-2 active:scale-95 transition-all shadow-lg whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <i data-lucide="highlighter" class="w-5 h-5 shrink-0"></i>
          <span data-study-hl-btn-label>${isAlreadyHighlighted ? 'Đã lưu, lướt tiếp' : 'Quẹt bút dạ quang'}</span>
        </button>
      </section>
    `;
  }

  function renderReflexSlide(slide, isFirstSlide) {
    const { target, options, explanation, deck, isCustomQuiz } = slide.challenge;
    return `
      <section
        class="study-reel-slide h-full min-h-full snap-start snap-always pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] px-4 flex flex-col justify-between gap-3 bg-[#050505] relative"
        data-slide-id="${escapeHtml(slide.id)}"
        data-slide-type="reflex"
        data-reflex-resolved="false"
      >
        ${isFirstSlide ? renderGapFillerStrip() : ''}

        <div class="flex items-center justify-between text-[13px] gap-2">
          <span class="font-display font-bold uppercase tracking-widest text-[#00F0FF] whitespace-nowrap shrink-0">Phản xạ 5 giây</span>
          <span data-study-reflex-combo class="px-2.5 py-0.5 rounded-[6px] bg-zinc-900 border border-zinc-800 text-[#CCFF00] font-bold tabular-nums whitespace-nowrap shrink-0">
            ${reflexCombo > 0 ? `Đúng liền ${reflexCombo}` : 'Câu đầu'}
          </span>
        </div>

        <div class="my-auto min-h-0 space-y-5 text-center overflow-y-auto no-scrollbar py-1">
          <div class="w-full h-2 bg-zinc-900 rounded-full overflow-hidden">
            <div data-study-reflex-bar class="h-full bg-[#00F0FF] rounded-full transition-all duration-75" style="width: 100%"></div>
          </div>

          <div class="space-y-2 py-2">
            <p class="text-[13px] font-bold uppercase tracking-widest text-zinc-400">
              ${isCustomQuiz ? `Phản xạ • ${escapeHtml(deck || 'Quiz')}` : 'Chọn nghĩa đúng thật nhanh'}
            </p>
            <h2 class="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight break-words">${escapeHtml(target.front)}</h2>
          </div>

          <div class="grid grid-cols-1 gap-2.5">
            ${options
              .map(
                (opt) => `
                  <button
                    type="button"
                    data-study-reflex-opt
                    data-correct="${opt.correct ? 'true' : 'false'}"
                    class="min-h-[56px] px-4 py-2.5 rounded-[6px] bg-zinc-900 border-2 border-zinc-800 hover:border-[#CCFF00] text-white text-[15px] font-extrabold transition-all active:scale-95 break-words"
                  >${escapeHtml(opt.text)}</button>
                `
              )
              .join('')}
          </div>

          ${
            isCustomQuiz && explanation
              ? `
                <div
                  data-study-reflex-explanation
                  class="hidden p-3 rounded-[6px] bg-zinc-900 border border-[#CCFF00]/40 text-left text-[13px] text-zinc-200 leading-relaxed break-words"
                >
                  <span class="text-[#CCFF00] font-extrabold uppercase text-[11px] tracking-wider block mb-0.5">Giải thích</span>
                  ${escapeHtml(explanation)}
                </div>
              `
              : ''
          }

          <div data-study-reflex-timeout class="hidden pt-1 space-y-2">
            <p class="text-[13px] font-bold text-rose-400">Hết 5 giây rồi! Thử phản xạ lại nhé.</p>
            <button
              type="button"
              data-study-reflex-retry
              class="min-h-[44px] h-11 px-4 rounded-[6px] bg-zinc-900 border border-[#00F0FF]/50 text-[#00F0FF] text-[14px] font-extrabold whitespace-nowrap active:scale-95 transition"
            >Thử lại 5 giây</button>
          </div>
        </div>

        <button type="button" data-study-next class="h-11 w-full shrink-0 text-center text-[13px] font-semibold text-zinc-400">Bỏ qua câu này</button>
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
                    ? 'bg-[#CCFF00] text-black'
                    : d.isToday
                      ? 'border-2 border-[#CCFF00]'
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

  function renderClosingContent(stats) {
    const results = [...doneSlides.values()];
    const mastered = results.filter((r) => r === 'master').length;
    const again = results.filter((r) => r === 'again').length;
    const others = results.length - mastered - again;
    const forecast = forecastDueCards(flashcards, new Date());
    const hasDone = results.length > 0;
    const isCaughtUp = forecast.dueNow === 0;

    const tiles = [
      [mastered, 'đã thuộc', 'text-[#CCFF00]'],
      [again, 'sẽ ôn lại', 'text-amber-300'],
      [others, 'ý sách, phản xạ', 'text-[#00F0FF]'],
    ];

    return `
      <div class="w-full max-w-sm space-y-6">
        <div class="space-y-1.5 text-center">
          <h3 class="text-[28px] font-extrabold leading-tight text-white">${hasDone ? 'Xong một vòng' : 'Hết vòng này rồi'}</h3>
          <p class="text-[15px] text-zinc-300">${
            stats.currentStreak > 0
              ? `Ngày thứ <span class="font-bold text-amber-300 tabular-nums">${stats.currentStreak}</span> liên tiếp, hôm nay <span class="font-bold text-[#CCFF00] tabular-nums">${stats.todayXp} XP</span>`
              : 'Chấm một thẻ để bắt đầu chuỗi ngày học.'
          }</p>
        </div>

        ${
          hasDone
            ? `<div class="grid grid-cols-3 gap-2">${tiles
                .map(
                  ([n, label, cls]) => `
                    <div class="rounded-[6px] bg-zinc-900 px-2 py-3 text-center">
                      <p class="font-display text-[28px] font-bold leading-none tabular-nums ${cls}">${n}</p>
                      <p class="mt-1.5 text-[13px] leading-tight text-zinc-300">${label}</p>
                    </div>`
                )
                .join('')}</div>`
            : ''
        }

        ${renderWeekRow()}

        <p class="text-center text-[15px] leading-relaxed text-zinc-300">${
          isCaughtUp && forecast.dueLaterToday > 0
            ? `<span class="font-bold text-white">${forecast.dueLaterToday} thẻ</span> chưa thuộc sẽ quay lại sau ít phút.`
            : isCaughtUp
            ? forecast.dueTomorrow > 0
              ? `Hết thẻ đến hạn. Nghỉ được rồi, mai có <span class="font-bold text-white">${forecast.dueTomorrow} thẻ</span> chờ bạn.`
              : 'Hết thẻ đến hạn. Nghỉ được rồi.'
            : `Còn <span class="font-bold text-white">${forecast.dueNow} thẻ</span> đến hạn hôm nay.`
        }</p>

        <div class="space-y-2.5">
          <button
            type="button"
            data-study-rebuild-reels
            class="w-full h-12 px-4 rounded-[6px] text-[15px] font-extrabold active:scale-[0.98] transition ${
              isCaughtUp ? 'bg-zinc-900 border border-zinc-700 text-white' : 'bg-[#CCFF00] text-black'
            }"
          >${isCaughtUp ? 'Học thêm một vòng' : 'Ôn tiếp'}</button>
          ${
            isGapFiller
              ? `<button type="button" data-study-back-calendar class="w-full h-12 px-4 rounded-[6px] text-[15px] font-bold active:scale-[0.98] transition ${
                  isCaughtUp ? 'bg-[#CCFF00] text-black' : 'bg-zinc-900 border border-zinc-700 text-white'
                }">Về Lịch</button>`
              : `<button type="button" data-study-view="vault" class="w-full h-12 px-4 rounded-[6px] text-zinc-300 text-[15px] font-bold">Xem kho thẻ</button>`
          }
        </div>
      </div>
    `;
  }

  function renderClosingSlide(stats) {
    return `
      <section data-slide-type="closing" class="study-reel-slide h-full min-h-full snap-start snap-always overflow-y-auto no-scrollbar py-6 px-4 flex flex-col items-center bg-[#050505] [&>*]:my-auto">
        <div data-study-closing class="w-full flex justify-center">${renderClosingContent(stats)}</div>
      </section>
    `;
  }

  function updateClosingDom() {
    const el = container.querySelector('[data-study-closing]');
    if (!el) return;
    el.innerHTML = renderClosingContent(getProgressStats());
    refreshIcons(el);
  }

  function markSlideDone(slideId, result) {
    if (!slideId) return;
    doneSlides.set(slideId, result);
    updateProgressDom();
    updateClosingDom();
    updateGlance();
  }

  function updateGlance() {
    if (isLoading || schemaMissing || loadError) return;
    const { dueNow } = forecastDueCards(flashcards, new Date());
    setGlance('study', dueNow > 0 ? `${dueNow} thẻ đến hạn` : flashcards.length ? 'Hết thẻ đến hạn' : 'Chưa có thẻ nào');
  }

  function onFeedScroll(event) {
    const feed = event.currentTarget;
    const nextIndex = Math.round(feed.scrollTop / Math.max(1, feed.clientHeight));
    if (nextIndex === currentSlideIndex) return;
    currentSlideIndex = nextIndex;
    updateProgressDom();
    if (nextIndex >= reelsQueue.length && doneSlides.size > 0 && !hasCelebratedRound) {
      hasCelebratedRound = true;
      hapticTap(30);
      trackTimeout(() => spawnConfetti(container.querySelector('[data-study-closing] h3')), 250);
    }
  }

  function renderFeedView(stats) {
    if (reelsQueue.length === 0) {
      const hasAnyData = flashcards.length > 0 || bookHighlights.length > 0;
      if (hasAnyData && selectedBook !== STUDY_BOOK_ALL) {
        return `
          <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center justify-center">
            <div class="w-full p-6 rounded-[6px] bg-zinc-950 border border-zinc-800 text-center space-y-4">
              <div class="w-12 h-12 rounded-[6px] bg-[#CCFF00]/15 border border-[#CCFF00]/40 text-[#CCFF00] mx-auto flex items-center justify-center">
                <i data-lucide="book-open" class="w-6 h-6"></i>
              </div>
              <div class="space-y-1.5">
                <h2 class="font-display text-lg font-bold text-white">Không có thẻ cho sách này</h2>
                <p class="text-[14px] text-zinc-400 leading-relaxed break-words">
                  Sách <span class="text-[#CCFF00] font-semibold">“${escapeHtml(selectedBook)}”</span> hiện chưa có mục nào phù hợp trong vòng lướt.
                </p>
              </div>
              <button
                type="button"
                data-study-select-book="${STUDY_BOOK_ALL}"
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-[#CCFF00] hover:bg-[#d9ff33] text-black text-[14px] font-extrabold whitespace-nowrap active:scale-95 transition"
              >Xem tất cả sách</button>
            </div>
          </main>
        `;
      }

      return `
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center justify-center">
          <div class="w-full p-6 rounded-[6px] bg-zinc-950 border border-zinc-800 text-center space-y-4">
            <div class="w-12 h-12 rounded-[6px] bg-[#CCFF00]/15 border border-[#CCFF00]/40 text-[#CCFF00] mx-auto flex items-center justify-center">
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
                class="w-full min-h-[48px] h-12 px-4 rounded-[6px] bg-[#CCFF00] hover:bg-[#d9ff33] text-black text-[15px] font-extrabold whitespace-nowrap active:scale-95 transition disabled:opacity-50"
              >${isSeeding ? 'Đang nạp bộ mẫu...' : 'Nạp bộ mẫu khởi động'}</button>
              <button
                type="button"
                data-study-open-add
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-[14px] font-bold whitespace-nowrap active:scale-95 transition"
              >+ Tạo thẻ đầu tiên</button>
              <button
                type="button"
                data-study-open-import
                class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-zinc-900 border border-[#CCFF00]/40 hover:border-[#CCFF00] text-[#CCFF00] text-[14px] font-bold whitespace-nowrap active:scale-95 transition"
              >Nhập nhiều thẻ từ tệp</button>
            </div>
          </div>
        </main>
      `;
    }

    const slidesHtml = reelsQueue
      .map((slide, idx) => {
        const isFirst = idx === 0;
        if (slide.type === 'flashcard') return renderFlashcardSlide(slide, isFirst);
        if (slide.type === 'book') return renderBookSlide(slide, isFirst);
        if (slide.type === 'reflex') return renderReflexSlide(slide, isFirst);
        return '';
      })
      .join('');

    return `
      <main id="study-view-feed" class="study-reel-container flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden snap-y snap-mandatory no-scrollbar">
        ${slidesHtml}
        ${renderClosingSlide(stats)}
      </main>
    `;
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
          }</p>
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
            ? `<button type="button" data-study-view="feed" class="h-12 w-full rounded-[6px] bg-[#CCFF00] text-black text-[15px] font-extrabold active:scale-[0.98] transition">Ôn ${vaultStats.dueCount} thẻ đến hạn</button>`
            : '<p class="text-[13px] font-semibold text-[#CCFF00]">Hết thẻ đến hạn hôm nay</p>'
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
        ? 'min-h-[44px] h-11 px-3.5 rounded-[6px] bg-[#CCFF00] text-black text-[13px] font-extrabold whitespace-nowrap shrink-0'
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
                        ? 'bg-[#CCFF00]/15 border border-[#CCFF00]/40 text-[#CCFF00] font-bold'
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
                class="min-h-[44px] h-11 px-3 rounded-[6px] bg-[#CCFF00]/15 hover:bg-[#CCFF00]/25 text-[#CCFF00] text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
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
              <span class="px-2 py-0.5 rounded-[6px] bg-zinc-900 text-[#CCFF00] text-[12px] font-bold whitespace-nowrap shrink-0">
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
                class="min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-950 text-[#CCFF00] text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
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
                ? `<button type="button" data-study-seed-starter class="min-h-[44px] h-11 px-4 rounded-[6px] bg-[#CCFF00] text-black text-[14px] font-extrabold whitespace-nowrap">Nạp bộ mẫu khởi động</button>`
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
                class="w-full h-11 pl-10 pr-4 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
              />
            </div>
            <button
              type="button"
              data-study-open-import
              class="min-h-[44px] h-11 px-3 rounded-[6px] bg-[#CCFF00]/15 border border-[#CCFF00]/40 hover:bg-[#CCFF00]/25 text-[#CCFF00] text-[13px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition"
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
            <code class="text-[#CCFF00]">book</code>,
            <code class="text-[#CCFF00]">book_pages</code>,
            <code class="text-[#CCFF00]">flashcards</code>,
            <code class="text-[#CCFF00]">reflex_quizzes</code>,
            <code class="text-[#CCFF00]">speaking_drills</code>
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
      <div class="p-3 rounded-[6px] bg-zinc-900 border border-[#CCFF00]/40 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[13px] font-extrabold text-[#CCFF00] truncate">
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
          <span class="px-2 py-0.5 rounded-[6px] bg-[#CCFF00] text-black text-[12px] font-extrabold whitespace-nowrap shrink-0 tabular-nums">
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
        ? 'min-h-[44px] h-11 px-1.5 rounded-[6px] bg-[#CCFF00] text-black text-[13px] font-extrabold whitespace-nowrap min-w-0 truncate'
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
            <label class="flex-1 min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 hover:border-[#CCFF00]/60 text-zinc-200 text-[13px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap min-w-0">
              <i data-lucide="upload" class="w-4 h-4 shrink-0 text-[#CCFF00]"></i>
              <span class="truncate">Chọn file .json</span>
              <input id="study-import-file" type="file" accept=".json,application/json" class="sr-only" />
            </label>
            <button
              type="button"
              data-study-import-sample
              class="min-h-[44px] h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[#CCFF00] text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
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
              class="w-full p-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-zinc-100 font-mono text-[13px] leading-relaxed focus:outline-none focus:border-[#CCFF00]"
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
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-[#CCFF00] text-black text-[15px] font-extrabold whitespace-nowrap disabled:opacity-45"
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
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-[#CCFF00] text-black text-[15px] font-extrabold whitespace-nowrap disabled:opacity-50"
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
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
                class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="w-full p-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="w-full h-11 px-3 rounded-[6px] bg-zinc-900 border border-zinc-800 text-white text-base focus:outline-none focus:border-[#CCFF00]"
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
              class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-[#CCFF00] text-black text-[15px] font-extrabold whitespace-nowrap disabled:opacity-50"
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
      if (!isLoading && !schemaMissing && !loadError && activeView === 'feed') {
        setupReflexObserver();
      }
      return;
    }

    stopReflexCountdown();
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
    disconnectReflexObserver();
    const stats = getProgressStats();

    let bodyMarkup = '';
    if (isLoading) {
      bodyMarkup = `
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-center">
          <div class="w-full p-6 rounded-[6px] bg-zinc-950 border border-zinc-800 text-center space-y-3">
            <div class="w-11 h-11 rounded-[6px] bg-[#CCFF00]/15 text-[#CCFF00] mx-auto flex items-center justify-center">
              <i data-lucide="loader-2" class="w-5 h-5 ff-spin"></i>
            </div>
            <p class="text-[15px] font-semibold text-zinc-300">Đang chuẩn bị vòng học...</p>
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
                  Vui lòng chạy script <code class="px-1.5 py-0.5 rounded bg-zinc-900 text-[#CCFF00]">supabase_schema_v5_study.sql</code> trong Supabase SQL Editor để kích hoạt Learning Reels &amp; Kho Báu.
                </p>
              </div>
            </div>
            <button
              type="button"
              data-study-reload
              class="w-full min-h-[44px] h-11 px-4 rounded-[6px] bg-[#CCFF00] text-black text-[14px] font-extrabold whitespace-nowrap active:scale-95 transition"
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
      ${renderProgressStrip()}
      ${bodyMarkup}
    `;

    refreshIcons(appShellEl);
    if (!isLoading && !schemaMissing && !loadError && activeView === 'feed') {
      setupReflexObserver();
      container.querySelector('#study-view-feed')?.addEventListener('scroll', onFeedScroll, { passive: true });
    }
    currentSlideIndex = 0;
    updateProgressDom();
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

  async function refreshData({ keepQueue = false } = {}) {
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
      if (!keepQueue || reelsQueue.length === 0) {
        rebuildQueue();
      }
      isLoading = false;
      render();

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

  async function handleRateFlashcard(cardId, rating, btnEl) {
    const idKey = String(cardId ?? '').trim();
    if (!idKey || inFlightIds.has(idKey)) return;
    const card = flashcards.find((c) => String(c?.id ?? '') === idKey);
    if (!card) return;

    const slideEl = btnEl?.closest('.study-reel-slide');
    const slideId = slideEl?.getAttribute('data-slide-id') || '';
    const cardEl = slideEl?.querySelector('[data-study-holo-card]');
    const buttons = slideEl?.querySelectorAll('[data-study-fc-rate]') || [];
    inFlightIds.add(idKey);
    buttons.forEach((btn) => {
      btn.disabled = true;
    });
    if (cardEl && !prefersReducedMotion()) flySwipeCard(cardEl, rating === 'again' ? 'left' : 'right');

    try {
      const res = await recordFlashcardReview(card, rating, {
        userId: getUserId(),
        nowDate: new Date(),
      });
      if (!isMounted) return;

      const idx = flashcards.findIndex((c) => String(c?.id ?? '') === String(res.card.id));
      if (idx !== -1) flashcards[idx] = res.card;
      mergeDailyLogIntoState(res.dailyLog);

      if (isGapFiller) gapSessionReviewed += 1;
      updateHeaderStatsDom();

      const memoryEl = slideEl?.querySelector('[data-fc-memory]');
      if (memoryEl) memoryEl.innerHTML = renderMemoryDots(res.card.box, true);

      nextReviewLabels.set(slideId, formatNextReviewLabel(res.card.intervalDays));
      markSlideDone(slideId, rating === 'again' ? 'again' : 'master');
      if (res.xpAwarded > 0) {
        spawnXpFloat(res.xpAwarded, btnEl);
        spawnConfetti(btnEl);
      }
      const hintEl = slideEl?.querySelector('[data-fc-hint]');
      if (hintEl) hintEl.textContent = '';
      const actionsEl = slideEl?.querySelector('[data-fc-actions]');
      if (actionsEl) {
        actionsEl.innerHTML = renderRatedNote(slideId);
        refreshIcons(actionsEl);
      }

      trackTimeout(() => {
        scrollToNextSlide(slideEl);
      }, 620);
      // Trả thẻ về chỗ cũ sau khi đã lướt qua, để kéo ngược lên vẫn xem lại được.
      trackTimeout(() => {
        if (cardEl) resetSwipeCard(cardEl);
      }, 1300);
    } catch (err) {
      if (cardEl) resetSwipeCard(cardEl);
      notifyToast(err?.message || 'Không thể lưu tiến độ thẻ.', 'error');
    } finally {
      inFlightIds.delete(idKey);
      buttons.forEach((btn) => {
        btn.disabled = false;
      });
    }
  }

  async function handleTriggerHighlighter(btnEl) {
    const hlId = String(btnEl?.getAttribute('data-book-hl-id') ?? '').trim();
    const hlText = btnEl?.getAttribute('data-hl-text') || '';
    if (!hlId || inFlightIds.has(hlId)) return;

    const item = bookHighlights.find((b) => String(b?.id ?? '') === hlId);
    if (!item) return;

    const slideEl = btnEl.closest('.study-reel-slide');
    if (item.isHighlighted) {
      scrollToNextSlide(slideEl);
      return;
    }

    const inkEl = slideEl?.querySelector('[data-study-hl-ink]');
    const stampEl = slideEl?.querySelector('[data-study-book-stamp]');
    const labelEl = btnEl.querySelector('[data-study-hl-btn-label]');

    if (inkEl) inkEl.classList.add('active');
    inFlightIds.add(hlId);
    btnEl.disabled = true;

    try {
      const res = await markBookHighlighted(item, hlText, {
        userId: getUserId(),
        nowDate: new Date(),
      });
      if (!isMounted) return;

      const idx = bookHighlights.findIndex((b) => String(b?.id ?? '') === String(res.highlight.id));
      if (idx !== -1) bookHighlights[idx] = res.highlight;
      mergeDailyLogIntoState(res.dailyLog);
      updateHeaderStatsDom();

      markSlideDone(slideEl?.getAttribute('data-slide-id'), 'book');
      hapticTap(20);
      if (labelEl) labelEl.textContent = 'Đã lưu, lướt tiếp';

      trackTimeout(() => {
        if (stampEl) {
          stampEl.classList.remove('hidden');
          stampEl.classList.add('study-stamp-active');
        }
        spawnXpFloat(res.xpAwarded, btnEl);
        spawnConfetti(btnEl);
      }, 280);

      trackTimeout(() => {
        scrollToNextSlide(slideEl);
      }, 1150);
    } catch (err) {
      if (inkEl) inkEl.classList.remove('active');
      notifyToast(err?.message || 'Không thể lưu dấu bút dạ quang.', 'error');
    } finally {
      inFlightIds.delete(hlId);
      if (isMounted) btnEl.disabled = false;
    }
  }

  async function handleReflexOption(optBtn) {
    const slideEl = optBtn?.closest('.study-reel-slide');
    if (!slideEl || slideEl.dataset.reflexResolved === 'true') return;

    const isCorrect = optBtn.getAttribute('data-correct') === 'true';
    const comboEl = slideEl.querySelector('[data-study-reflex-combo]');

    if (isCorrect) {
      slideEl.dataset.reflexResolved = 'true';
      stopReflexCountdown();
      reflexCombo += 1;
      markSlideDone(slideEl.getAttribute('data-slide-id'), 'reflex');
      hapticTap(20);

      optBtn.className =
        'min-h-[56px] px-4 py-2.5 rounded-[6px] bg-[#CCFF00] border-2 border-[#CCFF00] text-black text-[16px] font-extrabold transition-all break-words';
      if (comboEl) {
        comboEl.textContent = `Đúng liền ${reflexCombo}${reflexCombo >= 2 ? ' 🔥' : ''}`;
      }

      spawnXpFloat(30, optBtn);
      spawnConfetti(optBtn);

      const expEl = slideEl.querySelector('[data-study-reflex-explanation]');
      if (expEl) {
        expEl.classList.remove('hidden');
      }

      recordReflexPass(reflexCombo, { userId: getUserId(), nowDate: new Date() })
        .then((res) => {
          if (!isMounted) return;
          mergeDailyLogIntoState(res.dailyLog);
          updateHeaderStatsDom();
          updateClosingDom();
        })
        .catch(() => {});

      trackTimeout(() => {
        scrollToNextSlide(slideEl);
      }, expEl ? 1400 : 650);
    } else {
      reflexCombo = 0;
      if (comboEl) comboEl.textContent = 'Thử lại nhé';
      optBtn.classList.remove('study-shake', 'border-zinc-800');
      void optBtn.offsetWidth;
      optBtn.classList.add('border-rose-500', 'bg-rose-500/20', 'text-rose-300', 'study-shake');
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
      rebuildQueue();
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
    activeFocusId = null;
    reconcileSelectedBook();
    rebuildQueue();
    render();
    const feed = container.querySelector('#study-view-feed');
    if (feed) feed.scrollTop = 0;
    const vault = container.querySelector('#study-view-vault');
    if (vault) vault.scrollTop = 0;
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
      rebuildQueue();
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
      rebuildQueue();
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
      rebuildQueue();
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
      rebuildQueue();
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

    if (target.closest('[data-study-rebuild-reels]')) {
      activeFocusId = null;
      rebuildQueue();
      render();
      const feed = container.querySelector('#study-view-feed');
      if (feed) feed.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // 3D Holo Flip
    const revealBtn = target.closest('[data-study-reveal]');
    const holoCard = revealBtn
      ? revealBtn.closest('.study-reel-slide')?.querySelector('[data-study-holo-card]')
      : target.closest('[data-study-holo-card]');
    if (holoCard) {
      const slideId = holoCard.getAttribute('data-slide-id');
      if (slideId) {
        const nextFlipped = !flippedCardSlideIds.has(slideId);
        if (nextFlipped) flippedCardSlideIds.add(slideId);
        else flippedCardSlideIds.delete(slideId);
        holoCard.classList.toggle('is-flipped', nextFlipped);
        holoCard.querySelector('[data-holo-front]')?.toggleAttribute('inert', nextFlipped);
        holoCard.querySelector('[data-holo-back]')?.toggleAttribute('inert', !nextFlipped);
        hapticTap();
        // Chỉ cho tự chấm điểm sau khi đã xem nghĩa.
        const slideEl = holoCard.closest('.study-reel-slide');
        slideEl?.querySelector('[data-study-reveal]')?.classList.toggle('hidden', nextFlipped);
        slideEl?.querySelector('[data-study-rate-row]')?.classList.toggle('hidden', !nextFlipped);
      }
      return;
    }

    const nextBtn = target.closest('[data-study-next]');
    if (nextBtn) {
      scrollToNextSlide(nextBtn.closest('.study-reel-slide'));
      return;
    }

    const fcRateBtn = target.closest('[data-study-fc-rate]');
    if (fcRateBtn) {
      const cardId = fcRateBtn.getAttribute('data-card-id');
      const rating = fcRateBtn.getAttribute('data-study-fc-rate') === 'again' ? 'again' : 'master';
      handleRateFlashcard(cardId, rating, fcRateBtn);
      return;
    }

    const hlBtn = target.closest('[data-study-trigger-hl]');
    if (hlBtn) {
      handleTriggerHighlighter(hlBtn);
      return;
    }

    const reflexOpt = target.closest('[data-study-reflex-opt]');
    if (reflexOpt) {
      handleReflexOption(reflexOpt);
      return;
    }

    const reflexRetry = target.closest('[data-study-reflex-retry]');
    if (reflexRetry) {
      const slideEl = reflexRetry.closest('.study-reel-slide');
      if (slideEl) startReflexCountdown(slideEl);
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
      activeFocusId = focusBtn.getAttribute('data-study-focus-item');
      activeView = 'feed';
      rebuildQueue();
      render();
      const feed = container.querySelector('#study-view-feed');
      if (feed) feed.scrollTo({ top: 0, behavior: 'auto' });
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

  const onPointerMove = (e) => {
    // Nghiêng thẻ theo con trỏ chỉ dành cho chuột; trên điện thoại ngón tay dùng để vuốt.
    if (e.pointerType !== 'mouse' || e.buttons || prefersReducedMotion()) return;
    if (e.target?.closest?.('[data-action="edit"]')) return;
    const card = e.target?.closest?.('[data-study-holo-card]');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    card.style.transform = `perspective(900px) rotateX(${(0.5 - y) * 12}deg) rotateY(${(x - 0.5) * 12}deg)`;
    card.style.setProperty('--mx', `${x * 100}%`);
    card.style.setProperty('--my', `${y * 100}%`);
  };

  const onPointerOut = (e) => {
    const card = e.target?.closest?.('[data-study-holo-card]');
    if (!card) return;
    if (e.relatedTarget && card.contains(e.relatedTarget)) return;
    if (e.pointerType === 'mouse' && !card.classList.contains('is-dragging') && !inFlightIds.has(String(card.closest('[data-card-id]')?.dataset.cardId || ''))) {
      card.style.transform = '';
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && modalOpen) {
      closeModal();
    }
  };

  container.addEventListener('click', onClick);
  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('submit', onSubmit);
  container.addEventListener('pointermove', onPointerMove);
  container.addEventListener('pointerout', onPointerOut);
  const unbindSwipe = bindSwipeCards(container, {
    selector: '[data-study-holo-card]',
    canSwipe: (card) => {
      const slideId = card.getAttribute('data-slide-id');
      return flippedCardSlideIds.has(slideId) && !doneSlides.has(slideId);
    },
    onCommit: (card, side) => {
      const rating = side === 'right' ? 'master' : 'again';
      const slideEl = card.closest('.study-reel-slide');
      handleRateFlashcard(slideEl?.dataset.cardId, rating, slideEl?.querySelector(`[data-study-fc-rate="${rating}"]`));
    },
  });
  document.addEventListener('keydown', onKeyDown);

  refreshData();

  return () => {
    isMounted = false;
    disconnectReflexObserver();
    unbindSwipe();
    activeTimers.forEach((id) => window.clearTimeout(id));
    activeTimers.clear();
    activeFxNodes.forEach((node) => node.remove());
    activeFxNodes.clear();
    container.removeEventListener('click', onClick);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('submit', onSubmit);
    container.removeEventListener('pointermove', onPointerMove);
    container.removeEventListener('pointerout', onPointerOut);
    document.removeEventListener('keydown', onKeyDown);
  };
}
