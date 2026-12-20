// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI
import UniformTypeIdentifiers

struct SettingsPage: View {
    @Environment(Books.self) private var books
    @State private var copy: URL?
    @State private var ai: Object?
    @State private var enabled = true
    @State private var endpoint = ""
    @State private var model = ""
    @State private var key = ""
    @State private var reset = false

    var body: some View {
        Form {
            Section(books.name) {
                if books.local {
                    Button("Save a copy") {
                        books.perform {
                            let folder = URL.cachesDirectory.appending(path: UUID().uuidString)
                            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                            let path = folder.appending(path: books.name.replacingOccurrences(of: "/", with: "–") + ".kabacus")
                            _ = try await books.call("copy", ["path": path.path])
                            copy = path
                        }
                    }
                    if let copy { ShareLink(item: copy) { Label("Export book copy", systemImage: "square.and.arrow.up") } }
                }
                if books.auth == "off" { Text("Authentication off (local mode)") }
                if books.auth == "signed_in" {
                    Button("Sign out") { books.perform { books.useAuth(try await books.call("sign_out")) } }
                }
                if !books.warning.isEmpty { Text(books.warning) }
                Button("Close books") { books.close() }
            }
            Section("Assistant") {
                if let ai {
                    if ai.flag("available") { Label("Available", systemImage: "checkmark.circle") }
                    else { Text("Assistant unavailable").foregroundStyle(.secondary) }
                    Toggle("Enable assistant", isOn: $enabled)
                    Field("Service URL", text: $endpoint, keyboard: .URL).textInputAutocapitalization(.never)
                    Field("Model", text: $model).textInputAutocapitalization(.never)
                    SecureField(ai.object("user").flag("api_key_set") ? "Replace API key" : "API key", text: $key)
                    Button("Save assistant settings") {
                        books.perform {
                            var body: Object = [
                                "enabled": enabled ? NSNull() : false as Any,
                                "base_url": endpoint.isEmpty ? NSNull() : endpoint as Any,
                                "model": model.isEmpty ? NSNull() : model as Any
                            ]
                            if !key.isEmpty { body["api_key"] = key }
                            apply(try await books.request("/ai/settings", method: "PUT", body: body))
                            books.clearInsights()
                            key = ""
                            books.revision += 1
                        }
                    }
                    Button("Reset assistant settings", role: .destructive) { reset = true }
                } else { Button("Load assistant settings") { books.perform { try await reload() } } }
            }
        }
        .disabled(books.busy)
        .task { try? await reload() }
        .confirmationDialog("Reset assistant settings?", isPresented: $reset) {
            Button("Reset", role: .destructive) {
                books.perform {
                    apply(try await books.request("/ai/settings", method: "DELETE"))
                    books.clearInsights()
                    books.revision += 1
                }
            }
        }
    }

    private func reload() async throws { apply(try await books.request("/ai/settings")) }

    private func apply(_ value: Object) {
        ai = value
        let user = value.object("user")
        enabled = user["enabled"] as? Bool != false
        endpoint = user.text("base_url")
        model = user.text("model")
    }
}

struct AssistantPage: View {
    @Environment(Books.self) private var books
    @State private var messages: [Object] = []
    @State private var attachments: [Object] = []
    @State private var question = ""
    @State private var available = false
    @State private var working = false
    @State private var picking = false
    @State private var problem = ""
    @State private var progress = ""

    var body: some View {
        List {
            if !available {
                NavigationLink("Configure the assistant in Settings", value: Page("settings", "Settings"))
            } else {
                EachRow(messages) { message in
                    Section(message.text("role") == "user" ? "You" : "Assistant") {
                        Text(message.text("content")).textSelection(.enabled)
                        EachRow(message.rows("attachments")) { file in Text(file.text("name")).font(.caption) }
                    }
                }
                if working { ProgressView(progress.isEmpty ? "Waiting for the assistant" : progress) }
                if !problem.isEmpty { Text(problem).foregroundStyle(.red) }
                Section {
                    EachRow(attachments) { file in Text(file.text("name")).font(.caption) }
                    TextField("Ask about your books", text: $question, axis: .vertical)
                    Button("Attach file", systemImage: "paperclip") { picking = true }.disabled(attachments.count >= 4 || working)
                    Button("Send", systemImage: "arrow.up.circle") { send() }
                        .disabled(working || question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if !messages.isEmpty {
                        Button("New conversation") { messages = []; attachments = []; problem = "" }.disabled(working)
                    }
                }
            }
        }
        .task(id: books.revision) {
            do { available = try await books.request("/ai/settings").flag("available") }
            catch { problem = error.localizedDescription }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.data]) { result in
            books.perform {
                let url = try result.get()
                let data = try await readFile(url, limit: 6 * 1024 * 1024)
                let attachment = try await books.call("attachment", [
                    "filename": url.lastPathComponent, "content_base64": data.base64EncodedString()
                ]) as? Object ?? [:]
                attachments.append(attachment)
            }
        }
    }

    private func send() {
        var message: Object = ["role": "user", "content": question]
        if !attachments.isEmpty { message["attachments"] = attachments }
        messages.append(message)
        attachments = []
        question = ""
        problem = ""
        working = true
        let id = UUID().uuidString
        Task {
            let polling = Task {
                while !Task.isCancelled {
                    try await Task.sleep(for: .milliseconds(650))
                    let status = try? await books.request("/ai/chat/progress?id=\(id)")
                    if !Task.isCancelled { progress = status?.text("text") ?? "" }
                }
            }
            defer { working = false; progress = ""; polling.cancel() }
            do {
                let reply = try await books.request("/ai/chat", method: "POST", body: ["messages": messages, "stream_id": id])
                messages.append(reply.object("message"))
                books.revision += 1
            } catch {
                let failed = messages.removeLast()
                question = failed.text("content")
                attachments = failed.rows("attachments")
                problem = error.localizedDescription
            }
        }
    }
}

struct Insights: View {
    @Environment(Books.self) private var books
    let page: Page

    private var destination: String { page.view == "report" ? "reports" : page.view }
    private var items: [Object] {
        books.insights.filter { item in
            guard !books.dismissedInsights.contains(item.text("message")) else { return false }
            let link = item.object("link")
            switch destination {
            case "overview": return true
            case "register":
                switch link.text("page") {
                case "account", "import": return page.key.isEmpty || page.key == link.text("target")
                case "transaction": return page.key.isEmpty
                default: return false
                }
            default: return destination == link.text("page")
            }
        }
    }

    var body: some View {
        EachRow(Array(items.prefix(1))) { item in
            Section {
                Text(item.text("message"))
                let link = item.object("link")
                if link.text("page") == "transaction" {
                    Button("Open transaction") { books.edit(link.text("target")) }
                } else if destination == link.text("page") {
                    NavigationLink("Assistant", value: Page("assistant", "Assistant"))
                } else if let target = targetPage(link) {
                    NavigationLink("Open", value: target)
                }
                Button("Dismiss") { books.dismissedInsights.insert(item.text("message")) }
            }
        }
    }

    private func targetPage(_ link: Object) -> Page? {
        switch link.text("page") {
        case "account", "import": return Page("register", "Transactions", link.text("target"))
        case "funds": return Page("funds", "Funds")
        case "reports": return Page("report", "Cash flow", "cash_flow")
        default: return morePages.first { $0.view == link.text("page") }
        }
    }
}
