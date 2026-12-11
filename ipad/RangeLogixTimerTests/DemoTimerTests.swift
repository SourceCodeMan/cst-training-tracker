import XCTest
@testable import RangeLogixTimer

/// The demo timer goes through the real Commander parser and the real string logic, so this is the
/// whole path after the radio: start, live shots, stop, and the whole-string answer.
final class DemoTimerTests: XCTestCase, LinkListener {
    private var statuses: [LinkStatus] = []
    private var updates: [StringUpdate] = []
    private let session = TimerSession()
    private var connected: XCTestExpectation?
    private var finished: XCTestExpectation?

    func linkStatus(_ status: LinkStatus, _ detail: String) {
        statuses.append(status)
        if status == .connected { connected?.fulfill() }
    }

    func linkEvent(_ event: TimerEvent) {
        guard let u = session.onEvent(event) else { return }
        updates.append(u)
        if !u.running && u.shots.count == 3 { finished?.fulfill(); finished = nil }
    }

    func testAStringFromStartToFinish() {
        let link = DemoTimerLink(listener: self)
        link.nextString = { [0.31, 0.62, 1.05] }
        connected = expectation(description: "connected")
        link.connect()
        wait(for: [connected!], timeout: 5)
        finished = expectation(description: "string done")
        link.send(AmgCommanderDriver.cmd("COM START"))
        wait(for: [finished!], timeout: 10)
        link.close()
        XCTAssertEqual(updates.first?.time ?? 0, 0.31, accuracy: 1e-9)
        XCTAssertTrue(updates.first?.running ?? false, "the first shot arrives while the string is running")
        XCTAssertEqual(updates.last?.shots, [0.31, 0.62, 1.05])
        XCTAssertEqual(statuses.last, .disconnected)
    }
}
