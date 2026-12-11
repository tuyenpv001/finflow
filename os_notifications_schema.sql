-- 1. Bảng trung tâm thông báo (Dùng chung cho In-App, Web Push, Telegram)
CREATE TABLE IF NOT EXISTS public.os_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    app_id TEXT NOT NULL CHECK (app_id IN ('finflow', 'calendar', 'study', 'reviews', 'os')),
    type TEXT NOT NULL, -- VD: 'maint_low_hp', 'freeze_48h_done', 'review_pending', 'streak_risk'
    dedupe_key TEXT NOT NULL, -- Chống bắn trùng: VD 'maint_<id>_2026-12-11'
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    action_payload JSONB DEFAULT '{}'::jsonb, -- Deep link: {"app": "reviews", "tab": "pending", "id": "..."}
    is_read BOOLEAN DEFAULT FALSE,
    channels_sent JSONB DEFAULT '{"web_push": false, "telegram": false}'::jsonb,
    scheduled_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (user_id, dedupe_key)
);

-- 2. Lưu thiết bị đăng ký Web Push (Hỗ trợ nhiều máy: ĐT + Laptop)
CREATE TABLE IF NOT EXISTS public.os_push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device_name TEXT, -- VD: 'iOS PWA', 'Android Chrome', 'Ubuntu Chrome'
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Cài đặt thông báo cá nhân (Mở sẵn cột cho Telegram)
CREATE TABLE IF NOT EXISTS public.os_notify_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    web_push_enabled BOOLEAN DEFAULT FALSE,
    telegram_enabled BOOLEAN DEFAULT FALSE,
    telegram_chat_id TEXT, -- Điền sau khi mở rộng Telegram Bot
    quiet_start TIME DEFAULT '22:30:00',
    quiet_end TIME DEFAULT '07:00:00',
    app_preferences JSONB DEFAULT '{"finflow": true, "calendar": true, "study": true, "reviews": true}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Bật RLS & Policy chính chủ
ALTER TABLE public.os_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.os_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.os_notify_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own notifications" ON public.os_notifications
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users manage own push subs" ON public.os_push_subscriptions
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users manage own notify settings" ON public.os_notify_settings
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE INDEX idx_os_notifications_user_unread ON public.os_notifications (user_id, is_read, scheduled_at DESC);