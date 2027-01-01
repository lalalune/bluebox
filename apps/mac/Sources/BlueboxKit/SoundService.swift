// spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
import CoreAudio
import Foundation

public enum SoundUse: Equatable, Sendable {
    case free
    case recording(String)
    case call(String)
    case noAnswer

    public var mayStop: Bool {
        switch self {
        case .free, .recording: true
        case .call, .noAnswer: false
        }
    }

    var recorder: String? { if case let .recording(name) = self { name } else { nil } }
    var caller: String { if case let .call(name) = self { name } else { "Another program" } }

    var words: String? {
        switch self {
        case .free: "free"
        case let .recording(name): "recording \(name)"
        case let .call(name): "call \(name)"
        case .noAnswer: nil
        }
    }

    init(words: String?) {
        let parts = words?.split(separator: " ", maxSplits: 1).map(String.init) ?? []
        switch parts.first {
        case "free" where parts.count == 1: self = .free
        case "recording" where parts.count == 2: self = .recording(parts[1])
        case "call" where parts.count == 2: self = .call(parts[1])
        default: self = .noAnswer
        }
    }
}

struct SoundProgram: Equatable, Sendable {
    let name: String
    let listens: Bool
    let plays: Bool
}

struct SoundDevice: Equatable, Sendable {
    let id: AudioObjectID
    let name: String
    let uid: String
    let kind: UInt32
    let listens: Bool

    var isReal: Bool { ![kAudioDeviceTransportTypeVirtual, kAudioDeviceTransportTypeAggregate, kAudioDeviceTransportTypeAutoAggregate].contains(kind) }
    var isWireless: Bool {
        [kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE, kAudioDeviceTransportTypeAirPlay, kAudioDeviceTransportTypeContinuityCaptureWireless].contains(kind)
    }
}

public enum SoundQuestion: String, Sendable {
    case use
    case speakers
    case microphone
}

public enum SoundService {
    private static let phone = "avconferenced"
    private static let ownEar = "bluebox-audio-tap"
    private static let alwaysListening: Set = ["corespeechd", "assistantd", "heard", "universalaccessd"]
    private static let spokenNames = [phone: "Your phone", ownEar: "Bluebox", "replayd": "A screen recording"]

    static func use(of programs: [SoundProgram]?) -> SoundUse {
        guard let programs else { return .noAnswer }
        let listening = programs.filter { $0.listens && !alwaysListening.contains($0.name) }
        if let talking = listening.first(where: { $0.plays || $0.name == phone || $0.name == ownEar }) { return .call(spokenName(of: talking)) }
        return listening.first.map { .recording(spokenName(of: $0)) } ?? .free
    }

    private static func spokenName(of program: SoundProgram) -> String {
        spokenNames[program.name] ?? program.name.components(separatedBy: " Helper")[0]
    }

    static func speakers(_ device: SoundDevice?) -> String { device.map { $0.isWireless ? "wireless" : $0.uid } ?? "none" }

    static func realMicrophone(among devices: [SoundDevice]) -> SoundDevice? {
        let real = devices.filter { $0.listens && $0.isReal }
        return real.first { $0.kind == kAudioDeviceTransportTypeBuiltIn } ?? real.first
    }

    static func answer(to question: SoundQuestion) -> String? {
        switch question {
        case .use: return use(of: programs()).words
        case .speakers:
            guard let chosen: AudioObjectID = value(of: system, kAudioHardwarePropertyDefaultOutputDevice) else { return nil }
            guard chosen != kAudioObjectUnknown else { return speakers(nil) }
            return device(chosen).map(speakers)
        case .microphone:
            guard let chosen: AudioObjectID = value(of: system, kAudioHardwarePropertyDefaultInputDevice), device(chosen)?.uid == SoundPart.id,
                  let real = realMicrophone(among: devices()) else { return nil }
            var address = SoundService.address(kAudioHardwarePropertyDefaultInputDevice), id = real.id
            return AudioObjectSetPropertyData(system, &address, 0, nil, UInt32(MemoryLayout<AudioObjectID>.size), &id) == noErr ? real.name : nil
        }
    }

    public static func names() -> [String] { devices().map(\.name) }

    // MARK: macOS

    static let system = AudioObjectID(kAudioObjectSystemObject)

    static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    static func value<Value: BitwiseCopyable>(of object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> Value? {
        var address = address(selector), size = UInt32(MemoryLayout<Value>.size)
        return withUnsafeTemporaryAllocation(of: Value.self, capacity: 1) { room in
            guard let place = room.baseAddress, AudioObjectGetPropertyData(object, &address, 0, nil, &size, place) == noErr, size == MemoryLayout<Value>.size else { return nil }
            return place.pointee
        }
    }

    static func words(of object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
        var address = address(selector), size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size), text: Unmanaged<CFString>?
        return AudioObjectGetPropertyData(object, &address, 0, nil, &size, &text) == noErr ? text?.takeRetainedValue() as String? : nil
    }

    static func objects(of object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> [AudioObjectID]? {
        var address = address, size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(object, &address, 0, nil, &size) == noErr else { return nil }
        var all = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard all.isEmpty || AudioObjectGetPropertyData(object, &address, 0, nil, &size, &all) == noErr else { return nil }
        return Array(all.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
    }

    private static func programs() -> [SoundProgram]? {
        guard let all = objects(of: system, address(kAudioHardwarePropertyProcessObjectList)), !all.isEmpty else { return nil }
        var programs: [SoundProgram] = []
        for one in all {
            guard let pid: pid_t = value(of: one, kAudioProcessPropertyPID), kill(pid, 0) == 0 || errno != ESRCH else { continue }
            guard let listens: UInt32 = value(of: one, kAudioProcessPropertyIsRunningInput), let plays: UInt32 = value(of: one, kAudioProcessPropertyIsRunningOutput) else {
                if kill(pid, 0) != 0, errno == ESRCH { continue }
                return nil
            }
            var name = [CChar](repeating: 0, count: 256)
            proc_name(pid, &name, 256)
            let known = String(decoding: name.prefix { $0 != 0 }.map(UInt8.init(bitPattern:)), as: UTF8.self)
            programs.append(SoundProgram(name: known.isEmpty ? "A program" : known, listens: listens != 0, plays: plays != 0))
        }
        return programs
    }

    static func devices() -> [SoundDevice] { objects(of: system, address(kAudioHardwarePropertyDevices))?.compactMap(device) ?? [] }

    static func device(_ id: AudioObjectID) -> SoundDevice? {
        guard let name = words(of: id, kAudioObjectPropertyName), let uid = words(of: id, kAudioDevicePropertyDeviceUID) else { return nil }
        let kind: UInt32 = value(of: id, kAudioDevicePropertyTransportType) ?? kAudioDeviceTransportTypeUnknown
        let ears = objects(of: id, address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput)) ?? []
        return SoundDevice(id: id, name: name, uid: uid, kind: kind, listens: !ears.isEmpty)
    }
}
