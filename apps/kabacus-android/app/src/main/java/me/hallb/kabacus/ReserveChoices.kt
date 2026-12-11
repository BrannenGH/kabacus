// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import java.math.BigDecimal
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.abs

/** A reserve that can pay for a transaction: `amount` is its exact balance, `due` YYYY-MM-DD or empty. */
internal data class ReserveOption(
    val account: String, val name: String, val amount: String, val due: String, val balance: String,
)

private fun exact(text: String) = text.replace(",", "").trim().toBigDecimalOrNull() ?: BigDecimal.ZERO

/**
 * Reserves that cover `amount` first, then by how near their due date is to
 * `date` (undated last). Empty reserves with no due date or one before
 * `today` are the second list.
 */
internal fun reserveChoices(
    funds: List<ReserveOption>, date: String, amount: String, today: String,
): Pair<List<ReserveOption>, List<ReserveOption>> {
    val need = exact(amount)
    val day = runCatching { LocalDate.parse(date) }.getOrElse { LocalDate.parse(today) }
    fun near(fund: ReserveOption) =
        if (fund.due.isEmpty()) Long.MAX_VALUE else abs(ChronoUnit.DAYS.between(day, LocalDate.parse(fund.due)))
    val (empty, ready) = funds.partition { exact(it.amount).signum() == 0 && (it.due.isEmpty() || it.due < today) }
    return ready.sortedWith(compareByDescending<ReserveOption> { exact(it.amount) >= need }
        .thenBy(::near).thenBy(String.CASE_INSENSITIVE_ORDER) { it.name }) to
        empty.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
}
