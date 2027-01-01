// spec/mac/index.md, "Story: Get this Mac ready without Terminal / How the app sees each step"
import AVFoundation
import AppKit
import BlueboxKit
import ServiceManagement

@MainActor
final class SetUpMacDoors: SetUpDoors {
    let way = SetUpWay()
    let macName = MacState.computerName
    let canPlay: Bool
    let shortcut: String
    var tell: (SetUpNews) -> Void = { _ in }

    private let home: () -> Home?
    private let dataDir: URL
    private let listenerProgram: URL
    private let work = SoundPartWork()
    private let hearing = Hearing()
    private var facts = SetUpFacts()
    private var accountAsked = 0.0
    private var callAsked = 0.0
    private var asked: Task<Void, Never>?
    private var openedSettings = false
    private var website = "https://blueboxphone.com"
    private var listApp: String?
    private var followed: CGWindowID?
    private var player: AVAudioPlayer?

    private static let asks = "AXTrustedCheckOptionPrompt"
    private static let example = Bundle.main.url(forResource: "setup-call", withExtension: "m4a")
    private static let hello = Bundle.main.url(forResource: "setup-hello", withExtension: "m4a")

    init(dataDir: URL, listenerProgram: URL, shortcut: String = "Option Space", home: @escaping () -> Home?) {
        (self.dataDir, self.listenerProgram, self.shortcut, self.home) = (dataDir, listenerProgram, shortcut, home)
        canPlay = Self.example != nil
        if let note = SetUpNote.read(from: dataDir), note.opensOnce == true {
            try? SMAppService.mainApp.unregister()
            try? SetUpNote(wish: note.wish).write(to: dataDir)
        }
    }

    static func useOneName() {
        let pressing = Bundle.main.bundleURL.appending(path: "Contents/Helpers/bluebox-phone-ui")
        guard Bundle.main.object(forInfoDictionaryKey: "NSAudioCaptureUsageDescription") != nil, FileManager.default.isExecutableFile(atPath: pressing.path) else { return }
        setenv("BLUEBOX_TAP_OWN_ACCOUNT", "1", 1)
        setenv("BLUEBOX_PHONE_UI", pressing.path, 1)
    }

    // MARK: Looking

    func look(at step: SetUpStep?) async -> SetUpFacts {
        if step == nil || step == .account { await lookAtTheAccount() }
        let calls = SetUpMacDoors.callFlags()
        facts.macSharesCalls = calls.mac
        facts.iPhoneShares = calls.iPhone
        facts.sameAppleAccount = calls.account
        facts.saidIPhoneIsOn = Notebook.read(from: dataDir).saidIPhoneIsReady == true
        facts.mayHear = SetUpMacDoors.mayHear()
        if step == nil || step == .sound { await lookAtTheSound() }
        if step == nil || step == .pressing { facts.mayPress = await mayPress() }
        facts.isListOpen = listFrame() != nil
        facts.isInFront = NSApp.isActive
        return facts
    }

    private func lookAtTheAccount() async {
        guard SetUpDesk.now - accountAsked >= 2 else { return }
        accountAsked = SetUpDesk.now
        facts.account = await home()?.setUpAccount() ?? .noAnswer
    }

    private func lookAtTheSound() async {
        work.look()
        facts.hasSound = work.need == .nothing
        guard !facts.hasSound else { return facts.isInACall = false }
        guard SetUpDesk.now - callAsked >= 2 else { return }
        callAsked = SetUpDesk.now
        facts.isInACall = await work.callHasSound()
    }

    private func mayPress() async -> Bool {
        guard SetUpMacDoors.isTrusted(way) else { return false }
        return (try? await home()?.setUp().mayHangUp) ?? false
    }

