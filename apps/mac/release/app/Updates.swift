// spec/mac/updates.md, "Story: Stay fresh without thinking about it"
// Goes into Sources/Bluebox. Written from Sparkle's public header, not compiled yet. It needs five lines around it:
// 1. Package.swift: dependencies: [.package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.11.2")], and in the target Bluebox:
//    .product(name: "Sparkle", package: "Sparkle"), linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])].
// 2. scripts/build.sh, after the program Bluebox was copied: copy Sparkle.framework from the same folder into Contents/Frameworks, with ditto.
// 3. BlueboxApp: updates.start() after program.start().
// 4. BlueboxApp.refresh(): updates.look(lineIsQuiet: line == .quiet && silentSince == nil, missionGoesOn: <a mission runs>, windowIsOpen: <the window shows>).
// 5. Menu "Bluebox": "Look for a newer one" calls updates.askNow. When updates.isReady, the menu bar says "Update now" and calls updates.goInNow.
// A build without the key for updates, such as a trial build, never looks for anything.
import AppKit
import BlueboxKit
import Sparkle

@MainActor
final class Updates: NSObject, SPUUpdaterDelegate {
    private var controller: SPUStandardUpdaterController?
    private var goIn: (() -> Void)?
    private var personSaidNow = false
    private var quietSince: Date?
    private var lastTry = Date.distantPast

    var isReady: Bool { goIn != nil }

    func start() {
        guard let key = Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") as? String, !key.isEmpty else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: self, userDriverDelegate: nil)
    }

    @objc func askNow(_ sender: Any?) { controller?.checkForUpdates(sender) }

    func goInNow() { personSaidNow = true }

    /// Comes at every look at the line. A silent program counts as a line that is not quiet.
    func look(lineIsQuiet: Bool, missionGoesOn: Bool, windowIsOpen: Bool, now: Date = .now) {
        quietSince = lineIsQuiet && !missionGoesOn ? quietSince ?? now : nil
        guard let goIn, now.timeIntervalSince(lastTry) > 60 else { return }
        let quietMinutes = Int(now.timeIntervalSince(quietSince ?? now) / 60)
        let answer = updateAnswer(lineIsQuiet: lineIsQuiet, missionGoesOn: missionGoesOn, personSaidNow: personSaidNow, windowIsOpen: windowIsOpen, quietMinutes: quietMinutes)
        guard answer == .goesInNow else { return }
        lastTry = now
        goIn()
    }

    // MARK: Asked by Sparkle

    func updater(_: SPUUpdater, willInstallUpdateOnQuit _: SUAppcastItem, immediateInstallationBlock handler: @escaping () -> Void) -> Bool {
        goIn = handler
        return true
    }

    func updater(_: SPUUpdater, shouldPostponeRelaunchForUpdate _: SUAppcastItem, untilInvokingBlock handler: @escaping () -> Void) -> Bool {
        goIn = handler
        personSaidNow = true
        return true
    }

    func allowedChannels(for _: SPUUpdater) -> Set<String> {
        UserDefaults.standard.bool(forKey: "early") ? ["early"] : []
    }
}
