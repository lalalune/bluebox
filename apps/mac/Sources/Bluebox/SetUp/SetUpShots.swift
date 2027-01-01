// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
#if DEBUG
import AppKit
import BlueboxKit
import SwiftUI

@MainActor
final class SetUpFound {
    struct One {
        let name: String
        let kind: SetUpMark.Kind
        let frame: CGRect
    }

    private(set) var all: [One] = []

    func take(_ marks: [SetUpMark], _ room: GeometryProxy) { all = marks.map { One(name: $0.name, kind: $0.kind, frame: room[$0.place]) } }
    func middle(of name: String) -> CGPoint? { all.last { $0.name == name }.map { CGPoint(x: $0.frame.midX, y: $0.frame.midY) } }

    func troubles(in size: CGSize) -> [String] {
        let room = CGRect(origin: .zero, size: size)
        let outside = all.filter { !room.insetBy(dx: -0.5, dy: -0.5).contains($0.frame) }.map { "\($0.name) is outside: \($0.frame)" }
        func mayTouch(_ one: One, _ other: One) -> Bool { [SetUpMark.Kind.part, .picture].contains(one.kind) && [SetUpMark.Kind.part, .picture].contains(other.kind) }
        let touching = all.indices.flatMap { one in
            all.indices.filter { $0 > one }.compactMap { other -> String? in
                let (a, b) = (all[one], all[other])
                if mayTouch(a, b) { return nil }
                return a.frame.insetBy(dx: 1, dy: 1).intersects(b.frame.insetBy(dx: 1, dy: 1)) ? "\(a.name) lies on \(b.name)" : nil
            }
        }
        return outside + touching
    }
}

private struct SetUpFinding: ViewModifier {
    let found: SetUpFound

    func body(content: Content) -> some View {
        content.overlayPreferenceValue(SetUpMarks.self) { marks in
            GeometryReader { room in
                let _ = found.take(marks, room)
                Color.clear
            }
        }
    }
}

struct SetUpShot {
    var walk: SetUpWalk
    var now: Double
    var pointer: CGPoint?
    var isPressed = false
    var carries = false
    var showsFinger = false
    var isOverNames = false

    var tour: SetUpTour { walk.tour }

    var setting: SetUpWords.Setting {
        SetUpWords.Setting(way: tour.way, hasSound: tour.facts.hasSound && ![.soundPassword, .soundNotAdded, .soundFailed].contains(tour.scene), hasWish: tour.hasWish)
    }

    @MainActor func screen() -> some View {
        SetUpScreen(tour: tour, setting: setting, wish: .constant(tour.wish), hum: hum)
    }

    @MainActor func hum(at time: Double) -> SetUpHum {
        if tour.scene == .helloPlays {
            let loud = SetUpTalk.example.loudness(at: time - tour.since)
            return SetUpHum(bluebox: loud.bluebox, them: loud.them)
        }
        return SetUpPretendDoors.hum(at: time, heardSince: walk.heardSince)
    }
}

struct SetUpDeskShot: View {
    static let size = CGSize(width: 1440, height: 900)

    let shot: SetUpShot
    var main = CGRect(x: 130, y: 72, width: 1180, height: 760)
    var other: CGPoint?
    var helperHeight = 190.0
    var room = SetUpDeskShot.size

    private var screen: CGRect { CGRect(x: 0, y: 30, width: room.width, height: room.height - 30) }

