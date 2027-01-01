// spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out / The Call window of the Mac is pressed only for the number of this call, and waits no longer than a minute"
import AppKit
import ApplicationServices
import Foundation

private let helperVersion = 3

private let notificationCenter = "com.apple.notificationcenterui"

private let allowedBundleIds: Set<String> = [
    "com.apple.mobilephone",
    "com.apple.FaceTime",
    notificationCenter,
]

private let callLabels: Set<String> = ["call", "click to call", "dial"]

private let endLabels: [String] = [
    "end",
    "end call",
    "hang up",
    "leave",
    "decline",
]

private let clickToCallText = "click to call"
private let callPopUpMark = "facetime_notification"
private let stackingIdentifier = "AXStackingIdentifier"
private let directionMarks: Set<UInt32> = Set(0x202A...0x202E).union(0x2066...0x2069)
private let somebodyIsCallingLabels: Set<String> = ["accept", "answer", "decline"]

private let closeLabels: Set<String> = [
    "close",
    "cancel",
    "dismiss",
    "clear",
    "x",
    "abbrechen",
    "annuler",
    "cancelar",
    "annulla",
    "annuleer",
    "annuleren",
    "avbryt",
    "annuller",
    "kumoa",
    "anuluj",
    "отменить",
    "отмена",
    "скасувати",
    "vazgeç",
    "キャンセル",
    "取消",
    "취소",
]

private let settingsPaneUrls: [String: String] = [
    "accessibility": "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    "contacts": "x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts",
    "microphone": "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
    "audio": "x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture",
    "screen": "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
]

private func emitJson(_ object: Any, exitCode: Int32 = 0) -> Never {
    if let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    } else {
        print("{\"ok\":false,\"error\":\"serialization_failed\"}")
    }
    exit(exitCode)
}

private struct Node {
    let role: String
    let title: String
    let value: String
    let description: String
    let help: String
    let identifier: String
    let marks: [String]
    let parent: Int?
    var children: [Int] = []

    var isButton: Bool { role == kAXButtonRole }
    var texts: [String] { [title, value, description, help, identifier].filter { !$0.isEmpty } }
    var labels: [String] { [title, description, help, identifier].map { plain($0).lowercased() }.filter { !$0.isEmpty } }
}

private struct Window {
    let bundleId: String
    let appName: String
    let nodes: [Node]
    let actions: (Int) -> [String]
    let perform: (Int, String) -> AXError

    func closing(_ node: Int) -> String? { actions(node).first { $0.lowercased().hasPrefix("name:close") } }
}

private struct Place {
    let window: Int
    let node: Int
}

private enum WhoseCall {
    case thisCall
    case anotherNumber
    case noNumber
}

private struct PopUp {
    let window: Int
    let root: Int
    let buttons: [Int]
    let numbers: [String]
    let call: Int?
    let cancel: Int?

    func whose(_ wanted: String?) -> WhoseCall {
        guard !numbers.isEmpty else { return .noNumber }
        guard let wanted else { return .thisCall }
        return numbers.allSatisfy { isSameNumber($0, wanted) } ? .thisCall : .anotherNumber
    }
}

private func plain(_ text: String) -> String {
    let shown = text.unicodeScalars.filter { $0.properties.generalCategory != .format }
    return String(String.UnicodeScalarView(shown))
        .map { $0.isWhitespace ? " " : String($0) }
        .joined()
        .trimmingCharacters(in: .whitespaces)
}

private func phoneNumbers(in text: String) -> [String] {
    var found: [String] = []
    var current = ""
    let keep = {
        if (7...15).contains(current.filter(\.isNumber).count) { found.append(current) }
        current = ""
    }
    for part in text.unicodeScalars.split(whereSeparator: { directionMarks.contains($0.value) }) {
        for character in plain(String(String.UnicodeScalarView(part))) {
            if let digit = character.wholeNumberValue, digit < 10 {
                current += String(digit)
            } else if character == "+" {
                keep()
                current = "+"
            } else if current.isEmpty || !" ().-/\u{2010}\u{2011}\u{2012}\u{2013}".contains(character) {
                keep()
            }
        }
        keep()
    }
    return found
}

