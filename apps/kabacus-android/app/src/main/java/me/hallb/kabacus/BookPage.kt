// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth

private fun Any?.objects(): List<JSONObject> = (this as? JSONArray)?.let { array ->
    List(array.length()) { array.optJSONObject(it) }.filterNotNull()
}.orEmpty()

@Composable
internal fun BookPage(model: BooksModel, saveCopy: () -> Unit) {
    val page = model.page
    val statementFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
        if (it != null) model.readStatement(it, page.args.str("account"))
    }
    val data = model.data as? JSONObject ?: JSONObject()
    val rows = model.data.objects()
    fun register(id: String, name: String) {
        model.go(Page("register", name, obj("account" to id)))
    }
    fun report(kind: String, title: String, month: YearMonth = YearMonth.now(), root: Boolean = false) {
        model.go(Page("report", title, obj("kind" to kind, "year" to month.year, "month" to month.monthValue)), root)
    }
    if (page.view == "bank") {
        BankConnections(model, data)
        return
    }
    LazyColumn(
        Modifier.widthIn(max = 840.dp).fillMaxWidth(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 90.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (model.data == null && page.view !in setOf("more", "settings")) return@LazyColumn
        when (page.view) {
            "overview" -> {
                item {
                    ElevatedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(model.book, style = MaterialTheme.typography.labelLarge)
                            Text("Cash on hand", style = MaterialTheme.typography.titleMedium)
                            Text(data.money("cash_on_hand"), style = MaterialTheme.typography.displaySmall)
                            val change = data.money("change")
                            if (change.isNotEmpty()) Text("$change since ${data.str("compare_to")}")
                            Text("Money on hand  ${data.money("money_on_hand")}")
                            Text("Future allocations  ${data.money("future_allocations")}")
                            Text("Receivables  ${data.money("receivables")}")
                        }
                    }
                }
                items(data.rows("warnings")) { warning ->
                    Text(warning.str("message"), color = MaterialTheme.colorScheme.error)
                    val target = warning.str("target")
                    if (warning.str("action").isNotEmpty() && target != "none") {
                        TextButton(enabled = !model.busy, onClick = {
                            when (target) {
                                "card" -> model.go(Page("cards", "Cards"))
                                "register" -> register(warning.str("account"), "Transactions")
                                "funds" -> model.go(Page("funds", "Funds"), root = true)
                                "settings" -> model.go(Page("settings", "Settings"))
                            }
                        }) { Text(warning.str("action")) }
                    }
                }
                item { Heading("Money") }
                items(data.rows("homes")) { home ->
                    Entry(home.str("name"), "Available  ${home.money("free")}", home.money("inclusive")) {
                        register(home.str("account"), home.str("name"))
                    }
                }
                if (data.rows("funds").isNotEmpty()) item { Heading("Funds") }
                items(data.rows("funds")) { fund ->
                    Entry(fund.str("name"), amount = fund.money("amount")) {
                        register(fund.str("account"), fund.str("name"))
                    }
                }
                if (data.rows("cards").isNotEmpty()) item { Heading("Cards") }
                items(data.rows("cards")) { card ->
                    Entry(card.str("name"), "Reserve  ${card.money("reserve")}", card.money("owed")) {
                        model.go(Page("cards", "Cards"))
                    }
                }
            }
            "accounts" -> {
                rows.forEach { group ->
                    item { Heading(group.str("title")) }
                    items(group.rows("rows")) { row ->
                        Entry(row.str("name"), row.str("detail"), row.money("balance")) {
                            register(row.str("account"), row.str("name"))
                        }
                    }
                }
            }
            "loans" -> items(rows) { row ->
                Entry(row.str("name"), row.str("detail"), row.money("balance")) {
                    register(row.str("account"), row.str("name"))
                }
            }
            "register" -> {
                item {
                    var query by rememberSaveable { mutableStateOf(page.args.str("text")) }
                    val showTransfers = page.args.optBoolean("fundTransfers")
                    val unreserved = page.args.optBoolean("unreservedOnly")
                    fun applyFilter(transfers: Boolean, missing: Boolean) {
                        model.filter(page.copy(args = obj("account" to page.args.str("account"), "text" to query,
                            "fundTransfers" to transfers, "unreservedOnly" to missing)))
                    }
                    Field("Search transactions", query, { query = it })
                    TextButton(enabled = !model.busy, onClick = { applyFilter(showTransfers, unreserved) }) { Text("Search") }
                    FilterChip(showTransfers, { applyFilter(!showTransfers, unreserved) }, { Text("Fund transfers") })
                    FilterChip(unreserved, { applyFilter(showTransfers, !unreserved) }, { Text("Unreserved only") })
                    if (page.args.str("account").isNotEmpty()) {
                        TextButton(enabled = !model.busy, onClick = { statementFile.launch(arrayOf("*/*")) }) {
                            Text("Import statement")
                        }
                    }
                    TextButton(enabled = !model.busy && page.args.str("account").isNotEmpty(), onClick = {
                        model.begin("Reconcile", obj("kind" to "reconcile", "account" to page.args.str("account"),
                            "date" to LocalDate.now().toString()))
                    }) { Text("Reconcile") }
                }
                items(rows) { row ->
                    Entry(row.str("payee"), listOf(row.str("date"), row.str("account"), row.str("memo"), row.money("balance"))
                        .filter(String::isNotBlank).joinToString("\n"), row.money("amount")) {
                        if (row.str("id").isNotEmpty()) model.edit(row.str("id"))
                    }
                }
            }
            "funds" -> rows.forEach { group ->
                val home = group.optJSONObject("home") ?: JSONObject()
                item { Heading(home.str("name")) }
                items(group.rows("funds")) { fund ->
                    Entry(fund.str("name"), amount = fund.money("amount")) {
                        register(fund.str("account"), fund.str("name"))
                    }
                }
                items(group.rows("reserves")) { reserve ->
                    Entry(reserve.str("name"), if (reserve.optBoolean("covered")) "Covered" else "Needs ${reserve.money("short")}",
                        reserve.money("balance")) { model.go(Page("cards", "Cards")) }
                }
            }
            "cards" -> rows.forEach { detail ->
                val card = detail.optJSONObject("card") ?: JSONObject()
                item {
                    Heading(card.str("name"))
                    Entry("Balance owed", "Reserve  ${card.money("reserve")}", card.money("owed")) {
                        register(card.str("card"), card.str("name"))
                    }
                    TextButton(enabled = !model.busy, onClick = {
                        model.begin("Pay card", obj("kind" to "pay_card", "card" to card.str("card"),
                            "date" to LocalDate.now().toString()))
                    }) { Text("Pay card") }
                    if (detail.rows("unreserved").isNotEmpty()) {
                        TextButton(enabled = !model.busy, onClick = {
                            model.begin("Fix reserves", obj("kind" to "fix_reserves", "card" to card.str("card"),
                                "ids" to JSONArray(detail.rows("unreserved").map { it.str("id") })))
                        }) { Text("Fix reserves") }
                    }
                }
                items(detail.rows("sources")) { source -> Entry(source.str("name"), amount = source.money("amount")) }
                items(detail.rows("unreserved")) { row ->
                    Entry(row.str("description"), row.str("date"), row.money("missing")) { model.edit(row.str("id")) }
                }
            }
            "people" -> items(rows) { person ->
                Entry(person.str("display"), person.str("label"), person.money("net")) {
                    model.go(Page("statement", person.str("display"), obj("person" to person.str("name"))))
                }
            }
            "statement" -> {
                item {
                    FilterChip(
                        selected = page.args.optBoolean("openItems"),
                        onClick = {
                            model.filter(page.copy(args = obj("person" to page.args.str("person"),
                                "openItems" to !page.args.optBoolean("openItems"))))
                        },
                        label = { Text("Open items") },
                    )
                }
                items(rows) { row ->
                    Entry(row.str("description"), "${row.str("date")} · ${row.money("running")}", row.money("amount"))
                }
            }
            "activity" -> items(rows) { row ->
                Entry(row.str("summary"), listOf(row.str("date"), row.str("user"), row.str("actor_label"))
                    .filter(String::isNotEmpty).joinToString(" · ")) {
                    model.go(Page("diff", "Revision ${row.str("short")}", obj("hash" to row.str("hash"))))
                }
            }
            "diff" -> items(rows) { row -> Text(row.str("text")) }
            "report" -> {
                val month = YearMonth.of(page.args.optInt("year"), page.args.optInt("month"))
                item {
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        TextButton(onClick = { model.filter(page.copy(args = reportArgs(page, month.minusMonths(1)))) }) {
                            Text("Previous")
                        }
                        Text(month.toString(), Modifier.weight(1f))
                        TextButton(onClick = { model.filter(page.copy(args = reportArgs(page, month.plusMonths(1)))) }) {
                            Text("Next")
                        }
                    }
                }
                if (page.args.str("kind") == "categories") {
                    items(rows) { row ->
                        Entry(row.str("name"), amount = row.money("amount")) {
                            register(row.str("account"), row.str("name"))
                        }
                        LinearProgressIndicator(progress = { row.optDouble("share", 0.0).toFloat().coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth())
                    }
                } else {
                    item { ReportDetails(data) }
                }
            }
            "recurring" -> {
                item {
                    Button(onClick = {
                        val definition = obj("first_due" to LocalDate.now().toString(),
                            "rule" to obj("type" to "monthly", "interval" to 1,
                                "day" to obj("type" to "numbered", "day" to 1)))
                        model.begin("New schedule", obj("kind" to "schedule", "operation" to
                            obj("action" to "create", "active" to true, "definition" to definition)))
                    }, enabled = !model.busy) { Text("New schedule") }
                }
                items(data.rows("schedules")) { row ->
                    val definition = row.optJSONObject("definition") ?: JSONObject()
                    val active = row.optBoolean("active")
                    val status = row.str("status")
                    val details = when (status) {
                        "ended" -> "Ended"
                        "paused" -> "Paused"
                        else -> row.str("next_due")
                    }
                    Entry(definition.str("name"), details) {
                        model.begin("Edit schedule", obj("kind" to "schedule", "operation" to
                            obj("action" to "update", "id" to row.str("id"), "definition" to definition)))
                    }
                    if (status != "ended") TextButton(onClick = {
                        model.begin(if (active) "Pause schedule" else "Resume schedule",
                            obj("kind" to "schedule", "operation" to obj("action" to "set_active",
                                "id" to row.str("id"), "active" to !active)))
                    }, enabled = !model.busy) { Text(if (active) "Pause" else "Resume") }
                }
            }
            "reserves" -> {
                item {
                    Button(onClick = {
                        model.begin("New reserve", obj("kind" to "reserve", "operation" to
                            obj("action" to "create", "plan" to JSONObject())))
                    }, enabled = !model.busy) { Text("New reserve") }
                }
                items(data.rows("bills")) { row ->
                    val plan = row.optJSONObject("plan") ?: JSONObject()
                    Entry(plan.str("name"), plan.str("due"), row.str("funded") + " " + data.str("commodity")) {
                        model.begin("Edit reserve", obj("kind" to "reserve", "operation" to
                            obj("action" to "update", "id" to row.str("id"), "home" to row.str("home"), "plan" to plan)))
                    }
                    Row {
                        listOf("Set aside" to "fund", "Free reserve" to "free").forEach { (title, action) ->
                            TextButton(onClick = {
                                model.begin(title, obj("kind" to "reserve", "operation" to obj("action" to action,
                                    "id" to row.str("id"), "date" to LocalDate.now().toString())))
                            }, enabled = !model.busy) { Text(title) }
                        }
                    }
                }
            }
            "more" -> {
                item { Entry("Transactions", onClick = { register("", "Transactions") }) }
                item { Entry("Recurring", onClick = { model.go(Page("recurring", "Recurring")) }) }
                item { Entry("Bill reserves", onClick = { model.go(Page("reserves", "Bill reserves")) }) }
                item { Entry("Cards", onClick = { model.go(Page("cards", "Cards")) }) }
                item { Entry("Loans", onClick = { model.go(Page("loans", "Loans")) }) }
                item { Entry("People", onClick = { model.go(Page("people", "People")) }) }
                item { Entry("Bank connections", onClick = { model.go(Page("bank", "Bank connections")) }) }
                item { Entry("Activity", onClick = { model.go(Page("activity", "Activity")) }) }
                item { Heading("Reports") }
                item { Entry("Cash flow", onClick = { report("cash_flow", "Cash flow") }) }
                item { Entry("Income statement", onClick = { report("income", "Income statement") }) }
                item { Entry("Categories", onClick = { report("categories", "Categories") }) }
                item { Entry("Settings", onClick = { model.go(Page("settings", "Settings")) }) }
            }
            "settings" -> {
                item { Heading(model.book) }
                if (model.local) item { TextButton(onClick = saveCopy, enabled = !model.busy) { Text("Save a copy") } }
                if (model.auth == "off") item { Text("Authentication off (local mode)") }
                if (model.auth == "signed_in") item {
                    TextButton(onClick = model::signOut, enabled = !model.busy) { Text("Sign out") }
                }
                item { TextButton(onClick = model::close, enabled = !model.busy) { Text("Close books") } }
            }
        }
        if (model.data is JSONArray && rows.isEmpty()) item { Text("Nothing to show", Modifier.padding(16.dp)) }
    }
}

private fun reportArgs(page: Page, month: YearMonth) =
    obj("kind" to page.args.str("kind"), "year" to month.year, "month" to month.monthValue)

@Composable
private fun ReportDetails(data: JSONObject) {
    val totals = listOf("income" to "Income", "expenses" to "Expenses", "net" to "Net",
        "conversion" to "Loan principal", "opening" to "Opening", "closing" to "Closing", "change" to "Change")
    totals.forEach { (key, label) ->
        val amount = data.money(key)
        if (amount.isNotEmpty()) Entry(label, amount = amount)
    }
    listOf("lines", "income_lines", "expense_lines").forEach { key ->
        data.rows(key).forEach { line ->
            Entry(line.str("name").ifEmpty { line.str("account") }, detail = line.money("non_cash"),
                amount = line.money("amount").ifEmpty { line.money("cash") })
        }
    }
}
