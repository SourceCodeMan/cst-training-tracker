import Foundation

/// The current string as we know it. `time` is the last shot's time, which is the raw time Range Entry wants.
struct StringUpdate: Equatable {
    let shots: [Double]
    let running: Bool
    let stringNo: Int

    var time: Double { shots.last ?? 0 }
    var splits: [Double] { shots.enumerated().map { i, t in i == 0 ? t : t - shots[i - 1] } }
}

/// Builds strings out of timer events. Pushed shots fill the string as it happens; the whole-string
/// answer after the timer stops replaces it, so a dropped packet can't leave a wrong time behind.
/// Returns an update only when the string changed. Port of TimerSession.kt.
final class TimerSession {
    private var shots: [Int: Double] = [:]
    private var running = false
    private var stringNo = 0
    private var last: StringUpdate?

    func onEvent(_ e: TimerEvent) -> StringUpdate? {
        switch e {
        case .started:
            running = true; stringNo += 1; shots = [:]
        case .stopped:
            running = false
        case let .shot(shotNumber, totalShots, time, _, _, lastTime, pushed):
            if totalShots == 0 || shotNumber == 0 { return nil }
            if !pushed {
                // A screen read (after connecting). It only tells us the shot count and the last time.
                if shots.isEmpty { if stringNo == 0 { stringNo = 1 }; shots[totalShots] = lastTime }
            } else {
                // Shot 1 begins a new string, even if we missed the start packet.
                if shotNumber == 1 && !shots.isEmpty { stringNo += 1; shots = [:] }
                if stringNo == 0 { stringNo = 1 }
                shots[shotNumber] = time
            }
        case let .stringShots(times):
            if times.isEmpty { return nil }
            if stringNo == 0 { stringNo = 1 }
            shots = [:]
            for (i, t) in times.enumerated() { shots[i + 1] = t }
        default:
            return nil
        }
        if shots.isEmpty { return nil }
        // Shots in order. A dropped shot leaves a gap in the list, but the last time is still right.
        let u = StringUpdate(shots: shots.keys.sorted().map { shots[$0]! }, running: running, stringNo: stringNo)
        if u == last { return nil }
        last = u
        return u
    }

    func current() -> StringUpdate? { last }
}
