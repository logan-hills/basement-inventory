#if DEBUG
import AppKit
import WebKit

/// Runs on GitHub's Mac (.github/workflows/mac.yml), never in the store build: opens the app with `-selftest`, checks that
/// what the screens need is there, and prints pictures of a few screens and a test label into the log.
@MainActor
enum SelfTest {
    static func runIfAsked(_ main: MainWindow) {
        guard CommandLine.arguments.contains("-selftest") else { return }
        Task { @MainActor in
            do {
                main.window.setContentSize(NSSize(width: 1360, height: 860))
                try await pause(6)
                let failed = try await checks(main.web)
                try await picture(main.web, "sign-in")
                main.open(route: "/plans")
                try await pause(3)
                try await picture(main.web, "plans")
                try await testLabel(main)
                print(failed ? "SELFTEST FAILED" : "SELFTEST OK")
                exit(failed ? 1 : 0)
            } catch {
                print("SELFTEST FAILED \(error)")
                exit(1)
            }
        }
    }

    private static func pause(_ seconds: Double) async throws { try await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

    private static func checks(_ web: WKWebView) async throws -> Bool {
        let js = """
        const out = {}
        out.screenShown = !!document.querySelector('#root')?.children.length
        out.secure = window.isSecureContext
        out.camera = !!navigator.mediaDevices?.getUserMedia
        out.webrtc = typeof RTCPeerConnection === 'function'
        out.copy = !!navigator.clipboard?.writeText
        out.computerLayout = matchMedia('(min-width: 900px)').matches
        out.countsAsComputer = !/iPhone|iPad|Mobile/.test(navigator.userAgent) && navigator.maxTouchPoints === 0
        out.bridge = Array.isArray(await webkit.messageHandlers.novascanMac.postMessage({ do: 'printer-list' }))
        localStorage.setItem('selftest', 'yes'); out.remembers = localStorage.getItem('selftest') === 'yes'; localStorage.removeItem('selftest')
        const key = [...document.scripts].map(s => s.src).find(s => s.includes('index-'))
        const code = await fetch(key).then(r => r.text())
        const api = code.match(/https:\\/\\/[a-z]+\\.supabase\\.co/)?.[0], pub = code.match(/sb_publishable_[\\w-]+/)?.[0]
        out.reachesServer = (await fetch(api + '/auth/v1/settings', { headers: { apikey: pub } })).ok
        const saved = new Promise(ok => { addEventListener('novascan-saved', e => ok(e.detail)); setTimeout(() => ok(''), 8000) })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob(['a,b'], { type: 'text/csv' })); a.download = 'selftest.csv'
        document.body.appendChild(a); a.click(); a.remove()
        out.downloads = (await saved).startsWith('selftest')
        return out
        """
        let result = try await web.callAsyncJavaScript(js, contentWorld: .page) as? [String: Any] ?? [:]
        var failed = result.isEmpty
        for (name, value) in result.sorted(by: { $0.key < $1.key }) {
            let ok = (value as? Bool) == true
            if !ok { failed = true }
            print("CHECK \(ok ? "ok  " : "FAIL") \(name)")
        }
        return failed
    }

    private static func picture(_ web: WKWebView, _ name: String) async throws {
        let image = try await web.takeSnapshot(configuration: nil)
        guard let tiff = image.tiffRepresentation, let bits = NSBitmapImageRep(data: tiff),
              let jpg = bits.representation(using: .jpeg, properties: [.compressionFactor: 0.6]) else { return }
        log(jpg, name + ".jpg")
    }

    /// Prints two 2 x 1 in labels into a PDF, laid out like the app's own labels and through the same code as the real
    /// print window. It should come out as two pages, each with all four corners showing.
    private static func testLabel(_ main: MainWindow) async throws {
        _ = try await main.web.callAsyncJavaScript("""
        const corner = at => `<i style="position:absolute;width:.12in;height:.12in;background:#000;${at}"></i>`
        const label = n => `<div class="sheet" style="position:relative;width:2in;height:1in;background:#fff;color:#000">
          ${corner('left:.05in;top:.05in')}${corner('right:.05in;top:.05in')}${corner('left:.05in;bottom:.05in')}${corner('right:.05in;bottom:.05in')}
          <b style="position:absolute;left:.4in;top:.3in;font:700 .3in Arial">#482${n}</b></div>`
        document.body.innerHTML = `<div class="print-area">${label(1)}${label(2)}</div>`
        """, contentWorld: .page)
        try await pause(1)
        let op = Bridge.operation(for: main.web, name: "Test label", width: 2, height: 1)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("label.pdf")
        op.printInfo.jobDisposition = .save
        op.printInfo.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = file
        op.showsPrintPanel = false
        op.showsProgressPanel = false
        op.runModal(for: main.window, delegate: nil, didRun: nil, contextInfo: nil)
        for _ in 0..<20 where !FileManager.default.fileExists(atPath: file.path) { try await pause(0.5) }
        try await pause(1)
        log(try Data(contentsOf: file), "label.pdf")
    }

    private static func log(_ data: Data, _ name: String) {
        print("=====BEGIN \(name)=====\n\(data.base64EncodedString(options: .lineLength76Characters))\n=====END \(name)=====")
        fflush(stdout)
    }
}
#endif