private func isSameNumber(_ shown: String, _ wanted: String) -> Bool {
    let shownDigits = shown.filter(\.isNumber)
    let wantedDigits = wanted.filter(\.isNumber)
    if shownDigits == wantedDigits { return !wantedDigits.isEmpty }
    if shown.hasPrefix("+") { return false }
    if shownDigits.count == 10 && wantedDigits == "1" + shownDigits { return true }
    guard shownDigits.hasPrefix("0"), !shownDigits.hasPrefix("00") else { return false }
    return [shownDigits, String(shownDigits.dropFirst())].contains { local in
        local.count >= 7 && wantedDigits.hasSuffix(local) && (1...3).contains(wantedDigits.count - local.count)
    }
}

private func matchesWordBoundary(_ field: String, target: String) -> Bool {
    field == target || field.hasPrefix(target + " ") || field.hasSuffix(" " + target) || field.contains(" " + target + " ")
}

private func isCloseLike(_ node: Node) -> Bool {
    node.labels.contains { label in
        closeLabels.contains(label) || label.contains("close") || label.contains("dismiss") || label.contains("cancel")
    }
}

private func says(_ node: Node, anyOf targets: [String]) -> Bool {
    !isCloseLike(node) && node.labels.contains { label in targets.contains { matchesWordBoundary(label, target: $0) } }
}

private func everything(under root: Int, of nodes: [Node]) -> [Int] {
    var all = [root]
    var at = 0
    while at < all.count {
        all.append(contentsOf: nodes[all[at]].children)
        at += 1
    }
    return all
}

private func isAskingToCall(_ node: Node) -> Bool {
    (node.texts + node.marks).contains { text in
        let shown = plain(text).lowercased()
        return shown.contains(clickToCallText) || shown.contains(callPopUpMark)
    }
}

private func standsBesideTwoButtons(_ node: Node, in nodes: [Node], wanted: String?) -> Bool {
    guard let wanted, let parent = node.parent, !node.isButton else { return false }
    return nodes[parent].children.filter { nodes[$0].isButton }.count == 2
        && node.texts.contains { text in text.contains(where: \.isLetter) && phoneNumbers(in: text).contains { isSameNumber($0, wanted) } }
}

private func popUp(around anchor: Int, in window: Window, at place: Int) -> PopUp {
    let nodes = window.nodes
    let buttonsUnder = { (root: Int) in everything(under: root, of: nodes).filter { nodes[$0].isButton } }
    var root = anchor
    var steps = 0
    while buttonsUnder(root).isEmpty, let parent = nodes[root].parent {
        root = parent
        steps += 1
    }
    let buttons = buttonsUnder(root)
    let closing = buttons.filter { isCloseLike(nodes[$0]) }
    let others = buttons.filter { !isCloseLike(nodes[$0]) }
    let named = others.first { !callLabels.isDisjoint(with: nodes[$0].labels) }
    let isCloseBy = steps <= 1 && buttons.count <= 2
    let call = named ?? (isCloseBy ? others.first : nil)
    return PopUp(
        window: place,
        root: root,
        buttons: buttons,
        numbers: everything(under: root, of: nodes).flatMap { nodes[$0].texts.flatMap(phoneNumbers) },
        call: call,
        cancel: closing.first ?? (isCloseBy && call != nil ? buttons.first { $0 != call } : nil)
    )
}

private func callPopUps(in windows: [Window], wanted: String?) -> [PopUp] {
    var found: [PopUp] = []
    for (at, window) in windows.enumerated() {
        for (node, seen) in window.nodes.enumerated() {
            let hasTheShape = window.bundleId == notificationCenter && standsBesideTwoButtons(seen, in: window.nodes, wanted: wanted)
            guard hasTheShape || isAskingToCall(seen) else { continue }
            let one = popUp(around: node, in: window, at: at)
            let somebodyCalls = one.buttons.contains { !somebodyIsCallingLabels.isDisjoint(with: window.nodes[$0].labels) }
            if somebodyCalls || found.contains(where: { $0.window == at && $0.buttons == one.buttons }) { continue }
            found.append(one)
        }
    }
    return found
}

