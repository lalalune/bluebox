// spec/mac/index.md, "Story: Use Bluebox like any other app / Bluebox never quits while a call may still be on the line"

public enum QuitAnswer: Equatable, Sendable {
    case quit
    case hangUpFirst(PhoneCall)
    case settleFirst(PhoneCall)
    case personLooks(PhoneCall?)
}

/// `now` is nil when the program does not answer. Then the last thing it said counts, and a program that could have
/// begun a call since then is not trusted to be quiet.
public func mayQuit(now: Line?, before: Line, couldHoldACall: Bool) -> QuitAnswer {
    switch now {
    case .quiet: .quit
    case let .onThePhone(call): .hangUpFirst(call)
    case let .maybeOnThePhone(call): .settleFirst(call)
    case nil: before == .quiet && !couldHoldACall ? .quit : .personLooks(before.call)
    }
}
