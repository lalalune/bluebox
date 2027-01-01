// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import AVFoundation
import Foundation
import os

/// macOS never says whether a program may hear the sound of this Mac: without the yes it hands over pure silence.
/// So the app plays something far too soft for an ear, and its listener, the same one as in a call, tries to hear it.
@MainActor
final class Hearing {
    private var listener: Process?

    func stop() {
        listener?.terminate()
        listener = nil
    }

    func check(with program: URL, seconds: TimeInterval) async -> Bool {
        stop()
        let engine = AVAudioEngine()
        let whisper = makeWhisper()
        engine.attach(whisper)
        engine.connect(whisper, to: engine.mainMixerNode, format: nil)
        guard (try? engine.start()) != nil else { return false }
        defer { engine.stop() }
        try? await Task.sleep(for: .milliseconds(400))

        let heard = Heard()
        let sound = Pipe()
        heard.listen(to: sound.fileHandleForReading)
        let next = Process()
        next.executableURL = program
        next.arguments = ["--processes", Bundle.main.executableURL?.lastPathComponent ?? "Bluebox", "--no-mute"]
        next.standardOutput = sound
        next.standardError = FileHandle.nullDevice
        guard (try? next.run()) != nil else { return false }
        listener = next
        defer { if listener === next { stop() } else { next.terminate() } }
        let until = Date.now.addingTimeInterval(seconds)
        while next.isRunning, Date.now < until, !Task.isCancelled {
            if heard.something { return true }
            try? await Task.sleep(for: .milliseconds(150))
        }
        return heard.something
    }
}

/// It runs on the sound thread of macOS, so it belongs to no actor.
private nonisolated func makeWhisper() -> AVAudioSourceNode {
    AVAudioSourceNode { _, _, _, buffers in
        for buffer in UnsafeMutableAudioBufferListPointer(buffers) {
            let samples = UnsafeMutableBufferPointer<Float>(buffer)
            for at in samples.indices { samples[at] = at.isMultiple(of: 2) ? 0.0003 : -0.0001 }
        }
        return noErr
    }
}

private final class Heard: Sendable {
    private let found = OSAllocatedUnfairLock(initialState: false)

    var something: Bool { found.withLock { $0 } }

    func listen(to file: FileHandle) {
        file.readabilityHandler = { file in
            let data = file.availableData
            if data.isEmpty { file.readabilityHandler = nil } else { self.take(data) }
        }
    }

    private func take(_ data: Data) {
        let isSound = data.withUnsafeBytes { raw in
            stride(from: 0, to: raw.count - raw.count % 4, by: 4).contains { abs(raw.loadUnaligned(fromByteOffset: $0, as: Float.self)) > 0.000001 }
        }
        if isSound { found.withLock { $0 = true } }
    }
}
