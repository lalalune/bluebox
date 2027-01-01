// spec/mac/index.md, "Story: Use Bluebox like any other app / Bluebox comes back by itself, but not for ever"
import Foundation

public struct Restarts: Sendable {
    public enum Next: Equatable, Sendable {
        case again(after: TimeInterval)
        case givesUp
    }

    static let calm: TimeInterval = 300

    private let waits: [TimeInterval]
    private var ends: [Date] = []

    public init(waits: [TimeInterval] = [1, 2, 5, 10, 20]) {
        self.waits = waits
    }

    public mutating func forget() {
        ends = []
    }

    public mutating func next(endedAt now: Date) -> Next {
        ends = ends.filter { now.timeIntervalSince($0) < Restarts.calm }
        ends.append(now)
        return ends.count > waits.count ? .givesUp : .again(after: waits[ends.count - 1])
    }
}
