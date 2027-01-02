// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/mac/index.md, "Story: Use Bluebox like any other app"
import Foundation
import Observation

/// The whole way from a wish to its answer. A view shows `moment`, writes `wish` and `reply`, and presses. It changes nothing else.
@MainActor
@Observable
public final class Switchboard {
    public enum Reach: Sendable {
        case starting
        case here(any ErrandService)
        case cannotStart
    }

    public private(set) var moment = Moment.writing(nil)
    public private(set) var line = Line.quiet
    public private(set) var errands: [Errand] = []
    public private(set) var saved: [SavedErrand] = []
    /// The part of a saved wish that is asked again, to be marked in the text.
    public private(set) var partToChange: Range<String.Index>?
    /// The answer to the one question that may come back.
    public var reply = ""
    private var paper: Paper
    private var seen = Seen()

    @ObservationIgnored private let file: URL?
    @ObservationIgnored private let teller: any Teller
    @ObservationIgnored private let now: @Sendable () -> Date

    @ObservationIgnored private var reach = Reach.starting
    @ObservationIgnored private var reaches = 0
    @ObservationIgnored private var isNewHere = false
    @ObservationIgnored private var looks = 0
    @ObservationIgnored private var newestLook = 0
    @ObservationIgnored private var changes = 0
    @ObservationIgnored private var silentSince: Date?
    @ObservationIgnored private var quietSince: Date?

    @ObservationIgnored private var step = Moment.writing(nil)
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var waitsForTheProgram = false
    @ObservationIgnored private var mayAskAgain = false

    @ObservationIgnored private var begun: Errand?
    @ObservationIgnored private var sentYes: SentYes?
    @ObservationIgnored private var live: Set<String> = []

    @ObservationIgnored private var hangingUp: String?
    @ObservationIgnored private var hungUp: Set<String> = []
    @ObservationIgnored private var unproved: String?
    @ObservationIgnored private var wantsQuiet = false
    @ObservationIgnored private var stopped: Set<String> = []

    private struct SentYes {
        let check: Check
        let wish: Wish
        let errandsBefore: Set<String>
        var sawACall = false
    }

    static let patienceInACall: TimeInterval = 3
    static let patience: TimeInterval = 15
    /// The next place is called at most two minutes after the last one, spec/policy/index.md, "Story: Press Go, and Bluebox calls / One Go covers one wish: the places that were shown, each called once, and nothing else".
    static let longestBreak: TimeInterval = 150

    /// `dataDir` nil keeps everything in memory, for tests and previews.
    public init(dataDir: URL?, teller: any Teller, now: @escaping @Sendable () -> Date = { .now }) {
        file = dataDir.map(Paper.file)
        var kept = file.map(Paper.read) ?? Paper()
        // Only an answer that nobody has seen yet is worth more than an empty box.
        if let shown = kept.shown, !kept.waited.contains(shown) { kept.shown = nil }
        paper = kept
        self.teller = teller
        self.now = now
    }

    /// Stands in one place without a program, for previews. The moment comes out of the same rules as always.
    struct Pose {
        var step = Moment.writing(nil)
        var wish = Wish()
        var seen = Seen()
        var saved: [SavedErrand] = []
        var shown: String?
        var reach: Reach
        var isHangingUp = false
        var isSilent = false
    }

    init(posing pose: Pose, teller: any Teller) {
        var kept = Paper()
        (kept.wish, kept.shown) = (pose.wish, pose.shown)
        paper = kept
        file = nil
        self.teller = teller
        now = { .now }
        (step, seen, saved, reach) = (pose.step, pose.seen, pose.saved, pose.reach)
        (line, errands) = (pose.seen.line, pose.seen.errands)
        live = Set(errands.map(\.id))
        wantsQuiet = pose.isHangingUp
        silentSince = pose.isSilent ? .distantPast : nil
        moment = momentNow()
    }

    // MARK: The wish

    /// Kept at every letter, so it is there again after quitting, a crash or a power cut.
    public var wish: Wish {
        get { paper.wish }
        set {
            guard newValue != paper.wish else { return }
            keep { $0.wish = newValue }
            partToChange = nil
            reply = ""
            forgetTheCheck()
        }
    }

