/**
 * FinFlow — Supabase Authentication Gatekeeper UI (Email + Password Sign In & Sign Up).
 * Enforces strict `#app-root` isolation until Supabase session is verified and profile/data are hydrated.
 */

import { supabase, isSupabaseConfigured } from '../config/supabase.config.js';
import { SECURITY_POLICY } from '../rules/auth.rules.js';
import { sanitizeText } from '../rules/format.rules.js';
import {
    ensureUserProfile,
    loadAllUserData,
    hasLegacyLocalData,
    signOutSupabase,
} from '../services/storage.service.js';
import { showToast, refreshIcons, escapeHtml } from './components.ui.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Strictly hides `#app-root` and displays `#auth-root` to enforce Gatekeeper isolation.
 * @param {{ authRoot?: HTMLElement | null, appRoot?: HTMLElement | null }} [roots={}]
 */
export function lockAppShell(roots = {}) {
    const doc = typeof document !== 'undefined' ? document : null;
    const authRoot = roots.authRoot ?? doc?.getElementById('auth-root') ?? null;
    const appRoot = roots.appRoot ?? doc?.getElementById('app-root') ?? null;

    if (appRoot) {
        appRoot.hidden = true;
        appRoot.classList?.add('hidden', 'is-locked');
        appRoot.setAttribute?.('hidden', '');
        appRoot.setAttribute?.('aria-hidden', 'true');
    }

    if (authRoot) {
        authRoot.hidden = false;
        authRoot.classList?.remove('hidden');
        authRoot.removeAttribute?.('hidden');
        authRoot.removeAttribute?.('aria-hidden');
    }
}

/**
 * Reveals `#app-root` and hides `#auth-root` after Supabase authentication succeeds.
 * @param {{ authRoot?: HTMLElement | null, appRoot?: HTMLElement | null }} [roots={}]
 */
export function unlockAppShell(roots = {}) {
    const doc = typeof document !== 'undefined' ? document : null;
    const authRoot = roots.authRoot ?? doc?.getElementById('auth-root') ?? null;
    const appRoot = roots.appRoot ?? doc?.getElementById('app-root') ?? null;

    if (authRoot) {
        authRoot.hidden = true;
        authRoot.classList?.add('hidden');
        authRoot.setAttribute?.('hidden', '');
        authRoot.setAttribute?.('aria-hidden', 'true');
        if ('innerHTML' in authRoot) {
            authRoot.innerHTML = '';
        }
    }

    if (appRoot) {
        appRoot.hidden = false;
        appRoot.classList?.remove('hidden', 'is-locked');
        appRoot.removeAttribute?.('hidden');
        appRoot.removeAttribute?.('aria-hidden');
    }
}

/**
 * Signs out of Supabase Auth and re-locks the application shell.
 * @param {{ authRoot?: HTMLElement | null, appRoot?: HTMLElement | null }} [roots={}]
 */
export async function signOutAndLock(roots = {}) {
    try {
        if (isSupabaseConfigured() && supabase) {
            await signOutSupabase();
        }
    } finally {
        lockAppShell(roots);
    }
}

function mapSupabaseAuthError(error) {
    const msg = String(error?.message || '').toLowerCase();
    if (!msg) return 'Đã xảy ra lỗi xác thực. Vui lòng thử lại.';
    if (msg.includes('invalid login credentials')) {
        return 'Email hoặc mật khẩu không chính xác.';
    }
    if (msg.includes('email not confirmed')) {
        return 'Email chưa được xác nhận. Vui lòng kiểm tra hộp thư đến để kích hoạt tài khoản.';
    }
    if (msg.includes('user already registered') || msg.includes('already been registered')) {
        return 'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.';
    }
    if (msg.includes('password should be at least')) {
        return `Mật khẩu phải có ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.`;
    }
    if (msg.includes('unable to validate email address') || msg.includes('invalid email')) {
        return 'Địa chỉ email không hợp lệ.';
    }
    if (msg.includes('rate limit') || msg.includes('too many requests')) {
        return 'Bạn thao tác quá nhanh. Vui lòng đợi ít phút rồi thử lại.';
    }
    if (msg.includes('network') || msg.includes('fetch')) {
        return 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng.';
    }
    return error.message;
}

