(() => {
    "use strict";

    // Prevent double initialization if the script is injected more than once.
    if (window.__aternosBusterLoaded) {
        return;
    }
    window.__aternosBusterLoaded = true;

    const LOG_PREFIX = "[Aternos Buster]";
    const MAIN_SOURCE = "aternos-buster-main";
    const BRIDGE_SOURCE = "aternos-buster-bridge";
    const CLICK_COOLDOWN_MS = 6000;
    const SCAN_DEBOUNCE_MS = 150;
    const FALLBACK_POLL_MS = 1500;
    const COUNTDOWN_FAST_FORWARD_MS = 10000;
    const MAX_FAST_FORWARD_TICKS = 6;

    let enabled = true;
    let skipCountdown = true;

    const CONTINUE_TEXT_PATTERN = /\bcontinue\s+with\s+(?:an?\s+)?ad\s*-?\s*block(?:er)?\s+anyway\b/i;
    const ADBLOCK_TEXT_PATTERN = /ad\s*-?\s*block|блокировщик/i;
    const SKIP_BUTTON_TEXT_PATTERN = /^(?:help|support|disable|turn off|whitelist|allow)$/i;

    const CLICKABLE_SELECTOR = [
        "button",
        "a",
        '[role="button"]',
        'input[type="button"]',
        'input[type="submit"]',
        ".btn",
        '[class*="btn"]',
    ].join(",");

    const CONTINUE_BUTTON_SELECTOR = '.btn-white, [class~="btn-white"]';
    const WALL_MARKER_SELECTOR = 'a[href*="support.aternos.org"], .btn-red, [class~="btn-red"]';
    const IGNORED_BODY_CHILDREN = new Set([
        "SCRIPT",
        "STYLE",
        "LINK",
        "NOSCRIPT",
        "TEMPLATE",
        "HEADER",
        "NAV",
        "FOOTER",
    ]);

    // Aternos's adblock wall ignores synthetic clicks by checking event.isTrusted.
    // Because this script runs at document_start in the MAIN world, we capture
    // click listeners before the page registers them and invoke them with a
    // MouseEvent proxy whose isTrusted property reports true.
    const clickListeners = new WeakMap();
    const lastClickTimes = new WeakMap();
    const nativeAddEventListener = EventTarget.prototype.addEventListener;
    const nativeRemoveEventListener = EventTarget.prototype.removeEventListener;
    const nativeDateNow = Date.now;
    const nativePerfNow =
        typeof performance !== "undefined" && typeof performance.now === "function"
            ? performance.now.bind(performance)
            : null;
    const nativeSetInterval = window.setInterval.bind(window);
    const nativeClearInterval = window.clearInterval.bind(window);
    const nativeSetTimeout = window.setTimeout.bind(window);
    const nativeClearTimeout = window.clearTimeout.bind(window);

    let clockOffsetMs = 0;
    let capturingCountdownTimers = false;
    let capturedIntervals = [];
    let capturedTimeouts = [];
    const activeIntervals = new Map();
    const activeTimeouts = new Map();

    // Only advance the clock inside a captured countdown callback, then restore
    // it immediately in finally so the rest of the page always sees real time.
    Date.now = function () {
        return nativeDateNow() + clockOffsetMs;
    };

    if (nativePerfNow) {
        performance.now = function () {
            return nativePerfNow() + clockOffsetMs;
        };
    }

    function runWithAdvancedClock(offsetMs, fn) {
        const previousOffset = clockOffsetMs;
        clockOffsetMs = Math.max(previousOffset, offsetMs);
        try {
            return fn();
        } finally {
            clockOffsetMs = previousOffset;
        }
    }

    window.setInterval = function (callback, delay, ...args) {
        const id = nativeSetInterval(callback, delay, ...args);
        const numericDelay = Number(delay) || 0;
        if (
            capturingCountdownTimers &&
            typeof callback === "function" &&
            numericDelay >= 50 &&
            numericDelay <= 1000
        ) {
            const entry = { id, callback, args, cleared: false };
            activeIntervals.set(id, entry);
            capturedIntervals.push(entry);
        }
        return id;
    };

    window.clearInterval = function (id) {
        const entry = activeIntervals.get(id);
        if (entry) {
            entry.cleared = true;
            activeIntervals.delete(id);
        }
        return nativeClearInterval(id);
    };

    window.setTimeout = function (callback, delay, ...args) {
        const id = nativeSetTimeout(callback, delay, ...args);
        const numericDelay = Number(delay) || 0;
        if (
            capturingCountdownTimers &&
            typeof callback === "function" &&
            numericDelay >= 1500 &&
            numericDelay <= 5000
        ) {
            const entry = { id, callback, args, cleared: false, ran: false };
            activeTimeouts.set(id, entry);
            capturedTimeouts.push(entry);
        }
        return id;
    };

    window.clearTimeout = function (id) {
        const entry = activeTimeouts.get(id);
        if (entry) {
            entry.cleared = true;
            activeTimeouts.delete(id);
        }
        return nativeClearTimeout(id);
    };

    function fastForwardInterval(entry, attempt = 0) {
        if (entry.cleared || attempt >= MAX_FAST_FORWARD_TICKS) {
            activeIntervals.delete(entry.id);
            return;
        }
        try {
            runWithAdvancedClock(COUNTDOWN_FAST_FORWARD_MS, () => {
                entry.callback(...entry.args);
            });
        } catch (err) {
            console.warn(LOG_PREFIX, "Countdown fast-forward failed; falling back:", err);
            activeIntervals.delete(entry.id);
            return;
        }
        if (!entry.cleared && attempt + 1 < MAX_FAST_FORWARD_TICKS) {
            nativeSetTimeout(() => fastForwardInterval(entry, attempt + 1), 0);
        } else {
            activeIntervals.delete(entry.id);
        }
    }

    function fastForwardTimeout(entry) {
        if (entry.cleared || entry.ran) {
            activeTimeouts.delete(entry.id);
            return;
        }
        entry.ran = true;
        nativeClearTimeout(entry.id);
        activeTimeouts.delete(entry.id);
        try {
            runWithAdvancedClock(COUNTDOWN_FAST_FORWARD_MS, () => {
                entry.callback(...entry.args);
            });
        } catch (err) {
            console.warn(LOG_PREFIX, "Timeout fast-forward failed:", err);
        }
    }

    function normalizeCapture(options) {
        if (typeof options === "boolean") {
            return options;
        }
        return Boolean(options && options.capture);
    }

    function isValidListener(listener) {
        return (
            typeof listener === "function" ||
            (typeof listener === "object" &&
                listener !== null &&
                typeof listener.handleEvent === "function")
        );
    }

    function removeCapturedListener(target, listener, capture) {
        const list = clickListeners.get(target);
        if (!list) {
            return;
        }
        const index = list.findIndex(
            (entry) => entry.listener === listener && entry.capture === capture
        );
        if (index !== -1) {
            list.splice(index, 1);
        }
    }

    EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (type === "click" && isValidListener(listener)) {
            const capture = normalizeCapture(options);
            const once = Boolean(typeof options === "object" && options && options.once);

            let list = clickListeners.get(this);
            if (!list) {
                list = [];
                clickListeners.set(this, list);
            }

            const alreadyExists = list.some(
                (entry) => entry.listener === listener && entry.capture === capture
            );
            if (!alreadyExists) {
                list.push({ listener, capture, once });

                if (typeof options === "object" && options && options.signal) {
                    const signal = options.signal;
                    if (signal.aborted) {
                        removeCapturedListener(this, listener, capture);
                    } else {
                        signal.addEventListener(
                            "abort",
                            () => removeCapturedListener(this, listener, capture),
                            { once: true }
                        );
                    }
                }
            }
        }

        return nativeAddEventListener.call(this, type, listener, options);
    };

    EventTarget.prototype.removeEventListener = function (type, listener, options) {
        if (type === "click" && isValidListener(listener)) {
            removeCapturedListener(this, listener, normalizeCapture(options));
        }
        return nativeRemoveEventListener.call(this, type, listener, options);
    };

    function getElementText(el) {
        const raw = el.value !== undefined && el.tagName === "INPUT" ? el.value : el.textContent;
        return (raw || "").replace(/\s+/g, " ").trim();
    }

    function isDisabled(el) {
        return Boolean(el.disabled) || el.getAttribute("aria-disabled") === "true";
    }

    function isVisible(el) {
        if (!(el instanceof Element)) {
            return false;
        }
        const style = window.getComputedStyle(el);
        if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            Number.parseFloat(style.opacity) <= 0
        ) {
            return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    function coversLargeViewportArea(el) {
        const rect = el.getBoundingClientRect();
        return rect.width >= window.innerWidth * 0.5 && rect.height >= window.innerHeight * 0.5;
    }

    function hasRedBackground(el) {
        const style = window.getComputedStyle(el);
        const match = style.backgroundColor.match(
            /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/
        );
        if (!match) {
            return false;
        }
        const r = Number(match[1]);
        const g = Number(match[2]);
        const b = Number(match[3]);
        const a = match[4] === undefined ? 1 : Number(match[4]);
        return a >= 0.8 && r >= 180 && r > g * 1.6 && r > b * 1.4;
    }

    function looksLikeRedOverlay(container) {
        if (hasRedBackground(container) && coversLargeViewportArea(container)) {
            return true;
        }
        if (document.body && hasRedBackground(document.body)) {
            return true;
        }
        for (const el of container.querySelectorAll("div, span, section")) {
            if (isVisible(el) && coversLargeViewportArea(el) && hasRedBackground(el)) {
                return true;
            }
        }
        return false;
    }

    function findByText() {
        const candidates = document.querySelectorAll(CLICKABLE_SELECTOR);
        const matches = [];

        for (const el of candidates) {
            if (!isVisible(el) || isDisabled(el)) {
                continue;
            }
            const text = getElementText(el);
            if (text.length === 0 || text.length > 100) {
                continue;
            }
            if (CONTINUE_TEXT_PATTERN.test(text)) {
                matches.push(el);
            }
        }

        // Prefer the innermost matching element when nested containers match.
        for (const el of matches) {
            const hasMatchingDescendant = matches.some(
                (other) => other !== el && el.contains(other)
            );
            if (!hasMatchingDescendant) {
                return { button: el, boundary: el.closest("body > *") };
            }
        }

        return null;
    }

    function findByOverlayStructure() {
        if (!document.body) {
            return null;
        }

        for (const child of document.body.children) {
            if (IGNORED_BODY_CHILDREN.has(child.tagName)) {
                continue;
            }
            if (
                child.classList.contains("body") ||
                child.classList.contains("header") ||
                child.classList.contains("navigation")
            ) {
                continue;
            }
            if (!isVisible(child)) {
                continue;
            }

            const hasWallMarker = Boolean(child.querySelector(WALL_MARKER_SELECTOR));
            if (!hasWallMarker) {
                continue;
            }

            const isAdblockWall =
                ADBLOCK_TEXT_PATTERN.test(child.textContent || "") ||
                looksLikeRedOverlay(child);
            if (!isAdblockWall) {
                continue;
            }

            for (const btn of child.querySelectorAll(CONTINUE_BUTTON_SELECTOR)) {
                if (!isVisible(btn) || isDisabled(btn)) {
                    continue;
                }
                if (btn.matches('a[href*="support.aternos.org"]')) {
                    continue;
                }
                const text = getElementText(btn);
                if (text.length > 80 || SKIP_BUTTON_TEXT_PATTERN.test(text)) {
                    continue;
                }
                return { button: btn, boundary: child };
            }
        }

        return null;
    }

    function createTrustedClickEvent(target, currentTarget, state) {
        const nativeEvent = new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0,
            detail: 1,
        });

        return new Proxy(nativeEvent, {
            get(obj, prop) {
                if (prop === "isTrusted") {
                    return true;
                }
                if (prop === "target" || prop === "srcElement") {
                    return target;
                }
                if (prop === "currentTarget") {
                    return currentTarget;
                }
                if (prop === "stopPropagation") {
                    return () => {
                        state.stopped = true;
                        obj.stopPropagation();
                    };
                }
                if (prop === "stopImmediatePropagation") {
                    return () => {
                        state.stopped = true;
                        state.immediateStopped = true;
                        obj.stopImmediatePropagation();
                    };
                }
                const value = obj[prop];
                return typeof value === "function" ? value.bind(obj) : value;
            },
        });
    }

    function invokeListenerEntry(entry, target, currentTarget, state) {
        const event = createTrustedClickEvent(target, currentTarget, state);
        if (typeof entry.listener === "function") {
            entry.listener.call(currentTarget, event);
        } else {
            entry.listener.handleEvent(event);
        }
    }

    function triggerTrustedClick(button, boundary) {
        const state = { stopped: false, immediateStopped: false };
        let invoked = false;

        // Walk from the button up to (and including) the overlay container only,
        // so unrelated global click listeners on document/window are not triggered.
        let current = button;
        while (current && current !== document && current !== document.documentElement) {
            const list = clickListeners.get(current);
            if (list && list.length > 0) {
                const snapshot = [...list];
                for (const entry of snapshot) {
                    if (entry.once) {
                        removeCapturedListener(current, entry.listener, entry.capture);
                    }
                    try {
                        invokeListenerEntry(entry, button, current, state);
                        invoked = true;
                    } catch (err) {
                        console.warn(LOG_PREFIX, "Click listener threw an error:", err);
                    }
                    if (state.immediateStopped) {
                        break;
                    }
                }
            }

            if (typeof current.onclick === "function" && !state.immediateStopped) {
                try {
                    const event = createTrustedClickEvent(button, current, state);
                    current.onclick.call(current, event);
                    invoked = true;
                } catch (err) {
                    console.warn(LOG_PREFIX, "onclick handler threw an error:", err);
                }
            }

            if (state.stopped || current === boundary) {
                break;
            }
            current = current.parentElement;
        }

        // Fall back to a native synthetic click if no listeners were captured.
        if (!invoked) {
            button.click();
        }
    }

    function postToBridge(type, payload = {}) {
        window.postMessage(
            {
                source: MAIN_SOURCE,
                type,
                ...payload,
            },
            window.location.origin
        );
    }

    function scanAndClick() {
        if (!enabled || !document.body) {
            return;
        }

        const found = findByText() || findByOverlayStructure();
        if (!found) {
            return;
        }

        const { button, boundary } = found;
        const now = Date.now();
        const lastAttempt = lastClickTimes.get(button) || 0;
        if (now - lastAttempt < CLICK_COOLDOWN_MS) {
            return;
        }

        lastClickTimes.set(button, now);
        console.info(LOG_PREFIX, "Adblock prompt detected; triggering continue button.");

        if (skipCountdown) {
            capturedIntervals = [];
            capturedTimeouts = [];
            capturingCountdownTimers = true;
            try {
                triggerTrustedClick(button, boundary);
            } finally {
                capturingCountdownTimers = false;
            }
            const intervalsToAdvance = capturedIntervals;
            const timeoutsToAdvance = capturedTimeouts;
            capturedIntervals = [];
            capturedTimeouts = [];

            // Run on a macrotask so Aternos has already stored the returned timer ID
            // and can cancel its own countdown cleanly when calling clearInterval(id).
            for (const entry of intervalsToAdvance) {
                nativeSetTimeout(() => fastForwardInterval(entry, 0), 0);
            }
            for (const entry of timeoutsToAdvance) {
                nativeSetTimeout(() => fastForwardTimeout(entry), 0);
            }
        } else {
            triggerTrustedClick(button, boundary);
        }

        postToBridge("bypassed", { timestamp: now });
    }

    function setupBridgeMessaging() {
        window.addEventListener("message", (event) => {
            if (event.source !== window || event.origin !== window.location.origin) {
                return;
            }
            const data = event.data;
            if (!data || data.source !== BRIDGE_SOURCE || data.type !== "set-state") {
                return;
            }
            const wasEnabled = enabled;
            if (typeof data.enabled === "boolean") {
                enabled = data.enabled;
            }
            if (typeof data.skipCountdown === "boolean") {
                skipCountdown = data.skipCountdown;
            }
            if (!wasEnabled && enabled) {
                scanAndClick();
            }
        });

        postToBridge("request-state");
    }

    let scanTimer = null;
    function scheduleScan() {
        if (scanTimer !== null) {
            return;
        }
        scanTimer = window.setTimeout(() => {
            scanTimer = null;
            scanAndClick();
        }, SCAN_DEBOUNCE_MS);
    }

    function startMonitoring() {
        setupBridgeMessaging();

        const root = document.documentElement || document;
        const observer = new MutationObserver(scheduleScan);
        observer.observe(root, { childList: true, subtree: true });

        window.setInterval(scanAndClick, FALLBACK_POLL_MS);

        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", scanAndClick, { once: true });
        } else {
            scanAndClick();
        }
        window.addEventListener("load", scanAndClick, { once: true });
    }

    startMonitoring();
})();
