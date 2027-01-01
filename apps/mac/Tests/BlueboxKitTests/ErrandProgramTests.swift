// spec/mac/index.md, "Story: Use Bluebox like any other app"; spec/call/errand.md, "Story: Say who, what and go, and read one answer"
import Darwin
import Foundation
import Testing

@testable import BlueboxKit

/// The same way over the wire, with a program in a process of its own that speaks the contract and can be killed.
@MainActor
@Suite(.serialized) struct OverTheWire {
    private let app: Folder
    private let data: Folder
    private let teller = QuietTeller()

    init() throws {
        app = try Folder()
        data = try Folder()
        try app.helpers(version: 2, words: "of the app")
    }

    private func program() throws -> Program {
        let script = try #require(Bundle.module.url(forResource: "who-what-go", withExtension: "py", subdirectory: "Fixtures"))
        let python = URL(fileURLWithPath: "/usr/bin/python3")
        let files = ProgramFiles(node: python, script: script, python: python, command: python, helpers: app.url)
        return Program(files: files, dataDir: data.url, wantedPort: anyFreePort(), restarts: Restarts(waits: [0.1, 0.1]))
    }

    private func until(_ board: Switchboard, _ isSo: (Moment) -> Bool) async throws {
        let end = Date.now.addingTimeInterval(20)
        while !isSo(board.moment) {
            guard Date.now < end else { Issue.record("It stayed at \(board.moment)"); throw CancellationError() }
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    /// A board that follows a real process, up to the check of a wish.
    private func withBoard(_ test: (Switchboard) async throws -> Void) async throws {
        let program = try program()
        let board = Switchboard(dataDir: data.url, teller: teller)
        program.start()
        let following = Task { await board.follow(program) }
        board.wish = .table
        board.ask()
        do {
            try await until(board, \.isChecking)
            try await test(board)
        } catch { Issue.record(error) }
        following.cancel()
        await following.value
        #expect(await program.stop(mayForce: true))
    }

    private func kept(_ name: String) throws -> Int {
        let kept = try JSONSerialization.jsonObject(with: Data(contentsOf: data.url.appending(path: "kept.json"))) as? [String: Any]
        return try #require(kept?[name] as? Int)
    }

    @Test func fromAWishToHangingUp() async throws {
        try await withBoard { board in
            #expect(board.moment.check?.places == [Place(name: "Luigi's Pretty Good Pizza", number: "+16155550142")])
            await board.go().value
            let live = try #require(board.moment.live)
            #expect(live.nowOnTheLine == "On hold for 2 minutes")
            #expect(live.said.first?.words == "Hi, I'm an AI, calling for Rose.")
            #expect(live.startedAt == Date(timeIntervalSince1970: 1_798_700_000))
            await board.hangUp().value
            guard case let .answered(errand, outcome) = board.moment else { Issue.record("Still \(board.moment)"); return }
            #expect(outcome == .youHungUp)
            #expect(try kept("yeses") == 1)

            #expect(await board.save(board.wish(of: errand), as: "Friday table").value == nil)
            let saved = try #require(board.saved.first)
            #expect(saved.wish == .table)
            #expect(await board.forget(saved).value == nil)
            #expect(board.saved.isEmpty)
        }
    }

    @Test func killedInTheMiddleOfACallItAsksToLookAtTheIPhone() async throws {
        try await withBoard { board in
            await board.go().value
            #expect(board.moment.live?.call != nil)
            kill(try #require(Notebook.read(from: data.url).program?.pid), SIGKILL)
            try await until(board, \.isLost)
            #expect(board.mayHangUp)
            try await until(board, \.isNotProved)
            #expect(teller.told == [.lookAtYourIPhone(who: "Luigi's Pretty Good Pizza")])
            await board.itIsOver().value
            #expect(board.moment.isAnswered)
            #expect(!board.mayHangUp)
            #expect(try kept("yeses") == 1)
        }
    }

    @Test func killedByTheYesItCallsNobodyAndKeepsTheWish() async throws {
        try await withBoard { board in
            try data.write("", to: "dies-at-go")
            await board.go().value
            #expect(board.moment.isUnsure)
            try await until(board) { $0 == .writing(.nobodyWasCalled) }
            #expect(board.wish == .table)
            #expect(try kept("yeses") == 1)
            await board.ask().value
            #expect(board.moment.isChecking)
        }
    }

    @Test func aProgramThatIsTooOldOrLockedSaysSo() async throws {
        let program = try program()
        program.start()
        while !program.runs || Home.key(in: data.url) == nil { try await Task.sleep(for: .milliseconds(20)) }
        while true {
            if case let .running(home) = program.state {
                let locked = HomeErrands(Home(address: home.address, key: "wrong"))
                await #expect(throws: HomeTrouble.refused(code: "locked", words: "")) { try await locked.look() }
                let elsewhere = HomeErrands(Home(address: home.address.appending(path: "older"), key: "a-key"))
                await #expect(throws: HomeTrouble.refused(code: "too_old", words: "")) { try await elsewhere.read(.table) }
                break
            }
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(await program.stop(mayForce: true))
        if case let .running(home) = program.state {
            await #expect(throws: HomeTrouble.noAnswer) { try await HomeErrands(home).go("wish-1") }
        }
    }

    /// Kept at every letter, so it has to be quick enough for fast fingers.
    @Test func keepingAWishTakesNoTime() throws {
        let board = Switchboard(dataDir: data.url, teller: teller)
        let began = Date.now
        for letter in 0..<200 { board.wish.what = String(repeating: "a", count: letter + 1) }
        let each = Date.now.timeIntervalSince(began) / 200
        print("one letter: \(Int(each * 1_000_000)) millionths of a second")
        #expect(each < 0.05)
    }
}
