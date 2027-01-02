// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami

Item {
    id: root
    implicitHeight: content.implicitHeight
    required property var app
    property bool actionsOnly: false
    property string homeFilter: ""
    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: root.ledger; view: "reserves" }
    readonly property var reserveData: fetch.value
    readonly property var bills: actionsOnly ? [] : reserveData?.bills || []
    readonly property var managedAccounts: bills.map(bill => bill.account)
    // Empty funds with no plan, kept with History by the page showing them.
    property int pastFunds: 0
    readonly property bool showingPast: history.checked || query !== ""
    readonly property var categories: (reserveData?.accounts || []).filter(a => a.kind === "expense")
    readonly property var homes: (reserveData?.accounts || []).filter(a => a.kind === "money")
    readonly property var optionalCategories: [{ account: "", display_name: i18n("None") }].concat(categories)
    readonly property string today: reserveData?.today || Qt.formatDate(new Date(), "yyyy-MM-dd")
    readonly property string query: search.text.trim().toLocaleLowerCase()
    readonly property var shown: bills.filter(bill => (!homeFilter || bill.home === homeFilter)
        && (!query || [bill.plan.name, accountName(bill.home),
            bill.plan.category ? accountName(bill.plan.category) : ""].some(text => text.toLocaleLowerCase().includes(query))))
    // Reserves still in use by due date (undated last); empty ones that are
    // paid, past their due date or undated go to History, newest first.
    readonly property var active: shown.filter(bill => !isPast(bill)).sort((a, b) =>
        Number(!dateOf(a)) - Number(!dateOf(b)) || dateOf(a).localeCompare(dateOf(b)) || a.plan.name.localeCompare(b.plan.name))
    readonly property var past: shown.filter(bill => isPast(bill)).sort((a, b) => dateOf(b).localeCompare(dateOf(a)))
    readonly property string shortDateFormat: Qt.locale().dateFormat(Locale.ShortFormat).replace(/\byy\b/g, "yyyy")
    readonly property var titles: ({
        create: i18n("New satchel"),
        update: i18n("Edit satchel"),
        fund: i18n("Set aside"),
        free: i18n("Return to pocket")
    })
    function dateOf(bill) { return bill.plan.due || bill.month || "" }
    function isPast(bill) { return Number(bill.funded) === 0 && !!(bill.payment || !bill.plan.due || bill.plan.due < today) }
    function accountName(account) {
        return (reserveData?.accounts || []).find(a => a.account === account)?.display_name || account
    }
    function displayDate(isoDate) {
        return isoDate ? new Date(isoDate + "T12:00:00").toLocaleDateString(Qt.locale(), shortDateFormat) : ""
    }
    function inputDate(text) {
        if (!text.trim()) return null
        try {
            return Qt.formatDate(Date.fromLocaleDateString(Qt.locale(), text, shortDateFormat), "yyyy-MM-dd") || text
        } catch (error) {
            return text
        }
    }
    function monthLabel(month) { return month ? Qt.formatDate(new Date(month + "T12:00:00"), "MMMM yyyy") : "" }
    function money(amount) {
        const text = String(amount ?? "")
        const commodity = reserveData?.commodity || ""
        if (!commodity) return text
        const negative = text.startsWith("-")
        const digits = negative ? text.slice(1) : text
        const symbols = { "USD": "$", "EUR": "€", "GBP": "£", "$": "$", "€": "€", "£": "£" }
        const symbol = symbols[commodity]
        return (negative ? "-" : "") + (symbol || (commodity + " ")) + digits
    }
    function open(action, entry) {
        editor.action = action
        editor.entry = entry
        editor.preview = null
        editor.ticket = -1
        editor.error = ""
        name.text = entry?.plan?.name || ""
        target.text = entry?.plan?.target || ""
        due.text = displayDate(entry?.plan?.due)
        date.text = displayDate(today)
        amount.text = ""
        home.currentIndex = Math.max(0, homes.findIndex(a => a.account === entry?.home))
        category.currentIndex = optionalCategories.findIndex(a => a.account === entry?.plan?.category)
        if (category.currentIndex < 0) category.currentIndex = 0
        editor.open()
    }

    ColumnLayout {
        id: content
        width: root.width

        Controls.Label { text: root.fetch.problem; visible: text !== ""; wrapMode: Text.Wrap; Layout.fillWidth: true }
        RowLayout {
            id: actionsRow
            Layout.fillWidth: true
            readonly property bool compact: putSize.advanceWidth + makeSize.advanceWidth
                + put.leftPadding + put.rightPadding + make.leftPadding + make.rightPadding + spacing > width
            TextMetrics { id: putSize; font: put.font; text: i18n("Put money in a satchel") }
            TextMetrics { id: makeSize; font: make.font; text: i18n("Make a new satchel") }
            Controls.Button {
                id: put
                text: actionsRow.compact ? i18n("Put In") : putSize.text
                Accessible.name: putSize.text
                enabled: root.app.canWrite
                onClicked: root.app.openForm("set_aside", { from: root.homeFilter })
            }
            Controls.Button {
                id: make
                text: actionsRow.compact ? i18n("New") : makeSize.text
                Accessible.name: makeSize.text
                enabled: root.app.canWrite && root.homes.length > 0
                onClicked: root.open("create", { home: root.homeFilter })
            }
            Item { Layout.fillWidth: true }
        }
        Kirigami.SearchField {
            id: search
            Layout.fillWidth: true
            visible: root.bills.length > 0
            Accessible.name: i18n("Search")
        }
        Controls.Label { text: i18n("No bills to fund."); visible: !root.actionsOnly && root.reserveData !== null && root.active.length === 0 && root.query === "" }

        Repeater {
            model: root.active.concat(root.showingPast ? root.past : [])
            delegate: ColumnLayout {
                id: billRow
                required property var modelData
                readonly property var bill: modelData
                Layout.fillWidth: true
                spacing: Kirigami.Units.smallSpacing

                RowLayout {
                    Layout.fillWidth: true
                    Layout.minimumHeight: root.app.narrow ? 48 : implicitHeight
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 0
                        Controls.Label {
                            Layout.fillWidth: true
                            text: billRow.bill.plan.name
                            font.bold: true
                            elide: Text.ElideRight
                        }
                        Controls.Label {
                            Layout.fillWidth: true
                            wrapMode: Text.Wrap
                            font: Kirigami.Theme.smallFont
                            color: Kirigami.Theme.disabledTextColor
                            text: [root.monthLabel(billRow.bill.month), root.accountName(billRow.bill.home),
                                billRow.bill.plan.category ? root.accountName(billRow.bill.plan.category) : "",
                                billRow.bill.payment ? i18n("Paid") : billRow.bill.plan.due ? i18n("Due %1", root.displayDate(billRow.bill.plan.due)) : ""]
                                .filter(Boolean).join(" · ")
                        }
                        Controls.ProgressBar {
                            Layout.fillWidth: true
                            Layout.preferredHeight: Kirigami.Units.smallSpacing
                            visible: !!billRow.bill.plan.target && !billRow.bill.payment
                            to: Number(billRow.bill.plan.target) || 1
                            value: Math.max(0, Math.min(to, Number(billRow.bill.funded)))
                            Accessible.name: i18n("Set aside")
                        }
                    }
                    Controls.Label {
                        font.bold: true
                        horizontalAlignment: Text.AlignRight
                        wrapMode: Text.Wrap
                        Layout.maximumWidth: root.width * 0.42
                        text: billRow.bill.plan.target && !billRow.bill.payment
                            ? i18n("%1 of %2 set aside", root.money(billRow.bill.funded), root.money(billRow.bill.plan.target))
                            : i18n("%1 set aside", root.money(billRow.bill.funded))
                    }
                    Controls.ToolButton {
                        id: actions
                        Layout.minimumHeight: root.app.narrow ? 48 : implicitHeight
                        Layout.minimumWidth: root.app.narrow ? 48 : implicitWidth
                        display: Controls.AbstractButton.IconOnly
                        icon.name: "overflow-menu"
                        text: i18nc("%1 is a fund", "Set aside for %1", billRow.bill.plan.name)
                        Accessible.name: text
                        onClicked: actionMenu.open()
                        Controls.Menu {
                            id: actionMenu
                            y: actions.height
                            Controls.MenuItem {
                                text: root.titles.update
                                enabled: root.app.canWrite
                                onTriggered: root.open("update", billRow.bill)
                            }
                            Controls.MenuItem {
                                text: root.titles.fund
                                enabled: root.app.canWrite
                                onTriggered: root.open("fund", billRow.bill)
                            }
                            Controls.MenuItem {
                                text: root.titles.free
                                visible: Number(billRow.bill.funded) > 0
                                enabled: root.app.canWrite
                                onTriggered: root.open("free", billRow.bill)
                            }
                            Controls.MenuItem {
                                text: i18n("Open transaction")
                                visible: !!billRow.bill.payment
                                onTriggered: root.app.openEdit(String(billRow.bill.payment), "edit")
                            }
                            Instantiator {
                                model: (billRow.bill.payments || []).slice(1)
                                delegate: Controls.MenuItem {
                                    required property var modelData
                                    text: i18n("Open transaction") + " #" + modelData
                                    onTriggered: root.app.openEdit(String(modelData), "edit")
                                }
                                onObjectAdded: function(index, object) { actionMenu.insertItem(index + 4, object) }
                                onObjectRemoved: function(index, object) { actionMenu.removeItem(object) }
                            }
                        }
                    }
                }
                Kirigami.Separator { Layout.fillWidth: true }
            }
        }

        RowLayout {
            Controls.Button {
                id: history
                text: i18n("History")
                checkable: true
                visible: root.past.length + root.pastFunds > 0 && root.query === ""
            }
        }
    }

    Controls.Dialog {
        id: editor
        parent: Controls.Overlay.overlay
        x: parent ? Math.round((parent.width - width) / 2) : 0
        y: parent ? Math.round((parent.height - height) / 2) : 0
        implicitWidth: parent ? Math.min(parent.width - Kirigami.Units.largeSpacing * 2, Kirigami.Units.gridUnit * 28) : 0
        implicitHeight: parent ? Math.min(Kirigami.Units.gridUnit * 29, parent.height - Kirigami.Units.largeSpacing * 2) : 0
        modal: true
        title: root.titles[action] || ""
        property string action: ""
        property var entry
        property var preview
        property string error: ""
        property int ticket: -1
        property string asked: ""
        readonly property bool plan: action === "create" || action === "update"
        readonly property bool transaction: action === "fund" || action === "free"

        function draft() {
            let op = { action: action, id: entry?.id }
            if (plan) {
                if (action === "create") op.keep = true
                op.home = home.currentValue
                op.adopt = entry?.adopt || null
                op.plan = { name: name.text, target: target.text || null,
                    due: root.inputDate(due.text), category: category.currentValue || null }
            } else if (transaction) {
                op.date = root.inputDate(date.text)
                if (action === "fund") op.amount = amount.text
            }
            return { kind: "reserve", operation: op }
        }

        Connections {
            target: root.ledger
            function onPreviewed(ticket: int, reply: string) {
                if (ticket !== editor.ticket || !editor.opened) return
                editor.ticket = -1
                if (editor.asked !== JSON.stringify(editor.draft())) return
                const result = JSON.parse(reply)
                editor.preview = result.ok || null
                editor.error = result.error?.message || ""
            }
            function onCommitted(reply: string) {
                if (editor.opened && JSON.parse(reply).ok) editor.close()
            }
        }

        contentItem: Controls.ScrollView {
            contentWidth: availableWidth
            clip: true
            ColumnLayout {
                width: editor.availableWidth
                Controls.Label {
                    visible: !!editor.entry
                    text: [editor.entry?.plan?.name, root.monthLabel(editor.entry?.month)].filter(Boolean).join(" · ")
                    wrapMode: Text.Wrap
                    Layout.fillWidth: true
                }
                Controls.Label { visible: editor.plan; text: i18n("Name") }
                Controls.TextField { id: name; visible: editor.plan; Layout.fillWidth: true; onTextEdited: editor.preview = null; Accessible.name: i18n("Name") }
                Controls.Label { visible: editor.action === "create"; text: i18n("Account") }
                Controls.ComboBox {
                    id: home
                    visible: editor.action === "create"; Layout.fillWidth: true
                    model: root.homes; textRole: "display_name"; valueRole: "account"
                    onActivated: editor.preview = null
                    Accessible.name: i18n("Account")
                }
                Controls.Label { visible: editor.plan; text: i18n("Category") }
                Controls.ComboBox {
                    id: category
                    visible: editor.plan; Layout.fillWidth: true
                    model: root.optionalCategories
                    textRole: "display_name"; valueRole: "account"
                    onActivated: editor.preview = null
                    Accessible.name: i18n("Category")
                }
                Controls.Label { visible: editor.plan; text: i18n("Target amount (optional)") }
                Controls.TextField {
                    id: target; visible: editor.plan; Layout.fillWidth: true
                    inputMethodHints: Qt.ImhFormattedNumbersOnly
                    onTextEdited: editor.preview = null
                    Accessible.name: i18n("Target amount (optional)")
                }
                Controls.Label { visible: editor.plan; text: i18n("Due date (optional)") }
                Controls.TextField {
                    id: due; visible: editor.plan; Layout.fillWidth: true
                    placeholderText: root.shortDateFormat; onTextEdited: editor.preview = null
                    Accessible.name: i18n("Due date (optional)")
                }
                Controls.Label { visible: editor.transaction; text: i18n("Date") }
                Controls.TextField { id: date; visible: editor.transaction; Layout.fillWidth: true; onTextEdited: editor.preview = null; Accessible.name: i18n("Date") }
                Controls.Label { visible: editor.action === "fund"; text: i18n("Amount") }
                Controls.TextField {
                    id: amount; visible: editor.action === "fund"
                    Layout.fillWidth: true; inputMethodHints: Qt.ImhFormattedNumbersOnly
                    onTextEdited: editor.preview = null; Accessible.name: i18n("Amount")
                }
                Controls.Label {
                    Layout.fillWidth: true; visible: editor.action === "free" && !!editor.preview; wrapMode: Text.Wrap
                    text: editor.preview?.summary || ""
                }
                Controls.Label {
                    Layout.fillWidth: true; wrapMode: Text.Wrap
                    visible: !!editor.preview?.cash_on_hand
                    text: editor.preview?.cash_on_hand
                        ? i18n("Cash on Hand") + " " + editor.preview.cash_on_hand.before.text + " → " + editor.preview.cash_on_hand.after.text
                        : ""
                }
                DuplicateSatchel {
                    id: duplicate
                    app: root.app
                    group: editor.preview?.details?.duplicate || null
                    embedded: true
                    visible: !!group
                    Layout.fillWidth: true
                }
                Controls.Label { Layout.fillWidth: true; wrapMode: Text.Wrap; text: editor.error; visible: text !== "" }
            }
        }
        footer: Controls.DialogButtonBox {
            Controls.Button {
                text: i18n("Cancel")
                Controls.DialogButtonBox.buttonRole: Controls.DialogButtonBox.RejectRole
                onClicked: editor.close()
            }
            Controls.Button {
                text: duplicate.group ? duplicate.keepLabel : editor.preview ? i18n("Save") : i18n("Review")
                enabled: editor.ticket < 0 && !root.ledger.saving
                onClicked: {
                    if (editor.preview) {
                        root.app.save(editor.draft(), editor.preview.head, error => {
                            editor.error = error.message || ""
                            editor.preview = null
                        })
                    } else {
                        editor.error = ""
                        editor.asked = JSON.stringify(editor.draft())
                        editor.ticket = root.ledger.startPreview(editor.asked)
                    }
                }
            }
        }
    }
}
