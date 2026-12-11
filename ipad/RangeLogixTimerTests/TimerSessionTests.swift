import XCTest
@testable import RangeLogixTimer

/// Port of the Fire app's TimerSessionTest.kt.
final class TimerSessionTests: XCTestCase {
    private func shot(_ n: Int, _ t: Double) -> TimerEvent {
        .shot(shotNumber: n, totalShots: n, time: t, split: 0, first: 0, last: t, pushed: true)
    }

    func testLiveStringThenStopThenFullString() {
        let s = TimerSession()
        _ = s.onEvent(.started)
        XCTAssertEqual(s.onEvent(shot(1, 1.50))!.time, 1.50, accuracy: 1e-9)
        let u = s.onEvent(shot(2, 1.80))!
        XCTAssertEqual(u.time, 1.80, accuracy: 1e-9); XCTAssertTrue(u.running)
        XCTAssertEqual(u.splits.map { ($0 * 100).rounded() / 100 }, [1.50, 0.30])
        let done = s.onEvent(.stopped)!
        XCTAssertFalse(done.running)
        // Whole string says the same thing: no new update.
        XCTAssertNil(s.onEvent(.stringShots([1.50, 1.80])))
    }

    func testMissedShotIsCorrectedByFullString() {
        let s = TimerSession()
        _ = s.onEvent(.started)
        _ = s.onEvent(shot(1, 1.5)); _ = s.onEvent(shot(3, 2.1)) // shot 2 packet lost
        _ = s.onEvent(.stopped)
        let u = s.onEvent(.stringShots([1.5, 1.8, 2.1]))!
        XCTAssertEqual(u.shots.count, 3); XCTAssertEqual(u.time, 2.1, accuracy: 1e-9)
    }

    func testMissedStartPacketStillStartsANewString() {
        let s = TimerSession()
        _ = s.onEvent(.started); _ = s.onEvent(shot(1, 1.0)); _ = s.onEvent(shot(2, 1.4)); _ = s.onEvent(.stopped)
        let u = s.onEvent(shot(1, 2.2))! // next string, start packet never arrived
        XCTAssertEqual(u.stringNo, 2); XCTAssertEqual(u.shots, [2.2])
    }

    func testLateFullStringAfterNewStart() {
        let s = TimerSession()
        _ = s.onEvent(.started); _ = s.onEvent(shot(1, 1.0)); _ = s.onEvent(.stopped)
        XCTAssertNil(s.onEvent(.started)) // nothing to show until the first shot
        XCTAssertEqual(s.onEvent(shot(1, 0.9))!.stringNo, 2)
    }

    func testScreenReadAfterConnecting() {
        let s = TimerSession()
        let u = s.onEvent(.shot(shotNumber: 1, totalShots: 4, time: 1.1, split: 0, first: 1.1, last: 3.25, pushed: false))!
        XCTAssertEqual(u.time, 3.25, accuracy: 1e-9)
        // Screen reads with no shots (fresh timer) are ignored.
        XCTAssertNil(TimerSession().onEvent(.shot(shotNumber: 0, totalShots: 0, time: 0, split: 0, first: 0, last: 0, pushed: false)))
    }

    func testPageScriptHasTheTime() {
        let js = PageBridge.script(StringUpdate(shots: [1.5, 2.25], running: false, stringNo: 3), timerName: "AMG Lab COMM 1D8D")
        XCTAssertTrue(js.contains("\"time\":2.25")); XCTAssertTrue(js.contains("'raw-time'")); XCTAssertTrue(js.contains("\"splits\":[1.50,0.75]"))
    }

    /// The Fire app's script, character for character, so the site sees exactly the same thing from both apps.
    func testPageScriptMatchesTheFireApp() {
        let js = PageBridge.script(StringUpdate(shots: [1.5, 2.25], running: true, stringNo: 1), timerName: "AMG Lab COMM 1D8D")
        let fire = """
        (function(d){
          try { window.dispatchEvent(new CustomEvent('rangelogix-timer', {detail: d})); } catch (e) {}
          var el = document.getElementById('raw-time');
          if (!el) return 'no-field';
          if (!(d.time > 0)) return 'no-time';
          el.value = d.time.toFixed(2);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          return 'filled';
        })({"timer":"AMG Lab COMM 1D8D","string":1,"running":true,"time":2.25,"shots":[1.50,2.25],"splits":[1.50,0.75]})
        """
        XCTAssertEqual(js, fire)
    }
}