    public var mayAsk: Bool {
        switch moment {
        case .writing, .choosing, .asking, .refused, .checking, .answered, .writingAnswer, .gone: true
        case .reading, .waitingForYes, .calling, .lookAtYourIPhone: false
        }
    }

    /// Return in the box: Bluebox reads the wish and shows what it would do. Nobody is called by this.
    @discardableResult
    public func ask() -> Task<Void, Never> {
        guard mayAsk else { return done }
        if let trouble = wish.trouble {
            step = .writing(trouble)
            close()
            return done
        }
        keep { $0.shown = nil }
        partToChange = nil
        mayAskAgain = true
        return readTheWish()
    }

    @discardableResult
    public func choose(_ picks: [Int]) -> Task<Void, Never> {
        guard case let .choosing(choice, _) = moment, !picks.isEmpty, Set(picks).count == picks.count, picks.allSatisfy(choice.found.indices.contains) else { return done }
        return ask { try await $0.pick(picks, of: choice.wishId) }
    }

    @discardableResult
    public func answer() -> Task<Void, Never> {
        guard case let .asking(question, _) = moment else { return done }
        let words = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else {
            step = .asking(question, .noReply)
            refresh()
            return done
        }
        return ask { try await $0.answer(words, to: question.wishId) }
    }

    /// Escape: away from an answer, or back to the words, which are all still there. What a saved wish put aside comes back.
    public func back() {
        switch moment {
        case .answered, .writingAnswer: return close()
        case .waitingForYes, .calling, .lookAtYourIPhone: return
        case .writing, .reading, .choosing, .asking, .refused, .checking, .gone: break
        }
        keep {
            if $0.wish == $0.borrowed, let before = $0.aside.popLast() { $0.wish = before }
            $0.borrowed = nil
        }
        partToChange = nil
        forgetTheCheck()
    }

    private func forgetTheCheck() {
        guard step.isAboutTheWish, step != .writing(nil) else { return }
        turn += 1
        waitsForTheProgram = false
        step = .writing(nil)
        refresh()
    }

    private func readTheWish() -> Task<Void, Never> {
        let bare = wish.bare
        return ask { try await $0.read(bare) }
    }

    private func ask(_ question: @escaping @Sendable (any ErrandService) async throws -> WishAnswer) -> Task<Void, Never> {
        turn += 1
        let mine = turn
        step = .reading
        refresh()
        guard case let .here(service) = reach else {
            waitsForTheProgram = true
            return done
        }
        return Task {
            do {
                let answer = try await question(service)
                guard mine == turn else { return }
                show(answer)
            } catch {
                guard mine == turn else { return }
                await noCheck(error)
            }
        }
    }

    private func show(_ answer: WishAnswer) {
        step = switch answer {
        case let .ready(check): .checking(check, nil)
        case let .choose(choice): .choosing(choice, nil)
        case let .ask(question): .asking(question, nil)
        case let .no(refusal): .refused(refusal)
        }
        if case .ready = answer { reply = "" }
        refresh()
    }

    private func noCheck(_ error: any Error) async {
        let isSilent = error as? HomeTrouble == .noAnswer
        if mayAskAgain, isSilent || isOutdated(error) {
            mayAskAgain = false
            guard isSilent else { return await readTheWish().value }
            waitsForTheProgram = true
            return await look()
        }
        step = .writing(Trouble(error, otherwise: .notRead))
        refresh()
    }

    private func isOutdated(_ error: any Error) -> Bool {
        if case .refused("wish_changed", _) = error as? HomeTrouble { true } else { false }
    }

    // MARK: Go

    /// The one yes. Two presses, a lost answer or a new start of the program never make a second errand out of it.
    @discardableResult
    public func go() -> Task<Void, Never> {
        guard case let .checking(check, _) = moment, case let .here(service) = reach else { return done }
        let yes = SentYes(check: check, wish: wish, errandsBefore: Set(errands.map(\.id)))
        sentYes = yes
        wantsQuiet = false
        step = .waitingForYes(check)
        refresh()
        return Task {
            do {
                let errandId = try await service.go(check.wishId)
                changes += 1
                begin(errandId, yes)
            } catch {
                changes += 1
                await noGo(error, yes)
            }
            await look()
        }
    }

