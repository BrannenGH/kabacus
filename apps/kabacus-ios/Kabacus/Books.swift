// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Foundation
import Observation

typealias Object = [String: Any]

extension Dictionary where Key == String, Value == Any {
    func text(_ key: String) -> String {
        self[key] as? String ?? (self[key] as? NSNumber)?.stringValue ?? ""
    }

    func object(_ key: String) -> Object { self[key] as? Object ?? [:] }
    func rows(_ key: String) -> [Object] { self[key] as? [Object] ?? [] }
    func flag(_ key: String) -> Bool { self[key] as? Bool ?? false }
    func money(_ key: String) -> String { object(key).text("text") }
}

struct BookError: LocalizedError {
    let message: String
    var expired = false
    var errorDescription: String? { message }
}

struct EditorRoute: Identifiable {
    let id = UUID()
    let title: String
    let draft: Object
}

@MainActor @Observable
final class Books {
    var name = ""
    var auth = ""
    var local = false
    var busy = false
    var error = ""
    var warning = ""
    var revision = 0
    private(set) var insights: [Object] = []
    var dismissedInsights: Set<String> = []
    private var insightSession = UUID()
    private var checkingInsights = false
    var editor: EditorRoute?
    var importedStatement: StatementFile?
    private var restored = false

    private let defaults = UserDefaults.standard
    private let lastBookKey = "kabacus.lastBook"
    private let lastServerKey = "kabacus.lastServer"
    private let certificateKey = "kabacus.serverCertificate"

