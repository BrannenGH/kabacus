// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI
import Charts
import UniformTypeIdentifiers

struct Page: Hashable, Identifiable {
    let view: String
    let title: String
    var key = ""
    var detail = ""
    var id: Self { self }

    init(_ view: String, _ title: String, _ key: String = "", _ detail: String = "") {
        self.view = view
        self.title = title
        self.key = key
        self.detail = detail
    }
}

struct Workspace: View {
    @Environment(Books.self) private var books
    @Environment(\.horizontalSizeClass) private var size
    @State private var selection: Page? = Page("overview", "Overview")

    private let tabs = [
        (Page("overview", "Overview"), "chart.bar"),
        (Page("accounts", "Accounts"), "building.columns"),
        (Page("funds", "Satchels"), "bag"),
        (Page("more", "More"), "ellipsis")
    ]

    var body: some View {
        @Bindable var books = books
        Group {
            if size == .regular {
                NavigationSplitView {
                    List(selection: $selection) {
                        Section("Books") {
                            Label("Assistant", systemImage: "sparkles").tag(Page("assistant", "Assistant"))
                            ForEach(tabs.dropLast(), id: \.0) { page, icon in
                                Label(page.title, systemImage: icon).tag(page)
                            }
                        }
                        Section("More") {
                            ForEach(morePages.filter { $0.view != "assistant" }) { page in Text(page.title).tag(page) }
                        }
                    }
                    .navigationTitle(books.name)
                } detail: {
                    stack(selection ?? tabs[0].0).id(selection)
                }
            } else {
                TabView {
                    ForEach(tabs, id: \.0) { page, icon in
                        stack(page).tabItem { Label(page.title, systemImage: icon) }
                    }
                }
            }
        }
        .sheet(item: $books.editor) { Editor(route: $0) }
        .sheet(item: $books.importedStatement) { StatementReview(file: $0) }
    }

    private func stack(_ page: Page) -> some View {
        NavigationStack {
            BookPage(page: page)
                .navigationDestination(for: Page.self) { BookPage(page: $0) }
        }
    }
}

let morePages = [
    Page("register", "Transactions"), Page("recurring", "Recurring"), Page("reserves", "Manage satchels"),
    Page("cards", "Cards"), Page("loans", "Loans"), Page("people", "People"),
    Page("bank", "Bank connections"), Page("import", "Import transactions"), Page("activity", "Activity"),
    Page("report", "Cash flow", "cash_flow"), Page("report", "Income statement", "income"),
    Page("report", "Spending by category", "categories"), Page("assistant", "Assistant"), Page("settings", "Settings")
]

private struct PocketShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let x = rect.width, y = rect.height
        path.move(to: CGPoint(x: 16, y: 0))
        path.addLine(to: CGPoint(x: x - 16, y: 0))
        path.addQuadCurve(to: CGPoint(x: x, y: 16), control: CGPoint(x: x, y: 0))
        path.addLine(to: CGPoint(x: x, y: y - 32))
        path.addLine(to: CGPoint(x: x / 2, y: y))
        path.addLine(to: CGPoint(x: 0, y: y - 32))
        path.addLine(to: CGPoint(x: 0, y: 16))
        path.addQuadCurve(to: CGPoint(x: 16, y: 0), control: .zero)
        path.closeSubpath()
        return path
    }
}

private struct SatchelIcon: Shape {
    func path(in rect: CGRect) -> Path {
        var bag = Path()
        bag.addLines([CGPoint(x: 9, y: 7), CGPoint(x: 6.5, y: 2.5), CGPoint(x: 12, y: 3.5),
                      CGPoint(x: 17.5, y: 2.5), CGPoint(x: 15, y: 7)])
        bag.addCurve(to: CGPoint(x: 20.5, y: 18), control1: CGPoint(x: 18, y: 10), control2: CGPoint(x: 21, y: 14))
        bag.addQuadCurve(to: CGPoint(x: 12, y: 22), control: CGPoint(x: 20, y: 22))
        bag.addQuadCurve(to: CGPoint(x: 3.5, y: 18), control: CGPoint(x: 4, y: 22))
        bag.addCurve(to: CGPoint(x: 9, y: 7), control1: CGPoint(x: 3, y: 14), control2: CGPoint(x: 6, y: 10))
        bag.closeSubpath()
        bag.move(to: CGPoint(x: 7.5, y: 7))
        bag.addLine(to: CGPoint(x: 16.5, y: 7))
        return bag.applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24))
    }
}