    private var frame: CGRect? {
        guard let window = shot.walk.mac.window ?? ([.done, .back].contains(shot.tour.help) ? .pressingList : nil) else { return nil }
        let size = SetUpPretendWindow.size(window)
        let isQuestion = [.password, .allow, .threeApps].contains(window)
        let at = other ?? (window == .browser ? CGPoint(x: 150, y: 372) : isQuestion ? CGPoint(x: 720 - size.width / 2, y: 236) : CGPoint(x: 400, y: 190))
        return CGRect(x: at.x, y: at.y, width: size.width, height: size.height + 32)
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(colors: [SetUpDeskShot.sky.0, SetUpDeskShot.sky.1], startPoint: .top, endPoint: .bottom)
            window(title: nil) { shot.screen() }.frame(width: main.width, height: main.height).offset(x: main.minX, y: main.minY)
            if let frame, let window = shot.walk.mac.window {
                self.window(title: SetUpPretendWindow.title(window)) { SetUpPretendWindow(window: window, mac: shot.walk.mac, showsFinger: shot.showsFinger) }
                    .frame(width: frame.width, height: frame.height).offset(x: frame.minX, y: frame.minY)
            }
            if let help = shot.tour.help, let place = place(help) {
                SetUpHelperView(help: help, side: place.side, listName: shot.tour.way.listName, offersOtherWay: shot.tour.offersOtherWay(at: shot.now)).fixedSize().offset(x: place.frame.minX, y: place.frame.minY)
            }
            if let pointer = shot.pointer {
                if shot.carries { SetUpSign(side: 46).shadow(color: .black.opacity(0.4), radius: 14, y: 9).offset(x: pointer.x - 23, y: pointer.y - 23) }
                SetUpHand(isPressed: shot.isPressed).offset(x: pointer.x, y: pointer.y)
            }
        }
        .frame(width: room.width, height: room.height)
        .clipped()
    }

    static let sky = (Color(red: 0.13, green: 0.19, blue: 0.33), Color(red: 0.32, green: 0.36, blue: 0.5))

    private func place(_ help: SetUpHelp) -> SetUpPlace? {
        if help == .allow { return frame.flatMap { SetUpPlace.under($0, on: screen, size: CGSize(width: 106, height: 40)) } }
        return SetUpPlace.beside(frame, on: screen, size: CGSize(width: SetUpPlace.width, height: helperHeight))
    }

    private func window(title: String?, @ViewBuilder _ content: () -> some View) -> some View {
        let form = RoundedRectangle(cornerRadius: title == nil ? 22 : 16, style: .continuous)
        return VStack(spacing: 0) {
            if let title {
                ZStack {
                    Text(title).setUpSmall(13, .semibold).foregroundStyle(SetUpInk.paneSoft)
                    lights.frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 13)
                }
                .frame(height: 32)
                .background(SetUpInk.pane)
            }
            content()
        }
        .overlay(alignment: .topLeading) { if title == nil { lights.padding(18) } }
        .clipShape(form)
        .overlay { form.strokeBorder(.white.opacity(0.16), lineWidth: 1) }
        .compositingGroup()
        .shadow(color: .black.opacity(0.42), radius: 34, y: 20)
    }

    private var lights: some View {
        HStack(spacing: 8) { ForEach(Array([Color(red: 1, green: 0.37, blue: 0.34), Color(red: 1, green: 0.74, blue: 0.18), Color(red: 0.16, green: 0.78, blue: 0.25)].enumerated()), id: \.offset) { Circle().fill($0.element).frame(width: 12, height: 12) } }
    }
}

@MainActor
enum SetUpShots {
    static let pictures = "--setup-pictures"
    static let film = "--setup-film"

    struct Kind {
        let name: String
        let size: CGSize
        var isDark = true
        var scale = 1.0
        var isStill = false
    }

    static func run(_ arguments: [String]) -> Bool {
        func value(_ name: String) -> String? { arguments.firstIndex(of: name).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
        if let folder = value(pictures) {
            drawAll(into: URL(filePath: folder, directoryHint: .isDirectory), only: value("--only"))
            return true
        }
        if let file = value(film) {
            SetUpFilm().write(to: file)
            return true
        }
        return false
    }

    static func image(_ view: some View, _ size: CGSize, now: Double, kind: Kind, pixels: Double, found: SetUpFound = SetUpFound()) -> CGImage? {
        let renderer = ImageRenderer(content: view.frame(width: size.width, height: size.height).modifier(SetUpFinding(found: found))
            .environment(\.setUpNow, now).environment(\.setUpDrawn, true).environment(\.setUpScale, kind.scale).environment(\.setUpStill, kind.isStill)
            .environment(\.colorScheme, kind.isDark ? .dark : .light))
        renderer.scale = pixels
        renderer.isOpaque = true
        return renderer.cgImage
    }

    private static func save(_ image: CGImage?, _ file: URL) {
        guard let image else { return print("NO PICTURE \(file.lastPathComponent)") }
        try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: file)
    }

