// spec/mac/sound.md, "Story: Speak into a call without another maker's program"
import Foundation

public enum SoundChange: String, Sendable {
    case add
    case remove
}

public enum SoundAnswer: Int32, Sendable {
    case done = 0
    case failed = 1
    case notNow = 2
    case inACall = 3
    case noAnswer = 4
    case needsARestart = 5
}

public enum SoundThere: Equatable, CaseIterable, Sendable {
    case nothing
    case damaged
    case older
    case current
}

public enum SoundNeed: Equatable, Sendable {
    case nothing
    case first
    case newer
    case repair
    case anotherTry
    case restart

    public var isWork: Bool { self != .nothing && self != .restart }
}

public enum SoundPress: Equatable, Sendable {
    case asksForThePassword
    case waitsForTheEndOfTheCall
    case hasNothingToDo
}

public struct SoundPart: Sendable {
    public static let isOffered = false
    public static let microphones = ["Bluebox Sound", "BlackHole 2ch"]
    public static let ofThisApp = SoundPart(resources: Bundle.main.resourceURL ?? Bundle.main.bundleURL)
    static let systemFolder = "/Library/Audio/Plug-Ins/HAL"
    static let bundle = "BlueboxSound.driver"
    static let id = "dev.bluebox.sound"
    static let argument = "--bluebox-sound"

    let brought: URL
    let app: URL
    let folder: URL
    let maker: String?
    let service: [String]
    let startOfTheMac: Date

    public init(resources: URL) {
        self.init(
            resources: resources, folder: URL(filePath: SoundPart.systemFolder, directoryHint: .isDirectory), maker: SoundSeal.ownMaker,
            service: [Bundle.main.executablePath ?? "", SoundPart.argument], startOfTheMac: SoundPart.startOfThisMac
        )
    }

    init(resources: URL, folder: URL, maker: String?, service: [String], startOfTheMac: Date) {
        brought = resources.appending(path: SoundPart.bundle, directoryHint: .isDirectory)
        app = resources.deletingLastPathComponent().deletingLastPathComponent()
        (self.folder, self.maker, self.service, self.startOfTheMac) = (folder, maker, service, startOfTheMac)
    }

    public static func microphone(among devices: [String]) -> String? {
        microphones.first(where: devices.contains)
    }

    // MARK: What is there

    private var place: URL { folder.appending(path: SoundPart.bundle, directoryHint: .isDirectory) }

    public var isThere: Bool { there != .nothing }

    public var there: SoundThere {
        guard let facts = try? FileManager.default.attributesOfItem(atPath: place.path) else { return .nothing }
        guard facts[.type] as? FileAttributeType == .typeDirectory, SoundSeal.isWhole(place, by: rule(maker)) else { return .damaged }
        if version(of: place) < version(of: brought) { return .older }
        guard maker == nil, let exactly = SoundSeal.exactly(brought) else { return .current }
        return SoundSeal.isWhole(place, by: exactly) ? .current : .damaged
    }

    public func need(devices: [String]) -> SoundNeed {
        let facts = try? FileManager.default.attributesOfItem(atPath: place.path)
        let addedAt = facts?[.modificationDate] as? Date ?? .distantPast
        return SoundPart.need(there, isListed: devices.contains(SoundPart.microphones[0]), hasAnother: SoundPart.microphone(among: devices) != nil, hasRestarted: addedAt < startOfTheMac)
    }

    static func need(_ there: SoundThere, isListed: Bool, hasAnother: Bool, hasRestarted: Bool) -> SoundNeed {
        switch there {
        case .damaged: .repair
        case .older: .newer
        case .nothing: hasAnother ? .nothing : .first
        case .current: isListed ? .nothing : hasRestarted ? .anotherTry : .restart
        }
    }

    public static func press(_ need: SoundNeed, _ use: SoundUse) -> SoundPress {
        if !need.isWork { return .hasNothingToDo }
        return use.mayStop ? .asksForThePassword : .waitsForTheEndOfTheCall
    }

    private func version(of part: URL) -> Int {
        let info = NSDictionary(contentsOf: part.appending(path: "Contents/Info.plist"))
        return Int(info?["CFBundleVersion"] as? String ?? "") ?? -1
    }

    private static var startOfThisMac: Date {
        var time = timeval(), size = MemoryLayout<timeval>.size
        return sysctlbyname("kern.boottime", &time, &size, nil, 0) == 0 ? Date(timeIntervalSince1970: TimeInterval(time.tv_sec)) : .distantPast
    }

