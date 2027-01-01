import Foundation

/// What must outlive the app: the words of the person, and which answers nobody has seen yet.
struct Paper: Codable, Equatable {
    var wish = Wish()
    /// Wishes that made room for a saved one. The last one comes back first.
    var aside: [Wish] = []
    /// The words of a saved wish or an old errand, as long as nobody changed them.
    var borrowed: Wish?
    var sent: [String: Wish] = [:]
    var waited: [String] = []
    var shown: String?

    init() {}

    init(from decoder: any Decoder) throws {
        let kept = try decoder.container(keyedBy: CodingKeys.self)
        wish = (try? kept.decode(Wish.self, forKey: .wish)) ?? Wish()
        aside = (try? kept.decode([Wish].self, forKey: .aside)) ?? []
        borrowed = try? kept.decode(Wish.self, forKey: .borrowed)
        sent = (try? kept.decode([String: Wish].self, forKey: .sent)) ?? [:]
        waited = (try? kept.decode([String].self, forKey: .waited)) ?? []
        shown = try? kept.decode(String.self, forKey: .shown)
    }

    static func file(in dataDir: URL) -> URL { dataDir.appending(path: "mac-wish.json") }

    static func read(from file: URL) -> Paper {
        (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Paper.self, from: $0) } ?? Paper()
    }

    func write(to file: URL) throws {
        try makePrivateFolder(file.deletingLastPathComponent())
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}
