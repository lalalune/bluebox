// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import AppKit
import BlueboxKit
import SwiftUI

@MainActor
final class SetUpPretendDoors: SetUpDoors {
    private(set) var mac: SetUpPretendMac
    var tell: (SetUpNews) -> Void = { _ in }
    var onChange: () -> Void = {}
    var frame: (SetUpPretendMac.Window) -> CGRect? = { _ in nil }
    var isInFront: () -> Bool = { NSApp.isActive }
    private(set) var showsFinger = false
    private var heardSince: Double?
    private var loop: Task<Void, Never>?

    let macName = "Ann's MacBook"
    let canPlay = false
    let shortcut = "Option Space"

    init(_ turn: SetUpPretendMac.Turn) {
        mac = SetUpPretendMac(turn)
        loop = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                change { $0.pass(at: SetUpDesk.now) }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    func stop() { loop?.cancel() }

    var way: SetUpWay { mac.way }
    var mayShowHelper: Bool { isInFront() }

    func look(at _: SetUpStep?) async -> SetUpFacts {
        var facts = mac.facts
        facts.isInFront = isInFront()
        return facts
    }

    func carryOut(_ order: SetUpOrder) {
        if order == .hearMyself { heardSince = SetUpDesk.now }
        change { mac in
            mac.carryOut(order, at: SetUpDesk.now)
            return []
        }
    }

    func person(does act: SetUpPretendMac.Act) {
        showsFinger = act == .dropOnTheNames
        change { $0.person(does: act, at: SetUpDesk.now) }
        onChange()
    }

    func hum(at time: Double) -> SetUpHum { SetUpPretendDoors.hum(at: time, heardSince: heardSince) }

    static func hum(at time: Double, heardSince: Double?) -> SetUpHum {
        guard let heardSince, time > heardSince, time < heardSince + 2.6 else { return .quiet }
        let since = time - heardSince
        return SetUpHum(bluebox: (0.45 + 0.4 * abs(sin(since * 5.2))) * SetUpMotion.between(since, 0, 0.3) * (1 - SetUpMotion.between(since, 2.1, 2.6)))
    }

    func listFrame() -> CGRect? { mac.window.flatMap { [.pressingList, .hearingList, .phoneSettings].contains($0) ? frame($0) : nil } }
    func questionFrame() -> CGRect? { mac.window == .allow ? frame(.allow) : nil }

    private func change(_ work: (inout SetUpPretendMac) -> [SetUpNews]) {
        let before = mac
        let news = work(&mac)
        if mac.window != before.window { showsFinger = false }
        if mac != before { onChange() }
        news.forEach(tell)
    }
}

@MainActor
final class SetUpPretend: NSObject, NSApplicationDelegate, NSWindowDelegate {
    static let argument = "--pretend"

    private var turn: SetUpPretendMac.Turn
    private let isAway: Bool
    private var doors: SetUpPretendDoors
    private(set) var setUp: SetUp?
    private let main = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    private var others: [SetUpPretendMac.Window: NSWindow] = [:]

    init?(arguments: [String], isAway: Bool = false) {
        guard let at = arguments.firstIndex(of: SetUpPretend.argument) else { return nil }
        turn = arguments.indices.contains(at + 1) ? SetUpPretendMac.Turn(rawValue: arguments[at + 1]) ?? .ordinary : .ordinary
        self.isAway = isAway
        doors = SetUpPretendDoors(turn)
        super.init()
    }

    static func run(_ arguments: [String]) -> Bool {
        guard let pretend = SetUpPretend(arguments: arguments) else { return false }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.delegate = pretend
        withExtendedLifetime(pretend) { app.run() }
        return true
    }

    func applicationDidFinishLaunching(_: Notification) { open() }
    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }

    func open() {
        main.title = "Bluebox, a try"
        main.titleVisibility = .hidden
        main.titlebarAppearsTransparent = true
        main.isReleasedWhenClosed = false
        main.contentMinSize = SetUpLayout.smallest
        main.delegate = self
        NSApp.mainMenu = menu()
        main.addTitlebarAccessoryViewController(turnsButton())
        begin(turn)
        if isAway {
            main.alphaValue = 0
            main.setFrameOrigin(NSPoint(x: -20000, y: -20000))
            main.orderFrontRegardless()
        } else {
            main.center()
            main.makeKeyAndOrderFront(nil)
            NSApp.activate()
        }
    }

