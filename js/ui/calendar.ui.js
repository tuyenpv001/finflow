/**
 * Lịch & Bảo Trì V4 — Independent Habit-Forming Light App.
 * Thứ tự trang: Bầu trời trong ngày (đếm ngược + "Xong việc này") -> dải tuần -> việc hôm nay ->
 * khoảng trống để ôn thẻ -> tâm trạng + biểu đồ 14 ngày -> bảo trì định kỳ.
 * Chạm vào một dòng để sửa; nút xóa nằm trong form sửa. Vẽ lại trang luôn giữ vị trí cuộn và form đang gõ dở.
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { setGlance } from '../core/os-glance.js';
import { escapeHtml, refreshIcons } from './components.ui.js';
import { hapticTap } from './swipe.ui.js';
import {
  CALENDAR_EVENT_CATEGORIES,
  DAILY_PULSE_LEVELS,
  MAINTENANCE_CATEGORY_OPTIONS,
  RECURRENCE_RULES,
  addDaysISO,
  build14DayHeatmap,
  buildDayArc,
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
  summarizeRecentWeek,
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
const WEEKDAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const RHYTHM_BARS = [
  { height: 6, cls: 'bg-slate-200' },
  { height: 18, cls: 'bg-emerald-200' },
  { height: 32, cls: 'bg-emerald-400' },
  { height: 48, cls: 'bg-emerald-600' },
];

// Cung mặt trời trong khung 358 x 168: tâm (179, 150), bán kính 150 x 116.
function arcPoint(t) {
  const angle = Math.PI * t;
  return { x: 179 - 150 * Math.cos(angle), y: 150 - 116 * Math.sin(angle) };
}

function arcPath(toT) {
  const steps = Math.max(1, Math.round(toT * 48));
  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const { x, y } = arcPoint((toT * i) / steps);
    points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `M ${points.join(' L ')}`;
}

function getGreeting(hour) {
  if (hour < 11) return 'Chào buổi sáng';
  if (hour < 14) return 'Chào buổi trưa';
  if (hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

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
  let hasPlayedIntro = false;
  let modalShown = false;
  const modalDrafts = new Map();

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
    tag.textContent = `+${points} XP`;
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
    // Đang nhập dở thì không vẽ lại; lần kiểm tra sau khi đóng sẽ cập nhật.
    if (lastNowMinuteKey && lastNowMinuteKey !== minuteKey) {
      if (modalOpen || pendingSyncToast) return;
      lastNowMinuteKey = minuteKey;
      render();
      return;
    }
    lastNowMinuteKey = minuteKey;

    const upcoming = getNextUpcomingEvent(events, now);
    const cdEl = container.querySelector('#cal-live-countdown');
    if (cdEl && upcoming) {
      cdEl.textContent = getCountdownText(upcoming);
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
        <div class="w-full pl-2 pr-3 h-14 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1 min-w-0 flex-1">
            ${renderOsSwitcherButton('light')}
            <div class="min-w-0 flex-1">
              <h1 class="text-base font-extrabold tracking-tight text-slate-900 truncate leading-tight">Lịch &amp; Bảo Trì</h1>
              <p id="cal-header-rank" class="text-[13px] font-semibold text-indigo-600 truncate leading-tight tabular-nums">Cấp ${stats.level} • ${stats.totalXP} XP</p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <div
              class="${stats.streakDays > 0 ? 'inline-flex' : 'hidden'} h-11 min-h-[44px] px-2.5 rounded-[6px] bg-amber-50 border border-amber-200 text-amber-700 items-center gap-1 text-[13px] font-bold whitespace-nowrap shrink-0 tabular-nums"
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

  function getCountdownText(upcoming) {
    if (upcoming.isOverdue) return 'Đã qua giờ';
    return upcoming.isOngoing ? 'Đang diễn ra' : upcoming.formattedCountdown;
  }

  function renderDaySky(nowDate, todayEvents, isIntro) {
    const arc = buildDayArc(todayEvents, nowDate);
    const upcoming = getNextUpcomingEvent(events, nowDate);
    const sun = arcPoint(arc.nowT);
    const isNight = arc.phase === 'night';
    const isNumeric = upcoming && !upcoming.isOverdue && !upcoming.isOngoing;

    const stars = isNight
      ? [[38, 34], [88, 18], [150, 40], [226, 22], [286, 44], [326, 16], [60, 74], [306, 92]]
          .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1 : 1.6}" fill="#fff" opacity="${i % 2 ? 0.5 : 0.8}"/>`)
          .join('')
      : '';

    const beads = arc.beads
      .map((bead) => {
        const { x, y } = arcPoint(bead.t);
        const isNext = upcoming && String(upcoming.event.id) === bead.id && !bead.done;
        return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isNext ? 7 : 5.5}" fill="${
          bead.done ? '#34d399' : isNext ? '#fff' : '#1e293b'
        }" stroke="#fff" stroke-width="2"/>`;
      })
      .join('');

    let center = '';
    if (upcoming) {
      center = `
        <p class="text-[13px] font-semibold text-white/90">${
          upcoming.isOverdue ? 'Chưa đánh dấu xong' : upcoming.isOngoing ? 'Bắt đầu' : 'Tiếp theo'
        } · ${escapeHtml(upcoming.event.startTime)}</p>
        <p id="cal-live-countdown" class="${isNumeric ? 'font-display text-[34px] font-bold' : 'text-[24px] font-extrabold'} leading-tight tabular-nums text-white">${escapeHtml(getCountdownText(upcoming))}</p>
      `;
    } else if (arc.allDone) {
      center = `
        <p class="text-[28px] font-extrabold leading-tight text-white">Trọn ngày!</p>
        <p class="mt-1 text-[15px] font-semibold text-white">Xong cả ${arc.totalCount} việc hôm nay</p>
      `;
    } else {
      center = `
        <p class="text-[24px] font-extrabold leading-tight text-white">Ngày trống</p>
        <p class="mt-1 text-[15px] font-semibold text-white">Chưa có việc nào hôm nay</p>
      `;
    }

    const action = upcoming
      ? `<button
          type="button"
          data-cal-complete-upcoming="${escapeHtml(upcoming.event.id)}"
          class="h-12 w-full rounded-[6px] bg-white text-slate-900 text-[15px] font-extrabold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
        ><i data-lucide="check" class="w-5 h-5 text-emerald-700"></i>Xong việc này</button>`
      : `<button
          type="button"
          data-cal-open-modal="event"
          class="h-12 w-full rounded-[6px] bg-white/15 border border-white/50 text-white text-[15px] font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
        ><i data-lucide="plus" class="w-5 h-5"></i>${arc.allDone ? 'Thêm việc khác' : 'Lên lịch hôm nay'}</button>`;

    return `
      <section class="day-sky relative overflow-hidden rounded-[6px] text-white shadow-lg" data-phase="${arc.phase}">
        <div class="flex items-start justify-between gap-3 px-4 pt-4">
          <div class="min-w-0">
            <p class="text-[17px] font-extrabold leading-tight">${getGreeting(nowDate.getHours())}</p>
            <p class="mt-0.5 text-[13px] font-medium text-white/90">${WEEKDAY_NAMES[nowDate.getDay()]}, ${escapeHtml(formatShortDayMonth(formatLocalDateISO(nowDate)))}</p>
          </div>
          ${
            arc.totalCount > 0
              ? `<p class="shrink-0 text-right leading-tight"><span class="font-display text-[20px] font-bold tabular-nums">${arc.doneCount}/${arc.totalCount}</span><span class="block text-[13px] text-white/90">việc xong</span></p>`
              : ''
          }
        </div>

        <div class="relative">
          <svg viewBox="0 0 358 168" class="block w-full" aria-hidden="true">
            ${stars}
            <path d="${arcPath(1)}" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>
            ${
              arc.nowT > 0
                ? `<path d="${arcPath(arc.nowT)}" pathLength="100" stroke-dasharray="100" class="${isIntro ? 'arc-draw' : ''}" fill="none" stroke="${arc.allDone ? '#6ee7b7' : '#fde68a'}" stroke-width="3" stroke-linecap="round"/>`
                : ''
            }
            <line x1="12" y1="150" x2="346" y2="150" stroke="#fff" stroke-opacity="0.4"/>
            <circle class="day-sun" cx="${sun.x.toFixed(1)}" cy="${sun.y.toFixed(1)}" r="19" fill="${isNight ? '#c7d2fe' : '#fde68a'}"/>
            <circle cx="${sun.x.toFixed(1)}" cy="${sun.y.toFixed(1)}" r="9.5" fill="${isNight ? '#e0e7ff' : '#fcd34d'}"/>
            ${beads}
          </svg>
          <div class="absolute inset-x-[22%] bottom-[12%] flex min-h-[52%] flex-col items-center justify-end text-center">${center}</div>
        </div>

        <div class="px-4 pb-4">
          ${
            upcoming
              ? `<h2 class="mb-3 text-center text-[17px] font-bold leading-snug text-white line-clamp-2 break-words">${escapeHtml(upcoming.event.title)}</h2>`
              : ''
          }
          ${action}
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
            <p class="text-[15px] font-bold text-slate-900 leading-snug">${escapeHtml(gap.headline)}</p>
            <p class="text-[13px] text-indigo-800 leading-snug">${escapeHtml(gap.subline)}</p>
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
        <div class="flex items-center gap-1">
          <button type="button" data-cal-week-shift="-7" class="w-11 h-11 rounded-[6px] text-slate-700 inline-flex items-center justify-center shrink-0 active:scale-95 transition" aria-label="Tuần trước"><i data-lucide="chevron-left" class="w-5 h-5"></i></button>
          <p class="flex-1 min-w-0 text-center text-[15px] font-bold text-slate-900 truncate">${escapeHtml(heading)}</p>
          ${
            days.some((d) => d.isToday && d.isSelected)
              ? ''
              : '<button type="button" data-cal-goto-today class="h-11 px-2 rounded-[6px] text-[13px] font-bold text-indigo-700 whitespace-nowrap shrink-0">Hôm nay</button>'
          }
          <button type="button" data-cal-week-shift="7" class="w-11 h-11 rounded-[6px] text-slate-700 inline-flex items-center justify-center shrink-0 active:scale-95 transition" aria-label="Tuần sau"><i data-lucide="chevron-right" class="w-5 h-5"></i></button>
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
                  ? 'bg-white'
                  : 'bg-indigo-500'
                : d.hasEvents
                  ? d.isSelected
                    ? 'bg-emerald-400'
                    : 'bg-emerald-500'
                  : 'bg-transparent';

              return `
                <button
                  type="button"
                  data-cal-select-date="${escapeHtml(d.dateStr)}"
                  class="${btnCls}"
                >
                  <span class="text-[13px] font-medium leading-none ${d.isSelected ? 'text-slate-300' : 'text-slate-500'}">${d.label}</span>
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

  function renderMaintenanceRing(health) {
    const color =
      health.statusTier === 'healthy' ? '#059669' : health.statusTier === 'warning' ? '#d97706' : '#e11d48';
    const overdue = health.daysLeft < 0;
    const days = Math.abs(health.daysLeft);
    return `
      <span class="relative w-12 h-12 shrink-0" aria-hidden="true">
        <svg viewBox="0 0 48 48" class="w-12 h-12 -rotate-90">
          <circle cx="24" cy="24" r="20" fill="none" stroke="${overdue ? color : '#e2e8f0'}" stroke-width="5"/>
          ${overdue ? '' : `<circle cx="24" cy="24" r="20" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="${Math.max(3, health.healthPct)} 100"/>`}
        </svg>
        <span class="absolute inset-0 flex items-center justify-center font-display text-[15px] font-bold tabular-nums ${overdue ? 'text-rose-700' : 'text-slate-900'}">${overdue ? '!' : days}</span>
      </span>
    `;
  }

  function renderMaintenanceSection(nowDate) {
    const sorted = sortMaintenanceByUrgency(maintenanceItems, nowDate);
    const rowsMarkup = sorted
      .map((item) => {
        const { health } = item;
        const isFull = health.healthPct >= 100;
        const isPending = inFlightMaintIds.has(item.id);
        const overdue = health.daysLeft < 0;
        const statusText = overdue
          ? `Trễ ${Math.abs(health.daysLeft)} ngày`
          : health.daysLeft === 0
            ? 'Đến hạn hôm nay'
            : `Còn ${health.daysLeft} ngày`;
        const statusColor =
          health.statusTier === 'critical'
            ? 'text-rose-700'
            : health.statusTier === 'warning'
              ? 'text-amber-700'
              : 'text-slate-600';
        const costText = item.estimatedCost > 0 ? ` · ${formatVnd(item.estimatedCost)}` : '';

        return `
          <li data-focus-id="${escapeHtml(item.id)}" class="flex items-center gap-3 px-3 py-3 ${
            focusHighlightId === item.id ? 'calendar-focus-highlight' : ''
          }">
            <button type="button" data-cal-edit-maint="${escapeHtml(item.id)}" class="flex flex-1 min-w-0 items-center gap-3 text-left min-h-[48px]" aria-label="Sửa ${escapeHtml(item.title)}, ${escapeHtml(statusText)}">
              ${renderMaintenanceRing(health)}
              <span class="min-w-0 flex-1">
                <span class="block text-[15px] font-bold leading-snug text-slate-900 line-clamp-2 break-words">${escapeHtml(item.title)}</span>
                <span class="mt-0.5 block text-[13px] tabular-nums text-slate-600"><span class="font-semibold ${statusColor}">${escapeHtml(statusText)}</span>${escapeHtml(costText)}</span>
              </span>
            </button>
            <button
              type="button"
              data-cal-recharge="${escapeHtml(item.id)}"
              ${isFull || isPending ? 'disabled' : ''}
              class="h-11 min-w-[76px] px-3 shrink-0 rounded-[6px] text-[13px] font-bold whitespace-nowrap active:scale-95 transition ${
                isFull
                  ? 'bg-emerald-50 text-emerald-700'
                  : health.isCritical
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-800'
              }"
            >${isPending ? 'Đang lưu' : isFull ? 'Vừa làm' : 'Đã làm'}</button>
          </li>
        `;
      })
      .join('');

    return `
      <section id="cal-section-maintenance" class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[17px] font-bold text-slate-900 truncate">Bảo trì định kỳ</h3>
          ${
            sorted.length
              ? `<button type="button" data-cal-open-modal="maintenance" class="min-h-[44px] px-2 -mr-2 rounded-[6px] text-[13px] font-bold text-indigo-700 whitespace-nowrap shrink-0">+ Thêm</button>`
              : ''
          }
        </div>
        ${
          sorted.length
            ? `<ul class="bg-white rounded-[6px] border border-slate-200 shadow-sm divide-y divide-slate-100">${rowsMarkup}</ul>`
            : `
              <div class="rounded-[6px] border border-dashed border-slate-300 bg-white p-5 text-center space-y-3">
                <p class="text-[15px] font-bold text-slate-900">Những việc hay quên, để máy nhớ</p>
                <p class="text-[13px] text-slate-600">Thay nhớt xe, vệ sinh máy lạnh, khám răng: đặt chu kỳ một lần, tới hạn sẽ nhắc.</p>
                <button type="button" data-cal-open-modal="maintenance" class="h-11 px-4 rounded-[6px] bg-slate-900 text-white text-[15px] font-bold">Thêm việc định kỳ</button>
              </div>`
        }
      </section>
    `;
  }

  function renderTimelineSection(nowDate) {
    const timeline = buildDayTimelineWithNowMarker(events, selectedDateStr, nowDate);
    const shortDate = formatShortDayMonth(selectedDateStr);

    const nowMarkerMarkup = `
      <li class="flex items-center gap-2 py-0.5" aria-label="Bây giờ là ${escapeHtml(timeline.nowTimeLabel)}">
        <span class="w-12 shrink-0 text-right font-mono-num text-[13px] font-bold tabular-nums text-rose-700">${escapeHtml(timeline.nowTimeLabel)}</span>
        <span class="w-2.5 h-2.5 rounded-full bg-rose-600 ring-4 ring-rose-100 shrink-0"></span>
        <span class="h-[2px] flex-1 bg-rose-300"></span>
      </li>
    `;

    let bodyMarkup = '';
    if (timeline.events.length === 0) {
      bodyMarkup = `
        <div class="rounded-[6px] border border-dashed border-slate-300 bg-white p-5 text-center space-y-3">
          <p class="text-[15px] text-slate-600">${timeline.isToday ? 'Thêm một việc nhỏ để bắt đầu ngày.' : `Ngày ${escapeHtml(shortDate)} chưa có việc nào.`}</p>
          ${timeline.isToday ? '' : '<button type="button" data-cal-open-modal="event" class="h-11 px-4 rounded-[6px] bg-slate-900 text-white text-[15px] font-bold">Thêm việc</button>'}
        </div>
      `;
    } else {
      const chunks = [];
      timeline.events.forEach((ev, idx) => {
        if (timeline.isToday && idx === timeline.nowInsertIndex) chunks.push(nowMarkerMarkup);

        const catMeta = CALENDAR_EVENT_CATEGORIES[ev.category] || CALENDAR_EVENT_CATEGORIES.personal;
        const recMeta =
          ev.recurrenceRule && ev.recurrenceRule !== 'none' ? RECURRENCE_RULES[ev.recurrenceRule] : null;
        const focusCls = focusHighlightId === ev.id ? 'calendar-focus-highlight' : '';
        const isPending = inFlightEventIds.has(ev.id);
        const metaParts = [
          escapeHtml(catMeta.label),
          recMeta ? escapeHtml(recMeta.label) : '',
          ev.estimatedCost > 0
            ? `<span class="font-semibold tabular-nums whitespace-nowrap">${escapeHtml(formatVnd(ev.estimatedCost))}</span>`
            : '',
          ev.isSyncedFinflow ? '<span class="font-semibold text-emerald-700">Đã ghi Thu chi</span>' : '',
        ].filter(Boolean);

        chunks.push(`
          <li class="flex items-stretch gap-3" data-focus-id="${escapeHtml(ev.id)}">
            <div class="w-12 shrink-0 pt-3 text-right font-mono-num tabular-nums leading-tight">
              <span class="block text-[14px] font-bold ${ev.isCompleted ? 'text-slate-600' : 'text-slate-900'}">${escapeHtml(ev.startTime)}</span>
              ${ev.endTime ? `<span class="block text-[13px] text-slate-600">${escapeHtml(ev.endTime)}</span>` : ''}
            </div>
            <div class="relative flex flex-1 min-w-0 items-center overflow-hidden rounded-[6px] border shadow-sm transition-colors ${
              ev.isCompleted ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-white'
            } ${focusCls}">
              <span class="absolute inset-y-0 left-0 w-1" style="background-color: ${escapeHtml(ev.isCompleted ? '#10b981' : ev.color || catMeta.color)}"></span>
              <button type="button" data-cal-edit-event="${escapeHtml(ev.id)}" class="flex-1 min-w-0 min-h-[60px] py-2.5 pl-4 pr-1 text-left" aria-label="Sửa ${escapeHtml(ev.title)}">
                <span class="block text-[15px] font-bold leading-snug line-clamp-2 break-words ${
                  ev.isCompleted ? 'line-through text-slate-600' : 'text-slate-900'
                }">${escapeHtml(ev.title)}</span>
                <span class="mt-0.5 block text-[13px] leading-snug text-slate-600">${metaParts.join(' · ')}</span>
                ${ev.note ? `<span class="mt-0.5 block text-[13px] text-slate-600 line-clamp-2 break-words">${escapeHtml(ev.note)}</span>` : ''}
              </button>
              <button
                type="button"
                data-cal-toggle-event="${escapeHtml(ev.id)}"
                data-cal-occ-date="${escapeHtml(ev.eventDate)}"
                ${isPending ? 'disabled' : ''}
                class="self-stretch w-14 shrink-0 flex items-center justify-center active:scale-90 transition disabled:opacity-60"
                aria-pressed="${ev.isCompleted}"
                aria-label="${ev.isCompleted ? 'Bỏ đánh dấu xong' : 'Đánh dấu xong'}: ${escapeHtml(ev.title)}"
              >
                <span class="w-8 h-8 rounded-[6px] border-2 flex items-center justify-center ${
                  ev.isCompleted ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-slate-400 bg-white'
                }">${ev.isCompleted ? '<i data-lucide="check" class="w-5 h-5"></i>' : ''}</span>
              </button>
            </div>
          </li>
        `);
      });

      if (timeline.isToday && timeline.nowInsertIndex >= timeline.events.length) chunks.push(nowMarkerMarkup);
      bodyMarkup = `<ul class="space-y-2.5">${chunks.join('')}</ul>`;
    }

    return `
      <section id="cal-section-timeline" class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[17px] font-bold text-slate-900 truncate">${timeline.isToday ? 'Việc hôm nay' : `Ngày ${escapeHtml(shortDate)}`}</h3>
          ${
            timeline.events.length
              ? `<button type="button" data-cal-open-modal="event" class="min-h-[44px] px-2 -mr-2 rounded-[6px] text-[13px] font-bold text-indigo-700 whitespace-nowrap shrink-0">+ Thêm việc</button>`
              : ''
          }
        </div>
        ${bodyMarkup}
      </section>
    `;
  }

  function renderDailyPulseSection(heatmapData, todayStr, isIntro) {
    const activeLevel = getTodayPulseRow()?.pulseLevel || null;
    const today = heatmapData.days[heatmapData.days.length - 1];
    const week = summarizeRecentWeek(dailyPulses, today, todayStr);
    const diff = week.doneCount - week.previousDoneCount;

    const buttonsMarkup = Object.values(DAILY_PULSE_LEVELS)
      .map((item) => {
        const isActive = activeLevel === item.key;
        return `
          <button
            type="button"
            data-cal-pulse="${item.key}"
            aria-pressed="${isActive}"
            ${inFlightPulse ? 'disabled' : ''}
            class="min-h-[72px] rounded-[6px] border-2 flex flex-col items-center justify-center gap-1 active:scale-95 transition disabled:opacity-60 ${
              isActive ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white text-slate-700'
            }"
          >
            <span class="text-[24px] leading-none">${item.emoji}</span>
            <span class="text-[13px] font-bold">${escapeHtml(item.label)}</span>
          </button>
        `;
      })
      .join('');

    const barsMarkup = heatmapData.days
      .map((d, i) => {
        const bar = RHYTHM_BARS[d.level] || RHYTHM_BARS[0];
        const emoji = d.pulseLevel ? DAILY_PULSE_LEVELS[d.pulseLevel]?.emoji || '' : '';
        return `
          <div class="flex flex-1 flex-col items-center justify-end gap-1" title="${escapeHtml(d.label)}">
            <div class="w-full rounded-[3px] ${bar.cls} ${isIntro ? 'grow-up' : ''} ${d.isToday ? 'ring-2 ring-indigo-600 ring-offset-1' : ''}" style="height:${bar.height}px;animation-delay:${i * 30}ms"></div>
            <span class="h-4 text-[12px] leading-4">${emoji}</span>
          </div>
        `;
      })
      .join('');

    return `
      <section id="cal-section-pulse" class="bg-white rounded-[6px] p-4 border border-slate-200 shadow-sm space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[17px] font-bold text-slate-900">Hôm nay bạn thấy sao?</h3>
          ${activeLevel ? '<span class="text-[13px] font-semibold text-emerald-700">Đã lưu</span>' : '<span class="text-[13px] font-semibold text-slate-600">+10 XP</span>'}
        </div>
        <div class="grid grid-cols-3 gap-2">${buttonsMarkup}</div>

        <div class="border-t border-slate-100 pt-3">
          <div class="flex items-baseline justify-between gap-2">
            <p class="text-[13px] text-slate-600"><span class="font-display text-[20px] font-bold text-slate-900 tabular-nums">${week.doneCount}</span> việc xong trong 7 ngày</p>
            ${
              diff > 0
                ? `<p class="text-[13px] font-semibold text-emerald-700 whitespace-nowrap">Hơn tuần trước ${diff}</p>`
                : ''
            }
          </div>
          <div class="mt-2 flex h-[76px] items-end gap-1" role="img" aria-label="Nhịp 14 ngày, ${week.activeDays} trong 7 ngày gần nhất có hoạt động">${barsMarkup}</div>
          <div class="flex justify-between text-[13px] text-slate-600"><span>14 ngày trước</span><span>Hôm nay</span></div>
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
              Ghi vào ví <span class="font-semibold text-white">${escapeHtml(walletName)}</span> bên Thu chi?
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
          >${isSyncingFinFlow ? 'Đang ghi...' : 'Ghi khoản chi'}</button>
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
        ${
          editingEvent?.recurrenceRule && editingEvent.recurrenceRule !== 'none'
            ? '<p class="rounded-[6px] bg-indigo-50 px-3 py-2 text-[13px] text-indigo-800">Việc lặp lại: thay đổi áp dụng cho mọi lần lặp.</p>'
            : ''
        }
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
          ${
            editingEvent
              ? `<button type="button" data-cal-delete-event="${escapeHtml(editingEvent.id)}" class="h-12 px-4 shrink-0 rounded-[6px] bg-rose-50 text-rose-700 text-[15px] font-bold inline-flex items-center gap-2"><i data-lucide="trash-2" class="w-5 h-5"></i>Xóa</button>`
              : ''
          }
          <button
            type="submit"
            ${isSavingModal ? 'disabled' : ''}
            class="flex-1 h-12 rounded-[6px] bg-slate-900 hover:bg-indigo-600 text-white text-[15px] font-bold disabled:opacity-60"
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
            <label class="block text-[13px] font-semibold text-slate-600 mb-1">Danh mục chi</label>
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
          <label class="block text-[13px] font-semibold text-slate-600 mb-1">Ghi chú</label>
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
          ${
            editingMaint
              ? `<button type="button" data-cal-delete-maint="${escapeHtml(editingMaint.id)}" class="h-12 px-4 shrink-0 rounded-[6px] bg-rose-50 text-rose-700 text-[15px] font-bold inline-flex items-center gap-2"><i data-lucide="trash-2" class="w-5 h-5"></i>Xóa</button>`
              : ''
          }
          <button
            type="submit"
            ${isSavingModal ? 'disabled' : ''}
            class="flex-1 h-12 rounded-[6px] bg-slate-900 hover:bg-indigo-600 text-white text-[15px] font-bold disabled:opacity-60"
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
    const isIntro = !hasPlayedIntro;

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
            <div class="w-10 h-10 rounded-[6px] bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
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
        ${renderDaySky(now, todayEvents, isIntro)}
        ${renderWeekStrip(todayStr)}
        ${renderTimelineSection(now)}
        ${renderSmartGapFiller(smartGap)}
        ${renderDailyPulseSection(heatmapData, todayStr, isIntro)}
        ${renderMaintenanceSection(now)}
      `;
      hasPlayedIntro = true;
      setGlance(
        'calendar',
        heatmapData.todayTotal > 0
          ? `${heatmapData.todayDone}/${heatmapData.todayTotal} việc hôm nay`
          : 'Hôm nay trống lịch'
      );
    }

    // Vẽ lại toàn màn hình nhưng giữ vị trí cuộn và những gì đang nhập trong biểu mẫu.
    const previousScroll = container.querySelector('main')?.scrollTop || 0;
    captureModalDraft();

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

    const mainEl = container.querySelector('main');
    if (mainEl) mainEl.scrollTop = previousScroll;
    restoreModalDraft();
    refreshIcons(container);
  }

  function getModalDraftKey() {
    return `${modalTab}:${editingEventId || ''}:${editingMaintId || ''}`;
  }

  function captureModalDraft() {
    const form = container.querySelector('#cal-event-form, #cal-maint-form');
    if (form?.dataset.draftKey) {
      modalDrafts.set(form.dataset.draftKey, Object.fromEntries(new FormData(form)));
    }
  }

  function restoreModalDraft() {
    const wasShown = modalShown;
    modalShown = modalOpen;
    if (!modalOpen) {
      modalDrafts.clear();
      return;
    }
    if (wasShown) container.querySelector('#cal-modal-backdrop > div')?.classList.remove('animate-sheet');
    const form = container.querySelector('#cal-event-form, #cal-maint-form');
    if (!form) return;
    form.dataset.draftKey = getModalDraftKey();
    const draft = modalDrafts.get(form.dataset.draftKey);
    if (!draft) return;
    for (const [name, value] of Object.entries(draft)) {
      const field = form.elements.namedItem(name);
      if (field && 'value' in field) field.value = value;
    }
  }

  /** Dấu lớn giữa màn hình khi xong việc cuối cùng của hôm nay. */
  function celebrateFullDay(originEl) {
    hapticTap(40);
    notifyToast('Trọn ngày! Bạn đã xong hết việc hôm nay.', 'success');
    if (prefersReducedMotion()) return;
    const el = document.createElement('div');
    el.className =
      'stamp-overlay px-6 py-3 rounded-[6px] border-4 border-emerald-600 bg-white text-emerald-700 text-2xl font-extrabold shadow-2xl whitespace-nowrap';
    el.textContent = 'TRỌN NGÀY';
    appendFxNode(el, 980);
    burstParticles(null);
    trackTimeout(() => burstParticles(originEl), 180);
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
        hapticTap();
        const todayStr = formatLocalDateISO(new Date());
        const isFullDay =
          targetDate === todayStr && getEventsForDate(events, todayStr).every((e) => e.isCompleted);
        if (isFullDay) celebrateFullDay(originEl);
        else burstParticles(originEl);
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
          headline: `Xong: ${item.title}`,
          amount: item.estimatedCost,
          txDate: todayStr,
          categoryCode: item.defaultCategoryCode || 'other_expense',
        };
      } else {
        notifyToast(`Xong "${item.title}". Chu kỳ mới bắt đầu từ hôm nay.`, 'success');
      }
    } catch (err) {
      notifyToast(err?.message || 'Chưa lưu được. Thử lại nhé.', 'error');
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
      notifyToast(err?.message || 'Chưa lưu được cảm nhận hôm nay. Thử lại nhé.', 'error');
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
      notifyToast(`Đã ghi ${formatVnd(amount)} sang Thu chi.`, 'success');
    } catch (err) {
      notifyToast(err?.message || 'Chưa ghi được khoản chi. Thử lại nhé.', 'error');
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
        ev.recurrenceRule && ev.recurrenceRule !== 'none'
          ? `"${ev.title}" là việc lặp lại. Mọi lần lặp sẽ bị xóa.`
          : `"${ev.title}" sẽ bị xóa khỏi lịch.`,
        'Xóa'
      );
      if (!ok) return;
    }
    try {
      await deleteCalendarEvent(eventId, getUserId());
      if (!isMounted) return;
      events = events.filter((e) => e.id !== eventId);
      modalOpen = false;
      editingEventId = null;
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
        `"${item.title}" và lịch sử các lần đã làm sẽ bị xóa.`,
        'Xóa'
      );
      if (!ok) return;
    }
    try {
      await deleteMaintenanceItem(maintId, getUserId());
      if (!isMounted) return;
      maintenanceItems = maintenanceItems.filter((m) => m.id !== maintId);
      modalOpen = false;
      editingMaintId = null;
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