    private func begin(_ errandId: String, _ yes: SentYes) {
        sentYes = nil
        reply = ""
        step = .writing(nil)
        live.insert(errandId)
        if line == .quiet { quietSince = now() }
        if !errands.contains(where: { $0.id == errandId }) {
            begun = Errand(
                id: errandId,
                startedAt: now(),
                task: yes.check.task,
                places: yes.check.places.map { CalledPlace(name: $0.name, number: $0.number, state: .waiting) }
            )
        }
        keep {
            $0.sent[errandId] = yes.wish
            if !$0.waited.contains(errandId) { $0.waited.append(errandId) }
            $0.shown = errandId
            if $0.wish == yes.wish { $0.wish = $0.aside.popLast() ?? Wish() }
            $0.borrowed = nil
        }
        teller.prepare()
        refresh()
    }

    private func noGo(_ error: any Error, _ yes: SentYes) async {
        guard case .refused = error as? HomeTrouble else {
            step = .lookAtYourIPhone(.unsureIfItCalled(who: yes.check.who), nil)
            return refresh()
        }
        sentYes = nil
        guard wish == yes.wish else {
            step = .writing(nil)
            return refresh()
        }
        if isOutdated(error) {
            mayAskAgain = false
            return await readTheWish().value
        }
        step = .checking(yes.check, Trouble(error, otherwise: .nobodyWasCalled))
        refresh()
    }

    /// The program answers again after a yes that got no answer. An errand that was not there before is the one of this yes.
    private func settleTheYes() {
        if line != .quiet { sentYes?.sawACall = true }
        guard case .lookAtYourIPhone = step, let yes = sentYes else { return }
        if let errand = errands.first(where: { !yes.errandsBefore.contains($0.id) }) {
            begin(errand.id, yes)
        } else if line == .quiet {
            sentYes = nil
            step = .writing(yes.sawACall ? .stopped : .nobodyWasCalled)
        }
    }

    /// The program took the yes and then knows nothing of the errand. The words go back into the box.
    private func giveBack(_ lost: Errand) {
        begun = nil
        keep {
            $0.waited.removeAll { $0 == lost.id }
            if $0.shown == lost.id { $0.shown = nil }
            guard let words = $0.sent.removeValue(forKey: lost.id) else { return }
            if $0.wish.isEmpty { $0.wish = words } else { $0.aside.append(words) }
        }
        step = .writing(.stopped)
    }

    /// True while quitting would cut something off: a call, the way to the next place, the yes or the answer.
    public var isBusy: Bool {
        switch moment {
        case .waitingForYes, .calling, .lookAtYourIPhone, .writingAnswer: true
        case .writing, .reading, .choosing, .asking, .refused, .checking, .answered, .gone: line != .quiet
        }
    }

    // MARK: Hang up

    /// True in every moment in which somebody is, may be, or will be on the line.
    public var mayHangUp: Bool {
        if case .calling = moment { true } else { line != .quiet }
    }

    /// One press ends the call and the rest of the errand. When it comes before the first ring, it counts from then on.
    @discardableResult
    public func hangUp() -> Task<Void, Never> {
        guard line != .quiet || underWay != nil else { return done }
        if let errand = underWay ?? errands.first(where: { holds($0, line.call) }) { stopped.insert(errand.id) }
        wantsQuiet = true
        return closeTheLine()
    }

    /// Between two places the last call of the errand stands for it: closing that one again stops the rest.
    private var callToClose: String? { line.call?.id ?? underWay?.places.last { $0.callId != nil }?.callId }

    private func closeTheLine() -> Task<Void, Never> {
        guard let callId = callToClose, hangingUp == nil, case let .here(service) = reach else {
            refresh()
            return done
        }
        hangingUp = callId
        hungUp.insert(callId)
        refresh()
        return Task {
            let answer = await service.hangUp(callId)
            changes += 1
            hangingUp = nil
            unproved = answer == .closed ? nil : callId
            await look()
        }
    }

