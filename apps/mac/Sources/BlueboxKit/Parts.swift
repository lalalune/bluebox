// spec/mac/index.md, "Story: Get this Mac ready without Terminal / The app brings its own parts and keeps the yes that a person gave"
import Darwin
import Foundation

/// The program looks for its three helpers in the data folder, where the installer for Terminal puts them too.
public struct Parts: Sendable {
    let helpers: URL
    let dataDir: URL

    public init(helpers: URL, dataDir: URL) {
        self.helpers = helpers
        self.dataDir = dataDir
    }

    static let route = "bluebox-audio-route"
    static let listener = (app: "BlueboxListener.app", program: "bluebox-audio-tap")
    static let helper = (app: "BlueboxHelper.app", program: "bluebox-phone-ui")

    public var listenerProgram: URL { program(of: Parts.listener, in: dataDir) }

    private var bin: URL { dataDir.appending(path: "bin", directoryHint: .isDirectory) }

    private func program(of part: (app: String, program: String), in folder: URL) -> URL {
        folder.appending(path: "\(part.app)/Contents/MacOS/\(part.program)")
    }

    public func putInPlace() throws {
        try makePrivateFolder(dataDir)
        try makePrivateFolder(bin)
        if !areEqual(helpers.appending(path: Parts.route), bin.appending(path: Parts.route)) {
            try replace(bin.appending(path: Parts.route), with: helpers.appending(path: Parts.route))
        }
        if !areEqual(program(of: Parts.listener, in: helpers), listenerProgram) {
            try replace(dataDir.appending(path: Parts.listener.app), with: helpers.appending(path: Parts.listener.app))
        }
        // macOS ties its yes to the exact helper it was given for. So one that is good enough stays.
        if version(of: dataDir.appending(path: Parts.helper.app)) < version(of: helpers.appending(path: Parts.helper.app)) {
            try replace(dataDir.appending(path: Parts.helper.app), with: helpers.appending(path: Parts.helper.app))
        }
        for part in [Parts.listener, Parts.helper] {
            try link(bin.appending(path: part.program), to: program(of: part, in: dataDir))
        }
    }

    private func areEqual(_ one: URL, _ other: URL) -> Bool {
        FileManager.default.contentsEqual(atPath: one.path, andPath: other.path)
    }

    private func version(of app: URL) -> Int {
        let info = NSDictionary(contentsOf: app.appending(path: "Contents/Info.plist"))
        guard FileManager.default.isExecutableFile(atPath: program(of: Parts.helper, in: app.deletingLastPathComponent()).path) else { return -1 }
        return Int(info?["CFBundleVersion"] as? String ?? "") ?? 0
    }

    private func replace(_ place: URL, with source: URL) throws {
        let next = place.deletingLastPathComponent().appending(path: ".\(place.lastPathComponent).\(UUID().uuidString)")
        guard copyfile(source.path, next.path, nil, copyfile_flags_t(COPYFILE_DATA | COPYFILE_STAT | COPYFILE_RECURSIVE | COPYFILE_NOFOLLOW)) == 0 else {
            let code = errno
            try? FileManager.default.removeItem(at: next)
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
        if isThere(place) { try FileManager.default.removeItem(at: place) }
        try FileManager.default.moveItem(at: next, to: place)
    }

    private func link(_ place: URL, to target: URL) throws {
        if (try? FileManager.default.destinationOfSymbolicLink(atPath: place.path)) == target.path { return }
        if isThere(place) { try FileManager.default.removeItem(at: place) }
        try FileManager.default.createSymbolicLink(at: place, withDestinationURL: target)
    }

    private func isThere(_ place: URL) -> Bool {
        var info = stat()
        return lstat(place.path, &info) == 0
    }
}