    // MARK: A new try

    func begin(_ next: SetUpPretendMac.Turn) {
        setUp?.close()
        doors.stop()
        turn = next
        doors = SetUpPretendDoors(next)
        if isAway { doors.isInFront = { true } }
        doors.onChange = { [weak self] in self?.showOthers() }
        doors.frame = { [weak self] in self?.frame(of: $0) }
        showOthers()
        start(wish: nil)
    }

    private func start(wish: String?) {
        var facts = doors.mac.facts
        facts.isInFront = true
        let next = SetUp(wish: wish, facts: facts, doors: doors, isHidden: isAway) { [weak self] end in self?.ended(end) }
        setUp = next
        next.start()
        main.contentView = NSHostingView(rootView: next.view)
    }

    private func ended(_ end: SetUpEnd) {
        let facts = doors.mac.facts
        setUp?.close()
        main.contentView = NSHostingView(rootView: SetUpPretendEnd(end: end, stepsLeft: facts.stepsLeft) { [weak self] in
            guard let self else { return }
            if case let .later(wish) = end { start(wish: wish) } else { begin(turn) }
        })
    }

    // MARK: The other windows

    private func showOthers() {
        let wanted = doors.mac.window
        for (window, shown) in others where window != wanted {
            others[window] = nil
            shown.delegate = nil
            shown.orderOut(nil)
        }
        guard let wanted else { return }
        let view = SetUpPretendWindow(window: wanted, mac: doors.mac, showsFinger: doors.showsFinger) { [weak self] in self?.doors.person(does: $0) }
        if let there = others[wanted] {
            (there.contentView as? NSHostingView<SetUpPretendWindow>)?.rootView = view
            return
        }
        let size = SetUpPretendWindow.size(wanted)
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = SetUpPretendWindow.title(wanted)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: view)
        window.delegate = self
        window.level = [.password, .allow, .threeApps].contains(wanted) ? .modalPanel : .normal
        others[wanted] = window
        window.alphaValue = isAway ? 0 : 1
        place(window, size)
        if isAway { window.orderFrontRegardless() } else { window.makeKeyAndOrderFront(nil) }
    }

    private func place(_ window: NSWindow, _ size: CGSize) {
        guard !isAway, let screen = (main.screen ?? NSScreen.main)?.visibleFrame else { return window.setFrameOrigin(NSPoint(x: -20000, y: -18000)) }
        if window.title == SetUpPretendWindow.title(.browser) { return window.setFrameOrigin(NSPoint(x: max(screen.minX + 10, main.frame.minX + 20), y: max(screen.minY + 10, main.frame.minY + 60))) }
        window.setFrameOrigin(NSPoint(x: max(screen.minX + 20, min(main.frame.midX - size.width / 2, screen.maxX - size.width - 360)), y: min(main.frame.maxY - size.height - 90, screen.maxY - size.height - 40)))
    }

    private func frame(of window: SetUpPretendMac.Window) -> CGRect? {
        guard let shown = others[window], let height = NSScreen.screens.first?.frame.height else { return nil }
        return SetUpPlace.flipped(shown.frame, height: height)
    }

    func windowWillClose(_ note: Notification) {
        guard let closed = note.object as? NSWindow else { return }
        if closed === main {
            NSApp.terminate(nil)
        } else if others.contains(where: { $0.value === closed }) {
            others = others.filter { $0.value !== closed }
            doors.person(does: .close)
        }
    }

    func pretendDrop() { doors.person(does: .dropOnTheNames) }

    // MARK: What can go another way

    private static let turns: [(SetUpPretendMac.Turn, String)] = [
        (.ordinary, "The ordinary way"),
        (.everythingIsThere, "Everything is allowed already"),
        (.onlyTheAllow, "The sound is there, only Allow is missing"),
        (.slowAnswers, "Every answer is slow"),
        (.noInternet, "No internet"),
        (.iPhoneIsHidden, "The iPhone is not found"),
        (.macSwitchIsOff, "Calls from iPhone is off on this Mac"),
        (.twoAccounts, "Two Apple accounts"),
        (.inACall, "This Mac is in a call"),
        (.soundNeedsARestart, "The sound needs a restart"),
        (.soundFails, "The sound can't be added"),
        (.macOS27, "macOS 27.3"),
        (.macOS14, "macOS 14"),
    ]

    private static let acts: [(SetUpPretendMac.Turn, SetUpPretendMac.Act, String)] = [
        (.noInternet, .internetIsBack, "The internet is back"),
        (.twoAccounts, .useOneAccount, "Both use the same account now"),
        (.inACall, .endTheCall, "The call is over"),
    ]

    private func menu() -> NSMenu {
        let menu = NSMenu()
        let app = NSMenuItem()
        app.submenu = NSMenu()
        app.submenu?.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenuItem()
        edit.submenu = NSMenu(title: "Edit")
        for (title, action, key) in [("Undo", Selector(("undo:")), "z"), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")] {
            edit.submenu?.addItem(withTitle: title, action: action, keyEquivalent: key)
        }
        let tries = NSMenuItem()
        tries.submenu = turnsMenu()
        menu.items = [app, edit, tries]
        return menu
    }

    private func turnsMenu() -> NSMenu {
        let menu = NSMenu(title: "Try")
        menu.delegate = self
        menuNeedsUpdate(menu)
        return menu
    }

    private func turnsButton() -> NSTitlebarAccessoryViewController {
        let button = NSPopUpButton(frame: .zero, pullsDown: true)
        button.isBordered = false
        button.menu = turnsMenu()
        button.toolTip = "Only in this try: what else can happen"
        button.sizeToFit()
        let holder = NSTitlebarAccessoryViewController()
        holder.view = button
        holder.layoutAttribute = .right
        return holder
    }

    @objc private func pickTurn(_ item: NSMenuItem) {
        if let turn = (item.representedObject as? String).flatMap(SetUpPretendMac.Turn.init) { begin(turn) }
    }

    @objc private func pickAct(_ item: NSMenuItem) {
        if let act = (item.representedObject as? String).flatMap(SetUpPretendMac.Act.init) { doors.person(does: act) }
    }
}

