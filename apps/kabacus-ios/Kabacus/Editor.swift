// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI

struct Choice: View {
    let title: String
    let options: [(String, String)]
    @Binding var selection: String

    var body: some View {
        Picker(title, selection: $selection) {
            if !options.contains(where: { $0.0 == selection }) {
                Text(selection.isEmpty ? "Choose" : selection).tag(selection)
            }
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                Text(option.1).tag(option.0)
            }
        }
    }
}

func accountOptions(_ rows: [Object], kinds: [String] = []) -> [(String, String)] {
    rows.filter { kinds.isEmpty || kinds.contains($0.text("kind")) }.map {
        ($0.text("account"), $0.text("name").isEmpty ? $0.text("account") : $0.text("name"))
    }
}

func stringBinding(_ object: Binding<Object>, _ key: String) -> Binding<String> {
    Binding(get: { object.wrappedValue.text(key) }, set: { object.wrappedValue[key] = $0 })
}

func objectBinding(_ object: Binding<Object>, _ key: String) -> Binding<Object> {
    Binding(get: { object.wrappedValue.object(key) }, set: { object.wrappedValue[key] = $0 })
}

struct Editor: View {
    @Environment(Books.self) private var books
    @Environment(\.dismiss) private var dismiss
    let route: EditorRoute
    @State private var draft: Object
    @State private var accounts: [Object] = []
    @State private var preview: Object?
    @State private var reconciliation: Object?
    @State private var problem = ""
    @State private var newFund = false

    init(route: EditorRoute) {
        self.route = route
        var initial = route.draft
        for key in ["date", "payee", "memo", "from", "to", "amount", "card", "category", "paid_with", "account",
                    "person", "total", "their_share", "balance", "description"] where initial[key] == nil {
            initial[key] = key == "date" ? today : ""
        }
        if initial["source"] == nil { initial["source"] = "free" }
        if initial["paid"] == nil { initial["paid"] = false }
        if initial["mode"] == nil && initial.text("kind") == "set_aside" { initial["mode"] = "aside" }
        if initial.text("kind") == "reserve", var operation = initial["operation"] as? Object,
           operation.text("action") == "create" {
            operation["keep"] = true
            initial["operation"] = operation
        }
        _draft = State(initialValue: initial)
    }

    private var kind: String { draft.text("kind") }
    private var keeping: Bool { draft.object("operation").text("action") == "keep_satchels" }

    private func saveLabel(_ preview: Object) -> String {
        let items = preview.object("details").object("duplicate").rows("items")
        return items.isEmpty ? "Save" : items.count == 2 ? "Keep both" : "Keep all"
    }

