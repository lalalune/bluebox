// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import Foundation

public struct SetUpTalk: Equatable, Sendable {
    public struct Line: Equatable, Sendable {
        public let isBluebox: Bool
        public let words: [String]
        public let from: Double
        public let to: Double

        public init(_ isBluebox: Bool, _ says: String, from: Double, to: Double) {
            self.isBluebox = isBluebox
            words = says.split(separator: " ").map(String.init)
            (self.from, self.to) = (from, to)
        }

        public var who: String { isBluebox ? "Bluebox" : "Front desk" }

        func start(of word: Int) -> Double {
            let letters = words.map { Double($0.count) + 1.5 }
            return from + (to - from) * letters.prefix(word).reduce(0, +) / letters.reduce(0, +)
        }

        public func share(of word: Int, at time: Double) -> Double {
            min(1, max(0, (time - start(of: word)) / 0.22))
        }

        func loudness(at time: Double) -> Double {
            guard time > from, time < to else { return 0 }
            let word = words.indices.last { start(of: $0) <= time } ?? 0
            let next = word + 1 < words.count ? start(of: word + 1) : to
            let inside = (time - start(of: word)) / max(0.05, next - start(of: word))
            return (0.35 + 0.65 * sin(.pi * min(1, inside * 1.1))) * (0.75 + 0.25 * sin(Double(word) * 2.4))
        }
    }

    public let lines: [Line]
    public let answer: String
    public let length: Double

    public static let example = SetUpTalk(
        lines: [
            Line(true, "Hi, I'm an AI, calling for Ann. Can her cleaning move to next week?", from: 0.6, to: 5.4),
            Line(false, "Sure. Tuesday at 10:30?", from: 6.6, to: 8.8),
            Line(true, "Perfect. Please write that down.", from: 9.6, to: 11.7),
            Line(false, "Done. See her Tuesday.", from: 12.5, to: 14.2),
        ],
        answer: "Tuesday at 10:30.",
        length: 15
    )

    public func loudness(at time: Double) -> (bluebox: Double, them: Double) {
        func loud(_ isBluebox: Bool) -> Double { lines.filter { $0.isBluebox == isBluebox }.map { $0.loudness(at: time) }.max() ?? 0 }
        return (loud(true), loud(false))
    }
}
