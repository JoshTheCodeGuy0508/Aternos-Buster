const DEFAULT_STATE = {
    enabled: true,
    skipCountdown: true,
    bypassCount: 0,
    lastBypassedAt: null,
};

const ATERNOS_URL = "https://aternos.org/servers/";

const statusPill = document.getElementById("status-pill");
const statusLabel = document.getElementById("status-label");
const enabledToggle = document.getElementById("enabled-toggle");
const toggleDescription = document.getElementById("toggle-description");
const skipCountdownRow = document.getElementById("skip-countdown-row");
const skipCountdownToggle = document.getElementById("skip-countdown-toggle");
const skipCountdownDesc = document.getElementById("skip-countdown-desc");
const tabStatus = document.getElementById("tab-status");
const tabLabel = document.getElementById("tab-label");
const bypassCountEl = document.getElementById("bypass-count");
const lastBypassedEl = document.getElementById("last-bypassed");
const resetStatsBtn = document.getElementById("reset-stats");
const openAternosBtn = document.getElementById("open-aternos");

let currentState = { ...DEFAULT_STATE };

function formatRelativeTime(timestamp) {
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) {
        return "Never";
    }
    const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSeconds < 10) {
        return "Just now";
    }
    if (diffSeconds < 60) {
        return `${diffSeconds}s ago`;
    }
    const diffMinutes = Math.floor(diffSeconds / 60);
    if (diffMinutes < 60) {
        return `${diffMinutes}m ago`;
    }
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) {
        return `${diffHours}h ago`;
    }
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) {
        return "Yesterday";
    }
    if (diffDays < 30) {
        return `${diffDays}d ago`;
    }
    return new Date(timestamp).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
    });
}

function isAternosHost(urlString) {
    if (!urlString) {
        return false;
    }
    try {
        const hostname = new URL(urlString).hostname.toLowerCase();
        return hostname === "aternos.org" || hostname.endsWith(".aternos.org");
    } catch {
        return false;
    }
}

function renderState(state) {
    const enabled = state.enabled !== false;
    const skipCountdown = state.skipCountdown !== false;
    const count = Number(state.bypassCount) || 0;
    const lastBypassedAt = typeof state.lastBypassedAt === "number" ? state.lastBypassedAt : null;

    currentState = { enabled, skipCountdown, bypassCount: count, lastBypassedAt };

    enabledToggle.checked = enabled;
    statusPill.classList.toggle("is-on", enabled);
    statusPill.classList.toggle("is-off", !enabled);
    statusLabel.textContent = enabled ? "Active" : "Paused";
    toggleDescription.textContent = enabled
        ? "Automatically clicks past the adblock screen."
        : "Paused — warning screen will not be clicked.";

    skipCountdownToggle.checked = skipCountdown;
    skipCountdownToggle.disabled = !enabled;
    skipCountdownRow.classList.toggle("is-disabled", !enabled);
    if (!enabled) {
        skipCountdownDesc.textContent = "Enable Auto-continue to use this option.";
    } else {
        skipCountdownDesc.textContent = skipCountdown
            ? "Fast-forwards the wait timer after clicking."
            : "Waits out the normal 3-second countdown.";
    }

    bypassCountEl.textContent = count.toLocaleString();
    lastBypassedEl.textContent = formatRelativeTime(lastBypassedAt);
    resetStatsBtn.disabled = count === 0 && lastBypassedAt === null;

    updateTabStatus();
}

async function updateTabStatus() {
    try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const activeTab = tabs[0];
        const onAternos = isAternosHost(activeTab?.url);

        if (onAternos && currentState.enabled) {
            tabStatus.classList.add("is-active");
            tabLabel.textContent = "Monitoring this Aternos tab";
        } else if (onAternos) {
            tabStatus.classList.remove("is-active");
            tabLabel.textContent = "On aternos.org (paused)";
        } else if (currentState.enabled) {
            tabStatus.classList.remove("is-active");
            tabLabel.textContent = "Ready whenever you visit aternos.org";
        } else {
            tabStatus.classList.remove("is-active");
            tabLabel.textContent = "Protection is paused";
        }
    } catch {
        tabStatus.classList.remove("is-active");
        tabLabel.textContent = currentState.enabled
            ? "Ready whenever you visit aternos.org"
            : "Protection is paused";
    }
}

async function loadState() {
    try {
        const state = await browser.storage.local.get(DEFAULT_STATE);
        renderState(state);
    } catch (err) {
        console.warn("[Aternos Buster Popup] Failed to load state:", err);
        renderState(DEFAULT_STATE);
    }
}

enabledToggle.addEventListener("change", async () => {
    const enabled = enabledToggle.checked;
    renderState({ ...currentState, enabled });
    try {
        await browser.runtime.sendMessage({ type: "set-enabled", enabled });
    } catch {
        await browser.storage.local.set({ enabled });
    }
});

skipCountdownToggle.addEventListener("change", async () => {
    const skipCountdown = skipCountdownToggle.checked;
    renderState({ ...currentState, skipCountdown });
    try {
        await browser.runtime.sendMessage({ type: "set-skip-countdown", skipCountdown });
    } catch {
        await browser.storage.local.set({ skipCountdown });
    }
});

resetStatsBtn.addEventListener("click", async () => {
    renderState({ ...currentState, bypassCount: 0, lastBypassedAt: null });
    try {
        await browser.runtime.sendMessage({ type: "reset-stats" });
    } catch {
        await browser.storage.local.set({ bypassCount: 0, lastBypassedAt: null });
    }
});

openAternosBtn.addEventListener("click", async () => {
    try {
        await browser.tabs.create({ url: ATERNOS_URL });
        window.close();
    } catch (err) {
        console.warn("[Aternos Buster Popup] Failed to open Aternos:", err);
    }
});

browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
        return;
    }
    const next = { ...currentState };
    if (changes.enabled) {
        next.enabled = changes.enabled.newValue !== false;
    }
    if (changes.skipCountdown) {
        next.skipCountdown = changes.skipCountdown.newValue !== false;
    }
    if (changes.bypassCount) {
        next.bypassCount = Number(changes.bypassCount.newValue) || 0;
    }
    if (changes.lastBypassedAt) {
        next.lastBypassedAt =
            typeof changes.lastBypassedAt.newValue === "number"
                ? changes.lastBypassedAt.newValue
                : null;
    }
    renderState(next);
});

loadState();
