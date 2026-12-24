(() => {
    "use strict";

    const MAIN_SOURCE = "aternos-buster-main";
    const BRIDGE_SOURCE = "aternos-buster-bridge";
    const DEFAULT_SETTINGS = {
        enabled: true,
        skipCountdown: true,
    };

    let cachedSettings = { ...DEFAULT_SETTINGS };

    function postState(settings) {
        window.postMessage(
            {
                source: BRIDGE_SOURCE,
                type: "set-state",
                enabled: settings.enabled !== false,
                skipCountdown: settings.skipCountdown !== false,
            },
            window.location.origin
        );
    }

    async function loadInitialState() {
        try {
            const result = await browser.storage.local.get(DEFAULT_SETTINGS);
            cachedSettings = {
                enabled: result.enabled !== false,
                skipCountdown: result.skipCountdown !== false,
            };
        } catch (err) {
            console.warn("[Aternos Buster Bridge] Failed to read storage:", err);
            cachedSettings = { ...DEFAULT_SETTINGS };
        }
        postState(cachedSettings);
    }

    window.addEventListener("message", (event) => {
        if (event.source !== window || event.origin !== window.location.origin) {
            return;
        }
        const data = event.data;
        if (!data || data.source !== MAIN_SOURCE) {
            return;
        }

        if (data.type === "request-state") {
            postState(cachedSettings);
        } else if (data.type === "bypassed") {
            browser.runtime
                .sendMessage({
                    type: "adblock-bypassed",
                    timestamp: typeof data.timestamp === "number" ? data.timestamp : Date.now(),
                })
                .catch((err) => {
                    console.warn("[Aternos Buster Bridge] Failed to report bypass:", err);
                });
        }
    });

    browser.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local") {
            return;
        }
        let changed = false;
        if (changes.enabled) {
            cachedSettings.enabled = changes.enabled.newValue !== false;
            changed = true;
        }
        if (changes.skipCountdown) {
            cachedSettings.skipCountdown = changes.skipCountdown.newValue !== false;
            changed = true;
        }
        if (changed) {
            postState(cachedSettings);
        }
    });

    loadInitialState();
})();
