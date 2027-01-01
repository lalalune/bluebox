// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpMark {
    enum Kind { case words, button, picture, part }

    let name: String
    let kind: Kind
    let place: Anchor<CGRect>
}

struct SetUpMarks: PreferenceKey {
    static let defaultValue: [SetUpMark] = []
    static func reduce(value: inout [SetUpMark], nextValue: () -> [SetUpMark]) { value += nextValue() }
}

extension View {
    func setUpMark(_ name: String, _ kind: SetUpMark.Kind = .words) -> some View {
        transformAnchorPreference(key: SetUpMarks.self, value: .bounds) { $0.append(SetUpMark(name: name, kind: kind, place: $1)) }
    }
}

struct SetUpComing: ViewModifier {
    let share: Double
    @Environment(\.setUpIsStill) private var isStill

    func body(content: Content) -> some View {
        content.opacity(share).blur(radius: isStill ? 0 : 7 * (1 - share)).offset(y: isStill ? 0 : 9 * (1 - share))
    }
}

struct SetUpScreen: View {
    let tour: SetUpTour
    let basics: SetUpWords.Setting
    @Binding var wish: String
    var isMoving = true
    var hum: (Double) -> SetUpHum = { _ in .quiet }
    var press: (SetUpPress) -> Void = { _ in }

    init(tour: SetUpTour, setting: SetUpWords.Setting, wish: Binding<String>, isMoving: Bool = true, hum: @escaping (Double) -> SetUpHum = { _ in .quiet }, press: @escaping (SetUpPress) -> Void = { _ in }) {
        (self.tour, basics, _wish, self.isMoving, self.hum, self.press) = (tour, setting, wish, isMoving, hum, press)
    }