function renderGatekeeperCardShell({ title, subtitle, bodyHtml }) {
    return `
        <div class="w-full max-w-md mx-auto">
            <!-- Brand Header -->
            <div class="flex flex-col items-center text-center mb-5">
                <div class="w-12 h-12 rounded-[6px] bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/20 mb-3">
                    <i data-lucide="shield-check" class="w-6 h-6"></i>
                </div>
                <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">${escapeHtml(title)}</h1>
                <p class="text-[15px] text-slate-500 mt-1 max-w-sm leading-relaxed">${escapeHtml(subtitle)}</p>
            </div>

            <!-- Main Card -->
            <div data-auth-card class="bg-white rounded-[6px] border border-slate-200/90 shadow-soft p-4 sm:p-6">
                ${bodyHtml}
            </div>

        </div>
    `;
}

/**
 * Dialog đặt mật khẩu mới, mở khi người dùng quay lại từ thư "Quên mật khẩu".
 */
export function openNewPasswordDialog() {
    document.getElementById('ff-new-password-dialog')?.remove();
    const dialog = document.createElement('div');
    dialog.id = 'ff-new-password-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'ff-new-password-title');
    dialog.className = 'fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/60';
    dialog.innerHTML = `
        <form class="w-full max-w-md bg-white rounded-t-[6px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4" novalidate>
            <div>
                <h2 id="ff-new-password-title" class="text-lg font-bold text-slate-900">Đặt mật khẩu mới</h2>
                <p class="text-[15px] text-slate-600">Ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.</p>
            </div>
            <input type="password" autocomplete="new-password" aria-label="Mật khẩu mới" placeholder="Mật khẩu mới"
                class="w-full h-12 px-3.5 rounded-[6px] border border-slate-200 text-base text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600">
            <p data-error class="hidden text-[13px] font-medium text-rose-600"></p>
            <div class="grid grid-cols-2 gap-2">
                <button type="button" data-skip class="h-12 rounded-[6px] bg-slate-100 text-slate-800 text-base font-semibold">Để sau</button>
                <button type="submit" class="h-12 rounded-[6px] bg-emerald-700 text-white text-base font-semibold disabled:opacity-60">Lưu</button>
            </div>
        </form>
    `;
    document.body.appendChild(dialog);

    const input = dialog.querySelector('input');
    const errorEl = dialog.querySelector('[data-error]');
    const submitBtn = dialog.querySelector('button[type="submit"]');
    const showError = (msg) => {
        errorEl.textContent = msg;
        errorEl.classList.remove('hidden');
    };
    input.focus();
    dialog.querySelector('[data-skip]').addEventListener('click', () => dialog.remove());
    dialog.querySelector('form').addEventListener('submit', async (event) => {
        event.preventDefault();
        if (input.value.length < SECURITY_POLICY.MIN_PASSWORD_LENGTH) {
            showError(`Mật khẩu phải có ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.`);
            return;
        }
        submitBtn.disabled = true;
        try {
            const { error } = await supabase.auth.updateUser({ password: input.value });
            if (error) throw new Error(mapSupabaseAuthError(error));
            dialog.remove();
            showToast({ title: 'Đã đổi mật khẩu', message: 'Lần sau hãy dùng mật khẩu mới.', type: 'success' });
        } catch (err) {
            showError(err?.message || 'Không đổi được mật khẩu. Vui lòng thử lại.');
            submitBtn.disabled = false;
        }
    });
}

/**
 * Mounts the FinFlow Supabase Authentication Gatekeeper inside `#auth-root` while keeping `#app-root` hidden.
 * Supports Email + Password Sign In (`login`) and Sign Up (`register`), automatically ensuring `user_profiles`
 * exists and hydrating all 9 Supabase tables via `loadAllUserData` before invoking `onAuthenticated`.
 *
 * @param {{
 *   authRoot?: HTMLElement | null,
 *   appRoot?: HTMLElement | null,
 *   initialView?: 'auto' | 'login' | 'register' | 'setup',
 *   initialNotice?: string,
 *   onAuthenticated?: (payload: {
 *     user: object,
 *     session: object | null,
 *     profile: object | null,
 *     appState: object,
 *     isNewAccount: boolean,
 *     hasLegacyData: boolean,
 *     displayName: string
 *   }) => void
 * }} [options={}]
 * @returns {{
 *   destroy: () => void,
 *   setView: (view: 'login' | 'register', notice?: string) => void,
 *   showLockNotice: (notice: string) => void,
 *   getCurrentView: () => string
 * }}
 */
