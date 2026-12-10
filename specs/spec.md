# SPEC: FINFLOW — QUẢN LÝ THU CHI CÁ NHÂN (MOBILE-FIRST SPA)

## 1. TECH STACK & CONSTRAINTS
- Thuần HTML5, Tailwind CSS (CDN), Vanilla JS (ES6+ Modules), Lucide Icons (CDN), Chart.js (CDN). Không dùng build tool/Node.js để deploy thẳng lên GitHub Pages.
- **Coding Rules:** Tách bạch 3 tầng: `js/rules/` (Pure functions, không đụng DOM, đặt tên hàm theo động từ nghiệp vụ, có JSDoc `@rule`), `js/services/` (Web Crypto & LocalStorage), `js/ui/` (DOM rendering).
- **Direct Edit Rule:** Sửa/tạo file trực tiếp, không chạy script sinh file, không viết `// TODO`.

## 2. ARCHITECTURE & FILE TREE
```text
/
├── index.html
├── README.md
├── css/custom.css
└── js/
    ├── app.js
    ├── rules/
    │   ├── auth.rules.js
    │   ├── finance.rules.js
    │   └── format.rules.js
    ├── services/
    │   ├── crypto.service.js
    │   └── storage.service.js
    └── ui/
        ├── auth.ui.js
        ├── components.ui.js
        ├── dashboard.ui.js
        ├── plan.ui.js
        ├── report.ui.js
        └── transaction.ui.js

## 3. FUNCTION CONTRACTS & BUSINESS RULES (STRICT EXPORTS)
Các file UI chỉ được import đúng các hàm đã chốt dưới đây, không tự đổi tên:

- `js/rules/auth.rules.js`:
  - `export const SECURITY_POLICY` (`MIN_USERNAME_LENGTH: 3`, `MIN_PASSWORD_LENGTH: 6`, `IDLE_TIMEOUT_MINUTES: 15`, `MAX_FAILED_ATTEMPTS: 5`, `LOCKOUT_DURATION_MINUTES: 5`)
  - `export function validateAccountSetup({ username, password, confirmPassword, recoveryHint })` -> `{ isValid, errors }`
  - `export function evaluateLoginLockoutStatus(failedAttempts, lockedUntilTimestamp, nowTimestamp)` -> `{ isLocked, remainingMinutes, message }`
  - `export function computeNextFailedLoginState(currentFailedAttempts, nowTimestamp)` -> `{ failedAttempts, lockedUntil }`
  - `export function isUserSessionExpired(lastActivityTimestamp, nowTimestamp)` -> `boolean`

- `js/rules/format.rules.js`:
  - `export function formatCurrencyVND(amount, includeSymbol = true)` -> `"87.457.850 ₫"`
  - `export function splitCurrencyDisplayParts(amount)` -> `{ numberPart, symbolPart }`
  - `export function parseRawCurrencyInput(rawValue)` -> `number`
  - `export function getCurrentMonthKey(dateObj)` -> `"YYYY-MM"`
  - `export function formatVietnameseDateHeading(isoDateStr)` -> `"Thứ Tư, 09/12/2026"`
  - `export function formatMonthLabel(monthKey)` -> `"Tháng 12, 2026"`

- `js/rules/finance.rules.js`:
  - `export const TRANSACTION_TYPES` (`INCOME: 'income'`, `EXPENSE: 'expense'`)
  - `export const BUDGET_THRESHOLDS` (`WARNING_PERCENT: 70`, `DANGER_PERCENT: 90`, `EXCEEDED_PERCENT: 100`)
  - `export const DEFAULT_WALLETS` (`[{ id, name, icon, color }]`)
  - `export const DEFAULT_CATEGORIES` (`[{ id, name, type, icon, color, chartHex }]`)
  - `export function validateTransactionPayload(tx)` -> `{ isValid, errors }`
  - `export function calculateDashboardMetrics(transactions, monthKey)` -> `{ totalBalance, monthlyIncome, monthlyExpense, savingRate }`
  - `export function groupTransactionsByDate(transactions)` -> `[{ date, heading, dailyTotal, items }]`
  - `export function calculateCategoryBreakdown(transactions, type, monthKey)` -> `[{ category, amount, percentage }]`
  - `export function evaluateBudgetHealth(spentAmount, limitAmount)` -> `{ percent, status: 'safe'|'warning'|'danger'|'exceeded', remaining }`
  - `export function evaluateGoalProgress(currentAmount, targetAmount)` -> `{ percent, remaining, isCompleted }`

- `js/services/crypto.service.js`:
  - `export async function hashTextSHA256(plainText)` -> `hexString`
  - `export async function encryptJsonWithPassword(dataObj, password)` -> `encryptedPayloadString`
  - `export async function decryptJsonWithPassword(encryptedPayloadString, password)` -> `dataObj`

- `js/services/storage.service.js`:
  - `export function hasExistingAccount()` -> `boolean`
  - `export function getAuthMeta()` / `export function saveAuthMeta(meta)`
  - `export function createSession(userHash)` / `export function getValidSession()` / `export function touchSessionActivity()` / `export function clearSession()`
  - `export function getAppState(userHash)` / `export function saveAppState(userHash, state)`



  ## 7. BUSINESS RULES: QUẢN LÝ THU CHI THEO MỤC ĐÍCH RIÊNG (PURPOSE / FUND TRACKING)

### 7.1. Quy tắc nghiệp vụ thuần túy (`BR-PUR-*`)
- **BR-PUR-01 (Khái niệm Quỹ Mục Đích - Purpose Fund):**
  - Ngoài thu chi chung hàng ngày, người dùng có thể tạo các **Mục đích riêng (`purposes`)** (VD: *"Chiến dịch Giảm cân"*, *"Khóa học & Nâng cấp kỹ năng"*, *"Nuôi cá cảnh"*).
  - Mỗi Purpose gồm: `{ id, name, icon, color, budgetLimit, status: 'active' | 'completed' | 'archived', createdAt }`.
- **BR-PUR-02 (Danh mục con chuyên biệt theo từng Mục đích - Purpose Sub-Categories):**
  - Mỗi Purpose sở hữu bộ **Danh mục con riêng (`subCategories`)** chỉ xuất hiện khi chọn Purpose đó (VD: Purpose *"Giảm cân"* có sub-categories: *Nguyên liệu thực phẩm sạch*, *Thực phẩm bổ sung*, *Dụng cụ tập*; Purpose *"Khóa học"* có: *Học phí*, *Tài liệu/Sách*, *Phần mềm/Tools*).
  - Bắt buộc validate: Giao dịch thuộc `purposeId` thì `subCategoryId` phải nằm trong danh sách `subCategories` của chính `purposeId` đó.
- **BR-PUR-03 (Chế độ tính toán Dòng tiền Tách biệt & Hợp nhất):**
  - Mỗi giao dịch có trường tùy chọn `purposeId` (mặc định `null` = Thu chi chung) và `subCategoryId`.
  - **Không tính trùng (No Double-Counting):** Mọi giao dịch (dù có `purposeId` hay không) vẫn trừ/cộng vào Ví tiền thật (`Wallet Balance`) và Tổng thu chi chung của hệ thống.
  - **Góc nhìn riêng (Purpose Scope):** Khi xem chi tiết một Purpose, hệ thống lọc riêng các giao dịch có `tx.purposeId === purpose.id` để tính:
    - `purposeTotalExpense` (Tổng đã chi cho mục đích này)
    - `purposeTotalIncome` (Tổng thu/tài trợ riêng cho mục đích này, nếu có)
    - `purposeRemainingBudget = budgetLimit - purposeTotalExpense`
    - `subCategoryBreakdown` (Tỷ trọng chi tiêu từng hạng mục con bên trong mục đích đó).
- **BR-PUR-04 (Xóa / Lưu trữ Mục đích):**
  - Nếu Purpose đã phát sinh giao dịch, không cho xóa cứng (hoặc chuyển trạng thái sang `archived`) để bảo toàn lịch sử.

### 7.2. Function Contracts bổ sung (`js/rules/purpose.rules.js`)
- `export function validatePurposePayload({ name, budgetLimit, subCategories })` -> `{ isValid, errors }`
- `export function validatePurposeTransactionScope(tx, purpose)` -> `{ isValid, error }` (Kiểm tra `subCategoryId` có thuộc `purpose` hay không)
- `export function calculatePurposeMetrics(transactions, purpose)` -> `{ totalExpense, totalIncome, netSpent, remainingBudget, percentUsed, status: 'safe'|'warning'|'danger'|'exceeded' }`
- `export function calculatePurposeSubCategoryBreakdown(transactions, purpose)` -> `[{ subCategory, amount, percentage }]`

### 7.3. Quy tắc nghiệp vụ Tách Món / Chi Tiết Hóa Đơn (`BR-ITEM-*`)
- **BR-ITEM-01 (Cấu trúc Chi tiết món - Line Items):**
  - Một giao dịch (`tx`) có thể ở chế độ **Nhập nhanh tổng tiền** (`lineItems: []`) HOẶC **Tách chi tiết từng món** (`lineItems: [...]`).
  - Mỗi phần tử trong `lineItems` gồm: `{ id, itemName, subCategoryId, vendorOrNote, quantity, unitPrice, subtotal }`.
  - Công thức dòng: `subtotal = Math.round(quantity * unitPrice)` (mặc định `quantity = 1`).
- **BR-ITEM-02 (Tự động tổng hợp tiền giao dịch - Auto-Sum Rule):**
  - Khi giao dịch có ít nhất 1 món trong `lineItems`, tổng tiền giao dịch `tx.amount` **bắt buộc bằng tổng `subtotal` của tất cả `lineItems`** (khóa ô nhập tổng tiền thủ công để chống lệch sổ).
  - Cho phép trong cùng một giao dịch (hoặc cùng một Mục đích), mỗi món gắn với **Nơi mua / Nhà cung cấp khác nhau** (`vendorOrNote`, VD: *"Ức gà — Chỗ B"*, *"Rau củ — Chỗ A"*) hoặc **Danh mục con khác nhau** (VD: Combo khóa học gồm *Khóa A*, *Khóa B*).
- **BR-ITEM-03 (Phân bổ báo cáo theo từng món):**
  - Khi tính `calculatePurposeSubCategoryBreakdown`, nếu giao dịch có `lineItems`, hệ thống cộng dồn theo `item.subCategoryId` và `item.subtotal` của từng món (thay vì gom cục vào 1 danh mục chung).
  - Hỗ trợ thống kê **Top món chi nhiều nhất / Phân tích theo nơi mua (`vendorOrNote`)** bên trong từng Mục đích riêng.

### 7.4. Function Contracts bổ sung (`js/rules/purpose.rules.js`)
- `export function calculateLineItemsTotal(lineItems)` -> `number`
- `export function validateTransactionLineItems(lineItems, purpose)` -> `{ isValid, errors }`
- `export function aggregatePurposeItemInsights(transactions, purposeId)` -> `{ topItems: [{ itemName, vendorOrNote, totalQty, totalSpent }], byVendor: [{ vendor, totalSpent, percent }] }`

## 9. SUPABASE RELATIONAL MIGRATION SPEC (12 TABLES)
- **Config (`js/config/supabase.config.js`):** Export `SUPABASE_URL`, `SUPABASE_ANON_KEY`, và khởi tạo `export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)`.
- **Mapping `storage.service.js` với 12 bảng PostgreSQL (snake_case DB <-> camelCase JS) khớp `supabase_schema.sql`:**
  1. `user_profiles` (`id`, `full_name`, `theme_mode`, `currency_code`, `hide_balances`)
  2. `wallets` (`id`, `user_id`, `code`, `name`, `initial_balance`, `icon`, `color`, `is_default`, `is_archived`, `sort_order`)
  3. `categories` (`id`, `user_id`, `code`, `name`, `type`, `icon`, `color`, `chart_hex`, `is_default`, `sort_order`)
  4. `budgets` (`id`, `user_id`, `category_id`, `month_key`, `limit_amount`)
  5. `saving_goals` (`id`, `user_id`, `title`, `target_amount`, `current_amount`, `deadline`, `status`)
  6. `purposes` (`id`, `user_id`, `name`, `icon`, `color`, `budget_limit`, `status`)
  7. `purpose_sub_categories` (`id`, `user_id`, `purpose_id`, `name`, `icon`, `color`, `sort_order`)
  8. `transactions` (`id`, `user_id`, `wallet_id`, `category_id`, `purpose_id`, `purpose_sub_category_id`, `type`, `amount`, `tx_date`, `note`)
  9. `transaction_items` (`id`, `user_id`, `transaction_id`, `purpose_sub_category_id`, `item_name`, `vendor_or_note`, `quantity`, `unit_price`, `subtotal`, `sort_order`) *(cột `subtotal` là `GENERATED ALWAYS ... STORED` trên PostgreSQL, client bỏ qua khi `INSERT`/`UPDATE`)*
  10. `ui_catalog_options` (`id`, `user_id`, `catalog_group`, `value`, `label`, `numeric_value`, `sort_order`, `is_active`) *(danh mục UI động: `purpose_icon`, `sub_category_icon`, `color_palette`, `budget_preset`; `user_id IS NULL` = cấu hình hệ thống, `user_id = auth.uid()` = tùy biến cá nhân)*
  11. `purpose_templates` (`id`, `user_id`, `code`, `name`, `description`, `icon`, `color`, `suggested_budget`, `sort_order`, `is_active`) *(bộ mẫu Mục đích riêng toàn hệ thống & cá nhân)*
  12. `purpose_template_sub_categories` (`id`, `user_id`, `template_id`, `code`, `name`, `icon`, `color`, `sort_order`) *(danh mục con gợi ý đi kèm từng `purpose_template`)*
- **One-Click Local-to-Cloud Migration:** Cung cấp hàm `migrateLocalDataToSupabase(userId)` đọc dữ liệu cũ từ `localStorage` (nếu có) và `upsert` đồng loạt lên Supabase theo thứ tự khóa ngoại: `user_profiles` -> `wallets` & `categories` -> `purposes` -> `purpose_sub_categories` -> `transactions` -> `transaction_items` -> `budgets` & `saving_goals` (và tùy chọn đẩy cấu hình/mẫu cá nhân vào `ui_catalog_options`, `purpose_templates` -> `purpose_template_sub_categories`).

## 9. SUPABASE RELATIONAL MIGRATION SPEC (12 TABLES)
- **Config (`js/config/supabase.config.js`):** Export `SUPABASE_URL`, `SUPABASE_ANON_KEY`, và khởi tạo `export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)`.
- **Mapping `storage.service.js` với 12 bảng PostgreSQL (snake_case DB <-> camelCase JS) khớp `supabase_schema.sql`:**
  1. `user_profiles` (`id`, `full_name`, `theme_mode`, `currency_code`, `hide_balances`)
  2. `wallets` (`id`, `user_id`, `code`, `name`, `initial_balance`, `icon`, `color`, `is_default`, `is_archived`, `sort_order`)
  3. `categories` (`id`, `user_id`, `code`, `name`, `type`, `icon`, `color`, `chart_hex`, `is_default`, `sort_order`)
  4. `budgets` (`id`, `user_id`, `category_id`, `month_key`, `limit_amount`)
  5. `saving_goals` (`id`, `user_id`, `title`, `target_amount`, `current_amount`, `deadline`, `status`)
  6. `purposes` (`id`, `user_id`, `name`, `icon`, `color`, `budget_limit`, `status`)
  7. `purpose_sub_categories` (`id`, `user_id`, `purpose_id`, `name`, `icon`, `color`, `sort_order`)
  8. `transactions` (`id`, `user_id`, `wallet_id`, `category_id`, `purpose_id`, `purpose_sub_category_id`, `type`, `amount`, `tx_date`, `note`)
  9. `transaction_items` (`id`, `user_id`, `transaction_id`, `purpose_sub_category_id`, `item_name`, `vendor_or_note`, `quantity`, `unit_price`, `subtotal`, `sort_order`) *(cột `subtotal` là `GENERATED ALWAYS ... STORED` trên PostgreSQL, client bỏ qua khi `INSERT`/`UPDATE`)*
  10. `ui_catalog_options` (`id`, `user_id`, `catalog_group`, `value`, `label`, `numeric_value`, `sort_order`, `is_active`) *(danh mục UI động: `purpose_icon`, `sub_category_icon`, `color_palette`, `budget_preset`; `user_id IS NULL` = cấu hình hệ thống, `user_id = auth.uid()` = tùy biến cá nhân)*
  11. `purpose_templates` (`id`, `user_id`, `code`, `name`, `description`, `icon`, `color`, `suggested_budget`, `sort_order`, `is_active`) *(bộ mẫu Mục đích riêng toàn hệ thống & cá nhân)*
  12. `purpose_template_sub_categories` (`id`, `user_id`, `template_id`, `code`, `name`, `icon`, `color`, `sort_order`) *(danh mục con gợi ý đi kèm từng `purpose_template`)*
- **One-Click Local-to-Cloud Migration:** Cung cấp hàm `migrateLocalDataToSupabase(userId)` đọc dữ liệu cũ từ `localStorage` (nếu có) và `upsert` đồng loạt lên Supabase theo thứ tự khóa ngoại: `user_profiles` -> `wallets` & `categories` -> `purposes` -> `purpose_sub_categories` -> `transactions` -> `transaction_items` -> `budgets` & `saving_goals` (và tùy chọn đẩy cấu hình/mẫu cá nhân vào `ui_catalog_options`, `purpose_templates` -> `purpose_template_sub_categories`).




## 10. MOBILE TYPOGRAPHY, SPACING & RADIUS SYSTEM (STRICT 6PX RADIUS)

### 10.1. Quy chuẩn Border Radius (Đồng nhất 6px sắc nét)
- Thay thế toàn bộ các class bo góc tròn lớn (`rounded-2xl`, `rounded-3xl`, `rounded-xl`, `rounded-lg`) trên Card, Button, Input, Badge, Container, Modal về **chuẩn `6px`** (dùng class `rounded-[6px]` hoặc `rounded-md` trong Tailwind).
- Chỉ giữ `rounded-full` duy nhất cho: Avatar tròn, nút Floating Action Button (`+`), và thanh Progress Bar.

### 10.2. Thang kích thước chữ Mobile-First (Readable Mobile Type Scale)
Tăng cỡ chữ cơ sở trên mobile để đọc rõ ngoài trời, không nheo mắt:
- **Hero Balance (Số dư tổng):** `text-3xl sm:text-4xl font-extrabold tracking-tight` (`30px` -> `36px`).
- **Page / Section Title (`Tổng quan`, `Báo cáo`, `Giao dịch`):** `text-lg font-bold` (`18px` — không dùng `text-base` hay `text-sm` cho tiêu đề mục).
- **Card Metric & Tên giao dịch chính:** `text-base font-bold` (`16px`).
- **Body Text, Label, Input, Button:** `text-[15px]` hoặc `text-base` (`15px–16px` — tuyệt đối không dùng `12px`/`13px` cho nội dung chính và nút bấm).
- **Metadata / Ngày tháng / Ghi chú phụ:** `text-[13px]` (`13px` — cỡ chữ nhỏ nhất toàn app; loại bỏ hoàn toàn `text-[10px]`, `text-[11px]`, `text-xs` trên mobile trừ nhãn Bottom Nav).

### 10.3. Hệ thống Spacing chuẩn Mobile (4px / 8px Grid)
- **Lề ngang màn hình (Screen Horizontal Padding):** `px-4` (`16px`) cố định cho toàn bộ container để tối đa hóa chiều rộng hiển thị trên màn hình `375px–414px`.
- **Khoảng cách giữa các Section lớn:** `space-y-5` (`20px`).
- **Khoảng cách giữa các Card trong danh sách:** `space-y-3` (`12px`) hoặc `gap-3` (`12px`).
- **Padding bên trong Card:** `p-4` (`16px`) cho Card chính (KPI, Ngân sách, Mục tiêu); `p-3.5` (`14px`) cho từng dòng giao dịch.
- **Chiều cao vùng chạm tương tác (Touch Target):** Tất cả Input, Select, Button hành động có chiều cao tối thiểu `h-11` (`44px`) hoặc `h-12` (`48px`).