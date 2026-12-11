import XCTest

/// Drives the real app against a bundled stand-in for Range Entry, with the demo timer.
final class RangeEntryUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    private func launch(reset: Bool) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-siteURL", "test", "-demoString", "0.95,1.40,2.07"] + (reset ? ["-resetTimer"] : [])
        app.launch()
        return app
    }

    private func waitForLabel(_ el: XCUIElement, contains text: String, timeout: TimeInterval = 15) {
        let p = NSPredicate(format: "label CONTAINS %@", text)
        let e = expectation(for: p, evaluatedWith: el)
        wait(for: [e], timeout: timeout)
    }

    func testDemoTimerFillsRawTime() {
        let app = launch(reset: true)
        XCTAssertTrue(app.webViews.staticTexts["Range Entry (test page)"].waitForExistence(timeout: 20))

        app.buttons["connectTimer"].tap()
        let demo = app.cells["demoTimer"]
        XCTAssertTrue(demo.waitForExistence(timeout: 10))
        demo.tap()
        waitForLabel(app.staticTexts["timerStatus"], contains: "Connected to demo timer")

        app.buttons["startTimer"].tap()
        // Live, shot by shot, then the final time once the timer stops.
        XCTAssertTrue(app.webViews.staticTexts["final 0.95"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.webViews.staticTexts["final 2.07"].waitForExistence(timeout: 10))
        waitForLabel(app.staticTexts["timerString"], contains: "2.07 s, 3 shots (done)")
        XCTAssertTrue(app.webViews.staticTexts["shots 3"].exists)

        // Relaunch: it reconnects to the saved timer without picking again.
        app.terminate()
        let again = launch(reset: false)
        waitForLabel(again.staticTexts["timerStatus"], contains: "Connected to demo timer")
    }

    func testPageDialogsWork() {
        let app = launch(reset: true)
        XCTAssertTrue(app.webViews.buttons["Ask"].waitForExistence(timeout: 20))
        app.webViews.buttons["Ask"].tap()
        let ok = app.alerts.buttons["OK"]
        XCTAssertTrue(ok.waitForExistence(timeout: 5), "confirm() must show a dialog in the app")
        ok.tap()
        XCTAssertTrue(app.webViews.staticTexts["yes"].waitForExistence(timeout: 5))
    }

    func testFillTimeWithoutRangeEntryExplains() {
        let app = launch(reset: true)
        XCTAssertTrue(app.buttons["fillTime"].waitForExistence(timeout: 20))
        app.buttons["fillTime"].tap()
        XCTAssertTrue(app.staticTexts["toast"].waitForExistence(timeout: 5))
    }
}
