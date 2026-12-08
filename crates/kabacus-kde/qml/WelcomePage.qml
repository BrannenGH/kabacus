// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

Kirigami.Page {
    id: page
    required property var app
    title: app.deployment ? "" : i18n("Welcome to Kabacus")
    ColumnLayout {
        visible: !page.app.deployment
        anchors.centerIn: parent
        width: Math.min(parent.width - Kirigami.Units.gridUnit * 4, Kirigami.Units.gridUnit * 32)
        spacing: Kirigami.Units.largeSpacing
        Kirigami.Icon { source: "me.hallb.kabacus"; Layout.preferredWidth: 72; Layout.preferredHeight: 72; Layout.alignment: Qt.AlignHCenter }
        Kirigami.Heading { text: i18n("Welcome to Kabacus"); level: 1; Layout.alignment: Qt.AlignHCenter }
        Controls.Label { text: i18n("Keep your books on this computer. Kabacus saves each change."); wrapMode: Text.Wrap; Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter }
        Controls.Button { text: i18n("New Books…"); icon.name: "document-new"; Layout.fillWidth: true; onClicked: page.app.newBooks() }
        Controls.Button { text: i18n("Open Books…"); icon.name: "document-open"; Layout.fillWidth: true; onClicked: page.app.openBooks() }
        Controls.Button { text: i18n("Connect to a Server…"); icon.name: "network-connect"; flat: true; Layout.fillWidth: true; onClicked: page.app.connectServer() }
        Kirigami.Heading { text: i18n("Open Recent"); level: 3; visible: page.app.recentBooks.length > 0 }
        Repeater {
            model: page.app.recentBooks
            delegate: RowLayout {
                id: recentDelegate
                required property var modelData
                Layout.fillWidth: true
                Controls.Button { text: recentDelegate.modelData.name; flat: true; Layout.fillWidth: true; onClicked: page.app.openSource(recentDelegate.modelData) }
                Controls.ToolButton {
                    text: i18n("New Window")
                    Accessible.name: text
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: hovered || visualFocus
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    icon.name: "window-new"
                    display: Controls.AbstractButton.IconOnly
                    onClicked: page.app.newWindow(recentDelegate.modelData)
                }
            }
        }
    }
    ColumnLayout {
        visible: !!page.app.deployment
        anchors.centerIn: parent
        width: Math.min(parent.width - Kirigami.Units.gridUnit * 4, Kirigami.Units.gridUnit * 32)
        spacing: Kirigami.Units.largeSpacing
        Item {
            Layout.preferredWidth: 72
            Layout.preferredHeight: 72
            Layout.alignment: Qt.AlignHCenter
            Image {
                id: welcomePng
                anchors.fill: parent
                source: page.app.deployment?.logo || ""
                fillMode: Image.PreserveAspectFit
                visible: status === Image.Ready
            }
            Kirigami.Icon { anchors.fill: parent; source: "me.hallb.kabacus"; visible: welcomePng.status !== Image.Ready }
        }
        Rectangle {
            visible: !!page.app.deployment?.accent
            color: page.app.deployment?.accent || "transparent"
            Layout.preferredWidth: 36
            Layout.preferredHeight: 3
            Layout.alignment: Qt.AlignHCenter
        }
        Kirigami.Heading {
            text: i18n("Sign in to %1", page.app.deployment?.name || "")
            textFormat: Text.PlainText
            level: 1
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
        }
        Controls.Button {
            text: i18n("Sign in")
            enabled: !page.app.ledger.refreshing && !page.app.auth.signing_in
            Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
            Layout.alignment: Qt.AlignHCenter
            onClicked: page.app.signIn()
        }
        Controls.Label {
            visible: text !== ""
            text: page.app.auth.error || page.app.auth.warning || (page.app.auth.status === "off" ? i18n("Authentication off (local mode)") : "")
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            horizontalAlignment: Text.AlignHCenter
            Layout.fillWidth: true
        }
    }
}
