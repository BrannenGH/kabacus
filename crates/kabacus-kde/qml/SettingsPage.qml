// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

Kirigami.ScrollablePage {
    id: page
    objectName: "settings"
    title: i18n("Settings")

    required property var app
    readonly property var preferences: JSON.parse(app.ledger.workspaceJson())
    readonly property var about: JSON.parse(app.ledger.aboutJson())
    property string problem: ""
    function save() { problem = app.ledger.savePreferences(reopen.checked, automation.checked, port.value) }

    // The AI assistant: this person's own service, or the server's.
    property var ai: null
    property string aiProblem: ""
    property int aiTicket: 0
    function aiRequest(method, body) {
        aiProblem = ""
        aiTicket = app.ledger.startRequest(JSON.stringify({method, path: "/ai/settings", body}))
    }
    function saveAi() {
        const body = {enabled: aiEnabled.checked ? null : false, base_url: aiUrl.text, model: aiModel.text}
        if (aiKey.text !== "") body.api_key = aiKey.text
        aiRequest("PUT", body)
    }
    property int unitTicket: 0
    property var units: null
    property var holdings: null
    property string unitHead: ""
    property string unitStep: ""
    function unitRequest(step: string, path: string, body: var) {
        unitStep = step
        problem = ""
        unitTicket = app.ledger.startRequest(JSON.stringify({method: body ? "POST" : "GET", path, head: unitHead, body}))
    }
    function readUnits() { unitRequest("version", "/version", null) }
    Component.onCompleted: if (app.hasBooks) { aiRequest("GET", null); readUnits() }
    Connections {
        target: page.app.ledger
        function onRequestFinished(ticket: int, reply: string) {
            if (ticket === page.unitTicket && ticket > 0) {
                page.unitTicket = 0
                const answer = JSON.parse(reply)
                if (answer.status >= 400) { page.problem = answer.body.message || answer.body.error; return }
                if (page.unitStep === "version") {
                    page.unitHead = answer.body.head
                    page.unitRequest("units", "/commodity", null)
                } else if (page.unitStep === "units") {
                    page.units = answer.body
                    page.unitRequest("sheet", "/reports/balance-sheet?group_by=account", null)
                } else if (page.unitStep === "sheet") {
                    page.holdings = answer.body
                } else {
                    page.app.ledger.refresh()
                    unitName.clear()
                    page.readUnits()
                }
                return
            }
            if (ticket !== page.aiTicket) return
            page.aiTicket = 0
            const response = JSON.parse(reply)
            if (response.status >= 400) { page.aiProblem = response.body.message || ""; return }
            page.ai = response.body
            aiEnabled.checked = response.body.user.enabled !== false
            aiUrl.text = response.body.user.base_url || ""
            aiModel.text = response.body.user.model || ""
            aiKey.text = ""
        }
    }
    Kirigami.FormLayout {
        Controls.CheckBox { id: reopen; visible: !page.app.deployment; Kirigami.FormData.label: i18n("When Kabacus starts"); text: i18n("Reopen my windows"); checked: page.preferences.reopen; onToggled: page.save() }
        Controls.Label { visible: !page.app.deployment; text: i18n("Show Welcome when this is off."); wrapMode: Text.Wrap; Layout.fillWidth: true }
        Controls.CheckBox { id: automation; Kirigami.FormData.label: i18n("Automation"); text: i18n("Let agents drive this window"); checked: page.preferences.automation; enabled: page.app.hasBooks; onToggled: page.save() }
        Controls.SpinBox { id: port; Kirigami.FormData.label: i18n("Control port"); from: 1; to: 65535; value: page.preferences.control_port || 7979; enabled: automation.checked; onValueModified: page.save() }
        Controls.Label { text: page.problem; visible: text !== ""; wrapMode: Text.Wrap; Layout.fillWidth: true }
        Kirigami.Separator { Kirigami.FormData.isSection: true }
        Controls.Button {
            Kirigami.FormData.label: i18n("Bank connections")
            Layout.minimumHeight: 48
            text: page.app.bankStatus?.connected ? i18n("Bank connections") : i18n("Connect SimpleFIN")
            enabled: page.app.bankStatus !== null
            onClicked: page.app.openBankConnections()
        }
        Controls.Label {
            visible: page.app.bankStatus === null
            text: i18n("SimpleFIN is unavailable.")
            wrapMode: Text.Wrap
            Layout.fillWidth: true
        }
        Kirigami.Separator { Kirigami.FormData.isSection: true; visible: page.ai !== null }
        Controls.Label {
            objectName: "aiStatus"
            visible: page.ai !== null
            Kirigami.FormData.label: i18n("AI assistant")
            text: page.ai?.source === "user" ? i18n("Uses your own AI service.")
                : page.ai?.source === "server" ? i18n("Uses the server's AI service.") : i18n("The AI assistant is off.")
            wrapMode: Text.Wrap
            Layout.fillWidth: true
        }
        Controls.CheckBox { id: aiEnabled; visible: page.ai !== null; text: i18n("Use the AI assistant") }
        Controls.TextField {
            id: aiUrl
            objectName: "aiUrl"
            visible: page.ai !== null
            Kirigami.FormData.label: i18n("Service address")
            placeholderText: "https://api.openai.com/v1"
            inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase
            Accessible.name: i18n("Service address")
            Layout.fillWidth: true
        }
        Controls.TextField {
            id: aiModel
            objectName: "aiModel"
            visible: page.ai !== null
            Kirigami.FormData.label: i18n("Model")
            inputMethodHints: Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText
            Accessible.name: i18n("Model")
            Layout.fillWidth: true
        }
        Kirigami.PasswordField {
            id: aiKey
            objectName: "aiKey"
            visible: page.ai !== null
            Kirigami.FormData.label: i18n("API key")
            placeholderText: page.ai?.user.api_key_set ? i18n("A key is saved") : ""
            Accessible.name: i18n("API key")
            Layout.fillWidth: true
        }
        Controls.Label { visible: page.ai !== null; text: i18n("Kabacus sends data from your books to this service."); wrapMode: Text.Wrap; Layout.fillWidth: true }
        Controls.Label { text: page.aiProblem; visible: text !== ""; color: Kirigami.Theme.negativeTextColor; wrapMode: Text.Wrap; Layout.fillWidth: true }
        Flow {
            visible: page.ai !== null
            spacing: Kirigami.Units.smallSpacing
            Layout.fillWidth: true
            Controls.Button { objectName: "aiSave"; text: i18n("Save"); height: page.app.narrow ? 48 : implicitHeight; enabled: page.aiTicket === 0; onClicked: page.saveAi() }
            Controls.Button {
                text: i18n("Use the server's AI service")
                visible: page.ai?.source === "user" && page.ai?.server.available === true
                height: page.app.narrow ? 48 : implicitHeight
                enabled: page.aiTicket === 0
                onClicked: page.aiRequest("DELETE", null)
            }
        }
        Kirigami.Separator { Kirigami.FormData.isSection: true }
        Controls.Label { Kirigami.FormData.label: i18n("Account"); text: page.app.auth.username || i18n("On this computer"); wrapMode: Text.Wrap; Layout.fillWidth: true }
        Controls.Button { Layout.minimumHeight: 48; text: i18n("Sign out"); visible: page.app.auth.status === "signed_in"; onClicked: page.app.signOut() }
        Kirigami.Separator { Kirigami.FormData.isSection: true }
        Controls.Label { Kirigami.FormData.label: i18n("About"); text: "Kabacus " + (page.about.app_version || ""); Layout.fillWidth: true }
        Controls.Button { Layout.minimumHeight: 48; text: i18n("Open the source code"); flat: true; onClicked: Qt.openUrlExternally(page.about.source_url || "https://github.com/BrannenGH/kabacus") }
        Kirigami.Separator { Kirigami.FormData.isSection: true; visible: page.units !== null }
        ColumnLayout {
            visible: page.units !== null
            Kirigami.FormData.label: i18n("Currency")
            Layout.fillWidth: true
            Controls.Label { text: i18n("Main currency") + " · " + (page.units?.symbol || ""); textFormat: Text.PlainText; wrapMode: Text.WrapAnywhere; Layout.fillWidth: true }
            Controls.ComboBox {
                id: unitAction
                objectName: "commodityAction"
                Layout.fillWidth: true
                Accessible.name: i18n("Action")
                model: [i18n("Add"), i18n("Edit"), i18n("Main currency"), i18n("Unit price"), i18n("Remove %1", selectedUnit.currentText)]
            }
            Controls.ComboBox {
                id: selectedUnit
                objectName: "commoditySelection"
                visible: unitAction.currentIndex > 0
                Layout.fillWidth: true
                Accessible.name: i18n("Currency")
                model: (page.units?.commodities || []).map(c => c.symbol)
            }
            Controls.TextField {
                id: unitName
                objectName: "commodityName"
                visible: unitAction.currentIndex < 2
                Layout.fillWidth: true
                Accessible.name: i18n("Name")
                placeholderText: i18n("Name")
            }
            Controls.Label { visible: decimals.visible; text: i18n("Decimal places") }
            Controls.SpinBox {
                id: decimals
                objectName: "commodityPlaces"
                visible: unitAction.currentIndex === 0
                Accessible.name: i18n("Decimal places")
                from: 0
                to: 255
                value: 2
                editable: true
                Layout.fillWidth: true
            }
            Controls.TextField {
                id: priceDate
                visible: unitAction.currentIndex === 3
                Layout.fillWidth: true
                Accessible.name: i18n("Date")
                placeholderText: "YYYY-MM-DD"
            }
            Controls.TextField {
                id: priceInput
                visible: priceDate.visible
                Layout.fillWidth: true
                Accessible.name: i18n("Unit price")
                placeholderText: i18n("Unit price") + " · " + (page.units?.symbol || "")
                inputMethodHints: Qt.ImhFormattedNumbersOnly
            }
            Controls.Button {
                objectName: "commoditySave"
                Accessible.name: text + " · " + i18n("Currency")
                text: i18n("Save")
                Layout.minimumHeight: 48
                enabled: page.app.canWrite && page.units !== null && !page.unitTicket && (!unitName.visible || unitName.text.trim() !== "")
                onClicked: {
                    const action = ["declare","rename","set_main","price","remove"][unitAction.currentIndex]
                    const body = {action, symbol: selectedUnit.currentText}
                    if (action === "declare") { body.symbol = unitName.text; body.places = decimals.value }
                    if (action === "rename") body.to = unitName.text
                    if (action === "price") { body.date = priceDate.text; body.price = priceInput.text }
                    page.unitRequest("save", "/commodity", body)
                }
            }
            Repeater {
                model: page.holdings?.holdings || []
                delegate: Controls.Label {
                    required property var modelData
                    text: modelData.quantity + " " + modelData.commodity + " · " + (modelData.value === null ? i18n("No price") : modelData.value + " " + page.holdings.commodity + " · " + modelData.price_date)
                    textFormat: Text.PlainText
                    Layout.fillWidth: true
                    wrapMode: Text.WrapAnywhere
                }
            }
            Controls.Label { text: page.holdings ? i18n("Net worth") + " · " + page.holdings.net_worth + " " + page.holdings.commodity : ""; textFormat: Text.PlainText; wrapMode: Text.WrapAnywhere; Layout.fillWidth: true }
        }
    }
}
