/**
 * Học tập — Sảnh, màn tổng kết và rương thưởng. Chỉ dựng HTML từ số liệu truyền vào.
 */

import { escapeHtml } from './components.ui.js';

const bar = (percent, cls = 'bg-[rgb(var(--st))]', height = 'h-2.5') => `
  <div class="${height} overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
    <div class="h-full rounded-full transition-[width] duration-700 ${cls}" style="width:${Math.max(0, Math.min(100, percent))}%"></div>
  </div>`;

export function renderChestSvg(cls = 'h-16 w-16') {
  return `
    <svg viewBox="0 0 64 64" class="${cls}" aria-hidden="true">
      <g class="chest-lid">
        <path d="M8 28c0-11 8-18 24-18s24 7 24 18z" fill="rgb(var(--st))"/>
        <path d="M18 28c0-9 2-14 5-17M46 28c0-9-2-14-5-17" stroke="#050505" stroke-opacity=".35" stroke-width="3" fill="none"/>
      </g>
      <rect x="8" y="30" width="48" height="24" rx="3" fill="rgb(var(--st))" fill-opacity=".72"/>
      <path d="M20 30v24M44 30v24" stroke="#050505" stroke-opacity=".35" stroke-width="3"/>
      <rect x="27" y="26" width="10" height="13" rx="2" fill="#050505"/>
      <circle cx="32" cy="32" r="2" fill="rgb(var(--st))"/>
    </svg>`;
}

function renderGoals(goals) {
  return goals
    .map(
      (g) => `
        <li class="space-y-1.5">
          <div class="flex items-center justify-between gap-3 text-[15px]">
            <span class="${g.isDone ? 'text-zinc-400 line-through' : 'font-semibold text-white'}">${escapeHtml(g.label)}</span>
            <span class="shrink-0 font-display font-bold tabular-nums ${g.isDone ? 'text-[rgb(var(--st))]' : 'text-zinc-300'}">${
              g.isDone ? 'Xong' : `${g.value}/${g.target}`
            }</span>
          </div>
          ${bar((g.value / g.target) * 100, undefined, 'h-1.5')}
        </li>`
    )
    .join('');
}

function renderChest({ goals, unopenedChests }) {
  const done = goals.filter((g) => g.isDone).length;
  const isReady = unopenedChests > 0;
  const left = goals.length - done;
  return `
    <section class="rounded-[6px] border p-4 ${isReady ? 'border-[rgb(var(--st))]' : 'border-zinc-800'} bg-zinc-950">
      <div class="flex items-center gap-4">
        <div class="shrink-0 ${isReady ? 'chest-ready' : done ? '' : 'opacity-60'}">${renderChestSvg()}</div>
        <div class="min-w-0 flex-1">
          <h2 class="text-[20px] font-extrabold leading-tight text-white">${
            isReady ? (unopenedChests > 1 ? `${unopenedChests} rương chờ mở` : 'Rương mở được rồi') : left === 1 ? 'Còn đúng 1 việc' : 'Rương hôm nay'
          }</h2>
          <p class="mt-0.5 text-[15px] text-zinc-300">${isReady ? 'Bên trong là một bộ màu mới' : 'Xong cả 3 việc để mở bộ màu mới'}</p>
        </div>
      </div>
      ${isReady ? '<button type="button" data-study-open-chest class="game-btn is-yes mt-4 justify-center text-[17px]">Mở rương</button>' : ''}
      ${isReady && left === 0 ? '' : `<ul class="mt-4 space-y-3.5">${renderGoals(goals)}</ul>`}
    </section>`;
}

