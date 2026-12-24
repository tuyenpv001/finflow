/**
 * Personal Life OS — Notification Center Drawer UI (In-App + Web Push PWA + Telegram Phase 2).
 * Chuẩn Mobile-First: rounded-[6px], font 13px–16px, touch target >= 44px, chống rớt chữ.
 */

import { escapeHtml, refreshIcons, showToast } from './components.ui.js';
import {
  DEFAULT_NOTIFY_SETTINGS,
  NOTIFY_APP_META,
  NOTIFY_SETTINGS_APP_KEYS,
  buildDedupeKey,
  formatRelativeTime,
  isQuietHours,
  normalizeNotifySettings,
} from '../rules/notify.rules.js';
import {
  createNotification,
  fetchNotifications,
  getNotifySettings,
  getUnreadCount,
  getWebPushSupportStatus,
  isDeviceNotifyEnabled,
  markAllAsRead,
  markAsRead,
  saveNotifySettings,
  subscribeWebPush,
  unsubscribeWebPush,
} from '../services/notify.service.js';

const TEST_NOTIFICATION = {
  app_id: 'os',
  type: 'test',
  title: 'Thông báo thử',
  body: 'Máy này nhận được nhắc việc rồi.',
  action_payload: {},
};

let drawerState = {
  isOpen: false,
  activeTab: 'list',
  loadingList: false,
  loadingSettings: false,
  savingSettings: false,
  togglingPush: false,
  creatingTest: false,
  markingAll: false,
  listError: '',
  settingsError: '',
  notifications: [],
  unreadCount: 0,
  settings: normalizeNotifySettings(DEFAULT_NOTIFY_SETTINGS),
};

let onNavigateCallback = null;
let onUnreadCountChangeCallback = null;
let globalEscapeBound = false;

function emitUnreadCount(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  drawerState.unreadCount = safeCount;
  if (typeof onUnreadCountChangeCallback === 'function') {
    onUnreadCountChangeCallback(safeCount);
  }
}

function ensureDrawerRoot() {
  if (typeof document === 'undefined' || !document.body) return null;
  let root = document.getElementById('os-notify-drawer');
  if (!root) {
    root = document.createElement('div');
    root.id = 'os-notify-drawer';
    root.className =
      'hidden fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end md:items-stretch md:justify-end p-0';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Life OS — Trung tâm thông báo');
    document.body.appendChild(root);
  }
  bindDrawerEvents(root);
  return root;
}

function renderToggleSwitch({ attr, checked, disabled = false, label }) {
  const trackCls = checked
    ? 'bg-emerald-500 border-emerald-400'
    : 'bg-slate-700 border-slate-600';
  const knobCls = checked ? 'translate-x-5 bg-white' : 'translate-x-0.5 bg-slate-200';
  const disabledCls = disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer';

  return `
    <button
      type="button"
      role="switch"
      aria-checked="${checked ? 'true' : 'false'}"
      aria-label="${escapeHtml(label)}"
      ${attr}
      ${disabled ? 'disabled' : ''}
      class="min-w-[44px] min-h-[44px] inline-flex items-center justify-end shrink-0 ${disabledCls}"
    >
      <span class="relative inline-flex items-center w-11 h-6 rounded-[6px] border transition-colors ${trackCls}">
        <span class="inline-block w-5 h-5 rounded-[6px] transition-transform ${knobCls}"></span>
      </span>
    </button>
  `;
}

