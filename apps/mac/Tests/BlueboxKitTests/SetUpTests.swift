// spec/mac/index.md, "Story: Get this Mac ready without Terminal / One step is open at a time"
import CoreGraphics
import Foundation
import Testing

@testable import BlueboxKit

@Suite struct TheOrderOfTheSteps {
    @Test func oneStepIsOpenAndItIsTheFirstOneMissing() {
        var facts = SetUpFacts()
        #expect(facts.openStep == .account)
        facts.account = .paid
        #expect(facts.openStep == .iPhone)
        facts.iPhoneShares = true
        #expect(facts.openStep == .sound)
        facts.hasSound = true
        #expect(facts.openStep == .sound)
        facts.mayHear = .yes
        #expect(facts.openStep == .pressing)
        facts.mayPress = true
        #expect(facts.openStep == nil && facts.stepsLeft == 0)
    }

    @Test func theWordOfThePersonDoesNotBeatAnOffSwitchOnThisMac() {
        var facts = SetUpFacts()
        facts.saidIPhoneIsOn = true
        #expect(facts.isDone(.iPhone))
        facts.macSharesCalls = false
        #expect(!facts.isDone(.iPhone))
        facts.macSharesCalls = true
        facts.sameAppleAccount = false
        #expect(!facts.isDone(.iPhone))
    }

    @Test func theMenuCountsWhatIsLeft() {
        #expect(SetUpWords.menu(stepsLeft: 0) == nil)
        #expect(SetUpWords.menu(stepsLeft: 1) == "One step left")
        #expect(SetUpWords.menu(stepsLeft: 2) == "Two steps left")
    }
}

@Suite struct TheWholeWay {
    @Test func theOrdinaryWayEndsReadyAndNothingDialsByItself() {
        var walk = SetUpWalk()
        walk.go(to: .ready)
        #expect(walk.tour.scene == .ready)
        #expect(walk.tour.line.to == 1)
        walk.wait(60)
        #expect(walk.end == nil)
        walk.press(.go)
        #expect(walk.end == .go(SetUpWords.examples[0].wish))
        #expect(walk.orders.contains(.keep("")))
    }

    @Test func onlyGoEverEndsInACall() {
        for scene in SetUpScene.allCases {
            for press in SetUpPress.allCases where press != .go {
                var walk = SetUpWalk.to(scene)
                walk.press(press)
                walk.wait(1)
                if case .go = walk.end { Issue.record("\(press) in \(scene) dials") }
            }
            guard scene != .ready else { continue }
            var walk = SetUpWalk.to(scene)
            walk.press(.go)
            #expect(walk.end == nil, "Go in \(scene)")
        }
    }

    @Test(arguments: SetUpScene.allCases) func everySceneCanBeReachedInTheTry(scene: SetUpScene) {
        #expect(SetUpWalk.to(scene).tour.scene == scene)
    }

    @Test func whatIsDoneAlreadyIsNeverAsked() {
        var walk = SetUpWalk(.everythingIsThere)
        walk.press(.skip)
        walk.write("Call Luigi's")
        walk.press(.takeWish)
        #expect(walk.tour.scene == .ready)
        #expect(walk.orders == [.stopCall, .keep("Call Luigi's")])
    }

    @Test func aStepThatIsLeftForLaterKeepsTheWish() {
        var walk = SetUpWalk.to(.pressingOpen)
        walk.press(.later)
        #expect(walk.end == .later(SetUpWords.examples[0].wish))
        #expect(walk.orders.contains(.putListAway))
        #expect(walk.tour.help == nil)
        #expect(walk.mac.facts.stepsLeft == 1)
    }

    @Test func aWishThatWaitedOpensTheFirstMissingStep() {
        let walk = SetUpWalk(.onlyTheAllow, wish: "Call Luigi's")
        #expect(walk.tour.scene == .account)
        #expect(walk.tour.hasWish)
    }

