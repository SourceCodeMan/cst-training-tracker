import UIKit
import WebKit

/// The RangeLogix site full screen, with a timer bar along the top. The iPad twin of the Fire app's
/// MainActivity.kt: same bar, same buttons, same page bridge.
final class MainViewController: UIViewController, LinkListener {
    private var web: WKWebView!
    private let statusLabel = UILabel()
    private let stringLabel = UILabel()
    private var connectRef: UIButton!
    private var startRef: UIButton!
    fileprivate var pendingDownload: URL?

    private var link: TimerLink?
    private var session = TimerSession()
    private var status: LinkStatus = .disconnected
    private var detail = ""
    private var lastString = ""
    private let prefs = UserDefaults.standard

    /// The site, or a bundled test page for UI tests (launch argument `-siteURL test`).
    private lazy var siteURL: URL = {
        let fromArgs = prefs.string(forKey: "siteURL")
        if fromArgs == "test", let u = Bundle.main.url(forResource: "test-range", withExtension: "html") { return u }
        if let s = fromArgs, let u = URL(string: s) { return u }
        let s = Bundle.main.object(forInfoDictionaryKey: "RLSiteURL") as? String ?? "https://rangelogix.com"
        return URL(string: s) ?? URL(string: "https://rangelogix.com")!
    }()

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let info = Bundle.main.infoDictionary
        Diag.log("App \(info?["CFBundleShortVersionString"] ?? "?") on \(UIDevice.current.model), iPadOS \(UIDevice.current.systemVersion)")
        if ProcessInfo.processInfo.arguments.contains("-resetTimer") { forgetSaved() }
        view.backgroundColor = UIColor(hex: 0x1F2933)
        buildLayout()
        setUpWeb()
        showStatus(.disconnected, "No timer connected")
        reconnectSaved()
    }

    // MARK: - Layout

    private func barButton(_ title: String, id: String, action: Selector) -> UIButton {
        let b = UIButton(type: .system)
        var c = UIButton.Configuration.filled()
        c.title = title
        c.baseBackgroundColor = UIColor(hex: 0x334155)
        c.baseForegroundColor = .white
        c.cornerStyle = .medium
        c.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14)
        b.configuration = c
        b.accessibilityIdentifier = id
        b.addTarget(self, action: action, for: .touchUpInside)
        return b
    }

    private func buildLayout() {
        statusLabel.font = .boldSystemFont(ofSize: 17)
        statusLabel.textColor = .white
        statusLabel.accessibilityIdentifier = "timerStatus"
        stringLabel.font = .systemFont(ofSize: 15)
        stringLabel.textColor = UIColor(hex: 0xCBD5E1)
        stringLabel.accessibilityIdentifier = "timerString"
        let texts = UIStackView(arrangedSubviews: [statusLabel, stringLabel])
        texts.axis = .vertical
        texts.setContentHuggingPriority(.defaultLow, for: .horizontal)
        texts.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let connect = barButton("Connect timer", id: "connectTimer", action: #selector(onConnect))
        let start = barButton("Start", id: "startTimer", action: #selector(onStart))
        let fill = barButton("Fill time", id: "fillTime", action: #selector(onFill))
        let diag = barButton("Diagnostics", id: "diagnostics", action: #selector(onDiagnostics))
        connectRef = connect; startRef = start
        let bar = UIStackView(arrangedSubviews: [texts, connect, start, fill, diag])
        bar.axis = .horizontal
        bar.spacing = 8
        bar.alignment = .center
        bar.isLayoutMarginsRelativeArrangement = true
        bar.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 10)
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true          // the Shot Tracker's live camera
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "RangeLogixTimer/\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] ?? "0")"
        web = WKWebView(frame: .zero, configuration: config)
        web.translatesAutoresizingMaskIntoConstraints = false
        web.allowsBackForwardNavigationGestures = true
        web.accessibilityIdentifier = "site"
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        view.addSubview(web)

        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            bar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            bar.heightAnchor.constraint(greaterThanOrEqualToConstant: 56),
            web.topAnchor.constraint(equalTo: bar.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
    }

    // MARK: - The website

    private func setUpWeb() {
        web.navigationDelegate = self
        web.uiDelegate = self
        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(reloadPage(_:)), for: .valueChanged)
        web.scrollView.refreshControl = refresh
        load(siteURL)
    }

    private func load(_ url: URL) {
        if url.isFileURL { web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent()) }
        else { web.load(URLRequest(url: url)) }
    }

    @objc private func reloadPage(_ sender: UIRefreshControl) {
        if web.url == nil || web.url?.scheme == "about" { load(siteURL) } else { web.reload() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { sender.endRefreshing() }
    }

    /// Our own site (rangelogix.com, www., any subdomain) stays in the app.
    fileprivate func isOurSite(_ url: URL) -> Bool {
        if url.isFileURL || ["about", "blob", "data"].contains(url.scheme ?? "") { return true }
        guard let host = url.host?.lowercased(), let site = siteURL.host?.lowercased() else { return siteURL.isFileURL }
        let base = site.hasPrefix("www.") ? String(site.dropFirst(4)) : site
        return host == base || host.hasSuffix("." + base)
    }

    fileprivate func showOfflinePage(_ error: Error) {
        let msg = error.localizedDescription.replacingOccurrences(of: "<", with: "&lt;")
        let html = """
        <html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
        <body style="font-family:-apple-system;background:#11251F;color:#F8F4EA;text-align:center;padding:12vh 2em">
        <h1>Can't reach RangeLogix</h1><p>Check the iPad's Wi-Fi, then try again.</p>
        <p style="opacity:.7">\(msg)</p>
        <p><a href="\(siteURL.absoluteString)" style="display:inline-block;padding:.8em 1.6em;background:#FFBC78;color:#11251F;border-radius:10px;text-decoration:none;font-weight:600">Try again</a></p>
        </body></html>
        """
        web.loadHTMLString(html, baseURL: nil)
    }

    // MARK: - Timer bar buttons

    @objc private func onConnect() {
        if let l = link {
            let sheet = UIAlertController(title: l.name, message: nil, preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: "Disconnect", style: .destructive) { [weak self] _ in self?.forget() })
            sheet.addAction(UIAlertAction(title: "Pick a different timer", style: .default) { [weak self] _ in self?.forget(); self?.showPicker() })
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            sheet.popoverPresentationController?.sourceView = connectRef
            sheet.popoverPresentationController?.sourceRect = connectRef.bounds
            present(sheet, animated: true)
            return
        }
        showPicker()
    }

    @objc private func onStart() { link?.send(AmgCommanderDriver.cmd("COM START")) }

    @objc private func onFill() {
        guard let u = session.current() else { toast("No string from the timer yet"); return }
        fill(u, fromButton: true)
    }

    @objc private func onDiagnostics() {
        let d = DiagnosticsViewController()
        d.summary = { [weak self] in
            guard let self else { return "" }
            return "Timer: \(self.link?.name ?? "none")\nStatus: \(self.status) – \(self.detail)\nLast string: \(self.lastString)\nSite: \(self.siteURL.absoluteString)"
        }
        let nav = UINavigationController(rootViewController: d)
        nav.modalPresentationStyle = .pageSheet
        present(nav, animated: true)
    }

    private func showPicker() {
        let picker = TimerPickerViewController(style: .insetGrouped)
        picker.onPick = { [weak self] choice in self?.pick(choice) }
        let nav = UINavigationController(rootViewController: picker)
        nav.modalPresentationStyle = .formSheet
        present(nav, animated: true)
    }

    // MARK: - Timer

    private func reconnectSaved() {
        if prefs.bool(forKey: "timer.demo") { open(makeDemo()); return }
        guard let idString = prefs.string(forKey: "timer.id"), let id = UUID(uuidString: idString),
              let driver = Drivers.byId(prefs.string(forKey: "timer.driver")) else { return }
        let name = prefs.string(forKey: "timer.name") ?? "timer"
        open(makeBle(id: id, name: name, driver: driver))
    }

    private func makeDemo() -> DemoTimerLink {
        let d = DemoTimerLink(listener: self)
        // UI tests fix the demo string with the launch argument -demoString 1.50,2.25,3.10
        if let fixed = prefs.string(forKey: "demoString") {
            let times = fixed.split(separator: ",").compactMap { Double($0) }
            if !times.isEmpty { d.nextString = { times } }
        }
        return d
    }

    private func makeBle(id: UUID, name: String, driver: TimerDriver) -> BleTimerLink {
        let l = BleTimerLink(identifier: id, name: name, driver: driver, listener: self)
        l.onIdentifierChanged = { [weak self] newId in
            guard let self, self.prefs.string(forKey: "timer.id") != nil else { return }
            self.prefs.set(newId.uuidString, forKey: "timer.id")
        }
        return l
    }

    private func pick(_ choice: TimerPickerViewController.Choice) {
        switch choice {
        case .demo:
            forgetSaved()
            prefs.set(true, forKey: "timer.demo")
            open(makeDemo())
        case let .timer(f):
            let name = f.name ?? f.driver?.label ?? f.identifier.uuidString
            if let driver = f.driver {
                forgetSaved()
                prefs.set(f.identifier.uuidString, forKey: "timer.id")
                prefs.set(name, forKey: "timer.name")
                prefs.set(driver.id, forKey: "timer.driver")
                open(makeBle(id: f.identifier, name: name, driver: driver))
                return
            }
            let a = UIAlertController(title: "Not a timer we know yet",
                                      message: "RangeLogix can connect and record everything \(name) sends, so support for it can be added. Times won't fill in yet. Record it?",
                                      preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            a.addAction(UIAlertAction(title: "Record", style: .default) { [weak self] _ in
                guard let self else { return }
                self.open(BleTimerLink(identifier: f.identifier, name: name, driver: RecordAnyDriver.shared, listener: self))
            })
            present(a, animated: true)
        }
    }

    private func open(_ l: TimerLink) {
        link?.close()
        session = TimerSession()
        link = l
        l.connect()
    }

    private func forget() {
        link?.close(); link = nil
        forgetSaved()
        showStatus(.disconnected, "No timer connected")
    }

    private func forgetSaved() {
        ["timer.id", "timer.name", "timer.driver", "timer.demo"].forEach { prefs.removeObject(forKey: $0) }
    }

    func linkStatus(_ s: LinkStatus, _ d: String) { showStatus(s, d) }

    func linkEvent(_ event: TimerEvent) {
        guard let u = session.onEvent(event) else { return }
        // A screen read right after connecting is the timer's old string: show it, but don't type it in.
        var screenRead = false
        if case let .shot(_, _, _, _, _, _, pushed) = event, !pushed { screenRead = true }
        fill(u, fromButton: false, toPage: !screenRead)
    }

    private func showStatus(_ s: LinkStatus, _ d: String) {
        status = s; detail = d
        statusLabel.text = d
        switch s {
        case .connected: statusLabel.textColor = UIColor(hex: 0x22C55E)
        case .connecting, .reconnecting: statusLabel.textColor = UIColor(hex: 0xF59E0B)
        case .failed: statusLabel.textColor = UIColor(hex: 0xEF4444)
        case .disconnected: statusLabel.textColor = UIColor(hex: 0x94A3B8)
        }
        if s == .failed { link = nil }
        connectRef.configuration?.title = link == nil ? "Connect timer" : "Timer…"
        startRef.isHidden = s != .connected
    }

    /// Put the string's time into Range Entry.
    private func fill(_ u: StringUpdate, fromButton: Bool, toPage: Bool = true) {
        let n = u.shots.count
        lastString = "String \(u.stringNo): \(PageBridge.fmt(u.time)) s, \(n) shot\(n == 1 ? "" : "s") (\(u.running ? "shooting…" : "done"))"
        stringLabel.text = lastString
        guard toPage else { return }
        web.evaluateJavaScript(PageBridge.script(u, timerName: link?.name ?? "timer")) { [weak self] result, error in
            let r = (result as? String) ?? error.map { "error: \($0.localizedDescription)" } ?? "?"
            Diag.log("fill \(PageBridge.fmt(u.time)) -> \(r)")
            if r == "no-field" && (fromButton || !u.running) {
                self?.toast("Open Range Entry and pick a shooter, then tap Fill time")
            }
        }
    }

    private var toastView: UILabel?
    private func toast(_ text: String) {
        toastView?.removeFromSuperview()
        let l = PaddedLabel()
        l.text = text
        l.textColor = .white
        l.backgroundColor = UIColor(white: 0.1, alpha: 0.9)
        l.layer.cornerRadius = 12
        l.clipsToBounds = true
        l.numberOfLines = 0
        l.textAlignment = .center
        l.accessibilityIdentifier = "toast"
        l.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(l)
        NSLayoutConstraint.activate([
            l.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            l.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -40),
            l.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.8),
        ])
        toastView = l
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { [weak l] in
            UIView.animate(withDuration: 0.3, animations: { l?.alpha = 0 }) { _ in l?.removeFromSuperview() }
        }
    }
}

