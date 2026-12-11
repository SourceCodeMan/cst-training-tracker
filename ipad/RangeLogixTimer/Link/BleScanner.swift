import CoreBluetooth
import Foundation

/// Finds Bluetooth devices for the timer picker. Its own CBCentralManager, so the picker can come
/// and go without touching the live timer connection.
final class BleScanner: NSObject, CBCentralManagerDelegate {
    struct Found {
        let identifier: UUID
        var name: String?
        var rssi: Int
        var driver: TimerDriver?
    }

    var onUpdate: (([Found]) -> Void)?
    /// A message for the person when Bluetooth can't scan (off, no permission), or nil when it's fine.
    var onProblem: ((String?) -> Void)?

    private var central: CBCentralManager?
    private var found: [UUID: Found] = [:]
    private var wanted = false

    func start() {
        wanted = true
        if let c = central { centralManagerDidUpdateState(c) } else {
            central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: true])
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.stop() }
    }

    func stop() {
        guard wanted else { return }
        wanted = false
        if central?.state == .poweredOn { central?.stopScan() }
        Diag.log("scan stopped")
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        switch c.state {
        case .poweredOn:
            onProblem?(nil)
            if wanted {
                c.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
                Diag.log("scan started")
            }
        case .poweredOff: onProblem?("Bluetooth is off. Turn it on in Control Center.")
        case .unauthorized: onProblem?("RangeLogix needs Bluetooth to find your timer. Allow it in Settings › RangeLogix Timer.")
        case .unsupported: onProblem?("This iPad has no Bluetooth LE. Use the CSV import instead.")
        default: break
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        guard wanted else { return }
        let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? p.name
        var f = found[p.identifier] ?? Found(identifier: p.identifier, name: name, rssi: rssi.intValue, driver: Drivers.forName(name))
        if rssi.intValue != 127 { f.rssi = rssi.intValue }
        if let name { f.name = name; if f.driver == nil { f.driver = Drivers.forName(name) } }
        found[p.identifier] = f
        onUpdate?(Array(found.values))
    }
}