    @Test func theLineGrowsByAQuarterWithEachTick() {
        var walk = SetUpWalk(wish: "Call Luigi's")
        var seen: [Double] = [walk.tour.line.to]
        for scene in [SetUpScene.iPhone, .sound, .pressing, .ready] {
            walk.go(to: scene)
            seen.append(walk.tour.line.to)
        }
        #expect(seen == [0, 0.25, 0.5, 0.75, 1])
    }
}

@Suite struct TheAccount {
    @Test func theTickComesOnlyWithAPlan() {
        var walk = SetUpWalk.to(.accountWaits)
        walk.wait(1)
        #expect(walk.tour.word == "RIVER")
        walk.person(does: .signIn)
        walk.wait(5)
        #expect(walk.tour.scene == .accountNoPlan && walk.tour.tick == nil)
        walk.person(does: .pickPlan)
        walk.wait(0.6)
        #expect(walk.tour.tick != nil)
        walk.wait(1.2)
        #expect(walk.tour.scene == .iPhone)
    }

    @Test func aSilentServiceIsSaidAfterFiveSecondsAndComesBackByItself() {
        var walk = SetUpWalk(.noInternet, wish: "x")
        walk.wait(4)
        #expect(walk.tour.scene == .account)
        walk.wait(2)
        #expect(walk.tour.scene == .accountNoAnswer)
        walk.press(.lookAgain)
        #expect(walk.tour.scene == .accountNoAnswer && walk.tour.isLooking(at: walk.time))
        walk.person(does: .internetIsBack)
        #expect(walk.tour.scene == .account)
    }
}

@Suite struct TheIPhone {
    @Test func itTicksItselfWhenItSharesItsCalls() {
        var facts = SetUpFacts()
        facts.account = .paid
        var tour = SetUpTour(wish: "x", facts: facts, at: 0)
        #expect(tour.scene == .iPhone)
        facts.macSharesCalls = true
        facts.iPhoneShares = true
        _ = tour.see(facts, at: 1)
        #expect(tour.tick == 1)
    }

    @Test func theSecondWordIsBelieved() {
        var walk = SetUpWalk(.iPhoneIsHidden, wish: "x")
        walk.go(to: .iPhone)
        walk.press(.itIsOn)
        #expect(walk.tour.scene == .iPhoneNotYet)
        walk.wait(10)
        #expect(walk.tour.scene == .iPhoneNotYet)
        walk.press(.itIsOn)
        #expect(walk.orders.last == .rememberIPhoneIsOn && walk.tour.tick != nil)
    }

    @Test func theSwitchOfThisMacComesFirst() {
        var walk = SetUpWalk(.macSwitchIsOff, wish: "x")
        walk.go(to: .macSwitch)
        walk.press(.openPhone)
        #expect(walk.tour.help == .phone && walk.mac.window == .phoneSettings)
        walk.person(does: .tickPhone)
        #expect(walk.tour.scene == .iPhone && walk.tour.help == nil)
        #expect(walk.orders.last == .comeBack)
    }

    @Test func aTickInThePhoneAppBringsThePersonBackWhenTheIPhoneSharesAlready() {
        let walk = SetUpWalk.to(.macSwitchOpen)
        var tour = walk.tour
        var facts = tour.facts
        facts.macSharesCalls = true
        facts.iPhoneShares = true
        #expect(tour.see(facts, at: walk.time) == [.comeBack])
        #expect(tour.tick != nil && tour.help == .done)
    }

    @Test func twoAccountsWaitForOne() {
        var walk = SetUpWalk(.twoAccounts, wish: "x")
        walk.go(to: .twoAccounts)
        walk.person(does: .useOneAccount)
        #expect(walk.tour.scene == .iPhone)
    }
}

@Suite struct TheSound {
    @Test func itAsksForThePasswordThenForOneAllowThenHearsItself() {
        var walk = SetUpWalk(wish: "x")
        walk.go(to: .sound)
        walk.go(to: .pressing)
        let orders = walk.orders.filter { [.addSound, .askToHear, .hearMyself].contains($0) }
        #expect(orders == [.addSound, .askToHear, .hearMyself])
        #expect(walk.scenes.filter { $0.step == .sound } == [.sound, .soundPassword, .soundComing, .soundAllow, .soundTries, .soundTalks])
    }

