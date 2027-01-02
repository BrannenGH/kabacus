// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI

struct PlanRows: View {
    @Environment(Books.self) private var books
    let recurring: Bool
    let data: Object
    @State private var query = ""
    @State private var history = false
    @State private var home = ""

    private var kind: String { recurring ? "schedule" : "reserve" }
    private var planKey: String { recurring ? "definition" : "plan" }

    var body: some View {
        Section {
            Button(recurring ? "New schedule" : "New satchel") {
                let plan: Object = recurring ? [
                    "first_due": today, "home": home,
                    "rule": ["type": "monthly", "interval": 1, "day": ["type": "numbered", "day": 1]]
                ] : [:]
                begin(recurring ? "New schedule" : "New satchel", ["action": "create", "active": true, planKey: plan])
            }
            Field(recurring ? "Search schedules" : "Search satchels", text: $query)
            if recurring {
                Choice(title: "Account", options: [("", "All accounts")] + accountOptions(data.rows("accounts"), kinds: ["money"]),
                    selection: $home)
            } else {
                Toggle("History", isOn: $history)
            }
        }
        EachRow(visible) { item in
            let plan = item.object(planKey)
            Section(plan.text("name")) {
                Button {
                    begin(recurring ? "Edit schedule" : "Edit satchel", [
                        "action": "update", "id": item.text("id"), "home": item.text("home"), planKey: plan
                    ])
                } label: {
                    LedgerRow(recurring ? "Edit schedule" : "Edit satchel",
                        detail: recurring ? joined(item.text("status"), item.text("next_creation")) : joined(plan.text("due"), item.text("home")),
                        amount: recurring ? plan.text("target") : joined(item.text("funded"), plan.text("target"), data.text("commodity")))
                }
                if recurring && item.text("status") != "ended" {
                    let active = item.flag("active")
                    Button(active ? "Pause" : "Resume") {
                        begin(active ? "Pause schedule" : "Resume schedule", [
                            "action": "set_active", "id": item.text("id"), "active": !active
                        ])
                    }
                } else if !recurring {
                    Button("Set aside") { begin("Set aside", ["action": "fund", "id": item.text("id"), "date": today]) }
                    if (Decimal(string: item.text("funded"), locale: Locale(identifier: "en_US_POSIX")) ?? 0) > 0 {
                        Button("Return to pocket") { begin("Return to pocket", ["action": "free", "id": item.text("id"), "date": today]) }
                    }
                    ForEach((item["payments"] as? [Any] ?? []).map { String(describing: $0) }, id: \.self) { id in
                        Button("Open transaction \(id)") { books.edit(id) }
                    }
                }
            }
        }
        if visible.isEmpty { Text(recurring ? "No schedules to show" : "No satchels to show").foregroundStyle(.secondary) }
    }

    private var visible: [Object] {
        let source = data.rows(recurring ? "schedules" : "bills")
        return source.filter { row in
            let plan = row.object(planKey)
            if !query.isEmpty && ![plan.text("name"), plan.text("reserve_name"), row.text("home"), plan.text("category")]
                .contains(where: { $0.localizedCaseInsensitiveContains(query) }) { return false }
            if recurring { return home.isEmpty || plan.text("home") == home }
            let unfunded = Decimal(string: row.text("funded"), locale: Locale(identifier: "en_US_POSIX")) == 0
            let due = plan.text("due")
            let past = !row.text("payment").isEmpty || due.isEmpty || due < today
            return history || !query.isEmpty || !unfunded || !past
        }
    }

    private func begin(_ title: String, _ operation: Object) {
        books.begin(title, kind, ["operation": operation])
    }
}

struct PlanFields: View {
    let recurring: Bool
    @Binding var operation: Object
    let accounts: [Object]

    private var action: String { operation.text("action") }
    private var plan: Binding<Object> { objectBinding($operation, recurring ? "definition" : "plan") }

    var body: some View {
        switch action {
        case "set_active":
            Text(operation.flag("active") ? "Resume this schedule?" : "Pause this schedule?")
        case "fund", "free":
            BookDate(title: "Date", value: stringBinding($operation, "date"))
            if action == "fund" { Field("Amount", text: stringBinding($operation, "amount"), keyboard: .decimalPad) }
        default:
            Field("Name", text: stringBinding(plan, "name"))
            if recurring || action == "create" {
                Choice(title: "Bank account", options: accountOptions(accounts, kinds: ["money"]),
                    selection: stringBinding(recurring ? plan : $operation, "home"))
            }
            Choice(title: "Category", options: [("", "None")] + accountOptions(accounts, kinds: ["expense"]),
                selection: optionalField("category"))
            Field("Target amount", text: optionalField("target"), keyboard: .decimalPad)
            if recurring {
                BookDate(title: "First due date", value: stringBinding(plan, "first_due"))
                Field("Satchel name", text: stringBinding(plan, "reserve_name"))
                ruleFields
                endFields
            } else {
                Toggle("Has a due date", isOn: Binding(get: { !plan.wrappedValue.text("due").isEmpty },
                    set: { plan.wrappedValue["due"] = $0 ? today as Any : NSNull() }))
                if !plan.wrappedValue.text("due").isEmpty {
                    BookDate(title: "Due date", value: stringBinding(plan, "due"))
                }
            }
        }
    }