private func words(_ value: AnyObject) -> String {
    (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
}

private func readWindow(_ root: AXUIElement, bundleId: String, appName: String, maxNodes: Int = 600) -> Window {
    let asked = [
        kAXRoleAttribute, kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute, kAXHelpAttribute, kAXIdentifierAttribute, kAXSubroleAttribute,
        stackingIdentifier, kAXChildrenAttribute,
    ]
    var elements: [AXUIElement] = [root]
    var parents: [Int?] = [nil]
    var nodes: [Node] = []
    while nodes.count < elements.count {
        let at = nodes.count
        var answer: CFArray?
        let got = AXUIElementCopyMultipleAttributeValues(elements[at], asked as CFArray, AXCopyMultipleAttributeOptions(), &answer) == .success
        let values = got ? (answer as? [AnyObject] ?? []) : []
        let text = { (index: Int) in index < values.count ? words(values[index]) : "" }
        nodes.append(
            Node(
                role: text(0), title: text(1), value: text(2), description: text(3), help: text(4), identifier: text(5), marks: [text(6), text(7)],
                parent: parents[at]
            )
        )
        if let parent = parents[at] { nodes[parent].children.append(at) }
        let children = values.count == asked.count ? (values[8] as? [AXUIElement] ?? []) : []
        for child in children where elements.count < maxNodes {
            elements.append(child)
            parents.append(at)
        }
    }
    return Window(
        bundleId: bundleId,
        appName: appName,
        nodes: nodes,
        actions: { at in
            var names: CFArray?
            return AXUIElementCopyActionNames(elements[at], &names) == .success ? (names as? [String] ?? []) : []
        },
        perform: { at, action in AXUIElementPerformAction(elements[at], action as CFString) }
    )
}

private func pretendWindow(_ window: [String: Any]) -> Window {
    var trees: [([String: Any], Int?)] = [(window["root"] as? [String: Any] ?? [:], nil)]
    var nodes: [Node] = []
    var actions: [[String]] = []
    while nodes.count < trees.count {
        let (tree, parent) = trees[nodes.count]
        let at = nodes.count
        let text = { (name: String) in tree[name] as? String ?? "" }
        nodes.append(
            Node(
                role: text("role"), title: text("title"), value: text("value"), description: text("description"), help: text("help"),
                identifier: text("identifier"), marks: [text("subrole")], parent: parent
            )
        )
        actions.append(tree["actions"] as? [String] ?? [])
        if let parent { nodes[parent].children.append(at) }
        trees.append(contentsOf: (tree["children"] as? [[String: Any]] ?? []).map { ($0, at) })
    }
    return Window(
        bundleId: window["bundleId"] as? String ?? notificationCenter,
        appName: "Pretend",
        nodes: nodes,
        actions: { actions[$0] },
        perform: { _, _ in .success }
    )
}

private func runningTelephonyApps() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter { app in
        guard let bid = app.bundleIdentifier else { return false }
        return allowedBundleIds.contains(bid)
    }
}

private func seenWindows(of apps: [NSRunningApplication]) -> [Window] {
    apps.flatMap { app -> [Window] in
        let bid = app.bundleIdentifier ?? ""
        var windowsRef: CFTypeRef?
        let axApp = AXUIElementCreateApplication(app.processIdentifier)
        guard AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &windowsRef) == .success else { return [] }
        return ((windowsRef as? [AXUIElement]) ?? []).map { readWindow($0, bundleId: bid, appName: app.localizedName ?? bid) }
    }
}

private func describe(_ place: Place, in windows: [Window], ours: [PopUp]) -> [String: Any] {
    let window = windows[place.window]
    let node = window.nodes[place.node]
    let isOnOurs = ours.contains { $0.window == place.window && everything(under: $0.root, of: window.nodes).contains(place.node) }
    return [
        "bundleId": window.bundleId,
        "appName": window.appName,
        "title": node.title,
        "description": node.description,
        "help": node.help,
        "identifier": node.identifier,
        "inCallBanner": isOnOurs,
        "clickToCall": isOnOurs,
    ]
}

private func closeAction(for popUp: PopUp, in window: Window) -> Place? {
    let nodes = window.nodes
    var above: [Int] = []
    while let parent = nodes[above.last ?? popUp.root].parent { above.append(parent) }
    let asking = everything(under: popUp.root, of: nodes).reversed().filter { at in
        everything(under: at, of: nodes).contains { isAskingToCall(nodes[$0]) }
    }
    return (asking + above).first { window.closing($0) != nil }.map { Place(window: popUp.window, node: $0) }
}

private func takeAway(_ popUp: PopUp, in window: Window) -> Place? {
    let button = popUp.cancel.map { Place(window: popUp.window, node: $0) }
    guard let place = button ?? closeAction(for: popUp, in: window) else { return nil }
    let action = button == nil ? (window.closing(place.node) ?? kAXPressAction) : kAXPressAction
    return window.perform(place.node, action) == .success ? place : nil
}

