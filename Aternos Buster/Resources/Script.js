const versionBadge = document.getElementById("version-badge");
const statusBanner = document.getElementById("status-banner");
const statusTitle = document.getElementById("status-title");
const statusDetail = document.getElementById("status-detail");
const stepEnable = document.getElementById("step-enable");
const stepEnableBadge = stepEnable.querySelector(".step-badge");
const stepEnableDetail = document.getElementById("step-enable-detail");
const openSettingsBtn = document.getElementById("open-settings-btn");
const openAternosBtn = document.getElementById("open-aternos-btn");
const refreshBtn = document.getElementById("refresh-btn");

function postAction(action) {
    if (window.webkit?.messageHandlers?.controller) {
        window.webkit.messageHandlers.controller.postMessage(action);
    }
}

window.updateAppState = function updateAppState(state) {
    if (!state || typeof state !== "object") {
        return;
    }

    const useSettings = Boolean(state.useSettings);
    const settingsLabel = useSettings ? "Safari Settings" : "Safari Preferences";

    if (typeof state.version === "string" && state.version.length > 0) {
        versionBadge.textContent = `v${state.version}`;
    }

    statusBanner.classList.remove("is-on", "is-off", "is-error", "is-unknown");

    if (typeof state.errorMessage === "string" && state.errorMessage.length > 0) {
        statusBanner.classList.add("is-error");
        statusTitle.textContent = "Status unavailable";
        statusDetail.textContent = state.errorMessage;
        stepEnable.classList.remove("is-done");
        stepEnableBadge.textContent = "1";
        openSettingsBtn.textContent = `Open ${settingsLabel}…`;
        return;
    }

    if (state.isEnabled === true) {
        statusBanner.classList.add("is-on");
        statusTitle.textContent = "Extension is enabled in Safari";
        statusDetail.textContent = "Make sure aternos.org is set to Always Allow in Safari.";
        stepEnable.classList.add("is-done");
        stepEnableBadge.textContent = "✓";
        stepEnableDetail.textContent = `Enabled in ${settingsLabel} → Extensions.`;
        openSettingsBtn.textContent = `Manage in ${settingsLabel}…`;
    } else if (state.isEnabled === false) {
        statusBanner.classList.add("is-off");
        statusTitle.textContent = "Extension is not enabled yet";
        statusDetail.textContent = `Turn on Aternos Buster Extension in ${settingsLabel} to start.`;
        stepEnable.classList.remove("is-done");
        stepEnableBadge.textContent = "1";
        stepEnableDetail.textContent = `Open ${settingsLabel} → Extensions and check Aternos Buster Extension.`;
        openSettingsBtn.textContent = `Open ${settingsLabel}…`;
    } else {
        statusBanner.classList.add("is-unknown");
        statusTitle.textContent = "Checking Safari Extension…";
        statusDetail.textContent = "One moment while we check whether the extension is enabled.";
        stepEnable.classList.remove("is-done");
        stepEnableBadge.textContent = "1";
        openSettingsBtn.textContent = `Open ${settingsLabel}…`;
    }
};

openSettingsBtn.addEventListener("click", () => {
    postAction("open-settings");
});

openAternosBtn.addEventListener("click", () => {
    postAction("open-aternos");
});

refreshBtn.addEventListener("click", () => {
    const original = refreshBtn.textContent;
    refreshBtn.textContent = "Checking…";
    postAction("refresh-state");
    window.setTimeout(() => {
        refreshBtn.textContent = original;
    }, 600);
});
