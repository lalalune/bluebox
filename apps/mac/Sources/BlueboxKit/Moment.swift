// spec/console/calls.md, "Story: Call somebody from my own phone / The page never says that a call is over before the line is closed"
import Foundation

/// Where the person is between a wish and its answer. There is always exactly one, and only the Switchboard changes it.
public enum Moment: Equatable, Sendable {
    case writing(Trouble?)
    case reading
    case choosing(Choice, Trouble?)
    case asking(Question, Trouble?)
    case refused(Refusal)
    case checking(Check, Trouble?)
    case waitingForYes(Check)
    case calling(LiveCall)
    case lookAtYourIPhone(Doubt, Trouble?)
    case writingAnswer(Errand)
    case answered(Errand, Outcome)
    case gone(Gone)

    /// The line on top, the same few words everywhere.
    public var topLine: String {
        switch self {
        case .writing, .reading, .choosing, .asking, .refused, .checking, .waitingForYes: "Nobody is called yet."
        case .calling: "On the phone now."
        case .lookAtYourIPhone: "Please look at your iPhone."
        case .writingAnswer, .answered: "The call is over."
        case .gone(.cannotStart): "Bluebox can't start."
        case .gone(.doesNotAnswer): "Bluebox does not answer."
        }
    }

    var isAboutTheWish: Bool {
        switch self {
        case .writing, .reading, .choosing, .asking, .refused, .checking: true
        case .waitingForYes, .calling, .lookAtYourIPhone, .writingAnswer, .answered, .gone: false
        }
    }
}

public enum Gone: Equatable, Sendable {
    case cannotStart
    case doesNotAnswer
}

/// The app can't tell whether somebody is on the line. Only the iPhone shows it.
public enum Doubt: Equatable, Sendable {
    /// The hang-up was not proved. The person can say that it is over.
    case notProved(PhoneCall)
    /// The program stopped in the middle of a call.
    case lostTouch(who: String)
    /// The yes was given, and then the program stopped.
    case unsureIfItCalled(who: String)

    public var who: String {
        switch self {
        case let .notProved(call): call.who
        case let .lostTouch(who), let .unsureIfItCalled(who): who
        }
    }
}

/// The call that runs, or the moment between two places of one errand.
public struct LiveCall: Equatable, Sendable {
    public let call: PhoneCall?
    public let errand: Errand?
    public let said: [Said]
    public let nowOnTheLine: String?
    public let startedAt: Date?
    public let isHangingUp: Bool

    /// The place on the line, or the one that comes next.
    public var place: CalledPlace? {
        guard let places = errand?.places else { return nil }
        if let call { return places.first { $0.callId == call.id } }
        return places.first { $0.state == .calling } ?? places.first { $0.state == .waiting }
    }

    public var who: String {
        [place?.name, call?.who, place?.number].compactMap(\.self).first { !$0.isEmpty } ?? "somebody"
    }

    /// "2 of 4", only when there is more than one.
    public var position: String? {
        guard let errand, errand.places.count > 1, let place, let at = errand.places.firstIndex(of: place) else { return nil }
        return "\(at + 1) of \(errand.places.count)"
    }

    public var isRinging: Bool { call != nil && said.isEmpty && nowOnTheLine == nil }
}

// spec/console/calls.md, "Story: Call somebody from my own phone / The answer is the headline, and a good one needs a sentence of the other side"
public enum Outcome: Equatable, Sendable {
    case gotIt
    case theySaidNo
    case nobodyCouldSay
    case nobodyPickedUp
    case youHungUp
    case noPhone
    case noMoney
    case tooLong
    case brokeOff

    /// A good answer and a no stand for themselves. For the rest, how the last call ended says more than "nobody could say".
    init(_ errand: Errand, wasStopped: Bool, ends: [String: CallEnd]) {
        let end = wasStopped ? .youHungUp : errand.places.compactMap(\.callId).last.flatMap { ends[$0] }
        self = switch (errand.ending, end) {
        case (.gotIt, _): errand.proof == nil ? .nobodyCouldSay : .gotIt
        case (.theySaidNo, _): .theySaidNo
        case (_, .youHungUp): .youHungUp
        case (_, .noPhone): .noPhone
        case (_, .noMoney): .noMoney
        case (.nobodyCouldSay, _): .nobodyCouldSay
        case (.nobodyPickedUp, _), (nil, .noAnswer), (nil, .nobodyCame): .nobodyPickedUp
        case (nil, .tooLong): .tooLong
        case (nil, .theyHungUp), (nil, .saidGoodbye): .nobodyCouldSay
        case (nil, .failed), (nil, nil): .brokeOff
        }
    }

    public var words: String {
        switch self {
        case .gotIt: "Got it"
        case .theySaidNo: "They said no"
        case .nobodyCouldSay: "Nobody could say"
        case .nobodyPickedUp: "Nobody picked up"
        case .youHungUp: "You ended the call"
        case .noPhone: "Your Mac can't reach your iPhone"
        case .noMoney: "Your minutes ran out"
        case .tooLong: "The call took too long"
        case .brokeOff: "The call broke off"
        }
    }

    /// A second sentence when there is no answer to show.
    public var more: String {
        switch self {
        case .gotIt, .theySaidNo: ""
        case .nobodyCouldSay: "What they said is still there."
        case .nobodyPickedUp: "This is not a no. Try again a little later."
        case .youHungUp: "Nobody else is called."
        case .noPhone: "Is it on, close to the Mac and on the same Wi-Fi?"
        case .noMoney: "Bluebox said goodbye and hung up."
        case .tooLong: "It reached 30 minutes, the longest a call can last. Bluebox said goodbye."
        case .brokeOff: "This is what they said until then."
        }
    }

    public var isWorthAnotherTry: Bool { self != .gotIt && self != .noMoney }
}

extension Errand {
    /// The biggest words on the screen.
    public func headline(_ outcome: Outcome) -> String {
        switch outcome {
        case .youHungUp, .noPhone, .noMoney: outcome.words
        case .nobodyCouldSay where ending == .gotIt: "It is not clear what came out"
        default: answer ?? outcome.words
        }
    }
}
