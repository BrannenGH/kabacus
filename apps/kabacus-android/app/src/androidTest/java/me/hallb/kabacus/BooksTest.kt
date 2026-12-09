// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import androidx.compose.ui.test.assertIsDisplayed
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
        screenshot("accounts")
        compose.onNodeWithText("Community Checking").performClick()
        waitFor("Search transactions")
        compose.onNodeWithText("Search transactions").assertIsDisplayed()
        screenshot("register")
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
