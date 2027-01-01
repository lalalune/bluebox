// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpListRow: View {
    var name: String?
    var bone = 90.0
    var on = 0.0
    var glow = 0.0

    var body: some View {
        HStack(spacing: 11) {
            if let name {
                SetUpSign(side: 24)
                Text(name).setUpSmall(14, .medium).foregroundStyle(SetUpInk.text)
            } else {
                RoundedRectangle(cornerRadius: 7, style: .continuous).fill(SetUpInk.bone).frame(width: 24, height: 24)
                SetUpBone(width: bone)
            }
            Spacer(minLength: 0)
            SetUpSwitch(on: on).opacity(name == nil ? 0.45 : 1)
        }
        .padding(.horizontal, 12)
        .frame(height: 44)
        .background { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(SetUpInk.blue).opacity(0.18 * glow) }
    }
}

struct SetUpListPane<Rows: View>: View {
    let title: String
    let summary: String
    var plus = 0.0
    @ViewBuilder let rows: Rows

    var body: some View {
        SetUpPane(width: 330, height: 352) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    Image(systemName: "chevron.left").font(.system(size: 12, weight: .semibold)).foregroundStyle(SetUpInk.paneSoft)
                    Text(title).setUpSmall(15, .semibold).foregroundStyle(SetUpInk.text).lineLimit(1).minimumScaleFactor(0.7)
                }
                Text(summary).setUpSmall(12).foregroundStyle(SetUpInk.paneSoft).fixedSize(horizontal: false, vertical: true).padding(.top, 10)
                VStack(spacing: 0) {
                    rows
                    Spacer(minLength: 0)
                    HStack(spacing: 14) {
                        Image(systemName: "plus").foregroundStyle(plus > 0.5 ? AnyShapeStyle(SetUpInk.onBlue) : AnyShapeStyle(SetUpInk.paneSoft)).frame(width: 24, height: 20).background { Capsule().fill(SetUpInk.blue).opacity(plus) }
                        Image(systemName: "minus").foregroundStyle(SetUpInk.paneSoft)
                        Spacer()
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .padding(.horizontal, 10)
                    .frame(height: 32)
                    .overlay(alignment: .top) { Rectangle().fill(SetUpInk.hair).frame(height: 1) }
                }
                .background { RoundedRectangle(cornerRadius: 11, style: .continuous).fill(SetUpInk.paneFill) }
                .padding(.top, 12)
            }
            .padding(16)
        }
    }
}

struct SetUpPressingPicture: View {
    let way: SetUpWay
    let time: Double
    let isDone: Bool
    @Environment(\.setUpIsStill) private var isStill

    static let summary = "Allow the applications below to control your computer."

    var body: some View {
        switch way.pressing {
        case .pull: pull
        case .threeApps: threeApps
        case .plus: plus
        }
    }

    private var pull: some View {
        let loop = isDone ? 4.2 : SetUpLoop.at(time, every: 5.6, isStill: isStill, showing: 1.35)
        let away = SetUpMotion.between(loop, 5.2, 5.6)
        let lift = SetUpMotion.between(loop, 0.5, 0.75)
        let flight = SetUpMotion.between(loop, 0.8, 1.9)
        let landed = SetUpMotion.between(loop, 1.95, 2.2)
        let finger = SetUpMotion.between(loop, 2.25, 2.45) - SetUpMotion.between(loop, 3.0, 3.2)
        let on = SetUpMotion.between(loop, 3.15, 3.4)
        let x = 416 - 398 * flight
        let y = 164 + 68 * flight - 46 * sin(.pi * flight)
        return ZStack(alignment: .topLeading) {
            SetUpAt(x: 0, y: 14) {
                SetUpListPane(title: way.listName, summary: Self.summary) {
                    SetUpListRow(bone: 84, on: 1)
                    SetUpListRow(bone: 112)
                    SetUpListRow(name: "Bluebox", on: on, glow: max(0, SetUpMotion.between(loop, 1.5, 1.8) - SetUpMotion.between(loop, 2.6, 3))).opacity(landed)
                }
            }
            SetUpAt(x: 372, y: 112) {
                SetUpPane(width: 148, height: 144, radius: 20) {
                    VStack(spacing: 14) {
                        SetUpSign(side: 60).opacity(lift > 0.01 && !isDone ? 0.25 : 1).scaleEffect(1 + 0.03 * SetUpLoop.breath(time))
                        Text("That's me.").setUpSmall(13, .medium).foregroundStyle(SetUpInk.paneSoft)
                    }
                    .frame(width: 148, height: 144)
                }
            }
            if lift > 0.01, landed < 0.99, !isDone {
                SetUpSign(side: 60 - 24 * flight).shadow(color: .black.opacity(0.35), radius: 12 * lift, y: 8 * lift).offset(x: x, y: y).opacity(1 - landed)
                SetUpHand(isPressed: true).offset(x: x + 34 - 10 * flight, y: y + 36 - 14 * flight).opacity(1 - landed)
            }
            if finger > 0.01 {
                SetUpAt(x: 133, y: 252) {
                    Image(systemName: "touchid").font(.system(size: 34, weight: .regular)).foregroundStyle(SetUpInk.blue).frame(width: 64, height: 64).background { Circle().fill(SetUpInk.pane).setUpShadow(0.8) }
                }
                .opacity(finger)
                .scaleEffect(0.9 + 0.1 * finger)
            }
        }
        .opacity(1 - away)
    }

