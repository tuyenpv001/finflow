/**
 * FinFlow — Reusable UI Primitives (Toast Notifications, Responsive Modal/Bottom Sheet, Confirm Dialog).
 * Zero dependencies on business rules; guards strictly against XSS via `escapeHtml`.
 */

const MAX_ACTIVE_TOASTS = 4;
const TOAST_EXIT_MS = 180;
const MODAL_EXIT_MS = 180;

const TOAST_VARIANTS = {
    success: {
        icon: 'check-circle-2',
        containerClass: 'bg-white border-emerald-200/90 text-slate-900',
        iconWrapClass: 'bg-emerald-50 text-emerald-700',
        accentClass: 'bg-emerald-500',
        defaultTitle: 'Thành công',
    },
    error: {
        icon: 'alert-circle',
        containerClass: 'bg-white border-rose-200/90 text-slate-900',
        iconWrapClass: 'bg-rose-50 text-rose-600',
        accentClass: 'bg-rose-500',
        defaultTitle: 'Đã xảy ra lỗi',
    },
    warning: {
        icon: 'alert-triangle',
        containerClass: 'bg-white border-amber-200/90 text-slate-900',
        iconWrapClass: 'bg-amber-50 text-amber-700',
        accentClass: 'bg-amber-500',
        defaultTitle: 'Lưu ý',
    },
    info: {
        icon: 'info',
        containerClass: 'bg-white border-sky-200/90 text-slate-900',
        iconWrapClass: 'bg-sky-50 text-sky-600',
        accentClass: 'bg-sky-500',
        defaultTitle: 'Thông báo',
    },
};

const MODAL_SIZE_CLASSES = {
    sm: 'sm:max-w-sm',
    md: 'sm:max-w-md',
    lg: 'sm:max-w-lg',
    xl: 'sm:max-w-2xl',
};

const CONFIRM_VARIANTS = {
    primary: {
        icon: 'help-circle',
        iconWrapClass: 'bg-emerald-50 text-emerald-700 border-emerald-100',
        confirmBtnClass:
            'bg-emerald-700 hover:bg-emerald-800 focus-visible:ring-emerald-500 text-white',
    },
    warning: {
        icon: 'alert-triangle',
        iconWrapClass: 'bg-amber-50 text-amber-700 border-amber-100',
        confirmBtnClass:
            'bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-500 text-white',
    },
    danger: {
        icon: 'shield-alert',
        iconWrapClass: 'bg-rose-50 text-rose-600 border-rose-100',
        confirmBtnClass:
            'bg-rose-600 hover:bg-rose-700 focus-visible:ring-rose-500 text-white',
    },
};

let toastSeq = 0;
let modalSeq = 0;
const activeToasts = new Map();
const modalStack = [];
let previousBodyOverflow = '';
let globalKeyListenerAttached = false;

/**
 * Escapes HTML special characters to prevent XSS when interpolating untrusted strings.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Hydrates `<i data-lucide="...">` elements safely when Lucide CDN is loaded.
 * @param {ParentNode} [root=document]
 */
export function refreshIcons(root = document) {
    const lucideApi = globalThis.lucide;
    if (!lucideApi || typeof lucideApi.createIcons !== 'function') return;

    try {
        if (root && root !== document && root instanceof Element) {
            lucideApi.createIcons({
                root,
                attrs: { 'stroke-width': 2 },
            });
        } else {
            lucideApi.createIcons({
                attrs: { 'stroke-width': 2 },
            });
        }
    } catch {
        try {
            lucideApi.createIcons();
        } catch {
            // Ignore icon hydration failure when DOM/CDN is unavailable.
        }
    }
}

/**
 * Ensures `#toast-root` exists in the document.
 * @returns {HTMLElement | null}
 */
