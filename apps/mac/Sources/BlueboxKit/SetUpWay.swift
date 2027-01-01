// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import Foundation

public struct SetUpWay: Equatable, Sendable {
    public enum Pressing: Sendable {
        case pull
        case threeApps
        case plus
    }

    public enum Page: Sendable {
        case hearing
        case pressing

        public var address: String {
            let page = self == .hearing ? "Privacy_AudioCapture" : "Privacy_Accessibility"
            return "x-apple.systempreferences:com.apple.preference.security?\(page)"
        }
    }

    public static let settings = "com.apple.systempreferences"
    public static let pressedApps = ["com.apple.notificationcenterui", "com.apple.mobilephone", "com.apple.FaceTime"]

    public let major: Int
    public let minor: Int
    public private(set) var pressing: Pressing

    public init(major: Int, minor: Int) {
        (self.major, self.minor) = (major, minor)
        pressing = (major, minor) >= (27, 3) ? .threeApps : .pull
    }

    public init(_ version: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion) {
        self.init(major: version.majorVersion, minor: version.minorVersion)
    }

    public mutating func useThePlus() { if pressing == .threeApps { pressing = .plus } }

    public var listName: String {
        if (major, minor) >= (27, 3) { return "System & App Protection Override" }
        return major >= 27 ? "Device Control and Data Access" : "Accessibility"
    }

    public var phoneApp: (name: String, id: String) {
        major >= 26 ? ("Phone", "com.apple.mobilephone") : ("FaceTime", "com.apple.FaceTime")
    }

    public static func == (one: SetUpWay, other: SetUpWay) -> Bool {
        (one.major, one.minor, one.pressing) == (other.major, other.minor, other.pressing)
    }
}
