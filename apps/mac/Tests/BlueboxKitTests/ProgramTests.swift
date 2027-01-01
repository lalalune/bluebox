// spec/mac/index.md, "Story: Use Bluebox like any other app"
import Darwin
import Foundation
import Testing

@testable import BlueboxKit

private struct TookTooLong: Error {}

@MainActor
private func until(_ seconds: TimeInterval = 20, _ isSo: () async -> Bool) async throws {
    let end = Date.now.addingTimeInterval(seconds)
    while await !isSo() {
        if Date.now > end { throw TookTooLong() }
        try await Task.sleep(for: .milliseconds(50))
    }
}

private let call = #"{"mode":"live","call":{"calls":[{"callId":"call-1","destination":"+14155550123","mode":"MacContinuity","status":"CallLive"}]},"metadata":{}}"#

@MainActor
@Suite(.serialized) struct TheProgram {
    private let app: Folder
    private let data: Folder

    init() throws {
        app = try Folder()
        data = try Folder()
        try app.helpers(version: 2, words: "of the app")
    }

    private func program(port: Int? = nil) throws -> Program {
        let standIn = try #require(Bundle.module.url(forResource: "stand-in", withExtension: "py", subdirectory: "Fixtures"))
        let python = URL(fileURLWithPath: "/usr/bin/python3")
        let files = ProgramFiles(node: python, script: standIn, python: python, command: python, helpers: app.url)
        return Program(files: files, dataDir: data.url, wantedPort: port ?? anyFreePort(), restarts: Restarts(waits: [0.1, 0.1]))
    }

    private func home(_ program: Program) -> Home? {
        if case let .running(home) = program.state { home } else { nil }
    }

    private func pid() -> Int32 { Notebook.read(from: data.url).program?.pid ?? 0 }

    @Test func itStartsComesBackAndStops() async throws {
        let program = try program()
        program.start()
        try await until { home(program) != nil }
        let first = pid()
        let address = home(program)?.address
        #expect(program.runs)
        kill(first, SIGKILL)
        try await until { program.state == .starting }
        try await until { home(program) != nil }
        #expect(pid() != first)
        #expect(home(program)?.address == address)
        let second = pid()
        #expect(await program.stop(mayForce: false))
        #expect(startOfProcess(second) == nil)
    }

    @Test func itGivesUpWhenItNeverWorksAndTriesAgainWhenAsked() async throws {
        try data.write("", to: "broken")
        let program = try program()
        program.start()
        try await until { program.state == .cannotStart }
        try FileManager.default.removeItem(at: data.url.appending(path: "broken"))
        program.tryAgain()
        try await until { home(program) != nil }
        #expect(await program.stop(mayForce: false))
    }

    @Test func aCallOnTheLineKeepsItAlive() async throws {
        let program = try program()
        program.start()
        try await until { home(program) != nil }
        let running = pid()
        try data.write(call, to: "say.json")
        #expect(try await home(program)?.line().call?.id == "call-1")
        #expect(await !program.stop(mayForce: false, patience: 0.5))
        #expect(await !program.stop(mayForce: true, patience: 0.5))
        #expect(startOfProcess(running) != nil)
        try FileManager.default.removeItem(at: data.url.appending(path: "say.json"))
        try await until { startOfProcess(running) == nil }
        try await until { home(program) != nil && pid() != running }
        #expect(await program.stop(mayForce: false))
    }

    @Test func aRunningOneIsUsedAndStoppedOnlyIfItIsOurs() async throws {
        let first = try program()
        first.start()
        try await until { home(first) != nil }
        let running = pid()

        let openedAgain = try program()
        openedAgain.start()
        try await until { home(openedAgain) != nil }
        #expect(home(openedAgain) == home(first))
        #expect(openedAgain.runs)

        var notebook = Notebook.read(from: data.url)
        notebook.program = nil
        try notebook.write(to: data.url)
        let guest = try program()
        guest.start()
        try await until { home(guest) != nil }
        #expect(!guest.runs)
        #expect(await guest.stop(mayForce: true))
        #expect(startOfProcess(running) != nil)

        #expect(await openedAgain.stop(mayForce: false))
        #expect(startOfProcess(running) == nil)
        _ = await first.stop(mayForce: true)
    }

    @Test func aTakenPortIsLeftAlone() async throws {
        let taken = try #require(anyFreePort())
        let other = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(other) }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = in_port_t(taken).bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let isListening = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(other, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 && listen(other, 1) == 0 }
        }
        try #require(isListening)
        #expect(!isPortFree(taken))
        var notebook = Notebook()
        notebook.port = anyFreePort()
        try notebook.write(to: data.url)
        let program = try program(port: taken)
        program.start()
        try await until { home(program) != nil }
        #expect(home(program)?.address.port == notebook.port)
        #expect(await program.stop(mayForce: false))
    }

    @Test func itsSurroundingsHoldNoSecretsOfTheTerminal() {
        let files = ProgramFiles(contents: URL(fileURLWithPath: "/Applications/Bluebox.app/Contents"))
        let given = files.surroundings(from: ["HOME": "/Users/ann", "PATH": "/evil", "OPENAI_API_KEY": "x", "NODE_OPTIONS": "--inspect", "BLUEBOX_CLOUD": "y"])
        #expect(given == [
            "HOME": "/Users/ann",
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "BLUEBOX_CLOUD": "y",
            "BLUEBOX_COMMAND": "/Applications/Bluebox.app/Contents/Resources/bluebox",
            "BLUEBOX_VOICE_PYTHON": "/Applications/Bluebox.app/Contents/Resources/python/bin/python3",
            "PYTHONDONTWRITEBYTECODE": "1",
        ])
    }
}

@MainActor
@Suite struct TheRealProgram {
    nonisolated static let app = ProcessInfo.processInfo.environment["BLUEBOX_APP"].map { URL(fileURLWithPath: $0) }
    nonisolated static let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../..").standardizedFileURL

    private func putCall(_ id: String, owner: Int32, in data: URL, files: ProgramFiles) throws {
        let script = try #require(Bundle.module.url(forResource: "put-call", withExtension: "mjs", subdirectory: "Fixtures"))
        let put = Process()
        put.executableURL = files.node
        put.arguments = [script.path, Self.root.path, data.path, id, String(owner)]
        try put.run()
        put.waitUntilExit()
        #expect(put.terminationStatus == 0)
    }

    @Test(.enabled(if: app != nil, "Name a built app in BLUEBOX_APP")) func itTellsWhetherACallIsOnTheLine() async throws {
        let app = try #require(Self.app)
        let data = try Folder()
        let files = ProgramFiles(contents: app.appending(path: "Contents"))
        let program = Program(files: files, dataDir: data.url, wantedPort: anyFreePort())
        program.start()
        try await until(60) { if case .running = program.state { true } else { false } }
        guard case let .running(home) = program.state else { return }
        #expect(try await home.line() == .quiet)

        try putCall("call-1", owner: ProcessInfo.processInfo.processIdentifier, in: data.url, files: files)
        #expect(try await home.line() == .onThePhone(PhoneCall(id: "call-1", number: "+14155550123", name: "")))

        try putCall("call-1", owner: 99_999_999, in: data.url, files: files)
        #expect(try await home.line() == .maybeOnThePhone(PhoneCall(id: "call-1", number: "+14155550123", name: "")))
        #expect(await program.stop(mayForce: false))
    }
}