function ensureToastRoot() {
    if (typeof document === 'undefined' || !document.body) return null;
    let root = document.getElementById('toast-root');
    if (!root) {
        root = document.createElement('div');
        root.id = 'toast-root';
        root.className =
            'fixed top-4 left-4 right-4 sm:left-auto sm:right-4 sm:w-96 z-[60] pointer-events-none flex flex-col gap-2.5';
        root.setAttribute('aria-live', 'polite');
        root.setAttribute('aria-atomic', 'true');
        document.body.appendChild(root);
    }
    return root;
}

/**
 * Ensures `#modal-root` exists in the document.
 * @returns {HTMLElement | null}
 */
function ensureModalRoot() {
    if (typeof document === 'undefined' || !document.body) return null;
    let root = document.getElementById('modal-root');
    if (!root) {
        root = document.createElement('div');
        root.id = 'modal-root';
        root.className = 'relative z-50';
        document.body.appendChild(root);
    }
    return root;
}

/**
 * Dismisses an active toast notification by ID.
 * @param {string} toastId
 */
export function dismissToast(toastId) {
    const entry = activeToasts.get(toastId);
    if (!entry || entry.closing) return;
    entry.closing = true;

    if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
    }

    entry.el.classList.remove('ff-toast-enter');
    entry.el.classList.add('ff-toast-exit');

    const finalize = () => {
        if (entry.el.parentNode) {
            entry.el.parentNode.removeChild(entry.el);
        }
        activeToasts.delete(toastId);
    };

    setTimeout(finalize, TOAST_EXIT_MS);
}

/**
 * Immediately clears all visible toast notifications.
 */
export function clearAllToasts() {
    for (const id of Array.from(activeToasts.keys())) {
        const entry = activeToasts.get(id);
        if (entry?.timerId !== null) {
            clearTimeout(entry.timerId);
        }
        if (entry?.el?.parentNode) {
            entry.el.parentNode.removeChild(entry.el);
        }
        activeToasts.delete(id);
    }
}

/**
 * Displays a floating toast notification supporting hover pause and auto-dismiss.
 * @param {string | { title?: string, message: string, type?: 'success' | 'error' | 'warning' | 'info', duration?: number, dismissible?: boolean }} optionsOrMessage
 * @param {'success' | 'error' | 'warning' | 'info'} [type='info']
 * @param {number} [duration=3500]
 * @returns {{ id: string, dismiss: () => void }}
 */
