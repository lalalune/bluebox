// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import AppKit
import BlueboxKit
import SwiftUI

struct SetUpHelperView: View {
    let help: SetUpHelp
    let side: SetUpPlace.Side
    let listName: String
    var offersOtherWay = false
    var press: (SetUpPress) -> Void = { _ in }
    var dropped: (Bool) -> Void = { _ in }
    @Environment(\.setUpIsStill) private var isStill
    @Environment(\.setUpDrawn) private var isDrawn

    var body: some View {
        let words = SetUpHelpWords.of(help, offersOtherWay: offersOtherWay, listName: listName)
        Group { if help == .allow { pill(words) } else { card(words) } }.environment(\.colorScheme, .dark)
    }

    private func pill(_ words: SetUpHelpWords) -> some View {
        HStack(spacing: 9) {
            SetUpMoving { now in Image(systemName: "arrow.up").font(.system(size: 14, weight: .bold)).foregroundStyle(SetUpInk.blue).offset(y: isStill ? 0 : 2 - 4 * SetUpLoop.breath(now)) }
            Text(words.head).setUpSmall(15, .semibold).foregroundStyle(SetUpInk.text)
        }
        .padding(.horizontal, 18)
        .frame(height: 40)
        .setUpGlass(20, dark: true)
        .fixedSize()
        .setUpMark("helper pill")
    }

    private func card(_ words: SetUpHelpWords) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                if help == .done || help == .back { SetUpRoundTick(side: 30, share: 1) }
                Text(words.head).setUpHeadline(20).foregroundStyle(SetUpInk.text).fixedSize(horizontal: false, vertical: true).setUpMark("helper head")
                Spacer(minLength: 0)
            }
            sketch.padding(.top, hasSketch ? 14 : 0)
            if !words.lines.isEmpty {
                VStack(alignment: .leading, spacing: 11) {
                    ForEach(Array(words.lines.enumerated()), id: \.offset) { at, line in
                        HStack(alignment: .firstTextBaseline, spacing: 11) {
                            Text("\(at + 1)").setUpSmall(13, .semibold).monospacedDigit().foregroundStyle(SetUpInk.blue).frame(width: 12)
                            Text(line).setUpSmall(14.5, .medium).foregroundStyle(SetUpInk.text).fixedSize(horizontal: false, vertical: true)
                        }
                        .setUpMark("helper \(line)")
                    }
                }
                .padding(.top, 15)
            }
            if let small = words.small { Text(small).setUpSmall(13.5).foregroundStyle(SetUpInk.soft).fixedSize(horizontal: false, vertical: true).setUpMark("helper small").padding(.top, 13) }
            if let button = words.button {
                Button(button.words) { press(button.press) }.buttonStyle(SetUpQuietKey(isStrong: true)).setUpMark("helper button", .button).padding(.top, 13)
            }
        }
        .padding(18)
        .frame(width: SetUpPlace.width, alignment: .topLeading)
        .setUpGlass(22, dark: true)
    }

    private var hasSketch: Bool { [.pull, .almost, .dropped, .flip, .hearing, .phone].contains(help) }

    @ViewBuilder private var sketch: some View {
        switch help {
        case .pull, .almost: grip
        case .dropped:
            HStack(spacing: 22) {
                Image(systemName: "touchid").font(.system(size: 40)).foregroundStyle(SetUpInk.blue)
                Image(systemName: "keyboard").font(.system(size: 30)).foregroundStyle(SetUpInk.soft)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 76)
            .background(plate)
        case .flip, .hearing: SetUpMoving { now in row(now, box: false) }
        case .phone: SetUpMoving { now in row(now, box: true) }
        default: EmptyView()
        }
    }

    private var plate: some View { RoundedRectangle(cornerRadius: 15, style: .continuous).fill(.white.opacity(0.09)) }

    private var grip: some View {
        SetUpMoving { now in
            HStack(spacing: 14) {
                if side == .right { arrow("chevron.left", now, back: true) }
                if side == .below { arrow("chevron.up", now, back: true) }
                SetUpSign(side: 46).scaleEffect(isStill ? 1 : 1 + 0.045 * SetUpLoop.breath(now, 2))
                Text("Bluebox").setUpSmall(16, .semibold).foregroundStyle(SetUpInk.text)
                Spacer(minLength: 0)
                if side == .left { arrow("chevron.right", now, back: false) }
            }
            .padding(.horizontal, 16)
        }
        .frame(height: 76)
        .background(plate)
        .overlay { RoundedRectangle(cornerRadius: 15, style: .continuous).strokeBorder(.white.opacity(0.22), style: StrokeStyle(lineWidth: 1, dash: [4, 4])) }
        .overlay { if !isDrawn { SetUpGrip(dropped: dropped) } }
        .setUpMark("helper grip", .picture)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Bluebox")
        .accessibilityAction { press(.withoutPulling) }
    }

    private func arrow(_ name: String, _ now: Double, back: Bool) -> some View {
        HStack(spacing: name == "chevron.up" ? 0 : 1) {
            ForEach(0..<(name == "chevron.up" ? 1 : 3), id: \.self) { at in
                let place = back ? 2 - Double(at) : Double(at)
                Image(systemName: name).font(.system(size: 15, weight: .bold)).foregroundStyle(SetUpInk.blue).opacity(isStill ? 0.8 : 0.25 + 0.75 * SetUpLoop.breath(now - place * 0.18, 1.3))
            }
        }
    }

    private func row(_ now: Double, box: Bool) -> some View {
        let loop = SetUpLoop.at(now, every: 2.8, isStill: isStill, showing: 2)
        let on = SetUpMotion.between(loop, 0.9, 1.15) - SetUpMotion.between(loop, 2.5, 2.75)
        return HStack(spacing: 12) {
            if box {
                RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on > 0.4 ? AnyShapeStyle(SetUpInk.blue) : AnyShapeStyle(SetUpInk.strongFill)).frame(width: 22, height: 22)
                    .overlay { SetUpTick(share: on).stroke(SetUpInk.onBlue, style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round)).padding(5) }
                SetUpBone(width: 132, height: 9)
            } else {
                SetUpSign(side: 28)
                SetUpBone(width: 76, height: 9)
            }
            Spacer(minLength: 0)
            if !box { SetUpSwitch(on: on, high: 24) }
        }
        .padding(.horizontal, 14)
        .frame(height: 58)
        .background(plate)
    }
}

