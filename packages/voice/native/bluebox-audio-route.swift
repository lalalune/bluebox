import CoreAudio
import Foundation
import os

private let systemObject = AudioObjectID(kAudioObjectSystemObject)

private func property(
    _ selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: scope,
        mElement: kAudioObjectPropertyElementMain
    )
}

private func fail(_ message: String, code: Int32 = 1) -> Never {
    fputs("\(message)\n", stderr)
    exit(code)
}

private func checked(_ status: OSStatus, _ context: String) {
    if status != noErr {
        fail("CoreAudio error in \(context): \(status)", code: 1)
    }
}

private func readStringProperty(_ deviceId: AudioObjectID, selector: AudioObjectPropertySelector) -> String? {
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    var addr = property(selector)
    guard AudioObjectGetPropertyData(deviceId, &addr, 0, nil, &size, &value) == noErr, let value else {
        return nil
    }
    return value.takeRetainedValue() as String
}

private func channelCount(_ deviceId: AudioObjectID, scope: AudioObjectPropertyScope) -> Int {
    var addr = property(kAudioDevicePropertyStreamConfiguration, scope: scope)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(deviceId, &addr, 0, nil, &size) == noErr, size > 0 else {
        return 0
    }
    let raw = UnsafeMutableRawPointer.allocate(
        byteCount: Int(size),
        alignment: MemoryLayout<AudioBufferList>.alignment
    )
    defer { raw.deallocate() }
    guard AudioObjectGetPropertyData(deviceId, &addr, 0, nil, &size, raw) == noErr else {
        return 0
    }
    let listPointer = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
    return listPointer.reduce(0) { $0 + Int($1.mNumberChannels) }
}

private func sampleRate(_ deviceId: AudioObjectID) -> Double {
    var rate: Float64 = 0
    var size = UInt32(MemoryLayout<Float64>.size)
    var addr = property(kAudioDevicePropertyNominalSampleRate)
    guard AudioObjectGetPropertyData(deviceId, &addr, 0, nil, &size, &rate) == noErr else {
        return 0
    }
    return rate
}

private func defaultDeviceId(_ selector: AudioObjectPropertySelector) -> AudioObjectID {
    var id: AudioObjectID = 0
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    var addr = property(selector)
    checked(AudioObjectGetPropertyData(systemObject, &addr, 0, nil, &size, &id), "read default device")
    return id
}

private func setDefaultDeviceId(_ selector: AudioObjectPropertySelector, id: AudioObjectID) {
    var mutableId = id
    let size = UInt32(MemoryLayout<AudioObjectID>.size)
    var addr = property(selector)
    checked(AudioObjectSetPropertyData(systemObject, &addr, 0, nil, size, &mutableId), "set default device")
}

private struct AudioDeviceInfo {
    let id: AudioObjectID
    let name: String
    let uid: String
    let inputChannels: Int
    let outputChannels: Int
    let sampleRate: Double
    let isDefaultInput: Bool
    let isDefaultOutput: Bool
}

private func enumerateDevices() -> [AudioDeviceInfo] {
    var addr = property(kAudioHardwarePropertyDevices)
    var size: UInt32 = 0
    checked(AudioObjectGetPropertyDataSize(systemObject, &addr, 0, nil, &size), "list devices size")
    let count = Int(size) / MemoryLayout<AudioObjectID>.size
    var ids = [AudioObjectID](repeating: 0, count: count)
    if count > 0 {
        checked(
            ids.withUnsafeMutableBytes {
                AudioObjectGetPropertyData(systemObject, &addr, 0, nil, &size, $0.baseAddress!)
            },
            "list devices"
        )
    }

    let currentIn = defaultDeviceId(kAudioHardwarePropertyDefaultInputDevice)
    let currentOut = defaultDeviceId(kAudioHardwarePropertyDefaultOutputDevice)

    return ids.compactMap { id in
        guard let name = readStringProperty(id, selector: kAudioObjectPropertyName) else {
            return nil
        }
        let uid = readStringProperty(id, selector: kAudioDevicePropertyDeviceUID) ?? String(id)
        let inCh = channelCount(id, scope: kAudioDevicePropertyScopeInput)
        let outCh = channelCount(id, scope: kAudioDevicePropertyScopeOutput)
        return AudioDeviceInfo(
            id: id,
            name: name,
            uid: uid,
            inputChannels: inCh,
            outputChannels: outCh,
            sampleRate: sampleRate(id),
            isDefaultInput: id == currentIn,
            isDefaultOutput: id == currentOut
        )
    }
}

private func resolveDevice(_ query: String, devices: [AudioDeviceInfo], requireInput: Bool, requireOutput: Bool) -> AudioDeviceInfo? {
    let matches = devices.filter { ($0.name == query || $0.uid == query) }
    if requireInput {
        return matches.first(where: { $0.inputChannels > 0 })
    }
    if requireOutput {
        return matches.first(where: { $0.outputChannels > 0 })
    }
    return matches.first
}

