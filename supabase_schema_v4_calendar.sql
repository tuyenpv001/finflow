-- ============================================================================
-- Personal Life OS V4 — Lịch & Bảo Trì (Supabase PostgreSQL Schema)
-- Gồm 4 bảng chuẩn hóa:
--   1. public.calendar_events             : Lịch trình, Live Timeline, lặp lại & đồng bộ FinFlow
--   2. public.calendar_maintenance_items  : Hạng mục bảo trì chu kỳ (Thanh Sinh Lực - HP)
--   3. public.calendar_maintenance_logs   : Lịch sử nạp lại 100% + số tiền thực tế + liên kết FinFlow
--   4. public.calendar_daily_pulses       : Daily Pulse cuối ngày, ĐKL, Streak & Heatmap 14 ngày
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
-- 1. Bảng public.calendar_events — Lịch trình & Live Timeline
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calendar_events (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id               UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title                 TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
    note                  TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
    event_date            DATE NOT NULL,
    start_time            TIME NOT NULL,
    end_time              TIME,
    category              TEXT NOT NULL DEFAULT 'personal'
                          CHECK (category IN ('personal', 'work', 'health', 'study', 'finance', 'maintenance', 'other')),
    color                 TEXT NOT NULL DEFAULT '#4f46e5' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    estimated_cost        NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (estimated_cost >= 0),
    is_completed          BOOLEAN NOT NULL DEFAULT FALSE,
    completed_at          TIMESTAMPTZ,
    recurrence_rule       TEXT NOT NULL DEFAULT 'none'
                          CHECK (recurrence_rule IN ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
    recurrence_end_date   DATE,
    parent_event_id       UUID,
    is_synced_finflow     BOOLEAN NOT NULL DEFAULT FALSE,
    synced_transaction_id UUID,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_calendar_events_user_id_id
        UNIQUE (user_id, id),
    CONSTRAINT chk_calendar_events_time_order
        CHECK (end_time IS NULL OR end_time >= start_time),
    CONSTRAINT chk_calendar_events_recurrence_end
        CHECK (recurrence_end_date IS NULL OR recurrence_end_date >= event_date),
    CONSTRAINT chk_calendar_events_sync_consistency
        CHECK (synced_transaction_id IS NULL OR is_synced_finflow = TRUE),
    CONSTRAINT fk_calendar_events_parent
        FOREIGN KEY (user_id, parent_event_id)
        REFERENCES public.calendar_events(user_id, id)
        ON DELETE SET NULL,
    CONSTRAINT fk_calendar_events_finflow_tx
        FOREIGN KEY (user_id, synced_transaction_id)
        REFERENCES public.transactions(user_id, id)
        ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_user_date_time
    ON public.calendar_events (user_id, event_date, start_time);

CREATE INDEX IF NOT EXISTS idx_calendar_events_user_upcoming
    ON public.calendar_events (user_id, event_date, start_time)
    WHERE is_completed = FALSE;

CREATE INDEX IF NOT EXISTS idx_calendar_events_user_recurrence
    ON public.calendar_events (user_id, recurrence_rule, event_date)
    WHERE recurrence_rule <> 'none';

DROP TRIGGER IF EXISTS trg_calendar_events_updated_at ON public.calendar_events;
CREATE TRIGGER trg_calendar_events_updated_at
    BEFORE UPDATE ON public.calendar_events
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. Bảng public.calendar_maintenance_items — Bảo trì chu kỳ (Thanh Sinh Lực)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calendar_maintenance_items (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id               UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title                 TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
    cycle_days            INTEGER NOT NULL CHECK (cycle_days BETWEEN 1 AND 3650),
    last_done_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    estimated_cost        NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (estimated_cost >= 0),
    default_category_code TEXT NOT NULL DEFAULT 'other_expense'
                          CHECK (char_length(btrim(default_category_code)) BETWEEN 1 AND 50),
    note                  TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
    is_archived           BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order            SMALLINT NOT NULL DEFAULT 0,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_calendar_maint_items_user_id_id
        UNIQUE (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_calendar_maint_items_user_active
    ON public.calendar_maintenance_items (user_id, is_archived, sort_order, last_done_at ASC);

DROP TRIGGER IF EXISTS trg_calendar_maint_items_updated_at ON public.calendar_maintenance_items;
CREATE TRIGGER trg_calendar_maint_items_updated_at
    BEFORE UPDATE ON public.calendar_maintenance_items
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. Bảng public.calendar_maintenance_logs — Lịch sử nạp lại 100% & Sync FinFlow
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calendar_maintenance_logs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id               UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    maintenance_item_id   UUID NOT NULL,
    recharged_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actual_cost           NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (actual_cost >= 0),
    note                  TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    is_synced_finflow     BOOLEAN NOT NULL DEFAULT FALSE,
    synced_transaction_id UUID,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_calendar_maint_logs_item
        FOREIGN KEY (user_id, maintenance_item_id)
        REFERENCES public.calendar_maintenance_items(user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT fk_calendar_maint_logs_finflow_tx
        FOREIGN KEY (user_id, synced_transaction_id)
        REFERENCES public.transactions(user_id, id)
        ON DELETE SET NULL,
    CONSTRAINT chk_calendar_maint_logs_sync_consistency
        CHECK (synced_transaction_id IS NULL OR is_synced_finflow = TRUE)
);

CREATE INDEX IF NOT EXISTS idx_calendar_maint_logs_user_item_date
    ON public.calendar_maintenance_logs (user_id, maintenance_item_id, recharged_at DESC);

CREATE INDEX IF NOT EXISTS idx_calendar_maint_logs_user_unsynced
    ON public.calendar_maintenance_logs (user_id, recharged_at DESC)
    WHERE is_synced_finflow = FALSE AND actual_cost > 0;

-- ============================================================================
-- 4. Bảng public.calendar_daily_pulses — Daily Pulse, Streak & Heatmap 14 ngày
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calendar_daily_pulses (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    pulse_date                  DATE NOT NULL,
    pulse_level                 TEXT CHECK (pulse_level IS NULL OR pulse_level IN ('high', 'mid', 'low')),
    completed_events_count      INTEGER NOT NULL DEFAULT 0 CHECK (completed_events_count >= 0),
    total_events_count          INTEGER NOT NULL DEFAULT 0 CHECK (total_events_count >= 0),
    maintenance_recharges_count INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_recharges_count >= 0),
    xp_earned                   INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
    heatmap_level               SMALLINT NOT NULL DEFAULT 0 CHECK (heatmap_level BETWEEN 0 AND 3),
    note                        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_calendar_daily_pulses_user_date
        UNIQUE (user_id, pulse_date)
);

CREATE INDEX IF NOT EXISTS idx_calendar_daily_pulses_user_date_desc
    ON public.calendar_daily_pulses (user_id, pulse_date DESC);

DROP TRIGGER IF EXISTS trg_calendar_daily_pulses_updated_at ON public.calendar_daily_pulses;
CREATE TRIGGER trg_calendar_daily_pulses_updated_at
    BEFORE UPDATE ON public.calendar_daily_pulses
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. Row Level Security (RLS) & Policy chính chủ
-- ============================================================================
ALTER TABLE public.calendar_events            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_maintenance_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_maintenance_logs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_daily_pulses      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "calendar_events_owner_all" ON public.calendar_events;
CREATE POLICY "calendar_events_owner_all"
    ON public.calendar_events
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "calendar_maintenance_items_owner_all" ON public.calendar_maintenance_items;
CREATE POLICY "calendar_maintenance_items_owner_all"
    ON public.calendar_maintenance_items
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "calendar_maintenance_logs_owner_all" ON public.calendar_maintenance_logs;
CREATE POLICY "calendar_maintenance_logs_owner_all"
    ON public.calendar_maintenance_logs
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "calendar_daily_pulses_owner_all" ON public.calendar_daily_pulses;
CREATE POLICY "calendar_daily_pulses_owner_all"
    ON public.calendar_daily_pulses
    FOR ALL
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

COMMENT ON TABLE public.calendar_events IS 'Lịch trình & Live Timeline (Personal Life OS V4).';
COMMENT ON TABLE public.calendar_maintenance_items IS 'Hạng mục bảo trì chu kỳ với Thanh Sinh Lực (HP).';
COMMENT ON TABLE public.calendar_maintenance_logs IS 'Lịch sử nạp lại 100% bảo trì và trạng thái đồng bộ FinFlow.';
COMMENT ON TABLE public.calendar_daily_pulses IS 'Đánh giá năng lượng cuối ngày (Daily Pulse), XP kỷ luật và Heatmap 14 ngày.';