    private static func moment(_ scene: SetUpScene) -> [Double] {
        switch scene.picture {
        case .browser: [1.6, 5.2, 8.6]
        case .browserAsks: [2.2]
        case .waiting: [1.3]
        case .plans: [2.6]
        case .iPhone: [1.5, 3.0, 4.6, 6.0, 8.2]
        case .iPhoneAgain: [3.2]
        case .macSwitch: [2.0, 4.6]
        case .twoAccounts: [1.4, 3.4]
        case .questions: [2.0, 5.2]
        case .talk: [1.2]
        case .restart: [2.6]
        case .hearingList: [1.2, 2.6]
        case .pressingList: [1.7, 2.9, 4.6]
        case nil: scene == .helloPlays ? [2.8, 12, 14.4] : [2]
        default: [2]
        }
    }

    private static func drawAll(into folder: URL, only: String?) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let big = CGSize(width: 1180, height: 760)
        let kinds = [
            Kind(name: "dark", size: big), Kind(name: "light", size: big, isDark: false),
            Kind(name: "small-dark", size: SetUpLayout.smallest), Kind(name: "small-light", size: SetUpLayout.smallest, isDark: false),
            Kind(name: "largetext", size: big, scale: 1.5), Kind(name: "largetext-small", size: SetUpLayout.smallest, isDark: false, scale: 1.5), Kind(name: "still", size: big, isStill: true),
        ]
        var (troubles, drawn, checked) = (0, 0, 0)
        func draw(_ name: String, _ view: some View, _ size: CGSize, _ now: Double, _ kind: Kind, strict: Bool) {
            if let only, !name.contains(only) { return }
            let found = SetUpFound()
            save(image(view, size, now: now, kind: kind, pixels: 1.5, found: found), folder.appending(path: "\(name).png"))
            drawn += 1
            if strict { checked += found.all.count }
            for trouble in strict ? found.troubles(in: size) : [] {
                troubles += 1
                print("\(name): \(trouble)")
            }
        }
        for kind in kinds {
            for (at, scene) in SetUpScene.allCases.enumerated() {
                var walk = SetUpWalk.to(scene)
                if [.accountWaits, .soundPassword, .soundAllow].contains(scene) { walk.wait(0.6) }
                let moments = kind.name == "dark" ? moment(scene) : [moment(scene).last ?? 2]
                for (number, wait) in moments.enumerated() {
                    let now = max(walk.tour.since + 1, (walk.tour.picture == nil ? walk.tour.since : walk.tour.pictureSince) + wait)
                    let shot = SetUpShot(walk: walk, now: now)
                    draw("\(kind.name)-\(at + 1 < 10 ? "0" : "")\(at + 1)-\(scene.rawValue)\(number == 0 ? "" : "-\(number + 1)")", shot.screen(), kind.size, now, kind, strict: true)
                }
            }
        }
        for (name, view, now) in helpers() { for kind in kinds.prefix(2) { draw("helper-\(kind.name)-\(name)", view, view.room, now, kind, strict: false) } }
        ticks { name, view, now in draw("tick-\(name)", view, big, now, kinds[0], strict: false) }
        print("\(drawn) pictures, \(checked) words, buttons and pictures in them. \(troubles == 0 ? "Nothing lies on anything." : "\(troubles) troubles")")
    }

    private static func ticks(_ draw: (String, AnyView, Double) -> Void) {
        for (step, scene) in [(SetUpStep.account, SetUpScene.accountNoPlan), (.iPhone, .iPhone), (.pressing, .pressingOpen)] {
            var walk = SetUpWalk.to(scene)
            switch step {
            case .account: walk.person(does: .pickPlan)
            case .iPhone: walk.press(.itIsOn)
            default: walk.person(does: .giveFinger)
            }
            for _ in 0..<30 where walk.tour.tick == nil { walk.wait(0.05) }
            guard let tick = walk.tour.tick else { continue }
            for (name, wait) in [("a", 0.12), ("b", 0.24), ("c", 0.6)] {
                let shot = SetUpShot(walk: walk, now: tick + wait)
                draw("\(step.number)-\(name)", AnyView(shot.screen()), tick + wait)
            }
        }
    }

    private static func helpers() -> [(String, SetUpDeskShot, Double)] {
        func shot(_ walk: SetUpWalk, _ wait: Double, finger: Bool = false) -> SetUpShot { SetUpShot(walk: walk, now: walk.tour.since + wait, showsFinger: finger) }
        let open = SetUpWalk.to(.pressingOpen)
        var all: [(String, SetUpDeskShot, Double)] = []
        func add(_ name: String, _ shot: SetUpShot, at: CGPoint? = nil, main: CGRect? = nil, high: Double = 190, room: CGSize = SetUpDeskShot.size) {
            var view = SetUpDeskShot(shot: shot, other: at, helperHeight: high, room: room)
            if let main { view.main = main }
            all.append((name, view, shot.now))
        }
        add("pull-right", shot(open, 1.8))
        add("pull-left", shot(open, 1.8), at: CGPoint(x: 770, y: 150))
        let little = CGRect(x: 40, y: 60, width: 920, height: 620)
        add("pull-below", shot(open, 1.8), at: CGPoint(x: 180, y: 50), main: little, room: CGSize(width: 1000, height: 800))
        add("pull-corner", shot(open, 1.8), at: CGPoint(x: 180, y: 60), main: little, room: CGSize(width: 1000, height: 700))
        var waits = open
        waits.wait(20.5)
        add("pull-after-20-seconds", shot(waits, 21))
        var beside = open
        beside.person(does: .dropBeside)
        add("almost", shot(beside, 2))
        var dropped = open
        dropped.person(does: .dropOnTheNames)
        add("dropped", shot(dropped, 2, finger: true))
        var other = waits
        other.press(.withoutPulling)
        add("without-pulling", shot(other, 23))
        var done = dropped
        done.person(does: .giveFinger)
        done.wait(0.5)
        add("done", shot(done, 3))
        add("hearing", shot(SetUpWalk.to(.soundList), 1.5))
        add("allow", shot(allowed(), 2))
        add("password", shot(passwordAsked(), 2))
        add("phone", shot(SetUpWalk.to(.macSwitchOpen), 4.6), at: CGPoint(x: 420, y: 200))
        var newest = SetUpWalk(.macOS27, wish: SetUpWords.examples[0].wish)
        newest.go(to: .pressing)
        add("macos27-first", shot(newest, 4.6))
        newest.press(.goAhead)
        newest.wait(0.6)
        add("macos27-three-apps", shot(newest, 3))
        newest.press(.noQuestionCame)
        add("macos27-plus", shot(newest, 2), high: 260)
        var oldest = SetUpWalk(.macOS14, wish: SetUpWords.examples[0].wish)
        oldest.go(to: .pressing)
        add("macos14", shot(oldest, 1.7))
        add("browser", shot(browserAsked(), 3))
        return all
    }

    private static func allowed() -> SetUpWalk {
        var walk = SetUpWalk.to(.soundAllow)
        walk.wait(0.6)
        return walk
    }

    private static func passwordAsked() -> SetUpWalk {
        var walk = SetUpWalk.to(.soundPassword)
        walk.wait(0.6)
        return walk
    }

    private static func browserAsked() -> SetUpWalk {
        var walk = SetUpWalk.to(.accountWaits)
        walk.wait(0.6)
        return walk
    }
}
#endif