    /// The person looked at the iPhone and says that there is no call. For a hang-up that was not proved, the Mac asks for the finger.
    @discardableResult
    public func itIsOver() -> Task<Void, Never> {
        guard case let .lookAtYourIPhone(doubt, _) = moment else { return done }
        guard case let .notProved(call) = doubt else {
            line = .quiet
            live.removeAll()
            if sentYes != nil {
                sentYes = nil
                step = .writing(nil)
            }
            if let begun { giveBack(begun) }
            refresh()
            return done
        }
        guard case let .here(service) = reach else { return done }
        return Task {
            var trouble: Trouble?
            do {
                try await service.callIsOver(call.id)
                unproved = nil
            } catch {
                trouble = Trouble(error, otherwise: .notChanged)
            }
            changes += 1
            await look()
            if case let .lookAtYourIPhone(doubt, _) = moment { moment = .lookAtYourIPhone(doubt, trouble) }
        }
    }

    // MARK: The answers

    public func open(_ errand: Errand) {
        guard errands.contains(where: { $0.id == errand.id }) else { return }
        keep { $0.shown = errand.id }
        refresh()
    }

    public func close() {
        keep { $0.shown = nil }
        refresh()
    }

    public func outcome(of errand: Errand) -> Outcome {
        Outcome(errand, wasStopped: stopped.contains(errand.id), ends: seen.ends)
    }

    public func said(with place: CalledPlace) -> [Said] { place.callId.flatMap { seen.said[$0] } ?? [] }

    /// The words the person wrote for it, or the next best thing for an errand that somebody else sent.
    public func wish(of errand: Errand) -> Wish {
        paper.sent[errand.id] ?? Wish(who: errand.places.map { $0.name.isEmpty ? $0.number : "\($0.name) \($0.number)" }.joined(separator: ", "), what: errand.task)
    }

    /// Once more, with a new check and a new yes.
    @discardableResult
    public func again(_ errand: Errand) -> Task<Void, Never> {
        guard mayAsk else { return done }
        borrow(wish(of: errand))
        return ask()
    }

    /// Takes away every word of it. A call that may still be on the line can't be taken away.
    @discardableResult
    public func delete(_ errand: Errand) -> Task<Trouble?, Never> {
        guard !isUnderWay(errand), !holds(errand, line.call), case let .here(service) = reach else { return Task { .notChanged } }
        return Task {
            do {
                for callId in errand.places.compactMap(\.callId) { try await service.forgetCall(callId) }
            } catch { return Trouble(error, otherwise: .notChanged) }
            changes += 1
            keep {
                $0.sent[errand.id] = nil
                if $0.shown == errand.id { $0.shown = nil }
            }
            await look()
            return nil
        }
    }

    // MARK: Saved wishes

    /// One press on a saved wish. A day or a time in it is asked first, everything else goes on to the check.
    @discardableResult
    public func use(_ one: SavedErrand) -> Task<Void, Never> {
        guard mayAsk else { return done }
        borrow(one.wish)
        partToChange = BlueboxKit.partThatChanges(in: one.wish.what)
        guard partToChange == nil else {
            close()
            return done
        }
        return ask()
    }

    @discardableResult
    public func save(_ wish: Wish, as name: String) -> Task<Trouble?, Never> {
        changeSaved { try await $0.save(wish.bare, as: name) }
    }

    @discardableResult
    public func forget(_ one: SavedErrand) -> Task<Trouble?, Never> {
        changeSaved { try await $0.forget(savedId: one.id) }
    }

    private func borrow(_ next: Wish) {
        let typed = wish
        let isTyped = !typed.isEmpty && typed != next && typed != paper.borrowed && !saved.contains { $0.wish == typed }
        wish = next
        keep {
            if isTyped { $0.aside = ($0.aside + [typed]).suffix(10) }
            $0.borrowed = next
        }
        forgetTheCheck()
    }

