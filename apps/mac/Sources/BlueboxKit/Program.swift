// spec/mac/index.md, "Story: Use Bluebox like any other app"
import Darwin
import Foundation

/// The parts of the program inside the app.
public struct ProgramFiles: Sendable {
    public let node: URL
    public let script: URL
    public let python: URL
    public let command: URL
    public let helpers: URL

    public init(contents: URL) {
        helpers = contents.appending(path: "Helpers", directoryHint: .isDirectory)
        node = helpers.appending(path: "node")
        let resources = contents.appending(path: "Resources", directoryHint: .isDirectory)
        script = resources.appending(path: "program/cli/main.js")
        python = resources.appending(path: "python/bin/python3")
        command = resources.appending(path: "bluebox")
    }

    public init(node: URL, script: URL, python: URL, command: URL, helpers: URL) {
        self.node = node
        self.script = script
        self.python = python
        self.command = command
        self.helpers = helpers
    }

    public func surroundings(from own: [String: String]) -> [String: String] {
        let kept = ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "SHELL", "__CF_USER_TEXT_ENCODING"]
        return own.filter { kept.contains($0.key) || $0.key.hasPrefix("BLUEBOX_") }.merging([
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "BLUEBOX_COMMAND": command.path,
            "BLUEBOX_VOICE_PYTHON": python.path,
            "PYTHONDONTWRITEBYTECODE": "1",
        ]) { $1 }
    }
}

@MainActor
public final class Program {
    public enum State: Equatable, Sendable {
        case starting
        case running(Home)
        case cannotStart
    }

    public private(set) var state = State.starting {
        didSet { if state != oldValue { onChange(state) } }
    }
    public var onChange: (State) -> Void = { _ in }
    public let logFile: URL

    private let files: ProgramFiles
    private let dataDir: URL
    private let wantedPort: Int?
    private var restarts: Restarts
    private var process: Process?
    private var adopted: Notebook.Program?
    private var work: Task<Void, Never>?
    private var isLeaving = false

    static let usualPort = 4290

    public init(files: ProgramFiles, dataDir: URL, wantedPort: Int?, restarts: Restarts = Restarts()) {
        self.files = files
        self.restarts = restarts
        self.dataDir = dataDir
        self.wantedPort = wantedPort
        logFile = dataDir.appending(path: "logs/mac-app.log")
    }

    /// True while a process that this app started, now or before it was opened again, is alive.
    public var runs: Bool { process?.isRunning == true || ownAdopted != nil }

    private var ownAdopted: Notebook.Program? {
        adopted.flatMap { startOfProcess($0.pid) == $0.startedAt ? $0 : nil }
    }

    public func start() {
        guard work == nil, !isLeaving else { return }
        state = .starting
        work = Task {
            await begin()
            work = nil
        }
    }

    public func tryAgain() {
        restarts.forget()
        start()
    }

    /// For a program that hangs. Only a person who looked at the iPhone may ask for it.
    public func replace() async {
        guard await stop(mayForce: true) else { return }
        isLeaving = false
        tryAgain()
    }

    /// The program that was already there, started in Terminal or by this app before, does not tell when it ends.
    public func lostTouch() {
        guard case .running = state, process == nil, ownAdopted == nil else { return }
        start()
    }

    private func begin() async {
        if let home = await alreadyRunning() {
            let before = Notebook.read(from: dataDir).program
            adopted = before.flatMap { startOfProcess($0.pid) == $0.startedAt ? $0 : nil }
            state = .running(home)
            return
        }
        do {
            try Parts(helpers: files.helpers, dataDir: dataDir).putInPlace()
            let port = try choosePort()
            let running = try launch(port: port)
            guard let home = await whenItAnswers(running, port: port) else {
                if running.isRunning { running.terminate() }
                return
            }
            state = .running(home)
        } catch {
            note("Bluebox could not start: \(error.localizedDescription)")
            state = .cannotStart
        }
    }

    private func alreadyRunning() async -> Home? {
        guard let data = try? Data(contentsOf: dataDir.appending(path: "relay.json")),
              let relay = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let address = (relay["url"] as? String).flatMap(URL.init(string:)),
              address.scheme == "http", address.host() == "127.0.0.1",
              let key = Home.key(in: dataDir) else { return nil }
        let home = Home(address: address, key: key)
        return (try? await home.line()) == nil ? nil : home
    }

