/**
 * Lịch & Bảo Trì — Independent Light App Placeholder.
 * Full-viewport UI with dedicated header and OS Switcher button.
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { refreshIcons } from './components.ui.js';

/**
 * Mount Lịch & Bảo Trì placeholder UI into container.
 * @param {HTMLElement} container
 */
export function mountCalendarApp(container) {
  if (!container) return;

  container.innerHTML = `
    <div class="min-h-[100dvh] w-full bg-[#F1F5F9] text-slate-900 flex flex-col">
      <header class="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div class="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            ${renderOsSwitcherButton('light')}
            <h1 class="text-base font-extrabold text-slate-900 truncate">Lịch &amp; Bảo Trì</h1>
          </div>
          <span class="px-2.5 py-1 rounded-[6px] bg-indigo-50 border border-indigo-200 text-indigo-700 text-[13px] font-bold whitespace-nowrap shrink-0">Sắp ra mắt</span>
        </div>
      </header>

      <main class="flex-1 flex items-center justify-center p-4">
        <div class="w-full max-w-md bg-white border border-slate-200 rounded-[6px] p-6 text-center space-y-3 shadow-card">
          <div class="w-12 h-12 rounded-[6px] bg-indigo-50 border border-indigo-200 text-indigo-600 mx-auto flex items-center justify-center">
            <i data-lucide="calendar-clock" class="w-6 h-6"></i>
          </div>
          <h2 class="text-lg font-extrabold text-slate-900">Lịch &amp; Bảo Trì</h2>
          <p class="text-[14px] text-slate-600 leading-relaxed">
            Không gian quản lý lịch hẹn và bảo trì định kỳ độc lập. Giao diện sáng riêng biệt, không dùng chung thanh điều hướng với FinFlow.
          </p>
        </div>
      </main>
    </div>
  `;

  refreshIcons(container);
}

