// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.app.DatePickerDialog
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal data class AddAction(val title: String, val kind: String, val mode: String = "")

internal val addActions = listOf(
    AddAction("Spent", "simple", "spent"),
    AddAction("Received", "simple", "received"),
    AddAction("Transfer", "simple", "transfer"),
    AddAction("Postings", "simple"),
    AddAction("Card purchase", "card_purchase"),
    AddAction("Pay card", "pay_card"),
    AddAction("Set aside or release", "set_aside"),
    AddAction("Split an expense", "split"),
    AddAction("Settle up", "settle"),
)

@Composable
internal fun Editor(model: BooksModel, initial: JSONObject) {
    val kind = initial.str("kind")
    var stored by rememberSaveable(kind, initial.str("id")) { mutableStateOf(initial.toString()) }
    val draft = JSONObject(stored)
    fun set(key: String, value: Any) { stored = JSONObject(stored).put(key, value).toString() }
    val preview = model.preview
    Column(
        Modifier.widthIn(max = 680.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (preview != null) {
            Heading("Review")
            val duplicate = preview.optJSONObject("details")?.optJSONObject("duplicate")
            if (duplicate != null) {
                Heading("Possible duplicate")
                Text("${duplicate.str("name")} · ${duplicate.str("home")} · Due ${duplicate.str("due")}")
                duplicate.rows("items").forEach {
                    Entry(if (it.optBoolean("recurring")) "Recurring" else "One-time", amount = it.str("amount"))
                }
            } else Text(preview.str("summary"))
            preview.rows("changes").forEach {
                Entry(it.str("name"), it.money("before"), it.money("after"))
            }
            preview.optJSONObject("cash_on_hand")?.let {
                Entry("Cash on hand", it.money("before"), it.money("after"))
            }
            listOf("warnings", "notes").forEach { key ->
                val messages = preview.optJSONArray(key)
                repeat(messages?.length() ?: 0) { index ->
                    Text(messages!!.getString(index), color = if (key == "warnings")
                        MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
                }
            }
            HorizontalDivider()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                OutlinedButton(onClick = { model.back() }, enabled = !model.busy) { Text(if (draft.optJSONObject("operation")?.str("action") == "keep_satchels") "Cancel" else "Back to form") }
                Button(onClick = model::save, enabled = !model.busy && !preview.optBoolean("unchanged")) {
                    Text(if (duplicate == null) "Save" else if (duplicate.rows("items").size == 2) "Keep both" else "Keep all")
                }
            }
            return@Column
        }

        if (kind !in setOf("fix_reserves", "void", "schedule", "reserve", "account_type")) {
            val date = runCatching { LocalDate.parse(draft.str("date")) }.getOrDefault(LocalDate.now())
            val context = LocalContext.current
            OutlinedButton(onClick = {
                DatePickerDialog(context, { _, year, month, day ->
                    set("date", LocalDate.of(year, month + 1, day).toString())
                }, date.year, date.monthValue - 1, date.dayOfMonth).show()
            }) { Text("Date  ${date}") }
        }

        @Composable fun field(key: String, label: String, keyboard: KeyboardType = KeyboardType.Text) {
            Field(label, draft.str(key), { set(key, it) }, keyboard)
        }

        @Composable fun reserve(date: String, amount: String) {
            val funds = model.pickers.filter { it.str("kind") == "pre-allocation" }.map {
                ReserveOption(it.str("account"), it.str("name"), it.str("amount"), it.str("due"), it.str("balance"))
            }
            val (ready, empty) = reserveChoices(funds, date, amount, LocalDate.now().toString())
            ReserveChoice(draft.str("source"), ready, empty) { set("source", it) }
        }

        @Composable fun account(key: String, label: String, vararg kinds: String, free: String? = null) {
            if (kinds.isEmpty()) {
                // Every account, with the reserves shown and ordered as in Reserve from.
                val funds = model.pickers.filter { it.str("kind") == "pre-allocation" }.map {
                    ReserveOption(it.str("account"), it.str("name"), it.str("amount"), it.str("due"), it.str("balance"))
                }
                val (ready, empty) = reserveChoices(funds, draft.str("date"), draft.str("amount"), LocalDate.now().toString())
                val others = model.pickers.filter { it.str("kind") != "pre-allocation" }.map { it.str("account") to it.str("name") }
                AccountChoice(label, draft.str(key), others, ready, empty) { set(key, it) }
            } else {
                val accounts = model.pickers.filter { it.str("kind") in kinds }
                val options = accounts.map { it.str("account") to it.str("name") }.toMutableList()
                if (free != null) options.add(0, "free" to free)
                Choice(label, draft.str(key), options) { set(key, it) }
            }
        }

        if (kind in setOf("simple", "edit", "edit_postings", "split", "card_purchase")) field("payee", "Payee")
        when (kind) {
            "account_type" -> Choice("Account type", draft.optBoolean("synthetic").toString(),
                listOf("false" to "Real account", "true" to "Synthetic account")) { set("synthetic", it.toBoolean()) }
            "simple", "edit" -> {
                val mode = draft.str("mode")
                when (mode) {
                    "spent", "transfer" -> account("from", "From", "money")
                    "received" -> account("from", "Income", "income")
                    else -> account("from", "From")
                }
                if (kind == "simple" && mode in setOf("spent", "")) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(draft.optBoolean("new_category"), {
                            stored = JSONObject(stored).put("new_category", it).put("to", "").toString()
                        })
                        Text("New expense category")
                    }
                }
                when {
                    draft.optBoolean("new_category") -> field("to", "Category name")
                    mode == "spent" -> account("to", "Category", "expense")
                    mode in setOf("received", "transfer") -> account("to", "To", "money")
                    else -> account("to", "To")
                }
            }
            "edit_postings" -> {
                val postings = draft.rows("postings")
                postings.forEachIndexed { index, posting ->
                    fun update(key: String, value: String) {
                        val updated = JSONObject(posting.toString()).put(key, value)
                        val rows = JSONArray(draft.getJSONArray("postings").toString()).put(index, updated)
                        set("postings", rows)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { Heading("Posting ${index + 1}") }
                        TextButton(onClick = { set("postings", JSONArray(postings.filterIndexed { i, _ -> i != index })) },
                            enabled = postings.size > 2) { Text("Remove") }
                    }
                    Choice("Account", posting.str("account"),
                        model.pickers.map { it.str("account") to it.str("name") }) { update("account", it) }
                    Field("Amount", posting.str("amount"), { update("amount", it) })
                    Field("Currency code", posting.str("commodity"), { update("commodity", it) })
                }
                TextButton(onClick = {
                    set("postings", JSONArray(postings + obj("account" to "", "amount" to "",
                        "commodity" to postings.firstOrNull()?.str("commodity").orEmpty())))
                }) { Text("Add posting") }
            }
            "card_purchase" -> {
                account("card", "Card", "revolving-debt")
                account("category", "Category", "expense")
                reserve(draft.str("date"), draft.str("amount"))
            }
            "set_aside" -> {
                val mode = draft.str("mode").ifEmpty { "aside" }
                Choice("Move money", mode, listOf("aside" to "Set aside", "release" to "Return to pocket", "move" to "Move between satchels")) {
                    stored = JSONObject(stored).put("mode", it).put("from", "").put("to", "").toString()
                }
                val funds = model.pickers.filter { it.str("kind") == "pre-allocation" }
                val banks = model.pickers.filter { it.str("kind") == "money" }
                val source = draft.str("from")
                val sources = if (mode == "aside") banks else funds
                val home = if (mode == "aside") source else funds.firstOrNull { it.str("account") == source }?.str("home")
                val destinations = if (mode == "release") banks.filter { it.str("account") == home }
                    else funds.filter { it.str("home") == home && it.str("account") != source }
                Choice("From", source, sources.map { it.str("account") to it.str("name") }) {
                    stored = JSONObject(stored).put("from", it).put("to", "").toString()
                }
                var newFund by rememberSaveable { mutableStateOf(false) }
                if (mode == "aside") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(newFund, { newFund = it; set("to", "") })
                        Text("New fund")
                    }
                }
                if (mode == "aside" && newFund) field("to", "Fund name")
                else Choice("To", draft.str("to"), destinations.map { it.str("account") to it.str("name") }) { set("to", it) }
                field("description", "Description")
            }
            "pay_card" -> account("card", "Card", "revolving-debt")
            "split" -> {
                account("paid_with", "Paid with", "money", "revolving-debt")
                account("category", "Category", "expense")
                field("person", "Person")
                field("total", "Total", KeyboardType.Decimal)
                field("their_share", "Their share", KeyboardType.Decimal)
            }
            "settle" -> {
                account("account", "Account", "money")
                field("person", "Person")
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(draft.optBoolean("paid"), { set("paid", it) })
                    Text("I paid them")
                }
            }
            "reconcile" -> {
                account("account", "Account", "money", "revolving-debt", "term-liability", "non-liquid")
                field("balance", "Statement balance")
                if (stored == initial.toString()) model.reconciliation?.let { result ->
                    Entry("Books balance", amount = result.money("ledger"))
                    Entry("Difference", amount = result.money("difference"))
                    listOf("suggestions" to "Possible matches", "later" to "Later transactions").forEach { (key, title) ->
                        val groups = result.optJSONArray(key) ?: JSONArray()
                        if (groups.length() > 0) Heading(title)
                        repeat(groups.length()) { index ->
                            val group = groups.optJSONArray(index) ?: JSONArray()
                            repeat(group.length()) { item ->
                                val row = group.getJSONObject(item)
                                Entry(row.str("description"), row.str("date"), row.money("amount"))
                            }
                        }
                    }
                }
            }
            "fix_reserves" -> reserve("", "")
            "schedule", "reserve" -> PlanFields(kind, draft.optJSONObject("operation") ?: JSONObject(), model.pickers) {
                set("operation", it)
            }
            "void" -> Text("Review the reversal before saving.")
        }
        if (kind in setOf("simple", "edit", "edit_postings", "split", "card_purchase", "settle")) field("memo", "Memo")
        if (kind in setOf("simple", "edit", "card_purchase", "set_aside", "pay_card", "settle")) {
            field("amount", "Amount", KeyboardType.Decimal)
        }
        Button(onClick = {
            if (!draft.has("date") && kind !in setOf("fix_reserves", "void", "schedule", "reserve", "account_type")) draft.put("date", LocalDate.now().toString())
            if (kind == "settle" && !draft.has("paid")) draft.put("paid", false)
            if (kind in setOf("card_purchase", "fix_reserves") && !draft.has("source")) draft.put("source", "free")
            model.check(draft)
        }, enabled = !model.busy) { Text("Review") }
        if (draft.str("id").isNotEmpty() && kind in setOf("edit", "edit_postings", "card_purchase")) {
            TextButton(onClick = { model.begin("Void transaction", obj("kind" to "void", "id" to draft.str("id"))) },
                enabled = !model.busy) { Text("Void transaction") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Choice(label: String, selected: String, options: List<Pair<String, String>>, choose: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded, { expanded = it }) {
        OutlinedTextField(
            value = options.firstOrNull { it.first == selected }?.second ?: selected,
            onValueChange = {}, readOnly = true, label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
            modifier = Modifier.menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable).fillMaxWidth(),
        )
        ExposedDropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (id, title) ->
                DropdownMenuItem(text = { Text(title) }, onClick = { choose(id); expanded = false })
            }
        }
    }
}

