import CoreBluetooth
import UIKit

/// iPad checks and the Bluetooth log, with Share log for sending it by email or Messages.
final class DiagnosticsViewController: UIViewController {
    /// Filled in by the main screen.
    var summary: () -> String = { "" }

    private let text = UITextView()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Diagnostics"
        view.backgroundColor = .systemBackground
        text.isEditable = false
        text.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        text.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(text)
        NSLayoutConstraint.activate([
            text.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            text.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            text.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            text.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),
        ])
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(done))
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(title: "Share log", style: .done, target: self, action: #selector(share)),
            UIBarButtonItem(title: "Clear", style: .plain, target: self, action: #selector(clear)),
        ]
        Diag.onChange = { [weak self] in self?.reload() }
        reload()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        Diag.onChange = nil
    }

    private func fullText() -> String {
        let info = Bundle.main.infoDictionary
        let version = "\(info?["CFBundleShortVersionString"] ?? "?") (\(info?["CFBundleVersion"] ?? "?"))"
        let auth: String
        switch CBManager.authorization {
        case .allowedAlways: auth = "allowed"
        case .denied: auth = "denied (Settings › RangeLogix Timer › Bluetooth)"
        case .restricted: auth = "restricted"
        case .notDetermined: auth = "not asked yet"
        @unknown default: auth = "unknown"
        }
        var sys = utsname(); uname(&sys)
        let model = withUnsafeBytes(of: &sys.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        return """
        RangeLogix Timer \(version)
        \(model), iPadOS \(UIDevice.current.systemVersion)
        Bluetooth permission: \(auth)
        \(summary())

        ---- Bluetooth log ----
        \(Diag.text())
        """
    }

    private func reload() {
        let atEnd = text.contentOffset.y + text.bounds.height >= text.contentSize.height - 40
        text.text = fullText()
        if atEnd { text.scrollRangeToVisible(NSRange(location: (text.text as NSString).length, length: 0)) }
    }

    @objc private func done() { dismiss(animated: true) }

    @objc private func clear() { Diag.clear() }

    @objc private func share() {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("rangelogix-timer-log.txt")
        try? fullText().write(to: url, atomically: true, encoding: .utf8)
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        vc.popoverPresentationController?.barButtonItem = navigationItem.rightBarButtonItems?.first
        present(vc, animated: true)
    }
}