    private func changeSaved(_ change: @escaping @Sendable (any ErrandService) async throws -> Void) -> Task<Trouble?, Never> {
        guard case let .here(service) = reach else { return Task { .notChanged } }
        return Task {
            var trouble: Trouble?
            do { try await change(service) } catch { trouble = Trouble(error, otherwise: .notChanged) }
            await lookAtSaved(service)
            return trouble
        }
    }

    private func lookAtSaved(_ service: any ErrandService) async {
        guard let next = try? await service.saved(), next != saved else { return }
        saved = next
    }

    // MARK: Looking

    /// The program is there, starts again or gave up. What it held in its memory is gone with it, so an open check is read again.
    @discardableResult
    public func reached(_ next: Reach) -> Task<Void, Never> {
        reach = next
        reaches += 1
        silentSince = nil
        guard case let .here(service) = next else {
            hangingUp = nil
            switch step {
            case .choosing, .asking, .checking:
                turn += 1
                step = .reading
                waitsForTheProgram = true
            default: break
            }
            refresh()
            return done
        }
        isNewHere = true
        waitsForTheProgram = false
        let reading = step == .reading ? readTheWish() : done
        return Task {
            await look()
            await lookAtSaved(service)
            await reading.value
        }
    }

    public var silentFor: TimeInterval { silentSince.map { now().timeIntervalSince($0) } ?? 0 }

    public func look() async {
        guard case let .here(service) = reach else { return refresh() }
        looks += 1
        let (mine, reachBefore, changesBefore) = (looks, reaches, changes)
        let next = try? await service.look()
        guard reachBefore == reaches, mine > newestLook else { return }
        guard let next else {
            silentSince = silentSince ?? now()
            return refresh()
        }
        silentSince = nil
        // What was asked before a press says nothing about the time after it.
        guard changesBefore == changes else { return refresh() }
        newestLook = mine
        take(next)
    }

    /// How long to wait until the next look.
    var pause: Duration {
        if wantsQuiet, line == .quiet { return .milliseconds(250) }
        return moment.isAboutTheWish || isAtRest ? .seconds(2) : .seconds(1)
    }

    private var isAtRest: Bool {
        switch moment {
        case .answered, .gone: true
        default: false
        }
    }

    private func take(_ next: Seen) {
        if next.line == .quiet { quietSince = quietSince ?? now() } else { quietSince = nil }
        isNewHere = false
        if seen != next { seen = next }
        if line != next.line { line = next.line }
        if errands != next.errands { errands = next.errands }
        if errands.contains(where: { $0.id == begun?.id }) { begun = nil }
        if line.call?.id != unproved { unproved = nil }
        settleTheYes()
        if let errand = errands.first(where: { holds($0, line.call) }) { follow(errand) }
        if let begun, line == .quiet { giveBack(begun) }
        tellTheAnswers()
        forgetWhatWasDeleted()
        refresh()
        if wantsQuiet { stopTheRest() }
        if waitsForTheProgram {
            waitsForTheProgram = false
            _ = readTheWish()
        }
    }

    private func holds(_ errand: Errand, _ call: PhoneCall?) -> Bool {
        call.map { call in errand.places.contains { $0.callId == call.id } } ?? false
    }

    private func follow(_ errand: Errand) {
        guard live.insert(errand.id).inserted || paper.shown != errand.id else { return }
        keep {
            $0.shown = errand.id
            if !$0.waited.contains(errand.id) { $0.waited.append(errand.id) }
        }
    }

    private func stopTheRest() {
        if line == .quiet, underWay == nil {
            wantsQuiet = false
            return refresh()
        }
        if case .maybeOnThePhone = line { return }
        if let callId = callToClose, !hungUp.contains(callId) { _ = closeTheLine() }
    }

    /// Without a call on the line, an errand goes on only in the hands of the same program, and not for ever.
    private func isUnderWay(_ errand: Errand) -> Bool {
        guard errand.hasPlacesLeft, live.contains(errand.id) else { return false }
        return holds(errand, line.call) || !hasBeenQuietTooLong
    }

    private var hasBeenQuietTooLong: Bool { quietSince.map { now().timeIntervalSince($0) > Switchboard.longestBreak } ?? false }

