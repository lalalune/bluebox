// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/call/errand.md, "Story: Say who, what and go, and read one answer"
import Foundation
import Testing
import os

@testable import BlueboxKit

final class Clock: Sendable {
    private let time = OSAllocatedUnfairLock(initialState: Date(timeIntervalSince1970: 1_800_000_000))
    var now: Date { time.withLock { $0 } }
    func passes(_ seconds: TimeInterval) { time.withLock { $0 += seconds } }
}

@MainActor
struct Rig {
    let clock = Clock()
    let teller = QuietTeller()
    let program: PretendProgram
    let board: Switchboard

    init(goesBy: Bool = true, dataDir: URL? = nil) {
        let clock = clock
        program = PretendProgram(goesBy: goesBy, now: { clock.now })
        board = Switchboard(dataDir: dataDir, teller: teller, now: { clock.now })
    }

    func opened() async -> Rig {
        await board.reached(.here(program)).value
        return self
    }

    /// Up to the check with names and numbers.
    func asked(_ wish: Wish) async -> Rig {
        board.wish = wish
        await board.ask().value
        if case .choosing = board.moment { await board.choose([0, 1, 2, 3]).value }
        return self
    }

    func gone(_ wish: Wish) async -> Rig {
        _ = await asked(wish)
        await board.go().value
        return self
    }

    /// Looks until it is so, a pretend second at a time.
    func until(_ isSo: (Moment) -> Bool) async throws {
        for _ in 0..<60 {
            if isSo(board.moment) { return }
            clock.passes(1)
            await board.look()
            await Task.yield()
        }
        Issue.record("It stayed at \(board.moment)")
        throw CancellationError()
    }
}

extension Moment {
    var isChecking: Bool { if case .checking = self { true } else { false } }
    var isAnswered: Bool { if case .answered = self { true } else { false } }
    var isUnsure: Bool { if case .lookAtYourIPhone(.unsureIfItCalled, _) = self { true } else { false } }
    var isLost: Bool { if case .lookAtYourIPhone(.lostTouch, _) = self { true } else { false } }
    var isNotProved: Bool { if case .lookAtYourIPhone(.notProved, _) = self { true } else { false } }
    var live: LiveCall? { if case let .calling(live) = self { live } else { nil } }
    var check: Check? { if case let .checking(check, _) = self { check } else { nil } }
    var trouble: Trouble? {
        switch self {
        case let .writing(trouble), let .choosing(_, trouble), let .asking(_, trouble), let .checking(_, trouble), let .lookAtYourIPhone(_, trouble): trouble
        default: nil
        }
    }
}

@MainActor
@Suite struct FromAWishToItsAnswer {
    @Test func oneTable() async throws {
        let rig = await Rig().opened().asked(.table)
        let (board, luigi) = (rig.board, PretendPlace.luigi)
        #expect(board.moment.check?.places == [luigi.place])
        #expect(board.moment.topLine == "Nobody is called yet.")
        #expect(!board.mayHangUp)
        #expect(!board.isBusy)

        await board.go().value
        #expect(rig.teller.isPrepared)
        #expect(board.wish.isEmpty)
        #expect(board.mayHangUp)
        #expect(board.moment.live?.who == luigi.place.name)
        #expect(board.moment.live?.position == nil)
        try await rig.until { $0.live?.said.count == 3 }
        #expect(board.moment.live?.startedAt != nil)
        #expect(rig.teller.told.isEmpty)

        try await rig.until { if case .writingAnswer = $0 { true } else { false } }
        #expect(!board.mayHangUp)
        try await rig.until(\.isAnswered)
        guard case let .answered(errand, outcome) = board.moment else { return }
        #expect(outcome == .gotIt)
        #expect(errand.headline(outcome) == luigi.answer)
        #expect(errand.proof == luigi.proof)
        #expect(errand.places.first.map(board.said(with:))?.count == luigi.said.count)
        #expect(board.wish(of: errand) == .table)
        await board.look()
        #expect(rig.teller.told == [.answer(errand, .gotIt)])

        board.back()
        #expect(board.moment == .writing(nil))
        board.open(errand)
        #expect(board.moment.isAnswered)
        #expect(await rig.program.yeses.count == 1)
    }

