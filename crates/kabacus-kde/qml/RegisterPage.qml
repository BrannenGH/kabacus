// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// An account's register, newest first. Balances are
// colour coded; unreserved card transactions use rowUnreserved (design/tokens.json). Clicking a row edits it
// in place.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "register"
    // Empty `account`: every real account's transactions together.
    readonly property bool all: account === ""
    title: all ? i18n("All transactions") : account === "expenses:uncategorized" ? i18n("Categorize") : accountName !== "" ? accountName : account

    property string account: ""
    property string accountName: ""
    property bool unreservedOnly: false
    property bool fundTransfers: false
    readonly property var rows: fetch.value || []
    readonly property string problem: fetch.problem

    required property var app
    readonly property var ledger: app.ledger
    readonly property var tokens: Theme.of(Kirigami.Theme.backgroundColor)
    readonly property bool oneLine: width > Kirigami.Units.gridUnit * 34
    readonly property var chipLabels: ({
        unreserved: i18nc("a card transaction without its reserve lines", "unreserved"),
        move: i18nc("money moved between an account and its funds", "within account")
    })
    // One line: the chips' column is as wide as the longest of them in
    // the user's language (translations run longer than English), at
    // least 7 grid units.
    readonly property real chipColumnWidth: Math.max(Kirigami.Units.gridUnit * 7,
        unreservedSizer.implicitWidth, moveSizer.implicitWidth)

    property bool searchOpen: false
    signal searchClosed()
    function openSearch() {
        searchOpen = true
        Qt.callLater(() => search.forceActiveFocus(Qt.ShortcutFocusReason))
    }
    function clearSearch() {
        searchTimer.stop()
        search.clear()
        query = ""
    }
    function closeSearch() {
        clearSearch()
        searchOpen = false
        searchClosed()
    }
    property string query: ""
    function editRow(row: var) {
        if (row && row.id !== "" && app.canWrite) {
            app.selectedRow = String(row.id)
            app.openEdit(row.id)
        }
    }
    property Fetch fetch: Fetch {
        ledger: page.ledger
        view: "register"
        args: ({ account: page.account, text: page.query, unreservedOnly: page.unreservedOnly, fundTransfers: page.fundTransfers })
        owner: page
    }

    // Only accounts a statement comes for can be reconciled (the server
    // refuses the rest): banks, cards, loans and investments.
    property Fetch kinds: Fetch { ledger: page.ledger; view: "picker" }
    readonly property bool reconcilable: (kinds.value ? kinds.value.accounts : [])
        .some(a => a.account === page.account && !a.account.startsWith("equity")
            && ["money", "revolving-debt", "term-liability", "non-liquid"].includes(a.kind))
    readonly property bool linked: (kinds.value?.accounts || []).some(account => account.account === page.account && account.simplefin_linked)
    readonly property bool importable: (kinds.value ? kinds.value.accounts : [])
        .some(a => a.account === page.account && !a.synthetic && ["money", "revolving-debt"].includes(a.kind))

    actions: [...registerActions, page.app.refreshAction]
    readonly property list<Kirigami.Action> registerActions: [
        Kirigami.Action { text: i18n("Add transaction"); icon.name: "list-add"; displayHint: page.app.narrow ? Kirigami.DisplayHint.AlwaysHide : Kirigami.DisplayHint.KeepVisible; enabled: page.app.canWrite; onTriggered: page.app.openChooser(page.account) },
        Kirigami.Action {
            text: i18n("Search")
            icon.name: "search"
            visible: !page.app.narrow
            displayHint: Kirigami.DisplayHint.KeepVisible
            onTriggered: page.openSearch()
        },
        Kirigami.Action {
            text: i18n("Account type")
            icon.name: "document-properties"
            displayHint: Kirigami.DisplayHint.AlwaysHide
            enabled: page.app.canWrite && page.kinds.value !== null
            onTriggered: {
                const account = page.kinds.value.accounts.find(a => a.account === page.account)
                if (account) page.app.openForm("account_type", { account: account.account, synthetic: account.synthetic })
            }
        },
        Kirigami.Action {
            text: i18nc("@action compare an account with its statement", "Reconcile…")
            icon.name: "dialog-ok-apply"
            displayHint: page.app.narrow ? Kirigami.DisplayHint.AlwaysHide : 0
            visible: page.reconcilable
            onTriggered: page.app.openReconcile(page.account, page.title)
        },
        Kirigami.Action {
            text: i18n("Import statement…")
            icon.name: "document-import"
            displayHint: page.app.narrow ? 0 : Kirigami.DisplayHint.AlwaysHide
            visible: page.importable
            enabled: page.app.canWrite
            onTriggered: page.app.openStatementImport(page.account, page.title)
        },
        Kirigami.Action { text: page.app.bankStatus?.connected ? i18n("Sync") : i18n("Connect"); icon.name: "view-refresh"; visible: page.linked && page.app.bankStatus !== null; enabled: page.app.canWrite; onTriggered: page.app.openBankSync() }
    ]

    header: Controls.ToolBar {
        visible: !page.app.narrow || page.searchOpen
        height: visible ? implicitHeight : 0
        contentItem: RowLayout {
            Kirigami.Heading {
                visible: !page.app.narrow
                text: page.title
                textFormat: Text.PlainText
                elide: Text.ElideRight
                level: 3
                Layout.fillWidth: true
            }
            Kirigami.SearchField {
                id: search
                Accessible.name: i18n("Search")
                focusSequence: ""
                autoAccept: false
                placeholderText: i18n("Search payee, memo, account")
                Layout.fillWidth: page.app.narrow
                Layout.preferredWidth: Kirigami.Units.gridUnit * 14
                onAccepted: {
                    searchTimer.stop()
                    page.query = text.trim()
                }
                onTextChanged: {
                    if (text.trim() === "") {
                        searchTimer.stop()
                        page.query = ""
                    } else searchTimer.restart()
                }
                Keys.priority: Keys.BeforeItem
                Keys.onEscapePressed: event => {
                    if (text !== "") page.clearSearch()
                    else if (page.app.narrow) page.closeSearch()
                    else event.accepted = false
                }
                Keys.onDownPressed: event => {
                    if (register.count > 0) register.forceActiveFocus(Qt.TabFocusReason)
                    else event.accepted = false
                }
            }
            // Not shown: they measure the chips for chipColumnWidth.
            Kirigami.Chip { id: unreservedSizer; visible: false; closable: false; checkable: false; text: page.chipLabels.unreserved }
            Kirigami.Chip { id: moveSizer; visible: false; closable: false; checkable: false; text: page.chipLabels.move }
            Controls.Switch {
                visible: !page.app.narrow
                text: i18n("Fund transfers")
                checked: page.fundTransfers
                onToggled: page.fundTransfers = checked
            }
            Controls.Switch {
                id: unreservedSwitch
                visible: !page.app.narrow
                text: i18n("Unreserved only")
                checked: page.unreservedOnly
                onToggled: page.unreservedOnly = checked
            }
        }
        Timer {
            id: searchTimer
            interval: 300
            onTriggered: page.query = search.text.trim()
        }
    }

    ListView {
        id: register
        activeFocusOnTab: count > 0
        keyNavigationEnabled: true
        onActiveFocusChanged: if (activeFocus && currentIndex < 0 && count > 0) currentIndex = 0
        Keys.onReturnPressed: page.editRow(page.rows[currentIndex])
        Keys.onEnterPressed: page.editRow(page.rows[currentIndex])
        Keys.onSpacePressed: page.editRow(page.rows[currentIndex])
        Accessible.role: Accessible.List
        // Room for the floating Add button on a phone.
        bottomMargin: page.app.narrow ? Kirigami.Units.gridUnit * 4 : 0
        model: page.rows
        spacing: page.app.narrow ? 8 : 0
        delegate: FocusScope {
            id: dayGroup
            required property var modelData
            required property int index
            width: ListView.view.width
            height: dayLayout.implicitHeight
            ColumnLayout {
            id: dayLayout
            anchors.fill: parent
            spacing: page.app.narrow ? 8 : 0
            Controls.Label {
                visible: page.app.narrow && (dayGroup.index === 0 || page.rows[dayGroup.index - 1].date !== dayGroup.modelData.date)
                text: dayGroup.modelData.date
                padding: 8
                font.bold: true
            }
            Controls.ItemDelegate {
            id: transactionDelegate
            readonly property var modelData: dayGroup.modelData
            Layout.fillWidth: true
            implicitHeight: Math.max(page.app.narrow ? 64 : 0, contentItem.implicitHeight + topPadding + bottomPadding)
            Accessible.name: i18nc("%1 is a payee, %2 a date", "%1 %2", modelData.payee, modelData.date)
            Accessible.description: [modelData.amount.text, modelData.memo,
                ["*", "cleared"].includes(modelData.status) ? i18n("Cleared") : ""].filter(Boolean).join(" · ")
            focus: true
            focusPolicy: Qt.NoFocus
            background: Rectangle {
                color: transactionDelegate.modelData.unreserved ? page.tokens.rowUnreserved : "transparent"
                border.width: transactionDelegate.highlighted || transactionDelegate.changedByAgent ? 2 : 0
                border.color: Kirigami.Theme.highlightColor
                Rectangle {
                    anchors.fill: parent
                    visible: transactionDelegate.down || transactionDelegate.hovered
                    color: Kirigami.Theme.hoverColor
                    opacity: 0.2
                }
            }
            highlighted: page.app.selectedRow === String(modelData.id) || activeFocus
            readonly property bool changedByAgent: (page.app.agent.changed || []).indexOf(Number(modelData.id)) >= 0
            Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
            Controls.ToolTip.visible: (hovered || activeFocus)
                && (payeeLabel.truncated || memoLabel.truncated || detailLabel.truncated || changedByAgent)
            Controls.ToolTip.text: "<span>" + [payeeLabel.text, memoLabel.visible ? memoLabel.text : detailLabel.text,
                changedByAgent ? page.app.agent.changed_by : ""].filter(Boolean).join("\n")
                .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>") + "</span>"
            onClicked: {
                register.currentIndex = dayGroup.index
                page.editRow(modelData)
            }
            contentItem: ColumnLayout {
                spacing: 0
                // Wide: one line. Narrow: payee and amount over date,
                // account and balance.
                RowLayout {
                    spacing: Kirigami.Units.largeSpacing
                    Controls.Label {
                        visible: page.app.narrow
                        text: ["*", "cleared"].includes(transactionDelegate.modelData.status) ? "●" : "○"
                        color: ["*", "cleared"].includes(transactionDelegate.modelData.status) ? page.tokens.balancePositive : Kirigami.Theme.textColor
                    }
                    Controls.Label {
                        visible: page.oneLine
                        text: transactionDelegate.modelData.date
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 5
                    }
                    Controls.Label {
                        id: payeeLabel
                        text: transactionDelegate.modelData.payee
                        textFormat: Text.PlainText
                        font.bold: true
                        elide: Text.ElideRight
                        Layout.fillWidth: true
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 8
                    }
                    Controls.Label {
                        id: memoLabel
                        visible: page.oneLine
                        textFormat: Text.PlainText
                        text: transactionDelegate.modelData.memo !== ""
                            ? i18nc("%1 is an account, %2 a memo", "%1 · %2", transactionDelegate.modelData.account, transactionDelegate.modelData.memo)
                            : transactionDelegate.modelData.account
                        opacity: 0.7
                        elide: Text.ElideRight
                        Layout.fillWidth: true
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 10
                    }
                    // One line: a fixed column, empty or not, so every row
                    // lines up and has the same height.
                    Item {
                        readonly property bool hasChip: transactionDelegate.modelData.kind !== "" || transactionDelegate.modelData.unreserved
                        visible: page.oneLine || hasChip
                        implicitWidth: page.oneLine ? page.chipColumnWidth : chip.implicitWidth
                        implicitHeight: chip.implicitHeight
                        Kirigami.Chip {
                            id: chip
                            visible: parent.hasChip
                            anchors.verticalCenter: parent.verticalCenter
                            closable: false
                            checkable: false
                            focusPolicy: Qt.NoFocus
                            text: transactionDelegate.modelData.unreserved ? page.chipLabels.unreserved
                                : page.chipLabels[transactionDelegate.modelData.kind] ?? ""
                            // A tap on the chip is a tap on its row.
                            onClicked: transactionDelegate.clicked()
                        }
                    }
                    Money {
                        amount: transactionDelegate.modelData.amount
                        colored: false
                        text: transactionDelegate.modelData.kind === "move" ? i18nc("%1 is an amount", "%1 moved", transactionDelegate.modelData.amount.text.replace("−", "")) : transactionDelegate.modelData.amount.text
                        opacity: transactionDelegate.modelData.kind === "move" ? 0.7 : 1
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 6
                    }
                    // A running balance belongs to one account.
                    Money {
                        visible: page.oneLine && !page.all
                        amount: transactionDelegate.modelData.balance
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 6
                    }
                }
                RowLayout {
                    visible: !page.oneLine
                    Controls.Label {
                        id: detailLabel
                        text: page.app.narrow ? transactionDelegate.modelData.memo || transactionDelegate.modelData.account : i18nc("%1 is a date, %2 an account", "%1 · %2", transactionDelegate.modelData.date, transactionDelegate.modelData.account)
                        textFormat: Text.PlainText
                        opacity: 0.7
                        elide: Text.ElideRight
                        font: Kirigami.Theme.smallFont
                        Layout.fillWidth: true
                    }
                    Money {
                        visible: !page.all
                        amount: transactionDelegate.modelData.balance
                        font: Kirigami.Theme.smallFont
                    }
                }
            }
        }
        }
        }
        Kirigami.PlaceholderMessage {
            anchors.centerIn: parent
            width: parent.width - Kirigami.Units.gridUnit * 4
            visible: register.count === 0
            text: page.fetch.busy ? i18n("Loading…")
                : page.problem !== "" ? i18n("Can't load this register")
                : page.query !== "" ? i18nc("%1 is what was searched for", "No transactions match “%1”", page.query)
                : page.unreservedOnly ? i18n("No unreserved transactions") : i18n("No transactions")
            explanation: page.fetch.busy ? "" : page.problem
            // With a search, clearing it is the way back.
            helpfulAction: page.fetch.busy ? null : page.problem !== "" ? retryAction
                : page.query !== "" ? clearAction : page.unreservedOnly ? resetFilterAction
                : page.app.canWrite ? addAction : null
            Kirigami.Action {
                id: retryAction
                text: i18n("Retry")
                icon.name: "view-refresh"
                onTriggered: page.fetch.reload()
            }
            Kirigami.Action {
                id: clearAction
                text: i18n("Clear search")
                icon.name: "edit-clear"
                onTriggered: {
                    page.clearSearch()
                    page.openSearch()
                }
            }
            Kirigami.Action {
                id: resetFilterAction
                text: i18n("All transactions")
                icon.name: "view-filter"
                onTriggered: {
                    page.unreservedOnly = false
                    if (unreservedSwitch.visible) unreservedSwitch.forceActiveFocus(Qt.ShortcutFocusReason)
                    else register.forceActiveFocus(Qt.ShortcutFocusReason)
                }
            }
            Kirigami.Action {
                id: addAction
                text: i18n("Add transaction")
                icon.name: "list-add"
                onTriggered: page.app.openChooser(page.account)
            }
        }
    }
}