private func printJson(_ object: Any) {
    do {
        let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
        if let text = String(data: data, encoding: .utf8) {
            print(text)
        }
    } catch {
        fail("JSON encoding failed: \(error)")
    }
}

/// While a call is on, macOS turns down everything that other programs play into the microphone of the call, and the voice
/// of the AI is one of them. BlackHole has a hidden second end that leads to the same microphone and stays loud.
private func farEnd(of device: AudioDeviceInfo) -> AudioObjectID? {
    guard device.uid.hasPrefix("BlackHole"), device.uid.hasSuffix("_UID") else { return nil }
    var uid = "\(device.uid.dropLast(4))_2_UID" as CFString
    var address = property(kAudioHardwarePropertyTranslateUIDToDevice)
    var id = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    let code = withUnsafeMutablePointer(to: &uid) {
        AudioObjectGetPropertyData(systemObject, &address, UInt32(MemoryLayout<CFString>.size), $0, &size, &id)
    }
    return code == noErr && id != kAudioObjectUnknown ? id : nil
}

/// Sound that arrives on stdin (mono, float32) while the earlier part of it is already playing.
private final class ArrivingSound {
    private let samples = UnsafeMutablePointer<Float>.allocate(capacity: ArrivingSound.room)
    private static let room = 1 << 21
    private var lock = os_unfair_lock_s()
    private var written = 0, played = 0, ended = false

    private func locked<A>(_ work: () -> A) -> A {
        os_unfair_lock_lock(&lock)
        defer { os_unfair_lock_unlock(&lock) }
        return work()
    }

    func state() -> (written: Int, ended: Bool) { locked { (written, ended) } }
    func hasPlayed(_ count: Int) { locked { played = count } }
    func sample(_ at: Int) -> Float { samples[at & (ArrivingSound.room - 1)] }

    func readAll(onArrival: @escaping () -> Void) {
        var bytes = [UInt8](repeating: 0, count: 1 << 16), kept = 0
        while true {
            let count = bytes.withUnsafeMutableBytes { read(STDIN_FILENO, $0.baseAddress! + kept, $0.count - kept) }
            if count <= 0 { break }
            let whole = (kept + count) / 4
            while locked({ written + whole - played > ArrivingSound.room }) { usleep(5_000) }
            let start = locked { written }
            bytes.withUnsafeBytes { raw in
                for place in 0..<whole {
                    samples[(start + place) & (ArrivingSound.room - 1)] = raw.loadUnaligned(fromByteOffset: place * 4, as: Float.self)
                }
            }
            kept = kept + count - whole * 4
            for place in 0..<kept { bytes[place] = bytes[whole * 4 + place] }
            locked { written += whole }
            onArrival()
        }
        locked { ended = true }
        onArrival()
    }
}

/// Plays what arrives on stdin, from the first piece on, and ends with it. When a piece is late, the line is quiet until it comes.
private func play(into id: AudioObjectID, rate: Double) {
    let sound = ArrivingSound()
    let begun = DispatchSemaphore(value: 0), done = DispatchSemaphore(value: 0)
    let head = Int(rate * 0.03)
    Thread.detachNewThread {
        sound.readAll {
            let (written, ended) = sound.state()
            if ended || written >= head { begun.signal() }
        }
    }
    begun.wait()
    let step = rate / max(sampleRate(id), 1)
    // The call reads this line in small steps. Bigger pieces arrive too late for it, and the voice turns into clicks.
    var piece = UInt32(128)
    var size = property(kAudioDevicePropertyBufferFrameSize)
    checked(AudioObjectSetPropertyData(id, &size, 0, nil, UInt32(MemoryLayout<UInt32>.size), &piece), "set piece size")
    var at = 0.0
    var proc: AudioDeviceIOProcID?
    checked(
        AudioDeviceCreateIOProcIDWithBlock(&proc, id, nil) { _, _, _, output, _ in
            let (written, ended) = sound.state()
            var next = at
            for buffer in UnsafeMutableAudioBufferListPointer(output) {
                guard let bytes = buffer.mData, buffer.mNumberChannels > 0 else { continue }
                let channels = Int(buffer.mNumberChannels), out = bytes.assumingMemoryBound(to: Float.self)
                next = at
                for frame in 0..<(Int(buffer.mDataByteSize) / 4 / channels) {
                    let left = Int(next), part = Float(next - Double(left))
                    let isHere = left + 1 < written
                    let value = isHere ? sound.sample(left) * (1 - part) + sound.sample(left + 1) * part : 0
                    for channel in 0..<channels { out[frame * channels + channel] = value }
                    if isHere || ended { next += step }
                }
            }
            at = next
            sound.hasPlayed(min(Int(at), written))
            if ended && Int(at) + 1 >= written { done.signal() }
        },
        "create player"
    )
    checked(AudioDeviceStart(id, proc), "start player")
    done.wait()
    AudioDeviceStop(id, proc)
}

