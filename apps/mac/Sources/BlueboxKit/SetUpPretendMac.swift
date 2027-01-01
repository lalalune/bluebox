// spec/mac/index.md, "Story: Get this Mac ready without Terminal"

public struct SetUpPretendMac: Equatable, Sendable {
    public enum Turn: String, CaseIterable, Sendable {
        case ordinary
        case everythingIsThere
        case onlyTheAllow
        case noInternet
        case slowAnswers
        case iPhoneIsHidden
        case macSwitchIsOff
        case twoAccounts
        case inACall
        case soundNeedsARestart
        case soundFails
        case macOS27
        case macOS14
    }

    public enum Window: String, CaseIterable, Sendable {
        case browser
        case password
        case allow
        case hearingList
        case pressingList
        case phoneSettings
        case threeApps
    }

    public enum Act: String, CaseIterable, Sendable {
        case signIn
        case pickPlan
        case givePassword
        case refusePassword
        case allow
        case dontAllow
        case flipHearing
        case dropOnTheNames
        case dropBeside
        case giveFinger
        case flipPressing
        case tickPhone
        case endTheCall
        case useOneAccount
        case internetIsBack
        case close
    }

    public private(set) var facts = SetUpFacts()
    public private(set) var window: Window?
    public private(set) var isListed = false
    public let turn: Turn
    private var later: [Later] = []

    private struct Later: Equatable, Sendable {
        let at: Double
        let then: Then
    }

    private enum Then: Equatable, Sendable {
        case account(SetUpFacts.Account)
        case word
        case sound
        case hears
        case tells(SetUpNews)
        case opens(Window)
    }

    public init(_ turn: Turn = .ordinary) {
        self.turn = turn
        facts.macSharesCalls = turn != .macSwitchIsOff
        facts.sameAppleAccount = turn != .twoAccounts
        facts.iPhoneShares = [.iPhoneIsHidden, .macSwitchIsOff].contains(turn) ? false : nil
        facts.isInACall = turn == .inACall
        if turn == .noInternet { facts.account = .noAnswer }
        if turn == .onlyTheAllow { facts.hasSound = true }
        if turn == .everythingIsThere {
            facts.account = .paid
            facts.iPhoneShares = true
            facts.hasSound = true
            facts.mayHear = .yes
            facts.mayPress = true
        }
    }

    public var way: SetUpWay {
        switch turn {
        case .macOS27: SetUpWay(major: 27, minor: 3)
        case .macOS14: SetUpWay(major: 14, minor: 4)
        default: SetUpWay(major: 26, minor: 0)
        }
    }

    private var patience: Double { turn == .slowAnswers ? 6 : 0.35 }

    // MARK: What the app orders

    public mutating func carryOut(_ order: SetUpOrder, at time: Double) {
        switch order {
        case .openBrowser:
            open(.browser)
            after(patience, .word, time)
        case .showPlans: open(.browser)
        case .openPhone: open(.phoneSettings)
        case .addSound: if turn == .soundFails { after(1, .tells(.sound(.failed)), time) } else { after(patience, .opens(.password), time) }
        case .askToHear: after(patience, .opens(.allow), time)
        case .hearMyself: after(2.4, .tells(.heardMyself(true)), time)
        case .openList(.hearing): open(.hearingList)
        case .openList(.pressing): open(.pressingList)
        case .askToPress:
            isListed = true
            open(.pressingList)
        case .askForThreeApps: after(patience, .opens(.threeApps), time)
        case .putListAway: window = nil
        case .rememberIPhoneIsOn: facts.saidIPhoneIsOn = true
        case .playCall, .stopCall, .comeBack, .keep, .openAfterRestart, .look, .finish: break
        }
        facts.isListOpen = isList(window)
    }

    // MARK: What the person does in a pretend window

    public mutating func person(does act: Act, at time: Double) -> [SetUpNews] {
        defer { facts.isListOpen = isList(window) }
        switch act {
        case .signIn: after(patience, .account(.noPlan), time)
        case .pickPlan:
            window = nil
            after(patience, .account(.paid), time)
        case .givePassword:
            window = nil
            if turn != .soundNeedsARestart { after(turn == .slowAnswers ? 9 : 1.4, .sound, time) }
            return [.sound(.added)]
        case .refusePassword:
            window = nil
            return [.sound(.notNow)]
        case .allow:
            window = nil
            after(patience, .hears, time)
        case .dontAllow:
            window = nil
            facts.mayHear = .no
        case .flipHearing: facts.mayHear = .yes
        case .dropOnTheNames: return [.dropped(onTheNames: true)]
        case .dropBeside: return [.dropped(onTheNames: false)]
        case .giveFinger:
            isListed = true
            facts.mayPress = true
        case .flipPressing: facts.mayPress = true
        case .tickPhone:
            facts.macSharesCalls = true
            facts.iPhoneShares = nil
        case .endTheCall: facts.isInACall = false
        case .useOneAccount: facts.sameAppleAccount = true
        case .internetIsBack: facts.account = .signedOut
        case .close:
            let closed = window
            window = nil
            if closed == .password { return [.sound(.notNow)] }
            if closed == .allow { facts.mayHear = .no }
        }
        return []
    }

    public mutating func pass(at time: Double) -> [SetUpNews] {
        let due = later.filter { $0.at <= time }
        later.removeAll { $0.at <= time }
        defer { facts.isListOpen = isList(window) }
        return due.compactMap { one in
            switch one.then {
            case let .account(account): facts.account = account
            case .word: return .word("RIVER")
            case .sound: facts.hasSound = true
            case .hears: facts.mayHear = .yes
            case let .tells(news): return news
            case let .opens(window): self.window = window
            }
            return nil
        }
    }

    private mutating func open(_ next: Window) { window = next }
    private mutating func after(_ seconds: Double, _ then: Then, _ time: Double) { later.append(Later(at: time + seconds, then: then)) }
    private func isList(_ window: Window?) -> Bool { window == .hearingList || window == .pressingList || window == .phoneSettings }
}
