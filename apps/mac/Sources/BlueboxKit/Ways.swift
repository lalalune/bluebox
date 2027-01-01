// spec/mac/index.md, "Story: Use Bluebox like any other app / The window shows only pages of this Mac, and no link can dial"
import Foundation

public enum Way: Equatable, Sendable {
    case inTheWindow
    case inTheBrowser
    case nowhere
}

public func way(to url: URL, from home: URL) -> Way {
    if url.scheme == home.scheme, url.host() == home.host(), url.port == home.port { return .inTheWindow }
    return url.scheme == "https" || url.scheme == "mailto" ? .inTheBrowser : .nowhere
}

/// macOS starts an app from a disk image, or from a hidden copy of a download. Neither place stays.
public func isPlaceToStay(_ app: URL) -> Bool {
    !app.path.hasPrefix("/Volumes/") && !app.path.contains("/AppTranslocation/")
}
