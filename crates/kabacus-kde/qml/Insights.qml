// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

// The AI assistant's warnings and suggestions for the books, each with
// the page that it is about. Nothing shows when the assistant is off.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

ColumnLayout {
    id: insights
    objectName: "insights"
    required property var app
    readonly property var ledger: app.ledger
    property var items: []
    property var dismissed: []
    property string problem: ""
    property int ticket: 0
    property bool available: false
    property string phase: ""
    spacing: Kirigami.Units.smallSpacing
    visible: available && (problem !== "" || items.some(item => !dismissed.includes(item.message)))

    function load() {
        if (!app.hasBooks || ticket !== 0) return
        phase = available ? "insights" : "settings"
        const path = available ? "/ai/insights?language=" + encodeURIComponent(Qt.locale().name) : "/ai/settings"
        ticket = ledger.startRequest(JSON.stringify({method: "GET", path}))
    }
    function open(link: var) {
        if (link.page === "account") app.go("Accounts", { open: link.target })
        else if (link.page === "import") app.openStatementImport(link.target, link.target)
        else if (link.page === "transaction") app.openEdit(Number(link.target))
        else if (link.page === "bank") app.openBankConnections()
        else app.go({ funds: "Funds", cards: "Cards", recurring: "Recurring", reports: "Reports", people: "People" }[link.page] || "Overview")
    }
    Component.onCompleted: load()

    Connections {
        target: insights.ledger
        function onRevisionChanged() { insights.load() }
        function onRequestFinished(ticket: int, reply: string) {
            if (ticket !== insights.ticket) return
            insights.ticket = 0
            const response = JSON.parse(reply)
            if (insights.phase === "settings") {
                insights.available = response.status === 200 && response.body.available === true
                if (insights.available) insights.load()
                return
            }
            insights.problem = response.status >= 400 ? response.body.message || "" : ""
            if (response.status === 200) insights.items = response.body.insights
        }
    }

    Kirigami.InlineMessage {
        visible: insights.problem !== ""
        text: insights.problem
        type: Kirigami.MessageType.Information
        Layout.fillWidth: true
    }
    Repeater {
        model: insights.items.filter(item => !insights.dismissed.includes(item.message))
        delegate: Kirigami.InlineMessage {
            id: message
            required property var modelData
            objectName: "insight-" + modelData.link.page
            visible: true
            text: modelData.message
            type: modelData.kind === "warning" ? Kirigami.MessageType.Warning : Kirigami.MessageType.Information
            showCloseButton: true
            Layout.fillWidth: true
            onVisibleChanged: if (!visible) insights.dismissed = insights.dismissed.concat([message.modelData.message])
            actions: [
                Kirigami.Action { text: i18n("Open"); icon.name: "go-next"; onTriggered: insights.open(message.modelData.link) }
            ]
        }
    }
}
