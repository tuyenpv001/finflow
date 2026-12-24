/**
 * Dòng "hôm nay" của từng ứng dụng trong bảng chuyển ứng dụng.
 * Chỉ lưu câu ngắn chứa số đếm (không lưu số tiền hay nội dung), chỉ có giá trị trong ngày,
 * và bị xóa khi đăng xuất hoặc khóa.
 */

const GLANCE_KEY = 'life-os:glance';

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function readAll() {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(GLANCE_KEY) || 'null');
    return parsed && parsed.day === todayKey() && parsed.apps ? parsed : { day: todayKey(), apps: {} };
  } catch {
    return { day: todayKey(), apps: {} };
  }
}

/** @param {string} appKey @param {string} text */
export function setGlance(appKey, text) {
  const all = readAll();
  if (all.apps[appKey] === text) return;
  all.apps[appKey] = text;
  try {
    globalThis.localStorage?.setItem(GLANCE_KEY, JSON.stringify(all));
  } catch {
    // Bỏ qua khi trình duyệt chặn lưu trữ.
  }
}

/** @param {string} appKey @returns {string} */
export function getGlance(appKey) {
  const text = readAll().apps[appKey];
  return typeof text === 'string' ? text : '';
}

export function clearGlances() {
  try {
    globalThis.localStorage?.removeItem(GLANCE_KEY);
  } catch {
    // Bỏ qua khi trình duyệt chặn lưu trữ.
  }
}