struct BookPage: View {
    @Environment(Books.self) private var books
    let page: Page
    @State private var data: Any?
    @State private var problem = ""
    @State private var search = ""
    @State private var query = ""
    @State private var transfers = false
    @State private var unreserved = false
    @State private var openItems = false
    @AppStorage("kabacus.showAllAccounts") private var showAll = false
    @State private var actor = ""
    @State private var month = Date.now
    @State private var account: Object = [:]
    @State private var importing = false

    private var object: Object { data as? Object ?? [:] }
    private var rows: [Object] { data as? [Object] ?? [] }
    private var loadKey: String { "\(books.revision)/\(query)/\(transfers)/\(unreserved)/\(openItems)/\(actor)/\(month)" }

    var body: some View {
        Group {
            switch page.view {
            case "settings": SettingsPage()
            case "bank": BankPage()
            case "import": ImportPage()
            case "assistant": AssistantPage()
            default:
                List {
                    if !problem.isEmpty {
                        Section {
                            Text(problem)
                            Button("Try again") { Task { await reload() } }
                        }
                    } else if data == nil && page.view != "more" {
                        ProgressView("Loading")
                    } else {
                        content
                        if data is [Object] && rows.isEmpty && page.view != "register" {
                            Text("Nothing to show").foregroundStyle(.secondary)
                        }
                    }
                }
                .task(id: loadKey) { await reload() }
                .refreshable { await reload() }
            }
        }
        .navigationTitle(page.view == "funds" ? "Money I’ve Set Aside" : page.title)
        .toolbar {
            if !["settings", "bank", "assistant", "import"].contains(page.view) {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button("Money spent") { begin("Money spent", "simple", mode: "spent") }
                        Button("Money received") { begin("Money received", "simple", mode: "received") }
                        Button("Transfer") { begin("Transfer", "simple", mode: "transfer") }
                        Button("Set aside or release money") { begin("Set aside or release money", "set_aside") }
                        Button("Card purchase") { begin("Card purchase", "card_purchase") }
                        Button("Pay a card") { begin("Pay a card", "pay_card") }
                        Button("Split an expense") { begin("Split an expense", "split") }
                        Button("Settle up") { begin("Settle up", "settle") }
                        Button("Postings") { begin("Postings", "simple") }
                    } label: {
                        Label("Add transaction", systemImage: "plus")
                    }
                    .disabled(books.busy)
                }
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            books.perform {
                let url = try result.get()
                let file = try await StatementFile.read(url, account: page.key, books: books)
                books.importedStatement = file
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch page.view {
        case "overview": overview
        case "accounts":
            NavigationLink("All transactions", value: Page("register", "All transactions"))
            Toggle("Show all accounts", isOn: $showAll)
            ForEach(Array(rows.enumerated()), id: \.offset) { _, group in
                let shown = group.rows("rows").filter {
                    showAll || group.text("kind") != "clearing" || $0.object("balance").text("tone") != "zero"
                }
                if !shown.isEmpty {
                    Section(group.text("title")) { accountRows(shown) }
                }
            }
        case "loans": accountRows(rows)
        case "register": register
        case "funds": funds
        case "cards": cards
        case "people":
            EachRow(rows) { person in
                NavigationLink(value: Page("statement", person.text("display"), person.text("name"))) {
                    LedgerRow(person.text("display"), detail: person.text("label"), amount: person.money("net"))
                }
            }
        case "statement":
            Toggle("Open items", isOn: $openItems)
            EachRow(rows) { row in
                LedgerRow(row.text("description"), detail: joined(row.text("date"), row.money("running")),
                    amount: row.money("amount"))
            }
        case "activity":
            Picker("Changes made by", selection: $actor) {
                Text("All").tag("")
                Text("This app").tag("app")
                Text("MCP").tag("mcp")
                Text("External").tag("external")
            }
            EachRow(rows) { row in
                NavigationLink(value: Page("diff", "Revision \(row.text("short"))", row.text("hash"), row.text("transaction_id"))) {
                    LedgerRow(row.text("summary"), detail: joined(row.text("date"), row.text("user"), row.text("actor_label"), row.text("agent")))
                }
            }
        case "diff":
            if !page.detail.isEmpty {
                Button("Open transaction") { books.edit(page.detail) }
                Button("Void transaction", role: .destructive) { books.begin("Void transaction", "void", ["id": page.detail]) }
            }
            DiffLines(rows: rows)
        case "report": reports
        case "reserves", "recurring": PlanRows(recurring: page.view == "recurring", data: object)
        case "more":
            ForEach(morePages) { item in NavigationLink(item.title, value: item) }
        default: EmptyView()
        }
    }

    private var overview: some View {
        Group {
            Section {
                VStack(spacing: 6) {
                    Text("In your pocket").font(.headline)
                    Text(object.money("cash_on_hand")).font(.largeTitle.weight(.semibold)).monospacedDigit()
                    Text("Available to spend").font(.subheadline)
                }
                .multilineTextAlignment(.center)
                .foregroundStyle(.white)
                .padding(.horizontal, 20).padding(.top, 24).padding(.bottom, 50)
                .frame(maxWidth: .infinity)
                .background(PocketShape().fill(Color(red: 0.32, green: 0.16, blue: 0.26)))
                .overlay {
                    PocketShape().stroke(Color(red: 0.89, green: 0.72, blue: 0.57),
                        style: StrokeStyle(lineWidth: 1, dash: [4, 5])).padding(8)
                }
                DisclosureGroup("How it’s worked out") {
                    LedgerRow("Money on hand", amount: object.money("money_on_hand"))
                    LedgerRow("Future allocations", amount: object.money("future_allocations"))
                    LedgerRow("Receivables", amount: object.money("receivables"))
                }
            }
            if let bill = object["next_shortfall"] as? Object {
                Section {
                    NavigationLink(value: Page("funds", "Satchels")) {
                        LedgerRow(bill.text("name"), detail: "Due \(bill.text("due"))",
                            amount: "\(bill.object("amount").text("formatted")) still needed")
                    }
                }
            }
            Insights()
            EachRow(object.rows("duplicate_satchels")) { group in
                Section("Possible duplicate") {
                    Text(joined(group.text("name"), group.text("home"), "Due \(group.text("due"))"))
                    Button("Review") {
                        let operation: Object = ["action": "keep_satchels", "ids": group["ids"] as? [String] ?? []]
                        books.begin("Satchels", "reserve", ["operation": operation])
                    }
                }
            }
            if !object.rows("warnings").isEmpty {
                Section("Needs attention") {
                    EachRow(object.rows("warnings")) { row in
                        Text(row.text("message"))
                        if let target = warningTarget(row), !row.text("action").isEmpty {
                            NavigationLink(row.text("action"), value: target)
                        }
                    }
                }
            }
            Section("Available by account") { accountRows(object.rows("homes"), amount: "inclusive", detail: "free") }
            Section {
                Text(object.rows("funds").isEmpty ? "Nothing is set aside yet" : "Money set aside")
                    .font(.subheadline).foregroundStyle(.secondary)
                EachRow(object.rows("funds")) { row in
                    NavigationLink(value: Page("register", row.text("name"), row.text("account"))) {
                        SatchelIcon().stroke(.tint, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)).frame(width: 30, height: 30).accessibilityHidden(true)
                        LedgerRow(row.text("name"), amount: row.money("amount"))
                    }
                }
            } header: {
                Text("Satchels").textCase(nil)
            }
            if !object.rows("cards").isEmpty {
                Section("Cards") {
                    EachRow(object.rows("cards")) { row in
                        NavigationLink(value: Page("cards", row.text("name"), row.text("card"))) {
                            LedgerRow(row.text("name"), amount: row.money("owed"))
                        }
                    }
                }
            }
            if !object.text("activity_problem").isEmpty { Text(object.text("activity_problem")) }
            ForEach(Array(object.rows("activity").enumerated()), id: \.offset) { index, chart in
                ActivityChart(data: chart, cash: index == 0)
            }
        }
    }

