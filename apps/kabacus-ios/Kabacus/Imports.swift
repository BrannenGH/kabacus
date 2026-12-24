// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI
import UniformTypeIdentifiers

func readFile(_ url: URL, limit: Int) async throws -> Data {
    try await Task.detached(priority: .userInitiated) {
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        let stream = try FileHandle(forReadingFrom: url)
        defer { try? stream.close() }
        var data = Data()
        while let chunk = try stream.read(upToCount: min(65_536, limit + 1 - data.count)), !chunk.isEmpty {
            data.append(chunk)
            if data.count > limit { throw BookError(message: "The file exceeds the import limit.") }
        }
        return data
    }.value
}

struct StatementFile: Identifiable {
    let id = UUID()
    let account: String
    let body: Object

    @MainActor static func read(_ url: URL, account: String, books: Books) async throws -> Self {
        let format = url.pathExtension.lowercased()
        guard ["csv", "ofx", "qfx"].contains(format) else {
            throw BookError(message: "Choose a CSV, OFX or QFX statement.")
        }
        let limit = try await books.call("import_limit") as? Int ?? 0
        let data = try await readFile(url, limit: limit)
        return Self(account: account, body: [
            "filename": url.lastPathComponent, "format": format, "content_base64": data.base64EncodedString()
        ])
    }
}

struct StatementReview: View {
    @Environment(Books.self) private var books
    @Environment(\.dismiss) private var dismiss
    let file: StatementFile
    @State private var approved = ""
    @State private var units: [String] = []
    @State private var bodyData: Object
    @State private var result: Object = [:]
    @State private var suggestions: [Object] = []
    @State private var head = ""
    @State private var split = false
    @State private var problem = ""
    @State private var aiAvailable = false

