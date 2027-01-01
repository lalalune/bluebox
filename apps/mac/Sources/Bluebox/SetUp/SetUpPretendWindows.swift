// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI
import UniformTypeIdentifiers

struct SetUpPretendWindow: View {
    let window: SetUpPretendMac.Window
    let mac: SetUpPretendMac
    var word = "RIVER"
    var showsFinger = false
    var act: (SetUpPretendMac.Act) -> Void = { _ in }
    @State private var allowed: Set<String> = []
    @State private var isOver = false

    static func size(_ window: SetUpPretendMac.Window) -> CGSize {
        switch window {
        case .browser: CGSize(width: 480, height: 380)
        case .password: CGSize(width: 312, height: 286)
        case .allow: CGSize(width: 312, height: 262)
        case .hearingList, .pressingList: CGSize(width: 640, height: 480)
        case .phoneSettings: CGSize(width: 460, height: 260)
        case .threeApps: CGSize(width: 420, height: 270)
        }
    }

    static func title(_ window: SetUpPretendMac.Window) -> String {
        switch window {
        case .browser: "Pretend browser"
        case .password, .allow, .threeApps: "Pretend question"
        case .hearingList, .pressingList: "Pretend System Settings"
        case .phoneSettings: "Pretend Phone settings"
        }
    }

    var body: some View {
        content
            .padding(22)
            .frame(width: Self.size(window).width, height: Self.size(window).height)
            .background(SetUpInk.pane)
    }

    @ViewBuilder private var content: some View {
        switch window {
        case .browser: browser
        case .password: password
        case .allow: allow
        case .hearingList: settings { hearing }
        case .pressingList: settings { pressing }
        case .phoneSettings: phone
        case .threeApps: threeApps
        }
    }

    @ViewBuilder private var browser: some View {
        if mac.facts.account == .noPlan {
            VStack(spacing: 10) {
                Text("Pick a plan").setUpHeadline(24).foregroundStyle(SetUpInk.text).padding(.bottom, 8)
                ForEach(Array([("Starter", "$9"), ("Creator", "$19"), ("Studio", "$39")].enumerated()), id: \.offset) { _, plan in
                    Button { act(.pickPlan) } label: {
                        HStack {
                            Text(plan.0).setUpSmall(16, .medium)
                            Spacer()
                            Text("\(plan.1) a month").setUpSmall(16, .semibold)
                        }
                        .foregroundStyle(SetUpInk.text)
                        .padding(.horizontal, 18)
                        .frame(height: 56)
                        .background { RoundedRectangle(cornerRadius: 14, style: .continuous).fill(SetUpInk.paneFill) }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .setUpMark(plan.0, .button)
                }
            }
        } else {
            VStack(spacing: 18) {
                Text("Is this your Mac?").setUpSmall(18, .medium).foregroundStyle(SetUpInk.paneSoft)
                Text(word).setUpSmall(48, .bold).kerning(5).foregroundStyle(SetUpInk.text)
                Button("Yes, this is my Mac") { act(.signIn) }.buttonStyle(SetUpMainKey(isBlue: true)).setUpMark("Yes, this is my Mac", .button).padding(.top, 8)
            }
        }
    }

    private func question(_ head: String, _ text: String, @ViewBuilder _ middle: () -> some View, no: String, _ refuse: SetUpPretendMac.Act, yes: String, _ agree: SetUpPretendMac.Act) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 14) {
                SetUpSign(side: 44)
                VStack(alignment: .leading, spacing: 5) {
                    Text(head).setUpSmall(15, .semibold).foregroundStyle(SetUpInk.text)
                    Text(text).setUpSmall(13).foregroundStyle(SetUpInk.paneSoft)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            middle()
            Spacer(minLength: 10)
            HStack(spacing: 10) {
                Spacer(minLength: 0)
                Button(no) { act(refuse) }.buttonStyle(SetUpQuietKey(isStrong: true)).setUpMark(no, .button)
                Button(yes) { act(agree) }.buttonStyle(SetUpMainKey(isBlue: true)).setUpMark(yes, .button)
            }
        }
    }

    private var password: some View {
        question("Bluebox wants to make changes.", "Your real Mac asks for its password here. In this try it is filled in, so type nothing.", {
            HStack(spacing: 6) { ForEach(0..<8, id: \.self) { _ in Circle().fill(SetUpInk.text).frame(width: 7, height: 7) } }
                .padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                .background { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(SetUpInk.paneFill) }.padding(.top, 18)
        }, no: "Cancel", .refusePassword, yes: "OK", .givePassword)
    }

    private var allow: some View {
        question("\u{201C}Bluebox\u{201D} would like access to record your system audio.", SetUpAllowQuestion.why, { EmptyView() }, no: "Don\u{2019}t Allow", .dontAllow, yes: "Allow", .allow)
    }

