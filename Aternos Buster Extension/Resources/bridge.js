(() => {
    "use strict";

    const MAIN_SOURCE = "aternos-buster-main";
    const BRIDGE_SOURCE = "aternos-buster-bridge";
    const DEFAULT_ENABLED = true;

    let cachedEnabled = DEFAULT_ENABLED;

    function postEnabledState(enabled) {
        window.postMessage(
            {
                source: BRIDGE_SOURCE,
                type: "set-enabled",
                enabled: Boolean(enabled),
            },
            window.location.origin
        );
    }

    async function loadInitialState() {
        try {
            const result = await browser.storage.local.get({ enabled: DEFAULT_ENABLED });
            cachedEnabled = result.enabled !== false;
        } catch (err) {
            console.warn("[Aternos Buster Bridge] Failed to read storage:", err);
            cachedEnabled = DEFAULT_ENABLED;
        }
        postEnabledState(cachedEnabled);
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
            postEnabledState(cachedEnabled);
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
        if (areaName !== "local" || !changes.enabled) {
            return;
        }
        cachedEnabled = changes.enabled.newValue !== false;
        postEnabledState(cachedEnabled);
    });

    loadInitialState();
})();