    @Test func fourHotelsAndItStopsAtTheFirstGoodAnswer() async throws {
        let rig = await Rig().opened()
        let board = rig.board
        board.wish = .room
        await board.ask().value
        guard case let .choosing(choice, _) = board.moment else { Issue.record("Nothing to choose"); return }
        #expect(choice.found.count == 4)
        for wrong in [[], [4], [0, 0], [-1]] { await board.choose(wrong).value }
        #expect(board.moment == .choosing(choice, nil))
        await board.choose([0, 1, 2, 3]).value
        await board.go().value
        #expect(board.moment.live?.position == "1 of 4")

        try await rig.until { $0.live?.call == nil }
        #expect(board.mayHangUp)
        #expect(board.isBusy)
        #expect(board.moment.live?.position == "2 of 4")
        #expect(rig.teller.told.isEmpty)
        try await rig.until { $0.live?.position == "3 of 4" }
        try await rig.until(\.isAnswered)
        guard case let .answered(errand, outcome) = board.moment else { return }
        #expect(outcome == .gotIt)
        #expect(errand.places.map(\.state) == [.done, .done, .done, .skipped])
        #expect(rig.teller.told.count == 1)
        #expect(rig.teller.told.first?.title.hasPrefix("Got it") == true)
    }

    @Test(arguments: [(Wish.appointment, Outcome.theySaidNo), (.dog, .nobodyCouldSay), (.bike, .nobodyPickedUp)])
    func theOtherEndings(wish: Wish, says: Outcome) async throws {
        let rig = await Rig().opened().gone(wish)
        try await rig.until(\.isAnswered)
        guard case let .answered(errand, outcome) = rig.board.moment else { return }
        #expect(outcome == says)
        #expect(outcome.isWorthAnotherTry)
        #expect(!errand.headline(outcome).isEmpty)

        await rig.board.again(errand).value
        #expect(rig.board.wish == wish)
        #expect(rig.board.moment.isChecking)
        #expect(await rig.program.yeses.count == 1)
    }

    @Test func oneQuestionComesBack() async {
        let rig = await Rig().opened()
        let board = rig.board
        board.wish = .ladder
        await board.ask().value
        guard case let .asking(question, nil) = board.moment else { Issue.record("Nothing was asked"); return }
        #expect(question.kind == .number)
        board.reply = "  "
        await board.answer().value
        #expect(board.moment == .asking(question, .noReply))
        board.reply = "615 555 0199"
        await board.answer().value
        #expect(board.moment.check?.places.first?.number == "615 555 0199")
        #expect(board.reply.isEmpty)
    }

    @Test func aNoIsSaidWithWhatItCanDoInstead() async {
        let board = await Rig().opened().asked(.prank).board
        guard case let .refused(refusal) = board.moment else { Issue.record("It was not refused"); return }
        #expect(refusal.instead != nil)
        #expect(board.wish == .prank)
        await board.go().value
        #expect(!board.mayHangUp)
    }

    @Test func whatIsMissingIsSaidAndNothingIsSent() async {
        let rig = await Rig().opened()
        let long = String(repeating: "a", count: 301)
        for (wish, code) in [(Wish(), "nothing_written"), (Wish(who: " Luigi's "), "no_task"), (Wish(what: long), "too_long")] {
            rig.board.wish = wish
            await rig.board.ask().value
            #expect(rig.board.moment.trouble?.code == code)
        }
        #expect(rig.board.moment.trouble?.words == "That's a bit long. Take out about 1 letter.")
        #expect(await rig.program.wishes.isEmpty)
    }
}

@MainActor
@Suite struct OneYes {
    @Test func twoPressesMakeOneErrand() async {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        let (first, second) = (rig.board.go(), rig.board.go())
        #expect(rig.board.moment.topLine == "Nobody is called yet.")
        guard case .waitingForYes = rig.board.moment else { Issue.record("It does not wait for the yes"); return }
        #expect(!rig.board.mayAsk)
        await first.value
        await second.value
        await rig.board.go().value
        #expect(await rig.program.yeses.count == 1)
        #expect(rig.board.errands.count == 1)
    }

