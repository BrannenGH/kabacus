// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI

struct BankPage: View {
    @Environment(Books.self) private var books
    @State private var connection: Object = [:]
    @State private var remote: [Object] = []
    @State private var local: [Object] = []
    @State private var token = ""
    @State private var replacing = false
    @State private var confirmation: Object = [:]
    @State private var confirmConnect = false
    @State private var confirmDisconnect = false
    @State private var pending = false
    @State private var review: Object?
    @State private var head = ""
    @State private var reviewed = false
    @State private var starts: [String: String] = [:]
    @State private var decisions: [String: [Object]] = [:]
    @State private var suggestions: [String: [Object]] = [:]
    @State private var aiAvailable = false

    var body: some View {
        Form {
            Insights(page: Page("bank", "Bank connections"))
            Section("SimpleFIN") {
                if connection.flag("connected") {
                    LedgerRow(connection.text("host"), detail: "Requests remaining today \(connection.text("remaining"))")
                    Button("Refresh accounts") { books.perform { try await reload(refresh: true) } }
                    Button(replacing ? "Cancel replacement" : "Replace connection") { replacing.toggle(); token = "" }
                    Button("Disconnect", role: .destructive) { confirmDisconnect = true }
                }
                if !connection.flag("connected") || replacing {
                    SecureField("Setup token", text: $token).textInputAutocapitalization(.never)
                    Button("Review connection") {
                        books.perform {
                            confirmation = try await books.request("/simplefin/connection", method: "PUT",
                                body: ["token": token.trimmingCharacters(in: .whitespacesAndNewlines), "dry_run": true])
                            confirmConnect = true
                        }
                    }.disabled(token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if books.busy { ProgressView() }
            }
            EachRow(remote) { row in
                LinkBankAccount(row: row, accounts: local, occupied: Set(remote.map { $0.text("linked") })) { target, kind in
                    link(row, target: target, kind: kind)
                }
                .id("\(row.text("conn_id"))/\(row.text("id"))")
            }
            if connection.flag("connected") && review == nil {
                Section("Import transactions") {
                    Toggle("Include pending transactions", isOn: $pending)
                    Button("Review sync") { sync(save: false) }
                }
            }
            if let review {
                EachRow(review.rows("warnings")) { warning in Text(warning.text("message")) }
                EachRow(review.rows("accounts")) { group in
                    let account = group.text("account")
                    Section(account) {
                        if !pending && !group.object("counts").isEmpty {
                            Field("Start date (YYYY-MM-DD)", text: Binding(
                                get: { starts[account] ?? group.text("since") },
                                set: {
                                    starts[account] = $0.isEmpty ? nil : $0
                                    decisions[account] = nil
                                    head = ""
                                    reviewed = false
                                }
                            ))
                        }
                    }
                    ImportRows(result: group, suggestions: suggestions[account] ?? [], decisions: Binding(
                        get: { decisions[account] ?? [] },
                        set: { decisions[account] = $0; reviewed = false }
                    ))
                    if aiAvailable && importCount(group, "new") > 0 {
                        Button("Suggest categories") {
                            books.perform { suggestions[account] = try await suggest(books, account, group.rows("rows")) }
                        }
                    }
                }
                Section {
                    if !reviewed { Button("Review changes") { sync(save: false) } }
                    else {
                        Button("Save") { sync(save: true) }
                            .disabled(!review.rows("accounts").contains { importCount($0, "new") + importCount($0, "matched") > 0 })
                    }
                    Button("Cancel review") { resetReview() }
                }
            }
        }
        .disabled(books.busy)
        .task { books.perform { try await reload() } }
        .task(id: books.revision) { await books.loadInsights() }
        .confirmationDialog("Confirm SimpleFIN connection", isPresented: $confirmConnect) {
            Button(confirmation.flag("connected") ? "Replace connection" : "Connect") {
                books.perform {
                    let data = try await books.request("/simplefin/connection", method: "PUT",
                        body: ["token": token.trimmingCharacters(in: .whitespacesAndNewlines),
                            "dry_run": false, "replace": confirmation.flag("connected")])
                    token = ""
                    replacing = false
                    remote = data.rows("accounts")
                    resetReview()
                    try await reload()
                }
            }
        } message: { Text(confirmation.text("host")) }
        .confirmationDialog("Disconnect SimpleFIN?", isPresented: $confirmDisconnect) {
            Button("Disconnect", role: .destructive) {
                books.perform {
                    _ = try await books.request("/simplefin/connection", method: "DELETE")
                    resetReview()
                    try await reload()
                }
            }
        }
    }

    private func reload(refresh: Bool = false) async throws {
        connection = try await books.request("/simplefin/connection")
        if connection.flag("connected") {
            let response = try await books.request("/simplefin/accounts" + (refresh ? "?refresh=true" : ""))
            remote = response.rows("accounts")
        } else { remote = [] }
        let picker = try await books.call("load", ["view": "picker"]) as? Object ?? [:]
        local = picker.rows("accounts")
        aiAvailable = (try? await books.request("/ai/settings").flag("available")) == true
    }

    private func link(_ row: Object, target: String, kind: String?) {
        let path = target.isEmpty ? row.text("linked") : target
        guard !path.isEmpty else { return }
        books.perform {
            let head = try await books.call("head") as? String
            let remote: Any = target.isEmpty ? NSNull() : ["conn_id": row.text("conn_id"), "id": row.text("id")]
            var body: Object = ["remote": remote]
            body["create"] = kind
            _ = try await books.request("/accounts/\(escaped(path))/simplefin-link", method: "PUT", body: body, head: head)
            resetReview()
            books.revision += 1
            try await reload()
        }
    }

    private func sync(save: Bool) {
        books.perform {
            let current = save ? head : (try await books.call("head") as? String ?? "")
            let snapshot = current == head ? review?.text("snapshot") ?? "" : ""
            reviewed = false
            var body: Object = ["dry_run": !save, "pending": pending, "limit": 100, "starts": starts, "decisions": decisions]
            if !snapshot.isEmpty { body["snapshot"] = snapshot }
            let reply = try await books.request("/simplefin/sync", method: "POST", body: body, head: current)
            if save {
                resetReview()
                books.revision += 1
                try await reload()
            } else {
                review = reply
                head = current
                reviewed = true
            }
        }
    }

    private func resetReview() {
        review = nil
        head = ""
        reviewed = false
        starts = [:]
        decisions = [:]
        suggestions = [:]
    }
}

struct LinkBankAccount: View {
    let row: Object
    let accounts: [Object]
    let occupied: Set<String>
    let link: (String, String?) -> Void
    @State private var create = ""
    @State private var name = ""

    var body: some View {
        let linked = row.text("linked")
        let available = accountOptions(accounts, kinds: ["money", "revolving-debt"]).filter {
            $0.0 == linked || (linked.isEmpty && !occupied.contains($0.0))
        }
        let new: [(String, String)] = linked.isEmpty ? [(":money", "New bank account"), (":revolving-debt", "New credit card")] : []
        Section {
            LedgerRow(row.text("name"), amount: "\(row.text("balance")) \(row.text("currency"))")
            Choice(title: "Link to an account", options: [("", "Don’t import")] + available + new,
                selection: Binding(get: { create.isEmpty ? linked : create }, set: {
                    if $0.hasPrefix(":") { create = $0 }
                    else {
                        create = ""
                        if $0 != linked { link($0, nil) }
                    }
                }))
            if !create.isEmpty {
                Field("Account name", text: $name)
                Button("Add account") {
                    let prefix = create == ":money" ? "assets:bank:" : "liabilities:credit-card:"
                    link(prefix + name.trimmingCharacters(in: .whitespacesAndNewlines), String(create.dropFirst()))
                    create = ""
                    name = ""
                }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.contains(":"))
            }
        }
    }
}
