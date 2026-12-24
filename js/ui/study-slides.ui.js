/**
 * Học tập — Giao diện từng kiểu câu hỏi trên sân chơi.
 * Chỉ dựng HTML từ trạng thái; mọi sự kiện do `study.ui.js` xử lý.
 */

import { STUDY_MODES } from '../rules/study.engine.js';
import { escapeHtml } from './components.ui.js';

/** Độ nhớ của thẻ, từ 1 đến 5 chấm. */
export function renderMemoryDots(box) {
  const level = Math.max(1, Math.min(5, Number(box) || 1));
  const dots = [1, 2, 3, 4, 5].map((n) => `<span class="h-2 w-2 rounded-full ${n <= level ? 'bg-[rgb(var(--st))]' : 'bg-zinc-700'}"></span>`);
  return `<span class="inline-flex items-center gap-1" role="img" aria-label="Độ nhớ ${level} trên 5">${dots.join('')}</span>`;
}

function getTitle(slide) {
  const isGuess = slide.isNew && !slide.isRetry;
  if (isGuess && slide.mode !== STUDY_MODES.QUIZ) return 'Thẻ mới, đoán thử xem';
  switch (slide.mode) {
    case STUDY_MODES.VERDICT:
      return 'Đúng hay sai?';
    case STUDY_MODES.CHOICE:
      return slide.isPhrase ? 'Nghĩa nào đúng?' : 'Đáp án nào đúng?';
    case STUDY_MODES.PICK:
      return slide.isPhrase ? 'Câu nào mang nghĩa này?' : 'Đây là đáp án của câu nào?';
    case STUDY_MODES.GAP:
    case STUDY_MODES.CLOZE:
      return 'Điền vào chỗ trống';
    case STUDY_MODES.BUILD:
      return 'Ghép lại câu gốc';
    case STUDY_MODES.PAIRS:
      return 'Ghép cặp';
    case STUDY_MODES.REVERSE:
      return 'Tự nhớ câu gốc';
    case STUDY_MODES.FLIP:
      return 'Tự nhớ đáp án';
    default:
      return 'Trả lời nhanh';
  }
}

const headingCls = (text) => {
  const length = String(text).length;
  return length > 150 ? 'text-[18px]' : length > 80 ? 'text-[21px]' : length > 40 ? 'text-[26px]' : 'text-[32px]';
};

const heading = (text, cls = 'text-white') =>
  `<h2 class="${headingCls(text)} font-extrabold tracking-tight leading-[1.25] break-words ${cls}">${escapeHtml(text)}</h2>`;

const note = (text) =>
  text
    ? `<p class="border-l-2 border-zinc-600 pl-3 text-[15px] leading-relaxed text-zinc-200 break-words">${escapeHtml(text)}</p>`
    : '';

function renderTopic(slide, isTimedOut) {
  const tag = slide.isFinale
    ? '<span class="study-tag bg-[#00F0FF] text-black">Câu chốt, điểm x2</span>'
    : slide.isRetry && !slide.isConfirm
      ? '<span class="study-tag bg-amber-300 text-black">Gỡ lại</span>'
      : slide.isDue
        ? '<span class="study-tag bg-zinc-800 text-white">Sắp quên</span>'
        : '';
  return `
    <div class="flex min-h-[26px] items-center justify-between gap-3">
      <p data-study-mode-title class="text-[15px] font-bold text-zinc-300">${isTimedOut ? 'Hết giờ, cứ trả lời thong thả' : getTitle(slide)}</p>
      ${tag}
    </div>
    ${
      slide.isTimed && !isTimedOut
        ? '<div class="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800" aria-hidden="true"><div data-study-timer-bar class="study-timer-bar h-full rounded-full bg-[#00F0FF]"></div></div>'
        : ''
    }
  `;
}

/** Thanh báo kết quả ở đáy, đồng thời là nút đi tiếp. */
export function renderAnswerNote(answer) {
  const isBad = answer.tone === 'bad';
  return `
    <button type="button" data-study-next class="study-verdict ${isBad ? 'is-bad' : 'is-good'}">
      <i data-lucide="${isBad ? 'rotate-ccw' : 'check'}" class="h-7 w-7 shrink-0 stroke-[3]"></i>
      <span class="min-w-0 flex-1">
        <span class="block text-[20px] font-extrabold leading-tight">${escapeHtml(answer.headline)}</span>
        ${answer.detail ? `<span class="mt-0.5 block text-[15px] font-semibold leading-tight">${escapeHtml(answer.detail)}</span>` : ''}
      </span>
      ${isBad ? '<span class="shrink-0 text-[15px] font-extrabold">Tiếp</span>' : `<span class="shrink-0 font-display text-[20px] font-bold tabular-nums">+${answer.xp}</span>`}
    </button>
  `;
}

