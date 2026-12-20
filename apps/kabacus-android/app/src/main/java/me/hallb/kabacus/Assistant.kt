// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.time.YearMonth
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** The AI assistant's state. Its requests run beside the books' own, so a slow service never blocks the app. */
internal class Assistant(
    private val scope: CoroutineScope,
    private val request: suspend (String, String, JSONObject?) -> JSONObject,
    private val read: suspend (Uri) -> JSONObject,
) {
    var settings by mutableStateOf<JSONObject?>(null)
        private set
    var insights by mutableStateOf<List<JSONObject>>(emptyList())
        private set
    var dismissed by mutableStateOf(setOf<String>())
    var messages by mutableStateOf<List<JSONObject>>(emptyList())
        private set
    /** Files to send with the next question. */
    var files by mutableStateOf<List<JSONObject>>(emptyList())
    var suggestions by mutableStateOf<Map<String, JSONObject>>(emptyMap())
        private set
    var working by mutableStateOf(false)
        private set
    var problem by mutableStateOf("")
        private set
    /** The answer so far, while the service sends it. */
    var partial by mutableStateOf("")
        private set
    val available get() = settings?.optBoolean("available") == true

    private var insightJob: Job? = null

    fun reset() {
        insightJob?.cancel()
        settings = null
        insights = emptyList()
        dismissed = emptySet()
        messages = emptyList()
        files = emptyList()
        suggestions = emptyMap()
        problem = ""
        partial = ""
    }

    private fun launch(block: suspend () -> Unit) {
        if (working) return
        working = true
        problem = ""
        scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                problem = e.message.orEmpty()
            } finally {
                working = false
            }
        }
    }

    fun load() = launch { settings = request("GET", "/ai/settings", null) }

    fun save(enabled: Boolean, baseUrl: String, model: String, key: String) = launch {
        val body = obj("enabled" to if (enabled) null else false,
            "base_url" to baseUrl.trim().ifEmpty { null }, "model" to model.trim().ifEmpty { null })
        if (key.isNotEmpty()) body.put("api_key", key)
        insightJob?.cancel()
        settings = request("PUT", "/ai/settings", body)
        insights = emptyList()
    }

    fun clear() = launch {
        insightJob?.cancel()
        settings = request("DELETE", "/ai/settings", null)
        insights = emptyList()
    }

    fun loadInsights() {
        if (insightJob?.isActive == true) return
        insightJob = scope.launch {
            try {
                val current = request("GET", "/ai/settings", null)
                if (current.optBoolean("available")) {
                    val language = Locale.getDefault().toLanguageTag().replace('-', '_')
                    insights = request("GET", "/ai/insights?language=$language", null).rows("insights")
                } else insights = emptyList()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // A failed check leaves the last suggestions available.
            }
        }
    }

    /** Asks the chat, which has the same tools as MCP; [changed] runs when it changed the books. */
    fun attach(uris: List<Uri>) = launch {
        files = (files + uris.map { read(it) }).take(4)
    }

    fun ask(question: String, changed: () -> Unit, restoreDraft: () -> Unit) = launch {
        val attachments = files
        val message = obj("role" to "user", "content" to question)
        if (attachments.isNotEmpty()) message.put("attachments", JSONArray(attachments))
        messages = messages + message
        files = emptyList()
        val id = java.util.UUID.randomUUID().toString()
        val poll = scope.launch {
            while (true) {
                delay(400)
                runCatching { request("GET", "/ai/chat/progress?id=$id", null) }.getOrNull()
                    ?.str("text")?.takeIf { it.isNotEmpty() }?.let { partial = it }
            }
        }
        val reply = try {
            val reply = request("POST", "/ai/chat", obj("messages" to JSONArray(messages), "stream_id" to id))
            messages = messages + checkNotNull(reply.optJSONObject("message"))
            reply
        } catch (e: Exception) {
            messages = messages.dropLast(1)
            files = attachments
            restoreDraft()
            throw e
        } finally {
            poll.cancel()
            partial = ""
        }
        if (reply.optBoolean("changed")) changed()
    }

    fun newConversation() {
        messages = emptyList()
        files = emptyList()
        problem = ""
    }

    fun suggest(account: String, rows: List<JSONObject>) = launch {
        val asked = JSONArray(rows.filter { it.str("outcome") == "new" }.map {
            obj("import_id" to it.str("import_id"), "date" to it.str("date"),
                "amount" to it.str("amount"), "description" to it.str("description"))
        })
        val path = "/accounts/${java.net.URLEncoder.encode(account, "UTF-8").replace("+", "%20")}/import/suggestions"
        suggestions = suggestions + request("POST", path, obj("rows" to asked)).rows("suggestions").associateBy { it.str("import_id") }
    }
}

