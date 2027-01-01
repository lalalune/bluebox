// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpInk: ShapeStyle {
    let light: Color
    let dark: Color

    init(_ light: Color, _ dark: Color) { (self.light, self.dark) = (light, dark) }

    func resolve(in environment: EnvironmentValues) -> Color { of(environment.colorScheme) }
    func of(_ scheme: ColorScheme) -> Color { scheme == .dark ? dark : light }

    private static func hex(_ value: UInt32, _ opacity: Double = 1) -> Color {
        Color(.sRGB, red: Double(value >> 16 & 0xFF) / 255, green: Double(value >> 8 & 0xFF) / 255, blue: Double(value & 0xFF) / 255, opacity: opacity)
    }

    static let window = SetUpInk(hex(0xFCFCFB), hex(0x0A0A0C))
    static let text = SetUpInk(hex(0x0C0C10, 0.94), .white.opacity(0.95))
    static let soft = SetUpInk(hex(0x0C0C10, 0.64), .white.opacity(0.62))
    static let faint = SetUpInk(hex(0x0C0C10, 0.56), .white.opacity(0.5))
    static let hair = SetUpInk(.black.opacity(0.085), .white.opacity(0.085))
    static let fill = SetUpInk(.black.opacity(0.055), .white.opacity(0.09))
    static let strongFill = SetUpInk(.black.opacity(0.1), .white.opacity(0.15))
    static let main = SetUpInk(hex(0x131316), hex(0xF5F5F4))
    static let onMain = SetUpInk(.white, hex(0x0B0B0D))
    static let blue = SetUpInk(hex(0x1B62EA), hex(0x7DB0FF))
    static let onBlue = SetUpInk(.white, hex(0x06122B))
    static let line = SetUpInk(hex(0x1F6BFF), hex(0x5F9DFF))
    static let restingLine = SetUpInk(.black.opacity(0.13), .white.opacity(0.13))
    static let bar = SetUpInk(hex(0xFAFAFC, 0.94), hex(0x222329, 0.92))
    static let barRim = SetUpInk(.black.opacity(0.1), .white.opacity(0.16))
    static let pane = SetUpInk(.white, hex(0x1A1B20))
    static let paneRim = SetUpInk(.black.opacity(0.12), .white.opacity(0.13))
    static let paneFill = SetUpInk(hex(0xF1F1F4), hex(0x27282F))
    static let paneSoft = SetUpInk(hex(0x0C0C10, 0.6), .white.opacity(0.6))
    static let bone = SetUpInk(.black.opacity(0.1), .white.opacity(0.12))
    static let red = SetUpInk(hex(0xC22A1A), hex(0xFF7A6C))
    static let shadow = SetUpInk(.black.opacity(0.13), .black.opacity(0.5))
    static let helper = SetUpInk(hex(0x1B1C21), hex(0x1B1C21))
}

struct SetUpNowKey: EnvironmentKey { static let defaultValue: Double? = nil }
struct SetUpDrawnKey: EnvironmentKey { static let defaultValue = false }
struct SetUpScaleKey: EnvironmentKey { static let defaultValue = 1.0 }
struct SetUpStillKey: EnvironmentKey { static let defaultValue: Bool? = nil }

extension EnvironmentValues {
    var setUpNow: Double? {
        get { self[SetUpNowKey.self] }
        set { self[SetUpNowKey.self] = newValue }
    }

    var setUpDrawn: Bool {
        get { self[SetUpDrawnKey.self] }
        set { self[SetUpDrawnKey.self] = newValue }
    }

    var setUpScale: Double {
        get { self[SetUpScaleKey.self] }
        set { self[SetUpScaleKey.self] = newValue }
    }

    var setUpStill: Bool? {
        get { self[SetUpStillKey.self] }
        set { self[SetUpStillKey.self] = newValue }
    }

    var setUpIsStill: Bool { setUpStill ?? accessibilityReduceMotion }
}

struct SetUpMoving<Content: View>: View {
    var isPaused = false
    @ViewBuilder let content: (Double) -> Content
    @Environment(\.setUpNow) private var fixed

    var body: some View {
        if let fixed {
            content(fixed)
        } else {
            TimelineView(.animation(minimumInterval: 1 / 60, paused: isPaused)) { content($0.date.timeIntervalSinceReferenceDate) }
        }
    }
}

// MARK: Type

private struct SetUpType: ViewModifier {
    let size: Double
    let weight: Font.Weight
    let width: Font.Width
    let grows: Bool
    @Environment(\.setUpScale) private var scale

    func body(content: Content) -> some View {
        let real = size * (grows ? scale : 1)
        return content.font(.system(size: real, weight: weight).width(width)).tracking(width == .standard ? 0 : -0.024 * real)
    }
}

extension View {
    func setUpHeadline(_ size: Double) -> some View { modifier(SetUpType(size: size, weight: .semibold, width: Font.Width(0.12), grows: false)).lineSpacing(-0.09 * size) }
    func setUpText(_ size: Double, _ weight: Font.Weight = .regular) -> some View { modifier(SetUpType(size: size, weight: weight, width: .standard, grows: true)) }
    func setUpSmall(_ size: Double, _ weight: Font.Weight = .regular) -> some View { modifier(SetUpType(size: size, weight: weight, width: .standard, grows: false)) }