// MARK: - Web view delegates

extension MainViewController: WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { decisionHandler(.download); return }
        let url = action.request.url
        let mainFrame = action.targetFrame?.isMainFrame ?? true
        if let url, mainFrame, !isOurSite(url) {
            // Anything off the site (Stripe, mail and phone links...) opens in Safari or its own app.
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        if !response.canShowMIMEType || disposition.lowercased().hasPrefix("attachment") {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent(suggestedFilename.isEmpty ? "download" : suggestedFilename)
        try? FileManager.default.removeItem(at: dest)
        pendingDownload = dest
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = pendingDownload else { return }
        pendingDownload = nil
        // "Save to Files", AirDrop, Mail...
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = view
        vc.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        vc.popoverPresentationController?.permittedArrowDirections = []
        present(vc, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        toast("Download failed: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && e.code == 102 { return } // frame load interrupted (became a download)
        Diag.log("page failed to load: \(e.domain) \(e.code) \(e.localizedDescription)")
        showOfflinePage(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Diag.log("web content process ended; reloading")
        webView.reload()
    }

    // target=_blank links and window.open
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if isOurSite(url) { webView.load(action.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    // alert(), confirm() and prompt(): WKWebView shows nothing unless the app does.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presentOrElse(a) { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presentOrElse(a) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in completionHandler(a?.textFields?.first?.text ?? "") })
        presentOrElse(a) { completionHandler(nil) }
    }

    /// The Shot Tracker's live camera: allow it for our own site only.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let url = URL(string: "\(origin.protocol)://\(origin.host)")
        decisionHandler(url.map(isOurSite) == true ? .grant : .deny)
    }

    private func presentOrElse(_ vc: UIViewController, otherwise: () -> Void) {
        if presentedViewController == nil { present(vc, animated: true) } else { otherwise() }
    }
}

final class PaddedLabel: UILabel {
    override func drawText(in rect: CGRect) { super.drawText(in: rect.insetBy(dx: 16, dy: 10)) }
    override var intrinsicContentSize: CGSize {
        let s = super.intrinsicContentSize
        return CGSize(width: s.width + 32, height: s.height + 20)
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
    }
}
