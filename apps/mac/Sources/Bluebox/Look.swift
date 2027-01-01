import AppKit
import SwiftUI

/// The colours of the pages, from packages/design-system/tokens.json.
enum Look {
    static let page = colour(light: (0.982, 0.004, 255), dark: (0.165, 0.013, 262))
    static let card = colour(light: (1, 0, 0), dark: (0.212, 0.016, 262))
    static let text = colour(light: (0.21, 0.022, 262), dark: (0.95, 0.006, 258))
    static let softText = colour(light: (0.47, 0.022, 260), dark: (0.745, 0.016, 260))
    static let line = colour(light: (0.905, 0.01, 258), dark: (0.315, 0.018, 262))
    static let blue = colour(light: (0.51, 0.2, 260), dark: (0.74, 0.13, 256))
    static let onBlue = colour(light: (1, 0, 0), dark: (0.165, 0.013, 262))
    static let green = colour(light: (0.48, 0.12, 152), dark: (0.78, 0.14, 154))

    private typealias Oklch = (lightness: Double, chroma: Double, hue: Double)

    private static func colour(light: Oklch, dark: Oklch) -> Color {
        let (day, night) = (srgb(light), srgb(dark))
        return Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? night : day })
    }

    private static func srgb(_ colour: Oklch) -> NSColor {
        let angle = colour.hue * .pi / 180
        let (a, b) = (colour.chroma * cos(angle), colour.chroma * sin(angle))
        let l = pow(colour.lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
        let m = pow(colour.lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
        let s = pow(colour.lightness - 0.0894841775 * a - 1.291485548 * b, 3)
        func shown(_ linear: Double) -> Double {
            let bounded = min(1, max(0, linear))
            return bounded <= 0.0031308 ? 12.92 * bounded : 1.055 * pow(bounded, 1 / 2.4) - 0.055
        }
        return NSColor(
            srgbRed: shown(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
            green: shown(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
            blue: shown(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
            alpha: 1
        )
    }
}

struct MainButton: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(Look.onBlue)
            .padding(.horizontal, 20)
            .padding(.vertical, 11)
            .background(Look.blue, in: RoundedRectangle(cornerRadius: 10))
            .opacity(!isEnabled ? 0.5 : configuration.isPressed ? 0.8 : 1)
            .contentShape(RoundedRectangle(cornerRadius: 10))
    }
}

struct SideButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(Look.text)
            .padding(.horizontal, 20)
            .padding(.vertical, 10)
            .background(Look.card, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Look.line))
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(RoundedRectangle(cornerRadius: 10))
    }
}

/// The blue box: a rounded square with nine holes.
enum BlueBox {
    static func menuPicture() -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { square in
            draw(in: square, box: .black, holes: nil)
            return true
        }
        image.isTemplate = true
        return image
    }

    static func draw(in square: NSRect, box: NSColor, holes: NSColor?) {
        let unit = square.width / 32
        let path = NSBezierPath(roundedRect: square.insetBy(dx: 2 * unit, dy: 2 * unit), xRadius: 8 * unit, yRadius: 8 * unit)
        let dots = NSBezierPath()
        for x in [10.0, 16, 22] {
            for y in [10.0, 16, 22] {
                dots.appendOval(in: NSRect(x: square.minX + (x - 1.9) * unit, y: square.minY + (y - 1.9) * unit, width: 3.8 * unit, height: 3.8 * unit))
            }
        }
        box.setFill()
        if let holes {
            path.fill()
            holes.setFill()
            dots.fill()
        } else {
            path.append(dots)
            path.windingRule = .evenOdd
            path.fill()
        }
    }
}
