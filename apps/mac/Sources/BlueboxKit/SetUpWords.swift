// spec/mac/index.md, "Story: Get this Mac ready without Terminal / One step is open at a time"

public struct SetUpWords: Equatable, Sendable {
    public struct Button: Equatable, Sendable {
        public let press: SetUpPress
        public let words: String

        init(_ press: SetUpPress, _ words: String) { (self.press, self.words) = (press, words) }
    }

    public struct Setting: Sendable {
        public var way: SetUpWay
        public var macName: String
        public var hasSound: Bool
        public var hasWish: Bool
        public var canPlay: Bool
        public var shortcut: String
        public var word: String?
        public var seesPicture = true

        public init(way: SetUpWay = SetUpWay(major: 26, minor: 0), macName: String = "Ann's MacBook", hasSound: Bool = false, hasWish: Bool = true, canPlay: Bool = false, shortcut: String = "Option Space") {
            (self.way, self.macName, self.hasSound, self.hasWish, self.canPlay, self.shortcut) = (way, macName, hasSound, hasWish, canPlay, shortcut)
        }
    }

    public let head: String
    public var text: String?
    public var main: Button?
    public var quiet: [Button] = []
    public var small: String?

    public static let price = "$9"
    public static let placeholder = "Table for 4 at Luigi's, Friday at 7"
    public static let examples = [
        (name: "A room for tonight", wish: "Find the Hilton in San Francisco, ask for a room tonight under $150"),
        (name: "A table for four", wish: "Get us a table for 4 at Luigi's in Oakland, Friday at 7"),
        (name: "Cancel the gym", wish: "Call Never Leave Fitness in Dayton and cancel my membership"),
    ]
    public static let allow = "Up here"
    public static let goOn = "Go on"
    public static let change = "Change"
    public static let keep = "Keep it"
    public static let tryOne = "Try"
    public static let go = "Go"

    public static func count(_ step: SetUpStep) -> String { "\(step.number) of \(SetUpStep.allCases.count)" }

    public static func menu(stepsLeft: Int) -> String? {
        switch stepsLeft {
        case ...0: nil
        case 1: "One step left"
        case 2: "Two steps left"
        case 3: "Three steps left"
        default: "Four steps left"
        }
    }

    public static func seen(_ picture: SetUpPicture, _ now: Setting = Setting()) -> String {
        switch picture {
        case .browser, .browserAsks: "Your browser and Bluebox show the same word."
        case .plans: "Three plans in your browser, the first is \(price) a month."
        case .noInternet: "The browser is empty."
        case .iPhone, .iPhoneAgain: "On your iPhone: Settings, Apps, Phone, Calls on Other Devices, then switch on \(now.macName)."
        case .macSwitch: "In \(now.way.phoneApp.name): Settings, then the box Calls from iPhone."
        case .twoAccounts: "An iPhone and a Mac with different accounts."
        case .questions, .nothingAdded: "First the question for your password, then the question with Allow."
        case .waiting: "Bluebox waits."
        case .talk: "I say something and listen."
        case .inACall: "A call is running."
        case .restart: "The Apple menu at the top left, with Restart."
        case .hearingList: "The list System Audio Recording Only. The switch at Bluebox goes on."
        case .silence: "I speak, but nothing arrives."
        case .pressingList: "The list called \(now.way.listName). Bluebox is pulled onto the names and its switch goes on."
        }
    }

