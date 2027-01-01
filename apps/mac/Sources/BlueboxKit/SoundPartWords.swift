// spec/mac/sound.md, "Story: Speak into a call without another maker's program / There is always a way on"

public struct SoundPartWords: Equatable, Sendable {
    public let text: String
    public let press: String?
    public let offersToRemove: Bool

    public init(_ need: SoundNeed, _ state: SoundPartWork.State) {
        (text, press) = switch (state, need) {
        case (.working, _): ("Type the password you unlock this Mac with.", SoundPartWords.press(need))
        case let (.inACall(name), _): ("\(name) is in a call on this Mac. When it is over, press the button.", SoundPartWords.press(need))
        case (.noAnswer, _): ("Your Mac did not say if a call is running, so nothing was changed. Press the button to try again.", SoundPartWords.press(need))
        case (.needsARestart, _): ("The sound of your Mac did not come back by itself, so Bluebox took its part out again. Restart your Mac, then try again.", SoundPartWords.press(need))
        case (.failed, _): ("That did not work. Everything on your Mac is as before. Press the button to try again.", SoundPartWords.press(need))
        case (.resting, .nothing): ("The Bluebox sound is there.", nil)
        case (.resting, .first): ("The other person hears Bluebox through it. \(SoundPartWords.cost)", SoundPartWords.press(need))
        case (.resting, .newer): ("Bluebox has a newer sound. \(SoundPartWords.cost)", SoundPartWords.press(need))
        case (.resting, .repair): ("The Bluebox sound on this Mac is damaged. Bluebox puts a new one in its place. \(SoundPartWords.cost)", SoundPartWords.press(need))
        case (.resting, .restart): ("It is added, but your Mac has not started it yet. Restart your Mac and open Bluebox again.", nil)
        case (.resting, .anotherTry): ("It is added, but your Mac did not start it, even after a restart. \(SoundPartWords.cost)", SoundPartWords.press(need))
        }
        offersToRemove = need == .anotherTry
    }

    private static let cost = "Your Mac asks for your password, then its sound stops for a moment."

    private static func press(_ need: SoundNeed) -> String? {
        need == .anotherTry ? "Try again" : need.isWork ? "Add the Bluebox sound" : nil
    }
}
