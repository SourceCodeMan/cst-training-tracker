import Foundation

/// What a timer told us, already decoded. Drivers turn raw Bluetooth packets into these.
/// Same model as the Fire tablet app (rangelogix-fire, drivers/TimerDriver.kt).
enum TimerEvent: Equatable, CustomStringConvertible {
    /// One shot. `pushed` is true when the timer sent it on its own as the shot happened.
    case shot(shotNumber: Int, totalShots: Int, time: Double, split: Double, first: Double, last: Double, pushed: Bool)
    /// Part or all of the current string's shot times, in order, from the first packet so far.
    case stringShots([Double])
    case started
    case stopped
    case text(String)
    case unknown(String)

    var description: String {
        switch self {
        case let .shot(n, total, t, split, _, last, pushed):
            return "Shot(\(n)/\(total) time=\(t) split=\(split) last=\(last)\(pushed ? " pushed" : ""))"
        case let .stringShots(times): return "StringShots(\(times))"
        case .started: return "Started"
        case .stopped: return "Stopped"
        case let .text(s): return "Text(\(s))"
        case let .unknown(hex): return "Unknown(\(hex))"
        }
    }
}

/// Turns the packets of one connection into events. A new parser is made for each connection.
protocol TimerParser: AnyObject {
    func parse(_ bytes: [UInt8]) -> [TimerEvent]
}

/// One make of Bluetooth timer. Add a new timer by writing a driver and listing it in `Drivers.all`.
/// A driver with no `serviceUUID` listens to every characteristic that can notify (used to record
/// unknown timers so a driver can be written for them later).
protocol TimerDriver {
    var id: String { get }
    var label: String { get }
    /// Lower-case 128-bit UUID strings, so this file needs nothing but Foundation.
    var serviceUUID: String? { get }
    var notifyUUID: String? { get }
    var writeUUID: String? { get }

    func matchesName(_ name: String?) -> Bool
    func newParser() -> TimerParser

    /// Commands to send once notifications are on.
    func afterConnect() -> [[UInt8]]
    /// Commands to send in answer to an event, such as asking for the whole string when the timer stops.
    func followUp(_ event: TimerEvent) -> [[UInt8]]
}

enum Drivers {
    static let all: [TimerDriver] = [AmgCommanderDriver.shared]

    static func forName(_ name: String?) -> TimerDriver? { all.first { $0.matchesName(name) } }
    static func byId(_ id: String?) -> TimerDriver? { (all + [RecordAnyDriver.shared]).first { $0.id == id } }
}

/// For a timer we don't support yet: log everything it sends.
final class RecordAnyDriver: TimerDriver {
    static let shared = RecordAnyDriver()
    let id = "record"
    let label = "Unknown timer (recording)"
    let serviceUUID: String? = nil
    let notifyUUID: String? = nil
    let writeUUID: String? = nil
    func matchesName(_ name: String?) -> Bool { false }
    func newParser() -> TimerParser { RecordParser() }
    func afterConnect() -> [[UInt8]] { [] }
    func followUp(_ event: TimerEvent) -> [[UInt8]] { [] }

    private final class RecordParser: TimerParser {
        func parse(_ bytes: [UInt8]) -> [TimerEvent] { [.unknown(hex(bytes))] }
    }
}

func hex(_ bytes: [UInt8]) -> String { bytes.map { String(format: "%02X", $0) }.joined(separator: " ") }
