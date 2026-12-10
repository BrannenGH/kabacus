// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.net.ServerSocket
import kotlin.concurrent.thread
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
import androidx.compose.ui.test.performScrollTo
import org.junit.Rule
import org.junit.Test

class BooksTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun newBooks(name: String) {
        if (compose.onAllNodesWithText("Cash on hand").fetchSemanticsNodes().isNotEmpty()) {
            compose.onNodeWithText("More").performClick()
            compose.onNode(hasScrollAction()).performScrollToNode(hasText("Settings"))
            compose.onNodeWithText("Settings").performClick()
            compose.onNodeWithText("Close books").performClick()
            waitFor("New books")
        }
        compose.onNodeWithText("New books").performClick()
        compose.onNodeWithText("Book name").performTextInput(name)
        compose.onNodeWithText("First bank account").performTextInput("Community checking")
        compose.onNodeWithText("Create").performClick()
        waitFor("Cash on hand")
    }

    @Test fun newBooksShowAccountsThroughRust() {
        newBooks("Garden household")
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

    @Test fun theAssistantOpensAnInsightAndSavesAProposedChange() {
        val service = fakeService()
        newBooks("Maple household")
        compose.onNodeWithText("More").performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Settings"))
        compose.onNodeWithText("Settings").performClick()
        waitFor("AI assistant")
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Use the AI assistant"))
        compose.onNodeWithText("Service address").performScrollTo().performTextInput("http://127.0.0.1:${service.localPort}/v1")
        compose.onNodeWithText("Model").performScrollTo().performTextInput("household-small")
        compose.onNodeWithText("API key").performScrollTo().performTextInput("sk-maple-7c19")
        compose.onNodeWithText("Save").performScrollTo().performClick()
        waitFor("Uses your own AI service.")
        compose.onNodeWithText("Overview").performClick()
        waitFor(INSIGHT, 60_000)
        screenshot("insight")
        compose.onNodeWithText("Open").performClick()
        compose.waitUntil(timeoutMillis = 15_000) {
            compose.onAllNodesWithText(INSIGHT).fetchSemanticsNodes().isEmpty()
        }
        compose.onAllNodesWithText("Funds").fetchSemanticsNodes().let { check(it.size >= 2) { "the Funds page is not open" } }
        compose.onNodeWithText("More").performClick()
        compose.onNodeWithText("Assistant").performClick()
        compose.onNodeWithText("Ask about your books").performTextInput("Record the 25.00 gift from Grandma Ruth")
        compose.onNodeWithText("Send").performClick()
        waitFor(ANSWER, 60_000)
        waitFor("Changes to save")
        screenshot("assistant")
        compose.onNodeWithText("Save changes").performClick()
        waitFor("Saved", 30_000)
        check(compose.onAllNodesWithText("Changes to save").fetchSemanticsNodes().isEmpty()) { "the proposal is still open" }
        service.close()
    }

    /** A stand-in OpenAI-compatible service on a loopback port. */
    private fun fakeService(): ServerSocket {
        val server = ServerSocket(0, 8, java.net.InetAddress.getLoopbackAddress())
        thread(isDaemon = true) {
            while (!server.isClosed) {
                val socket = try { server.accept() } catch (_: Exception) { break }
                socket.use {
                    val input = it.getInputStream().bufferedReader()
                    var length = 0
                    while (true) {
                        val line = input.readLine() ?: break
                        if (line.isEmpty()) break
                        if (line.lowercase().startsWith("content-length:")) length = line.substringAfter(':').trim().toInt()
                    }
                    val body = CharArray(length).also { chars -> var read = 0; while (read < length) read += input.read(chars, read, length - read) }
                    val asked = org.json.JSONObject(String(body))
                    val (type, reply) = if (asked.optBoolean("stream")) "text/event-stream" to events(asked)
                    else {
                        val content = org.json.JSONObject().put("insights", org.json.JSONArray().put(org.json.JSONObject()
                            .put("kind", "suggestion").put("message", INSIGHT)
                            .put("link", org.json.JSONObject().put("page", "funds")))).toString()
                        "application/json" to org.json.JSONObject().put("choices", org.json.JSONArray().put(org.json.JSONObject()
                            .put("message", org.json.JSONObject().put("role", "assistant").put("content", content)))).toString()
                    }
                    val bytes = reply.toByteArray()
                    it.getOutputStream().apply {
                        write("HTTP/1.1 200 OK\r\nContent-Type: $type\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                        write(bytes)
                        flush()
                    }
                }
            }
        }
        return server
    }

    /** The chat streams: it proposes a gift, then answers once it has the check. */
    private fun events(asked: org.json.JSONObject): String {
        val messages = asked.getJSONArray("messages")
        val proposed = (0 until messages.length()).any { messages.getJSONObject(it).optString("role") == "tool" }
        val gift = org.json.JSONObject().put("date", "2026-12-05").put("description", "Grandma Ruth | Birthday gift")
            .put("postings", org.json.JSONArray()
                .put(org.json.JSONObject().put("account", "expenses:food:groceries").put("amount", "25.00"))
                .put(org.json.JSONObject().put("account", "income:gifts")))
            .put("new_accounts", org.json.JSONArray().put("expenses:food:groceries").put("income:gifts"))
        val deltas = if (proposed) ANSWER.chunked(12).map { org.json.JSONObject().put("content", it) }
        else listOf(org.json.JSONObject().put("tool_calls", org.json.JSONArray().put(org.json.JSONObject()
            .put("index", 0).put("id", "call_gift").put("function", org.json.JSONObject()
                .put("name", "propose_add_transaction").put("arguments", gift.toString())))))
        return deltas.joinToString("") { "data: ${org.json.JSONObject().put("choices", org.json.JSONArray().put(org.json.JSONObject().put("delta", it)))}\n\n" } +
            "data: [DONE]\n\n"
    }

    private fun screenshot(screen: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val bitmap = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        File(instrumentation.targetContext.filesDir, "$screen.png").outputStream().use {
            check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
    }

    private fun waitFor(text: String, timeout: Long = 15_000) {
        compose.waitUntil(timeoutMillis = timeout) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private companion object {
        const val INSIGHT = "Set money aside for the winter heating bill."
        const val ANSWER = "I can record the 25.00 USD gift. Select Save changes to record it."
    }
}
