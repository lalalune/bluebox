// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import BlueboxKit
import SwiftUI

struct GetReadyView: View {
    let readiness: Readiness
    let goOn: () -> Void

    private var openStep: ReadyStep? { readiness.facts.openStep }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(openStep == nil ? "This Mac is ready" : "Get this Mac ready for calls")
                    .font(.system(size: 30, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                Text(openStep == nil
                    ? "Bluebox can use your iPhone, speak, hear and hang up. Next you connect your account."
                    : "Bluebox calls from your own iPhone. Your Mac needs your OK for a few things first. You do this only once, so take your time. Each step gets its tick by itself.")
                    .font(.system(size: 16))
                    .foregroundStyle(Look.softText)
                    .padding(.bottom, 10)
                ForEach(Array(ReadyStep.allCases.enumerated()), id: \.element) { index, step in
                    StepCard(number: index + 1, step: step, isOpen: step == openStep, readiness: readiness)
                }
                if openStep == nil {
                    Button("Go on", action: goOn).buttonStyle(MainButton()).padding(.top, 10)
                } else {
                    Button("Do this later and look around first", action: goOn)
                        .buttonStyle(.plain)
                        .underline()
                        .font(.system(size: 14))
                        .foregroundStyle(Look.blue)
                        .padding(.top, 10)
                }
            }
            .frame(maxWidth: 640, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.vertical, 36)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Look.text)
        .background(Look.page)
    }
}

private struct StepCard: View {
    let number: Int
    let step: ReadyStep
    let isOpen: Bool
    let readiness: Readiness

    private var isDone: Bool { readiness.facts.isDone(step) }
    private var wasOpened: Bool { readiness.opened.contains(step) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                mark
                Text(title).font(.system(size: 18, weight: .semibold)).foregroundStyle(isOpen || isDone ? Look.text : Look.softText)
                Spacer()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Step \(number), \(title), \(isDone ? "done" : isOpen ? "open" : "comes later")")
            if isOpen { VStack(alignment: .leading, spacing: 14) { content }.font(.system(size: 15)).padding(.leading, 44) }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isOpen ? Look.card : .clear, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Look.line))
    }

    private var mark: some View {
        ZStack {
            Circle().fill(isDone ? Look.green : isOpen ? Look.blue : Look.line)
            if isDone {
                Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Look.onBlue)
            } else {
                Text("\(number)").font(.system(size: 14, weight: .semibold)).foregroundStyle(isOpen ? Look.onBlue : Look.softText)
            }
        }
        .frame(width: 30, height: 30)
    }

    private var title: String {
        switch step {
        case .iPhoneCalls: "Let your iPhone share its calls"
        case .soundTool: "Get the sound tool"
        case .speaking: "Let Bluebox speak in a call"
        case .hearing: "Let Bluebox hear the call"
        case .hangingUp: "Let Bluebox hang up"
        }
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .iPhoneCalls: iPhoneCalls
        case .soundTool: soundTool
        case .speaking: speaking
        case .hearing: hearing
        case .hangingUp: hangingUp
        }
    }

    @ViewBuilder private var iPhoneCalls: some View {
        NumberedLines(lines: [
            "Take your iPhone and open Settings.",
            "Press Apps, then Phone, then Calls on Other Devices. On an older iPhone, Phone is right in Settings.",
            "Switch it on. Below it, switch on “\(readiness.computerName)”. That is this Mac.",
            "On this Mac, open FaceTime. At the top left of the screen press FaceTime, then Settings, and tick “Calls from iPhone”.",
        ])
        Soft("Both need the same Apple account and the same Wi-Fi.")
        Buttons {
            Button("Open FaceTime") { readiness.openFaceTime() }.buttonStyle(MainButton())
            if wasOpened { Button("I did all four") { readiness.saidIPhoneIsReady() }.buttonStyle(SideButton()) }
        }
    }

    @ViewBuilder private var soundTool: some View {
        Text("To speak in a call, this Mac needs one more program. It is called BlackHole, and another maker gives it away.")
        NumberedLines(lines: [
            "Press the button. The page of BlackHole opens in your browser.",
            "The page asks for a gift of money. You decide. If you can't give one, press “I can't afford to donate” there.",
            "Take the one named 2ch. Open what you downloaded and follow its steps.",
        ])
        Buttons { Button("Open the BlackHole page") { readiness.openSoundToolPage() }.buttonStyle(MainButton()) }
        if wasOpened {
            Note("When BlackHole is there, this step gets its tick by itself. If your Mac asks for a restart, that is fine. With the switch below, Bluebox comes back by itself.")
            Toggle("Open Bluebox when this Mac starts", isOn: Binding(get: { readiness.opensWithTheMac }, set: { readiness.setOpensWithTheMac($0) }))
                .toggleStyle(.switch)
                .tint(Look.blue)
        }
    }

    @ViewBuilder private var speaking: some View {
        Text("Press the button, and your Mac asks if Bluebox may use the microphone. Bluebox needs that to speak: it puts its voice into the call where your microphone would be. In a call it does not listen to your real microphone.")
        Buttons {
            Button(readiness.hint == .lookAtTheSetting ? "Open the setting again" : "Ask me now") { readiness.askToSpeak() }.buttonStyle(MainButton())
        }
        if readiness.hint == .answerTheQuestion { Note("Look for a small window on your Mac and press Allow.") }
        if readiness.hint == .lookAtTheSetting { Note("A window with a list opened. Switch on Bluebox there, then come back.") }
    }

    @ViewBuilder private var hearing: some View {
        Text("Press the button, and your Mac asks if Bluebox may record the sound of this Mac. Bluebox uses that only in a call, to hear the other person.")
        Soft("To see if it works, Bluebox plays something so soft that you can't hear it, and listens for it.")
        Buttons {
            if readiness.hint == .nothingHeard {
                Button("Open the setting") { readiness.openHearingSetting() }.buttonStyle(MainButton())
            }
            if wasOpened {
                Button("Try again") { readiness.tryToHear(again: true) }.buttonStyle(SideButton())
            } else {
                Button("Ask me now") { readiness.tryToHear(again: false) }.buttonStyle(MainButton())
            }
        }
        if readiness.hint == .answerTheQuestion { Note("Look for a small window on your Mac and press Allow. If nothing changes here after that, press “Try again”.") }
        if readiness.hint == .nothingHeard { Note("Bluebox heard nothing. Press “Open the setting”, look for “System Audio Recording Only”, switch on Bluebox there, then press “Try again”.") }
        if readiness.hint == .lookAtTheSetting { Note("In the list “System Audio Recording Only”, switch on Bluebox. Then press “Try again”.") }
        if readiness.isListening { Soft("Listening…") }
    }

    @ViewBuilder private var hangingUp: some View {
        Text("When a call is over, Bluebox must end it for you. Without that it calls nobody.")
        Text("Your Mac says that “BlueboxHelper” wants to control this computer. BlueboxHelper is a part of Bluebox, so that is fine. In the list called Accessibility, switch it on. Your Mac may ask for the password you unlock it with.")
        Buttons {
            Button("Open the setting") { readiness.openHangingUpSetting(helperIsMissing: false) }.buttonStyle(MainButton())
            if wasOpened { Button("It is not in the list") { readiness.openHangingUpSetting(helperIsMissing: true) }.buttonStyle(SideButton()) }
        }
        if readiness.hint == .lookAtTheSetting { Note("Switch on “BlueboxHelper”, then come back. The tick comes by itself.") }
        if readiness.hint == .lookAtTheHelper { Note("A window with BlueboxHelper in it opened. Pull it with the mouse into the list called Accessibility, and switch it on there.") }
        if readiness.hint == .didNotOpen { Note("That did not work. Open System Settings yourself: Privacy & Security, then Accessibility.") }
    }
}