    private static func isTrusted(_ way: SetUpWay) -> Bool {
        if #available(macOS 27.3, *), way.pressing != .pull {
            return AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionTargetBundleIdentifier as String: SetUpWay.pressedApps] as CFDictionary)
        }
        return AXIsProcessTrusted()
    }

    private static func mayHear() -> SetUpFacts.Answer {
        typealias Ask = @convention(c) (CFString, CFDictionary?) -> Int
        guard let tcc = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW), let ask = dlsym(tcc, "TCCAccessPreflight") else { return .notAsked }
        return switch unsafeBitCast(ask, to: Ask.self)("kTCCServiceAudioCapture" as CFString, nil) {
        case 0: .yes
        case 1: .no
        default: .notAsked
        }
    }

    private static func callFlags() -> (mac: Bool?, iPhone: Bool?, account: Bool?) {
        guard dlopen("/System/Library/PrivateFrameworks/TelephonyUtilities.framework/TelephonyUtilities", RTLD_NOW) != nil, let source = NSClassFromString("TUCallCapabilities") else { return (nil, nil, nil) }
        func flag(_ name: String) -> Bool? {
            typealias Ask = @convention(c) (AnyClass, Selector) -> Bool
            let selector = NSSelectorFromString(name)
            guard let method = class_getClassMethod(source, selector) else { return nil }
            return unsafeBitCast(method_getImplementation(method), to: Ask.self)(source, selector)
        }
        return (flag("isRelayCallingEnabled"), flag("supportsRelayCalling"), flag("accountsMatchForSecondaryCalling"))
    }

    // MARK: Doing

    func carryOut(_ order: SetUpOrder) {
        switch order {
        case .playCall: play(Self.example)
        case .stopCall: player?.stop()
        case .openBrowser: signIn()
        case .showPlans: go(to: "\(website)/plans")
        case .openPhone:
            listApp = way.phoneApp.id
            followed = nil
            if let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: way.phoneApp.id) { NSWorkspace.shared.open(app) }
        case .addSound: addSound()
        case .askToHear: listen(seconds: 120) { [weak self] heard in if heard { self?.tell(.heardMyself(true)) } }
        case .hearMyself:
            play(Self.hello)
            listen(seconds: 6) { [weak self] in self?.tell(.heardMyself($0)) }
        case let .openList(page):
            openedSettings = NSRunningApplication.runningApplications(withBundleIdentifier: SetUpWay.settings).isEmpty
            listApp = SetUpWay.settings
            followed = nil
            go(to: page.address)
        case .askToPress:
            listApp = SetUpWay.settings
            followed = nil
            _ = AXIsProcessTrustedWithOptions([Self.asks: true] as CFDictionary)
        case .askForThreeApps: askForThreeApps()
        case .putListAway:
            listApp = nil
            if openedSettings { NSRunningApplication.runningApplications(withBundleIdentifier: SetUpWay.settings).first?.hide() }
        case .comeBack: NSApp.activate()
        case .rememberIPhoneIsOn:
            var notebook = Notebook.read(from: dataDir)
            notebook.saidIPhoneIsReady = true
            try? notebook.write(to: dataDir)
        case let .keep(wish): try? SetUpNote(wish: wish, opensOnce: SetUpNote.read(from: dataDir)?.opensOnce).write(to: dataDir)
        case .openAfterRestart:
            guard SMAppService.mainApp.status != .enabled, (try? SMAppService.mainApp.register()) != nil else { return }
            try? SetUpNote(wish: SetUpNote.read(from: dataDir)?.wish ?? "", opensOnce: true).write(to: dataDir)
        case .look, .finish: break
        }
    }

    private func go(to address: String) { if let url = URL(string: address) { NSWorkspace.shared.open(url) } }

    private func signIn() {
        Task {
            guard let start = await home()?.startSignIn(), let url = URL(string: start.address), url.scheme == "https" else { return }
            website = "https://\(url.host() ?? "blueboxphone.com")"
            tell(.word(start.word))
            NSWorkspace.shared.open(url)
        }
    }

    private func addSound() {
        Task {
            guard work.isOffered else { return tell(.sound(.failed)) }
            await work.add()
            tell(.sound(work.state == .needsARestart || work.need == .restart ? .needsARestart : work.news))
        }
    }

    private func listen(seconds: TimeInterval, then: @escaping (Bool) -> Void) {
        asked?.cancel()
        asked = Task {
            let heard = await hearing.check(with: listenerProgram, seconds: seconds)
            if !Task.isCancelled { then(heard) }
        }
    }

    private func askForThreeApps() {
        guard #available(macOS 27.3, *) else { return }
        _ = AXIsProcessTrustedWithOptions([Self.asks: true, kAXTrustedCheckOptionTargetBundleIdentifier as String: SetUpWay.pressedApps] as CFDictionary)
    }

    // MARK: Sound that can be seen

    private func play(_ file: URL?) {
        guard let file, let next = try? AVAudioPlayer(contentsOf: file) else { return }
        next.isMeteringEnabled = true
        next.play()
        player = next
    }

    func hum(at _: Double) -> SetUpHum {
        guard let player, player.isPlaying else { return .quiet }
        player.updateMeters()
        return SetUpHum(bluebox: min(1, pow(10, Double(player.averagePower(forChannel: 0)) / 20) * 3))
    }

    // MARK: Where the other window is

    var mayShowHelper: Bool {
        let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        return front == listApp || front == Bundle.main.bundleIdentifier || front == "com.apple.UserNotificationCenter"
    }

    func listFrame() -> CGRect? {
        guard let listApp, let owner = NSRunningApplication.runningApplications(withBundleIdentifier: listApp).first, !owner.isHidden else { return nil }
        if let followed, let frame = SetUpMacDoors.frame(of: followed) { return frame }
        followed = SetUpMacDoors.windows().first { $0.owner == owner.processIdentifier && $0.layer == 0 && $0.frame.width > 300 && $0.frame.height > 200 }?.id
        return followed.flatMap(SetUpMacDoors.frame)
    }

    func questionFrame() -> CGRect? {
        guard let owner = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.UserNotificationCenter").first else { return nil }
        return SetUpMacDoors.windows().first { $0.owner == owner.processIdentifier && $0.frame.width > 200 && $0.frame.height > 100 }?.frame
    }

    private struct Seen {
        let id: CGWindowID
        let owner: Int32
        let layer: Int
        let frame: CGRect
    }

    private static func windows() -> [Seen] {
        let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return all.compactMap { one in
            guard let id = one[kCGWindowNumber as String] as? CGWindowID, let owner = one[kCGWindowOwnerPID as String] as? Int32, let layer = one[kCGWindowLayer as String] as? Int, let frame = bounds(of: one) else { return nil }
            return Seen(id: id, owner: owner, layer: layer, frame: frame)
        }
    }

    private static func frame(of window: CGWindowID) -> CGRect? {
        var list = [UnsafeRawPointer(bitPattern: UInt(window))]
        guard let ids = CFArrayCreate(nil, &list, 1, nil), let seen = (CGWindowListCreateDescriptionFromArray(ids) as? [[String: Any]])?.first, seen[kCGWindowIsOnscreen as String] as? Bool == true else { return nil }
        return bounds(of: seen)
    }

    private static func bounds(of window: [String: Any]) -> CGRect? {
        (window[kCGWindowBounds as String] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) }
    }
}
