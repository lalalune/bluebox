// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import Foundation

extension Home {
    public func setUpAccount() async -> SetUpFacts.Account {
        guard let answer = await setUpAsk("GET", "api/console/account") else { return .noAnswer }
        return Home.readSetUpAccount(status: answer.status, data: answer.data)
    }

    public func startSignIn() async -> (address: String, word: String)? {
        guard let answer = await setUpAsk("POST", "api/console/key/start"), answer.status == 200 else { return nil }
        let start = try? JSONSerialization.jsonObject(with: answer.data) as? [String: Any]
        guard let address = start?["address"] as? String, let word = start?["word"] as? String else { return nil }
        return (address, word)
    }

    static func readSetUpAccount(status: Int, data: Data) -> SetUpFacts.Account {
        let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard status == 200 else {
            return switch answer?["error"] as? String {
            case "NO_KEY", "SIGN_IN": .signedOut
            case "NO_PLAN", "NO_MONEY": .noPlan
            default: .noAnswer
            }
        }
        if answer?["plan"] is String { return .paid }
        return answer?["email"] is String ? .noPlan : .signedOut
    }

    private func setUpAsk(_ method: String, _ path: String) async -> (status: Int, data: Data)? {
        var request = URLRequest(url: address.appending(path: path), timeoutInterval: 25)
        request.httpMethod = method
        request.setValue(key, forHTTPHeaderField: "X-Bluebox-Console")
        if method == "POST" {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data("{}".utf8)
        }
        let settings = URLSessionConfiguration.ephemeral
        settings.connectionProxyDictionary = [:]
        let session = URLSession(configuration: settings)
        defer { session.finishTasksAndInvalidate() }
        guard let (data, answer) = try? await session.data(for: request) else { return nil }
        return ((answer as? HTTPURLResponse)?.statusCode ?? 0, data)
    }
}
