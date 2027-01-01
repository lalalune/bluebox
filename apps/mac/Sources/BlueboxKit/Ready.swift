// spec/mac/index.md, "Story: Get this Mac ready without Terminal"

public enum ReadyStep: String, CaseIterable, Sendable {
    case iPhoneCalls
    case soundTool
    case speaking
    case hearing
    case hangingUp
}

public struct ReadyFacts: Equatable, Sendable {
    public var iPhoneCalls = false
    public var soundTool = false
    public var speaking = false
    public var hearing = false
    public var hangingUp = false

    public init() {}

    public func isDone(_ step: ReadyStep) -> Bool {
        switch step {
        case .iPhoneCalls: iPhoneCalls
        case .soundTool: soundTool
        case .speaking: speaking
        case .hearing: hearing
        case .hangingUp: hangingUp
        }
    }

    public var openStep: ReadyStep? {
        ReadyStep.allCases.first { !isDone($0) }
    }
}
