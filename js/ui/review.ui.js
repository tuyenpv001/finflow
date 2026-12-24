/**
 * Sổ Đánh Giá — Independent Life OS App (V2 Interactive FX).
 * "Có nên mua không?" (tra cứu ra câu trả lời ngay), chồng thẻ món vừa mua bên FinFlow để vuốt chấm,
 * món dùng lại nhiều nhất, lọc theo loại/kết luận, form thêm/sửa/xóa và vòng quay "Chọn giúp".
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { setGlance } from '../core/os-glance.js';
import { escapeHtml, refreshIcons } from './components.ui.js';
import { bindSwipeCards, flySwipeCard, hapticTap } from './swipe.ui.js';
import {
  REVIEW_DOMAINS,
  REVIEW_VERDICTS,
  REVIEW_DOMAIN_LABELS,
  formatReviewPrice,
  computeReviewStats,
  filterPersonalReviews,
  extractUnreviewedFinFlowItems,
  findPurchaseAnswer,
  getRoulettePool,
  rankFavoriteReviews,
} from '../rules/review.rules.js';

const DOMAIN_PILLS = [
  { key: 'all', label: 'Tất cả' },
  { key: REVIEW_DOMAINS.FOOD, label: '🍜 Món ăn / Quán' },
  { key: REVIEW_DOMAINS.PRODUCT, label: '📦 Sản phẩm' },
  { key: REVIEW_DOMAINS.PLACE, label: '📍 Địa điểm' },
];

const CONFETTI_COLORS = ['#10b981', '#f59e0b', '#6366f1', '#f43f5e'];

function getDomainLabel(domain) {
  return REVIEW_DOMAIN_LABELS[domain] || REVIEW_DOMAIN_LABELS.product;
}

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/**
 * Mount Sổ Đánh Giá V2 UI into container.
 * @param {HTMLElement} container
 * @param {{
 *   getState?: () => object | null,
 *   onCreateReview?: (payload: object) => Promise<object>,
 *   onUpdateReview?: (reviewId: string, updates: object) => Promise<object>,
 *   onIncrementReviewUses?: (reviewId: string) => Promise<object>,
 *   onDeleteReview?: (reviewId: string) => Promise<boolean>,
 *   showToast?: (msg: string | object, type?: string) => void,
 *   switchApp?: (appKey: string) => void,
 *   openOsSwitcher?: () => void
 * }} [ctx={}]
 * @returns {() => void} Cleanup function called by OS Shell on app unmount.
 */