// MARK: Pulling the app out of the window

struct SetUpGrip: NSViewRepresentable {
    let dropped: (Bool) -> Void

    func makeNSView(context _: Context) -> SetUpGripView { SetUpGripView() }
    func updateNSView(_ view: SetUpGripView, context _: Context) { view.dropped = dropped }
}

final class SetUpGripView: NSView, NSDraggingSource {
    var dropped: (Bool) -> Void = { _ in }

    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }
    override var mouseDownCanMoveWindow: Bool { false }
    override func mouseDown(with _: NSEvent) {}

    override func mouseDragged(with event: NSEvent) {
        let side = 64.0
        let point = convert(event.locationInWindow, from: nil)
        let item = NSDraggingItem(pasteboardWriter: Bundle.main.bundleURL as NSURL)
        item.setDraggingFrame(NSRect(x: point.x - side / 2, y: point.y - side / 2, width: side, height: side), contents: NSApp.applicationIconImage)
        let pull = beginDraggingSession(with: [item], event: event, source: self)
        pull.animatesToStartingPositionsOnCancelOrFail = true
    }

    func draggingSession(_: NSDraggingSession, sourceOperationMaskFor _: NSDraggingContext) -> NSDragOperation { [.copy, .link, .generic] }

    func draggingSession(_: NSDraggingSession, endedAt _: NSPoint, operation: NSDragOperation) { dropped(!operation.isEmpty) }
}

// MARK: The window beside the list

