-- ============================================================================
-- Life OS — Sổ Tay Đánh Giá (public.personal_reviews)
-- ============================================================================

-- Đảm bảo hàm trigger cập nhật updated_at đã tồn tại
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- 1. Tạo bảng public.personal_reviews
CREATE TABLE IF NOT EXISTS public.personal_reviews (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    item_name          TEXT NOT NULL CHECK (char_length(btrim(item_name)) BETWEEN 1 AND 160),
    domain             TEXT NOT NULL DEFAULT 'food' CHECK (domain IN ('food', 'product', 'place')),
    verdict            TEXT NOT NULL DEFAULT 'repeat' CHECK (verdict IN ('repeat', 'neutral', 'avoid')),
    price              NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (price >= 0),
    vendor_or_location TEXT NOT NULL DEFAULT '' CHECK (char_length(vendor_or_location) <= 200),
    pros_cons_note     TEXT NOT NULL DEFAULT '' CHECK (char_length(pros_cons_note) <= 1000),
    uses_count         INTEGER NOT NULL DEFAULT 1 CHECK (uses_count >= 1),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Trigger tự động cập nhật updated_at
DROP TRIGGER IF EXISTS trg_personal_reviews_updated_at ON public.personal_reviews;
CREATE TRIGGER trg_personal_reviews_updated_at
    BEFORE UPDATE ON public.personal_reviews
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 3. Indexes tối ưu truy vấn lọc & đối chiếu đồng bộ từ FinFlow
CREATE INDEX IF NOT EXISTS idx_personal_reviews_user_created
    ON public.personal_reviews (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_reviews_user_verdict_domain
    ON public.personal_reviews (user_id, verdict, domain, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_reviews_user_item_lower
    ON public.personal_reviews (user_id, LOWER(btrim(item_name)));

-- 4. Row Level Security (RLS)
ALTER TABLE public.personal_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "personal_reviews_owner_all" ON public.personal_reviews;
CREATE POLICY "personal_reviews_owner_all"
    ON public.personal_reviews
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

COMMENT ON TABLE public.personal_reviews IS
    'Sổ tay đánh giá món ăn, sản phẩm và địa điểm (Chân ái / Tạm ổn / Né gấp) thuộc Life OS.';

