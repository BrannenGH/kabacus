// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.app.Application
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal fun obj(vararg fields: Pair<String, Any?>) = JSONObject(mapOf(*fields))
internal fun JSONObject.str(key: String): String = optString(key, "").takeUnless { isNull(key) }.orEmpty()
internal fun JSONObject.rows(key: String): List<JSONObject> = optJSONArray(key)?.let { array ->
    List(array.length()) { array.optJSONObject(it) }.filterNotNull()
}.orEmpty()
internal fun JSONObject.money(key: String): String = optJSONObject(key)?.str("text").orEmpty()

internal class BooksFailure(message: String, val expired: Boolean) : IllegalStateException(message)

internal object NativeBooks {
    init { System.loadLibrary("kabacus_android") }
    private external fun exchange(input: ByteArray, secrets: SignInSecrets): ByteArray

    fun run(secrets: SignInSecrets, op: String, vararg fields: Pair<String, Any?>): Any {
        val reply = JSONObject(exchange(obj("op" to op, "cache_dir" to secrets.cacheDirectory, *fields).toString().encodeToByteArray(), secrets).decodeToString())
        if (reply.has("error")) throw BooksFailure(reply.str("error"), reply.optBoolean("expired"))
        return reply.get("value")
    }
}

internal data class Page(val view: String, val title: String, val args: JSONObject = JSONObject())

internal class BooksModel(private val app: Application) : AndroidViewModel(app) {
    private val secrets = SignInSecrets(app)
    private val directory = File(app.filesDir, "books").apply { mkdirs() }
    private val settings = app.getSharedPreferences("workspace", 0)
    val ai = Assistant(viewModelScope, { method, path, body -> request(method, path, body) }, ::readAttachment)
    var book by mutableStateOf("")
        private set
    var local by mutableStateOf(false)
        private set
    var signingIn by mutableStateOf(false)
        private set
    var auth by mutableStateOf("")
        private set
    var page by mutableStateOf(Page("overview", "Overview"))
        private set
    var data by mutableStateOf<Any?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var notice by mutableStateOf("")
        private set
    fun consumeNotice() { notice = "" }
    var error by mutableStateOf("")
        private set
    var editor by mutableStateOf<JSONObject?>(null)
    var reconciliation by mutableStateOf<JSONObject?>(null)
        private set
    var preview by mutableStateOf<JSONObject?>(null)
        private set
    var editTitle by mutableStateOf("")
    private var previewDraft: JSONObject? = null
    var bankAccounts by mutableStateOf(JSONObject())
        private set
    var bankReview by mutableStateOf<JSONObject?>(null)
        private set
    private var bankHead = ""
    private var bankPending = false
    var bankChanges by mutableStateOf(false)
        private set
    var bankDecisions by mutableStateOf(JSONObject())
        private set
    var bankStarts by mutableStateOf(JSONObject())
        private set
    var bankConfirmation by mutableStateOf<JSONObject?>(null)
        private set
    var statement by mutableStateOf<StatementImport?>(null)
        private set
    var pickers by mutableStateOf<List<JSONObject>>(emptyList())
        private set
    var showAllAccounts by mutableStateOf(settings.getBoolean("showAllAccounts", false))
        private set
    private val history = ArrayDeque<Page>()

    fun showAllAccounts(show: Boolean) {
        showAllAccounts = show
        settings.edit().putBoolean("showAllAccounts", show).apply()
    }

    init {
        val file = settings.getString("path", null)?.let(directory::resolve)?.takeIf(File::isFile)
        if (file != null) open(file)
        else settings.getString("server", null)?.let { connect(it, settings.getString("ca", null)) }
    }

    fun libraryLabel(file: File) = settings.getString("label:${file.name}", null) ?: "Kabacus books"

    fun library(): List<File> = directory.listFiles { file -> file.extension == "kabacus" }
        ?.sortedByDescending { it.lastModified() }.orEmpty()

