// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import QtQuick.Dialogs
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "statementImport"
    title: saved ? i18n("Import complete") : syncMode ? i18n("Sync bank transactions") : result ? i18n("Review") : i18n("Import statement…")
    required property var app
    required property string account
    required property string accountName
    readonly property var ledger: app.ledger
    property Fetch targets: Fetch { ledger: page.ledger; view: page.syncMode ? "picker" : "" }
    function targetName(account) {
        return (targets.value?.accounts || []).find(item => item.account === account)?.name || account
    }

    property bool syncMode: false
    property bool pendingMode: false
    Component.onCompleted: {
        if (pendingMode) start()
        aiPhase = "settings"
        aiTicket = ledger.startRequest(JSON.stringify({method: "GET", path: "/ai/settings"}))
    }
    // The AI assistant's category for each new row: by account, then import id.
    property bool aiAvailable: false
    property var suggestions: ({})
    property int aiTicket: 0
    property string aiPhase: ""
    property string suggestFor: ""
    function groupAccount(group: var): string {
        return group.account || account
    }
    function suggest(group: var) {
        problem = ""
        stage = "suggest"
        aiPhase = "suggest"
        suggestFor = groupAccount(group)
        const rows = (group.rows || []).filter(row => row.outcome === "new")
            .map(row => ({import_id: row.import_id, date: row.date, amount: row.amount, description: row.description}))
        aiTicket = ledger.startRequest(JSON.stringify({method: "POST", path: "/accounts/" + encodeURIComponent(suggestFor) + "/import/suggestions", body: {rows}}))
    }
    property var starts: ({})
    property bool rangeChanged: false
    property var file: null
    property var statements: null
    property var inspection: null
    property var units: []
    property string unitOverride: ""
    property var approvals: ({})
    readonly property var proposed: {
        const unitsToAdd = []
        const groups = syncMode ? result?.accounts || [] : result ? [result] : []
        for (const group of groups) {
            for (const warning of group.warnings || []) {
                if (warning.code === "new_commodity")
                    unitsToAdd.push({account: group.account, symbol: warning.commodity})
            }
        }
        return unitsToAdd
    }
    readonly property bool approved: proposed.every(entry => approvals[entry.account] === entry.symbol)
    property var mapping: ({})
    property var result: null
    property var saved: null
    property var decisions: ({})
    property string head: ""
    property string problem: ""
    property string stage: ""
    property int ticket: 0
    property bool splitAmounts: false
    property bool needsReview: false
    readonly property bool busy: stage !== ""
    readonly property bool ready: syncMode || file !== null && (!inspection || ((mapping.commodity || mapping.commodity_column != null) && mapping.date != null && mapping.description?.length > 0 &&
        (splitAmounts ? mapping.debit != null && mapping.credit != null : mapping.amount != null)))
    readonly property bool canSave: result !== null && !result.warnings?.some(w => w.code === "missing_commodity") && !needsReview && result.counts.new + result.counts.matched > 0
    readonly property bool nothingToSave: syncMode && result !== null && !needsReview && !canSave

    function send(method, path, body, phase) {
        stage = phase
        ticket = ledger.startRequest(JSON.stringify({ method, path, head, body }))
    }
    function importRequest(commit, cursor, group) {
        problem = ""
        if (syncMode) {
            const choices = {}
            for (const account of Object.keys(decisions)) choices[account] = Object.values(decisions[account])
            const cursors = {}
            if (group && cursor) cursors[group] = cursor
            send("POST", "/simplefin/sync", {dry_run:!commit, approved_commodities: approvals, pending:pendingMode, limit:100, snapshot:rangeChanged ? null : result?.snapshot, starts, decisions:choices, cursors}, commit ? "commit" : "preview")
            return
        }
        const body = Object.assign({}, file, { dry_run: !commit, limit: 100, cursor: cursor || null, decisions: Object.values(decisions) })
        if (inspection) body.mapping = mapping
        if (unitOverride) body.commodity = unitOverride
        if (commit && approvals[account]) body.approve_commodity = approvals[account]
        if (statements) body.statement = statements[statementColumn.currentIndex].statement
        send("POST", "/accounts/" + encodeURIComponent(account) + "/import", body, commit ? "commit" : "preview")
    }
    function start() {
        if (head === "") send("GET", "/version", null, "head")
        else importRequest(false)
    }
    function setColumn(key, value) {
        const next = Object.assign({}, mapping)
        if (key === "commodity_column" && value >= 0) delete next.commodity
        if (value < 0) delete next[key]
        else next[key] = value
        mapping = next
    }
    function reviewChoice(group: var, row: var, value: string) {
        const next = Object.assign({}, decisions)
        // A category path has colons of its own.
        const components = value.split(":")
        const detail = components.slice(1).join(":")
        const decision = {import_id: row.import_id, action: components[0]}
        if (decision.action === "add" && detail) decision.category = detail
        else if (detail) decision.transaction = Number(detail)
        if (syncMode) {
            const rows = Object.assign({}, next[group])
            rows[row.import_id] = decision
            next[group] = rows
        } else next[row.import_id] = decision
        decisions = next
        needsReview = true
    }
    function categorize() {
        app.go("Accounts", { open: "expenses:uncategorized" })
    }

    Connections {
        target: page.ledger
        function onRequestFinished(ticket: int, reply: string) {
            if (ticket === page.aiTicket) {
                page.aiTicket = 0
                const answer = JSON.parse(reply)
                const asked = page.aiPhase
                page.aiPhase = ""
                if (asked === "settings") {
                    page.aiAvailable = answer.status === 200 && answer.body.available === true
                    return
                }
                page.stage = ""
                if (answer.status >= 400) {
                    page.problem = answer.body.message || ""
                    return
                }
                const target = page.suggestFor
                const found = Object.assign({}, page.suggestions[target])
                const rows = Object.assign({}, page.syncMode ? page.decisions[target] : page.decisions)
                for (const item of answer.body.suggestions) {
                    found[item.import_id] = item
                    if (!rows[item.import_id]) rows[item.import_id] = {import_id: item.import_id, action: "add", category: item.category}
                }
                const next = Object.assign({}, page.suggestions)
                next[target] = found
                page.suggestions = next
                if (page.syncMode) {
                    const choices = Object.assign({}, page.decisions)
                    choices[target] = rows
                    page.decisions = choices
                } else page.decisions = rows
                page.needsReview = answer.body.suggestions.length > 0 || page.needsReview
                return
            }
            if (ticket !== page.ticket) return
            const phase = page.stage
            page.stage = ""
            const response = JSON.parse(reply)
            const body = response.body
            if (body?.commodities) page.units = body.commodities
            if (response.status >= 400) {
                page.problem = body.code === "simplefin_payment"
                    ? i18n("Your SimpleFIN account is not paid. Kabacus can get bank transactions only from a paid SimpleFIN account.")
                    : body.message || body.error || ""
                if (response.status === 409 || body.code === "snapshot_expired") {
                    page.head = ""
                    page.needsReview = true
                    page.rangeChanged = true
                    if (page.syncMode) page.decisions = ({})
                }
                return
            }
            if (phase === "head") {
                page.head = body.head
                if (page.syncMode) page.importRequest(false)
                else page.send("GET", "/commodity", null, "units")
            } else if (phase === "units") {
                page.units = body.commodities.map(unit => unit.symbol)
                page.importRequest(false)
            } else if (phase === "commit") {
                page.saved = body
                page.result = null
                page.ledger.refresh()
            } else if (body.csv) {
                page.inspection = body.csv
                const savedMapping = JSON.parse(page.ledger.statementMapping(page.account))
                const compatible = savedMapping && JSON.stringify(savedMapping.columns) === JSON.stringify(body.csv.columns)
                page.mapping = compatible ? Object.assign({}, savedMapping.mapping, {commodity:null, commodity_column:body.csv.mapping?.commodity_column ?? null}) : body.csv.mapping || {description: [], header: body.csv.header, delimiter: body.csv.delimiter}
                page.splitAmounts = page.mapping.amount == null && page.mapping.debit != null
            } else if (body.statements) {
                page.statements = body.statements
            } else {
                page.result = body
                page.needsReview = false
                page.rangeChanged = false
                page.head = body.head
                if (page.inspection) page.ledger.rememberStatementMapping(page.account, JSON.stringify({columns: page.inspection.columns, mapping: page.mapping}))
            }
        }
    }

    FileDialog {
        id: chooser
        title: i18n("Import statement…")
        nameFilters: [i18n("Statements (%1)", "*.ofx *.qfx *.csv"), i18n("All files (%1)", "*")]
        onAccepted: {
            const read = JSON.parse(page.ledger.readStatement(page.app.localPath(selectedFile)))
            if (read.error) { page.problem = read.error; return }
            page.unitOverride = ""; page.approvals = ({})
            page.file = read.ok
            page.problem = ""
            page.statements = null
            page.inspection = null
            page.result = null
            page.head = ""
            page.decisions = ({})
            page.start()
        }
    }

    footer: Controls.ToolBar {
        RowLayout {
            width: parent.width
            Controls.Button {
                text: page.saved ? i18n("Close") : page.result && !page.pendingMode ? i18n("Back to edit") : i18n("Cancel")
                enabled: !page.busy
                onClicked: {
                    if (page.result && !page.pendingMode) page.result = null
                    else page.app.closePage(page)
                }
            }
            Item { Layout.fillWidth: true }
            Controls.Button {
                text: page.saved ? i18n("Categorize") : page.canSave ? i18n("Import") : page.nothingToSave ? i18n("Close") : i18n("Review")
                highlighted: true
                enabled: !page.busy && (page.saved !== null || page.nothingToSave || (page.app.canWrite && page.ready && (!page.canSave || page.approved) && (page.result === null || page.needsReview || page.canSave)))
                Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                onClicked: {
                    if (page.saved) page.categorize()
                    else if (page.nothingToSave) page.app.closePage(page)
                    else if (page.canSave) page.importRequest(true)
                    else page.start()
                }
            }
        }
    }

    ColumnLayout {
        spacing: Kirigami.Units.largeSpacing
        Controls.Label { text: page.accountName; font.bold: true; Layout.fillWidth: true; wrapMode: Text.Wrap }
        Controls.Label { Layout.fillWidth: true; visible: page.problem !== ""; text: page.problem; textFormat: Text.PlainText; wrapMode: Text.Wrap; color: Kirigami.Theme.negativeTextColor }
        Controls.Label { visible: page.busy; text: i18n("Checking with the server…"); Accessible.name: text }
        Controls.Label {
            visible: page.saved !== null
            text: page.saved ? i18nc("%1 is the number of new transactions, %2 is the number matched", "Imported %1 new and matched %2 transactions.", page.saved.counts.new, page.saved.counts.matched) : ""
            Layout.fillWidth: true; wrapMode: Text.Wrap
        }
        Controls.Button {
            text: i18n("Statement file")
            visible: !page.syncMode && page.saved === null && page.result === null
            enabled: !page.busy && page.app.canWrite
            onClicked: chooser.open()
        }
        Controls.Label { text: page.file?.filename || ""; textFormat: Text.PlainText; visible: !page.syncMode && page.saved === null && page.result === null; Layout.fillWidth: true; wrapMode: Text.WrapAnywhere }
        Controls.ComboBox {
            id: unitPicker
            objectName: "statementCommodity"
            visible: !page.syncMode && page.units.length > 0 && page.saved === null && page.file !== null
            Layout.fillWidth: true
            Accessible.name: i18n("Currency")
            model: [i18n("Automatic")].concat(page.units)
            currentIndex: Math.max(0, page.units.indexOf(page.inspection ? page.mapping.commodity : page.unitOverride) + 1)
            onActivated: index => {
                page.approvals = ({})
                if (page.inspection) page.mapping = Object.assign({}, page.mapping, {commodity: page.units[index - 1] || null, commodity_column: null})
                else page.unitOverride = page.units[index - 1] || ""
                page.result = null
                page.decisions = ({})
            }
        }
        Repeater {
            model: page.saved ? [] : page.proposed
            delegate: Controls.CheckBox {
                required property var modelData
                text: i18n("Add") + " " + modelData.symbol
                checked: page.approvals[modelData.account] === modelData.symbol
                onToggled: page.approvals = Object.assign({}, page.approvals, {[modelData.account]:checked ? modelData.symbol : ""})
            }
        }
        Controls.ComboBox {
            id: statementColumn
            visible: page.statements !== null && page.result === null && page.saved === null
            model: (page.statements || []).map(item => (item.account_hint || item.statement + 1) + " · " + item.rows)
            Accessible.name: i18n("Statement")
            Layout.fillWidth: true
        }
        ColumnLayout {
            visible: page.inspection !== null && page.result === null && page.saved === null
            Layout.fillWidth: true
            Kirigami.Heading { level: 2; text: i18n("Match CSV columns") }
            Controls.Label { text: page.inspection?.sample[0]?.join(" · ") || ""; textFormat: Text.PlainText; Layout.fillWidth: true; wrapMode: Text.Wrap }
            Controls.CheckBox {
                text: i18n("Separate debit and credit columns")
                checked: page.splitAmounts
                onToggled: {
                    page.splitAmounts = checked
                    page.setColumn("amount", -1); page.setColumn("debit", -1); page.setColumn("credit", -1)
                }
            }
            Repeater {
                model: [
                    {key: "commodity_column", label: i18n("Currency column")},
                    {key: "date", label: i18n("Date")},
                    {key: "amount", label: i18n("Amount")},
                    {key: "debit", label: i18n("Debit")},
                    {key: "credit", label: i18n("Credit")},
                    {key: "id", label: i18n("Transaction ID")},
                    {key: "balance", label: i18n("Balance")}
                ]
                delegate: ColumnLayout {
                    id: mappingField
                    required property var modelData
                    visible: modelData.key === "amount" ? !page.splitAmounts : ["debit", "credit"].includes(modelData.key) ? page.splitAmounts : true
                    Layout.fillWidth: true
                    Controls.Label { text: mappingField.modelData.label }
                    Controls.ComboBox {
                        Accessible.name: mappingField.modelData.label
                        model: [i18n("None")].concat(page.inspection?.columns || [])
                        currentIndex: (page.mapping[mappingField.modelData.key] ?? -1) + 1
                        onActivated: index => page.setColumn(mappingField.modelData.key, index - 1)
                        Layout.fillWidth: true
                    }
                }
            }
            Controls.Label { text: i18n("Date format") }
            Controls.ComboBox {
                readonly property var formats: [null, "%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%d.%m.%Y"]
                model: [i18n("Automatic"), "2026-10-25", "10/25/2026", "25/10/2026", "25.10.2026"]
                currentIndex: Math.max(0, formats.indexOf(page.mapping.date_format))
                Accessible.name: i18n("Date format")
                Layout.fillWidth: true
                onActivated: index => page.mapping = Object.assign({}, page.mapping, {date_format: formats[index]})
            }
            Controls.Label { text: i18n("Description") }
            Repeater {
                model: page.inspection?.columns || []
                delegate: Controls.CheckBox {
                    required property int index
                    required property string modelData
                    text: modelData
                    checked: page.mapping.description?.includes(index) || false
                    onToggled: {
                        const before = page.mapping.description || []
                        page.mapping = Object.assign({}, page.mapping, {description: checked ? before.concat(index) : before.filter(i => i !== index)})
                    }
                }
            }
            Controls.CheckBox {
                visible: !page.splitAmounts
                text: i18n("Reverse amount signs")
                checked: page.mapping.invert === true
                onToggled: page.mapping = Object.assign({}, page.mapping, {invert: checked})
            }
        }
        Repeater {
            model: page.syncMode ? page.result?.warnings || [] : []
            delegate: Controls.Label { required property var modelData; text: modelData.message; textFormat: Text.PlainText; Layout.fillWidth: true; wrapMode: Text.Wrap }
        }
        Repeater {
            model: page.syncMode ? page.result?.accounts || [] : page.result ? [page.result] : []
            delegate: ColumnLayout {
                id: group
                required property var modelData
                Layout.fillWidth: true
                Kirigami.Heading { level: 2; visible: page.syncMode; text: page.targetName(group.modelData.account || ""); textFormat: Text.PlainText; Layout.fillWidth: true; wrapMode: Text.Wrap }
                Controls.Label {
                    visible: page.syncMode && !group.modelData.counts
                    text: group.modelData.other_connection ? i18n("Linked through another member’s connection") : i18n("This account is unavailable")
                    Layout.fillWidth: true; wrapMode: Text.Wrap
                }
                Controls.Label { text: i18n("Start date"); visible: page.syncMode && !page.pendingMode && !!group.modelData.counts }
                Controls.TextField {
                    visible: page.syncMode && !page.pendingMode && !!group.modelData.counts
                    Accessible.name: i18n("Start date")
                    placeholderText: "YYYY-MM-DD"
                    validator: RegularExpressionValidator { regularExpression: /[0-9]{4}-[0-9]{2}-[0-9]{2}/ }
                    text: page.starts[group.modelData.account] || group.modelData.since || ""
                    enabled: !page.busy
                    onTextEdited: {
                        if (!acceptableInput && text !== "") return
                        const next = Object.assign({}, page.starts)
                        if (text === "") delete next[group.modelData.account]
                        else next[group.modelData.account] = text
                        page.starts = next
                        const choices = Object.assign({}, page.decisions)
                        delete choices[group.modelData.account]
                        page.decisions = choices
                        page.needsReview = true
                        page.rangeChanged = true
                    }
                }
                ColumnLayout {
                    id: review
                    function amount(value) {
                        const currency = group.modelData.source?.commodity || group.modelData.source?.currency
                        return currency ? value + " " + currency : value
                    }
                    visible: !!group.modelData.counts
                    Layout.fillWidth: true
                    Kirigami.Heading { level: page.syncMode ? 3 : 2; text: i18n("Review before saving") }
                    GridLayout {
                        columns: 2
                        Layout.fillWidth: true
                        Repeater {
                            model: group.modelData.counts ? [
                                {label: i18n("New transactions"), value: group.modelData.counts.new},
                                {label: i18n("Matched"), value: group.modelData.counts.matched},
                                {label: i18n("Already imported"), value: group.modelData.counts.duplicate},
                                {label: i18n("Skipped"), value: group.modelData.counts.skipped}
                            ] : []
                            delegate: RowLayout {
                                id: countRow
                                required property var modelData
                                Layout.fillWidth: true
                                Controls.Label { text: countRow.modelData.label; Layout.fillWidth: true; wrapMode: Text.Wrap }
                                Controls.Label { text: countRow.modelData.value; font.bold: true }
                            }
                        }
                    }
                    Repeater {
                        model: group.modelData?.warnings || []
                        delegate: Kirigami.InlineMessage { required property var modelData; text: modelData.message; visible: true; Layout.fillWidth: true; type: Kirigami.MessageType.Warning }
                    }
                    Kirigami.Heading { level: 3; text: i18n("Balance check"); visible: group.modelData?.balance_check !== undefined }
                    Repeater {
                        model: group.modelData?.balance_check ? [
                            {label: i18n("Statement balance"), value: group.modelData.balance_check.reported},
                            {label: i18n("Books balance"), value: group.modelData.balance_check.books},
                            {label: i18n("Difference"), value: group.modelData.balance_check.difference}
                        ] : []
                        delegate: RowLayout {
                            id: balanceRow
                            required property var modelData
                            Layout.fillWidth: true
                            Controls.Label { text: balanceRow.modelData.label; Layout.fillWidth: true; wrapMode: Text.Wrap }
                            Controls.Label { text: review.amount(balanceRow.modelData.value); textFormat: Text.PlainText }
                        }
                    }
                    Controls.Button {
                        objectName: "suggestCategories"
                        text: i18n("Suggest categories")
                        visible: page.aiAvailable && (group.modelData.counts?.new || 0) > 0
                        enabled: !page.busy
                        Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                        onClicked: page.suggest(group.modelData)
                    }
                    Repeater {
                        model: group.modelData?.rows || []
                        delegate: ColumnLayout {
                            id: row
                            required property var modelData
                            Layout.fillWidth: true
                            RowLayout {
                                Layout.fillWidth: true
                                Controls.Label { text: row.modelData.description; textFormat: Text.PlainText; Layout.fillWidth: true; wrapMode: Text.WrapAnywhere }
                                Controls.Label { text: row.modelData.commodity ? row.modelData.amount + " " + row.modelData.commodity : review.amount(row.modelData.amount); textFormat: Text.PlainText }
                            }
                            Controls.Label { text: row.modelData.date; font: Kirigami.Theme.smallFont }
                            Controls.ComboBox {
                                Layout.fillWidth: true
                                Accessible.name: i18n("Action")
                                textRole: "label"
                                readonly property var suggestion: page.suggestions[page.groupAccount(group.modelData)]?.[row.modelData.import_id]
                                readonly property var choices: (row.modelData.candidates || []).map(id => ({key: "match:" + id, label: i18nc("%1 is a transaction number", "Match transaction %1", id)}))
                                    .concat(suggestion ? [{key: "add:" + suggestion.category, label: i18nc("%1 is a category", "Import as %1", suggestion.name)}] : [])
                                    .concat([{key: "add", label: i18n("Import as new")}, {key: "skip", label: i18n("Skip")}])
                                model: choices
                                currentIndex: {
                                    const decision = page.syncMode ? page.decisions[group.modelData.account]?.[row.modelData.import_id] : page.decisions[row.modelData.import_id]
                                    const key = decision ? (decision.action === "match" ? "match:" + decision.transaction
                                            : decision.category ? "add:" + decision.category : decision.action)
                                        : row.modelData.outcome === "matched" ? "match:" + row.modelData.transaction : row.modelData.outcome === "skipped" ? "skip" : "add"
                                    return choices.findIndex(choice => choice.key === key)
                                }
                                onActivated: index => page.reviewChoice(group.modelData.account, row.modelData, choices[index].key)
                            }
                        }
                    }
                    Controls.Button {
                        text: i18n("Load more")
                        visible: !!group.modelData?.next_cursor && !page.needsReview
                        enabled: !page.busy
                        onClicked: page.importRequest(false, group.modelData.next_cursor, group.modelData.account)
                    }
                }
            }
        }
    }
}
