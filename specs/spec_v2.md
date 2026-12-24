# SPEC V2: FINFLOW ADVANCED INTELLIGENCE & AUTOMATION SUITE

## 0. GLOBAL CONSTRAINTS & UI/UX BASELINE
- **Architecture:** Thuần HTML5, Tailwind CSS (CDN), Vanilla JS ES6+ Modules, Supabase PostgreSQL + Auth.
- **Coding Rules:**
  - Tách bạch 3 tầng: `js/rules/` (Pure functions, không đụng DOM, có JSDoc `@rule` mô tả tường minh nghiệp vụ), `js/services/` (Supabase CRUD), `js/ui/` (DOM rendering).
  - Sửa trực tiếp từng file nguồn (Direct Edit), không dùng script sinh file, không viết `// TODO`.
- **UI/UX Mobile-First Strict Rules:**
  - **Border Radius:** Đồng nhất chuẩn **`6px`** (`rounded-[6px]`) cho mọi Card, Input, Button, Modal, Badge (chỉ dùng `rounded-full` cho Progress Bar và Avatar).
  - **Typography:** Tiêu đề mục `text-lg` (`18px`), Card Metric & Tên chính `text-base` (`16px`), Body/Input/Button `text-[15px]` (`15px`), Metadata/Ghi chú phụ tối thiểu `text-[13px]` (`13px`). Toàn bộ `<input>` trên mobile có `font-size >= 16px` và `inputmode="numeric"` cho ô nhập tiền.
  - **Spacing:** Lề ngang `px-4`, khoảng cách section `space-y-5`, padding card `p-4`, gap danh sách `gap-3`, chiều cao vùng chạm tối thiểu `h-11` (`44px`).

---

## 1. FEATURE 1: ONE-LINE NATURAL LANGUAGE QUICK PARSER (`BR-NLP-*`)
Nhập giao dịch siêu tốc bằng 1 dòng text tự nhiên ngay màn hình chính (không tốn phí API AI).

### 1.1. Business Rules
- **BR-NLP-01 (Loại giao dịch):** Bắt đầu bằng dấu `+` (VD: `+lương 15tr -bank`) $\rightarrow$ `type = 'income'`. Mặc định mọi trường hợp khác $\rightarrow$ `type = 'expense'`.
- **BR-NLP-02 (Mục đích riêng - Purpose Prefix):** Tiền tố trước dấu `:` (VD: `giamcan: ...`, `khoahoc: ...`) được chuẩn hóa không dấu (slugify) và khớp mờ với `purposes` đang `active` để gán `purposeId`.
- **BR-NLP-03 (Ví nguồn tiền - Wallet Tag):** Token bắt đầu bằng `-` (VD: `-bank`, `-tm`, `-momo`, `-vi`) ánh xạ sang `walletId`; mặc định lấy ví đầu tiên nếu không ghi.
- **BR-NLP-04 (Đơn vị tiền Việt Nam):** Hỗ trợ số thập phân `.` hoặc `,` kèm hậu tố: `k`/`nghìn` ($\times 1.000$), `tr`/`triệu`/`m`/`củ` ($\times 1.000.000$), hoặc số nguyên $\ge 1000$.
- **BR-NLP-05 (Tách nhiều món & Nơi mua):** Dấu phẩy `,` hoặc dấu `+` giữa các cụm (VD: `ức gà 140k @chỗ B, rau 35k @chợ A`) tách thành mảng `lineItems`:
  - Phần sau `@` tách thành `vendorOrNote` (Nơi mua).
  - Phần chữ còn lại làm `itemName` và tự gợi ý `purposeSubCategoryId` nếu khớp từ khóa danh mục con của `purposeId`.
  - Tổng tiền `tx.amount` tự động bằng tổng `subtotal` của các `lineItems`.
  - Nếu giao dịch đơn không thuộc `purposeId` (VD: `cf sáng 35k`), tự gợi ý `categoryId` qua từ điển từ khóa.