/// The program of macOS that carries the sound of a phone call listens to a microphone from the moment somebody picks up.
private func callHasSound() -> Bool {
    guard #available(macOS 14.2, *) else { return false }
    var list = property(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(systemObject, &list, 0, nil, &size) == noErr, size > 0 else { return false }
    var programs = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(systemObject, &list, 0, nil, &size, &programs) == noErr else { return false }
    return programs.contains { program in
        var id = property(kAudioProcessPropertyPID), listens = property(kAudioProcessPropertyIsRunningInput)
        var pid: pid_t = 0, running: UInt32 = 0, four = UInt32(MemoryLayout<UInt32>.size)
        var name = [CChar](repeating: 0, count: 64)
        guard AudioObjectGetPropertyData(program, &id, 0, nil, &four, &pid) == noErr, proc_name(pid, &name, 64) > 0,
              String(cString: name) == "avconferenced",
              AudioObjectGetPropertyData(program, &listens, 0, nil, &four, &running) == noErr else { return false }
        return running == 1
    }
}

private func run() {
    let args = Array(CommandLine.arguments.dropFirst())
    let devices = enumerateDevices()

    if args.contains("--help") || args.contains("-h") {
        let usage = """
        Usage:
          bluebox-audio-route              Print current default [input, output]
          bluebox-audio-route --list       Print all CoreAudio devices as JSON
          bluebox-audio-route --json       Print current default input/output as JSON
          bluebox-audio-route <in> <out>   Switch default input and output devices
          bluebox-audio-route --call-sound                Whether a phone call on this Mac has sound now (on or off)
          bluebox-audio-route --far-end <device>          Whether the device has a second end that stays loud in a call
          bluebox-audio-route --far-end <device> <rate>   Play mono float32 sound from stdin into that end, from its first piece on
        """
        fputs("\(usage)\n", stderr)
        exit(0)
    }

    if args.first == "--far-end", args.count == 2 || args.count == 3 {
        guard let device = resolveDevice(args[1], devices: devices, requireInput: false, requireOutput: true), let id = farEnd(of: device) else {
            fail("\(args[1]) has no second end")
        }
        if args.count == 3 {
            guard let rate = Double(args[2]), rate > 0 else { fail("Not a sample rate: \(args[2])") }
            play(into: id, rate: rate)
        }
        return
    }

    if args == ["--call-sound"] {
        print(callHasSound() ? "on" : "off")
        return
    }

    if args == ["--list"] {
        let payload: [[String: Any]] = devices.map { dev in
            [
                "id": Int(dev.id),
                "name": dev.name,
                "uid": dev.uid,
                "hasInput": dev.inputChannels > 0,
                "hasOutput": dev.outputChannels > 0,
                "inputChannels": dev.inputChannels,
                "outputChannels": dev.outputChannels,
                "sampleRate": dev.sampleRate,
                "isDefaultInput": dev.isDefaultInput,
                "isDefaultOutput": dev.isDefaultOutput,
            ]
        }
        printJson(payload)
        return
    }

    if args == ["--json"] {
        let inId = defaultDeviceId(kAudioHardwarePropertyDefaultInputDevice)
        let outId = defaultDeviceId(kAudioHardwarePropertyDefaultOutputDevice)
        let inName = devices.first(where: { $0.id == inId })?.name ?? String(inId)
        let outName = devices.first(where: { $0.id == outId })?.name ?? String(outId)
        printJson(["input": inName, "output": outName])
        return
    }

    if args.isEmpty {
        let inId = defaultDeviceId(kAudioHardwarePropertyDefaultInputDevice)
        let outId = defaultDeviceId(kAudioHardwarePropertyDefaultOutputDevice)
        let inName = devices.first(where: { $0.id == inId })?.name ?? String(inId)
        let outName = devices.first(where: { $0.id == outId })?.name ?? String(outId)
        print(inName)
        print(outName)
        return
    }

    if args.count == 2 {
        guard let inDev = resolveDevice(args[0], devices: devices, requireInput: true, requireOutput: false) else {
            fail("Input device not found: \(args[0])", code: 2)
        }
        guard let outDev = resolveDevice(args[1], devices: devices, requireInput: false, requireOutput: true) else {
            fail("Output device not found: \(args[1])", code: 2)
        }
        setDefaultDeviceId(kAudioHardwarePropertyDefaultInputDevice, id: inDev.id)
        setDefaultDeviceId(kAudioHardwarePropertyDefaultOutputDevice, id: outDev.id)
        let verifyIn = defaultDeviceId(kAudioHardwarePropertyDefaultInputDevice)
        let verifyOut = defaultDeviceId(kAudioHardwarePropertyDefaultOutputDevice)
        print(devices.first(where: { $0.id == verifyIn })?.name ?? String(verifyIn))
        print(devices.first(where: { $0.id == verifyOut })?.name ?? String(verifyOut))
        return
    }

    fail("Invalid arguments. Run with --help for usage.", code: 2)
}

run()
