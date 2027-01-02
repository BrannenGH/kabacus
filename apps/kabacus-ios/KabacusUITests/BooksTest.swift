// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import XCTest

final class BooksTest: XCTestCase {
    @MainActor
    func testCreateReviewSaveAndReopenBooks() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["KABACUS_TEST_LIBRARY"] = "scratch-\(UUID().uuidString)"
        app.launch()

        let name = "Maple Household \(UUID().uuidString.prefix(8))"
        app.buttons["New books"].tap()
        let nameField = app.textFields["Name"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 5))
        nameField.tap()
        nameField.typeText(name)
        app.buttons["Create"].tap()

        XCTAssertTrue(app.staticTexts["In your pocket"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Available to spend"].exists)
        app.buttons["Add transaction"].tap()
        app.buttons["Money received"].tap()
        let payee = app.textFields["Payee"]
        XCTAssertTrue(payee.waitForExistence(timeout: 10))
        payee.tap()
        payee.typeText("Northwind Payroll")
        let income = app.buttons["Income, Choose"]
        XCTAssertTrue(income.waitForExistence(timeout: 5))
        income.tap()
        app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "earnings")).firstMatch.tap()
        let destination = app.buttons["To, Choose"]
        XCTAssertTrue(destination.waitForExistence(timeout: 5))
        destination.tap()
        app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "checking")).firstMatch.tap()
        let amount = app.textFields["Amount"]
        amount.tap()
        amount.typeText("42.18")
        app.buttons["Review"].tap()
        XCTAssertTrue(app.navigationBars["Review"].waitForExistence(timeout: 10))
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["In your pocket"].waitForExistence(timeout: 10))

        let satchels = app.tabBars.buttons["Satchels"]
        if satchels.exists {
            satchels.tap()
            XCTAssertTrue(app.navigationBars["Money I’ve Set Aside"].waitForExistence(timeout: 10))
            XCTAssertTrue(app.buttons["Put money in a satchel"].waitForExistence(timeout: 10))
            XCTAssertTrue(app.buttons["Make a new satchel"].exists)
        }
        let more = app.tabBars.buttons["More"]
        if more.exists { more.tap() }
        let settings = app.descendants(matching: .any).matching(identifier: "Settings").firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.tap()
        app.buttons["Close books"].tap()
        XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 10))
        app.buttons[name].tap()
        XCTAssertTrue(app.staticTexts["In your pocket"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "42.18")).firstMatch.exists)
    }
}
