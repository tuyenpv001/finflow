-- ============================================================================
-- Personal Life OS V4 — Sách & Flashcard V9 (Supabase PostgreSQL Schema)
-- Gồm 4 bảng chuẩn hóa (Zero Audio):
--   1. public.study_flashcards      : Kho Flashcard & lịch ôn tập SRS
--   2. public.study_books           : Danh mục sách / nguồn tri thức
--   3. public.study_book_highlights : Trang sách giấy, đoạn bút dạ quang & ghi chú
--   4. public.study_daily_logs      : Tiến độ học tập theo ngày (Streak, XP, Phản xạ)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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

-- ============================================================================
-- 1. Bảng public.study_flashcards — Kho Flashcard & SRS (Spaced Repetition)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.study_flashcards (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    front             TEXT NOT NULL CHECK (char_length(btrim(front)) BETWEEN 1 AND 300),
    back              TEXT NOT NULL CHECK (char_length(btrim(back)) BETWEEN 1 AND 500),
    phonetic          TEXT NOT NULL DEFAULT '' CHECK (char_length(phonetic) <= 300),
    example           TEXT NOT NULL DEFAULT '' CHECK (char_length(example) <= 600),
    deck              TEXT NOT NULL DEFAULT 'Giao tiếp' CHECK (char_length(btrim(deck)) BETWEEN 1 AND 80),
    tags              TEXT[] NOT NULL DEFAULT '{}',
    box               SMALLINT NOT NULL DEFAULT 1 CHECK (box BETWEEN 1 AND 5),
    interval_days     INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
    ease_factor       NUMERIC(4, 2) NOT NULL DEFAULT 2.50 CHECK (ease_factor BETWEEN 1.30 AND 3.50),
    next_review_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_reviewed_at  TIMESTAMPTZ,
    review_count      INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
    lapse_count       INTEGER NOT NULL DEFAULT 0 CHECK (lapse_count >= 0),
    is_archived       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_study_flashcards_user_id_id
        UNIQUE (user_id, id)
);

-- Tối ưu đẩy thẻ đến hạn SRS lên Learning Reels & quét thông báo SRS
CREATE INDEX IF NOT EXISTS idx_study_flashcards_user_due
    ON public.study_flashcards (user_id, next_review_at ASC, box ASC)
    WHERE is_archived = FALSE;

-- Tối ưu lọc theo chủ đề / mới nhất trong Kho Báu
CREATE INDEX IF NOT EXISTS idx_study_flashcards_user_deck
    ON public.study_flashcards (user_id, deck, created_at DESC)
    WHERE is_archived = FALSE;

-- Tối ưu tìm kiếm theo mảng tag
CREATE INDEX IF NOT EXISTS idx_study_flashcards_tags_gin
    ON public.study_flashcards USING GIN (tags);

DROP TRIGGER IF EXISTS trg_study_flashcards_updated_at ON public.study_flashcards;
CREATE TRIGGER trg_study_flashcards_updated_at
    BEFORE UPDATE ON public.study_flashcards
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. Bảng public.study_books — Danh mục Sách & Nguồn tri thức
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.study_books (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title        TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    author       TEXT NOT NULL DEFAULT '' CHECK (char_length(author) <= 160),
    source_type  TEXT NOT NULL DEFAULT 'book'
                 CHECK (source_type IN ('book', 'article', 'podcast', 'course', 'other')),
    cover_color  TEXT NOT NULL DEFAULT '#F6F4EC' CHECK (cover_color ~ '^#[0-9A-Fa-f]{6}$'),
    note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
    is_archived  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_study_books_user_id_id
        UNIQUE (user_id, id)
);

-- Chống tạo trùng đầu sách theo tên (không phân biệt hoa/thường) khi Quick Add
CREATE UNIQUE INDEX IF NOT EXISTS uq_study_books_user_title_active
    ON public.study_books (user_id, lower(btrim(title)))
    WHERE is_archived = FALSE;

CREATE INDEX IF NOT EXISTS idx_study_books_user_recent
    ON public.study_books (user_id, updated_at DESC)
    WHERE is_archived = FALSE;

