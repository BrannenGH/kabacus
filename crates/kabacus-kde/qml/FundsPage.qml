// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Reserves: each bank account, then that account's funds and card reserves.
pragma ComponentBehavior: Bound
import QtQuick
import me.hallb.kabacus

ListDetail {
    id: page
    objectName: "funds"
    title: app.labels.Funds

    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: page.ledger; view: "funds"; owner: page }
    readonly property var homes: fetch.value || []
    readonly property string problem: fetch.problem
    emptyTitle: problem !== "" ? i18n("Can't load reserves") : i18n("No bank accounts with reserves yet")
    emptyExplanation: problem
    rows: homes.map(home => ({
        key: home.home.account,
        title: home.home.name,
        amount: home.home.free,
    }))
    onOpened: (row) => app.showDetail(fundDetail, { account: row.key })
    actions: [page.app.refreshAction]

    Component {
        id: fundDetail
        FundDetail { app: page.app }
    }
}