    init(file: StatementFile) {
        self.file = file
        _bodyData = State(initialValue: file.body)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section(file.body.text("filename")) {
                    if !problem.isEmpty { Text(problem).foregroundStyle(.red) }
                    if books.busy { ProgressView() }
                    if !result.object("csv").isEmpty { csv }
                    else if file.body.text("format") != "csv" {
                        Choice(title:"Currency", options:[("",result.object("source").text("currency"))]+units.map{($0,$0)}, selection:Binding(
                            get:{ bodyData.text("commodity") },set:{ bodyData["commodity"] = $0.isEmpty ? nil : $0; head = ""; approved = ""; result = [:] }))
                    }
                    if !proposed.isEmpty {
                        Toggle("Add \(proposed)",isOn:Binding(get:{approved==proposed},set:{approved = $0 ? proposed : ""}))
                    }
                    if !result.rows("statements").isEmpty {
                        Choice(title: "Statement", options: result.rows("statements").map {
                            ($0.text("statement"), joined($0.text("account"), $0.text("currency")))
                        }, selection: Binding(get: { bodyData.text("statement") }, set: {
                            bodyData["statement"] = Int($0)
                            head = ""
                        }))
                    }
                }
                if !result.object("counts").isEmpty {
                    ImportRows(result: result, suggestions: suggestions, decisions: Binding(
                        get: { bodyData.rows("decisions") },
                        set: { bodyData["decisions"] = $0; head = "" }
                    ))
                    if aiAvailable && importCount(result, "new") > 0 {
                        Button("Suggest categories") {
                            books.perform { suggestions = try await suggest(books, file.account, result.rows("rows")) }
                        }
                    }
                }
                Button("Review") { run(save: false) }
            }
            .disabled(books.busy)
            .navigationTitle("Import statement")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(books.busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { run(save: true) }
                        .disabled(books.busy || head.isEmpty || (!proposed.isEmpty && proposed != approved) || result.rows("warnings").contains { $0.text("code") == "missing_commodity" } || importCount(result, "new") + importCount(result, "matched") == 0)
                }
            }
            .interactiveDismissDisabled(books.busy)
            .task {
                units = (try? await books.request("/commodity").rows("commodities"))?.map { $0.text("symbol") } ?? []
                run(save: false)
                aiAvailable = (try? await books.request("/ai/settings").flag("available")) == true
            }
        }
    }

    private var proposed:String {
        result.rows("warnings").first { $0.text("code") == "new_commodity" }?.text("commodity") ?? ""
    }

    private var csv: some View {
        let inspection = result.object("csv")
        let options = (inspection["columns"] as? [String] ?? []).enumerated().map { (String($0.offset), $0.element) }
        let mapping = bodyData["mapping"] as? Object ?? inspection.object("mapping")
        return Group {
            Choice(title:"Currency",options:[("", "None")] + units.map{($0,$0)},selection:Binding(
                get:{mapping.text("commodity")},set:{ map("commodity",$0.isEmpty ? nil : $0) }))
            Choice(title:"Currency column",options:[("", "None")] + options,selection:Binding(
                get:{(mapping["commodity_column"] as? Int).map(String.init) ?? ""},set:{ map("commodity_column",Int($0)) }))
            column("Date column", "date", options)
            Choice(title: "Description column", options: options, selection: Binding(
                get: { (mapping["description"] as? [Int])?.first.map(String.init) ?? "" },
                set: { map("description", Int($0).map { [$0] } ?? []) }
            ))
            Toggle("Separate debit and credit columns", isOn: Binding(get: { split }, set: {
                split = $0
                if $0 { map("amount", nil) }
                else { map("debit", nil); map("credit", nil) }
            }))
            if split {
                column("Debit column", "debit", options)
                column("Credit column", "credit", options)
            } else {
                column("Amount column", "amount", options)
                Toggle("Reverse amount signs", isOn: Binding(get: { mapping.flag("invert") }, set: { map("invert", $0) }))
            }
            Choice(title: "Date format", options: [("", "Detect automatically"), ("%Y-%m-%d", "YYYY-MM-DD"),
                ("%m/%d/%Y", "MM/DD/YYYY"), ("%d/%m/%Y", "DD/MM/YYYY"), ("%d.%m.%Y", "DD.MM.YYYY")],
                selection: Binding(get: { mapping.text("date_format") }, set: { map("date_format", $0.isEmpty ? nil : $0) }))
        }
    }

    private func column(_ title: String, _ key: String, _ options: [(String, String)]) -> some View {
        Choice(title: title, options: options, selection: Binding(
            get: { (bodyData["mapping"] as? Object ?? result.object("csv").object("mapping")).text(key) },
            set: { map(key, Int($0)) }
        ))
    }

    private func map(_ key: String, _ value: Any?) {
        let csv = result.object("csv")
        var mapping = bodyData["mapping"] as? Object ?? csv.object("mapping")
        if mapping.isEmpty { mapping = ["header": csv.flag("header"), "delimiter": csv.text("delimiter")] }
        if key == "commodity" { mapping.removeValue(forKey: "commodity_column") }
        if key == "commodity_column" { mapping.removeValue(forKey: "commodity") }
        mapping[key] = value
        bodyData["mapping"] = mapping
        head = ""
    }

    private func run(save: Bool) {
        books.perform {
            problem = ""
            do {
                let current = save ? head : (try await books.call("head") as? String ?? "")
                head = ""
                var input = bodyData
                input["dry_run"] = !save
                if save && !approved.isEmpty { input["approve_commodity"] = approved }
                let reply = try await books.call("statement_import", ["account": file.account, "head": current, "body": input]) as? Object ?? [:]
                if save {
                    books.revision += 1
                    dismiss()
                } else {
                    result = reply
                    approved = ""
                    units = reply["commodities"] as? [String] ?? units
                    head = current
                    let mapping = bodyData["mapping"] as? Object ?? reply.object("csv").object("mapping")
                    split = mapping["debit"] != nil && mapping["amount"] == nil
                }
            } catch { problem = error.localizedDescription }
        }
    }
}

func importCount(_ data: Object, _ key: String) -> Int { data.object("counts")[key] as? Int ?? 0 }

