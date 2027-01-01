// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
#if DEBUG
import AppKit
import BlueboxKit
import SwiftUI

@MainActor
final class SetUpFilm {
    private enum Beat {
        case wait(Double)
        case move(String, Double)
        case press(SetUpPress)
        case act(SetUpPretendMac.Act)
        case type(String, Double)
        case carry(Bool)
        case until(SetUpScene)
        case away(Double, Double)
    }

    private static let perSecond = 30.0
    private static let kind = SetUpShots.Kind(name: "film", size: SetUpDeskShot.size)
    private static let wish = SetUpWords.examples[1].wish

    private static let beats: [Beat] = [
        .wait(1.4), .move("Play a call", 0.8), .press(.playCall), .away(1010, 640), .until(.helloAnswer), .wait(1.8),
        .move("My turn", 0.6), .press(.myTurn), .away(840, 640), .wait(0.6), .type(wish, 2.6), .wait(0.5), .move("go on", 0.7), .press(.takeWish), .away(660, 600), .wait(5.6), .move("Open my browser", 0.6), .press(.openBrowser), .wait(1.7), .move("Yes, this is my Mac", 0.6), .act(.signIn), .wait(1.2), .move("Starter", 0.5), .act(.pickPlan), .until(.iPhone), .away(560, 600), .wait(8), .move("It's on", 0.6), .press(.itIsOn), .until(.sound), .away(560, 600), .wait(5.4), .move("Go ahead", 0.6), .press(.goAhead), .wait(1.3), .move("OK", 0.7), .act(.givePassword), .until(.soundAllow), .wait(1.5), .move("Allow", 0.6), .act(.allow), .away(640, 640), .until(.pressing), .wait(5), .move("Open the list", 0.6), .press(.openList), .wait(1.6), .move("helper grip", 0.7), .carry(true), .move("the names", 1.1), .carry(false), .act(.dropOnTheNames), .wait(0.9), .move("Here you go", 0.5), .act(.giveFinger), .until(.ready),
        .wait(2.2), .move("go", 0.7), .press(.go), .wait(0.6),
    ]

    private var walk = SetUpWalk()
    private var now = 1000.0
    private var pointer = CGPoint(x: 980, y: 660)
    private var pressedAt = -9.0
    private var carries = false
    private var showsFinger = false
    private let found = SetUpFound()
    private var output: FileHandle?
    private var frames = 0

    func write(to file: String) {
        output = FileHandle(forWritingAtPath: file)
        guard output != nil else { return print("No place for the film") }
        draw()
        for beat in Self.beats { play(beat) }
        try? output?.close()
        print("\(frames) frames, \(Int(SetUpDeskShot.size.width)) x \(Int(SetUpDeskShot.size.height))")
    }

    private func glide(to: CGPoint, _ seconds: Double) {
        let from = pointer
        run(seconds) { [self] share in
            let eased = SetUpMotion.between(share, 0, 1)
            pointer = CGPoint(x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased - 18 * sin(.pi * eased))
        }
    }

    private func play(_ beat: Beat) {
        switch beat {
        case let .away(x, y): glide(to: CGPoint(x: x, y: y), 0.7)
        case let .wait(seconds): run(seconds)
        case let .move(name, seconds):
            guard let to = found.middle(of: name) else { return print("The film does not find \(name)") }
            glide(to: to, seconds)
            run(0.12)
        case let .press(press):
            pressedAt = now
            run(0.1)
            walk.press(press)
        case let .act(act):
            pressedAt = now
            run(0.1)
            showsFinger = act == .dropOnTheNames
            walk.person(does: act)
        case let .type(words, seconds):
            run(seconds) { [self] share in walk.write(String(words.prefix(Int(Double(words.count) * share)))) }
            walk.write(words)
        case let .carry(yes): carries = yes
        case let .until(scene):
            for _ in 0..<Int(25 * Self.perSecond) where walk.tour.scene != scene { run(1 / Self.perSecond) }
        }
    }

    private func run(_ seconds: Double, _ change: (Double) -> Void = { _ in }) {
        let count = max(1, Int((seconds * Self.perSecond).rounded()))
        for at in 1...count {
            now += 1 / Self.perSecond
            change(Double(at) / Double(count))
            while walk.time + 0.05 <= now { walk.wait(0.05) }
            draw()
        }
    }

    private func draw() {
        autoreleasepool {
            let shot = SetUpShot(walk: walk, now: now, pointer: pointer, isPressed: carries || now - pressedAt < 0.16, carries: carries, showsFinger: showsFinger)
            guard let image = SetUpShots.image(SetUpDeskShot(shot: shot), SetUpDeskShot.size, now: now, kind: Self.kind, pixels: 1, found: found) else { return }
            let (wide, high) = (Int(SetUpDeskShot.size.width), Int(SetUpDeskShot.size.height))
            var pixels = Data(count: wide * high * 4)
            pixels.withUnsafeMutableBytes { room in
                let page = CGContext(data: room.baseAddress, width: wide, height: high, bitsPerComponent: 8, bytesPerRow: wide * 4, space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
                page?.draw(image, in: CGRect(x: 0, y: 0, width: wide, height: high))
            }
            try? output?.write(contentsOf: pixels)
            frames += 1
        }
    }
}
#endif
