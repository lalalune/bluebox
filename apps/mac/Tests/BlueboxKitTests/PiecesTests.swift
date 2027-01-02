import AppKit
import Carbon.HIToolbox
import Foundation
import Testing

@testable import BlueboxKit

@MainActor
@Suite struct TheMenuBarItem {
    private func item(_ board: Switchboard, opened: @escaping @MainActor () -> Void = {}) -> (MenuBarItem, NSMenu) {
        let item = MenuBarItem(board, picture: { _ in nil }, own: { [NSMenuItem(title: "Quit Bluebox", action: nil, keyEquivalent: "q")] }, showWindow: opened)
        let menu = NSMenu()
        menu.autoenablesItems = false
        item.menuNeedsUpdate(menu)
        return (item, menu)
    }

    // spec/mac/index.md, "Story: Use Bluebox like any other app / The menu says what is going on"
    @Test func hangUpStandsFirstWheneverSomebodyMayBeOnTheLine() {
        for scene in Scene.allCases {
            let rows = Switchboard.showing(scene).menuRows
            let mayBeOnTheLine: Set<Scene> = [.ringing, .talking, .secondOfFour, .betweenTwo, .hangingUp, .hangUpNotProved, .lostTouch]
            #expect((rows.dropFirst().first == .press("Hang up", .hangUp)) == mayBeOnTheLine.contains(scene), "\(scene)")
        }
    }

    @Test func itSaysWhatIsGoingOn() {
        #expect(Switchboard.showing(.empty).menuWords == "Nobody is called yet.")
        #expect(Switchboard.showing(.secondOfFour).menuWords == "On the phone with Hotel Probably Quiet, 2 of 4")
        #expect(Switchboard.showing(.betweenTwo).menuWords == "Next: Hotel Probably Quiet")
        #expect(Switchboard.showing(.hangUpNotProved).menuWords == "Please look at your iPhone.")
        #expect(Switchboard.showing(.gotIt).menuWords.count <= 60)
    }

    @Test func pressesDoWhatTheySay() async throws {
        let rig = await Rig().opened().gone(.table)
        try await rig.until { $0.live?.call != nil }
        var opened = 0
        let (item, menu) = item(rig.board) { opened += 1 }
        func press(_ title: String) throws {
            item.menuNeedsUpdate(menu)
            let row = try #require(menu.items.first { $0.title.hasPrefix(title) })
            _ = (row.target as? NSObject)?.perform(row.action, with: row)
        }
        #expect(menu.items.first?.isEnabled == false)
        #expect(menu.items.last?.title == "Quit Bluebox")
        try press("Hang up")
        try await rig.until(\.isAnswered)
        #expect(opened == 0)
        rig.board.back()
        try press("Dog at the gym")
        try await rig.until(\.isChecking)
        try press("Luigi's Pretty Good Pizza: You ended")
        #expect(rig.board.moment.isAnswered)
        try press("Call somebody")
        #expect(opened == 3)
    }

    @Test func theClock() {
        #expect([0, 9.7, 84, 1800, -3].map(clockWords) == ["0:00", "0:09", "1:24", "30:00", "0:00"])
    }
}

@MainActor
@Suite struct TheShortcut {
    @Test func itStandsInAMenuAsPeopleKnowIt() {
        #expect(Shortcut.usual.words == "⌃⌥B")
        #expect(Shortcut(letter: "K", key: kVK_ANSI_K, holding: [.command, .shift]).words == "⇧⌘K")
        #expect(Shortcut.usual.carbonModifiers == UInt32(controlKey | optionKey))
    }

    /// The press is sent only inside this process. The shortcut itself is one that no keyboard has.
    @Test func aPressReachesOnlyItsOwn() throws {
        var (first, second) = (0, 0)
        let holding: NSEvent.ModifierFlags = [.control, .option, .shift, .command]
        let one = try #require(GlobalShortcut(Shortcut(letter: "F20", key: kVK_F20, holding: holding)) { first += 1 })
        var other = GlobalShortcut(Shortcut(letter: "F19", key: kVK_F19, holding: holding)) { second += 1 }
        #expect(other != nil)
        #expect(press(one.id) == noErr)
        #expect((first, second) == (1, 0))
        let gone = try #require(other?.id)
        #expect(press(gone) == noErr)
        #expect((first, second) == (1, 1))
        other = nil
        #expect(press(gone) != noErr)
        #expect((first, second) == (1, 1))
        withExtendedLifetime(one) {}
    }

    private func press(_ id: EventHotKeyID) -> OSStatus {
        var (event, id): (EventRef?, EventHotKeyID) = (nil, id)
        CreateEvent(nil, OSType(kEventClassKeyboard), UInt32(kEventHotKeyPressed), 0, EventAttributes(kEventAttributeNone), &event)
        SetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), MemoryLayout<EventHotKeyID>.size, &id)
        defer { ReleaseEvent(event) }
        return SendEventToEventTarget(event, GetApplicationEventTarget())
    }
}

