// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.math.MathContext

private val reportTitles = listOf("cash_flow" to "Cash flow", "income" to "Income statement", "categories" to "Categories")

private fun Any?.objects(): List<JSONObject> = (this as? JSONArray)?.let { array ->
    List(array.length()) { array.optJSONObject(it) }.filterNotNull()
}.orEmpty()

@Composable
private fun Pocket(amount: String) {
    Column(
        Modifier.fillMaxWidth().drawBehind {
            val w = size.width
            val h = size.height
            val point = 32.dp.toPx()
            fun outline(edge: Float) = Path().apply {
                val radius = 14.dp.toPx()
                moveTo(edge + radius, edge)
                lineTo(w - edge - radius, edge)
                quadraticBezierTo(w - edge, edge, w - edge, edge + radius)
                lineTo(w - edge, h - edge - point)
                lineTo(w / 2, h - edge)
                lineTo(edge, h - edge - point)
                lineTo(edge, edge + radius)
                quadraticBezierTo(edge, edge, edge + radius, edge)
                close()
            }
            drawPath(outline(0f), Color(0xFF522942))
            val seam = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 5.dp.toPx())))
            drawPath(outline(8.dp.toPx()), Color(0xFFE4B891), style = seam)
        }.padding(start = 20.dp, end = 20.dp, top = 22.dp, bottom = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text("In your pocket", style = MaterialTheme.typography.titleMedium, color = Color.White)
        Text(amount, style = MaterialTheme.typography.displaySmall.copy(fontFeatureSettings = "tnum"),
            color = Color.White, textAlign = TextAlign.Center)
        Text("Available to spend", style = MaterialTheme.typography.bodyMedium, color = Color.White)
    }
}

