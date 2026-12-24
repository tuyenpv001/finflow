/**
 * Vuốt ngang một thẻ để chọn trái/phải (dùng cho Học tập và Sổ đánh giá).
 * Cuộn dọc vẫn do trình duyệt xử lý: thẻ cần có `touch-action: pan-y` (lớp .swipe-card).
 * Nút bấm luôn là lựa chọn thay thế cho người không vuốt được.
 */

const START_PX = 8;
const COMMIT_PX = 88;
const COMMIT_VELOCITY = 0.55; // px/ms

/** Rung nhẹ khi thiết bị hỗ trợ. */
export function hapticTap(ms = 12) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Không hỗ trợ rung thì bỏ qua.
  }
}

/**
 * @param {HTMLElement} root Vùng chứa các thẻ (ủy quyền sự kiện).
 * @param {{
 *   selector: string,
 *   canSwipe?: (card: HTMLElement) => boolean,
 *   onCommit: (card: HTMLElement, side: 'left' | 'right') => void
 * }} options
 * @returns {() => void} Hàm gỡ sự kiện.
 */
export function bindSwipeCards(root, { selector, canSwipe = () => true, onCommit }) {
  let drag = null;
  let suppressClick = false;

  const paint = (card, dx) => {
    const strength = Math.min(1, Math.abs(dx) / COMMIT_PX);
    card.style.transform = `translateX(${dx}px) rotate(${dx * 0.045}deg)`;
    card.style.setProperty('--swipe-right', dx > 0 ? strength : 0);
    card.style.setProperty('--swipe-left', dx < 0 ? strength : 0);
  };

  const onDown = (e) => {
    suppressClick = false;
    if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const card = e.target?.closest?.(selector);
    if (!card || e.target.closest('button, a, input') || !canSwipe(card)) return;
    drag = { card, id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, dx: 0, active: false };
  };

  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.active) {
      if (Math.abs(dx) < START_PX || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
      drag.active = true;
      drag.card.classList.add('is-dragging');
      try {
        drag.card.setPointerCapture(drag.id);
      } catch {
        // Con trỏ đã nhả ra thì không cần giữ.
      }
    }
    drag.dx = dx;
    paint(drag.card, dx);
  };

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { card, dx, at, active } = drag;
    drag = null;
    if (!active) return;
    suppressClick = true;
    card.classList.remove('is-dragging');
    const velocity = Math.abs(dx) / Math.max(1, e.timeStamp - at);
    const isCommit =
      !cancelled && (Math.abs(dx) >= COMMIT_PX || (Math.abs(dx) > 36 && velocity > COMMIT_VELOCITY));
    if (!isCommit) {
      resetSwipeCard(card);
      return;
    }
    const side = dx > 0 ? 'right' : 'left';
    flySwipeCard(card, side);
    hapticTap(18);
    onCommit(card, side);
  };

  const onUp = (e) => finish(e, false);
  const onCancel = (e) => finish(e, true);
  const onClickCapture = (e) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  };

  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onCancel);
  root.addEventListener('click', onClickCapture, true);

  return () => {
    drag = null;
    root.removeEventListener('pointerdown', onDown);
    root.removeEventListener('pointermove', onMove);
    root.removeEventListener('pointerup', onUp);
    root.removeEventListener('pointercancel', onCancel);
    root.removeEventListener('click', onClickCapture, true);
  };
}

/** Cho thẻ bay khỏi màn hình theo hướng đã chọn. */
export function flySwipeCard(card, side) {
  const sign = side === 'right' ? 1 : -1;
  card.style.setProperty('--swipe-right', sign > 0 ? 1 : 0);
  card.style.setProperty('--swipe-left', sign < 0 ? 1 : 0);
  card.style.transform = `translateX(${sign * 130}%) rotate(${sign * 16}deg)`;
}

/** Đưa thẻ về chỗ cũ. */
export function resetSwipeCard(card) {
  card.style.transform = '';
  card.style.setProperty('--swipe-right', 0);
  card.style.setProperty('--swipe-left', 0);
}