export function mountReviewApp(container, ctx = {}) {
  if (!container) return () => {};

  const getState = typeof ctx.getState === 'function' ? ctx.getState : () => ({});

  let isMounted = true;
  let audioCtx = null;
  let verdictFilter = 'all';
  let domainFilter = 'all';
  let searchQuery = '';
  let pickedVerdict = REVIEW_VERDICTS.REPEAT;
  let editingReviewId = null;
  let isSavingForm = false;
  let isSpinning = false;
  let rouletteDomain = 'all';
  const skippedItemIds = [];

  const inFlightQuickIds = new Set();
  const inFlightUseIds = new Set();
  const activeTimers = new Set();
  const activeFxNodes = new Set();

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

  function playSfx(type) {
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtx) {
        audioCtx = new AudioCtor();
      }
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const t = audioCtx.currentTime;

      if (type === 'tick') {
        osc.frequency.setValueAtTime(620, t);
        gain.gain.setValueAtTime(0.04, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
        osc.start(t);
        osc.stop(t + 0.04);
      } else if (type === 'stamp') {
        osc.frequency.setValueAtTime(520, t);
        osc.frequency.setValueAtTime(880, t + 0.07);
        gain.gain.setValueAtTime(0.1, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        osc.start(t);
        osc.stop(t + 0.28);
      } else if (type === 'avoid') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(190, t);
        gain.gain.setValueAtTime(0.08, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.start(t);
        osc.stop(t + 0.2);
      }
    } catch {
      // Ignore Web Audio blocks when AudioContext cannot initialize.
    }
  }

  function getCoords(eventOrOrigin) {
    const fallbackX = typeof window !== 'undefined' ? window.innerWidth / 2 : 180;
    const fallbackY = typeof window !== 'undefined' ? window.innerHeight / 2 : 300;
    if (!eventOrOrigin) return { x: fallbackX, y: fallbackY };
    if (typeof eventOrOrigin.clientX === 'number' && typeof eventOrOrigin.clientY === 'number') {
      if (eventOrOrigin.clientX > 0 || eventOrOrigin.clientY > 0) {
        return { x: eventOrOrigin.clientX, y: eventOrOrigin.clientY };
      }
    }
    if (typeof eventOrOrigin.getBoundingClientRect === 'function') {
      const rect = eventOrOrigin.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return { x: fallbackX, y: fallbackY };
  }

  function floatTag(text, bgClass, origin) {
    if (prefersReducedMotion()) return;
    const { x, y } = getCoords(origin);
    const el = document.createElement('div');
    el.className = `xp-float px-2.5 py-1 rounded-[6px] ${bgClass} font-mono-num text-[13px] font-extrabold shadow-lg whitespace-nowrap`;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${Math.max(48, y - 12)}px`;
    appendFxNode(el, 820);
  }

  function burstParticles(origin, count = 20) {
    if (prefersReducedMotion()) return;
    const { x, y } = getCoords(origin);
    for (let i = 0; i < count; i += 1) {
      const p = document.createElement('div');
      const size = Math.random() * 6 + 4;
      p.className = 'particle';
      p.style.width = `${size}px`;
      p.style.height = `${size}px`;
      p.style.backgroundColor = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
      p.style.left = `${x}px`;
      p.style.top = `${y}px`;
      appendFxNode(p, 760);

      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * 80 + 30;
      window.requestAnimationFrame(() => {
        if (!isMounted) return;
        p.style.transform = `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist - 20}px) rotate(${Math.random() * 360}deg)`;
        p.style.opacity = '0';
      });
    }
  }

  function showStampOverlay(verdict) {
    if (prefersReducedMotion()) return;
    const isRep = verdict === REVIEW_VERDICTS.REPEAT;
    const isAvo = verdict === REVIEW_VERDICTS.AVOID;
    const el = document.createElement('div');
    el.className = `stamp-overlay px-5 py-2.5 rounded-[6px] border-4 font-mono-num text-2xl font-extrabold uppercase tracking-widest shadow-2xl whitespace-nowrap ${
      isRep
        ? 'bg-emerald-50 border-emerald-600 text-emerald-700'
        : isAvo
          ? 'bg-rose-50 border-rose-600 text-rose-700'
          : 'bg-slate-100 border-slate-600 text-slate-700'
    }`;
    el.textContent = isRep ? '✓ CHÂN ÁI' : isAvo ? '✕ NÉ GẤP' : '• ĐÃ LƯU';
    appendFxNode(el, 980);
  }

  function getSnapshot() {
    const state = getState() || {};
    return {
      reviews: Array.isArray(state.personalReviews) ? state.personalReviews : [],
      transactions: Array.isArray(state.transactions) ? state.transactions : [],
      categories: Array.isArray(state.categories) ? state.categories : [],
    };
  }

  container.innerHTML = `
    <div class="app-container flex flex-col h-[100dvh] w-full max-w-md mx-auto overflow-hidden relative bg-[#F1F5F9] text-slate-900 md:border-x md:border-slate-200/80 md:shadow-sm">
      <!-- Top Header (z-30) -->
      <header class="shrink-0 z-30 w-full pt-[env(safe-area-inset-top)] bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div class="w-full pl-2 pr-3 h-14 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1 min-w-0 flex-1">
            ${renderOsSwitcherButton('light')}
            <div class="min-w-0 flex-1">
              <h1 class="text-[16px] font-extrabold tracking-tight text-slate-900 truncate leading-tight">Sổ Đánh Giá</h1>
              <span id="review-header-xp" class="text-[13px] font-bold text-emerald-700 font-mono-num truncate block leading-tight">0 XP</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-review-action="open-roulette"
              class="h-11 px-3 rounded-[6px] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[13px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-transform"
            >
              <i data-lucide="dices" class="w-4 h-4 shrink-0 max-[359px]:hidden"></i>
              <span>Chọn giúp</span>
            </button>
            <button
              type="button"
              data-review-action="open-add"
              class="w-11 h-11 rounded-[6px] bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition-transform"
              aria-label="Thêm đánh giá mới"
              title="Thêm đánh giá"
            >
              <i data-lucide="plus" class="w-5 h-5"></i>
            </button>
          </div>
        </div>
      </header>

      <!-- Scrollable Workspace -->
      <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden px-4 pt-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] space-y-5">
        <!-- 1. Tra trước khi mua -->
        <section class="rounded-[6px] bg-slate-900 p-4 text-white shadow-lg space-y-3">
          <label for="review-search-input" class="block text-[22px] font-extrabold leading-tight">Có nên mua không?</label>
          <div class="relative">
            <i data-lucide="search" class="w-5 h-5 text-slate-500 absolute left-3.5 top-3.5 pointer-events-none"></i>
            <input
              id="review-search-input"
              type="search"
              enterkeyhint="search"
              autocomplete="off"
              placeholder="Tên món, nơi bán"
              class="w-full h-12 pl-11 pr-12 rounded-[6px] bg-white text-slate-900 placeholder-slate-500 text-base focus:outline-none focus:ring-2 focus:ring-emerald-400 [&::-webkit-search-cancel-button]:hidden"
            />
            <button
              id="review-search-clear"
              type="button"
              data-review-action="clear-search"
              class="hidden absolute right-0.5 top-0.5 w-11 h-11 rounded-[6px] text-slate-600 inline-flex items-center justify-center"
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <i data-lucide="x" class="w-5 h-5"></i>
            </button>
          </div>
          <div id="review-answer" class="hidden" aria-live="polite"></div>
          <div id="review-balance"></div>
        </section>

        <!-- 2. Món vừa mua chờ chấm: vuốt trái/phải -->
        <section id="review-finflow-section" class="hidden space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-[17px] font-bold text-slate-900 truncate">Vừa mua, có đáng không?</h2>
            <span id="review-unreviewed-count" class="text-[13px] font-semibold text-slate-600 whitespace-nowrap shrink-0 tabular-nums"></span>
          </div>
          <div id="review-unreviewed-strip"></div>
        </section>

        <!-- Dùng lại nhiều nhất -->
        <section id="review-favorites" class="hidden space-y-2.5"></section>

        <!-- 3. Bộ lọc lĩnh vực -->
        <div id="review-domain-pills" class="flex items-center gap-2 overflow-x-auto no-scrollbar" role="tablist" aria-label="Lọc phân loại đánh giá">
          ${DOMAIN_PILLS.map(
            (pill) => `
              <button
                type="button"
                data-review-domain-filter="${pill.key}"
                class="h-11 px-3.5 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors"
              >
                ${pill.label}
              </button>
            `
          ).join('')}
        </div>

        <!-- 4. Danh sách đánh giá -->
        <section class="space-y-3">
          <div class="flex min-h-[44px] items-center justify-between gap-2">
            <h2 id="review-list-heading" class="text-[17px] font-bold text-slate-900 truncate">Tất cả đánh giá</h2>
            <button
              id="review-clear-filters"
              type="button"
              data-review-action="clear-all-filters"
              class="hidden min-h-[44px] px-2 -mr-2 text-[13px] font-bold text-indigo-700 whitespace-nowrap shrink-0"
            >
              Bỏ lọc
            </button>
          </div>

          <div id="review-list" class="space-y-3"></div>
        </section>
      </main>

      <!-- Modal 1: Bottom Sheet Thêm / Chỉnh sửa Đánh Giá -->
      <div
        id="review-form-modal"
        class="hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-modal-title"
      >
        <div class="animate-sheet w-full max-w-md bg-white rounded-t-[6px] md:rounded-[6px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-4 space-y-4 max-h-[92dvh] overflow-y-auto border border-slate-200 shadow-2xl">
          <div class="flex items-center justify-between gap-2">
            <h3 id="review-modal-title" class="text-lg font-extrabold text-slate-900 truncate">Ghi nhận đánh giá</h3>
            <button
              type="button"
              data-review-action="close-form-modal"
              class="w-11 h-11 rounded-[6px] text-slate-500 hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
              aria-label="Đóng biểu mẫu"
            >
              <i data-lucide="x" class="w-5 h-5"></i>
            </button>
          </div>

          <form id="review-form" class="space-y-3.5">
            <div>
              <label class="block text-[13px] font-bold text-slate-700 mb-1.5">Bạn thấy sao?</label>
              <div class="grid grid-cols-3 gap-2">
                <button type="button" data-review-pick-verdict="repeat" class="h-11 rounded-[6px] text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors">
                  ✓ Chân ái
                </button>
                <button type="button" data-review-pick-verdict="neutral" class="h-11 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors">
                  • Tạm ổn
                </button>
                <button type="button" data-review-pick-verdict="avoid" class="h-11 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors">
                  ✕ Né gấp
                </button>
              </div>
            </div>

            <div>
              <label for="review-inp-name" class="block text-[13px] font-bold text-slate-700 mb-1">Tên món, sản phẩm hoặc nơi chốn</label>
              <input
                id="review-inp-name"
                type="text"
                required
                maxlength="160"
                placeholder="VD: Bún bò cô Ba, Cầu lông Tiến Bộ..."
                class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-slate-900"
              />
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="review-inp-domain" class="block text-[13px] font-bold text-slate-700 mb-1">Phân loại</label>
                <select
                  id="review-inp-domain"
                  class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base bg-white focus:outline-none focus:border-slate-900"
                >
                  <option value="food">Món ăn / Quán</option>
                  <option value="product">Sản phẩm</option>
                  <option value="place">Địa điểm</option>
                </select>
              </div>
              <div>
                <label for="review-inp-price" class="block text-[13px] font-bold text-slate-700 mb-1">Giá tiền (₫)</label>
                <input
                  id="review-inp-price"
                  type="number"
                  min="0"
                  step="any"
                  inputmode="numeric"
                  placeholder="0"
                  class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base tabular-nums focus:outline-none focus:border-slate-900"
                />
              </div>
            </div>

            <div>
              <label for="review-inp-vendor" class="block text-[13px] font-bold text-slate-700 mb-1">Nơi mua / Địa chỉ</label>
              <input
                id="review-inp-vendor"
                type="text"
                maxlength="200"
                placeholder="VD: Shopee, Chợ Thủ Đức..."
                class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-slate-900"
              />
            </div>

            <div>
              <label for="review-inp-note" class="block text-[13px] font-bold text-slate-700 mb-1">Vì sao?</label>
              <textarea
                id="review-inp-note"
                rows="3"
                required
                maxlength="1000"
                placeholder="Một câu để lần sau đọc là nhớ ngay"
                class="w-full p-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-slate-900"
              ></textarea>
            </div>

            <div class="flex gap-2 pt-1">
              <button
                id="review-form-delete"
                type="button"
                class="hidden h-12 px-4 shrink-0 rounded-[6px] bg-rose-50 text-rose-700 text-[15px] font-bold items-center gap-2"
              ><i data-lucide="trash-2" class="w-5 h-5"></i>Xóa</button>
              <button
                id="review-submit-btn"
                type="submit"
                class="flex-1 h-12 rounded-[6px] bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[15px] font-extrabold whitespace-nowrap transition-opacity"
              >
                Đóng dấu
              </button>
            </div>
          </form>
        </div>
      </div>

      <!-- Modal 2: Vòng Quay Slot-Machine "Chọn Giúp" -->
      <div
        id="review-roulette-modal"
        class="hidden fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-[2px] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Chọn giúp từ các món Chân ái"
      >
        <div class="animate-sheet w-full max-w-sm bg-slate-900 text-white border border-slate-700 rounded-[6px] p-4 text-center space-y-4 shadow-2xl">
          <h2 class="text-[22px] font-extrabold">Hôm nay chọn gì?</h2>
          <div id="review-rl-domains" class="flex justify-center gap-2"></div>

          <div class="relative h-[168px] overflow-hidden rounded-[6px] bg-slate-950">
            <div class="absolute inset-x-0 top-1/2 h-14 -translate-y-1/2 border-y-2 border-emerald-400 bg-emerald-400/10"></div>
            <div class="reel-window absolute inset-0"><ul id="review-rl-reel" class="absolute inset-x-0 top-[56px]"></ul></div>
          </div>
          <p id="review-rl-name" class="sr-only" aria-live="assertive"></p>
          <div class="min-h-[64px] space-y-1">
            <p id="review-rl-meta" class="text-[15px] font-semibold text-emerald-300"></p>
            <p id="review-rl-note" class="text-[13px] leading-relaxed text-slate-300 line-clamp-2"></p>
          </div>

          <div class="flex gap-2 pt-1">
            <button
              id="review-btn-spin-again"
              type="button"
              data-review-action="spin-roulette"
              class="flex-1 h-12 rounded-[6px] bg-emerald-500 disabled:opacity-60 text-slate-950 text-[15px] font-extrabold whitespace-nowrap active:scale-95 transition"
            >
              Quay lại
            </button>
            <button
              type="button"
              data-review-action="close-roulette"
              class="h-12 px-5 rounded-[6px] bg-slate-800 text-white text-[15px] font-bold whitespace-nowrap shrink-0"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  const elHeaderXp = container.querySelector('#review-header-xp');
  const elSearchInput = container.querySelector('#review-search-input');
  const elSearchClear = container.querySelector('#review-search-clear');
  const elAnswer = container.querySelector('#review-answer');
  const elBalance = container.querySelector('#review-balance');
  const elFavorites = container.querySelector('#review-favorites');
  const elFormDelete = container.querySelector('#review-form-delete');
  const elRlReel = container.querySelector('#review-rl-reel');
  const elRlDomains = container.querySelector('#review-rl-domains');
  const elFinflowSection = container.querySelector('#review-finflow-section');
  const elUnreviewedCount = container.querySelector('#review-unreviewed-count');
  const elUnreviewedStrip = container.querySelector('#review-unreviewed-strip');
  const elListHeading = container.querySelector('#review-list-heading');
  const elClearFilters = container.querySelector('#review-clear-filters');
  const elReviewList = container.querySelector('#review-list');
  const elFormModal = container.querySelector('#review-form-modal');
  const elModalTitle = container.querySelector('#review-modal-title');
  const elReviewForm = container.querySelector('#review-form');
  const elInpName = container.querySelector('#review-inp-name');
  const elInpDomain = container.querySelector('#review-inp-domain');
  const elInpPrice = container.querySelector('#review-inp-price');
  const elInpVendor = container.querySelector('#review-inp-vendor');
  const elInpNote = container.querySelector('#review-inp-note');
  const elSubmitBtn = container.querySelector('#review-submit-btn');
  const elRouletteModal = container.querySelector('#review-roulette-modal');
  const elRlName = container.querySelector('#review-rl-name');
  const elRlMeta = container.querySelector('#review-rl-meta');
  const elRlNote = container.querySelector('#review-rl-note');
  const elBtnSpinAgain = container.querySelector('#review-btn-spin-again');

  function syncVerdictPickerButtons(v) {
    pickedVerdict = v;
    container.querySelectorAll('[data-review-pick-verdict]').forEach((btn) => {
      const val = btn.getAttribute('data-review-pick-verdict');
      const isSelected = val === pickedVerdict;
      if (!isSelected) {
        btn.className =
          'h-11 rounded-[6px] bg-slate-100 text-slate-600 border border-slate-200 text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors';
      } else if (val === REVIEW_VERDICTS.REPEAT) {
        btn.className =
          'h-11 rounded-[6px] bg-emerald-700 text-white text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors';
      } else if (val === REVIEW_VERDICTS.AVOID) {
        btn.className =
          'h-11 rounded-[6px] bg-rose-600 text-white text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors';
      } else {
        btn.className =
          'h-11 rounded-[6px] bg-slate-800 text-white text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors';
      }
    });
  }

  function renderStats(reviews) {
    const stats = computeReviewStats(reviews);
    if (elHeaderXp) elHeaderXp.textContent = `${stats.xp} XP`;

    const { answer } = renderAnswer(reviews);
    if (!elBalance) return;
    elBalance.classList.toggle('hidden', Boolean(answer));
    if (stats.total === 0) {
      elBalance.innerHTML = '<p class="text-[13px] leading-relaxed text-slate-300">Chấm vài món bạn từng mua, lần sau chỉ cần gõ tên là biết nên mua lại hay né.</p>';
      return;
    }
    const segments = [
      [REVIEW_VERDICTS.REPEAT, 'Chân ái', stats.repeatCount, 'bg-emerald-400'],
      [REVIEW_VERDICTS.NEUTRAL, 'Tạm ổn', stats.neutralCount, 'bg-slate-400'],
      [REVIEW_VERDICTS.AVOID, 'Né gấp', stats.avoidCount, 'bg-rose-400'],
    ];
    elBalance.innerHTML = `
      <div class="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        ${segments
          .filter((s) => s[2] > 0)
          .map((s) => `<span class="${s[3]}" style="flex:${s[2]}"></span>`)
          .join('')}
      </div>
      <div class="mt-2.5 grid grid-cols-3 gap-2">
        ${segments
          .map(([key, label, count, dot]) => {
            const isOn = verdictFilter === key;
            return `
              <button type="button" data-review-verdict-filter="${key}" aria-pressed="${isOn}" class="min-h-[60px] rounded-[6px] border px-3 py-2 text-left active:scale-95 transition ${
                isOn ? 'border-white bg-white/15' : 'border-slate-700 bg-slate-800'
              }">
                <span class="block font-display text-[22px] font-bold leading-none tabular-nums">${count}</span>
                <span class="mt-1 flex items-center gap-1.5 text-[13px] text-slate-200 whitespace-nowrap"><span class="h-2 w-2 rounded-full ${dot}"></span>${label}</span>
              </button>`;
          })
          .join('')}
      </div>
    `;
  }

  /** Trả lời "có nên mua không" bằng chính đánh giá cũ của người dùng. */
  function renderAnswer(reviews) {
    const answer = findPurchaseAnswer(reviews, searchQuery);
    if (!elAnswer) return { answer };
    elAnswer.classList.toggle('hidden', !answer);
    if (!answer) {
      elAnswer.innerHTML = '';
      return { answer };
    }
    const { review, verdict, matchedBy, otherCount } = answer;
    const look = {
      [REVIEW_VERDICTS.REPEAT]: ['Nên mua lại', 'bg-emerald-700', 'thumbs-up'],
      [REVIEW_VERDICTS.NEUTRAL]: ['Tạm ổn, cân nhắc', 'bg-slate-700', 'scale'],
      [REVIEW_VERDICTS.AVOID]: ['Đừng mua', 'bg-rose-700', 'ban'],
    }[verdict];
    const price = formatReviewPrice(review.price);
    elAnswer.innerHTML = `
      <button type="button" data-review-edit="${escapeHtml(review.id)}" class="animate-card w-full rounded-[6px] ${look[1]} p-4 text-left text-white">
        <span class="flex items-center gap-2.5 text-[22px] font-extrabold leading-tight"><i data-lucide="${look[2]}" class="w-6 h-6 shrink-0"></i>${
          matchedBy === 'vendor' ? 'Từng mua ở đây' : look[0]
        }</span>
        <span class="mt-2 block text-[15px] font-bold break-words">${escapeHtml(review.itemName)}${matchedBy === 'vendor' ? `: ${look[0].toLowerCase()}` : ''}</span>
        ${review.prosConsNote ? `<span class="mt-0.5 block text-[15px] leading-snug break-words line-clamp-3">${escapeHtml(review.prosConsNote)}</span>` : ''}
        <span class="mt-2 block text-[13px]">${escapeHtml([review.vendorOrLocation, price].filter(Boolean).join(' · '))}${
          otherCount > 0 ? ` · còn ${otherCount} đánh giá khác bên dưới` : ''
        }</span>
      </button>
    `;
    refreshIcons(elAnswer);
    return { answer };
  }

  function renderFavorites(reviews) {
    if (!elFavorites) return;
    const hasFilter = verdictFilter !== 'all' || domainFilter !== 'all' || searchQuery.trim().length > 0;
    const favorites = hasFilter ? [] : rankFavoriteReviews(reviews, 6);
    elFavorites.classList.toggle('hidden', favorites.length < 2);
    if (favorites.length < 2) {
      elFavorites.innerHTML = '';
      return;
    }
    elFavorites.innerHTML = `
      <h2 class="text-[17px] font-bold text-slate-900">Dùng lại nhiều nhất</h2>
      <div class="-mx-4 flex gap-3 overflow-x-auto no-scrollbar px-4 pb-1">
        ${favorites
          .map(
            (r, idx) => `
              <button type="button" data-review-edit="${escapeHtml(r.id)}" class="w-[148px] shrink-0 rounded-[6px] p-3.5 text-left shadow-sm active:scale-[0.98] transition ${
                idx === 0 ? 'bg-emerald-800 text-white' : 'border border-slate-200 bg-white text-slate-900'
              }">
                <span class="block font-display text-[32px] font-bold leading-none tabular-nums">${Number(r.usesCount)}<span class="ml-1 font-sans text-[13px] font-semibold">lần</span></span>
                <span class="mt-3 block min-h-[40px] text-[15px] font-bold leading-snug line-clamp-2 break-words">${escapeHtml(r.itemName)}</span>
                <span class="mt-1 block truncate text-[13px] ${idx === 0 ? 'text-emerald-50' : 'text-slate-600'}">${escapeHtml(r.vendorOrLocation || getDomainLabel(r.domain))}</span>
              </button>`
          )
          .join('')}
      </div>
    `;
  }

  function renderDomainPills() {
    container.querySelector('#review-domain-pills')?.classList.toggle('hidden', getSnapshot().reviews.length === 0);
    container.querySelectorAll('[data-review-domain-filter]').forEach((btn) => {
      const key = btn.getAttribute('data-review-domain-filter');
      const isActive = key === domainFilter;
      btn.className = isActive
        ? 'h-11 px-3.5 rounded-[6px] bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors'
        : 'h-11 px-3.5 rounded-[6px] bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors';
    });
  }

  function getCurrentUnreviewedItems() {
    const { transactions, reviews, categories } = getSnapshot();
    return extractUnreviewedFinFlowItems(transactions, reviews, categories, 20);
  }

  function getDeckItems() {
    const items = getCurrentUnreviewedItems();
    const rank = (item) => skippedItemIds.lastIndexOf(item.id);
    return [...items].sort((a, b) => rank(a) - rank(b));
  }

  function renderUnreviewedStrip() {
    if (!elFinflowSection || !elUnreviewedStrip || !elUnreviewedCount) return;
    const items = getDeckItems();
    // Đang tra cứu thì nhường chỗ cho kết quả.
    const isHidden = items.length === 0 || searchQuery.trim().length > 0;
    elFinflowSection.classList.toggle('hidden', isHidden);
    if (isHidden) {
      elUnreviewedStrip.innerHTML = '';
      return;
    }
    elUnreviewedCount.textContent = `còn ${items.length} món`;

    const top = items[0];
    const safeId = escapeHtml(top.id);
    const disabled = inFlightQuickIds.size > 0 ? 'disabled' : '';
    const peeks = items
      .slice(1, 3)
      .map(
        (item, i) =>
          `<div class="absolute inset-x-0 bottom-0 top-0 rounded-[6px] border border-slate-200 bg-white shadow-sm" style="transform:translateY(${(i + 1) * 8}px) scale(${1 - (i + 1) * 0.04});z-index:${2 - i}" aria-hidden="true">${
            i === 0
              ? `<div class="p-4"><p class="text-[13px] text-slate-600">${escapeHtml(getDomainLabel(item.domain))}</p><p class="mt-1 text-[22px] font-extrabold leading-snug text-slate-900 line-clamp-2 break-words">${escapeHtml(item.itemName)}</p></div>`
              : ''
          }</div>`
      )
      .join('');

    elUnreviewedStrip.innerHTML = `
      <div class="relative mb-5">
        ${peeks}
        <div data-review-deck-card="${safeId}" class="swipe-card relative z-10 flex min-h-[172px] cursor-grab flex-col justify-between rounded-[6px] border border-slate-200 bg-white p-4 shadow-md">
          <span class="swipe-stamp swipe-stamp-right !top-auto bottom-4 bg-white text-emerald-700" aria-hidden="true">CHÂN ÁI</span>
          <span class="swipe-stamp swipe-stamp-left !top-auto bottom-4 bg-white text-rose-700" aria-hidden="true">NÉ GẤP</span>
          <div>
            <p class="text-[13px] text-slate-600">${escapeHtml(getDomainLabel(top.domain))}</p>
            <p class="mt-1 text-[22px] font-extrabold leading-snug text-slate-900 line-clamp-2 break-words">${escapeHtml(top.itemName)}</p>
            <p class="mt-1 text-[15px] text-slate-700"><span class="font-bold tabular-nums">${escapeHtml(formatReviewPrice(top.price) || 'Chưa rõ giá')}</span>${
              top.vendorOrLocation ? ` · ${escapeHtml(top.vendorOrLocation)}` : ''
            }</p>
          </div>
          <div class="mt-3 flex items-center justify-between text-[13px] font-semibold">
            <button type="button" data-review-finflow-open="${safeId}" class="min-h-[44px] -ml-2 px-2 text-indigo-700">Viết lý do</button>
            ${items.length > 1 ? `<button type="button" data-review-skip="${safeId}" class="min-h-[44px] -mr-2 px-2 text-slate-600">Để sau</button>` : ''}
          </div>
        </div>
      </div>
      <div class="grid grid-cols-3 gap-2">
        ${[
          ['avoid', 'x', 'Né gấp', 'bg-rose-50 text-rose-700 border-rose-200'],
          ['neutral', 'minus', 'Tạm ổn', 'bg-white text-slate-700 border-slate-300'],
          ['repeat', 'thumbs-up', 'Chân ái', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
        ]
          .map(
            ([verdict, icon, label, cls]) => `
              <button type="button" data-review-quick-stamp="${safeId}" data-review-quick-verdict="${verdict}" ${disabled} class="h-12 rounded-[6px] border ${cls} text-[15px] font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition disabled:opacity-60"><i data-lucide="${icon}" class="w-4 h-4"></i>${label}</button>`
          )
          .join('')}
      </div>
    `;
    refreshIcons(elUnreviewedStrip);
  }

  function renderReviewList() {
    const { reviews } = getSnapshot();
    renderStats(reviews);
    renderFavorites(reviews);
    renderDomainPills();

    const filtered = filterPersonalReviews(reviews, {
      verdict: verdictFilter,
      domain: domainFilter,
      query: searchQuery,
    });

    const hasFilter =
      verdictFilter !== 'all' || domainFilter !== 'all' || searchQuery.trim().length > 0;
    if (elClearFilters) elClearFilters.classList.toggle('hidden', !hasFilter);
    if (elSearchClear) elSearchClear.classList.toggle('hidden', searchQuery.trim().length === 0);
    if (elListHeading) elListHeading.textContent = hasFilter ? `${filtered.length} kết quả` : 'Tất cả đánh giá';

    if (!elReviewList) return;

    if (!filtered.length) {
      elReviewList.innerHTML = hasFilter
        ? `
          <div class="bg-white rounded-[6px] p-6 border border-slate-200 text-center space-y-3">
            <p class="text-[14px] text-slate-600">Chưa có đánh giá nào khớp bộ lọc hiện tại.</p>
            <button
              type="button"
              data-review-action="clear-all-filters"
              class="h-11 px-3.5 rounded-[6px] bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap inline-flex items-center gap-1.5"
            >
              Xem tất cả đánh giá
            </button>
          </div>
        `
        : `
          <div class="bg-white rounded-[6px] p-6 border border-slate-200 text-center space-y-3">
            <p class="text-[15px] font-bold text-slate-800">Sổ đánh giá của bạn đang trống</p>
            <p class="text-[14px] text-slate-500">Lưu lại món ngon, sản phẩm bền đẹp hoặc địa điểm cần né để khỏi quên lần sau.</p>
            <button
              type="button"
              data-review-action="open-add"
              class="h-12 px-5 rounded-[6px] bg-slate-900 text-white text-[15px] font-bold whitespace-nowrap inline-flex items-center gap-1.5 active:scale-95 transition-transform"
            >
              <i data-lucide="plus" class="w-4 h-4"></i>
              <span>Thêm đánh giá đầu tiên</span>
            </button>
          </div>
        `;
      refreshIcons(elReviewList);
      return;
    }

    elReviewList.innerHTML = filtered
      .map((r) => {
        const isRep = r.verdict === REVIEW_VERDICTS.REPEAT;
        const isAvo = r.verdict === REVIEW_VERDICTS.AVOID;
        const [stampText, stampCls] = isRep
          ? ['Chân ái', 'text-emerald-700']
          : isAvo
            ? ['Né gấp', 'text-rose-700']
            : ['Tạm ổn', 'text-slate-600'];

        const safeId = escapeHtml(r.id);
        const safeName = escapeHtml(r.itemName || '');
        const usesCount = Math.max(1, Number(r.usesCount || 1));
        const metaText = [r.vendorOrLocation || getDomainLabel(r.domain), formatReviewPrice(r.price)]
          .filter(Boolean)
          .join(' · ');

        return `
          <article class="animate-card overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-sm">
            <button type="button" data-review-edit="${safeId}" class="block w-full p-4 text-left" aria-label="Xem và sửa ${safeName}">
              <span class="flex items-start justify-between gap-3">
                <span class="min-w-0 text-[17px] font-bold leading-snug text-slate-900 line-clamp-2 break-words">${safeName}</span>
                <span class="ink-stamp shrink-0 ${stampCls}">${stampText}</span>
              </span>
              <span class="mt-1 block text-[13px] text-slate-600 break-words">${escapeHtml(metaText)}</span>
              ${r.prosConsNote ? `<span class="mt-2 block text-[15px] leading-snug text-slate-800 break-words">${escapeHtml(r.prosConsNote)}</span>` : ''}
            </button>
            ${
              isRep
                ? `<div class="flex items-center justify-between gap-2 border-t border-slate-100 pl-4 pr-2">
                    <span class="text-[13px] text-slate-600">Đã dùng <span class="font-bold tabular-nums text-slate-900">${usesCount}</span> lần</span>
                    <button type="button" data-review-increment-use="${safeId}" ${inFlightUseIds.has(r.id) ? 'disabled' : ''} class="h-11 px-2 text-[13px] font-bold text-emerald-700 whitespace-nowrap active:scale-95 transition disabled:opacity-60">Dùng lần nữa</button>
                  </div>`
                : ''
            }
          </article>
        `;
      })
      .join('');

    refreshIcons(elReviewList);
  }

  function renderAll() {
    if (!isMounted) return;
    renderUnreviewedStrip();
    renderReviewList();
    const pending = getCurrentUnreviewedItems().length;
    const total = getSnapshot().reviews.length;
    setGlance('reviews', pending > 0 ? `${pending} món chờ chấm` : total > 0 ? `${total} món đã chấm` : 'Chưa có đánh giá');
  }

  function openFormModal(prefill = null, existingReview = null) {
    if (!elFormModal || !elReviewForm) return;
    elReviewForm.reset();

    if (existingReview) {
      editingReviewId = existingReview.id;
      if (elModalTitle) elModalTitle.textContent = 'Sửa đánh giá';
      if (elSubmitBtn) elSubmitBtn.textContent = 'Cập nhật';
      syncVerdictPickerButtons(existingReview.verdict || REVIEW_VERDICTS.REPEAT);
      if (elInpName) elInpName.value = existingReview.itemName || '';
      if (elInpDomain) elInpDomain.value = existingReview.domain || REVIEW_DOMAINS.FOOD;
      if (elInpPrice) elInpPrice.value = existingReview.price > 0 ? String(existingReview.price) : '';
      if (elInpVendor) elInpVendor.value = existingReview.vendorOrLocation || '';
      if (elInpNote) elInpNote.value = existingReview.prosConsNote || '';
    } else {
      editingReviewId = null;
      if (elModalTitle) elModalTitle.textContent = 'Ghi nhận đánh giá';
      if (elSubmitBtn) elSubmitBtn.textContent = 'Đóng dấu';
      syncVerdictPickerButtons(REVIEW_VERDICTS.REPEAT);
      if (prefill) {
        if (elInpName) elInpName.value = prefill.itemName || '';
        if (elInpDomain) elInpDomain.value = prefill.domain || REVIEW_DOMAINS.PRODUCT;
        if (elInpPrice) elInpPrice.value = prefill.price > 0 ? String(prefill.price) : '';
        if (elInpVendor) elInpVendor.value = prefill.vendorOrLocation || '';
      }
    }

    elFormDelete?.classList.toggle('hidden', !existingReview);
    elFormDelete?.classList.toggle('inline-flex', Boolean(existingReview));
    elFormModal.classList.remove('hidden');
    // Khi sửa thì không bật bàn phím ngay, để đọc lại trước.
    if (!existingReview) (prefill ? elInpNote : elInpName)?.focus();
  }

  function closeFormModal() {
    if (!elFormModal) return;
    elFormModal.classList.add('hidden');
    editingReviewId = null;
  }

  function openRouletteModal() {
    if (!elRouletteModal) return;
    const { reviews } = getSnapshot();
    // Đang lọc theo loại nào thì quay trong loại đó, nếu loại đó có món Chân ái.
    rouletteDomain = getRoulettePool(reviews, domainFilter).length > 0 ? domainFilter : 'all';
    elRouletteModal.classList.remove('hidden');
    renderRouletteDomains();
    spinRoulette();
  }

  function closeRouletteModal() {
    if (!elRouletteModal) return;
    elRouletteModal.classList.add('hidden');
    isSpinning = false;
  }

  function renderRouletteDomains() {
    if (!elRlDomains) return;
    const { reviews } = getSnapshot();
    const options = [
      ['all', 'Tất cả'],
      [REVIEW_DOMAINS.FOOD, 'Món ăn'],
      [REVIEW_DOMAINS.PRODUCT, 'Đồ dùng'],
      [REVIEW_DOMAINS.PLACE, 'Chỗ chơi'],
    ].filter(([key]) => key === 'all' || getRoulettePool(reviews, key).length > 0);
    elRlDomains.classList.toggle('hidden', options.length < 3);
    elRlDomains.innerHTML = options
      .map(
        ([key, label]) =>
          `<button type="button" data-review-roulette-domain="${key}" aria-pressed="${key === rouletteDomain}" class="h-11 px-3 rounded-[6px] text-[13px] font-bold whitespace-nowrap ${
            key === rouletteDomain ? 'bg-white text-slate-900' : 'bg-slate-800 text-slate-200'
          }">${label}</button>`
      )
      .join('');
  }

  function setSpinButton(label, disabled) {
    if (!elBtnSpinAgain) return;
    elBtnSpinAgain.disabled = disabled;
    elBtnSpinAgain.textContent = label;
  }

  /** Trục quay: dựng một dải tên, trượt chậm dần rồi dừng đúng ở món được chọn. */
  function spinRoulette(triggerEl = null) {
    if (isSpinning || !isMounted || !elRlReel) return;
    const pool = getRoulettePool(getSnapshot().reviews, rouletteDomain);
    if (elRlMeta) elRlMeta.textContent = '';
    if (elRlNote) elRlNote.textContent = '';
    if (elRlName) elRlName.textContent = '';

    const rowHtml = (name) =>
      `<li class="flex h-14 items-center justify-center px-4 text-[20px] font-extrabold text-white"><span class="truncate">${escapeHtml(name)}</span></li>`;

    if (!pool.length) {
      elRlReel.style.transition = 'none';
      elRlReel.style.transform = 'none';
      elRlReel.innerHTML = rowHtml('Chưa có món nào');
      if (elRlNote) elRlNote.textContent = 'Chấm Chân ái ít nhất một món, tôi sẽ chọn giúp từ danh sách đó.';
      setSpinButton('Quay', true);
      return;
    }

    const pick = pool[Math.floor(Math.random() * pool.length)];
    const rows = 22;
    const names = Array.from({ length: rows }, (_, i) => pool[(i + Math.floor(Math.random() * pool.length)) % pool.length].itemName);
    names.push(pick.itemName, pool[Math.floor(Math.random() * pool.length)].itemName);
    const duration = prefersReducedMotion() ? 0 : 2200;

    isSpinning = true;
    setSpinButton('Đang quay', true);
    elRlReel.innerHTML = names.map(rowHtml).join('');
    elRlReel.style.transition = 'none';
    elRlReel.style.transform = 'translateY(0)';
    void elRlReel.offsetHeight;
    elRlReel.style.transition = `transform ${duration}ms cubic-bezier(0.12, 0.8, 0.16, 1)`;
    elRlReel.style.transform = `translateY(-${rows * 56}px)`;
    [60, 140, 230, 340, 480, 660, 900, 1220].forEach((ms) => {
      if (ms < duration) trackTimeout(() => isSpinning && playSfx('tick'), ms);
    });

    trackTimeout(() => {
      if (!isSpinning) return;
      isSpinning = false;
      setSpinButton('Quay lần nữa', false);
      if (elRlName) elRlName.textContent = pick.itemName;
      if (elRlMeta) {
        elRlMeta.textContent = [pick.vendorOrLocation, formatReviewPrice(pick.price)].filter(Boolean).join(' · ');
      }
      if (elRlNote) elRlNote.textContent = pick.prosConsNote || '';
      hapticTap(30);
      playSfx('stamp');
      burstParticles(elRlReel.parentElement || triggerEl, 24);
    }, duration + 40);
  }

  async function handleQuickStamp(finflowId, verdict, triggerEl) {
    if (inFlightQuickIds.has(finflowId) || typeof ctx.onCreateReview !== 'function') return;
    const item = getCurrentUnreviewedItems().find((x) => x.id === finflowId);
    if (!item) return;

    inFlightQuickIds.add(finflowId);
    const deckCard = elUnreviewedStrip?.querySelector('[data-review-deck-card]');
    if (deckCard && !prefersReducedMotion() && verdict !== REVIEW_VERDICTS.NEUTRAL) {
      flySwipeCard(deckCard, verdict === REVIEW_VERDICTS.REPEAT ? 'right' : 'left');
    }
    elUnreviewedStrip?.querySelectorAll('[data-review-quick-stamp]').forEach((btn) => {
      btn.disabled = true;
    });

    const defaultNote =
      verdict === REVIEW_VERDICTS.REPEAT
        ? 'Đáng tiền, sẽ mua lại.'
        : verdict === REVIEW_VERDICTS.AVOID
          ? 'Không đáng tiền, không mua lại.'
          : 'Dùng được, không có gì đặc biệt.';

    try {
      await ctx.onCreateReview({
        itemName: item.itemName,
        domain: item.domain,
        verdict,
        price: item.price,
        vendorOrLocation: item.vendorOrLocation,
        prosConsNote: defaultNote,
        usesCount: 1,
      });
      if (!isMounted) return;
      playSfx(verdict === REVIEW_VERDICTS.AVOID ? 'avoid' : 'stamp');
      if (verdict === REVIEW_VERDICTS.REPEAT) burstParticles(triggerEl, 18);
      floatTag('+15 XP', 'bg-emerald-500 text-slate-950', triggerEl);
      renderAll();
    } catch {
      // Error toast is handled by app.js.
    } finally {
      inFlightQuickIds.delete(finflowId);
      if (isMounted) renderUnreviewedStrip();
    }
  }

  async function handleIncrementUse(reviewId, triggerEl) {
    if (inFlightUseIds.has(reviewId) || typeof ctx.onIncrementReviewUses !== 'function') return;
    inFlightUseIds.add(reviewId);
    renderReviewList();

    try {
      await ctx.onIncrementReviewUses(reviewId);
      if (!isMounted) return;
      playSfx('tick');
      burstParticles(triggerEl, 10);
      hapticTap();
      floatTag('+1 lần', 'bg-emerald-700 text-white', triggerEl);
      renderAll();
    } catch {
      // Error toast is handled by app.js.
    } finally {
      inFlightUseIds.delete(reviewId);
      if (isMounted) renderReviewList();
    }
  }

  async function handleDelete(reviewId) {
    if (typeof ctx.onDeleteReview !== 'function') return;
    try {
      const deleted = await ctx.onDeleteReview(reviewId);
      if (deleted && isMounted) {
        closeFormModal();
        renderAll();
      }
    } catch {
      // Error toast is handled by app.js.
    }
  }

  const onSearchInput = () => {
    searchQuery = elSearchInput?.value || '';
    renderUnreviewedStrip();
    renderReviewList();
  };
  elSearchInput?.addEventListener('input', onSearchInput);

  const onFormSubmit = async (event) => {
    event.preventDefault();
    if (isSavingForm) return;

    const itemName = (elInpName?.value || '').trim();
    const prosConsNote = (elInpNote?.value || '').trim();
    if (!itemName || !prosConsNote) return;

    const payload = {
      itemName,
      domain: elInpDomain?.value || REVIEW_DOMAINS.FOOD,
      verdict: pickedVerdict,
      price: Math.max(0, Number(elInpPrice?.value || 0) || 0),
      vendorOrLocation: (elInpVendor?.value || '').trim(),
      prosConsNote,
    };

    const isEdit = Boolean(editingReviewId);
    const submitOrigin = elSubmitBtn;
    isSavingForm = true;
    if (elSubmitBtn) {
      elSubmitBtn.disabled = true;
      elSubmitBtn.textContent = 'Đang lưu...';
    }

    try {
      if (isEdit && typeof ctx.onUpdateReview === 'function') {
        await ctx.onUpdateReview(editingReviewId, payload);
      } else if (!isEdit && typeof ctx.onCreateReview === 'function') {
        await ctx.onCreateReview({ ...payload, usesCount: 1 });
      }
      if (!isMounted) return;

      closeFormModal();
      playSfx(payload.verdict === REVIEW_VERDICTS.AVOID ? 'avoid' : 'stamp');
      showStampOverlay(payload.verdict);
      if (payload.verdict === REVIEW_VERDICTS.REPEAT) {
        burstParticles(submitOrigin, 22);
      }
      if (!isEdit) {
        floatTag('+15 XP', 'bg-emerald-500 text-slate-950', submitOrigin);
      }
      renderAll();
    } catch {
      // Error toast is handled by app.js.
    } finally {
      isSavingForm = false;
      if (elSubmitBtn && isMounted) {
        elSubmitBtn.disabled = false;
        elSubmitBtn.textContent = editingReviewId ? 'Cập nhật' : 'Đóng dấu';
      }
    }
  };
  elReviewForm?.addEventListener('submit', onFormSubmit);

  const onContainerClick = (event) => {
    if (event.target === elFormModal) {
      closeFormModal();
      return;
    }
    if (event.target === elRouletteModal) {
      closeRouletteModal();
      return;
    }

    const actionBtn = event.target.closest('[data-review-action]');
    if (actionBtn) {
      const action = actionBtn.getAttribute('data-review-action');
      if (action === 'open-add') {
        openFormModal();
      } else if (action === 'close-form-modal') {
        closeFormModal();
      } else if (action === 'open-roulette') {
        openRouletteModal();
      } else if (action === 'close-roulette') {
        closeRouletteModal();
      } else if (action === 'spin-roulette') {
        spinRoulette(actionBtn);
      } else if (action === 'clear-search') {
        searchQuery = '';
        if (elSearchInput) elSearchInput.value = '';
        renderAll();
        elSearchInput?.focus();
      } else if (action === 'clear-all-filters') {
        verdictFilter = 'all';
        domainFilter = 'all';
        searchQuery = '';
        if (elSearchInput) elSearchInput.value = '';
        renderAll();
      }
      return;
    }

    const verdictCard = event.target.closest('[data-review-verdict-filter]');
    if (verdictCard) {
      const v = verdictCard.getAttribute('data-review-verdict-filter');
      verdictFilter = verdictFilter === v ? 'all' : v;
      renderReviewList();
      return;
    }

    const domainPill = event.target.closest('[data-review-domain-filter]');
    if (domainPill) {
      domainFilter = domainPill.getAttribute('data-review-domain-filter') || 'all';
      renderReviewList();
      return;
    }

    const pickVerdictBtn = event.target.closest('[data-review-pick-verdict]');
    if (pickVerdictBtn) {
      syncVerdictPickerButtons(
        pickVerdictBtn.getAttribute('data-review-pick-verdict') || REVIEW_VERDICTS.REPEAT
      );
      return;
    }

    const finflowOpenBtn = event.target.closest('[data-review-finflow-open]');
    if (finflowOpenBtn) {
      const id = finflowOpenBtn.getAttribute('data-review-finflow-open');
      const item = getCurrentUnreviewedItems().find((x) => x.id === id);
      if (item) openFormModal(item);
      return;
    }

    const skipBtn = event.target.closest('[data-review-skip]');
    if (skipBtn) {
      skippedItemIds.push(skipBtn.getAttribute('data-review-skip'));
      renderUnreviewedStrip();
      return;
    }

    const rouletteDomainBtn = event.target.closest('[data-review-roulette-domain]');
    if (rouletteDomainBtn) {
      if (isSpinning) return;
      rouletteDomain = rouletteDomainBtn.getAttribute('data-review-roulette-domain') || 'all';
      renderRouletteDomains();
      spinRoulette();
      return;
    }

    if (event.target.closest('#review-form-delete')) {
      if (editingReviewId) handleDelete(editingReviewId);
      return;
    }

    const quickStampBtn = event.target.closest('[data-review-quick-stamp]');
    if (quickStampBtn) {
      const id = quickStampBtn.getAttribute('data-review-quick-stamp');
      const verdict = quickStampBtn.getAttribute('data-review-quick-verdict');
      if (id && verdict) handleQuickStamp(id, verdict, quickStampBtn);
      return;
    }

    const useBtn = event.target.closest('[data-review-increment-use]');
    if (useBtn) {
      const id = useBtn.getAttribute('data-review-increment-use');
      if (id) handleIncrementUse(id, useBtn);
      return;
    }

    const editBtn = event.target.closest('[data-review-edit]');
    if (editBtn) {
      const id = editBtn.getAttribute('data-review-edit');
      const review = getSnapshot().reviews.find((r) => r.id === id);
      if (review) openFormModal(null, review);
      return;
    }

  };
  container.addEventListener('click', onContainerClick);
  const unbindSwipe = bindSwipeCards(container, {
    selector: '[data-review-deck-card]',
    canSwipe: () => inFlightQuickIds.size === 0,
    onCommit: (card, side) => {
      const verdict = side === 'right' ? REVIEW_VERDICTS.REPEAT : REVIEW_VERDICTS.AVOID;
      handleQuickStamp(
        card.getAttribute('data-review-deck-card'),
        verdict,
        elUnreviewedStrip?.querySelector(`[data-review-quick-verdict="${verdict}"]`)
      );
    },
  });

  const onKeyDown = (event) => {
    if (event.key !== 'Escape') return;
    if (elFormModal && !elFormModal.classList.contains('hidden')) {
      event.preventDefault();
      closeFormModal();
      return;
    }
    if (elRouletteModal && !elRouletteModal.classList.contains('hidden')) {
      event.preventDefault();
      closeRouletteModal();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  renderAll();
  refreshIcons(container);

  return () => {
    isMounted = false;
    isSpinning = false;
    unbindSwipe();
    activeTimers.forEach((id) => window.clearTimeout(id));
    activeTimers.clear();
    activeFxNodes.forEach((node) => node.remove());
    activeFxNodes.clear();

    elSearchInput?.removeEventListener('input', onSearchInput);
    elReviewForm?.removeEventListener('submit', onFormSubmit);
    container.removeEventListener('click', onContainerClick);
    document.removeEventListener('keydown', onKeyDown);

    if (audioCtx && typeof audioCtx.close === 'function') {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  };
}