function renderRace(race) {
  if (!race) return '';
  const { todayXp, rivalXp, rivalLabel } = race;
  const max = Math.max(todayXp, rivalXp, 1);
  const gap = rivalXp - todayXp;
  const row = (label, value, cls) => `
    <div class="grid grid-cols-[76px_1fr_44px] items-center gap-3 text-[15px]">
      <span class="text-zinc-300">${label}</span>${bar((value / max) * 100, cls)}
      <span class="text-right font-display font-bold tabular-nums text-white">${value}</span>
    </div>`;
  return `
    <section class="space-y-3">
      <h2 class="text-[17px] font-extrabold text-white">${
        gap > 0 ? `Còn ${gap} XP là vượt ${rivalLabel.toLowerCase()}` : gap < 0 ? `Đã hơn ${rivalLabel.toLowerCase()} ${-gap} XP` : `Đang hòa với ${rivalLabel.toLowerCase()}`
      }</h2>
      <div class="space-y-2">${row('Hôm nay', todayXp)}${row(rivalLabel, rivalXp, 'bg-zinc-500')}</div>
    </section>`;
}

function renderDecks(decks) {
  if (decks.length === 0) return '';
  return `
    <section class="space-y-1">
      <h2 class="text-[17px] font-extrabold text-white">Leo hạng từng bộ</h2>
      <div class="divide-y divide-zinc-900">${decks
        .map(
          ({ name, count, rank }) => `
            <button type="button" data-study-play-deck="${escapeHtml(name)}" class="flex w-full min-h-[72px] items-center gap-3 py-3 text-left active:opacity-70">
              <span class="deck-rank" style="--rank:${rank.color}"><i data-lucide="${rank.index === 4 ? 'gem' : 'shield'}" class="h-6 w-6"></i></span>
              <span class="min-w-0 flex-1 space-y-1.5">
                <span class="flex items-baseline justify-between gap-3">
                  <span class="truncate text-[15px] font-bold text-white">${escapeHtml(name)}</span>
                  <span class="shrink-0 text-[13px] text-zinc-400 tabular-nums">${count} thẻ</span>
                </span>
                <span class="block h-1.5 overflow-hidden rounded-full bg-zinc-800"><span class="block h-full rounded-full" style="width:${rank.percent}%;background:${rank.color}"></span></span>
                <span class="block text-[13px] text-zinc-300">${rank.next ? `${rank.name}, còn ${rank.next.steps} nấc nhớ là lên ${rank.next.name}` : 'Hạng cao nhất, giữ vững nhé'}</span>
              </span>
              <i data-lucide="play" class="h-5 w-5 shrink-0 text-[rgb(var(--st))]"></i>
            </button>`
        )
        .join('')}</div>
    </section>`;
}

function renderSkins({ skins, unlockedCount, activeSkin }) {
  return `
    <section class="space-y-3">
      <h2 class="text-[17px] font-extrabold text-white">Bộ màu <span class="font-display tabular-nums text-zinc-400">${Math.min(unlockedCount, skins.length)}/${skins.length}</span></h2>
      <div class="grid grid-cols-4 gap-2 min-[360px]:grid-cols-6">${skins
        .map((s, idx) =>
          idx < unlockedCount
            ? `<button type="button" data-study-skin="${s.id}" aria-label="Dùng màu ${s.name}" aria-pressed="${s.id === activeSkin}" class="inline-flex h-12 items-center justify-center rounded-[6px] text-black active:scale-95 transition" style="background:rgb(${s.rgb})">${
                s.id === activeSkin ? '<i data-lucide="check" class="h-6 w-6 stroke-[3]"></i>' : ''
              }</button>`
            : '<span class="inline-flex h-12 items-center justify-center rounded-[6px] border border-dashed border-zinc-700 text-zinc-500" role="img" aria-label="Màu chưa mở"><i data-lucide="lock" class="h-4 w-4"></i></span>'
        )
        .join('')}</div>
    </section>`;
}

