// spec/mac/index.md, "Story: Use Bluebox like any other app"
import AppKit
import BlueboxKit
import SwiftUI

@MainActor
final class BlueboxApp: NSObject, NSApplicationDelegate {
    private let launch: Launch
    private let program: Program
    private let readiness: Readiness
    private let menuBar = MenuBar()
    private let window = MainWindow()

    private var line = Line.quiet
    private var silentSince: Date?
    private var isGettingReady = false
    private var isLeaving = false
    private var keepsLooking: (any NSObjectProtocol)?
    private var keepsAwake: (any NSObjectProtocol)?
    private var stopSignal: (any DispatchSourceSignal)?

    init(launch: Launch) {
        self.launch = launch
        let files = ProgramFiles(contents: Bundle.main.bundleURL.appending(path: "Contents", directoryHint: .isDirectory))
        program = Program(files: files, dataDir: launch.dataDir, wantedPort: launch.port)
        readiness = Readiness(dataDir: launch.dataDir, listenerProgram: Parts(helpers: files.helpers, dataDir: launch.dataDir).listenerProgram)
        super.init()
    }

    func applicationDidFinishLaunching(_: Notification) {
        NSApp.mainMenu = makeMainMenu(getReady: #selector(getReady), licenses: #selector(showLicenses), reload: #selector(reload), target: self)
        guard isPlaceToStay(Bundle.main.bundleURL) else { return askToMoveTheApp() }
        connectMenuBar()
        listenForStop()
        program.onChange = { [weak self] state in self?.programChanged(state) }
        readiness.onChange = { [weak self] in self?.refresh() }
        window.onClose = { [weak self] in self?.closeGettingReady() }
        keepsLooking = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "The menu shows at once when a call begins")
        program.start()
        refresh()
        if launch.picture != nil { window.openBehindOthers() } else if !wasOpenedByTheMac { window.open() }
        Task { await keepLooking() }
    }

    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows _: Bool) -> Bool {
        window.open()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }

    private var wasOpenedByTheMac: Bool {
        let event = NSAppleEventManager.shared().currentAppleEvent
        return event?.eventID == kAEOpenApplication && event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
    }

    private var home: Home? {
        if case let .running(home) = program.state { home } else { nil }
    }

    // MARK: What is going on

    private func programChanged(_ state: Program.State) {
        silentSince = nil
        readiness.home = home
        guard case .running = state else { return refresh() }
        Task {
            await lookAtTheLine()
            await readiness.look()
            if readiness.facts.openStep != nil, Notebook.read(from: launch.dataDir).gettingReadyLater != true { startGettingReady() }
            refresh()
            await takePicture()
        }
    }

    private func keepLooking() async {
        while !Task.isCancelled {
            await lookAtTheLine()
            try? await Task.sleep(for: .seconds(line == .quiet ? 2 : 1))
        }
    }

    private func lookAtTheLine() async {
        guard let home else { return }
        if let now = try? await home.line() {
            line = now
            silentSince = nil
        } else {
            silentSince = silentSince ?? .now
            if silentFor > 8 { program.lostTouch() }
        }
        refresh()
    }

    private var silentFor: TimeInterval { silentSince.map { Date.now.timeIntervalSince($0) } ?? 0 }

    private func refresh() {
        let state: ProgramState = switch program.state {
        case .starting: .starting
        case .running: .running
        case .cannotStart: .cannotStart
        }
        menuBar.show(Mood(program: state, line: line, silentFor: silentFor, isReady: readiness.facts.openStep == nil), line)
        keepAwake(line != .quiet)
        showWhatFits()
    }

    private func showWhatFits() {
        switch program.state {
        case .starting:
            window.show(.waiting) { WaitingView() }
        case .cannotStart:
            window.show(.trouble) {
                TroubleView(tryAgain: { [program] in program.tryAgain() }, showWhatHappened: { [program] in NSWorkspace.shared.open(program.logFile) })
            }
        case let .running(home):
            if isGettingReady, line == .quiet {
                window.show(.gettingReady) {
                    GetReadyView(readiness: readiness) { [weak self] in self?.finishGettingReady() }
                }
            } else {
                window.show(.page(home)) { EmptyView() }
            }
        }
    }

    private func keepAwake(_ isOnThePhone: Bool) {
        if isOnThePhone, keepsAwake == nil {
            keepsAwake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleSystemSleepDisabled], reason: "A phone call is on the line")
        } else if !isOnThePhone, let token = keepsAwake {
            ProcessInfo.processInfo.endActivity(token)
            keepsAwake = nil
        }
    }

    // MARK: Getting ready

    @objc private func getReady() {
        startGettingReady()
        readiness.hearAgainQuietly()
        window.open()
        refresh()
    }

    private func startGettingReady() {
        isGettingReady = true
        readiness.watch()
    }

    private func closeGettingReady() {
        readiness.stopWatching()
        isGettingReady = false
    }

    private func finishGettingReady() {
        var notebook = Notebook.read(from: launch.dataDir)
        notebook.gettingReadyLater = readiness.facts.openStep != nil
        try? notebook.write(to: launch.dataDir)
        closeGettingReady()
        refresh()
    }

    // MARK: The menu

    private func connectMenuBar() {
        menuBar.open = { [weak self] in self?.window.open() }
        menuBar.getReady = { [weak self] in self?.getReady() }
        menuBar.tryAgain = { [weak self] in Task { await self?.tryAgain() } }
        menuBar.hangUp = { [weak self] in Task { await self?.hangUp() } }
        menuBar.opensWithTheMac = { [readiness] in readiness.opensWithTheMac }
        menuBar.setOpensWithTheMac = { [readiness] in readiness.setOpensWithTheMac($0) }
    }

    @discardableResult
    private func hangUp() async -> Bool {
        guard let home, let call = line.call else { return line == .quiet }
        let answer = await home.hangUp(call.id)
        await lookAtTheLine()
        if answer == .closed, line == .quiet { return true }
        window.open()
        await tell(
            "Please look at your iPhone now",
            "Bluebox can't tell if the call with \(call.who) has ended. If you still see it on your iPhone, press the red button there."
        )
        return false
    }

    @objc private func reload() { window.pages.reload() }

    @objc private func showLicenses() {
        if let file = Bundle.main.url(forResource: "licenses", withExtension: "txt") { NSWorkspace.shared.open(file) }
    }

    // MARK: Leaving

    private func listenForStop() {
        signal(SIGTERM, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { [weak self] in MainActor.assumeIsolated { self?.leave() } }
        source.resume()
        stopSignal = source
    }

    /// Quitting waits for the program, and a wait that begins inside a queued task would block all others.
    private func leave() {
        NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
    }

    func applicationShouldTerminate(_: NSApplication) -> NSApplication.TerminateReply {
        if isLeaving || !isPlaceToStay(Bundle.main.bundleURL) { return .terminateNow }
        Task {
            let now = try? await home?.line()
            let answer = mayQuit(now: now, before: line, couldHoldACall: program.runs && home != nil)
            if let now { line = now }
            let goes = answer == .quit ? await program.stop(mayForce: true) : false
            isLeaving = goes
            NSApp.reply(toApplicationShouldTerminate: goes)
            if !goes { await explain(answer) }
        }
        return .terminateLater
    }

    private func explain(_ answer: QuitAnswer) async {
        refresh()
        window.open()
        switch answer {
        case .quit:
            await tell("Bluebox is still busy", "It did not stop in time. Wait a moment, then quit again.")
        case let .hangUpFirst(call):
            let choice = await tell("Bluebox is in a call with \(call.who)", "It can't quit while somebody is on the line.", "Hang up and quit", "Go on with the call")
            if choice == .alertFirstButtonReturn, await hangUp() { leave() }
        case let .settleFirst(call):
            await tell("Please look at your iPhone first", "The call with \(call.who) may still be on the line. In the window, say if it is over. Then Bluebox can quit.")
        case let .personLooks(call):
            guard await iPhoneShowsNoCall(call, then: "Quit"), await program.stop(mayForce: true) else { return }
            isLeaving = true
            leave()
        }
    }

    private func iPhoneShowsNoCall(_ call: PhoneCall?, then: String) async -> Bool {
        await tell(
            "Bluebox does not answer",
            "It can't tell if \(call.map { "the call with \($0.who)" } ?? "a call") is over. Look at your iPhone. If you see a call there, press the red button.",
            "My iPhone shows no call. \(then)",
            "Not now"
        ) == .alertFirstButtonReturn
    }

    private func tryAgain() async {
        guard case .running = program.state else { return program.tryAgain() }
        window.open()
        if await iPhoneShowsNoCall(line.call, then: "Start again") { await program.replace() }
    }

    @discardableResult
    private func tell(_ title: String, _ words: String, _ buttons: String...) async -> NSApplication.ModalResponse {
        await window.ask(question(title, words, buttons))
    }

    private func question(_ title: String, _ words: String, _ buttons: [String]) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = words
        for button in buttons { alert.addButton(withTitle: button) }
        return alert
    }

    private func askToMoveTheApp() {
        NSApp.activate()
        question("Put Bluebox into your Applications folder first", "Pull the Bluebox icon onto the Applications folder. Then open Bluebox there.", ["OK"]).runModal()
        leave()
    }

    private func takePicture() async {
        guard let file = launch.picture else { return }
        try? await Task.sleep(for: .seconds(3))
        try? await window.picture()?.write(to: file)
    }
}
