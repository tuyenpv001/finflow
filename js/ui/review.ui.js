/**
 * Sổ Đánh Giá — Independent Life OS App (V2 Interactive FX).
 * Full-viewport UI with OS Switcher, Command Hero, FinFlow expense item sync,
 * domain/verdict filtering, Bottom Sheet Add/Edit, +1 use counter, and Slot-Machine Roulette.
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { escapeHtml, refreshIcons } from './components.ui.js';
import {
  REVIEW_DOMAINS,
  REVIEW_VERDICTS,
  REVIEW_DOMAIN_LABELS,
  formatReviewPrice,
  computeReviewStats,
  filterPersonalReviews,
  extractUnreviewedFinFlowItems,
  getRoulettePool,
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
        <div class="w-full px-4 h-14 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            ${renderOsSwitcherButton('light')}
            <div class="w-9 h-9 rounded-[6px] bg-slate-900 text-rose-400 flex items-center justify-center shrink-0">
              <i data-lucide="bookmark-check" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0 flex-1">
              <h1 class="text-[16px] font-extrabold tracking-tight text-slate-900 truncate leading-tight">Sổ Đánh Giá</h1>
              <span id="review-header-xp" class="text-[13px] font-bold text-emerald-600 font-mono-num truncate block leading-tight">0 XP</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-review-action="open-roulette"
              class="h-9 px-3 rounded-[6px] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[13px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-transform"
            >
              <i data-lucide="dices" class="w-4 h-4 shrink-0"></i>
              <span>Chọn giúp</span>
            </button>
            <button
              type="button"
              data-review-action="open-add"
              class="w-9 h-9 rounded-[6px] bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition-transform"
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
        <!-- 1. Command Hero -->
        <section class="relative overflow-hidden bg-slate-900 text-white rounded-[6px] p-4 shadow-lg border border-slate-800 space-y-3.5">
          <div class="absolute -top-12 -right-12 w-36 h-36 bg-emerald-500/15 blur-2xl rounded-full pointer-events-none"></div>

          <div class="relative z-10">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none"></i>
            <input
              id="review-search-input"
              type="text"
              placeholder="Tra nhanh món, sản phẩm, nơi mua..."
              class="w-full h-11 pl-10 pr-10 rounded-[6px] bg-slate-800 border border-slate-700 text-white placeholder-slate-400 text-base focus:outline-none focus:border-emerald-400"
            />
            <button
              id="review-search-clear"
              type="button"
              data-review-action="clear-search"
              class="hidden absolute right-1.5 top-1.5 w-8 h-8 rounded-[6px] text-slate-400 hover:text-white hover:bg-slate-700 inline-flex items-center justify-center transition-colors"
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div class="relative z-10 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              id="review-card-repeat"
              data-review-verdict-filter="repeat"
              class="p-3 rounded-[6px] bg-emerald-500/15 border border-emerald-500/40 text-left flex items-center justify-between gap-2 transition-all active:scale-[0.98]"
            >
              <div class="min-w-0">
                <p class="text-[13px] font-bold text-emerald-300 uppercase tracking-wider truncate">Chân ái</p>
                <p id="review-stat-repeat" class="font-mono-num text-2xl font-extrabold text-white leading-tight mt-0.5">0</p>
              </div>
              <div class="w-9 h-9 rounded-[6px] bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0">
                <i data-lucide="thumbs-up" class="w-5 h-5"></i>
              </div>
            </button>

            <button
              type="button"
              id="review-card-avoid"
              data-review-verdict-filter="avoid"
              class="p-3 rounded-[6px] bg-rose-500/15 border border-rose-500/40 text-left flex items-center justify-between gap-2 transition-all active:scale-[0.98]"
            >
              <div class="min-w-0">
                <p class="text-[13px] font-bold text-rose-300 uppercase tracking-wider truncate">Né gấp</p>
                <p id="review-stat-avoid" class="font-mono-num text-2xl font-extrabold text-white leading-tight mt-0.5">0</p>
              </div>
              <div class="w-9 h-9 rounded-[6px] bg-rose-500 text-white flex items-center justify-center shrink-0">
                <i data-lucide="ban" class="w-5 h-5"></i>
              </div>
            </button>
          </div>
        </section>

        <!-- 2. Đồng bộ từ Thu Chi FinFlow -->
        <section id="review-finflow-section" class="hidden space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0"></span>
              <h2 class="text-[13px] font-extrabold text-slate-700 uppercase tracking-wider truncate">Món vừa mua ở Thu Chi</h2>
            </div>
            <span id="review-unreviewed-count" class="text-[13px] font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-[6px] whitespace-nowrap shrink-0">0 chờ chấm</span>
          </div>

          <div id="review-unreviewed-strip" class="flex gap-2.5 overflow-x-auto no-scrollbar pb-1"></div>
        </section>

        <!-- 3. Bộ lọc lĩnh vực -->
        <div id="review-domain-pills" class="flex items-center gap-2 overflow-x-auto no-scrollbar" role="tablist" aria-label="Lọc phân loại đánh giá">
          ${DOMAIN_PILLS.map(
            (pill) => `
              <button
                type="button"
                data-review-domain-filter="${pill.key}"
                class="h-9 px-3.5 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors"
              >
                ${pill.label}
              </button>
            `
          ).join('')}
        </div>

        <!-- 4. Danh sách đánh giá -->
        <section class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 id="review-list-heading" class="text-[14px] font-extrabold text-slate-800 uppercase tracking-wider truncate">Kết quả ghi nhận (0)</h2>
            <button
              id="review-clear-filters"
              type="button"
              data-review-action="clear-all-filters"
              class="hidden text-[13px] font-bold text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0"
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
              class="w-10 h-10 rounded-[6px] text-slate-500 hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
              aria-label="Đóng biểu mẫu"
            >
              <i data-lucide="x" class="w-5 h-5"></i>
            </button>
          </div>

          <form id="review-form" class="space-y-3.5">
            <div>
              <label class="block text-[13px] font-bold text-slate-700 mb-1.5">Quyết định của bạn *</label>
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
              <label for="review-inp-name" class="block text-[13px] font-bold text-slate-700 mb-1">Tên món ăn / Sản phẩm / Địa điểm *</label>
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
              <label for="review-inp-note" class="block text-[13px] font-bold text-slate-700 mb-1">Lý do cốt lõi (Ưu / Nhược điểm) *</label>
              <textarea
                id="review-inp-note"
                rows="3"
                required
                maxlength="1000"
                placeholder="Ghi ngắn gọn để lần sau đọc là nhớ ngay..."
                class="w-full p-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-slate-900"
              ></textarea>
            </div>

            <div class="flex gap-2 pt-1">
              <button
                type="button"
                data-review-action="close-form-modal"
                class="flex-1 h-11 rounded-[6px] border border-slate-300 text-[15px] font-bold text-slate-700 whitespace-nowrap"
              >
                Hủy
              </button>
              <button
                id="review-submit-btn"
                type="submit"
                class="flex-1 h-11 rounded-[6px] bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[15px] font-extrabold whitespace-nowrap transition-opacity"
              >
                Đóng dấu & Lưu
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
        aria-label="Vòng quay Chân Ái"
      >
        <div class="animate-sheet w-full max-w-sm bg-slate-900 text-white border border-slate-700 rounded-[6px] p-5 text-center space-y-4 shadow-2xl">
          <div class="w-12 h-12 rounded-[6px] bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
            <i data-lucide="dices" class="w-6 h-6"></i>
          </div>

          <div class="space-y-1.5">
            <p class="text-[13px] font-bold uppercase tracking-widest text-emerald-400">Vòng quay Chân Ái</p>
            <div class="p-3 rounded-[6px] bg-slate-950 border border-slate-800 min-h-[64px] flex items-center justify-center">
              <h3 id="review-rl-name" class="text-xl font-extrabold text-white transition-all">Sẵn sàng quay</h3>
            </div>
            <p id="review-rl-meta" class="text-[13px] text-slate-400 min-h-[20px]"></p>
          </div>

          <p id="review-rl-note" class="p-3 rounded-[6px] bg-white/5 border border-white/10 text-[13px] text-slate-200 min-h-[54px] flex items-center justify-center"></p>

          <div class="flex gap-2 pt-1">
            <button
              id="review-btn-spin-again"
              type="button"
              data-review-action="spin-roulette"
              class="flex-1 h-11 rounded-[6px] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-[14px] font-extrabold whitespace-nowrap shrink-0 active:scale-95 transition-all"
            >
              Quay lại
            </button>
            <button
              type="button"
              data-review-action="close-roulette"
              class="h-11 px-4 rounded-[6px] bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[14px] font-bold whitespace-nowrap shrink-0"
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
  const elCardRepeat = container.querySelector('#review-card-repeat');
  const elCardAvoid = container.querySelector('#review-card-avoid');
  const elStatRepeat = container.querySelector('#review-stat-repeat');
  const elStatAvoid = container.querySelector('#review-stat-avoid');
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
          'h-11 rounded-[6px] bg-emerald-600 text-white text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors';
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
    if (elStatRepeat) elStatRepeat.textContent = String(stats.repeatCount);
    if (elStatAvoid) elStatAvoid.textContent = String(stats.avoidCount);

    if (elCardRepeat) {
      elCardRepeat.className =
        verdictFilter === REVIEW_VERDICTS.REPEAT
          ? 'p-3 rounded-[6px] bg-emerald-500/30 border-2 border-emerald-400 text-left flex items-center justify-between gap-2 transition-all active:scale-[0.98]'
          : 'p-3 rounded-[6px] bg-emerald-500/15 border border-emerald-500/40 text-left flex items-center justify-between gap-2 transition-all active:scale-[0.98]';
    }

    if (elCardAvoid) {
      elCardAvoid.className =
        verdictFilter === REVIEW_VERDICTS.AVOID
          ? 'p-3 rounded-[6px] bg-rose-500/30 border-2 border-rose-400 text-left flex items-center justify-between gap-2 transition-all active:scale-[0.98]'
          : 'p-3 rounded-[6px] bg-rose-500/15 border border-rose-500/40 text-left flex items-center justify-between gap-2 transition-all active:scale-[0.98]';
    }
  }

  function renderDomainPills() {
    container.querySelectorAll('[data-review-domain-filter]').forEach((btn) => {
      const key = btn.getAttribute('data-review-domain-filter');
      const isActive = key === domainFilter;
      btn.className = isActive
        ? 'h-9 px-3.5 rounded-[6px] bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors'
        : 'h-9 px-3.5 rounded-[6px] bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors';
    });
  }

  function getCurrentUnreviewedItems() {
    const { transactions, reviews, categories } = getSnapshot();
    return extractUnreviewedFinFlowItems(transactions, reviews, categories, 20);
  }

  function renderUnreviewedStrip() {
    if (!elFinflowSection || !elUnreviewedStrip || !elUnreviewedCount) return;
    const unreviewed = getCurrentUnreviewedItems();
    if (!unreviewed.length) {
      elFinflowSection.classList.add('hidden');
      elUnreviewedStrip.innerHTML = '';
      return;
    }

    elFinflowSection.classList.remove('hidden');
    elUnreviewedCount.textContent = `${unreviewed.length} chờ chấm`;

    elUnreviewedStrip.innerHTML = unreviewed
      .map((item) => {
        const safeId = escapeHtml(item.id);
        const safeName = escapeHtml(item.itemName);
        const safeVendor = escapeHtml(item.vendorOrLocation || 'Chưa ghi nơi mua');
        const priceText = escapeHtml(formatReviewPrice(item.price) || '—');
        const disabled = inFlightQuickIds.has(item.id);

        return `
          <div class="w-64 shrink-0 p-3 rounded-[6px] bg-white border border-amber-200 shadow-sm space-y-2.5">
            <button
              type="button"
              data-review-finflow-open="${safeId}"
              class="w-full text-left space-y-0.5 hover:opacity-80 transition-opacity"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-[14px] font-bold text-slate-900 truncate">${safeName}</span>
                <span class="font-mono-num text-[13px] font-bold text-slate-700 whitespace-nowrap shrink-0">${priceText}</span>
              </div>
              <p class="text-[13px] text-slate-500 truncate">${safeVendor}</p>
            </button>
            <div class="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                data-review-quick-stamp="${safeId}"
                data-review-quick-verdict="repeat"
                ${disabled ? 'disabled' : ''}
                class="h-9 rounded-[6px] bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white disabled:opacity-50 text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors active:scale-95"
              >
                ✓ Chân ái
              </button>
              <button
                type="button"
                data-review-quick-stamp="${safeId}"
                data-review-quick-verdict="avoid"
                ${disabled ? 'disabled' : ''}
                class="h-9 rounded-[6px] bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-50 text-[13px] font-extrabold whitespace-nowrap shrink-0 transition-colors active:scale-95"
              >
                ✕ Né gấp
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderReviewList() {
    const { reviews } = getSnapshot();
    renderStats(reviews);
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
    if (elListHeading) elListHeading.textContent = `Kết quả ghi nhận (${filtered.length})`;

    if (!elReviewList) return;

    if (!filtered.length) {
      elReviewList.innerHTML = hasFilter
        ? `
          <div class="bg-white rounded-[6px] p-6 border border-slate-200 text-center space-y-3">
            <p class="text-[14px] text-slate-600">Chưa có đánh giá nào khớp bộ lọc hiện tại.</p>
            <button
              type="button"
              data-review-action="clear-all-filters"
              class="h-9 px-3.5 rounded-[6px] bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap inline-flex items-center gap-1.5"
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
              class="h-10 px-4 rounded-[6px] bg-slate-900 text-white text-[14px] font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 active:scale-95 transition-transform"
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
        const borderAccent = isRep
          ? 'border-l-emerald-500'
          : isAvo
            ? 'border-l-rose-500'
            : 'border-l-slate-400';

        const badge = isRep
          ? '<span class="px-2.5 py-0.5 rounded-[6px] bg-emerald-50 text-emerald-700 border border-emerald-200 text-[13px] font-extrabold whitespace-nowrap shrink-0">✓ Chân ái</span>'
          : isAvo
            ? '<span class="px-2.5 py-0.5 rounded-[6px] bg-rose-50 text-rose-700 border border-rose-200 text-[13px] font-extrabold whitespace-nowrap shrink-0">✕ Né gấp</span>'
            : '<span class="px-2.5 py-0.5 rounded-[6px] bg-slate-100 text-slate-600 border border-slate-200 text-[13px] font-bold whitespace-nowrap shrink-0">• Tạm ổn</span>';

        const safeId = escapeHtml(r.id);
        const safeName = escapeHtml(r.itemName || '');
        const safeDomain = escapeHtml(getDomainLabel(r.domain));
        const safeVendor = escapeHtml(r.vendorOrLocation || 'Không rõ nơi mua');
        const safeNote = escapeHtml(r.prosConsNote || 'Chưa có ghi chú chi tiết.');
        const formattedPrice = formatReviewPrice(r.price);
        const usesCount = Math.max(1, Number(r.usesCount || 1));
        const isUseLoading = inFlightUseIds.has(r.id);

        return `
          <article class="animate-card bg-white rounded-[6px] border border-slate-200 border-l-4 ${borderAccent} p-4 shadow-sm space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <h3 class="text-[16px] font-extrabold text-slate-900 truncate">${safeName}</h3>
                <div class="flex items-center gap-1.5 text-[13px] text-slate-500 mt-1 min-w-0">
                  <span class="px-2 py-0.5 rounded-[6px] bg-slate-100 text-slate-700 text-[13px] font-semibold whitespace-nowrap shrink-0">${safeDomain}</span>
                  <span class="truncate">${safeVendor}</span>
                </div>
              </div>
              ${badge}
            </div>

            <p class="text-[14px] text-slate-700 leading-relaxed bg-slate-50 p-2.5 rounded-[6px] border border-slate-100">${safeNote}</p>

            <div class="flex items-center justify-between gap-2 pt-1">
              <span class="font-mono-num text-[14px] font-bold text-slate-900 whitespace-nowrap">${escapeHtml(formattedPrice || '—')}</span>
              <div class="flex items-center gap-1.5 shrink-0">
                ${
                  isRep
                    ? `
                      <button
                        type="button"
                        data-review-increment-use="${safeId}"
                        ${isUseLoading ? 'disabled' : ''}
                        class="h-9 px-2.5 rounded-[6px] bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 disabled:opacity-50 text-[13px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors active:scale-95"
                      >
                        <span>Đã dùng ×${usesCount}</span>
                        <span class="opacity-80">(+1)</span>
                      </button>
                    `
                    : ''
                }
                <button
                  type="button"
                  data-review-edit="${safeId}"
                  class="w-9 h-9 rounded-[6px] bg-slate-100 hover:bg-slate-200 text-slate-600 inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
                  aria-label="Chỉnh sửa ${safeName}"
                  title="Chỉnh sửa"
                >
                  <i data-lucide="pencil" class="w-4 h-4"></i>
                </button>
                <button
                  type="button"
                  data-review-delete="${safeId}"
                  class="w-9 h-9 rounded-[6px] bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-500 inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
                  aria-label="Xóa ${safeName}"
                  title="Xóa"
                >
                  <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
              </div>
            </div>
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
  }

  function openFormModal(prefill = null, existingReview = null) {
    if (!elFormModal || !elReviewForm) return;
    elReviewForm.reset();

    if (existingReview) {
      editingReviewId = existingReview.id;
      if (elModalTitle) elModalTitle.textContent = 'Cập nhật đánh giá';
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
      if (elSubmitBtn) elSubmitBtn.textContent = 'Đóng dấu & Lưu';
      syncVerdictPickerButtons(REVIEW_VERDICTS.REPEAT);
      if (prefill) {
        if (elInpName) elInpName.value = prefill.itemName || '';
        if (elInpDomain) elInpDomain.value = prefill.domain || REVIEW_DOMAINS.PRODUCT;
        if (elInpPrice) elInpPrice.value = prefill.price > 0 ? String(prefill.price) : '';
        if (elInpVendor) elInpVendor.value = prefill.vendorOrLocation || '';
      }
    }

    elFormModal.classList.remove('hidden');
    if (elInpName) elInpName.focus();
  }

  function closeFormModal() {
    if (!elFormModal) return;
    elFormModal.classList.add('hidden');
    editingReviewId = null;
  }

  function openRouletteModal() {
    if (!elRouletteModal) return;
    elRouletteModal.classList.remove('hidden');
    spinRoulette();
  }

  function closeRouletteModal() {
    if (!elRouletteModal) return;
    elRouletteModal.classList.add('hidden');
    isSpinning = false;
  }

  function spinRoulette(triggerEl = null) {
    if (isSpinning || !isMounted) return;
    const { reviews } = getSnapshot();
    const pool = getRoulettePool(reviews);

    if (!pool.length) {
      if (elRlName) {
        elRlName.classList.remove('text-emerald-400', 'animate-bump');
        elRlName.textContent = 'Chưa có món Chân ái';
      }
      if (elRlMeta) elRlMeta.textContent = 'Hãy đánh dấu ít nhất 1 món ✓ Chân ái';
      if (elRlNote) {
        elRlNote.textContent =
          'Vòng quay chỉ chọn từ các món, sản phẩm hoặc địa điểm bạn đã chấm Chân ái.';
      }
      if (elBtnSpinAgain) {
        elBtnSpinAgain.disabled = true;
        elBtnSpinAgain.textContent = 'Quay lại';
      }
      return;
    }

    isSpinning = true;
    if (elBtnSpinAgain) {
      elBtnSpinAgain.disabled = true;
      elBtnSpinAgain.textContent = 'Đang quay...';
    }
    if (elRlName) elRlName.classList.remove('text-emerald-400', 'animate-bump');
    if (elRlMeta) elRlMeta.textContent = 'Đang lọc danh sách chân ái...';
    if (elRlNote) elRlNote.textContent = '...';

    let step = 0;
    const totalSteps = 14;
    const runStep = () => {
      if (!isMounted || !elRouletteModal || elRouletteModal.classList.contains('hidden')) {
        isSpinning = false;
        return;
      }

      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (elRlName) elRlName.textContent = pick.itemName;
      playSfx('tick');
      step += 1;

      if (step < totalSteps) {
        const delay = 55 + step * 18;
        trackTimeout(runStep, delay);
      } else {
        isSpinning = false;
        if (elBtnSpinAgain) {
          elBtnSpinAgain.disabled = false;
          elBtnSpinAgain.textContent = 'Quay lại';
        }
        if (elRlName) {
          elRlName.classList.add('text-emerald-400', 'animate-bump');
          trackTimeout(() => elRlName?.classList.remove('animate-bump'), 350);
        }
        const pricePart = pick.price > 0 ? ` • ${formatReviewPrice(pick.price)}` : '';
        if (elRlMeta) {
          elRlMeta.textContent = `${pick.vendorOrLocation || 'Chân ái'}${pricePart}`;
        }
        if (elRlNote) {
          elRlNote.textContent = `“${pick.prosConsNote || 'Rất đáng trải nghiệm lại.'}”`;
        }
        playSfx('stamp');
        burstParticles(triggerEl || elBtnSpinAgain, 24);
      }
    };

    runStep();
  }

  async function handleQuickStamp(finflowId, verdict, triggerEl) {
    if (inFlightQuickIds.has(finflowId) || typeof ctx.onCreateReview !== 'function') return;
    const item = getCurrentUnreviewedItems().find((x) => x.id === finflowId);
    if (!item) return;

    inFlightQuickIds.add(finflowId);
    renderUnreviewedStrip();

    const defaultNote =
      verdict === REVIEW_VERDICTS.REPEAT
        ? 'Đánh dấu nhanh từ Thu Chi — Rất đáng tiền.'
        : 'Đánh dấu nhanh từ Thu Chi — Không mua lại.';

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
      showStampOverlay(verdict);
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
      floatTag('+1 lần dùng!', 'bg-indigo-600 text-white', triggerEl);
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
        renderAll();
      }
    } catch {
      // Error toast is handled by app.js.
    }
  }

  const onSearchInput = () => {
    searchQuery = elSearchInput?.value || '';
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
        elSubmitBtn.textContent = editingReviewId ? 'Cập nhật' : 'Đóng dấu & Lưu';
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
        renderReviewList();
        elSearchInput?.focus();
      } else if (action === 'clear-all-filters') {
        verdictFilter = 'all';
        domainFilter = 'all';
        searchQuery = '';
        if (elSearchInput) elSearchInput.value = '';
        renderReviewList();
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

    const deleteBtn = event.target.closest('[data-review-delete]');
    if (deleteBtn) {
      const id = deleteBtn.getAttribute('data-review-delete');
      if (id) handleDelete(id);
    }
  };
  container.addEventListener('click', onContainerClick);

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
