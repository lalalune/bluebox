// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import AppKit
import BlueboxKit
import Observation
import SwiftUI

@MainActor
protocol SetUpDoors: AnyObject {
    var way: SetUpWay { get }
    var macName: String { get }
    var canPlay: Bool { get }
    var shortcut: String { get }
    var mayShowHelper: Bool { get }
    var tell: (SetUpNews) -> Void { get set }

    func look(at step: SetUpStep?) async -> SetUpFacts
    func carryOut(_ order: SetUpOrder)
    func hum(at time: Double) -> SetUpHum
    func listFrame() -> CGRect?
    func questionFrame() -> CGRect?
}

@MainActor
@Observable
final class SetUpDesk {
    private(set) var tour: SetUpTour
    private(set) var isMoving = true
    @ObservationIgnored let doors: any SetUpDoors
    @ObservationIgnored var onEnd: (SetUpEnd) -> Void = { _ in }
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var lastChange = 0.0
    @ObservationIgnored private var lastLook = 0.0
    @ObservationIgnored private var isLooking = false

    init(wish: String?, facts: SetUpFacts, doors: any SetUpDoors) {
        self.doors = doors
        tour = SetUpTour(wish: wish, facts: facts, way: doors.way, at: Self.now)
        doors.tell = { [weak self] in self?.hear($0) }
    }

    static var now: Double { Date.now.timeIntervalSinceReferenceDate }

    var wish: String {
        get { tour.wish }
        set { tour.wish = newValue }
    }

    var setting: SetUpWords.Setting {
        SetUpWords.Setting(way: tour.way, macName: doors.macName, hasSound: tour.facts.hasSound && ![.soundPassword, .soundNotAdded, .soundFailed].contains(tour.scene), hasWish: tour.hasWish, canPlay: doors.canPlay, shortcut: doors.shortcut)
    }

    func press(_ press: SetUpPress) { change { $0.press(press, at: Self.now) } }
    func hear(_ news: SetUpNews) { change { $0.hear(news, at: Self.now) } }

    func start() {
        guard loop == nil else { return }
        lastChange = Self.now
        loop = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                turn()
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    func stop() {
        loop?.cancel()
        loop = nil
    }

    private func turn() {
        change { $0.pass(at: Self.now) }
        if tour.scene.step != nil, Self.now - lastLook >= 0.5 { look() }
        let moves = Self.now - lastChange < SetUpMotion.settled || [.helloPlays, .soundTries, .soundTalks].contains(tour.scene)
        if moves != isMoving { isMoving = moves }
    }

    private func look() {
        guard !isLooking else { return }
        (isLooking, lastLook) = (true, Self.now)
        Task {
            let facts = await doors.look(at: tour.scene.step)
            isLooking = false
            change { $0.see(facts, at: Self.now) }
        }
    }

    private func change(_ work: (inout SetUpTour) -> [SetUpOrder]) {
        var next = tour
        let orders = work(&next)
        if next != tour {
            let isNewScene = next.scene != tour.scene || next.tick != tour.tick
            let looksAgain = next.lookedAgain != tour.lookedAgain
            tour = next
            if isNewScene || looksAgain {
                lastChange = Self.now
                isMoving = true
            }
            if isNewScene, next.tick == nil { announce() }
        }
        for order in orders {
            if case let .finish(end) = order {
                stop()
                onEnd(end)
            } else if order == .look {
                look()
            } else {
                doors.carryOut(order)
            }
        }
    }

    private func announce() {
        let words = SetUpWords.of(tour.scene, setting)
        AccessibilityNotification.Announcement([words.head, words.text].compactMap { $0 }.joined(separator: " ")).post()
    }
}

struct SetUpView: View {
    @Bindable var desk: SetUpDesk

    var body: some View {
        SetUpScreen(tour: desk.tour, setting: desk.setting, wish: $desk.wish, isMoving: desk.isMoving, hum: { [doors = desk.doors] in doors.hum(at: $0) }, press: { desk.press($0) })
            .environment(\.setUpScale, SetUpView.scale)
            .ignoresSafeArea()
    }

    private static var scale: Double { min(1.5, max(1, NSFont.preferredFont(forTextStyle: .body).pointSize / 13)) }
}

@MainActor
final class SetUp {
    let desk: SetUpDesk
    private let helper: SetUpHelperDesk

    init(wish: String?, facts: SetUpFacts, doors: any SetUpDoors, isHidden: Bool = false, onEnd: @escaping (SetUpEnd) -> Void) {
        desk = SetUpDesk(wish: wish, facts: facts, doors: doors)
        helper = SetUpHelperDesk(desk, isHidden: isHidden)
        desk.onEnd = { [weak self] end in
            self?.helper.stop()
            onEnd(end)
        }
    }

    static func open(wish: String?, doors: any SetUpDoors, onEnd: @escaping (SetUpEnd) -> Void) async -> SetUp? {
        let facts = await doors.look(at: nil)
        if facts.openStep == nil { return nil }
        let setUp = SetUp(wish: wish, facts: facts, doors: doors, onEnd: onEnd)
        setUp.start()
        return setUp
    }

    var view: some View { SetUpView(desk: desk) }

    func start() {
        desk.start()
        helper.watch()
    }

    func close() {
        desk.stop()
        helper.stop()
    }
}
