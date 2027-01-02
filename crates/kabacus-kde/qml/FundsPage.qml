// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Reserves: each bank account, then that account's funds and card reserves.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

ListDetail {
    id: page
    objectName: "funds"
    title: i18n("Money I’ve Set Aside")

    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: page.ledger; view: "funds_summary"; owner: page }
    readonly property var homes: fetch.value?.homes ?? []
    readonly property string problem: fetch.problem
    emptyTitle: problem !== "" ? i18n("Can't load satchels") : i18n("Nothing is set aside yet")
    emptyExplanation: problem
    heading: ColumnLayout {
        width: parent ? parent.width : 0
        visible: page.app.narrow || page.fetch.value?.change != null
        Loader {
            active: page.app.narrow
            Layout.fillWidth: true
            sourceComponent: BillReserves { app: page.app; actionsOnly: true }
        }
        Controls.Label {
            visible: page.fetch.value?.change != null
            Layout.fillWidth: true
            Layout.margins: Kirigami.Units.smallSpacing
            wrapMode: Text.Wrap
            text: i18n("Change in unassigned money")
        }
        Controls.Label {
            visible: page.fetch.value?.change != null
            Layout.fillWidth: true
            Layout.margins: Kirigami.Units.smallSpacing
            wrapMode: Text.Wrap
            text: page.fetch.value?.change
                ? i18nc("%1 is the change in Cash on Hand, %2 a date", "%1 since %2", page.fetch.value.change.text, page.fetch.value.compare_to)
                : ""
        }
    }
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
