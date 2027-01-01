// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import Foundation

public struct SetUpNote: Codable, Equatable, Sendable {
    public var wish: String
    public var opensOnce: Bool?

    public init(wish: String, opensOnce: Bool? = nil) { (self.wish, self.opensOnce) = (wish, opensOnce) }

    private static func file(in dataDir: URL) -> URL { dataDir.appending(path: "mac-setup.json") }

    public static func read(from dataDir: URL) -> SetUpNote? {
        (try? Data(contentsOf: file(in: dataDir))).flatMap { try? JSONDecoder().decode(SetUpNote.self, from: $0) }
    }

    public func write(to dataDir: URL) throws {
        try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let file = SetUpNote.file(in: dataDir)
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}