@Composable
internal fun SatchelIcon(modifier: Modifier, ink: Color) {
    Canvas(modifier) {
        val u = size.width / 24
        val bag = Path().apply {
            moveTo(9 * u, 7 * u)
            lineTo(6.5f * u, 2.5f * u)
            lineTo(12 * u, 3.5f * u)
            lineTo(17.5f * u, 2.5f * u)
            lineTo(15 * u, 7 * u)
            cubicTo(18 * u, 10 * u, 21 * u, 14 * u, 20.5f * u, 18 * u)
            quadraticBezierTo(20 * u, 22 * u, 12 * u, 22 * u)
            quadraticBezierTo(4 * u, 22 * u, 3.5f * u, 18 * u)
            cubicTo(3 * u, 14 * u, 6 * u, 10 * u, 9 * u, 7 * u)
            close()
            moveTo(7.5f * u, 7 * u)
            lineTo(16.5f * u, 7 * u)
        }
        drawPath(bag, ink, style = Stroke(width = 1.6f * u, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

private fun newSatchel(model: BooksModel) {
    model.begin("New satchel", obj("kind" to "reserve", "operation" to
        obj("action" to "create", "keep" to true, "plan" to JSONObject())))
}

@Composable
private fun SatchelActions(model: BooksModel) {
    val put = "Put money in a satchel"
    val make = "Make a new satchel"
    val measure = rememberTextMeasurer()
    val style = MaterialTheme.typography.labelLarge
    val gap = 8.dp
    val inset = 16.dp
    val padding = PaddingValues(horizontal = inset, vertical = 8.dp)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val compact = measure.measure(put, style).size.width + measure.measure(make, style).size.width +
            with(androidx.compose.ui.platform.LocalDensity.current) { (inset * 4 + gap).roundToPx() } > constraints.maxWidth
        Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
            OutlinedButton(onClick = {
                model.begin(put, obj("kind" to "set_aside", "mode" to "aside", "date" to LocalDate.now().toString()))
            }, modifier = Modifier.semantics { contentDescription = put }, contentPadding = padding, enabled = !model.busy) {
                Text(if (compact) "Put In" else put)
            }
            Button(onClick = { newSatchel(model) }, modifier = Modifier.semantics { contentDescription = make },
                contentPadding = padding, enabled = !model.busy) {
                Text(if (compact) "New" else make)
            }
        }
    }
}

@Composable
internal fun BookPage(model: BooksModel, saveCopy: () -> Unit) {
    val page = model.page
    val statementFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
        if (it != null) model.readStatement(it, page.args.str("account"))
    }
    val data = model.data as? JSONObject ?: JSONObject()
    val rows = model.data.objects()
    var listQuery by rememberSaveable { mutableStateOf("") }
    var reserveHistory by rememberSaveable { mutableStateOf(false) }
    var scheduleHome by rememberSaveable { mutableStateOf("") }
    fun register(id: String, name: String) {
        model.go(Page("register", name, obj("account" to id)))
    }
    fun cardDetails(id: String, name: String) {
        model.go(Page("cards", name, obj("card" to id)))
    }
    fun report(kind: String, month: YearMonth = YearMonth.now()) {
        model.go(Page("report", "Reports", reportArgs(kind, month)))
    }
    if (page.view == "bank") {
        BankConnections(model, data)
        return
    }
    if (page.view == "assistant") {
        AssistantChat(model)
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
                    var showBreakdown by rememberSaveable { mutableStateOf(false) }
                    Surface(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(model.book, style = MaterialTheme.typography.labelLarge)
                            Pocket(data.money("cash_on_hand"))
                            TextButton(onClick = { showBreakdown = !showBreakdown }) {
                                Text(if (showBreakdown) "Hide calculation" else "How it's worked out")
                            }
                            if (showBreakdown) {
                                for ((label, amount) in listOf(
                                    "Money on hand" to data.money("money_on_hand"),
                                    "− Future allocations" to data.money("future_allocations"),
                                    "− Receivables" to data.money("receivables"),
                                )) {
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(label, Modifier.weight(1f))
                                        Text(amount, style = MaterialTheme.typography.bodyLarge.copy(fontFeatureSettings = "tnum"))
                                    }
                                }
                            }
                        }
                    }
                }
                data.optJSONObject("next_shortfall")?.let { bill ->
                    item {
                        val due = LocalDate.parse(bill.str("due")).format(DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM))
                        Entry(bill.str("name"), "Due $due", "${bill.optJSONObject("amount")?.str("formatted")} still needed") {
                            model.go(Page("funds", "Satchels"), root = true)
                        }
                    }
                }
                item { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { Insights(model) } }
                items(data.rows("duplicate_satchels")) { group ->
                    val due = LocalDate.parse(group.str("due")).format(DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM))
                    Entry("Possible duplicate", "${group.str("name")} · ${group.str("home")} · Due $due", "Review") {
                        model.check(obj("kind" to "reserve", "operation" to obj(
                            "action" to "keep_satchels", "ids" to group.getJSONArray("ids")
                        )))
                    }
                }
                items(data.rows("warnings")) { warning ->
                    Text(warning.str("message"), color = MaterialTheme.colorScheme.error)
                    val target = warning.str("target")
                    if (warning.str("action").isNotEmpty() && target != "none") {
                        TextButton(enabled = !model.busy, onClick = {
                            when (target) {
                                "card" -> cardDetails(warning.str("account"), "Cards")
                                "register" -> register(warning.str("account"), "Transactions")
                                "funds" -> model.go(Page("funds", "Satchels"), root = true)
                                "settings" -> model.go(Page("settings", "Settings"))
                            }
                        }) { Text(warning.str("action")) }
                    }
                }
                item { Heading("Available by account") }
                if (data.rows("homes").isEmpty()) item { Text("No account has free money right now") }
                items(data.rows("homes")) { home ->
                    Entry(home.str("name"), "Available  ${home.money("free")}", home.money("inclusive")) {
                        register(home.str("account"), home.str("name"))
                    }
                }
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { Heading("Satchels") }
                        Text(data.money("funds_total"))
                    }
                    Text(if (data.rows("funds").isEmpty()) "Nothing is set aside yet" else "Money set aside", style = MaterialTheme.typography.bodyMedium)
                }
                items(data.rows("funds")) { fund ->
                    ListItem(
                        headlineContent = { Text(fund.str("name")) },
                        leadingContent = { SatchelIcon(Modifier.size(32.dp), MaterialTheme.colorScheme.primary) },
                        trailingContent = { Text(fund.money("amount")) },
                        modifier = Modifier.clickable { register(fund.str("account"), fund.str("name")) }
                    )
                    HorizontalDivider()
                }
                if (data.rows("cards").isNotEmpty()) item { Heading("Cards") }
                items(data.rows("cards")) { card ->
                    Entry(card.str("name"), "Set aside  ${card.money("reserve")}", card.money("owed")) {
                        cardDetails(card.str("card"), card.str("name"))
                    }
                }
                val problem = data.str("activity_problem")
                if (problem.isNotEmpty()) item { Text(problem, color = MaterialTheme.colorScheme.error) }
                data.rows("activity").forEachIndexed { index, chart ->
                    val isCash = index == 0
                    item {
                        OverviewActivity(
                            if (isCash) "Cash flow" else "Income statement",
                            if (isCash) listOf("Cash in", "Cash out", "Net") else listOf("Income", "Expenses", "Net income"),
                            chart,
                        )
                    }
                }
            }
            "accounts" -> {
                item { Entry("All transactions", onClick = { register("", "All transactions") }) }
                val idleAccounts = rows.filter { it.str("kind") == "clearing" }.flatMap { it.rows("rows") }
                    .filter { it.optJSONObject("balance")?.str("tone") == "zero" }
                val idleIds = idleAccounts.map { it.str("account") }.toSet()
                if (idleIds.isNotEmpty() || model.showAllAccounts) item {
                    FilterChip(model.showAllAccounts, { model.showAllAccounts(!model.showAllAccounts) }, { Text("Show all") })
                }
                rows.forEach { group ->
                    val visible = group.rows("rows").filter { model.showAllAccounts || it.str("account") !in idleIds }
                    if (visible.isEmpty()) return@forEach
                    item { Heading(group.str("title")) }
                    items(visible) { row ->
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
                val selected = model.pickers.firstOrNull { it.str("account") == page.args.str("account") }
                val kind = selected?.str("kind")
                item {
                    var query by rememberSaveable { mutableStateOf(page.args.str("text")) }
                    val showTransfers = page.args.optBoolean("fundTransfers")
                    val unreserved = page.args.optBoolean("unreservedOnly")
                    fun applyFilter(transfers: Boolean, missing: Boolean, text: String = query.trim()) {
                        model.filter(page.copy(args = obj("account" to page.args.str("account"), "text" to text,
                            "fundTransfers" to transfers, "unreservedOnly" to missing)))
                    }
                    Field("Search transactions", query, { query = it })
                    Row {
                        TextButton(enabled = !model.busy, onClick = { applyFilter(showTransfers, unreserved) }) { Text("Search") }
                        if (query.isNotEmpty() || page.args.str("text").isNotEmpty()) {
                            TextButton(enabled = !model.busy, onClick = {
                                query = ""
                                applyFilter(showTransfers, unreserved, "")
                            }) { Text("Clear search") }
                        }
                    }
                    FilterChip(showTransfers, { applyFilter(!showTransfers, unreserved) }, { Text("Fund transfers") })
                    FilterChip(unreserved, { applyFilter(showTransfers, !unreserved) }, { Text("Unreserved only") })
                    if (selected != null) {
                        TextButton(enabled = !model.busy, onClick = {
                            model.begin("Account type", obj("kind" to "account_type", "account" to selected.str("account"),
                                "synthetic" to selected.optBoolean("synthetic")))
                        }) { Text("Account type") }
                    }
                    if (selected != null && !selected.optBoolean("synthetic") && kind in setOf("money", "revolving-debt", "receivable", "payable", "clearing", "term-liability", "non-liquid", "unclassified") && !selected.str("account").startsWith("equity:")) {
                        TextButton(enabled = !model.busy, onClick = { statementFile.launch(arrayOf("*/*")) }) {
                            Text("Import statement")
                        }
                    }
                    if (kind in setOf("money", "revolving-debt", "term-liability", "non-liquid") &&
                        !page.args.str("account").startsWith("equity")) {
                        TextButton(enabled = !model.busy, onClick = {
                            model.begin("Reconcile", obj("kind" to "reconcile", "account" to page.args.str("account"),
                                "date" to LocalDate.now().toString()))
                        }) { Text("Reconcile") }
                    }
                }
                items(rows) { row ->
                    val status = buildList {
                        if (row.str("status") in setOf("*", "cleared")) add("Cleared")
                        if (row.optBoolean("unreserved")) add("Unreserved")
                        if (row.str("kind") == "move") add("Within account")
                    }
                    Entry(row.str("payee"), (listOf(row.str("date"), row.str("account"), row.str("memo"), row.money("balance"))
                        .filter(String::isNotBlank) + status).joinToString("\n"), row.money("amount"),
                        row.optJSONObject("amount")?.str("tone").orEmpty()) {
                        if (row.str("id").isNotEmpty()) model.edit(row.str("id"))
                    }
                }
            }
            "funds" -> {
                item { SatchelActions(model) }
                if (data.money("change").isNotEmpty()) item {
                    Entry("Change in unassigned money", detail = data.str("compare_to"), amount = data.money("change"))
                }
                data.rows("homes").forEach { group ->
                    val home = group.optJSONObject("home") ?: JSONObject()
                    item {
                        Heading(home.str("name"))
                        Entry("In the bank", amount = home.money("inclusive"))
                        HomeBreakdown(home)
                    }
                    items(group.rows("funds")) { fund ->
                        Entry(fund.str("name"), amount = fund.money("amount")) {
                            register(fund.str("account"), fund.str("name"))
                        }
                    }
                    items(group.rows("reserves")) { reserve ->
                        Entry(reserve.str("name"), if (reserve.optBoolean("covered")) "Covered" else "Needs ${reserve.money("short")}",
                            reserve.money("balance")) { cardDetails(reserve.str("card"), reserve.str("name")) }
                    }
                }
            }
            "cards" -> rows.filter { detail ->
                page.args.str("card").isEmpty() || detail.optJSONObject("card")?.str("card") == page.args.str("card")
            }.forEach { detail ->
                val card = detail.optJSONObject("card") ?: JSONObject()
                val cardId = card.str("card")
                fun fixReserves(ids: List<String>) {
                    model.begin("Add reserve lines", obj("kind" to "fix_reserves", "card" to cardId,
                        "ids" to JSONArray(ids)))
                }
                item {
                    if (page.args.str("card").isEmpty()) Heading(card.str("name"))
                    Entry("Balance owed", amount = card.money("owed")) {
                        register(cardId, card.str("name"))
                    }
                    Entry("Money set aside", amount = card.money("reserve"))
                    Entry("Still needed", amount = card.money("short"))
                    Row {
                        TextButton(enabled = !model.busy, onClick = {
                            model.begin("Record purchase", obj("kind" to "card_purchase", "card" to cardId,
                                "date" to LocalDate.now().toString()))
                        }) { Text("Record purchase") }
                        TextButton(enabled = !model.busy, onClick = {
                            model.begin("Pay card", obj("kind" to "pay_card", "card" to cardId,
                                "amount" to card.optJSONObject("owed")?.str("exact").orEmpty(),
                                "date" to LocalDate.now().toString()))
                        }) { Text("Pay card") }
                    }
                    if (detail.rows("unreserved").isNotEmpty()) {
                        TextButton(enabled = !model.busy, onClick = {
                            fixReserves(detail.rows("unreserved").map { it.str("id") })
                        }) { Text("Add all reserve lines") }
                    }
                }
                items(detail.rows("unreserved")) { row ->
                    Entry(row.str("description"), row.str("date"), row.money("missing")) { model.edit(row.str("id")) }
                    TextButton(onClick = { fixReserves(listOf(row.str("id"))) }, enabled = !model.busy) {
                        Text("Add reserve lines")
                    }
                }
                if (detail.rows("sources").isNotEmpty()) item { Heading("Money set aside") }
                items(detail.rows("sources")) { source ->
                    Entry(source.str("name"), amount = source.money("amount"))
                    LinearProgressIndicator(progress = { source.optDouble("share", 0.0).toFloat().coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth())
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
            "activity" -> {
                item {
                    Choice("Changes made by", page.args.str("actor"),
                        listOf("" to "All", "mcp" to "MCP", "app" to "This app", "external" to "External")) { actor ->
                        model.filter(page.copy(args = obj("actor" to actor)))
                    }
                }
                items(rows) { row ->
                    val agent = row.str("agent").takeIf(String::isNotBlank)?.let { "Agent · $it" }.orEmpty()
                    Entry(row.str("summary"), listOf(row.str("date"),
                        row.str("user").ifEmpty { row.str("actor_label") }, row.str("short"), agent)
                        .filter(String::isNotEmpty).joinToString(" · ")) {
                        model.go(Page("diff", "Revision ${row.str("short")}", row))
                    }
                }
            }
            "diff" -> {
                item {
                    Heading(page.args.str("summary"))
                    Text("${page.args.str("actor_label")} · ${page.args.str("date")}")
                    val transaction = page.args.str("transaction_id")
                    if (transaction.isNotEmpty()) Row {
                        TextButton(onClick = { model.edit(transaction) }, enabled = !model.busy) { Text("Open transaction") }
                        TextButton(onClick = {
                            model.begin("Void transaction", obj("kind" to "void", "id" to transaction))
                        }, enabled = !model.busy) { Text("Void transaction") }
                    }
                }
                items(rows) { row ->
                    val color = when (row.str("kind")) {
                        "add" -> MaterialTheme.colorScheme.primary
                        "del" -> MaterialTheme.colorScheme.error
                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                    }
                    Text(row.str("text"), color = color, fontFamily = FontFamily.Monospace)
                }
            }
            "report" -> {
                val month = YearMonth.of(page.args.optInt("year"), page.args.optInt("month"))
                val kind = page.args.str("kind")
                fun selectReport(nextKind: String = kind, nextMonth: YearMonth = month) {
                    model.filter(page.copy(args = reportArgs(nextKind, nextMonth)))
                }
                item {
                    Choice("Report", kind, reportTitles) { selectReport(nextKind = it) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = { selectReport(nextMonth = month.minusMonths(1)) }, enabled = !model.busy) {
                            Text("Previous")
                        }
                        Text(month.format(DateTimeFormatter.ofPattern("LLLL yyyy")), Modifier.weight(1f))
                        TextButton(onClick = { selectReport(nextMonth = month.plusMonths(1)) }, enabled = !model.busy) {
                            Text("Next")
                        }
                    }
                }
                if (kind == "categories") {
                    if (rows.isEmpty()) item { Text("No spending in ${month.format(DateTimeFormatter.ofPattern("LLLL yyyy"))}") }
                    items(rows) { row ->
                        val change = row.money("change")
                        val uncategorized = row.optBoolean("uncategorized")
                        Entry(row.str("name"), if (change.isEmpty()) "" else "Change from previous month  $change",
                            row.money("amount")) {
                            register(row.str("account"), row.str("name"))
                        }
                        LinearProgressIndicator(progress = { row.optDouble("share", 0.0).toFloat().coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth(),
                            color = if (uncategorized) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                    }
                } else {
                    if (kind == "cash_flow") item { CashFlowBridge(data.rows("bars")) }
                    item { ReportDetails(data) }
                }
            }
            "recurring" -> {
                val schedules = data.rows("schedules")
                val homes = data.rows("accounts").filter { it.str("kind") == "money" }
                item {
                    if (homes.size > 1) Choice("Account", scheduleHome, listOf("" to "All accounts") +
                        homes.map { it.str("account") to it.str("display_name") }) { scheduleHome = it }
                    if (schedules.isNotEmpty()) Field("Search schedules", listQuery, { listQuery = it })
                    Button(onClick = {
                        val definition = obj("first_due" to LocalDate.now().toString(),
                            "rule" to obj("type" to "monthly", "interval" to 1,
                                "day" to obj("type" to "numbered", "day" to 1)))
                        if (scheduleHome.isNotEmpty()) definition.put("home", scheduleHome)
                        model.begin("New schedule", obj("kind" to "schedule", "operation" to
                            obj("action" to "create", "active" to true, "definition" to definition)))
                    }, enabled = !model.busy) { Text("New schedule") }
                }
                items(schedules.filter { row ->
                    val definition = row.optJSONObject("definition") ?: JSONObject()
                    (scheduleHome.isEmpty() || definition.str("home") == scheduleHome) &&
                        listOf("name", "reserve_name").any { definition.str(it).contains(listQuery.trim(), ignoreCase = true) }
                }) { row ->
                    val definition = row.optJSONObject("definition") ?: JSONObject()
                    val active = row.optBoolean("active")
                    val status = row.str("status")
                    val details = when (status) {
                        "ended" -> "Ended"
                        "paused" -> "Paused"
                        else -> row.str("next_creation").takeIf(String::isNotBlank)?.let { "Next creation $it" }.orEmpty()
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
                val bills = data.rows("bills")
                val accounts = data.rows("accounts").associate { it.str("account") to it.str("display_name") }
                val today = data.str("today").ifEmpty { LocalDate.now().toString() }
                fun past(row: JSONObject): Boolean {
                    val due = row.optJSONObject("plan")?.str("due").orEmpty()
                    return row.str("funded").toBigDecimalOrNull()?.signum() == 0 &&
                        (row.str("payment").isNotEmpty() || due.isEmpty() || due < today)
                }
                val (historical, active) = bills.filter { row ->
                    val plan = row.optJSONObject("plan") ?: JSONObject()
                    listOf(plan.str("name"), accounts[row.str("home")].orEmpty(), accounts[plan.str("category")].orEmpty())
                        .any { it.contains(listQuery.trim(), ignoreCase = true) }
                }.partition(::past)
                val visible = active.sortedWith(compareBy<JSONObject> {
                    it.optJSONObject("plan")?.str("due").orEmpty().ifEmpty { "9999-12-31" }
                }.thenBy { it.optJSONObject("plan")?.str("name").orEmpty() }) +
                    if (reserveHistory || listQuery.isNotBlank()) historical.sortedByDescending {
                        it.optJSONObject("plan")?.str("due").orEmpty()
                    } else emptyList()
                item {
                    Button(onClick = { newSatchel(model) }, enabled = !model.busy) { Text("New satchel") }
                    if (bills.isNotEmpty()) Field("Search satchels", listQuery, { listQuery = it })
                    if (historical.isNotEmpty() && listQuery.isBlank()) {
                        FilterChip(reserveHistory, { reserveHistory = !reserveHistory }, { Text("History") })
                    }
                    if (visible.isEmpty()) Text(if (listQuery.isBlank()) "No bills to fund" else "No matching satchels")
                }
                items(visible) { row ->
                    val plan = row.optJSONObject("plan") ?: JSONObject()
                    val details = listOf(row.str("month"), accounts[row.str("home")].orEmpty(), accounts[plan.str("category")].orEmpty(),
                        if (row.str("payment").isNotEmpty()) "Paid" else plan.str("due").takeIf(String::isNotBlank)?.let { "Due $it" }.orEmpty())
                    val commodity = data.str("commodity")
                    val funded = row.str("funded")
                    val target = plan.str("target")
                    val inProgress = target.isNotEmpty() && row.str("payment").isEmpty()
                    Entry(plan.str("name"), details.filter(String::isNotBlank).joinToString(" · "),
                        if (inProgress) "$funded of $target $commodity" else "$funded $commodity") {
                        model.begin("Edit satchel", obj("kind" to "reserve", "operation" to
                            obj("action" to "update", "id" to row.str("id"), "home" to row.str("home"), "plan" to plan)))
                    }
                    if (inProgress) {
                        val goal = target.toBigDecimalOrNull()
                        val amount = funded.toBigDecimalOrNull()
                        if (goal != null && goal.signum() > 0 && amount != null) {
                            LinearProgressIndicator(
                                progress = { amount.divide(goal, MathContext.DECIMAL32).toFloat().coerceIn(0f, 1f) },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                    Row {
                        val actions = if (funded.toBigDecimalOrNull()?.signum() == 1)
                            listOf("Set aside" to "fund", "Return to pocket" to "free") else listOf("Set aside" to "fund")
                        actions.forEach { (title, action) ->
                            TextButton(onClick = {
                                model.begin(title, obj("kind" to "reserve", "operation" to obj("action" to action,
                                    "id" to row.str("id"), "date" to LocalDate.now().toString())))
                            }, enabled = !model.busy) { Text(title) }
                        }
                    }
                    row.optJSONArray("payments")?.let { payments ->
                        repeat(payments.length()) { index ->
                            val id = payments.optString(index)
                            TextButton(onClick = { model.edit(id) }, enabled = !model.busy) { Text("Open transaction #$id") }
                        }
                    }
                }
            }
            "more" -> {
                item { Entry("Assistant", onClick = { model.go(Page("assistant", "Assistant")) }) }
                item { Entry("Transactions", onClick = { register("", "Transactions") }) }
                item { Entry("Recurring", onClick = { model.go(Page("recurring", "Recurring")) }) }
                item { Entry("Manage satchels", onClick = { model.go(Page("reserves", "Manage satchels")) }) }
                item { Entry("Cards", onClick = { model.go(Page("cards", "Cards")) }) }
                item { Entry("Loans", onClick = { model.go(Page("loans", "Loans")) }) }
                item { Entry("People", onClick = { model.go(Page("people", "People")) }) }
                item { Entry("Bank connections", onClick = { model.go(Page("bank", "Bank connections")) }) }
                item { Entry("Activity", onClick = { model.go(Page("activity", "Activity")) }) }
                item { Heading("Reports") }
                items(reportTitles) { (kind, title) -> Entry(title, onClick = { report(kind) }) }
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
                item { CommoditySettings(model) }
                item { AiSettings(model) }
            }
        }
        if (model.data is JSONArray && rows.isEmpty() && page.view !in setOf("report", "diff")) {
            item { Text(if (page.view == "activity") "No changes" else "Nothing to show", Modifier.padding(16.dp)) }
        }
    }
}

internal fun reportArgs(kind: String, month: YearMonth) =
    obj("kind" to kind, "year" to month.year, "month" to month.monthValue)

@Composable
private fun HomeBreakdown(home: JSONObject) {
    val colors = MaterialTheme.colorScheme
    val segments = listOf(
        Triple("free", "Available to spend", colors.primary),
        Triple("funds", "Satchels", colors.secondary),
        Triple("reserves", "Set aside for card payments", colors.tertiary),
    )
    Canvas(Modifier.fillMaxWidth().height(8.dp)) {
        var start = 0f
        segments.forEach { (key, _, color) ->
            val fraction = home.optDouble("${key}_share", 0.0).toFloat().coerceIn(0f, 1f - start)
            drawRect(color, Offset(start * size.width, 0f), Size(fraction * size.width, size.height))
            start = (start + fraction).coerceAtMost(1f)
        }
    }
    segments.forEach { (key, label, color) ->
        Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Canvas(Modifier.size(8.dp)) { drawRect(color) }
            Text("$label  ${home.money(key)}", Modifier.padding(start = 8.dp))
        }
    }
}

@Composable
private fun CashFlowBridge(bars: List<JSONObject>) {
    if (bars.isEmpty()) return
    val colors = MaterialTheme.colorScheme
    Canvas(Modifier.fillMaxWidth().height(124.dp)) {
        val stride = size.width / bars.size
        bars.forEachIndexed { index, bar ->
            val high = bar.optDouble("hi", 0.0).toFloat().coerceIn(0f, 1f)
            val low = bar.optDouble("lo", 0.0).toFloat().coerceIn(0f, high)
            val color = when (bar.str("kind")) {
                "up" -> colors.primary
                "down" -> colors.error
                else -> colors.secondary
            }
            val height = ((high - low) * size.height).coerceAtLeast(2.dp.toPx())
            drawRect(color, Offset(stride * (index + 0.2f), ((1f - high) * size.height).coerceAtMost(size.height - height)),
                Size(stride * 0.6f, height))
        }
    }
}

@Composable
private fun ReportDetails(data: JSONObject) {
    val totals = listOf("income" to "Income", "expenses" to "Expenses", "net" to "Net income")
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

@Composable
private fun CommoditySettings(model: BooksModel) {
    var action by rememberSaveable { mutableStateOf("declare") }
    var symbol by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var places by rememberSaveable { mutableStateOf("2") }
    var date by rememberSaveable { mutableStateOf(LocalDate.now().toString()) }
    var price by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(model.book) { model.readUnits() }
    val main = model.units.str("symbol")
    val current = symbol.ifEmpty { main }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Heading("Currency")
        Entry("Main currency", amount = main)
        Choice("Action", action, listOf("declare" to "Add", "rename" to "Rename", "remove" to "Remove",
            "set_main" to "Main currency", "price" to "Unit price")) { action = it }
        if (action != "declare") {
            Choice("Currency", current, model.units.rows("commodities").map { it.str("symbol") to it.str("symbol") }) { symbol = it }
        }
        if (action in setOf("declare","rename")) Field("Name", name, { name = it })
        if (action == "declare") Field("Decimal places", places, { places = it })
        if (action == "price") {
            Field("Date", date, { date = it })
            Field("Unit price ($main)", price, { price = it })
        }
        Button(enabled = !model.busy && main.isNotEmpty(), onClick = {
            val body = obj("action" to action, "symbol" to if (action == "declare") name else current)
            when (action) {
                "declare" -> body.put("places", places.toIntOrNull())
                "rename" -> body.put("to", name)
                "price" -> body.put("price", price).put("date", date)
            }
            model.saveUnit(body)
        }) { Text("Save currency") }
        for (row in model.holdings.rows("holdings")) {
            Entry(row.str("commodity"),row.str("quantity"),if (row.isNull("value")) "No price" else row.str("value") + " " + main)
        }
        Entry("Net worth", amount = model.holdings.str("net_worth") + " " + main)
    }
}
