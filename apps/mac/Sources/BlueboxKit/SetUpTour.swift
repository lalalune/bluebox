// spec/mac/index.md, "Story: Get this Mac ready without Terminal / One step is open at a time"

public struct SetUpStretch: Equatable, Sendable {
    public private(set) var from = 0.0
    public private(set) var to = 0.0
    public private(set) var since = 0.0

    public func value(at time: Double) -> Double { from + (to - from) * SetUpSpring.soft.value(after: time - since) }

    mutating func reach(_ next: Double, at time: Double) { if next != to { (from, to, since) = (value(at: time), next, time) } }
}

public struct SetUpTour: Equatable, Sendable {
    public static let tickLasts = 0.95
    public static let goodNewsLasts = 1.8
    public static let soundComesWithin = 15.0
    public static let missedAfter = 20.0
    public static let listOpensWithin = 10.0
    public static let listStaysGone = 2.0
    public static let silentAfter = 5.0
    public static let looksFor = 1.0

    public private(set) var scene: SetUpScene
    public private(set) var before: SetUpScene?
    public private(set) var since: Double
    public private(set) var picture: SetUpPicture?
    public private(set) var pictureBefore: SetUpPicture?
    public private(set) var pictureSince: Double
    public private(set) var facts: SetUpFacts
    public private(set) var way: SetUpWay
    public private(set) var help: SetUpHelp?
    public private(set) var helpSince: Double
    public private(set) var tick: Double?
    public private(set) var word: String?
    public private(set) var lookedAgain: Double?
    public private(set) var line = SetUpStretch()
    public private(set) var isOver = false
    public var wish: String

    private var pageOpen: SetUpWay.Page?
    private var listAsked = 0.0
    private var listWasSeen = false
    private var listGone: Double?
    private var silentSince: Double?

    public init(wish: String? = nil, facts: SetUpFacts, way: SetUpWay = SetUpWay(), at time: Double) {
        (self.wish, self.facts, self.way) = (wish ?? "", facts, way)
        (scene, since, pictureSince, helpSince) = (.hello, time, time, time)
        if wish != nil { scene = opening(facts.openStep) }
        picture = scene.picture
        line.reach(reach, at: time)
    }

    // MARK: What a view needs to know

    public var hasWish: Bool { !wish.allSatisfy(\.isWhitespace) }

    public var reach: Double {
        guard let step = scene.step else { return scene == .ready ? 1 : 0 }
        return Double(step.rawValue + (tick == nil ? 0 : 1)) / Double(SetUpStep.allCases.count)
    }

    public func isLooking(at time: Double) -> Bool { lookedAgain.map { time - $0 < SetUpTour.looksFor } ?? false }

    public func offersOtherWay(at time: Double) -> Bool {
        (help == .pull || help == .almost) && time - listAsked >= SetUpTour.missedAfter
    }

    // MARK: A person presses

    public mutating func press(_ press: SetUpPress, at time: Double) -> [SetUpOrder] {
        guard !isOver, tick == nil else { return [] }
        defer { settle(at: time) }
        switch press {
        case .playCall:
            go(to: .helloPlays, at: time)
            return [.playCall]
        case .skip, .myTurn:
            go(to: .wish, at: time)
            return [.stopCall]
        case .takeWish, .setUpFirst:
            go(to: opening(facts.openStep), at: time)
            return [.keep(wish)]
        case .keepWish: return [.keep(wish)]
        case .openBrowser:
            word = nil
            go(to: .accountWaits, at: time)
            return [.openBrowser]
        case .openBrowserAgain: return [.openBrowser]
        case .showPlans: return [.showPlans]
        case .itIsOn: return iPhoneIsOn(at: time)
        case .openPhone:
            waitForList(at: time)
            show(.phone, at: time)
            go(to: .macSwitchOpen, at: time)
            return [.openPhone]
        case .lookAgain:
            lookedAgain = time
            return [.look]
        case .goAhead: return scene.step == .pressing ? askForThreeApps(at: time) : speakAndListen(at: time)
        case .tryAgain: return speakAndListen(at: time)
        case .openList: return open(scene.step == .sound ? .hearing : .pressing, at: time)
        case .showAgain:
            if help == .back {
                help = nil
                return [.comeBack]
            }
            if scene == .macSwitchOpen { return self.press(.openPhone, at: time) }
            return open(scene.step == .sound ? .hearing : .pressing, at: time)
        case .withoutPulling:
            show(.flip, at: time)
            return [.askToPress]
        case .noQuestionCame:
            way.useThePlus()
            return open(.pressing, at: time)
        case .later: return finish(.later(wish))
        case .go: return scene == .ready && hasWish ? finish(.go(wish)) : []
        }
    }

