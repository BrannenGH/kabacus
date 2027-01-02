// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.content.Intent
import android.os.Build
import android.os.Bundle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import java.text.DecimalFormatSymbols
import java.time.LocalDate

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val dark = isSystemInDarkTheme()
            val colors = when {
                Build.VERSION.SDK_INT >= 31 && dark -> dynamicDarkColorScheme(this)
                Build.VERSION.SDK_INT >= 31 -> dynamicLightColorScheme(this)
                dark -> darkColorScheme(
                    primary = Color(0xFFD6ACCF), onPrimary = Color(0xFF18181B),
                    primaryContainer = Color(0xFF382839), onPrimaryContainer = Color(0xFFD6ACCF),
                    secondaryContainer = Color(0xFF382839), onSecondaryContainer = Color(0xFFD6ACCF),
                )
                else -> lightColorScheme(
                    primary = Color(0xFF633653), onPrimary = Color.White,
                    primaryContainer = Color(0xFFF2EAF1), onPrimaryContainer = Color(0xFF633653),
                    secondaryContainer = Color(0xFFF2EAF1), onSecondaryContainer = Color(0xFF633653),
                )
            }
            MaterialTheme(colorScheme = colors) { Kabacus(viewModel()) }
        }
    }
}

private enum class Destination(val view: String, val label: String) {
    Overview("overview", "Overview"), Accounts("accounts", "Accounts"),
    Funds("funds", "Satchels"), More("more", "More");

