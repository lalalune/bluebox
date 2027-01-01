// spec/mac/sound.md, "Story: Speak into a call without another maker's program / Only the part this app brought goes in"
import Foundation
import Security

enum SoundSeal {
    static func isWhole(_ place: URL, by rule: String? = nil) -> Bool {
        guard let code = code(at: place) else { return false }
        var requirement: SecRequirement?
        if let rule, SecRequirementCreateWithString(rule as CFString, [], &requirement) != errSecSuccess { return false }
        return SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSStrictValidate | kSecCSCheckAllArchitectures), requirement) == errSecSuccess
    }

    static func exactly(_ place: URL) -> String? {
        let hashes = ["arm64", "x86_64"].compactMap { architecture -> String? in
            guard let code = code(at: place, for: architecture), let hash = info(of: code)[kSecCodeInfoUnique as String] as? Data else { return nil }
            return "cdhash H\"\(hash.map { String(format: "%02x", $0) }.joined())\""
        }
        return hashes.isEmpty ? nil : "(\(hashes.joined(separator: " or ")))"
    }

    static var isTheRunningAppWhole: Bool {
        guard let code = runningCode else { return false }
        return SecCodeCheckValidity(code, [], nil) == errSecSuccess
    }

    static let ownMaker: String? = {
        var file: SecStaticCode?
        guard let code = runningCode, SecCodeCopyStaticCode(code, [], &file) == errSecSuccess, let file,
              let team = info(of: file)[kSecCodeInfoTeamIdentifier as String] as? String else { return nil }
        return "anchor apple generic and certificate leaf[subject.OU] = \"\(team)\""
    }()

    private static var runningCode: SecCode? {
        var code: SecCode?
        return SecCodeCopySelf([], &code) == errSecSuccess ? code : nil
    }

    private static func code(at place: URL, for architecture: String? = nil) -> SecStaticCode? {
        var code: SecStaticCode?
        let wanted = architecture.map { [kSecCodeAttributeArchitecture as String: $0] } ?? [:]
        return SecStaticCodeCreateWithPathAndAttributes(place as CFURL, [], wanted as CFDictionary, &code) == errSecSuccess ? code : nil
    }

    private static func info(of code: SecStaticCode) -> [String: Any] {
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess else { return [:] }
        return info as? [String: Any] ?? [:]
    }
}
