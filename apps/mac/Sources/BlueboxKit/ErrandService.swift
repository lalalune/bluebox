// spec/call/errand.md, "Story: Say who, what and go, and read one answer"
import Foundation

public enum HomeTrouble: Error, Equatable {
    /// Nobody knows if the program heard the question.
    case noAnswer
    case refused(code: String, words: String)
}

/// What the app asks of the program on this Mac. The real one and the pretend one answer alike.
public protocol ErrandService: Sendable {
    func read(_ wish: Wish) async throws -> WishAnswer
    func pick(_ places: [Int], of wishId: String) async throws -> WishAnswer
    func answer(_ words: String, to wishId: String) async throws -> WishAnswer
    /// The one yes. It is asked once and never by itself again.
    func go(_ wishId: String) async throws -> String
    func look() async throws -> Seen
    func hangUp(_ callId: String) async -> HangUp
    func callIsOver(_ callId: String) async throws
    func forgetCall(_ callId: String) async throws
    func saved() async throws -> [SavedErrand]
    func save(_ wish: Wish, as name: String) async throws
    func forget(savedId: String) async throws
}

public struct HomeErrands: ErrandService {
    private let home: Home

    public init(_ home: Home) { self.home = home }

    private static func newSession() -> URLSession {
        let settings = URLSessionConfiguration.ephemeral
        settings.connectionProxyDictionary = [:]
        settings.httpShouldSetCookies = false
        return URLSession(configuration: settings)
    }

    private static let looking = newSession()

    private enum Wait {
        static let look: TimeInterval = 12
        static let work: TimeInterval = 30
        static let reading: TimeInterval = 60
        static let person: TimeInterval = 120
    }

    private func ask(_ name: String, _ method: String = "GET", _ body: [String: any Sendable]? = nil, waits: TimeInterval) async throws -> Data {
        var request = URLRequest(url: home.address.appending(path: "api/console/\(name)"), timeoutInterval: waits)
        request.httpMethod = method
        request.setValue(home.key, forHTTPHeaderField: "X-Bluebox-Console")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        // An old connection can close at the very moment it is used again. Then nobody knows if a yes was heard, so each gets a new one.
        let session = method == "GET" ? HomeErrands.looking : HomeErrands.newSession()
        defer { if method != "GET" { session.finishTasksAndInvalidate() } }
        guard let (data, answer) = try? await session.data(for: request) else { throw HomeTrouble.noAnswer }
        let status = (answer as? HTTPURLResponse)?.statusCode ?? 0
        if status == 200 { return data }
        let said = try? Fields(data)
        let words = said?.text("message") ?? ""
        if status == 404, words.isEmpty { throw HomeTrouble.refused(code: "too_old", words: "") }
        throw HomeTrouble.refused(code: status == 401 ? "locked" : said?.textIfAny("error") ?? "failed", words: words)
    }

    private func understand<Meaning>(_ data: Data, _ read: (Data) throws -> Meaning) throws -> Meaning {
        guard let meaning = try? read(data) else { throw HomeTrouble.refused(code: "not_understood", words: "") }
        return meaning
    }

    private func act(_ action: String, _ payload: [String: any Sendable], waits: TimeInterval) async throws {
        _ = try await ask("action", "POST", ["action": action, "payload": payload], waits: waits)
    }

    public func read(_ wish: Wish) async throws -> WishAnswer {
        try await understand(ask("wish", "POST", ["who": wish.who, "what": wish.what], waits: Wait.reading), readWishAnswer)
    }

    public func pick(_ places: [Int], of wishId: String) async throws -> WishAnswer {
        try await understand(ask("wish", "POST", ["wishId": wishId, "pick": places], waits: Wait.reading), readWishAnswer)
    }

    public func answer(_ words: String, to wishId: String) async throws -> WishAnswer {
        try await understand(ask("wish", "POST", ["wishId": wishId, "answer": words], waits: Wait.reading), readWishAnswer)
    }

    /// A yes that the program took, with an answer nobody can read, is no refusal: the call may be on its way.
    public func go(_ wishId: String) async throws -> String {
        let answer = try await ask("go", "POST", ["wishId": wishId], waits: Wait.person)
        guard let errandId = try? Fields(answer).textIfAny("errandId") else { throw HomeTrouble.noAnswer }
        return errandId
    }

    public func look() async throws -> Seen {
        try await understand(ask("snapshot", waits: Wait.look), readSeen)
    }

    public func hangUp(_ callId: String) async -> HangUp { await home.hangUp(callId) }

    public func callIsOver(_ callId: String) async throws {
        try await act("killCall", ["callId": callId, "byHand": true], waits: Wait.person)
    }

    public func forgetCall(_ callId: String) async throws {
        try await act("forgetCall", ["callId": callId], waits: Wait.work)
    }

    public func saved() async throws -> [SavedErrand] {
        try await understand(ask("saved", waits: Wait.look), readSaved)
    }

    public func save(_ wish: Wish, as name: String) async throws {
        _ = try await ask("saved", "POST", ["name": name, "who": wish.who, "what": wish.what], waits: Wait.work)
    }

    public func forget(savedId: String) async throws {
        _ = try await ask("saved", "DELETE", ["savedId": savedId], waits: Wait.work)
    }
}