    @Composable
    fun NavigationIcon() = when (this) {
        Overview -> Icon(Icons.Default.Home, null)
        Accounts -> Icon(Icons.AutoMirrored.Filled.List, null)
        Funds -> SatchelIcon(Modifier.size(24.dp), LocalContentColor.current)
        More -> Icon(Icons.Default.MoreVert, null)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Kabacus(model: BooksModel) {
    val context = LocalContext.current
    val openFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
        if (it != null) model.import(it)
    }
    val saveFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) {
        if (it != null) model.export(it)
    }
    var newBook by rememberSaveable { mutableStateOf(false) }
    var connect by rememberSaveable { mutableStateOf(false) }
    var add by rememberSaveable { mutableStateOf(false) }
    val signedOut = model.auth in setOf("signed_out", "expired")
    val ready = model.book.isNotEmpty() && !signedOut
    val main = Destination.entries.firstOrNull { it.view == model.page.view }
    val showNavigation = ready && model.editor == null && model.statement == null
    BackHandler(model.editor != null || model.statement != null || (ready && main == null)) { model.back() }

    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(model.notice) {
        if (model.notice.isNotEmpty()) {
            snackbar.showSnackbar(model.notice)
            model.consumeNotice()
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 600.dp
        Scaffold(
            snackbarHost = { SnackbarHost(snackbar) },
            topBar = {
                TopAppBar(
                    title = { Text(when {
                        model.editor != null && ready -> model.editTitle
                        model.statement != null -> "Import statement"
                        ready && model.page.view == "funds" -> "Money I’ve Set Aside"
                        ready -> model.page.title
                        else -> "Kabacus"
                    }) },
                    navigationIcon = {
                        if (model.editor != null || model.statement != null || (ready && main == null)) {
                            IconButton(onClick = { model.back() }, enabled = !model.busy) {
                                Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back")
                            }
                        }
                    },
                    actions = {
                        if (showNavigation && model.page.view !in setOf("more", "settings")) {
                            IconButton(onClick = model::reload, enabled = !model.busy) {
                                Icon(Icons.Default.Refresh, "Refresh")
                            }
                        }
                    }
                )
            },
            bottomBar = {
                if (!wide && showNavigation) {
                    NavigationBar {
                        Destination.entries.forEach { dest ->
                            NavigationBarItem(
                                selected = main == dest, enabled = !model.busy,
                                onClick = { model.go(Page(dest.view, dest.label), root = true) },
                                icon = { dest.NavigationIcon() }, label = { Text(dest.label) }
                            )
                        }
                    }
                }
            },
            floatingActionButton = {
                if (showNavigation && (model.page.view == "register" ||
                        main in setOf(Destination.Overview, Destination.Accounts, Destination.Funds))) {
                    FloatingActionButton(onClick = { if (!model.busy) add = true }) {
                        Icon(Icons.Default.Add, "Add transaction")
                    }
                }
            }
        ) { insets ->
            Row(Modifier.fillMaxSize().padding(insets).imePadding()) {
                if (wide && showNavigation) {
                    NavigationRail {
                        NavigationRailItem(
                            selected = model.page.view == "assistant", enabled = !model.busy,
                            onClick = { model.go(Page("assistant", "Assistant"), root = true) },
                            icon = { Icon(Icons.Default.Info, null) }, label = { Text("Assistant") }
                        )
                        Destination.entries.forEach { dest ->
                            NavigationRailItem(
                                selected = main == dest, enabled = !model.busy,
                                onClick = { model.go(Page(dest.view, dest.label), root = true) },
                                icon = { dest.NavigationIcon() }, label = { Text(dest.label) }
                            )
                        }
                    }
                }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (model.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                    if (model.error.isNotEmpty()) {
                        Text(model.error, Modifier.padding(16.dp), color = MaterialTheme.colorScheme.error)
                    }
                    val draft = model.editor
                    val statement = model.statement
                    when {
                        statement != null && ready -> StatementReview(model, statement)
                        draft != null && ready -> Editor(model, draft)
                        !ready -> LazyColumn(
                            Modifier.widthIn(max = 720.dp).fillMaxWidth(),
                            contentPadding = PaddingValues(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            if (signedOut) {
                                item {
                                    Heading(model.book)
                                    Button(onClick = {
                                        model.signIn { context.startActivity(Intent(Intent.ACTION_VIEW, it)) }
                                    }, enabled = !model.busy) { Text("Sign in") }
                                    if (model.signingIn) {
                                        TextButton(onClick = model::cancelSignIn) { Text("Cancel sign-in") }
                                    }
                                    TextButton(onClick = model::close, enabled = !model.busy) { Text("Close books") }
                                }
                            } else {
                                item {
                                    Heading("Books")
                                    Button(onClick = { newBook = true }, enabled = !model.busy) { Text("New books") }
                                    OutlinedButton(onClick = { openFile.launch(arrayOf("*/*")) }, enabled = !model.busy) {
                                        Text("Import a Kabacus file")
                                    }
                                    TextButton(onClick = { connect = true }, enabled = !model.busy) { Text("Connect to a server") }
                                }
                                items(model.library()) { file ->
                                    // The SQLite file name is an internal storage ID.
                                    val title = model.libraryLabel(file)
                                    Entry(title, onClick = { model.open(file) })
                                }
                            }
                        }
                        else -> key(model.page) {
                            BookPage(model, saveCopy = { saveFile.launch("${model.book}.kabacus") })
                        }
                    }
                }
            }
        }
    }
    if (newBook) {
        var name by rememberSaveable { mutableStateOf("") }
        var currency by rememberSaveable { mutableStateOf("USD") }
        var account by rememberSaveable { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { newBook = false }, title = { Text("New books") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Field("Book name", name, { name = it })
                    Field("Currency code", currency, { currency = it })
                    Field("First bank account", account, { account = it })
                }
            },
            confirmButton = {
                Button(enabled = name.isNotBlank() && currency.isNotBlank() && account.isNotBlank(),
                    onClick = { newBook = false; model.create(name, currency, account) }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { newBook = false }) { Text("Cancel") } }
        )
    }
    if (connect) {
        var url by rememberSaveable { mutableStateOf("") }
        var certificate by rememberSaveable { mutableStateOf<String?>(null) }
        var certificateError by remember { mutableStateOf("") }
        val scope = rememberCoroutineScope()
        val pickCertificate = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null) scope.launch {
                try {
                    certificate = withContext(Dispatchers.IO) {
                        checkNotNull(context.contentResolver.openInputStream(uri)).use { input ->
                            val buffer = ByteArray(128 * 1024 + 1)
                            var size = 0
                            while (size < buffer.size) {
                                val read = input.read(buffer, size, buffer.size - size)
                                if (read < 0) break
                                size += read
                            }
                            val bytes = buffer.copyOf(size)
                            require(bytes.size <= 128 * 1024)
                            bytes.decodeToString().also { require(it.contains("-----BEGIN CERTIFICATE-----")) }
                        }
                    }
                    certificateError = ""
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (_: Exception) {
                    certificateError = "Choose a PEM certificate file."
                }
            }
        }
        AlertDialog(
            onDismissRequest = { connect = false }, title = { Text("Connect to a server") },
            text = {
                Column {
                    Field("HTTPS address", url, { url = it }, KeyboardType.Uri)
                    TextButton(onClick = { pickCertificate.launch(arrayOf("*/*")) }) { Text("Choose a private CA") }
                    if (certificate != null) TextButton(onClick = { certificate = null }) { Text("Remove private CA") }
                    if (certificateError.isNotEmpty()) Text(certificateError, color = MaterialTheme.colorScheme.error)
                }
            },
            confirmButton = {
                Button(enabled = url.isNotBlank(), onClick = { connect = false; model.connect(url, certificate) }) {
                    Text("Connect")
                }
            },
            dismissButton = { TextButton(onClick = { connect = false }) { Text("Cancel") } }
        )
    }
    if (add) {
        AlertDialog(
            onDismissRequest = { add = false }, title = { Text("Add") },
            text = {
                LazyColumn {
                    items(addActions) { (title, kind, mode) ->
                        TextButton(onClick = {
                            add = false
                            val draft = obj("kind" to kind, "date" to LocalDate.now().toString(), "mode" to mode)
                            val account = model.page.args.str("account").takeIf { model.page.view == "register" }.orEmpty()
                            val accountKind = model.pickers.firstOrNull { it.str("account") == account }?.str("kind")
                            when {
                                accountKind == "revolving-debt" && kind in setOf("card_purchase", "pay_card") ->
                                    draft.put("card", account)
                                accountKind == "money" && mode == "received" -> draft.put("to", account)
                                accountKind == "money" && mode in setOf("spent", "transfer") -> draft.put("from", account)
                                accountKind == "money" && kind == "set_aside" -> draft.put("from", account)
                                account.isNotEmpty() && kind == "simple" && mode.isEmpty() -> draft.put("from", account)
                            }
                            model.begin(title, draft)
                        }, modifier = Modifier.fillMaxWidth()) { Text(title) }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { add = false }) { Text("Cancel") } }
        )
    }
}

@Composable
internal fun Heading(text: String) = Text(text, style = MaterialTheme.typography.titleLarge)

@Composable
internal fun Entry(title: String, detail: String = "", amount: String = "", tone: String = "", onClick: (() -> Unit)? = null) {
    val content: @Composable () -> Unit = {
        ListItem(
            headlineContent = { Text(title) },
            supportingContent = if (detail.isEmpty()) null else ({ Text(detail) }),
            trailingContent = if (amount.isEmpty()) null else ({ Text(amount, color = toneColor(tone)) })
        )
    }
    if (onClick == null) content()
    else Surface(onClick = onClick, modifier = Modifier.fillMaxWidth(), content = content)
    HorizontalDivider()
}

@Composable
internal fun Field(label: String, value: String, update: (String) -> Unit, input: KeyboardType = KeyboardType.Text) {
    val commaDecimal = input == KeyboardType.Decimal && DecimalFormatSymbols.getInstance().decimalSeparator == ','
    OutlinedTextField(value, {
        update(if (commaDecimal && '.' !in it && it.count { digit -> digit == ',' } == 1) it.replace(',', '.') else it)
    }, label = { Text(label) }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = input), modifier = Modifier.fillMaxWidth())
}

/** Money in green and money out red: design/tokens.json balance_positive and balance_negative. */
@Composable
internal fun toneColor(tone: String): Color {
    val dark = isSystemInDarkTheme()
    return when (tone) {
        "pos" -> if (dark) Color(0xFF5FD38D) else Color(0xFF1A7340)
        "neg" -> if (dark) Color(0xFFFF7A6E) else Color(0xFFB03328)
        else -> Color.Unspecified
    }
}
