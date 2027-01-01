// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import AVFoundation
import AppKit
import BlueboxKit
import Observation
import ServiceManagement

@MainActor
@Observable
final class Readiness {
    enum Hint {
        case none
        case lookAtTheSetting
        case lookAtTheHelper
        case answerTheQuestion
        case nothingHeard
        case didNotOpen
    }

    private(set) var facts: ReadyFacts
    private(set) var hint = Hint.none
    private(set) var isListening = false
    private(set) var opened: Set<ReadyStep> = []
    private(set) var opensWithTheMac = SMAppService.mainApp.status == .enabled
    let computerName = MacState.computerName

    @ObservationIgnored var home: Home?
    @ObservationIgnored var onChange: () -> Void = {}
    @ObservationIgnored private let dataDir: URL
    @ObservationIgnored private let listenerProgram: URL
    @ObservationIgnored private let hearing = Hearing()
    @ObservationIgnored private var hasAskedTheHelper = false
    @ObservationIgnored private var watching: Task<Void, Never>?
    @ObservationIgnored private var listening: Task<Void, Never>?

    init(dataDir: URL, listenerProgram: URL, facts: ReadyFacts = ReadyFacts()) {
        self.facts = facts
        self.dataDir = dataDir
        self.listenerProgram = listenerProgram
    }

    func look() async {
        let notebook = Notebook.read(from: dataDir)
        var now = facts
        now.iPhoneCalls = MacState.mayUseTheIPhone() == true || notebook.saidIPhoneIsReady == true
        now.soundTool = MacState.hasSoundTool()
        now.speaking = MacState.microphone == .authorized
        now.hearing = notebook.hasHeard == true
        opensWithTheMac = SMAppService.mainApp.status == .enabled
        if [nil, .hangingUp].contains(facts.openStep) || !hasAskedTheHelper, let home, let report = try? await home.setUp() {
            hasAskedTheHelper = true
            now.hangingUp = report.mayHangUp
        }
        guard now != facts else { return }
        if now.openStep != facts.openStep { hint = .none }
        facts = now
        onChange()
    }

    func watch() {
        guard watching == nil else { return }
        watching = Task {
            while !Task.isCancelled {
                await look()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    func stopWatching() {
        watching?.cancel()
        watching = nil
        listening?.cancel()
        isListening = false
        hearing.stop()
    }

    func setOpensWithTheMac(_ wanted: Bool) {
        do {
            if wanted { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            SMAppService.openSystemSettingsLoginItems()
        }
        if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
        opensWithTheMac = SMAppService.mainApp.status == .enabled
    }

    func openFaceTime() {
        opened.insert(.iPhoneCalls)
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.FaceTime") else { return }
        NSWorkspace.shared.open(app)
    }

    func saidIPhoneIsReady() {
        remember { $0.saidIPhoneIsReady = true }
    }

    func openSoundToolPage() {
        opened.insert(.soundTool)
        go(to: "https://existential.audio/blackhole/")
    }

    func askToSpeak() {
        opened.insert(.speaking)
        guard MacState.microphone == .notDetermined else { return openPrivacy("Privacy_Microphone") }
        hint = .answerTheQuestion
        Task {
            _ = await AVCaptureDevice.requestAccess(for: .audio)
            hint = MacState.microphone == .denied ? .lookAtTheSetting : .none
            await look()
        }
    }

    func tryToHear(again: Bool) {
        opened.insert(.hearing)
        listening?.cancel()
        isListening = true
        hint = again ? .none : .answerTheQuestion
        listening = Task {
            let heard = await hearing.check(with: listenerProgram, seconds: again ? 5 : 60)
            if Task.isCancelled { return }
            isListening = false
            hint = heard ? .none : .nothingHeard
            if heard { remember { $0.hasHeard = true } }
        }
    }

    func hearAgainQuietly() {
        guard facts.hearing, !isListening else { return }
        isListening = true
        listening = Task {
            let heard = await hearing.check(with: listenerProgram, seconds: 5)
            if Task.isCancelled { return }
            isListening = false
            if !heard { remember { $0.hasHeard = false } }
        }
    }

    func openHearingSetting() {
        openPrivacy("Privacy_AudioCapture")
    }

    func openHangingUpSetting(helperIsMissing: Bool) {
        opened.insert(.hangingUp)
        guard let home else { return hint = .didNotOpen }
        Task {
            do {
                try await home.openSetting(helperIsMissing ? "reveal-helper" : "accessibility")
                hint = helperIsMissing ? .lookAtTheHelper : .lookAtTheSetting
            } catch {
                hint = .didNotOpen
            }
        }
    }

    private func remember(_ change: (inout Notebook) -> Void) {
        var notebook = Notebook.read(from: dataDir)
        change(&notebook)
        try? notebook.write(to: dataDir)
        Task { await look() }
    }

    private func openPrivacy(_ pane: String) {
        hint = .lookAtTheSetting
        go(to: "x-apple.systempreferences:com.apple.preference.security?\(pane)")
    }

    private func go(to address: String) {
        if let url = URL(string: address) { NSWorkspace.shared.open(url) }
    }
}
