-- ============================================================================
-- FinFlow V2 — Supabase PostgreSQL Relational Schema Extension
-- ============================================================================
-- Mở rộng database FinFlow hiện tại (giữ nguyên toàn bộ các bảng ở supabase_schema.sql):
--   1. Cập nhật bảng public.user_profiles : Thêm cột hourly_wage (lương theo giờ)
--   2. Tạo bảng mới public.cooling_vault  : Kho đóng băng mua sắm 48 giờ (BR-COOL-02)
--
-- Lưu ý tương thích kiểu khóa (FK Type Alignment):
--   Trong supabase_schema.sql, public.categories(id) có kiểu UUID (không phải TEXT),
--   nên public.cooling_vault.id và public.cooling_vault.category_id đều dùng UUID
--   để đảm bảo ràng buộc khóa ngoại PostgreSQL hợp lệ và đồng bộ với toàn bộ schema.
-- ============================================================================

-- ============================================================================
-- 1. Mở rộng bảng public.user_profiles — Thu nhập quy đổi theo giờ (BR-COOL-01)
-- ============================================================================
ALTER TABLE public.user_profiles
    ADD COLUMN IF NOT EXISTS hourly_wage NUMERIC(15, 2) NOT NULL DEFAULT 100000.00;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'chk_user_profiles_hourly_wage_positive'
           AND conrelid = 'public.user_profiles'::regclass
    ) THEN
        ALTER TABLE public.user_profiles
            ADD CONSTRAINT chk_user_profiles_hourly_wage_positive
            CHECK (hourly_wage > 0);
    END IF;
END;
$$;

COMMENT ON COLUMN public.user_profiles.hourly_wage IS
    'Mức thu nhập quy đổi theo giờ (VND/giờ) dùng để tính giờ công lao động cho các khoản chi tiêu (BR-COOL-01). Mặc định 100.000.';

-- ============================================================================
-- 2. Tạo bảng public.cooling_vault — Kho đóng băng mua sắm 48h (BR-COOL-02)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cooling_vault (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    item_name   TEXT NOT NULL CHECK (char_length(btrim(item_name)) BETWEEN 1 AND 120),
    amount      NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    status      TEXT NOT NULL DEFAULT 'frozen' CHECK (status IN ('frozen', 'cancelled_saved', 'purchased')),
    unlock_at   TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_cooling_vault_unlock_after_created
        CHECK (unlock_at >= created_at)
);

CREATE INDEX IF NOT EXISTS idx_cooling_vault_user_status_unlock
    ON public.cooling_vault (user_id, status, unlock_at ASC);

CREATE INDEX IF NOT EXISTS idx_cooling_vault_user_created
    ON public.cooling_vault (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_cooling_vault_updated_at ON public.cooling_vault;
CREATE TRIGGER trg_cooling_vault_updated_at
    BEFORE UPDATE ON public.cooling_vault
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.cooling_vault IS
    'Kho đóng băng mua sắm bốc đồng 48 giờ giúp tạo khoảng dừng tâm lý và ghi nhận tiền giữ lại được nhờ kiềm chế (BR-COOL-02).';
COMMENT ON COLUMN public.cooling_vault.id IS
    'Khóa chính UUID của món đồ trong kho đóng băng (đồng bộ chuẩn UUID với toàn bộ hệ thống FinFlow).';
COMMENT ON COLUMN public.cooling_vault.item_name IS
    'Tên món đồ hoặc dịch vụ người dùng dự định mua bốc đồng.';
COMMENT ON COLUMN public.cooling_vault.amount IS
    'Số tiền dự kiến chi (> 0, VND). Khi hủy mua sẽ cộng dồn vào tổng tiền kiềm chế được.';
COMMENT ON COLUMN public.cooling_vault.category_id IS
    'Khóa ngoại UUID tùy chọn tham chiếu public.categories(id) để chuyển nhanh thành giao dịch khi hết 48h.';
COMMENT ON COLUMN public.cooling_vault.note IS
    'Lý do muốn mua hoặc ghi chú tâm lý kèm theo.';
COMMENT ON COLUMN public.cooling_vault.status IS
    'Trạng thái đóng băng: frozen (đang khóa/chờ), cancelled_saved (đã hủy mua & tiết kiệm được), purchased (đã mở khóa và mua).';
COMMENT ON COLUMN public.cooling_vault.unlock_at IS
    'Thời điểm mở khóa sau 48 giờ kể từ khi thêm vào kho (created_at + 48h).';

-- ============================================================================
-- 3. Row Level Security (RLS) & Owner Policy cho public.cooling_vault
-- ============================================================================
ALTER TABLE public.cooling_vault ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cooling_vault_owner_all" ON public.cooling_vault;
CREATE POLICY "cooling_vault_owner_all"
    ON public.cooling_vault
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1
                  FROM public.categories c
                 WHERE c.id = category_id
                   AND c.user_id = (SELECT auth.uid())
            )
        )
    );

