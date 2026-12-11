import CoreBluetooth
import Foundation

/// A Bluetooth LE connection to a timer, the iPad side of the Fire app's BleTimerLink.kt.
///
/// Everything runs on the main queue, so packets stay in order and there are no races.
/// iOS differs from Android in ways that make this simpler:
///  - A peripheral is known by an identifier UUID (stable on this iPad), not a MAC address.
///  - `connect` never times out: it waits until the timer is in range and on. So when the timer is
///    switched off or walked away, we just ask to connect again and iOS connects the moment it's back.
///  - CoreBluetooth queues GATT operations itself; we still pace commands so the timer isn't flooded.
final class BleTimerLink: NSObject, TimerLink {
    private(set) var identifier: UUID
    let name: String
    private let driver: TimerDriver
    private weak var listener: LinkListener?
    /// Told when the timer turns up under a new identifier, so the app can remember it.
    var onIdentifierChanged: ((UUID) -> Void)?

    private var central: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var wanted = false
    private var ready = false
    private var everConnected = false
    private var attempt = 0
    private var parser: TimerParser
    private var writeChar: CBCharacteristic?
    private var notifyChars: [CBCharacteristic] = []
    private var looking = false
    private var timers: [DispatchWorkItem] = []

    private var outbox: [[UInt8]] = []
    private var sending = false
    private var writeTimeout: DispatchWorkItem?

    init(identifier: UUID, name: String, driver: TimerDriver, listener: LinkListener) {
        self.identifier = identifier
        self.name = name
        self.driver = driver
        self.listener = listener
        self.parser = driver.newParser()
        super.init()
    }

    func connect() {
        wanted = true
        attempt = 0
        if let c = central { if c.state == .poweredOn { open() } } else {
            // The state callback calls open() once Bluetooth is ready.
            central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: true])
        }
        status(.connecting, "Connecting to \(name)…")
    }

    func close() {
        wanted = false
        cleanup()
        status(.disconnected, "Disconnected")
    }

    func send(_ bytes: [UInt8]) {
        guard ready else { Diag.log("Not connected, didn't send \(String(decoding: bytes, as: UTF8.self))"); return }
        outbox.append(bytes)
        pump()
    }

    // MARK: - Connecting

    private func open() {
        guard wanted, let central else { return }
        cleanup(keepCentral: true)
        parser = driver.newParser()
        guard let p = central.retrievePeripherals(withIdentifiers: [identifier]).first else {
            lookAgain("This iPad hasn't seen \(name) before")
            return
        }
        peripheral = p
        p.delegate = self
        Diag.log("connect \(identifier) (try \(attempt + 1))")
        status(attempt == 0 && !everConnected ? .connecting : .reconnecting,
               attempt == 0 && !everConnected ? "Connecting to \(name)…" : "Waiting for \(name)…")
        central.connect(p, options: nil)
        // iOS keeps trying until the timer turns up. After a while, say what we're waiting for.
        after(12) { [weak self] in
            guard let self, self.wanted, !self.ready else { return }
            self.status(.reconnecting, "Waiting for \(self.name). Turn it on and keep it close.")
        }
    }

    private func cleanup(keepCentral: Bool = true) {
        stopLooking()
        timers.forEach { $0.cancel() }; timers.removeAll()
        writeTimeout?.cancel(); writeTimeout = nil
        outbox.removeAll(); sending = false
        ready = false; writeChar = nil; notifyChars = []
        if let p = peripheral, let central, p.state != .disconnected { central.cancelPeripheralConnection(p) }
        peripheral = nil
        if !keepCentral { central = nil }
    }

    /// Wait 1, 2, 4... up to 10 seconds, then ask again.
    private func retry(_ reason: String) {
        cleanup()
        guard wanted else { return }
        attempt += 1
        let delay = min(10.0, pow(2.0, Double(min(attempt - 1, 5))))
        Diag.log("\(reason). Retrying in \(Int(delay))s")
        status(.reconnecting, "\(reason). Trying again in \(Int(delay))s…")
        after(delay) { [weak self] in self?.open() }
    }

    /// Look for the timer by name. If it turns up under a new identifier (this iPad's Bluetooth was
    /// reset, or the timer was re-paired), switch to it.
    private func lookAgain(_ reason: String) {
        guard wanted, let central, central.state == .poweredOn else { retry(reason); return }
        Diag.log("\(reason). Looking for \(name)…")
        status(.reconnecting, "\(reason). Looking for it…")
        looking = true
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        after(8) { [weak self] in
            guard let self, self.looking else { return }
            self.stopLooking()
            self.retry("\(reason), and it isn't in range")
        }
    }

    private func stopLooking() {
        if looking { looking = false; central?.stopScan() }
    }

    private func after(_ s: Double, _ f: @escaping () -> Void) {
        let w = DispatchWorkItem(block: f)
        timers.append(w)
        DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
    }

    private func status(_ s: LinkStatus, _ detail: String) {
        Diag.log("status \(s): \(detail)")
        listener?.linkStatus(s, detail)
    }

    private func fail(_ detail: String) {
        wanted = false
        cleanup()
        status(.failed, detail)
    }

    // MARK: - Commands

    private func pump() {
        guard !sending, ready, let p = peripheral, let c = writeChar, !outbox.isEmpty else {
            if ready && writeChar == nil && !outbox.isEmpty { Diag.log("This timer has no command channel"); outbox.removeAll() }
            return
        }
        let bytes = outbox.removeFirst()
        sending = true
        Diag.log("TX \(String(decoding: bytes, as: UTF8.self))")
        if c.properties.contains(.writeWithoutResponse) {
            p.writeValue(Data(bytes), for: c, type: .withoutResponse)
            finishWrite(after: 0.12)
        } else {
            p.writeValue(Data(bytes), for: c, type: .withResponse)
            let w = DispatchWorkItem { [weak self] in Diag.log("write timed out"); self?.finishWrite(after: 0) }
            writeTimeout = w
            DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: w)
        }
    }

    private func finishWrite(after gap: Double) {
        writeTimeout?.cancel(); writeTimeout = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + gap) { [weak self] in
            self?.sending = false
            self?.pump()
        }
    }

    private func becomeReady() {
        guard !ready else { return }
        ready = true; attempt = 0; everConnected = true
        timers.forEach { $0.cancel() }; timers.removeAll()
        status(.connected, "Connected to \(name)")
        driver.afterConnect().forEach(send)
    }

    private func onPacket(_ uuid: CBUUID, _ bytes: [UInt8]) {
        Diag.log("RX \(driver.serviceUUID == nil ? "\(uuid) " : "")\(hex(bytes))")
        for e in parser.parse(bytes) {
            Diag.log("  = \(e)")
            listener?.linkEvent(e)
            driver.followUp(e).forEach(send)
        }
    }
}