### 1.2. Function Contract (`js/rules/parser.rules.js`)
- `export const KEYWORD_CATEGORY_MAP`
- `export function normalizeVietnameseSlug(text)` -> `string`
- `export function parseVietnameseAmountToken(token)` -> `number | null`
- `export function parseQuickTransactionText(rawInput, { wallets, categories, purposes })` -> `{ isValid, error, parsedTx, previewSummary }`

---

## 2. FEATURE 2: DYNAMIC DAILY SAFE-TO-SPEND (`BR-SAFE-*`)
Tính toán hạn mức chi tiêu an toàn mỗi ngày và cơ chế bù trừ biến động hôm qua.

### 2.1. Business Rules
- **BR-SAFE-01 (Công thức Hạn mức Ngày cơ sở):**
  - Lấy tổng ngân sách chi tiêu thiết yếu trong tháng (`totalMonthlyBudget`) trừ đi tổng chi tiêu từ đầu tháng đến hết hôm qua (`spentBeforeToday`), sau đó chia cho số ngày còn lại trong tháng tính cả hôm nay (`remainingDaysInMonth`, tối thiểu `1`):
    $$\text{Daily Safe Limit} = \frac{\text{totalMonthlyBudget} - \text{spentBeforeToday}}{\text{remainingDaysInMonth}}$$
  - `spentBeforeToday` và `spentToday` chỉ tính khoản chi thuộc các danh mục đang có ngân sách trong tháng, để khớp với màn Ngân sách. Nếu có ngân sách không gắn danh mục thì tính mọi khoản chi.
- **BR-SAFE-02 (Số dư khả dụng hôm nay - Remaining Today):**
  - $\text{Remaining Today} = \text{Daily Safe Limit} - \text{spentToday}$.
- **BR-SAFE-03 (Cơ chế Bù trừ tự động - Rollover Adjustment):**
  - Nếu hôm qua chi vượt hạn mức ngày, mẫu số giữ nguyên nên `Daily Safe Limit` hôm nay tự động hạ xuống để gánh phần lố.
  - Nếu hôm qua chi ít hơn hạn mức ngày, phần dư tự động giãn đều cho các ngày còn lại trong tháng.
- **BR-SAFE-04 (Trạng thái cảnh báo ngày):**
  - `safe`: `spentToday <= Daily Safe Limit * 0.8` (Xanh ngọc).
  - `tight`: `Daily Safe Limit * 0.8 < spentToday <= Daily Safe Limit` (Vàng cam).
  - `over_daily`: `spentToday > Daily Safe Limit` (Đỏ cam — hiển thị số tiền đã lố hôm nay và mức điều chỉnh giảm của ngày mai).

### 2.2. Function Contract (`js/rules/safespend.rules.js`)
- `export function calculateDailySafeToSpend({ budgets, transactions, referenceDate })` -> `{ dailyLimit, spentToday, remainingToday, projectedTomorrowLimit, remainingDays, status }`

---

## 3. FEATURE 3: PERSONAL PRICE INFLATION & VENDOR TRACKER (`BR-PRICE-*`)
Khai thác lịch sử bảng `transaction_items` để so sánh đơn giá giữa các nơi mua và cảnh báo biến động giá.

### 3.1. Business Rules
- **BR-PRICE-01 (Chuẩn hóa & Gom nhóm tên món):** Chuẩn hóa tên món (`normalizeVietnameseSlug(itemName)`) từ toàn bộ `transaction_items` để gom các lần mua cùng một mặt hàng (VD: `"Ức gà"`, `"ức gà 2kg"`).
- **BR-PRICE-02 (So sánh nơi mua rẻ nhất - Best Vendor Comparison):** Nhóm theo `vendorOrNote` (nơi mua A, nơi mua B), tính đơn giá trung bình (`avgUnitPrice`) và đơn giá gần nhất (`latestUnitPrice`) tại từng nơi, chỉ ra nơi bán rẻ hơn và mức chênh lệch (`savingPerUnit`).
- **BR-PRICE-03 (Cảnh báo tăng giá cá nhân):** So sánh `latestUnitPrice` với giá trung bình của 3 lần mua trước đó; nếu tăng `>= 10%` gắn cờ `priceSurge: true` kèm `%` tăng giá.

