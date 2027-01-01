// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpHum: Equatable, Sendable {
    var bluebox = 0.0
    var them = 0.0
    var pluck: Double?

    static let quiet = SetUpHum()
}

struct SetUpLine: View {
    static let height = 88.0

    let reach: Double
    let time: Double
    var hum = SetUpHum.quiet
    var restingShows = true
    @Environment(\.colorScheme) private var scheme
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        let form = SetUpLineForm(time: time, hum: isStill ? .quiet : hum)
        Canvas { [reach, restingShows, scheme, hum] page, size in
            let end = size.width * min(1, max(0, reach))
            func swing(_ x: Double, _ width: Double) -> Double { form.swing(x, width) }
            func path(to end: Double) -> Path {
                Path { path in
                    for x in stride(from: 0, through: end, by: 3) {
                        let point = CGPoint(x: x, y: size.height / 2 + swing(x, size.width))
                        if x == 0 { path.move(to: point) } else { path.addLine(to: point) }
                    }
                    path.addLine(to: CGPoint(x: end, y: size.height / 2 + swing(end, size.width)))
                }
            }
            if restingShows, end < size.width - 0.5 {
                var rest = Path()
                rest.move(to: CGPoint(x: end, y: size.height / 2 + swing(end, size.width)))
                for x in stride(from: end, through: size.width, by: 3) { rest.addLine(to: CGPoint(x: x, y: size.height / 2 + swing(x, size.width))) }
                page.stroke(rest, with: .color(SetUpInk.restingLine.of(scheme)), lineWidth: 1.5)
            }
            guard end > 0.5 else { return }
            let blue = SetUpInk.line.of(scheme)
            page.drawLayer { layer in
                layer.addFilter(.blur(radius: 5 + 5 * max(hum.bluebox, hum.them)))
                layer.stroke(path(to: end), with: .color(blue.opacity(scheme == .dark ? 0.8 : 0.35)), lineWidth: 3)
            }
            page.stroke(path(to: end), with: .color(blue), style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
        }
        .frame(height: SetUpLine.height)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

struct SetUpLineForm: Sendable {
    let time: Double
    let hum: SetUpHum

    func swing(_ x: Double, _ width: Double) -> Double {
        let share = x / width
        let held = pow(sin(.pi * min(1, max(0, share))), 0.7)
        func run(_ way: Double) -> Double {
            (0.5 + 0.5 * sin(share * 7.5 - way * time * 3.1 + way)) * (sin(x * 0.034 - way * time * 13) * 0.62 + sin(x * 0.081 - way * time * 19 + 1.3) * 0.38)
        }
        var total = hum.bluebox * 21 * run(1) + hum.them * 21 * run(-1)
        if let pluck = hum.pluck, time > pluck, time - pluck < 2.2 {
            let since = time - pluck
            total += exp(-3.4 * since) * 13 * (sin(.pi * share) * cos(since * 24) + 0.35 * sin(2 * .pi * share) * cos(since * 49))
        }
        return held * total
    }
}