    private func optionalField(_ key: String) -> Binding<String> {
        Binding(get: { plan.wrappedValue.text(key) }, set: {
            plan.wrappedValue[key] = $0.isEmpty ? NSNull() : $0 as Any
        })
    }

    private func number(_ object: Binding<Object>, _ key: String) -> Binding<String> {
        Binding(get: { object.wrappedValue.text(key) }, set: { object.wrappedValue[key] = Int($0) ?? 0 })
    }

    private let weekdays = Calendar.current.weekdaySymbols.dropFirst() + Calendar.current.weekdaySymbols.prefix(1)

    private var ruleFields: some View {
        let rule = objectBinding(plan, "rule")
        let type = rule.wrappedValue.text("type")
        return Group {
            Choice(title: "Repeat", options: [("daily", "Daily"), ("weekly", "Weekly"), ("monthly", "Monthly"),
                ("yearly", "Yearly"), ("specific_dates", "Specific dates")],
                selection: Binding(get: { type }, set: {
                    var value: Object = ["type": $0, "interval": 1]
                    switch $0 {
                    case "weekly": value["weekdays"] = [0]
                    case "monthly": value["day"] = ["type": "numbered", "day": 1]
                    case "yearly": value["month"] = 1; value["day"] = 1
                    case "specific_dates": value["dates"] = []
                    default: break
                    }
                    rule.wrappedValue = value
                }))
            if type != "specific_dates" { Field("Interval", text: number(rule, "interval"), keyboard: .numberPad) }
            if type == "weekly" {
                ForEach(Array(weekdays.enumerated()), id: \.offset) { index, day in
                    Toggle(day, isOn: Binding(get: { (rule.wrappedValue["weekdays"] as? [Int] ?? []).contains(index) }, set: { enabled in
                        var days = Set(rule.wrappedValue["weekdays"] as? [Int] ?? [])
                        if enabled { days.insert(index) } else { days.remove(index) }
                        rule.wrappedValue["weekdays"] = days.sorted()
                    }))
                }
            } else if type == "monthly" {
                let day = objectBinding(rule, "day")
                let mode = day.wrappedValue.text("type")
                Choice(title: "Day", options: [("numbered", "Day of the month"), ("last", "Last day"), ("ordinal", "Weekday")],
                    selection: Binding(get: { mode }, set: {
                        switch $0 {
                        case "numbered": day.wrappedValue = ["type": $0, "day": 1]
                        case "ordinal": day.wrappedValue = ["type": $0, "ordinal": 1, "weekday": 0]
                        default: day.wrappedValue = ["type": $0]
                        }
                    }))
                if mode == "numbered" { Field("Day of the month", text: number(day, "day"), keyboard: .numberPad) }
                if mode == "ordinal" {
                    Field("Week of the month", text: number(day, "ordinal"))
                    Choice(title: "Weekday", options: weekdays.enumerated().map { (String($0.offset), $0.element) },
                        selection: number(day, "weekday"))
                }
            } else if type == "yearly" {
                Field("Month", text: number(rule, "month"), keyboard: .numberPad)
                Field("Day of the month", text: number(rule, "day"), keyboard: .numberPad)
            } else if type == "specific_dates" {
                Field("Dates (YYYY-MM-DD, separated by commas)", text: Binding(
                    get: { (rule.wrappedValue["dates"] as? [String] ?? []).joined(separator: ",") },
                    set: { rule.wrappedValue["dates"] = $0.components(separatedBy: ",").map { $0.trimmingCharacters(in: .whitespaces) } }
                ))
            }
        }
    }

    private var endFields: some View {
        let end = objectBinding(plan, "end")
        let mode = end.wrappedValue.text("type")
        return Group {
            Choice(title: "Ends", options: [("", "Never"), ("date", "On a date"), ("count", "After occurrences")],
                selection: Binding(get: { mode }, set: {
                    switch $0 {
                    case "date": end.wrappedValue = ["type": $0, "due": today]
                    case "count": end.wrappedValue = ["type": $0, "occurrences": 1]
                    default: plan.wrappedValue["end"] = NSNull()
                    }
                }))
            if mode == "date" { BookDate(title: "End date", value: stringBinding(end, "due")) }
            if mode == "count" { Field("Occurrences", text: number(end, "occurrences"), keyboard: .numberPad) }
        }
    }
}