export function showToast(optionsOrMessage, type = 'info', duration = 3500) {
    const opts =
        typeof optionsOrMessage === 'string'
            ? { message: optionsOrMessage, type, duration }
            : { ...(optionsOrMessage || {}) };

    const variantKey = Object.prototype.hasOwnProperty.call(TOAST_VARIANTS, opts.type)
        ? opts.type
        : 'info';
    const variant = TOAST_VARIANTS[variantKey];
    const safeDuration =
        typeof opts.duration === 'number' && Number.isFinite(opts.duration)
            ? opts.duration
            : 3500;
    const dismissible = opts.dismissible !== false;
    const title = typeof opts.title === 'string' && opts.title.trim() ? opts.title.trim() : '';
    const message = typeof opts.message === 'string' ? opts.message : '';

    toastSeq += 1;
    const id = `ff-toast-${toastSeq}`;
    const root = ensureToastRoot();

    if (!root) {
        return { id, dismiss: () => {} };
    }

    while (activeToasts.size >= MAX_ACTIVE_TOASTS) {
        const oldestKey = activeToasts.keys().next().value;
        if (!oldestKey) break;
        const oldest = activeToasts.get(oldestKey);
        if (oldest?.timerId !== null) clearTimeout(oldest.timerId);
        if (oldest?.el?.parentNode) oldest.el.parentNode.removeChild(oldest.el);
        activeToasts.delete(oldestKey);
    }

    const toastEl = document.createElement('div');
    toastEl.id = id;
    toastEl.setAttribute('role', variantKey === 'error' ? 'alert' : 'status');
    toastEl.className = `pointer-events-auto relative overflow-hidden rounded-[6px] border shadow-lg backdrop-blur-sm ${variant.containerClass} ff-toast-enter`;

    toastEl.innerHTML = `
        <div class="absolute inset-y-0 left-0 w-1 ${variant.accentClass}"></div>
        <div class="flex ${title ? 'items-start' : 'items-center'} gap-3 py-2.5 pr-3 pl-4">
            <div class="w-8 h-8 rounded-[6px] flex items-center justify-center shrink-0 ${variant.iconWrapClass}">
                <i data-lucide="${variant.icon}" class="w-4 h-4"></i>
            </div>
            <div class="flex-1 min-w-0">
                ${
                    title
                        ? `<p class="text-[15px] font-bold leading-snug text-slate-900">${escapeHtml(title)}</p>`
                        : ''
                }
                <p class="${title ? 'mt-0.5 text-[13px] text-slate-600' : 'text-[15px] text-slate-800'} font-medium leading-snug">${escapeHtml(message)}</p>
            </div>
            ${
                dismissible
                    ? `<button type="button" data-toast-close class="w-11 h-11 min-w-[44px] min-h-[44px] -mr-2 -my-1 shrink-0 rounded-[6px] inline-flex items-center justify-center text-slate-500 hover:text-slate-700 hover:bg-slate-100 active:scale-95 transition" aria-label="Đóng thông báo">
                           <i data-lucide="x" class="w-4 h-4"></i>
                       </button>`
                    : ''
            }
        </div>
    `;

    const entry = {
        id,
        el: toastEl,
        timerId: null,
        closing: false,
        remainingMs: safeDuration,
        startedAt: Date.now(),
    };

    const scheduleDismiss = (ms) => {
        if (ms <= 0 || entry.closing) return;
        if (entry.timerId !== null) clearTimeout(entry.timerId);
        entry.startedAt = Date.now();
        entry.timerId = setTimeout(() => dismissToast(id), ms);
    };

    if (safeDuration > 0) {
        toastEl.addEventListener('mouseenter', () => {
            if (entry.timerId !== null) {
                clearTimeout(entry.timerId);
                entry.timerId = null;
                entry.remainingMs = Math.max(400, entry.remainingMs - (Date.now() - entry.startedAt));
            }
        });
        toastEl.addEventListener('mouseleave', () => {
            scheduleDismiss(entry.remainingMs);
        });
        toastEl.addEventListener('focusin', () => {
            if (entry.timerId !== null) {
                clearTimeout(entry.timerId);
                entry.timerId = null;
                entry.remainingMs = Math.max(400, entry.remainingMs - (Date.now() - entry.startedAt));
            }
        });
        toastEl.addEventListener('focusout', () => {
            scheduleDismiss(entry.remainingMs);
        });
    }

    const closeBtn = toastEl.querySelector('[data-toast-close]');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => dismissToast(id));
    }

    activeToasts.set(id, entry);
    root.appendChild(toastEl);
    refreshIcons(toastEl);

    if (safeDuration > 0) {
        scheduleDismiss(safeDuration);
    }

    return {
        id,
        dismiss: () => dismissToast(id),
    };
}

/**
 * Returns focusable elements inside a container for keyboard focus trapping.
 * @param {HTMLElement} container
 * @returns {Array<HTMLElement>}
 */
