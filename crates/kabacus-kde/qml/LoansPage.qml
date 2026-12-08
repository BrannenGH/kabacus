// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Loans: each loan, then its register. A mortgage and an installment
// loan will get pages of their own.
pragma ComponentBehavior: Bound
import QtQuick
import me.hallb.kabacus

ListDetail {
    id: page
    objectName: "loans"
    title: app.labels.Loans

    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: page.ledger; view: "loans"; owner: page }
    readonly property string problem: fetch.problem
    emptyTitle: app.needsSignIn ? i18n("Not signed in") : problem !== "" ? i18n("Can't reach kabacus-server") : i18n("No loans")
    emptyExplanation: problem !== "" ? problem : i18n("A loan or a mortgage shows here when it is in the books.")
    rows: (fetch.value || []).map(row => ({
        key: row.account,
        title: row.name,
        amount: row.balance,
        icon: "view-bank",
    }))
    onOpened: (row) => app.showRegister(row.key, row.title)
    actions: [page.app.refreshAction]
}
