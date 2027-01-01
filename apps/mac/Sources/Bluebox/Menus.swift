import AppKit

/// Without an Edit menu, Command and V would do nothing in the box for the key.
@MainActor
func makeMainMenu(getReady: Selector, licenses: Selector, reload: Selector, target: AnyObject) -> NSMenu {
    let menu = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) {
        let holder = NSMenuItem()
        holder.submenu = NSMenu(title: title)
        items.forEach { holder.submenu?.addItem($0) }
        menu.addItem(holder)
    }
    func item(_ title: String, _ action: Selector, _ key: String = "", _ extra: NSEvent.ModifierFlags = [], own: Bool = false) -> NSMenuItem {
        let next = NSMenuItem(title: title, action: action, keyEquivalent: key)
        next.keyEquivalentModifierMask = extra.union(.command)
        if own { next.target = target }
        return next
    }
    add("Bluebox", [
        item("About Bluebox", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
        item("Licenses of the parts inside", licenses, own: true),
        .separator(),
        item("Get this Mac ready for calls", getReady, own: true),
        .separator(),
        item("Hide Bluebox", #selector(NSApplication.hide(_:)), "h"),
        item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", .option),
        .separator(),
        item("Quit Bluebox", #selector(NSApplication.terminate(_:)), "q"),
    ])
    add("Edit", [
        item("Undo", Selector(("undo:")), "z"),
        item("Redo", Selector(("redo:")), "z", .shift),
        .separator(),
        item("Cut", #selector(NSText.cut(_:)), "x"),
        item("Copy", #selector(NSText.copy(_:)), "c"),
        item("Paste", #selector(NSText.paste(_:)), "v"),
        item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    add("View", [item("Load this page again", reload, "r", own: true)])
    add("Window", [
        item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
        item("Close", #selector(NSWindow.performClose(_:)), "w"),
    ])
    return menu
}
