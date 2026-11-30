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
    readonly property var ledger: app.ledger
    property Fetch fetch: Fetch { ledger: root.ledger; view: "reserves" }
    readonly property var reserveData: fetch.value
    readonly property var bills: reserveData?.bills || []
    readonly property var managedAccounts: bills.map(bill => bill.account)
    readonly property var categories: (reserveData?.accounts || []).filter(a => a.kind === "expense")
    readonly property var homes: (reserveData?.accounts || []).filter(a => a.kind === "money")
    readonly property var cards: (reserveData?.accounts || []).filter(a => a.kind === "revolving-debt")
    readonly property var optionalCategories: [{ account: "", display_name: i18n("None") }].concat(categories)
    readonly property string today: Qt.formatDate(new Date(), "yyyy-MM-dd")
    readonly property string shortDateFormat: Qt.locale().dateFormat(Locale.ShortFormat).replace(/\byy\b/g, "yyyy")
    readonly property var titles: ({
        create: i18n("New reserve"),
        update: i18n("Edit reserve"),
        delete: i18n("Stop recurring reserve"),
        fund: i18n("Set aside"),
        pay: i18n("Record payment"),
        free: i18n("Free Reserve")
    })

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
    function money(amount) { return amount + " " + (reserveData?.commodity || "") }
    function open(action, entry) {
        editor.action = action
        editor.entry = entry
        editor.preview = null
        editor.ticket = -1
        editor.error = ""
        name.text = entry?.plan?.name || ""
        target.text = entry?.plan?.target || ""
        due.text = displayDate(entry?.plan?.due)
        monthly.checked = entry?.plan?.monthly || false
        date.text = displayDate(today)
        amount.text = ""
        home.currentIndex = Math.max(0, homes.findIndex(a => a.account === entry?.home))
        const options = action === "pay" ? categories : optionalCategories
        category.currentIndex = options.findIndex(a => a.account === entry?.plan?.category)
        if (category.currentIndex < 0 && action !== "pay") category.currentIndex = 0
        paidWith.currentIndex = 0
        existing.currentIndex = 0
        editor.open()
    }

    ColumnLayout {
        id: content
        width: root.width

        RowLayout {
            Layout.fillWidth: true
            Kirigami.Heading { level: 2; text: i18n("Reserves"); Layout.fillWidth: true }
            Controls.Button {
                text: root.titles.create
                icon.name: "list-add"
                enabled: root.app.canWrite && root.reserveData !== null && root.homes.length > 0
                onClicked: root.open("create", null)
            }
        }

        Controls.Label { text: root.fetch.problem; visible: text !== ""; wrapMode: Text.Wrap; Layout.fillWidth: true }
        Controls.Label { text: i18n("No bills to fund."); visible: root.reserveData !== null && root.bills.length === 0 }

        Repeater {
            model: root.bills.filter(bill => history.checked || !bill.payment || Number(bill.funded) !== 0)
                .sort((a, b) => (a.plan.due || a.month || "9999").localeCompare(b.plan.due || b.month || "9999"))
            delegate: Kirigami.AbstractCard {
                id: billCard
                required property var modelData
                readonly property var bill: modelData
                Layout.fillWidth: true
                contentItem: ColumnLayout {
                    spacing: Kirigami.Units.smallSpacing
                    RowLayout {
                        Layout.fillWidth: true
                        Kirigami.Heading {
                            Layout.fillWidth: true
                            level: 3
                            wrapMode: Text.Wrap
                            text: billCard.bill.plan.name
                        }
                        Controls.Label {
                            font.bold: true
                            wrapMode: Text.Wrap
                            text: billCard.bill.plan.target && !billCard.bill.payment
                                ? i18n("%1 of %2 set aside", root.money(billCard.bill.funded), root.money(billCard.bill.plan.target))
                                : i18n("%1 set aside", root.money(billCard.bill.funded))
                        }
                    }
                    Controls.Label {
                        Layout.fillWidth: true
                        wrapMode: Text.Wrap
                        text: [root.monthLabel(billCard.bill.month), root.accountName(billCard.bill.home),
                            billCard.bill.plan.category ? root.accountName(billCard.bill.plan.category) : "",
                            billCard.bill.payment ? i18n("Paid") : billCard.bill.plan.due ? (billCard.bill.plan.due < root.today ? i18n("Overdue") + " · " : "") + i18n("Due %1", root.displayDate(billCard.bill.plan.due)) : ""]
                            .filter(Boolean).join(" · ")
                    }
                    Controls.ProgressBar {
                        Layout.fillWidth: true
                        visible: !!billCard.bill.plan.target && !billCard.bill.payment
                        to: Number(billCard.bill.plan.target) || 1
                        value: Math.max(0, Math.min(to, Number(billCard.bill.funded)))
                        Accessible.name: i18n("Set aside")
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: Kirigami.Units.smallSpacing
                        Controls.Button {
                            text: root.titles.fund
                            visible: !billCard.bill.payment
                            enabled: root.app.canWrite
                            onClicked: root.open("fund", billCard.bill)
                        }
                        Controls.Button {
                            text: root.titles.pay
                            visible: !billCard.bill.payment
                            enabled: root.app.canWrite
                            onClicked: root.open("pay", billCard.bill)
                        }
                        Controls.Button {
                            text: i18n("Open transaction")
                            visible: !!billCard.bill.payment
                            enabled: root.app.canWrite
                            onClicked: root.app.openEdit(String(billCard.bill.payment), "edit")
                        }
                        Controls.Button {
                            text: root.titles.free
                            visible: Number(billCard.bill.funded) > 0
                            enabled: root.app.canWrite
                            onClicked: root.open("free", billCard.bill)
                        }
                    }
                }
            }
        }

        RowLayout {
            Controls.Button {
                id: manage
                text: i18n("Manage reserves")
                checkable: true
                visible: (root.reserveData?.schedules || []).length > 0
            }
            Controls.Button {
                id: history
                text: i18n("History")
                checkable: true
                visible: root.bills.some(bill => bill.payment && Number(bill.funded) === 0)
            }
        }

        Repeater {
            model: manage.checked ? root.reserveData?.schedules || [] : []
            delegate: Kirigami.AbstractCard {
                id: schedule
                required property var modelData
                Layout.fillWidth: true
                contentItem: ColumnLayout {
                    Kirigami.Heading { level: 3; text: schedule.modelData[1].plan.name }
                    Controls.Label {
                        text: root.accountName(schedule.modelData[0])
                            + (schedule.modelData[1].plan.monthly ? " · " + i18n("Monthly") : "")
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: Kirigami.Units.smallSpacing
                        Controls.Button {
                            text: i18n("Edit")
                            enabled: root.app.canWrite
                            onClicked: root.open("update", { id: schedule.modelData[1].id, plan: schedule.modelData[1].plan, home: schedule.modelData[0] })
                        }
                        Controls.Button {
                            text: root.titles.delete
                            visible: schedule.modelData[1].plan.monthly
                            enabled: root.app.canWrite
                            onClicked: root.open("delete", schedule.modelData[1])
                        }
                    }
                }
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
        readonly property bool paying: action === "pay"
        readonly property bool transaction: paying || action === "fund" || action === "free"

        function draft() {
            let op = { action: action, id: entry?.id }
            if (plan) {
                op.home = home.currentValue
                op.adopt = entry?.adopt || null
                op.plan = { name: name.text, monthly: monthly.checked, target: target.text || null,
                    due: root.inputDate(due.text), category: category.currentValue || null }
            } else if (transaction) {
                op.date = root.inputDate(date.text)
                op.amount = amount.text
                op.category = category.currentValue
                op.card = paidWith.currentValue || null
                op.transaction = existing.currentIndex > 0 ? Number(existing.currentValue) : null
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
                Controls.Label { visible: editor.plan || editor.paying; text: i18n("Category") }
                Controls.ComboBox {
                    id: category
                    visible: editor.plan || editor.paying; Layout.fillWidth: true
                    model: editor.paying ? root.categories : root.optionalCategories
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
                Controls.CheckBox {
                    id: monthly; visible: editor.action === "create" && !editor.entry?.adopt
                    text: i18n("Repeat monthly"); onToggled: editor.preview = null
                }
                Controls.Label { visible: editor.transaction; text: i18n("Date") }
                Controls.TextField { id: date; visible: editor.transaction; Layout.fillWidth: true; onTextEdited: editor.preview = null; Accessible.name: i18n("Date") }
                Controls.Label { visible: editor.action === "fund" || editor.paying; text: i18n("Amount") }
                Controls.TextField {
                    id: amount; visible: editor.action === "fund" || editor.paying
                    Layout.fillWidth: true; inputMethodHints: Qt.ImhFormattedNumbersOnly
                    onTextEdited: editor.preview = null; Accessible.name: i18n("Amount")
                }
                Controls.Label { visible: editor.paying; text: i18n("Paid with") }
                Controls.ComboBox {
                    id: paidWith; visible: editor.paying; Layout.fillWidth: true
                    model: [{ account: "", display_name: root.accountName(editor.entry?.home || "") }].concat(root.cards)
                    textRole: "display_name"; valueRole: "account"; onActivated: editor.preview = null
                    Accessible.name: i18n("Paid with")
                }
                Controls.Label { visible: editor.paying; text: i18n("Link existing payment") }
                Controls.ComboBox {
                    id: existing
                    visible: editor.paying; Layout.fillWidth: true
                    textRole: "label"; valueRole: "id"; Accessible.name: i18n("Link existing payment")
                    model: [{ id: "", label: i18n("None") }].concat((root.reserveData?.transactions || []).map(tx => {
                        const posting = tx.postings.find(p => p.amount.exact.startsWith("-")
                            && (p.account === editor.entry?.home || root.cards.some(card => card.account === p.account)))
                        return posting ? { id: tx.id, label: root.displayDate(tx.date) + " · " + tx.payee, date: tx.date, posting: posting } : null
                    }).filter(Boolean))
                    onActivated: {
                        editor.preview = null
                        if (currentIndex === 0) return
                        const tx = model[currentIndex]
                        date.text = root.displayDate(tx.date)
                        amount.text = tx.posting.amount.exact.slice(1)
                        paidWith.currentIndex = tx.posting.account === editor.entry.home ? 0
                            : 1 + root.cards.findIndex(card => card.account === tx.posting.account)
                    }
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
                text: editor.preview ? i18n("Save") : i18n("Review")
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
