// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import org.json.JSONObject

@Composable
internal fun BankConnections(model: BooksModel, status: JSONObject) {
    LaunchedEffect(Unit) { if (model.ai.settings == null) model.ai.load() }
    val connected = status.optBoolean("connected")
    var token by remember { mutableStateOf("") }
    var replacing by remember { mutableStateOf(false) }
    var disconnect by remember { mutableStateOf(false) }
    var pending by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    val review = model.bankReview

    LazyColumn(Modifier.widthIn(max = 720.dp).fillMaxWidth(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        model.pageInsight()?.let { insight -> item { Insights(model, insight) } }
        item { Heading("SimpleFIN") }
        if (!connected || replacing) {
            item {
                OutlinedTextField(token, {
                    token = it
                    model.clearBankConfirmation()
                }, label = { Text("Setup token") }, singleLine = true, enabled = !model.busy,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                Button(onClick = { model.reviewConnection(token) }, enabled = token.isNotBlank() && !model.busy) {
                    Text("Review connection")
                }
            }
        }
        if (connected) {
            item {
                Entry(status.str("host"), "Requests remaining today  ${status.str("remaining")}")
                TextButton(onClick = model::listBankAccounts, enabled = !model.busy) { Text("Refresh accounts") }
                TextButton(onClick = { replacing = !replacing }, enabled = !model.busy) {
                    Text(if (replacing) "Cancel replacement" else "Replace connection")
                }
                TextButton(onClick = { disconnect = true }, enabled = !model.busy) { Text("Disconnect") }
            }
        }
        val accounts = model.bankAccounts.rows("accounts")
        items(accounts, key = { it.str("conn_id") + ":" + it.str("id") }) { account ->
            var create by remember { mutableStateOf("") }
            var name by remember { mutableStateOf("") }
            val occupied = accounts.map { it.str("linked") }.filter(String::isNotEmpty).toSet()
            val linked = account.str("linked")
            val choices = listOf("" to "Don’t import") + model.pickers
                .filter { it.str("kind") in setOf("money", "revolving-debt") }
                .filter { it.str("account") == linked || (linked.isEmpty() && it.str("account") !in occupied) }
                .map { it.str("account") to it.str("name") }
            Entry(account.str("name"), amount = "${account.str("balance")} ${account.str("currency")}")
            val newOptions = if (linked.isEmpty()) listOf(":money" to "New bank account",
                ":revolving-debt" to "New credit card") else emptyList()
            Choice("Link to an account", create.ifEmpty { linked }, choices + newOptions) {
                when {
                    it.startsWith(":") -> create = it
                    it != linked -> { create = ""; model.linkBank(account, it) }
                    else -> create = ""
                }
            }
            if (create.isNotEmpty()) {
                Field("Name", name, { name = it })
                Button(enabled = !model.busy && name.isNotBlank() && ':' !in name, onClick = {
                    val prefix = if (create == ":money") "assets:bank:" else "liabilities:credit-card:"
                    model.linkBank(account, prefix + name.trim(), create.removePrefix(":"))
                    create = ""
                    name = ""
                }) { Text("Add account") }
            }
        }
        if (connected && review == null) item {
            Button(onClick = { pending = false; model.reviewBank(false) }, enabled = !model.busy) { Text("Review sync") }
            TextButton(onClick = { pending = true; model.reviewBank(true) }, enabled = !model.busy) {
                Text("Review pending transactions")
            }
        }
        if (review != null) {
            item { Heading("Review before saving") }
            items(review.rows("warnings")) { Text(it.str("message"), color = MaterialTheme.colorScheme.error) }
            val groups = review.rows("accounts")
            groups.forEach { group ->
                val account = group.str("account")
                item { Heading(account) }
                val counts = group.optJSONObject("counts")
                if (counts != null) {
                    item {
                        if (!pending) {
                            var start by remember(account) { mutableStateOf(model.bankStarts.str(account).ifEmpty { group.str("since") }) }
                            Field("Start date (YYYY-MM-DD)", start, { start = it; model.startBank(account, it) })
                        }
                        Entry("New transactions", amount = counts.str("new"))
                        Entry("Matched", amount = counts.str("matched"))
                    }
                }
                if (model.ai.available && (counts?.optInt("new") ?: 0) > 0) item {
                    OutlinedButton(onClick = { model.ai.suggest(account, group.rows("rows")) }, enabled = !model.ai.working) {
                        Text("Suggest categories")
                    }
                }
                items(group.rows("rows")) { row ->
                    Entry(row.str("description"), row.str("date"), row.str("amount"))
                    ImportAction(row, model.bankDecisions.rows(account), model.ai.suggestions[row.str("import_id")]) {
                        model.decideBank(account, row, it)
                    }
                }
            }
            item {
                val hasChanges = groups.any {
                    val counts = it.optJSONObject("counts") ?: return@any false
                    counts.optInt("new") + counts.optInt("matched") > 0
                }
                if (model.bankChanges) {
                    Button(onClick = { model.reviewBank(pending) }, enabled = !model.busy) { Text("Review changes") }
                } else {
                    Button(onClick = model::saveBank, enabled = !model.busy && hasChanges) { Text("Save") }
                }
                TextButton(onClick = model::dismissBankReview, enabled = !model.busy) { Text("Cancel") }
            }
        }
    }
    model.bankConfirmation?.let { confirmation ->
        AlertDialog(onDismissRequest = model::clearBankConfirmation, title = { Text("Confirm connection") },
            text = { Text(confirmation.str("host")) },
            confirmButton = {
                Button(onClick = { model.connectBank(token); token = ""; replacing = false }, enabled = !model.busy) {
                    Text(if (confirmation.optBoolean("connected")) "Replace" else "Connect")
                }
            },
            dismissButton = { TextButton(onClick = model::clearBankConfirmation) { Text("Cancel") } })
    }
    if (disconnect) {
        AlertDialog(onDismissRequest = { disconnect = false }, title = { Text("Disconnect SimpleFIN?") },
            confirmButton = {
                Button(onClick = { disconnect = false; model.disconnectBank() }, enabled = !model.busy) {
                    Text("Disconnect")
                }
            },
            dismissButton = { TextButton(onClick = { disconnect = false }) { Text("Cancel") } })
    }
}
