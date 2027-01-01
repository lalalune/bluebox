import AppKit
import BlueboxKit

let app = NSApplication.shared
let bluebox = BlueboxApp(launch: Launch(arguments: CommandLine.arguments, homeDir: FileManager.default.homeDirectoryForCurrentUser))
app.delegate = bluebox
app.run()
