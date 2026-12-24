/**
 * Personal Reviews Business Rules (Pure Functions — no DOM, no Storage/Supabase).
 * Handles Vietnamese accent-insensitive normalization, filtering, XP/stats,
 * FinFlow unreviewed item extraction, and Roulette pool selection.
 */

export const REVIEW_DOMAINS = Object.freeze({
  FOOD: 'food',
  PRODUCT: 'product',
  PLACE: 'place',
});

export const REVIEW_VERDICTS = Object.freeze({
  REPEAT: 'repeat',
  NEUTRAL: 'neutral',
  AVOID: 'avoid',
});

export const REVIEW_DOMAIN_LABELS = Object.freeze({
  food: 'Món ăn',
  product: 'Sản phẩm',
  place: 'Địa điểm',
});

export const REVIEW_VERDICT_LABELS = Object.freeze({
  repeat: 'Chân ái',
  neutral: 'Tạm ổn',
  avoid: 'Né gấp',
});

const VALID_DOMAIN_SET = new Set(Object.values(REVIEW_DOMAINS));
const VALID_VERDICT_SET = new Set(Object.values(REVIEW_VERDICTS));

const FOOD_KEYWORDS = [
  'an uong',
  'mon an',
  'quan',
  'com',
  'bun',
  'pho',
  'mi ',
  'hu tieu',
  'banh',
  'ca phe',
  'coffee',
  'cafe',
  'tra sua',
  'tra ',
  'nuoc uong',
  'sinh to',
  'thit',
  'ca ',
  'tom',
  'ga',
  'bo ',
  'heo',
  'lau',
  'nuong',
  'buffet',
  'food',
  'restaurant',
  'bistro',
  'bach hoa',
  'cho ',
  'sieu thi',
  'trai cay',
  'sua ',
  'an vat',
];

const PLACE_KEYWORDS = [
  'dia diem',
  'san ',
  'cau long',
  'pickleball',
  'tennis',
  'bong da',
  'ho boi',
  'gym',
  'fitness',
  'yoga',
  'khach san',
  'hotel',
  'homestay',
  'resort',
  'du lich',
  'cong vien',
  'rap ',
  'cinema',
  'spa',
  'cat toc',
  'salon',
  'benh vien',
  'phong kham',
  'nha khoa',
  'khu vui choi',
  'bao tang',
  'thu vien',
];

/**
 * Normalize Vietnamese string by removing diacritics, mapping đ/Đ -> d, lowercasing, and trimming.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeVietnamese(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Format review price in VND if positive; returns empty string otherwise.
 * @param {unknown} amount
 * @returns {string}
 */
