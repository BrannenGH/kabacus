// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Every change to the books and who made it (this app,
// an MCP client, an external edit). A commit opens beside the list.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami

Kirigami.ScrollablePage {
    id: page
    objectName: "activity"
    title: i18n("Activity")

    required property var app
    readonly property var ledger: app.ledger
    property string actor: ""
    property string selected: ""
    property Fetch fetch: Fetch {
        ledger: page.ledger
        view: "activity"
        args: ({ actor: page.actor })
        owner: page
    }
    readonly property var commits: fetch.value || []
    readonly property string problem: fetch.problem
    actions: [page.app.refreshAction]

    function setActor(value: string) {
        if (actor === value) return
        actor = value
        selected = ""
        closeDetails()
    }

    function closeDetails() {
        while (app.pageStack.depth > 1 && app.pageStack.currentItem !== page)
            app.pageStack.pop()
    }

    header: Controls.ToolBar {
        contentItem: Flow {
            spacing: Kirigami.Units.smallSpacing
            Controls.ButtonGroup { id: actorGroup }
            Repeater {
                id: actorFilters
                model: [[i18nc("changes made by", "All"), ""], [i18nc("changes made by", "MCP"), "mcp"], [i18nc("changes made by", "This app"), "app"], [i18nc("changes made by", "External"), "external"]]
                delegate: Kirigami.Chip {
                    required property var modelData
                    text: modelData[0]
                    closable: false
                    checkable: true
                    checked: page.actor === modelData[1]
                    Controls.ButtonGroup.group: actorGroup
                    onClicked: page.setActor(modelData[1])
                }
            }
        }
    }

    ListView {
        id: list
        // Room for the floating Add button on a phone.
        bottomMargin: page.app.narrow ? Kirigami.Units.gridUnit * 4 : 0
        model: page.commits
        delegate: Controls.ItemDelegate {
            id: commitDelegate
            required property var modelData
            width: ListView.view.width
            highlighted: modelData.hash === page.selected
            Accessible.name: modelData.summary
            onClicked: {
                page.selected = modelData.hash
                page.closeDetails()
                page.app.pageStack.push(commitPage, { commit: modelData })
            }
            contentItem: RowLayout {
                Kirigami.Icon {
                    source: commitDelegate.modelData.actor === "mcp" ? "network-connect" : commitDelegate.modelData.actor === "external" ? "document-edit" : "user"
                    Layout.preferredWidth: Kirigami.Units.iconSizes.smallMedium
                    Layout.preferredHeight: Layout.preferredWidth
                }
                ColumnLayout {
                    spacing: 0
                    Layout.fillWidth: true
                    Controls.Label { text: commitDelegate.modelData.agent ? i18n("Agent") + ": " + commitDelegate.modelData.agent : ""; visible: text !== ""; font: Kirigami.Theme.smallFont }
                    Controls.Label { text: commitDelegate.modelData.summary; textFormat: Text.PlainText; font.bold: true; elide: Text.ElideRight; Layout.fillWidth: true }
                    Controls.Label { text: i18nc("%1 is who made a change, %2 its revision", "%1 · %2", commitDelegate.modelData.user || commitDelegate.modelData.actor_label, commitDelegate.modelData.short); opacity: 0.7; font: Kirigami.Theme.smallFont }
                }
                Controls.Label { text: commitDelegate.modelData.date; opacity: 0.7; font: Kirigami.Theme.smallFont }
            }
        }
        Kirigami.PlaceholderMessage {
            anchors.centerIn: parent
            width: parent.width - Kirigami.Units.gridUnit * 4
            visible: list.count === 0
            icon.name: page.fetch.busy ? "" : page.problem !== "" ? "dialog-error" : "edit-none"
            text: page.fetch.busy ? i18n("Loading…") : page.problem !== "" ? i18n("Can't load the history") : i18n("No changes")
            explanation: page.fetch.busy ? "" : page.problem
            helpfulAction: page.fetch.busy ? null : page.problem !== "" ? retryAction : page.actor !== "" ? allAction : null
            Kirigami.Action {
                id: retryAction
                text: i18n("Retry")
                icon.name: "view-refresh"
                onTriggered: page.fetch.reload()
            }
            Kirigami.Action {
                id: allAction
                text: i18nc("changes made by", "All")
                icon.name: "view-filter"
                onTriggered: {
                    page.setActor("")
                    actorFilters.itemAt(0)?.forceActiveFocus(Qt.ShortcutFocusReason)
                }
            }
        }
    }

    Component {
        id: commitPage
        CommitPage { app: page.app }
    }
}
