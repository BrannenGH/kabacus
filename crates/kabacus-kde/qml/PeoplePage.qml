// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// People: each person, then their statement.
pragma ComponentBehavior: Bound
import QtQuick
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

ListDetail {
    id: page
    objectName: "people"
    title: app.labels.People

    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: page.ledger; view: "people"; owner: page }
    readonly property string problem: fetch.problem
    emptyTitle: problem !== "" ? i18n("Can't load people") : i18n("Nobody owes or is owed anything")
    emptyExplanation: problem
    rows: (fetch.value || []).map(person => ({
        key: person.name,
        title: person.display,
        subtitle: person.label,
        amount: person.net,
        avatar: person.display,
        accessible: person.display,
    }))
    onOpened: (row) => app.showDetail(statementPage, { person: row.key, displayName: row.title })
    actions: [splitAction, page.app.refreshAction]
    Kirigami.Action {
        id: splitAction
        text: i18nc("@action split a cost with someone", "Split")
        icon.name: "split"
        enabled: page.app.canWrite
        onTriggered: page.app.openForm("split")
    }

    Component {
        id: statementPage
        StatementPage { app: page.app }
    }
}