export function formatReviewPrice(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(num))} ₫`;
}

/**
 * Infer review domain ('food' | 'product' | 'place') from item name, FinFlow category name, and vendor/note.
 * @param {string} [itemName='']
 * @param {string} [categoryName='']
 * @param {string} [vendorOrNote='']
 * @returns {'food' | 'product' | 'place'}
 */
export function inferReviewDomain(itemName = '', categoryName = '', vendorOrNote = '') {
  const combined = ` ${normalizeVietnamese(`${itemName} ${categoryName} ${vendorOrNote}`)} `;
  if (!combined.trim()) return REVIEW_DOMAINS.PRODUCT;

  for (const kw of PLACE_KEYWORDS) {
    if (combined.includes(kw)) return REVIEW_DOMAINS.PLACE;
  }
  for (const kw of FOOD_KEYWORDS) {
    if (combined.includes(kw)) return REVIEW_DOMAINS.FOOD;
  }
  return REVIEW_DOMAINS.PRODUCT;
}

/**
 * Sort reviews descending by createdAt (then updatedAt, then id).
 * @param {Array<object>} reviews
 * @returns {Array<object>}
 */
export function sortReviewsDesc(reviews) {
  return [...(Array.isArray(reviews) ? reviews : [])]
    .filter((item) => item && typeof item === 'object')
    .sort((a, b) => {
      const createdA = String(a.createdAt || '');
      const createdB = String(b.createdAt || '');
      if (createdA !== createdB) return createdB.localeCompare(createdA);

      const updatedA = String(a.updatedAt || '');
      const updatedB = String(b.updatedAt || '');
      if (updatedA !== updatedB) return updatedB.localeCompare(updatedA);

      return String(b.id || '').localeCompare(String(a.id || ''));
    });
}

/**
 * Compute aggregate counts and XP from real personal reviews.
 * @param {Array<object>} reviews
 * @returns {{ total: number, repeatCount: number, neutralCount: number, avoidCount: number, totalUses: number, xp: number }}
 */
export function computeReviewStats(reviews = []) {
  const list = Array.isArray(reviews) ? reviews : [];
  let repeatCount = 0;
  let neutralCount = 0;
  let avoidCount = 0;
  let totalUses = 0;

  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const verdict = VALID_VERDICT_SET.has(r.verdict) ? r.verdict : REVIEW_VERDICTS.REPEAT;
    if (verdict === REVIEW_VERDICTS.REPEAT) repeatCount += 1;
    else if (verdict === REVIEW_VERDICTS.AVOID) avoidCount += 1;
    else neutralCount += 1;

    const uses = Number(r.usesCount ?? r.uses ?? 1);
    totalUses += Number.isFinite(uses) && uses >= 1 ? Math.trunc(uses) : 1;
  }

  const total = repeatCount + neutralCount + avoidCount;
  const repeatClicksBonus = Math.max(0, totalUses - total) * 5;
  const xp = total * 15 + repeatClicksBonus;

  return {
    total,
    repeatCount,
    neutralCount,
    avoidCount,
    totalUses,
    xp,
  };
}

/**
 * Filter personal reviews by verdict, domain, and accent-insensitive query.
 * @param {Array<object>} reviews
 * @param {{ verdict?: string, domain?: string, query?: string }} [filters={}]
 * @returns {Array<object>}
 */
export function filterPersonalReviews(reviews = [], filters = {}) {
  const list = Array.isArray(reviews) ? reviews : [];
  const verdict = filters?.verdict && VALID_VERDICT_SET.has(filters.verdict) ? filters.verdict : 'all';
  const domain = filters?.domain && VALID_DOMAIN_SET.has(filters.domain) ? filters.domain : 'all';
  const q = normalizeVietnamese(filters?.query || '');

  return list.filter((r) => {
    if (!r || typeof r !== 'object') return false;
    if (verdict !== 'all' && r.verdict !== verdict) return false;
    if (domain !== 'all' && r.domain !== domain) return false;
    if (q) {
      const haystack = normalizeVietnamese(
        `${r.itemName ?? ''} ${r.vendorOrLocation ?? ''} ${r.prosConsNote ?? ''}`
      );
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Extract recent unreviewed expense lineItems from FinFlow transactions.
 * Deduplicates repeated items (keeping newest) and excludes items already present in personalReviews.
 * @param {Array<object>} [transactions=[]]
 * @param {Array<object>} [reviews=[]]
 * @param {Array<object>} [categories=[]]
 * @param {number} [limit=20]
 * @returns {Array<{ id: string, transactionId: string, itemName: string, domain: 'food'|'product'|'place', price: number, vendorOrLocation: string, txDate: string }>}
 */
export function extractUnreviewedFinFlowItems(
  transactions = [],
  reviews = [],
  categories = [],
  limit = 20
) {
  const safeLimit = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.trunc(limit) : 20;
  const reviewedSet = new Set(
    (Array.isArray(reviews) ? reviews : [])
      .map((r) => normalizeVietnamese(r?.itemName ?? r?.name ?? ''))
      .filter(Boolean)
  );

  const categoryMap = new Map();
  for (const cat of Array.isArray(categories) ? categories : []) {
    if (cat?.id) categoryMap.set(cat.id, cat.name || '');
  }

  const sortedTxs = [...(Array.isArray(transactions) ? transactions : [])]
    .filter((tx) => tx && tx.type === 'expense' && Array.isArray(tx.lineItems) && tx.lineItems.length > 0)
    .sort((a, b) => {
      const dateA = String(a.date || a.txDate || '');
      const dateB = String(b.date || b.txDate || '');
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  const seenPending = new Set();
  const result = [];

  for (const tx of sortedTxs) {
    const catName = categoryMap.get(tx.categoryId) || '';
    const txDate = String(tx.date || tx.txDate || '');

    for (let idx = 0; idx < tx.lineItems.length; idx += 1) {
      const item = tx.lineItems[idx];
      const rawName = String(item?.itemName || '').trim();
      const normKey = normalizeVietnamese(rawName);
      if (!normKey || reviewedSet.has(normKey) || seenPending.has(normKey)) continue;

      seenPending.add(normKey);
      const unitPrice = Number(item?.unitPrice);
      const subtotal = Number(item?.subtotal);
      const price =
        Number.isFinite(unitPrice) && unitPrice > 0
          ? unitPrice
          : Number.isFinite(subtotal) && subtotal > 0
            ? subtotal
            : 0;

      const vendorOrLocation = String(item?.vendorOrNote || tx.note || '').trim();
      const domain = inferReviewDomain(rawName, catName, vendorOrLocation);

      result.push({
        id: item?.id ? String(item.id) : `${tx.id || 'tx'}_${idx}`,
        transactionId: String(tx.id || ''),
        itemName: rawName,
        domain,
        price,
        vendorOrLocation,
        txDate,
      });

      if (result.length >= safeLimit) {
        return result;
      }
    }
  }

  return result;
}

/**
 * Return eligible 'repeat' (Chân ái) reviews for the Slot-Machine Roulette modal.
 * @param {Array<object>} [reviews=[]]
 * @param {string} [domainFilter='all']
 * @returns {Array<object>}
 */
export function getRoulettePool(reviews = [], domainFilter = 'all') {
  const domain = VALID_DOMAIN_SET.has(domainFilter) ? domainFilter : 'all';
  return (Array.isArray(reviews) ? reviews : []).filter(
    (r) => r && r.verdict === REVIEW_VERDICTS.REPEAT && (domain === 'all' || r.domain === domain)
  );
}


/**
 * Tra sổ trước khi mua: tìm món khớp nhất và trả lời theo chính đánh giá cũ.
 * Khớp tên được ưu tiên hơn khớp nơi mua; không tra trong ghi chú để tránh trả lời nhầm món.
 * @param {Array<object>} [reviews=[]]
 * @param {string} [query='']
 * @returns {{ review: object, verdict: string, matchedBy: 'name' | 'vendor', otherCount: number } | null}
 */
export function findPurchaseAnswer(reviews = [], query = '') {
  const q = normalizeVietnamese(query);
  if (q.length < 2) return null;

  const scored = [];
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!review) continue;
    const name = normalizeVietnamese(review.itemName ?? '');
    const vendor = normalizeVietnamese(review.vendorOrLocation ?? '');
    const isWordStart = (text) => ` ${text}`.includes(` ${q}`);
    let score = 0;
    if (name === q) score = 5;
    else if (name.startsWith(q)) score = 4;
    else if (isWordStart(name)) score = 3;
    else if (isWordStart(vendor)) score = 1;
    if (score > 0) scored.push({ review, score });
  }
  if (!scored.length) return null;

  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    return String(b.review.createdAt || '').localeCompare(String(a.review.createdAt || ''));
  });
  const best = scored[0];
  return {
    review: best.review,
    verdict: VALID_VERDICT_SET.has(best.review.verdict) ? best.review.verdict : REVIEW_VERDICTS.NEUTRAL,
    matchedBy: best.score >= 3 ? 'name' : 'vendor',
    otherCount: scored.length - 1,
  };
}

/**
 * Các món Chân ái được dùng lại nhiều nhất (từ 2 lần trở lên).
 * @param {Array<object>} [reviews=[]]
 * @param {number} [limit=5]
 * @returns {Array<object>}
 */
export function rankFavoriteReviews(reviews = [], limit = 5) {
  return (Array.isArray(reviews) ? reviews : [])
    .filter((r) => r && r.verdict === REVIEW_VERDICTS.REPEAT && Number(r.usesCount) >= 2)
    .sort((a, b) => Number(b.usesCount) - Number(a.usesCount))
    .slice(0, Math.max(0, limit));
}