    // MARK: The Mac answers

    public mutating func hear(_ news: SetUpNews, at time: Double) -> [SetUpOrder] {
        guard !isOver, tick == nil else { return [] }
        defer { settle(at: time) }
        switch news {
        case let .word(word): self.word = word
        case let .sound(sound):
            guard scene == .soundPassword else { return [] }
            switch sound {
            case .added: go(to: .soundComing, at: time)
            case .notNow: go(to: .soundNotAdded, at: time)
            case .inACall: go(to: .soundInACall, at: time)
            case .failed: go(to: .soundFailed, at: time)
            case .needsARestart: return askForARestart(at: time)
            }
        case let .heardMyself(yes):
            if scene == .soundAllow || scene == .soundTries {
                if yes {
                    go(to: .soundTalks, at: time)
                    facts.mayHear = .yes
                    return ticked(at: time)
                }
                go(to: scene == .soundAllow ? .soundNo : .soundSilent, at: time)
            }
        case let .dropped(onTheNames):
            if [.pull, .almost].contains(help) { show(onTheNames ? .dropped : .almost, at: time) }
        }
        return []
    }

    public mutating func see(_ now: SetUpFacts, at time: Double) -> [SetUpOrder] {
        let said = facts.saidIPhoneIsOn
        facts = now
        facts.saidIPhoneIsOn = said || now.saidIPhoneIsOn
        guard !isOver, tick == nil, let step = scene.step else { return [] }
        defer { settle(at: time) }
        switch step {
        case .account: return seeAccount(at: time)
        case .iPhone: return seeIPhone(at: time)
        case .sound: return seeSound(at: time)
        case .pressing: return facts.mayPress ? ticked(at: time) : []
        }
    }

    // MARK: Time passes

    public mutating func pass(at time: Double) -> [SetUpOrder] {
        guard !isOver else { return [] }
        defer { settle(at: time) }
        if let tick {
            guard time - tick >= (scene == .soundTalks ? SetUpTour.goodNewsLasts : SetUpTour.tickLasts) else { return [] }
            self.tick = nil
            if help == .done { help = facts.isInFront ? nil : .back }
            go(to: opening(facts.openStep), at: time)
            return []
        }
        switch scene {
        case .helloPlays where time - since >= SetUpTalk.example.length: go(to: .helloAnswer, at: time)
        case .soundComing where time - since >= SetUpTour.soundComesWithin: return askForARestart(at: time)
        case .macSwitchOpen, .soundList, .pressingOpen: watchList(at: time)
        default: break
        }
        if help == .back, facts.isInFront { help = nil }
        return []
    }

    // MARK: Each step

    private func opening(_ step: SetUpStep?) -> SetUpScene {
        switch step {
        case nil: .ready
        case .account: facts.account == .noPlan ? .accountNoPlan : .account
        case .iPhone: facts.macSharesCalls == false ? .macSwitch : facts.sameAppleAccount == false ? .twoAccounts : .iPhone
        case .sound: !facts.hasSound && facts.isInACall ? .soundInACall : facts.hasSound && facts.mayHear == .no ? .soundNo : .sound
        case .pressing: .pressing
        }
    }

    private mutating func seeAccount(at time: Double) -> [SetUpOrder] {
        silentSince = facts.account == .noAnswer ? silentSince ?? time : nil
        switch facts.account {
        case .paid: return ticked(at: time)
        case .noPlan: go(to: .accountNoPlan, at: time)
        case .signedOut: if scene == .accountNoPlan || scene == .accountNoAnswer { go(to: .account, at: time) }
        case .noAnswer: if let silentSince, time - silentSince >= SetUpTour.silentAfter { go(to: .accountNoAnswer, at: time) }
        }
        return []
    }

    private mutating func iPhoneIsOn(at time: Double) -> [SetUpOrder] {
        guard scene == .iPhoneNotYet || facts.iPhoneShares == nil else {
            go(to: .iPhoneNotYet, at: time)
            return []
        }
        facts.saidIPhoneIsOn = true
        return [.rememberIPhoneIsOn] + (facts.isDone(.iPhone) ? ticked(at: time) : [])
    }

