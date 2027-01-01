import AppKit
import BlueboxKit
import SwiftUI
import WebKit

@MainActor
final class MainWindow: NSObject, NSWindowDelegate {
    enum Showing: Equatable {
        case waiting
        case trouble
        case gettingReady
        case page(Home)
    }

    let pages = PageView()
    var onClose: () -> Void = {}
    private let window: NSWindow
    private(set) var showing: Showing?

    override init() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1080, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        super.init()
        window.title = "Bluebox"
        window.minSize = NSSize(width: 420, height: 520)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("Bluebox")
    }

    func open() {
        NSApp.setActivationPolicy(.regular)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func openBehindOthers() {
        window.orderBack(nil)
    }

    func ask(_ question: NSAlert) async -> NSApplication.ModalResponse {
        if let before = window.attachedSheet { window.endSheet(before, returnCode: .cancel) }
        return await question.beginSheetModal(for: window)
    }

    func windowWillClose(_: Notification) {
        NSApp.setActivationPolicy(.accessory)
        onClose()
    }

    func show(_ next: Showing, _ view: () -> some View) {
        guard next != showing else { return }
        showing = next
        if case let .page(home) = next {
            pages.show(home)
            window.contentView = pages.view
        } else {
            window.contentView = NSHostingView(rootView: view())
        }
    }

    func picture() async -> Data? {
        if case .page = showing {
            guard let image = try? await pages.view.takeSnapshot(configuration: nil), let data = image.tiffRepresentation else { return nil }
            return NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
        }
        guard let view = window.contentView, let place = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return nil }
        view.cacheDisplay(in: view.bounds, to: place)
        return place.representation(using: .png, properties: [:])
    }
}
