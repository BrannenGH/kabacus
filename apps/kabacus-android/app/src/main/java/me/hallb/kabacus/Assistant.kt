// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.time.YearMonth
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** The AI assistant's state. Its requests run beside the books' own, so a slow service never blocks the app. */
internal class Assistant(
    private val scope: CoroutineScope,
    private val request: suspend (String, String, JSONObject?) -> JSONObject,
) {
    var settings by mutableStateOf<JSONObject?>(null)
        private set
    var insights by mutableStateOf<List<JSONObject>>(emptyList())
        private set
    var dismissed by mutableStateOf(setOf<String>())
    var messages by mutableStateOf<List<JSONObject>>(emptyList())
        private set
    var suggestions by mutableStateOf<Map<String, JSONObject>>(emptyMap())
        private set
    var working by mutableStateOf(false)
        private set
    var problem by mutableStateOf("")
        private set
    /** The answer so far, while the service sends it. */
    var partial by mutableStateOf("")
        private set
    /** Changes the chat proposes; they are written only when the person saves them. */
    var proposal by mutableStateOf<JSONObject?>(null)
        private set
    var notice by mutableStateOf("")
        private set
    val available get() = settings?.optBoolean("available") == true

    fun reset() {
        settings = null
        insights = emptyList()
        dismissed = emptySet()
        messages = emptyList()
        suggestions = emptyMap()
        problem = ""
        partial = ""
        proposal = null
        notice = ""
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
        settings = request("PUT", "/ai/settings", body)
        insights = emptyList()
    }

    fun clear() = launch {
        settings = request("DELETE", "/ai/settings", null)
        insights = emptyList()
    }

    fun loadInsights() {
        if (working) return
        working = true
        scope.launch {
            try {
                val current = settings ?: request("GET", "/ai/settings", null).also { settings = it }
                if (current.optBoolean("available")) {
                    val language = Locale.getDefault().toLanguageTag().replace('-', '_')
                    insights = request("GET", "/ai/insights?language=$language", null).rows("insights")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The banners are optional: the overview shows without them.
            } finally {
                working = false
            }
        }
    }

    fun ask(question: String) = launch {
        messages = messages + obj("role" to "user", "content" to question)
        proposal = null
        notice = ""
        val id = java.util.UUID.randomUUID().toString()
        val poll = scope.launch {
            while (true) {
                delay(400)
                runCatching { request("GET", "/ai/chat/progress?id=$id", null) }.getOrNull()
                    ?.str("text")?.takeIf { it.isNotEmpty() }?.let { partial = it }
            }
        }
        try {
            val reply = request("POST", "/ai/chat", obj("messages" to JSONArray(messages), "stream_id" to id))
            messages = messages + checkNotNull(reply.optJSONObject("message"))
            proposal = reply.optJSONObject("proposal")
        } finally {
            poll.cancel()
            partial = ""
        }
    }

    fun saveProposal(saved: () -> Unit) = launch {
        val changes = proposal ?: return@launch
        request("POST", "/batch", obj("head" to changes.str("head"), "ops" to changes.optJSONArray("ops"), "dry_run" to false))
        proposal = null
        notice = "Saved"
        saved()
    }

    fun discardProposal() {
        proposal = null
    }

    fun newConversation() {
        messages = emptyList()
        problem = ""
        proposal = null
        notice = ""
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

@Composable
internal fun Insights(model: BooksModel) {
    val ai = model.ai
    ai.insights.filterNot { it.str("message") in ai.dismissed }.forEach { insight ->
        val warning = insight.str("kind") == "warning"
        val colors = MaterialTheme.colorScheme
        Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(
            containerColor = if (warning) colors.errorContainer else colors.secondaryContainer)) {
            Column(Modifier.padding(start = 16.dp, top = 12.dp, end = 8.dp)) {
                Text(insight.str("message"))
                Row(Modifier.align(Alignment.End)) {
                    TextButton(onClick = { ai.dismissed = ai.dismissed + insight.str("message") }) { Text("Dismiss") }
                    TextButton(onClick = { model.openInsight(insight.optJSONObject("link") ?: JSONObject()) },
                        enabled = !model.busy) { Text("Open") }
                }
            }
        }
    }
}

@Composable
internal fun AssistantChat(model: BooksModel) {
    val ai = model.ai
    LaunchedEffect(Unit) { if (ai.settings == null) ai.load() }
    var question by rememberSaveable { mutableStateOf("") }
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (ai.settings != null && !ai.available) {
            Text("Set up the AI assistant in Settings to use this")
            Button(onClick = { model.go(Page("settings", "Settings")) }) { Text("Settings") }
            return@Column
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(ai.messages) { message ->
                val asked = message.str("role") == "user"
                Card(Modifier.fillMaxWidth(0.9f), colors = CardDefaults.cardColors(containerColor =
                    if (asked) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant)) {
                    Text(message.str("content"), Modifier.padding(12.dp))
                }
            }
        }
        if (ai.partial.isNotEmpty()) Text(ai.partial, Modifier.padding(horizontal = 12.dp))
        if (ai.working) LinearProgressIndicator(Modifier.fillMaxWidth())
        ai.proposal?.let { proposal ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Heading("Changes to save")
                    proposal.rows("balance_changes").forEach { change ->
                        Text("${change.str("account")}: ${change.optJSONObject("before")?.str("formatted").orEmpty()} to " +
                            change.optJSONObject("after")?.str("formatted").orEmpty())
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { ai.saveProposal(model::reload) }, enabled = !ai.working) { Text("Save changes") }
                        TextButton(onClick = ai::discardProposal, enabled = !ai.working) { Text("Discard") }
                    }
                }
            }
        }
        if (ai.notice.isNotEmpty()) Text(ai.notice, color = MaterialTheme.colorScheme.primary)
        if (ai.problem.isNotEmpty()) Text(ai.problem, color = MaterialTheme.colorScheme.error)
        Text("Kabacus sends data from your books to this service.", style = MaterialTheme.typography.bodySmall)
        OutlinedTextField(question, { question = it }, label = { Text("Ask about your books") },
            modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { ai.ask(question.trim()); question = "" },
                enabled = question.isNotBlank() && !ai.working && ai.available) { Text("Send") }
            TextButton(onClick = ai::newConversation, enabled = ai.messages.isNotEmpty() && !ai.working) {
                Text("New conversation")
            }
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