    private func warningTarget(_ row: Object) -> Page? {
        switch row.text("target") {
        case "card": return Page("cards", "Cards", row.text("account"))
        case "register": return Page("register", "Transactions", row.text("account"))
        case "funds": return Page("funds", "Satchels")
        case "settings": return Page("settings", "Settings")
        default: return nil
        }
    }

    private func accountRows(_ rows: [Object], amount: String = "balance", detail: String = "") -> some View {
        EachRow(rows) { row in
            NavigationLink(value: Page("register", row.text("name"), row.text("account"))) {
                LedgerRow(row.text("name"), detail: detail.isEmpty ? row.text("detail") : row.money(detail),
                    amount: row.money(amount))
            }
        }
    }

    private var register: some View {
        Group {
            Section {
                Field("Search transactions", text: $search).onSubmit { query = search }
                Button("Search") { query = search }
                if !query.isEmpty { Button("Clear search") { query = ""; search = "" } }
                Toggle("Fund transfers", isOn: $transfers)
                Toggle("Unreserved only", isOn: $unreserved)
                if !account.isEmpty {
                    Button("Account type") {
                        books.begin("Account type", "account_type", ["account": page.key, "synthetic": account.flag("synthetic")])
                    }
                    if !account.flag("synthetic") && ["money", "revolving-debt", "receivable", "payable", "clearing", "term-liability", "non-liquid", "unclassified"].contains(account.text("kind")) && !account.text("account").hasPrefix("equity:") {
                        Button("Import statement") { importing = true }
                    }
                    if ["money", "revolving-debt", "term-liability", "non-liquid"].contains(account.text("kind")) {
                        Button("Reconcile") { books.begin("Reconcile", "reconcile", ["account": page.key]) }
                    }
                }
            }
            Section("Transactions") {
                if rows.isEmpty { Text("No matching transactions").foregroundStyle(.secondary) }
                EachRow(rows) { row in
                    Button { books.edit(row.text("id")) } label: {
                        LedgerRow(row.text("payee"),
                            detail: joined(row.text("date"), row.text("memo"), row.money("balance"),
                                row.flag("unreserved") ? "Unreserved" : "",
                                ["*", "cleared"].contains(row.text("status")) ? "Cleared" : ""),
                            amount: row.money("amount"), tone: row.object("amount").text("tone"))
                    }.disabled(row.text("id").isEmpty)
                }
            }
        }
    }

