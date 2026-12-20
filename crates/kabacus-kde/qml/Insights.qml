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
    property int ticket: 0
    readonly property string source: app.hasBooks && !app.needsSignIn
        ? JSON.stringify([app.bookSource, app.connection.socket_path, app.auth.username]) : ""
    readonly property string destination: app.activePage?.objectName === "bankConnections" ? "bank"
        : app.activePage?.objectName === "register" ? "register"
        : app.pageStack.layers.depth > 1 ? "" : app.current.toLowerCase()
    readonly property var shown: source === "" ? [] : items.filter(item => {
        if (dismissed.includes(item.message)) return false
        if (destination === "overview") return true
        const link = item.link
        if (destination === "register") {
            const account = app.activePage?.account || ""
            if (link.page === "transaction") return account === ""
            return ["account", "import"].includes(link.page) && (!account || account === link.target)
        }
        return destination === link.page
    })
    spacing: Kirigami.Units.smallSpacing
    visible: shown.length > 0

    onSourceChanged: {
        ticket = 0
        items = []
        dismissed = []
        load()
    }

    function load() {
        if (source === "" || ticket !== 0) return
        const path = "/ai/insights?language=" + encodeURIComponent(Qt.locale().name)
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
            if (response.status === 200) insights.items = response.body.insights
            else if (response.body.code === "ai_off") insights.items = []
        }
    }

    Repeater {
        model: insights.shown.slice(0, 1)
        delegate: Kirigami.InlineMessage {
            id: message
            required property var modelData
            readonly property bool onTargetPage: insights.destination === modelData.link.page
            objectName: "insight-" + modelData.link.page
            visible: true
            text: "<p>" + modelData.message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</p>"
            type: modelData.kind === "warning" ? Kirigami.MessageType.Warning : Kirigami.MessageType.Information
            Layout.fillWidth: true
            actions: [
                Kirigami.Action {
                    text: message.onTargetPage ? i18n("Assistant") : i18n("Open")
                    icon.name: message.onTargetPage ? "dialog-messages" : "go-next"
                    onTriggered: {
                        if (message.onTargetPage) insights.app.go("Assistant")
                        else insights.open(message.modelData.link)
                    }
                },
                Kirigami.Action {
                    text: i18n("Dismiss")
                    onTriggered: insights.dismissed = insights.dismissed.concat([message.modelData.message])
                }
            ]
        }
    }
}
