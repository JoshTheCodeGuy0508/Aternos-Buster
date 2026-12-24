const DEFAULT_STATE = {
    enabled: true,
    skipCountdown: true,
    bypassCount: 0,
    lastBypassedAt: null,
};

let storageQueue = Promise.resolve();

function updateBadge(enabled) {
    if (!browser.action?.setBadgeText) {
        return;
    }
    if (enabled) {
        browser.action.setBadgeText({ text: "" }).catch(() => {});
    } else {
        browser.action.setBadgeText({ text: "OFF" }).catch(() => {});
        browser.action.setBadgeBackgroundColor?.({ color: "#6e6e73" }).catch(() => {});
    }
}

function enqueueStorageUpdate(work) {
    const next = storageQueue.then(work, work);
    storageQueue = next.catch(() => {});
    return next;
}

async function ensureDefaults() {
    const current = await browser.storage.local.get(DEFAULT_STATE);
    const updates = {};
    if (typeof current.enabled !== "boolean") {
        updates.enabled = DEFAULT_STATE.enabled;
    }
    if (typeof current.skipCountdown !== "boolean") {
        updates.skipCountdown = DEFAULT_STATE.skipCountdown;
    }
    if (typeof current.bypassCount !== "number") {
        updates.bypassCount = DEFAULT_STATE.bypassCount;
    }
    if (current.lastBypassedAt !== null && typeof current.lastBypassedAt !== "number") {
        updates.lastBypassedAt = DEFAULT_STATE.lastBypassedAt;
    }
    if (Object.keys(updates).length > 0) {
        await browser.storage.local.set(updates);
    }
    updateBadge(current.enabled !== false);
}

browser.runtime.onInstalled.addListener(() => {
    enqueueStorageUpdate(ensureDefaults);
});

browser.runtime.onStartup?.addListener(() => {
    enqueueStorageUpdate(ensureDefaults);
});

browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.enabled) {
        updateBadge(changes.enabled.newValue !== false);
    }
});

browser.runtime.onMessage.addListener((request) => {
    if (!request || typeof request !== "object") {
        return undefined;
    }

    switch (request.type) {
        case "get-state":
            return browser.storage.local.get(DEFAULT_STATE);

        case "set-enabled":
            return enqueueStorageUpdate(async () => {
                const enabled = Boolean(request.enabled);
                await browser.storage.local.set({ enabled });
                updateBadge(enabled);
                return { enabled };
            });

        case "set-skip-countdown":
            return enqueueStorageUpdate(async () => {
                const skipCountdown = Boolean(request.skipCountdown);
                await browser.storage.local.set({ skipCountdown });
                return { skipCountdown };
            });

        case "adblock-bypassed":
            return enqueueStorageUpdate(async () => {
                const current = await browser.storage.local.get(DEFAULT_STATE);
                const nextCount = (Number(current.bypassCount) || 0) + 1;
                const timestamp =
                    typeof request.timestamp === "number" ? request.timestamp : Date.now();
                await browser.storage.local.set({
                    bypassCount: nextCount,
                    lastBypassedAt: timestamp,
                });
                return { bypassCount: nextCount, lastBypassedAt: timestamp };
            });

        case "reset-stats":
            return enqueueStorageUpdate(async () => {
                await browser.storage.local.set({
                    bypassCount: 0,
                    lastBypassedAt: null,
                });
                return { bypassCount: 0, lastBypassedAt: null };
            });

        default:
            return undefined;
    }
});
