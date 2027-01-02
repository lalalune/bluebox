// spec/console/calls.md, "Story: Call somebody from my own phone / The answer is the headline, and a good one needs a sentence of the other side"
import Foundation
import UserNotifications

public enum Notice: Equatable, Sendable {
    case answer(Errand, Outcome)
    case lookAtYourIPhone(who: String)

    public var title: String {
        switch self {
        case let .answer(errand, outcome): errand.places.count == 1 ? "\(outcome.words): \(errand.who)" : outcome.words
        case .lookAtYourIPhone: "Please look at your iPhone"
        }
    }

    public var words: String {
        switch self {
        case let .answer(errand, outcome):
            errand.headline(outcome) == outcome.words ? outcome.more : errand.headline(outcome)
        case let .lookAtYourIPhone(who): "Bluebox can't tell if the call with \(who) is over. If you still see it there, press the red button."
        }
    }

    public var errandId: String? {
        if case let .answer(errand, _) = self { errand.id } else { nil }
    }
}

/// Tells the person something while they do something else.
@MainActor
public protocol Teller: AnyObject {
    /// Comes right after the first yes, so the Mac asks for its permission when it makes sense.
    func prepare()
    func tell(_ notice: Notice)
}

@MainActor
public final class MacNotices: NSObject, Teller, UNUserNotificationCenterDelegate {
    /// A press on a notice, with the errand it is about.
    public var onPress: @MainActor (_ errandId: String?) -> Void = { _ in }

    private let center: UNUserNotificationCenter
    private static let errand = "errand"
    private static let looking = "look-at-your-iphone"

    /// Only an app with a name can put up notices. Anything else would end the process.
    public init?(bundle: Bundle = .main) {
        guard bundle.bundleURL.pathExtension == "app", bundle.bundleIdentifier != nil else { return nil }
        center = .current()
        super.init()
        center.delegate = self
    }

    public func prepare() {
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    public func tell(_ notice: Notice) {
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.body = notice.words
        content.sound = .default
        if let errandId = notice.errandId { content.userInfo = [MacNotices.errand: errandId] }
        center.add(UNNotificationRequest(identifier: notice.errandId ?? MacNotices.looking, content: content, trigger: nil))
    }

    /// Who looks at the window sees the answer there. The sound is enough.
    public nonisolated func userNotificationCenter(
        _: UNUserNotificationCenter,
        willPresent _: UNNotification,
        withCompletionHandler present: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        present(.sound)
    }

    public nonisolated func userNotificationCenter(
        _: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler done: @escaping () -> Void
    ) {
        let errandId = response.notification.request.content.userInfo["errand"] as? String
        Task { @MainActor in onPress(errandId) }
        done()
    }
}