/** Open the page an insight is about. */
internal fun BooksModel.openInsight(link: JSONObject) {
    val target = link.str("target")
    when (link.str("page")) {
        "account", "import" -> go(Page("register", target.substringAfterLast(':'), obj("account" to target)))
        "transaction" -> edit(target)
        "funds" -> go(Page("funds", "Funds"), root = true)
        "cards" -> go(Page("cards", "Cards"))
        "recurring" -> go(Page("recurring", "Recurring"))
        "reports" -> go(Page("report", "Reports", reportArgs("cash_flow", YearMonth.now(), principal = true)))
        "people" -> go(Page("people", "People"))
        "bank" -> go(Page("bank", "Bank connections"))
    }
}

internal fun BooksModel.pageInsight(): JSONObject? = ai.insights.firstOrNull { item ->
    val link = item.optJSONObject("link") ?: return@firstOrNull false
    val destination = link.str("page")
    val account = page.args.str("account")
    item.str("message") !in ai.dismissed && when (page.view) {
        "overview" -> true
        "register" -> when (destination) {
            "account", "import" -> account.isEmpty() || account == link.str("target")
            "transaction" -> account.isEmpty()
            else -> false
        }
        "report" -> destination == "reports"
        else -> page.view == destination
    }
}

@Composable
internal fun Insights(model: BooksModel, insight: JSONObject) {
    val link = insight.optJSONObject("link") ?: return
    val onTargetPage = model.page.view == link.str("page") ||
        (model.page.view == "report" && link.str("page") == "reports")
    val ai = model.ai
    val warning = insight.str("kind") == "warning"
    val colors = MaterialTheme.colorScheme
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(
        containerColor = if (warning) colors.errorContainer else colors.secondaryContainer)) {
        Column(Modifier.padding(start = 16.dp, top = 12.dp, end = 8.dp)) {
            Text(insight.str("message"))
            Row(Modifier.align(Alignment.End)) {
                TextButton(onClick = { ai.dismissed = ai.dismissed + insight.str("message") }) { Text("Dismiss") }
                TextButton(onClick = {
                    if (onTargetPage) model.go(Page("assistant", "Assistant"))
                    else model.openInsight(link)
                }, enabled = !model.busy) { Text(if (onTargetPage) "Assistant" else "Open") }
            }
        }
    }
}

/** One height for every control in the chat, the touch target on a phone. */
private val Control = 48.dp

