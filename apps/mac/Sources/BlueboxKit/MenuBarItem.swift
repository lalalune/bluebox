// spec/mac/index.md, "Story: Use Bluebox like any other app / The menu says what is going on"
import AppKit
import Observation

public enum MenuPress: Equatable, Sendable {
    case hangUp
    case callSomebody
    case use(SavedErrand)
    case show(Errand)
}

public enum MenuRow: Equatable, Sendable {
    case words(String)
    case press(String, MenuPress)
    case line
}

private let mostLettersInAMenu = 60

private func short(_ words: String) -> String {
    words.count > mostLettersInAMenu ? "\(words.prefix(mostLettersInAMenu - 1).trimmingCharacters(in: .whitespaces))…" : words
}

extension Errand {
    /// An answer from many places names its place by itself.
    fileprivate func inOneRow(_ outcome: Outcome) -> String {
        short(places.count == 1 ? "\(who): \(headline(outcome))" : headline(outcome))
    }
}

/// 1:24
public func clockWords(_ seconds: TimeInterval) -> String {
    let whole = max(0, Int(seconds))
    return "\(whole / 60):\(String(format: "%02d", whole % 60))"
}

extension Switchboard {
    public var menuWords: String {
        switch moment {
        case let .calling(live):
            live.call == nil
                ? "Next: \(live.who)"
                : ["On the phone with \(live.who)", live.position].compactMap(\.self).joined(separator: ", ")
        case let .writingAnswer(errand): "Writing down what \(errand.who) said"
        case let .answered(errand, outcome): errand.inOneRow(outcome)
        default: moment.topLine
        }
    }

    /// Hang up stands first whenever somebody may be on the line.
    public var menuRows: [MenuRow] {
        var rows = [MenuRow.words(menuWords)]
        if mayHangUp { rows.append(.press("Hang up", .hangUp)) }
        rows += [.line, .press("Call somebody", .callSomebody)]
        rows += saved.prefix(5).map { .press(short($0.name), .use($0)) }
        let answers = errands.filter { $0.answer != nil }.prefix(3)
        if !answers.isEmpty { rows.append(.line) }
        rows += answers.map { .press($0.inOneRow(outcome(of: $0)), .show($0)) }
        return rows
    }
}

/// The small sign at the top of the screen. The app gives it a picture and its own last rows, such as Quit.
@MainActor
public final class MenuBarItem: NSObject, NSMenuDelegate {
    private let board: Switchboard
    private let picture: @MainActor (Moment) -> NSImage?
    private let own: @MainActor () -> [NSMenuItem]
    private let showWindow: @MainActor () -> Void
    private var item: NSStatusItem?
    private var ticking: Task<Void, Never>?

    public init(
        _ board: Switchboard,
        picture: @escaping @MainActor (Moment) -> NSImage?,
        own: @escaping @MainActor () -> [NSMenuItem] = { [] },
        showWindow: @escaping @MainActor () -> Void
    ) {
        self.board = board
        self.picture = picture
        self.own = own
        self.showWindow = showWindow
    }

    public func putUp() {
        guard item == nil else { return }
        let next = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        next.button?.imagePosition = .imageLeading
        next.button?.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        next.menu = NSMenu()
        next.menu?.autoenablesItems = false
        next.menu?.delegate = self
        item = next
        follow()
    }

    private func follow() {
        withObservationTracking {
            item?.button?.image = picture(board.moment)
            item?.button?.setAccessibilityLabel(board.menuWords)
            item?.button?.toolTip = board.menuWords
            tick(since: callBegan)
        } onChange: { [weak self] in
            Task { @MainActor in self?.follow() }
        }
    }

    private var callBegan: Date? {
        if case let .calling(live) = board.moment { live.startedAt } else { nil }
    }

    private func tick(since began: Date?) {
        ticking?.cancel()
        item?.button?.title = began.map { clockWords(Date.now.timeIntervalSince($0)) } ?? ""
        guard let began else { return }
        ticking = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
                self?.item?.button?.title = clockWords(Date.now.timeIntervalSince(began))
            }
        }
    }

    public func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        for row in board.menuRows {
            switch row {
            case .line: menu.addItem(.separator())
            case let .words(words):
                let next = NSMenuItem(title: words, action: nil, keyEquivalent: "")
                next.isEnabled = false
                menu.addItem(next)
            case let .press(words, press):
                let next = NSMenuItem(title: words, action: #selector(wasPressed), keyEquivalent: "")
                next.target = self
                next.representedObject = press
                menu.addItem(next)
            }
        }
        let last = own()
        if !last.isEmpty { menu.addItem(.separator()) }
        last.forEach(menu.addItem)
    }

    @objc private func wasPressed(_ row: NSMenuItem) {
        guard let press = row.representedObject as? MenuPress else { return }
        switch press {
        case .hangUp: board.hangUp()
        case .callSomebody: showWindow()
        case let .use(one):
            board.use(one)
            showWindow()
        case let .show(errand):
            board.open(errand)
            showWindow()
        }
    }
}
