// spec/mac/sound.md, "Story: Speak into a call without another maker's program"
import CoreAudio
import Foundation
import Testing

@testable import BlueboxKit

private let mac = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../..").standardizedFileURL
private let words = "Copyright (c) 2026 Bluebox Contributors. MIT License."
private let pretendMaker = "info[NSHumanReadableCopyright] = \"\(words)\""

@discardableResult
private func shell(_ program: String, _ arguments: String...) throws -> Int32 {
    let child = Process()
    child.executableURL = URL(filePath: program)
    child.arguments = arguments
    child.standardOutput = FileHandle.nullDevice
    child.standardError = FileHandle.nullDevice
    try child.run()
    child.waitUntilExit()
    return child.terminationStatus
}

private func freshFolder(_ name: String) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appending(path: "bluebox-sound-\(UUID().uuidString)/\(name)", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
}

private func seal(_ place: URL, as id: String? = nil) throws {
    let status = if let id { try shell("/usr/bin/codesign", "--force", "--sign", "-", "--identifier", id, place.path) } else { try shell("/usr/bin/codesign", "--force", "--sign", "-", place.path) }
    try #require(status == 0)
}

private struct PretendMac {
    let folder: URL

    init() throws {
        folder = try freshFolder("Mac")
        try FileManager.default.copyItem(at: mac.appending(path: "sound/test/pretend-service.sh"), to: folder.appending(path: "service"))
        try FileManager.default.createDirectory(at: folder.appending(path: "state"), withIntermediateDirectories: true)
        for (name, text) in ["use": "free", "running": "100", "speakers": "BuiltInSpeakerDevice", "microphone": "MacBook Microphone"] { set(name, text) }
    }

    var service: [String] { [folder.appending(path: "service").path] }
    func set(_ name: String, _ text: String = "yes") { try? Data((text + "\n").utf8).write(to: folder.appending(path: "state/\(name)")) }
    func lines(_ name: String) -> [String] {
        (try? String(contentsOf: folder.appending(path: "state/\(name)"), encoding: .utf8))?.split(separator: "\n").map(String.init) ?? []
    }

    var started: [String] { lines("started") }
}

@MainActor
@Suite(.serialized) struct TheSoundPart {
    static let built: URL = {
        setenv("PRETEND_PATIENCE", "3", 1)
        let folder = try! freshFolder("It's \"in\\here\"")
        precondition(try! shell("/bin/bash", mac.appending(path: "sound/build.sh").path, "--out", folder.path) == 0)
        return folder
    }()

    let app: URL
    let resources: URL
    let system: URL
    private let pretend: PretendMac