@Composable
internal fun AssistantChat(model: BooksModel) {
    val ai = model.ai
    LaunchedEffect(Unit) { if (ai.settings == null) ai.load() }
    var question by rememberSaveable { mutableStateOf("") }
    val focus = LocalFocusManager.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { ai.attach(it) }
    val list = rememberLazyListState()
    // The newest message stays in view, also on a small screen with the keyboard open.
    LaunchedEffect(ai.messages.size) { list.scrollToItem(ai.messages.size) }
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (ai.settings == null) {
            if (ai.working) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            } else {
                if (ai.problem.isNotEmpty()) Text(ai.problem, color = MaterialTheme.colorScheme.error)
                Button(onClick = ai::load) { Text("Retry") }
            }
            return@Column
        }
        if (!ai.available) {
            Text("Set up the AI assistant in Settings to use this")
            Button(onClick = { model.go(Page("settings", "Settings")) }, Modifier.heightIn(min = Control)) { Text("Settings") }
            return@Column
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                Row(Modifier.fillMaxWidth().heightIn(min = Control), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Kabacus sends data from your books to this service.", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    if (ai.messages.isNotEmpty()) TextButton(onClick = ai::newConversation, enabled = !ai.working,
                        modifier = Modifier.heightIn(min = Control)) { Text("New conversation") }
                }
            }
            items(ai.messages) { message ->
                val asked = message.str("role") == "user"
                Box(Modifier.fillMaxWidth(), contentAlignment = if (asked) Alignment.CenterEnd else Alignment.CenterStart) {
                    Card(Modifier.fillMaxWidth(0.88f).wrapContentWidth(if (asked) Alignment.End else Alignment.Start),
                        colors = CardDefaults.cardColors(containerColor =
                            if (asked) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant)) {
                        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (message.str("content").isNotEmpty()) Text(message.str("content"))
                            message.rows("attachments").forEach { file ->
                                AssistChip(onClick = {}, enabled = false, label = { Text(file.str("filename")) })
                            }
                        }
                    }
                }
            }
        }
        if (ai.partial.isNotEmpty()) Text(ai.partial, Modifier.padding(horizontal = 14.dp))
        if (ai.working) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (ai.problem.isNotEmpty()) Text(ai.problem, color = MaterialTheme.colorScheme.error)
        HorizontalDivider()
        if (ai.files.isNotEmpty()) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ai.files.forEachIndexed { index, file ->
                InputChip(selected = false, onClick = { ai.files = ai.files.filterIndexed { i, _ -> i != index } },
                    label = { Text(file.str("filename")) },
                    trailingIcon = { Text("✕", Modifier.semantics { contentDescription = "Remove ${file.str("filename")}" }) })
            }
        }
        OutlinedTextField(question, { question = it }, label = { Text("Ask about your books") }, readOnly = ai.working,
            modifier = Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = { picker.launch(arrayOf("text/*", "image/png", "image/jpeg", "image/webp", "image/gif", "application/octet-stream")) },
                enabled = !ai.working && ai.files.size < 4, modifier = Modifier.heightIn(min = Control).widthIn(min = 112.dp)) {
                Text("Attach file")
            }
            Button(onClick = {
                val draft = question
                focus.clearFocus()
                question = ""
                ai.ask(draft.trim(), model::reload) { question = draft }
            },
                enabled = (question.isNotBlank() || ai.files.isNotEmpty()) && !ai.working && ai.available,
                modifier = Modifier.heightIn(min = Control).widthIn(min = 112.dp)) { Text("Send") }
        }
    }
}

@Composable
internal fun AiSettings(model: BooksModel) {
    val ai = model.ai
    LaunchedEffect(Unit) { if (ai.settings == null) ai.load() }
    val current = ai.settings ?: return
    val user = current.optJSONObject("user") ?: JSONObject()
    var enabled by rememberSaveable(current.toString()) { mutableStateOf(user.optBoolean("enabled", true)) }
    var baseUrl by rememberSaveable(current.toString()) { mutableStateOf(user.str("base_url")) }
    var name by rememberSaveable(current.toString()) { mutableStateOf(user.str("model")) }
    var key by rememberSaveable(current.toString()) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Heading("AI assistant")
        Text(when {
            !current.optBoolean("available") -> "The AI assistant is off."
            current.str("source") == "user" -> "Uses your own AI service."
            else -> "Uses the server's AI service."
        })
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(enabled, { enabled = it })
            Text("Use the AI assistant")
        }
        Field("Service address", baseUrl, { baseUrl = it }, androidx.compose.ui.text.input.KeyboardType.Uri)
        Field("Model", name, { name = it })
        OutlinedTextField(key, { key = it }, label = { Text("API key") }, singleLine = true,
            visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
            supportingText = if (user.optBoolean("api_key_set")) ({ Text("A key is saved") }) else null,
            modifier = Modifier.fillMaxWidth())
        Text("Kabacus sends data from your books to this service.", style = MaterialTheme.typography.bodySmall)
        if (ai.problem.isNotEmpty()) Text(ai.problem, color = MaterialTheme.colorScheme.error)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { ai.save(enabled, baseUrl, name, key) }, enabled = !ai.working) { Text("Save") }
            if (current.optJSONObject("server")?.optBoolean("available") == true) {
                TextButton(onClick = ai::clear, enabled = !ai.working) { Text("Use the server's AI service") }
            }
        }
    }
}
