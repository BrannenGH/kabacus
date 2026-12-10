// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

// Questions about the books, answered by the AI assistant. It reads the
// books, and the changes it proposes are saved only when the person saves them.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami

Kirigami.ScrollablePage {
    id: page
    objectName: "assistant"
    title: i18n("Assistant")
    required property var app
    readonly property var ledger: app.ledger
    property var messages: []
    property var settings: null
    property string problem: ""
    property string phase: ""
    property int ticket: 0
    readonly property bool busy: phase !== ""
    // The answer while it arrives, read from its stream.
    property string streamId: ""
    property string partial: ""
    property int pollTicket: 0
    property var proposal: null
    property string notice: ""

    function request(method, path, body, next) {
        phase = next
        ticket = ledger.startRequest(JSON.stringify({method, path, body}))
    }
    function send() {
        const asked = question.text.trim()
        if (asked === "" || busy) return
        problem = ""
        notice = ""
        proposal = null
        messages = messages.concat([{role: "user", content: asked}])
        question.text = ""
        streamId = Date.now().toString(36) + "-" + Math.floor(Math.random() * 1e9).toString(36)
        request("POST", "/ai/chat", {messages, stream_id: streamId}, "chat")
    }
    function save() {
        problem = ""
        request("POST", "/batch", {head: proposal.head, ops: proposal.ops, dry_run: false}, "save")
    }
    function scrollDown() {
        Qt.callLater(() => page.flickable.contentY = Math.max(0, page.flickable.contentHeight - page.flickable.height))
    }

    Timer {
        interval: 400
        repeat: true
        running: page.phase === "chat"
        onRunningChanged: page.partial = ""
        onTriggered: if (page.pollTicket === 0)
            page.pollTicket = page.ledger.startRequest(JSON.stringify({method: "GET", path: "/ai/chat/progress?id=" + page.streamId}))
    }
    Component.onCompleted: request("GET", "/ai/settings", null, "settings")

    Connections {
        target: page.ledger
        function onRequestFinished(ticket: int, reply: string) {
            if (ticket === page.pollTicket) {
                page.pollTicket = 0
                const progress = JSON.parse(reply)
                if (page.phase === "chat" && progress.status === 200 && progress.body.text) {
                    page.partial = progress.body.text
                    page.scrollDown()
                }
                return
            }
            if (ticket !== page.ticket) return
            const asked = page.phase
            page.phase = ""
            const response = JSON.parse(reply)
            if (asked === "settings") {
                page.settings = response.status === 200 ? response.body : null
            } else if (asked === "save") {
                if (response.status >= 400) page.problem = response.body.message || ""
                else {
                    page.proposal = null
                    page.notice = i18n("Saved")
                    page.ledger.refresh()
                }
            } else if (response.status >= 400) {
                page.problem = response.body.message || ""
                const last = page.messages[page.messages.length - 1]
                page.messages = page.messages.slice(0, -1)
                question.text = last ? last.content : ""
            } else {
                page.messages = page.messages.concat([response.body.message])
                page.proposal = response.body.proposal || null
                page.scrollDown()
            }
        }
    }

    footer: Controls.ToolBar {
        visible: page.settings?.available === true
        contentItem: RowLayout {
            Controls.TextArea {
                id: question
                objectName: "question"
                Layout.fillWidth: true
                wrapMode: TextEdit.Wrap
                placeholderText: i18n("Ask about your books")
                Accessible.name: placeholderText
                Keys.onReturnPressed: event => {
                    if (event.modifiers & Qt.ShiftModifier) event.accepted = false
                    else page.send()
                }
            }
            Controls.Button {
                objectName: "send"
                text: i18n("Send")
                icon.name: "document-send"
                enabled: !page.busy && question.text.trim() !== ""
                Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                onClicked: page.send()
            }
        }
    }

    actions: [
        Kirigami.Action {
            text: i18n("New conversation")
            icon.name: "edit-clear-history"
            enabled: page.messages.length > 0 && !page.busy
            onTriggered: { page.messages = []; page.problem = ""; page.proposal = null; page.notice = "" }
        }
    ]

    ColumnLayout {
        spacing: Kirigami.Units.largeSpacing
        Kirigami.PlaceholderMessage {
            visible: page.settings !== null && page.settings.available !== true
            Layout.fillWidth: true
            text: i18n("Set up the AI assistant in Settings to use this")
            helpfulAction: Kirigami.Action { text: i18n("Settings"); icon.name: "configure"; onTriggered: page.app.openSettings() }
        }
        Controls.Label {
            visible: page.settings?.available === true
            text: i18n("Kabacus sends data from your books to this service.")
            wrapMode: Text.Wrap
            Layout.fillWidth: true
            font: Kirigami.Theme.smallFont
        }
        Repeater {
            model: page.messages
            delegate: Rectangle {
                id: bubble
                required property var modelData
                readonly property bool mine: modelData.role === "user"
                Layout.alignment: mine ? Qt.AlignRight : Qt.AlignLeft
                Layout.maximumWidth: page.width * 0.8
                implicitWidth: content.implicitWidth + 2 * Kirigami.Units.largeSpacing
                implicitHeight: content.implicitHeight + 2 * Kirigami.Units.largeSpacing
                radius: Kirigami.Units.smallSpacing
                color: mine ? Kirigami.Theme.alternateBackgroundColor : "transparent"
                border.color: Kirigami.Theme.disabledTextColor
                Controls.Label {
                    id: content
                    anchors.fill: parent
                    anchors.margins: Kirigami.Units.largeSpacing
                    text: bubble.modelData.content
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                }
            }
        }
        Controls.Label {
            objectName: "partial"
            visible: page.phase === "chat" && page.partial !== ""
            text: page.partial
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            Layout.fillWidth: true
        }
        Controls.BusyIndicator { visible: page.phase === "chat" || page.phase === "save"; running: visible }
        Kirigami.Card {
            objectName: "proposal"
            visible: page.proposal !== null
            Layout.fillWidth: true
            header: Kirigami.Heading { level: 3; text: i18n("Changes to save"); padding: Kirigami.Units.largeSpacing }
            contentItem: ColumnLayout {
                Repeater {
                    model: page.proposal?.balance_changes || []
                    delegate: Controls.Label {
                        required property var modelData
                        text: i18nc("%1 is an account, %2 its balance before and %3 after", "%1: %2 to %3",
                            modelData.account, modelData.before.formatted, modelData.after.formatted)
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        Layout.fillWidth: true
                    }
                }
            }
            actions: [
                Kirigami.Action {
                    text: i18n("Save changes")
                    icon.name: "document-save"
                    enabled: !page.busy
                    onTriggered: page.save()
                },
                Kirigami.Action {
                    text: i18n("Discard")
                    icon.name: "edit-delete-remove"
                    enabled: !page.busy
                    onTriggered: page.proposal = null
                }
            ]
        }
        Kirigami.InlineMessage {
            visible: page.notice !== ""
            text: page.notice
            type: Kirigami.MessageType.Positive
            Layout.fillWidth: true
        }
        Kirigami.InlineMessage {
            visible: page.problem !== ""
            text: page.problem
            type: Kirigami.MessageType.Error
            Layout.fillWidth: true
        }
    }
}
