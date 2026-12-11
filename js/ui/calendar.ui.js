/**
 * Lịch & Bảo Trì V4 — Independent Habit-Forming Light App.
 * Full-viewport UI: Header (OS Switcher + Streak + XP Level), Command Hero (Live Countdown + 14-day Heatmap),
 * Smart Gap Filler -> Study Flashcard, Week Strip, Cyclic Maintenance HP Gauges, Live Timeline,
 * Daily Pulse Check-in, One-Tap FinFlow Sync Toast, and Web Audio / Confetti / +ĐKL FX.
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { escapeHtml, refreshIcons } from './components.ui.js';
import {
  CALENDAR_EVENT_CATEGORIES,
  DAILY_PULSE_LEVELS,
  MAINTENANCE_CATEGORY_OPTIONS,
  RECURRENCE_RULES,
  addDaysISO,
  build14DayHeatmap,
  buildDayTimelineWithNowMarker,
  buildWeekStripDays,
  computeDisciplineStats,
  detectSmartGap,
  formatLocalDateISO,
  formatMonthYearHeading,
  formatShortDayMonth,
  formatVnd,
  getEventsForDate,
  getNextUpcomingEvent,
  sortMaintenanceByUrgency,
} from '../rules/calendar.rules.js';
import {
  awardGapFillerXP,
  createCalendarEvent,
  createMaintenanceItem,
  deleteCalendarEvent,
  deleteMaintenanceItem,
  loadCalendarBundle,
  rechargeMaintenanceItem,
  saveDailyPulseCheckIn,
  syncCalendarExpenseToFinFlow,
  syncCalendarNotifications,
  toggleCalendarEventComplete,
  updateCalendarEvent,
  updateMaintenanceItem,
} from '../services/calendar.service.js';

const CONFETTI_COLORS = ['#10b981', '#6366f1', '#f59e0b', '#38bdf8'];
const HEATMAP_TILE_CLASSES = [
  'bg-slate-800',
  'bg-emerald-900',
  'bg-emerald-600',
  'bg-emerald-400',
];

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/**
 * Mount Lịch & Bảo Trì V4 UI into `container`.
 * @param {HTMLElement} container
 * @param {{
 *   getState?: () => object | null,
 *   switchApp?: (appKey: string, payload?: object) => void,
 *   openOsSwitcher?: () => void,
 *   actionPayload?: Record<string, unknown> | null,
 *   deepLinkParams?: Record<string, unknown> | null,
 *   refreshUnreadCount?: () => Promise<number>,
 *   onFinFlowTransactionSynced?: (tx: object) => void,
 *   showToast?: (msg: string | object, type?: string) => void,
 *   confirmAction?: (title: string, msg: string, confirmLabel?: string) => Promise<boolean>
 * }} [ctx={}]
 * @returns {() => void} Cleanup callback invoked by OS Shell on unmount.
 */
