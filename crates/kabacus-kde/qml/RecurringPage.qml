// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami

Kirigami.ScrollablePage {
    id: page
    objectName: "recurring"
    required property var app
    property string account: ""
    readonly property var ledger: app.ledger
    title: app.narrow && account !== "" ? homes.find(home => home.account === account)?.display_name ?? app.labels.Recurring : app.labels.Recurring

    property Fetch fetch: Fetch { ledger: page.ledger; view: "recurring"; owner: page }
    readonly property var accounts: fetch.value?.accounts || []
    readonly property var homes: accounts.filter(account => account.kind === "money")
    readonly property var schedules: fetch.value?.schedules || []
    property string selectedHome: account
    readonly property bool splitView: !app.narrow && width >= Kirigami.Units.gridUnit * 38 && homes.length > 0
    readonly property bool pickingAccount: app.narrow && account === "" && homes.length > 0
    readonly property string homeFilter: app.narrow ? account : !splitView ? "" : homes.some(home => home.account === selectedHome)
        ? selectedHome : schedules[0]?.definition.home || homes[0]?.account || ""
    readonly property var shownSchedules: schedules.filter(entry =>
        (!homeFilter || entry.definition.home === homeFilter)
        && (!search.text || entry.definition.name.toLocaleLowerCase().includes(search.text.trim().toLocaleLowerCase())))
    readonly property var categories: [{account: "", display_name: i18n("None")}]
        .concat(accounts.filter(account => account.kind === "expense"))
    readonly property var weekdays: [i18n("Monday"), i18n("Tuesday"), i18n("Wednesday"),
        i18n("Thursday"), i18n("Friday"), i18n("Saturday"), i18n("Sunday")]
    readonly property var periods: ["daily", "weekly", "monthly", "yearly", "specific_dates"]
    readonly property var monthlyDays: ["numbered", "last", "ordinal"]
    readonly property var endTypes: ["", "date", "count"]

    function setUp(action, entry, active): void {
        editor.action = action
        editor.entry = entry
        editor.active = active
        const current = entry?.definition
        scheduleName.text = current?.name || ""
        reserveName.text = current?.reserve_name || ""
        home.currentIndex = Math.max(0, homes.findIndex(account => account.account === (current?.home || homeFilter)))
        category.currentIndex = Math.max(0, categories.findIndex(account => account.account === current?.category))
        target.text = current?.target || ""
        firstDue.text = current?.first_due || Qt.formatDate(new Date(), "yyyy-MM-dd")
        period.currentIndex = Math.max(0, periods.indexOf(current?.rule?.type || "monthly"))
        intervalField.text = String(current?.rule?.interval || 1)
        editor.selectedWeekdays = current?.rule?.weekdays || []
        monthlyDay.currentIndex = Math.max(0, monthlyDays.indexOf(current?.rule?.day?.type))
        day.text = String(current?.rule?.day?.day || (current?.rule?.type === "yearly" ? current.rule.day : 1))
        month.text = String(current?.rule?.month || 1)
        ordinal.text = String(current?.rule?.day?.ordinal || 1)
        weekday.currentIndex = current?.rule?.day?.weekday || 0
        dates.text = current?.rule?.dates?.join("\n") || ""
        endType.currentIndex = Math.max(0, endTypes.indexOf(current?.end?.type))
        endDue.text = current?.end?.due || ""
        occurrences.text = String(current?.end?.occurrences || 1)
        enabledSchedule.checked = true
        editor.preview = null
        editor.error = ""
        editor.ticket = -1
        editor.open()
    }

    function summary(rule): string {
        switch (rule.type) {
        case "daily": return i18n("Every %1 days", rule.interval)
        case "weekly": return i18n("Every %1 weeks on %2", rule.interval, rule.weekdays.map(index => page.weekdays[index]).join(", "))
        case "yearly": return i18n("Every %1 years on %2", rule.interval, rule.month + "/" + rule.day)
        case "specific_dates": return rule.dates.join(", ")
        case "monthly": {
            const dayLabel = rule.day.type === "last" ? i18n("Last day") : rule.day.type === "ordinal"
                ? i18n("Week %1, %2", rule.day.ordinal, weekdays[rule.day.weekday]) : i18n("Day %1", rule.day.day)
            return i18n("Every %1 months on %2", rule.interval, dayLabel)
        }
        }
        return ""
    }

    actions: [newSchedule, page.app.refreshAction]
    Kirigami.Action {
        id: newSchedule
        text: i18n("New schedule")
        icon.name: "list-add"
        displayHint: Kirigami.DisplayHint.KeepVisible
        enabled: page.app.canWrite && page.homes.length > 0
        onTriggered: page.setUp("create", null, true)
    }

    GridLayout {
        columns: page.splitView ? 2 : 1
        columnSpacing: Kirigami.Units.largeSpacing
        rowSpacing: Kirigami.Units.largeSpacing

        Kirigami.AbstractCard {
            visible: page.splitView || page.pickingAccount
            Layout.fillWidth: page.pickingAccount
            Layout.preferredWidth: Kirigami.Units.gridUnit * 14
            Layout.maximumWidth: page.pickingAccount ? Infinity : Kirigami.Units.gridUnit * 14
            Layout.alignment: Qt.AlignTop
            contentItem: ColumnLayout {
                spacing: 0
                Kirigami.ListSectionHeader { text: i18n("Accounts"); Layout.fillWidth: true }
                Repeater {
                    model: page.homes
                    delegate: Controls.ItemDelegate {
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.minimumHeight: page.pickingAccount ? 48 : implicitHeight
                        text: modelData.display_name
                        highlighted: page.homeFilter === modelData.account
                        onClicked: {
                            if (page.pickingAccount) page.app.showAccountPage("Recurring", modelData.account)
                            else page.selectedHome = modelData.account
                        }
                    }
                }
            }
        }
        ColumnLayout {
            visible: !page.pickingAccount
            Layout.fillWidth: true
            Layout.alignment: Qt.AlignTop
            spacing: Kirigami.Units.largeSpacing
            Kirigami.Heading {
                visible: page.splitView
                Layout.fillWidth: true
                level: 2
                text: page.homes.find(account => account.account === page.homeFilter)?.display_name ?? ""
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
            }
            Controls.Button {
                visible: page.app.narrow
                action: newSchedule
            }
            Controls.Label { Layout.fillWidth: true; wrapMode: Text.Wrap; text: page.fetch.problem; visible: text !== "" }
            Kirigami.SearchField {
                id: search
                Layout.fillWidth: true
                visible: page.schedules.length > 0
                Accessible.name: i18n("Search")
            }
            Repeater {
                model: page.shownSchedules
                delegate: Kirigami.AbstractCard {
                    id: row
                    required property var modelData
                    Layout.fillWidth: true
                    contentItem: GridLayout {
                        columns: page.app.narrow ? 1 : 2
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: Kirigami.Units.smallSpacing
                            Kirigami.Heading { level: 3; Layout.fillWidth: true; wrapMode: Text.Wrap; text: row.modelData.definition.name }
                            Controls.Label { Layout.fillWidth: true; wrapMode: Text.Wrap; text: page.summary(row.modelData.definition.rule) }
                            Controls.Label {
                                Layout.fillWidth: true; wrapMode: Text.Wrap
                                text: row.modelData.next_creation ? i18n("Next creation %1", row.modelData.next_creation)
                                    : row.modelData.status === "ended" ? i18n("Ended") : i18n("Creation paused")
                            }
                        }
                        RowLayout {
                            Controls.Switch {
                                text: i18n("Active")
                                checked: row.modelData.active
                                enabled: page.app.canWrite && row.modelData.status !== "ended"
                                onToggled: {
                                    const active = checked
                                    checked = Qt.binding(() => row.modelData.active)
                                    page.setUp("set_active", row.modelData, active)
                                }
                            }
                            Controls.ToolButton {
                                text: i18n("Edit")
                                icon.name: "document-edit"
                                enabled: page.app.canWrite
                                onClicked: page.setUp("update", row.modelData, row.modelData.active)
                            }
                        }
                    }
                }
            }
        }
    }

    component Field: Controls.TextField {
        required property string label
        placeholderText: label
        Accessible.name: label
        Layout.fillWidth: true
        onTextEdited: editor.preview = null
    }

    Controls.Dialog {
        id: editor
        parent: Controls.Overlay.overlay
        modal: true
        x: parent ? Math.round((parent.width - width) / 2) : 0
        y: parent ? Math.round((parent.height - height) / 2) : 0
        width: parent ? Math.min(parent.width - Kirigami.Units.largeSpacing * 2, Kirigami.Units.gridUnit * 28) : 0
        height: parent ? Math.min(parent.height - Kirigami.Units.largeSpacing * 2, Kirigami.Units.gridUnit * (toggle ? 13 : 29)) : 0
        property string action: ""
        property var entry
        property bool active: false
        property var selectedWeekdays: []
        property var preview: null
        property int ticket: -1
        property string asked: ""
        property string error: ""
        readonly property bool toggle: action === "set_active"
        readonly property string ruleType: page.periods[period.currentIndex] || ""
        title: toggle ? (active ? i18n("Resume schedule") : i18n("Pause schedule"))
            : action === "update" ? i18n("Edit schedule") : i18n("New schedule")

        function draft(): var {
            const operation = {action: action, id: entry?.id}
            if (toggle) {
                operation.active = active
            } else {
                const rule = {type: ruleType, interval: Number(intervalField.text)}
                switch (ruleType) {
                case "weekly": rule.weekdays = selectedWeekdays; break
                case "yearly": rule.month = Number(month.text); rule.day = Number(day.text); break
                case "specific_dates": rule.dates = dates.text.trim().split(/[\s,]+/).filter(Boolean); break
                case "monthly": {
                    const type = page.monthlyDays[monthlyDay.currentIndex]
                    rule.day = {type: type}
                    if (type === "numbered") rule.day.day = Number(day.text)
                    if (type === "ordinal") {
                        rule.day.ordinal = Number(ordinal.text)
                        rule.day.weekday = weekday.currentIndex
                    }
                    break
                }
                }
                const end = endType.currentIndex === 1 ? {type: "date", due: endDue.text}
                    : endType.currentIndex === 2 ? {type: "count", occurrences: Number(occurrences.text)} : null
                operation.definition = {name: scheduleName.text, reserve_name: reserveName.text,
                    home: home.currentValue, category: category.currentValue || null, target: target.text || null,
                    first_due: firstDue.text, rule: rule, end: end}
                if (action === "create") operation.active = enabledSchedule.checked
            }
            return {kind: "schedule", operation: operation}
        }

        Connections {
            target: page.ledger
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
                Controls.Label { visible: editor.toggle; text: editor.entry?.definition.name || "" }
                ColumnLayout {
                    visible: !editor.toggle
                    Layout.fillWidth: true
                    Controls.Label { text: i18n("Name") }
                    Field { id: scheduleName; label: i18n("Name") }
                    Controls.Label { text: i18n("Reserve name") }
                    Field { id: reserveName; label: i18n("Reserve name") }
                    Controls.Label { text: i18n("Account") }
                    Controls.ComboBox {
                        id: home
                        Layout.fillWidth: true
                        Accessible.name: i18n("Account")
                        model: page.homes; textRole: "display_name"; valueRole: "account"
                        onActivated: editor.preview = null
                    }
                    Controls.Label { text: i18n("Category") }
                    Controls.ComboBox {
                        id: category
                        Layout.fillWidth: true
                        Accessible.name: i18n("Category")
                        model: page.categories; textRole: "display_name"; valueRole: "account"
                        onActivated: editor.preview = null
                    }
                    Controls.Label { text: i18n("Target amount (optional)") }
                    Field { id: target; label: i18n("Target amount (optional)") }
                    Controls.Label { text: i18n("First due date") }
                    Field { id: firstDue; label: i18n("First due date"); placeholderText: "YYYY-MM-DD" }
                    Controls.Label { text: i18n("Repeat rule") }
                    Controls.ComboBox {
                        id: period
                        Layout.fillWidth: true
                        Accessible.name: i18n("Repeat rule")
                        model: [i18n("Daily"), i18n("Weekly"), i18n("Monthly"), i18n("Yearly"), i18n("Specific dates")]
                        onActivated: editor.preview = null
                    }
                    Controls.Label { visible: editor.ruleType !== "specific_dates"; text: i18n("Interval") }
                    Field { id: intervalField; visible: editor.ruleType !== "specific_dates"; label: i18n("Interval"); inputMethodHints: Qt.ImhDigitsOnly }
                    Controls.Label { visible: editor.ruleType === "weekly"; text: i18n("Weekdays") }
                    Flow {
                        visible: editor.ruleType === "weekly"
                        Layout.fillWidth: true
                        Repeater {
                            model: page.weekdays
                            delegate: Controls.CheckBox {
                                id: choice
                                required property int index
                                required property string modelData
                                text: modelData
                                checked: editor.selectedWeekdays.includes(index)
                                onToggled: {
                                    editor.selectedWeekdays = checked ? editor.selectedWeekdays.concat(index)
                                        : editor.selectedWeekdays.filter(item => item !== choice.index)
                                    editor.preview = null
                                }
                            }
                        }
                    }
                    Controls.Label { visible: editor.ruleType === "monthly"; text: i18n("Day") }
                    Controls.ComboBox {
                        id: monthlyDay
                        visible: editor.ruleType === "monthly"
                        Layout.fillWidth: true
                        Accessible.name: i18n("Day")
                        model: [i18n("Numbered day"), i18n("Last day"), i18n("Ordinal weekday")]
                        onActivated: editor.preview = null
                    }
                    Controls.Label { visible: ordinal.visible; text: i18n("Week") }
                    Field { id: ordinal; visible: monthlyDay.visible && monthlyDay.currentIndex === 2; label: i18n("Week"); inputMethodHints: Qt.ImhDigitsOnly }
                    Controls.Label { visible: ordinal.visible; text: i18n("Weekday") }
                    Controls.ComboBox {
                        id: weekday
                        visible: ordinal.visible
                        Layout.fillWidth: true
                        Accessible.name: i18n("Weekday")
                        model: page.weekdays
                        onActivated: editor.preview = null
                    }
                    Controls.Label { visible: month.visible; text: i18n("Month") }
                    Field { id: month; visible: editor.ruleType === "yearly"; label: i18n("Month"); inputMethodHints: Qt.ImhDigitsOnly }
                    Controls.Label { visible: day.visible; text: i18n("Day") }
                    Field { id: day; visible: month.visible || (monthlyDay.visible && monthlyDay.currentIndex === 0); label: i18n("Day"); inputMethodHints: Qt.ImhDigitsOnly }
                    Controls.Label { visible: dates.visible; text: i18n("Specific dates (YYYY-MM-DD)") }
                    Controls.TextArea {
                        id: dates
                        visible: editor.ruleType === "specific_dates"
                        Layout.fillWidth: true
                        Accessible.name: i18n("Specific dates (YYYY-MM-DD)")
                        onTextChanged: editor.preview = null
                    }
                    Controls.Label { text: i18n("End condition") }
                    Controls.ComboBox {
                        id: endType
                        Layout.fillWidth: true
                        Accessible.name: i18n("End condition")
                        model: [i18n("None"), i18n("End date"), i18n("Occurrences")]
                        onActivated: editor.preview = null
                    }
                    Controls.Label { visible: endDue.visible; text: i18n("End date") }
                    Field { id: endDue; visible: endType.currentIndex === 1; label: i18n("End date"); placeholderText: "YYYY-MM-DD" }
                    Controls.Label { visible: occurrences.visible; text: i18n("Occurrences") }
                    Field { id: occurrences; visible: endType.currentIndex === 2; label: i18n("Occurrences"); inputMethodHints: Qt.ImhDigitsOnly }
                    Controls.CheckBox { id: enabledSchedule; visible: editor.action === "create"; text: i18n("Active"); onToggled: editor.preview = null }
                }
            }
        }

        footer: ColumnLayout {
            Controls.Label {
                Layout.fillWidth: true; wrapMode: Text.Wrap; visible: !!editor.preview
                text: editor.preview?.details?.due_dates?.length
                    ? i18n("Upcoming due dates %1", editor.preview.details.due_dates.join(", ")) : i18n("Ended")
            }
            Controls.Label { Layout.fillWidth: true; wrapMode: Text.Wrap; text: editor.error; visible: text !== "" }
            Controls.DialogButtonBox {
                Layout.fillWidth: true
                Controls.Button { text: i18n("Cancel"); onClicked: editor.close() }
                Controls.Button {
                    text: editor.preview ? i18n("Save") : i18n("Review")
                    enabled: editor.ticket < 0 && !page.ledger.saving
                    onClicked: {
                        if (editor.preview) {
                            page.app.save(editor.draft(), editor.preview.head, error => {
                                editor.error = error.message || ""
                                editor.preview = null
                            })
                        } else {
                            editor.error = ""
                            editor.asked = JSON.stringify(editor.draft())
                            editor.ticket = page.ledger.startPreview(editor.asked)
                        }
                    }
                }
            }
        }
    }
}