    private func satchelActions(compact: Bool) -> some View {
        HStack {
            Button(compact ? "Put In" : "Put money in a satchel") {
                begin("Put money in a satchel", "set_aside")
            }
            .accessibilityLabel("Put money in a satchel")
            .buttonStyle(.bordered)
            Button(compact ? "New" : "Make a new satchel") {
                let operation: Object = ["action": "create", "plan": Object()]
                books.begin("New satchel", "reserve", ["operation": operation])
            }
            .accessibilityLabel("Make a new satchel")
            .buttonStyle(.borderedProminent)
        }
    }

    @ViewBuilder
    private var funds: some View {
        ViewThatFits(in: .horizontal) {
            satchelActions(compact: false).fixedSize(horizontal: true, vertical: false)
            satchelActions(compact: true)
        }
        if !object.money("change").isEmpty {
            LedgerRow("Change in unassigned money", detail: object.text("compare_to"), amount: object.money("change"))
        }
        EachRow(object.rows("homes")) { group in
            let home = group.object("home")
            Section(home.text("name")) {
                LedgerRow("In the bank", amount: home.money("inclusive"))
                LedgerRow("Available", amount: home.money("free"))
                accountRows(group.rows("funds"), amount: "amount")
                EachRow(group.rows("reserves")) { reserve in
                    NavigationLink(value: Page("cards", reserve.text("name"), reserve.text("card"))) {
                        LedgerRow(reserve.text("name"), detail: reserve.flag("covered") ? "Covered" : "Still needed \(reserve.money("short"))",
                            amount: reserve.money("balance"))
                    }
                }
            }
        }
    }

