// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.net.ServerSocket
import kotlin.concurrent.thread
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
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
        // The app may still be opening the books an earlier test left open.
        val newBooks = hasText("New books") and isEnabled()
        val openWorkspace = hasText("More") and isEnabled()
        compose.waitUntil(timeoutMillis = 15_000) {
            compose.onAllNodes(newBooks or openWorkspace).fetchSemanticsNodes().isNotEmpty()
        }
        if (compose.onAllNodes(openWorkspace).fetchSemanticsNodes().isNotEmpty()) {
            compose.onNodeWithText("More").performClick()
            compose.onNode(hasScrollAction()).performScrollToNode(hasText("Settings"))
            compose.onNodeWithText("Settings").performClick()
            compose.onNodeWithText("Close books").performClick()
            compose.waitUntil(timeoutMillis = 15_000) {
                compose.onAllNodes(newBooks).fetchSemanticsNodes().isNotEmpty()
            }
        }
        compose.onNode(newBooks).performClick()
        compose.onNodeWithText("Book name").performTextInput(name)
        compose.onNodeWithText("First bank account").performTextInput("Community checking")
        compose.onNodeWithText("Create").performClick()
        waitFor("In your pocket")
    }

    @Test fun newBooksShowAccountsThroughRust() {
        newBooks("Garden household")
        compose.onNodeWithText("Garden household").assertIsDisplayed()
        compose.onNodeWithText("Available to spend").assertIsDisplayed()
        screenshot("overview")
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Satchels"))
        compose.onNode(hasText("Satchels") and hasAnyAncestor(hasScrollAction())).assertIsDisplayed()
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
        waitFor("Opening")
        compose.onNodeWithText("Report").performClick()
        compose.onNodeWithText("Income statement").performClick()
        waitFor("Net income")
        compose.onNodeWithText("Net income").assertIsDisplayed()

        compose.onNodeWithText("More").performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Settings"))
        compose.onNodeWithText("Settings").performClick()
        compose.onNodeWithText("Close books").performClick()
        waitFor("New books")
        compose.onNodeWithText("Garden household").performClick()
        waitFor("In your pocket")
    }

    @Test fun theAssistantOpensAnInsightAndRecordsAChange() {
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
        waitFor("Money I’ve Set Aside")
        compose.onNode(hasText("Put In") or hasText("Put money in a satchel")).assertIsDisplayed()
        compose.onNode(hasText("New") or hasText("Make a new satchel")).assertIsDisplayed()
        compose.onNodeWithText("More").performClick()
        compose.onNode(hasText("Assistant") and hasAnyAncestor(hasScrollAction())).performClick()
        compose.onNodeWithText("Attach file").assertIsEnabled()
        compose.onNodeWithText("Ask about your books").performTextInput("Record the 25.00 gift from Grandma Ruth")
        compose.onNodeWithText("Send").performClick()
        waitFor(ASKED, 60_000)
        screenshot("assistant")
        compose.onNodeWithText("Ask about your books").performTextInput("Yes")
        compose.onNodeWithText("Send").performClick()
        waitFor(ANSWER, 60_000)
        check(saved.size == 2 && saved[0].optBoolean("dry_run") && !saved[1].optBoolean("dry_run") && !saved[1].has("error")) {
            "the chat did not preview and then save the gift: $saved"
        }
        compose.onNodeWithText("Ask about your books").performTextInput(BALANCE_QUESTION)
        compose.onNodeWithText("Send").performClick()
        compose.waitUntil(timeoutMillis = 15_000) {
            compose.onAllNodesWithText("The AI service returned an error", substring = true).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText(BALANCE_QUESTION).assertIsDisplayed()
        compose.onNode(hasText("Send") and isEnabled()).performClick()
        waitFor(BALANCE_REPLY)
        service.close()
    }

    /** A stand-in OpenAI-compatible service on a loopback port. */
    private fun fakeService(): ServerSocket {
        // Android's getLoopbackAddress() is ::1, and the app is given 127.0.0.1.
        val server = ServerSocket(0, 8, java.net.InetAddress.getByName("127.0.0.1"))
        thread(isDaemon = true) {
            var rejectBalanceQuestion = true
            while (!server.isClosed) {
                val socket = try { server.accept() } catch (_: Exception) { break }
                socket.use {
                    // Content-Length counts bytes, and the tools' descriptions are not all ASCII.
                    val input = it.getInputStream().buffered()
                    fun line() = generateSequence { input.read().takeIf { b -> b >= 0 && b != '\n'.code } }
                        .map { b -> b.toByte() }.toList().toByteArray().toString(Charsets.UTF_8).trimEnd('\r')
                    var length = 0
                    while (true) {
                        val header = line()
                        if (header.isEmpty()) break
                        if (header.lowercase().startsWith("content-length:")) length = header.substringAfter(':').trim().toInt()
                    }
                    val body = ByteArray(length).also { bytes -> var read = 0; while (read < length) read += input.read(bytes, read, length - read).also { n -> check(n >= 0) } }
                    val asked = org.json.JSONObject(String(body, Charsets.UTF_8))
                    val messages = asked.getJSONArray("messages")
                    val balanceQuestion = asked.optBoolean("stream") &&
                        messages.getJSONObject(messages.length() - 1).optString("content") == BALANCE_QUESTION
                    if (balanceQuestion && rejectBalanceQuestion) {
                        rejectBalanceQuestion = false
                        it.getOutputStream().apply {
                            write("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                            flush()
                        }
                        return@use
                    }
                    val (type, reply) = if (balanceQuestion) {
                        "text/event-stream" to streamEvent(org.json.JSONObject().put("content", BALANCE_REPLY))
                    } else if (asked.optBoolean("stream")) "text/event-stream" to events(asked)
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

    /** What the books' tools answered the fake service's add_transaction calls. */
    private val saved = java.util.Collections.synchronizedList(mutableListOf<org.json.JSONObject>())

    /**
     * The chat streams and uses the books' tools: it reads the head, previews the gift and
     * asks; after "Yes" it saves the gift.
     */
    private fun events(asked: org.json.JSONObject): String {
        val messages = asked.getJSONArray("messages")
        val all = (0 until messages.length()).map { messages.getJSONObject(it) }
        val tools = all.filter { it.optString("role") == "tool" }
        val saving = all.last { it.optString("role") == "user" }.optString("content") == "Yes"
        fun call(name: String, arguments: org.json.JSONObject) = org.json.JSONObject().put("tool_calls",
            org.json.JSONArray().put(org.json.JSONObject().put("index", 0).put("id", "call_$name")
                .put("function", org.json.JSONObject().put("name", name).put("arguments", arguments.toString()))))
        val delta = when (tools.size) {
            0 -> call("get_version", org.json.JSONObject())
            1 -> call("add_transaction", org.json.JSONObject()
                .put("head", org.json.JSONObject(tools[0].getString("content")).optString("head"))
                .put("dry_run", !saving).put("date", "2026-12-05").put("description", "Grandma Ruth | Birthday gift")
                .put("postings", org.json.JSONArray()
                    .put(org.json.JSONObject().put("account", "expenses:food:groceries").put("amount", "25.00"))
                    .put(org.json.JSONObject().put("account", "income:gifts")))
                .put("new_accounts", org.json.JSONArray().put("expenses:food:groceries").put("income:gifts")))
            else -> {
                saved.add(org.json.JSONObject(tools[1].getString("content")))
                org.json.JSONObject().put("content", if (saving) ANSWER else ASKED)
            }
        }
        return streamEvent(delta)
    }

    private fun streamEvent(delta: org.json.JSONObject): String =
        "data: ${org.json.JSONObject().put("choices", org.json.JSONArray().put(org.json.JSONObject().put("delta", delta)))}\n\ndata: [DONE]\n\n"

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
        const val ASKED = "This records the 25.00 USD gift from Grandma Ruth. Save it?"
        const val ANSWER = "I saved the 25.00 USD gift."
        const val BALANCE_QUESTION = "What is the balance at Cedar Bank?"
        const val BALANCE_REPLY = "Cedar Bank has a balance of 25.00 USD."
    }
}
