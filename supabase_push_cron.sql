-- ============================================================================
-- Hẹn giờ gọi Edge Function `send-reminders` 5 phút một lần.
-- Chạy trong SQL Editor SAU KHI đã triển khai function (xem README mục 6).
-- Thay <CRON_SECRET> bằng đúng giá trị trong supabase/.env.push. Đừng lưu giá trị thật vào file này.
-- Chạy lại nhiều lần không sao.
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DELETE FROM vault.secrets WHERE name = 'life_os_cron_secret';
SELECT vault.create_secret('<CRON_SECRET>', 'life_os_cron_secret');

SELECT cron.schedule(
    'life-os-send-reminders',
    '*/5 * * * *',
    $$
    SELECT net.http_post(
        url := 'https://qscrkpjprkkvcuvkrvyk.supabase.co/functions/v1/send-reminders',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'life_os_cron_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
    );
    $$
);

-- Xem kết quả các lượt gọi gần nhất (status_code 200 là chạy tốt):
--   SELECT created, status_code, content FROM net._http_response ORDER BY created DESC LIMIT 5;
-- Tắt hẹn giờ:
--   SELECT cron.unschedule('life-os-send-reminders');