    private mutating func seeIPhone(at time: Double) -> [SetUpOrder] {
        if facts.isDone(.iPhone) { return ticked(at: time) }
        let next = opening(.iPhone)
        switch scene {
        case .macSwitchOpen where next == .macSwitch, .iPhoneNotYet where next == .iPhone: return []
        case .macSwitchOpen:
            help = nil
            go(to: next, at: time)
            return [.comeBack]
        default: go(to: next, at: time)
        }
        return []
    }

    private mutating func speakAndListen(at time: Double) -> [SetUpOrder] {
        if facts.hasSound { return listen(at: time) }
        if facts.isInACall {
            go(to: .soundInACall, at: time)
            return []
        }
        go(to: .soundPassword, at: time)
        return [.addSound]
    }

    private mutating func listen(at time: Double) -> [SetUpOrder] {
        switch facts.mayHear {
        case .yes:
            go(to: .soundTries, at: time)
            return [.hearMyself]
        case .notAsked:
            go(to: .soundAllow, at: time)
            show(.allow, at: time)
            return [.askToHear]
        case .no:
            go(to: .soundNo, at: time)
            return []
        }
    }

    private mutating func askForARestart(at time: Double) -> [SetUpOrder] {
        go(to: .soundRestart, at: time)
        return [.openAfterRestart]
    }

    private mutating func seeSound(at time: Double) -> [SetUpOrder] {
        switch scene {
        case .soundInACall where !facts.isInACall: go(to: .sound, at: time)
        case .soundPassword where facts.hasSound, .soundComing where facts.hasSound, .soundRestart where facts.hasSound: return listen(at: time)
        case .soundAllow where facts.mayHear != .notAsked:
            help = nil
            return listen(at: time)
        case .soundNo where facts.mayHear == .yes: return listen(at: time)
        case .soundList where facts.mayHear == .yes:
            show(.done, at: time)
            pageOpen = nil
            return [.putListAway, .comeBack] + listen(at: time)
        default: break
        }
        return []
    }

    private mutating func askForThreeApps(at time: Double) -> [SetUpOrder] {
        go(to: .pressingOpen, at: time)
        return [.askForThreeApps]
    }

    private mutating func open(_ page: SetUpWay.Page, at time: Double) -> [SetUpOrder] {
        waitForList(at: time)
        pageOpen = page
        show(page == .hearing ? .hearing : way.pressing == .pull ? .pull : .plus, at: time)
        go(to: page == .hearing ? .soundList : .pressingOpen, at: time)
        return [.openList(page)]
    }

    private mutating func waitForList(at time: Double) {
        (listAsked, listWasSeen, listGone) = (time, false, nil)
    }

    private mutating func watchList(at time: Double) {
        guard help != nil else { return }
        if facts.isListOpen {
            (listWasSeen, listGone) = (true, nil)
        } else if listWasSeen || time - listAsked >= SetUpTour.listOpensWithin {
            listGone = listGone ?? time
        }
        guard let gone = listGone, time - gone >= SetUpTour.listStaysGone else { return }
        help = nil
        pageOpen = nil
        go(to: scene == .soundList ? .soundNo : scene == .macSwitchOpen ? .macSwitch : .pressingClosed, at: time)
    }

    private mutating func ticked(at time: Double) -> [SetUpOrder] {
        tick = time
        line.reach(reach, at: time)
        let (hadList, hadPhone) = (pageOpen != nil, help == .phone)
        pageOpen = nil
        help = hadList || hadPhone ? .done : nil
        helpSince = time
        return (hadList ? [.putListAway] : []) + (hadList || hadPhone ? [.comeBack] : [])
    }

    private mutating func finish(_ end: SetUpEnd) -> [SetUpOrder] {
        let hadList = pageOpen != nil
        (isOver, help, pageOpen) = (true, nil, nil)
        let kept = if case .go = end { "" } else { wish }
        return (hadList ? [.putListAway] : []) + [.stopCall, .keep(kept), .finish(end)]
    }

    private mutating func show(_ next: SetUpHelp, at time: Double) {
        guard help != next else { return }
        (help, helpSince) = (next, time)
    }

    private mutating func settle(at time: Double) {
        let waitsForThreeApps = scene == .pressingOpen && way.pressing == .threeApps && tick == nil
        let next = help?.isBesideAList == true ? nil : waitsForThreeApps ? .waiting : scene.picture
        if next != picture, tick == nil { (pictureBefore, picture, pictureSince) = (picture, next, time) }
    }

    private mutating func go(to next: SetUpScene, at time: Double) {
        guard next != scene else { return }
        (before, scene, since, lookedAgain) = (scene, next, time, nil)
        line.reach(reach, at: time)
    }
}