const giveUpButton =
  '<button type="button" data-study-give-up class="h-12 w-full text-center text-[15px] font-semibold text-zinc-300">Chưa biết, cho xem đáp án</button>';

function renderShell(slide, { body, actions = giveUpButton, answer, isTimedOut }) {
  return `
    <section class="flex min-h-0 flex-1 flex-col gap-4 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3"
      data-slide-id="${escapeHtml(slide.id)}" data-mode="${escapeHtml(slide.mode)}" data-card-id="${escapeHtml(slide.card?.id ?? '')}">
      <div class="shrink-0 space-y-3">${renderTopic(slide, isTimedOut)}</div>
      ${body}
      <div data-study-actions class="shrink-0">${answer ? renderAnswerNote(answer) : actions}</div>
    </section>
  `;
}

const scrollArea = (inner) => `
  <div class="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto"><div class="my-auto space-y-6 pb-2 pt-1">${inner}</div></div>`;

function renderPrompt(slide, answer) {
  if (!slide.cloze) return heading(slide.prompt);
  const { before, phrase, after } = slide.cloze;
  const blank = answer
    ? `<span class="font-extrabold text-[rgb(var(--st))]">${escapeHtml(phrase)}</span>`
    : '<span class="inline-block w-24 border-b-[3px] border-dashed border-zinc-500 align-baseline" role="img" aria-label="chỗ trống"></span>';
  return `
    <div class="space-y-3">
      <p class="text-[15px] font-semibold leading-snug text-zinc-300 break-words">${escapeHtml(slide.prompt)}</p>
      <h2 class="${headingCls(before + phrase + after)} font-extrabold leading-[1.4] text-white break-words">${escapeHtml(before)}${blank}${escapeHtml(after)}</h2>
    </div>`;
}

/** Chọn một trong vài đáp án. */
export function renderChoiceSlide(slide, { answer, isTimedOut }) {
  const options = slide.options
    .map((opt, idx) => {
      const isPicked = answer?.pickedIndex === idx;
      const state = !answer ? '' : opt.correct ? 'is-right' : isPicked ? 'is-wrong study-shake' : 'is-off';
      return `<button type="button" data-study-option="${idx}" ${answer ? 'disabled' : ''} class="game-btn ${state} ${
        opt.text.length > 60 ? 'text-[15px]' : 'text-[17px]'
      }"><span class="min-w-0">${escapeHtml(opt.text)}</span></button>`;
    })
    .join('');
  return renderShell(slide, {
    answer,
    isTimedOut: isTimedOut && !answer,
    body: scrollArea(`${renderPrompt(slide, answer)}<div class="grid gap-3">${options}</div>${answer ? note(slide.note) : ''}`),
  });
}

/** Đúng hay sai: vuốt thẻ hoặc bấm nút. */
export function renderVerdictSlide(slide, { answer, isBlitz = false }) {
  const isWrong = answer?.tone === 'bad';
  const claimCls = answer ? (slide.isTrue ? 'text-[rgb(var(--st))]' : 'text-rose-300 line-through decoration-2') : 'text-[rgb(var(--st))]';
  const card = `
    <div class="relative flex min-h-0 flex-1 items-stretch">
      <div class="absolute inset-x-4 -bottom-2 top-3 rounded-[6px] bg-zinc-900" aria-hidden="true"></div>
      <div data-study-swipe="verdict" class="swipe-card study-card relative flex w-full flex-col justify-center gap-6 overflow-hidden rounded-[6px] p-6 ${
        isWrong ? 'study-shake' : ''
      }">
        <span class="swipe-stamp swipe-stamp-right bg-black/70 text-[rgb(var(--st))]" aria-hidden="true">ĐÚNG</span>
        <span class="swipe-stamp swipe-stamp-left bg-black/70 text-rose-300" aria-hidden="true">SAI</span>
        <div class="no-scrollbar min-h-0 space-y-6 overflow-y-auto">
          ${heading(slide.prompt)}
          <div class="h-px bg-zinc-700"></div>
          ${heading(slide.claim, claimCls)}
          ${answer && !slide.isTrue ? `<p class="text-[17px] font-bold leading-snug text-[rgb(var(--st))] break-words">${escapeHtml(slide.card.back)}</p>` : ''}
          ${answer && !isBlitz ? note(slide.note) : ''}
        </div>
      </div>
    </div>`;
  const actions = `
    <div class="grid grid-cols-2 gap-3 pt-2">
      <button type="button" data-study-verdict="false" class="game-btn is-no justify-center text-[20px]"><i data-lucide="x" class="h-6 w-6 stroke-[3]"></i>Sai</button>
      <button type="button" data-study-verdict="true" class="game-btn is-yes justify-center text-[20px]"><i data-lucide="check" class="h-6 w-6 stroke-[3]"></i>Đúng</button>
    </div>`;
  return renderShell(slide, { answer, body: card, actions });
}

