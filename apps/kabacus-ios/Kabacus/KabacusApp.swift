// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import SwiftUI
import UniformTypeIdentifiers
import SafariServices

@main @MainActor
struct KabacusApp: App {
    @State private var books = Books()
    @Environment(\.colorScheme) private var colorScheme

    var body: some Scene {
        WindowGroup {
            Group {
                if ["local", "off", "signed_in"].contains(books.auth) {
                    Workspace()
                } else {
                    Welcome()
                }
            }
            .tint(colorScheme == .dark
                  ? Color(red: 214.0 / 255, green: 172.0 / 255, blue: 207.0 / 255)
                  : Color(red: 99.0 / 255, green: 54.0 / 255, blue: 83.0 / 255))
            .environment(books)
            .task { books.restore() }
            .alert("Kabacus", isPresented: Binding(
                get: { !books.error.isEmpty },
                set: { if !$0 { books.error = "" } }
            )) {
                Button("OK") { books.error = "" }
            } message: {
                Text(books.error)
            }
        }
    }
}

struct Welcome: View {
    @Environment(Books.self) private var books
    @State private var importing = false
    @State private var creating = false
    @State private var connecting = false
    @State private var name = ""
    @State private var currency = "USD"
    @State private var account = "assets:bank:checking"
    @State private var url = ""
    @State private var ca = ""
    @State private var pickingCertificate = false
    @State private var signingIn = false
    @State private var browser: SignInPage?

    var body: some View {
        NavigationStack {
            List {
                if !books.name.isEmpty {
                    Section(books.name) {
                        if !books.warning.isEmpty { Text(books.warning) }
                        if books.auth == "expired" { Text("Your sign-in expired.") }
                        Button("Sign in") { signIn() }.disabled(signingIn)
                        if signingIn {
                            ProgressView("Waiting for sign-in")
                            Button("Cancel sign-in") {
                                Task { _ = try? await books.call("cancel_sign_in") }
                            }
                        } else {
                            Button("Disconnect") { books.close() }
                        }
                    }
                } else {
                    Section("On this device") {
                        ForEach(books.library, id: \.self) { file in
                            Button { books.open(file) } label: {
                                Label(file.deletingPathExtension().lastPathComponent, systemImage: "book.closed")
                            }
                        }
                        Button { creating = true } label: { Label("New books", systemImage: "plus") }
                        Button { importing = true } label: { Label("Open from Files", systemImage: "folder") }
                    }
                    Section("Server books") {
                        Button { connecting = true } label: { Label("Connect to a server", systemImage: "server.rack") }
                    }
                }
                if books.busy && !signingIn { ProgressView() }
            }
            .navigationTitle("Kabacus")
            .disabled(books.busy && !signingIn)
            .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
                do { books.importBook(try result.get()) }
                catch { books.error = error.localizedDescription }
            }
            .sheet(item: $browser, onDismiss: {
                if signingIn { Task { _ = try? await books.call("cancel_sign_in") } }
            }) { page in
                SignInBrowser(url: page.url).ignoresSafeArea()
            }
            .sheet(isPresented: $creating) {
                NavigationStack {
                    Form {
                        Field("Name", text: $name)
                        Field("Currency code", text: $currency)
                        Field("First bank account", text: $account)
                    }
                    .navigationTitle("New books")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { creating = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Create") {
                                creating = false
                                books.create(name: name, currency: currency, account: account)
                            }
                            .disabled([name, currency, account].contains { $0.trimmingCharacters(in: .whitespaces).isEmpty })
                        }
                    }
                }
            }
            .sheet(isPresented: $connecting) {
                NavigationStack {
                    Form {
                        Field("Server URL", text: $url).textInputAutocapitalization(.never).keyboardType(.URL)
                        Button(ca.isEmpty ? "Choose a private CA" : "Replace private CA") { pickingCertificate = true }
                        if !ca.isEmpty { Button("Remove private CA") { ca = "" } }
                    }
                    .navigationTitle("Connect to a server")
                    .fileImporter(isPresented: $pickingCertificate, allowedContentTypes: [.data]) { result in
                        Task {
                            do {
                                let data = try await readFile(result.get(), limit: 256 * 1024)
                                guard let pem = String(data: data, encoding: .utf8), pem.contains("BEGIN CERTIFICATE") else {
                                    throw BookError(message: "Choose a PEM certificate.")
                                }
                                ca = pem
                            } catch { books.error = error.localizedDescription }
                        }
                    }
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { connecting = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Connect") {
                                connecting = false
                                books.connect(url: url.trimmingCharacters(in: .whitespacesAndNewlines), certificate: ca)
                            }.disabled(url.isEmpty)
                        }
                    }
                }
            }
        }
    }

    private func signIn() {
        signingIn = true
        books.perform {
            defer { signingIn = false; browser = nil }
            guard let text = try await books.call("sign_in") as? String, let url = URL(string: text) else {
                throw BookError(message: "The sign-in link is unavailable.")
            }
            browser = SignInPage(url: url)
            books.useAuth(try await books.call("finish_sign_in"))
        }
    }
}

struct Field: View {
    let title: String
    @Binding var text: String
    var keyboard: UIKeyboardType = .default

    init(_ title: String, text: Binding<String>, keyboard: UIKeyboardType = .default) {
        self.title = title
        self._text = text
        self.keyboard = keyboard
    }

    private var input: Binding<String> {
        guard [.decimalPad, .numbersAndPunctuation].contains(keyboard),
              let separator = Locale.current.decimalSeparator, separator != "." else { return $text }
        return Binding(
            get: { text.replacingOccurrences(of: ".", with: separator) },
            set: { text = $0.replacingOccurrences(of: separator, with: ".") }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.subheadline).foregroundStyle(.secondary).accessibilityHidden(true)
            TextField(title, text: input)
                .keyboardType(keyboard)
                .accessibilityLabel(title)
        }
    }
}

private struct SignInPage: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct SignInBrowser: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
