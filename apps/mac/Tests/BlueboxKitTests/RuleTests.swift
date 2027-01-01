// spec/mac/index.md, "Story: Use Bluebox like any other app"
import Foundation
import Testing

@testable import BlueboxKit

private let mom = PhoneCall(id: "call-1", number: "+14155550123", name: "Mom")

private func snapshot(status: String, mode: String = "MacContinuity", end: String? = nil, names: [String: String] = [:]) throws -> Data {
    try JSONSerialization.data(withJSONObject: [
        "mode": "live",
        "call": ["calls": [["callId": "call-1", "destination": "+14155550123", "mode": mode, "status": status]]],
        "metadata": ["names": names, "callEnds": end.map { ["call-1": $0] } ?? [:]],
    ] as [String: Any])
}

@Suite struct TheLine {
    @Test(arguments: ["CallPrepared", "CallCompleted", "CallEnded", "CallFailed", "CallKilled"])
    func aCallThatHasNotBegunOrIsOverIsQuiet(status: String) throws {
        #expect(try readLine(snapshot(status: status)) == .quiet)
    }

    @Test(arguments: ["CallArming", "CallArmed", "CallLive", "SomethingNewer"])
    func everyOtherStateCountsAsACall(status: String) throws {
        #expect(try readLine(snapshot(status: status, names: ["+14155550123": "Mom"])) == .onThePhone(mom))
    }

    @Test func aRehearsalIsNoPhoneCall() throws {
        #expect(try readLine(snapshot(status: "CallLive", mode: "Rehearsal")) == .quiet)
    }

    @Test func anUnprovedHangUpComesBeforeEverythingElse() throws {
        let line = try readLine(snapshot(status: "CallLive", end: "MaybeOnTheLine"))
        #expect(line == .maybeOnThePhone(PhoneCall(id: "call-1", number: "+14155550123", name: "")))
        #expect(line.call?.who == "+14155550123")
    }

