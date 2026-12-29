import AppKit
import WebKit

/// Answers what the page asks for through src/lib/macApp.ts: printing and Bluetooth label printers.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "novascanMac"
    weak var web: WKWebView?
    private lazy var printer: LabelPrinter = {
        let p = LabelPrinter()
        p.onLost = { [weak self] in self?.tell("novascan-printer-off", "") }
        return p
    }()

    /// Sends the page an event it listens for.
    func tell(_ event: String, _ detail: String) {
        web?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent(event, { detail }))",
                                 arguments: ["event": event, "detail": detail], in: nil, in: .page, completionHandler: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        // Only our own screens may ask, never a page inside a frame.
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == AppFiles.scheme,
              let ask = message.body as? [String: Any], let what = ask["do"] as? String else { return reply(nil, "Not allowed.") }
        let done: (Error?) -> Void = { error in
            if let error { reply(nil, error.localizedDescription) } else { reply(true, nil) }
        }
        switch what {
        case "print":
            printPage(name: ask["name"] as? String ?? "NovaScan", width: ask["w"] as? Double ?? 0, height: ask["h"] as? Double ?? 0) { reply($0, nil) }
        case "printer-search": printer.search(done)
        case "printer-search-stop": printer.stopSearch(); reply(true, nil)
        case "printer-list": reply(printer.found.map { ["id": $0.id.uuidString, "name": $0.name] }, nil)
        case "printer-connect": printer.connect(id: UUID(uuidString: ask["id"] as? String ?? ""), done)
        case "printer-write": printer.write(Data(base64Encoded: ask["data"] as? String ?? "") ?? Data(), done)
        case "printer-disconnect": printer.disconnect(); reply(true, nil)
        default: reply(nil, "This version of the Mac app can't do that yet. Update NovaScan in the App Store.")
        }
    }

    // MARK: Print window

    private var printed: ((Bool) -> Void)?

    /// Opens the Mac's print window. For labels the paper is already set to the exact label size (inches), no margins.
    private func printPage(name: String, width: Double, height: Double, _ finished: @escaping (Bool) -> Void) {
        guard let web, let window = web.window, printed == nil else { return finished(false) }
        let op = Self.operation(for: web, name: name, width: width, height: height)
        printed = finished
        op.runModal(for: window, delegate: self, didRun: #selector(printDone(_:success:context:)), contextInfo: nil)
    }

    @objc private func printDone(_ op: NSPrintOperation, success: Bool, context: UnsafeMutableRawPointer?) {
        printed?(success)
        printed = nil
    }

    static func operation(for web: WKWebView, name: String, width: Double, height: Double) -> NSPrintOperation {
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        let label = width > 0 && height > 0
        if label { info.paperSize = NSSize(width: width * 72, height: height * 72) }
        let margin: CGFloat = label ? 0 : 36
        info.topMargin = margin; info.bottomMargin = margin; info.leftMargin = margin; info.rightMargin = margin
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false
        info.scalingFactor = 1
        let op = web.printOperation(with: info)
        op.jobTitle = name
        op.printPanel.options.insert([.showsPaperSize, .showsOrientation, .showsScaling])
        op.view?.frame = NSRect(origin: .zero, size: info.paperSize) // without a frame WebKit prints blank pages
        return op
    }
}
