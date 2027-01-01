import Foundation

public struct Launch: Equatable, Sendable {
    public var dataDir: URL
    public var port: Int?
    public var picture: URL?

    public init(arguments: [String], homeDir: URL) {
        func value(_ name: String) -> String? {
            guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return nil }
            return arguments[at + 1]
        }
        dataDir = value("--data-dir").map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? homeDir.appending(path: ".bluebox", directoryHint: .isDirectory)
        port = value("--port").flatMap(Int.init).flatMap { (1...65535).contains($0) ? $0 : nil }
        picture = value("--picture").map { URL(fileURLWithPath: $0) }
    }
}
