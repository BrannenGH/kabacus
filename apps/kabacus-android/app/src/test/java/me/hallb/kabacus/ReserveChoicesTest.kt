// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import org.junit.Assert.assertEquals
import org.junit.Test

class ReserveChoicesTest {
    private fun fund(name: String, amount: String, due: String = "") =
        ReserveOption("assets:bank:checking:${name.lowercase()}", name, amount, due, "$$amount")
    private val funds = listOf(
        fund("Groceries", "240.00", "2026-12-20"),
        fund("Car insurance", "112.40", "2026-12-12"),
        fund("Holiday gifts", "60.00", "2026-12-11"),
        fund("Repairs", "500.00"),
        fund("January rent", "0.00", "2027-01-01"),
        fund("Passport renewal", "0.00", "2026-10-17"),
        fund("Bathroom renovation", "0"),
    )
    private fun names(list: List<ReserveOption>) = list.map { it.name }

    @Test fun reservesThatCoverTheAmountComeFirstNearestDueDateFirst() {
        val (ready, empty) = reserveChoices(funds, "2026-12-10", "100.00", "2026-12-10")
        assertEquals(listOf("Car insurance", "Groceries", "Repairs", "Holiday gifts", "January rent"), names(ready))
        assertEquals(listOf("Bathroom renovation", "Passport renewal"), names(empty))
    }

    @Test fun theDueDateIsMeasuredFromTheTransactionsDate() {
        val (ready, _) = reserveChoices(funds, "2026-12-21", "50", "2026-12-10")
        assertEquals(listOf("Groceries", "Car insurance", "Holiday gifts"), names(ready).take(3))
    }

    @Test fun amountsCompareExactly() {
        val exact = listOf(fund("Utilities", "0.30", "2026-12-30"), fund("Coffee", "0.29", "2026-12-11"))
        assertEquals(listOf("Utilities", "Coffee"), names(reserveChoices(exact, "2026-12-10", "0.3", "2026-12-10").first))
    }

    @Test fun withNoAmountYetEveryReserveWithMoneyCoversIt() {
        val (ready, _) = reserveChoices(funds, "", "", "2026-12-10")
        assertEquals(listOf("Holiday gifts", "Car insurance", "Groceries", "January rent", "Repairs"), names(ready))
    }
}