    @Test func aClosedPasswordWindowAddsNothing() {
        var walk = SetUpWalk.to(.soundPassword)
        walk.wait(1)
        walk.person(does: .close)
        #expect(walk.tour.scene == .soundNotAdded)
        walk.press(.goAhead)
        #expect(walk.tour.scene == .soundPassword)
    }

    @Test func aCallIsNeverCutOff() {
        var walk = SetUpWalk(.inACall, wish: "x")
        walk.go(to: .soundInACall)
        #expect(!walk.orders.contains(.addSound))
        walk.person(does: .endTheCall)
        #expect(walk.tour.scene == .sound)
    }

    @Test func aSoundThatDoesNotComeWithinFifteenSecondsNeedsARestart() {
        var walk = SetUpWalk(.soundNeedsARestart, wish: "x")
        walk.go(to: .soundPassword)
        walk.wait(1)
        walk.person(does: .givePassword)
        walk.wait(14.5)
        #expect(walk.tour.scene == .soundComing)
        walk.wait(1)
        #expect(walk.tour.scene == .soundRestart && walk.orders.last == .openAfterRestart)
    }

    @Test func aSoundThatIsThereWhileThePasswordWindowIsStillClosingGoesOnAtOnce() {
        let walk = SetUpWalk.to(.soundPassword)
        var tour = walk.tour
        var facts = tour.facts
        facts.hasSound = true
        #expect(tour.see(facts, at: walk.time) == [.askToHear])
        #expect(tour.see(facts, at: walk.time + 0.5).isEmpty)
        #expect(tour.hear(.sound(.added), at: walk.time + 1).isEmpty && tour.scene == .soundAllow)
        var other = walk.tour
        _ = other.hear(.sound(.needsARestart), at: walk.time)
        #expect(other.scene == .soundRestart)
    }

    @Test func dontAllowLeadsToTheListAndTheSwitchLeadsBack() {
        var walk = SetUpWalk.to(.soundNo)
        #expect(walk.mac.window == nil)
        walk.press(.openList)
        #expect(walk.orders.last == .openList(.hearing) && walk.tour.help == .hearing)
        walk.person(does: .flipHearing)
        #expect(walk.tour.scene == .soundTries && walk.mac.window == nil)
        #expect(walk.orders.contains(.putListAway) && walk.orders.contains(.comeBack))
        walk.wait(5)
        #expect(walk.tour.scene == .pressing)
    }

    @Test func itNeverSaysThatItHearsBeforeItHeard() {
        var walk = SetUpWalk.to(.soundTries)
        walk.wait(1)
        #expect(walk.tour.scene == .soundTries && walk.tour.tick == nil)
        var deaf = walk.tour
        _ = deaf.hear(.heardMyself(false), at: walk.time)
        #expect(deaf.scene == .soundSilent && deaf.tick == nil)
        walk.wait(3)
        #expect(walk.scenes.contains(.soundTalks))
    }

    @Test func withoutTheReportOfMacOSTheEarDecides() {
        var walk = SetUpWalk.to(.soundAllow)
        var tour = walk.tour
        _ = tour.hear(.heardMyself(true), at: walk.time)
        #expect(tour.tick != nil && tour.scene == .soundTalks)
        tour = walk.tour
        _ = tour.hear(.heardMyself(false), at: walk.time)
        #expect(tour.scene == .soundNo)
        walk.wait(300)
        #expect(walk.tour.scene == .soundAllow)
    }
}

@Suite struct ThePulling {
    @Test func aPullBesideTheListIsSaidAndTriedAgain() {
        var walk = SetUpWalk.to(.pressingOpen)
        #expect(walk.tour.help == .pull)
        walk.person(does: .dropBeside)
        #expect(walk.tour.help == .almost)
        walk.person(does: .dropOnTheNames)
        #expect(walk.tour.help == .dropped)
        walk.person(does: .giveFinger)
        #expect(walk.tour.help == .done && walk.mac.window == nil)
        walk.wait(1)
        #expect(walk.tour.scene == .ready && walk.tour.help == nil)
    }