    @Test func aChangedWishNeedsANewCheck() async {
        let rig = await Rig().opened().asked(.table)
        rig.board.wish.what += ", outside"
        #expect(rig.board.moment == .writing(nil))
        await rig.board.go().value
        #expect(await rig.program.yeses.isEmpty)
        await rig.board.ask().value
        #expect(rig.board.moment.check?.task == Wish.table.what + ", outside")
    }

    @Test func withoutTheFingerNobodyIsCalledAndNothingIsLost() async {
        let rig = await Rig().opened().asked(.table)
        await rig.program.refusesTheYes(.refused(code: "person_required", words: ""))
        await rig.board.go().value
        #expect(rig.board.moment.isChecking)
        #expect(rig.board.moment.trouble?.words == "No yes, so nobody was called. Everything is still here.")
        #expect(rig.board.wish == .table)
        await rig.program.refusesTheYes(nil)
        await rig.board.go().value
        #expect(rig.board.moment.live != nil)
    }

    @Test func aCheckThatIsTooOldIsReadAgainButNeverSentAgain() async {
        let rig = await Rig().opened().asked(.table)
        let old = rig.board.moment.check?.wishId
        _ = try? await rig.program.read(.dog)
        await rig.board.go().value
        #expect(rig.board.moment.isChecking)
        #expect(rig.board.moment.check?.wishId != old)
        #expect(await rig.program.yeses.count == 1)
        #expect(!rig.board.mayHangUp)
    }