export function renderHome({ level, streak, forecast, resume, blitz, weekHtml, topHtml, ...rest }) {
  const mix = [forecast.dueNow > 0 && `${forecast.dueNow} thẻ sắp quên`, forecast.newCount > 0 && `${forecast.newCount} thẻ mới`].filter(Boolean);
  return `
    <main id="study-home" class="min-h-0 w-full flex-1 overflow-y-auto overflow-x-hidden no-scrollbar">
      ${topHtml ? `<div class="px-4 pt-3">${topHtml}</div>` : ''}
      <section class="study-hero px-4 pb-6 pt-7">
        <div class="flex items-end justify-between gap-4">
          <div class="min-w-0">
            <p class="text-[15px] font-semibold text-zinc-200">${escapeHtml(level.title)}</p>
            <p class="font-display text-[44px] font-bold leading-none text-white">Cấp ${level.level}</p>
          </div>
          <p class="shrink-0 text-right text-[15px] leading-snug text-zinc-200">${
            streak > 0 ? `<span class="font-display text-[26px] font-bold leading-none text-amber-300 tabular-nums">${streak}</span><br>ngày liền` : ''
          }</p>
        </div>
        <div class="mt-4 space-y-2">
          ${bar(level.percent, undefined, 'h-3')}
          <p class="text-[13px] text-zinc-200">Còn <span class="font-bold tabular-nums">${level.remaining} XP</span> lên cấp ${level.level + 1}</p>
        </div>
        <button type="button" data-study-play class="game-btn is-yes play-btn mt-5">
          <i data-lucide="play" class="h-8 w-8 shrink-0 fill-current"></i>
          <span class="min-w-0 flex-1">
            <span class="block text-[25px] font-extrabold leading-tight">${resume ? 'Chơi tiếp' : 'Vào màn'}</span>
            <span class="block text-[15px] font-semibold leading-tight">${resume ? `Màn đang dở, xong ${resume}%` : mix.length ? mix.join(', ') : 'Ôn sớm cho chắc'}</span>
          </span>
        </button>
        ${
          blitz.isReady
            ? `<button type="button" data-study-blitz class="game-btn mt-3 text-[17px]">
                <i data-lucide="zap" class="h-6 w-6 shrink-0 text-[#00F0FF] fill-current"></i>
                <span class="min-w-0 flex-1">Chớp nhoáng 60 giây</span>
                <span class="shrink-0 text-[13px] font-semibold text-zinc-300">${blitz.best > 0 ? `Kỷ lục ${blitz.best}` : 'Chưa có kỷ lục'}</span>
              </button>`
            : ''
        }
      </section>
      <div class="space-y-8 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-1">
        ${renderChest(rest)}
        ${renderRace(rest.race)}
        ${renderDecks(rest.decks)}
        ${renderSkins(rest)}
        ${weekHtml}
      </div>
    </main>`;
}

const primaryButton = (attr, title, sub) => `
  <button type="button" ${attr} class="game-btn is-yes text-[17px]">
    <span class="min-w-0 flex-1"><span class="block text-[20px] font-extrabold leading-tight">${title}</span>${
      sub ? `<span class="block text-[15px] font-semibold leading-tight truncate">${escapeHtml(sub)}</span>` : ''
    }</span><i data-lucide="arrow-right" class="h-6 w-6 shrink-0 stroke-[3]"></i>
  </button>`;

const missedList = (cards) =>
  cards.length
    ? `<section class="space-y-1"><h3 class="text-[15px] font-bold text-amber-300">Xem lại một lượt</h3>
        <div class="divide-y divide-zinc-900">${cards
          .map(
            (c) => `<div class="py-2.5"><p class="text-[15px] font-bold text-white break-words line-clamp-2">${escapeHtml(c.front)}</p><p class="text-[15px] text-zinc-300 break-words line-clamp-3">${escapeHtml(c.back)}</p></div>`
          )
          .join('')}</div></section>`
    : '';

