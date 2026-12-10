/**
 * FinFlow — Supabase Client Configuration.
 * Điền SUPABASE_URL và SUPABASE_ANON_KEY từ Project Settings -> API trên Supabase Dashboard.
 */

export const SUPABASE_URL = 'https://qscrkpjprkkvcuvkrvyk.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_98r6ENgNLE46OlLhP5taZg_r964qpr_';

/**
 * Kiểm tra xem cấu hình Supabase đã được điền đầy đủ hay chưa.
 * @returns {boolean}
 */
export function isSupabaseConfigured() {
    return Boolean(
        typeof SUPABASE_URL === 'string' &&
            SUPABASE_URL.trim().length > 0 &&
            typeof SUPABASE_ANON_KEY === 'string' &&
            SUPABASE_ANON_KEY.trim().length > 0
    );
}

/**
 * Khởi tạo Supabase client từ UMD CDN `window.supabase` (chỉ tạo khi có URL & ANON_KEY hợp lệ
 * để tránh `@supabase/supabase-js` throw lỗi top-level khi người dùng chưa điền cấu hình).
 */
export const supabase =
    typeof window !== 'undefined' &&
    window.supabase &&
    typeof window.supabase.createClient === 'function' &&
    isSupabaseConfigured()
        ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
        : null;