extension BleTimerLink: CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        Diag.log("Bluetooth state \(c.state.rawValue)")
        switch c.state {
        case .poweredOn:
            if wanted && peripheral == nil && !looking { Diag.log("Bluetooth is on"); attempt = 0; open() }
        case .poweredOff:
            cleanup()
            if wanted { status(.reconnecting, "Bluetooth is off. Turn it on in Control Center.") }
        case .unauthorized:
            fail("Bluetooth permission is off. Allow it in Settings › RangeLogix Timer.")
        case .unsupported:
            fail("This iPad has no Bluetooth LE. Use the CSV import instead.")
        default:
            break
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        guard looking else { return }
        let n = advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? p.name
        guard let n, n.caseInsensitiveCompare(name) == .orderedSame else { return }
        stopLooking()
        if p.identifier != identifier {
            Diag.log("\(name) is now \(p.identifier) (was \(identifier))")
            identifier = p.identifier
            onIdentifierChanged?(identifier)
        }
        open()
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        guard p === peripheral else { return }
        Diag.log("connected; discovering services")
        let svc = driver.serviceUUID.map { [CBUUID(string: $0)] }
        p.discoverServices(svc)
        after(10) { [weak self] in
            guard let self, self.wanted, !self.ready else { return }
            self.retry("The timer didn't answer")
        }
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        guard p === peripheral else { return }
        retry("Couldn't connect (\(error?.localizedDescription ?? "no reason given"))")
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        guard p === peripheral else { return }
        Diag.log("disconnected: \(error?.localizedDescription ?? "no error")")
        guard wanted else { return }
        let reason = ready ? "Lost the timer" : "The timer hung up"
        cleanup()
        attempt += 1
        status(.reconnecting, "\(reason). Waiting for it…")
        // A pending connect waits for as long as it takes, so ask again straight away.
        after(1) { [weak self] in self?.open() }
    }
}

extension BleTimerLink: CBPeripheralDelegate {
    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard p === peripheral else { return }
        if let error { retry("Couldn't read the timer's services (\(error.localizedDescription))"); return }
        let services = p.services ?? []
        Diag.log("services: \(services.map { $0.uuid.uuidString }.joined(separator: ", "))")
        if let s = driver.serviceUUID {
            guard let svc = services.first(where: { $0.uuid == CBUUID(string: s) }) else {
                fail("\(name) doesn't look like a \(driver.label). Check Diagnostics.")
                return
            }
            p.discoverCharacteristics(nil, for: svc)
        } else {
            services.forEach { p.discoverCharacteristics(nil, for: $0) }
        }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor svc: CBService, error: Error?) {
        guard p === peripheral else { return }
        if let error { retry("Couldn't read the timer's channels (\(error.localizedDescription))"); return }
        let chars = svc.characteristics ?? []
        Diag.log("service \(svc.uuid): " + chars.map { "\($0.uuid) props=0x\(String($0.properties.rawValue, radix: 16))" }.joined(separator: ", "))
        if let n = driver.notifyUUID {
            guard let notify = chars.first(where: { $0.uuid == CBUUID(string: n) }) else {
                fail("\(name) doesn't look like a \(driver.label). Check Diagnostics.")
                return
            }
            writeChar = driver.writeUUID.flatMap { w in chars.first { $0.uuid == CBUUID(string: w) } }
            notifyChars = [notify]
            p.setNotifyValue(true, for: notify)
        } else {
            let all = chars.filter { $0.properties.contains(.notify) || $0.properties.contains(.indicate) }
            Diag.log("Recording \(all.count) channels")
            notifyChars += all
            all.forEach { p.setNotifyValue(true, for: $0) }
            if all.isEmpty { becomeReady() }
        }
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        guard p === peripheral else { return }
        Diag.log("subscribed \(c.uuid): \(c.isNotifying)\(error.map { " (\($0.localizedDescription))" } ?? "")")
        if c.isNotifying { becomeReady() }
        else if driver.notifyUUID != nil { retry("The timer wouldn't send updates") }
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        guard p === peripheral, let v = c.value else { return }
        onPacket(c.uuid, [UInt8](v))
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        guard p === peripheral else { return }
        if let error { Diag.log("write failed: \(error.localizedDescription)") }
        finishWrite(after: 0.12)
    }
}