final class SetUpPanel: NSPanel {
    init() {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        level = .floating
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        becomesKeyOnlyIfNeeded = true
        animationBehavior = .none
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        appearance = NSAppearance(named: .darkAqua)
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

private final class SetUpPanelHost: NSHostingView<AnyView> {
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
}

@MainActor
final class SetUpHelperDesk {
    private let desk: SetUpDesk
    private let panel = SetUpPanel()
    private let host = SetUpPanelHost(rootView: AnyView(EmptyView()))
    private var shown: Shown?
    private var place: SetUpPlace?
    private var lastList: CGRect?
    private var watching: Task<Void, Never>?
    private let strength: Double

    private struct Shown: Equatable {
        let help: SetUpHelp
        let side: SetUpPlace.Side
        let offersOtherWay: Bool
    }

    init(_ desk: SetUpDesk, isHidden: Bool = false) {
        self.desk = desk
        strength = isHidden ? 0 : 1
        panel.contentView = host
    }

    func watch() {
        guard watching == nil else { return }
        watching = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                follow()
                try? await Task.sleep(for: .milliseconds(shown == nil ? 250 : 83))
            }
        }
    }

    func stop() {
        watching?.cancel()
        watching = nil
        hide()
    }

    private func follow() {
        guard let help = desk.tour.help, desk.doors.mayShowHelper, let screens = Screens(), let target = target(for: help) else { return hide() }
        let screen = screens.around(target.frame)
        let offers = NSWorkspace.shared.isVoiceOverEnabled || desk.tour.offersOtherWay(at: Date.now.timeIntervalSinceReferenceDate)
        let offersNow = offers && (help == .pull || help == .almost)
        draw(Shown(help: help, side: shown?.side ?? .right, offersOtherWay: offersNow))
        let next = help == .allow ? target.frame.flatMap { SetUpPlace.under($0, on: screen, size: host.fittingSize) } : SetUpPlace.beside(target.frame, on: screen, size: host.fittingSize)
        guard let next else { return hide() }
        draw(Shown(help: help, side: next.side, offersOtherWay: offersNow))
        move(to: next, height: screens.height)
    }

    private struct Target { let frame: CGRect? }

    private func target(for help: SetUpHelp) -> Target? {
        if help == .allow { return desk.doors.questionFrame().map { Target(frame: $0) } }
        if help == .back || help == .done { return Target(frame: desk.doors.listFrame() ?? lastList) }
        guard let frame = desk.doors.listFrame() else { return nil }
        lastList = frame
        return Target(frame: frame)
    }

    private func draw(_ next: Shown) {
        guard next != shown else { return }
        shown = next
        let view = SetUpHelperView(help: next.help, side: next.side, listName: desk.tour.way.listName, offersOtherWay: next.offersOtherWay, press: { [desk] in desk.press($0) }, dropped: { [desk] in desk.hear(.dropped(onTheNames: $0)) })
        host.rootView = AnyView(view)
    }

    private func move(to next: SetUpPlace, height: Double) {
        let frame = SetUpPlace.flipped(next.frame, height: height)
        let isStill = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if !panel.isVisible {
            panel.setFrame(frame, display: true)
            panel.alphaValue = 0
            panel.orderFrontRegardless()
            NSAnimationContext.runAnimationGroup { $0.duration = isStill ? 0 : 0.18; panel.animator().alphaValue = strength }
        } else if next != place {
            NSAnimationContext.runAnimationGroup { change in
                change.duration = isStill ? 0 : 0.14
                change.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().setFrame(frame, display: true)
            }
        }
        place = next
    }

    private func hide() {
        guard shown != nil else { return }
        (shown, place) = (nil, nil)
        NSAnimationContext.runAnimationGroup { change in
            change.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.16
            panel.animator().alphaValue = 0
        } completionHandler: { [weak self] in MainActor.assumeIsolated { if self?.shown == nil { self?.panel.orderOut(nil) } } }
    }

    private struct Screens {
        let height: Double
        let all: [CGRect]
        let main: CGRect

        @MainActor init?() {
            guard let first = NSScreen.screens.first else { return nil }
            height = first.frame.height
            all = NSScreen.screens.map { [height] in SetUpPlace.flipped($0.visibleFrame, height: height) }
            main = SetUpPlace.flipped((NSScreen.main ?? first).visibleFrame, height: height)
        }

        func around(_ frame: CGRect?) -> CGRect {
            guard let frame else { return main }
            return all.max { $0.intersection(frame).size.area < $1.intersection(frame).size.area } ?? main
        }
    }
}

private extension CGSize {
    var area: Double { width * height }
}
