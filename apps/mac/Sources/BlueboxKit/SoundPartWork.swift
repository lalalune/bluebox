// spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
import Foundation
import Observation

@MainActor
@Observable
public final class SoundPartWork {
    public enum State: Equatable, Sendable {
        case resting
        case working
        case inACall(String)
        case noAnswer
        case failed
        case needsARestart
    }

    public private(set) var state = State.resting
    public private(set) var need: SoundNeed
    @ObservationIgnored public private(set) var news = SetUpNews.Sound.notNow
    @ObservationIgnored public var hasOwnCall: () async -> Bool = { false }

    @ObservationIgnored private let part: SoundPart
    @ObservationIgnored private let devices: () -> [String]
    @ObservationIgnored private let ask: (SoundChange, String?) async -> SoundAnswer
    @ObservationIgnored private let patience: Duration

    public convenience init() {
        let part = SoundPart.ofThisApp
        self.init(part: part, devices: SoundService.names, ask: part.ask(for:whileRecording:), patience: .seconds(15))
    }

    init(part: SoundPart, devices: @escaping () -> [String], ask: @escaping (SoundChange, String?) async -> SoundAnswer, patience: Duration) {
        (self.part, self.devices, self.ask, self.patience) = (part, devices, ask, patience)
        need = part.need(devices: devices())
    }

    public var isThere: Bool { part.isThere }
    public var isOffered: Bool { SoundPart.isOffered || isThere }

    public func look() {
        guard state != .working else { return }
        let now = part.need(devices: devices())
        if now != need { (need, state) = (now, .resting) }
    }

    public func add() async {
        guard state != .working else { return }
        look()
        let use = await use()
        switch SoundPart.press(need, use) {
        case .hasNothingToDo: rest(after: .done)
        case .waitsForTheEndOfTheCall: rest(after: use == .noAnswer ? .noAnswer : .inACall, use)
        case .asksForThePassword:
            state = .working
            let answer = await ask(.add, use.recorder)
            if answer == .done { await waitForIt() }
            rest(after: answer, answer == .inACall ? await self.use() : use)
        }
    }

    public func remove() async -> (title: String, words: String)? {
        guard state != .working else { return nil }
        let use = await use()
        if case .call = use { return SoundPartWork.inACall }
        state = .working
        let answer = await ask(.remove, use.recorder)
        rest(after: .done)
        return switch answer {
        case .done, .notNow: nil
        case .inACall: SoundPartWork.inACall
        case .needsARestart: ("Restart your Mac once", "The Bluebox sound is off this Mac. Your Mac needs a restart to forget it.")
        case .failed, .noAnswer: ("That did not work", "The Bluebox sound is still on this Mac.")
        }
    }

    public func callHasSound() async -> Bool { await !use().mayStop }

    private static let inACall = ("This Mac is in a call", "End the call, then remove the Bluebox sound.")

    private func use() async -> SoundUse { await hasOwnCall() ? .call("Bluebox") : await part.use() }

    private func waitForIt() async {
        let until = ContinuousClock.now + patience
        while part.need(devices: devices()) != .nothing, ContinuousClock.now < until { try? await Task.sleep(for: .milliseconds(500)) }
    }

    private func rest(after answer: SoundAnswer, _ use: SoundUse = .free) {
        need = part.need(devices: devices())
        (state, news) = switch answer {
        case .done: (.resting, .added)
        case .notNow: (.resting, .notNow)
        case .inACall: (.inACall(use.caller), .inACall)
        case .noAnswer: (.noAnswer, .failed)
        case .failed: (.failed, .failed)
        case .needsARestart: (.needsARestart, .failed)
        }
    }
}