    init() throws {
        app = try freshFolder("Blue box's $(parts).app")
        resources = app.appending(path: "Contents/Resources", directoryHint: .isDirectory)
        system = try freshFolder("HAL")
        pretend = try PretendMac()
        pretend.set("folder", system.path)
        for place in [resources, app.appending(path: "Contents/MacOS")] { try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true) }
        try FileManager.default.copyItem(atPath: "/usr/bin/true", toPath: app.appending(path: "Contents/MacOS/Bluebox").path)
        let facts = ["CFBundleExecutable": "Bluebox", "CFBundleIdentifier": "dev.bluebox.test", "CFBundlePackageType": "APPL", "NSHumanReadableCopyright": words]
        try (facts as NSDictionary).write(to: app.appending(path: "Contents/Info.plist"))
        try FileManager.default.copyItem(at: TheSoundPart.built.appending(path: SoundPart.bundle), to: brought)
        try seal(app)
        try FileManager.default.createDirectory(at: system.appending(path: "Another.driver"), withIntermediateDirectories: true)
    }

    private var brought: URL { resources.appending(path: SoundPart.bundle, directoryHint: .isDirectory) }
    private var place: URL { system.appending(path: SoundPart.bundle, directoryHint: .isDirectory) }
    private var names: [String] { get throws { try FileManager.default.contentsOfDirectory(atPath: system.path).sorted() } }

    private func part(maker: String? = nil, startOfTheMac: Date = .distantPast) -> SoundPart {
        SoundPart(resources: resources, folder: system, maker: maker, service: pretend.service, startOfTheMac: startOfTheMac)
    }

    private func isWhole() throws -> Bool { try shell("/usr/bin/codesign", "--verify", "--strict", place.path) == 0 }

    private func version() -> String? { NSDictionary(contentsOf: place.appending(path: "Contents/Info.plist"))?["CFBundleVersion"] as? String }

    private func bring(version: String) throws {
        try #require(try shell("/usr/bin/plutil", "-replace", "CFBundleVersion", "-string", version, brought.appending(path: "Contents/Info.plist").path) == 0)
        try seal(brought)
        try seal(app)
    }

    @Test func itIsAddedWholeAndTakenOffAgain() throws {
        let part = part()
        #expect(part.need(devices: ["Speakers"]) == .first)
        #expect(part.carryOut(.add) == .done)
        #expect(try names == ["Another.driver", SoundPart.bundle])
        #expect(try part.there == .current && isWhole())
        #expect(part.need(devices: ["Speakers", "Bluebox Sound"]) == .nothing)
        #expect(part.carryOut(.remove) == .done)
        #expect(try names == ["Another.driver"])
        #expect(pretend.started == ["with", "without"])
        #expect(part.carryOut(.remove) == .done)
        #expect(!part.isThere && pretend.started.count == 2)
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"
    @Test(arguments: [["Bluebox Sound"], ["Bluebox Sound", "BlackHole 2ch"], []])
    func aNewerPartReachesAPersonWhoHasAnOldOne(devices: [String]) async throws {
        let part = part(maker: pretendMaker)
        #expect(part.carryOut(.add) == .done)
        try bring(version: "7")
        #expect(part.there == .older)
        let work = SoundPartWork(part: part, devices: { devices }, ask: { part.carryOut($0, whileRecording: $1) }, patience: .zero)
        #expect(work.need == .newer)
        let shown = SoundPartWords(work.need, work.state)
        #expect(shown.text.contains("newer sound") && shown.press == "Add the Bluebox sound")
        await work.add()
        #expect(version() == "7" && part.there == .current)
        try bring(version: "2")
        #expect(part.there == .current)
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"
    @Test(arguments: ["empty", "gone", "changed", "stranger", "ourName", "link", "file"], [nil, pretendMaker])
    func aDamagedOrForeignPartIsSeenAndReplaced(kind: String, maker: String?) async throws {
        let part = part(maker: maker)
        #expect(part.carryOut(.add) == .done)
        let program = place.appending(path: "Contents/MacOS/BlueboxSound")
        switch kind {
        case "empty": try Data().write(to: program)
        case "gone": try FileManager.default.removeItem(at: program)
        case "changed": try Data("else".utf8).write(to: place.appending(path: "Contents/Resources/LICENSE.txt"))
        case "stranger", "ourName":
            try FileManager.default.removeItem(at: place)
            try FileManager.default.createDirectory(at: place.appending(path: "Contents/MacOS"), withIntermediateDirectories: true)
            let facts = ["CFBundleExecutable": "BlueboxSound", "CFBundleIdentifier": SoundPart.id, "CFBundlePackageType": "BNDL", "CFBundleVersion": "999"]
            try (facts as NSDictionary).write(to: place.appending(path: "Contents/Info.plist"))
            if kind == "ourName" {
                try FileManager.default.copyItem(atPath: "/usr/bin/true", toPath: program.path)
                try seal(place)
            }
        case "link":
            try FileManager.default.moveItem(at: place, to: system.appending(path: "away"))
            try FileManager.default.createSymbolicLink(at: place, withDestinationURL: system.appending(path: "away"))
        default:
            try FileManager.default.removeItem(at: place)
            try Data("else".utf8).write(to: place)
        }
        #expect(part.there == .damaged)
        let work = SoundPartWork(part: part, devices: { ["Bluebox Sound"] }, ask: { part.carryOut($0, whileRecording: $1) }, patience: .zero)
        #expect(work.need == .repair && SoundPartWords(work.need, work.state).press != nil)
        await work.add()
        #expect(try work.need == .nothing && part.there == .current && isWhole())
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"
    @Test func nobodyIsSentToRestartASecondTime() throws {
        #expect(part().carryOut(.add) == .done)
        #expect(part().need(devices: []) == .restart)
        #expect(SoundPartWords(.restart, .resting).press == nil)
        #expect(part(startOfTheMac: .now + 60).need(devices: []) == .anotherTry)
        let shown = SoundPartWords(.anotherTry, .resting)
        #expect(shown.press == "Try again" && shown.offersToRemove)
        for state in [SoundPartWork.State.failed, .noAnswer, .needsARestart, .inACall("Zoom")] {
            for need in [SoundNeed.first, .newer, .repair, .anotherTry] { #expect(SoundPartWords(need, state).press != nil) }
        }
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"
    @Test func withoutSoundAfterwardsEverythingGoesBack() throws {
        let part = part(maker: pretendMaker)
        #expect(part.carryOut(.add) == .done)
        try bring(version: "7")
        pretend.set("silent-with-version-7")
        #expect(part.carryOut(.add) == .failed)
        #expect(try version() == "1" && isWhole())
        #expect(try names == ["Another.driver", SoundPart.bundle])
        #expect(pretend.started == ["with", "with", "with"])

        #expect(part.carryOut(.remove) == .done)
        #expect(part.carryOut(.add) == .failed)
        #expect(try names == ["Another.driver"])
        #expect(pretend.started.suffix(2) == ["with", "without"])
    }

    @Test func aMacThatStaysSilentIsToldToRestart() throws {
        pretend.set("silent-after-a-start")
        #expect(part().carryOut(.add) == .needsARestart)
        #expect(try names == ["Another.driver"])
    }

    @Test(arguments: [("BuiltInSpeakerDevice", "none", false), ("BuiltInSpeakerDevice", "Another", false), ("wireless", "BuiltInSpeakerDevice", true), ("wireless", "none", false), ("none", "none", true)])
    func theSpeakersFromBeforeAreBack(before: String, after: String, isBack: Bool) throws {
        pretend.set("speakers", before)
        pretend.set("later-speakers", after)
        #expect(part().carryOut(.add) == (isBack ? .done : .needsARestart))
        #expect(try names.contains(SoundPart.bundle) == isBack)
    }

    @Test func aSoundServiceThatMayNotBeStoppedWaitsForARestartOfTheMac() throws {
        pretend.set("may-not-stop")
        #expect(part().carryOut(.add) == .done)
        #expect(part().need(devices: ["Speakers"]) == .restart && pretend.started.isEmpty)
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
    @Test(arguments: [("call Zoom", SoundAnswer.inACall), ("", .noAnswer), ("off", .noAnswer), ("on", .noAnswer), ("free of charge", .noAnswer), ("free", .done), ("recording Voice Memos", .done)])
    func rightBeforeTheSoundStopsItLooksForACallAgain(use: String, answer: SoundAnswer) throws {
        pretend.set("use", use)
        #expect(part().carryOut(.add) == answer)
        #expect(part().isThere == (answer == .done))
        #expect(pretend.started.count == (answer == .done ? 1 : 0))
        #expect(try names.allSatisfy { !$0.hasPrefix(".") })
        let asked = pretend.lines("asked")
        if let stop = asked.firstIndex(of: "stop") { #expect(asked[..<stop].filter { $0 != "running" }.last == "use") } else { #expect(answer != .done) }
    }

    @Test func withoutTheProgramThatLooksNothingIsStopped() throws {
        try FileManager.default.removeItem(atPath: pretend.service[0])
        #expect(part().carryOut(.add) == .noAnswer)
        #expect(!part().isThere)
    }

    @Test func aCallThatComesInWhileThePasswordIsTypedIsNotCut() async {
        let part = part()
        let work = SoundPartWork(part: part, devices: { [] }, ask: { change, name in
            pretend.set("use", "call Zoom")
            return part.carryOut(change, whileRecording: name)
        }, patience: .zero)
        await work.add()
        #expect(work.state == .inACall("Zoom") && work.news == .inACall)
        #expect(!part.isThere && pretend.started.isEmpty)
        #expect(await work.callHasSound())
        #expect(await work.remove()?.title == "This Mac is in a call")
        #expect(SoundPartWords(work.need, work.state).text.hasPrefix("Zoom is in a call"))
    }

    @Test func aCallOfBlueboxItselfCountsInEveryState() async {
        let part = part()
        let work = SoundPartWork(part: part, devices: { [] }, ask: { _, _ in Issue.record("asked for the password in a call"); return .done }, patience: .zero)
        work.hasOwnCall = { true }
        await work.add()
        #expect(work.state == .inACall("Bluebox"))
        #expect(await work.callHasSound())
    }

    @Test(arguments: [(SoundAnswer.done, SetUpNews.Sound.added), (.failed, .failed), (.notNow, .notNow), (.inACall, .inACall), (.noAnswer, .failed), (.needsARestart, .failed)])
    func theSetUpHearsWhatCameOut(answer: SoundAnswer, news: SetUpNews.Sound) async {
        let work = SoundPartWork(part: part(), devices: { [] }, ask: { _, _ in answer }, patience: .zero)
        await work.add()
        #expect(work.news == news && work.state != .working)
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / Only the part this app brought goes in"
    @Test(arguments: ["changed", "stranger", "ourName", "link", "missing"], [nil, pretendMaker])
    func whatTheAppDidNotBringStaysOutAndTheOldOneStays(kind: String, maker: String?) throws {
        let part = part(maker: maker)
        #expect(part.carryOut(.add) == .done)
        let before = SoundSeal.exactly(place), script = part.script(for: .add)
        switch kind {
        case "changed": try Data("else".utf8).write(to: brought.appending(path: "Contents/Resources/LICENSE.txt"))
        case "stranger": try seal(brought, as: "some.other.part")
        case "ourName":
            try FileManager.default.removeItem(at: brought.appending(path: "Contents/MacOS/BlueboxSound"))
            try FileManager.default.copyItem(atPath: "/usr/bin/true", toPath: brought.appending(path: "Contents/MacOS/BlueboxSound").path)
            try seal(brought, as: SoundPart.id)
        case "link":
            try FileManager.default.moveItem(at: brought, to: resources.appending(path: "away"))
            try FileManager.default.createSymbolicLink(at: brought, withDestinationURL: resources.appending(path: "away"))
        default: try FileManager.default.removeItem(at: brought)
        }
        #expect(part.carryOut(.add) == .failed)
        var problem: NSDictionary?
        NSAppleScript(source: try #require(script))?.executeAndReturnError(&problem)
        #expect(problem != nil)
        #expect(try names == ["Another.driver", SoundPart.bundle])
        #expect(try SoundSeal.exactly(place) == before && isWhole() && pretend.started.count == 1)
    }

    @Test func anAppWithoutThePartNeverSaysThatItIsThere() throws {
        try FileManager.default.removeItem(at: brought)
        try seal(app)
        #expect(!part().isThere && part().need(devices: []) == .first)
        #expect(part().carryOut(.add) == .failed)
        #expect(try names == ["Another.driver"])
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / Taking it off leaves nothing behind"
    @Test(arguments: [SoundChange.add, .remove]) func whatACutOffChangeLeftIsCleanedUp(change: SoundChange) throws {
        try FileManager.default.createDirectory(at: system.appending(path: ".bluebox.AbCdEf/old"), withIntermediateDirectories: true)
        #expect(part().carryOut(change) == .done)
        #expect(try names == ["Another.driver"] + (change == .add ? [SoundPart.bundle] : []))
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / Taking it off leaves nothing behind"
    @Test func theRealMicrophoneIsGivenBackBeforeThePartGoes() throws {
        #expect(part().carryOut(.add) == .done)
        #expect(!pretend.lines("asked").contains("microphone"))
        #expect(part().carryOut(.remove) == .done)
        let asked = pretend.lines("asked")
        #expect(try #require(asked.lastIndex(of: "use")) < #require(asked.lastIndex(of: "microphone")))
        #expect(try #require(asked.lastIndex(of: "microphone")) < #require(asked.lastIndex(of: "stop")))
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / Taking it off leaves nothing behind"
    @Test func itCanAlwaysBeTakenOffWithoutCuttingACall() throws {
        #expect(part().carryOut(.add) == .done)
        pretend.set("use", "call Zoom")
        #expect(part().carryOut(.remove) == .inACall)
        #expect(part().isThere && !pretend.lines("asked").contains("microphone"))
        pretend.set("use", "")
        #expect(part().carryOut(.remove) == .needsARestart)
        #expect(!part().isThere && pretend.started == ["with"])
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
    @Test func onlyTheRealFolderAsksForThePassword() throws {
        let real = SoundPart(resources: resources, folder: URL(filePath: SoundPart.systemFolder), maker: nil, service: pretend.service, startOfTheMac: .distantPast)
        for change in [SoundChange.add, .remove] {
            #expect(try #require(real.script(for: change)).hasSuffix("All sound stops for a moment.\" with administrator privileges"))
            #expect(try #require(real.script(for: change, whileRecording: "Voice Memos")).contains("Voice Memos uses the microphone now and gets a gap."))
            #expect(try !#require(part().script(for: change)).contains("administrator"))
        }
        #expect(SoundPart(resources: resources).folder.path == SoundPart.systemFolder)
    }

    @Test func anOrdinaryStartIsNoOrder() {
        #expect(SoundPart.answer(to: ["Bluebox"], resources: resources) == nil)
        #expect(SoundPart.answer(to: ["Bluebox", "--data-dir", "/tmp"], resources: resources) == nil)
        #expect(SoundPart.answer(to: ["Bluebox", SoundPart.argument, "else"], resources: resources) == .failed)
        #expect(SoundPart.answer(to: ["Bluebox", SoundPart.argument, "add"], resources: nil) == .failed)
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / Bluebox's own part comes first, and BlackHole still works"
    @Test func ourOwnPartComesFirst() {
        #expect(SoundPart.microphone(among: ["Speakers", "BlackHole 2ch", "Bluebox Sound"]) == "Bluebox Sound")
        #expect(SoundPart.microphone(among: ["Speakers", "BlackHole 2ch"]) == "BlackHole 2ch")
        #expect(SoundPart.microphone(among: ["Speakers", "BlackHole 16ch"]) == nil)
        #expect(part().need(devices: ["BlackHole 2ch"]) == .nothing)
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"
    @Test func aChangedPartWithoutANewNumberIsNotBuilt() throws {
        let copy = try freshFolder("copy/apps/mac"), root = copy.deletingLastPathComponent().deletingLastPathComponent()
        try FileManager.default.copyItem(at: mac.appending(path: "sound"), to: copy.appending(path: "sound"))
        try Data("MIT".utf8).write(to: root.appending(path: "LICENSE"))
        let out = root.appending(path: "out").path, build = copy.appending(path: "sound/build.sh").path
        #expect(try shell("/bin/bash", build, "--out", out) == 0)
        let source = copy.appending(path: "sound/BlueboxSound.c")
        try (String(contentsOf: source, encoding: .utf8) + "\n").write(to: source, atomically: true, encoding: .utf8)
        #expect(try shell("/bin/bash", build, "--out", out) == 1)
    }
}

// spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
@Suite struct WhoUsesTheSound {
    private func program(_ name: String, _ listens: Bool = true, _ plays: Bool = false) -> SoundProgram { SoundProgram(name: name, listens: listens, plays: plays) }

    @Test func aCallIsAProgramThatListensAndPlays() {
        #expect(SoundService.use(of: []) == .free)
        #expect(SoundService.use(of: nil) == .noAnswer)
        #expect(SoundService.use(of: [program("Music", false, true), program("corespeechd"), program("avconferenced", false)]) == .free)
        #expect(SoundService.use(of: [program("replayd"), program("Music", false, true)]) == .recording("A screen recording"))
        #expect(SoundService.use(of: [program("replayd"), program("zoom.us", true, true)]) == .call("zoom.us"))
        #expect(SoundService.use(of: [program("Google Chrome Helper", true, true)]) == .call("Google Chrome"))
        #expect(SoundService.use(of: [program("avconferenced")]) == .call("Your phone"))
        #expect(SoundService.use(of: [program("bluebox-audio-tap")]) == .call("Bluebox"))
    }

    @Test func onlyAClearAnswerLetsTheSoundStop() {
        for use in [SoundUse.free, .recording("Voice Memos"), .call("zoom.us")] { #expect(SoundUse(words: use.words) == use) }
        for words in [nil, "", "off", "on", "call", "recording", "FREE", "free now"] { #expect(SoundUse(words: words) == .noAnswer) }
        #expect(SoundUse.free.mayStop && SoundUse.recording("a").mayStop && !SoundUse.call("a").mayStop && !SoundUse.noAnswer.mayStop)
        for need in [SoundNeed.first, .newer, .repair, .anotherTry] {
            #expect(SoundPart.press(need, .free) == .asksForThePassword && SoundPart.press(need, .noAnswer) == .waitsForTheEndOfTheCall)
        }
        for need in [SoundNeed.nothing, .restart] { #expect(SoundPart.press(need, .free) == .hasNothingToDo) }
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"
    @Test func everyStateHasAWayOn() {
        for there in SoundThere.allCases {
            for listed in [true, false] {
                for another in [true, false] {
                    #expect(SoundPart.need(there, isListed: listed, hasAnother: another, hasRestarted: true) != .restart)
                    if there == .older || there == .damaged { #expect(SoundPart.need(there, isListed: listed, hasAnother: another, hasRestarted: false).isWork) }
                }
            }
        }
    }

    // spec/mac/sound.md, "Story: Speak into a call without another maker's program / Taking it off leaves nothing behind"
    @Test func theRealMicrophoneIsNeverAProgram() {
        func device(_ name: String, _ kind: UInt32, _ listens: Bool = true) -> SoundDevice { SoundDevice(id: 1, name: name, uid: name, kind: kind, listens: listens) }
        let ours = device("Bluebox Sound", kAudioDeviceTransportTypeVirtual), usb = device("Desk", kAudioDeviceTransportTypeUSB), own = device("Mac", kAudioDeviceTransportTypeBuiltIn)
        #expect(SoundService.realMicrophone(among: [ours, usb, own])?.name == "Mac")
        #expect(SoundService.realMicrophone(among: [ours, device("Speakers", kAudioDeviceTransportTypeBuiltIn, false), usb])?.name == "Desk")
        #expect(SoundService.realMicrophone(among: [ours]) == nil)
        #expect(SoundService.speakers(nil) == "none" && SoundService.speakers(own) == "Mac")
        #expect(SoundService.speakers(device("AirPods", kAudioDeviceTransportTypeBluetooth, false)) == "wireless")
    }
}