    private fun job(block: suspend () -> Unit) {
        if (busy) return
        error = ""
        notice = ""
        busy = true
        viewModelScope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is BooksFailure && e.expired) auth = "expired"
                error = e.message ?: "Kabacus could not complete the operation."
            } finally {
                busy = false
            }
        }
    }

    private suspend fun call(op: String, vararg fields: Pair<String, Any?>) =
        withContext(Dispatchers.IO) { NativeBooks.run(secrets, op, *fields) }

    private suspend fun localOpened(file: File, result: JSONObject) {
        settings.edit().remove("server").remove("ca").putString("path", file.name).putString("label:${file.name}", result.str("name")).apply()
        book = result.str("name")
        local = true
        auth = "local"
        resetPage()
        refresh()
    }

    private fun resetPage() {
        history.clear()
        page = Page("overview", "Overview")
        data = null
        pickers = emptyList()
        bankAccounts = JSONObject()
        dismissBankReview()
        bankConfirmation = null
        ai.reset()
    }

    fun open(file: File) = job {
        localOpened(file, call("open", "path" to file.absolutePath) as JSONObject)
    }

    fun create(name: String, currency: String, account: String) = job {
        require(name.isNotBlank()) { "Enter a name for the books." }
        val file = directory.resolve("${UUID.randomUUID()}.kabacus")
        val result = call("create", "path" to file.absolutePath, "name" to name.trim(),
            "currency" to currency.trim(), "account" to account.trim().let { if (it.startsWith("assets:")) it else "assets:bank:$it" }) as JSONObject
        localOpened(file, result)
    }

    fun import(uri: Uri) = job {
        val file = directory.resolve("${UUID.randomUUID()}.kabacus")
        val result = try {
            withContext(Dispatchers.IO) {
                val input = checkNotNull(app.contentResolver.openInputStream(uri))
                input.use { source -> file.outputStream().use { source.copyTo(it) } }
            }
            call("open", "path" to file.absolutePath) as JSONObject
        } catch (e: Exception) {
            file.delete()
            throw e
        }
        localOpened(file, result)
    }

    fun export(uri: Uri) = job {
        withContext(Dispatchers.IO) {
            val file = File(app.cacheDir, "${UUID.randomUUID()}.kabacus")
            try {
                NativeBooks.run(secrets, "copy", "path" to file.absolutePath)
                val output = checkNotNull(app.contentResolver.openOutputStream(uri, "w"))
                output.use { target -> file.inputStream().use { it.copyTo(target) } }
            } finally {
                file.delete()
            }
        }
        notice = "Copy saved"
    }

    fun connect(url: String, certificate: String? = null) = job {
        val address = url.trim()
        val result = call("connect", "url" to address, "ca" to certificate) as JSONObject
        settings.edit().remove("path").putString("server", address).putString("ca", certificate).apply()
        book = Uri.parse(address).host ?: address
        local = false
        auth = result.str("status")
        resetPage()
        if (auth == "off" || auth == "signed_in") refresh()
    }

    fun signIn(launch: (Uri) -> Unit) = job {
        val url = Uri.parse(call("sign_in") as String)
        signingIn = true
        try {
            launch(url)
            auth = (call("finish_sign_in") as JSONObject).str("status")
            if (auth == "signed_in") refresh()
        } finally {
            signingIn = false
        }
    }

    fun cancelSignIn() {
        viewModelScope.launch { call("cancel_sign_in") }
    }

    fun signOut() = job {
        val state = call("sign_out") as JSONObject
        auth = state.str("status")
        error = state.str("warning")
        resetPage()
    }

    fun close() = job {
        call("close")
        settings.edit().remove("path").remove("server").remove("ca").apply()
        book = ""
        local = false
        auth = ""
        resetPage()
    }

    fun go(target: Page, root: Boolean = false) = job {
        if (root) history.clear() else history.addLast(page)
        page = target
        data = null
        refresh()
    }

    fun back(): Boolean {
        if (busy) return true
        if (preview != null) {
            if (editor?.optJSONObject("operation")?.str("action") == "keep_satchels") editor = null
            preview = null
            previewDraft = null
        } else if (editor != null) {
            editor = null
        } else if (statement != null) {
            statement = null
        } else if (history.isNotEmpty()) {
            job {
                page = history.removeLast()
                data = null
                refresh()
            }
        } else return false
        return true
    }

    private suspend fun refresh() {
        if (page.view in setOf("more", "settings", "assistant")) return
        if (page.view == "overview") ai.loadInsights()
        if (page.view == "bank") {
            data = request("GET", "/simplefin/connection")
            loadPickers()
            return
        }
        if (page.view == "register") loadPickers()
        data = call("load", "view" to if (page.view == "funds") "funds_summary" else page.view, "args" to page.args)
    }

    fun filter(target: Page) = job {
        page = target
        data = null
        refresh()
    }

    fun reload() = job { refresh() }

    var units by mutableStateOf(JSONObject())
        private set
    var holdings by mutableStateOf(JSONObject())
        private set
    private var unitHead = ""

    fun readUnits() = job { readUnitData() }
    private suspend fun readUnitData() {
        unitHead = call("head") as String
        units = request("GET", "/commodity")
        holdings = request("GET", "/reports/balance-sheet")
    }

    fun saveUnit(body: JSONObject) = job {
        request("POST", "/commodity", body, unitHead)
        readUnitData()
    }

    private suspend fun request(method: String, path: String, body: JSONObject? = null, head: String? = null) =
        call("request", "request" to obj("method" to method, "path" to path, "body" to body, "head" to head)) as JSONObject

    fun reviewConnection(token: String) = job {
        bankConfirmation = request("PUT", "/simplefin/connection", obj("token" to token.trim(), "dry_run" to true))
    }

    fun connectBank(token: String) = job {
        val reviewed = checkNotNull(bankConfirmation)
        bankConfirmation = null
        bankAccounts = request("PUT", "/simplefin/connection", obj("token" to token.trim(),
            "dry_run" to false, "replace" to reviewed.optBoolean("connected")))
        refresh()
    }

    fun clearBankConfirmation() { bankConfirmation = null }

    fun disconnectBank() = job {
        request("DELETE", "/simplefin/connection")
        bankAccounts = JSONObject()
        bankReview = null
        refresh()
    }

    fun listBankAccounts() = job {
        bankAccounts = request("GET", "/simplefin/accounts?refresh=true")
        refresh()
    }

    fun linkBank(account: JSONObject, target: String, create: String? = null) = job {
        val head = call("head") as String
        val path = target.ifEmpty { account.str("linked") }
        require(path.isNotEmpty())
        val remote = if (target.isEmpty()) null else obj("conn_id" to account.str("conn_id"), "id" to account.str("id"))
        request("PUT", "/accounts/${Uri.encode(path)}/simplefin-link", obj("remote" to remote, "create" to create), head)
        bankAccounts = request("GET", "/simplefin/accounts")
        refresh()
    }

    private fun bankOptions(dryRun: Boolean, snapshot: String?) = obj(
        "dry_run" to dryRun, "pending" to bankPending, "limit" to 100,
        "snapshot" to snapshot, "decisions" to bankDecisions, "starts" to bankStarts,
    )

    fun reviewBank(pending: Boolean) = job {
        val head = call("head") as String
        bankPending = pending
        val snapshot = bankReview?.str("snapshot")?.takeIf { bankHead == head && it.isNotEmpty() }
        bankReview = request("POST", "/simplefin/sync", bankOptions(true, snapshot), head)
        bankHead = head
        bankChanges = false
    }

    fun decideBank(account: String, row: JSONObject, action: String) {
        val id = row.str("import_id")
        val decisions = bankDecisions.rows(account).filterNot { it.str("import_id") == id } + importDecision(id, action)
        bankDecisions = JSONObject(bankDecisions.toString()).put(account, org.json.JSONArray(decisions))
        bankChanges = true
    }

    fun startBank(account: String, start: String) {
        bankStarts = JSONObject(bankStarts.toString()).apply {
            if (start.isEmpty()) remove(account) else put(account, start)
        }
        bankDecisions = JSONObject(bankDecisions.toString()).apply { remove(account) }
        bankHead = ""
        bankChanges = true
    }

    fun dismissBankReview() {
        bankReview = null
        bankChanges = false
        bankDecisions = JSONObject()
        bankStarts = JSONObject()
    }

    fun saveBank() = job {
        val result = checkNotNull(bankReview)
        require(!bankChanges) { "Review the sync again before saving." }
        bankChanges = true
        request("POST", "/simplefin/sync", bankOptions(false, result.str("snapshot")), bankHead)
        dismissBankReview()
        refresh()
        notice = "Bank transactions imported"
    }

    fun readStatement(uri: Uri, account: String) = job {
        val limit = (call("import_limit") as Number).toInt()
        val body = withContext(Dispatchers.IO) {
            val resolver = app.contentResolver
            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null }.orEmpty()
            val format = name.substringAfterLast('.', "").lowercase()
            require(format in setOf("csv", "ofx", "qfx")) { "Choose a CSV, OFX or QFX statement." }
            val bytes = checkNotNull(resolver.openInputStream(uri)).use { input ->
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    require(output.size() + read <= limit) { "The statement exceeds the import limit." }
                    output.write(buffer, 0, read)
                }
                output.toByteArray()
            }
            obj("format" to format, "filename" to name, "content_base64" to Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
        val state = StatementImport(account, body)
        statement = state
        previewStatement(state)
    }

    /** A file for the assistant's chat, made by the shared libraries: text, or an image as base64. */
    private suspend fun readAttachment(uri: Uri): JSONObject {
        val (name, bytes) = withContext(Dispatchers.IO) {
            val resolver = app.contentResolver
            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null }.orEmpty()
            name to checkNotNull(resolver.openInputStream(uri)).use { input ->
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    require(output.size() + read <= 6 * 1024 * 1024) { "$name is too large to attach." }
                    output.write(buffer, 0, read)
                }
                output.toByteArray()
            }
        }
        return call("attachment", "filename" to name, "content_base64" to Base64.encodeToString(bytes, Base64.NO_WRAP)) as JSONObject
    }

    private suspend fun previewStatement(state: StatementImport) {
        val body = JSONObject(state.body.toString()).put("dry_run", true)
        val head = call("head") as String
        val result = call("statement_import", "account" to state.account, "head" to head, "body" to body) as JSONObject
        if (!result.has("commodities")) {
            val declared = request("GET", "/commodity").rows("commodities").map { it.str("symbol") }
            result.put("commodities", JSONArray(declared))
        }
        statement = state.copy(head = head, result = result, approved = "")
    }

    fun updateStatement(state: StatementImport) {
        statement = state.copy(head = "")
    }

    fun reviewStatement() = job { previewStatement(checkNotNull(statement)) }

    fun approveUnit(symbol: String) {
        statement = statement?.copy(approved = symbol)
    }

    fun saveStatement() = job {
        val state = checkNotNull(statement)
        require(state.head.isNotEmpty()) { "Review the statement again before saving." }
        val body = JSONObject(state.body.toString()).put("dry_run", false)
        if (state.approved.isNotEmpty()) body.put("approve_commodity", state.approved)
        statement = state.copy(head = "")
        call("statement_import", "account" to state.account, "head" to state.head, "body" to body)
        statement = null
        refresh()
        notice = "Statement imported"
    }

    private suspend fun loadPickers() {
        pickers = (call("load", "view" to "picker") as JSONObject).rows("accounts")
    }

    fun begin(title: String, draft: JSONObject) = job {
        loadPickers()
        editTitle = title
        reconciliation = null
        editor = draft
    }

    fun edit(id: String) = job {
        val draft = call("edit", "id" to id) as JSONObject
        loadPickers()
        editTitle = "Edit transaction"
        reconciliation = null
        editor = draft
    }

    fun check(draft: JSONObject) = job {
        val keeping = draft.optJSONObject("operation")?.str("action") == "keep_satchels"
        if (!keeping) editor = draft
        reconciliation = null
        if (draft.str("kind") == "reconcile") {
            val result = call("load", "view" to "reconcile", "args" to draft) as JSONObject
            if (!result.optBoolean("matched")) {
                reconciliation = result
                return@job
            }
        }
        val result = call("preview", "draft" to draft) as JSONObject
        if (keeping) {
            editTitle = "Satchels"
            editor = draft
        }
        previewDraft = draft
        preview = result
    }

    fun save() = job {
        val draft = checkNotNull(previewDraft)
        val head = checkNotNull(preview).str("head")
        preview = null
        previewDraft = null
        if (draft.optJSONObject("operation")?.str("action") == "keep_satchels") editor = null
        call("commit", "draft" to draft, "head" to head)
        editor = null
        refresh()
        notice = "Saved"
    }
}