### 3.2. Function Contract (`js/rules/price.rules.js`)
- `export function findItemPriceHistory(itemNameQuery, allTransactions)` -> `{ hasHistory, itemName, bestVendor, vendors: [{ vendor, avgPrice, latestPrice, buyCount }], priceChangePercent, isSurge }`

---

## 4. FEATURE 4: PSYCHOLOGICAL FRICTION & 48-HOUR COOLING-OFF VAULT (`BR-COOL-*`)
Tạo khoảng dừng tâm lý chống mua sắm bốc đồng: quy đổi chi tiêu sang giờ công lao động và kho đóng băng 48 giờ.

### 4.1. Business Rules
- **BR-COOL-01 (Quy đổi Giờ công lao động - Labor Hour Equivalent):**
  - Dựa trên `hourly_wage` trong `user_profiles` (mặc định tính từ thu nhập tháng chia 176 giờ nếu chưa cài đặt):
    $$\text{Labor Hours} = \frac{\text{Amount}}{\text{Hourly Wage}}$$
  - Hiển thị nhãn quy đổi ngay dưới ô nhập tiền nếu khoản chi vượt quá `2 giờ công` (VD: *"Tương đương **12.5 giờ** làm việc của bạn"*).
- **BR-COOL-02 (Kho Đóng Băng 48 Giờ - Impulse Freeze Vault):**
  - Người dùng lưu món muốn mua bốc đồng vào bảng `cooling_vault` (`item_name`, `amount`, `reason`, `unlock_at = created_at + 48h`, `status = 'frozen' | 'cancelled_saved' | 'purchased'`).
  - Trong 48 giờ đầu (`now < unlock_at`), khóa nút chuyển thành giao dịch chi tiêu.
  - Nếu người dùng bấm **"Hủy mua — Tôi đã chiến thắng"**, chuyển `status = 'cancelled_saved'` và cộng dồn `amount` vào chỉ số **"Tổng tiền giữ lại được nhờ kiềm chế"**.

### 4.2. Function Contract (`js/rules/psychology.rules.js`)
- `export function calculateLaborHoursEquivalent(amount, hourlyWage)` -> `{ hours, formattedLabel, shouldWarn }`
- `export function evaluateCoolingItemStatus(item, nowTimestamp)` -> `{ isUnlocked, remainingHours, remainingMinutes, formattedCountdown }`
- `export function calculateTotalResistedSpend(coolingItems)` -> `{ totalSavedAmount, resistedCount }`

## 5. FEATURE 5: SUBSCRIPTION & MICRO-LEAKAGE RADAR (`BR-LEAK-*`)
Tự động quét dữ liệu lịch sử 90 ngày gần nhất trong `transactions` và `transaction_items` để phát hiện các khoản chi lặp lại định kỳ và các khoản chi nhỏ lặt vặt tích tụ thành số tiền lớn (Zero extra DB table).

### 5.1. Business Rules
- **BR-LEAK-01 (Phát hiện Bẫy Đăng Ký Định Kỳ - Silent Subscriptions):**
  - Gom nhóm các giao dịch `expense` trong 90 ngày qua có cùng tên chuẩn hóa (`normalizeVietnameseSlug(note)` hoặc `itemName`) và mức tiền chênh lệch không quá `5%`.
  - Nếu xuất hiện ở **ít nhất 2 tháng khác nhau** với khoảng cách giữa các lần giao dịch từ `25 đến 35 ngày` (chu kỳ tháng) hoặc `6 đến 8 ngày` (chu kỳ tuần), đánh dấu là **Chi phí định kỳ (`isRecurring: true`)**.
  - Dự đoán `nextExpectedDate` (ngày thu tiền kế tiếp) và bật cảnh báo nhắc nhở nếu còn `<= 5 ngày` tới kỳ thanh toán tiếp theo.