export function mountCalendarApp(container, ctx = {}) {
  if (!container) return () => {};

  const getState = typeof ctx.getState === 'function' ? ctx.getState : () => ({});
  const notifyToast = typeof ctx.showToast === 'function' ? ctx.showToast : () => {};

  let isMounted = true;
  let audioCtx = null;
  let countdownTimerId = null;
  let notifyPollTimerId = null;
  let lastNowMinuteKey = '';

  const activeTimers = new Set();
  const activeFxNodes = new Set();

  const todayDateStr = formatLocalDateISO(new Date());
  let selectedDateStr = todayDateStr;
  let weekAnchorDateStr = todayDateStr;

  let isLoading = true;
  let loadError = '';
  let schemaMissing = false;
  let events = [];
  let maintenanceItems = [];
  let maintenanceLogs = [];
  let dailyPulses = [];

  // Transient UI state
  let modalOpen = false;
  let modalTab = 'event'; // 'event' | 'maintenance'
  let editingEventId = null;
  let editingMaintId = null;
  let isSavingModal = false;
  let pendingSyncToast = null; // { sourceType, sourceId, title, amount, txDate, categoryCode, subtitle }
  let isSyncingFinFlow = false;
  let focusHighlightId = null;
  let pendingDeepLink = ctx.deepLinkParams || ctx.actionPayload || null;

  const inFlightEventIds = new Set();
  const inFlightMaintIds = new Set();
  let inFlightPulse = false;

  // ==========================================================================
  // Timers & Sensory Feedback Helpers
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

  function playSfx(type) {
    if (prefersReducedMotion()) return;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const t = audioCtx.currentTime;

      if (type === 'tick') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(640, t);
        osc.frequency.setValueAtTime(920, t + 0.05);
        gain.gain.setValueAtTime(0.05, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        osc.start(t);
        osc.stop(t + 0.14);
      } else if (type === 'recharge') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, t);
        osc.frequency.setValueAtTime(660, t + 0.07);
        osc.frequency.setValueAtTime(880, t + 0.14);
        gain.gain.setValueAtTime(0.07, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        osc.start(t);
        osc.stop(t + 0.28);
      } else if (type === 'pulse') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, t);
        osc.frequency.setValueAtTime(659.25, t + 0.07);
        osc.frequency.setValueAtTime(783.99, t + 0.14);
        gain.gain.setValueAtTime(0.06, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        osc.start(t);
        osc.stop(t + 0.3);
      }
    } catch {
      // Ignore Web Audio blocks or unsupported platforms.
    }
  }

  function resolveOriginCoords(originEl) {
    if (originEl && typeof originEl.getBoundingClientRect === 'function') {
      const rect = originEl.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    }
    return {
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    };
  }

  function spawnXpFloat(points, originEl) {
    if (!points || prefersReducedMotion()) return;
    const { x, y } = resolveOriginCoords(originEl);
    const tag = document.createElement('div');
    tag.className =
      'xp-float px-2.5 py-0.5 rounded-[6px] bg-emerald-500 text-slate-950 font-mono-num text-[13px] font-extrabold shadow-md whitespace-nowrap';
    tag.textContent = `+${points} ĐKL`;
    tag.style.left = `${x}px`;
    tag.style.top = `${Math.max(56, y - 12)}px`;
    appendFxNode(tag, 850);
  }

  function burstParticles(originEl) {
    if (prefersReducedMotion()) return;
    const { x, y } = resolveOriginCoords(originEl);
    for (let i = 0; i < 16; i += 1) {
      const p = document.createElement('div');
      p.className = 'particle';
      const size = Math.random() * 5 + 4;
      p.style.width = `${size}px`;
      p.style.height = `${size}px`;
      p.style.backgroundColor = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      p.style.left = `${x}px`;
      p.style.top = `${y}px`;
      appendFxNode(p, 760);

      const angle = (Math.PI * 2 * i) / 16 + Math.random() * 0.35;
      const dist = Math.random() * 62 + 24;
      window.requestAnimationFrame(() => {
        p.style.transform = `translate(${Math.cos(angle) * dist}px, ${
          Math.sin(angle) * dist - 18
        }px) rotate(${Math.round(Math.random() * 360)}deg)`;
        p.style.opacity = '0';
      });
    }
  }

  // ==========================================================================
  // Derived State Helpers
  // ==========================================================================

  function getUserId() {
    return getState()?.user?.id || null;
  }

  function getDefaultWalletLabel() {
    const wallets = Array.isArray(getState()?.wallets) ? getState().wallets : [];
    const active = wallets.find((w) => !w.isArchived && w.isDefault) || wallets.find((w) => !w.isArchived);
    return active?.name || 'Tiền mặt';
  }

  function getDefaultWalletId() {
    const wallets = Array.isArray(getState()?.wallets) ? getState().wallets : [];
    const active = wallets.find((w) => !w.isArchived && w.isDefault) || wallets.find((w) => !w.isArchived);
    return active?.id || 'cash';
  }

  function getTodayPulseRow() {
    const today = formatLocalDateISO(new Date());
    return dailyPulses.find((p) => p && formatLocalDateISO(p.pulseDate) === today) || null;
  }

  function mergePulseIntoState(pulse) {
    if (!pulse || !pulse.pulseDate) return;
    const idx = dailyPulses.findIndex((p) => p.pulseDate === pulse.pulseDate);
    if (idx !== -1) {
      dailyPulses[idx] = pulse;
    } else {
      dailyPulses.unshift(pulse);
    }
  }

  function getLatestLogForMaint(maintId) {
    return maintenanceLogs.find((l) => l.maintenanceItemId === maintId) || null;
  }

  // ==========================================================================
  // Deep Link Handling
  // ==========================================================================

  function applyDeepLinkIfPending() {
    if (!pendingDeepLink || isLoading || schemaMissing) return;
    const params = pendingDeepLink;
    pendingDeepLink = null;

    if (typeof params.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
      selectedDateStr = params.date;
      weekAnchorDateStr = params.date;
      render();
    }

    const focusId = typeof params.focusId === 'string' ? params.focusId : '';
    const view = typeof params.view === 'string' ? params.view : '';
    if (focusId) focusHighlightId = focusId;

    trackTimeout(() => {
      let targetEl = null;
      if (focusId) {
        targetEl = container.querySelector(`[data-focus-id="${CSS.escape(focusId)}"]`);
      }
      if (!targetEl && view === 'maintenance') {
        targetEl = container.querySelector('#cal-section-maintenance');
      } else if (!targetEl && view === 'timeline') {
        targetEl = container.querySelector('#cal-section-timeline');
      } else if (!targetEl && view === 'pulse') {
        targetEl = container.querySelector('#cal-section-pulse');
      }

      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.add('calendar-focus-highlight');
        trackTimeout(() => {
          targetEl.classList.remove('calendar-focus-highlight');
          focusHighlightId = null;
        }, 2000);
      }
    }, 80);
  }

  // ==========================================================================
  // Live 1-Second Ticker (Countdown + Current Minute Marker)
  // ==========================================================================

  function updateLiveCountdownOnly() {
    if (!isMounted || isLoading || schemaMissing) return;
    const now = new Date();
    const minuteKey = `${formatLocalDateISO(now)}_${now.getHours()}_${now.getMinutes()}`;
    if (lastNowMinuteKey && lastNowMinuteKey !== minuteKey) {
      lastNowMinuteKey = minuteKey;
      render();
      return;
    }
    lastNowMinuteKey = minuteKey;

    const upcoming = getNextUpcomingEvent(events, now);
    const cdEl = container.querySelector('#cal-live-countdown');
    if (cdEl && upcoming) {
      cdEl.textContent = upcoming.isOngoing ? 'ĐANG DIỄN RA' : upcoming.formattedCountdown;
    }
  }

  function startTimers() {
    if (!countdownTimerId) {
      countdownTimerId = window.setInterval(updateLiveCountdownOnly, 1000);
    }
    if (!notifyPollTimerId) {
      notifyPollTimerId = window.setInterval(() => {
        if (!isMounted || isLoading || schemaMissing) return;
        runNotificationCheck();
      }, 5 * 60 * 1000);
    }
  }

  async function runNotificationCheck() {
    try {
      const res = await syncCalendarNotifications({
        events,
        maintenanceItems,
        dailyPulses,
        nowDate: new Date(),
      });
      if (res?.created?.length > 0 && typeof ctx.refreshUnreadCount === 'function') {
        await ctx.refreshUnreadCount();
      }
    } catch {
      // Notification background check must never crash Calendar UI.
    }
  }

  // ==========================================================================
  // Data Loading
  // ==========================================================================

  async function hydrateData() {
    isLoading = true;
    loadError = '';
    render();

    try {
      const bundle = await loadCalendarBundle(getUserId());
      if (!isMounted) return;
      events = bundle.events;
      maintenanceItems = bundle.maintenanceItems;
      maintenanceLogs = bundle.maintenanceLogs;
      dailyPulses = bundle.dailyPulses;
      schemaMissing = bundle.schemaMissing;
      isLoading = false;
      render();
      applyDeepLinkIfPending();
      if (!schemaMissing) {
        runNotificationCheck();
      }
    } catch (err) {
      if (!isMounted) return;
      isLoading = false;
      loadError = err?.message || 'Không thể tải dữ liệu Lịch & Bảo Trì.';
      render();
    }
  }

  // ==========================================================================
  // Markup Builders
  // ==========================================================================

  function renderHeader(stats) {
    return `
      <header class="shrink-0 z-30 w-full pt-[env(safe-area-inset-top)] bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div class="w-full px-4 h-14 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            ${renderOsSwitcherButton('light')}
            <div class="w-9 h-9 rounded-[6px] bg-slate-900 text-white flex items-center justify-center shrink-0">
              <i data-lucide="zap" class="w-4 h-4 text-emerald-400"></i>
            </div>
            <div class="min-w-0 flex-1">
              <h1 class="text-base font-extrabold tracking-tight text-slate-900 truncate leading-tight">Lịch &amp; Bảo Trì</h1>
              <p id="cal-header-rank" class="text-[13px] font-semibold text-indigo-600 truncate leading-tight tabular-nums">Cấp ${stats.level} • ${stats.totalXP} ĐKL</p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <div
              class="h-11 min-h-[44px] px-2.5 rounded-[6px] bg-amber-50 border border-amber-200 text-amber-700 inline-flex items-center gap-1 text-[13px] font-bold whitespace-nowrap shrink-0 tabular-nums"
              title="Chuỗi ngày kỷ luật liên tiếp"
            >
              <span>🔥</span>
              <span id="cal-streak-count">${stats.streakDays}</span>
            </div>
            <button
              type="button"
              data-cal-open-modal="event"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-900 hover:bg-indigo-600 text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition-all"
              aria-label="Tạo lịch hoặc bảo trì mới"
              title="Tạo mới"
            >
              <i data-lucide="plus" class="w-5 h-5"></i>
            </button>
          </div>
        </div>
      </header>
    `;
  }

  function renderCommandHero(nowDate, heatmapData) {
    const upcoming = getNextUpcomingEvent(events, nowDate);
    const upNextMarkup = upcoming
      ? `
        <div class="relative z-10 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0"></span>
              <span class="text-[13px] font-semibold text-slate-300 uppercase tracking-wider truncate">Sắp diễn ra</span>
            </div>
            <span
              id="cal-live-countdown"
              class="font-mono-num text-[13px] font-bold px-2 py-0.5 rounded-[6px] bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 whitespace-nowrap shrink-0 tabular-nums"
            >${upcoming.isOngoing ? 'ĐANG DIỄN RA' : upcoming.formattedCountdown}</span>
          </div>

          <div class="flex items-center justify-between gap-3">
            <div class="flex-1 min-w-0">
              <h2 class="text-lg font-extrabold tracking-tight text-white truncate">${escapeHtml(upcoming.event.title)}</h2>
              <p class="text-[13px] text-slate-400 truncate mt-0.5">
                ${escapeHtml(upcoming.event.startTime)} hôm nay${
                  upcoming.event.estimatedCost > 0
                    ? ` • Dự chi ${escapeHtml(formatVnd(upcoming.event.estimatedCost))}`
                    : ''
                }
              </p>
            </div>
            <button
              type="button"
              data-cal-complete-upcoming="${escapeHtml(upcoming.event.id)}"
              class="min-h-[44px] h-11 px-3.5 rounded-[6px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[13px] font-extrabold whitespace-nowrap shrink-0 active:scale-95 transition-all"
            >Chốt xong</button>
          </div>
        </div>
      `
      : `
        <div class="relative z-10 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>
              <span class="text-[13px] font-semibold text-emerald-300 uppercase tracking-wider truncate">Trạng thái hôm nay</span>
            </div>
            <h2 class="text-base sm:text-lg font-extrabold tracking-tight text-white truncate mt-1">
              ${heatmapData.todayTotal > 0 ? 'Đã hoàn thành toàn bộ lịch hôm nay!' : 'Hôm nay đang trống lịch'}
            </h2>
            <p class="text-[13px] text-slate-400 truncate mt-0.5">
              ${heatmapData.todayTotal > 0 ? 'Giữ vững phong độ và chốt Daily Pulse cuối ngày nhé.' : 'Chạm nút + để lên khung giờ cho hôm nay.'}
            </p>
          </div>
          <button
            type="button"
            data-cal-open-modal="event"
            class="min-h-[44px] h-11 px-3 rounded-[6px] bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
          >+ Lên lịch</button>
        </div>
      `;

    const tilesMarkup = heatmapData.days
      .map((d) => {
        const colorCls = HEATMAP_TILE_CLASSES[d.level] || HEATMAP_TILE_CLASSES[0];
        const ringCls = d.isToday ? 'ring-2 ring-white/85' : '';
        const title = `${d.label}: ${d.completedCount}/${d.totalCount} việc`;
        return `<div class="h-4 rounded-[3px] ${colorCls} ${ringCls} transition-colors duration-300" title="${escapeHtml(title)}"></div>`;
      })
      .join('');

    return `
      <section class="relative overflow-hidden bg-slate-900 text-white rounded-[6px] p-4 shadow-lg border border-slate-800 space-y-4">
        <div class="absolute -top-14 -right-14 w-40 h-40 bg-indigo-500/20 blur-2xl rounded-full pointer-events-none"></div>
        ${upNextMarkup}

        <div class="relative z-10 pt-3 border-t border-slate-800 space-y-2">
          <div class="flex items-center justify-between gap-2 text-[13px]">
            <span class="text-slate-400 font-medium truncate">Nhịp kỷ luật 14 ngày</span>
            <span class="font-bold text-emerald-400 tabular-nums whitespace-nowrap shrink-0">Hôm nay: ${heatmapData.todayPct}%</span>
          </div>
          <div class="grid gap-1" style="grid-template-columns: repeat(14, minmax(0, 1fr));">
            ${tilesMarkup}
          </div>
        </div>
      </section>
    `;
  }

  function renderSmartGapFiller(gap) {
    if (!gap) return '';
    return `
      <section id="cal-gap-filler-card" class="bg-indigo-50 border border-indigo-200 rounded-[6px] p-3.5 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 flex-1 min-w-0">
          <div class="w-10 h-10 rounded-[6px] bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <i data-lucide="sparkles" class="w-4 h-4"></i>
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-[14px] font-bold text-slate-900 truncate">${escapeHtml(gap.headline)}</p>
            <p class="text-[13px] text-indigo-700 truncate">${escapeHtml(gap.subline)}</p>
          </div>
        </div>
        <button
          type="button"
          data-cal-gap-jump
          data-suggested-cards="${gap.suggestedCards}"
          data-gap-minutes="${gap.gapMinutes}"
          data-gap-label="${escapeHtml(gap.gapLabel)}"
          class="min-h-[44px] h-11 px-3.5 rounded-[6px] bg-white border border-indigo-200 hover:bg-indigo-600 hover:text-white text-indigo-700 text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition-colors"
        >Ôn ngay</button>
      </section>
    `;
  }

  function renderWeekStrip(todayStr) {
    const days = buildWeekStripDays(weekAnchorDateStr, selectedDateStr, todayStr, events);
    const heading = formatMonthYearHeading(weekAnchorDateStr);

    return `
      <section class="bg-white rounded-[6px] p-3 border border-slate-200 shadow-sm space-y-2.5">
        <div class="flex items-center justify-between gap-2 px-0.5">
          <div class="flex items-center gap-1 min-w-0">
            <button
              type="button"
              data-cal-week-shift="-7"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center shrink-0 active:scale-95 transition"
              aria-label="Tuần trước"
            >
              <i data-lucide="chevron-left" class="w-4 h-4"></i>
            </button>
            <span class="text-[15px] font-bold text-slate-900 whitespace-nowrap truncate">${escapeHtml(heading)}</span>
            <button
              type="button"
              data-cal-week-shift="7"
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center shrink-0 active:scale-95 transition"
              aria-label="Tuần sau"
            >
              <i data-lucide="chevron-right" class="w-4 h-4"></i>
            </button>
          </div>
          <button
            type="button"
            data-cal-goto-today
            class="min-h-[44px] px-2.5 rounded-[6px] text-[13px] font-bold text-indigo-600 hover:bg-indigo-50 whitespace-nowrap shrink-0 transition"
          >Về hôm nay</button>
        </div>

        <div class="grid grid-cols-7 gap-1">
          ${days
            .map((d) => {
              let btnCls =
                'min-h-[44px] py-2 rounded-[6px] flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ';
              if (d.isSelected) {
                btnCls += 'bg-slate-900 text-white shadow-sm';
              } else if (d.isToday) {
                btnCls += 'bg-indigo-50 text-indigo-700 border border-indigo-200';
              } else {
                btnCls += 'text-slate-600 hover:bg-slate-100';
              }

              const dotColor = d.hasPending
                ? d.isSelected
                  ? 'bg-emerald-400'
                  : 'bg-indigo-500'
                : d.hasEvents
                  ? d.isSelected
                    ? 'bg-slate-400'
                    : 'bg-slate-300'
                  : 'bg-transparent';

              return `
                <button
                  type="button"
                  data-cal-select-date="${escapeHtml(d.dateStr)}"
                  class="${btnCls}"
                >
                  <span class="text-[13px] font-medium leading-none ${d.isSelected ? 'text-slate-300' : 'text-slate-400'}">${d.label}</span>
                  <span class="text-[15px] font-bold tabular-nums leading-none">${d.dayNum}</span>
                  <span class="w-1.5 h-1.5 rounded-full ${dotColor}"></span>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>
    `;
  }

  function renderMaintenanceSection(nowDate) {
    const sorted = sortMaintenanceByUrgency(maintenanceItems, nowDate);
    const cardsMarkup = sorted.length
      ? sorted
          .map((item) => {
            const { health } = item;
            const isFull = health.healthPct >= 100;
            const barColor =
              health.statusTier === 'healthy'
                ? 'bg-emerald-500'
                : health.statusTier === 'warning'
                  ? 'bg-amber-500'
                  : 'bg-rose-500';
            const statusColor =
              health.statusTier === 'critical'
                ? 'text-rose-600'
                : health.statusTier === 'healthy'
                  ? 'text-emerald-600'
                  : 'text-amber-600';
            const cardBorder = health.isCritical ? 'border-rose-200' : 'border-slate-200';
            const focusCls = focusHighlightId === item.id ? 'calendar-focus-highlight' : '';
            const lastLog = getLatestLogForMaint(item.id);
            const isPending = inFlightMaintIds.has(item.id);

            return `
              <article
                data-focus-id="${escapeHtml(item.id)}"
                class="bg-white rounded-[6px] p-3.5 border ${cardBorder} ${focusCls} shadow-sm space-y-2.5"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="flex-1 min-w-0">
                    <h4 class="text-[15px] font-bold text-slate-900 truncate">${escapeHtml(item.title)}</h4>
                    <p class="text-[13px] font-semibold ${statusColor} mt-0.5 whitespace-nowrap tabular-nums">
                      ${escapeHtml(health.statusText)} • ${health.healthPct}%
                    </p>
                  </div>
                  <button
                    type="button"
                    data-cal-recharge="${escapeHtml(item.id)}"
                    ${isFull || isPending ? 'disabled' : ''}
                    class="min-h-[44px] h-11 px-3 rounded-[6px] ${
                      isFull
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                        : 'bg-slate-900 hover:bg-indigo-600 text-white active:scale-95'
                    } text-[13px] font-bold whitespace-nowrap shrink-0 transition-all disabled:opacity-70"
                  >${isPending ? 'Đang nạp...' : isFull ? 'Đầy 100%' : 'Nạp lại'}</button>
                </div>

                <div class="space-y-1.5">
                  <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div class="h-full ${barColor} rounded-full transition-all duration-500" style="width: ${Math.max(
                      health.healthPct,
                      4
                    )}%"></div>
                  </div>
                  <div class="flex items-center justify-between gap-2 text-[13px] text-slate-500">
                    <span class="truncate flex-1 min-w-0">${escapeHtml(
                      item.note || `Chu kỳ ${item.cycleDays} ngày`
                    )}</span>
                    ${
                      item.estimatedCost > 0
                        ? `<span class="font-semibold text-slate-700 tabular-nums whitespace-nowrap shrink-0">${escapeHtml(
                            formatVnd(item.estimatedCost)
                          )}</span>`
                        : ''
                    }
                  </div>
                </div>

                <div class="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span class="text-[13px] text-slate-400 truncate flex-1 min-w-0">
                    ${
                      lastLog
                        ? `Gần nhất: ${escapeHtml(formatShortDayMonth(formatLocalDateISO(lastLog.rechargedAt)))}${
                            lastLog.isSyncedFinflow ? ' • Đã ghi FinFlow' : ''
                          }`
                        : `Làm gần nhất: ${escapeHtml(formatShortDayMonth(formatLocalDateISO(item.lastDoneAt)))}`
                    }
                  </span>
                  <div class="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-cal-edit-maint="${escapeHtml(item.id)}"
                      class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-500 hover:bg-slate-100 hover:text-slate-900 inline-flex items-center justify-center transition"
                      aria-label="Sửa hạng mục bảo trì"
                      title="Chỉnh sửa"
                    >
                      <i data-lucide="pencil" class="w-4 h-4"></i>
                    </button>
                    <button
                      type="button"
                      data-cal-delete-maint="${escapeHtml(item.id)}"
                      class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:bg-rose-50 hover:text-rose-600 inline-flex items-center justify-center transition"
                      aria-label="Xóa hạng mục bảo trì"
                      title="Xóa"
                    >
                      <i data-lucide="trash-2" class="w-4 h-4"></i>
                    </button>
                  </div>
                </div>
              </article>
            `;
          })
          .join('')
      : `
        <div class="sm:col-span-2 bg-white rounded-[6px] p-4 border border-slate-200 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[14px] font-bold text-slate-800 truncate">Chưa có hạng mục bảo trì chu kỳ</p>
            <p class="text-[13px] text-slate-500 truncate mt-0.5">VD: Thay nhớt xe (60 ngày), Thay nước hồ cá (3 ngày)...</p>
          </div>
          <button
            type="button"
            data-cal-open-modal="maintenance"
            class="min-h-[44px] h-11 px-3 rounded-[6px] bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap shrink-0 active:scale-95 transition"
          >+ Thêm</button>
        </div>
      `;

    return `
      <section id="cal-section-maintenance" class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <i data-lucide="activity" class="w-4 h-4 text-rose-500 shrink-0"></i>
            <h3 class="text-[14px] font-extrabold text-slate-800 uppercase tracking-wider truncate">Độ bền &amp; Bảo trì chu kỳ</h3>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="text-[13px] font-semibold text-emerald-600 whitespace-nowrap shrink-0">+25 ĐKL / lần</span>
            <button
              type="button"
              data-cal-open-modal="maintenance"
              class="min-h-[44px] px-2.5 rounded-[6px] text-[13px] font-bold text-indigo-600 hover:bg-indigo-50 whitespace-nowrap shrink-0 transition"
            >+ Bảo trì</button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${cardsMarkup}
        </div>
      </section>
    `;
  }

  function renderTimelineSection(nowDate) {
    const timeline = buildDayTimelineWithNowMarker(events, selectedDateStr, nowDate);
    const shortDate = formatShortDayMonth(selectedDateStr);

    const nowMarkerMarkup = `
      <div class="relative flex items-center gap-2 py-1">
        <span class="absolute -left-[21px] w-3 h-3 rounded-full bg-indigo-600 border-2 border-white now-dot"></span>
        <span class="px-2 py-0.5 rounded-[6px] bg-indigo-600 text-white font-mono-num text-[13px] font-bold whitespace-nowrap shrink-0 tabular-nums">${escapeHtml(
          timeline.nowTimeLabel
        )} • HIỆN TẠI</span>
        <div class="flex-1 h-[2px] bg-indigo-200"></div>
      </div>
    `;

    let bodyMarkup = '';
    if (timeline.events.length === 0) {
      bodyMarkup = `
        <div class="bg-white rounded-[6px] p-4 border border-slate-200 flex items-center justify-between gap-3">
          <p class="text-[14px] text-slate-500 truncate">Ngày ${escapeHtml(shortDate)} chưa có khung giờ nào.</p>
          <button
            type="button"
            data-cal-open-modal="event"
            class="min-h-[44px] h-11 px-3 rounded-[6px] bg-slate-900 text-white text-[13px] font-bold whitespace-nowrap shrink-0"
          >+ Thêm ngay</button>
        </div>
      `;
    } else {
      const chunks = [];
      timeline.events.forEach((ev, idx) => {
        if (timeline.isToday && idx === timeline.nowInsertIndex) {
          chunks.push(nowMarkerMarkup);
        }

        const catMeta = CALENDAR_EVENT_CATEGORIES[ev.category] || CALENDAR_EVENT_CATEGORIES.personal;
        const recMeta =
          ev.recurrenceRule && ev.recurrenceRule !== 'none'
            ? RECURRENCE_RULES[ev.recurrenceRule]
            : null;
        const timeRange = ev.endTime ? `${ev.startTime}–${ev.endTime}` : ev.startTime;
        const focusCls = focusHighlightId === ev.id ? 'calendar-focus-highlight' : '';
        const isPending = inFlightEventIds.has(ev.id);

        chunks.push(`
          <div class="relative" data-focus-id="${escapeHtml(ev.id)}">
            <span class="absolute -left-[19px] top-5 w-2.5 h-2.5 rounded-full border-2 border-white ${
              ev.isCompleted ? 'bg-emerald-500' : 'bg-slate-400'
            }"></span>
            <div class="bg-white rounded-[6px] p-3 border ${
              ev.isCompleted ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200'
            } ${focusCls} shadow-sm space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-1 min-w-0">
                  <button
                    type="button"
                    data-cal-toggle-event="${escapeHtml(ev.id)}"
                    data-cal-occ-date="${escapeHtml(ev.eventDate)}"
                    ${isPending ? 'disabled' : ''}
                    class="w-11 h-11 min-w-[44px] min-h-[44px] -ml-1.5 rounded-[6px] flex items-center justify-center shrink-0 active:scale-90 transition disabled:opacity-60"
                    aria-label="${ev.isCompleted ? 'Bỏ đánh dấu hoàn thành' : 'Đánh dấu hoàn thành'}"
                  >
                    <span class="w-7 h-7 rounded-[6px] border-2 ${
                      ev.isCompleted
                        ? 'bg-emerald-500 border-emerald-500 text-white'
                        : 'border-slate-300 bg-white'
                    } flex items-center justify-center">
                      ${ev.isCompleted ? '<i data-lucide="check" class="w-4 h-4"></i>' : ''}
                    </span>
                  </button>
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-2 min-w-0">
                      <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${escapeHtml(
                        ev.color || catMeta.color
                      )}"></span>
                      <span class="font-mono-num text-[13px] font-bold tabular-nums ${
                        ev.isCompleted ? 'text-slate-400' : 'text-indigo-600'
                      } whitespace-nowrap shrink-0">${escapeHtml(timeRange)}</span>
                      <h4 class="text-[15px] font-bold truncate ${
                        ev.isCompleted ? 'line-through text-slate-400' : 'text-slate-900'
                      }">${escapeHtml(ev.title)}</h4>
                    </div>
                    <p class="text-[13px] text-slate-500 truncate mt-0.5">
                      ${escapeHtml(ev.note || catMeta.label)}
                    </p>
                  </div>
                </div>

                <div class="flex items-center gap-1 shrink-0">
                  ${
                    ev.estimatedCost > 0
                      ? `<span class="px-2 py-1 rounded-[6px] ${
                          ev.isSyncedFinflow
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-slate-100 text-slate-700'
                        } text-[13px] font-bold tabular-nums whitespace-nowrap shrink-0">${escapeHtml(
                          formatVnd(ev.estimatedCost)
                        )}</span>`
                      : ''
                  }
                  ${
                    !ev.isVirtualOccurrence
                      ? `
                        <button
                          type="button"
                          data-cal-edit-event="${escapeHtml(ev.id)}"
                          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:bg-slate-100 hover:text-slate-800 inline-flex items-center justify-center shrink-0 transition"
                          aria-label="Sửa sự kiện"
                        >
                          <i data-lucide="pencil" class="w-4 h-4"></i>
                        </button>
                        <button
                          type="button"
                          data-cal-delete-event="${escapeHtml(ev.id)}"
                          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] text-slate-400 hover:bg-rose-50 hover:text-rose-600 inline-flex items-center justify-center shrink-0 transition"
                          aria-label="Xóa sự kiện"
                        >
                          <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                      `
                      : ''
                  }
                </div>
              </div>

              ${
                recMeta || ev.isSyncedFinflow
                  ? `
                    <div class="flex items-center gap-2 pl-10 text-[13px]">
                      ${
                        recMeta
                          ? `<span class="px-2 py-0.5 rounded-[6px] bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold whitespace-nowrap shrink-0">${escapeHtml(
                              recMeta.label
                            )}</span>`
                          : ''
                      }
                      ${
                        ev.isSyncedFinflow
                          ? '<span class="px-2 py-0.5 rounded-[6px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold whitespace-nowrap shrink-0">Đã ghi FinFlow</span>'
                          : ''
                      }
                    </div>
                  `
                  : ''
              }
            </div>
          </div>
        `);
      });

      if (timeline.isToday && timeline.nowInsertIndex >= timeline.events.length) {
        chunks.push(nowMarkerMarkup);
      }

      bodyMarkup = `
        <div class="relative pl-5 space-y-3 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-[2px] before:bg-slate-200">
          ${chunks.join('')}
        </div>
      `;
    }

    return `
      <section id="cal-section-timeline" class="space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[14px] font-extrabold text-slate-800 uppercase tracking-wider truncate">Dòng thời gian • ${escapeHtml(
            shortDate
          )}</h3>
          <button
            type="button"
            data-cal-open-modal="event"
            class="min-h-[44px] px-2.5 rounded-[6px] text-[13px] font-bold text-indigo-600 hover:bg-indigo-50 whitespace-nowrap shrink-0 transition"
          >+ Thêm khung giờ</button>
        </div>
        ${bodyMarkup}
      </section>
    `;
  }

  function renderDailyPulseSection(todayStr) {
    const todayPulse = getTodayPulseRow();
    const activeLevel = todayPulse?.pulseLevel || null;
    const shortToday = formatShortDayMonth(todayStr);

    const buttonsMarkup = Object.values(DAILY_PULSE_LEVELS)
      .map((item) => {
        const isActive = activeLevel === item.key;
        const cls = isActive
          ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-sm'
          : 'bg-white border-slate-200 hover:border-indigo-400 text-slate-700 font-semibold';
        return `
          <button
            type="button"
            data-cal-pulse="${item.key}"
            ${inFlightPulse ? 'disabled' : ''}
            class="min-h-[44px] h-11 px-2 rounded-[6px] border ${cls} text-[14px] flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition-all disabled:opacity-60"
          >
            <span>${item.emoji}</span>
            <span>${escapeHtml(item.label)}</span>
          </button>
        `;
      })
      .join('');

    return `
      <section id="cal-section-pulse" class="bg-white rounded-[6px] p-4 border border-slate-200 shadow-sm space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <h4 class="text-[15px] font-bold text-slate-900 truncate">Chốt năng lượng hôm nay</h4>
            <p class="text-[13px] ${activeLevel ? 'text-emerald-600 font-semibold' : 'text-slate-500'} truncate">
              ${
                activeLevel
                  ? `Đã lưu nhịp độ ngày ${escapeHtml(shortToday)} (${DAILY_PULSE_LEVELS[activeLevel].emoji} ${DAILY_PULSE_LEVELS[activeLevel].label})`
                  : `Chạm 1 lần để lưu nhịp độ ngày ${escapeHtml(shortToday)}`
              }
            </p>
          </div>
          <span class="text-[13px] font-bold text-indigo-600 whitespace-nowrap shrink-0">+10 ĐKL</span>
        </div>

        <div class="grid grid-cols-3 gap-2">
          ${buttonsMarkup}
        </div>
      </section>
    `;
  }

  function renderSyncToastMarkup() {
    if (!pendingSyncToast) return '';
    const walletName = getDefaultWalletLabel();
    return `
      <div
        id="cal-sync-toast"
        class="animate-sheet absolute bottom-[max(1rem,env(safe-area-inset-bottom))] inset-x-4 z-40 bg-slate-900 text-white rounded-[6px] p-3.5 shadow-2xl border border-slate-700 space-y-2.5"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex-1 min-w-0">
            <p class="text-[14px] font-bold text-emerald-400 truncate">${escapeHtml(
              pendingSyncToast.headline
            )}</p>
            <p class="text-[13px] text-slate-300 truncate mt-0.5">
              Ghi vào ví <span class="font-semibold text-white">${escapeHtml(walletName)}</span> của FinFlow?
            </p>
          </div>
          <button
            type="button"
            data-cal-sync-dismiss
            class="w-11 h-11 min-w-[44px] min-h-[44px] -mt-1 -mr-1 rounded-[6px] text-slate-400 hover:text-white inline-flex items-center justify-center shrink-0"
            aria-label="Đóng thông báo đồng bộ"
          >
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>

        <div class="flex items-center gap-2">
          <input
            id="cal-sync-amount-input"
            type="number"
            min="1000"
            step="1000"
            inputmode="numeric"
            value="${Math.round(pendingSyncToast.amount)}"
            class="flex-1 min-w-0 h-11 px-3 rounded-[6px] bg-slate-800 border border-slate-600 text-white text-base font-bold tabular-nums focus:outline-none focus:border-emerald-400"
            aria-label="Số tiền thực tế (₫)"
          />
          <button
            type="button"
            data-cal-sync-confirm
            ${isSyncingFinFlow ? 'disabled' : ''}
            class="min-h-[44px] h-11 px-3.5 rounded-[6px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[13px] font-extrabold whitespace-nowrap shrink-0 active:scale-95 transition disabled:opacity-60"
          >${isSyncingFinFlow ? 'Đang ghi...' : 'Ghi Thu Chi'}</button>
        </div>
      </div>
    `;
  }

  function renderModalMarkup() {
    if (!modalOpen) return '';
    const isEditing = Boolean(editingEventId || editingMaintId);
    const editingEvent = editingEventId ? events.find((e) => e.id === editingEventId) : null;
    const editingMaint = editingMaintId
      ? maintenanceItems.find((m) => m.id === editingMaintId)
      : null;

    const tabBtnCls = (active) =>
      active
        ? 'flex-1 min-h-[44px] h-11 rounded-[6px] bg-slate-900 text-white text-[14px] font-bold whitespace-nowrap'
        : 'flex-1 min-h-[44px] h-11 rounded-[6px] bg-slate-100 text-slate-600 text-[14px] font-semibold whitespace-nowrap';

    const eventFormMarkup = `
      <form id="cal-event-form" class="space-y-3">
        <div>
          <label class="block text-[13px] font-semibold text-slate-600 mb-1">Tên sự kiện / Việc cần làm</label>
          <input
            name="title"
            type="text"
            required
            maxlength="160"
            value="${escapeHtml(editingEvent?.title || '')}"
            placeholder="VD: Đánh cầu lông, Họp nhóm..."
            class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
          />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Ngày</label>
            <input
              name="eventDate"
              type="date"
              required
              value="${escapeHtml(editingEvent?.eventDate || selectedDateStr)}"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
            />
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Dự chi (₫)</label>
            <input
              name="estimatedCost"
              type="number"
              min="0"
              step="1000"
              inputmode="numeric"
              value="${editingEvent?.estimatedCost ? Math.round(editingEvent.estimatedCost) : ''}"
              placeholder="0"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base tabular-nums focus:outline-none focus:border-indigo-600"
            />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Bắt đầu</label>
            <input
              name="startTime"
              type="time"
              required
              value="${escapeHtml(editingEvent?.startTime || '18:00')}"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
            />
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Kết thúc (tùy chọn)</label>
            <input
              name="endTime"
              type="time"
              value="${escapeHtml(editingEvent?.endTime || '')}"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
            />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Danh mục</label>
            <select
              name="category"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 bg-white text-base focus:outline-none focus:border-indigo-600"
            >
              ${Object.values(CALENDAR_EVENT_CATEGORIES)
                .map(
                  (c) =>
                    `<option value="${c.key}" ${
                      (editingEvent?.category || 'personal') === c.key ? 'selected' : ''
                    }>${escapeHtml(c.label)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Lặp lại</label>
            <select
              name="recurrenceRule"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 bg-white text-base focus:outline-none focus:border-indigo-600"
            >
              ${Object.values(RECURRENCE_RULES)
                .map(
                  (r) =>
                    `<option value="${r.key}" ${
                      (editingEvent?.recurrenceRule || 'none') === r.key ? 'selected' : ''
                    }>${escapeHtml(r.label)}</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <div>
          <label class="block text-[13px] font-semibold text-slate-600 mb-1">Ghi chú</label>
          <input
            name="note"
            type="text"
            maxlength="300"
            value="${escapeHtml(editingEvent?.note || '')}"
            placeholder="Địa điểm, dụng cụ mang theo..."
            class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
          />
        </div>

        <div class="flex gap-2 pt-1">
          <button
            type="button"
            data-cal-close-modal
            class="flex-1 min-h-[44px] h-11 rounded-[6px] border border-slate-300 text-[15px] font-semibold text-slate-700"
          >Hủy</button>
          <button
            type="submit"
            ${isSavingModal ? 'disabled' : ''}
            class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-slate-900 hover:bg-indigo-600 text-white text-[15px] font-bold disabled:opacity-60"
          >${isSavingModal ? 'Đang lưu...' : editingEvent ? 'Cập nhật' : 'Lưu lịch'}</button>
        </div>
      </form>
    `;

    const maintFormMarkup = `
      <form id="cal-maint-form" class="space-y-3">
        <div>
          <label class="block text-[13px] font-semibold text-slate-600 mb-1">Tên hạng mục bảo trì</label>
          <input
            name="title"
            type="text"
            required
            maxlength="160"
            value="${escapeHtml(editingMaint?.title || '')}"
            placeholder="VD: Thay nhớt xe máy, Thay nước hồ cá..."
            class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
          />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Chu kỳ (ngày)</label>
            <input
              name="cycleDays"
              type="number"
              required
              min="1"
              max="3650"
              inputmode="numeric"
              value="${editingMaint?.cycleDays || 30}"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base tabular-nums focus:outline-none focus:border-indigo-600"
            />
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Chi phí ước tính (₫)</label>
            <input
              name="estimatedCost"
              type="number"
              min="0"
              step="1000"
              inputmode="numeric"
              value="${editingMaint?.estimatedCost ? Math.round(editingMaint.estimatedCost) : ''}"
              placeholder="0"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base tabular-nums focus:outline-none focus:border-indigo-600"
            />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Làm gần nhất</label>
            <input
              name="lastDoneDate"
              type="date"
              required
              value="${escapeHtml(
                editingMaint ? formatLocalDateISO(editingMaint.lastDoneAt) : todayDateStr
              )}"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
            />
          </div>
          <div>
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Danh mục FinFlow</label>
            <select
              name="defaultCategoryCode"
              class="w-full h-11 px-3 rounded-[6px] border border-slate-300 bg-white text-base focus:outline-none focus:border-indigo-600"
            >
              ${MAINTENANCE_CATEGORY_OPTIONS.map(
                (opt) =>
                  `<option value="${opt.code}" ${
                    (editingMaint?.defaultCategoryCode || 'other_expense') === opt.code
                      ? 'selected'
                      : ''
                  }>${escapeHtml(opt.label)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div>
          <label class="block text-[13px] font-semibold text-slate-600 mb-1">Ghi chú kỹ thuật</label>
          <input
            name="note"
            type="text"
            maxlength="300"
            value="${escapeHtml(editingMaint?.note || '')}"
            placeholder="VD: Nhớt tổng hợp 0.8L, hút cặn đáy..."
            class="w-full h-11 px-3 rounded-[6px] border border-slate-300 text-base focus:outline-none focus:border-indigo-600"
          />
        </div>

        <div class="flex gap-2 pt-1">
          <button
            type="button"
            data-cal-close-modal
            class="flex-1 min-h-[44px] h-11 rounded-[6px] border border-slate-300 text-[15px] font-semibold text-slate-700"
          >Hủy</button>
          <button
            type="submit"
            ${isSavingModal ? 'disabled' : ''}
            class="flex-1 min-h-[44px] h-11 rounded-[6px] bg-slate-900 hover:bg-indigo-600 text-white text-[15px] font-bold disabled:opacity-60"
          >${isSavingModal ? 'Đang lưu...' : editingMaint ? 'Cập nhật' : 'Lưu bảo trì'}</button>
        </div>
      </form>
    `;

    return `
      <div
        id="cal-modal-backdrop"
        class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Tạo hoặc chỉnh sửa Lịch & Bảo Trì"
      >
        <div class="animate-sheet w-full max-w-md bg-white rounded-t-[6px] md:rounded-[6px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-4 space-y-3.5 border border-slate-200 shadow-2xl max-h-[92dvh] overflow-y-auto">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-lg font-extrabold text-slate-900 truncate">
              ${
                isEditing
                  ? editingMaint
                    ? 'Chỉnh sửa bảo trì'
                    : 'Chỉnh sửa sự kiện'
                  : 'Tạo mới Lịch & Bảo Trì'
              }
            </h3>
            <button
              type="button"
              data-cal-close-modal
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] flex items-center justify-center text-slate-500 hover:bg-slate-100 shrink-0"
              aria-label="Đóng hộp thoại"
            >
              <i data-lucide="x" class="w-5 h-5"></i>
            </button>
          </div>

          ${
            !isEditing
              ? `
                <div class="grid grid-cols-2 gap-2">
                  <button type="button" data-cal-modal-tab="event" class="${tabBtnCls(
                    modalTab === 'event'
                  )}">Sự kiện lịch</button>
                  <button type="button" data-cal-modal-tab="maintenance" class="${tabBtnCls(
                    modalTab === 'maintenance'
                  )}">Bảo trì chu kỳ</button>
                </div>
              `
              : ''
          }

          ${modalTab === 'maintenance' ? maintFormMarkup : eventFormMarkup}
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // Main Render
  // ==========================================================================

  function render() {
    if (!isMounted) return;
    const now = new Date();
    const todayStr = formatLocalDateISO(now);
    const todayEvents = getEventsForDate(events, todayStr);
    const heatmapData = build14DayHeatmap(dailyPulses, todayEvents, todayStr);
    const todayLevel = heatmapData.days[13]?.level ?? 0;
    const stats = computeDisciplineStats(dailyPulses, todayStr, todayLevel);
    const smartGap = detectSmartGap(events, now, 25);

    let mainContent = '';
    if (isLoading) {
      mainContent = `
        <div class="bg-white rounded-[6px] p-6 border border-slate-200 text-center space-y-2.5">
          <div class="w-11 h-11 rounded-[6px] bg-indigo-50 text-indigo-600 mx-auto flex items-center justify-center">
            <i data-lucide="loader-2" class="w-5 h-5 ff-spin"></i>
          </div>
          <p class="text-[15px] font-semibold text-slate-700">Đang tải dữ liệu Lịch &amp; Bảo Trì...</p>
        </div>
      `;
    } else if (schemaMissing) {
      mainContent = `
        <div class="bg-white rounded-[6px] p-5 border border-amber-200 space-y-3">
          <div class="flex items-start gap-3">
            <div class="w-10 h-10 rounded-[6px] bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <i data-lucide="database" class="w-5 h-5"></i>
            </div>
            <div class="min-w-0 space-y-1">
              <h2 class="text-base font-extrabold text-slate-900">Chưa khởi tạo bảng Lịch &amp; Bảo Trì trên Supabase</h2>
              <p class="text-[14px] text-slate-600 leading-relaxed">
                Hãy chạy file <code class="px-1.5 py-0.5 rounded-[6px] bg-slate-100 font-mono-num text-[13px]">supabase_schema_v4_calendar.sql</code> trong Supabase SQL Editor rồi bấm Tải lại.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-cal-retry
            class="min-h-[44px] h-11 px-4 rounded-[6px] bg-slate-900 text-white text-[14px] font-bold"
          >Tải lại dữ liệu</button>
        </div>
      `;
    } else if (loadError) {
      mainContent = `
        <div class="bg-white rounded-[6px] p-5 border border-rose-200 space-y-3">
          <p class="text-[15px] font-bold text-rose-600">${escapeHtml(loadError)}</p>
          <button
            type="button"
            data-cal-retry
            class="min-h-[44px] h-11 px-4 rounded-[6px] bg-slate-900 text-white text-[14px] font-bold"
          >Thử lại</button>
        </div>
      `;
    } else {
      mainContent = `
        ${renderCommandHero(now, heatmapData)}
        ${renderSmartGapFiller(smartGap)}
        ${renderWeekStrip(todayStr)}
        ${renderMaintenanceSection(now)}
        ${renderTimelineSection(now)}
        ${renderDailyPulseSection(todayStr)}
      `;
    }

    container.innerHTML = `
      <div class="app-container flex flex-col h-[100dvh] w-full max-w-md mx-auto overflow-hidden relative bg-[#F1F5F9] text-slate-900 md:border-x md:border-slate-200/80 md:shadow-sm">
        ${renderHeader(stats)}
        <main class="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden pt-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] px-4 space-y-5">
          ${mainContent}
        </main>
        ${renderSyncToastMarkup()}
        ${renderModalMarkup()}
      </div>
    `;

    refreshIcons(container);
  }

  // ==========================================================================
  // Action Handlers
  // ==========================================================================

  async function handleCompleteEvent(eventId, occDateStr, originEl) {
    if (!eventId || inFlightEventIds.has(eventId)) return;
    const targetDate = occDateStr || selectedDateStr;
    const dayEvs = getEventsForDate(events, targetDate);
    const ev = dayEvs.find((e) => e.id === eventId) || events.find((e) => e.id === eventId);
    if (!ev) return;

    const nextCompleted = !ev.isCompleted;
    inFlightEventIds.add(eventId);
    render();

    try {
      const res = await toggleCalendarEventComplete(ev, nextCompleted, {
        allEvents: events,
        userId: getUserId(),
      });
      if (!isMounted) return;

      const idx = events.findIndex((e) => e.id === res.event.id);
      if (idx !== -1) {
        events[idx] = res.event;
      } else {
        events.push(res.event);
      }
      mergePulseIntoState(res.pulse);

      if (nextCompleted) {
        playSfx('tick');
        burstParticles(originEl);
        spawnXpFloat(res.awardedXP, originEl);
        if (res.event.estimatedCost > 0 && !res.event.isSyncedFinflow) {
          pendingSyncToast = {
            sourceType: 'event',
            sourceId: res.event.id,
            headline: `Xong: ${res.event.title}`,
            amount: res.event.estimatedCost,
            txDate: res.event.eventDate,
            categoryCode:
              CALENDAR_EVENT_CATEGORIES[res.event.category]?.finflowCategoryCode ||
              'other_expense',
          };
        }
      }
    } catch (err) {
      notifyToast(err?.message || 'Không thể cập nhật trạng thái sự kiện.', 'error');
    } finally {
      inFlightEventIds.delete(eventId);
      if (isMounted) render();
    }
  }

  async function handleRechargeMaint(maintId, originEl) {
    if (!maintId || inFlightMaintIds.has(maintId)) return;
    const item = maintenanceItems.find((m) => m.id === maintId);
    if (!item) return;

    inFlightMaintIds.add(maintId);
    render();

    try {
      const todayStr = formatLocalDateISO(new Date());
      const todayEvents = getEventsForDate(events, todayStr);
      const res = await rechargeMaintenanceItem(item, {
        actualCost: item.estimatedCost,
        todayEvents,
        userId: getUserId(),
      });
      if (!isMounted) return;

      const idx = maintenanceItems.findIndex((m) => m.id === item.id);
      if (idx !== -1) maintenanceItems[idx] = res.updatedItem;
      maintenanceLogs.unshift(res.createdLog);
      mergePulseIntoState(res.updatedPulse);

      playSfx('recharge');
      burstParticles(originEl);
      spawnXpFloat(res.awardedXP, originEl);

      if (item.estimatedCost > 0) {
        pendingSyncToast = {
          sourceType: 'maintenance_log',
          sourceId: res.createdLog.id,
          headline: `Đã nạp 100%: ${item.title}`,
          amount: item.estimatedCost,
          txDate: todayStr,
          categoryCode: item.defaultCategoryCode || 'other_expense',
        };
      } else {
        notifyToast(`Đã nạp lại 100% chu kỳ "${item.title}" (+25 ĐKL).`, 'success');
      }
    } catch (err) {
      notifyToast(err?.message || 'Không thể nạp lại chu kỳ bảo trì.', 'error');
    } finally {
      inFlightMaintIds.delete(maintId);
      if (isMounted) render();
    }
  }

  async function handleSelectPulse(pulseLevel, originEl) {
    if (inFlightPulse || !DAILY_PULSE_LEVELS[pulseLevel]) return;
    inFlightPulse = true;
    render();

    try {
      const todayStr = formatLocalDateISO(new Date());
      const dayEvents = getEventsForDate(events, todayStr);
      const existingPulse = getTodayPulseRow();
      const res = await saveDailyPulseCheckIn(todayStr, pulseLevel, {
        dayEvents,
        existingPulse,
        userId: getUserId(),
      });
      if (!isMounted) return;

      mergePulseIntoState(res.pulse);
      playSfx('pulse');
      if (res.awardedXP > 0) {
        burstParticles(originEl);
        spawnXpFloat(res.awardedXP, originEl);
      }
    } catch (err) {
      notifyToast(err?.message || 'Không thể lưu Daily Pulse.', 'error');
    } finally {
      inFlightPulse = false;
      if (isMounted) render();
    }
  }

  async function handleGapFillerJump(btnEl) {
    const suggestedCards = Number(btnEl?.dataset?.suggestedCards || 5);
    const gapMinutes = Number(btnEl?.dataset?.gapMinutes || 30);
    const gapLabel = btnEl?.dataset?.gapLabel || '';

    playSfx('tick');
    spawnXpFloat(15, btnEl);

    try {
      const todayStr = formatLocalDateISO(new Date());
      const pulse = await awardGapFillerXP(todayStr, {
        dayEvents: getEventsForDate(events, todayStr),
        userId: getUserId(),
      });
      if (isMounted) mergePulseIntoState(pulse);
    } catch {
      // Do not block navigation if XP write fails transiently.
    }

    if (typeof ctx.switchApp === 'function') {
      ctx.switchApp('study', {
        mode: 'flashcard',
        source: 'calendar_gap_filler',
        suggestedCards,
        gapMinutes,
        gapLabel,
      });
    }
  }

  async function handleConfirmFinFlowSync() {
    if (!pendingSyncToast || isSyncingFinFlow) return;
    const amtInput = container.querySelector('#cal-sync-amount-input');
    const amount = Number(amtInput ? amtInput.value : pendingSyncToast.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      notifyToast('Vui lòng nhập số tiền hợp lệ lớn hơn 0 ₫.', 'warning');
      return;
    }

    isSyncingFinFlow = true;
    render();

    try {
      const res = await syncCalendarExpenseToFinFlow({
        sourceType: pendingSyncToast.sourceType,
        sourceId: pendingSyncToast.sourceId,
        title: pendingSyncToast.headline.replace(/^(Đã nạp 100%:|Xong:)\s*/i, ''),
        amount,
        txDate: pendingSyncToast.txDate,
        categoryCode: pendingSyncToast.categoryCode,
        walletId: getDefaultWalletId(),
        userId: getUserId(),
      });

      if (pendingSyncToast.sourceType === 'maintenance_log') {
        const log = maintenanceLogs.find((l) => l.id === pendingSyncToast.sourceId);
        if (log) {
          log.actualCost = amount;
          log.isSyncedFinflow = true;
          log.syncedTransactionId = res.transaction.id;
        }
      } else if (pendingSyncToast.sourceType === 'event') {
        const ev = events.find((e) => e.id === pendingSyncToast.sourceId);
        if (ev) {
          ev.isSyncedFinflow = true;
          ev.syncedTransactionId = res.transaction.id;
        }
      }

      if (typeof ctx.onFinFlowTransactionSynced === 'function') {
        ctx.onFinFlowTransactionSynced(res.transaction);
      }

      pendingSyncToast = null;
      notifyToast(`Đã ghi ${formatVnd(amount)} sang Thu Chi FinFlow!`, 'success');
    } catch (err) {
      notifyToast(err?.message || 'Không thể đồng bộ chi phí sang FinFlow.', 'error');
    } finally {
      isSyncingFinFlow = false;
      if (isMounted) render();
    }
  }

  async function handleDeleteEvent(eventId) {
    const ev = events.find((e) => e.id === eventId);
    if (!ev) return;
    if (typeof ctx.confirmAction === 'function') {
      const ok = await ctx.confirmAction(
        'Xóa sự kiện này?',
        `Sự kiện "${ev.title}" sẽ bị xóa khỏi Lịch trình.`,
        'Xóa'
      );
      if (!ok) return;
    }
    try {
      await deleteCalendarEvent(eventId, getUserId());
      if (!isMounted) return;
      events = events.filter((e) => e.id !== eventId);
      notifyToast('Đã xóa sự kiện lịch.', 'info');
      render();
    } catch (err) {
      notifyToast(err?.message || 'Không thể xóa sự kiện.', 'error');
    }
  }

  async function handleDeleteMaint(maintId) {
    const item = maintenanceItems.find((m) => m.id === maintId);
    if (!item) return;
    if (typeof ctx.confirmAction === 'function') {
      const ok = await ctx.confirmAction(
        'Xóa hạng mục bảo trì?',
        `Hạng mục "${item.title}" và lịch sử nạp liên quan sẽ bị xóa.`,
        'Xóa'
      );
      if (!ok) return;
    }
    try {
      await deleteMaintenanceItem(maintId, getUserId());
      if (!isMounted) return;
      maintenanceItems = maintenanceItems.filter((m) => m.id !== maintId);
      maintenanceLogs = maintenanceLogs.filter((l) => l.maintenanceItemId !== maintId);
      notifyToast('Đã xóa hạng mục bảo trì.', 'info');
      render();
    } catch (err) {
      notifyToast(err?.message || 'Không thể xóa hạng mục bảo trì.', 'error');
    }
  }

  async function handleModalSubmit(formEl) {
    if (isSavingModal) return;
    const fd = new FormData(formEl);

    isSavingModal = true;
    render();

    try {
      if (formEl.id === 'cal-event-form') {
        const payload = {
          title: String(fd.get('title') || '').trim(),
          eventDate: String(fd.get('eventDate') || selectedDateStr),
          startTime: String(fd.get('startTime') || '09:00'),
          endTime: String(fd.get('endTime') || '').trim(),
          category: String(fd.get('category') || 'personal'),
          recurrenceRule: String(fd.get('recurrenceRule') || 'none'),
          estimatedCost: Number(fd.get('estimatedCost') || 0),
          note: String(fd.get('note') || '').trim(),
        };
        if (payload.endTime && payload.endTime < payload.startTime) {
          throw new Error('Giờ kết thúc phải sau giờ bắt đầu.');
        }

        if (editingEventId) {
          const updated = await updateCalendarEvent(editingEventId, payload, getUserId());
          events = events.map((e) => (e.id === updated.id ? updated : e));
          notifyToast('Đã cập nhật sự kiện.', 'success');
        } else {
          const created = await createCalendarEvent(payload, getUserId());
          events.push(created);
          selectedDateStr = created.eventDate;
          weekAnchorDateStr = created.eventDate;
          notifyToast('Đã lưu sự kiện mới.', 'success');
        }
      } else if (formEl.id === 'cal-maint-form') {
        const lastDoneDate = String(fd.get('lastDoneDate') || todayDateStr);
        const [y, m, d] = lastDoneDate.split('-').map(Number);
        const now = new Date();
        const lastDoneIso = new Date(
          y,
          (m || 1) - 1,
          d || 1,
          now.getHours(),
          now.getMinutes(),
          0
        ).toISOString();

        const payload = {
          title: String(fd.get('title') || '').trim(),
          cycleDays: Number(fd.get('cycleDays') || 30),
          estimatedCost: Number(fd.get('estimatedCost') || 0),
          defaultCategoryCode: String(fd.get('defaultCategoryCode') || 'other_expense'),
          lastDoneAt: lastDoneIso,
          note: String(fd.get('note') || '').trim(),
        };

        if (editingMaintId) {
          const updated = await updateMaintenanceItem(editingMaintId, payload, getUserId());
          maintenanceItems = maintenanceItems.map((m) => (m.id === updated.id ? updated : m));
          notifyToast('Đã cập nhật hạng mục bảo trì.', 'success');
        } else {
          const created = await createMaintenanceItem(payload, getUserId());
          maintenanceItems.push(created);
          notifyToast('Đã thêm hạng mục bảo trì chu kỳ.', 'success');
        }
      }

      modalOpen = false;
      editingEventId = null;
      editingMaintId = null;
      runNotificationCheck();
    } catch (err) {
      notifyToast(err?.message || 'Không thể lưu dữ liệu.', 'error');
    } finally {
      isSavingModal = false;
      if (isMounted) render();
    }
  }

  // ==========================================================================
  // Delegated Event Listeners
  // ==========================================================================

  const onContainerClick = (e) => {
    const target = e.target;

    const retryBtn = target.closest('[data-cal-retry]');
    if (retryBtn) {
      hydrateData();
      return;
    }

    const openModalBtn = target.closest('[data-cal-open-modal]');
    if (openModalBtn) {
      modalTab = openModalBtn.getAttribute('data-cal-open-modal') === 'maintenance' ? 'maintenance' : 'event';
      editingEventId = null;
      editingMaintId = null;
      modalOpen = true;
      render();
      return;
    }

    const closeModalBtn = target.closest('[data-cal-close-modal]');
    if (closeModalBtn || target.id === 'cal-modal-backdrop') {
      modalOpen = false;
      editingEventId = null;
      editingMaintId = null;
      render();
      return;
    }

    const modalTabBtn = target.closest('[data-cal-modal-tab]');
    if (modalTabBtn) {
      modalTab = modalTabBtn.getAttribute('data-cal-modal-tab') === 'maintenance' ? 'maintenance' : 'event';
      render();
      return;
    }

    const selectDateBtn = target.closest('[data-cal-select-date]');
    if (selectDateBtn) {
      selectedDateStr = selectDateBtn.getAttribute('data-cal-select-date') || todayDateStr;
      render();
      return;
    }

    const shiftWeekBtn = target.closest('[data-cal-week-shift]');
    if (shiftWeekBtn) {
      const delta = Number(shiftWeekBtn.getAttribute('data-cal-week-shift') || 0);
      weekAnchorDateStr = addDaysISO(weekAnchorDateStr, delta);
      selectedDateStr = addDaysISO(selectedDateStr, delta);
      render();
      return;
    }

    if (target.closest('[data-cal-goto-today]')) {
      const today = formatLocalDateISO(new Date());
      selectedDateStr = today;
      weekAnchorDateStr = today;
      render();
      return;
    }

    const upcomingBtn = target.closest('[data-cal-complete-upcoming]');
    if (upcomingBtn) {
      handleCompleteEvent(
        upcomingBtn.getAttribute('data-cal-complete-upcoming'),
        formatLocalDateISO(new Date()),
        upcomingBtn
      );
      return;
    }

    const toggleEvBtn = target.closest('[data-cal-toggle-event]');
    if (toggleEvBtn) {
      handleCompleteEvent(
        toggleEvBtn.getAttribute('data-cal-toggle-event'),
        toggleEvBtn.getAttribute('data-cal-occ-date'),
        toggleEvBtn
      );
      return;
    }

    const editEvBtn = target.closest('[data-cal-edit-event]');
    if (editEvBtn) {
      editingEventId = editEvBtn.getAttribute('data-cal-edit-event');
      editingMaintId = null;
      modalTab = 'event';
      modalOpen = true;
      render();
      return;
    }

    const delEvBtn = target.closest('[data-cal-delete-event]');
    if (delEvBtn) {
      handleDeleteEvent(delEvBtn.getAttribute('data-cal-delete-event'));
      return;
    }

    const rechargeBtn = target.closest('[data-cal-recharge]');
    if (rechargeBtn) {
      handleRechargeMaint(rechargeBtn.getAttribute('data-cal-recharge'), rechargeBtn);
      return;
    }

    const editMaintBtn = target.closest('[data-cal-edit-maint]');
    if (editMaintBtn) {
      editingMaintId = editMaintBtn.getAttribute('data-cal-edit-maint');
      editingEventId = null;
      modalTab = 'maintenance';
      modalOpen = true;
      render();
      return;
    }

    const delMaintBtn = target.closest('[data-cal-delete-maint]');
    if (delMaintBtn) {
      handleDeleteMaint(delMaintBtn.getAttribute('data-cal-delete-maint'));
      return;
    }

    const pulseBtn = target.closest('[data-cal-pulse]');
    if (pulseBtn) {
      handleSelectPulse(pulseBtn.getAttribute('data-cal-pulse'), pulseBtn);
      return;
    }

    const gapBtn = target.closest('[data-cal-gap-jump]');
    if (gapBtn) {
      handleGapFillerJump(gapBtn);
      return;
    }

    if (target.closest('[data-cal-sync-dismiss]')) {
      pendingSyncToast = null;
      render();
      return;
    }

    if (target.closest('[data-cal-sync-confirm]')) {
      handleConfirmFinFlowSync();
    }
  };

  const onContainerSubmit = (e) => {
    const form = e.target;
    if (form && (form.id === 'cal-event-form' || form.id === 'cal-maint-form')) {
      e.preventDefault();
      handleModalSubmit(form);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && modalOpen) {
      modalOpen = false;
      editingEventId = null;
      editingMaintId = null;
      render();
    }
  };

  const onActionPayloadEvent = (e) => {
    if (e?.detail?.appId === 'calendar' && e.detail.actionPayload) {
      pendingDeepLink = e.detail.actionPayload;
      applyDeepLinkIfPending();
    }
  };

  container.addEventListener('click', onContainerClick);
  container.addEventListener('submit', onContainerSubmit);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('os:action-payload', onActionPayloadEvent);

  startTimers();
  hydrateData();

  return () => {
    isMounted = false;
    if (countdownTimerId) {
      window.clearInterval(countdownTimerId);
      countdownTimerId = null;
    }
    if (notifyPollTimerId) {
      window.clearInterval(notifyPollTimerId);
      notifyPollTimerId = null;
    }
    for (const id of activeTimers) {
      window.clearTimeout(id);
    }
    activeTimers.clear();
    for (const node of activeFxNodes) {
      node.remove();
    }
    activeFxNodes.clear();

    container.removeEventListener('click', onContainerClick);
    container.removeEventListener('submit', onContainerSubmit);
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('os:action-payload', onActionPayloadEvent);

    if (audioCtx && typeof audioCtx.close === 'function') {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  };
}