function renderNotificationItemMarkup(item) {
  const meta = NOTIFY_APP_META[item.app_id] || NOTIFY_APP_META.os;
  const isRead = Boolean(item.is_read);
  const relTime = formatRelativeTime(item.scheduled_at || item.created_at);
  const cardCls = isRead
    ? 'bg-slate-800/50 border-slate-800 hover:border-slate-600 opacity-85'
    : 'bg-slate-800/95 border-slate-700 hover:border-emerald-400/70';

  return `
    <button
      type="button"
      data-notify-item-id="${escapeHtml(item.id)}"
      class="w-full min-h-[44px] text-left p-3 rounded-[6px] border ${cardCls} transition flex items-start gap-3 active:scale-[0.99]"
    >
      <div class="w-10 h-10 rounded-[6px] ${meta.iconWrapClass} flex items-center justify-center shrink-0 mt-0.5">
        <i data-lucide="${escapeHtml(meta.icon)}" class="w-5 h-5"></i>
      </div>
      <div class="flex-1 min-w-0 space-y-1">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="px-2 py-0.5 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 ${meta.badgeClass}">
              ${escapeHtml(meta.shortLabel)}
            </span>
            ${
              !isRead
                ? `<span class="w-2 h-2 rounded-full ${meta.accentDotClass} shrink-0" aria-label="Chưa đọc"></span>`
                : ''
            }
          </div>
          <span class="text-[13px] text-slate-400 whitespace-nowrap shrink-0">${escapeHtml(relTime)}</span>
        </div>
        <div class="text-[15px] font-bold text-white truncate">${escapeHtml(item.title || 'Thông báo')}</div>
        ${
          item.body
            ? `<p class="text-[13px] text-slate-300 leading-relaxed line-clamp-2 break-words">${escapeHtml(item.body)}</p>`
            : ''
        }
      </div>
    </button>
  `;
}

function renderListTabMarkup() {
  const unread = drawerState.unreadCount;
  const items = drawerState.notifications;

  let bodyHtml = '';
  if (drawerState.loadingList) {
    bodyHtml = `
      <div class="py-12 text-center space-y-2 text-slate-400">
        <p class="text-[14px] font-medium">Đang tải thông báo...</p>
      </div>
    `;
  } else if (drawerState.listError) {
    bodyHtml = `
      <div class="p-4 rounded-[6px] bg-rose-500/10 border border-rose-500/30 text-rose-200 space-y-2">
        <p class="text-[14px] font-semibold">${escapeHtml(drawerState.listError)}</p>
        <button
          type="button"
          data-notify-retry-list
          class="min-h-[44px] px-3 py-2 rounded-[6px] bg-rose-500/20 hover:bg-rose-500/30 text-white text-[13px] font-bold whitespace-nowrap shrink-0 transition"
        >
          Thử lại
        </button>
      </div>
    `;
  } else if (!items.length) {
    bodyHtml = `
      <div class="py-12 px-4 text-center space-y-2.5 border border-dashed border-slate-700/80 rounded-[6px] bg-slate-800/30">
        <div class="w-11 h-11 rounded-[6px] bg-slate-800 text-slate-400 mx-auto flex items-center justify-center">
          <i data-lucide="bell-off" class="w-5 h-5"></i>
        </div>
        <p class="text-[15px] font-bold text-white">Chưa có thông báo nào</p>
        <p class="text-[13px] text-slate-400 leading-relaxed">
          Nhắc lịch, bảo trì và thẻ đến hạn sẽ hiện ở đây.
        </p>
      </div>
    `;
  } else {
    bodyHtml = `<div class="space-y-2.5">${items.map(renderNotificationItemMarkup).join('')}</div>`;
  }

  const enableHtml = isDeviceNotifyEnabled()
    ? ''
    : `
      <div class="mb-3 p-3.5 rounded-[6px] bg-slate-800/70 border border-slate-700/80 space-y-3">
        <p class="text-[15px] font-bold text-white">Máy này chưa bật nhắc việc</p>
        <button
          type="button"
          data-notify-toggle-push
          ${drawerState.togglingPush ? 'disabled' : ''}
          class="w-full min-h-[44px] px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-[15px] font-bold inline-flex items-center justify-center gap-2 transition"
        >
          <i data-lucide="bell-ring" class="w-4 h-4"></i>
          <span>${drawerState.togglingPush ? 'Đang bật...' : 'Bật nhắc việc'}</span>
        </button>
      </div>
    `;

  return `
    ${enableHtml}
    <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
      <button
        type="button"
        data-notify-mark-all
        ${unread === 0 || drawerState.markingAll ? 'disabled' : ''}
        class="min-h-[44px] px-3 py-2 rounded-[6px] bg-slate-800 hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed text-[13px] font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
      >
        <i data-lucide="check-check" class="w-4 h-4 text-emerald-400"></i>
        <span>${drawerState.markingAll ? 'Đang xử lý...' : 'Đọc tất cả'}</span>
      </button>
    </div>

    <div class="pt-3 space-y-2.5">
      ${bodyHtml}
    </div>
  `;
}