    @Test func afterTwentySecondsThereIsAWayWithoutPulling() {
        var walk = SetUpWalk.to(.pressingOpen)
        walk.wait(19)
        #expect(!walk.tour.offersOtherWay(at: walk.time))
        walk.wait(1.1)
        #expect(walk.tour.offersOtherWay(at: walk.time))
        walk.press(.withoutPulling)
        #expect(walk.orders.last == .askToPress && walk.tour.help == .flip)
        walk.person(does: .flipPressing)
        #expect(walk.tour.tick != nil)
    }

    @Test func aClosedListTakesTheHelperAwayAfterTwoSeconds() {
        var walk = SetUpWalk.to(.pressingOpen)
        walk.wait(1)
        walk.person(does: .close)
        walk.wait(1.9)
        #expect(walk.tour.help == .pull)
        walk.wait(0.4)
        #expect(walk.tour.help == nil && walk.tour.scene == .pressingClosed)
        walk.press(.showAgain)
        #expect(walk.tour.help == .pull && walk.mac.window == .pressingList)
    }

    @Test func whoIsNotInFrontGetsAButtonBack() {
        let walk = SetUpWalk.to(.pressingOpen)
        var tour = walk.tour
        var facts = walk.mac.facts
        facts.mayPress = true
        facts.isInFront = false
        #expect(tour.see(facts, at: walk.time) == [.putListAway, .comeBack])
        _ = tour.pass(at: walk.time + 1)
        #expect(tour.help == .back)
        #expect(tour.press(.showAgain, at: walk.time + 2) == [.comeBack])
        #expect(tour.help == nil && tour.scene == .ready)
    }

    @Test func theNewestMacOSAsksForThreeAppsAndHasASecondWay() {
        var walk = SetUpWalk(.macOS27, wish: "x")
        walk.go(to: .pressing)
        walk.press(.goAhead)
        #expect(walk.orders.last == .askForThreeApps && walk.tour.scene == .pressingOpen)
        var other = walk
        walk.wait(1)
        walk.person(does: .flipPressing)
        #expect(walk.tour.tick != nil)
        other.press(.noQuestionCame)
        #expect(other.tour.way.pressing == .plus && other.tour.help == .plus)
        #expect(other.orders.last == .openList(.pressing))
        other.wait(1)
        other.person(does: .giveFinger)
        other.wait(2)
        #expect(other.tour.scene == .ready)
    }

    @Test func eachMacOSHasItsOwnNames() {
        #expect(SetUpWay(major: 14, minor: 4).phoneApp.name == "FaceTime")
        #expect(SetUpWay(major: 26, minor: 6).phoneApp.name == "Phone")
        #expect(SetUpWay(major: 26, minor: 6).pressing == .pull)
        #expect(SetUpWay(major: 26, minor: 6).listName == "Accessibility")
        #expect(SetUpWay(major: 27, minor: 2).pressing == .pull)
        #expect(SetUpWay(major: 27, minor: 2).listName == "Device Control and Data Access")
        #expect(SetUpWay(major: 27, minor: 3).pressing == .threeApps)
    }
}

@Suite struct TheWords {
    private static let settings: [SetUpWords.Setting] = [SetUpWay(major: 14, minor: 4), SetUpWay(major: 26, minor: 0), SetUpWay(major: 27, minor: 3), plus].flatMap { way in
        [false, true].flatMap { sound in [false, true].map { SetUpWords.Setting(way: way, hasSound: sound, hasWish: $0, canPlay: $0) } }
    }

    private static var plus: SetUpWay {
        var way = SetUpWay(major: 27, minor: 3)
        way.useThePlus()
        return way
    }

    private static func sentences(_ all: [String]) -> [String] {
        all.flatMap { $0.components(separatedBy: CharacterSet(charactersIn: ".,:?")) }.map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
    }