    private func choosePort() throws -> Int {
        var notebook = Notebook.read(from: dataDir)
        let wishes = [wantedPort, notebook.port, Program.usualPort].compactMap(\.self)
        guard let port = wishes.first(where: isPortFree) ?? anyFreePort() else { throw POSIXError(.EADDRINUSE) }
        notebook.port = port
        try notebook.write(to: dataDir)
        return port
    }

    private func launch(port: Int) throws -> Process {
        let log = try openLog()
        let next = Process()
        next.executableURL = files.node
        next.arguments = [files.script.path, "serve", "--port", String(port), "--data-dir", dataDir.path]
        next.environment = files.surroundings(from: ProcessInfo.processInfo.environment)
        next.currentDirectoryURL = dataDir
        next.standardInput = FileHandle.nullDevice
        next.standardOutput = log
        next.standardError = log
        next.terminationHandler = { [weak self] ended in
            Task { @MainActor in self?.hasEnded(ended) }
        }
        try next.run()
        process = next
        var notebook = Notebook.read(from: dataDir)
        notebook.program = startOfProcess(next.processIdentifier).map { Notebook.Program(pid: next.processIdentifier, startedAt: $0) }
        try notebook.write(to: dataDir)
        return next
    }

    private func whenItAnswers(_ running: Process, port: Int) async -> Home? {
        guard let address = URL(string: "http://127.0.0.1:\(port)") else { return nil }
        let until = Date.now.addingTimeInterval(60)
        while running.isRunning, !isLeaving, Date.now < until {
            if let key = Home.key(in: dataDir) {
                let home = Home(address: address, key: key)
                if (try? await home.line()) != nil { return home }
            }
            try? await Task.sleep(for: .milliseconds(250))
        }
        return nil
    }

    private func hasEnded(_ ended: Process) {
        guard ended === process else { return }
        process = nil
        if isLeaving { return }
        note("The program ended with \(ended.terminationStatus).")
        state = .starting
        let next = restarts.next(endedAt: .now)
        Task {
            if case let .again(after) = next { try? await Task.sleep(for: .seconds(after)) }
            await work?.value
            if isLeaving { return }
            if next == .givesUp { state = .cannotStart } else { start() }
        }
    }

    /// The program itself waits for the end of a call before it goes, and still answers. As long as it names a call, it is never forced.
    public func stop(mayForce: Bool, patience: TimeInterval = 20) async -> Bool {
        isLeaving = true
        await work?.value
        guard let pid = process?.processIdentifier ?? ownAdopted?.pid else { return true }
        kill(pid, SIGTERM)
        if await isGone(within: patience) { return true }
        if mayForce, await namesNoCall() {
            kill(pid, SIGKILL)
            if await isGone(within: 5) { return true }
        }
        isLeaving = false
        return false
    }

    private func namesNoCall() async -> Bool {
        guard case let .running(home) = state, let line = try? await home.line() else { return true }
        return line == .quiet
    }

    private func isGone(within seconds: TimeInterval) async -> Bool {
        let until = Date.now.addingTimeInterval(seconds)
        while runs, Date.now < until { try? await Task.sleep(for: .milliseconds(100)) }
        return !runs
    }

    private func openLog() throws -> FileHandle {
        let folder = logFile.deletingLastPathComponent()
        try makePrivateFolder(folder)
        let files = FileManager.default
        if let size = try? files.attributesOfItem(atPath: logFile.path)[.size] as? Int, size > 1_000_000 {
            let before = folder.appending(path: "mac-app.before.log")
            try? files.removeItem(at: before)
            try files.moveItem(at: logFile, to: before)
        }
        if !files.fileExists(atPath: logFile.path) {
            files.createFile(atPath: logFile.path, contents: nil, attributes: [.posixPermissions: 0o600])
        }
        let log = try FileHandle(forWritingTo: logFile)
        try log.seekToEnd()
        return log
    }

    private func note(_ words: String) {
        guard let log = try? openLog() else { return }
        try? log.write(contentsOf: Data("[\(Date.now.ISO8601Format())] \(words)\n".utf8))
        try? log.close()
    }
}
