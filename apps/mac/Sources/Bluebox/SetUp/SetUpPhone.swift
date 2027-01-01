// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct SetUpPhonePicture: View {
    let isAgain: Bool
    let macName: String
    let time: Double
    let isDone: Bool
    @Environment(\.setUpIsStill) private var isStill

    static let pages = 5
    static let each = 1.6
    static let rest = 2.0

    static func path(_ macName: String) -> [String] { ["Settings", "Apps", "Phone", "Calls on Other Devices", macName] }

    private struct Now {
        let page: Int
        let time: Double
    }

    private var now: Now {
        if isDone || isStill { return Now(page: 4, time: Self.each + Self.rest) }
        let first = isAgain ? 3 : 0
        let length = Double(Self.pages - first) * Self.each + Self.rest
        let loop = max(0, time).truncatingRemainder(dividingBy: length)
        let page = min(Self.pages - 1, first + Int(loop / Self.each))
        return Now(page: page, time: loop - Double(page - first) * Self.each)
    }

    var body: some View {
        let now = now
        HStack(spacing: 40) {
            phone(now)
            VStack(alignment: .leading, spacing: 20) {
                ForEach(Array(Self.path(macName).enumerated()), id: \.offset) { at, words in
                    let isHere = isStill || at == now.page
                    HStack(spacing: 13) {
                        ZStack {
                            Circle().fill(SetUpInk.blue).frame(width: 9, height: 9).opacity(at == now.page && !isDone ? 1 : 0)
                            SetUpTick(share: 1).stroke(SetUpInk.blue, style: StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round)).frame(width: 12, height: 12).opacity(at < now.page || isDone ? 1 : 0)
                            Circle().strokeBorder(SetUpInk.faint, lineWidth: 1.5).frame(width: 9, height: 9).opacity(at > now.page ? 1 : 0)
                        }
                        .frame(width: 14)
                        Text(words)
                            .setUpSmall(16.5, isHere ? .semibold : .regular)
                            .foregroundStyle(isHere ? SetUpInk.text : at < now.page ? SetUpInk.soft : SetUpInk.faint)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .frame(width: 214, alignment: .leading)
        }
        .frame(width: 520, height: 420)
    }

    private func phone(_ now: Now) -> some View {
        let form = RoundedRectangle(cornerRadius: 42, style: .continuous)
        let screen = RoundedRectangle(cornerRadius: 35, style: .continuous)
        let push = now.page == 0 || now.page == 4 ? 1 : SetUpSpring.smooth.value(after: now.time)
        return ZStack(alignment: .topLeading) {
            if push < 0.995 { page(now.page - 1, 9).offset(x: -70 * push).overlay { Color.black.opacity(0.12 * push) } }
            page(now.page, now.time).offset(x: 206 * (1 - push))
            Capsule().fill(.black).frame(width: 60, height: 17).offset(x: 73, y: 10)
            finger(now)
        }
        .frame(width: 206, height: 410, alignment: .topLeading)
        .clipShape(screen)
        .padding(7)
        .background { form.fill(SetUpInk(Color(white: 0.1), Color(white: 0.02))).setUpShadow() }
        .overlay { form.strokeBorder(SetUpInk(.black.opacity(0.3), .white.opacity(0.28)), lineWidth: 1.5) }
        .frame(height: 424)
        .scaleEffect(0.985)
    }

    private static let touched: [(x: Double, y: Double)] = [(158, 296), (158, 175), (190, 142), (176, 116), (176, 170)]

    @ViewBuilder private func finger(_ now: Now) -> some View {
        if now.time < Self.each || now.page < 4, !isDone, !isStill {
            let place = Self.touched[now.page]
            let come = SetUpMotion.between(now.time, 0.35, 0.95)
            let press = SetUpMotion.between(now.time, 1.0, 1.14) - SetUpMotion.between(now.time, 1.2, 1.4)
            SetUpFinger(press: press).position(x: place.x + 26 * (1 - come), y: place.y + 74 * (1 - come)).opacity(come - SetUpMotion.between(now.time, 1.4, 1.6))
        }
    }

    @ViewBuilder private func page(_ page: Int, _ time: Double) -> some View {
        let pressed = time > 1.0 && time < Self.each + 0.1
        VStack(alignment: .leading, spacing: 0) {
            switch page {
            case 0:
                title("Settings", hasBack: false)
                card { row(bone: 40); row(bone: 58); row(bone: 48) }
                card { row(bone: 44); row(bone: 62) }.padding(.top, 11)
                card { row("Apps", icon: "square.grid.2x2.fill", isLit: pressed) }.padding(.top, 11)
                card { row(bone: 52); row(bone: 36) }.padding(.top, 11)
            case 1:
                title("Apps")
                card { row(bone: 50); row(bone: 34); row("Phone", icon: "phone.fill", isLit: pressed); row(bone: 44); row(bone: 56); row(bone: 38) }
            case 2:
                title("Phone")
                card { row(bone: 62, hasIcon: false); row("Calls on Other Devices", isLit: pressed); row(bone: 84, hasIcon: false) }
                card { row(bone: 54, hasIcon: false); row(bone: 90, hasIcon: false) }.padding(.top, 11)
            default:
                let allowed = page == 4 ? 1 : SetUpMotion.between(time, 1.12, 1.34)
                let on = page == 4 ? SetUpMotion.between(time, 1.12, 1.34) : 0
                title("Other Devices")
                card { toggle("Allow Calls on\nOther Devices", allowed, high: 46) }
                card {
                    toggle(macName, on, high: 40)
                    toggle(nil, 1, high: 40)
                }
                .padding(.top, 11)
                .opacity(allowed)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 11)
        .frame(width: 206, height: 410, alignment: .topLeading)
        .background { Rectangle().fill(SetUpInk(Color(red: 0.95, green: 0.95, blue: 0.97), Color(white: 0.055))) }
    }

    private func title(_ words: String, hasBack: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Image(systemName: "chevron.left").font(.system(size: 11, weight: .semibold)).foregroundStyle(SetUpInk.blue).opacity(hasBack ? 1 : 0)
            Text(words).setUpSmall(20, .bold).foregroundStyle(SetUpInk.text).lineLimit(1)
        }
        .padding(.leading, 3)
        .padding(.top, 38)
        .frame(height: 92, alignment: .topLeading)
    }

    private func card(@ViewBuilder _ rows: () -> some View) -> some View {
        VStack(spacing: 0) { rows() }
            .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
            .background { RoundedRectangle(cornerRadius: 13, style: .continuous).fill(SetUpInk(.white, Color(white: 0.135))) }
    }

    private func row(_ name: String? = nil, bone: Double = 0, icon: String? = nil, hasIcon: Bool = true, isLit: Bool = false) -> some View {
        HStack(spacing: 8) {
            if let icon {
                Image(systemName: icon).font(.system(size: 9.5, weight: .semibold)).foregroundStyle(SetUpInk.onBlue).frame(width: 19, height: 19).background { RoundedRectangle(cornerRadius: 5.5, style: .continuous).fill(SetUpInk.blue) }
            } else if name == nil, hasIcon {
                RoundedRectangle(cornerRadius: 5.5, style: .continuous).fill(SetUpInk.bone).frame(width: 19, height: 19)
            }
            if let name { Text(name).setUpSmall(12.5, .medium).foregroundStyle(SetUpInk.text).lineLimit(1).fixedSize() } else { SetUpBone(width: bone, height: 7) }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(SetUpInk.bone)
        }
        .padding(.horizontal, 10)
        .frame(height: 33)
        .background { Rectangle().fill(SetUpInk.blue).opacity(isLit ? 0.22 : 0) }
    }

    private func toggle(_ name: String?, _ on: Double, high: Double) -> some View {
        HStack(spacing: 6) {
            if let name { Text(name).setUpSmall(12, .medium).foregroundStyle(SetUpInk.text).lineLimit(2).minimumScaleFactor(0.8) } else { SetUpBone(width: 70, height: 7) }
            Spacer(minLength: 0)
            SetUpSwitch(on: on, high: 18).opacity(name == nil ? 0.4 : 1)
        }
        .padding(.horizontal, 10)
        .frame(height: high)
    }
}

struct SetUpAccountsPicture: View {
    let time: Double
    let isDone: Bool
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        let loop = SetUpLoop.at(time, every: 5, isStill: isStill, showing: 1)
        let same = isDone ? 1 : SetUpMotion.between(loop, 1.8, 2.3) - SetUpMotion.between(loop, 4.6, 5)
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 26, style: .continuous).fill(SetUpInk.pane).setUpShadow(0.8).overlay { RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(SetUpInk.paneRim, lineWidth: 1.5) }
                .overlay { face("A", isBlue: true) }.frame(width: 124, height: 240).offset(x: 24, y: 90)
            VStack(spacing: 0) {
                RoundedRectangle(cornerRadius: 14, style: .continuous).fill(SetUpInk.pane).setUpShadow(0.8).overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(SetUpInk.paneRim, lineWidth: 1.5) }
                    .overlay {
                        ZStack {
                            face("S", isBlue: false).opacity(1 - same)
                            face("A", isBlue: true).opacity(same)
                        }
                    }
                    .frame(width: 236, height: 158)
                Capsule().fill(SetUpInk.strongFill).frame(width: 272, height: 9)
            }
            .offset(x: 238, y: 163)
            SetUpSag(from: CGPoint(x: 149, y: 232), to: CGPoint(x: 255, y: 232), deep: 44, on: same)
        }
        .frame(width: 520, height: 420, alignment: .topLeading)
    }

    private func face(_ letter: String, isBlue: Bool) -> some View {
        Text(letter)
            .setUpSmall(24, .semibold)
            .foregroundStyle(isBlue ? AnyShapeStyle(SetUpInk.onBlue) : AnyShapeStyle(SetUpInk.text))
            .frame(width: 58, height: 58)
            .background { Circle().fill(isBlue ? SetUpInk.blue : SetUpInk.strongFill) }
    }
}

