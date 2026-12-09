// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// A full-width message above every page: sign-in, authentication off,
// offline. Kirigami.Action buttons on the right, or under the text
// where there is no room beside it.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami

Rectangle {
    id: banner

    property string text: ""
    // "info", "warning" or "error".
    property string kind: "info"
    property list<QtObject> actions

    readonly property color tint: kind === "error" ? Kirigami.Theme.negativeTextColor
        : kind === "warning" ? Kirigami.Theme.neutralTextColor : Kirigami.Theme.highlightColor

    Layout.fillWidth: true
    implicitHeight: row.implicitHeight + Kirigami.Units.largeSpacing
    color: Qt.tint(Kirigami.Theme.backgroundColor, Qt.rgba(tint.r, tint.g, tint.b, 0.18))

    Rectangle {
        anchors.bottom: parent.bottom
        width: parent.width
        height: 1
        color: banner.tint
    }

    // The buttons go under the text where they'd take more than half the
    // width (a phone), so the text keeps room to wrap.
    readonly property real buttonsWidth: {
        let total = Kirigami.Units.smallSpacing * Math.max(0, actions.length - 1)
        for (const button of buttons.children) if (button.visible) total += button.implicitWidth
        return total
    }
    readonly property bool stacked: buttonsWidth > width / 2

    GridLayout {
        id: row
        anchors.fill: parent
        anchors.leftMargin: Kirigami.Units.largeSpacing
        anchors.rightMargin: Kirigami.Units.largeSpacing
        columns: banner.stacked ? 2 : 3
        Kirigami.Icon {
            source: banner.kind === "error" ? "dialog-error" : banner.kind === "warning" ? "dialog-warning" : "dialog-information"
            Layout.preferredWidth: Kirigami.Units.iconSizes.smallMedium
            Layout.preferredHeight: Layout.preferredWidth
        }
        Controls.Label {
            text: banner.text
            wrapMode: Text.Wrap
            Layout.fillWidth: true
        }
        Flow {
            id: buttons
            visible: banner.actions.length > 0
            spacing: Kirigami.Units.smallSpacing
            Layout.columnSpan: banner.stacked ? 2 : 1
            Layout.fillWidth: banner.stacked
            Layout.preferredWidth: banner.stacked ? -1 : banner.buttonsWidth
            Layout.preferredHeight: implicitHeight
            Layout.bottomMargin: banner.stacked ? Kirigami.Units.smallSpacing : 0
            Repeater {
                model: banner.actions
                delegate: Controls.Button {
                    required property var modelData
                    action: modelData
                    Accessible.name: modelData.text
                }
            }
        }
    }
}
