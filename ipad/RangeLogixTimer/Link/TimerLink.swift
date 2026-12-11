import Foundation

enum LinkStatus { case connecting, connected, reconnecting, disconnected, failed }

/// Called on the main thread.
protocol LinkListener: AnyObject {
    func linkStatus(_ status: LinkStatus, _ detail: String)
    func linkEvent(_ event: TimerEvent)
}

/// A connection to one timer: real Bluetooth, or the built-in demo timer.
protocol TimerLink: AnyObject {
    var name: String { get }
    func connect()
    /// Disconnect for good (no reconnecting).
    func close()
    /// Send a command to the timer, for example "COM START".
    func send(_ bytes: [UInt8])
}

/// A pretend AMG Commander for demos, App Review and testing without hardware. It builds the same
/// packets the real timer sends and runs them through the real Commander driver, so everything after
/// the radio is the same code path. Tap Start (or send "COM START") to shoot a string.
final class DemoTimerLink: TimerLink {
    let name = "Demo timer"
    private weak var listener: LinkListener?
    private let driver = AmgCommanderDriver.shared
    private let parser = AmgCommanderDriver.shared.newParser()
    private var open = false
    private var shots: [Double] = []
    private var generation = 0
    /// Tests can fix the string; otherwise it's random.
    var nextString: (() -> [Double])?

    init(listener: LinkListener) { self.listener = listener }

    func connect() {
        open = true
        generation += 1
        listener?.linkStatus(.connecting, "Connecting to demo timer…")
        later(0.4) { [weak self] in self?.listener?.linkStatus(.connected, "Connected to demo timer (no hardware)") }
    }

    func close() {
        open = false
        generation += 1
        listener?.linkStatus(.disconnected, "Disconnected")
    }

    func send(_ bytes: [UInt8]) {
        guard open else { return }
        switch String(decoding: bytes, as: UTF8.self).trimmingCharacters(in: .whitespaces) {
        case "COM START": shootString()
        case "REQ STRING HEX": AmgPackets.string(shots).forEach(rx)
        case "REQ SCREEN HEX": if !shots.isEmpty { rx(AmgPackets.screen(shots, shot: 1, total: shots.count)) }
        default: break
        }
    }

    private func later(_ s: Double, _ f: @escaping () -> Void) {
        let g = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + s) { [weak self] in
            guard let self, self.open, self.generation == g else { return }
            f()
        }
    }

    private func rx(_ bytes: [UInt8]) {
        guard open else { return }
        Diag.log("RX (demo) \(hex(bytes))")
        for e in parser.parse(bytes) {
            Diag.log("  = \(e)")
            listener?.linkEvent(e)
            driver.followUp(e).forEach(send)
        }
    }

    private func shootString() {
        let times: [Double]
        if let fixed = nextString?() { times = fixed } else {
            let n = Int.random(in: 2...6)
            var t = 1.2 + Double.random(in: 0..<0.6)
            var list: [Double] = []
            for _ in 0..<n { list.append((t * 100).rounded() / 100); t += 0.18 + Double.random(in: 0..<0.25) }
            times = list
        }
        shots = times
        later(0.3) { [weak self] in self?.rx(AmgPackets.state(AmgCommanderDriver.stateStart)) }
        // Delay before the beep, then each shot as it happens.
        var at = 0.6
        for i in times.indices {
            at = 0.6 + times[i]
            later(at) { [weak self] in self?.rx(AmgPackets.screen(times, shot: i + 1, total: i + 1, state: AmgCommanderDriver.stateShot)) }
        }
        later(at + 1.5) { [weak self] in self?.rx(AmgPackets.state(AmgCommanderDriver.stateStop)) }
    }
}