DROP TRIGGER IF EXISTS trg_study_books_updated_at ON public.study_books;
CREATE TRIGGER trg_study_books_updated_at
    BEFORE UPDATE ON public.study_books
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. Bảng public.study_book_highlights — Trang sách giấy & Bút dạ quang
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.study_book_highlights (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    book_id         UUID,
    book_title      TEXT NOT NULL CHECK (char_length(btrim(book_title)) BETWEEN 1 AND 200),
    chapter_label   TEXT NOT NULL DEFAULT 'Ý đúc kết cốt lõi' CHECK (char_length(chapter_label) <= 160),
    page_content    TEXT NOT NULL CHECK (char_length(btrim(page_content)) BETWEEN 1 AND 2500),
    highlights      JSONB NOT NULL DEFAULT '[]'::jsonb
                    CHECK (jsonb_typeof(highlights) = 'array'),
    action_note     TEXT NOT NULL DEFAULT '' CHECK (char_length(action_note) <= 1000),
    personal_note   TEXT NOT NULL DEFAULT '' CHECK (char_length(personal_note) <= 1000),
    is_highlighted  BOOLEAN NOT NULL DEFAULT FALSE,
    highlighted_at  TIMESTAMPTZ,
    review_count    INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
    next_review_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_study_book_highlights_book
        FOREIGN KEY (user_id, book_id)
        REFERENCES public.study_books(user_id, id)
        ON DELETE SET NULL
);

-- Tối ưu xoay vòng trang sách trên Learning Reels
CREATE INDEX IF NOT EXISTS idx_study_book_highlights_user_reels
    ON public.study_book_highlights (user_id, is_highlighted ASC, next_review_at ASC, created_at DESC)
    WHERE is_archived = FALSE;

-- Tối ưu lọc theo sách trong Kho Báu
CREATE INDEX IF NOT EXISTS idx_study_book_highlights_user_book
    ON public.study_book_highlights (user_id, book_id, created_at DESC)
    WHERE is_archived = FALSE;

CREATE INDEX IF NOT EXISTS idx_study_book_highlights_jsonb_gin
    ON public.study_book_highlights USING GIN (highlights);

DROP TRIGGER IF EXISTS trg_study_book_highlights_updated_at ON public.study_book_highlights;
CREATE TRIGGER trg_study_book_highlights_updated_at
    BEFORE UPDATE ON public.study_book_highlights
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. Bảng public.study_daily_logs — Tiến độ học tập (Streak & +XP)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.study_daily_logs (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    study_date         DATE NOT NULL,
    cards_reviewed     INTEGER NOT NULL DEFAULT 0 CHECK (cards_reviewed >= 0),
    books_highlighted  INTEGER NOT NULL DEFAULT 0 CHECK (books_highlighted >= 0),
    reflex_passed      INTEGER NOT NULL DEFAULT 0 CHECK (reflex_passed >= 0),
    xp_earned          INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
    best_combo         INTEGER NOT NULL DEFAULT 0 CHECK (best_combo >= 0),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_study_daily_logs_user_date
        UNIQUE (user_id, study_date)
);

-- Tối ưu tính chuỗi Streak liên tiếp & tổng XP
CREATE INDEX IF NOT EXISTS idx_study_daily_logs_user_date_desc
    ON public.study_daily_logs (user_id, study_date DESC);

DROP TRIGGER IF EXISTS trg_study_daily_logs_updated_at ON public.study_daily_logs;
CREATE TRIGGER trg_study_daily_logs_updated_at
    BEFORE UPDATE ON public.study_daily_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. Row Level Security (RLS) & Policy chính chủ
-- ============================================================================
ALTER TABLE public.study_flashcards      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_books           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_book_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_daily_logs      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "study_flashcards_owner_all" ON public.study_flashcards;
CREATE POLICY "study_flashcards_owner_all"
    ON public.study_flashcards
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "study_books_owner_all" ON public.study_books;
CREATE POLICY "study_books_owner_all"
    ON public.study_books
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "study_book_highlights_owner_all" ON public.study_book_highlights;
CREATE POLICY "study_book_highlights_owner_all"
    ON public.study_book_highlights
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "study_daily_logs_owner_all" ON public.study_daily_logs;
CREATE POLICY "study_daily_logs_owner_all"
    ON public.study_daily_logs
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

COMMENT ON TABLE public.study_flashcards IS 'Kho Flashcard & thuật toán lặp lại ngắt quãng SRS (Personal Life OS V4).';
COMMENT ON TABLE public.study_books IS 'Danh mục sách và nguồn tri thức cá nhân.';
COMMENT ON TABLE public.study_book_highlights IS 'Trang sách giấy, danh sách đoạn bút dạ quang (highlights) và ghi chú hành động.';
COMMENT ON TABLE public.study_daily_logs IS 'Nhật ký học tập theo ngày dùng để tính Streak và tổng XP.';

