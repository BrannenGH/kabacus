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
import org.json.JSONArray
import org.json.JSONObject

internal data class StatementImport(
    val account: String,
    val body: JSONObject,
    val head: String = "",
    val result: JSONObject = JSONObject(),
    val approved: String = "",
)

@Composable
internal fun StatementReview(model: BooksModel, state: StatementImport) {
    val inspection = state.result.optJSONObject("csv")
    val statements = state.result.rows("statements")
    val counts = state.result.optJSONObject("counts")
    val proposed = state.result.rows("warnings").firstOrNull { it.str("code") == "new_commodity" }?.str("commodity").orEmpty()
    val symbols = state.result.optJSONArray("commodities") ?: JSONArray()
    val units = List(symbols.length()) { symbols.getString(it) to symbols.getString(it) }
    val ai = model.ai
    LaunchedEffect(Unit) { if (ai.settings == null) ai.load() }
    fun update(key: String, value: Any) =
        model.updateStatement(state.copy(body = JSONObject(state.body.toString()).put(key, value)))
    LazyColumn(Modifier.widthIn(max = 720.dp).fillMaxWidth(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item { Heading(state.body.str("filename")) }
        if (inspection != null) {
            item {
                val default = inspection.optJSONObject("mapping") ?: obj("header" to inspection.optBoolean("header"),
                    "delimiter" to inspection.str("delimiter"))
                val mapping = state.body.optJSONObject("mapping") ?: default
                fun map(key: String, value: Any) = update("mapping", JSONObject(mapping.toString()).put(key, value))
                val columns = inspection.optJSONArray("columns") ?: JSONArray()
                val choices = List(columns.length()) { index -> index.toString() to columns.getString(index) }
                Choice("Currency", mapping.str("commodity"), units) {
                    update("mapping", JSONObject(mapping.toString()).put("commodity", it).apply { remove("commodity_column") })
                }
                Choice("Currency column", if (mapping.isNull("commodity_column")) "" else mapping.str("commodity_column"), choices) {
                    update("mapping", JSONObject(mapping.toString()).put("commodity_column", it.toInt()).apply { remove("commodity") })
                }
                Choice("Date column", mapping.str("date"), choices) { map("date", it.toInt()) }
                val description = mapping.optJSONArray("description")?.optInt(0, -1)?.toString().orEmpty()
                Choice("Description column", description, choices) { map("description", JSONArray(listOf(it.toInt()))) }
                var splitAmounts by rememberSaveable { mutableStateOf(mapping.has("debit") && !mapping.has("amount")) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(splitAmounts, {
                        splitAmounts = it
                        val next = JSONObject(mapping.toString())
                        if (it) next.remove("amount") else {
                            next.remove("debit")
                            next.remove("credit")
                        }
                        update("mapping", next)
                    })
                    Text("Separate debit and credit columns")
                }
                if (splitAmounts) {
                    Choice("Debit column", mapping.str("debit"), choices) { map("debit", it.toInt()) }
                    Choice("Credit column", mapping.str("credit"), choices) { map("credit", it.toInt()) }
                } else {
                    Choice("Amount column", mapping.str("amount"), choices) { map("amount", it.toInt()) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(mapping.optBoolean("invert"), { map("invert", it) })
                        Text("Reverse amount signs")
                    }
                }
                Choice("Date format", mapping.str("date_format"), listOf("" to "Detect automatically",
                    "%Y-%m-%d" to "YYYY-MM-DD", "%m/%d/%Y" to "MM/DD/YYYY",
                    "%d/%m/%Y" to "DD/MM/YYYY", "%d.%m.%Y" to "DD.MM.YYYY")) {
                    map("date_format", if (it.isEmpty()) JSONObject.NULL else it)
                }
                if (!state.body.has("mapping") && inspection.optJSONObject("mapping") != null) {
                    TextButton(onClick = { update("mapping", default) }) { Text("Use detected columns") }
                }
            }
        }
        if (statements.isNotEmpty()) {
            item {
                Choice("Statement", state.body.str("statement"), statements.map {
                    it.str("statement") to listOf(it.str("account"), it.str("currency")).filter(String::isNotEmpty).joinToString(" · ")
                }) { update("statement", it.toInt()) }
            }
        }
        if (inspection == null && units.isNotEmpty()) item {
            Choice("Currency", state.body.str("commodity"), units) {
                if (it != state.body.str("commodity")) update("commodity", it)
            }
        }
        if (proposed.isNotEmpty()) item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(state.approved == proposed, { model.approveUnit(if (it) proposed else "") })
                Text("Add $proposed")
            }
        }
        if (counts != null) {
            item {
                Entry("New transactions", amount = counts.str("new"))
                Entry("Matched", amount = counts.str("matched"))
                Entry("Already imported", amount = counts.str("duplicate"))
                Entry("Skipped", amount = counts.str("skipped"))
            }
            items(state.result.rows("warnings")) { warning ->
                Text(warning.str("message"), color = MaterialTheme.colorScheme.error)
            }
            items(state.result.rows("rows")) { row ->
                Entry(row.str("description"), row.str("date"), row.str("amount") + " " + row.str("commodity"))
                val decisions = state.body.rows("decisions")
                val id = row.str("import_id")
                ImportAction(row, decisions, ai.suggestions[id]) { action ->
                    update("decisions", JSONArray(decisions.filterNot { it.str("import_id") == id } + importDecision(id, action)))
                }
            }
        }
        item {
            if (ai.available && counts != null && counts.optInt("new") > 0) {
                OutlinedButton(onClick = { ai.suggest(state.account, state.result.rows("rows")) }, enabled = !ai.working) {
                    Text("Suggest categories")
                }
            }
            if (ai.problem.isNotEmpty()) Text(ai.problem, color = MaterialTheme.colorScheme.error)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = model::reviewStatement, enabled = !model.busy) { Text("Review") }
                OutlinedButton(onClick = model::saveStatement, enabled = !model.busy && state.head.isNotEmpty()
                    && counts != null && state.approved == proposed && state.result.rows("warnings").none { it.str("code") == "missing_commodity" } && counts.optInt("new") + counts.optInt("matched") > 0) { Text("Save") }
            }
        }
    }
}


internal fun importDecision(id: String, action: String): JSONObject =
    obj("import_id" to id, "action" to action.substringBefore(':')).apply {
        val detail = action.substringAfter(':', "")
        if (action.startsWith("add:")) put("category", detail)
        else detail.toLongOrNull()?.let { put("transaction", it) }
    }

@Composable
internal fun ImportAction(row: JSONObject, decisions: List<JSONObject>, suggestion: JSONObject? = null, decide: (String) -> Unit) {
    val candidates = row.optJSONArray("candidates") ?: JSONArray()
    val current = decisions.firstOrNull { it.str("import_id") == row.str("import_id") }
    val selected = current?.let {
        when {
            it.str("action") == "match" -> "match:${it.str("transaction")}"
            it.str("action") == "add" && it.str("category").isNotEmpty() -> "add:${it.str("category")}"
            else -> it.str("action")
        }
    }.orEmpty()
    val choices = listOf("" to "Automatic") + List(candidates.length()) {
        val transaction = candidates.getString(it)
        "match:$transaction" to "Match transaction $transaction"
    } + listOfNotNull(suggestion?.let { "add:${it.str("category")}" to "Import as ${it.str("name")}" }) +
        listOf("add" to "Import as new", "skip" to "Skip")
    Choice("Action", selected, choices.filter { it.first.isNotEmpty() || selected.isEmpty() }) {
        if (it.isNotEmpty()) decide(it)
    }
}
