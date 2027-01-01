import Foundation

public struct NotUnderstood: Error {}

/// A JSON object of the program. A word that is missing or of another kind reads as empty.
struct Fields {
    private let row: [String: Any]

    init(_ row: [String: Any]) { self.row = row }

    init(_ data: Data) throws {
        guard let row = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw NotUnderstood() }
        self.row = row
    }

    var names: [String] { Array(row.keys) }

    func text(_ name: String) -> String {
        (row[name] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func textIfAny(_ name: String) -> String? {
        let text = text(name)
        return text.isEmpty ? nil : text
    }

    func isTrue(_ name: String) -> Bool { row[name] as? Bool == true }

    func time(_ name: String) -> Date? {
        (row[name] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
    }

    func texts(_ name: String) -> [String] { (row[name] as? [Any] ?? []).compactMap { $0 as? String }.filter { !$0.isEmpty } }

    func rows(_ name: String) -> [Fields] { (row[name] as? [Any] ?? []).compactMap { $0 as? [String: Any] }.map(Fields.init) }

    func inside(_ name: String) -> Fields { Fields(row[name] as? [String: Any] ?? [:]) }
}