    public static func of(_ scene: SetUpScene, _ now: Setting = Setting()) -> SetUpWords {
        let later = Button(.later, "Later")
        switch scene {
        case .hello:
            let first = now.canPlay ? "Listen to one." : "Watch one."
            return SetUpWords(head: "I make your phone calls.", text: "\(first) It takes 15 seconds.", main: Button(.playCall, "Play a call"), quiet: [Button(.skip, "Skip")], small: "An example, made up.")
        case .helloPlays:
            return SetUpWords(head: "I make your phone calls.", quiet: [Button(.skip, "Skip")])
        case .helloAnswer:
            return SetUpWords(head: SetUpTalk.example.answer, text: "That's all you hear of it. You never touched the phone.", main: Button(.myTurn, "My turn"))
        case .wish:
            return SetUpWords(head: "Who should I call, and what for?", text: "One sentence is enough. I call from your number and tell you what they said.", quiet: [Button(.setUpFirst, "Set up first")])
        case .account:
            return SetUpWords(head: "First, your account.", text: "Sign in and pick a plan in your browser, from \(price) a month.", main: Button(.openBrowser, "Open my browser"), quiet: [later])
        case .accountWaits:
            let text = now.seesPicture ? "It shows the same word as I do. That's how you know it's me." : now.word.map { "It shows the word \($0). That's how you know it's me." }
            return SetUpWords(head: "Say yes in your browser.", text: text, quiet: [Button(.openBrowserAgain, "Open it again"), later])
        case .accountNoPlan:
            return SetUpWords(head: "You're in. One thing left: a plan.", text: "From \(price) a month. I notice when you have one.", main: Button(.showPlans, "Show me the plans"), quiet: [later])
        case .accountNoAnswer:
            return SetUpWords(head: "I can't reach your account.", text: "Is the internet on? I keep trying.", main: Button(.lookAgain, "Look again"), quiet: [later])
        case .iPhone:
            let text = now.seesPicture ? "Open Settings there and do what this one does." : "Settings, Apps, Phone, Calls on Other Devices. Switch on \(now.macName)."
            return SetUpWords(head: "Now your iPhone.", text: text, main: Button(.itIsOn, "It's on"), quiet: [later], small: "No Apps in there? Look for Phone.")
        case .iPhoneNotYet:
            return SetUpWords(head: "Not yet.", text: "Is \(now.macName) switched on there?", main: Button(.itIsOn, "Yes, it is"), quiet: [later], small: "No Apps in there? Look for Phone.")
        case .macSwitch:
            return SetUpWords(head: "One tick on this Mac.", text: "It is called Calls from iPhone.", main: Button(.openPhone, "Open \(now.way.phoneApp.name)"), quiet: [later])
        case .macSwitchOpen:
            return SetUpWords(head: "One tick on this Mac.", text: "Click \(now.way.phoneApp.name) at the top of the screen, then Settings.", quiet: [Button(.showAgain, "Show me again"), later])
        case .twoAccounts:
            return SetUpWords(head: "Two different Apple accounts.", text: "Your iPhone and this Mac need the same one.", main: Button(.lookAgain, "Look again"), quiet: [later])
        case .sound:
            let text = now.hasSound ? "Your Mac asks one question. Press Allow." : "Your Mac asks for its password, then for one Allow."
            return SetUpWords(head: "Let me speak and listen.", text: text, main: Button(.goAhead, "Go ahead"), quiet: [later])
        case .soundPassword:
            return SetUpWords(head: "Your Mac's password.", text: "The one you unlock it with. I never see it.", quiet: [later])
        case .soundComing:
            return SetUpWords(head: "One moment.", text: "Your Mac is getting my sound ready.")
        case .soundAllow:
            return SetUpWords(head: "Press Allow.", text: "The question is on your screen.", quiet: [later])
        case .soundTries:
            return SetUpWords(head: "Can I hear myself?", text: "I'm trying it out.")
        case .soundTalks:
            return SetUpWords(head: "I can hear myself.", text: "We're good.")
        case .soundNotAdded:
            return SetUpWords(head: "Nothing was added.", text: "Whenever you like.", main: Button(.goAhead, "Go ahead"), quiet: [later])
        case .soundInACall:
            return SetUpWords(head: "You're on the phone.", text: "I'll wait. My sound would cut you off.", quiet: [later])
        case .soundRestart:
            return SetUpWords(head: "Restart your Mac once.", text: now.hasWish ? "Your call waits here, and I open by myself." : "I open by myself afterwards.")
        case .soundFailed:
            return SetUpWords(head: "That did not work.", text: "Nothing on your Mac has changed.", main: Button(.tryAgain, "Try again"), quiet: [later])
        case .soundNo:
            return SetUpWords(head: "I can't hear a call yet.", text: "Flip my switch in the list that opens.", main: Button(.openList, "Open the list"), quiet: [later])
        case .soundList:
            return SetUpWords(head: "One switch, and I can hear.", text: "Look at the lower part of the list.", quiet: [Button(.showAgain, "Show me again"), later])
        case .soundSilent:
            return SetUpWords(head: "I can't hear myself.", text: "A second try often helps.", main: Button(.tryAgain, "Try again"), quiet: [later])
        case .pressing:
            let head = "Let me press Call and End."
            return switch now.way.pressing {
            case .pull: SetUpWords(head: head, text: "Pull me into the list that opens.", main: Button(.openList, "Open the list"), quiet: [later])
            case .threeApps: SetUpWords(head: head, text: "Your Mac asks about three apps. Allow each one.", main: Button(.goAhead, "Go ahead"), quiet: [later])
            case .plus: SetUpWords(head: head, text: "Your Mac warns you in red. I press these two buttons, nothing else.", main: Button(.openList, "Open the list"), quiet: [later])
            }
        case .pressingOpen:
            let head = "Let me press Call and End."
            return switch now.way.pressing {
            case .pull: SetUpWords(head: head, text: "I'm in the small window beside the list.", quiet: [Button(.showAgain, "Show me again"), later])
            case .threeApps: SetUpWords(head: "Choose At Any Time.", text: "With Ask First your Mac stops me in the middle of a call.", quiet: [Button(.noQuestionCame, "No question came"), later])
            case .plus: SetUpWords(head: head, text: "The small window tells you what comes next.", quiet: [Button(.showAgain, "Show me again"), later])
            }
        case .pressingClosed:
            return SetUpWords(head: "Let me press Call and End.", text: "The list is closed. Nothing is lost.", main: Button(.showAgain, "Show me again"), quiet: [later])
        case .ready:
            return SetUpWords(head: "Your line is ready.", text: now.hasWish ? "Press Go, and I start dialing." : "Who is first?", small: "I live in the menu bar. \(now.shortcut) brings me up anywhere.")
        }
    }