    private var underWay: Errand? { errands.first(where: isUnderWay) ?? begun.flatMap { isUnderWay($0) ? $0 : nil } }

    private func isWriting(_ errand: Errand) -> Bool { errand.isWritingAnswer && !hasBeenQuietTooLong }

    private func tellTheAnswers() {
        for id in paper.waited where begun?.id != id {
            guard let errand = errands.first(where: { $0.id == id }) else {
                keep { $0.waited.removeAll { $0 == id } }
                continue
            }
            if isUnderWay(errand) || holds(errand, line.call) || isWriting(errand) { continue }
            keep { $0.waited.removeAll { $0 == id } }
            if !stopped.contains(id) { teller.tell(.answer(errand, outcome(of: errand))) }
        }
    }

    /// Deleting a call takes away the wish it belongs to, here too.
    private func forgetWhatWasDeleted() {
        let known = Set(errands.map(\.id) + [begun?.id].compactMap(\.self))
        keep { $0.sent = $0.sent.filter { known.contains($0.key) } }
    }

    private func refresh() {
        let next = momentNow()
        if next == moment { return }
        if case let .lookAtYourIPhone(doubt, _) = next {
            if case let .lookAtYourIPhone(before, _) = moment {
                if before == doubt { return }
            } else {
                teller.tell(.lookAtYourIPhone(who: doubt.who))
            }
        }
        moment = next
    }

    /// Whoever may be on the line comes before everything else, then the answer, then the wish.
    private func momentNow() -> Moment {
        let isHere = if case .here = reach { true } else { false }
        let isLost = !isHere || isNewHere || silentFor > Switchboard.patienceInACall
        switch line {
        case let .maybeOnThePhone(call): return .lookAtYourIPhone(.notProved(call), nil)
        case let .onThePhone(call) where unproved == call.id: return .lookAtYourIPhone(.notProved(call), nil)
        case let .onThePhone(call): return isLost ? .lookAtYourIPhone(.lostTouch(who: call.who), nil) : .calling(liveCall(call))
        case .quiet: break
        }
        if case .lookAtYourIPhone = step { return step }
        if let errand = underWay { return isLost ? .lookAtYourIPhone(.lostTouch(who: errand.who), nil) : .calling(liveCall(nil)) }
        if case .waitingForYes = step { return step }
        if case .cannotStart = reach { return .gone(.cannotStart) }
        if isHere, silentFor > Switchboard.patience { return .gone(.doesNotAnswer) }
        guard let shown = errands.first(where: { $0.id == paper.shown }) else { return step }
        return isWriting(shown) ? .writingAnswer(shown) : .answered(shown, outcome(of: shown))
    }

    private func liveCall(_ call: PhoneCall?) -> LiveCall {
        LiveCall(
            call: call,
            errand: call == nil ? underWay : errands.first { holds($0, call) },
            said: call.flatMap { seen.said[$0.id] } ?? [],
            nowOnTheLine: call.flatMap { seen.nowOnTheLine[$0.id] },
            startedAt: call.flatMap { seen.startedAt[$0.id] },
            isHangingUp: wantsQuiet
        )
    }

    private func keep(_ change: (inout Paper) -> Void) {
        var next = paper
        change(&next)
        if next == paper { return }
        paper = next
        if let file { try? next.write(to: file) }
    }

    private var done: Task<Void, Never> { Task {} }
}

extension Switchboard {
    /// Runs as long as the app. It follows the program through every new start and looks at it again and again.
    public func follow(_ program: Program, also tell: @escaping @MainActor (Program.State) -> Void = { _ in }) async {
        func reach(_ state: Program.State) {
            switch state {
            case .starting: reached(.starting)
            case let .running(home): reached(.here(HomeErrands(home)))
            case .cannotStart: reached(.cannotStart)
            }
            tell(state)
        }
        program.onChange = reach
        reach(program.state)
        while !Task.isCancelled {
            await look()
            if silentFor > 8 { program.lostTouch() }
            try? await Task.sleep(for: pause)
        }
    }
}
