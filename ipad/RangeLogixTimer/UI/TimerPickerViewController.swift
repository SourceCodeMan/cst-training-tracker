import UIKit

/// "Pick your timer": timers we know first, strongest signal on top, then (on request) every other
/// Bluetooth device, and always the demo timer at the bottom.
final class TimerPickerViewController: UITableViewController {
    enum Choice { case timer(BleScanner.Found), demo }

    var onPick: ((Choice) -> Void)?

    private let scanner = BleScanner()
    private var timers: [BleScanner.Found] = []
    private var others: [BleScanner.Found] = []
    private var all: [BleScanner.Found] = []
    private var showAll = false
    private var problem: String?

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Pick your timer"
        tableView.accessibilityIdentifier = "timerPicker"
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Show all devices", style: .plain, target: self, action: #selector(toggleAll))
        scanner.onUpdate = { [weak self] list in self?.all = list; self?.refresh() }
        scanner.onProblem = { [weak self] p in self?.problem = p; self?.refresh() }
        scanner.start()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        scanner.stop()
    }

    @objc private func cancel() { dismiss(animated: true) }

    @objc private func toggleAll() {
        showAll.toggle()
        navigationItem.rightBarButtonItem?.title = showAll ? "Timers only" : "Show all devices"
        refresh()
    }

    private func refresh() {
        // One row per timer name: a timer can show up under more than one identifier.
        var best: [String: BleScanner.Found] = [:]
        for f in all where f.driver != nil {
            let key = f.name ?? f.identifier.uuidString
            if let b = best[key], b.rssi >= f.rssi { continue }
            best[key] = f
        }
        timers = best.values.sorted { $0.rssi > $1.rssi }
        others = showAll ? all.filter { $0.driver == nil }.sorted { $0.rssi > $1.rssi } : []
        tableView.reloadData()
    }

    // Sections: 0 = timers, 1 = other devices, 2 = demo.
    override func numberOfSections(in tableView: UITableView) -> Int { 3 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection s: Int) -> Int {
        switch s { case 0: return timers.count; case 1: return others.count; default: return 1 }
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection s: Int) -> String? {
        switch s {
        case 0: return "Timers"
        case 1: return showAll ? "Other devices (not a known timer)" : nil
        default: return "Practice"
        }
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection s: Int) -> String? {
        guard s == 0 else { return nil }
        if let problem { return problem }
        return timers.isEmpty ? "Looking… Turn the timer on and keep it close to the iPad." : nil
    }

    override func tableView(_ tableView: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        switch ip.section {
        case 0:
            let f = timers[ip.row]
            cell.textLabel?.text = f.driver?.label
            cell.detailTextLabel?.text = "\(f.name ?? "No name")  ·  signal \(f.rssi)"
        case 1:
            let f = others[ip.row]
            cell.textLabel?.text = f.name ?? "No name"
            cell.detailTextLabel?.text = "\(f.identifier.uuidString.prefix(8))  ·  signal \(f.rssi)"
        default:
            cell.textLabel?.text = "Demo timer"
            cell.detailTextLabel?.text = "No hardware, for practice and demos"
            cell.accessibilityIdentifier = "demoTimer"
        }
        cell.detailTextLabel?.textColor = .secondaryLabel
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt ip: IndexPath) {
        tableView.deselectRow(at: ip, animated: true)
        let choice: Choice
        switch ip.section {
        case 0: choice = .timer(timers[ip.row])
        case 1: choice = .timer(others[ip.row])
        default: choice = .demo
        }
        scanner.stop()
        dismiss(animated: true) { [onPick] in onPick?(choice) }
    }
}