private struct NumberedLines: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("\(index + 1).").monospacedDigit().foregroundStyle(Look.softText)
                    Text(line).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

private struct Buttons<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 10) { content }
    }
}

private struct Note: View {
    let words: String

    init(_ words: String) { self.words = words }

    var body: some View {
        Text(words)
            .fixedSize(horizontal: false, vertical: true)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Look.page, in: RoundedRectangle(cornerRadius: 10))
    }
}

private struct Soft: View {
    let words: String

    init(_ words: String) { self.words = words }

    var body: some View {
        Text(words).foregroundStyle(Look.softText).fixedSize(horizontal: false, vertical: true)
    }
}

struct WaitingView: View {
    var body: some View {
        VStack(spacing: 16) {
            ProgressView()
            Text("Bluebox is starting").font(.system(size: 18, weight: .medium)).foregroundStyle(Look.text)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Look.page)
    }
}

struct TroubleView: View {
    let tryAgain: () -> Void
    let showWhatHappened: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Bluebox can't start").font(.system(size: 30, weight: .semibold)).accessibilityAddTraits(.isHeader)
            Text("It stopped several times in a row. No new call can begin now. If your iPhone shows a call, end it there.")
                .font(.system(size: 16)).fixedSize(horizontal: false, vertical: true)
            Buttons {
                Button("Try again", action: tryAgain).buttonStyle(MainButton())
                Button("Show what happened", action: showWhatHappened).buttonStyle(SideButton())
            }
        }
        .foregroundStyle(Look.text)
        .padding(28)
        .frame(maxWidth: 560, alignment: .leading)
        .background(Look.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Look.line))
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Look.page)
    }
}