    @Test(arguments: ["{}", "[]", "nothing", #"{"mode":"live"}"#])
    func anythingElseIsNoAnswer(words: String) {
        #expect(throws: (any Error).self) { try readLine(Data(words.utf8)) }
    }
}

// spec/mac/index.md, "Story: Use Bluebox like any other app / Bluebox never quits while a call may still be on the line"
@Suite struct Quitting {
    @Test func onlyAQuietLineLetsItQuit() {
        for before in [Line.quiet, .onThePhone(mom), .maybeOnThePhone(mom)] {
            #expect(mayQuit(now: .quiet, before: before, couldHoldACall: true) == .quit)
            #expect(mayQuit(now: .onThePhone(mom), before: before, couldHoldACall: true) == .hangUpFirst(mom))
            #expect(mayQuit(now: .maybeOnThePhone(mom), before: before, couldHoldACall: true) == .settleFirst(mom))
        }
    }

    @Test func withoutAnAnswerAPersonLooksAtTheIPhone() {
        #expect(mayQuit(now: nil, before: .quiet, couldHoldACall: true) == .personLooks(nil))
        #expect(mayQuit(now: nil, before: .onThePhone(mom), couldHoldACall: false) == .personLooks(mom))
        #expect(mayQuit(now: nil, before: .maybeOnThePhone(mom), couldHoldACall: false) == .personLooks(mom))
        #expect(mayQuit(now: nil, before: .quiet, couldHoldACall: false) == .quit)
    }
}

// spec/mac/index.md, "Story: Use Bluebox like any other app / Bluebox comes back by itself, but not for ever"
@Suite struct ComingBack {
    @Test func itWaitsLongerEachTimeAndThenGivesUp() {
        var restarts = Restarts()
        let start = Date(timeIntervalSince1970: 0)
        let nexts = (0..<6).map { restarts.next(endedAt: start.addingTimeInterval(Double($0) * 10)) }
        #expect(nexts == [.again(after: 1), .again(after: 2), .again(after: 5), .again(after: 10), .again(after: 20), .givesUp])
    }

    @Test func fiveCalmMinutesAreANewBeginning() {
        var restarts = Restarts()
        let start = Date(timeIntervalSince1970: 0)
        for _ in 0..<5 { _ = restarts.next(endedAt: start) }
        #expect(restarts.next(endedAt: start.addingTimeInterval(301)) == .again(after: 1))
    }
}

// spec/mac/index.md, "Story: Use Bluebox like any other app / The menu says what is going on"
@Suite struct TheMenu {
    private func mood(_ program: ProgramState, _ line: Line, silent: TimeInterval = 0, isReady: Bool = true) -> Mood {
        Mood(program: program, line: line, silentFor: silent, isReady: isReady)
    }

    @Test func aCallThatMayBeOnTheLineIsAlwaysSaidFirst() {
        for program in [ProgramState.starting, .running, .cannotStart] {
            let now = mood(program, .maybeOnThePhone(mom), silent: 99, isReady: false)
            #expect(now == .maybeOnThePhone("Mom"))
            #expect(now.needsYou)
            #expect(now.words == "Needs you: look if the call with Mom is over")
        }
    }

    @Test func itSaysWhatIsGoingOn() {
        #expect(mood(.starting, .quiet).words == "Bluebox is starting")
        #expect(mood(.running, .quiet).words == "Bluebox is running")
        #expect(mood(.running, .onThePhone(mom), isReady: false).words == "In a call with Mom")
        #expect(mood(.running, .quiet, isReady: false) == .notReady)
        #expect(mood(.running, .quiet, silent: 16) == .doesNotAnswer)
        #expect(mood(.cannotStart, .onThePhone(mom)) == .cannotStart)
        #expect(!mood(.running, .quiet).needsYou)
    }
}

// spec/mac/index.md, "Story: Use Bluebox like any other app / The window shows only pages of this Mac, and no link can dial"
@Suite struct TheWindow {
    private func goes(_ address: String) throws -> Way {
        try way(to: #require(URL(string: address)), from: #require(URL(string: "http://127.0.0.1:4290")))
    }

    @Test func onlyThisMacsPagesStayInside() throws {
        #expect(try goes("http://127.0.0.1:4290/set-up") == .inTheWindow)
        #expect(try goes("https://blueboxphone.com/calls?to=key") == .inTheBrowser)
        #expect(try goes("mailto:help@blueboxphone.com") == .inTheBrowser)
    }

    @Test(arguments: ["tel:+14155550123", "facetime-audio://+14155550123", "http://127.0.0.1:4291/", "http://example.com/", "file:///etc/hosts", "x-apple.systempreferences:com.apple.preference"])
    func nothingElseIsOpened(address: String) throws {
        #expect(try goes(address) == .nowhere)
    }

    @Test func aDiskImageIsNoPlaceToStay() {
        #expect(isPlaceToStay(URL(fileURLWithPath: "/Applications/Bluebox.app")))
        #expect(!isPlaceToStay(URL(fileURLWithPath: "/Volumes/Bluebox/Bluebox.app")))
        #expect(!isPlaceToStay(URL(fileURLWithPath: "/private/var/folders/x/T/AppTranslocation/1/d/Bluebox.app")))
    }
}

// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
@Suite struct GettingReady {
    @Test func oneStepIsOpenAtATime() {
        var facts = ReadyFacts()
        #expect(facts.openStep == .iPhoneCalls)
        facts.iPhoneCalls = true
        facts.speaking = true
        #expect(facts.openStep == .soundTool)
        facts.soundTool = true
        #expect(facts.openStep == .hearing)
        facts.hearing = true
        #expect(facts.openStep == .hangingUp)
        facts.hangingUp = true
        #expect(facts.openStep == nil)
        facts.soundTool = false
        #expect(facts.openStep == .soundTool)
    }

    @Test func theDataFolderIsTheUsualOneUnlessAnotherIsNamed() {
        let home = URL(fileURLWithPath: "/Users/ann", isDirectory: true)
        #expect(Launch(arguments: ["Bluebox"], homeDir: home).dataDir.path == "/Users/ann/.bluebox")
        let named = Launch(arguments: ["Bluebox", "--data-dir", "/tmp/a", "--port", "5460"], homeDir: home)
        #expect(named.dataDir.path == "/tmp/a")
        #expect(named.port == 5460)
        #expect(Launch(arguments: ["Bluebox", "--port", "99999"], homeDir: home).port == nil)
    }
}