    @State private var isChanging = false
    @FocusState private var isWriting: Bool
    @Environment(\.setUpScale) private var scale
    @Environment(\.setUpDrawn) private var isDrawn
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        GeometryReader { room in
            let layout = SetUpLayout(room.size, scale: scale)
            let setting = setting(layout)
            SetUpMoving(isPaused: !isMoving) { now in
                ZStack(alignment: .topLeading) {
                    line(layout, now)
                    if tour.scene.isHello || isLeaving(now) && tour.before?.isHello == true { hello(layout, setting, now) }
                    if tour.scene.step != nil || isLeaving(now) && tour.before?.step != nil { step(layout, setting, now) }
                    if tour.scene.asksForAWish || isLeaving(now) && tour.before?.asksForAWish == true { wishWords(layout, setting, now) }
                    bar(layout, now)
                }
                .frame(width: room.size.width, height: room.size.height, alignment: .topLeading)
            }
        }
        .background(SetUpInk.window)
        .onChange(of: tour.scene, initial: true) { _, scene in
            isChanging = false
            isWriting = scene.asksForAWish && (scene == .wish || !tour.hasWish)
        }
    }

    private func setting(_ layout: SetUpLayout) -> SetUpWords.Setting {
        var setting = basics
        (setting.seesPicture, setting.word) = (layout.showsPicture, tour.word)
        return setting
    }

    private func isLeaving(_ now: Double) -> Bool { now - tour.since < SetUpMotion.out }

    // MARK: The line

    private func middle(_ layout: SetUpLayout) -> Double { layout.size.height * 0.5 + 6 }
    private func helloTop(_ layout: SetUpLayout) -> Double { max(layout.isLow ? 84 : 110, layout.size.height * 0.5 - 172) }

    @ViewBuilder private func line(_ layout: SetUpLayout, _ now: Double) -> some View {
        let time = now - tour.since
        if tour.scene.isHello || tour.before?.isHello == true && time < 0.4 {
            SetUpLine(reach: tour.scene.isHello ? 1 : 1 - SetUpMotion.ease(time / 0.4), time: now, hum: hum(now), restingShows: false)
                .opacity(tour.scene.isHello ? 1 : 1 - SetUpMotion.ease(time / 0.4))
                .offset(y: helloTop(layout) + 146 - SetUpLine.height / 2)
        }
        if tour.scene.step != nil || tour.scene == .ready {
            let comes = tour.before?.step == nil && tour.scene != .ready ? SetUpMotion.coming(after: time) : 1
            var hums = hum(now)
            let _ = hums.pluck = tour.tick ?? (tour.scene == .ready ? tour.since : nil)
            SetUpLine(reach: tour.line.value(at: isStill ? now + 9 : now), time: now, hum: hums).opacity(comes).offset(y: layout.line - SetUpLine.height / 2)
        }
    }

    // MARK: Hello

    private func hello(_ layout: SetUpLayout, _ setting: SetUpWords.Setting, _ now: Double) -> some View {
        let top = helloTop(layout)
        let size = layout.column.width >= 700 ? 52.0 : 42.0
        return ZStack(alignment: .topLeading) {
            both(setting, now) { scene, words, came, isNow in
                if scene.isHello {
                    let before = other(than: scene, setting)
                    ZStack(alignment: .topLeading) {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(words.head).setUpHeadline(size).foregroundStyle(SetUpInk.text).accessibilityAddTraits(.isHeader).setUpMark("head").modifier(same(words.head == before?.head, came(0), isNow))
                            if let text = words.text { Text(text).setUpText(17).foregroundStyle(SetUpInk.soft).setUpMark("text").modifier(SetUpComing(share: came(0.05))) }
                        }
                        .offset(y: top)
                        if scene != .helloPlays {
                            VStack(alignment: .leading, spacing: 18) {
                                keys(words, now, tick: 0)
                                if let small = words.small { Text(small).setUpText(13.5).foregroundStyle(SetUpInk.faint).setUpMark("small") }
                            }
                            .modifier(SetUpComing(share: came(0.1)))
                            .offset(y: top + 196)
                        }
                        if scene == .helloPlays {
                            SetUpTalkView(time: now - tour.since, width: layout.column.width).opacity(came(0)).offset(y: top + 196)
                        }
                    }
                }
            }
            if tour.scene == .helloPlays {
                keys(SetUpWords.of(.helloPlays, setting), now, tick: 0, isPlain: true)
                    .frame(width: layout.size.width - 24, alignment: .trailing)
                    .offset(x: -layout.column.minX, y: layout.size.height - 60)
                    .opacity(SetUpMotion.coming(after: now - tour.since, late: 0.4))
            }
        }
        .frame(width: layout.column.width, alignment: .topLeading)
        .offset(x: layout.column.minX)
    }

    // MARK: A step

    private func step(_ layout: SetUpLayout, _ setting: SetUpWords.Setting, _ now: Double) -> some View {
        let tick = tickShare(now)
        return ZStack(alignment: .topLeading) {
            both(setting, now) { scene, words, came, isNow in
                if let step = scene.step {
                    let before = other(than: scene, setting)
                    let stays = (isNow ? tour.before : tour.scene)?.step == step
                    VStack(alignment: .leading, spacing: 0) {
                        Text(SetUpWords.count(step)).setUpText(15, .medium).monospacedDigit().foregroundStyle(SetUpInk.faint).setUpMark("count").modifier(same(stays, came(0), isNow))
                        Text(words.head).setUpHeadline(layout.headline).foregroundStyle(SetUpInk.text).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader).setUpMark("head").modifier(same(words.head == before?.head, came(0), isNow))
                            .padding(.top, 12)
                        if let text = words.text {
                            Text(text).setUpText(17).lineSpacing(4).foregroundStyle(SetUpInk.soft).fixedSize(horizontal: false, vertical: true).setUpMark("text").modifier(same(words.head == before?.head && text == before?.text, came(0.05), isNow)).padding(.top, 14)
                        }
                        keys(words, now, tick: isNow ? tick : 0).modifier(SetUpComing(share: words.head == before?.head && words.main == before?.main && words.quiet == before?.quiet ? (isNow ? 1 : 0) : came(0.1))).padding(.top, 30)
                        if let small = words.small {
                            Text(small).setUpText(14).foregroundStyle(SetUpInk.faint).fixedSize(horizontal: false, vertical: true).setUpMark("small").modifier(same(words.head == before?.head && small == before?.small, came(0.14), isNow)).opacity(1 - tick).padding(.top, 22)
                        }
                    }
                    .frame(width: layout.words.width, alignment: .topLeading)
                    .offset(x: layout.words.minX, y: layout.words.minY)
                }
            }
            if layout.showsPicture { SetUpMoving { picture(layout, setting, $0) } }
        }
    }

    @ViewBuilder private func picture(_ layout: SetUpLayout, _ setting: SetUpWords.Setting, _ now: Double) -> some View {
        let size = min(1, layout.picture.width / 520, layout.picture.height / 420)
        let time = now - tour.pictureSince
        let isLeavingTheSteps = tour.scene.step == nil
        ZStack {
            if time < SetUpMotion.out, let before = tour.pictureBefore { SetUpPictureView(picture: before, tour: tour, setting: setting, time: 9, isDone: false, hum: .quiet).opacity(SetUpMotion.leaving(after: time)).accessibilityHidden(true) }
            if let picture = tour.picture, !isLeavingTheSteps {
                SetUpPictureView(picture: picture, tour: tour, setting: setting, time: time - 0.35, isDone: tour.tick != nil, hum: hum(now))
                    .modifier(SetUpComing(share: SetUpMotion.coming(after: time, late: 0.08)))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(SetUpWords.seen(picture, setting))
                    .accessibilityAddTraits(.isImage)
            }
        }
        .frame(width: 520, height: 420)
        .contentShape(Rectangle())
        .onTapGesture { if let main = SetUpWords.of(tour.scene, setting).main, main.press != .itIsOn { press(main.press) } }
        .setUpMark("picture", .picture)
        .scaleEffect(size, anchor: .topTrailing)
        .frame(width: layout.picture.width, height: layout.picture.height, alignment: .topTrailing)
        .offset(x: layout.picture.minX, y: layout.picture.minY + (layout.picture.height - 420 * size) * 0.2)
    }

    // MARK: The wish

    private func wishWords(_ layout: SetUpLayout, _ setting: SetUpWords.Setting, _ now: Double) -> some View {
        let size = layout.column.width >= 700 ? 44.0 : 36.0
        let top = middle(layout)
        return ZStack(alignment: .topLeading) {
            both(setting, now) { scene, words, came, _ in
                if scene.asksForAWish {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(words.head).setUpHeadline(size).foregroundStyle(SetUpInk.text).accessibilityAddTraits(.isHeader).setUpMark("head").modifier(SetUpComing(share: came(0)))
                        if let text = words.text { Text(text).setUpText(17).foregroundStyle(SetUpInk.soft).setUpMark("text").modifier(SetUpComing(share: came(0.05))) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(width: layout.column.width, height: 200, alignment: .bottomLeading)
                    .offset(y: top - 34 - 200)
                    if scene == .wish {
                        ViewThatFits(in: .horizontal) { ForEach([3, 2, 1], id: \.self) { examples($0, words, now) } }
                            .frame(width: layout.column.width, alignment: .leading)
                            .modifier(SetUpComing(share: came(0.1)))
                            .offset(y: top + 64 + 20)
                    }
                    if let small = words.small {
                        HStack(spacing: 11) {
                            SetUpKeysSign().frame(width: 15, height: 15).foregroundStyle(SetUpInk.soft)
                            Text(small).setUpText(15).foregroundStyle(SetUpInk.soft).setUpMark("small")
                        }
                        .padding(.leading, 24)
                        .modifier(SetUpComing(share: came(0.5)))
                        .offset(y: top + 64 + 26)
                    }
                }
            }
        }
        .frame(width: layout.column.width, alignment: .topLeading)
        .offset(x: layout.column.minX)
    }

    private func examples(_ count: Int, _ words: SetUpWords, _ now: Double) -> some View {
        HStack(spacing: 10) {
            Text(SetUpWords.tryOne).setUpText(15).foregroundStyle(SetUpInk.faint).fixedSize().padding(.leading, 18).setUpMark("try")
            ForEach(SetUpWords.examples.prefix(count), id: \.name) { example in
                Button(example.name) { wish = example.wish }.buttonStyle(SetUpPillKey()).setUpMark(example.name, .button)
            }
            Spacer(minLength: 0)
            keys(words, now, tick: 0, isPlain: true)
        }
    }

    private func barPlace(_ layout: SetUpLayout, _ time: Double) -> (y: Double, share: Double, isHere: Bool) {
        func y(_ scene: SetUpScene) -> Double { scene.step != nil ? layout.bar.minY : middle(layout) }
        func shows(_ scene: SetUpScene) -> Bool { !scene.isHello && (scene.step == nil || tour.hasWish || isChanging) }
        let before = tour.before ?? tour.scene
        let (was, isHere) = (shows(before), shows(tour.scene))
        let from = was ? y(before) : y(tour.scene)
        let share = was == isHere ? (isHere ? 1 : 0) : isHere ? SetUpMotion.coming(after: time, late: 0.08) : SetUpMotion.leaving(after: time)
        return (from + (y(isHere ? tour.scene : before) - from) * SetUpSpring.soft.value(after: isStill ? 9 : time), share, isHere)
    }

    @ViewBuilder private func bar(_ layout: SetUpLayout, _ now: Double) -> some View {
        let place = barPlace(layout, now - tour.since)
        let isOpen = tour.scene.asksForAWish || isChanging
        if place.share > 0.001 || place.isHere {
            HStack(spacing: 14) {
                SetUpSign(side: 30)
                Group {
                    if isOpen, !isDrawn {
                        TextField(SetUpWords.placeholder, text: $wish).textFieldStyle(.plain).focused($isWriting).onSubmit(submit).onExitCommand { if isChanging { keep() } }
                            .accessibilityLabel(SetUpWords.of(.wish).head)
                    } else {
                        Text(wish.isEmpty ? SetUpWords.placeholder : wish).foregroundStyle(wish.isEmpty ? SetUpInk.faint : SetUpInk.text).lineLimit(1).truncationMode(.tail)
                    }
                }
                .setUpText(17)
                .frame(maxWidth: .infinity, alignment: .leading)
                .setUpMark("wish")
                barKey
            }
            .padding(.leading, 17)
            .padding(.trailing, 12)
            .frame(width: layout.bar.width, height: layout.bar.height)
            .setUpGlass(32)
            .opacity(place.share)
            .offset(x: layout.bar.minX, y: place.y)
            .allowsHitTesting(place.isHere)
        }
    }

    @ViewBuilder private var barKey: some View {
        if tour.scene == .ready {
            Button(SetUpWords.go) { press(.go) }.buttonStyle(SetUpMainKey(isBlue: true)).keyboardShortcut(.defaultAction).disabled(!tour.hasWish).setUpMark("go", .button)
        } else if tour.scene == .wish {
            Button(action: submit) { Image(systemName: "arrow.up").font(.system(size: 16, weight: .bold)).foregroundStyle(tour.hasWish ? SetUpInk.onMain : SetUpInk.faint).frame(width: 40, height: 40).background { Circle().fill(tour.hasWish ? SetUpInk.main : SetUpInk.fill) } }
                .buttonStyle(.plain)
                .disabled(!tour.hasWish)
                .accessibilityLabel(SetUpWords.goOn)
                .setUpMark("go on", .button)
        } else {
            Button(isChanging ? SetUpWords.keep : SetUpWords.change) { if isChanging { keep() } else { change() } }
            .buttonStyle(SetUpQuietKey())
            .setUpMark("change", .button)
        }
    }

    private func submit() {
        if tour.scene == .wish { if tour.hasWish { press(.takeWish) } } else if tour.scene == .ready { press(.go) } else { keep() }
    }

    private func change() {
        isChanging = true
        isWriting = true
    }

    private func keep() {
        isChanging = false
        press(.keepWish)
    }

    // MARK: Buttons

    private func tickShare(_ now: Double) -> Double {
        guard let tick = tour.tick else { return 0 }
        return isStill ? 1 : min(1, max(0, SetUpSpring.snappy.value(after: now - tick)))
    }

    private func keys(_ words: SetUpWords, _ now: Double, tick: Double, isPlain: Bool = false) -> some View {
        HStack(spacing: 6) {
            if let main = words.main {
                let looks = tour.isLooking(at: now) && main.press == .lookAgain
                Button { press(main.press) } label: {
                    Text(main.words).opacity(looks ? 0 : 1).overlay { if looks { SetUpLooking(time: now) } }
                }
                .buttonStyle(SetUpMainKey(tick: tick))
                .keyboardShortcut(isChanging ? nil : .defaultAction)
                .setUpMark(main.words, .button)
            } else if tick > 0 {
                SetUpRoundTick(side: 42 * min(scale, 1.3), share: tick)
            }
            ForEach(words.quiet, id: \.press) { quiet in
                Button(quiet.words) { press(quiet.press) }
                    .buttonStyle(SetUpQuietKey(isStrong: !isPlain && words.main == nil && quiet == words.quiet.first && quiet.press != .later))
                    .setUpMark(quiet.words, .button)
                    .padding(.leading, words.main == nil && quiet == words.quiet.first && quiet.press == .later ? -12 : 0)
                    .opacity(1 - min(1, tick * 2))
            }
        }
        .allowsHitTesting(tick == 0)
    }

    // MARK: Old words go, then new words come

    private func other(than scene: SetUpScene, _ setting: SetUpWords.Setting) -> SetUpWords? {
        let one = scene == tour.scene ? tour.before : tour.scene
        return one.map { SetUpWords.of($0, setting) }
    }

    private func same(_ isSame: Bool, _ came: Double, _ isNow: Bool) -> SetUpComing { SetUpComing(share: isSame ? (isNow ? 1 : 0) : came) }

    @ViewBuilder private func both(_ setting: SetUpWords.Setting, _ now: Double, @ViewBuilder _ view: @escaping (SetUpScene, SetUpWords, @escaping (Double) -> Double, Bool) -> some View) -> some View {
        let time = now - tour.since
        if let before = tour.before, time < SetUpMotion.out {
            view(before, SetUpWords.of(before, setting), { _ in SetUpMotion.leaving(after: time) }, false).allowsHitTesting(false).accessibilityHidden(true)
        }
        view(tour.scene, SetUpWords.of(tour.scene, setting), { late in tour.before == nil ? 1 : SetUpMotion.coming(after: time, late: late) }, true)
    }
}

