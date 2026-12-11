import WebKit
import XCTest
@testable import RangeLogixTimer

/// Runs the page script in a real WKWebView against a copy of Range Entry's raw-time box.
final class PageBridgeWebTests: XCTestCase {
    private var web: WKWebView!
    private let nav = NavWaiter()

    private final class NavWaiter: NSObject, WKNavigationDelegate {
        var done: XCTestExpectation?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { done?.fulfill() }
    }

    @MainActor
    private func load(_ html: String) {
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 400))
        web.navigationDelegate = nav
        nav.done = expectation(description: "loaded")
        web.loadHTMLString(html, baseURL: URL(string: "https://rangelogix.com/"))
        wait(for: [nav.done!], timeout: 20)
    }

    @MainActor
    private func js(_ script: String) -> Any? {
        let e = expectation(description: "js")
        var out: Any?
        web.evaluateJavaScript(script) { r, err in out = r ?? err.map { "error \($0)" }; e.fulfill() }
        wait(for: [e], timeout: 10)
        return out
    }

    private let rangeEntry = """
    <input id="raw-time"><span id="final"></span><span id="n"></span>
    <script>
      document.getElementById('raw-time').addEventListener('input', e => document.getElementById('final').textContent = 'final ' + e.target.value);
      window.addEventListener('rangelogix-timer', e => document.getElementById('n').textContent = e.detail.shots.length + '/' + e.detail.timer);
    </script>
    """

    @MainActor
    func testFillsTheBoxAndFiresInput() {
        load(rangeEntry)
        let r = js(PageBridge.script(StringUpdate(shots: [1.2, 1.9, 2.456], running: false, stringNo: 1), timerName: "AMG \"Lab\" COMM\n1D8D"))
        XCTAssertEqual(r as? String, "filled")
        XCTAssertEqual(js("document.getElementById('raw-time').value") as? String, "2.46")
        XCTAssertEqual(js("document.getElementById('final').textContent") as? String, "final 2.46")
        XCTAssertEqual(js("document.getElementById('n').textContent") as? String, "3/AMG \"Lab\" COMM\n1D8D")
    }

    @MainActor
    func testNoFieldOffRangeEntry() {
        load("<p>Dashboard</p>")
        XCTAssertEqual(js(PageBridge.script(StringUpdate(shots: [1.2], running: false, stringNo: 1), timerName: "t")) as? String, "no-field")
    }
}
