import AppKit
import WebKit

/// The app's one window: the same screens as www.novascanapp.com in their computer layout.
@MainActor
final class MainWindow: NSObject {
    static let website = URL(string: "https://www.novascanapp.com/")!
    private static let night = NSColor(srgbRed: 11 / 255, green: 11 / 255, blue: 12 / 255, alpha: 1)

    let window: NSWindow
    let web: WKWebView
    private let bridge = Bridge()

    override init() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AppFiles(), forURLScheme: AppFiles.scheme)
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: Bridge.name)
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1360, height: 860), configuration: config)
        window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()

        bridge.web = web
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.underPageBackgroundColor = Self.night
        web.alphaValue = 0 // shown once the first screen is ready, so there's no white flash
        #if DEBUG
        if #available(macOS 13.3, *) { web.isInspectable = true }
        #endif

        window.title = "NovaScan"
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = Self.night
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.contentMinSize = NSSize(width: 960, height: 620) // below 900 the phone layout takes over
        window.collectionBehavior.insert(.fullScreenPrimary)
        let saved = UserDefaults.standard.double(forKey: "zoom")
        if saved > 0 { web.pageZoom = saved }
    }

    func show() {
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        web.load(URLRequest(url: AppFiles.home))
    }

    func open(route: String) {
        web.evaluateJavaScript("location.hash = '#\(route)'")
        window.makeKeyAndOrderFront(nil)
    }

    func zoom(by step: Double?) {
        web.pageZoom = step.map { min(2, max(0.7, web.pageZoom + $0)) } ?? 1
        UserDefaults.standard.set(web.pageZoom, forKey: "zoom")
    }

    /// Links to other sites, email and phone numbers open in the seller's own browser or mail app.
    /// Links to one of our own screens "in a new tab" open on the website.
    private func openOutside(_ url: URL) {
        if url.scheme == AppFiles.scheme {
            var parts = URLComponents(url: Self.website, resolvingAgainstBaseURL: false)!
            parts.percentEncodedFragment = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedFragment
            if let page = parts.url { NSWorkspace.shared.open(page) }
        } else if ["https", "http", "mailto", "tel", "sms"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
    }
}

// MARK: - Links and downloads

extension MainWindow: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView.alphaValue == 0 { webView.animator().alphaValue = 1 }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        // A link inside a page's frame (a video, a banner preview) stays in its frame. New tabs go to createWebViewWith.
        guard let frame = action.targetFrame, frame.isMainFrame else { return decisionHandler(.allow) }
        if url.scheme == AppFiles.scheme { return decisionHandler(.allow) }
        openOutside(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String, completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        let file = Self.freeName(name)
        download.progress.setUserInfoObject(file, forKey: .fileURLKey)
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let file = download.progress.userInfo[.fileURLKey] as? URL
        bridge.tell("novascan-saved", file?.lastPathComponent ?? "your file")
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let alert = NSAlert()
        alert.messageText = "That file didn't save"
        alert.informativeText = error.localizedDescription
        alert.beginSheetModal(for: window)
    }

    /// "orders.csv", then "orders 2.csv" when there already is one: a download never replaces an older file.
    private static func freeName(_ name: String) -> URL {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let first = folder.appendingPathComponent((name as NSString).lastPathComponent)
        let base = first.deletingPathExtension().lastPathComponent, ext = first.pathExtension
        var file = first, n = 2
        while FileManager.default.fileExists(atPath: file.path) {
            file = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        return file
    }
}

// MARK: - Things a browser does for a page: pop-up questions, choosing files, the camera

extension MainWindow: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        // Our own screens may ask. The Mac itself still asks the seller the first time.
        decisionHandler(origin.protocol == AppFiles.scheme ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable () -> Void) {
        question(message, cancel: false).beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
        question(message, cancel: true).beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (String?) -> Void) {
        let alert = question(prompt, cancel: true)
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    private func question(_ text: String, cancel: Bool) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = "NovaScan"
        alert.informativeText = text
        alert.addButton(withTitle: "OK")
        if cancel { alert.addButton(withTitle: "Cancel") }
        return alert
    }
}
