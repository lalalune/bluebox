import Foundation

/// Every moment of the app, standing still, for previews: `#Preview { MyView(board: .showing(.talking)) }`
public enum Scene: String, CaseIterable, Sendable {
    case empty
    case written
    case somethingMissing
    case reading
    case choosing
    case asking
    case refused
    case checking
    case checkingMany
    case noYes
    case waitingForYes
    case ringing
    case talking
    case secondOfFour
    case betweenTwo
    case hangingUp
    case hangUpNotProved
    case lostTouch
    case unsureIfItCalled
    case writingAnswer
    case gotIt
    case gotItFromMany
    case theySaidNo
    case nobodyCouldSay
    case nobodyPickedUp
    case youHungUp
    case cannotStart
    case doesNotAnswer
}

/// Tells nobody. It remembers what it was told, for tests.
@MainActor
public final class QuietTeller: Teller {
    public private(set) var told: [Notice] = []
    public private(set) var isPrepared = false

    public init() {}

    public func prepare() { isPrepared = true }
    public func tell(_ notice: Notice) { told.append(notice) }
}

extension Switchboard {
    /// A pretend program behind it, and it moves: every wish of `Wish.table` and its friends can be played to the end.
    public static func playing() -> Switchboard {
        let board = Switchboard(dataDir: nil, teller: QuietTeller())
        board.reached(.here(PretendProgram()))
        return board
    }

    /// Goes on for as long as the view is there: `.task { await board.play() }`
    public func play() async {
        while !Task.isCancelled {
            await look()
            try? await Task.sleep(for: .seconds(1.4))
        }
    }

    public static func showing(_ scene: Scene) -> Switchboard {
        Switchboard(posing: pose(scene), teller: QuietTeller())
    }

    private static func pose(_ scene: Scene) -> Pose {
        var pose = Pose(saved: PretendProgram.usual, reach: .here(PretendProgram()))
        let earlier = [errand("errand-1", [.dentist], hoursAgo: 26), errand("errand-2", [.gym], hoursAgo: 50)]
        pose.seen.errands = earlier

        func check(_ wish: Wish, _ places: [PretendPlace]) -> Check {
            Check(wishId: "wish-1", places: places.map(\.place), task: wish.what, says: PretendPlace.hello, mayTell: [], calledFor: "Rose")
        }
        func show(_ step: Moment, _ wish: Wish) { (pose.step, pose.wish) = (step, wish) }
        func answered(_ places: [PretendPlace]) {
            pose.seen.errands = [errand("errand-3", places, hoursAgo: 0)] + earlier
            pose.shown = "errand-3"
        }
        /// The first ones are over, the next one is on the phone after `sentences`, or not called yet.
        func calling(_ places: [PretendPlace], done: Int = 0, sentences: Int?) {
            let whole = errand("errand-3", places, hoursAgo: 0)
            let rows = whole.places.enumerated().map { at, place in
                at < done ? place : CalledPlace(name: place.name, number: place.number, state: at == done && sentences != nil ? .calling : .waiting, callId: at == done && sentences != nil ? "call-9" : nil)
            }
            pose.seen.errands = [Errand(id: whole.id, startedAt: whole.startedAt, task: whole.task, places: rows)] + earlier
            guard let sentences else { return }
            let place = places[done]
            pose.seen.line = .onThePhone(PhoneCall(id: "call-9", number: place.place.number, name: place.place.name))
            pose.seen.startedAt["call-9"] = Date.now.addingTimeInterval(-42)
            pose.seen.said["call-9"] = Array(place.said.prefix(sentences))
        }

        switch scene {
        case .empty: break
        case .written: show(.writing(nil), .table)
        case .somethingMissing: show(.writing(.noTask), Wish(who: "Luigi's"))
        case .reading: show(.reading, .table)
        case .choosing: show(.choosing(Choice(wishId: "wish-1", found: PretendPlace.hotels.map(\.place)), nil), .room)
        case .asking: show(.asking(Question(wishId: "wish-1", words: "What is the phone number of my cousin?", kind: .number), nil), .ladder)
        case .refused: show(.refused(Refusal(reason: "Bluebox always says that it is an AI, so it can't say that it is you or somebody else.", instead: "It can ask the same thing for you.")), .prank)
        case .checking: show(.checking(check(.table, [.luigi]), nil), .table)
        case .checkingMany: show(.checking(check(.room, PretendPlace.hotels), nil), .room)
        case .noYes: show(.checking(check(.table, [.luigi]), Trouble(HomeTrouble.refused(code: "person_required", words: ""), otherwise: .stopped)), .table)
        case .waitingForYes: show(.waitingForYes(check(.table, [.luigi])), .table)
        case .ringing: calling([.luigi], sentences: 0)
        case .talking: calling([.luigi], sentences: 3)
        case .secondOfFour: calling(PretendPlace.hotels, done: 1, sentences: 2)
        case .betweenTwo: calling(PretendPlace.hotels, done: 1, sentences: nil)
        case .hangingUp:
            calling([.luigi], sentences: 2)
            pose.isHangingUp = true
        case .hangUpNotProved:
            calling([.luigi], sentences: 2)
            if let call = pose.seen.line.call { pose.seen.line = .maybeOnThePhone(call) }
        case .lostTouch:
            calling([.luigi], sentences: 2)
            pose.reach = .starting
        case .unsureIfItCalled: show(.lookAtYourIPhone(.unsureIfItCalled(who: PretendPlace.luigi.place.name), nil), .table)
        case .writingAnswer:
            calling([.luigi], sentences: nil)
            let open = pose.seen.errands[0]
            pose.seen.errands[0] = open.with(places: open.places.map { CalledPlace(name: $0.name, number: $0.number, state: .done, callId: "call-9") }, isWritingAnswer: true)
            pose.shown = open.id
        case .gotIt: answered([.luigi])
        case .gotItFromMany: answered(PretendPlace.hotels)
        case .theySaidNo: answered([.dentist])
        case .nobodyCouldSay: answered([.gym])
        case .nobodyPickedUp: answered([.bikes])
        case .youHungUp:
            answered([.gym])
            pose.seen.ends["errand-3-call-1"] = .youHungUp
        case .cannotStart: pose.reach = .cannotStart
        case .doesNotAnswer: pose.isSilent = true
        }
        return pose
    }

    /// One that is over: the first good answer ended it, and whoever comes after that was not called.
    private static func errand(_ id: String, _ places: [PretendPlace], hoursAgo: Double) -> Errand {
        let good = places.firstIndex { $0.ending == .gotIt } ?? places.count
        let rows = places.enumerated().map { at, one in
            at > good
                ? CalledPlace(name: one.place.name, number: one.place.number, state: .waiting)
                : CalledPlace(name: one.place.name, number: one.place.number, state: .done, callId: "\(id)-call-\(at + 1)", ending: one.ending, answer: one.answer)
        }
        return Errand(id: id, startedAt: .now.addingTimeInterval(-hoursAgo * 3600 - 180), task: "Ask \(inOneLine(places.map(\.place.name)))", places: rows).finished()
    }
}
