// spec/mac/index.md, "Story: Use Bluebox like any other app / The window shows only pages of this Mac, and no link can dial"
import AppKit
import BlueboxKit
import WebKit

@MainActor
final class PageView: NSObject, WKNavigationDelegate, WKUIDelegate {
    let view: WKWebView
    private var home: Home?

    override init() {
        let settings = WKWebViewConfiguration()
        settings.applicationNameForUserAgent = "BlueboxMac"
        settings.mediaTypesRequiringUserActionForPlayback = []
        view = WKWebView(frame: .zero, configuration: settings)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
    }

    func show(_ next: Home) {
        guard next != home else { return }
        home = next
        reload()
    }

    func reload() {
        if let home { view.load(URLRequest(url: home.firstPage)) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, let home else { return .cancel }
        switch way(to: url, from: home.address) {
        case .inTheWindow: return .allow
        case .inTheBrowser: NSWorkspace.shared.open(url)
        case .nowhere: break
        }
        return .cancel
    }

    func webView(_ webView: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url, let home else { return nil }
        switch way(to: url, from: home.address) {
        case .inTheWindow: webView.load(action.request)
        case .inTheBrowser: NSWorkspace.shared.open(url)
        case .nowhere: break
        }
        return nil
    }

    func webView(_: WKWebView, decideMediaCapturePermissionsFor _: WKSecurityOrigin, initiatedBy _: WKFrameInfo, type _: WKMediaCaptureType) async -> WKPermissionDecision {
        .deny
    }

    func webViewWebContentProcessDidTerminate(_: WKWebView) {
        reload()
    }
}