- **BR-LEAK-02 (Bộ Gom Rò Rỉ Vi Mô - Micro-Leakage / Latte Factor):**
  - Lọc các khoản chi nhỏ lẻ có giá trị `<= 60.000 ₫` (từ cả `transactions` đơn và từng dòng trong `transaction_items`).
  - Gom nhóm theo từ khóa chuẩn hóa (VD: `ship`, `cf` / `ca phe`, `tra sua`, `gui xe`, `nuoc`, `snack`...).
  - Chỉ giữ lại các nhóm có tần suất xuất hiện **`>= 4 lần` trong 30 ngày gần nhất**.
  - Tính **Tác động quy đổi 1 năm (Annualized Drain)**:
    $$\text{Annualized Impact} = \text{Monthly Micro Spend} \times 12$$
  - Sắp xếp giảm dần theo `Annualized Impact` để chỉ ra top 3 "lỗ hổng" đang âm thầm rút tiền của người dùng.

### 5.2. Function Contract (`js/rules/leakage.rules.js`)
- `export const LEAKAGE_POLICY` (`MAX_MICRO_AMOUNT: 60000`, `MIN_MICRO_COUNT_30D: 4`, `LOOKBACK_DAYS: 90`, `UPCOMING_ALERT_DAYS: 5`)
- `export function detectRecurringSubscriptions(transactions, referenceDate)` -> `[{ name, avgAmount, cycleDays, lastDate, nextExpectedDate, daysUntilNext, isDueSoon, count }]`
- `export function aggregateMicroLeakages(transactions, referenceDate)` -> `[{ keywordLabel, count30d, total30d, annualizedImpact, avgPerTime }]`

---

## 5. DATABASE SCHEMA EXTENSION (`supabase_schema_v2.sql`)
Mở rộng database Supabase hiện tại (giữ nguyên 9 bảng cũ, chỉ thêm cột và 1 bảng mới):

1. **Cập nhật bảng `user_profiles`:**
   - Thêm cột `hourly_wage NUMERIC(15,2) NOT NULL DEFAULT 100000` (Mức thu nhập quy đổi theo giờ để tính giờ lao động).
2. **Tạo bảng mới `cooling_vault` (Kho đóng băng mua sắm 48h):**
   - `id TEXT PRIMARY KEY`
   - `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
   - `item_name TEXT NOT NULL`
   - `amount NUMERIC(15,2) NOT NULL CHECK (amount > 0)`
   - `category_id TEXT REFERENCES categories(id) ON DELETE SET NULL`
   - `note TEXT DEFAULT ''`
   - `status TEXT NOT NULL DEFAULT 'frozen' CHECK (status IN ('frozen', 'cancelled_saved', 'purchased'))`
   - `unlock_at TIMESTAMPTZ NOT NULL`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - Bật **Row Level Security (RLS)** với Policy `auth.uid() = user_id`.

---

## 6. FILE TREE MỞ RỘNG
```text
/
├── spec_v2.md
├── supabase_schema_v2.sql
└── js/
    ├── rules/
    │   ├── parser.rules.js        # Feature 1: One-line NLP Parser
    │   ├── safespend.rules.js     # Feature 2: Daily Safe-to-Spend
    │   ├── price.rules.js         # Feature 3: Price & Vendor Tracker
    │   └── psychology.rules.js    # Feature 4: Labor Hours & 48h Vault
    |   └── leakage.rules.js       # Feature 5: Subscription & Micro-Leakage
    ├── services/
    │   └── storage.service.js     # Bổ sung CRUD cho cooling_vault & hourly_wage
    └── ui/
        ├── dashboard.ui.js        # Gắn Quick Add Bar + Thẻ Safe-to-Spend Today
        ├── transaction.ui.js      # Gắn gợi ý giá nơi mua cũ + cảnh báo Giờ lao động
        └── plan.ui.js             # Gắn Kho đóng băng 48h + Cài đặt lương/giờ