    @Test(arguments: [("NO_MONEY", true), ("SIGN_IN", true), ("no_phone", false), ("something_newer", false)])
    func whyItCannotGoIsSaidAndTheWishWaits(code: String, opensAPage: Bool) async throws {
        let rig = await Rig().opened().asked(.table)
        await rig.program.refusesTheYes(.refused(code: code, words: "In the program's own words."))
        await rig.board.go().value
        let trouble = try #require(rig.board.moment.trouble)
        if case .openPage = trouble.help { #expect(opensAPage) } else { #expect(!opensAPage) }
        if code == "something_newer" { #expect(trouble.words == "In the program's own words.") }
        #expect(rig.board.wish == .table)
    }
}

@MainActor
@Suite struct HangingUp {
    @Test func onePressEndsTheCallAndTheRest() async throws {
        let rig = await Rig().opened().gone(.room)
        try await rig.until { $0.live?.position == "2 of 4" && $0.live?.call != nil }
        let press = rig.board.hangUp()
        #expect(rig.board.moment.live?.isHangingUp == true)
        rig.board.hangUp()
        await press.value
        guard case let .answered(errand, outcome) = rig.board.moment else { Issue.record("Still \(rig.board.moment)"); return }
        #expect(outcome == .youHungUp)
        #expect(errand.places.map(\.state) == [.done, .done, .skipped, .skipped])
        #expect(await rig.program.hangUps.count == 1)
        #expect(rig.teller.told.isEmpty)
        #expect(!rig.board.mayHangUp)
    }

    @Test func itWorksBetweenTwoPlaces() async throws {
        let rig = await Rig().opened().gone(.room)
        try await rig.until { $0.live?.call == nil }
        await rig.board.hangUp().value
        #expect(rig.board.moment.isAnswered)
        #expect(rig.board.errands.first?.places.filter { $0.state == .skipped }.count == 3)
        #expect(!rig.board.mayHangUp)
    }

    @Test func aPressThatComesWhileTheNextOneBeginsToRingClosesThatOneToo() async throws {
        let rig = await Rig(goesBy: false).opened().gone(.room)
        await rig.program.step()
        await rig.board.look()
        #expect(rig.board.moment.live?.call == nil)
        await rig.program.step()
        await rig.program.step()
        await rig.board.hangUp().value
        try await rig.until(\.isAnswered)
        #expect(await rig.program.hangUps.count == 2)
        #expect(rig.board.errands.first?.places.map(\.state) == [.done, .done, .skipped, .skipped])
    }

    @Test func aPressBeforeTheFirstRingCounts() async throws {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        let slow = SlowProgram(rig.program)
        await rig.board.reached(.here(slow)).value
        await slow.holds()
        let going = rig.board.go()
        while await !slow.isHolding { await Task.yield() }
        #expect(rig.board.moment.live?.who == PretendPlace.luigi.place.name)
        #expect(rig.board.moment.live?.call == nil)
        #expect(rig.board.mayHangUp)
        await rig.board.hangUp().value
        #expect(rig.board.moment.live?.isHangingUp == true)
        #expect(await rig.program.hangUps.isEmpty)
        await slow.letsGo()
        await going.value
        try await rig.until(\.isAnswered)
        #expect(await rig.program.hangUps.count == 1)
        #expect(!rig.board.mayHangUp)
    }

    @Test func aHangUpThatIsNotProvedAsksThePersonToLook() async throws {
        let rig = await Rig().opened().gone(.table)
        try await rig.until { $0.live?.call != nil }
        await rig.program.provesHangUps(false)
        await rig.board.hangUp().value
        #expect(rig.board.moment.isNotProved)
        #expect(rig.board.moment.topLine == "Please look at your iPhone.")
        #expect(rig.board.mayHangUp)
        #expect(rig.teller.told == [.lookAtYourIPhone(who: PretendPlace.luigi.place.name)])

        await rig.board.itIsOver().value
        #expect(rig.board.moment.isNotProved)
        #expect(rig.board.moment.trouble?.code == "person_required")
        await rig.board.look()
        #expect(rig.board.moment.trouble?.code == "person_required")
        await rig.program.provesHangUps(true)
        await rig.board.itIsOver().value
        #expect(rig.board.moment.isAnswered)
        #expect(rig.teller.told.count == 1)
    }

    @Test func aCallOfSomebodyElseCanBeHungUpToo() async throws {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        guard case let .choose(choice) = try await rig.program.read(.room), case let .ready(check) = try await rig.program.pick([1], of: choice.wishId) else { return }
        _ = try await rig.program.go(check.wishId)
        await rig.board.look()
        #expect(rig.board.moment.live?.who == "Hotel Probably Quiet")
        await rig.board.hangUp().value
        rig.board.back()
        #expect(rig.board.moment.isChecking)
        #expect(rig.board.wish == .table)
    }
}

@MainActor
@Suite struct WhenTheProgramDies {
    @Test func whileItReadsAWish() async throws {
        let rig = await Rig().opened()
        await rig.program.dies(.readingAWish)
        rig.board.wish = .table
        await rig.board.ask().value
        #expect(rig.board.moment == .reading)
        rig.board.reached(.starting)
        #expect(rig.board.moment == .reading)
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment.isChecking)
        #expect(await rig.program.wishes == [.table, .table])
    }

    @Test func aWishThatKillsItTwiceIsNotTriedForEver() async {
        let rig = await Rig().opened()
        rig.board.wish = .table
        await rig.program.dies(.readingAWish)
        await rig.board.ask().value
        rig.board.reached(.starting)
        await rig.program.comeBack()
        await rig.program.dies(.readingAWish)
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment.trouble?.code == "no_answer")
        #expect(rig.board.wish == .table)
        rig.board.reached(.starting)
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(await rig.program.wishes.count == 2)
    }

    @Test func onlyForAMomentAndTheErrandOfTheYesIsFound() async {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        await rig.program.dies(.afterTheYes)
        await rig.board.go().value
        #expect(rig.board.moment.isUnsure)
        await rig.program.answersAgain()
        await rig.board.look()
        #expect(rig.board.moment.live?.call != nil)
        #expect(rig.board.wish.isEmpty)
        #expect(await rig.program.yeses.count == 1)
    }

    @Test func andForgetsTheErrandItTook() async {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        let forgetful = PretendProgram(goesBy: false)
        let slow = SlowProgram(rig.program)
        await rig.board.reached(.here(slow)).value
        await slow.holds()
        let going = rig.board.go()
        while await !slow.isHolding { await Task.yield() }
        #expect(rig.board.wish.isEmpty)
        rig.board.reached(.starting)
        #expect(rig.board.moment.isLost)
        await slow.letsGo()
        await going.value
        await rig.board.reached(.here(forgetful)).value
        #expect(rig.board.moment == .writing(.stopped))
        #expect(rig.board.wish == .table)
    }

