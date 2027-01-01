// spec/mac/index.md, "Story: Get this Mac ready without Terminal"

public struct SetUpWalk: Equatable, Sendable {
    public private(set) var tour: SetUpTour
    public private(set) var mac: SetUpPretendMac
    public private(set) var time: Double
    public private(set) var orders: [SetUpOrder] = []
    public private(set) var scenes: [SetUpScene]
    public private(set) var heardSince: Double?

    static let pace = 0.05

    public init(_ turn: SetUpPretendMac.Turn = .ordinary, wish: String? = nil, at time: Double = 1000) {
        mac = SetUpPretendMac(turn)
        tour = SetUpTour(wish: wish, facts: mac.facts, way: mac.way, at: time)
        self.time = time
        scenes = [tour.scene]
    }

    public var end: SetUpEnd? {
        for case let .finish(end) in orders { return end }
        return nil
    }

    public mutating func write(_ wish: String) { tour.wish = wish }

    public mutating func press(_ press: SetUpPress) {
        take(tour.press(press, at: time))
        note()
    }

    public mutating func person(does act: SetUpPretendMac.Act) {
        for news in mac.person(does: act, at: time) { take(tour.hear(news, at: time)) }
        look()
    }

    public mutating func wait(_ seconds: Double) {
        let until = time + seconds
        while time < until - SetUpWalk.pace / 2 {
            time += SetUpWalk.pace
            for news in mac.pass(at: time) { take(tour.hear(news, at: time)) }
            look()
            take(tour.pass(at: time))
            note()
        }
    }

    public mutating func wait(for scene: SetUpScene, most seconds: Double = 40) {
        let until = time + seconds
        while tour.scene != scene, time < until { wait(SetUpWalk.pace) }
    }

    private mutating func look() {
        take(tour.see(mac.facts, at: time))
        note()
    }

    private mutating func take(_ new: [SetUpOrder]) {
        orders += new
        for order in new {
            if order == .hearMyself { heardSince = time }
            mac.carryOut(order, at: time)
        }
    }

    private mutating func note() { if scenes.last != tour.scene { scenes.append(tour.scene) } }
}

extension SetUpWalk {
    public static let examples: [(name: String, walk: SetUpWalk)] = SetUpScene.allCases.map { ($0.rawValue, SetUpWalk.to($0)) }

    public static func to(_ scene: SetUpScene) -> SetUpWalk {
        let turn: SetUpPretendMac.Turn = switch scene {
        case .accountNoAnswer: .noInternet
        case .iPhoneNotYet: .iPhoneIsHidden
        case .macSwitch, .macSwitchOpen: .macSwitchIsOff
        case .twoAccounts: .twoAccounts
        case .soundInACall: .inACall
        case .soundRestart: .soundNeedsARestart
        case .soundFailed: .soundFails
        default: .ordinary
        }
        var walk = SetUpWalk(turn)
        walk.go(to: scene)
        return walk
    }

    public mutating func go(to scene: SetUpScene) {
        for _ in 0..<60 where tour.scene != scene {
            walkOn(towards: scene)
            if tour.scene != scene { wait(SetUpWalk.pace) }
        }
    }

    private mutating func walkOn(towards goal: SetUpScene) {
        switch tour.scene {
        case .hello: press(goal == .helloPlays || goal == .helloAnswer ? .playCall : .skip)
        case .helloPlays: wait(for: .helloAnswer)
        case .helloAnswer: press(.myTurn)
        case .wish:
            write(SetUpWords.examples[0].wish)
            press(.takeWish)
        case .account: if mac.turn == .noInternet { wait(for: .accountNoAnswer) } else { press(.openBrowser) }
        case .accountWaits:
            person(does: .signIn)
            wait(for: .accountNoPlan)
        case .accountNoPlan:
            person(does: .pickPlan)
            leave(.account)
        case .iPhone, .iPhoneNotYet:
            press(.itIsOn)
            leave(.iPhone)
        case .macSwitch: press(.openPhone)
        case .macSwitchOpen: person(does: .tickPhone)
        case .sound:
            press(.goAhead)
            if goal != .soundPassword { wait(1.2) }
        case .soundPassword: if goal == .soundNotAdded { person(does: .refusePassword) } else { person(does: .givePassword) }
        case .soundComing: wait(for: goal == .soundRestart ? .soundRestart : .soundAllow, most: 20)
        case .soundAllow:
            wait(0.6)
            if [.soundNo, .soundList].contains(goal) { person(does: .dontAllow) } else { person(does: .allow) }
            for _ in 0..<40 where tour.scene == .soundAllow { wait(SetUpWalk.pace) }
        case .soundTries: if goal == .soundSilent { take(tour.hear(.heardMyself(false), at: time)) } else { wait(for: .soundTalks, most: 6) }
        case .soundTalks: leave(.sound)
        case .soundNo: press(.openList)
        case .pressing: press(.openList)
        case .pressingOpen:
            if goal == .pressingClosed {
                wait(0.5)
                person(does: .close)
                wait(for: .pressingClosed)
            } else {
                person(does: .dropOnTheNames)
                wait(0.4)
                person(does: .giveFinger)
                leave(.pressing)
            }
        default: wait(1)
        }
        note()
    }

    private mutating func leave(_ step: SetUpStep) {
        for _ in 0..<200 where tour.scene.step == step && ![.iPhoneNotYet].contains(tour.scene) { wait(SetUpWalk.pace) }
    }
}
