// spec/mac/index.md, "Story: Get this Mac ready without Terminal / One step is open at a time"

public enum SetUpStep: Int, CaseIterable, Sendable {
    case account
    case iPhone
    case sound
    case pressing

    public var number: Int { rawValue + 1 }
}

public struct SetUpFacts: Equatable, Sendable {
    public enum Account: Sendable {
        case noAnswer
        case signedOut
        case noPlan
        case paid
    }

    public enum Answer: Sendable {
        case notAsked
        case yes
        case no
    }

    public var account = Account.signedOut
    public var macSharesCalls: Bool?
    public var sameAppleAccount: Bool?
    public var iPhoneShares: Bool?
    public var saidIPhoneIsOn = false
    public var hasSound = false
    public var mayHear = Answer.notAsked
    public var mayPress = false
    public var isInACall = false
    public var isListOpen = false
    public var isInFront = true

    public init() {}

    public func isDone(_ step: SetUpStep) -> Bool {
        switch step {
        case .account: account == .paid
        case .iPhone: macSharesCalls != false && sameAppleAccount != false && (saidIPhoneIsOn || iPhoneShares == true)
        case .sound: hasSound && mayHear == .yes
        case .pressing: mayPress
        }
    }

    public var openStep: SetUpStep? { SetUpStep.allCases.first { !isDone($0) } }
    public var stepsLeft: Int { SetUpStep.allCases.count { !isDone($0) } }
}
