// spec/mac/index.md, "Story: Use Bluebox like any other app / The menu says what is going on"
import Foundation

public enum ProgramState: Equatable, Sendable {
    case starting
    case running
    case cannotStart
}

public enum Mood: Equatable, Sendable {
    case starting
    case running
    case onThePhone(String)
    case maybeOnThePhone(String)
    case cannotStart
    case doesNotAnswer
    case notReady

    static let patience: TimeInterval = 15

    public init(program: ProgramState, line: Line, silentFor: TimeInterval, isReady: Bool) {
        switch (line, program) {
        case let (.maybeOnThePhone(call), _): self = .maybeOnThePhone(call.who)
        case (_, .cannotStart): self = .cannotStart
        case let (.onThePhone(call), _): self = .onThePhone(call.who)
        case (.quiet, .starting): self = .starting
        case (.quiet, .running): self = silentFor > Mood.patience ? .doesNotAnswer : isReady ? .running : .notReady
        }
    }

    public var needsYou: Bool {
        switch self {
        case .maybeOnThePhone, .cannotStart, .doesNotAnswer, .notReady: true
        case .starting, .running, .onThePhone: false
        }
    }

    public var words: String {
        switch self {
        case .starting: "Bluebox is starting"
        case .running: "Bluebox is running"
        case let .onThePhone(who): "In a call with \(who)"
        case let .maybeOnThePhone(who): "Needs you: look if the call with \(who) is over"
        case .cannotStart: "Needs you: Bluebox can't start"
        case .doesNotAnswer: "Needs you: Bluebox does not answer"
        case .notReady: "Needs you: this Mac is not ready for calls yet"
        }
    }
}
