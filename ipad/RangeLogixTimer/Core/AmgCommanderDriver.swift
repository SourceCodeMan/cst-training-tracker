import Foundation

/// AMG Lab Commander. It talks over the Nordic UART Service: we write plain-text commands to RX and
/// get packets on TX. A line-for-line port of the Fire app's AmgCommanderDriver.kt.
///
/// Sources, which agree with each other:
///  - "AMGLab Commander Spec.md" in github.com/Saurutobi/AMGLabCommanderActivator (packet layout,
///    commands, string packets).
///  - github.com/DenisZhadan/AmgLabCommander (MIT), an Android app tested on the timer: shows the
///    state byte of packet 1 is 3 for a pushed shot, 5 for start and 8 for stop.
///
/// Packet 1 (12 bytes): code=1, state, shot#, total shots, time(2), split(2), first(2), last(2).
/// Times are big-endian unsigned hundredths of a second.
/// String packets: code, count (at most 9), then count times of 2 bytes. The first packet's code
/// is 10. The spec's table and its own example disagree on the later codes (20, 30... or 11, 12...),
/// so we accept both and rely on arrival order, starting over at code 10.
final class AmgCommanderDriver: TimerDriver {
    static let shared = AmgCommanderDriver()

    let id = "amg-commander"
    let label = "AMG Lab Commander"
    let serviceUUID: String? = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
    let writeUUID: String? = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
    let notifyUUID: String? = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"

    static let stateShot: UInt8 = 3
    static let stateStart: UInt8 = 5
    static let stateStop: UInt8 = 8

    /// The timer advertises as "AMG Lab COMM XXXX" (last four of its address).
    func matchesName(_ name: String?) -> Bool {
        let n = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return n.hasPrefix("AMG LAB COMM") || n.hasPrefix("COMMANDER")
    }

    func newParser() -> TimerParser { Parser() }

    /// Ask what the screen shows now, so a string shot before connecting still shows up.
    func afterConnect() -> [[UInt8]] { [Self.cmd("REQ SCREEN HEX")] }

    /// When the timer stops, fetch the whole string: it is the final word if a pushed shot was missed.
    func followUp(_ event: TimerEvent) -> [[UInt8]] {
        event == .stopped ? [Self.cmd("REQ STRING HEX")] : []
    }

    static func cmd(_ text: String) -> [UInt8] { Array(text.utf8) }

    static func u16(_ b: [UInt8], _ i: Int) -> Int { (Int(b[i]) << 8) | Int(b[i + 1]) }
    static func secs(_ b: [UInt8], _ i: Int) -> Double { Double(u16(b, i)) / 100.0 }

    private final class Parser: TimerParser {
        private var shots: [Double] = []

        func parse(_ bytes: [UInt8]) -> [TimerEvent] {
            guard let code = bytes.first else { return [] }
            if code == 1 && bytes.count >= 2 {
                switch bytes[1] {
                case AmgCommanderDriver.stateStart: return [.started]
                case AmgCommanderDriver.stateStop: return [.stopped]
                default: break
                }
                if bytes.count >= 12 {
                    return [.shot(
                        shotNumber: Int(bytes[2]), totalShots: Int(bytes[3]),
                        time: secs(bytes, 4), split: secs(bytes, 6),
                        first: secs(bytes, 8), last: secs(bytes, 10),
                        pushed: bytes[1] == AmgCommanderDriver.stateShot)]
                }
            }
            if (10...170).contains(code) && bytes.count >= 2 {
                let count = Int(bytes[1])
                if count <= 9 && bytes.count >= 2 + 2 * count {
                    if code == 10 { shots.removeAll() }
                    for k in 0..<count { shots.append(secs(bytes, 2 + 2 * k)) }
                    return [.stringShots(shots)]
                }
            }
            if bytes.allSatisfy({ (32...126).contains($0) || $0 == 10 || $0 == 13 }) {
                let s = String(decoding: bytes, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                return [.text(s)]
            }
            return [.unknown(hex(bytes))]
        }

        private func secs(_ b: [UInt8], _ i: Int) -> Double { AmgCommanderDriver.secs(b, i) }
    }
}

/// Packets laid out the way the Commander sends them. Used by the demo timer and the tests.
enum AmgPackets {
    private static func hs(_ t: Double) -> Int { Int((t * 100).rounded()) }
    private static func put16(_ b: inout [UInt8], _ i: Int, _ v: Int) {
        b[i] = UInt8((v >> 8) & 0xff); b[i + 1] = UInt8(v & 0xff)
    }

    static func state(_ state: UInt8) -> [UInt8] { [1, state] + [UInt8](repeating: 0, count: 10) }

    /// Packet 1: shot `shot` of `total` on screen.
    static func screen(_ times: [Double], shot: Int, total: Int, state: UInt8 = 0) -> [UInt8] {
        var b = [UInt8](repeating: 0, count: 12)
        b[0] = 1; b[1] = state; b[2] = UInt8(shot); b[3] = UInt8(total)
        let t = times[shot - 1]
        put16(&b, 4, hs(t))
        put16(&b, 6, hs(shot == 1 ? t : t - times[shot - 2]))
        put16(&b, 8, hs(times[0]))
        put16(&b, 10, hs(times[total - 1]))
        return b
    }

    /// "REQ STRING HEX" answer: 9 shots a packet, codes 10, 11, 12...
    static func string(_ times: [Double]) -> [[UInt8]] {
        stride(from: 0, to: times.count, by: 9).enumerated().map { k, start in
            let chunk = Array(times[start..<min(start + 9, times.count)])
            var b = [UInt8](repeating: 0, count: 2 + 2 * chunk.count)
            b[0] = UInt8(10 + k); b[1] = UInt8(chunk.count)
            for (i, t) in chunk.enumerated() { put16(&b, 2 + 2 * i, hs(t)) }
            return b
        }
    }
}