struct SetUpMacSwitchPicture: View {
    let appName: String
    let time: Double
    let isDone: Bool
    @Environment(\.setUpIsStill) private var isStill

    var body: some View {
        let loop = isDone ? 4 : SetUpLoop.at(time, every: 5.6, isStill: isStill, showing: 4)
        let menu = SetUpMotion.between(loop, 0.7, 0.95)
        let pick = SetUpMotion.between(loop, 1.1, 1.6)
        let page = SetUpMotion.between(loop, 2.0, 2.35)
        let go = SetUpMotion.between(loop, 2.5, 3.1)
        let tick = SetUpMotion.between(loop, 3.2, 3.5)
        ZStack(alignment: .topLeading) {
            SetUpAt(x: 20, y: 30) {
                SetUpPane(width: 480, height: 36, radius: 18) {
                    HStack(spacing: 18) {
                        Image(systemName: "apple.logo").font(.system(size: 14)).foregroundStyle(SetUpInk.text)
                        Text(appName).setUpSmall(14, .bold).foregroundStyle(SetUpInk.text).padding(.horizontal, 9).frame(height: 24).background { Capsule().fill(SetUpInk.paneFill).opacity(menu) }.padding(.horizontal, -9)
                        SetUpBone(width: 30)
                        SetUpBone(width: 34)
                        SetUpBone(width: 28)
                    }
                    .padding(.horizontal, 16)
                    .frame(height: 36)
                }
            }
            SetUpAt(x: 44, y: 76) {
                SetUpPane(width: 190, radius: 12) {
                    VStack(alignment: .leading, spacing: 0) {
                        entry("About \(appName)", 0)
                        entry("Settings\u{2026}", pick)
                        entry("Hide \(appName)", 0)
                    }
                    .padding(7)
                }
            }
            .opacity(menu)
            SetUpAt(x: 190, y: 220) {
                SetUpPane(width: 310, height: 160) {
                    VStack(alignment: .leading, spacing: 0) {
                        SetUpDots()
                        SetUpBone(width: 180).padding(.top, 24)
                        HStack(spacing: 11) {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(tick > 0.4 ? AnyShapeStyle(SetUpInk.blue) : AnyShapeStyle(SetUpInk.strongFill))
                                .overlay { SetUpTick(share: tick).stroke(SetUpInk.onBlue, style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round)).padding(5) }
                                .frame(width: 22, height: 22)
                            Text("Calls from iPhone").setUpSmall(15, .semibold).foregroundStyle(SetUpInk.text)
                        }
                        .padding(.top, 20)
                        SetUpBone(width: 130).padding(.top, 20)
                    }
                    .padding(18)
                }
            }
            .opacity(page)
            if !isDone { SetUpHand(isPressed: (loop > 0.6 && loop < 0.85) || (loop > 1.7 && loop < 1.95) || (loop > 3.15 && loop < 3.4)).offset(x: 84 + 54 * pick + 92 * go, y: 56 + 76 * pick + 176 * go).opacity(isStill ? 0 : 1) }
        }
        .frame(width: 520, height: 420, alignment: .topLeading)
    }

    private func entry(_ words: String, _ on: Double) -> some View {
        Text(words)
            .setUpSmall(14)
            .foregroundStyle(on > 0.9 ? AnyShapeStyle(SetUpInk.onBlue) : AnyShapeStyle(SetUpInk.text))
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
            .background { RoundedRectangle(cornerRadius: 7, style: .continuous).fill(SetUpInk.blue).opacity(on > 0.9 ? 1 : 0) }
    }
}