    private static func helps(_ scene: SetUpScene, _ way: SetUpWay) -> [SetUpHelp] {
        switch scene {
        case .macSwitchOpen: [.phone]
        case .soundAllow: [.allow]
        case .soundList: [.hearing]
        case .pressingOpen: way.pressing == .pull ? [.pull, .almost, .dropped, .flip, .done] : way.pressing == .plus ? [.plus, .done] : []
        case .ready, .pressing: [.done, .back]
        default: []
        }
    }

    @Test(arguments: SetUpScene.allCases) func nothingIsSaidTwiceOnOneScreen(scene: SetUpScene) {
        for setting in Self.settings {
            let page = SetUpWords.of(scene, setting).all
            let bar = scene.step == nil ? [] : [SetUpWords.change]
            for help in [nil] + Self.helps(scene, setting.way).map(Optional.some) {
                for offers in [false, true] {
                    let helper = help.map { SetUpHelpWords.of($0, offersOtherWay: offers, listName: setting.way.listName).all } ?? []
                    let all = Self.sentences(page + bar + helper)
                    #expect(Set(all).count == all.count, "\(scene) \(String(describing: help)): \(all)")
                }
            }
        }
    }

    @Test func aSentenceIsShortAndNoSceneHasMoreThanOneMainButton() {
        for scene in SetUpScene.allCases {
            for setting in Self.settings {
                let words = SetUpWords.of(scene, setting)
                #expect(words.head.count <= 36, "\(words.head)")
                #expect((words.text ?? "").count <= 78, "\(words.text ?? "")")
                #expect(!words.all.joined().contains("\u{2014}"))
            }
        }
    }

    @Test func withoutThePictureTheWordsSayWhatItShows() {
        var setting = SetUpWords.Setting()
        (setting.seesPicture, setting.word) = (false, "RIVER")
        #expect(SetUpWords.of(.iPhone, setting).text?.contains("Calls on Other Devices") == true)
        #expect(SetUpWords.of(.accountWaits, setting).text?.contains("RIVER") == true)
    }

    @Test func thePriceIsTheOneOfThePlans() throws {
        var folder = URL(filePath: #filePath)
        for _ in 0..<5 { folder.deleteLastPathComponent() }
        let plans = try String(contentsOf: folder.appending(path: "spec/core/plans.md"), encoding: .utf8)
        #expect(plans.contains("`Starter` is \(SetUpWords.price) a month"))
    }
}

@Suite struct ThePlaces {
    private let screens = [CGRect(x: 0, y: 25, width: 1470, height: 860), CGRect(x: 0, y: 25, width: 2560, height: 1340), CGRect(x: 0, y: 25, width: 1280, height: 720)]
    private let size = CGSize(width: 320, height: 210)

