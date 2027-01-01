import Foundation

public struct Notebook: Codable, Equatable, Sendable {
    public struct Program: Codable, Equatable, Sendable {
        public var pid: Int32
        public var startedAt: Double

        public init(pid: Int32, startedAt: Double) {
            self.pid = pid
            self.startedAt = startedAt
        }
    }

    public var port: Int?
    public var program: Program?
    public var saidIPhoneIsReady: Bool?
    public var hasHeard: Bool?
    public var gettingReadyLater: Bool?

    public init() {}

    private static func file(in dataDir: URL) -> URL {
        dataDir.appending(path: "mac-app.json")
    }

    public static func read(from dataDir: URL) -> Notebook {
        guard let data = try? Data(contentsOf: file(in: dataDir)) else { return Notebook() }
        return (try? JSONDecoder().decode(Notebook.self, from: data)) ?? Notebook()
    }

    public func write(to dataDir: URL) throws {
        try makePrivateFolder(dataDir)
        let file = Notebook.file(in: dataDir)
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}

func makePrivateFolder(_ folder: URL) throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
}
