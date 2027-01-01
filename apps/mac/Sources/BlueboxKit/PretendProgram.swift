// spec/call/errand.md, "Story: Say who, what and go, and read one answer"
import Foundation

/// Answers like the program on this Mac and calls nobody. Every look brings the pretend call one sentence further.
public actor PretendProgram: ErrandService {
    /// Where it dies, for tests: before it did what it was asked, or after it and before it could answer.
    public enum Death: Sendable {
        case readingAWish
        case beforeTheYes
        case afterTheYes
        case hangingUp
    }

    private enum Phase {
        case dialing
        case talking(Int)
        case writing
    }

    private struct Work {
        var errand: Errand
        var at = 0
        var phase = Phase.dialing
        var isStopped = false

        var place: CalledPlace { errand.places[at] }
        var person: PretendPlace? { PretendPlace.town.first { $0.place.number == place.number } }

        mutating func set(_ state: CalledPlace.State, callId: String? = nil, ending: Ending? = nil, answer: String? = nil) {
            var places = errand.places
            places[at] = CalledPlace(name: place.name, number: place.number, state: state, callId: callId ?? place.callId, ending: ending, answer: answer)
            errand = errand.with(places: places, isWritingAnswer: state == .done && ending == nil)
        }
    }

    public private(set) var wishes: [Wish] = []
    public private(set) var yeses: [String] = []
    public private(set) var hangUps: [String] = []

    private var seen = Seen()
    private var kept: [SavedErrand]
    private var open: [String: [Place]] = [:]
    private var check: Check?
    private var work: Work?
    private var isDead = false
    private var death: Death?
    private var refusal: HomeTrouble?
    private var provesHangUps = true
    private var count = 0
    private let goesBy: Bool
    private let now: @Sendable () -> Date

    /// With `goesBy` false every call stays where it is until `step()`.
    public init(goesBy: Bool = true, saved: [SavedErrand] = PretendProgram.usual, now: @escaping @Sendable () -> Date = { .now }) {
        self.goesBy = goesBy
        self.now = now
        kept = saved
    }

    public static let usual = [
        SavedErrand(id: "saved-1", name: "Move the dentist", wish: .appointment),
        SavedErrand(id: "saved-2", name: "Dog at the gym", wish: .dog),
    ]

    // MARK: Bad days

    public func dies(_ death: Death) { self.death = death }
    public func refusesTheYes(_ why: HomeTrouble?) { refusal = why }
    public func provesHangUps(_ does: Bool) { provesHangUps = does }
    public func die() { isDead = true }

    /// It only hung for a moment and forgot nothing.
    public func answersAgain() { (isDead, death) = (false, nil) }

    /// A new start: open checks are forgotten, the errand is over, and a call that ran may still be on the line.
    public func comeBack() {
        answersAgain()
        open = [:]
        check = nil
        if let call = seen.line.call { seen.line = .maybeOnThePhone(call) }
        if let work { stop(work, "Bluebox was closed before the answer was there.") }
    }

    private func isAlive(_ place: Death? = nil) throws {
        if let place, death == place { isDead = true }
        if isDead { throw HomeTrouble.noAnswer }
    }

    private func new(_ kind: String) -> String {
        count += 1
        return "\(kind)-\(count)"
    }

    // MARK: The wish

    public func read(_ wish: Wish) throws -> WishAnswer {
        wishes.append(wish)
        try isAlive(.readingAWish)
        check = nil
        let words = "\(wish.who) \(wish.what)".lowercased()
        if words.contains("pretend") {
            return .no(Refusal(reason: "Bluebox always says that it is an AI, so it can't say that it is you or somebody else.", instead: "It can ask the same thing for you."))
        }
        let found = PretendPlace.town.filter { $0.called.contains(where: words.contains) }.map(\.place)
        if found.count == 1 { return ready(found, wish.what) }
        let wishId = new("wish")
        open[wishId] = found
        return found.isEmpty
            ? .ask(Question(wishId: wishId, words: "What is the phone number of \(wish.who.isEmpty ? "this place" : wish.who)?", kind: .number))
            : .choose(Choice(wishId: wishId, found: found))
    }

    public func pick(_ places: [Int], of wishId: String) throws -> WishAnswer {
        try isAlive()
        guard let found = open[wishId], !found.isEmpty else { throw HomeTrouble.refused(code: "wish_changed", words: "") }
        return ready(places.map { found[$0] }, wishes.last?.what ?? "")
    }

    public func answer(_ words: String, to wishId: String) throws -> WishAnswer {
        try isAlive()
        guard open[wishId] != nil else { throw HomeTrouble.refused(code: "wish_changed", words: "") }
        guard words.filter(\.isNumber).count >= 10 else {
            return .no(Refusal(reason: "This is not a whole phone number.", instead: "Write it with the area code."))
        }
        return ready([Place(name: wishes.last?.who ?? "", number: words)], wishes.last?.what ?? "")
    }

    private func ready(_ places: [Place], _ task: String) -> WishAnswer {
        let next = Check(wishId: new("wish"), places: places, task: task, says: PretendPlace.hello, mayTell: [], calledFor: "Rose")
        check = next
        return .ready(next)
    }

    // MARK: Go

    public func go(_ wishId: String) throws -> String {
        yeses.append(wishId)
        try isAlive(.beforeTheYes)
        if let refusal { throw refusal }
        guard let check, check.wishId == wishId, work == nil else { throw HomeTrouble.refused(code: "wish_changed", words: "") }
        self.check = nil
        let places = check.places.map { CalledPlace(name: $0.name, number: $0.number, state: .waiting) }
        let errand = Errand(id: new("errand"), startedAt: now(), task: check.task, places: places)
        seen.errands.insert(errand, at: 0)
        work = Work(errand: errand)
        step()
        try isAlive(.afterTheYes)
        return errand.id
    }

    public func look() throws -> Seen {
        try isAlive()
        defer { if goesBy { step() } }
        return seen
    }

    public func step() {
        guard var next = work else { return }
        let said = next.person?.said ?? []
        switch next.phase {
        case .dialing:
            let callId = new("call")
            next.set(.calling, callId: callId)
            next.phase = .talking(0)
            seen.line = .onThePhone(PhoneCall(id: callId, number: next.place.number, name: next.place.name))
            seen.startedAt[callId] = now()
        case let .talking(count):
            guard let callId = next.place.callId else { return }
            if count < said.count {
                seen.said[callId, default: []].append(said[count])
                next.phase = .talking(count + 1)
            } else {
                seen.line = .quiet
                seen.ends[callId] = said.isEmpty ? .noAnswer : .saidGoodbye
                next.set(.done)
                next.phase = .writing
            }
        case .writing:
            let ending = next.person?.ending ?? .nobodyPickedUp
            next.set(.done, ending: ending, answer: next.person?.answer ?? "Nobody picked up.")
            if next.isStopped || ending == .gotIt || next.at + 1 == next.errand.places.count {
                work = nil
                return show(next.errand.finished())
            }
            next.at += 1
            next.phase = .dialing
        }
        work = next
        show(next.errand)
    }

    private func show(_ errand: Errand) {
        guard let at = seen.errands.firstIndex(where: { $0.id == errand.id }) else { return }
        seen.errands[at] = errand
    }

    // MARK: Hang up

    public func hangUp(_ callId: String) -> HangUp {
        hangUps.append(callId)
        guard (try? isAlive(.hangingUp)) != nil else { return .noAnswer }
        guard let call = seen.line.call else {
            if let work, work.errand.places.contains(where: { $0.callId == callId }) { stop(work, "You hung up.") }
            return .closed
        }
        // The next call began while the hand was on its way. It has to be closed by its own name.
        guard call.id == callId else {
            work?.isStopped = true
            return .closed
        }
        guard provesHangUps else {
            seen.line = .maybeOnThePhone(call)
            return .notProved
        }
        end(call)
        return .closed
    }

    public func callIsOver(_ callId: String) throws {
        try isAlive()
        guard provesHangUps else { throw HomeTrouble.refused(code: "person_required", words: "") }
        if let call = seen.line.call { end(call) }
    }

    private func end(_ call: PhoneCall) {
        seen.line = .quiet
        seen.ends[call.id] = .youHungUp
        if let work { stop(work, "You hung up.") }
    }

    private func stop(_ running: Work, _ why: String) {
        var last = running
        if last.place.callId != nil, last.place.ending == nil { last.set(.done, ending: .nobodyCouldSay, answer: why) }
        work = nil
        show(last.errand.finished())
    }

    public func forgetCall(_ callId: String) throws {
        try isAlive()
        seen.errands.removeAll { $0.places.contains { $0.callId == callId } }
        seen.said[callId] = nil
    }

    // MARK: Saved

    public func saved() throws -> [SavedErrand] {
        try isAlive()
        return kept
    }

    public func save(_ wish: Wish, as name: String) throws {
        try isAlive()
        guard !name.isEmpty else { throw HomeTrouble.refused(code: "invalid_name", words: "Give it a name with 1 to 60 letters.") }
        kept.insert(SavedErrand(id: new("saved"), name: name, wish: wish), at: 0)
    }

    public func forget(savedId: String) throws {
        try isAlive()
        kept.removeAll { $0.id == savedId }
    }
}

extension Errand {
    func with(places: [CalledPlace], isWritingAnswer: Bool) -> Errand {
        Errand(id: id, startedAt: startedAt, task: task, places: places, ending: ending, answer: answer, proof: proof, isWritingAnswer: isWritingAnswer)
    }

    /// One ending and one answer for all of its places, as the program does it.
    func finished() -> Errand {
        let places = places.map { $0.state == .waiting ? CalledPlace(name: $0.name, number: $0.number, state: .skipped) : $0 }
        let order: [Ending] = [.gotIt, .theySaidNo, .nobodyCouldSay, .nobodyPickedUp]
        let best = order.lazy.compactMap { ending in places.first { $0.ending == ending } }.first
        let isGood = best?.ending == .gotIt
        let answer = places.count == 1 ? best?.answer : isGood ? "\(best?.name ?? ""): \(best?.answer ?? "")" : "Nobody had it."
        let proof = PretendPlace.town.first { $0.place.number == best?.number && $0.ending == best?.ending }?.proof
        return Errand(
            id: id, startedAt: startedAt, task: task, places: places,
            ending: best?.ending ?? .nobodyPickedUp, answer: answer, proof: places.count == 1 || isGood ? proof : nil
        )
    }
}
