// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// One bank account's reserves: bills, funds and the card reserves it holds.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "fund-detail"

    required property var app
    property string account: ""
    // Keep this page under a fund's register on a phone, so Back returns here.
    readonly property bool stackRegister: app.narrow
    readonly property var ledger: app.ledger
    readonly property var tokens: Theme.of(Kirigami.Theme.backgroundColor)
    property Fetch fetch: Fetch { ledger: page.ledger; view: "funds"; owner: page }
    readonly property var homeData: (fetch.value || []).find(home => home.home.account === page.account) || null
    title: homeData?.home.name || app.labels.Funds
    // Funds without a reserve plan have no due date: empty ones wait in History.
    readonly property var planlessFunds: (homeData?.funds || []).filter(fund => !bills.managedAccounts.includes(fund.account))
    readonly property var unmanagedFunds: planlessFunds.filter(fund => fund.amount.tone !== "zero" || bills.showingPast)

    actions: [bills.createAction, setAsideAction, page.app.refreshAction, releaseAction, moveAction]
    Kirigami.Action {
        id: setAsideAction
        text: i18n("Set aside")
        icon.name: "folder-text"
        enabled: page.app.canWrite
        onTriggered: page.app.openForm("set_aside", { from: page.account })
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

    ColumnLayout {
        spacing: Kirigami.Units.largeSpacing
        visible: page.homeData !== null

        Kirigami.ActionToolBar {
            visible: page.app.narrow
            Layout.fillWidth: true
            actions: [bills.createAction]
        }

        BillReserves {
            id: bills
            app: page.app
            homeFilter: page.account
            pastFunds: page.planlessFunds.filter(fund => fund.amount.tone === "zero").length
            Layout.fillWidth: true
        }

        Kirigami.AbstractCard {
            Layout.fillWidth: true
            visible: page.homeData !== null
            contentItem: ColumnLayout {
                RowLayout {
                    Kirigami.Heading { level: 3; text: page.homeData?.home.name || ""; Layout.fillWidth: true }
                    Controls.Label { text: i18n("in the bank"); opacity: 0.7 }
                    Money { amount: page.homeData?.home.inclusive; font.bold: true }
                }
                Item {
                    id: split
                    Layout.fillWidth: true
                    Layout.preferredHeight: Kirigami.Units.smallSpacing * 2
                    readonly property var h: page.homeData?.home
                    Rectangle { x: 0; width: split.h ? split.width * split.h.free_share : 0; height: parent.height; color: page.tokens.splitFree }
                    Rectangle { x: split.h ? split.width * split.h.free_share : 0; width: split.h ? split.width * split.h.funds_share : 0; height: parent.height; color: page.tokens.splitFunds }
                    Rectangle { x: split.h ? split.width * (split.h.free_share + split.h.funds_share) : 0; width: split.h ? split.width * split.h.reserves_share : 0; height: parent.height; color: page.tokens.splitReserves }
                }
                Flow {
                    id: reserveLegend
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.largeSpacing
                    Repeater {
                        model: page.homeData ? [
                            { label: i18nc("free money", "Free"), amount: page.homeData.home.free, color: page.tokens.splitFree },
                            { label: page.app.labels.Funds, amount: page.homeData.home.funds, color: page.tokens.splitFunds },
                            { label: i18n("Set Aside for Credit Card Payments"), amount: page.homeData.home.reserves, color: page.tokens.splitReserves }
                        ] : []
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
                Kirigami.ListSectionHeader { text: page.app.labels.Funds; Layout.fillWidth: true; visible: page.unmanagedFunds.length > 0 }
                Repeater {
                    model: page.unmanagedFunds
                    delegate: Controls.ItemDelegate {
                        id: fundDelegate
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                        Accessible.name: modelData.name
                        onClicked: page.app.showRegister(modelData.account, modelData.name)
                        contentItem: RowLayout {
                            Kirigami.Icon { source: "folder-text"; Layout.preferredWidth: Kirigami.Units.iconSizes.small; Layout.preferredHeight: Layout.preferredWidth }
                            Controls.Label { text: fundDelegate.modelData.name; Layout.fillWidth: true; elide: Text.ElideRight }
                            Money { amount: fundDelegate.modelData.amount }
                            Controls.ToolButton {
                                Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                                Layout.minimumWidth: page.app.narrow ? 48 : implicitWidth
                                icon.name: "list-add"
                                text: i18n("Set aside")
                                display: page.app.narrow ? Controls.AbstractButton.IconOnly : Controls.AbstractButton.TextBesideIcon
                                enabled: page.app.canWrite
                                Accessible.name: i18nc("%1 is a fund", "Set aside for %1", fundDelegate.modelData.name)
                                onClicked: page.app.openForm("set_aside", { from: page.account, to: fundDelegate.modelData.account })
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
                Kirigami.ListSectionHeader { text: i18n("Set Aside for Credit Card Payments"); Layout.fillWidth: true; visible: (page.homeData?.reserves.length || 0) > 0 }
                Repeater {
                    model: page.homeData?.reserves || []
                    delegate: Controls.ItemDelegate {
                        id: reserveDelegate
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                        Accessible.name: i18nc("%1 is a card", "%1 reserve", modelData.name)
                        onClicked: page.app.go("Cards", { focusCard: modelData.card })
                        contentItem: RowLayout {
                            Kirigami.Icon { source: "view-financial-account-credit-card"; Layout.preferredWidth: Kirigami.Units.iconSizes.small; Layout.preferredHeight: Layout.preferredWidth }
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