    var body: some View {
        NavigationStack {
            Form {
                if !problem.isEmpty { Text(problem).foregroundStyle(.red) }
                if books.busy { ProgressView() }
                if let preview { review(preview) }
                else {
                    if !keeping { fields }
                    Button("Review") { check() }.disabled(books.busy)
                    if ["edit", "edit_postings", "card_purchase"].contains(kind), !draft.text("id").isEmpty {
                        Button("Void transaction", role: .destructive) {
                            draft["kind"] = "void"
                            check()
                        }
                    }
                }
            }
            .disabled(books.busy)
            .navigationTitle(preview == nil ? route.title : "Review")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(preview == nil || keeping ? "Cancel" : "Back") {
                        if preview == nil || keeping { dismiss() }
                        else { preview = nil }
                    }.disabled(books.busy)
                }
                if let preview {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(saveLabel(preview)) { save(preview) }.disabled(books.busy || preview.flag("unchanged") || preview.text("head").isEmpty)
                    }
                }
            }
            .interactiveDismissDisabled(books.busy)
            .task {
                if keeping { check(); return }
                do {
                    let data = try await books.call("load", ["view": "picker"]) as? Object ?? [:]
                    accounts = data.rows("accounts")
                } catch { problem = error.localizedDescription }
            }
        }
    }

    private func field(_ key: String, _ title: String, _ keyboard: UIKeyboardType = .default) -> some View {
        Field(title, text: stringBinding($draft, key), keyboard: keyboard)
    }

    @ViewBuilder private func account(_ key: String, _ title: String, _ kinds: [String] = []) -> some View {
        if kinds.isEmpty {
            accountMenu(title, key: key, regular: accountOptions(accounts.filter { $0.text("kind") != "pre-allocation" }))
        } else {
            Choice(title: title, options: accountOptions(accounts, kinds: kinds), selection: stringBinding($draft, key))
        }
    }

    private var reserveSource: some View {
        accountMenu("Paid from", key: "source", regular: [("free", "In your pocket")])
    }

    private func accountMenu(_ title: String, key: String, regular: [(String, String)]) -> some View {
        let chosen = draft.text(key)
        let reserves = orderedReserves()
        let selected = (regular + accountOptions(reserves.ready + reserves.older)).first { $0.0 == chosen }?.1 ?? chosen
        return Menu {
            ForEach(Array(regular.enumerated()), id: \.offset) { _, option in
                Button(option.1) { draft[key] = option.0 }
            }
            if !reserves.ready.isEmpty {
                Section("Satchels") { reserveActions(reserves.ready, key: key) }
            }
            if !reserves.older.isEmpty {
                Menu("History") { reserveActions(reserves.older, key: key) }
            }
        } label: {
            LabeledContent(title, value: selected.isEmpty ? "Choose" : selected)
                .frame(minHeight: 44)
        }
    }

    private func reserveActions(_ reserves: [Object], key: String) -> some View {
        EachRow(reserves) { reserve in
            Button(joined(reserve.text("name"), reserve.text("balance"), reserve.text("due"))) {
                draft[key] = reserve.text("account")
            }
        }
    }

    private func orderedReserves() -> (ready: [Object], older: [Object]) {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd"
        let date = formatter.date(from: draft.text("date")) ?? .now
        let exact = { (value: String) in
            Decimal(string: value.replacingOccurrences(of: ",", with: ""), locale: Locale(identifier: "en_US_POSIX")) ?? 0
        }
        let amount = exact(draft.text("amount"))
        let reserves = accounts.filter { $0.text("kind") == "pre-allocation" }
        let older = reserves.filter {
            let due = $0.text("due")
            return exact($0.text("amount")) == 0 && (due.isEmpty || due < today)
        }
        let archived = Set(older.map { $0.text("account") })
        let ready = reserves.filter { !archived.contains($0.text("account")) }.sorted { left, right in
            let leftCovers = exact(left.text("amount")) >= amount
            let rightCovers = exact(right.text("amount")) >= amount
            if leftCovers != rightCovers { return leftCovers }
            let leftDistance = formatter.date(from: left.text("due")).map { abs($0.timeIntervalSince(date)) } ?? .infinity
            let rightDistance = formatter.date(from: right.text("due")).map { abs($0.timeIntervalSince(date)) } ?? .infinity
            if leftDistance != rightDistance { return leftDistance < rightDistance }
            return left.text("name").localizedStandardCompare(right.text("name")) == .orderedAscending
        }
        return (ready, older.sorted { $0.text("name").localizedStandardCompare($1.text("name")) == .orderedAscending })
    }

    @ViewBuilder private var fields: some View {
        if !["fix_reserves", "void", "schedule", "reserve", "account_type"].contains(kind) {
            BookDate(title: "Date", value: stringBinding($draft, "date"))
        }
        if ["simple", "edit", "edit_postings", "split", "card_purchase"].contains(kind) { field("payee", "Payee") }
        switch kind {
        case "simple", "edit":
            let mode = draft.text("mode")
            if mode == "received" { account("from", "Income", ["income"]) }
            else if ["spent", "transfer"].contains(mode) { account("from", "Paid from", ["money"]) }
            else { account("from", "Paid from") }
            if kind == "simple" && ["spent", ""].contains(mode) {
                Toggle("New expense category", isOn: Binding(get: { draft.flag("new_category") }, set: {
                    draft["new_category"] = $0
                    draft["to"] = ""
                }))
            }
            if draft.flag("new_category") { field("to", "Category name") }
            else if mode == "spent" { account("to", "Category", ["expense"]) }
            else if ["received", "transfer"].contains(mode) { account("to", "To", ["money"]) }
            else { account("to", "To") }
        case "edit_postings": postings
        case "card_purchase":
            account("card", "Card", ["revolving-debt"])
            account("category", "Category", ["expense"])
            reserveSource
        case "set_aside": moveFunds
        case "pay_card": account("card", "Card", ["revolving-debt"])
        case "split":
            account("paid_with", "Paid with", ["money", "revolving-debt"])
            account("category", "Category", ["expense"])
            field("person", "Person")
            field("total", "Total", .decimalPad)
            field("their_share", "Their share", .decimalPad)
        case "settle":
            account("account", "Account", ["money"])
            field("person", "Person")
            Toggle("I paid them", isOn: Binding(get: { draft.flag("paid") }, set: { draft["paid"] = $0 }))
        case "reconcile":
            account("account", "Account", ["money", "revolving-debt", "term-liability", "non-liquid"])
            field("balance", "Statement balance", .numbersAndPunctuation)
            if let reconciliation {
                LedgerRow("Books balance", amount: reconciliation.money("ledger"))
                LedgerRow("Difference", amount: reconciliation.money("difference"))
                EachRow((reconciliation["suggestions"] as? [[Object]] ?? []).flatMap { $0 }) { row in
                    LedgerRow(row.text("description"), detail: row.text("date"), amount: row.money("amount"))
                }
                EachRow((reconciliation["later"] as? [[Object]] ?? []).flatMap { $0 }) { row in
                    LedgerRow(row.text("description"), detail: row.text("date"), amount: row.money("amount"))
                }
            }
        case "fix_reserves": reserveSource
        case "schedule", "reserve":
            PlanFields(recurring: kind == "schedule", operation: objectBinding($draft, "operation"), accounts: accounts)
        case "account_type":
            Choice(title: "Account type", options: [("real", "Real account"), ("synthetic", "Synthetic account")],
                selection: Binding(get: { draft.flag("synthetic") ? "synthetic" : "real" },
                    set: { draft["synthetic"] = $0 == "synthetic" }))
        case "void": Text("Review the reversal before saving.")
        default: EmptyView()
        }
        if ["simple", "edit", "edit_postings", "split", "card_purchase", "settle"].contains(kind) { field("memo", "Memo") }
        if ["simple", "edit", "card_purchase", "set_aside", "pay_card", "settle"].contains(kind) { field("amount", "Amount", .decimalPad) }
    }

    private var postings: some View {
        let postings = draft.rows("postings")
        return Group {
            ForEach(postings.indices, id: \.self) { index in
                let posting = Binding<Object>(
                    get: { draft.rows("postings").indices.contains(index) ? draft.rows("postings")[index] : [:] },
                    set: {
                        var rows = draft.rows("postings")
                        guard rows.indices.contains(index) else { return }
                        rows[index] = $0
                        draft["postings"] = rows
                    }
                )
                Section("Posting \(index + 1)") {
                    Choice(title: "Account", options: accountOptions(accounts), selection: stringBinding(posting, "account"))
                    Field("Amount", text: stringBinding(posting, "amount"), keyboard: .numbersAndPunctuation)
                    Field("Currency code", text: stringBinding(posting, "commodity"))
                    if postings.count > 2 {
                        Button("Remove posting", role: .destructive) {
                            var rows = postings
                            rows.remove(at: index)
                            draft["postings"] = rows
                        }
                    }
                }
            }
            Button("Add posting") {
                draft["postings"] = postings + [["account": "", "amount": "", "commodity": postings.first?.text("commodity") ?? ""]]
            }
        }
    }

    private var moveFunds: some View {
        let mode = draft.text("mode")
        let source = draft.text("from")
        let funds = accounts.filter { $0.text("kind") == "pre-allocation" }
        let banks = accounts.filter { $0.text("kind") == "money" }
        let home = mode == "aside" ? source : funds.first { $0.text("account") == source }?.text("home")
        let targets = mode == "release" ? banks.filter { $0.text("account") == home }
            : funds.filter { $0.text("home") == home && $0.text("account") != source }
        return Group {
            Choice(title: "Move money", options: [("aside", "Set aside"), ("release", "Return to pocket"), ("move", "Move between satchels")],
                selection: Binding(get: { mode }, set: { draft["mode"] = $0; draft["from"] = ""; draft["to"] = "" }))
            Choice(title: "From", options: accountOptions(mode == "aside" ? banks : funds),
                selection: Binding(get: { source }, set: { draft["from"] = $0; draft["to"] = "" }))
            if mode == "aside" {
                Toggle("New fund", isOn: Binding(get: { newFund }, set: { newFund = $0; draft["to"] = "" }))
            }
            if newFund && mode == "aside" { field("to", "Fund name") }
            else { Choice(title: "To", options: accountOptions(targets), selection: stringBinding($draft, "to")) }
            field("description", "Description")
        }
    }

    private func review(_ data: Object) -> some View {
        Group {
            let duplicate = data.object("details").object("duplicate")
            if !duplicate.isEmpty {
                Text("Possible duplicate").font(.headline)
                Text(joined(duplicate.text("name"), duplicate.text("home"), "Due \(duplicate.text("due"))"))
                EachRow(duplicate.rows("items")) { item in
                    LedgerRow(item.flag("recurring") ? "Recurring" : "One-time", amount: item.text("amount"))
                }
            } else {
                Text(data.text("summary")).font(.headline)
            }
            if data.flag("unchanged") { Text("No changes to save.") }
            EachRow(data.rows("changes")) { row in
                LedgerRow(row.text("name"), detail: row.money("before"), amount: row.money("after"))
            }
            let cash = data.object("cash_on_hand")
            if !cash.isEmpty { LedgerRow("Cash on hand", detail: cash.money("before"), amount: cash.money("after")) }
            ForEach(data["warnings"] as? [String] ?? [], id: \.self) { Text($0).foregroundStyle(.red) }
            ForEach(data["notes"] as? [String] ?? [], id: \.self) { Text($0) }
            if !data.rows("journal").isEmpty {
                DisclosureGroup("Journal changes") { DiffLines(rows: data.rows("journal")) }
            }
        }
    }

    private func check() {
        problem = ""
        books.perform {
            do {
                if kind == "reconcile" {
                    reconciliation = try await books.call("load", ["view": "reconcile", "args": draft]) as? Object
                    if reconciliation?.flag("matched") != true { return }
                }
                preview = try await books.call("preview", ["draft": draft]) as? Object
            } catch { problem = error.localizedDescription }
        }
    }

    private func save(_ reviewed: Object) {
        books.perform {
            do {
                _ = try await books.call("commit", ["draft": draft, "head": reviewed.text("head")])
                books.revision += 1
                dismiss()
            } catch {
                preview = nil
                problem = error.localizedDescription
            }
        }
    }
}

struct BookDate: View {
    let title: String
    @Binding var value: String

    private var date: Binding<Date> {
        Binding(get: { formatter.date(from: value) ?? .now }, set: { value = formatter.string(from: $0) })
    }

    private var formatter: DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    var body: some View { DatePicker(title, selection: date, displayedComponents: .date) }
}
