// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import org.junit.Rule
import org.junit.Test

class BooksTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun newBooksShowAccountsThroughRust() {
        if (compose.onAllNodesWithText("Cash on hand").fetchSemanticsNodes().isNotEmpty()) {
            compose.onNodeWithText("More").performClick()
            compose.onNodeWithText("Settings").performClick()
            compose.onNodeWithText("Close books").performClick()
            waitFor("New books")
        }
        compose.onNodeWithText("New books").performClick()
        compose.onNodeWithText("Book name").performTextInput("Garden household")
        compose.onNodeWithText("First bank account").performTextInput("Community checking")
        compose.onNodeWithText("Create").performClick()
        waitFor("Cash on hand")
        compose.onNodeWithText("Garden household").assertIsDisplayed()
        screenshot("overview")
        compose.onNodeWithText("Accounts").performClick()
        waitFor("Community Checking")
        compose.onNodeWithText("All transactions").assertIsDisplayed()
        screenshot("accounts")
        compose.onNodeWithText("Community Checking").performClick()
        waitFor("Search transactions")
        compose.onNodeWithText("Search transactions").assertIsDisplayed()
        screenshot("register")
        compose.onNodeWithContentDescription("Add transaction").performClick()
        compose.onNodeWithText("Spent").performClick()
        waitFor("From")
        compose.onNodeWithText("Community Checking").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()

        compose.onNodeWithText("More").performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Cash flow"))
        compose.onNodeWithText("Cash flow").performClick()
        waitFor("Why cash on hand changed")
        compose.onNodeWithText("Report").performClick()
        compose.onNodeWithText("Income statement").performClick()
        waitFor("Count loan principal as money spent")
        compose.onNodeWithText("Count loan principal as money spent").assertIsDisplayed()

        compose.onNodeWithText("More").performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Settings"))
        compose.onNodeWithText("Settings").performClick()
        compose.onNodeWithText("Close books").performClick()
        waitFor("New books")
        compose.onNodeWithText("Garden household").performClick()
        waitFor("Cash on hand")
    }

    private fun screenshot(screen: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val bitmap = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        File(instrumentation.targetContext.filesDir, "$screen.png").outputStream().use {
            check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
    }

    private fun waitFor(text: String) {
        compose.waitUntil(timeoutMillis = 15_000) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }
}