    private func settings(@ViewBuilder _ page: () -> some View) -> some View {
        HStack(alignment: .top, spacing: 22) {
            VStack(alignment: .leading, spacing: 17) {
                ForEach(Array([72.0, 58, 86, 64, 92, 70, 52, 80].enumerated()), id: \.offset) { at, width in
                    HStack(spacing: 9) {
                        RoundedRectangle(cornerRadius: 5, style: .continuous).fill(at == 4 ? AnyShapeStyle(SetUpInk.blue) : AnyShapeStyle(SetUpInk.bone)).frame(width: 18, height: 18)
                        SetUpBone(width: width, height: 7)
                    }
                }
            }
            .padding(.top, 6)
            .frame(width: 130, alignment: .leading)
            page().frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func toggle(_ name: String?, on: Bool, bone: Double = 90, press: @escaping () -> Void = {}) -> some View {
        Button(action: press) { SetUpListRow(name: name, bone: bone, on: on ? 1 : 0).contentShape(Rectangle()) }.buttonStyle(.plain).disabled(name == nil).setUpMark("switch at \(name ?? "nobody")", .button)
    }

    private var pressing: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(mac.way.listName).setUpSmall(18, .semibold).foregroundStyle(SetUpInk.text)
            Text(SetUpPressingPicture.summary).setUpSmall(13).foregroundStyle(SetUpInk.paneSoft).fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 0) {
                toggle(nil, on: true)
                toggle(nil, on: false, bone: 120)
                toggle(nil, on: true, bone: 70)
                if mac.isListed { toggle("Bluebox", on: mac.facts.mayPress) { act(.flipPressing) } }
                Spacer(minLength: 0)
                HStack {
                    Button { act(.giveFinger) } label: { Image(systemName: "plus").font(.system(size: 13, weight: .semibold)).foregroundStyle(SetUpInk.text).frame(width: 34, height: 30).contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel("Add").setUpMark("Add", .button)
                    Spacer()
                }
                .overlay(alignment: .top) { Rectangle().fill(SetUpInk.hair).frame(height: 1) }
            }
            .frame(height: 262)
            .setUpMark("the names", .picture)
            .background { RoundedRectangle(cornerRadius: 13, style: .continuous).fill(SetUpInk.paneFill) }
            .overlay { RoundedRectangle(cornerRadius: 13, style: .continuous).strokeBorder(SetUpInk.blue, lineWidth: 2.5).opacity(isOver ? 1 : 0).allowsHitTesting(false) }
            .overlay { if showsFinger { finger } }
            .modifier(SetUpDrop(isOver: $isOver) { act(.dropOnTheNames) })
        }
    }

    private var finger: some View {
        SetUpPane(width: 230, height: 168, radius: 20) {
            VStack(spacing: 13) {
                Image(systemName: "touchid").font(.system(size: 34)).foregroundStyle(SetUpInk.blue)
                Text("Your finger or your password").setUpSmall(13, .medium).foregroundStyle(SetUpInk.text)
                Button("Here you go") { act(.giveFinger) }.buttonStyle(SetUpMainKey(isBlue: true)).setUpMark("Here you go", .button)
            }
            .frame(width: 230, height: 168)
        }
    }

    private var hearing: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Screen & System Audio Recording").setUpSmall(18, .semibold).foregroundStyle(SetUpInk.text)
            VStack(spacing: 0) {
                toggle(nil, on: true)
                toggle(nil, on: false, bone: 120)
            }
            .background { RoundedRectangle(cornerRadius: 13, style: .continuous).fill(SetUpInk.paneFill) }
            Text("System Audio Recording Only").setUpSmall(15, .semibold).foregroundStyle(SetUpInk.text).padding(.top, 16)
            VStack(spacing: 0) {
                toggle("Bluebox", on: mac.facts.mayHear == .yes) { act(.flipHearing) }
                toggle(nil, on: false, bone: 76)
            }
            .background { RoundedRectangle(cornerRadius: 13, style: .continuous).fill(SetUpInk.paneFill) }
        }
    }

    private var phone: some View {
        VStack(alignment: .leading, spacing: 22) {
            SetUpBone(width: 210, height: 9)
            Button { act(.tickPhone) } label: {
                HStack(spacing: 12) {
                    RoundedRectangle(cornerRadius: 6, style: .continuous).fill(mac.facts.macSharesCalls == true ? AnyShapeStyle(SetUpInk.blue) : AnyShapeStyle(SetUpInk.strongFill)).frame(width: 22, height: 22)
                    Text("Calls from iPhone").setUpSmall(16, .semibold).foregroundStyle(SetUpInk.text)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .setUpMark("Calls from iPhone", .button)
            SetUpBone(width: 160, height: 9)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var threeApps: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("May Bluebox press buttons here?").setUpSmall(16, .semibold).foregroundStyle(SetUpInk.text).padding(.bottom, 14)
            ForEach(["Notification Center", "Phone", "FaceTime"], id: \.self) { name in
                HStack {
                    Text(name).setUpSmall(15).foregroundStyle(SetUpInk.text)
                    Spacer()
                    Button(allowed.contains(name) ? "At Any Time" : "Ask First") {
                        allowed.insert(name)
                        if allowed.count == 3 { act(.flipPressing) }
                    }
                    .buttonStyle(SetUpQuietKey(isStrong: allowed.contains(name)))
                    .setUpMark(name, .button)
                }
                .frame(height: 56)
                .overlay(alignment: .top) { Rectangle().fill(SetUpInk.hair).frame(height: 1) }
            }
        }
    }
}

private struct SetUpDrop: ViewModifier {
    @Binding var isOver: Bool
    let dropped: () -> Void
    @Environment(\.setUpDrawn) private var isDrawn

    func body(content: Content) -> some View {
        if isDrawn {
            content
        } else {
            content.onDrop(of: [.fileURL], isTargeted: $isOver) { _ in
                dropped()
                return true
            }
        }
    }
}