extension SetUpPretend: NSMenuDelegate {
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let head = NSMenuItem(title: "Try another way", action: nil, keyEquivalent: "")
        menu.addItem(head)
        for (turn, act, title) in SetUpPretend.acts where turn == self.turn {
            let item = menu.addItem(withTitle: title, action: #selector(pickAct), keyEquivalent: "")
            (item.target, item.representedObject) = (self, act.rawValue)
            menu.addItem(.separator())
        }
        for (turn, title) in SetUpPretend.turns {
            let item = menu.addItem(withTitle: title, action: #selector(pickTurn), keyEquivalent: "")
            (item.target, item.representedObject, item.state) = (self, turn.rawValue, turn == self.turn ? .on : .off)
        }
    }
}

struct SetUpPretendEnd: View {
    let end: SetUpEnd
    let stepsLeft: Int
    let again: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(words.head).setUpHeadline(44).foregroundStyle(SetUpInk.text)
            Text(words.text).setUpText(17).foregroundStyle(SetUpInk.soft)
            Button(words.button, action: again).buttonStyle(SetUpMainKey()).keyboardShortcut(.defaultAction).setUpMark(words.button, .button).padding(.top, 20)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: 720, maxHeight: .infinity, alignment: .leading)
        .frame(maxWidth: .infinity)
        .background(SetUpInk.window)
    }

    private var words: (head: String, text: String, button: String) {
        switch end {
        case let .go(wish): ("Here the call begins.", "The app gets this and dials: \(wish)", "From the start")
        case .later: (SetUpWords.menu(stepsLeft: stepsLeft).map { "\($0)." } ?? "All done.", "That's what the menu bar says now. The next Go comes back here.", "Go on with it")
        }
    }
}
