//
//  ViewController.swift
//  Aternos Buster
//
//  Created by Joshua Varnum on 12/24/26.
//

import Cocoa
import SafariServices
import WebKit

let extensionBundleIdentifier = "com.joshuavarnum.Aternos-Buster.Extension"
private let aternosURL = URL(string: "https://aternos.org/servers/")

class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    private var didConfigureWindow = false
    private var appActiveObserver: NSObjectProtocol?

    override func viewDidLoad() {
        super.viewDidLoad()

        guard let webView else { return }

        webView.navigationDelegate = self
        webView.configuration.userContentController.add(self, name: "controller")

        if let mainURL = Bundle.main.url(forResource: "Main", withExtension: "html"),
           let resourceURL = Bundle.main.resourceURL {
            webView.loadFileURL(mainURL, allowingReadAccessTo: resourceURL)
        }

        // Automatically re-check extension state when the user returns from Safari Settings.
        appActiveObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.refreshExtensionState()
        }
    }

    override func viewDidAppear() {
        super.viewDidAppear()

        guard !didConfigureWindow, let window = view.window else { return }
        didConfigureWindow = true

        window.title = "Aternos Buster"
        window.setContentSize(NSSize(width: 460, height: 500))
        window.center()
    }

    deinit {
        if let appActiveObserver {
            NotificationCenter.default.removeObserver(appActiveObserver)
        }
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "controller")
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        refreshExtensionState()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let action = message.body as? String else { return }

        switch action {
        case "open-settings", "open-preferences":
            openSafariExtensionSettings()
        case "refresh-state":
            refreshExtensionState()
        case "open-aternos":
            openAternosInSafari()
        default:
            break
        }
    }

    private func refreshExtensionState() {
        Task { [weak self] in
            guard let self else { return }
            do {
                let state = try await SFSafariExtensionManager.stateOfSafariExtension(
                    withIdentifier: extensionBundleIdentifier
                )
                await MainActor.run {
                    self.pushStateToWebView(isEnabled: state.isEnabled, errorMessage: nil)
                }
            } catch {
                await MainActor.run {
                    self.pushStateToWebView(
                        isEnabled: nil,
                        errorMessage: "Couldn't read extension status. Make sure Safari is installed and try again."
                    )
                }
            }
        }
    }

    private func openSafariExtensionSettings() {
        SFSafariApplication.showPreferencesForExtension(
            withIdentifier: extensionBundleIdentifier
        ) { [weak self] error in
            guard let self, error != nil else { return }
            DispatchQueue.main.async {
                self.pushStateToWebView(
                    isEnabled: nil,
                    errorMessage: "Couldn't open Safari Settings automatically. Open Safari → Settings → Extensions."
                )
            }
        }
    }

    private func openAternosInSafari() {
        guard let url = aternosURL else { return }

        if let safariURL = NSWorkspace.shared.urlForApplication(
            withBundleIdentifier: "com.apple.Safari"
        ) {
            let configuration = NSWorkspace.OpenConfiguration()
            NSWorkspace.shared.open([url], withApplicationAt: safariURL, configuration: configuration)
        } else {
            NSWorkspace.shared.open(url)
        }
    }

    @MainActor
    private func pushStateToWebView(isEnabled: Bool?, errorMessage: String?) {
        let appVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let useSettingsTerminology: Bool
        if #available(macOS 13, *) {
            useSettingsTerminology = true
        } else {
            useSettingsTerminology = false
        }

        var payload: [String: Any] = [
            "version": appVersion,
            "useSettings": useSettingsTerminology,
            "isEnabled": isEnabled as Any,
        ]
        if let errorMessage {
            payload["errorMessage"] = errorMessage
        } else {
            payload["errorMessage"] = NSNull()
        }

        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else {
            return
        }

        webView?.evaluateJavaScript("window.updateAppState && window.updateAppState(\(json))")
    }

}
