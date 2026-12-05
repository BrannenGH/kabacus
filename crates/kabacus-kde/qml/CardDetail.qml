// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// One card: what it owes, what its reserve holds, and the purchases
// still missing reserve lines.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "card-detail"

    required property var app
    property string cardId: ""
    readonly property var ledger: app.ledger
    readonly property var tokens: Theme.of(Kirigami.Theme.backgroundColor)
    property Fetch fetch: Fetch { ledger: page.ledger; view: "cards"; owner: page }
    readonly property var cardData: (fetch.value || []).find(item => item.card.card === page.cardId) || null
    readonly property var c: cardData?.card || null
    title: c?.name || app.labels.Cards

    ColumnLayout {
        spacing: Kirigami.Units.largeSpacing
        visible: page.cardData !== null

        RowLayout {
            Kirigami.Heading { level: 2; text: page.c?.name || ""; Layout.fillWidth: true }
            Kirigami.ActionToolBar {
                alignment: Qt.AlignRight
                Layout.fillWidth: true
                actions: [
                    Kirigami.Action {
                        text: i18n("Record purchase"); icon.name: "list-add"; enabled: page.app.canWrite
                        onTriggered: page.app.openForm("card_purchase", { card: page.cardId })
                    },
                    Kirigami.Action {
                        text: i18n("Pay card"); icon.name: "view-financial-account-credit-card"; enabled: page.app.canWrite
                        onTriggered: page.app.openForm("pay_card", { card: page.cardId, amount: page.c?.owed.exact })
                    }
                ]
            }
        }
        GridLayout {
            columns: page.app.narrow ? 1 : 3
            columnSpacing: Kirigami.Units.gridUnit * 2
            Layout.fillWidth: true
            Repeater {
                model: page.c ? [
                    { label: i18nc("what a card owes", "Owes"), amount: page.c.owed, warn: false },
                    { label: i18nc("a card's reserve", "Reserve"), amount: page.c.reserve, warn: false },
                    { label: i18n("Still to reserve"), amount: page.c.short, warn: !page.c.covered }
                ] : []
                delegate: ColumnLayout {
                    id: lineDelegate
                    required property var modelData
                    Layout.fillWidth: true
                    Accessible.name: i18nc("%1 is a label, %2 an amount", "%1 %2", modelData.label, modelData.amount.text)
                    Controls.Label { text: lineDelegate.modelData.label; opacity: 0.7 }
                    Money {
                        amount: lineDelegate.modelData.amount
                        colored: false
                        color: lineDelegate.modelData.warn ? page.tokens.warningText : Kirigami.Theme.textColor
                        horizontalAlignment: Text.AlignLeft
                        font.pointSize: Kirigami.Theme.defaultFont.pointSize * 1.8
                        font.weight: Font.Light
                    }
                }
            }
        }
        Kirigami.InlineMessage {
            Layout.fillWidth: true
            visible: (page.cardData?.unreserved.length || 0) > 0
            type: Kirigami.MessageType.Warning
            text: i18np("%1 transaction moves the card without moving its reserve.", "%1 transactions move the card without moving its reserve.", page.cardData?.unreserved.length || 0)
            actions: [
                Kirigami.Action {
                    text: i18n("Add all reserve lines")
                    enabled: page.app.canWrite
                    onTriggered: page.app.openForm("fix_reserves", {
                        card: page.cardId,
                        ids: (page.cardData?.unreserved || []).map(item => item.id)
                    })
                }
            ]
        }
        Repeater {
            model: page.cardData?.unreserved || []
            delegate: RowLayout {
                id: unreservedDelegate
                required property var modelData
                Layout.fillWidth: true
                Accessible.name: i18nc("%1 is a transaction", "%1 unreserved", modelData.description)
                Controls.Label { text: unreservedDelegate.modelData.date; opacity: 0.7 }
                ColumnLayout {
                    spacing: 0
                    Layout.fillWidth: true
                    Controls.Label { text: unreservedDelegate.modelData.description; font.bold: true; elide: Text.ElideRight; Layout.fillWidth: true }
                    Controls.Label { text: i18nc("%1 is an amount", "Missing reserve %1", unreservedDelegate.modelData.missing.text); opacity: 0.7; font: Kirigami.Theme.smallFont }
                }
                Controls.Button {
                    Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                    text: i18n("Add reserve lines")
                    icon.name: "list-add"
                    enabled: page.app.canWrite
                    onClicked: page.app.openForm("fix_reserves", { card: page.cardId, ids: [unreservedDelegate.modelData.id] })
                }
            }
        }
        Controls.Label { text: i18n("What the reserve holds"); font.bold: true; visible: (page.cardData?.sources.length || 0) > 0 }
        Repeater {
            model: page.cardData?.sources || []
            delegate: ColumnLayout {
                id: sourceDelegate
                required property var modelData
                Layout.fillWidth: true
                spacing: 2
                RowLayout {
                    Controls.Label { text: sourceDelegate.modelData.name; Layout.fillWidth: true }
                    Money { amount: sourceDelegate.modelData.amount; colored: false }
                }
                Item {
                    Layout.fillWidth: true
                    Layout.preferredHeight: Kirigami.Units.smallSpacing
                    Rectangle {
                        width: Math.max(2, parent.width * sourceDelegate.modelData.share)
                        height: parent.height
                        color: page.tokens.splitFree
                        radius: height / 2
                    }
                }
            }
        }
    }
}
