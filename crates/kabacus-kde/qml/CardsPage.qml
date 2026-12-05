// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Credit: each card, then what it owes and what its reserve holds.
pragma ComponentBehavior: Bound
import QtQuick
import me.hallb.kabacus

ListDetail {
    id: page
    objectName: "cards"
    title: app.labels.Cards

    property string focusCard: ""
    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: page.ledger; view: "cards"; owner: page }
    // A card named from elsewhere comes first; otherwise a card that still
    // needs reserve lines, so that work is the open detail.
    readonly property var cards: (fetch.value || []).slice()
        .sort((a, b) => {
            if (focusCard !== "") return (b.card.card === focusCard) - (a.card.card === focusCard)
            return (b.unreserved.length > 0) - (a.unreserved.length > 0)
        })
    readonly property string problem: fetch.problem
    emptyTitle: problem !== "" ? i18n("Can't load cards") : i18n("No credit cards")
    emptyExplanation: problem
    rows: cards.map(item => ({
        key: item.card.card,
        title: item.card.name,
        amount: item.card.owed,
        icon: "view-financial-account-credit-card",
    }))
    onOpened: (row) => app.showDetail(cardDetail, { cardId: row.key })
    actions: [page.app.refreshAction]

    onFocusCardChanged: if (focusCard !== "") pendingKey = focusCard
    Component.onCompleted: if (focusCard !== "") pendingKey = focusCard

    Component {
        id: cardDetail
        CardDetail { app: page.app }
    }
}