struct SetUpKeysSign: Shape {
    func path(in box: CGRect) -> Path {
        Path { path in
            let side = box.width * 0.24
            for row in 0..<3 { for column in 0..<3 { path.addEllipse(in: CGRect(x: box.minX + Double(column) * (box.width - side) / 2, y: box.minY + Double(row) * (box.height - side) / 2, width: side, height: side)) } }
        }
    }
}

struct SetUpLooking: View {
    let time: Double

    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<3, id: \.self) { dot in Circle().fill(SetUpInk.onMain).frame(width: 6, height: 6).opacity(0.3 + 0.7 * SetUpLoop.breath(time - Double(dot) * 0.18, 0.9)) }
        }
    }
}

struct SetUpPillKey: ButtonStyle {
    @State private var isOver = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .setUpText(14.5, .medium)
            .lineLimit(1)
            .fixedSize()
            .foregroundStyle(SetUpInk.text)
            .padding(.horizontal, 15)
            .frame(height: 34)
            .background { Capsule().fill(isOver ? SetUpInk.strongFill : SetUpInk.fill) }
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(Capsule())
            .onHover { isOver = $0 }
    }
}

struct SetUpTalkView: View {
    let time: Double
    let width: Double
    @Environment(\.setUpScale) private var scale

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            ForEach(Array(SetUpTalk.example.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    Text(line.who).setUpText(14.5, .medium).foregroundStyle(line.isBluebox ? SetUpInk.blue : SetUpInk.faint).fixedSize().frame(width: 104 * scale, alignment: .leading).opacity(line.share(of: 0, at: time))
                    Text(said(line)).setUpText(20).lineSpacing(5).fixedSize(horizontal: false, vertical: true)
                }
                .setUpMark(line.words.joined(separator: " "))
            }
        }
        .frame(width: width, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }

    private func said(_ line: SetUpTalk.Line) -> AttributedString {
        var all = AttributedString()
        for (at, word) in line.words.enumerated() {
            var one = AttributedString(word + " ")
            one.foregroundColor = Color.primary.opacity(0.9 * line.share(of: at, at: time))
            all += one
        }
        return all
    }
}