    private var cards: some View {
        EachRow(rows.filter { page.key.isEmpty || $0.object("card").text("card") == page.key }) { detail in
            let card = detail.object("card")
            let id = card.text("card")
            Section(card.text("name")) {
                NavigationLink(value: Page("register", card.text("name"), id)) {
                    LedgerRow("Balance owed", amount: card.money("owed"))
                }
                LedgerRow("Money set aside", amount: card.money("reserve"))
                LedgerRow("Still needed", amount: card.money("short"))
                Button("Record purchase") { books.begin("Card purchase", "card_purchase", ["card": id]) }
                Button("Pay card") {
                    books.begin("Pay card", "pay_card", ["card": id, "amount": card.object("owed").text("exact")])
                }
                if !detail.rows("unreserved").isEmpty {
                    Button("Add all reserve lines") { fix(id, detail.rows("unreserved")) }
                }
                EachRow(detail.rows("unreserved")) { row in
                    Button { books.edit(row.text("id")) } label: {
                        LedgerRow(row.text("description"), detail: row.text("date"), amount: row.money("missing"))
                    }
                    Button("Add reserve lines") { fix(id, [row]) }
                }
                EachRow(detail.rows("sources")) { row in LedgerRow(row.text("name"), amount: row.money("amount")) }
            }
        }
    }

    private func fix(_ card: String, _ rows: [Object]) {
        books.begin("Add reserve lines", "fix_reserves", ["card": card, "ids": rows.map { $0.text("id") }])
    }

    private var reports: some View {
        Group {
            DatePicker("Report month", selection: $month, displayedComponents: .date)
            EachRow(rows) { row in
                NavigationLink(value: Page("register", row.text("name"), row.text("account"))) {
                    LedgerRow(row.text("name"), detail: row.money("change"), amount: row.money("amount"))
                }
            }
            ForEach([("income", "Income"), ("expenses", "Expenses"), ("net", "Net income")], id: \.0) { key, label in
                if !object.money(key).isEmpty { LedgerRow(label, amount: object.money(key)) }
            }
            if !object.rows("bars").isEmpty {
                Chart {
                    ForEach(Array(object.rows("bars").enumerated()), id: \.offset) { index, row in
                        BarMark(x: .value("Step", index), yStart: .value("Start", row["lo"] as? Double ?? 0),
                            yEnd: .value("End", row["hi"] as? Double ?? 0))
                            .foregroundStyle(by: .value("Change", row.text("kind")))
                    }
                }
                .chartXAxis(.hidden).chartYAxis(.hidden).chartLegend(.hidden)
                .frame(height: 132).accessibilityHidden(true)
            }
            EachRow(object.rows("lines") + object.rows("income_lines") + object.rows("expense_lines")) { row in
                LedgerRow(row.text("name").isEmpty ? row.text("account") : row.text("name"), detail: row.money("non_cash"),
                    amount: row.money("amount").isEmpty ? row.money("cash") : row.money("amount"))
            }
        }
    }

    private func begin(_ title: String, _ kind: String, mode: String = "") {
        var preset: Object = ["mode": mode]
        if page.view == "register" && !page.key.isEmpty {
            if account.text("kind") == "revolving-debt" && ["card_purchase", "pay_card"].contains(kind) {
                preset["card"] = page.key
            } else if account.text("kind") == "money" && mode == "received" {
                preset["to"] = page.key
            } else if (kind == "simple" && mode.isEmpty) ||
                (account.text("kind") == "money" && (["spent", "transfer"].contains(mode) || kind == "set_aside")) {
                preset["from"] = page.key
            }
        }
        if kind == "set_aside" { preset["mode"] = "aside" }
        books.begin(title, kind, preset)
    }

    private func reload() async {
        guard !["more", "settings", "bank", "assistant"].contains(page.view) else { return }
        var args: Object = [:]
        switch page.view {
        case "register": args = ["account": page.key, "text": query, "fundTransfers": transfers, "unreservedOnly": unreserved]
        case "statement": args = ["person": page.key, "openItems": openItems]
        case "activity": args = ["actor": actor]
        case "diff": args = ["hash": page.key]
        case "report":
            let date = Calendar(identifier: .gregorian).dateComponents([.month, .year], from: month)
            args = ["kind": page.key, "year": date.year ?? 2026, "month": date.month ?? 1]
        default: break
        }
        do {
            let result = try await books.call("load", ["view": page.view == "funds" ? "funds_summary" : page.view, "args": args])
            try Task.checkCancellation()
            if page.view == "register", !page.key.isEmpty, account.isEmpty {
                let picker = try await books.call("load", ["view": "picker"]) as? Object ?? [:]
                try Task.checkCancellation()
                account = picker.rows("accounts").first { $0.text("account") == page.key } ?? [:]
            }
            data = result
            problem = ""
        } catch where !Task.isCancelled { problem = error.localizedDescription }
        catch {}
    }
}