/** Ghép cặp: chạm một ô bên trái rồi một ô bên phải. */
export function renderPairsSlide(slide, { answer, pairs }) {
  const column = (side) =>
    slide[side]
      .map(({ cardId, text }) => {
        const isDone = pairs.matched.has(cardId);
        const isPicked = pairs.picked?.side === side && pairs.picked.cardId === cardId;
        const isWrong = pairs.wrong?.[side] === cardId;
        return `<button type="button" data-study-pair="${side}" data-pair-id="${escapeHtml(cardId)}" ${isDone ? 'disabled' : ''} aria-pressed="${isPicked}"
          class="game-btn pair-btn ${isDone ? 'is-done' : isWrong ? 'is-wrong study-shake' : isPicked ? 'is-picked' : ''} ${text.length > 40 ? 'text-[13px]' : 'text-[15px]'}"
        ><span class="min-w-0 break-words">${escapeHtml(text)}</span></button>`;
      })
      .join('');
  return renderShell(slide, {
    answer,
    actions: '<p class="h-12 text-center text-[15px] text-zinc-300">Chạm một ô bên trái, rồi ô khớp bên phải</p>',
    body: scrollArea(`<div class="grid grid-cols-2 gap-3"><div class="grid auto-rows-fr gap-3">${column('left')}</div><div class="grid auto-rows-fr gap-3">${column('right')}</div></div>`),
  });
}

/** Ghép từ: chạm các mảnh theo đúng thứ tự để dựng lại câu gốc. */
export function renderBuildSlide(slide, { answer, build }) {
  const { placed, wrongTile } = build;
  const shown = answer ? slide.words : placed.map((idx) => slide.tiles[idx]);
  const tiles = slide.tiles
    .map((word, idx) => {
      const isUsed = placed.includes(idx);
      return `<button type="button" data-study-tile="${idx}" ${isUsed ? 'disabled' : ''} class="game-btn tile-btn text-[17px] ${
        isUsed ? 'invisible' : wrongTile === idx ? 'is-wrong study-shake' : ''
      }">${escapeHtml(word)}</button>`;
    })
    .join('');
  return renderShell(slide, {
    answer,
    body: scrollArea(`
      ${heading(slide.prompt)}
      <p class="min-h-[84px] border-b-2 pb-3 text-[25px] font-extrabold leading-[1.35] break-words ${
        answer?.tone === 'bad' ? 'border-amber-300 text-amber-300' : answer ? 'border-[rgb(var(--st))] text-[rgb(var(--st))]' : 'border-zinc-700 text-white'
      }" aria-live="polite">${shown.map((w) => escapeHtml(w)).join(' ')}</p>
      ${answer ? note(slide.card.example) : `<div class="flex flex-wrap gap-2.5">${tiles}</div>`}`),
  });
}

/** Tự nhớ rồi mở ra xem. Chỉ dùng cho thẻ đã rất chắc hoặc khi kho chưa đủ thẻ để ra câu hỏi. */
export function renderRecallSlide(slide, { answer, isFlipped }) {
  const { card } = slide;
  const isReverse = slide.mode === STUDY_MODES.REVERSE;
  const isOpen = isFlipped || Boolean(answer);
  const body = `
    <div data-study-swipe="recall" data-study-reveal-area class="swipe-card study-card relative flex min-h-0 w-full flex-1 flex-col justify-center overflow-hidden rounded-[6px] p-6">
      <span class="swipe-stamp swipe-stamp-right bg-black/70 text-[rgb(var(--st))]" aria-hidden="true">NHỚ</span>
      <span class="swipe-stamp swipe-stamp-left bg-black/70 text-amber-300" aria-hidden="true">QUÊN</span>
      <div class="no-scrollbar min-h-0 space-y-6 overflow-y-auto">
        ${heading(isReverse ? card.back : card.front)}
        ${
          isOpen
            ? `<div class="h-px bg-zinc-700"></div>${heading(isReverse ? card.front : card.back, 'text-[rgb(var(--st))] study-reveal')}
               ${card.phonetic ? `<p class="font-mono text-[15px] text-zinc-300 break-words">${escapeHtml(card.phonetic)}</p>` : ''}${note(card.example)}`
            : ''
        }
      </div>
    </div>`;
  const actions = isOpen
    ? `<div class="grid grid-cols-2 gap-3">
        <button type="button" data-study-rate="again" class="game-btn is-no justify-center text-[17px]">Quên mất</button>
        <button type="button" data-study-rate="master" class="game-btn is-yes justify-center text-[17px]">Nhớ đúng</button>
      </div>`
    : '<button type="button" data-study-reveal class="game-btn is-yes justify-center text-[17px]">Nhớ ra rồi, mở xem</button>';
  return renderShell(slide, { answer, body, actions });
}