    // MARK: Asked by the app

    public func ask(for change: SoundChange, whileRecording name: String?) async -> SoundAnswer {
        await run([Bundle.main.executablePath ?? "", SoundPart.argument, change.rawValue] + [name].compactMap(\.self)).answer
    }

    public func use() async -> SoundUse {
        let (answer, words) = await run(service + [SoundQuestion.use.rawValue])
        return answer == .done ? SoundUse(words: words) : .noAnswer
    }

    private func run(_ command: [String]) async -> (answer: SoundAnswer, words: String) {
        let child = Process(), said = Pipe()
        child.executableURL = URL(filePath: command[0])
        child.arguments = Array(command.dropFirst())
        child.standardOutput = said
        child.standardError = FileHandle.nullDevice
        let status = await withCheckedContinuation { (answer: CheckedContinuation<Int32, Never>) in
            child.terminationHandler = { answer.resume(returning: $0.terminationReason == .exit ? $0.terminationStatus : 1) }
            do { try child.run() } catch {
                child.terminationHandler = nil
                answer.resume(returning: 1)
            }
        }
        try? said.fileHandleForWriting.close()
        let words = (try? said.fileHandleForReading.readToEnd()).map { String(decoding: $0, as: UTF8.self) } ?? ""
        return (SoundAnswer(rawValue: status) ?? .failed, words.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    @MainActor
    public static func answer(to arguments: [String], resources: URL?) -> SoundAnswer? {
        guard [3, 4].contains(arguments.count), arguments[1] == argument else { return nil }
        if let question = SoundQuestion(rawValue: arguments[2]) {
            alarm(3)
            guard let words = SoundService.answer(to: question) else { return .failed }
            print(words)
            return .done
        }
        guard let change = SoundChange(rawValue: arguments[2]), let resources else { return .failed }
        return SoundPart(resources: resources).carryOut(change, whileRecording: arguments.count == 4 ? arguments[3] : nil)
    }

    // MARK: Done as the owner of the Mac

    @MainActor
    func carryOut(_ change: SoundChange, whileRecording name: String? = nil) -> SoundAnswer {
        guard let script = script(for: change, whileRecording: name) else { return .failed }
        var problem: NSDictionary?
        NSAppleScript(source: script)?.executeAndReturnError(&problem)
        guard let problem else { return .done }
        let number = problem[NSAppleScript.errorNumber] as? Int ?? 1
        return number == userCanceledErr ? .notNow : Int32(exactly: number).flatMap(SoundAnswer.init) ?? .failed
    }

    func script(for change: SoundChange, whileRecording name: String? = nil) -> String? {
        guard isTheAppWhole, let exactly = SoundSeal.exactly(brought),
              let work = try? String(contentsOf: brought.appending(path: "Contents/Resources/change.sh"), encoding: .utf8) else { return nil }
        let question = [
            change == .add ? "Bluebox adds its sound to this Mac." : "Bluebox takes its sound off this Mac.", "All sound stops for a moment.",
            name.map { "\($0) uses the microphone now and gets a gap." },
        ].compactMap(\.self).joined(separator: " ")
        let words = ["/bin/bash", "-c", work, "bluebox", change.rawValue, folder.path, brought.path, "\(rule(maker)) and \(exactly)", String(getuid())] + service
        let command = words.map(SoundPart.shellWord).joined(separator: " ")
        let owner = folder.path == SoundPart.systemFolder ? " with prompt \(SoundPart.scriptWord(question)) with administrator privileges" : ""
        return "do shell script \(SoundPart.scriptWord(command))\(owner)"
    }

    private var isTheAppWhole: Bool {
        SoundSeal.isWhole(app, by: maker) && (app.standardizedFileURL != Bundle.main.bundleURL.standardizedFileURL || SoundSeal.isTheRunningAppWhole)
    }

    private func rule(_ maker: String?) -> String {
        ["identifier \"\(SoundPart.id)\"", maker].compactMap(\.self).joined(separator: " and ")
    }

    private static func shellWord(_ text: String) -> String {
        "'\(text.replacingOccurrences(of: "'", with: "'\\''"))'"
    }

    private static func scriptWord(_ text: String) -> String {
        "\"\(text.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\""))\""
    }
}