    private var threeApps: some View {
        let loop = isDone ? 5 : SetUpLoop.at(time, every: 5.4, isStill: isStill, showing: 5)
        return SetUpPane(width: 400) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 12) {
                    SetUpSign(side: 32)
                    Text("May Bluebox press buttons here?").setUpSmall(15, .semibold).foregroundStyle(SetUpInk.text)
                }
                .padding(.bottom, 12)
                ForEach(Array(["Notification Center", "Phone", "FaceTime"].enumerated()), id: \.offset) { at, name in
                    let on = SetUpMotion.between(loop, 0.8 + Double(at) * 1.1, 1.1 + Double(at) * 1.1)
                    HStack {
                        Text(name).setUpSmall(14).foregroundStyle(SetUpInk.text)
                        Spacer()
                        ZStack(alignment: .trailing) {
                            Text("Ask First").setUpSmall(13, .medium).foregroundStyle(SetUpInk.paneSoft).opacity(1 - on)
                            HStack(spacing: 7) {
                                Text("At Any Time").setUpSmall(13, .semibold).foregroundStyle(SetUpInk.text)
                                SetUpRoundTick(side: 18, share: on)
                            }
                            .opacity(on)
                        }
                    }
                    .frame(height: 46)
                    .overlay(alignment: .top) { Rectangle().fill(SetUpInk.hair).frame(height: 1) }
                }
            }
            .padding(18)
        }
        .frame(width: 520, height: 420)
    }

    private var plus: some View {
        let loop = isDone ? 4 : SetUpLoop.at(time, every: 5, isStill: isStill, showing: 1.6)
        let pressed = SetUpMotion.between(loop, 1.2, 1.4) - SetUpMotion.between(loop, 1.9, 2.2)
        let reach = SetUpMotion.between(loop, 0.3, 1.1)
        return ZStack(alignment: .topLeading) {
            SetUpAt(x: 95, y: 26) {
                SetUpListPane(title: way.listName, summary: Self.summary, plus: pressed) {
                    SetUpListRow(bone: 84, on: 1)
                    SetUpListRow(name: "Bluebox", on: SetUpMotion.between(loop, 3, 3.3), glow: SetUpMotion.between(loop, 2.2, 2.5) - SetUpMotion.between(loop, 3.4, 3.8)).opacity(SetUpMotion.between(loop, 2.2, 2.5))
                }
            }
            SetUpHand(isPressed: pressed > 0.5).offset(x: 330 - 194 * reach, y: 300 + 44 * reach).opacity(1 - SetUpMotion.between(loop, 2, 2.3))
        }
        .frame(width: 520, height: 420, alignment: .topLeading)
    }
}

struct SetUpHearingPicture: View {
    let time: Double
    let isDone: Bool
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        let loop = isDone ? 3 : SetUpLoop.at(time, every: 4, isStill: isStill, showing: 1.1)
        let reach = SetUpMotion.between(loop, 0.4, 1.3)
        let on = SetUpMotion.between(loop, 1.4, 1.65) - (isDone ? 0 : SetUpMotion.between(loop, 3.7, 3.95))
        ZStack(alignment: .topLeading) {
            SetUpAt(x: 84, y: 22) {
                SetUpPane(width: 352, height: 366) {
                    VStack(alignment: .leading, spacing: 0) {
                        SetUpDots()
                        SetUpBone(width: 210).padding(.top, 20)
                        section { SetUpListRow(bone: 104, on: 1).opacity(0.7) }.padding(.top, 12)
                        Text("System Audio Recording Only").setUpSmall(14, .semibold).foregroundStyle(SetUpInk.text).padding(.top, 26)
                        Text("Allow the applications below to access and record your system audio.").setUpSmall(12).foregroundStyle(SetUpInk.paneSoft).fixedSize(horizontal: false, vertical: true).padding(.top, 4)
                        section {
                            SetUpListRow(name: "Bluebox", on: on, glow: isDone ? 0 : 0.5 + 0.5 * SetUpLoop.breath(time))
                            SetUpListRow(bone: 76)
                        }
                        .padding(.top, 12)
                    }
                    .padding(18)
                }
            }
            if !isDone { SetUpHand(isPressed: loop > 1.35 && loop < 1.65).offset(x: 300 + 92 * reach, y: 350 - 98 * reach) }
        }
        .frame(width: 520, height: 420, alignment: .topLeading)
    }

    private func section(@ViewBuilder _ rows: () -> some View) -> some View {
        VStack(spacing: 0) { rows() }.background { RoundedRectangle(cornerRadius: 11, style: .continuous).fill(SetUpInk.paneFill) }
    }
}
