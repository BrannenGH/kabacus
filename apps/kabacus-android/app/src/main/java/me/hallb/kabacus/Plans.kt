// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject

@Composable
internal fun PlanFields(kind: String, operation: JSONObject, accounts: List<JSONObject>, update: (JSONObject) -> Unit) {
    val action = operation.str("action")
    fun set(key: String, value: Any) = update(JSONObject(operation.toString()).put(key, value))
    if (action == "set_active") {
        Text(if (operation.optBoolean("active")) "Resume this schedule?" else "Pause this schedule?")
        return
    }
    if (action in setOf("fund", "free")) {
        Field("Date (YYYY-MM-DD)", operation.str("date"), { set("date", it) })
        if (action == "fund") Field("Amount", operation.str("amount"), { set("amount", it) }, KeyboardType.Decimal)
        return
    }
    val recurring = kind == "schedule"
    val key = if (recurring) "definition" else "plan"
    val plan = operation.optJSONObject(key) ?: JSONObject()
    fun planField(field: String, value: Any) =
        set(key, JSONObject(plan.toString()).put(field, value))

    Field("Name", plan.str("name"), { planField("name", it) })
    val homes = accounts.filter { it.str("kind") == "money" }.map { it.str("account") to it.str("name") }
    val categories = listOf("" to "None") + accounts.filter { it.str("kind") == "expense" }
        .map { it.str("account") to it.str("name") }
    if (recurring || action == "create") {
        Choice("Bank account", if (recurring) plan.str("home") else operation.str("home"), homes) {
            if (recurring) planField("home", it) else set("home", it)
        }
    }
    Choice("Category", plan.str("category"), categories) {
        planField("category", if (it.isEmpty()) JSONObject.NULL else it)
    }
    Field("Target amount", plan.str("target"), { planField("target", if (it.isBlank()) JSONObject.NULL else it) },
        KeyboardType.Decimal)
    val due = if (recurring) "first_due" else "due"
    Field(if (recurring) "First due date (YYYY-MM-DD)" else "Due date (YYYY-MM-DD)", plan.str(due),
        { planField(due, if (!recurring && it.isBlank()) JSONObject.NULL else it) })
    if (!recurring) return

    Field("Reserve name", plan.str("reserve_name"), { planField("reserve_name", it) })
    val rule = plan.optJSONObject("rule") ?: JSONObject()
    val period = rule.str("type")
    val periods = listOf("daily" to "Daily", "weekly" to "Weekly", "monthly" to "Monthly",
        "yearly" to "Yearly", "specific_dates" to "Specific dates")
    fun ruleField(field: String, value: Any) = planField("rule", JSONObject(rule.toString()).put(field, value))
    Choice("Repeat", period, periods) {
        val next = obj("type" to it, "interval" to 1)
        when (it) {
            "weekly" -> next.put("weekdays", JSONArray(listOf(0)))
            "monthly" -> next.put("day", obj("type" to "numbered", "day" to 1))
            "yearly" -> next.put("month", 1).put("day", 1)
            "specific_dates" -> next.put("dates", JSONArray())
        }
        planField("rule", next)
    }
    if (period != "specific_dates") {
        Field("Interval", rule.str("interval"), { ruleField("interval", it.toIntOrNull() ?: 0) }, KeyboardType.Number)
    }
    val weekdays = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    when (period) {
        "weekly" -> {
            val selected = rule.optJSONArray("weekdays") ?: JSONArray()
            val days = List(selected.length()) { selected.getInt(it) }
            weekdays.forEachIndexed { index, day ->
                androidx.compose.material3.FilterChip(index in days, {
                    ruleField("weekdays", JSONArray(if (index in days) days - index else (days + index).sorted()))
                }, { Text(day) })
            }
        }
        "monthly" -> {
            val day = rule.optJSONObject("day") ?: JSONObject()
            val type = day.str("type")
            fun change(field: String, value: Any) = ruleField("day", JSONObject(day.toString()).put(field, value))
            Choice("Day", type, listOf("numbered" to "Day of the month", "last" to "Last day", "ordinal" to "Weekday")) {
                ruleField("day", when (it) {
                    "ordinal" -> obj("type" to it, "ordinal" to 1, "weekday" to 0)
                    "numbered" -> obj("type" to it, "day" to 1)
                    else -> obj("type" to it)
                })
            }
            if (type == "numbered") Field("Day of the month", day.str("day"),
                { change("day", it.toIntOrNull() ?: 0) }, KeyboardType.Number)
            if (type == "ordinal") {
                Field("Week of the month", day.str("ordinal"), { change("ordinal", it.toIntOrNull() ?: 0) }, KeyboardType.Number)
                Choice("Weekday", day.str("weekday"), weekdays.mapIndexed { index, value -> index.toString() to value }) {
                    change("weekday", it.toInt())
                }
            }
        }
        "yearly" -> {
            Field("Month", rule.str("month"), { ruleField("month", it.toIntOrNull() ?: 0) }, KeyboardType.Number)
            Field("Day of the month", rule.str("day"), { ruleField("day", it.toIntOrNull() ?: 0) }, KeyboardType.Number)
        }
        "specific_dates" -> {
            val dates = rule.optJSONArray("dates") ?: JSONArray()
            Field("Dates (comma-separated)", List(dates.length()) { dates.getString(it) }.joinToString(","), {
                ruleField("dates", JSONArray(it.split(',').map(String::trim)))
            })
        }
    }
    val end = plan.optJSONObject("end") ?: JSONObject()
    Choice("Ends", end.str("type"), listOf("" to "Never", "date" to "On a date", "count" to "After occurrences")) {
        planField("end", when (it) {
            "date" -> obj("type" to it, "due" to "")
            "count" -> obj("type" to it, "occurrences" to 1)
            else -> JSONObject.NULL
        })
    }
    when (end.str("type")) {
        "date" -> Field("End date (YYYY-MM-DD)", end.str("due"), { planField("end", obj("type" to "date", "due" to it)) })
        "count" -> Field("Occurrences", end.str("occurrences"), {
            planField("end", obj("type" to "count", "occurrences" to (it.toIntOrNull() ?: 0)))
        }, KeyboardType.Number)
    }
}