    public var all: [String] { [head, text, main?.words, small].compactMap { $0 } + quiet.map(\.words) }
}

public struct SetUpHelpWords: Equatable, Sendable {
    public let head: String
    public var small: String?
    public var lines: [String] = []
    public var button: SetUpWords.Button?

    public static func of(_ help: SetUpHelp, offersOtherWay: Bool = false, listName: String = "Accessibility") -> SetUpHelpWords {
        let otherWay = offersOtherWay ? SetUpWords.Button(.withoutPulling, "Do it without pulling") : nil
        return switch help {
        case .pull: SetUpHelpWords(head: "Pull this onto the names.", small: "Already there? Flip the switch.", button: otherWay)
        case .almost: SetUpHelpWords(head: "Almost. Drop it on the names.", button: otherWay)
        case .dropped: SetUpHelpWords(head: "Now your finger or your password.")
        case .flip: SetUpHelpWords(head: "Flip the switch at Bluebox.", small: "It is in the list called \(listName).")
        case .plus: SetUpHelpWords(head: "Four small steps.", lines: ["Press +", "Pick Bluebox", "Press Override System Protections", "Press OK five times, then Allow"])
        case .hearing: SetUpHelpWords(head: "Flip this one.", small: "It is under System Audio Recording Only.")
        case .phone: SetUpHelpWords(head: "Tick Calls from iPhone.", small: "It is on the first page of the settings.")
        case .allow: SetUpHelpWords(head: SetUpWords.allow)
        case .done: SetUpHelpWords(head: "That's it.")
        case .back: SetUpHelpWords(head: "That's it.", button: SetUpWords.Button(.showAgain, "Back to Bluebox"))
        }
    }

    public var all: [String] { [head, small, button?.words].compactMap { $0 } + lines }
}