    @Test func withAnOpenCheck() async {
        let rig = await Rig().opened().asked(.table)
        let old = rig.board.moment.check?.wishId
        await rig.program.die()
        rig.board.reached(.starting)
        #expect(rig.board.moment == .reading)
        await rig.board.go().value
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment.isChecking)
        #expect(rig.board.moment.check?.wishId != old)
        #expect(await rig.program.yeses.isEmpty)
    }

    @Test func rightBeforeTheYes() async {
        let rig = await Rig().opened().asked(.table)
        await rig.program.dies(.beforeTheYes)
        await rig.board.go().value
        #expect(rig.board.moment.isUnsure)
        #expect(rig.teller.told.count == 1)
        rig.board.reached(.starting)
        #expect(rig.board.moment.isUnsure)
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment == .writing(.nobodyWasCalled))
        #expect(rig.board.wish == .table)
        #expect(await rig.program.yeses.count == 1)
    }

    @Test func rightAfterTheYes() async {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        await rig.program.dies(.afterTheYes)
        await rig.board.go().value
        #expect(rig.board.moment.isUnsure)
        rig.board.reached(.starting)
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment.isNotProved)
        await rig.board.itIsOver().value
        #expect(rig.board.moment.isAnswered)
        #expect(rig.board.wish.isEmpty)
        #expect(rig.board.errands.count == 1)
        #expect(await rig.program.yeses.count == 1)
    }

    @Test func inTheMiddleOfACall() async throws {
        let rig = await Rig().opened().gone(.table)
        try await rig.until { $0.live?.said.count == 2 }
        await rig.program.die()
        await rig.board.look()
        #expect(rig.board.moment.live != nil)
        rig.clock.passes(4)
        await rig.board.look()
        #expect(rig.board.moment.isLost)
        #expect(rig.board.mayHangUp)
        rig.board.reached(.starting)
        #expect(rig.board.moment.isLost)
        #expect(rig.teller.told.count == 1)

        await rig.board.hangUp().value
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment.isNotProved)
        await rig.board.itIsOver().value
        guard case let .answered(errand, _) = rig.board.moment else { Issue.record("Still \(rig.board.moment)"); return }
        #expect(rig.board.wish(of: errand) == .table)
    }

    @Test func whileItHangsUp() async throws {
        let rig = await Rig().opened().gone(.table)
        try await rig.until { $0.live?.call != nil }
        await rig.program.dies(.hangingUp)
        await rig.board.hangUp().value
        #expect(rig.board.moment.isNotProved)
        rig.board.reached(.starting)
        #expect(rig.board.moment.isNotProved)
    }

    @Test func whileNobodyIsOnTheLine() async {
        let rig = await Rig().opened()
        rig.board.wish = .table
        await rig.program.die()
        await rig.board.look()
        rig.clock.passes(14)
        await rig.board.look()
        #expect(rig.board.moment == .writing(nil))
        rig.clock.passes(2)
        await rig.board.look()
        #expect(rig.board.moment == .gone(.doesNotAnswer))
        rig.board.reached(.cannotStart)
        #expect(rig.board.moment == .gone(.cannotStart))
        await rig.board.ask().value
        await rig.program.comeBack()
        await rig.board.reached(.here(rig.program)).value
        #expect(rig.board.moment.isChecking)
        #expect(rig.teller.told.isEmpty)
    }

    @Test func forEverAndThePersonLookedAtTheIPhone() async throws {
        let rig = await Rig().opened().gone(.table)
        try await rig.until { $0.live?.call != nil }
        await rig.program.die()
        rig.board.reached(.cannotStart)
        #expect(rig.board.moment.isLost)
        await rig.board.itIsOver().value
        #expect(rig.board.moment == .gone(.cannotStart))
        #expect(!rig.board.mayHangUp)
    }

    @Test func aLookFromBeforeAPressIsNotBelieved() async {
        let rig = await Rig(goesBy: false).opened().asked(.table)
        let slow = SlowProgram(rig.program)
        await rig.board.reached(.here(slow)).value
        await slow.holds()
        let look = Task { await rig.board.look() }
        while await !slow.isHolding { await Task.yield() }
        await rig.board.go().value
        #expect(rig.board.moment.live?.call != nil)
        await slow.letsGo()
        await look.value
        #expect(rig.board.moment.live?.call != nil)
    }
}

