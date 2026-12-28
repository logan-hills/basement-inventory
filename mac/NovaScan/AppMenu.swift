import AppKit

/// The menu bar. Copy, Paste and Print only work from the keyboard when they have a menu item, so every one is here.
@MainActor
enum AppMenu {
    static func build() -> NSMenu {
        let bar = NSMenu()

        add(to: bar, "NovaScan", [
            item("About NovaScan", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            screen("Settings…", "/settings", ","),
            .separator(),
            item("Hide NovaScan", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit NovaScan", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add(to: bar, "File", [
            screen("Receive Items", "/intake", "n"),
            .separator(),
            item("Print…", #selector(AppDelegate.printScreen(_:)), "p"),
            .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ])
        add(to: bar, "Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        add(to: bar, "View", [
            item("Bigger Words", #selector(AppDelegate.bigger(_:)), "+"),
            item("Smaller Words", #selector(AppDelegate.smaller(_:)), "-"),
            item("Actual Size", #selector(AppDelegate.actualSize(_:)), "0"),
            .separator(),
            item("Refresh", #selector(AppDelegate.reload(_:)), "r"),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        add(to: bar, "Go", [
            item("Back", #selector(AppDelegate.back(_:)), "["),
            item("Forward", #selector(AppDelegate.forward(_:)), "]"),
            .separator(),
            screen("Home", "/", "1"),
            screen("Stock", "/inventory", "2"),
            screen("Scan", "/scan", "3"),
            screen("Lives", "/planner", "4"),
            screen("Orders", "/orders", "5"),
            screen("Customers", "/customers", "6"),
            screen("Money", "/reports", "7"),
            screen("University", "/lessons", "8"),
        ])
        let windows = add(to: bar, "Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
        ])
        NSApp.windowsMenu = windows
        let help = add(to: bar, "Help", [
            screen("How the Mac App Works", "/lessons/macapp"),
            screen("Recommended Gear", "/gear"),
            item("NovaScan Website", #selector(AppDelegate.openWebsite(_:))),
        ])
        NSApp.helpMenu = help
        return bar
    }

    @discardableResult
    private static func add(to bar: NSMenu, _ title: String, _ items: [NSMenuItem]) -> NSMenu {
        let menu = NSMenu(title: title)
        items.forEach(menu.addItem)
        let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        holder.submenu = menu
        bar.addItem(holder)
        return menu
    }

    private static func item(_ title: String, _ action: Selector, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.keyEquivalentModifierMask = mods
        return i
    }

    /// A menu item that opens one of the app's screens.
    private static func screen(_ title: String, _ route: String, _ key: String = "") -> NSMenuItem {
        let i = item(title, #selector(AppDelegate.openScreen(_:)), key)
        i.representedObject = route
        return i
    }
}
