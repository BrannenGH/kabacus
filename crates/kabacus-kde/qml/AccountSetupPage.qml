// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "accountSetup"
    title: i18n("Set up accounts")
    globalToolBarStyle: Kirigami.ApplicationHeaderStyle.None
    required property var app
    property bool importing: false
    property string account: ""
    readonly property var targets: (accounts.value?.accounts || []).filter(item =>
        !item.synthetic && ["money", "revolving-debt"].includes(item.kind))
    readonly property var target: targets.find(item => item.account === account)

    Fetch {
        id: accounts
        ledger: page.app.ledger
        view: "picker"
        owner: page
    }

    ColumnLayout {
        spacing: Kirigami.Units.largeSpacing
        RowLayout {
            Layout.fillWidth: true
            Kirigami.Heading {
                Layout.fillWidth: true
                level: 1
                text: page.title
                wrapMode: Text.Wrap
            }
            Controls.Button {
                text: i18n("Close")
                Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                onClicked: page.app.goBack()
            }
        }
        Kirigami.Heading {
            level: 2
            text: page.importing ? i18n("Import transactions") : i18n("Accounts")
            wrapMode: Text.Wrap
            Layout.fillWidth: true
        }
        Controls.Label {
            visible: page.importing && !accounts.busy && page.targets.length === 0
            text: accounts.problem || i18n("No accounts")
            wrapMode: Text.Wrap
            Layout.fillWidth: true
        }
        Controls.Label {
            visible: accountPicker.visible
            text: i18n("Account")
        }
        Controls.ComboBox {
            id: accountPicker
            Layout.fillWidth: true
            Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
            visible: page.importing && page.targets.length > 0
            Accessible.name: i18n("Account")
            model: page.targets
            textRole: "name"
            valueRole: "account"
            currentIndex: page.targets.findIndex(item => item.account === page.account)
            displayText: currentIndex < 0 ? "—" : currentText
            onActivated: page.account = currentValue
        }
        Flow {
            Layout.fillWidth: true
            Layout.preferredHeight: implicitHeight
            spacing: Kirigami.Units.smallSpacing
            Controls.Button {
                visible: !page.importing && page.app.bankStatus !== null
                enabled: page.app.canWrite
                height: page.app.narrow ? 48 : implicitHeight
                text: i18n("Bank connections")
                onClicked: page.app.openBankConnections(true)
            }
            Controls.Button {
                visible: !page.importing
                height: page.app.narrow ? 48 : implicitHeight
                text: i18n("Continue")
                highlighted: true
                onClicked: { page.importing = true; accountPicker.forceActiveFocus() }
            }
            Controls.Button {
                visible: page.importing
                height: page.app.narrow ? 48 : implicitHeight
                text: i18n("Back")
                flat: true
                onClicked: page.importing = false
            }
            Controls.Button {
                visible: page.importing && page.app.bankStatus?.connected === true
                    && page.targets.some(item => item.simplefin_linked)
                enabled: page.app.canWrite
                height: page.app.narrow ? 48 : implicitHeight
                text: i18n("Sync bank transactions")
                onClicked: page.app.openBankSync()
            }
            Controls.Button {
                visible: page.importing
                enabled: page.app.canWrite && !!page.target
                height: page.app.narrow ? 48 : implicitHeight
                text: i18n("Import statement…")
                highlighted: true
                onClicked: page.app.openStatementImport(page.target.account, page.target.name)
            }
        }
    }
}