@MainActor
@Suite struct TheWordsOfThePerson {
    @Test func areThereAgainAfterQuittingAndAfterACrash() async throws {
        let folder = try Folder()
        let rig = await Rig(dataDir: folder.url).opened()
        rig.board.wish.what = "Ask for a table"
        rig.board.wish.who = "Luigi's"
        let again = Switchboard(dataDir: folder.url, teller: rig.teller)
        #expect(again.wish == Wish(who: "Luigi's", what: "Ask for a table"))
        let file = Paper.file(in: folder.url)
        #expect(try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int == 0o600)
        try Data(#"{"wish":{"who":"a","what":"b"},"aside":7,"newer":true}"#.utf8).write(to: file)
        #expect(Switchboard(dataDir: folder.url, teller: rig.teller).wish == Wish(who: "a", what: "b"))
    }

    @Test func anAnswerThatCameWhileTheAppWasClosedIsShownAndTold() async throws {
        let folder = try Folder()
        let rig = await Rig(dataDir: folder.url).opened().gone(.table)
        for _ in 0..<12 { await rig.program.step() }
        let teller = QuietTeller()
        let again = Switchboard(dataDir: folder.url, teller: teller)
        await again.reached(.here(rig.program)).value
        #expect(again.moment.isAnswered)
        #expect(teller.told.count == 1)
        #expect(again.errands.first.map(again.wish(of:)) == .table)
        await again.look()
        #expect(teller.told.count == 1)

        let nextDay = Switchboard(dataDir: folder.url, teller: teller)
        await nextDay.reached(.here(rig.program)).value
        #expect(nextDay.moment == .writing(nil))
        #expect(nextDay.errands.count == 1)
        #expect(teller.told.count == 1)
    }

    @Test func areKeptWhileASavedWishIsUsed() async throws {
        let rig = await Rig().opened()
        let board = rig.board
        let typed = Wish(what: "Something long that took me a while")
        board.wish = typed
        let dog = try #require(board.saved.first { $0.wish == .dog })
        await board.use(dog).value
        #expect(board.moment.isChecking)
        let folder = try Folder()
        let file = Paper.file(in: folder.url)
        board.back()
        #expect(board.wish == typed)
        let closed = Switchboard(dataDir: folder.url, teller: rig.teller)
        closed.wish = typed
        await closed.reached(.here(rig.program)).value
        await closed.use(dog).value
        let again = Switchboard(dataDir: folder.url, teller: rig.teller)
        #expect(again.wish == .dog)
        again.back()
        #expect(again.wish == typed)
        #expect(Paper.read(from: file).aside.isEmpty)

        await board.use(dog).value
        await board.go().value
        #expect(board.wish == typed)
        #expect(board.moment.live != nil)
    }

    @Test func aNewWishWrittenDuringACallStays() async throws {
        let rig = await Rig().opened().gone(.table)
        rig.board.wish = .dog
        #expect(!rig.board.mayAsk)
        await rig.board.ask().value
        #expect(rig.board.moment.live != nil)
        try await rig.until(\.isAnswered)
        #expect(rig.board.wish == .dog)
        await rig.board.ask().value
        #expect(rig.board.moment.isChecking)
    }

    @Test func aWishThatWaitsForTheProgramGoesOnByItself() async {
        let rig = Rig()
        rig.board.wish = .table
        await rig.board.ask().value
        #expect(rig.board.moment == .reading)
        _ = await rig.opened()
        #expect(rig.board.moment.isChecking)
        #expect(await rig.program.yeses.isEmpty)
    }

    @Test func escapeStopsTheReading() async {
        let rig = await Rig().opened()
        rig.board.wish = .table
        let asking = rig.board.ask()
        rig.board.back()
        await asking.value
        #expect(rig.board.moment == .writing(nil))
        #expect(rig.board.wish == .table)
    }
}

@MainActor
@Suite struct SavedWishes {
    @Test func aDayOfLastWeekIsAskedAgain() async throws {
        let rig = await Rig().opened()
        let dentist = try #require(rig.board.saved.first { $0.wish == .appointment })
        await rig.board.use(dentist).value
        #expect(rig.board.moment == .writing(nil))
        let part = try #require(rig.board.partToChange)
        #expect(rig.board.wish.what[part] == "next week")
        rig.board.wish.what.replaceSubrange(part, with: "tomorrow")
        #expect(rig.board.partToChange == nil)
        await rig.board.ask().value
        #expect(rig.board.moment.check?.task == "Move my appointment to tomorrow, not before 10")
        #expect(await rig.program.yeses.isEmpty)
    }

