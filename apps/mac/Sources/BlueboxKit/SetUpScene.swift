// spec/mac/index.md, "Story: Get this Mac ready without Terminal"

public enum SetUpScene: String, CaseIterable, Sendable {
    case hello
    case helloPlays
    case helloAnswer
    case wish
    case account
    case accountWaits
    case accountNoPlan
    case accountNoAnswer
    case iPhone
    case iPhoneNotYet
    case macSwitch
    case macSwitchOpen
    case twoAccounts
    case sound
    case soundPassword
    case soundComing
    case soundAllow
    case soundTries
    case soundTalks
    case soundNotAdded
    case soundInACall
    case soundRestart
    case soundFailed
    case soundNo
    case soundList
    case soundSilent
    case pressing
    case pressingOpen
    case pressingClosed
    case ready

    public var step: SetUpStep? {
        switch self {
        case .hello, .helloPlays, .helloAnswer, .wish, .ready: nil
        case .account, .accountWaits, .accountNoPlan, .accountNoAnswer: .account
        case .iPhone, .iPhoneNotYet, .macSwitch, .macSwitchOpen, .twoAccounts: .iPhone
        case .sound, .soundPassword, .soundComing, .soundAllow, .soundTries, .soundTalks, .soundNotAdded, .soundInACall, .soundRestart, .soundFailed, .soundNo, .soundList, .soundSilent: .sound
        case .pressing, .pressingOpen, .pressingClosed: .pressing
        }
    }

    public var isHello: Bool { [.hello, .helloPlays, .helloAnswer].contains(self) }
    public var asksForAWish: Bool { self == .wish || self == .ready }

    public var picture: SetUpPicture? {
        switch self {
        case .hello, .helloPlays, .helloAnswer, .wish, .ready: nil
        case .account: .browser
        case .accountWaits: .browserAsks
        case .accountNoPlan: .plans
        case .accountNoAnswer: .noInternet
        case .iPhone: .iPhone
        case .iPhoneNotYet: .iPhoneAgain
        case .macSwitch, .macSwitchOpen: .macSwitch
        case .twoAccounts: .twoAccounts
        case .sound: .questions
        case .soundPassword, .soundComing, .soundAllow: .waiting
        case .soundTries, .soundTalks: .talk
        case .soundNotAdded, .soundFailed: .nothingAdded
        case .soundInACall: .inACall
        case .soundRestart: .restart
        case .soundNo, .soundList: .hearingList
        case .soundSilent: .silence
        case .pressing, .pressingOpen, .pressingClosed: .pressingList
        }
    }
}

public enum SetUpPicture: String, CaseIterable, Sendable {
    case browser
    case browserAsks
    case plans
    case noInternet
    case iPhone
    case iPhoneAgain
    case macSwitch
    case twoAccounts
    case questions
    case waiting
    case talk
    case nothingAdded
    case inACall
    case restart
    case hearingList
    case silence
    case pressingList
}

public enum SetUpHelp: String, CaseIterable, Sendable {
    case pull
    case almost
    case dropped
    case flip
    case plus
    case hearing
    case phone
    case allow
    case done
    case back

    var isBesideAList: Bool { ![.allow, .done, .back].contains(self) }
}

public enum SetUpPress: String, CaseIterable, Sendable {
    case playCall
    case skip
    case myTurn
    case takeWish
    case keepWish
    case setUpFirst
    case openBrowser
    case openBrowserAgain
    case showPlans
    case itIsOn
    case openPhone
    case lookAgain
    case goAhead
    case tryAgain
    case openList
    case showAgain
    case withoutPulling
    case noQuestionCame
    case later
    case go
}

public enum SetUpOrder: Equatable, Sendable {
    case playCall
    case stopCall
    case openBrowser
    case showPlans
    case openPhone
    case addSound
    case askToHear
    case hearMyself
    case openList(SetUpWay.Page)
    case askToPress
    case askForThreeApps
    case putListAway
    case comeBack
    case rememberIPhoneIsOn
    case keep(String)
    case openAfterRestart
    case look
    case finish(SetUpEnd)
}

public enum SetUpEnd: Equatable, Sendable {
    case go(String)
    case later(String)
}

public enum SetUpNews: Equatable, Sendable {
    public enum Sound: Sendable {
        case added
        case notNow
        case inACall
        case failed
        case needsARestart
    }

    case word(String)
    case sound(Sound)
    case heardMyself(Bool)
    case dropped(onTheNames: Bool)
}
