import AVFoundation
import CoreAudio
import Foundation
import SystemConfiguration

enum MacState {
    static var computerName: String {
        SCDynamicStoreCopyComputerName(nil, nil) as String? ?? "this Mac"
    }

    /// Apple has no public way to read "Calls from iPhone". When its own answer is gone, nil leaves the word to the person.
    static func mayUseTheIPhone() -> Bool? {
        let framework = "/System/Library/PrivateFrameworks/TelephonyUtilities.framework/TelephonyUtilities"
        guard dlopen(framework, RTLD_NOW) != nil, let source = NSClassFromString("TUCallCapabilities") else { return nil }
        let answers = ["isRelayCallingEnabled", "supportsRelayCalling"].map { name -> Bool? in
            let selector = NSSelectorFromString(name)
            guard let method = class_getClassMethod(source, selector) else { return nil }
            typealias Ask = @convention(c) (AnyClass, Selector) -> Bool
            return unsafeBitCast(method_getImplementation(method), to: Ask.self)(source, selector)
        }
        return answers.contains(nil) ? nil : answers.allSatisfy { $0 == true }
    }

    static func hasSoundTool() -> Bool {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let system = AudioObjectID(kAudioObjectSystemObject)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return false }
        var devices = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &devices) == noErr else { return false }
        return devices.contains { name(of: $0) == "BlackHole 2ch" }
    }

    private static func name(of device: AudioObjectID) -> String? {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var name: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &name) == noErr else { return nil }
        return name?.takeRetainedValue() as String?
    }

    static var microphone: AVAuthorizationStatus { AVCaptureDevice.authorizationStatus(for: .audio) }
}
