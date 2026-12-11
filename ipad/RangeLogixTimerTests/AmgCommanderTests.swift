import XCTest
@testable import RangeLogixTimer

/// Port of the Fire app's AmgCommanderTest.kt: both apps must decode the timer the same way.
final class AmgCommanderTests: XCTestCase {
    private func bytes(_ s: String) -> [UInt8] {
        let h = s.replacingOccurrences(of: "0x", with: "").replacingOccurrences(of: " ", with: "")
        return stride(from: 0, to: h.count, by: 2).map { i in
            let a = h.index(h.startIndex, offsetBy: i)
            return UInt8(h[a..<h.index(a, offsetBy: 2)], radix: 16)!
        }
    }

    private func parse(_ packets: String...) -> [TimerEvent] {
        let p = AmgCommanderDriver.shared.newParser()
        return packets.flatMap { p.parse(bytes($0)) }
    }

    func testSpecScreenExample() {
        // From the spec: shot 5 of 5, time 3.46, split 0.33, first 1.24, last 3.46.
        XCTAssertEqual(parse("0x01010505015a0021007c015a"),
                       [.shot(shotNumber: 5, totalShots: 5, time: 3.46, split: 0.33, first: 1.24, last: 3.46, pushed: false)])
    }

    func testPushedShotStartAndStop() {
        let ev = parse("0105000000000000000000 00", "0103010100A500A500A500A5", "0108000000000000000000 00")
        XCTAssertEqual(ev[0], .started)
        XCTAssertEqual(ev[1], .shot(shotNumber: 1, totalShots: 1, time: 1.65, split: 1.65, first: 1.65, last: 1.65, pushed: true))
        XCTAssertEqual(ev[2], .stopped)
    }

    func testBytesAbove127AreUnsigned() {
        // 0x01FF = 511 -> 5.11 s; 0xFF00 = 652.80 s.
        guard case let .shot(_, _, time, split, _, last, _) = parse("010301 01 01FF 0100 0100 FF00").first! else { return XCTFail() }
        XCTAssertEqual(time, 5.11, accuracy: 1e-9); XCTAssertEqual(split, 2.56, accuracy: 1e-9); XCTAssertEqual(last, 652.80, accuracy: 1e-9)
    }

    func testStringOver32ShotsBothCodeStyles() {
        let times = (1...32).map { $0 * 25 } // 0.25 s apart
        func pkt(_ code: Int, _ from: Int, _ n: Int) -> String {
            String(format: "%02X%02X", code, n) + (from..<from + n).map { String(format: "%04X", times[$0]) }.joined()
        }
        // Spec example numbering (10, 11, 12, 13) and spec table numbering (10, 20, 30, 40) must both work.
        for codes in [[10, 11, 12, 13], [10, 20, 30, 40]] {
            let ev = parse(pkt(codes[0], 0, 9), pkt(codes[1], 9, 9), pkt(codes[2], 18, 9), pkt(codes[3], 27, 5))
            guard case let .stringShots(t) = ev.last! else { return XCTFail() }
            XCTAssertEqual(t.count, 32)
            XCTAssertEqual(t.last!, 8.00, accuracy: 1e-9)
        }
    }

    func testNewStringResetsAtCode10() {
        XCTAssertEqual(parse("0A02006400C8", "0A01012C").last, .stringShots([3.00]))
    }

    func testTextAnswersAreNotMistakenForStrings() {
        // "First Shot: 1.24" starts with 'F' = 70, which is also a string packet code.
        let h = Array("First Shot: 1.24".utf8).map { String(format: "%02X", $0) }.joined()
        XCTAssertEqual(parse(h), [.text("First Shot: 1.24")])
    }

    func testGarbageIsLoggedNotCrashing() {
        if case .unknown = parse("FF").first! {} else { XCTFail() }
        if case .unknown = parse("0A09 0001").first! {} else { XCTFail() } // claims 9 shots, carries 1
        XCTAssertTrue(parse("").isEmpty)
    }

    func testNames() {
        XCTAssertNotNil(Drivers.forName("AMG Lab COMM 1D8D"))
        XCTAssertNotNil(Drivers.forName("amg lab comm bd75"))
        XCTAssertNil(Drivers.forName("SG-SST4A"))
        XCTAssertNil(Drivers.forName(nil))
    }

    func testStopAsksForWholeString() {
        XCTAssertEqual(AmgCommanderDriver.shared.followUp(.stopped), [Array("REQ STRING HEX".utf8)])
        XCTAssertEqual(AmgCommanderDriver.shared.afterConnect(), [Array("REQ SCREEN HEX".utf8)])
    }

    func testDemoPacketsRoundTrip() {
        let times = [1.21, 1.5, 1.83, 2.2, 2.41, 2.8, 3.1, 3.33, 3.6, 3.95, 4.2]
        let p = AmgCommanderDriver.shared.newParser()
        let ev = AmgPackets.string(times).flatMap { p.parse($0) }
        XCTAssertEqual(ev.last, .stringShots(times))
    }
}