/** Where a purchase's reserve money comes from: available cash, the reserves in order, then empty ones under History. */
@Composable
internal fun ReserveChoice(
    selected: String, ready: List<ReserveOption>, empty: List<ReserveOption>, choose: (String) -> Unit,
) = AccountChoice("Paid from", selected.ifEmpty { "free" }, listOf("free" to "In your pocket"), ready, empty, choose)

/** The `accounts`, then the reserves in order with their balance and due date, then empty ones under History. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AccountChoice(
    label: String, selected: String, accounts: List<Pair<String, String>>,
    ready: List<ReserveOption>, empty: List<ReserveOption>, choose: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    val dates = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
    fun detail(fund: ReserveOption) =
        listOf(fund.balance, fund.due.takeIf { it.isNotEmpty() }?.let { dates.format(LocalDate.parse(it)) })
            .filterNotNull().joinToString(" · ")
    ExposedDropdownMenuBox(expanded, { expanded = it }) {
        OutlinedTextField(
            value = accounts.firstOrNull { it.first == selected }?.second
                ?: (ready + empty).firstOrNull { it.account == selected }?.name ?: selected,
            onValueChange = {}, readOnly = true, label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
            modifier = Modifier.menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable).fillMaxWidth(),
        )
        ExposedDropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            accounts.forEach { (id, title) ->
                DropdownMenuItem(text = { Text(title) }, onClick = { choose(id); expanded = false })
            }
            @Composable fun item(fund: ReserveOption) = DropdownMenuItem(
                text = { Column { Text(fund.name); Text(detail(fund), style = MaterialTheme.typography.bodySmall) } },
                onClick = { choose(fund.account); expanded = false },
            )
            ready.forEach { item(it) }
            if (empty.isNotEmpty()) {
                HorizontalDivider()
                Text("History", style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp).semantics { heading() })
                empty.forEach { item(it) }
            }
        }
    }
}