function renderSettingsTabMarkup() {
  if (drawerState.loadingSettings) {
    return `
      <div class="py-12 text-center text-slate-400">
        <p class="text-[14px] font-medium">Đang tải cài đặt thông báo...</p>
      </div>
    `;
  }

  const s = drawerState.settings;
  const support = getWebPushSupportStatus();
  const deviceOn = isDeviceNotifyEnabled();
  const quietNow = isQuietHours(new Date(), s.quiet_start, s.quiet_end);

  const appTogglesHtml = NOTIFY_SETTINGS_APP_KEYS.map((appKey) => {
    const meta = NOTIFY_APP_META[appKey];
    const enabled = Boolean(s.app_preferences?.[appKey]);
    return `
      <div class="flex items-center justify-between gap-3 py-2 border-b border-slate-800/80 last:border-b-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 rounded-[6px] ${meta.iconWrapClass} flex items-center justify-center shrink-0">
            <i data-lucide="${escapeHtml(meta.icon)}" class="w-4 h-4"></i>
          </div>
          <span class="text-[14px] font-semibold text-white truncate">${escapeHtml(meta.label)}</span>
        </div>
        ${renderToggleSwitch({
          attr: `data-notify-app-toggle="${escapeHtml(appKey)}"`,
          checked: enabled,
          label: `Bật hoặc tắt thông báo ${meta.label}`,
        })}
      </div>
    `;
  }).join('');

  return `
    <div class="space-y-4 pb-2">
      ${
        drawerState.settingsError
          ? `<div class="p-3 rounded-[6px] bg-rose-500/10 border border-rose-500/30 text-[13px] text-rose-200">${escapeHtml(drawerState.settingsError)}</div>`
          : ''
      }

      <!-- Web Push PWA -->
      <section class="p-3.5 rounded-[6px] bg-slate-800/70 border border-slate-700/80 space-y-2.5">
        <div class="flex items-center justify-between gap-3">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-[15px] font-bold text-white truncate">Nhắc trên máy này</span>
              <span class="px-2 py-0.5 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 ${
                deviceOn
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }">
                ${deviceOn ? 'Đang bật' : support.permission === 'denied' ? 'Bị chặn' : 'Đang tắt'}
              </span>
            </div>
            <p class="text-[13px] text-slate-400 mt-0.5">Lịch, bảo trì và thẻ học đến hạn.</p>
          </div>
          ${renderToggleSwitch({
            attr: 'data-notify-toggle-push',
            checked: deviceOn,
            disabled: drawerState.togglingPush,
            label: 'Bật hoặc tắt nhắc việc trên máy này',
          })}
        </div>
        ${
          support.isIos && !support.isStandalone
            ? `<div class="p-2.5 rounded-[6px] bg-slate-900/80 border border-slate-800 text-[13px] text-slate-300 leading-relaxed flex items-start gap-2">
          <i data-lucide="smartphone" class="w-4 h-4 text-sky-400 shrink-0 mt-0.5"></i>
          <span>
            <strong class="text-white">Trên iPhone:</strong> Mở trang bằng Safari → bấm <strong class="text-white">Chia sẻ</strong> → chọn <strong class="text-white">Thêm vào Màn hình chính</strong>, rồi bật từ biểu tượng mới.
          </span>
        </div>`
            : support.permission === 'denied'
              ? '<p class="p-2.5 rounded-[6px] bg-slate-900/80 border border-slate-800 text-[13px] text-slate-300 leading-relaxed">Trình duyệt đang chặn. Mở cài đặt trang web, cho phép Thông báo rồi bật lại.</p>'
              : ''
        }
      </section>

      <!-- Giờ yên lặng -->
      <section class="p-3.5 rounded-[6px] bg-slate-800/70 border border-slate-700/80 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <h3 class="text-[15px] font-bold text-white truncate">Giờ yên lặng</h3>
            <p class="text-[13px] text-slate-400 truncate">Không báo trong giờ này</p>
          </div>
          <span class="px-2 py-0.5 rounded-[6px] text-[13px] font-bold whitespace-nowrap shrink-0 ${
            quietNow
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
          }">
            ${quietNow ? 'Đang yên lặng' : 'Đang hoạt động'}
          </span>
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <label class="block space-y-1">
            <span class="block text-[13px] font-semibold text-slate-300">Bắt đầu</span>
            <input
              type="time"
              id="os-notify-quiet-start"
              value="${escapeHtml(s.quiet_start)}"
              class="w-full min-h-[44px] px-3 py-2 rounded-[6px] bg-slate-900 border border-slate-700 focus:border-emerald-400 focus:outline-none text-[16px] text-white"
            >
          </label>
          <label class="block space-y-1">
            <span class="block text-[13px] font-semibold text-slate-300">Kết thúc</span>
            <input
              type="time"
              id="os-notify-quiet-end"
              value="${escapeHtml(s.quiet_end)}"
              class="w-full min-h-[44px] px-3 py-2 rounded-[6px] bg-slate-900 border border-slate-700 focus:border-emerald-400 focus:outline-none text-[16px] text-white"
            >
          </label>
        </div>
      </section>

      <!-- Thông báo theo từng app -->
      <section class="p-3.5 rounded-[6px] bg-slate-800/70 border border-slate-700/80 space-y-1">
        <h3 class="text-[15px] font-bold text-white pb-1">Ứng dụng được phép báo</h3>
        ${appTogglesHtml}
      </section>

      <!-- Telegram Bot (Phase 2) -->
      <section class="p-3.5 rounded-[6px] bg-slate-800/70 border border-slate-700/80 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <div class="w-9 h-9 rounded-[6px] bg-sky-500/20 text-sky-300 border border-sky-500/30 flex items-center justify-center shrink-0">
              <i data-lucide="send" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <span class="text-[15px] font-bold text-white truncate">Telegram Bot</span>
                <span class="px-2 py-0.5 rounded-[6px] bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[13px] font-bold whitespace-nowrap shrink-0">Sắp có</span>
              </div>
              <p class="text-[13px] text-slate-400 truncate">Chuyển tiếp cảnh báo qua Telegram</p>
            </div>
          </div>
          ${renderToggleSwitch({
            attr: 'data-notify-toggle-telegram',
            checked: Boolean(s.telegram_enabled),
            label: 'Bật hoặc tắt Telegram Bot',
          })}
        </div>

        <label class="block space-y-1">
          <span class="block text-[13px] font-semibold text-slate-300">Telegram Chat ID</span>
          <input
            type="text"
            id="os-notify-telegram-chat-id"
            value="${escapeHtml(s.telegram_chat_id || '')}"
            placeholder="VD: 123456789"
            inputmode="numeric"
            class="w-full min-h-[44px] px-3 py-2 rounded-[6px] bg-slate-900 border border-slate-700 focus:border-sky-400 focus:outline-none text-[16px] text-white placeholder:text-slate-500"
          >
        </label>
      </section>

      <button
        type="button"
        data-notify-save-settings
        ${drawerState.savingSettings ? 'disabled' : ''}
        class="w-full min-h-[44px] px-4 py-2.5 rounded-[6px] bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-[15px] font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition"
      >
        <i data-lucide="save" class="w-4 h-4"></i>
        <span>${drawerState.savingSettings ? 'Đang lưu...' : 'Lưu cài đặt'}</span>
      </button>

      <button
        type="button"
        data-notify-create-test
        ${drawerState.creatingTest ? 'disabled' : ''}
        class="min-h-[44px] w-full px-3 py-2 rounded-[6px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 disabled:opacity-50 text-[13px] font-bold text-emerald-300 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition"
      >
        <i data-lucide="sparkles" class="w-4 h-4"></i>
        <span>${drawerState.creatingTest ? 'Đang tạo...' : 'Gửi thử một thông báo'}</span>
      </button>
    </div>
  `;
}