export function mountAuthGatekeeper(options = {}) {
    const authRoot = options.authRoot ?? document.getElementById('auth-root');
    const appRoot = options.appRoot ?? document.getElementById('app-root');
    const onAuthenticated =
        typeof options.onAuthenticated === 'function' ? options.onAuthenticated : null;

    lockAppShell({ authRoot, appRoot });

    let destroyed = false;
    let isSubmitting = false;
    let currentView =
        options.initialView === 'register' || options.initialView === 'setup'
            ? 'register'
            : 'login';
    let currentNotice = typeof options.initialNotice === 'string' ? options.initialNotice : '';
    let prefillEmail = '';

    const triggerShake = () => {
        const card = authRoot?.querySelector('[data-auth-card]');
        if (!card) return;
        card.classList.remove('ff-shake');
        void card.offsetWidth;
        card.classList.add('ff-shake');
    };

    const bindToggleVisibility = (inputEl, toggleBtn) => {
        if (!inputEl || !toggleBtn) return;
        toggleBtn.addEventListener('click', () => {
            const reveal = inputEl.type === 'password';
            inputEl.type = reveal ? 'text' : 'password';
            toggleBtn.setAttribute('aria-label', reveal ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
            toggleBtn.innerHTML = `<i data-lucide="${reveal ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>`;
            refreshIcons(toggleBtn);
        });
    };

    const hydrateAndComplete = async ({ user, session, fullName = '', isNewAccount = false }) => {
        if (destroyed || !user?.id) return;

        const profile = await ensureUserProfile(user, { fullName });
        const appState = await loadAllUserData(user.id);
        if (destroyed) return;

        const hasLegacyData = hasLegacyLocalData();
        const displayName =
            profile?.fullName ||
            sanitizeText(fullName, 120) ||
            String(user.email || '').split('@')[0] ||
            'Người dùng FinFlow';

        unlockAppShell({ authRoot, appRoot });
        if (onAuthenticated) {
            onAuthenticated({
                user,
                session: session || null,
                profile,
                appState,
                isNewAccount,
                hasLegacyData,
                displayName,
            });
        }
    };

    const renderConfigMissingView = () => {
        if (!authRoot || destroyed) return;
        authRoot.innerHTML = renderGatekeeperCardShell({
            title: 'Kết nối Supabase Cloud',
            subtitle:
                'Vui lòng điền SUPABASE_URL và SUPABASE_ANON_KEY để kích hoạt xác thực và đồng bộ dữ liệu.',
            bodyHtml: `
                <div class="space-y-4 text-[15px] text-slate-700">
                    <div class="rounded-[6px] bg-amber-50 border border-amber-200 p-4 text-amber-900 space-y-2">
                        <p class="font-semibold flex items-center gap-2">
                            <i data-lucide="alert-triangle" class="w-4 h-4 text-amber-700 shrink-0"></i>
                            <span>Chưa thiết lập khóa Supabase</span>
                        </p>
                        <p class="text-[13px] leading-relaxed">
                            Mở tệp <code class="px-1.5 py-0.5 rounded-[6px] bg-amber-100 font-mono">js/config/supabase.config.js</code>
                            và điền <code class="px-1.5 py-0.5 rounded-[6px] bg-amber-100 font-mono">SUPABASE_URL</code> cùng
                            <code class="px-1.5 py-0.5 rounded-[6px] bg-amber-100 font-mono">SUPABASE_ANON_KEY</code> từ Supabase Dashboard.
                        </p>
                    </div>
                    <button
                        type="button"
                        data-retry-config
                        class="w-full min-h-[44px] h-12 py-2.5 px-4 rounded-[6px] bg-slate-900 hover:bg-slate-800 active:scale-95 text-white text-base font-semibold transition"
                    >
                        Kiểm tra lại
                    </button>
                </div>
            `,
        });
        refreshIcons(authRoot);
        authRoot.querySelector('[data-retry-config]')?.addEventListener('click', () => renderCurrentView());
    };

    const renderConfirmationPendingView = (email) => {
        if (!authRoot || destroyed) return;
        authRoot.innerHTML = renderGatekeeperCardShell({
            title: 'Kiểm tra hộp thư của bạn',
            subtitle: `Chúng tôi đã gửi liên kết kích hoạt tài khoản tới ${email}.`,
            bodyHtml: `
                <div class="space-y-4">
                    <div class="rounded-[6px] bg-emerald-50 border border-emerald-200 p-4 text-[15px] text-emerald-900 space-y-2 leading-relaxed">
                        <p class="font-semibold flex items-center gap-2">
                            <i data-lucide="mail-check" class="w-4 h-4 text-emerald-700 shrink-0"></i>
                            <span>Đăng ký tài khoản thành công</span>
                        </p>
                        <p class="text-[13px]">
                            Vui lòng mở email xác nhận và bấm vào liên kết kích hoạt, sau đó quay lại đăng nhập để bắt đầu sử dụng FinFlow.
                        </p>
                    </div>

                    <button
                        type="button"
                        id="btn-back-login-after-signup"
                        class="w-full min-h-[44px] h-12 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white text-base font-semibold shadow-sm transition"
                    >
                        <i data-lucide="log-in" class="w-4 h-4"></i>
                        <span>Chuyển sang Đăng nhập</span>
                    </button>
                </div>
            `,
        });
        refreshIcons(authRoot);
        authRoot
            .querySelector('#btn-back-login-after-signup')
            ?.addEventListener('click', () => {
                prefillEmail = email;
                currentNotice = 'Sau khi xác nhận email, hãy đăng nhập bằng mật khẩu vừa tạo.';
                currentView = 'login';
                renderCurrentView();
            });
    };

    const renderAuthTabsHtml = (activeTab) => `
        <div class="grid grid-cols-2 gap-1.5 p-1 rounded-[6px] bg-slate-100 mb-5" role="tablist">
            <button
                type="button"
                role="tab"
                data-auth-tab="login"
                aria-selected="${activeTab === 'login' ? 'true' : 'false'}"
                class="min-h-[44px] h-11 py-2 px-3 rounded-[6px] text-[15px] font-bold active:scale-95 transition ${
                    activeTab === 'login'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                }"
            >
                Đăng nhập
            </button>
            <button
                type="button"
                role="tab"
                data-auth-tab="register"
                aria-selected="${activeTab === 'register' ? 'true' : 'false'}"
                class="min-h-[44px] h-11 py-2 px-3 rounded-[6px] text-[15px] font-bold active:scale-95 transition ${
                    activeTab === 'register'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                }"
            >
                Đăng ký mới
            </button>
        </div>
    `;

    const bindTabEvents = () => {
        authRoot.querySelectorAll('[data-auth-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (isSubmitting) return;
                const next = btn.getAttribute('data-auth-tab');
                if (next && next !== currentView) {
                    currentNotice = '';
                    currentView = next;
                    renderCurrentView();
                }
            });
        });
    };

    const renderLoginView = () => {
        if (!authRoot || destroyed) return;
        const legacyDetected = hasLegacyLocalData();

        authRoot.innerHTML = renderGatekeeperCardShell({
            title: 'Chào bạn quay lại',
            subtitle: 'Đăng nhập để xem sổ thu chi của bạn.',
            bodyHtml: `
                ${renderAuthTabsHtml('login')}

                <div class="space-y-4">
                    ${
                        currentNotice
                            ? `<div class="rounded-[6px] bg-sky-50 border border-sky-200 px-3.5 py-2.5 text-[13px] font-medium text-sky-800 flex items-start gap-2">
                                   <i data-lucide="info" class="w-4 h-4 text-sky-600 shrink-0 mt-0.5"></i>
                                   <span>${escapeHtml(currentNotice)}</span>
                               </div>`
                            : ''
                    }

                    ${
                        legacyDetected
                            ? `<div class="rounded-[6px] bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-[13px] text-emerald-900 flex items-start gap-2">
                                   <i data-lucide="hard-drive-upload" class="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"></i>
                                   <span>Trình duyệt này còn dữ liệu cũ. Sau khi đăng nhập, bạn có thể chuyển vào tài khoản.</span>
                               </div>`
                            : ''
                    }

                    <form id="ff-supabase-login-form" class="space-y-4" novalidate>
                        <div>
                            <label for="login-email" class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                                Địa chỉ Email
                            </label>
                            <input
                                id="login-email"
                                type="email"
                                autocomplete="email"
                                value="${escapeHtml(prefillEmail)}"
                                placeholder="ban@example.com"
                                autofocus
                                class="w-full min-h-[44px] h-11 px-3.5 py-2.5 rounded-[6px] border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition"
                            >
                        </div>

                        <div>
                            <label for="login-password" class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                                Mật khẩu
                            </label>
                            <div class="relative">
                                <input
                                    id="login-password"
                                    type="password"
                                    autocomplete="current-password"
                                    placeholder="Nhập mật khẩu"
                                    class="w-full min-h-[44px] h-11 pl-3.5 pr-12 py-2.5 rounded-[6px] border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition"
                                >
                                <button
                                    type="button"
                                    data-toggle-password="login-password"
                                    class="absolute inset-y-0 right-0 w-11 min-w-[44px] rounded-[6px] flex items-center justify-center text-slate-500 hover:text-slate-700"
                                    aria-label="Hiện mật khẩu"
                                >
                                    <i data-lucide="eye" class="w-4 h-4"></i>
                                </button>
                            </div>
                        </div>

                        <div class="-mt-2 text-right">
                            <button type="button" id="btn-forgot-password" class="min-h-[44px] text-[15px] font-semibold text-emerald-700">Quên mật khẩu?</button>
                        </div>

                        <div id="login-error-box" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"></div>

                        <button
                            id="btn-login-submit"
                            type="submit"
                            class="w-full min-h-[44px] h-12 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white text-base font-semibold shadow-sm transition disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                            <i data-lucide="log-in" class="w-4 h-4"></i>
                            <span>Đăng nhập</span>
                        </button>
                    </form>
                </div>
            `,
        });

        refreshIcons(authRoot);
        bindTabEvents();

        const form = authRoot.querySelector('#ff-supabase-login-form');
        const emailInput = authRoot.querySelector('#login-email');
        const passwordInput = authRoot.querySelector('#login-password');
        const errorBox = authRoot.querySelector('#login-error-box');
        const submitBtn = authRoot.querySelector('#btn-login-submit');

        bindToggleVisibility(
            passwordInput,
            authRoot.querySelector('[data-toggle-password="login-password"]')
        );

        const setError = (msg) => {
            if (!errorBox) return;
            if (msg) {
                errorBox.textContent = msg;
                errorBox.classList.remove('hidden');
            } else {
                errorBox.textContent = '';
                errorBox.classList.add('hidden');
            }
        };

        emailInput?.addEventListener('input', () => setError(''));
        passwordInput?.addEventListener('input', () => setError(''));

        const forgotBtn = authRoot.querySelector('#btn-forgot-password');
        forgotBtn?.addEventListener('click', async () => {
            if (isSubmitting || destroyed) return;
            const email = (emailInput?.value || '').trim().toLowerCase();
            if (!EMAIL_REGEX.test(email)) {
                setError('Nhập email của bạn ở trên, rồi bấm lại Quên mật khẩu.');
                emailInput?.focus();
                return;
            }
            isSubmitting = true;
            forgotBtn.disabled = true;
            try {
                const { error } = await supabase.auth.resetPasswordForEmail(email, {
                    redirectTo: `${window.location.origin}${window.location.pathname}`,
                });
                if (error) throw new Error(mapSupabaseAuthError(error));
                if (destroyed) return;
                prefillEmail = email;
                currentNotice = 'Nếu email này đã đăng ký, thư đặt lại mật khẩu sẽ tới trong vài phút.';
                renderCurrentView();
            } catch (err) {
                setError(err?.message || 'Không gửi được thư. Vui lòng thử lại.');
            } finally {
                isSubmitting = false;
                forgotBtn.disabled = false;
            }
        });

        form?.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (isSubmitting || destroyed) return;

            const email = (emailInput?.value || '').trim().toLowerCase();
            const password = passwordInput?.value || '';

            if (!EMAIL_REGEX.test(email)) {
                setError('Vui lòng nhập địa chỉ email hợp lệ.');
                triggerShake();
                return;
            }
            if (password.length < SECURITY_POLICY.MIN_PASSWORD_LENGTH) {
                setError(`Mật khẩu phải có ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.`);
                triggerShake();
                return;
            }

            isSubmitting = true;
            setError('');
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 ff-spin"></i><span>Đang đăng nhập &amp; tải dữ liệu...</span>`;
            refreshIcons(submitBtn);

            try {
                const { data, error } = await supabase.auth.signInWithPassword({
                    email,
                    password,
                });

                if (error) {
                    throw new Error(mapSupabaseAuthError(error));
                }
                if (!data?.user) {
                    throw new Error('Không nhận được thông tin tài khoản.');
                }

                await hydrateAndComplete({
                    user: data.user,
                    session: data.session,
                    isNewAccount: false,
                });

                showToast({
                    title: 'Đăng nhập thành công',
                    message: 'Dữ liệu tài chính của bạn đã được đồng bộ.',
                    type: 'success',
                });
            } catch (err) {
                setError(err?.message || 'Đăng nhập thất bại. Vui lòng thử lại.');
                triggerShake();
            } finally {
                isSubmitting = false;
                if (!destroyed && submitBtn && document.contains(submitBtn)) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = `<i data-lucide="log-in" class="w-4 h-4"></i><span>Đăng nhập</span>`;
                    refreshIcons(submitBtn);
                }
            }
        });
    };

    const renderRegisterView = () => {
        if (!authRoot || destroyed) return;

        authRoot.innerHTML = renderGatekeeperCardShell({
            title: 'Tạo tài khoản',
            subtitle: 'Dữ liệu được lưu theo tài khoản, dùng được trên mọi thiết bị.',
            bodyHtml: `
                ${renderAuthTabsHtml('register')}

                <form id="ff-supabase-register-form" class="space-y-4" novalidate>
                    <div>
                        <label for="register-full-name" class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                            Họ và tên <span class="text-[13px] font-normal text-slate-500">(không bắt buộc)</span>
                        </label>
                        <input
                            id="register-full-name"
                            type="text"
                            maxlength="120"
                            autocomplete="name"
                            placeholder="Ví dụ: Minh Nguyễn"
                            class="w-full min-h-[44px] h-11 px-3.5 py-2.5 rounded-[6px] border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition"
                        >
                    </div>

                    <div>
                        <label for="register-email" class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                            Địa chỉ Email
                        </label>
                        <input
                            id="register-email"
                            type="email"
                            autocomplete="email"
                            value="${escapeHtml(prefillEmail)}"
                            placeholder="ban@example.com"
                            class="w-full min-h-[44px] h-11 px-3.5 py-2.5 rounded-[6px] border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition"
                        >
                    </div>

                    <div>
                        <label for="register-password" class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                            Mật khẩu (tối thiểu ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự)
                        </label>
                        <div class="relative">
                            <input
                                id="register-password"
                                type="password"
                                autocomplete="new-password"
                                placeholder="Nhập mật khẩu"
                                class="w-full min-h-[44px] h-11 pl-3.5 pr-12 py-2.5 rounded-[6px] border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition"
                            >
                            <button
                                type="button"
                                data-toggle-password="register-password"
                                class="absolute inset-y-0 right-0 w-11 min-w-[44px] rounded-[6px] flex items-center justify-center text-slate-500 hover:text-slate-700"
                                aria-label="Hiện mật khẩu"
                            >
                                <i data-lucide="eye" class="w-4 h-4"></i>
                            </button>
                        </div>
                    </div>

                    <div>
                        <label for="register-confirm-password" class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                            Xác nhận mật khẩu
                        </label>
                        <div class="relative">
                            <input
                                id="register-confirm-password"
                                type="password"
                                autocomplete="new-password"
                                placeholder="Nhập lại mật khẩu"
                                class="w-full min-h-[44px] h-11 pl-3.5 pr-12 py-2.5 rounded-[6px] border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition"
                            >
                            <button
                                type="button"
                                data-toggle-password="register-confirm-password"
                                class="absolute inset-y-0 right-0 w-11 min-w-[44px] rounded-[6px] flex items-center justify-center text-slate-500 hover:text-slate-700"
                                aria-label="Hiện mật khẩu xác nhận"
                            >
                                <i data-lucide="eye" class="w-4 h-4"></i>
                            </button>
                        </div>
                    </div>

                    <div id="register-error-box" class="hidden rounded-[6px] bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"></div>

                    <button
                        id="btn-register-submit"
                        type="submit"
                        class="w-full min-h-[44px] h-12 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[6px] bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white text-base font-semibold shadow-sm transition disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                        <i data-lucide="user-plus" class="w-4 h-4"></i>
                        <span>Tạo tài khoản</span>
                    </button>
                </form>
            `,
        });

        refreshIcons(authRoot);
        bindTabEvents();

        const form = authRoot.querySelector('#ff-supabase-register-form');
        const nameInput = authRoot.querySelector('#register-full-name');
        const emailInput = authRoot.querySelector('#register-email');
        const passwordInput = authRoot.querySelector('#register-password');
        const confirmInput = authRoot.querySelector('#register-confirm-password');
        const errorBox = authRoot.querySelector('#register-error-box');
        const submitBtn = authRoot.querySelector('#btn-register-submit');

        bindToggleVisibility(
            passwordInput,
            authRoot.querySelector('[data-toggle-password="register-password"]')
        );
        bindToggleVisibility(
            confirmInput,
            authRoot.querySelector('[data-toggle-password="register-confirm-password"]')
        );

        const setError = (msg) => {
            if (!errorBox) return;
            if (msg) {
                errorBox.textContent = msg;
                errorBox.classList.remove('hidden');
            } else {
                errorBox.textContent = '';
                errorBox.classList.add('hidden');
            }
        };

        [emailInput, passwordInput, confirmInput].forEach((el) =>
            el?.addEventListener('input', () => setError(''))
        );

        form?.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (isSubmitting || destroyed) return;

            const fullName = sanitizeText(nameInput?.value || '', 120);
            const email = (emailInput?.value || '').trim().toLowerCase();
            const password = passwordInput?.value || '';
            const confirmPassword = confirmInput?.value || '';

            if (!EMAIL_REGEX.test(email)) {
                setError('Vui lòng nhập địa chỉ email hợp lệ.');
                triggerShake();
                return;
            }
            if (password.length < SECURITY_POLICY.MIN_PASSWORD_LENGTH) {
                setError(`Mật khẩu phải có ít nhất ${SECURITY_POLICY.MIN_PASSWORD_LENGTH} ký tự.`);
                triggerShake();
                return;
            }
            if (password !== confirmPassword) {
                setError('Mật khẩu xác nhận không khớp.');
                triggerShake();
                return;
            }

            isSubmitting = true;
            setError('');
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 ff-spin"></i><span>Đang tạo tài khoản...</span>`;
            refreshIcons(submitBtn);

            try {
                const { data, error } = await supabase.auth.signUp({
                    email,
                    password,
                    options: {
                        data: {
                            full_name: fullName,
                        },
                    },
                });

                if (error) {
                    throw new Error(mapSupabaseAuthError(error));
                }
                if (!data?.user) {
                    throw new Error('Không thể tạo tài khoản.');
                }

                if (!data.session) {
                    renderConfirmationPendingView(email);
                    return;
                }

                await hydrateAndComplete({
                    user: data.user,
                    session: data.session,
                    fullName,
                    isNewAccount: true,
                });

                showToast({
                    title: 'Chào mừng đến FinFlow',
                    message: 'Tài khoản đã được tạo và khởi tạo dữ liệu mặc định.',
                    type: 'success',
                });
            } catch (err) {
                setError(err?.message || 'Đăng ký thất bại. Vui lòng thử lại.');
                triggerShake();
            } finally {
                isSubmitting = false;
                if (!destroyed && submitBtn && document.contains(submitBtn)) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = `<i data-lucide="user-plus" class="w-4 h-4"></i><span>Tạo tài khoản</span>`;
                    refreshIcons(submitBtn);
                }
            }
        });
    };

    const renderCurrentView = () => {
        if (destroyed) return;
        lockAppShell({ authRoot, appRoot });

        if (!isSupabaseConfigured() || !supabase) {
            renderConfigMissingView();
            return;
        }

        if (currentView === 'register') {
            renderRegisterView();
        } else {
            renderLoginView();
        }
    };

    renderCurrentView();

    return {
        destroy: () => {
            destroyed = true;
            if (authRoot && 'innerHTML' in authRoot) {
                authRoot.innerHTML = '';
            }
        },
        setView: (view, notice = '') => {
            if (destroyed) return;
            currentView = view === 'register' || view === 'setup' ? 'register' : 'login';
            currentNotice = typeof notice === 'string' ? notice : '';
            renderCurrentView();
        },
        showLockNotice: (notice) => {
            if (destroyed) return;
            currentNotice = typeof notice === 'string' ? notice : '';
            currentView = 'login';
            renderCurrentView();
        },
        getCurrentView: () => currentView,
    };
}