func joined(_ items: String...) -> String {
    items.filter { !$0.isEmpty }.joined(separator: " · ")
}

struct EachRow<Content: View>: View {
    let rows: [Object]
    let content: (Object) -> Content

    init(_ rows: [Object], @ViewBuilder content: @escaping (Object) -> Content) {
        self.rows = rows
        self.content = content
    }

    var body: some View {
        ForEach(Array(rows.enumerated()), id: \.offset) { _, row in content(row) }
    }
}

struct LedgerRow: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var scheme
    let title: String
    var detail = ""
    var amount = ""
    var tone = ""

    private var amountColor: Color {
        switch tone {
        case "pos":
            scheme == .dark
                ? Color(red: 95.0 / 255, green: 211.0 / 255, blue: 141.0 / 255)
                : Color(red: 26.0 / 255, green: 115.0 / 255, blue: 64.0 / 255)
        case "neg":
            scheme == .dark
                ? Color(red: 1, green: 122.0 / 255, blue: 110.0 / 255)
                : Color(red: 176.0 / 255, green: 51.0 / 255, blue: 40.0 / 255)
        default:
            .primary
        }
    }

    init(_ title: String, detail: String = "", amount: String = "", tone: String = "") {
        self.title = title
        self.detail = detail
        self.amount = amount
        self.tone = tone
    }

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        layout {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).foregroundStyle(.primary)
                if !detail.isEmpty { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !amount.isEmpty {
                Text(amount).monospacedDigit()
                    .foregroundStyle(amountColor)
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }
}

struct DiffLines: View {
    let rows: [Object]
    var body: some View {
        EachRow(rows) { row in Text(row.text("text")).font(.system(.footnote, design: .monospaced)) }
    }
}

struct ActivityChart: View {
    let data: Object
    let cash: Bool

    private var labels: [String] { cash ? ["Cash in", "Cash out", "Net"] : ["Income", "Expenses", "Net income"] }

    var body: some View {
        let points = data.rows("points")
        if !points.isEmpty {
            Section(cash ? "Cash flow" : "Income statement") {
                plot
                DisclosureGroup(cash ? "Cash flow details" : "Income statement details") {
                    EachRow(points) { point in activityDetails(point) }
                }
            }
        }
    }

    private var samples: [Sample] {
        let zero = data["zero"] as? Int ?? 500
        return data.rows("points").flatMap { point -> [Sample] in
            let month = point.text("month")
            let positions = point["positions"] as? [Int] ?? []
            return zip(positions, labels).enumerated().map { index, entry in
                Sample(month: month, position: zero - entry.0, label: entry.1, net: index == 2)
            }
        }
    }

    private var plot: some View {
        Chart {
            RuleMark(y: .value("Zero", 0)).foregroundStyle(Color.secondary)
            ForEach(samples) { sample in mark(sample) }
        }
        .chartYAxis(.hidden)
        .chartXAxis(.hidden)
        .frame(height: 144)
        .accessibilityHidden(true)
    }

    @ChartContentBuilder
    private func mark(_ sample: Sample) -> some ChartContent {
        let x = PlottableValue.value("Month", sample.month)
        let y = PlottableValue.value("Position", sample.position)
        let series = PlottableValue.value("Series", sample.label)
        if sample.net {
            PointMark(x: x, y: y).foregroundStyle(by: series)
        } else {
            BarMark(x: x, y: y).position(by: series).foregroundStyle(by: series)
        }
    }

    private func activityDetails(_ point: Object) -> some View {
        let amounts = Array(zip(labels, point.rows("amounts")).enumerated())
        return DisclosureGroup(point.text("month")) {
            ForEach(amounts, id: \.offset) { _, entry in
                LedgerRow(entry.0, amount: entry.1.text("text"))
            }
            EachRow(point.rows("cash_details")) { row in
                LedgerRow(row.text("name"), amount: row.money("amount"))
            }
        }
    }

    private struct Sample: Identifiable {
        let month: String
        let position: Int
        let label: String
        let net: Bool
        var id: String { "\(month)/\(label)" }
    }
}