private func openSystemSettingsPane(_ pane: String) -> Bool {
    guard let rawUrl = settingsPaneUrls[pane.lowercased()], let url = URL(string: rawUrl) else {
        return false
    }
    return NSWorkspace.shared.open(url)
}

private struct Look {
    let windows: [Window]
    let popUps: [PopUp]
    let wanted: String?

    init(_ windows: [Window], wanted: String?) {
        self.windows = windows
        self.wanted = wanted
        popUps = callPopUps(in: windows, wanted: wanted)
    }

    var ours: [PopUp] { popUps.filter { $0.whose(wanted) != .anotherNumber } }

    var buttons: [Place] {
        windows.enumerated().flatMap { at, window in window.nodes.indices.filter { window.nodes[$0].isButton }.map { Place(window: at, node: $0) } }
    }

    var buttonsJson: [[String: Any]] {
        let ours = ours
        return buttons.map { describe($0, in: windows, ours: ours) }
    }

    var popUpsJson: [[String: Any]] {
        popUps.map { one in
            let whose = one.whose(wanted)
            return ["showsANumber": whose != .noNumber, "isForThisCall": whose == .thisCall, "canBePressed": one.call != nil]
        }
    }

    func whyNotPressed() -> (error: String, hint: String) {
        if popUps.isEmpty { return ("button_not_found", "There is no Call window on the screen.") }
        if popUps.allSatisfy({ $0.whose(wanted) == .anotherNumber }) {
            return ("another_number", "The Call window on the screen is for another number, so it was not pressed.")
        }
        if ours.allSatisfy({ $0.whose(wanted) == .noNumber }) {
            return ("no_number_shown", "The Call window on the screen shows no number, so it was not pressed.")
        }
        return ("button_not_found", "The Call window on the screen has no button that Bluebox knows.")
    }
}

private func refuse(_ action: String, _ error: String, look: Look, hint: String = "", exitCode: Int32) -> Never {
    emitJson(
        [
            "ok": false,
            "trusted": true,
            "error": error,
            "action": action,
            "hint": hint,
            "popUps": look.popUpsJson,
            "visibleButtons": look.buttonsJson,
        ],
        exitCode: exitCode
    )
}

private func press(_ place: Place, action: String, look: Look) -> Never {
    let target = describe(place, in: look.windows, ours: look.ours)
    let err = look.windows[place.window].perform(place.node, kAXPressAction)
    if err == .success {
        emitJson(["ok": true, "action": action, "pressed": target, "backgroundAXPress": true])
    }
    emitJson(["ok": false, "action": action, "error": "ax_press_failed", "axError": Int(err.rawValue), "target": target], exitCode: 5)
}

private func pressCall(_ look: Look) -> Never {
    guard look.wanted != nil else {
        refuse("call", "number_needed", look: look, hint: "Use --number with the number of this call.", exitCode: 2)
    }
    if let popUp = look.popUps.first(where: { $0.whose(look.wanted) == .thisCall && $0.call != nil }), let call = popUp.call {
        press(Place(window: popUp.window, node: call), action: "call", look: look)
    }
    let (error, hint) = look.whyNotPressed()
    refuse("call", error, look: look, hint: hint, exitCode: 4)
}

private func pressEnd(_ look: Look) -> Never {
    guard let end = look.buttons.first(where: { says(look.windows[$0.window].nodes[$0.node], anyOf: endLabels) }) else {
        refuse("end", "button_not_found", look: look, exitCode: 4)
    }
    press(end, action: "end", look: look)
}

private func dismiss(_ look: Look, again: () -> Look) -> Never {
    let ours = look.ours
    if ours.isEmpty { refuse("dismiss", "button_not_found", look: look, hint: look.whyNotPressed().hint, exitCode: 4) }
    let closed = ours.compactMap { takeAway($0, in: look.windows[$0.window]) }
    let allClosed = closed.count == ours.count
    var left = allClosed ? again() : look
    for _ in 0..<10 where allClosed && !left.ours.isEmpty {
        usleep(100_000)
        left = again()
    }
    if left.ours.isEmpty {
        emitJson(["ok": true, "action": "dismiss", "closed": closed.map { describe($0, in: look.windows, ours: ours) }])
    }
    refuse("dismiss", "banner_not_closed", look: left, exitCode: 5)
}

