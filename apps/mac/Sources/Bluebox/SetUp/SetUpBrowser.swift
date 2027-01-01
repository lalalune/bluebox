// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpBrowserPicture: View {
    let picture: SetUpPicture
    let word: String?
    let time: Double
    let isDone: Bool
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        if picture == .browserAsks { asks } else { story }
    }

    private var asks: some View {
        let comes = word == nil && !isDone ? 0 : 1.0
        return SetUpPane(width: 440, height: 168, radius: 34) {
            HStack(spacing: 28) {
                SetUpSign(side: 84)
                ZStack(alignment: .leading) {
                    SetUpBone(width: 190, height: 16).opacity(1 - comes).opacity(isStill ? 1 : 0.5 + 0.5 * SetUpLoop.breath(time))
                    letters(52).minimumScaleFactor(0.6).opacity(comes)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 40)
            .frame(width: 440, height: 168)
        }
        .frame(width: 520, height: 420)
    }

    private var story: some View {
        let loop = clock
        let atWord = SetUpMotion.between(loop, 2.4, 2.8)
        let atPlans = SetUpMotion.between(loop, 5.6, 6)
        let isLost = picture == .noInternet && !isDone
        let same = isLost ? 0 : SetUpMotion.between(loop, 3, 3.8)
        return ZStack(alignment: .topLeading) {
            SetUpWire(from: CGPoint(x: 150, y: 282), to: CGPoint(x: 280, y: 364), on: same)
            SetUpAt(x: 6, y: 4) {
                SetUpPane(width: 372, height: 280) {
                    VStack(spacing: 0) {
                        HStack(spacing: 14) {
                            SetUpDots()
                            Text("blueboxphone.com").setUpSmall(12.5, .medium).foregroundStyle(SetUpInk.paneSoft).frame(maxWidth: .infinity).frame(height: 24).background { Capsule().fill(SetUpInk.paneFill) }
                        }
                        .padding(.horizontal, 14)
                        .frame(height: 44)
                        Rectangle().fill(SetUpInk.hair).frame(height: 1)
                        ZStack {
                            if isLost {
                                VStack(spacing: 14) { SetUpBone(width: 150); SetUpBone(width: 210); SetUpBone(width: 120) }.opacity(0.5 + 0.5 * SetUpLoop.breath(time, 2.2))
                            } else {
                                signIn(loop).opacity(1 - atWord)
                                question(loop).opacity(atWord - atPlans)
                                plans(loop).opacity(atPlans)
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
            }
            SetUpAt(x: 280, y: 316) {
                SetUpPane(width: 234, height: 96, radius: 22) {
                    HStack(spacing: 15) {
                        SetUpSign(side: 44)
                        ZStack(alignment: .leading) {
                            SetUpBone(width: 96, height: 10).opacity(1 - same)
                            letters(26).opacity(same)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 22)
                    .frame(height: 96)
                }
            }
            .opacity(isLost ? 0.6 : 1)
        }
        .frame(width: 520, height: 420, alignment: .topLeading)
    }

    private var clock: Double {
        if isDone { return 8 }
        return switch picture {
        case .plans: 6 + SetUpLoop.at(time, every: 3.2, isStill: isStill, showing: 2)
        default: SetUpLoop.at(time, every: 9.4, isStill: isStill, showing: 5)
        }
    }

    private func letters(_ size: Double) -> some View {
        Text(word ?? "RIVER").setUpSmall(size, .bold).kerning(size * 0.1).foregroundStyle(SetUpInk.text).lineLimit(1).fixedSize()
    }

    private func signIn(_ loop: Double) -> some View {
        let typed = "ann@example.com".prefix(Int(max(0, loop - 0.3) / 0.075))
        let press = SetUpMotion.between(loop, 1.7, 1.85) - SetUpMotion.between(loop, 1.95, 2.1)
        return VStack(alignment: .leading, spacing: 13) {
            Text("Sign in").setUpSmall(20, .semibold).foregroundStyle(SetUpInk.text)
            Text(typed.isEmpty ? " " : String(typed)).setUpSmall(14).foregroundStyle(SetUpInk.text).padding(.horizontal, 12).frame(width: 260, height: 36, alignment: .leading).background { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(SetUpInk.paneFill) }
            Text("Go on").setUpSmall(13.5, .semibold).foregroundStyle(SetUpInk.onMain).padding(.horizontal, 17).frame(height: 33).background { Capsule().fill(SetUpInk.main) }.scaleEffect(1 - 0.06 * press)
        }
    }

    private func question(_ loop: Double) -> some View {
        let press = SetUpMotion.between(loop, 4.9, 5.05) - SetUpMotion.between(loop, 5.2, 5.35)
        let glow = SetUpMotion.between(loop, 3.9, 4.6) - SetUpMotion.between(loop, 5.1, 5.4)
        return VStack(spacing: 13) {
            Text("Is this your Mac?").setUpSmall(16, .medium).foregroundStyle(SetUpInk.paneSoft)
            letters(38)
            SetUpKeyPicture(words: "Yes, this is my Mac", isBlue: true, glow: glow).frame(width: 178).scaleEffect(1 - 0.06 * press).padding(.top, 5)
        }
    }

    private func plans(_ loop: Double) -> some View {
        let pick = SetUpMotion.between(loop, 6.7, 7)
        return VStack(spacing: 7) {
            ForEach(Array([("Starter", SetUpWords.price), ("Creator", "$19"), ("Studio", "$39")].enumerated()), id: \.offset) { at, plan in
                HStack {
                    ZStack {
                        Circle().strokeBorder(SetUpInk.faint, lineWidth: 1.5).opacity(at == 0 ? 1 - pick : 1)
                        SetUpRoundTick(side: 20, share: at == 0 ? pick : 0)
                    }
                    .frame(width: 20, height: 20)
                    Text(plan.0).setUpSmall(15, .medium).foregroundStyle(SetUpInk.text).padding(.leading, 6)
                    Spacer()
                    Text(plan.1).setUpSmall(15, .semibold).monospacedDigit().foregroundStyle(SetUpInk.text)
                    Text("a month").setUpSmall(12.5).foregroundStyle(SetUpInk.paneSoft)
                }
                .padding(.horizontal, 15)
                .frame(width: 318, height: 52)
                .background { RoundedRectangle(cornerRadius: 13, style: .continuous).fill(SetUpInk.paneFill) }
                .overlay { if at == 0 { RoundedRectangle(cornerRadius: 13, style: .continuous).strokeBorder(SetUpInk.blue, lineWidth: 2).opacity(pick) } }
            }
        }
    }
}
