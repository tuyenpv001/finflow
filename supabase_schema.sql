-- ============================================================================
-- FinFlow — Supabase PostgreSQL Relational Schema (3NF)
-- ============================================================================
-- Kiến trúc chuẩn hóa 3NF cho hệ thống Quản lý Thu Chi Cá nhân FinFlow:
--   1. user_profiles                   : Hồ sơ & tùy chọn cá nhân (theme, currency, ẩn số dư)
--   2. wallets                         : Nguồn tiền / Ví (Tiền mặt, Ngân hàng, Ví điện tử, Thẻ)
--   3. categories                      : Danh mục Thu/Chi chung (lương, ăn uống, di chuyển...)
--   4. budgets                         : Hạn mức ngân sách theo (user_id, category_id, month_key)
--   5. saving_goals                    : Mục tiêu tích lũy dài hạn
--   6. purposes                        : Quỹ / Chiến dịch Mục đích riêng (BR-PUR-01)
--   7. purpose_sub_categories          : Danh mục con chuyên biệt theo Purpose (BR-PUR-02)
--   8. transactions                    : Sổ cái giao dịch chính (chống double-counting BR-PUR-03)
--   9. transaction_items               : Tách chi tiết từng món / nơi mua (BR-ITEM-01..03)
--  10. ui_catalog_options              : Danh mục cấu hình UI động (icon, màu sắc, mốc ngân sách)
--  11. purpose_templates               : Bộ mẫu Mục đích riêng có sẵn (Global & cá nhân)
--  12. purpose_template_sub_categories : Danh mục con gợi ý đi kèm từng purpose_template
--
-- Nguyên tắc thiết kế & bảo mật:
--   - Multi-tenant Isolation: Mọi khóa ngoại giữa các bảng đều sử dụng khóa ghép
--     (user_id, <fk_id>) tham chiếu UNIQUE (user_id, id) ở bảng cha nhằm ngăn chặn
--     tuyệt đối tham chiếu chéo dữ liệu giữa các user ở tầng DB (cross-tenant IDOR).
--   - Tiền tệ sử dụng NUMERIC(15, 2) chính xác tuyệt đối, không sai số dấu phẩy động.
--   - Cấu hình UI không khóa cứng: Các cột icon / color trên purposes và
--     purpose_sub_categories cố ý giữ kiểu TEXT (không FK tới ui_catalog_options)
--     để khi tắt (is_active = FALSE) hoặc gỡ tùy chọn cũ vẫn không phá vỡ dữ liệu lịch sử.
--   - Bảo toàn lịch sử (Audit Integrity): Wallets, Categories, Purposes và
--     Purpose Sub-Categories chặn xóa cứng bằng ON DELETE RESTRICT khi đã phát sinh
--     giao dịch (BR-PUR-04). Lưu ý: Khi cần xóa hoàn toàn tài khoản user, quy trình
--     dọn dữ liệu cần xóa public.transactions trước khi xóa bản ghi auth.users.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared Utility: Tự động cập nhật cột updated_at khi bản ghi thay đổi
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- ============================================================================
-- 0. Bảng user_profiles — Hồ sơ & tùy chọn giao diện người dùng
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id            UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name     TEXT NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 120),
    theme_mode    TEXT NOT NULL DEFAULT 'light' CHECK (theme_mode IN ('light', 'dark', 'system')),
    currency_code TEXT NOT NULL DEFAULT 'VND' CHECK (currency_code ~ '^[A-Z]{3}$'),
    hide_balances BOOLEAN NOT NULL DEFAULT FALSE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
    BEFORE UPDATE ON public.user_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.user_profiles IS 'Thông tin hồ sơ và tùy chọn hiển thị của người dùng gắn 1-1 với auth.users.';
COMMENT ON COLUMN public.user_profiles.theme_mode IS 'Chế độ giao diện: light | dark | system.';
COMMENT ON COLUMN public.user_profiles.currency_code IS 'Mã tiền tệ chuẩn ISO 4217 (mặc định VND).';
COMMENT ON COLUMN public.user_profiles.hide_balances IS 'Tùy chọn ẩn số dư nhanh trên màn hình Tổng quan.';

-- ============================================================================
-- 1. Bảng wallets — Quản lý nguồn tiền / ví của người dùng
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.wallets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    code            TEXT,
    name            TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    initial_balance NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    icon            TEXT NOT NULL DEFAULT 'wallet' CHECK (char_length(btrim(icon)) BETWEEN 1 AND 50),
    color           TEXT NOT NULL DEFAULT '#10b981' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    is_default      BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order      SMALLINT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_wallets_user_id_id UNIQUE (user_id, id),
    CONSTRAINT uq_wallets_user_code  UNIQUE (user_id, code)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wallets_user_name_active
    ON public.wallets (user_id, LOWER(btrim(name)))
    WHERE is_archived = FALSE;

CREATE INDEX IF NOT EXISTS idx_wallets_user_sort
    ON public.wallets (user_id, sort_order, created_at);

DROP TRIGGER IF EXISTS trg_wallets_updated_at ON public.wallets;
CREATE TRIGGER trg_wallets_updated_at
    BEFORE UPDATE ON public.wallets
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.wallets IS 'Danh sách ví/nguồn tiền thực tế của người dùng (Tiền mặt, Ngân hàng, Ví điện tử, Thẻ tín dụng). Số dư hiện tại = initial_balance + SUM(income) - SUM(expense).';
COMMENT ON COLUMN public.wallets.code IS 'Mã định danh hệ thống cho 4 ví mặc định (cash, bank, ewallet, credit); NULL với ví người dùng tự tạo.';
COMMENT ON COLUMN public.wallets.initial_balance IS 'Số dư khởi tạo ban đầu của ví tại thời điểm bắt đầu theo dõi.';
COMMENT ON COLUMN public.wallets.is_archived IS 'Cờ lưu trữ mềm khi ví đã có giao dịch nhưng người dùng không còn sử dụng.';