private func main() {
    let args = Array(CommandLine.arguments.dropFirst())
    let sub = args.first ?? "doctor"
    let given = { (name: String) in args.firstIndex(of: name).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }

    if sub == "--help" || sub == "-h" {
        print("Usage: bluebox-phone-ui <doctor|setup|open-pane <accessibility|contacts|microphone|audio>|status [--number <number>]|press --action call --number <number>|press --action end|press --action dismiss [--number <number>]>")
        exit(0)
    }

    if sub == "open-pane" {
        let pane = args.count >= 2 ? args[1] : "accessibility"
        let opened = openSystemSettingsPane(pane)
        emitJson([
            "ok": opened,
            "pane": pane,
            "url": settingsPaneUrls[pane.lowercased()] ?? "",
        ], exitCode: opened ? 0 : 2)
    }

    if sub == "setup" {
        let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        let trusted = AXIsProcessTrustedWithOptions([promptKey: true] as CFDictionary)
        let opened = trusted ? false : openSystemSettingsPane("accessibility")
        emitJson([
            "ok": true,
            "trusted": trusted,
            "openedSettings": opened,
            "bundlePath": Bundle.main.bundlePath,
            "bundleId": Bundle.main.bundleIdentifier ?? "",
            "hint": trusted
                ? "BlueboxHelper already has Accessibility permission."
                : "Toggle BlueboxHelper ON in System Settings -> Privacy & Security -> Accessibility.",
        ])
    }

    let trusted = AXIsProcessTrusted()
    let apps = runningTelephonyApps()
    if sub == "doctor" {
        emitJson([
            "ok": true,
            "version": helperVersion,
            "trusted": trusted,
            "bundlePath": Bundle.main.bundlePath,
            "bundleId": Bundle.main.bundleIdentifier ?? "",
            "scopedBundleIds": Array(allowedBundleIds).sorted(),
            "runningApps": apps.map { app in
                [
                    "bundleId": app.bundleIdentifier ?? "",
                    "name": app.localizedName ?? "",
                    "pid": Int(app.processIdentifier),
                ] as [String: Any]
            },
            "hint": trusted
                ? "Accessibility granted; non-activating AXPress ready for NotificationCenter, Phone, and FaceTime."
                : "Run 'bluebox setup --open accessibility' to enable BlueboxHelper in System Settings -> Privacy & Security -> Accessibility.",
        ])
    }

    let pretend = given("--pretend").map { file -> [Window] in
        let json = FileManager.default.contents(atPath: file).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        return (json?["windows"] as? [[String: Any]] ?? []).map(pretendWindow)
    }

    if !trusted && pretend == nil {
        emitJson(
            [
                "ok": false,
                "trusted": false,
                "error": "accessibility_not_granted",
                "bundlePath": Bundle.main.bundlePath,
                "hint": "Run 'bluebox setup --open accessibility' to toggle BlueboxHelper ON, or click Call/End manually.",
            ],
            exitCode: 3
        )
    }

    let wanted = given("--number")
    let lookNow = { Look(pretend ?? seenWindows(of: apps), wanted: wanted) }
    let look = lookNow()
    if sub == "status" {
        emitJson([
            "ok": true,
            "trusted": trusted,
            "bundlePath": Bundle.main.bundlePath,
            "bundleId": Bundle.main.bundleIdentifier ?? "",
            "apps": apps.map { app in
                [
                    "bundleId": app.bundleIdentifier ?? "",
                    "name": app.localizedName ?? "",
                    "pid": Int(app.processIdentifier),
                    "windowCount": look.windows.filter { $0.bundleId == app.bundleIdentifier }.count,
                ] as [String: Any]
            },
            "popUps": look.popUpsJson,
            "buttons": look.buttonsJson,
        ])
    }

    if sub == "press" {
        switch (given("--action") ?? (args.count >= 2 ? args[1] : "")).lowercased() {
        case "call", "dial": pressCall(look)
        case "end", "hangup": pressEnd(look)
        case "dismiss": dismiss(look, again: { pretend == nil ? lookNow() : Look([], wanted: wanted) })
        default: emitJson(["ok": false, "error": "invalid_action", "hint": "Use --action call, --action end or --action dismiss"], exitCode: 2)
        }
    }

    emitJson(["ok": false, "error": "unknown_subcommand", "subcommand": sub], exitCode: 2)
}

main()