function getFocusableElements(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    const selector = [
        'a[href]',
        'button:not([disabled])',
        'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])',
        'textarea:not([disabled])',
        '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    return Array.from(container.querySelectorAll(selector)).filter(
        (el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true'
    );
}

/**
 * Syncs `document.body` scroll lock with active modal stack size.
 */
function syncBodyScrollLock() {
    if (typeof document === 'undefined' || !document.body) return;
    if (modalStack.length > 0) {
        if (document.body.dataset.ffScrollLocked !== 'true') {
            previousBodyOverflow = document.body.style.overflow || '';
            document.body.style.overflow = 'hidden';
            document.body.dataset.ffScrollLocked = 'true';
        }
    } else if (document.body.dataset.ffScrollLocked === 'true') {
        document.body.style.overflow = previousBodyOverflow;
        delete document.body.dataset.ffScrollLocked;
    }
}

/**
 * Handles Escape closing and Tab focus trapping for the topmost modal.
 * @param {KeyboardEvent} event
 */
function handleGlobalModalKeyDown(event) {
    if (modalStack.length === 0) return;
    const topEntry = modalStack[modalStack.length - 1];
    if (!topEntry || topEntry.closing) return;

    if (event.key === 'Escape' && topEntry.closeOnEsc) {
        event.preventDefault();
        closeModal(topEntry.id, 'escape');
        return;
    }

    if (event.key === 'Tab') {
        const focusables = getFocusableElements(topEntry.panelEl);
        if (focusables.length === 0) {
            event.preventDefault();
            topEntry.panelEl.focus();
            return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && (document.activeElement === first || !topEntry.panelEl.contains(document.activeElement))) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }
}

function ensureGlobalModalKeyListener() {
    if (globalKeyListenerAttached || typeof document === 'undefined') return;
    document.addEventListener('keydown', handleGlobalModalKeyDown);
    globalKeyListenerAttached = true;
}

/**
 * Renders content (string, DOM Node, or renderer callback) into a target element.
 * @param {HTMLElement} targetEl
 * @param {string | Node | ((el: HTMLElement, ctx?: object) => void) | null | undefined} content
 * @param {object} [ctx]
 */
function mountSlotContent(targetEl, content, ctx) {
    targetEl.innerHTML = '';
    if (typeof content === 'function') {
        content(targetEl, ctx);
    } else if (typeof Node !== 'undefined' && content instanceof Node) {
        targetEl.appendChild(content);
    } else if (typeof content === 'string') {
        targetEl.innerHTML = content;
    }
    refreshIcons(targetEl);
}

/**
 * Closes a specific modal by ID (or the topmost modal when `modalId` is omitted).
 * @param {string} [modalId]
 * @param {string} [reason='programmatic']
 */
export function closeModal(modalId, reason = 'programmatic') {
    const index = modalId
        ? modalStack.findIndex((item) => item.id === modalId)
        : modalStack.length - 1;
    if (index === -1) return;

    const entry = modalStack[index];
    if (entry.closing) return;
    entry.closing = true;

    entry.backdropEl.classList.remove('ff-backdrop-enter');
    entry.backdropEl.classList.add('ff-backdrop-exit');
    entry.panelEl.classList.remove('ff-modal-enter');
    entry.panelEl.classList.add('ff-modal-exit');

    modalStack.splice(index, 1);
    syncBodyScrollLock();

    const finishRemoval = () => {
        if (entry.overlayEl.parentNode) {
            entry.overlayEl.parentNode.removeChild(entry.overlayEl);
        }
        if (
            entry.previousFocus &&
            typeof entry.previousFocus.focus === 'function' &&
            document.contains(entry.previousFocus)
        ) {
            try {
                entry.previousFocus.focus({ preventScroll: true });
            } catch {
                // Ignore focus restoration error on unmounted/disabled elements.
            }
        }
        if (typeof entry.onClose === 'function') {
            entry.onClose(reason);
        }
    };

    setTimeout(finishRemoval, MODAL_EXIT_MS);
}

/**
 * Closes every open modal in the stack immediately.
 */
export function closeAllModals() {
    while (modalStack.length > 0) {
        const entry = modalStack.pop();
        if (entry?.overlayEl?.parentNode) {
            entry.overlayEl.parentNode.removeChild(entry.overlayEl);
        }
        if (typeof entry?.onClose === 'function') {
            entry.onClose('close_all');
        }
    }
    syncBodyScrollLock();
}

/**
 * Opens a responsive Modal (Bottom Sheet on mobile viewports, Centered Dialog on `sm:`+).
 * @param {{
 *   title?: string,
 *   subtitle?: string,
 *   size?: 'sm' | 'md' | 'lg' | 'xl',
 *   content?: string | Node | ((bodyEl: HTMLElement, ctx: object) => void),
 *   footer?: string | Node | ((footerEl: HTMLElement, ctx: object) => void),
 *   closeOnBackdrop?: boolean,
 *   closeOnEsc?: boolean,
 *   showCloseButton?: boolean,
 *   bodyClass?: string,
 *   onOpen?: (ctx: object) => void,
 *   onClose?: (reason: string) => void
 * }} [options={}]
 * @returns {{ id: string, overlayEl: HTMLElement, panelEl: HTMLElement, bodyEl: HTMLElement, footerEl: HTMLElement, close: (reason?: string) => void, setTitle: (title: string, subtitle?: string) => void, setFooter: (footer: any) => void }}
 */
export function openModal(options = {}) {
    const {
        title = '',
        subtitle = '',
        size = 'md',
        content = '',
        footer = null,
        closeOnBackdrop = true,
        closeOnEsc = true,
        showCloseButton = true,
        bodyClass = 'px-4 py-4',
        onOpen = null,
        onClose = null,
    } = options;

    modalSeq += 1;
    const id = `ff-modal-${modalSeq}`;
    const titleId = `${id}-title`;
    const sizeClass = MODAL_SIZE_CLASSES[size] || MODAL_SIZE_CLASSES.md;
    const root = ensureModalRoot();

    const overlayEl = document.createElement('div');
    overlayEl.id = id;
    overlayEl.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4';
    overlayEl.setAttribute('role', 'dialog');
    overlayEl.setAttribute('aria-modal', 'true');
    if (title) {
        overlayEl.setAttribute('aria-labelledby', titleId);
    }

    const backdropEl = document.createElement('div');
    backdropEl.className =
        'fixed inset-0 bg-slate-900/55 backdrop-blur-[2px] ff-backdrop-enter';

    const panelEl = document.createElement('div');
    panelEl.tabIndex = -1;
    panelEl.className = `relative z-10 w-full ${sizeClass} bg-white rounded-t-[6px] sm:rounded-[6px] shadow-2xl border border-slate-200/80 flex flex-col max-h-[90dvh] sm:max-h-[85vh] overflow-hidden outline-none ff-modal-enter`;

    // Mobile Bottom Sheet drag-handle indicator
    const handleBar = document.createElement('div');
    handleBar.className = 'sm:hidden flex justify-center pt-2.5 pb-1 shrink-0';
    handleBar.innerHTML = '<span class="w-10 h-1 rounded-full bg-slate-300"></span>';
    panelEl.appendChild(handleBar);

    const headerEl = document.createElement('div');
    headerEl.className = 'flex items-start justify-between gap-3 px-4 pt-3 sm:pt-4 pb-3 border-b border-slate-100 shrink-0';
    headerEl.innerHTML = `
        <div class="min-w-0 flex-1">
            <h2 id="${titleId}" class="text-lg font-bold text-slate-900 leading-snug truncate"></h2>
            <p data-modal-subtitle class="text-[13px] text-slate-500 mt-0.5 hidden"></p>
        </div>
        ${
            showCloseButton
                ? `<button type="button" data-modal-close class="w-11 h-11 min-w-[44px] min-h-[44px] -mr-2 rounded-[6px] inline-flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 active:scale-95 transition shrink-0" aria-label="Đóng hộp thoại">
                       <i data-lucide="x" class="w-5 h-5"></i>
                   </button>`
                : ''
        }
    `;

    const titleEl = headerEl.querySelector(`#${titleId}`);
    const subtitleEl = headerEl.querySelector('[data-modal-subtitle]');

    const applyHeader = (nextTitle, nextSubtitle = '') => {
        titleEl.textContent = typeof nextTitle === 'string' ? nextTitle : '';
        if (typeof nextSubtitle === 'string' && nextSubtitle.trim().length > 0) {
            subtitleEl.textContent = nextSubtitle.trim();
            subtitleEl.classList.remove('hidden');
        } else {
            subtitleEl.textContent = '';
            subtitleEl.classList.add('hidden');
        }
        const hasHeaderText = Boolean(titleEl.textContent || subtitleEl.textContent || showCloseButton);
        headerEl.classList.toggle('hidden', !hasHeaderText);
    };
    applyHeader(title, subtitle);

    const bodyEl = document.createElement('div');
    bodyEl.className = `flex-1 overflow-y-auto overscroll-contain ${bodyClass}`;

    const footerEl = document.createElement('div');
    footerEl.className = 'px-4 py-3.5 border-t border-slate-100 bg-slate-50/70 pb-safe shrink-0 hidden';

    panelEl.appendChild(headerEl);
    panelEl.appendChild(bodyEl);
    panelEl.appendChild(footerEl);
    overlayEl.appendChild(backdropEl);
    overlayEl.appendChild(panelEl);

    const ctx = {
        id,
        overlayEl,
        panelEl,
        bodyEl,
        footerEl,
        close: (reason = 'programmatic') => closeModal(id, reason),
        setTitle: (nextTitle, nextSubtitle = '') => applyHeader(nextTitle, nextSubtitle),
        setFooter: (nextFooter) => {
            if (nextFooter === null || nextFooter === undefined || nextFooter === '') {
                footerEl.innerHTML = '';
                footerEl.classList.add('hidden');
            } else {
                footerEl.classList.remove('hidden');
                mountSlotContent(footerEl, nextFooter, ctx);
            }
        },
    };

    if (closeOnBackdrop) {
        backdropEl.addEventListener('click', () => closeModal(id, 'backdrop'));
    }

    const closeBtn = headerEl.querySelector('[data-modal-close]');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => closeModal(id, 'close_button'));
    }

    const previousFocus =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

    modalStack.push({
        id,
        overlayEl,
        backdropEl,
        panelEl,
        closeOnEsc,
        previousFocus,
        onClose,
        closing: false,
    });

    ensureGlobalModalKeyListener();
    syncBodyScrollLock();

    if (root) {
        root.appendChild(overlayEl);
    }

    mountSlotContent(bodyEl, content, ctx);
    ctx.setFooter(footer);
    refreshIcons(overlayEl);

    // Move initial focus inside dialog cleanly after mount
    const focusables = getFocusableElements(panelEl);
    const initialTarget = focusables.find((el) => el.hasAttribute('autofocus')) || focusables[0] || panelEl;
    if (typeof initialTarget?.focus === 'function') {
        try {
            initialTarget.focus({ preventScroll: true });
        } catch {
            // Ignore focus error in non-browser environments.
        }
    }

    if (typeof onOpen === 'function') {
        onOpen(ctx);
    }

    return ctx;
}

