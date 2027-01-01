import AppKit
import Carbon.HIToolbox

public struct Shortcut: Equatable, Sendable {
    public let letter: String
    public let key: Int
    public let holding: NSEvent.ModifierFlags

    public init(letter: String, key: Int, holding: NSEvent.ModifierFlags) {
        self.letter = letter
        self.key = key
        self.holding = holding
    }

    public static let usual = Shortcut(letter: "B", key: kVK_ANSI_B, holding: [.control, .option])

    private static let signs: [(flag: NSEvent.ModifierFlags, sign: String, carbon: Int)] = [
        (.control, "⌃", controlKey), (.option, "⌥", optionKey), (.shift, "⇧", shiftKey), (.command, "⌘", cmdKey),
    ]

    /// As it stands in a menu: ⌃⌥B
    public var words: String { Shortcut.signs.filter { holding.contains($0.flag) }.map(\.sign).joined() + letter }

    var carbonModifiers: UInt32 { Shortcut.signs.filter { holding.contains($0.flag) }.reduce(0) { $0 | UInt32($1.carbon) } }
}

/// One shortcut that works in every app and needs no permission. It ends with this object.
@MainActor
public final class GlobalShortcut {
    private nonisolated(unsafe) var hotKey: EventHotKeyRef?
    private nonisolated(unsafe) var handler: EventHandlerRef?
    private let press: @MainActor () -> Void
    let id: EventHotKeyID

    private static let signature: OSType = 0x426C_7565
    private static var count: UInt32 = 0

    /// Nil when macOS does not give this shortcut away.
    public init?(_ shortcut: Shortcut = .usual, press: @escaping @MainActor () -> Void) {
        self.press = press
        GlobalShortcut.count += 1
        id = EventHotKeyID(signature: GlobalShortcut.signature, id: GlobalShortcut.count)
        var pressed = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let installed = InstallEventHandler(GetApplicationEventTarget(), { _, event, owner in
            guard let event, let owner else { return OSStatus(eventNotHandledErr) }
            var id = EventHotKeyID()
            let status = GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id
            )
            guard status == noErr else { return status }
            let number = id.id
            return MainActor.assumeIsolated { Unmanaged<GlobalShortcut>.fromOpaque(owner).takeUnretainedValue().wasPressed(number) }
        }, 1, &pressed, Unmanaged.passUnretained(self).toOpaque(), &handler)
        guard installed == noErr else { return nil }
        guard RegisterEventHotKey(UInt32(shortcut.key), shortcut.carbonModifiers, id, GetApplicationEventTarget(), 0, &hotKey) == noErr else { return nil }
    }

    deinit {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let handler { RemoveEventHandler(handler) }
    }

    private func wasPressed(_ number: UInt32) -> OSStatus {
        guard number == id.id else { return OSStatus(eventNotHandledErr) }
        press()
        return noErr
    }
}
