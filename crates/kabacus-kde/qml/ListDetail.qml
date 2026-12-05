// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// The list half of Accounts, Reserves, Credit, Loans and People.
// Choosing a row opens its detail beside the list (or over it on a phone).
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import org.kde.kirigamiaddons.components as KirigamiComponents
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page

    required property var app
    // {key, title, subtitle, icon, avatar, amount, group, accessible}
    property var rows: []
    // null until a row is chosen. "" is a real key (All transactions).
    property var selected: null
    property bool openFirst: !app.narrow
    property string pendingKey: ""
    property string emptyTitle: ""
    property string emptyExplanation: ""
    property Component heading: null
    // A phone detail that should stay under the register when a row in it
    // opens one (a reserve's fund).
    property bool stackRegister: false

    signal opened(var row)

    function choose(row) {
        selected = row.key
        opened(row)
    }

    function reveal() {
        if (pendingKey !== "") {
            const row = rows.find(item => item.key === pendingKey)
            if (!row) return
            pendingKey = ""
            choose(row)
            return
        }
        if (!openFirst || selected !== null || rows.length === 0) return
        if (app.pageStack.depth > 1) return
        choose(rows[0])
    }

    onRowsChanged: Qt.callLater(reveal)
    onPendingKeyChanged: if (pendingKey !== "") Qt.callLater(reveal)

    ListView {
        id: list
        bottomMargin: page.app.narrow ? Kirigami.Units.gridUnit * 4 : 0
        model: page.rows
        header: page.heading
        delegate: ColumnLayout {
            id: rowWrap
            required property var modelData
            width: ListView.view.width
            spacing: 0

            Kirigami.ListSectionHeader {
                visible: (rowWrap.modelData.group || "") !== ""
                text: rowWrap.modelData.group || ""
                Accessible.role: Accessible.Heading
                Accessible.name: text
                Layout.fillWidth: true
            }
            Controls.ItemDelegate {
                id: row
                readonly property bool chosen: rowWrap.modelData.key === page.selected
                Layout.fillWidth: true
                Layout.minimumHeight: page.app.narrow ? 56 : implicitHeight
                highlighted: chosen
                Accessible.name: rowWrap.modelData.accessible || rowWrap.modelData.title
                onClicked: page.choose(rowWrap.modelData)
                contentItem: RowLayout {
                    KirigamiComponents.Avatar {
                        visible: (rowWrap.modelData.avatar || "") !== ""
                        name: rowWrap.modelData.avatar || ""
                        Layout.preferredWidth: Kirigami.Units.iconSizes.medium
                        Layout.preferredHeight: Layout.preferredWidth
                    }
                    Kirigami.Icon {
                        visible: (rowWrap.modelData.icon || "") !== "" && (rowWrap.modelData.avatar || "") === ""
                        source: rowWrap.modelData.icon || ""
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small
                        Layout.preferredHeight: Layout.preferredWidth
                    }
                    ColumnLayout {
                        spacing: 0
                        Layout.fillWidth: true
                        Controls.Label {
                            text: rowWrap.modelData.title || ""
                            font.bold: true
                            elide: Text.ElideRight
                            color: row.chosen ? Kirigami.Theme.highlightedTextColor : Kirigami.Theme.textColor
                            Layout.fillWidth: true
                        }
                        Controls.Label {
                            visible: (rowWrap.modelData.subtitle || "") !== ""
                            text: rowWrap.modelData.subtitle || ""
                            wrapMode: Text.Wrap
                            font: Kirigami.Theme.smallFont
                            color: row.chosen ? Kirigami.Theme.highlightedTextColor : Kirigami.Theme.textColor
                            opacity: row.chosen ? 1 : 0.7
                            Layout.fillWidth: true
                        }
                    }
                    Money {
                        visible: !!rowWrap.modelData.amount
                        amount: rowWrap.modelData.amount
                        highlighted: row.chosen
                    }
                }
            }
        }
        Kirigami.PlaceholderMessage {
            anchors.centerIn: parent
            width: parent.width - Kirigami.Units.gridUnit * 4
            visible: list.count === 0 && page.emptyTitle !== ""
            text: page.emptyTitle
            explanation: page.emptyExplanation
        }
    }
}