/**
 * Displays a confirmation dialog returning a Promise that resolves to `true` (confirmed) or `false` (cancelled).
 * Supports an optional `requirePhrase` guard for destructive operations.
 * @param {{
 *   title?: string,
 *   message?: string,
 *   confirmText?: string,
 *   cancelText?: string,
 *   variant?: 'primary' | 'warning' | 'danger',
 *   icon?: string,
 *   requirePhrase?: string
 * }} [options={}]
 * @returns {Promise<boolean>}
 */
export function showConfirm(options = {}) {
    const {
        title = 'Xác nhận thao tác',
        message = 'Bạn có chắc chắn muốn tiếp tục không?',
        confirmText = 'Xác nhận',
        cancelText = 'Hủy',
        variant = 'primary',
        icon = null,
        requirePhrase = '',
    } = options;

    const theme = CONFIRM_VARIANTS[variant] || CONFIRM_VARIANTS.primary;
    const iconName = icon || theme.icon;
    const normalizedPhrase =
        typeof requirePhrase === 'string' && requirePhrase.trim().length > 0
            ? requirePhrase.trim()
            : '';

    return new Promise((resolve) => {
        let settled = false;
        const settle = (result) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };

        let modalCtx = null;
        modalCtx = openModal({
            title,
            size: 'sm',
            showCloseButton: true,
            onClose: () => settle(false),
            content: (bodyEl) => {
                bodyEl.innerHTML = `
                    <div class="flex flex-col items-center text-center sm:flex-row sm:items-start sm:text-left gap-3.5">
                        <div class="w-11 h-11 rounded-[6px] border flex items-center justify-center shrink-0 ${theme.iconWrapClass}">
                            <i data-lucide="${escapeHtml(iconName)}" class="w-5 h-5"></i>
                        </div>
                        <div class="flex-1 min-w-0">
                            <p class="text-[15px] leading-relaxed text-slate-600">${escapeHtml(message)}</p>
                            ${
                                normalizedPhrase
                                    ? `<div class="mt-3 text-left">
                                           <label class="block text-[15px] font-semibold text-slate-700 mb-1.5">
                                               Nhập <span class="px-1.5 py-0.5 rounded-[6px] bg-rose-50 text-rose-700 font-mono">${escapeHtml(normalizedPhrase)}</span> để xác nhận:
                                           </label>
                                           <input
                                               type="text"
                                               data-confirm-phrase-input
                                               autocomplete="off"
                                               placeholder="${escapeHtml(normalizedPhrase)}"
                                               class="w-full min-h-[44px] h-11 px-3 py-2 text-base rounded-[6px] border border-slate-300 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                                           >
                                       </div>`
                                    : ''
                            }
                        </div>
                    </div>
                `;
            },
            footer: (footerEl) => {
                footerEl.innerHTML = `
                    <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                        <button
                            type="button"
                            data-confirm-cancel
                            class="w-full sm:w-auto min-h-[44px] h-11 px-4 py-2.5 rounded-[6px] border border-slate-200 bg-white hover:bg-slate-100 active:scale-95 text-[15px] font-semibold text-slate-700 transition"
                        >${escapeHtml(cancelText)}</button>
                        <button
                            type="button"
                            data-confirm-accept
                            class="w-full sm:w-auto min-h-[44px] h-11 px-4 py-2.5 rounded-[6px] text-[15px] font-semibold shadow-sm active:scale-95 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${theme.confirmBtnClass}"
                        >${escapeHtml(confirmText)}</button>
                    </div>
                `;

                const cancelBtn = footerEl.querySelector('[data-confirm-cancel]');
                const acceptBtn = footerEl.querySelector('[data-confirm-accept]');
                const phraseInput = modalCtx?.bodyEl?.querySelector('[data-confirm-phrase-input]');

                if (normalizedPhrase && acceptBtn) {
                    acceptBtn.disabled = true;
                    if (phraseInput) {
                        phraseInput.addEventListener('input', () => {
                            const matches =
                                phraseInput.value.trim().toUpperCase() === normalizedPhrase.toUpperCase();
                            acceptBtn.disabled = !matches;
                        });
                        phraseInput.addEventListener('keydown', (event) => {
                            if (event.key === 'Enter' && !acceptBtn.disabled) {
                                event.preventDefault();
                                settle(true);
                                modalCtx.close('confirmed');
                            }
                        });
                    }
                }

                if (cancelBtn) {
                    cancelBtn.addEventListener('click', () => {
                        settle(false);
                        modalCtx.close('cancelled');
                    });
                }

                if (acceptBtn) {
                    acceptBtn.addEventListener('click', () => {
                        if (acceptBtn.disabled) return;
                        settle(true);
                        modalCtx.close('confirmed');
                    });
                }
            },
        });
    });
}

