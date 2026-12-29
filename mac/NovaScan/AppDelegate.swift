import AppKit

@main
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private static let shared = AppDelegate()
    private var main: MainWindow!

    static func main() {
        let app = NSApplication.shared
        app.delegate = shared
        app.setActivationPolicy(.regular)
        app.run()
    }

    func applicationWillFinishLaunching(_ notification: Notification) {
        NSWindow.allowsAutomaticWindowTabbing = false
        NSApp.mainMenu = AppMenu.build()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        main = MainWindow()
        main.show()
        NSApp.activate(ignoringOtherApps: true)
        #if DEBUG
        SelfTest.runIfAsked(main)
        #endif
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // Menu commands
    @objc func openScreen(_ sender: NSMenuItem) { main.open(route: sender.representedObject as? String ?? "/") }
    @objc func printScreen(_ sender: Any?) { main.web.evaluateJavaScript("window.print()") }
    @objc func reload(_ sender: Any?) { main.web.reload() }
    @objc func back(_ sender: Any?) { main.web.goBack() }
    @objc func forward(_ sender: Any?) { main.web.goForward() }
    @objc func bigger(_ sender: Any?) { main.zoom(by: 0.1) }
    @objc func smaller(_ sender: Any?) { main.zoom(by: -0.1) }
    @objc func actualSize(_ sender: Any?) { main.zoom(by: nil) }
    @objc func openWebsite(_ sender: Any?) { NSWorkspace.shared.open(MainWindow.website) }
}