function renderDrawer() {
  const root = ensureDrawerRoot();
  if (!root) return;

  if (!drawerState.isOpen) {
    root.classList.add('hidden');
    return;
  }

  root.classList.remove('hidden');

  const listActive = drawerState.activeTab === 'list';
  const unreadLabel = drawerState.unreadCount > 99 ? '99+' : String(drawerState.unreadCount);

  root.innerHTML = `
    <div
      data-notify-panel
      class="animate-sheet w-full md:max-w-md md:h-full max-h-[88dvh] md:max-h-none flex flex-col bg-slate-900 text-white border-t md:border-t-0 md:border-l border-slate-800 rounded-t-[6px] md:rounded-none md:rounded-l-[6px] shadow-2xl overflow-x-hidden"
    >
      <!-- Header -->
      <div class="px-4 pt-4 pb-3 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-10 h-10 rounded-[6px] bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center justify-center shrink-0">
            <i data-lucide="bell" class="w-5 h-5"></i>
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <h2 class="text-[16px] font-extrabold text-white truncate">Trung tâm thông báo</h2>
              ${
                drawerState.unreadCount > 0
                  ? `<span class="px-2 py-0.5 rounded-[6px] bg-rose-500 text-white text-[13px] font-extrabold whitespace-nowrap shrink-0">${escapeHtml(unreadLabel)}</span>`
                  : ''
              }
            </div>
            <p class="text-[13px] text-slate-400 truncate">Nhắc việc từ mọi ứng dụng</p>
          </div>
        </div>
        <button
          type="button"
          data-notify-close
          class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[6px] bg-slate-800 hover:bg-slate-700 text-slate-300 inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition"
          aria-label="Đóng trung tâm thông báo"
        >
          <i data-lucide="x" class="w-5 h-5"></i>
        </button>
      </div>

      <!-- Tabs -->
      <div class="px-4 py-2.5 border-b border-slate-800 grid grid-cols-2 gap-2 shrink-0 bg-slate-900/95">
        <button
          type="button"
          data-notify-tab="list"
          class="min-h-[44px] px-3 py-2 rounded-[6px] text-[14px] font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition ${
            listActive
              ? 'bg-white text-slate-950'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }"
        >
          <i data-lucide="inbox" class="w-4 h-4"></i>
          <span>Thông báo</span>
          ${
            drawerState.unreadCount > 0
              ? `<span class="px-1.5 py-0.5 rounded-[6px] text-[13px] font-extrabold whitespace-nowrap shrink-0 ${
                  listActive ? 'bg-rose-500 text-white' : 'bg-rose-500/20 text-rose-300'
                }">${escapeHtml(unreadLabel)}</span>`
              : ''
          }
        </button>

        <button
          type="button"
          data-notify-tab="settings"
          class="min-h-[44px] px-3 py-2 rounded-[6px] text-[14px] font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition ${
            !listActive
              ? 'bg-white text-slate-950'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }"
        >
          <i data-lucide="sliders-horizontal" class="w-4 h-4"></i>
          <span>Cài đặt</span>
        </button>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto overflow-x-hidden p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        ${listActive ? renderListTabMarkup() : renderSettingsTabMarkup()}
      </div>
    </div>
  `;

  refreshIcons(root);
}

function captureSettingsDraftFromDom() {
  const startInput = document.getElementById('os-notify-quiet-start');
  const endInput = document.getElementById('os-notify-quiet-end');
  const chatInput = document.getElementById('os-notify-telegram-chat-id');

  if (startInput || endInput || chatInput) {
    drawerState.settings = normalizeNotifySettings({
      ...drawerState.settings,
      quiet_start: startInput ? startInput.value : drawerState.settings.quiet_start,
      quiet_end: endInput ? endInput.value : drawerState.settings.quiet_end,
      telegram_chat_id: chatInput ? chatInput.value : drawerState.settings.telegram_chat_id,
    });
  }
}

async function loadNotificationsList() {
  drawerState.loadingList = true;
  drawerState.listError = '';
  renderDrawer();

  try {
    const rows = await fetchNotifications({ limit: 50 });
    drawerState.notifications = rows;
    const unread = rows.filter((row) => !row.is_read).length;
    emitUnreadCount(unread);
  } catch (err) {
    drawerState.listError = err?.message || 'Không thể tải danh sách thông báo.';
  } finally {
    drawerState.loadingList = false;
    renderDrawer();
  }
}

async function loadSettingsData() {
  drawerState.loadingSettings = true;
  drawerState.settingsError = '';
  renderDrawer();

  try {
    const settings = await getNotifySettings();
    drawerState.settings = settings;
  } catch (err) {
    drawerState.settingsError = err?.message || 'Không thể tải cài đặt thông báo.';
  } finally {
    drawerState.loadingSettings = false;
    renderDrawer();
  }
}

async function handleItemClick(itemId) {
  const item = drawerState.notifications.find((n) => String(n.id) === String(itemId));
  if (!item) return;

  if (!item.is_read) {
    item.is_read = true;
    const nextUnread = drawerState.notifications.filter((n) => !n.is_read).length;
    emitUnreadCount(nextUnread);
    try {
      await markAsRead(item.id);
    } catch {
      // Non-blocking: still navigate user smoothly.
    }
  }

  closeNotifyDrawer();

  if (typeof onNavigateCallback === 'function') {
    onNavigateCallback(item.app_id, item.action_payload || {});
  }
}

async function handleMarkAllRead() {
  if (drawerState.markingAll || drawerState.unreadCount === 0) return;
  drawerState.markingAll = true;
  renderDrawer();

  try {
    await markAllAsRead();
    drawerState.notifications = drawerState.notifications.map((item) => ({
      ...item,
      is_read: true,
    }));
    emitUnreadCount(0);
    showToast('Đã đánh dấu tất cả thông báo là đã đọc.', 'success');
  } catch (err) {
    showToast(err?.message || 'Không thể đánh dấu tất cả đã đọc.', 'error');
  } finally {
    drawerState.markingAll = false;
    renderDrawer();
  }
}

async function handleCreateTestNotification() {
  if (drawerState.creatingTest) return;
  drawerState.creatingTest = true;
  renderDrawer();

  try {
    // Hỏi quyền trước mọi lời gọi mạng, nếu không iPhone sẽ không hiện hộp thoại.
    const device = isDeviceNotifyEnabled() ? { ok: true } : await subscribeWebPush();
    const created = await createNotification({
      ...TEST_NOTIFICATION,
      dedupe_key: buildDedupeKey('os', 'test', String(Date.now())),
    });
    if (created) drawerState.notifications = [created, ...drawerState.notifications];
    emitUnreadCount(drawerState.unreadCount + 1);
    if (device.ok) {
      showToast('Đã gửi. Không thấy thì kiểm tra chế độ Không làm phiền của máy.', 'success', 4500);
    } else {
      showToast(device.message, 'warning', 6000);
    }
  } catch (err) {
    showToast(err?.message || 'Không thể gửi thông báo thử.', 'error');
  } finally {
    drawerState.creatingTest = false;
    renderDrawer();
  }
}

async function handleToggleWebPush() {
  if (drawerState.togglingPush) return;
  captureSettingsDraftFromDom();
  const wasEnabled = isDeviceNotifyEnabled();
  drawerState.togglingPush = true;
  renderDrawer();

  try {
    if (wasEnabled) {
      const result = await unsubscribeWebPush();
      drawerState.settings.web_push_enabled = result.hasOtherDevices;
      showToast(result.message, 'info');
    } else {
      const result = await subscribeWebPush();
      if (result.pushReady) drawerState.settings.web_push_enabled = true;
      showToast(result.message, result.ok && result.pushReady ? 'success' : 'warning', 6000);
    }
  } catch (err) {
    showToast(err?.message || 'Không thể đổi cài đặt thông báo.', 'error');
  } finally {
    drawerState.togglingPush = false;
    renderDrawer();
  }
}

async function handleSaveSettings() {
  if (drawerState.savingSettings) return;
  captureSettingsDraftFromDom();
  drawerState.savingSettings = true;
  drawerState.settingsError = '';
  renderDrawer();

  try {
    const saved = await saveNotifySettings(drawerState.settings);
    drawerState.settings = saved;
    showToast('Đã lưu cài đặt thông báo.', 'success');
  } catch (err) {
    drawerState.settingsError = err?.message || 'Không thể lưu cài đặt thông báo.';
    showToast(drawerState.settingsError, 'error');
  } finally {
    drawerState.savingSettings = false;
    renderDrawer();
  }
}

function bindDrawerEvents(root) {
  if (!root || root.dataset.notifyBound === 'true') return;
  root.dataset.notifyBound = 'true';

  root.addEventListener('click', (event) => {
    if (event.target === root) {
      closeNotifyDrawer();
      return;
    }

    if (event.target.closest('[data-notify-close]')) {
      closeNotifyDrawer();
      return;
    }

    const tabBtn = event.target.closest('[data-notify-tab]');
    if (tabBtn) {
      const nextTab = tabBtn.getAttribute('data-notify-tab');
      if (nextTab === 'list' || nextTab === 'settings') {
        if (drawerState.activeTab === 'settings' && nextTab !== 'settings') {
          captureSettingsDraftFromDom();
        }
        drawerState.activeTab = nextTab;
        if (nextTab === 'list') {
          loadNotificationsList();
        } else {
          loadSettingsData();
        }
      }
      return;
    }

    if (event.target.closest('[data-notify-retry-list]')) {
      loadNotificationsList();
      return;
    }

    if (event.target.closest('[data-notify-mark-all]')) {
      handleMarkAllRead();
      return;
    }

    if (event.target.closest('[data-notify-create-test]')) {
      handleCreateTestNotification();
      return;
    }

    const itemBtn = event.target.closest('[data-notify-item-id]');
    if (itemBtn) {
      const id = itemBtn.getAttribute('data-notify-item-id');
      if (id) handleItemClick(id);
      return;
    }

    if (event.target.closest('[data-notify-toggle-push]')) {
      handleToggleWebPush();
      return;
    }

    const appToggleBtn = event.target.closest('[data-notify-app-toggle]');
    if (appToggleBtn) {
      captureSettingsDraftFromDom();
      const appKey = appToggleBtn.getAttribute('data-notify-app-toggle');
      if (appKey && NOTIFY_SETTINGS_APP_KEYS.includes(appKey)) {
        drawerState.settings.app_preferences = {
          ...drawerState.settings.app_preferences,
          [appKey]: !drawerState.settings.app_preferences?.[appKey],
        };
        renderDrawer();
      }
      return;
    }

    if (event.target.closest('[data-notify-toggle-telegram]')) {
      captureSettingsDraftFromDom();
      drawerState.settings.telegram_enabled = !drawerState.settings.telegram_enabled;
      renderDrawer();
      return;
    }

    if (event.target.closest('[data-notify-save-settings]')) {
      handleSaveSettings();
    }
  });

  if (!globalEscapeBound && typeof document !== 'undefined') {
    globalEscapeBound = true;
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && drawerState.isOpen) {
        event.preventDefault();
        closeNotifyDrawer();
      }
    });
  }
}

/**
 * Khởi tạo Notification UI và đăng ký callback điều hướng/cập nhật badge.
 * @param {{
 *   onNavigate?: (appId: string, actionPayload?: Record<string, unknown>) => void,
 *   onUnreadCountChange?: (count: number) => void
 * }} [options={}]
 */
export function initOsNotifyUi(options = {}) {
  onNavigateCallback = typeof options.onNavigate === 'function' ? options.onNavigate : null;
  onUnreadCountChangeCallback =
    typeof options.onUnreadCountChange === 'function' ? options.onUnreadCountChange : null;
  ensureDrawerRoot();
}

/**
 * Mở Notification Drawer và nạp dữ liệu tab tương ứng.
 * @param {'list' | 'settings'} [initialTab='list']
 */
export function openNotifyDrawer(initialTab = 'list') {
  drawerState.isOpen = true;
  drawerState.activeTab = initialTab === 'settings' ? 'settings' : 'list';
  renderDrawer();

  if (drawerState.activeTab === 'list') {
    loadNotificationsList();
  } else {
    loadSettingsData();
  }
}

/**
 * Đóng Notification Drawer.
 */
export function closeNotifyDrawer() {
  if (!drawerState.isOpen) return;
  if (drawerState.activeTab === 'settings') {
    captureSettingsDraftFromDom();
  }
  drawerState.isOpen = false;
  renderDrawer();
}

/**
 * Đồng bộ lại số lượng thông báo chưa đọc từ Supabase và cập nhật badge OS Shell.
 * @returns {Promise<number>}
 */
export async function refreshUnreadCount() {
  const count = await getUnreadCount();
  emitUnreadCount(count);
  return count;
}

/**
 * Đặt lại trạng thái UI thông báo khi người dùng khóa/đăng xuất.
 */
export function resetNotifyUi() {
  drawerState.isOpen = false;
  drawerState.notifications = [];
  drawerState.unreadCount = 0;
  drawerState.listError = '';
  drawerState.settingsError = '';
  drawerState.settings = normalizeNotifySettings(DEFAULT_NOTIFY_SETTINGS);
  renderDrawer();
}

