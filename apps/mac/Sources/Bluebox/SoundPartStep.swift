// spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
import BlueboxKit
import SwiftUI

struct SoundPartStep: View {
    let work: SoundPartWork
    @State private var problem = ""

    private var words: SoundPartWords { SoundPartWords(work.need, work.state) }

    var body: some View {
        Text(words.text).fixedSize(horizontal: false, vertical: true)
        HStack(spacing: 10) {
            if let press = words.press {
                Button(press) { Task { problem = ""; await work.add() } }.buttonStyle(MainButton())
            }
            if words.offersToRemove {
                Button("Remove it") { Task { problem = await work.remove()?.words ?? "" } }.buttonStyle(SideButton())
            }
        }
        .disabled(work.state == .working)
        .task {
            while !Task.isCancelled {
                work.look()
                try? await Task.sleep(for: .seconds(2))
            }
        }
        if !problem.isEmpty { Text(problem).fixedSize(horizontal: false, vertical: true) }
    }
}
