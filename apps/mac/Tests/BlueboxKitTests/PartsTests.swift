// spec/mac/index.md, "Story: Get this Mac ready without Terminal / The app brings its own parts and keeps the yes that a person gave"
import Foundation
import Testing

@testable import BlueboxKit

final class Folder {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory.appending(path: "bluebox-mac-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }

    func write(_ words: String, to path: String, executable: Bool = false) throws {
        let file = url.appending(path: path)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(words.utf8).write(to: file)
        if executable { try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: file.path) }
    }

    func read(_ path: String) throws -> String {
        try String(contentsOf: url.appending(path: path), encoding: .utf8)
    }

    func helpers(version: Int, words: String) throws {
        let info = "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>CFBundleVersion</key><string>\(version)</string></dict></plist>"
        try write("route \(words)", to: "bluebox-audio-route", executable: true)
        try write("listener \(words)", to: "BlueboxListener.app/Contents/MacOS/bluebox-audio-tap", executable: true)
        try write("helper \(words)", to: "BlueboxHelper.app/Contents/MacOS/bluebox-phone-ui", executable: true)
        try write(info, to: "BlueboxHelper.app/Contents/Info.plist")
    }
}

@Suite struct TheParts {
    private let app: Folder
    private let data: Folder

    init() throws {
        app = try Folder()
        data = try Folder()
        try app.helpers(version: 2, words: "of the app")
    }

    @Test func theyLieWhereTheProgramLooksForThem() throws {
        try Parts(helpers: app.url, dataDir: data.url).putInPlace()
        try Parts(helpers: app.url, dataDir: data.url).putInPlace()
        #expect(try data.read("bin/bluebox-audio-route") == "route of the app")
        #expect(try data.read("bin/bluebox-audio-tap") == "listener of the app")
        #expect(try data.read("bin/bluebox-phone-ui") == "helper of the app")
        #expect(try FileManager.default.contentsOfDirectory(atPath: data.url.path).sorted() == ["BlueboxHelper.app", "BlueboxListener.app", "bin"])
    }

    @Test func aHelperThatIsNewEnoughStays() throws {
        let before = try Folder()
        try before.helpers(version: 2, words: "that has the yes")
        try Parts(helpers: before.url, dataDir: data.url).putInPlace()
        try Parts(helpers: app.url, dataDir: data.url).putInPlace()
        #expect(try data.read("bin/bluebox-phone-ui") == "helper that has the yes")
        #expect(try data.read("bin/bluebox-audio-tap") == "listener of the app")
    }

    @Test func anOlderOrBrokenHelperIsReplaced() throws {
        let before = try Folder()
        try before.helpers(version: 1, words: "that is old")
        try Parts(helpers: before.url, dataDir: data.url).putInPlace()
        try Parts(helpers: app.url, dataDir: data.url).putInPlace()
        #expect(try data.read("bin/bluebox-phone-ui") == "helper of the app")
        try FileManager.default.removeItem(at: data.url.appending(path: "BlueboxHelper.app/Contents/MacOS"))
        try Parts(helpers: app.url, dataDir: data.url).putInPlace()
        #expect(try data.read("bin/bluebox-phone-ui") == "helper of the app")
    }

    @Test func theNotebookIsOnlyForThisPerson() throws {
        var notebook = Notebook()
        notebook.port = 4290
        notebook.hasHeard = true
        try notebook.write(to: data.url)
        #expect(Notebook.read(from: data.url) == notebook)
        let rights = try FileManager.default.attributesOfItem(atPath: data.url.appending(path: "mac-app.json").path)[.posixPermissions] as? Int
        #expect(rights == 0o600)
        try data.write("broken", to: "mac-app.json")
        #expect(Notebook.read(from: data.url) == Notebook())
    }
}