@MainActor func suggest(_ books: Books, _ account: String, _ rows: [Object]) async throws -> [Object] {
    let candidates = rows.filter { $0.text("outcome") == "new" }.map { row in
        ["import_id": row.text("import_id"), "date": row.text("date"),
            "amount": row.text("amount"), "description": row.text("description")]
    }
    return try await books.request("/accounts/\(escaped(account))/import/suggestions", method: "POST",
        body: ["rows": candidates]).rows("suggestions")
}

struct ImportRows: View {
    let result: Object
    let suggestions: [Object]
    @Binding var decisions: [Object]

    var body: some View {
        Section("Import review") {
            LedgerRow("New transactions", amount: String(importCount(result, "new")))
            LedgerRow("Matched", amount: String(importCount(result, "matched")))
            LedgerRow("Already imported", amount: String(importCount(result, "duplicate")))
            LedgerRow("Skipped", amount: String(importCount(result, "skipped")))
            EachRow(result.rows("warnings")) { warning in Text(warning.text("message")) }
            EachRow(result.rows("rows")) { row in
                LedgerRow(row.text("description"), detail: joined(row.text("date"), row.text("outcome")), amount: row.text("amount") + " " + row.text("commodity"))
                action(row)
            }
        }
    }

    private func action(_ row: Object) -> some View {
        let id = row.text("import_id")
        let current = decisions.first { $0.text("import_id") == id } ?? [:]
        let matches = (row["candidates"] as? [Any] ?? []).map { String(describing: $0) }
        let suggestion = suggestions.first { $0.text("import_id") == id }
        let categories = suggestion.map { [("add:\($0.text("category"))", "Import as \($0.text("name"))")] } ?? []
        let choices = [("", "Automatic"), ("add", "Import as new"), ("skip", "Skip")]
            + matches.map { ("match:\($0)", "Match transaction \($0)") } + categories
        let value = joinedDecision(current)
        return Choice(title: "Action", options: choices, selection: Binding(get: { value }, set: {
            let parts = $0.split(separator: ":", maxSplits: 1).map(String.init)
            var next = decisions.filter { $0.text("import_id") != id }
            if let action = parts.first {
                var decision: Object = ["import_id": id, "action": action]
                if parts.count == 2 {
                    if action == "add" { decision["category"] = parts[1] }
                    else { decision["transaction"] = Int64(parts[1]) }
                }
                next.append(decision)
            }
            decisions = next
        }))
    }

    private func joinedDecision(_ current: Object) -> String {
        let action = current.text("action")
        if action == "match" { return "match:\(current.text("transaction"))" }
        if action == "add" && !current.text("category").isEmpty { return "add:\(current.text("category"))" }
        return action
    }
}

struct ImportPage: View {
    @Environment(Books.self) private var books
    @State private var accounts: [Object] = []
    @State private var account = ""
    @State private var importing = false

    var body: some View {
        Form {
            Section("Statement file") {
                if accounts.isEmpty { Text("No bank or credit card accounts available.") }
                else { Choice(title: "Account", options: accountOptions(accounts), selection: $account) }
                Button("Import statement") { importing = true }
                    .disabled(account.isEmpty || books.busy)
            }
            Section("Bank sync") {
                NavigationLink("Bank connections", value: Page("bank", "Bank connections"))
            }
        }
        .task(id: books.revision) {
            do {
                let data = try await books.call("load", ["view": "picker"]) as? Object ?? [:]
                accounts = data.rows("accounts").filter {
                    !$0.flag("synthetic") && ["money", "revolving-debt", "receivable", "payable", "clearing", "term-liability", "non-liquid", "unclassified"].contains($0.text("kind")) && !$0.text("account").hasPrefix("equity:")
                }
            } catch { books.error = error.localizedDescription }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            books.perform {
                books.importedStatement = try await StatementFile.read(result.get(), account: account, books: books)
            }
        }
    }
}