    @Test func savingAndTakingAway() async throws {
        let board = await Rig().opened().board
        #expect(await board.save(.table, as: "Friday table").value == nil)
        let saved = try #require(board.saved.first)
        #expect(saved.name == "Friday table")
        #expect(await board.save(.table, as: "").value?.words == "Give it a name with 1 to 60 letters.")
        #expect(await board.forget(saved).value == nil)
        #expect(!board.saved.contains(saved))
        board.reached(.starting)
        #expect(await board.save(.table, as: "Later").value?.code == "no_answer")
    }

    @Test func anAnswerCanBeDeletedButNoCallThatRuns() async throws {
        let rig = await Rig().opened().gone(.table)
        try await rig.until { $0.live?.call != nil }
        let running = try #require(rig.board.errands.first)
        #expect(await rig.board.delete(running).value != nil)
        try await rig.until(\.isAnswered)
        let over = try #require(rig.board.errands.first)
        #expect(await rig.board.delete(over).value == nil)
        #expect(rig.board.errands.isEmpty)
        #expect(rig.board.moment == .writing(nil))
        #expect(rig.board.wish(of: over).what == over.task)
        #expect(rig.board.wish(of: over) != .table)
    }

    @Test(arguments: [
        ("Ask for a table for 4, Friday at 7", "Friday at 7"), ("a room tonight, please", "tonight"), ("Move it to next Monday morning", "next Monday morning"),
        ("by 5:30 pm tomorrow", "by 5:30 pm tomorrow"), ("my flight on December 12", "December 12"), ("Ask if I can bring my dog", nil), ("The 7 dwarfs", nil),
    ] as [(String, String?)])
    func whichPartIsAsked(what: String, part: String?) {
        #expect(partThatChanges(in: what).map { String(what[$0]) } == part)
    }
}

/// A look that takes long: it saw the world before a press and tells it after.
private actor SlowProgram: ErrandService {
    private let program: PretendProgram
    private var isSlow = false
    private var waiting: CheckedContinuation<Void, Never>?
    var isHolding: Bool { waiting != nil }

    init(_ program: PretendProgram) { self.program = program }

    func holds() { isSlow = true }
    func letsGo() {
        waiting?.resume()
        waiting = nil
    }

    func look() async throws -> Seen {
        let seen = try await program.look()
        if isSlow {
            isSlow = false
            await withCheckedContinuation { waiting = $0 }
        }
        return seen
    }

    func read(_ wish: Wish) async throws -> WishAnswer { try await program.read(wish) }
    func pick(_ places: [Int], of wishId: String) async throws -> WishAnswer { try await program.pick(places, of: wishId) }
    func answer(_ words: String, to wishId: String) async throws -> WishAnswer { try await program.answer(words, to: wishId) }
    func go(_ wishId: String) async throws -> String { try await program.go(wishId) }
    func hangUp(_ callId: String) async -> HangUp { await program.hangUp(callId) }
    func callIsOver(_ callId: String) async throws { try await program.callIsOver(callId) }
    func forgetCall(_ callId: String) async throws { try await program.forgetCall(callId) }
    func saved() async throws -> [SavedErrand] { try await program.saved() }
    func save(_ wish: Wish, as name: String) async throws { try await program.save(wish, as: name) }
    func forget(savedId: String) async throws { try await program.forget(savedId: savedId) }
}
