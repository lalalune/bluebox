// spec/mac/index.md, "Story: Use Bluebox like any other app / The menu says what is going on"
import AppKit
import BlueboxKit

@MainActor
final class MenuBar: NSObject, NSMenuDelegate {
    var open: () -> Void = {}
    var hangUp: () -> Void = {}
    var getReady: () -> Void = {}
    var tryAgain: () -> Void = {}
    var opensWithTheMac: () -> Bool = { false }
    var setOpensWithTheMac: (Bool) -> Void = { _ in }

    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private var mood = Mood.starting
    private var line = Line.quiet

    override init() {
        super.init()
        item.menu = NSMenu()
        item.menu?.delegate = self
        item.menu?.autoenablesItems = false
        show(.starting, .quiet)
    }

    func show(_ mood: Mood, _ line: Line) {
        self.mood = mood
        self.line = line
        item.button?.image = picture
        item.button?.setAccessibilityLabel(mood.words)
        item.button?.toolTip = mood.words
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        add(to: menu, mood.words, nil).isEnabled = false
        if let call = line.call { add(to: menu, "Hang up with \(call.who)", #selector(pressHangUp)) }
        if mood == .cannotStart || mood == .doesNotAnswer { add(to: menu, "Try again", #selector(pressTryAgain)) }
        menu.addItem(.separator())
        add(to: menu, "Open Bluebox", #selector(pressOpen))
        add(to: menu, "Get this Mac ready for calls", #selector(pressGetReady))
        add(to: menu, "Open Bluebox when this Mac starts", #selector(pressOpensWithTheMac)).state = opensWithTheMac() ? .on : .off
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "Quit Bluebox", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(quit)
    }

    @discardableResult
    private func add(to menu: NSMenu, _ title: String, _ action: Selector?) -> NSMenuItem {
        let next = NSMenuItem(title: title, action: action, keyEquivalent: "")
        next.target = self
        menu.addItem(next)
        return next
    }

    @objc private func pressOpen() { open() }
    @objc private func pressHangUp() { hangUp() }
    @objc private func pressGetReady() { getReady() }
    @objc private func pressTryAgain() { tryAgain() }
    @objc private func pressOpensWithTheMac() { setOpensWithTheMac(!opensWithTheMac()) }

    private var picture: NSImage? {
        let symbol: String? = switch mood {
        case .onThePhone: "phone.fill"
        case .maybeOnThePhone, .cannotStart, .doesNotAnswer: "exclamationmark.square.fill"
        case .starting, .running, .notReady: nil
        }
        if let symbol { return NSImage(systemSymbolName: symbol, accessibilityDescription: mood.words) }
        return BlueBox.menuPicture()
    }
}
