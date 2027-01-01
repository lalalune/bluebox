// spec/mac/index.md, "Story: Use Bluebox like any other app"
import Foundation

public struct PhoneCall: Equatable, Sendable {
    public let id: String
    public let number: String
    public let name: String

    public init(id: String, number: String, name: String) {
        self.id = id
        self.number = number
        self.name = name
    }

    public var who: String {
        [name, number].first { !$0.isEmpty } ?? "somebody"
    }
}

public enum Line: Equatable, Sendable {
    case quiet
    case onThePhone(PhoneCall)
    case maybeOnThePhone(PhoneCall)

    public var call: PhoneCall? {
        switch self {
        case .quiet: nil
        case let .onThePhone(call), let .maybeOnThePhone(call): call
        }
    }
}

public struct NotASnapshot: Error {}

private let quietStates: Set<String> = ["CallPrepared", "CallCompleted", "CallEnded", "CallFailed", "CallKilled"]

/// A state this app does not know counts as a call, so a newer program can never make a running call look over.
public func readLine(_ data: Data) throws -> Line {
    guard let snapshot = try JSONSerialization.jsonObject(with: data) as? [String: Any],
          let rows = (snapshot["call"] as? [String: Any])?["calls"] as? [[String: Any]] else { throw NotASnapshot() }
    let metadata = snapshot["metadata"] as? [String: Any] ?? [:]
    let names = metadata["names"] as? [String: String] ?? [:]
    let ends = metadata["callEnds"] as? [String: String] ?? [:]
    let onRealLines = rows.filter { $0["mode"] as? String != "Rehearsal" }

    func call(_ row: [String: Any]) -> PhoneCall {
        let number = row["destination"] as? String ?? ""
        return PhoneCall(id: row["callId"] as? String ?? "", number: number, name: names[number] ?? "")
    }

    if let unproved = ends.first(where: { $0.value == "MaybeOnTheLine" })?.key {
        let row = rows.first { $0["callId"] as? String == unproved }
        return .maybeOnThePhone(row.map(call) ?? PhoneCall(id: unproved, number: "", name: ""))
    }
    guard let running = onRealLines.first(where: { !quietStates.contains($0["status"] as? String ?? "") }) else { return .quiet }
    return .onThePhone(call(running))
}
