// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami

ColumnLayout {
    id: notice
    required property var app
    required property var group
    property bool embedded: false
    property var preview: null
    property string problem: ""
    property int ticket: -1
    readonly property var match: preview?.details?.duplicate || group
    readonly property string keepLabel: match?.ids.length === 2 ? i18n("Keep both") : i18n("Keep all")
    readonly property var draft: ({kind: "reserve", operation: {action: "keep_satchels", ids: group?.ids}})
    onGroupChanged: { preview = null; ticket = -1; problem = "" }

    Connections {
        target: notice.app.ledger
        function onPreviewed(ticket: int, reply: string) {
            if (ticket !== notice.ticket) return
            notice.ticket = -1
            const result = JSON.parse(reply)
            notice.preview = result.ok || null
            notice.problem = result.error?.message || ""
        }
    }
    Controls.Label {
        Layout.fillWidth: true
        text: i18n("Possible duplicate")
        font.bold: true
        wrapMode: Text.Wrap
        color: Kirigami.Theme.neutralTextColor
    }
    Controls.Label {
        Layout.fillWidth: true
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        text: notice.match ? [notice.match.name, notice.match.home,
            i18n("Due %1", new Date(notice.match.due + "T12:00:00").toLocaleDateString(Qt.locale(), Locale.ShortFormat))].join(" · ") : ""
    }
    Repeater {
        model: notice.embedded || notice.preview ? notice.match?.items || [] : []
        delegate: Controls.Label {
            required property var modelData
            Layout.fillWidth: true
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            text: (modelData.recurring ? i18n("Recurring") : i18n("One-time")) + " · " + modelData.amount
        }
    }
    Controls.Label {
        text: notice.problem
        visible: text !== ""
        Layout.fillWidth: true
        wrapMode: Text.Wrap
    }
    RowLayout {
        visible: !notice.embedded
        Controls.Button {
            visible: !!notice.preview
            text: i18n("Cancel")
            onClicked: notice.preview = null
        }
        Controls.Button {
            text: notice.preview ? notice.keepLabel : i18n("Review")
            enabled: notice.ticket < 0 && !notice.app.ledger.saving && notice.app.canWrite
            onClicked: {
                notice.problem = ""
                if (notice.preview) {
                    notice.app.save(notice.draft, notice.preview.head, error => {
                        notice.problem = error.message
                        notice.preview = null
                    })
                } else {
                    notice.ticket = notice.app.ledger.startPreview(JSON.stringify(notice.draft))
                }
            }
        }
    }
}
