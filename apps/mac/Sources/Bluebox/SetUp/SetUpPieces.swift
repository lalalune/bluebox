// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpPane<Content: View>: View {
    var width: CGFloat?
    var height: CGFloat?
    var radius = 16.0
    @ViewBuilder let content: Content

    var body: some View {
        let form = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .frame(width: width, height: height, alignment: .topLeading)
            .background { form.fill(SetUpInk.pane).setUpShadow(0.8) }
            .clipShape(form)
            .overlay { form.strokeBorder(SetUpInk.paneRim, lineWidth: 1) }
            .setUpMark("a drawn window", .part)
    }
}

struct SetUpBone: View {
    let width: Double
    var height = 8.0

    var body: some View { Capsule().fill(SetUpInk.bone).frame(width: width, height: height) }
}

struct SetUpDots: View {
    var body: some View {
        HStack(spacing: 7) { ForEach(0..<3, id: \.self) { _ in Circle().fill(SetUpInk.bone).frame(width: 10, height: 10) } }
    }
}

struct SetUpSwitch: View {
    var on = 0.0
    var high = 20.0

    var body: some View {
        Capsule()
            .fill(SetUpInk.strongFill)
            .overlay { Capsule().fill(SetUpInk.blue).opacity(min(1, max(0, on))) }
            .overlay(alignment: .leading) { Circle().fill(.white).shadow(color: .black.opacity(0.25), radius: 1.5, y: 1).padding(high * 0.1).offset(x: high * 0.78 * on) }
            .frame(width: high * 1.78, height: high)
    }
}

struct SetUpKeyPicture: View {
    let words: String
    var isBlue = false
    var glow = 0.0

    var body: some View {
        Text(words)
            .setUpSmall(12.5, .semibold)
            .foregroundStyle(isBlue ? AnyShapeStyle(SetUpInk.onBlue) : AnyShapeStyle(SetUpInk.text))
            .lineLimit(1)
            .frame(maxWidth: .infinity)
            .frame(height: 30)
            .background { Capsule().fill(isBlue ? SetUpInk.blue : SetUpInk.paneFill) }
            .overlay { if glow > 0.01 { Capsule().strokeBorder(SetUpInk.blue, lineWidth: 2).padding(-4 - 3 * glow).opacity(0.75 * (1 - glow * 0.6)) } }
    }
}

struct SetUpPointer: Shape {
    func path(in box: CGRect) -> Path {
        let points = [(0.0, 0.0), (0.0, 0.82), (0.2, 0.64), (0.33, 0.96), (0.47, 0.9), (0.34, 0.58), (0.6, 0.57)]
        return Path { path in
            path.addLines(points.map { CGPoint(x: box.minX + $0.0 * box.width, y: box.minY + $0.1 * box.height) })
            path.closeSubpath()
        }
    }
}

struct SetUpHand: View {
    var isPressed = false

    var body: some View {
        SetUpPointer()
            .fill(.black)
            .overlay { SetUpPointer().stroke(.white, style: StrokeStyle(lineWidth: 1.6, lineJoin: .round)) }
            .frame(width: 26, height: 26)
            .scaleEffect(isPressed ? 0.88 : 1, anchor: .topLeading)
            .shadow(color: .black.opacity(0.35), radius: 3, y: 2)
    }
}

struct SetUpFinger: View {
    var press = 0.0

    var body: some View {
        Circle()
            .fill(SetUpInk.blue)
            .opacity(0.28 + 0.3 * press)
            .overlay { Circle().strokeBorder(SetUpInk.blue, lineWidth: 2) }
            .frame(width: 30, height: 30)
            .scaleEffect(1 - 0.24 * press)
    }
}

struct SetUpWave: View {
    let time: Double
    let loudness: Double
    var isBlue = false
    var count = 34

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<count, id: \.self) { at in
                let place = Double(at)
                let shape = 0.5 + 0.5 * sin(place * 0.55 - time * 9) * sin(place * 0.23 + time * 3.1)
                let edge = sin(.pi * (place + 0.5) / Double(count))
                Capsule()
                    .fill(isBlue ? SetUpInk.blue : SetUpInk.soft)
                    .frame(width: 5, height: 5 + 48 * loudness * shape * edge)
            }
        }
        .frame(height: 56)
    }
}

struct SetUpSag: View {
    let from: CGPoint
    let to: CGPoint
    let deep: Double
    var on = 1.0

    var body: some View {
        let path = Path { path in
            path.move(to: from)
            path.addQuadCurve(to: to, control: CGPoint(x: (from.x + to.x) / 2, y: max(from.y, to.y) + deep))
        }
        ZStack {
            path.stroke(SetUpInk.restingLine, style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
            path.trim(from: 0, to: min(1, max(0, on))).stroke(SetUpInk.line, style: StrokeStyle(lineWidth: 2, lineCap: .round))
        }
    }
}

struct SetUpWire: View {
    let from: CGPoint
    let to: CGPoint
    var sag = 0.0
    var on = 1.0

    var body: some View {
        let path = Path { path in
            path.move(to: from)
            path.addCurve(to: to, control1: CGPoint(x: from.x, y: from.y + (to.y - from.y) * 0.75 + sag), control2: CGPoint(x: from.x + (to.x - from.x) * 0.25, y: to.y + sag))
        }
        ZStack {
            path.stroke(SetUpInk.restingLine, style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
            path.trim(from: 0, to: min(1, max(0, on))).stroke(SetUpInk.line, style: StrokeStyle(lineWidth: 2, lineCap: .round))
        }
    }
}

struct SetUpAt<Content: View>: View {
    let x: Double
    let y: Double
    @ViewBuilder let content: Content

    var body: some View { content.fixedSize().offset(x: x, y: y) }
}

enum SetUpLoop {
    static func at(_ time: Double, every length: Double, isStill: Bool, showing: Double) -> Double {
        isStill ? showing : max(0, time).truncatingRemainder(dividingBy: length)
    }

    static func breath(_ time: Double, _ length: Double = 1.6) -> Double { 0.5 - 0.5 * cos(2 * .pi * time / length) }
}
