// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import CoreGraphics

public struct SetUpPlace: Equatable, Sendable {
    public enum Side: Sendable {
        case right
        case left
        case below
        case corner
    }

    public let frame: CGRect
    public let side: Side

    public static let gap = 14.0
    public static let down = 110.0
    public static let width = 320.0
    static let edge = 12.0

    public static func beside(_ window: CGRect?, on screen: CGRect, size: CGSize) -> SetUpPlace {
        let corner = SetUpPlace(frame: CGRect(x: screen.maxX - size.width - 24, y: screen.maxY - size.height - 24, width: size.width, height: size.height), side: .corner)
        guard let window else { return corner }
        let y = max(screen.minY + edge, min(window.minY + down, screen.maxY - size.height - edge))
        let x = max(screen.minX + edge, min(window.midX - size.width / 2, screen.maxX - size.width - edge))
        let places = [
            SetUpPlace(frame: CGRect(x: window.maxX + gap, y: y, width: size.width, height: size.height), side: .right),
            SetUpPlace(frame: CGRect(x: window.minX - gap - size.width, y: y, width: size.width, height: size.height), side: .left),
            SetUpPlace(frame: CGRect(x: x, y: window.maxY + gap, width: size.width, height: size.height), side: .below),
        ]
        return places.first { screen.insetBy(dx: edge - 0.5, dy: edge - 0.5).contains($0.frame) } ?? corner
    }

    public static func under(_ question: CGRect, on screen: CGRect, size: CGSize) -> SetUpPlace? {
        let frame = CGRect(x: question.midX - size.width / 2, y: question.maxY + 12, width: size.width, height: size.height)
        return screen.contains(frame) ? SetUpPlace(frame: frame, side: .below) : nil
    }

    public static func flipped(_ frame: CGRect, height: CGFloat) -> CGRect {
        CGRect(x: frame.minX, y: height - frame.maxY, width: frame.width, height: frame.height)
    }
}

public struct SetUpLayout: Equatable, Sendable {
    public let size: CGSize
    public let scale: Double

    public init(_ size: CGSize, scale: Double = 1) {
        self.size = size
        self.scale = scale
    }

    public static let smallest = CGSize(width: 900, height: 560)

    public var isLow: Bool { size.height < 720 }
    public var isNarrow: Bool { size.width < 1000 }
    public var showsPicture: Bool { size.width >= 820 * min(scale, 1.25) && size.height >= 500 }

    public var column: CGRect {
        let width = min(720, size.width - 96)
        return CGRect(x: (size.width - width) / 2, y: 0, width: width, height: size.height)
    }

    public var bar: CGRect { CGRect(x: column.minX, y: size.height - 24 - 64, width: column.width, height: 64) }
    public var line: Double { stage.minY - 48 }

    public var stage: CGRect {
        let width = min(1000, size.width - 96)
        let top = isLow ? 118.0 : 150.0
        return CGRect(x: (size.width - width) / 2, y: top, width: width, height: size.height - 88 - 40 - top)
    }

    public var words: CGRect {
        CGRect(x: stage.minX, y: stage.minY, width: showsPicture ? stage.width * 0.42 : stage.width, height: stage.height)
    }

    public var picture: CGRect {
        let width = stage.width * 0.53
        return CGRect(x: stage.maxX - width, y: stage.minY - 6, width: width, height: stage.height + 12)
    }

    public var headline: Double { (isNarrow ? 34 : 44) * min(scale, 1.2) }
}
