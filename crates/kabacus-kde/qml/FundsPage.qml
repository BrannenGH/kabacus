// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Reserves: each bank account with its free money, funds and card
// reserves. People see funds called reserves (Main.qml's labels); card
// reserves are the reserves for paying a card. Funds carry forward for
// ever; there are no monthly budgets.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "funds"
    title: app.narrow && account !== "" ? homes.find(home => home.home.account === account)?.home.name ?? app.labels.Funds : app.labels.Funds

    required property var app
    property string account: ""
    readonly property var ledger: app.ledger
    readonly property var tokens: Theme.of(Kirigami.Theme.backgroundColor)
    property Fetch fetch: Fetch { ledger: page.ledger; view: "funds"; owner: page }
    readonly property var homes: fetch.value || []
    readonly property string problem: fetch.problem
    property string selectedHome: account
    readonly property bool splitView: !app.narrow && width >= Kirigami.Units.gridUnit * 38 && homes.length > 0
    readonly property bool pickingAccount: app.narrow && account === "" && homes.length > 0
    readonly property string homeFilter: app.narrow ? account : !splitView ? "" : homes.some(home => home.home.account === selectedHome)
        ? selectedHome : homes[0]?.home.account || ""

    actions: [bills.createAction, setAsideAction, page.app.refreshAction, releaseAction, moveAction]
    Kirigami.Action {
        id: setAsideAction
        text: i18n("Set aside")
        icon.name: "folder-text"
        enabled: page.app.canWrite
        onTriggered: page.app.openForm("set_aside", { from: page.homeFilter })
    }
    Kirigami.Action {
        id: releaseAction
        text: i18nc("@action money out of a fund", "Release")
        icon.name: "go-up"
        enabled: page.app.canWrite
        displayHint: Kirigami.DisplayHint.AlwaysHide
        onTriggered: page.app.openForm("set_aside", { mode: "release" })
    }
    Kirigami.Action {
        id: moveAction
        text: i18nc("@action money between funds", "Move")
        icon.name: "exchange-positions"
        enabled: page.app.canWrite
        displayHint: Kirigami.DisplayHint.AlwaysHide
        onTriggered: page.app.openForm("set_aside", { mode: "move" })
    }

    GridLayout {
        columns: page.splitView ? 2 : 1
        columnSpacing: Kirigami.Units.largeSpacing
        rowSpacing: Kirigami.Units.largeSpacing

        Kirigami.AbstractCard {
            visible: page.splitView || page.pickingAccount
            Layout.column: 0
            Layout.row: 0
            Layout.alignment: Qt.AlignTop
            Layout.fillWidth: page.pickingAccount
            Layout.preferredWidth: Kirigami.Units.gridUnit * 14
            Layout.maximumWidth: page.pickingAccount ? Infinity : Kirigami.Units.gridUnit * 14
            contentItem: ColumnLayout {
                spacing: 0
                Kirigami.Heading { visible: page.pickingAccount; text: page.title; level: 2; Layout.fillWidth: true }
                Kirigami.ListSectionHeader { text: i18n("Accounts"); Layout.fillWidth: true }
                Repeater {
                    model: page.homes
                    delegate: Controls.ItemDelegate {
                        id: homeRow
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.minimumHeight: page.pickingAccount ? 48 : implicitHeight
                        text: modelData.home.name
                        highlighted: page.homeFilter === modelData.home.account
                        onClicked: {
                            if (page.pickingAccount) page.app.showAccountPage("Funds", modelData.home.account)
                            else page.selectedHome = modelData.home.account
                        }
                        contentItem: RowLayout {
                            Controls.Label { text: homeRow.text; Layout.fillWidth: true; wrapMode: Text.Wrap }
                            Money { amount: homeRow.modelData.home.free; colored: false }
                        }
                    }
                }
            }
        }

        Kirigami.ActionToolBar {
            visible: page.app.narrow && !page.pickingAccount
            Layout.column: 0
            Layout.row: 0
            actions: [bills.createAction]
        }

        BillReserves {
            id: bills
            app: page.app
            visible: !page.pickingAccount
            homeFilter: page.homeFilter
            Layout.fillWidth: true
            Layout.column: page.splitView ? 1 : 0
            Layout.row: page.app.narrow ? 1 : 0
        }
        Kirigami.PlaceholderMessage {
            visible: page.homes.length === 0
            Layout.column: 0
            Layout.row: 2
            Layout.fillWidth: true
            text: page.problem !== "" ? i18n("Can't load reserves") : i18n("No bank accounts with reserves yet")
            explanation: page.problem
        }

        Repeater {
            model: page.pickingAccount ? [] : page.homeFilter
                ? page.homes.filter(home => home.home.account === page.homeFilter) : page.homes
            delegate: Kirigami.AbstractCard {
                id: card
                required property int index
                required property var modelData
                Layout.column: page.splitView ? 1 : 0
                Layout.row: index + 2
                Layout.fillWidth: true
                contentItem: ColumnLayout {
                    RowLayout {
                        Kirigami.Heading { level: 3; text: card.modelData.home.name; Layout.fillWidth: true }
                        Controls.Label { text: i18n("in the bank"); opacity: 0.7 }
                        Money { amount: card.modelData.home.inclusive; font.bold: true }
                    }
                    // The bank balance split into free money, funds and reserves.
                    Item {
                        id: split
                        Layout.fillWidth: true
                        Layout.preferredHeight: Kirigami.Units.smallSpacing * 2
                        readonly property var h: card.modelData.home
                        Rectangle { x: 0; width: split.width * split.h.free_share; height: parent.height; color: page.tokens.splitFree }
                        Rectangle { x: split.width * split.h.free_share; width: split.width * split.h.funds_share; height: parent.height; color: page.tokens.splitFunds }
                        Rectangle { x: split.width * (split.h.free_share + split.h.funds_share); width: split.width * split.h.reserves_share; height: parent.height; color: page.tokens.splitReserves }
                    }
                    Flow {
                        id: reserveLegend
                        Layout.fillWidth: true
                        spacing: Kirigami.Units.largeSpacing
                        Repeater {
                            model: [
                                { label: i18nc("free money", "Free"), amount: card.modelData.home.free, color: page.tokens.splitFree },
                                { label: page.app.labels.Funds, amount: card.modelData.home.funds, color: page.tokens.splitFunds },
                                { label: i18n("Set Aside for Credit Card Payments"), amount: card.modelData.home.reserves, color: page.tokens.splitReserves }
                            ]
                            delegate: RowLayout {
                                id: legendDelegate
                                width: Math.min(implicitWidth, reserveLegend.width)
                                required property var modelData
                                Rectangle {
                                    Layout.preferredWidth: Kirigami.Units.smallSpacing * 3
                                    Layout.preferredHeight: Layout.preferredWidth
                                    radius: Kirigami.Units.cornerRadius / 2
                                    color: legendDelegate.modelData.color
                                }
                                Controls.Label { text: i18nc("%1 is a label, %2 an amount", "%1 %2", legendDelegate.modelData.label, legendDelegate.modelData.amount.text); Layout.fillWidth: true; wrapMode: Text.Wrap }
                            }
                        }
                    }
                    Kirigami.ListSectionHeader { text: page.app.labels.Funds; Layout.fillWidth: true; visible: card.modelData.funds.length > 0 }
                    Repeater {
                        model: card.modelData.funds.filter(fund => !bills.managedAccounts.includes(fund.account))
                        delegate: Controls.ItemDelegate { Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight;
                            id: fundDelegate
                            required property var modelData
                            Layout.fillWidth: true
                            Accessible.name: modelData.name
                            onClicked: page.app.showRegister(modelData.account, modelData.name)
                            contentItem: RowLayout {
                                Kirigami.Icon { source: "folder-text"; Layout.preferredWidth: Kirigami.Units.iconSizes.small; Layout.preferredHeight: Layout.preferredWidth }
                                Controls.Label { text: fundDelegate.modelData.name; Layout.fillWidth: true; elide: Text.ElideRight }
                                Money { amount: fundDelegate.modelData.amount }
                                Controls.ToolButton { Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight; Layout.minimumWidth: page.app.narrow ? 48 : implicitWidth;
                                    icon.name: "list-add"
                                    text: i18n("Set aside")
                                    display: page.app.narrow ? Controls.AbstractButton.IconOnly : Controls.AbstractButton.TextBesideIcon
                                    enabled: page.app.canWrite
                                    Accessible.name: i18nc("%1 is a fund", "Set aside for %1", fundDelegate.modelData.name)
                                    onClicked: page.app.openForm("set_aside", { from: card.modelData.home.account, to: fundDelegate.modelData.account })
                                }
                                Controls.ToolButton {
                                    icon.name: "document-edit"
                                    text: bills.titles.update
                                    enabled: page.app.canWrite
                                    Accessible.name: text
                                    onClicked: bills.open("create", { home: fundDelegate.modelData.home,
                                        adopt: fundDelegate.modelData.account, plan: { name: fundDelegate.modelData.name } })
                                }
                            }
                        }
                    }
                    Kirigami.ListSectionHeader { text: i18n("Set Aside for Credit Card Payments"); Layout.fillWidth: true; visible: card.modelData.reserves.length > 0 }
                    Repeater {
                        model: card.modelData.reserves
                        delegate: Controls.ItemDelegate { Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight;
                            id: reserveDelegate
                            required property var modelData
                            Layout.fillWidth: true
                            Accessible.name: i18nc("%1 is a card", "%1 reserve", modelData.name)
                            onClicked: page.app.go("Cards", { focusCard: modelData.card })
                            contentItem: RowLayout {
                                Kirigami.Icon { source: "view-credit-card"; Layout.preferredWidth: Kirigami.Units.iconSizes.small; Layout.preferredHeight: Layout.preferredWidth }
                                ColumnLayout {
                                    spacing: 0
                                    Layout.fillWidth: true
                                    Controls.Label { text: i18nc("%1 is a card", "%1 reserve", reserveDelegate.modelData.name); elide: Text.ElideRight; Layout.fillWidth: true }
                                    Controls.Label {
                                        text: reserveDelegate.modelData.covered ? i18n("Covers the card") : i18nc("%1 is an amount", "%1 still to reserve", reserveDelegate.modelData.short.text)
                                        color: reserveDelegate.modelData.covered ? Kirigami.Theme.disabledTextColor : page.tokens.warningText
                                        font: Kirigami.Theme.smallFont
                                    }
                                }
                                Money { amount: reserveDelegate.modelData.balance }
                            }
                        }
                    }
                }
            }
        }
    }
}