    var library: [URL] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory,
            includingPropertiesForKeys: [.contentModificationDateKey], options: .skipsHiddenFiles)) ?? []
        return files.filter { $0.pathExtension == "kabacus" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private var directory: URL {
        #if DEBUG
        if let id = ProcessInfo.processInfo.environment["KABACUS_TEST_LIBRARY"] {
            return URL.cachesDirectory.appending(path: id, directoryHint: .isDirectory)
        }
        #endif
        return URL.applicationSupportDirectory.appending(path: "Books", directoryHint: .isDirectory)
    }

    func call(_ op: String, _ args: Object = [:]) async throws -> Any {
        var input = args
        input["op"] = op
        input["cache_dir"] = URL.cachesDirectory.path
        let bytes = try JSONSerialization.data(withJSONObject: input)
        let reply = try await Task.detached(priority: .userInitiated) {
            try FileManager.default.createDirectory(at: .cachesDirectory, withIntermediateDirectories: true)
            let request = String(decoding: bytes, as: UTF8.self)
            guard let pointer = request.withCString({ kabacus_exchange($0) }) else {
                throw BookError(message: "The books did not reply.")
            }
            defer { kabacus_free_reply(pointer) }
            return Data(String(cString: pointer).utf8)
        }.value
        let envelope = try JSONSerialization.jsonObject(with: reply) as? Object ?? [:]
        if let message = envelope["error"] as? String {
            if envelope.flag("expired") { auth = "expired" }
            throw BookError(message: message, expired: envelope.flag("expired"))
        }
        return envelope["value"] ?? NSNull()
    }

    func request(_ path: String, method: String = "GET", body: Object? = nil, head: String? = nil) async throws -> Object {
        var request: Object = ["path": path, "method": method]
        request["body"] = body
        request["head"] = head
        return try await call("request", ["request": request]) as? Object ?? [:]
    }

    func loadInsights() async {
        guard !checkingInsights else { return }
        let session = insightSession
        checkingInsights = true
        defer { if session == insightSession { checkingInsights = false } }
        do {
            let settings = try await request("/ai/settings")
            guard session == insightSession else { return }
            guard settings.flag("available") else { insights = []; return }
            let result = try await request("/ai/insights?language=\(escaped(Locale.current.identifier))")
            if session == insightSession { insights = result.rows("insights") }
        } catch {
            // Keep the last suggestions if a check fails.
        }
    }

    func clearInsights() {
        insightSession = UUID()
        checkingInsights = false
        insights = []
    }

    func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = ""
        Task {
            defer { busy = false }
            do { try await operation() }
            catch { self.error = error.localizedDescription }
        }
    }

    func restore() {
        guard !restored else { return }
        restored = true
        #if DEBUG
        if ProcessInfo.processInfo.environment["KABACUS_TEST_LIBRARY"] != nil { return }
        #endif
        if let last = defaults.string(forKey: lastBookKey), let file = library.first(where: { $0.lastPathComponent == last }) {
            open(file)
        } else if let server = defaults.string(forKey: lastServerKey) {
            connect(url: server, certificate: defaults.string(forKey: certificateKey) ?? "")
        }
    }

    private func useLocal(_ result: Any, file: URL) {
        defaults.set(file.lastPathComponent, forKey: lastBookKey)
        defaults.removeObject(forKey: lastServerKey)
        defaults.removeObject(forKey: certificateKey)
        clearInsights()
        dismissedInsights = []
        name = (result as? Object ?? [:]).text("name")
        local = true
        auth = "local"
        warning = ""
        revision += 1
    }

    func open(_ url: URL) {
        perform { self.useLocal(try await self.call("open", ["path": url.path]), file: url) }
    }

    func create(name: String, currency: String, account: String) {
        perform {
            let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
            let bank = account.trimmingCharacters(in: .whitespacesAndNewlines)
            let url = try self.newLocation(title)
            self.useLocal(try await self.call("create", [
                "path": url.path, "name": title, "currency": currency.trimmingCharacters(in: .whitespacesAndNewlines),
                "account": bank.hasPrefix("assets:") ? bank : "assets:bank:\(bank)"
            ]), file: url)
        }
    }

    func importBook(_ source: URL) {
        perform {
            let target = try self.newLocation(source.deletingPathExtension().lastPathComponent)
            try await Task.detached(priority: .userInitiated) {
                let access = source.startAccessingSecurityScopedResource()
                defer { if access { source.stopAccessingSecurityScopedResource() } }
                var coordinationError: NSError?
                var copied: Result<Void, Error>?
                NSFileCoordinator().coordinate(readingItemAt: source, options: [], error: &coordinationError) {
                    url in copied = Result { try FileManager.default.copyItem(at: url, to: target) }
                }
                if let coordinationError { throw coordinationError }
                guard let copied else { throw BookError(message: "Could not read the selected file.") }
                try copied.get()
            }.value
            do { self.useLocal(try await self.call("open", ["path": target.path]), file: target) }
            catch {
                try? FileManager.default.removeItem(at: target)
                throw error
            }
        }
    }

    private func newLocation(_ name: String) throws -> URL {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let safeName = name.replacingOccurrences(of: "/", with: "–").trimmingCharacters(in: .whitespacesAndNewlines)
        let prefix = safeName.isEmpty || safeName.hasPrefix(".") ? "Books" : safeName
        var url = directory.appending(path: prefix).appendingPathExtension("kabacus")
        if FileManager.default.fileExists(atPath: url.path) {
            url = directory.appending(path: "\(prefix) \(UUID().uuidString.prefix(8))").appendingPathExtension("kabacus")
        }
        return url
    }

    func connect(url: String, certificate: String) {
        perform {
            var args: Object = ["url": url]
            if !certificate.isEmpty { args["ca"] = certificate }
            let result = try await self.call("connect", args)
            self.defaults.removeObject(forKey: self.lastBookKey)
            self.defaults.set(url, forKey: self.lastServerKey)
            self.defaults.set(certificate, forKey: self.certificateKey)
            self.name = URL(string: url)?.host ?? url
            self.local = false
            self.useAuth(result)
        }
    }

    func useAuth(_ result: Any) {
        let data = result as? Object ?? [:]
        clearInsights()
        dismissedInsights = []
        auth = data.text("status")
        warning = data.text("warning")
        revision += 1
    }

    func close() {
        perform {
            _ = try await self.call("close")
            self.defaults.removeObject(forKey: self.lastBookKey)
            self.defaults.removeObject(forKey: self.lastServerKey)
            self.defaults.removeObject(forKey: self.certificateKey)
            self.clearInsights()
            self.dismissedInsights = []
            self.name = ""
            self.auth = ""
            self.warning = ""
            self.editor = nil
            self.importedStatement = nil
        }
    }

    func edit(_ id: String) {
        perform {
            let draft = try await self.call("edit", ["id": id]) as? Object ?? [:]
            self.editor = EditorRoute(title: "Edit transaction", draft: draft)
        }
    }

    func begin(_ title: String, _ kind: String, _ args: Object = [:]) {
        var draft: Object = ["kind": kind, "date": today]
        draft.merge(args) { _, value in value }
        editor = EditorRoute(title: title, draft: draft)
    }
}

var today: String {
    let parts = Calendar(identifier: .iso8601).dateComponents([.year, .month, .day], from: .now)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
}

func escaped(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? ""
}