struct SetUpPictureView: View {
    let picture: SetUpPicture
    let tour: SetUpTour
    let setting: SetUpWords.Setting
    let time: Double
    let isDone: Bool
    let hum: SetUpHum

    var body: some View {
        drawn.frame(width: 520, height: 420, alignment: .topLeading)
    }

    @ViewBuilder private var drawn: some View {
        switch picture {
        case .browser, .browserAsks, .plans, .noInternet: SetUpBrowserPicture(picture: picture, word: tour.word, time: time, isDone: isDone)
        case .iPhone, .iPhoneAgain: SetUpPhonePicture(isAgain: picture == .iPhoneAgain, macName: setting.macName, time: time, isDone: isDone)
        case .macSwitch: SetUpMacSwitchPicture(appName: setting.way.phoneApp.name, time: time, isDone: isDone)
        case .twoAccounts: SetUpAccountsPicture(time: time, isDone: isDone)
        case .pressingList: SetUpPressingPicture(way: setting.way, time: time, isDone: isDone)
        case .hearingList: SetUpHearingPicture(time: time, isDone: isDone)
        case .restart: SetUpRestartPicture(time: time)
        case .questions, .waiting, .talk, .nothingAdded, .inACall, .silence: SetUpSoundPicture(picture: picture, time: time, isDone: isDone, hum: hum, hasSound: setting.hasSound, hears: tour.scene == .soundTalks)
        }
    }
}
