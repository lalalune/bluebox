// spec/mac/index.md, "Story: Use Bluebox like any other app"
import Foundation

public struct SetUpReport: Equatable, Sendable {
    public let mayHangUp: Bool
}

public enum HangUp: Equatable, Sendable {
    case closed
    case notProved
    case noAnswer
}

public struct NoAnswer: Error {}

/// The program on this Mac, asked with the key that only this person's files hold.
public struct Home: Equatable, Sendable {
    public let address: URL
    let key: String

    public init(address: URL, key: String) {
        self.address = address
        self.key = key
    }

    public static func key(in dataDir: URL) -> String? {
        let text = try? String(contentsOf: dataDir.appending(path: "console-key"), encoding: .utf8)
        return text.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.flatMap { $0.isEmpty ? nil : $0 }
    }

    public var firstPage: URL {
        var parts = URLComponents(url: address.appending(path: "/"), resolvingAgainstBaseURL: false)
        parts?.fragment = "key=\(key)"
        return parts?.url ?? address
    }

    private static let session: URLSession = {
        let settings = URLSessionConfiguration.ephemeral
        settings.connectionProxyDictionary = [:]
        settings.httpShouldSetCookies = false
        return URLSession(configuration: settings)
    }()

    private func ask(_ path: String, _ body: [String: any Sendable]? = nil, seconds: TimeInterval) async throws -> (status: Int, data: Data) {
        var request = URLRequest(url: address.appending(path: path), timeoutInterval: seconds)
        request.setValue(key, forHTTPHeaderField: "X-Bluebox-Console")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, answer) = try await Home.session.data(for: request)
        return ((answer as? HTTPURLResponse)?.statusCode ?? 0, data)
    }

    public func line() async throws -> Line {
        let answer = try await ask("api/console/snapshot", seconds: 12)
        guard answer.status == 200 else { throw NoAnswer() }
        return try readLine(answer.data)
    }

    public func hangUp(_ callId: String) async -> HangUp {
        let order: [String: any Sendable] = ["action": "killCall", "payload": ["callId": callId, "byHand": false] as [String: any Sendable]]
        guard let answer = try? await ask("api/console/action", order, seconds: 60) else { return .noAnswer }
        if answer.status == 200 { return .closed }
        guard let line = try? await line() else { return .noAnswer }
        return line == .quiet ? .closed : .notProved
    }

    public func setUp() async throws -> SetUpReport {
        let answer = try await ask("api/console/setup", seconds: 10)
        guard answer.status == 200, let report = try JSONSerialization.jsonObject(with: answer.data) as? [String: Any] else { throw NoAnswer() }
        return SetUpReport(mayHangUp: report["accessibilityTrusted"] as? Bool == true)
    }

    public func openSetting(_ pane: String) async throws {
        guard try await ask("api/console/setup/open", ["pane": pane], seconds: 10).status == 200 else { throw NoAnswer() }
    }
}
