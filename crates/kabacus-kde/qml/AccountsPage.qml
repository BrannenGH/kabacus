// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import QtCore as Core
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

ListDetail {
    id: page
    objectName: "accounts"
    title: app.labels.Accounts

    property string open: ""
    property bool openAll: false
    property bool searchOnOpen: false
    property string searchText: ""
    openFirst: !searchOnOpen && open === "" && !app.narrow
    readonly property var ledger: app.ledger
    readonly property string allTransactionsLabel: i18n("All transactions")
    property Fetch fetch: Fetch { ledger: page.ledger; view: "accounts"; owner: page }
    property Fetch overview: Fetch { ledger: page.ledger; view: "overview" }
    readonly property var categoryWarning: overview.value?.warnings.find(w => w.code === "uncategorized")
    readonly property string problem: fetch.problem
    emptyTitle: app.needsSignIn ? i18n("Not signed in") : problem !== "" ? i18n("Can't reach kabacus-server") : i18n("No accounts")
    emptyExplanation: problem
    // An empty clearing account is idle: its money has been split.
    function idle(group, row) { return group.kind === "clearing" && row.balance.tone === "zero" }
    readonly property int hiddenCount: (fetch.value || []).reduce((n, g) => n + g.rows.filter(row => page.idle(g, row)).length, 0)
    rows: {
        const out = []
        for (const g of fetch.value || []) {
            g.rows.filter(row => showAllAction.checked || !page.idle(g, row)).forEach((row, i) => out.push({
                key: row.account,
                title: row.name,
                subtitle: row.detail,
                amount: row.balance,
                group: i === 0 ? g.title : "",
            }))
        }
        return out
    }
    onOpened: (row) => app.showRegister(row.key, row.title)

    Component.onCompleted: {
        if (searchOnOpen) {
            Qt.callLater(() => {
                page.selected = ""
                page.app.showRegister("", page.allTransactionsLabel).openSearch(page.searchText)
            })
        } else if (open !== "" || openAll) {
            selected = open
            app.showRegister(open, openAll ? allTransactionsLabel : open)
        }
    }

    actions: [addAction, showAllAction, page.app.searchAction, page.app.refreshAction]
    Kirigami.Action {
        id: addAction
        text: i18n("Add transaction")
        icon.name: "list-add"
        displayHint: Kirigami.DisplayHint.KeepVisible
        enabled: page.app.canWrite
        onTriggered: page.app.openChooser()
    }
    Kirigami.Action {
        id: showAllAction
        objectName: "showAllAccounts"
        text: i18n("Show all")
        icon.name: "view-hidden"
        checkable: true
        displayHint: Kirigami.DisplayHint.KeepVisible
        visible: checked || page.hiddenCount > 0
    }
    Core.Settings {
        category: "accounts"
        property alias showAll: showAllAction.checked
    }

    heading: Component {
        ColumnLayout {
            width: ListView.view.width
            spacing: Kirigami.Units.largeSpacing
            Kirigami.InlineMessage {
                Layout.fillWidth: true
                Layout.leftMargin: Kirigami.Units.largeSpacing
                Layout.rightMargin: Kirigami.Units.largeSpacing
                visible: !!page.categoryWarning
                type: Kirigami.MessageType.Warning
                text: page.categoryWarning?.message || ""
                actions: [Kirigami.Action {
                    text: i18n("Fix")
                    onTriggered: {
                        const account = page.categoryWarning.account
                        page.selected = account
                        page.app.showRegister(account, account)
                    }
                }]
            }
            Controls.ItemDelegate {
                id: allTransactions
                Layout.fillWidth: true
                Layout.leftMargin: Kirigami.Units.largeSpacing
                Layout.rightMargin: Kirigami.Units.largeSpacing
                Layout.bottomMargin: Kirigami.Units.largeSpacing
                Layout.minimumHeight: page.app.narrow ? 56 : implicitHeight
                text: page.allTransactionsLabel
                Accessible.name: text
                highlighted: activeFocus || page.selected === ""
                onClicked: {
                    page.selected = ""
                    page.app.showRegister("", text)
                }
                contentItem: RowLayout {
                    Controls.Label {
                        Layout.fillWidth: true
                        text: allTransactions.text
                        font.bold: true
                        wrapMode: Text.Wrap
                        color: allTransactions.highlighted ? Kirigami.Theme.highlightedTextColor : Kirigami.Theme.textColor
                    }
                    Kirigami.Icon {
                        source: page.LayoutMirroring.enabled ? "go-previous" : "go-next"
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small
                        Layout.preferredHeight: Layout.preferredWidth
                    }
                }
            }
        }
    }
}