    @Test func theHelperStandsBesideTheListAndNeverOnIt() {
        for screen in screens {
            for x in stride(from: screen.minX, through: screen.maxX - 723, by: 40) {
                let window = CGRect(x: x, y: 90, width: 723, height: 560)
                let place = SetUpPlace.beside(window, on: screen, size: size)
                #expect(screen.contains(place.frame))
                if place.side != .corner { #expect(!place.frame.intersects(window)) }
            }
        }
    }

    @Test func rightThenLeftThenBelowThenTheCorner() {
        let screen = screens[0]
        func side(_ window: CGRect?) -> SetUpPlace.Side { SetUpPlace.beside(window, on: screen, size: size).side }
        #expect(side(CGRect(x: 100, y: 60, width: 723, height: 560)) == .right)
        #expect(side(CGRect(x: 740, y: 60, width: 723, height: 560)) == .left)
        #expect(side(CGRect(x: 200, y: 40, width: 1100, height: 500)) == .below)
        #expect(side(CGRect(x: 100, y: 40, width: 1300, height: 800)) == .corner)
        #expect(side(nil) == .corner)
    }

    @Test func thePillStandsUnderTheQuestionOrNowhere() {
        let question = CGRect(x: 600, y: 200, width: 260, height: 300)
        let place = SetUpPlace.under(question, on: screens[0], size: CGSize(width: 150, height: 40))
        #expect(place?.frame.minY == question.maxY + 12)
        #expect(SetUpPlace.under(CGRect(x: 600, y: 700, width: 260, height: 180), on: screens[0], size: CGSize(width: 150, height: 40)) == nil)
    }

    @Test func wordsPictureAndBarNeverTouch() {
        for width in stride(from: 700.0, through: 2000, by: 50) {
            for height in stride(from: 500.0, through: 1300, by: 50) {
                for scale in [1.0, 1.25, 1.5] {
                    let layout = SetUpLayout(CGSize(width: width, height: height), scale: scale)
                    if layout.showsPicture { #expect(!layout.words.intersects(layout.picture)) }
                    #expect(layout.stage.maxY < layout.bar.minY)
                    #expect(layout.line + 20 < layout.stage.minY)
                    #expect(layout.bar.maxY < height && layout.stage.minX >= 48)
                }
            }
        }
    }

    @Test func aFrameTurnedTwiceIsTheSame() {
        let frame = CGRect(x: 10, y: 20, width: 300, height: 200)
        #expect(SetUpPlace.flipped(SetUpPlace.flipped(frame, height: 900), height: 900) == frame)
    }
}

@Suite struct TheMotion {
    @Test func springsBeginAtNothingAndEndWhereTheyShould() {
        for spring in [SetUpSpring.smooth, .snappy, .soft] {
            #expect(spring.value(after: 0) == 0)
            #expect(abs(spring.value(after: spring.length) - 1) < 0.02)
        }
    }

    @Test func oldWordsAreGoneBeforeNewOnesCome() {
        for step in 0...200 {
            let time = Double(step) / 100
            #expect(SetUpMotion.leaving(after: time) < 0.001 || SetUpMotion.coming(after: time) < 0.001)
        }
    }

    @Test func theExampleCallFitsInItsFifteenSeconds() {
        let talk = SetUpTalk.example
        #expect(talk.length == 15)
        #expect(zip(talk.lines, talk.lines.dropFirst()).allSatisfy { $0.to < $1.from })
        #expect((talk.lines.last?.to ?? 99) < talk.length)
        #expect(talk.lines[0].words.joined(separator: " ").contains("I'm an AI"))
        #expect(talk.loudness(at: 3).bluebox > 0.2 && talk.loudness(at: 3).them == 0)
    }
}

@Suite struct TheNote {
    @Test func theWishOutlivesTheAppAndOnlyThisPersonCanReadIt() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "bluebox-setup-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: folder) }
        #expect(SetUpNote.read(from: folder) == nil)
        try SetUpNote(wish: "Call Luigi's").write(to: folder)
        #expect(SetUpNote.read(from: folder)?.wish == "Call Luigi's")
        let rights = try FileManager.default.attributesOfItem(atPath: folder.appending(path: "mac-setup.json").path)[.posixPermissions] as? Int
        #expect(rights == 0o600)
    }

    @Test func everyWayOutOfAStepKeepsTheWish() {
        for scene in SetUpScene.allCases where scene.step != nil && scene != .soundTalks {
            var walk = SetUpWalk.to(scene)
            #expect(walk.orders.contains(.keep(SetUpWords.examples[0].wish)), "\(scene)")
            walk.write("Something else")
            walk.press(.later)
            #expect(walk.orders.contains(.keep("Something else")), "\(scene)")
        }
    }
}

@Suite struct TheTry {
    @Test func itNeedsNoAddressAndNoWindowOfTheRealMac() throws {
        var folder = URL(filePath: #filePath)
        for _ in 0..<3 { folder.deleteLastPathComponent() }
        let setUp = folder.appending(path: "Sources/Bluebox/SetUp")
        for name in try FileManager.default.contentsOfDirectory(atPath: setUp.path) where name.contains("Pretend") || name.contains("Shots") {
            let code = try String(contentsOf: setUp.appending(path: name), encoding: .utf8)
            for word in ["NSWorkspace", "x-apple", "AXIsProcess", "TCCAccess", "SoundPart", "Process()", "URL(string"] { #expect(!code.contains(word), "\(name) has \(word)") }
        }
    }
}