// spec/console/calls.md, "Story: Call somebody from my own phone / The answer is the headline, and a good one needs a sentence of the other side"
@MainActor
@Suite struct TheNotices {
    @Test func theAnswerIsInThem() throws {
        guard case let .answered(errand, outcome) = Switchboard.showing(.gotIt).moment else { Issue.record("No answer"); return }
        let notice = Notice.answer(errand, outcome)
        #expect(notice.title == "Got it: Luigi's Pretty Good Pizza")
        #expect(notice.words == "Friday at 7:30, table for 4. It is under Rose.")
        #expect(notice.errandId == errand.id)
        guard case let .answered(many, best) = Switchboard.showing(.gotItFromMany).moment else { Issue.record("No answer"); return }
        #expect(Notice.answer(many, best).title == "Got it")
        #expect(Notice.answer(many, best).words == "The Sleepy Moose: One room, $129, kept for Rose until 9.")
        let silent = Errand(id: "e", startedAt: .now, task: "t", places: errand.places)
        #expect(Notice.answer(silent, .brokeOff).words == Outcome.brokeOff.more)
        #expect(Notice.lookAtYourIPhone(who: "Mom").words.contains("Mom"))
    }

    @Test func aProcessThatIsNoAppPutsUpNone() {
        #expect(MacNotices() == nil)
    }
}

@MainActor
@Suite struct ThePictures {
    /// Each one stands still where its name says, and together they show every moment there is.
    @Test func everyMomentHasOne() {
        var seen: Set<String> = []
        for scene in Scene.allCases {
            let board = Switchboard.showing(scene)
            let (kind, fits): (String, Bool) = switch (scene, board.moment) {
            case (.empty, .writing(nil)): ("writing", board.wish.isEmpty)
            case (.written, .writing(nil)): ("writing", !board.wish.isEmpty)
            case (.somethingMissing, .writing(.some)): ("writing", true)
            case (.reading, .reading): ("reading", true)
            case (.choosing, .choosing): ("choosing", true)
            case (.asking, .asking): ("asking", true)
            case (.refused, .refused): ("refused", true)
            case let (.checking, .checking(check, nil)): ("checking", check.places.count == 1)
            case let (.checkingMany, .checking(check, nil)): ("checking", check.places.count == 4)
            case (.noYes, .checking(_, .some)): ("checking", true)
            case (.waitingForYes, .waitingForYes): ("waitingForYes", true)
            case let (.ringing, .calling(live)): ("calling", live.isRinging)
            case let (.talking, .calling(live)): ("calling", live.said.count == 3 && !live.isHangingUp)
            case let (.secondOfFour, .calling(live)): ("calling", live.position == "2 of 4" && live.call != nil)
            case let (.betweenTwo, .calling(live)): ("calling", live.position == "2 of 4" && live.call == nil)
            case let (.hangingUp, .calling(live)): ("calling", live.isHangingUp)
            case (.hangUpNotProved, .lookAtYourIPhone(.notProved, _)): ("notProved", true)
            case (.lostTouch, .lookAtYourIPhone(.lostTouch, _)): ("lostTouch", true)
            case (.unsureIfItCalled, .lookAtYourIPhone(.unsureIfItCalled, _)): ("unsure", true)
            case (.writingAnswer, .writingAnswer): ("writingAnswer", true)
            case (.gotIt, .answered(_, .gotIt)): ("answered", true)
            case let (.gotItFromMany, .answered(errand, .gotIt)): ("answered", errand.places.last?.state == .skipped)
            case (.theySaidNo, .answered(_, .theySaidNo)), (.nobodyCouldSay, .answered(_, .nobodyCouldSay)): ("answered", true)
            case (.nobodyPickedUp, .answered(_, .nobodyPickedUp)), (.youHungUp, .answered(_, .youHungUp)): ("answered", true)
            case (.cannotStart, .gone(.cannotStart)): ("cannotStart", true)
            case (.doesNotAnswer, .gone(.doesNotAnswer)): ("doesNotAnswer", true)
            default: ("nothing", false)
            }
            #expect(fits, "\(scene) shows \(board.moment)")
            seen.insert(kind)
        }
        #expect(seen.count == 15)
    }

    @Test func aPlayingOneGoesFromAWishToAnAnswer() async throws {
        let board = Switchboard.playing()
        board.wish = .table
        await board.ask().value
        for _ in 0..<100 where !board.moment.isChecking { await Task.yield(); await board.look() }
        await board.go().value
        for _ in 0..<20 where !board.moment.isAnswered { await board.look() }
        #expect(board.moment.isAnswered)
    }
}
