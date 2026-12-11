// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// An account field: pick from the list or type a name or account path.
// Shows the server's or the form's error under it and, for an account that
// doesn't exist, offers the closest one.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

ColumnLayout {
    id: picker

    readonly property bool phone: picker.Window.window !== null && picker.Window.window.width < Theme.phoneBreakpoint
    property string label: ""
    property bool showBalance: false
    readonly property string balance: showBalance ? accounts.find(a => a.account === value)?.balance || "" : ""
    // [{account, name, kind, home}], with an optional detail and section
    // for a flat picker.
    property var accounts: []
    // Keeps the accounts' order and sections, and shows each one's detail,
    // instead of browsing the account groups.
    property bool flat: false
    // Browse from the top of the account groups, not from the chosen
    // account's group.
    property bool browseTop: false
    // The chosen account path.
    property string value: ""
    property string error: ""
    property string suggestion: ""
    // Set while a new account list goes in: the ComboBox then resets its
    // text, which isn't the user's edit.
    property bool restoring: false

    signal edited()

    spacing: Kirigami.Units.smallSpacing
    Kirigami.FormData.label: i18nc("@label a form field's name", "%1:", label)
    // The label sits beside the field, not halfway down the field with
    // its error and suggestion under it.
    Kirigami.FormData.buddyFor: combo

    // The group the full-screen picker is browsing, as path segments.
    property var sheetPath: []

    function words(segment) {
        const w = segment.replace(/-/g, " ")
        return w.charAt(0).toUpperCase() + w.slice(1)
    }

    // Browsing: the accounts in a group and the groups below it. Typing:
    // matches from every group, each with the group it lives in.
    function sheetRows(query, path) {
        const q = query.trim().toLowerCase()
        if (q !== "")
            return accounts.filter(a => (a.name + " " + a.account).toLowerCase().includes(q))
                .map(a => ({ account: a.account, name: a.name, group: [],
                    sub: flat ? a.detail || "" : a.account.split(":").slice(0, -1).map(words).join(" › ") }))
        if (flat) {
            const list = []
            accounts.forEach((a, i) => {
                if (a.section && a.section !== (i > 0 ? accounts[i - 1].section : ""))
                    list.push({ account: "", name: a.section, sub: "", group: [], header: true })
                list.push({ account: a.account, name: a.name, sub: a.detail || "", group: [] })
            })
            return list
        }
        const rows = []
        const seen = {}
        let section = ""
        for (const a of accounts) {
            const p = a.account.split(":")
            if (p.length <= path.length || path.some((s, i) => p[i] !== s)) continue
            const next = p[path.length]
            if (p.length === path.length + 1) {
                if (a.section && a.section !== section)
                    rows.push({ account: "", name: a.section, sub: "", group: [], header: true })
                section = a.section || ""
                rows.push({ account: a.account, name: a.name, sub: a.detail || "", group: [] })
            } else if (!seen[next]) {
                seen[next] = true
                rows.push({ account: "", name: words(next) + " ›", sub: "", group: path.concat([next]) })
            }
        }
        return rows
    }

    function nameOf(account) {
        const a = accounts.find(x => x.account === account)
        return a ? a.name : account
    }

    function resolve(text) {
        const t = text.trim().toLowerCase()
        if (t === "") return ""
        const hit = accounts.find(a => a.account.toLowerCase() === t)
            || accounts.find(a => a.name.toLowerCase() === t)
        return hit ? hit.account : text.trim()
    }

    function show(account) {
        const i = accounts.findIndex(a => a.account === account)
        combo.currentIndex = i
        combo.editText = i >= 0 ? accounts[i].name : account
    }

    function set(account) {
        show(account)
        value = account
        error = ""
        suggestion = ""
    }

    // A reloaded account list keeps the chosen account. The model is
    // assigned here, not bound, so its reset happens while `restoring`.
    function reload() {
        restoring = true
        combo.model = accounts
        show(value)
        restoring = false
    }
    onAccountsChanged: reload()
    Component.onCompleted: reload()

    Controls.ComboBox {
        id: combo
        implicitHeight: picker.phone ? 48 : Math.max(contentItem.implicitHeight + topPadding + bottomPadding, background ? background.implicitHeight : 0)
        font.pixelSize: picker.phone ? 16 : Kirigami.Theme.defaultFont.pixelSize
        // A click browses the groups; typing (keyboard) edits the field.
        MouseArea {
            anchors.fill: parent
            z: 1
            onClicked: accountSheet.open()
        }
        editable: true
        textRole: "name"
        valueRole: "account"
        currentIndex: -1
        Accessible.name: picker.label
        // What it shows, for a screen reader (and the GUI e2e).
        Accessible.description: picker.balance !== "" ? editText + " · " + picker.balance : editText
        Layout.fillWidth: true
        Layout.minimumWidth: Kirigami.Units.gridUnit * 12
        onActivated: {
            picker.value = currentValue
            picker.error = ""
            picker.edited()
        }
        onEditTextChanged: {
            if (picker.restoring) return
            const v = picker.resolve(editText)
            if (v !== picker.value) {
                picker.value = v
                picker.edited()
            }
        }
        onActiveFocusChanged: if (activeFocus) { contentItem.forceActiveFocus(); (contentItem as TextInput)?.selectAll() }
    Controls.Dialog {
        id: accountSheet
        title: picker.label
        parent: Controls.Overlay.overlay
        modal: true
        // Full screen on a phone, else a dialog in the middle.
        x: parent && !picker.phone ? Math.round((parent.width - width) / 2) : 0
        y: parent && !picker.phone ? Math.round((parent.height - height) / 2) : 0
        width: parent ? (picker.phone ? parent.width : Math.min(parent.width - 32, Kirigami.Units.gridUnit * 28)) : 0
        height: parent ? (picker.phone ? parent.height : Math.min(parent.height - 64, Kirigami.Units.gridUnit * 36)) : 0
        padding: 16
        onOpened: {
            accountSearch.text = ""
            accountSearch.forceActiveFocus()
            picker.sheetPath = !picker.browseTop && picker.accounts.some(a => a.account === picker.value)
                ? picker.value.split(":").slice(0, -1) : []
        }
        header: Controls.ToolBar {
            RowLayout {
                anchors.fill: parent
                Controls.ToolButton { text: i18n("Back"); implicitHeight: 48; onClicked: accountSheet.close() }
                Kirigami.Heading { text: picker.label; Layout.fillWidth: true }
            }
        }
        ColumnLayout {
            anchors.fill: parent
            spacing: 8
            Controls.TextField {
                id: accountSearch
                Accessible.name: i18n("Search")
                placeholderText: i18n("Search")
                Layout.fillWidth: true
                Layout.minimumHeight: 48
                font.pixelSize: 16
            }
            Flow {
                Layout.fillWidth: true
                spacing: 4
                visible: !picker.flat && accountSearch.text.trim() === "" && picker.accounts.some(a => a.account.includes(":"))
                Repeater {
                    model: [picker.label].concat(picker.sheetPath.map(s => picker.words(s)))
                    delegate: Controls.Button {
                        required property string modelData
                        required property int index
                        flat: true
                        text: modelData
                        implicitHeight: 48
                        enabled: index < picker.sheetPath.length
                        Accessible.name: modelData
                        onClicked: picker.sheetPath = picker.sheetPath.slice(0, index)
                    }
                }
            }
            ListView {
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                spacing: 8
                model: picker.sheetRows(accountSearch.text, picker.sheetPath)
                delegate: Controls.ItemDelegate {
                    id: row
                    required property var modelData
                    width: ListView.view.width
                    implicitHeight: modelData.sub !== "" ? 64 : 48
                    text: modelData.name
                    // A section's heading, not a choice.
                    enabled: !modelData.header
                    Accessible.name: modelData.sub !== "" && (picker.flat || modelData.group.length === 0 && accountSearch.text.trim() === "") ? modelData.name + ", " + modelData.sub : modelData.name
                    contentItem: ColumnLayout {
                        spacing: 0
                        Controls.Label { text: row.modelData.name; font.bold: !!row.modelData.header; elide: Text.ElideRight; Layout.fillWidth: true }
                        Controls.Label { visible: row.modelData.sub !== ""; text: row.modelData.sub; opacity: 0.7; font: Kirigami.Theme.smallFont; elide: Text.ElideRight; Layout.fillWidth: true }
                    }
                    onClicked: {
                        if (modelData.group.length > 0) { picker.sheetPath = modelData.group; return }
                        picker.set(modelData.account); picker.edited(); accountSheet.close()
                    }
                }
            }
            Controls.Button {
                visible: accountSearch.text.trim() !== "" && !picker.accounts.some(a => a.name === accountSearch.text || a.account === accountSearch.text)
                text: accountSearch.text
                Layout.fillWidth: true
                Layout.minimumHeight: 48
                onClicked: { picker.set(accountSearch.text.trim()); picker.edited(); accountSheet.close() }
            }
        }
    }
    }
    Controls.Label {
        visible: picker.balance !== ""
        text: picker.balance
        Layout.fillWidth: true
        wrapMode: Text.Wrap
        Accessible.name: text
    }
    Controls.Label {
        visible: picker.error !== ""
        text: picker.error
        color: Kirigami.Theme.negativeTextColor
        wrapMode: Text.Wrap
        Layout.fillWidth: true
        Accessible.name: i18nc("%1 is the field, %2 what's wrong with it", "%1 problem: %2", picker.label, text)
    }
    Controls.Button {
        visible: picker.suggestion !== ""
        text: i18nc("%1 is the closest account to what was typed", "Use %1", picker.nameOf(picker.suggestion))
        icon.name: "checkmark"
        onClicked: {
            picker.set(picker.suggestion)
            picker.edited()
        }
    }
}
