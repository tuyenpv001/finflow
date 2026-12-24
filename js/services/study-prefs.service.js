/**
 * Học tập — Lựa chọn nhỏ chỉ giữ trên máy này: màu đang mặc, số rương đã mở, kỷ lục Chớp nhoáng.
 * Mất cũng không sao: rương tính lại từ nhật ký học nên chỉ cần mở lại.
 */

const DEFAULT_PREFS = Object.freeze({ skin: 'lime', chestsOpened: 0, blitzBest: 0 });
const keyFor = (userId) => `life-os:study:${userId || 'guest'}`;

export function loadStudyPrefs(userId) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(keyFor(userId)) || 'null');
    return {
      skin: typeof saved?.skin === 'string' ? saved.skin : DEFAULT_PREFS.skin,
      chestsOpened: Math.max(0, Math.trunc(Number(saved?.chestsOpened) || 0)),
      blitzBest: Math.max(0, Math.trunc(Number(saved?.blitzBest) || 0)),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveStudyPrefs(userId, prefs) {
  try {
    globalThis.localStorage?.setItem(keyFor(userId), JSON.stringify(prefs));
  } catch {
    // Trình duyệt chặn lưu trữ thì chỉ giữ trong phiên này.
  }
}
