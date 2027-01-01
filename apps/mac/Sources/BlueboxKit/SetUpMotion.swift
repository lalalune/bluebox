// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import Foundation

public struct SetUpSpring: Equatable, Sendable {
    public let response: Double
    public let damping: Double

    public static let smooth = SetUpSpring(response: 0.46, damping: 1)
    public static let snappy = SetUpSpring(response: 0.42, damping: 0.84)
    public static let soft = SetUpSpring(response: 0.70, damping: 1)

    public init(response: Double, damping: Double) {
        (self.response, self.damping) = (response, damping)
    }

    public func value(after time: Double) -> Double {
        guard time > 0 else { return 0 }
        let pull = 2 * .pi / response
        if damping >= 1 { return 1 - (1 + pull * time) * exp(-pull * time) }
        let swing = pull * sqrt(1 - damping * damping)
        return 1 - exp(-damping * pull * time) * (cos(swing * time) + damping * pull / swing * sin(swing * time))
    }

    public var length: Double { response * 2.2 }
}

public enum SetUpMotion {
    public static let out = 0.14
    public static let pause = 0.05
    public static let `in` = 0.34
    public static let settled = 2.6

    public static func leaving(after time: Double) -> Double { 1 - ease(time / out) }
    public static func coming(after time: Double, late: Double = 0) -> Double { ease((time - out - pause - late) / `in`) }

    public static func ease(_ share: Double) -> Double {
        let bounded = min(1, max(0, share))
        return 1 - pow(1 - bounded, 3)
    }

    public static func between(_ time: Double, _ from: Double, _ to: Double) -> Double {
        let bounded = min(1, max(0, (time - from) / (to - from)))
        return bounded * bounded * (3 - 2 * bounded)
    }
}