/** Tổng kết một màn hoặc một lượt Chớp nhoáng. */
export function renderResult(r) {
  return `
    <main id="study-result" class="flex min-h-0 w-full flex-1 flex-col">
      <div class="no-scrollbar flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overflow-x-hidden px-4 pb-6 pt-8">
        <header class="study-rise text-center">
          <h2 class="text-[32px] font-extrabold leading-tight text-white">${escapeHtml(r.title)}</h2>
          <p class="mt-3 font-display text-[64px] font-bold leading-none text-[rgb(var(--st))] tabular-nums"><span data-count-to="${r.big}">${r.big}</span></p>
          <p class="mt-1 text-[15px] text-zinc-300">${escapeHtml(r.bigLabel)}</p>
        </header>
        <section class="study-rise space-y-2" style="animation-delay:.12s">
          <div class="flex items-baseline justify-between gap-3 text-[15px]">
            <span class="font-bold text-white">${r.isLevelUp ? `Lên cấp ${r.level.level}!` : `Cấp ${r.level.level}`}</span>
            <span class="text-zinc-300 tabular-nums">còn ${r.level.remaining} XP</span>
          </div>
          <div class="h-3 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true"><div data-level-fill class="h-full rounded-full bg-[rgb(var(--st))] transition-[width] duration-1000" style="width:${r.isLevelUp ? 0 : r.levelFrom}%" data-to="${r.level.percent}"></div></div>
        </section>
        ${
          r.facts.length
            ? `<ul class="study-rise space-y-2.5" style="animation-delay:.24s">${r.facts
                .map(
                  (f) => `<li class="flex items-center gap-3 text-[17px] text-zinc-100"><i data-lucide="${f.icon}" class="h-5 w-5 shrink-0 text-[rgb(var(--st))]"></i><span class="min-w-0">${escapeHtml(f.text)}</span></li>`
                )
                .join('')}</ul>`
            : ''
        }
        ${
          r.hasChest
            ? `<section class="study-rise flex items-center gap-4 rounded-[6px] border border-[rgb(var(--st))] p-4" style="animation-delay:.36s"><div class="chest-ready shrink-0">${renderChestSvg('h-14 w-14')}</div><button type="button" data-study-open-chest class="game-btn is-yes justify-center text-[17px]">Mở rương</button></section>`
            : r.nextGoal
              ? `<section class="study-rise space-y-2" style="animation-delay:.36s"><div class="flex justify-between gap-3 text-[15px]"><span class="text-zinc-200">Rương hôm nay: ${escapeHtml(r.nextGoal.label.toLowerCase())}</span><span class="shrink-0 font-display font-bold tabular-nums text-white">${r.nextGoal.value}/${r.nextGoal.target}</span></div>${bar((r.nextGoal.value / r.nextGoal.target) * 100, undefined, 'h-1.5')}</section>`
              : ''
        }
        ${missedList(r.missed)}
        ${r.restNote ? `<p class="text-[15px] leading-relaxed text-zinc-300">${escapeHtml(r.restNote)}</p>` : ''}
      </div>
      <div class="shrink-0 space-y-1.5 border-t border-zinc-900 px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-3">
          ${primaryButton(r.isBlitz ? 'data-study-blitz' : 'data-study-play', r.againLabel, r.teaser)}
          <button type="button" ${r.isGapFiller ? 'data-study-back-calendar' : 'data-study-home'} class="h-12 w-full text-[15px] font-bold text-zinc-200">${r.isGapFiller ? 'Về Lịch' : 'Về sảnh'}</button>
      </div>
    </main>`;
}

/** Rương mở ra: `skin` là bộ màu vừa nhận, hoặc null khi đã đủ bộ. */
export function renderChestOverlay(skin) {
  return `
    <div class="chest-overlay" role="dialog" aria-modal="true" aria-label="Mở rương" ${skin ? `style="--st:${skin.rgb}"` : ''}>
      <div class="chest-rays" aria-hidden="true"></div>
      <div class="relative flex w-full max-w-sm flex-col items-center gap-6 px-6 text-center">
        <div class="chest-burst">${renderChestSvg('h-36 w-36')}</div>
        <div class="chest-prize w-full space-y-5">
          <div>
            <p class="text-[15px] text-zinc-200">${skin ? 'Bộ màu mới' : 'Bạn đã sưu tập đủ'}</p>
            <h2 class="text-[36px] font-extrabold leading-tight text-[rgb(var(--st))]">${escapeHtml(skin?.name ?? 'Cả 12 bộ màu')}</h2>
          </div>
          ${skin ? `<button type="button" data-study-skin="${skin.id}" class="game-btn is-yes justify-center text-[17px]">Mặc màu này</button>` : ''}
          <button type="button" data-study-close-chest class="h-12 w-full text-[15px] font-bold text-zinc-200">${skin ? 'Để sau' : 'Đóng'}</button>
        </div>
      </div>
    </div>`;
}