    func setUpShadow(_ strength: Double = 1) -> some View { modifier(SetUpShadow(strength: strength)) }
    func setUpGlass(_ radius: Double, dark: Bool = false) -> some View { modifier(SetUpGlass(radius: radius, isDark: dark)) }
}

private struct SetUpShadow: ViewModifier {
    let strength: Double
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View { content.shadow(color: SetUpInk.shadow.of(scheme).opacity(strength), radius: 22, y: 12) }
}

private struct SetUpGlass: ViewModifier {
    let radius: Double
    let isDark: Bool
    @Environment(\.setUpDrawn) private var isDrawn
    @Environment(\.accessibilityReduceTransparency) private var isSolid
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let form = RoundedRectangle(cornerRadius: radius, style: .continuous)
        if #available(macOS 26, *), !isDrawn, !isSolid {
            content.glassEffect(isDark ? .regular.tint(.black.opacity(0.55)) : .regular, in: form)
        } else {
            content
                .background { form.fill(isDark ? AnyShapeStyle(SetUpInk.helper) : AnyShapeStyle(SetUpInk.bar)).setUpShadow() }
                .overlay { form.strokeBorder(isDark ? AnyShapeStyle(.white.opacity(0.16)) : AnyShapeStyle(SetUpInk.barRim), lineWidth: 1).allowsHitTesting(false) }
        }
    }
}

// MARK: Buttons

struct SetUpMainKey: ButtonStyle {
    var tick = 0.0
    var isBlue = false
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.setUpScale) private var scale

    func makeBody(configuration: Configuration) -> some View {
        let high = 42 * min(scale, 1.3)
        SetUpTickLayout(share: tick, high: high) {
            configuration.label
                .setUpText(15, .semibold)
                .lineLimit(1)
                .fixedSize()
                .foregroundStyle(isBlue ? SetUpInk.onBlue : SetUpInk.onMain)
                .padding(.horizontal, 22)
                .opacity(max(0, 1 - tick * 2.2))
        }
        .background {
            Capsule().fill(isBlue ? SetUpInk.blue : SetUpInk.main).opacity(1 - tick)
            Capsule().fill(SetUpInk.blue).opacity(tick)
        }
        .overlay { SetUpTick(share: (tick - 0.45) / 0.5).stroke(SetUpInk.onBlue, style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round)).frame(width: 17, height: 17) }
        .scaleEffect(configuration.isPressed ? 0.97 : 1)
        .opacity(isEnabled ? 1 : 0.4)
        .contentShape(Capsule())
        .contentShape(.focusEffect, Capsule())
        .animation(.spring(response: 0.25, dampingFraction: 0.8), value: configuration.isPressed)
    }
}

struct SetUpTickLayout: Layout {
    let share: Double
    let high: Double

    func sizeThatFits(proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let wide = Double(subviews.first?.sizeThatFits(.unspecified).width ?? 0)
        return CGSize(width: wide + (high - wide) * min(1, max(0, share)), height: high)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        subviews.first?.place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center, proposal: .unspecified)
    }
}

struct SetUpQuietKey: ButtonStyle {
    var isStrong = false
    @State private var isOver = false
    @Environment(\.setUpScale) private var scale

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .setUpText(15, .medium)
            .lineLimit(1)
            .fixedSize()
            .foregroundStyle(isOver || isStrong ? SetUpInk.text : SetUpInk.soft)
            .padding(.horizontal, isStrong ? 18 : 12)
            .frame(height: 42 * min(scale, 1.3))
            .background { Capsule().fill(SetUpInk.fill).opacity(isStrong || isOver ? 1 : 0) }
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(Capsule())
            .contentShape(.focusEffect, Capsule())
            .onHover { isOver = $0 }
    }
}

// MARK: Shapes

struct SetUpTick: Shape {
    var share: Double

    func path(in box: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: box.minX + box.width * 0.08, y: box.minY + box.height * 0.54))
            path.addLine(to: CGPoint(x: box.minX + box.width * 0.38, y: box.minY + box.height * 0.82))
            path.addLine(to: CGPoint(x: box.minX + box.width * 0.94, y: box.minY + box.height * 0.2))
        }
        .trimmedPath(from: 0, to: min(1, max(0, share)))
    }
}

struct SetUpSign: View {
    let side: Double

    var body: some View {
        RoundedRectangle(cornerRadius: side * 0.28, style: .continuous)
            .fill(SetUpInk.blue)
            .frame(width: side, height: side)
            .overlay {
                Grid(horizontalSpacing: side * 0.1, verticalSpacing: side * 0.1) {
                    ForEach(0..<3, id: \.self) { _ in
                        GridRow { ForEach(0..<3, id: \.self) { _ in Circle().fill(SetUpInk.onBlue).frame(width: side * 0.135, height: side * 0.135) } }
                    }
                }
            }
            .accessibilityHidden(true)
    }
}

struct SetUpRoundTick: View {
    let side: Double
    let share: Double

    var body: some View {
        Circle()
            .fill(SetUpInk.blue)
            .frame(width: side, height: side)
            .overlay { SetUpTick(share: (share - 0.35) / 0.6).stroke(SetUpInk.onBlue, style: StrokeStyle(lineWidth: side * 0.065, lineCap: .round, lineJoin: .round)).frame(width: side * 0.42, height: side * 0.42) }
            .scaleEffect(0.6 + 0.4 * min(1.04, share))
            .opacity(min(1, share * 3))
            .accessibilityHidden(true)
    }
}
