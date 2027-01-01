// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpPasswordQuestion: View {
    var letters = 0
    var glow = 0.0

    var body: some View {
        SetUpPane(width: 296, radius: 22) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    SetUpSign(side: 38)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Bluebox wants to make changes.").setUpSmall(13.5, .semibold).foregroundStyle(SetUpInk.text)
                        Text("Enter your password to allow this.").setUpSmall(12).foregroundStyle(SetUpInk.paneSoft)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                field { Text("Ann").setUpSmall(12.5).foregroundStyle(SetUpInk.text) }.padding(.top, 14)
                field {
                    HStack(spacing: 5) {
                        ForEach(0..<letters, id: \.self) { _ in Circle().fill(SetUpInk.text).frame(width: 6, height: 6) }
                        Capsule().fill(SetUpInk.blue).frame(width: 1.5, height: 14)
                    }
                }
                .padding(.top, 6)
                HStack(spacing: 8) {
                    SetUpKeyPicture(words: "Cancel")
                    SetUpKeyPicture(words: "OK", isBlue: true, glow: glow)
                }
                .padding(.top, 14)
            }
            .padding(16)
        }
    }

    private func field(@ViewBuilder _ content: () -> some View) -> some View {
        content().padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: 28, alignment: .leading).background { RoundedRectangle(cornerRadius: 8, style: .continuous).fill(SetUpInk.paneFill) }
    }
}

struct SetUpAllowQuestion: View {
    var glow = 0.0

    static let why = "Bluebox listens to your calls so it can answer. It keeps the words, not the sound."

    var body: some View {
        SetUpPane(width: 296, radius: 22) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    SetUpSign(side: 38)
                    VStack(alignment: .leading, spacing: 5) {
                        Text("\u{201C}Bluebox\u{201D} would like access to record your system audio.").setUpSmall(13.5, .semibold).foregroundStyle(SetUpInk.text)
                        Text(Self.why).setUpSmall(12).foregroundStyle(SetUpInk.paneSoft)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    SetUpKeyPicture(words: "Don\u{2019}t Allow")
                    SetUpKeyPicture(words: "Allow", isBlue: true, glow: glow)
                }
                .padding(.top, 16)
            }
            .padding(16)
        }
    }
}

struct SetUpSoundPicture: View {
    let picture: SetUpPicture
    let time: Double
    let isDone: Bool
    let hum: SetUpHum
    let hasSound: Bool
    let hears: Bool
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        switch picture {
        case .talk, .silence: talk
        case .waiting: coming
        case .inACall: inACall
        default: questions
        }
    }

    private var questions: some View {
        let loop = SetUpLoop.at(time, every: 7, isStill: isStill, showing: 0.5)
        let onlyAllow = hasSound
        let isQuiet = picture == .nothingAdded
        let first = onlyAllow ? 1 : isQuiet ? 0 : SetUpMotion.between(loop, 2.9, 3.5) - SetUpMotion.between(loop, 6.5, 6.9)
        let typed = isQuiet ? 0 : isStill ? 7 : min(8, Int(max(0, loop - 0.5) / 0.2))
        let glow = SetUpLoop.breath(time)
        return ZStack(alignment: .topLeading) {
            if !onlyAllow {
                SetUpAt(x: 112, y: 4) { SetUpPasswordQuestion(letters: typed, glow: isQuiet || first > 0.01 ? 0 : glow) }
                    .opacity(1 - first)
                    .offset(y: -26 * first)
                    .blur(radius: 5 * first)
            }
            SetUpAt(x: 112, y: onlyAllow ? 112 : 228 - 116 * first) { SetUpAllowQuestion(glow: first > 0.99 ? glow : 0) }
                .opacity(0.42 + 0.58 * first)
        }
        .opacity(isQuiet ? 0.6 : 1)
    }

    private var talk: some View {
        let says = isStill ? 0.6 : max(hum.bluebox, 0.55 * SetUpLoop.breath(time, 2.2))
        return VStack(alignment: .leading, spacing: 30) {
            row("I say it.", SetUpWave(time: time, loudness: says))
            row("I hear it.", SetUpWave(time: time - 0.12, loudness: hears ? says : 0, isBlue: true))
        }
        .frame(width: 520, height: 420)
    }

    private func row(_ words: String, _ wave: SetUpWave) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(words).setUpSmall(15, .medium).foregroundStyle(SetUpInk.soft)
            wave
        }
    }

    private var coming: some View {
        ZStack {
            ForEach(0..<3, id: \.self) { ring in
                let share = isStill ? Double(ring + 1) / 3.4 : (time / 2.4 + Double(ring) / 3).truncatingRemainder(dividingBy: 1)
                Circle().strokeBorder(SetUpInk.line, lineWidth: 2).frame(width: 96 + 230 * share, height: 96 + 230 * share).opacity(0.7 * (1 - share))
            }
            SetUpSign(side: 84)
        }
        .frame(width: 520, height: 420)
    }

    private var inACall: some View {
        let seconds = 84 + Int(isStill ? 0 : max(0, time))
        return SetUpPane(width: 340, height: 72, radius: 36) {
            HStack(spacing: 16) {
                Image(systemName: "phone.fill").font(.system(size: 16, weight: .semibold)).foregroundStyle(SetUpInk.onBlue).frame(width: 40, height: 40).background { Circle().fill(SetUpInk.blue) }
                SetUpWave(time: isStill ? 0.6 : time, loudness: 0.55, count: 18).scaleEffect(y: 0.6)
                Spacer(minLength: 0)
                Text("\(seconds / 60):\(seconds % 60 < 10 ? "0" : "")\(seconds % 60)").setUpSmall(17, .medium).monospacedDigit().foregroundStyle(SetUpInk.text)
            }
            .padding(.horizontal, 16)
            .frame(height: 72)
        }
        .frame(width: 520, height: 420)
    }
}

struct SetUpRestartPicture: View {
    let time: Double
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        let loop = SetUpLoop.at(time, every: 4, isStill: isStill, showing: 2.4)
        let reach = SetUpMotion.between(loop, 0.5, 1.5) - SetUpMotion.between(loop, 3.5, 3.9)
        ZStack(alignment: .topLeading) {
            SetUpAt(x: 130, y: 50) {
                SetUpPane(width: 250, radius: 14) {
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(spacing: 16) {
                            Image(systemName: "apple.logo").font(.system(size: 14)).foregroundStyle(SetUpInk.text).frame(width: 30, height: 22).background { Capsule().fill(SetUpInk.paneFill) }
                            SetUpBone(width: 44)
                            SetUpBone(width: 30)
                            SetUpBone(width: 36)
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 38)
                        Rectangle().fill(SetUpInk.hair).frame(height: 1)
                        VStack(alignment: .leading, spacing: 0) {
                            row("About This Mac", 0)
                            row("System Settings\u{2026}", 0)
                            row("Sleep", 0)
                            row("Restart\u{2026}", reach)
                            row("Shut Down\u{2026}", 0)
                        }
                        .padding(8)
                    }
                }
            }
            SetUpHand().offset(x: 190 + 60 * reach, y: 74 + 146 * reach)
        }
        .frame(width: 520, height: 420, alignment: .topLeading)
    }

    private func row(_ words: String, _ on: Double) -> some View {
        Text(words)
            .setUpSmall(14)
            .foregroundStyle(on > 0.9 ? AnyShapeStyle(SetUpInk.onBlue) : AnyShapeStyle(SetUpInk.text))
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .background { RoundedRectangle(cornerRadius: 8, style: .continuous).fill(SetUpInk.blue).opacity(on > 0.9 ? 1 : 0) }
    }
}
