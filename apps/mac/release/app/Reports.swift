// spec/mac/updates.md, "Story: Say what went wrong, only when I want to / A report leaves this Mac only when the person sends it"
// Goes into Sources/Bluebox. Not compiled yet. After the first look at the line: await Reports(files: files, logFile: program.logFile).askOnce(in: window, writeTo: support address).
import AppKit
import BlueboxKit

@MainActor
struct Reports {
    let files: ProgramFiles
    let logFile: URL
    var folder = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Logs/DiagnosticReports", directoryHint: .isDirectory)

    private static let asked = "askedAboutStopsUntil"

    /// macOS wrote the file already. One that is older than the last question is never asked about again.
    private func newest(since: Date) -> URL? {
        let keys: Set<URLResourceKey> = [.contentModificationDateKey]
        let all = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))) ?? []
        return all.filter { $0.pathExtension == "ips" && $0.lastPathComponent.hasPrefix("Bluebox-") }
            .compactMap { file in (try? file.resourceValues(forKeys: keys).contentModificationDate).map { (file, $0) } }
            .filter { $0.1 > since }
            .max { $0.1 < $1.1 }?.0
    }

    private func words(of file: URL) async -> String? {
        let child = Process(), answer = Pipe()
        child.executableURL = files.node
        child.arguments = [files.command.deletingLastPathComponent().appending(path: "report.mjs").path, "stop", file.path]
        child.standardOutput = answer
        guard (try? child.run()) != nil else { return nil }
        let data = try? answer.fileHandleForReading.readToEnd()
        child.waitUntilExit()
        return child.terminationStatus == 0 ? data.flatMap { String(data: $0, encoding: .utf8) } : nil
    }

    func askOnce(in window: MainWindow, writeTo address: String?) async {
        let before = UserDefaults.standard.object(forKey: Reports.asked) as? Date ?? .now
        UserDefaults.standard.set(Date.now, forKey: Reports.asked)
        guard let file = newest(since: before), let report = await words(of: file) else { return }
        let alert = NSAlert()
        alert.messageText = "Bluebox stopped by itself last time"
        alert.informativeText = "Do you want to tell us where? This is all of it. No names, numbers or words of a call are in it.\n\n\(report)"
        let mail = address == nil ? nil : NSSharingService(named: .composeEmail)
        alert.addButton(withTitle: mail == nil ? "Copy it" : "Write a mail with it")
        alert.addButton(withTitle: "No")
        guard await window.ask(alert) == .alertFirstButtonReturn else { return }
        if let mail, let address {
            mail.recipients = [address]
            mail.subject = "Bluebox stopped by itself"
            mail.perform(withItems: [report])
        } else {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(report, forType: .string)
        }
    }
}