-- ============================================================================
-- 2. Bảng categories — Danh mục thu/chi chuẩn của hệ thống và cá nhân
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.categories (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    code       TEXT,
    name       TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    type       TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    icon       TEXT NOT NULL DEFAULT 'tag' CHECK (char_length(btrim(icon)) BETWEEN 1 AND 50),
    color      TEXT NOT NULL DEFAULT '#64748b' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    chart_hex  TEXT NOT NULL DEFAULT '#64748b' CHECK (chart_hex ~ '^#[0-9A-Fa-f]{6}$'),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_categories_user_id_id   UNIQUE (user_id, id),
    -- Ràng buộc khóa ghép cho phép transactions kiểm tra khớp cả user_id lẫn type (income/expense)
    CONSTRAINT uq_categories_user_id_type UNIQUE (user_id, id, type),
    CONSTRAINT uq_categories_user_code    UNIQUE (user_id, code)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_user_type_name
    ON public.categories (user_id, type, LOWER(btrim(name)));

CREATE INDEX IF NOT EXISTS idx_categories_user_type
    ON public.categories (user_id, type, sort_order);

DROP TRIGGER IF EXISTS trg_categories_updated_at ON public.categories;
CREATE TRIGGER trg_categories_updated_at
    BEFORE UPDATE ON public.categories
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.categories IS 'Danh mục thu/chi chung dùng cho tổng hợp dòng tiền và báo cáo tháng.';
COMMENT ON COLUMN public.categories.code IS 'Mã định danh hệ thống cho 14 danh mục mặc định (salary, food, other_expense...); NULL với danh mục tự tạo.';
COMMENT ON COLUMN public.categories.type IS 'Phân loại bắt buộc của danh mục: income (thu) hoặc expense (chi).';
COMMENT ON COLUMN public.categories.chart_hex IS 'Mã màu hex hiển thị nhất quán trên biểu đồ Chart.js.';

-- ============================================================================
-- 3. Bảng budgets — Hạn mức ngân sách hàng tháng theo từng danh mục
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.budgets (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    category_id  UUID NOT NULL,
    month_key    TEXT NOT NULL CHECK (month_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    limit_amount NUMERIC(15, 2) NOT NULL CHECK (limit_amount > 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_budgets_category
        FOREIGN KEY (user_id, category_id)
        REFERENCES public.categories(user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT uq_budgets_user_category_month
        UNIQUE (user_id, category_id, month_key)
);

CREATE INDEX IF NOT EXISTS idx_budgets_user_month
    ON public.budgets (user_id, month_key);

DROP TRIGGER IF EXISTS trg_budgets_updated_at ON public.budgets;
CREATE TRIGGER trg_budgets_updated_at
    BEFORE UPDATE ON public.budgets
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.budgets IS 'Hạn mức chi tiêu hàng tháng gắn với từng danh mục và tháng cụ thể (YYYY-MM).';
COMMENT ON COLUMN public.budgets.month_key IS 'Chu kỳ tháng theo chuẩn YYYY-MM (ví dụ: 2026-12).';
COMMENT ON COLUMN public.budgets.limit_amount IS 'Ngưỡng chi tiêu tối đa trong tháng của danh mục để đánh giá cảnh báo 70%/90%/100%.';

-- ============================================================================
-- 4. Bảng saving_goals — Các mục tiêu tích lũy / tiết kiệm dài hạn
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.saving_goals (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title          TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
    target_amount  NUMERIC(15, 2) NOT NULL CHECK (target_amount > 0),
    current_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (current_amount >= 0),
    deadline       DATE,
    status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saving_goals_user_status
    ON public.saving_goals (user_id, status, deadline NULLS LAST);

DROP TRIGGER IF EXISTS trg_saving_goals_updated_at ON public.saving_goals;
CREATE TRIGGER trg_saving_goals_updated_at
    BEFORE UPDATE ON public.saving_goals
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.saving_goals IS 'Theo dõi các mục tiêu tiết kiệm dài hạn (quỹ dự phòng, mua xe, du lịch...).';
COMMENT ON COLUMN public.saving_goals.target_amount IS 'Số tiền mục tiêu cần đạt (> 0).';
COMMENT ON COLUMN public.saving_goals.current_amount IS 'Số tiền đã tích lũy hiện tại (>= 0).';

-- ============================================================================
-- 5. Bảng purposes — Quỹ / Chiến dịch theo Mục đích riêng (BR-PUR-01, BR-PUR-04)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.purposes (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
    icon         TEXT NOT NULL DEFAULT 'target' CHECK (char_length(btrim(icon)) BETWEEN 1 AND 50),
    color        TEXT NOT NULL DEFAULT '#4f46e5' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    budget_limit NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (budget_limit >= 0),
    status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_purposes_user_id_id UNIQUE (user_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_purposes_user_name_active
    ON public.purposes (user_id, LOWER(btrim(name)))
    WHERE status <> 'archived';

CREATE INDEX IF NOT EXISTS idx_purposes_user_status
    ON public.purposes (user_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_purposes_updated_at ON public.purposes;
CREATE TRIGGER trg_purposes_updated_at
    BEFORE UPDATE ON public.purposes
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.purposes IS 'Các quỹ hoặc chiến dịch chi tiêu theo mục đích riêng (BR-PUR-01: Giảm cân, Khóa học, Nuôi cá...).';
COMMENT ON COLUMN public.purposes.budget_limit IS 'Ngân sách dự kiến cho toàn bộ chiến dịch/mục đích (= 0 nếu không giới hạn cứng).';
COMMENT ON COLUMN public.purposes.status IS 'Trạng thái vòng đời: active (đang chạy), completed (hoàn thành), archived (lưu trữ khi đã có giao dịch - BR-PUR-04).';

-- ============================================================================
-- 6. Bảng purpose_sub_categories — Danh mục con chuyên biệt của từng Purpose (BR-PUR-02)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.purpose_sub_categories (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    purpose_id UUID NOT NULL,
    name       TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    icon       TEXT NOT NULL DEFAULT 'tag' CHECK (char_length(btrim(icon)) BETWEEN 1 AND 50),
    color      TEXT NOT NULL DEFAULT '#6366f1' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    sort_order SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_purpose_sub_categories_purpose
        FOREIGN KEY (user_id, purpose_id)
        REFERENCES public.purposes(user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT uq_purpose_sub_categories_user_id_id
        UNIQUE (user_id, id),
    -- Cho phép bảng transactions tham chiếu (user_id, purpose_id, id) để đảm bảo đúng scope BR-PUR-02
    CONSTRAINT uq_purpose_sub_categories_scope
        UNIQUE (user_id, purpose_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_purpose_sub_categories_name
    ON public.purpose_sub_categories (purpose_id, LOWER(btrim(name)));

CREATE INDEX IF NOT EXISTS idx_purpose_sub_categories_user_purpose
    ON public.purpose_sub_categories (user_id, purpose_id, sort_order);

DROP TRIGGER IF EXISTS trg_purpose_sub_categories_updated_at ON public.purpose_sub_categories;
CREATE TRIGGER trg_purpose_sub_categories_updated_at
    BEFORE UPDATE ON public.purpose_sub_categories
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.purpose_sub_categories IS 'Các hạng mục con chuyên biệt gắn chặt với một Purpose cụ thể (BR-PUR-02).';
COMMENT ON COLUMN public.purpose_sub_categories.purpose_id IS 'Khóa ngoại trỏ tới Purpose sở hữu danh mục con này; xóa Purpose chưa có giao dịch sẽ cascade xóa danh mục con.';

-- ============================================================================
-- 7. Bảng transactions — Sổ cái giao dịch thu/chi chính
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.transactions (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    wallet_id               UUID NOT NULL,
    category_id             UUID NOT NULL,
    purpose_id              UUID,
    purpose_sub_category_id UUID,
    type                    TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    amount                  NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    tx_date                 DATE NOT NULL,
    note                    TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_transactions_user_id_id UNIQUE (user_id, id),

    -- Bảo vệ lịch sử tài chính: chặn xóa ví hoặc danh mục đã có phát sinh giao dịch
    CONSTRAINT fk_transactions_wallet
        FOREIGN KEY (user_id, wallet_id)
        REFERENCES public.wallets(user_id, id)
        ON DELETE RESTRICT,

    -- Khớp cả user_id, category_id và type (income/expense) giữa giao dịch và danh mục
    CONSTRAINT fk_transactions_category
        FOREIGN KEY (user_id, category_id, type)
        REFERENCES public.categories(user_id, id, type)
        ON DELETE RESTRICT,

    -- BR-PUR-04: Chặn xóa cứng Purpose khi đã có giao dịch; yêu cầu lưu trữ (archived)
    CONSTRAINT fk_transactions_purpose
        FOREIGN KEY (user_id, purpose_id)
        REFERENCES public.purposes(user_id, id)
        ON DELETE RESTRICT,

    -- BR-PUR-02: Nếu chọn purpose_sub_category_id thì phải thuộc đúng purpose_id của giao dịch
    CONSTRAINT fk_transactions_purpose_sub_category
        FOREIGN KEY (user_id, purpose_id, purpose_sub_category_id)
        REFERENCES public.purpose_sub_categories(user_id, purpose_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_transactions_purpose_scope
        CHECK (purpose_sub_category_id IS NULL OR purpose_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_date
    ON public.transactions (user_id, tx_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_type_date
    ON public.transactions (user_id, type, tx_date DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_wallet
    ON public.transactions (user_id, wallet_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_category_date
    ON public.transactions (user_id, category_id, tx_date DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_purpose
    ON public.transactions (user_id, purpose_id, tx_date DESC)
    WHERE purpose_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_transactions_updated_at ON public.transactions;
CREATE TRIGGER trg_transactions_updated_at
    BEFORE UPDATE ON public.transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.transactions IS 'Bảng giao dịch trung tâm. Mọi giao dịch (kể cả thuộc Purpose) đều hạch toán một lần vào ví và tổng thu chi chung (BR-PUR-03).';
COMMENT ON COLUMN public.transactions.purpose_id IS 'Tùy chọn gắn giao dịch vào một Quỹ mục đích riêng (NULL = Thu chi chung).';
COMMENT ON COLUMN public.transactions.purpose_sub_category_id IS 'Hạng mục con mặc định trong Purpose (nếu có tách món chi tiết, mỗi dòng transaction_items có thể chỉ định hạng mục con riêng).';
COMMENT ON COLUMN public.transactions.amount IS 'Tổng tiền giao dịch (> 0). Nếu giao dịch có dòng trong transaction_items, trigger tự động đồng bộ bằng SUM(subtotal) theo BR-ITEM-02.';

-- ============================================================================
-- 8. Bảng transaction_items — Chi tiết tách từng món / combo & nơi mua (BR-ITEM-*)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.transaction_items (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    transaction_id          UUID NOT NULL,
    purpose_sub_category_id UUID,
    item_name               TEXT NOT NULL CHECK (char_length(btrim(item_name)) BETWEEN 1 AND 120),
    vendor_or_note          TEXT NOT NULL DEFAULT '' CHECK (char_length(vendor_or_note) <= 160),
    quantity                NUMERIC(12, 3) NOT NULL DEFAULT 1.000 CHECK (quantity > 0),
    unit_price              NUMERIC(15, 2) NOT NULL CHECK (unit_price > 0),
    subtotal                NUMERIC(15, 2) GENERATED ALWAYS AS (ROUND(quantity * unit_price, 2)) STORED,
    sort_order              SMALLINT NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_transaction_items_transaction
        FOREIGN KEY (user_id, transaction_id)
        REFERENCES public.transactions(user_id, id)
        ON DELETE CASCADE,

    CONSTRAINT fk_transaction_items_purpose_sub_category
        FOREIGN KEY (user_id, purpose_sub_category_id)
        REFERENCES public.purpose_sub_categories(user_id, id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_transaction_items_tx
    ON public.transaction_items (transaction_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_transaction_items_user_subcat
    ON public.transaction_items (user_id, purpose_sub_category_id)
    WHERE purpose_sub_category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transaction_items_user_vendor
    ON public.transaction_items (user_id, LOWER(btrim(vendor_or_note)))
    WHERE btrim(vendor_or_note) <> '';

DROP TRIGGER IF EXISTS trg_transaction_items_updated_at ON public.transaction_items;
CREATE TRIGGER trg_transaction_items_updated_at
    BEFORE UPDATE ON public.transaction_items
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.transaction_items IS 'Chi tiết từng món hàng/combo trong một hóa đơn để theo dõi đơn giá, số lượng và nơi mua (BR-ITEM-01..03).';
COMMENT ON COLUMN public.transaction_items.vendor_or_note IS 'Nơi mua / Nhà cung cấp hoặc ghi chú nguồn (VD: Chỗ B, Udemy, Bách Hóa Xanh).';
COMMENT ON COLUMN public.transaction_items.quantity IS 'Số lượng món, hỗ trợ số thập phân tối đa 3 chữ số (VD: 1.500 kg).';
COMMENT ON COLUMN public.transaction_items.subtotal IS 'Cột tính tự động GENERATED ALWAYS AS ROUND(quantity * unit_price, 2) STORED — client bỏ qua cột này khi INSERT/UPDATE.';

-- ============================================================================
-- 9. Domain Integrity Triggers cho transaction_items (BR-PUR-02 & BR-ITEM-02)
-- ============================================================================

-- 9.1 Kiểm tra purpose_sub_category_id của mỗi món thuộc đúng purpose_id của giao dịch cha
CREATE OR REPLACE FUNCTION public.validate_transaction_item_purpose_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_tx_purpose_id UUID;
BEGIN
    IF NEW.purpose_sub_category_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT t.purpose_id
      INTO v_tx_purpose_id
      FROM public.transactions t
     WHERE t.id = NEW.transaction_id
       AND t.user_id = NEW.user_id;

    IF v_tx_purpose_id IS NULL THEN
        RAISE EXCEPTION 'BR-PUR-02 violation: Không thể gắn danh mục con (%) khi giao dịch (%) không thuộc Mục đích riêng nào.',
            NEW.purpose_sub_category_id, NEW.transaction_id;
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.purpose_sub_categories psc
         WHERE psc.id = NEW.purpose_sub_category_id
           AND psc.user_id = NEW.user_id
           AND psc.purpose_id = v_tx_purpose_id
    ) THEN
        RAISE EXCEPTION 'BR-PUR-02 violation: Danh mục con (%) không thuộc Mục đích riêng (%) của giao dịch.',
            NEW.purpose_sub_category_id, v_tx_purpose_id;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transaction_items_validate_scope ON public.transaction_items;
CREATE TRIGGER trg_transaction_items_validate_scope
    BEFORE INSERT OR UPDATE ON public.transaction_items
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_transaction_item_purpose_scope();

-- 9.2 Tự động cộng tổng subtotal của các món về transactions.amount khi có ít nhất 1 món (BR-ITEM-02)
CREATE OR REPLACE FUNCTION public.sync_transaction_amount_from_items()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_tx_id          UUID;
    v_item_count     INTEGER;
    v_total_subtotal NUMERIC(15, 2);
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN
        SELECT COUNT(*), COALESCE(SUM(subtotal), 0.00)
          INTO v_item_count, v_total_subtotal
          FROM public.transaction_items
         WHERE transaction_id = OLD.transaction_id;

        IF v_item_count > 0 THEN
            UPDATE public.transactions
               SET amount = v_total_subtotal
             WHERE id = OLD.transaction_id
               AND amount IS DISTINCT FROM v_total_subtotal;
        END IF;
    END IF;

    v_tx_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.transaction_id ELSE NEW.transaction_id END;

    SELECT COUNT(*), COALESCE(SUM(subtotal), 0.00)
      INTO v_item_count, v_total_subtotal
      FROM public.transaction_items
     WHERE transaction_id = v_tx_id;

    -- Chỉ đồng bộ khi còn ít nhất 1 món; khi xóa hết món (hoặc cascade delete giao dịch) giữ nguyên amount
    IF v_item_count > 0 THEN
        UPDATE public.transactions
           SET amount = v_total_subtotal
         WHERE id = v_tx_id
           AND amount IS DISTINCT FROM v_total_subtotal;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_transaction_items_sync_tx_amount ON public.transaction_items;
CREATE TRIGGER trg_transaction_items_sync_tx_amount
    AFTER INSERT OR UPDATE OR DELETE ON public.transaction_items
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_transaction_amount_from_items();

-- ============================================================================
-- 10. Auto-Seed Trigger: Tự động khởi tạo Ví & Danh mục mặc định cho User mới
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Khởi tạo hồ sơ người dùng mặc định từ metadata khi đăng ký Supabase Auth
    INSERT INTO public.user_profiles (id, full_name, theme_mode, currency_code, hide_balances)
    VALUES (
        NEW.id,
        COALESCE(
            NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
            NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
            'Người dùng FinFlow'
        ),
        'light',
        'VND',
        FALSE
    )
    ON CONFLICT (id) DO NOTHING;

    -- Khởi tạo 4 Ví mặc định (khớp DEFAULT_WALLETS trong finance.rules.js)
    INSERT INTO public.wallets (user_id, code, name, initial_balance, icon, color, is_default, sort_order)
    VALUES
        (NEW.id, 'cash',    'Tiền mặt',     0.00, 'banknote',    '#10b981', TRUE, 1),
        (NEW.id, 'bank',    'Ngân hàng',    0.00, 'landmark',    '#3b82f6', TRUE, 2),
        (NEW.id, 'ewallet', 'Ví điện tử',   0.00, 'smartphone',  '#8b5cf6', TRUE, 3),
        (NEW.id, 'credit',  'Thẻ tín dụng', 0.00, 'credit-card', '#f59e0b', TRUE, 4)
    ON CONFLICT (user_id, code) DO NOTHING;

    -- Khởi tạo 14 Danh mục Thu/Chi mặc định (khớp DEFAULT_CATEGORIES trong finance.rules.js)
    INSERT INTO public.categories (user_id, code, name, type, icon, color, chart_hex, is_default, sort_order)
    VALUES
        (NEW.id, 'salary',        'Lương',           'income',  'wallet',          '#10b981', '#10b981', TRUE,  1),
        (NEW.id, 'bonus',         'Thưởng',          'income',  'gift',            '#059669', '#059669', TRUE,  2),
        (NEW.id, 'investment',    'Đầu tư',          'income',  'trending-up',     '#0d9488', '#0d9488', TRUE,  3),
        (NEW.id, 'side_income',   'Thu nhập phụ',    'income',  'briefcase',       '#14b8a6', '#14b8a6', TRUE,  4),
        (NEW.id, 'other_income',  'Thu khác',        'income',  'plus-circle',     '#34d399', '#34d399', TRUE,  5),
        (NEW.id, 'food',          'Ăn uống',         'expense', 'utensils',        '#f97316', '#f97316', TRUE,  6),
        (NEW.id, 'transport',     'Di chuyển',       'expense', 'car',             '#3b82f6', '#3b82f6', TRUE,  7),
        (NEW.id, 'housing',       'Nhà ở & Hóa đơn', 'expense', 'home',            '#6366f1', '#6366f1', TRUE,  8),
        (NEW.id, 'shopping',      'Mua sắm',         'expense', 'shopping-bag',    '#ec4899', '#ec4899', TRUE,  9),
        (NEW.id, 'health',        'Sức khỏe',        'expense', 'heart-pulse',     '#ef4444', '#ef4444', TRUE, 10),
        (NEW.id, 'entertainment', 'Giải trí',        'expense', 'film',            '#8b5cf6', '#8b5cf6', TRUE, 11),
        (NEW.id, 'education',     'Giáo dục',        'expense', 'book-open',       '#0ea5e9', '#0ea5e9', TRUE, 12),
        (NEW.id, 'savings',       'Tiết kiệm',       'expense', 'piggy-bank',      '#14b8a6', '#14b8a6', TRUE, 13),
        (NEW.id, 'other_expense', 'Chi khác',        'expense', 'more-horizontal', '#64748b', '#64748b', TRUE, 14)
    ON CONFLICT (user_id, code) DO NOTHING;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user_defaults() FROM PUBLIC;

DROP TRIGGER IF EXISTS on_auth_user_created_seed_defaults ON auth.users;
CREATE TRIGGER on_auth_user_created_seed_defaults
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user_defaults();

-- ============================================================================
-- 11. Row Level Security (RLS) & Owner Policies cho 9 bảng lõi
-- ============================================================================
ALTER TABLE public.user_profiles          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saving_goals           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purposes               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purpose_sub_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_items      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_profiles_owner_all" ON public.user_profiles;
CREATE POLICY "user_profiles_owner_all"
    ON public.user_profiles
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = id)
    WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "wallets_owner_all" ON public.wallets;
CREATE POLICY "wallets_owner_all"
    ON public.wallets
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "categories_owner_all" ON public.categories;
CREATE POLICY "categories_owner_all"
    ON public.categories
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "budgets_owner_all" ON public.budgets;
CREATE POLICY "budgets_owner_all"
    ON public.budgets
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "saving_goals_owner_all" ON public.saving_goals;
CREATE POLICY "saving_goals_owner_all"
    ON public.saving_goals
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "purposes_owner_all" ON public.purposes;
CREATE POLICY "purposes_owner_all"
    ON public.purposes
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "purpose_sub_categories_owner_all" ON public.purpose_sub_categories;
CREATE POLICY "purpose_sub_categories_owner_all"
    ON public.purpose_sub_categories
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "transactions_owner_all" ON public.transactions;
CREATE POLICY "transactions_owner_all"
    ON public.transactions
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "transaction_items_owner_all" ON public.transaction_items;
CREATE POLICY "transaction_items_owner_all"
    ON public.transaction_items
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

-- ============================================================================
-- 12. Bảng 9: ui_catalog_options — Danh mục cấu hình UI động (Không cần sửa code)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ui_catalog_options (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    catalog_group TEXT NOT NULL CHECK (catalog_group IN ('purpose_icon', 'sub_category_icon', 'color_palette', 'budget_preset')),
    value         TEXT NOT NULL CHECK (char_length(btrim(value)) BETWEEN 1 AND 80 AND value = btrim(value)),
    label         TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 100),
    numeric_value NUMERIC(15, 2),
    sort_order    SMALLINT NOT NULL DEFAULT 0,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_ui_catalog_color_hex
        CHECK (catalog_group <> 'color_palette' OR value ~ '^#[0-9A-Fa-f]{6}$'),
    CONSTRAINT chk_ui_catalog_budget_numeric
        CHECK (
            (catalog_group = 'budget_preset' AND numeric_value IS NOT NULL AND numeric_value > 0)
            OR (catalog_group <> 'budget_preset' AND numeric_value IS NULL)
        )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ui_catalog_options_system
    ON public.ui_catalog_options (catalog_group, value)
    WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ui_catalog_options_user
    ON public.ui_catalog_options (user_id, catalog_group, value)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ui_catalog_options_lookup
    ON public.ui_catalog_options (catalog_group, is_active, sort_order)
    WHERE is_active = TRUE;

DROP TRIGGER IF EXISTS trg_ui_catalog_options_updated_at ON public.ui_catalog_options;
CREATE TRIGGER trg_ui_catalog_options_updated_at
    BEFORE UPDATE ON public.ui_catalog_options
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.ui_catalog_options IS 'Danh mục cấu hình UI động cho màn hình Tạo Mục đích riêng (icon, bảng màu, mốc ngân sách gợi ý). Hỗ trợ cấu hình toàn hệ thống (user_id IS NULL) và tùy biến riêng theo user.';
COMMENT ON COLUMN public.ui_catalog_options.user_id IS 'NULL = danh mục hệ thống (global); có UUID = tùy chọn riêng do user tự thêm.';
COMMENT ON COLUMN public.ui_catalog_options.catalog_group IS 'Nhóm cấu hình: purpose_icon | sub_category_icon | color_palette | budget_preset.';
COMMENT ON COLUMN public.ui_catalog_options.value IS 'Tên Lucide icon (VD: plane), mã màu hex (#10b981) hoặc mã mốc tiền (5000000).';
COMMENT ON COLUMN public.ui_catalog_options.numeric_value IS 'Giá trị số tiền VND bắt buộc > 0 đối với nhóm budget_preset; bắt buộc NULL với các nhóm khác.';

-- ============================================================================
-- 13. Bảng 10 & 11: purpose_templates & purpose_template_sub_categories
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.purpose_templates (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    code             TEXT CHECK (code IS NULL OR (char_length(btrim(code)) BETWEEN 1 AND 64 AND code = btrim(code))),
    name             TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
    description      TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 240),
    icon             TEXT NOT NULL DEFAULT 'target' CHECK (char_length(btrim(icon)) BETWEEN 1 AND 50),
    color            TEXT NOT NULL DEFAULT '#4f46e5' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    suggested_budget NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (suggested_budget >= 0),
    sort_order       SMALLINT NOT NULL DEFAULT 0,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_purpose_templates_system_code
    ON public.purpose_templates (code)
    WHERE user_id IS NULL AND code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_purpose_templates_system_name
    ON public.purpose_templates (LOWER(btrim(name)))
    WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_purpose_templates_user_name
    ON public.purpose_templates (user_id, LOWER(btrim(name)))
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_purpose_templates_visible
    ON public.purpose_templates (is_active, sort_order, created_at);

DROP TRIGGER IF EXISTS trg_purpose_templates_updated_at ON public.purpose_templates;
CREATE TRIGGER trg_purpose_templates_updated_at
    BEFORE UPDATE ON public.purpose_templates
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.purpose_templates IS 'Bộ mẫu Mục đích riêng có sẵn để người dùng chọn nhanh 1 chạm khi tạo quỹ mới (thay thế DEFAULT_PURPOSES hardcode).';
COMMENT ON COLUMN public.purpose_templates.user_id IS 'NULL = mẫu chuẩn hệ thống; có UUID = mẫu riêng do người dùng lưu lại.';
COMMENT ON COLUMN public.purpose_templates.suggested_budget IS 'Ngân sách gợi ý điền sẵn vào form khi chọn mẫu.';

CREATE TABLE IF NOT EXISTS public.purpose_template_sub_categories (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    template_id UUID NOT NULL REFERENCES public.purpose_templates(id) ON DELETE CASCADE,
    code        TEXT CHECK (code IS NULL OR (char_length(btrim(code)) BETWEEN 1 AND 64 AND code = btrim(code))),
    name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    icon        TEXT NOT NULL DEFAULT 'tag' CHECK (char_length(btrim(icon)) BETWEEN 1 AND 50),
    color       TEXT NOT NULL DEFAULT '#6366f1' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    sort_order  SMALLINT NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_purpose_template_sub_categories_code
    ON public.purpose_template_sub_categories (template_id, code)
    WHERE code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_purpose_template_sub_categories_name
    ON public.purpose_template_sub_categories (template_id, LOWER(btrim(name)));

CREATE INDEX IF NOT EXISTS idx_purpose_template_sub_categories_tpl
    ON public.purpose_template_sub_categories (template_id, sort_order);

DROP TRIGGER IF EXISTS trg_purpose_template_sub_categories_updated_at ON public.purpose_template_sub_categories;
CREATE TRIGGER trg_purpose_template_sub_categories_updated_at
    BEFORE UPDATE ON public.purpose_template_sub_categories
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE  public.purpose_template_sub_categories IS 'Danh sách hạng mục con gợi ý thuộc từng purpose_template (chuẩn 3NF, tự động xóa khi xóa mẫu cha).';
COMMENT ON COLUMN public.purpose_template_sub_categories.template_id IS 'Khóa ngoại trỏ tới public.purpose_templates(id) ON DELETE CASCADE.';

-- ============================================================================
-- 14. RLS Policies cho 3 bảng Danh mục cấu hình & Mẫu
-- ============================================================================
ALTER TABLE public.ui_catalog_options              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purpose_templates               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purpose_template_sub_categories ENABLE ROW LEVEL SECURITY;

-- 14.1 ui_catalog_options: Đọc được cả Global (active) + của chính mình; ghi/xóa chỉ của chính mình
DROP POLICY IF EXISTS "ui_catalog_options_select_visible" ON public.ui_catalog_options;
CREATE POLICY "ui_catalog_options_select_visible"
    ON public.ui_catalog_options
    FOR SELECT
    TO authenticated
    USING ((user_id IS NULL AND is_active = TRUE) OR (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "ui_catalog_options_owner_insert" ON public.ui_catalog_options;
CREATE POLICY "ui_catalog_options_owner_insert"
    ON public.ui_catalog_options
    FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "ui_catalog_options_owner_update" ON public.ui_catalog_options;
CREATE POLICY "ui_catalog_options_owner_update"
    ON public.ui_catalog_options
    FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "ui_catalog_options_owner_delete" ON public.ui_catalog_options;
CREATE POLICY "ui_catalog_options_owner_delete"
    ON public.ui_catalog_options
    FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- 14.2 purpose_templates: Đọc được cả mẫu hệ thống (active) + mẫu riêng; ghi/xóa chỉ mẫu riêng
DROP POLICY IF EXISTS "purpose_templates_select_visible" ON public.purpose_templates;
CREATE POLICY "purpose_templates_select_visible"
    ON public.purpose_templates
    FOR SELECT
    TO authenticated
    USING ((user_id IS NULL AND is_active = TRUE) OR (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "purpose_templates_owner_insert" ON public.purpose_templates;
CREATE POLICY "purpose_templates_owner_insert"
    ON public.purpose_templates
    FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "purpose_templates_owner_update" ON public.purpose_templates;
CREATE POLICY "purpose_templates_owner_update"
    ON public.purpose_templates
    FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "purpose_templates_owner_delete" ON public.purpose_templates;
CREATE POLICY "purpose_templates_owner_delete"
    ON public.purpose_templates
    FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- 14.3 purpose_template_sub_categories: Chỉ đọc được mục con của mẫu hệ thống active hoặc của chính mình; ghi/xóa phải thuộc mẫu của chính mình
DROP POLICY IF EXISTS "purpose_template_sub_categories_select_visible" ON public.purpose_template_sub_categories;
CREATE POLICY "purpose_template_sub_categories_select_visible"
    ON public.purpose_template_sub_categories
    FOR SELECT
    TO authenticated
    USING (
        (
            user_id IS NULL
            AND EXISTS (
                SELECT 1
                  FROM public.purpose_templates pt
                 WHERE pt.id = template_id
                   AND pt.user_id IS NULL
                   AND pt.is_active = TRUE
            )
        )
        OR (SELECT auth.uid()) = user_id
    );

DROP POLICY IF EXISTS "purpose_template_sub_categories_owner_insert" ON public.purpose_template_sub_categories;
CREATE POLICY "purpose_template_sub_categories_owner_insert"
    ON public.purpose_template_sub_categories
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1
              FROM public.purpose_templates pt
             WHERE pt.id = template_id
               AND pt.user_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS "purpose_template_sub_categories_owner_update" ON public.purpose_template_sub_categories;
CREATE POLICY "purpose_template_sub_categories_owner_update"
    ON public.purpose_template_sub_categories
    FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1
              FROM public.purpose_templates pt
             WHERE pt.id = template_id
               AND pt.user_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS "purpose_template_sub_categories_owner_delete" ON public.purpose_template_sub_categories;
CREATE POLICY "purpose_template_sub_categories_owner_delete"
    ON public.purpose_template_sub_categories
    FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ============================================================================
-- 15. Seed Dữ liệu Hệ thống (Global Catalogs & Purpose Templates — Idempotent)
-- ============================================================================

-- 15.1 Cấu hình danh mục UI mặc định (khớp PURPOSE_ICON_CHOICES, SUB_CATEGORY_ICON_CYCLE, PURPOSE_COLOR_CHOICES, presets trong plan.ui.js)
INSERT INTO public.ui_catalog_options (user_id, catalog_group, value, label, numeric_value, sort_order)
VALUES
    -- purpose_icon (10)
    (NULL, 'purpose_icon', 'flame',          'Chiến dịch / Đốt năng lượng', NULL,  1),
    (NULL, 'purpose_icon', 'graduation-cap', 'Học tập & Kỹ năng',          NULL,  2),
    (NULL, 'purpose_icon', 'dumbbell',       'Thể thao & Tập luyện',       NULL,  3),
    (NULL, 'purpose_icon', 'plane',          'Du lịch & Di chuyển',        NULL,  4),
    (NULL, 'purpose_icon', 'heart-pulse',    'Sức khỏe & Y tế',            NULL,  5),
    (NULL, 'purpose_icon', 'home',           'Nhà cửa & Gia đình',         NULL,  6),
    (NULL, 'purpose_icon', 'sparkles',       'Mục tiêu đặc biệt',          NULL,  7),
    (NULL, 'purpose_icon', 'shopping-bag',   'Mua sắm dự án',              NULL,  8),
    (NULL, 'purpose_icon', 'laptop',         'Công nghệ & Thiết bị',       NULL,  9),
    (NULL, 'purpose_icon', 'fish',           'Thú cưng / Sở thích',        NULL, 10),

    -- sub_category_icon (6)
    (NULL, 'sub_category_icon', 'tag',          'Nhãn chung',          NULL, 1),
    (NULL, 'sub_category_icon', 'shopping-bag', 'Mua sắm / Nguyên liệu', NULL, 2),
    (NULL, 'sub_category_icon', 'package',      'Vật tư / Gói hàng',   NULL, 3),
    (NULL, 'sub_category_icon', 'book-open',    'Tài liệu / Khóa học', NULL, 4),
    (NULL, 'sub_category_icon', 'wrench',       'Dụng cụ / Bảo trì',   NULL, 5),
    (NULL, 'sub_category_icon', 'sparkles',     'Dịch vụ bổ trợ',      NULL, 6),

    -- color_palette (8)
    (NULL, 'color_palette', '#10b981', 'Xanh ngọc (Emerald)', NULL, 1),
    (NULL, 'color_palette', '#4f46e5', 'Chàm (Indigo)',       NULL, 2),
    (NULL, 'color_palette', '#0ea5e9', 'Xanh dương (Sky)',    NULL, 3),
    (NULL, 'color_palette', '#f59e0b', 'Hổ phách (Amber)',    NULL, 4),
    (NULL, 'color_palette', '#ec4899', 'Hồng (Pink)',         NULL, 5),
    (NULL, 'color_palette', '#8b5cf6', 'Tím (Violet)',        NULL, 6),
    (NULL, 'color_palette', '#ef4444', 'Đỏ (Rose/Red)',       NULL, 7),
    (NULL, 'color_palette', '#14b8a6', 'Xanh mòng két (Teal)', NULL, 8),

    -- budget_preset (4)
    (NULL, 'budget_preset', '2000000',  '2tr',   2000000.00, 1),
    (NULL, 'budget_preset', '5000000',  '5tr',   5000000.00, 2),
    (NULL, 'budget_preset', '10000000', '10tr', 10000000.00, 3),
    (NULL, 'budget_preset', '20000000', '20tr', 20000000.00, 4)
ON CONFLICT (catalog_group, value) WHERE user_id IS NULL DO NOTHING;

-- 15.2 Bộ mẫu Mục đích riêng mặc định (khớp DEFAULT_PURPOSES trong purpose.rules.js)
INSERT INTO public.purpose_templates (user_id, code, name, description, icon, color, suggested_budget, sort_order)
VALUES
    (
        NULL,
        'purpose_weight_loss',
        'Chiến dịch Giảm cân',
        'Theo dõi ăn sạch, thực phẩm bổ sung, dụng cụ và chi phí phòng tập.',
        'flame',
        '#10b981',
        5000000.00,
        1
    ),
    (
        NULL,
        'purpose_courses_skills',
        'Khóa học & Kỹ năng',
        'Đầu tư học phí, sách/tài liệu, phần mềm hỗ trợ và lệ phí chứng chỉ.',
        'graduation-cap',
        '#4f46e5',
        8000000.00,
        2
    )
ON CONFLICT (code) WHERE user_id IS NULL AND code IS NOT NULL DO NOTHING;

-- 15.3 Danh mục con gợi ý tương ứng cho 2 bộ mẫu trên
INSERT INTO public.purpose_template_sub_categories (user_id, template_id, code, name, icon, color, sort_order)
SELECT
    NULL,
    pt.id,
    v.code,
    v.name,
    v.icon,
    v.color,
    v.sort_order
FROM (
    VALUES
        ('purpose_weight_loss',    'sub_wl_food',       'Nguyên liệu thực phẩm sạch', 'salad',     '#10b981', 1),
        ('purpose_weight_loss',    'sub_wl_supplement', 'Thực phẩm bổ sung',          'pill',      '#0ea5e9', 2),
        ('purpose_weight_loss',    'sub_wl_gear',       'Dụng cụ tập',                'dumbbell',  '#f59e0b', 3),
        ('purpose_weight_loss',    'sub_wl_gym',        'Phòng tập / PT',             'activity',  '#8b5cf6', 4),
        ('purpose_courses_skills', 'sub_cs_tuition',    'Học phí',                    'book-open', '#4f46e5', 1),
        ('purpose_courses_skills', 'sub_cs_books',      'Tài liệu / Sách',            'library',   '#0ea5e9', 2),
        ('purpose_courses_skills', 'sub_cs_tools',      'Phần mềm / Tools',           'laptop',    '#ec4899', 3),
        ('purpose_courses_skills', 'sub_cs_exam',       'Lệ phí chứng chỉ',           'award',     '#f59e0b', 4)
) AS v(template_code, code, name, icon, color, sort_order)
JOIN public.purpose_templates pt
  ON pt.code = v.template_code
 AND pt.user_id IS NULL
ON CONFLICT (template_id, code) WHERE code IS NOT NULL DO NOTHING;
