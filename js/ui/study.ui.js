/**
 * Học Tập Reels — Independent Dark Neon App Placeholder.
 * Full-viewport #050505 dark theme with #CCFF00 accent and OS Switcher button.
 */

import { renderOsSwitcherButton } from '../core/os-shell.js';
import { refreshIcons } from './components.ui.js';

/**
 * Mount Học Tập Reels placeholder UI into container.
 * @param {HTMLElement} container
 */
export function mountStudyApp(container) {
  if (!container) return;

  container.innerHTML = `
    <div class="min-h-[100dvh] w-full bg-[#050505] text-white flex flex-col">
      <header class="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-[#050505]/90 backdrop-blur-md border-b border-zinc-800">
        <div class="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            ${renderOsSwitcherButton('dark')}
            <h1 class="font-display text-base font-extrabold text-[#CCFF00] truncate">Học Tập Reels</h1>
          </div>
          <span class="px-2.5 py-1 rounded-[6px] bg-[#CCFF00]/15 border border-[#CCFF00]/30 text-[#CCFF00] text-[13px] font-bold whitespace-nowrap shrink-0">Dark Neon</span>
        </div>
      </header>

      <main class="flex-1 flex items-center justify-center p-4">
        <div class="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-[6px] p-6 text-center space-y-3">
          <div class="w-12 h-12 rounded-[6px] bg-[#CCFF00] text-black mx-auto flex items-center justify-center">
            <i data-lucide="sparkles" class="w-6 h-6"></i>
          </div>
          <h2 class="font-display text-lg font-extrabold text-[#CCFF00]">Học Tập Reels</h2>
          <p class="text-[14px] text-zinc-300 leading-relaxed">
            Không gian học tập toàn màn hình nền đen tuyền <span class="text-[#CCFF00] font-semibold">#050505</span>, chuyển đổi tức thì giữa theme Sáng và Tối qua nút OS Switcher ở góc trên bên trái.
          </p>
        </div>
      </main>
    </div>
  `;

  refreshIcons(container);
}

