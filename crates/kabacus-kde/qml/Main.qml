// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Kabacus: one convergent Kirigami UI for phone, tablet and desktop.
// Wide (≥ 1200 px): the drawer is pinned and pages sit side by side.
// Medium (tablets): the drawer collapses to an icon rail. Narrow (< 600 px): bottom
// tabs and a floating Add button; dialogs become pages.
pragma ComponentBehavior: Bound
import QtQuick
import QtCore as Core
import QtQml.Models
import QtQuick.Controls as Controls
import QtQuick.Layouts
import Qt.labs.platform as Labs
import QtQuick.Dialogs as Dialogs
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ApplicationWindow {
    id: root
    title: deployment ? deployment.name : hasBooks && destinationTitle ? destinationTitle + " — Kabacus" : "Kabacus"
    property var initialState: null
    property string windowId: initialState ? initialState.id : "window-" + Date.now() + "-" + Math.floor(Math.random() * 100000)
    property var bookSource: null
    property string selectedAccount: initialState ? initialState.account || "" : ""
    property string selectedRow: initialState ? initialState.selected || "" : ""
    property bool ready: false
    property bool allowClose: false
    property bool explicitClose: false
    property var recentBooks: []
    property var agent: ({})
    readonly property var connection: JSON.parse(ledger.settingsJson())
    readonly property var deployment: JSON.parse(ledger.deploymentJson())
    readonly property bool hasBooks: deployment ? auth.status === "signed_in" : bookSource !== null || connection.socket_path !== ""
    onHasBooksChanged: {
        if (!ready || !deployment) return
        while (pageStack.layers.depth > 1) pageStack.layers.pop()
        current = "Overview"
        pageStack.clear()
        pageStack.push(hasBooks ? overviewPage : welcomePage)
        if (hasBooks) {
            const workspace = JSON.parse(ledger.workspaceJson())
            startControl(workspace, workspace.windows.find(w => w.id === windowId))
        }
    }
    function remember() {
        if (!ready || !bookSource) return
        ledger.rememberWindow(JSON.stringify({ id: windowId, source: bookSource, page: current, account: selectedAccount, selected: selectedRow, width: Math.round(width), height: Math.round(height) }))
        if (!deployment) recentBooks = JSON.parse(ledger.workspaceJson()).recent || []
    }
    function newWindow(source) {
        if (deployment) return
        if (source && WindowManager.focus(source, root)) return
        WindowManager.create({ id: "window-" + Date.now(), source: source || null, page: "Overview", account: "", selected: "", width: defaultWidth, height: defaultHeight })
    }
    function openSource(source) {
        if (deployment) return
        source = Object.assign({}, source)
        if (source.kind === "local") source.path = ledger.canonicalBooksPath(source.path)
        if (WindowManager.focus(source, root)) return
        let error = ""
        if (source.kind === "local") error = ledger.openBooks(source.path)
        else error = ledger.saveSettings("remote", "", source.url, source.private_ca || "")
        if (error !== "") { showPassiveNotification(error, "long"); return }
        if (source.kind === "local") { const info = JSON.parse(ledger.localBooksInfo()); if (info && info.name) source.name = info.name }
        while (pageStack.layers.depth > 1) pageStack.layers.pop()
        bookSource = source
        if (active) WindowManager.lastActive = root
        current = "Overview"
        pageStack.clear(); pageStack.push(overviewPage)
        remember()
    }
    function newBooks() { if (!deployment) { saveDialog.mode = "new"; saveDialog.open() } }
    function openBooks() { if (!deployment) openDialog.open() }
    function saveCopy() { if (!deployment) { saveDialog.mode = "copy"; saveDialog.open() } }
    function openBooksSheet() { if (!deployment) booksSheet.open() }
    function connectServer() { if (!deployment) connectDialog.open() }
    function closeWindow() { runFileAction(function() { explicitClose = true; ledger.forgetWindow(windowId); root.close() }) }
    function runFileAction(action) {
        if (unsavedForm() !== null) { discardDialog.pendingAction = action; discardDialog.open() }
        else action()
    }
    function localPath(url) { return decodeURIComponent(url.toString().replace(/^file:\/\//, "")) }
    onCurrentChanged: remember()
    onSelectedAccountChanged: remember()
    onSelectedRowChanged: remember()
    onClosing: function(close) {
        if (!allowClose && unsavedForm() !== null) { close.accepted = false; runFileAction(function() { allowClose = true; root.close() }); return }
        remember()
        if (explicitClose || WindowManager.windows.length > 1) ledger.forgetWindow(windowId)
        WindowManager.remove(root)
    }
    // A language written right to left mirrors everything: layouts,
    // alignment, the drawers. The catalog says which way its language is
    // written, the same message translation.rs sets Qt's layout direction
    // from (qmllint doesn't know Qt.application.layoutDirection). Pages
    // read their inherited LayoutMirroring.enabled.
    readonly property bool rightToLeft: i18nc("Which way this language is written: translate as RTL if right to left, LTR otherwise", "LTR") === "RTL"
    LayoutMirroring.enabled: rightToLeft
    LayoutMirroring.childrenInherit: true
    // `--size=WxH` opens the window at that size (the GUI e2e tests run the
    // phone, tablet and desktop sizes this way).
    readonly property var requestedSize: {
        const arg = Qt.application.arguments.find(a => a.startsWith("--size="))
        return arg ? arg.slice(7).split("x").map(Number) : null
    }
    readonly property int defaultWidth: Kirigami.Units.gridUnit * 71
    readonly property int defaultHeight: Kirigami.Units.gridUnit * 44
    width: requestedSize ? requestedSize[0] : defaultWidth
    height: requestedSize ? requestedSize[1] : defaultHeight
    minimumWidth: Kirigami.Units.gridUnit * 18
    font.pixelSize: narrow ? 16 : Kirigami.Theme.defaultFont.pixelSize

    property alias ledger: ledgerObject
    Ledger {
        id: ledgerObject
    }
    readonly property Kirigami.Action refreshAction: Kirigami.Action {
        text: i18n("Refresh")
        icon.name: "view-refresh"
        enabled: root.hasBooks
        shortcut: StandardKey.Refresh
        onTriggered: root.ledger.refresh()
    }

    readonly property bool wide: width >= Theme.desktopBreakpoint
    readonly property bool narrow: width < Theme.phoneBreakpoint
    readonly property Kirigami.Page activePage: (pageStack.layers.depth > 1 ? pageStack.layers.currentItem : pageStack.currentItem) as Kirigami.Page
    onActivePageChanged: if (narrow && activePage && activePage.objectName === "more") current = "More"
    // {status, username, issuer, signing_in, error?}.
    readonly property var auth: JSON.parse(ledger.authJson)
    readonly property bool needsSignIn: auth.status === "signed_out" || auth.status === "expired"
    // Can't reach the server. Pages keep what they last loaded,
    // dimmed, and every write is off until it's back.
    readonly property bool serverBooks: hasBooks && (!bookSource || bookSource.kind === "remote")
    readonly property bool offline: serverBooks && ledger.error !== "" && !needsSignIn
    property var bankStatus: null
    property int bankStatusTicket: 0
    property int bankSyncTicket: 0
    property bool bankSyncNeedsHead: false
    property string bankSyncProblem: ""
    readonly property bool canWrite: hasBooks && ledger.error === "" && !needsSignIn
    // The current destination: a key of `pages`, never the label shown
    // for it, which is translated.
    property string current: "Overview"
    // Settings is a layer over the current page: only it is highlighted
    // in the sidebar then.
    readonly property bool settingsOpen: pageStack.layers.currentItem !== null && pageStack.layers.currentItem.objectName === "settings"
    readonly property string destinationTitle: settingsOpen ? activePage?.title ?? ""
        : labels[current] ?? (pageStack.depth > 0 ? (pageStack.get(0) as Kirigami.Page)?.title ?? "" : "")

    Component.onCompleted: Qt.callLater(initialize)
    function initialize() {
        WindowManager.add(root)
        if (deployment) {
            windowId = "deployment"
            bookSource = { kind: "remote", url: deployment.server, name: deployment.name }
            ready = true
            remember()
            ledger.refresh()
            return
        }
        const workspace = JSON.parse(ledger.workspaceJson())
        recentBooks = workspace.recent || []
        let state = initialState
        if (!WindowManager.restored && !initialState) {
            WindowManager.restored = true
            const args = Qt.application.arguments
            const chosen = args.find(a => a.endsWith(".kabacus"))
            if (chosen) state = { id: windowId, source: { kind: "local", path: chosen, name: chosen.split("/").pop().replace(/\.kabacus$/, "") }, page: "Overview" }
            else if (workspace.reopen && workspace.windows.length) {
                state = workspace.windows[0]
                for (let i = 1; i < workspace.windows.length; i++) WindowManager.create(workspace.windows[i])
            }
        }
        if (state && state.source) {
            windowId = state.id
            width = state.width || width; height = state.height || height
            openSource(state.source)
            selectedAccount = state.account || ""; selectedRow = state.selected || ""
            if (state.page && state.page !== "Overview" && pages[state.page]) { leaveFor(state.page, state.page === "Accounts" ? { open: selectedAccount } : {}) }
        } else if (hasBooks) { pageStack.clear(); pageStack.push(overviewPage) }
        ready = true; remember()
        startControl(workspace, state)
        if (hasBooks) ledger.refresh()
    }
    function startControl(workspace, state) {
        const control = Qt.application.arguments.findIndex(a => a === "--control")
        if (hasBooks && ((state && state.automation) || control >= 0)) {
            const error = ledger.savePreferences(workspace.reopen, true, control >= 0 ? Number(Qt.application.arguments[control + 1]) : (state ? state.control_port : 7979))
            if (error) showPassiveNotification(error)
        }
    }

    // Sign in through the system browser.
    function signIn() {
        const r = JSON.parse(ledger.beginSignIn())
        if (r.error) showPassiveNotification(r.error)
        else Qt.openUrlExternally(r.url)
    }

    function signOut() {
        const err = ledger.signOut()
        if (err !== "") showPassiveNotification(err)
    }

    readonly property var pages: ({
        "Overview": overviewPage, "Accounts": accountsPage, "Funds": fundsPage, "Recurring": recurringPage,
        "Loans": loansPage, "Cards": cardsPage, "People": peoplePage, "Reports": reportsPage,
        "Activity": activityPage, "More": morePage,
    })
    // What each destination is called, wherever it's shown (the drawer,
    // the bottom tabs, More, the Go menu, the page's title). The keys
    // also identify each destination in the app.
    readonly property var labels: ({
        "Overview": i18n("Overview"),
        "Accounts": i18n("Accounts"),
        "Recurring": i18n("Recurring"),
        "Funds": i18nc("destination: money set aside for later", "Reserves"),
        "Loans": i18nc("destination: loans and mortgages", "Loans"),
        "Cards": i18nc("destination: credit cards", "Credit"),
        "People": i18n("People"),
        "Reports": i18n("Reports"),
        "Activity": i18n("Activity"),
    })

    // An open form with something typed into it, or null.
    function unsavedForm() {
        for (let i = pageStack.layers.depth - 1; i >= 1; i--) {
            const form = pageStack.layers.get(i) as TransactionForm
            if (form && form.dirty) return form
        }
        return null
    }

    // Switch to a top-level destination. Going elsewhere closes any open
    // form, so one with something typed into it asks first.
    function go(name, props) {
        if (unsavedForm() !== null) {
            discardDialog.pendingAction = null
            discardDialog.destination = name
            discardDialog.destinationProps = props || {}
            discardDialog.open()
            return
        }
        leaveFor(name, props)
    }

    function leaveFor(name, props) {
        const fromMore = narrow && current === "More" && ["Loans", "People", "Reports", "Activity", "Recurring"].includes(name)
        ledger.check()
        while (pageStack.layers.depth > 1) pageStack.layers.pop()
        if (!fromMore) pageStack.clear()
        pageStack.push(pages[name], props || {})
        current = name
    }

    // The detail beside the list (wide) or over it. A phone reserve keeps
    // its own page under a fund's register.
    function showDetail(component, props) {
        ledger.check()
        // A phone reserve stays under the register opened from one of its funds.
        const fund = pageStack.currentItem as FundDetail
        if (!(narrow && fund && fund.stackRegister)) {
            while (pageStack.depth > 1) pageStack.pop()
        }
        return pageStack.push(component, props || {})
    }

    function showRegister(account, name) {
        selectedAccount = account
        return showDetail(registerPage, { account: account, accountName: name })
    }

    function findTransactions() {
        const register = activePage as RegisterPage
        if (register) register.openSearch()
        else go("Accounts", { searchOnOpen: true })
    }

    // Reconcile is something done to one account, so it opens from that
    // account's register rather than being a destination of its own.
    function openReconcile(account, name) {
        pageStack.layers.push(reconcilePage, { account: account, accountName: name })
    }

    function showAccountPage(destination, account) {
        pageStack.push(pages[destination], { account: account })
    }

    function goBack() {
        const review = activePage as ReviewPage
        if (review) {
            if (!review.saving) pageStack.layers.pop()
            return
        }
        runFileAction(function() {
            if (pageStack.layers.depth > 1) pageStack.layers.pop()
            else if (pageStack.depth > 1) pageStack.pop()
            else if (narrow) go("More")
        })
    }

    property int importNotice: 0
    function loadBankStatus() {
        if (!canWrite) { bankStatus = null; return }
        bankStatusTicket = ledger.startRequest(JSON.stringify({method:"GET", path:"/simplefin/connection"}))
    }
    Timer {
        interval: 15 * 60 * 1000
        repeat: true
        triggeredOnStart: true
        running: root.active && !root.offline && root.canWrite && root.bankStatus?.automatic_sync === true
            && typeof root.bankStatus?.pending_count === "number" && root.pageStack.layers.depth === 1
        onTriggered: {
            if (root.bankSyncTicket) return
            root.bankSyncNeedsHead = true
            root.bankSyncTicket = root.ledger.startRequest(JSON.stringify({method:"GET", path:"/version"}))
        }
    }
    function openBankConnections(setup) { pageStack.layers.push(bankConnectionsPage, { setup: setup === true }) }
    function openBankSync() {
        if (bankStatus?.connected) pageStack.layers.push(statementImportPage, {account:"", accountName:"", syncMode:true})
        else openBankConnections()
    }
    function openPendingImport() {
        pageStack.layers.push(statementImportPage, {account:"", accountName:"", syncMode:true, pendingMode:true})
    }
    onCanWriteChanged: loadBankStatus()
    Connections {
        target: root.ledger
        function onRevisionChanged() { root.loadBankStatus() }
        function onRequestFinished(ticket: int, reply: string) {
            if (ticket === root.bankStatusTicket) {
                root.bankStatusTicket = 0
                const response = JSON.parse(reply)
                root.bankStatus = response.status === 200 ? response.body : null
                if (!root.bankStatus?.connected) root.bankSyncProblem = ""
                const waiting = root.bankStatus && typeof root.bankStatus.pending_count === "number" ? root.bankStatus.pending_count : 0
                if (waiting > root.importNotice)
                    root.ledger.notify("Kabacus", i18n("Transactions to import (%1)", waiting))
                root.importNotice = waiting
            } else if (ticket === root.bankSyncTicket) {
                root.bankSyncTicket = 0
                const response = JSON.parse(reply)
                if (root.bankSyncNeedsHead) {
                    root.bankSyncNeedsHead = false
                    if (response.status === 200 && root.canWrite && root.bankStatus?.connected === true) {
                        root.bankSyncTicket = root.ledger.startRequest(JSON.stringify({
                            method:"POST", path:"/simplefin/sync", head:response.body.head, body:{automatic:true}
                        }))
                    }
                } else if (response.status === 200) {
                    if (!response.body.skipped) root.bankSyncProblem = ""
                    root.loadBankStatus()
                } else if (response.status >= 400 && response.status !== 409 && response.status !== 403) {
                    root.bankSyncProblem = response.body.code === "simplefin_payment"
                        ? i18n("Sorry, SimpleFIN is showing that your account with them is not paid. A paid SimpleFIN account is required")
                        : response.body.message || ""
                }
            }
        }
    }

    function openStatementImport(account, name) {
        pageStack.layers.push(statementImportPage, { account: account, accountName: name })
    }

    function openSettings() {
        if (settingsOpen || (deployment && !hasBooks)) return
        const open = () => {
            while (pageStack.layers.depth > 1) pageStack.layers.pop()
            pageStack.layers.push(settingsPage)
        }
        if (unsavedForm() !== null) {
            discardDialog.pendingAction = open
            discardDialog.open()
            return
        }
        open()
    }

    readonly property string accountSetupKey: ready && serverBooks && bookSource?.url && auth.status === "signed_in" && auth.username
        ? encodeURIComponent(JSON.stringify([bookSource.url, auth.username])) : ""
    Core.Settings {
        id: accountSetupSettings
        location: "file://" + Core.StandardPaths.writableLocation(Core.StandardPaths.AppConfigLocation) + "/account-setup.ini"
    }
    Fetch {
        id: firstSetupAccounts
        ledger: root.ledger
        view: root.accountSetupKey !== "" ? "picker" : ""
        onValueChanged: Qt.callLater(root.offerAccountSetup)
    }
    onAccountSetupKeyChanged: Qt.callLater(offerAccountSetup)
    function offerAccountSetup() {
        if (accountSetupKey === "" || !canWrite || firstSetupAccounts.value === null || pageStack.layers.depth !== 1
            || accountSetupSettings.value(accountSetupKey, false) === true) return
        accountSetupSettings.setValue(accountSetupKey, true)
        openAccountSetup()
    }
    function openAccountSetup() {
        chooser.close()
        pageStack.layers.push(accountSetupPage)
    }

    // The Add chooser, then the form for what happened. From a
    // register, its `account` is preset in the form.
    function openChooser(account) {
        if (!canWrite) return
        chooser.account = account || ""
        chooser.open()
    }

    function openForm(kind, preset) {
        chooser.close()
        pageStack.layers.push(formPage, { kind: kind, preset: preset || {} })
    }

    // Clicking a transaction edits it in place; the form offers
    // void too.
    function openEdit(id, mode, raw) {
        const d = JSON.parse(ledger.editDraft(id))
        if (d.error) {
            showPassiveNotification(d.error)
            return
        }
        const purchase = raw === true ? null : d.purchase
        if (purchase) {
            openForm("card_purchase", { id: id, mode: mode || "edit", date: d.date, payee: d.payee,
                memo: d.memo, amount: d.amount, card: purchase.card, to: purchase.category,
                purchaseSource: purchase.source, postings: d.postings })
            return
        }
        openForm("edit", { id: id, mode: mode || "edit", date: d.date, payee: d.payee,
            memo: d.memo, from: d.from, to: d.to, amount: d.amount, postings: d.postings,
            raw: raw === true || d.complex === true })
    }

    // The preview's Save: commit against the preview's head, off the GUI
    // thread (ledger.saving shows it's under way). Once saved, the form
    // closes; otherwise `failed` gets the error object for the page that
    // asked.
    property var saveFailed: null
    function save(draft, head, failed) {
        if (ledger.saving) return
        saveFailed = failed || null
        ledger.startCommit(JSON.stringify(draft), head)
    }

    Connections {
        target: root.ledger
        function onCommitted(reply: string) {
            const r = JSON.parse(reply)
            const failed = root.saveFailed
            root.saveFailed = null
            if (r.ok) {
                while (root.pageStack.layers.depth > 1) root.pageStack.layers.pop()
                return
            }
            if (r.error.kind === "conflict") {
                conflict.who = r.error.who
                conflict.what = r.error.what
                conflict.open()
            }
            if (failed) failed(r.error)
        }
    }

    globalDrawer: drawerLoader.item as DesktopDrawer
    Loader {
        id: drawerLoader
        active: root.hasBooks && !root.narrow
        sourceComponent: DesktopDrawer {}
    }

    component DesktopDrawer: Kirigami.GlobalDrawer {
        id: drawer
        title: ""
        modal: false
        handleVisible: false
        collapsible: true
        collapsed: !root.wide
        Binding {
            // Kirigami 6.16 uses its default drawer width.
            target: "preferredSize" in drawer ? drawer : null
            property: "preferredSize"
            value: Kirigami.Units.gridUnit * 13
        }
        footer: Controls.Pane {
            // Long server URLs and paths must not widen the drawer.
            implicitWidth: 0
            padding: Kirigami.Units.smallSpacing
            background: null
            contentItem: ColumnLayout {
                spacing: Kirigami.Units.smallSpacing
                Controls.ItemDelegate {
                    Layout.fillWidth: true
                    text: i18n("Settings")
                    icon.name: "configure"
                    display: drawer.collapsed ? Controls.AbstractButton.IconOnly : Controls.AbstractButton.TextBesideIcon
                    highlighted: root.settingsOpen
                    onClicked: root.openSettings()
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: drawer.collapsed && (hovered || visualFocus)
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                }
                Controls.Label {
                    visible: !drawer.collapsed
                    text: root.bookSource && root.bookSource.kind === "remote" ? root.bookSource.url : i18n("On this computer")
                    textFormat: Text.PlainText
                    font.bold: true
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                    HoverHandler { id: locationHover }
                    Controls.ToolTip.visible: locationHover.hovered && truncated
                    Controls.ToolTip.text: text
                }
                Controls.Label {
                    text: root.bookSource && root.bookSource.kind === "local" ? root.bookSource.path.substring(0, root.bookSource.path.lastIndexOf("/")) : root.auth.username || ""
                    textFormat: Text.PlainText
                    visible: !drawer.collapsed && text !== ""
                    elide: Text.ElideMiddle
                    Layout.fillWidth: true
                    font: Kirigami.Theme.smallFont
                    HoverHandler { id: identityHover }
                    Controls.ToolTip.visible: identityHover.hovered && truncated
                    Controls.ToolTip.text: text
                }
                Controls.Label { text: i18n("All changes saved"); visible: !drawer.collapsed; elide: Text.ElideRight; Layout.fillWidth: true; font: Kirigami.Theme.smallFont }
                Controls.Label { text: root.agent.agent ? i18n("%1 is working in these books", root.agent.agent) : ""; visible: !drawer.collapsed && text !== ""; wrapMode: Text.Wrap; Layout.fillWidth: true }
            }
        }
        actions: [
            Kirigami.Action { text: root.labels.Overview; icon.name: "go-home"; checked: !root.settingsOpen && root.current === "Overview"; onTriggered: root.go("Overview") },
            Kirigami.Action { text: root.labels.Accounts; icon.name: "wallet-open"; checked: !root.settingsOpen && root.current === "Accounts"; onTriggered: root.go("Accounts") },
            Kirigami.Action { text: root.labels.Funds; icon.name: "folder-text"; checked: !root.settingsOpen && root.current === "Funds"; onTriggered: root.go("Funds") },
            Kirigami.Action { text: root.labels.Cards; icon.name: "view-financial-account-credit-card"; checked: !root.settingsOpen && root.current === "Cards"; onTriggered: root.go("Cards") },
            Kirigami.Action { text: root.labels.Loans; icon.name: "view-bank"; checked: !root.settingsOpen && root.current === "Loans"; onTriggered: root.go("Loans") },
            Kirigami.Action { text: root.labels.People; icon.name: "system-users"; checked: !root.settingsOpen && root.current === "People"; onTriggered: root.go("People") },
            Kirigami.Action { text: root.labels.Reports; icon.name: "office-chart-bar"; checked: !root.settingsOpen && root.current === "Reports"; onTriggered: root.go("Reports") },
            Kirigami.Action { text: root.labels.Activity; icon.name: "view-history"; checked: !root.settingsOpen && root.current === "Activity"; onTriggered: root.go("Activity") },
            Kirigami.Action { text: root.labels.Recurring; icon.name: "view-refresh"; checked: !root.settingsOpen && root.current === "Recurring"; onTriggered: root.go("Recurring") }
        ]
    }
    component DeploymentBrand: RowLayout {
        id: brandRow
        property bool showName: true
        Item {
            Layout.preferredWidth: 32
            Layout.preferredHeight: 32
            Image {
                id: brandPng
                anchors.fill: parent
                source: root.deployment?.logo || ""
                fillMode: Image.PreserveAspectFit
                visible: status === Image.Ready
            }
            Kirigami.Icon { anchors.fill: parent; source: "me.hallb.kabacus"; visible: brandPng.status !== Image.Ready }
        }
        Controls.Label {
            visible: brandRow.showName
            text: root.deployment?.name || ""
            textFormat: Text.PlainText
            elide: Text.ElideRight
            font.bold: true
            Layout.fillWidth: true
        }
        Rectangle {
            visible: !!root.deployment?.accent
            color: root.deployment?.accent || "transparent"
            Layout.preferredWidth: Kirigami.Units.smallSpacing
            Layout.preferredHeight: 24
        }
    }

    // KDE's desktop File menu provides book and window commands.
    // With a global menu (Plasma's applet or panel menu) it is exported
    // there, as a native menu bar; otherwise it's drawn in the window.
    readonly property bool desktopMenus: !root.deployment && !root.narrow && !Kirigami.Settings.isMobile && !Kirigami.Settings.tabletMode
    readonly property bool globalMenu: desktopMenus && WindowManager.globalMenuAvailable && Kirigami.Settings.hasPlatformMenuBar
    function openHelp() {
        Qt.openUrlExternally("https://kabacus.hallb.me/wiki")
    }

    // Only hide the local menu when Qt can provide a native menu bar.
    Loader {
        active: root.globalMenu
        sourceComponent: Labs.MenuBar {
            window: root
            Labs.Menu {
                title: i18nc("@title:menu", "File")
                Labs.MenuItem { text: i18n("New Window"); shortcut: root.globalMenu ? "Ctrl+Shift+N" : ""; onTriggered: root.newWindow() }
                Labs.MenuItem { text: i18n("New Books…"); onTriggered: root.runFileAction(root.newBooks) }
                Labs.MenuItem { text: i18n("Open Books…"); shortcut: root.globalMenu ? "Ctrl+O" : ""; onTriggered: root.runFileAction(root.openBooks) }
                Labs.Menu {
                    id: nativeRecentMenu
                    title: i18n("Open Recent")
                    Instantiator {
                        model: root.recentBooks
                        delegate: Labs.MenuItem { required property var modelData; text: modelData.name; onTriggered: root.openSource(modelData) }
                        onObjectAdded: function(index, object) { nativeRecentMenu.insertItem(index, object) }
                        onObjectRemoved: function(index, object) { nativeRecentMenu.removeItem(object) }
                    }
                }
                Labs.MenuItem { text: i18n("Save a Copy As…"); shortcut: root.globalMenu ? "Ctrl+Shift+S" : ""; onTriggered: root.saveCopy() }
                Labs.MenuItem { text: i18n("Close Window"); shortcut: root.globalMenu ? "Ctrl+Shift+W" : ""; onTriggered: root.closeWindow() }
                Labs.MenuSeparator {}
                Labs.MenuItem { text: i18n("Connect to a Server…"); onTriggered: root.runFileAction(root.connectServer) }
                Labs.MenuItem { text: i18n("Quit"); shortcut: root.globalMenu ? "Ctrl+Q" : ""; onTriggered: WindowManager.quit() }
            }
            Labs.Menu {
                title: i18nc("@title:menu", "Go")
                enabled: root.hasBooks
                Labs.MenuItem { text: root.labels.Overview; icon.name: "go-home"; onTriggered: root.go("Overview") }
                Labs.MenuItem { text: root.labels.Accounts; icon.name: "wallet-open"; onTriggered: root.go("Accounts") }
                Labs.MenuItem { text: root.labels.Funds; icon.name: "folder-text"; onTriggered: root.go("Funds") }
                Labs.MenuItem { text: root.labels.Recurring; icon.name: "view-refresh"; onTriggered: root.go("Recurring") }
                Labs.MenuItem { text: root.labels.Cards; icon.name: "view-financial-account-credit-card"; onTriggered: root.go("Cards") }
                Labs.MenuItem { text: root.labels.Loans; icon.name: "view-bank"; onTriggered: root.go("Loans") }
                Labs.MenuItem { text: root.labels.People; icon.name: "system-users"; onTriggered: root.go("People") }
                Labs.MenuItem { text: root.labels.Reports; icon.name: "office-chart-bar"; onTriggered: root.go("Reports") }
                Labs.MenuItem { text: root.labels.Activity; icon.name: "view-history"; onTriggered: root.go("Activity") }
            }
            Labs.Menu {
                title: i18n("Settings")
                Labs.MenuItem { text: i18n("Configure Kabacus…"); icon.name: "configure"; onTriggered: root.openSettings() }
            }
            Labs.Menu {
                title: i18nc("@title:menu", "Help")
                Labs.MenuItem { text: "Kabacus"; icon.name: "help-contents"; shortcut: StandardKey.HelpContents; onTriggered: root.openHelp() }
            }
        }
    }

    menuBar: Loader {
        active: root.desktopMenus && !root.globalMenu
        visible: active
        sourceComponent: Controls.MenuBar {
            Controls.Menu {
                title: i18nc("@title:menu", "File")
                    Controls.MenuItem { text: i18n("New Window"); onTriggered: root.newWindow() }
                Controls.MenuItem { text: i18n("New Books…"); onTriggered: root.runFileAction(root.newBooks) }
                Controls.MenuItem { text: i18n("Open Books…"); onTriggered: root.runFileAction(root.openBooks) }
                Controls.Menu {
                    id: recentMenu
                    title: i18n("Open Recent")
                    Instantiator {
                        model: root.recentBooks
                        delegate: Controls.MenuItem { required property var modelData; text: modelData.name; onTriggered: root.openSource(modelData) }
                        onObjectAdded: function(index, object) { recentMenu.insertItem(index, object) }
                        onObjectRemoved: function(index, object) { recentMenu.removeItem(object) }
                    }
                }
                Controls.MenuItem { text: i18n("Save a Copy As…"); onTriggered: root.saveCopy() }
                Controls.MenuItem { text: i18n("Close Window"); onTriggered: root.closeWindow() }
                Controls.MenuSeparator {}
                Controls.MenuItem { text: i18n("Connect to a Server…"); onTriggered: root.runFileAction(root.connectServer) }
                Controls.MenuItem { text: i18n("Quit"); onTriggered: WindowManager.quit() }
            }
            Controls.Menu {
                title: i18nc("@title:menu", "Go")
            enabled: root.hasBooks
                Controls.MenuItem { text: root.labels.Overview; icon.name: "go-home"; onTriggered: root.go("Overview") }
                Controls.MenuItem { text: root.labels.Accounts; icon.name: "wallet-open"; onTriggered: root.go("Accounts") }
                Controls.MenuItem { text: root.labels.Funds; icon.name: "folder-text"; onTriggered: root.go("Funds") }
                Controls.MenuItem { text: root.labels.Recurring; icon.name: "view-refresh"; onTriggered: root.go("Recurring") }
                Controls.MenuItem { text: root.labels.Cards; icon.name: "view-financial-account-credit-card"; onTriggered: root.go("Cards") }
                Controls.MenuItem { text: root.labels.Loans; icon.name: "view-bank"; onTriggered: root.go("Loans") }
                Controls.MenuItem { text: root.labels.People; icon.name: "system-users"; onTriggered: root.go("People") }
                Controls.MenuItem { text: root.labels.Reports; icon.name: "office-chart-bar"; onTriggered: root.go("Reports") }
                Controls.MenuItem { text: root.labels.Activity; icon.name: "view-history"; onTriggered: root.go("Activity") }
            }
            Controls.Menu {
                title: i18n("Settings")
                Controls.MenuItem { text: i18n("Configure Kabacus…"); icon.name: "configure"; onTriggered: root.openSettings() }
            }
            Controls.Menu {
                title: i18nc("@title:menu", "Help")
                Controls.MenuItem { text: "Kabacus"; icon.name: "help-contents"; onTriggered: root.openHelp() }
            }
        }
    }

    header: Item {
        id: desktopHeader
        visible: !root.narrow && root.hasBooks
        implicitHeight: desktopToolbar.implicitHeight

        // Kirigami offsets the window header by the drawer's width.
        Controls.ToolBar {
            id: desktopToolbar
            x: -desktopHeader.x
            width: root.width
            height: desktopHeader.height
            padding: Kirigami.Units.smallSpacing

            readonly property bool layered: root.pageStack.layers.depth > 1
            readonly property Kirigami.Page basePage: root.pageStack.depth > 0 ? root.pageStack.get(0) as Kirigami.Page : null
            readonly property Kirigami.Page parentPage: (root.pageStack.layers.depth > 2
                ? root.pageStack.layers.get(root.pageStack.layers.depth - 2) : root.pageStack.currentItem) as Kirigami.Page

            contentItem: RowLayout {
                spacing: Kirigami.Units.mediumSpacing
                Item {
                    Layout.preferredWidth: Math.max(0, (root.globalDrawer?.width ?? 0) - desktopToolbar.leftPadding - Kirigami.Units.mediumSpacing)
                    Layout.fillHeight: true
                    implicitHeight: desktopBrand.visible ? desktopBrand.implicitHeight
                        : tabletBooksButton.visible ? tabletBooksButton.implicitHeight : 0
                    Controls.ToolButton {
                        id: tabletBooksButton
                        anchors.fill: parent
                        visible: !root.deployment && !root.desktopMenus
                        text: root.bookSource ? root.bookSource.name : "Kabacus"
                        icon.name: "folder-open"
                        display: Controls.AbstractButton.IconOnly
                        Controls.ToolTip.text: text
                        Controls.ToolTip.visible: hovered || visualFocus
                        Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                        onClicked: filePopup.popup(tabletBooksButton, 0, tabletBooksButton.height)
                    }
                    DeploymentBrand {
                        id: desktopBrand
                        anchors.fill: parent
                        visible: !!root.deployment
                        showName: root.wide
                    }
                }
                Controls.ToolSeparator {
                    orientation: Qt.Vertical
                    Layout.fillHeight: true
                    Layout.topMargin: Kirigami.Units.smallSpacing
                    Layout.bottomMargin: Kirigami.Units.smallSpacing
                }
                Controls.ToolButton {
                    visible: (desktopToolbar.layered || root.pageStack.depth > 1)
                        && !(root.activePage instanceof TransactionForm) && !(root.activePage instanceof ReviewPage)
                    text: i18n("Back")
                    icon.name: desktopToolbar.LayoutMirroring.enabled ? "go-next" : "go-previous"
                    display: Controls.AbstractButton.IconOnly
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: hovered || visualFocus
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    onClicked: root.goBack()
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.minimumWidth: Kirigami.Units.gridUnit * 5
                    spacing: 0
                    Controls.Label {
                        visible: desktopToolbar.layered
                        Layout.fillWidth: true
                        font: Kirigami.Theme.smallFont
                        text: desktopToolbar.parentPage?.title ?? ""
                        textFormat: Text.PlainText
                        elide: Text.ElideRight
                    }
                    Kirigami.Heading {
                        Layout.fillWidth: true
                        maximumLineCount: 1
                        text: (desktopToolbar.layered || !(root.activePage instanceof RegisterPage)
                            ? root.activePage?.title : desktopToolbar.basePage?.title) ?? ""
                        textFormat: Text.PlainText
                        elide: Text.ElideRight
                    }
                }
                Kirigami.ActionToolBar {
                    Layout.preferredWidth: desktopToolbar.availableWidth / 2
                    Layout.fillWidth: false
                    Layout.maximumWidth: Math.max(0, desktopToolbar.availableWidth
                        - (root.globalDrawer?.width ?? 0) - Kirigami.Units.gridUnit * 10)
                    alignment: Qt.AlignRight
                    actions: root.activePage?.actions ?? []
                }
            }
        }
    }

    // The first four destinations and More stay in shared order.
    footer: Kirigami.NavigationTabBar {
        id: tabBar
        visible: root.narrow && root.hasBooks && root.pageStack.layers.depth === 1
        // The drawer leaves room for the footer even when it's hidden.
        height: visible ? implicitHeight : 0
        actions: [
            Kirigami.Action { text: root.labels.Overview; icon.name: "go-home"; checked: root.current === "Overview" && root.activePage?.objectName !== "register"; onTriggered: root.go("Overview") },
            Kirigami.Action { text: root.labels.Accounts; icon.name: "wallet-open"; checked: root.current === "Accounts" || root.activePage?.objectName === "register"; onTriggered: root.go("Accounts") },
            Kirigami.Action { text: root.labels.Funds; icon.name: "folder-text"; checked: root.current === "Funds"; onTriggered: root.go("Funds") },
            Kirigami.Action { text: root.labels.Cards; icon.name: "view-financial-account-credit-card"; checked: root.current === "Cards"; onTriggered: root.go("Cards") },
            Kirigami.Action {
                text: i18nc("the other destinations", "More"); icon.name: "overflow-menu"
                checked: ["More", "People", "Loans", "Reports", "Activity", "Recurring"].includes(root.current) && root.activePage?.objectName !== "register"
                onTriggered: root.go("More")
            }
        ]
    }

    // The app's state, above every page.
    // Above the pages, beside the drawer (the window's own header would
    // sit under it).
    ColumnLayout {
        id: banners
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        z: 5
        spacing: 0

        Controls.ToolBar {
            visible: root.narrow && root.hasBooks
            Layout.fillWidth: true
            Layout.minimumHeight: 64
            RowLayout {
                anchors.fill: parent
                spacing: Kirigami.Units.mediumSpacing
                readonly property bool pushed: root.pageStack.layers.depth > 1 || root.pageStack.depth > 1 || ["Loans", "People", "Reports", "Activity", "Recurring"].includes(root.current)
                Controls.ToolButton {
                    visible: parent.pushed
                    text: i18n("Back")
                    icon.name: "go-previous"
                    implicitHeight: 48
                    onClicked: root.goBack()
                }
                Controls.ToolButton {
                    visible: !parent.pushed && !root.deployment
                    text: root.bookSource ? root.bookSource.name : "Kabacus"
                    icon.name: "arrow-down"
                    Layout.fillWidth: true
                    implicitHeight: 48
                    onClicked: root.openBooksSheet()
                }
                DeploymentBrand {
                    visible: !parent.pushed && !!root.deployment
                    Layout.fillWidth: true
                    Layout.leftMargin: Kirigami.Units.smallSpacing
                }
                Controls.Label {
                    visible: parent.pushed
                    text: root.activePage?.title ?? ""
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                    font.bold: true
                }
                Controls.ToolButton {
                    id: searchAction
                    text: i18n("Search")
                    Accessible.name: text
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: hovered || visualFocus
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    icon.name: "search"
                    display: Controls.AbstractButton.IconOnly
                    implicitWidth: 48; implicitHeight: 48
                    onClicked: {
                        const register = root.pageStack.currentItem as RegisterPage
                        if (register && root.pageStack.layers.depth === 1) {
                            if (register.searchOpen) register.closeSearch()
                            else register.openSearch()
                        } else root.findTransactions()
                    }
                }
                Controls.ToolButton {
                    visible: !parent.pushed && root.current === "Overview"
                    action: root.refreshAction
                    display: Controls.AbstractButton.IconOnly
                    Accessible.name: text
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: hovered || visualFocus
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    implicitWidth: 48
                    implicitHeight: 48
                }
                Controls.ToolButton {
                    visible: parent.pushed || root.current !== "Overview"
                    text: i18nc("the other destinations", "More")
                    Accessible.name: text
                    Controls.ToolTip.text: text
                    Controls.ToolTip.visible: (hovered || visualFocus) && !phoneActions.visible
                    Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
                    icon.name: "overflow-menu"
                    display: Controls.AbstractButton.IconOnly
                    implicitWidth: 48; implicitHeight: 48
                    onClicked: phoneActions.open()
                    Controls.Menu {
                        id: phoneActions
                        Instantiator {
                            model: root.activePage?.actions ?? []
                            delegate: Controls.MenuItem { required property var modelData; action: modelData; visible: modelData.visible !== false; implicitHeight: 48 }
                            onObjectAdded: function(index, object) { phoneActions.insertItem(index, object) }
                            onObjectRemoved: function(index, object) { phoneActions.removeItem(object) }
                        }
                    }
                }
            }
        }

        StatusBanner {
            id: authOff
            objectName: "authOff"
            visible: root.serverBooks && root.auth.status === "off"
            text: i18n("Authentication off (local mode)")
        }
        StatusBanner {
            id: signInBanner
            objectName: "signInBanner"
            visible: !root.deployment && root.needsSignIn && !root.auth.signing_in
            text: {
                if (root.auth.error) return i18nc("%1 is why sign-in failed", "Sign-in didn't finish: %1", root.auth.error)
                return root.auth.status === "expired"
                    ? i18n("Your session has ended. Sign in again to see and change your books.")
                    : i18nc("%1 is the sign-in provider's address", "Sign in with %1 to see your books.", root.auth.issuer)
            }
            kind: root.auth.status === "expired" || root.auth.error ? "warning" : "info"
            actions: [
                Kirigami.Action {
                    text: root.auth.status === "expired" ? i18n("Sign in again") : i18n("Sign in")
                    icon.name: "im-user-online"
                    onTriggered: root.signIn()
                }
            ]
        }
        StatusBanner {
            id: authWarning
            objectName: "authWarning"
            visible: (!root.deployment || root.hasBooks) && root.auth.warning !== undefined && root.auth.warning !== ""
            text: root.auth.warning || ""
            kind: "warning"
        }
        StatusBanner {
            id: signingIn
            objectName: "signingIn"
            visible: root.auth.signing_in === true
            text: i18n("Finish signing in in your browser…")
            actions: [
                Kirigami.Action { text: i18n("Cancel"); icon.name: "dialog-cancel"; onTriggered: root.ledger.cancelSignIn() }
            ]
        }
        StatusBanner {
            id: offlineBanner
            objectName: "offline"
            visible: root.offline
            kind: "error"
            // One plain sentence; the raw error is behind Details.
            text: i18nc("%1 is why the server can't be reached, as one sentence", "%1 Showing what was loaded; changes are off until it's back.", root.ledger.error)
            actions: [
                Kirigami.Action { text: i18n("Retry"); icon.name: "view-refresh"; onTriggered: root.ledger.refresh() },
                Kirigami.Action { text: i18n("Details"); icon.name: "documentinfo"; onTriggered: errorDetails.open() },
                Kirigami.Action { text: i18n("Connection settings"); icon.name: "configure"; visible: !root.deployment; onTriggered: root.openSettings() }
            ]
        }
    }

    Kirigami.PromptDialog {
        id: errorDetails
        title: i18n("Details")
        standardButtons: Kirigami.Dialog.Close
        Controls.TextArea {
            objectName: "errorDetails"
            Accessible.name: i18n("Error details")
            text: root.ledger.errorDetails
            readOnly: true
            selectByMouse: true
            wrapMode: Text.WrapAnywhere
        }
    }

    // What was last loaded stays, dimmed. Layers (Settings, forms)
    // stay bright: Settings is where the connection gets fixed.
    Binding {
        target: root.pageStack.columnView
        property: "opacity"
        value: root.offline ? 0.6 : 1
    }

    // Retry with backoff while offline; never queue writes.
    Timer {
        property int backoff: 2000
        interval: backoff
        running: root.offline
        repeat: true
        onTriggered: {
            root.ledger.refresh()
            backoff = Math.min(backoff * 2, 60000)
        }
        onRunningChanged: if (!running) backoff = 2000
    }

    property double panelRequested: 0
    property string panelDate: ""
    function panelSnapshot(): var {
        panelRequested = Date.now()
        panelDate = Qt.formatDate(new Date(), "yyyy-MM-dd")
        if (needsSignIn) return { status: "sign_in" }
        if (offline) return { status: "unavailable" }
        if (panelData.problem !== "") {
            if (!panelData.pending) panelData.reload()
            return { status: "unavailable" }
        }
        if (!panelData.value || panelData.pending) return { status: "loading" }
        return {
            status: "ready",
            book: bookSource ? bookSource.name : "",
            available: panelData.value.available,
            recent: panelData.value.recent,
        }
    }
    Fetch {
        id: panelData
        ledger: root.ledger
        view: root.hasBooks && root.panelDate && !root.needsSignIn ? "panel" : ""
        args: ({ date: root.panelDate, source: root.bookSource ? (root.bookSource.path || root.bookSource.url) : "" })
    }

    // Pick up changes made elsewhere (a hand edit, MCP, another
    // device) on return to the window and every minute while it's active.
    onActiveChanged: {
        if (active && hasBooks) {
            WindowManager.lastActive = root
            ledger.check()
        }
    }
    Timer {
        interval: 60000
        running: root.hasBooks && !root.offline
            && (root.active || root.panelRequested > 0)
        repeat: true
        onTriggered: {
            if (root.active || Date.now() - root.panelRequested < interval * 2) root.ledger.check()
            else root.panelRequested = 0
        }
    }

    // The floating Add button on a phone.
    Controls.RoundButton {
        objectName: "fab"
        visible: root.narrow && root.canWrite && root.pageStack.layers.depth === 1 && !["More", "Reports", "Activity", "Recurring"].includes(root.current)
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.margins: Kirigami.Units.gridUnit
        width: Kirigami.Units.gridUnit * 3
        height: width
        z: 10
        icon.name: "list-add"
        icon.width: Kirigami.Units.iconSizes.medium
        icon.height: Kirigami.Units.iconSizes.medium
        Kirigami.Theme.colorSet: Kirigami.Theme.Selection
        Kirigami.Theme.inherit: false
        highlighted: true
        text: i18n("Add")
        display: Controls.AbstractButton.IconOnly
        Accessible.name: text
        Controls.ToolTip.text: text
        Controls.ToolTip.visible: hovered || visualFocus
        Controls.ToolTip.delay: Kirigami.Units.toolTipDelay
        onClicked: {
            const register = root.pageStack.currentItem as RegisterPage
            const fund = root.pageStack.currentItem as FundDetail
            root.openChooser(register?.account ?? fund?.account ?? "")
        }
    }

    pageStack.initialPage: welcomePage
    pageStack.anchors.topMargin: banners.height
    pageStack.defaultColumnWidth: Kirigami.Units.gridUnit * 20
    pageStack.globalToolBar.style: Kirigami.ApplicationHeaderStyle.None

    Component { id: welcomePage; WelcomePage { app: root } }
    Component { id: revisionPage; CommitPage { app: root } }
    Component { id: overviewPage; OverviewPage { app: root } }
    Component { id: accountsPage; AccountsPage { app: root } }
    Component {
        id: registerPage
        RegisterPage {
            app: root
            onSearchClosed: if (root.narrow) searchAction.forceActiveFocus(Qt.ShortcutFocusReason)
        }
    }
    Component { id: recurringPage; RecurringPage { app: root } }
    Component { id: fundsPage; FundsPage { app: root } }
    Component { id: loansPage; LoansPage { app: root } }
    Component { id: cardsPage; CardsPage { app: root } }
    Component { id: peoplePage; PeoplePage { app: root } }
    Component { id: reportsPage; ReportsPage { app: root } }
    Component { id: reconcilePage; ReconcilePage { app: root } }
    Component { id: accountSetupPage; AccountSetupPage { app: root } }
    Component { id: bankConnectionsPage; BankConnectionsPage { app: root } }
    Component { id: statementImportPage; StatementImportPage { app: root } }
    Component { id: activityPage; ActivityPage { app: root } }
    Component { id: morePage; MorePage { app: root } }
    Component { id: settingsPage; SettingsPage { app: root } }
    Component { id: formPage; TransactionForm { app: root } }

    AddChooser {
        id: chooser
        app: root
    }

    // Leaving a form with unsaved changes.
    Kirigami.PromptDialog {
        id: discardDialog
        objectName: "discardDialog"
        property var pendingAction: null
        property string destination: ""
        property var destinationProps: ({})
        title: i18n("Discard this change?")
        subtitle: i18n("What you typed hasn't been saved.")
        standardButtons: Kirigami.Dialog.NoButton
        customFooterActions: [
            Kirigami.Action {
                text: i18n("Keep editing")
                icon.name: "document-edit"
                onTriggered: {
                    discardDialog.close()
                    // The tapped tab or drawer entry may have marked
                    // itself; point the highlight back at where we are.
                    const here = root.current
                    root.current = ""
                    root.current = here
                }
            },
            Kirigami.Action {
                text: i18n("Discard")
                icon.name: "edit-delete"
                onTriggered: {
                    discardDialog.close()
                    if (discardDialog.pendingAction) { const action = discardDialog.pendingAction; discardDialog.pendingAction = null; action() }
                    else root.leaveFor(discardDialog.destination, discardDialog.destinationProps)
                }
            }
        ]
    }

    // The books changed while you were reviewing.
    Kirigami.PromptDialog {
        id: conflict
        property string who: ""
        property string what: ""
        property Fetch latest: Fetch { ledger: root.ledger; view: conflict.visible ? "activity" : "" }
        title: i18n("Someone saved first")
        subtitle: what !== ""
            ? i18nc("%1 is who, %2 what they changed", "%1 saved a change while you were reviewing: %2. Yours hasn't been written.", who, what)
            : i18nc("%1 is who", "%1 saved a change while you were reviewing. Yours hasn't been written.", who)
        standardButtons: Kirigami.Dialog.NoButton
        customFooterActions: [
            Kirigami.Action {
                text: i18n("See their change")
                icon.name: "view-history"
                enabled: conflict.latest.value !== null && conflict.latest.value.length > 0
                onTriggered: { conflict.close(); root.pageStack.layers.push(revisionPage, {commit:conflict.latest.value[0]}) }
            },
            Kirigami.Action {
                text: i18n("Keep editing")
                icon.name: "document-edit"
                onTriggered: conflict.close()
            },
            Kirigami.Action {
                text: i18n("Preview again")
                icon.name: "view-refresh"
                onTriggered: {
                    conflict.close()
                    const top = root.pageStack.layers.currentItem
                    const form = top as TransactionForm
                    const review = top as ReviewPage
                    if (form) form.reviewAgain()
                    else if (review) review.reviewAgain()
                }
            }
        ]
    }

    Shortcut { sequence: "Ctrl+Shift+N"; enabled: !root.deployment && !root.globalMenu; onActivated: root.newWindow() }
    Shortcut { sequence: "Ctrl+O"; enabled: !root.deployment && !root.globalMenu; onActivated: root.runFileAction(root.openBooks) }
    Shortcut { sequence: "Ctrl+Shift+S"; enabled: !root.deployment && root.hasBooks && !root.globalMenu; onActivated: root.saveCopy() }
    Shortcut { sequence: "Ctrl+Shift+W"; enabled: !root.globalMenu; onActivated: root.closeWindow() }
    Shortcut { sequence: "Ctrl+Q"; enabled: !root.globalMenu; onActivated: WindowManager.quit() }
    Shortcut { sequence: StandardKey.HelpContents; enabled: root.desktopMenus && !root.globalMenu; onActivated: root.openHelp() }
    Shortcut { sequence: StandardKey.Preferences; enabled: root.hasBooks; onActivated: root.openSettings() }
    Shortcut {
        sequence: StandardKey.Find
        enabled: root.hasBooks && root.pageStack.layers.depth === 1 && !chooser.opened && !booksSheet.drawerOpen
        onActivated: root.findTransactions()
    }
    Shortcut {
        sequence: StandardKey.New
        enabled: root.canWrite && root.pageStack.layers.depth === 1 && !chooser.opened
            && (root.activePage instanceof OverviewPage || root.activePage instanceof AccountsPage || root.activePage instanceof RegisterPage)
        onActivated: {
            const register = root.activePage as RegisterPage
            root.openChooser(register?.account ?? "")
        }
    }
    Instantiator {
        model: ["Overview", "Accounts", "Funds", "Cards", "Loans", "People", "Reports", "Activity", "Recurring"]
        delegate: Shortcut { required property int index; required property string modelData; sequence: "Ctrl+" + (index + 1); enabled: root.hasBooks; onActivated: root.go(modelData) }
    }
    Kirigami.OverlayDrawer {
        id: booksSheet
        edge: Qt.BottomEdge
        modal: true
        handleVisible: false
        width: root.width
        height: Math.min(root.height * 0.9, booksContent.implicitHeight + 32)
        contentItem: ColumnLayout {
            id: booksContent
            spacing: 8
            RowLayout {
                Kirigami.Heading { text: i18n("Books"); Layout.fillWidth: true }
                Controls.ToolButton { text: i18n("Close"); implicitHeight: 48; onClicked: booksSheet.close() }
            }
            Controls.Label { text: root.bookSource ? root.bookSource.name : "Kabacus"; font.bold: true; Layout.fillWidth: true }
            Controls.Label { text: root.bookSource && root.bookSource.kind === "local" ? i18n("On this computer") + " · " + root.bookSource.path : root.bookSource ? root.bookSource.url : root.connection.socket_path; wrapMode: Text.WrapAnywhere; Layout.fillWidth: true }
            Controls.Label { text: i18n("Open Recent"); font.bold: true }
            ListView {
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(contentHeight, root.height * 0.25)
                clip: true
                model: root.recentBooks
                delegate: Controls.ItemDelegate {
                    required property var modelData
                    width: ListView.view.width
                    implicitHeight: 48
                    text: modelData.name
                    onClicked: { booksSheet.close(); root.runFileAction(function() { root.openSource(modelData) }) }
                }
            }
            Repeater {
                model: [i18n("New Books…"), i18n("Open Books…"), i18n("Save a Copy As…"), i18n("Connect to a Server…")]
                delegate: Controls.ItemDelegate {
                    required property string modelData
                    required property int index
                    Layout.fillWidth: true
                    implicitHeight: 48
                    text: modelData
                    enabled: index !== 2 || root.hasBooks
                    onClicked: { booksSheet.close(); root.runFileAction([root.newBooks, root.openBooks, root.saveCopy, root.connectServer][index]) }
                }
            }
        }
    }
    Controls.Menu {
        id: filePopup
        Controls.MenuItem { text: i18n("New Window"); onTriggered: root.newWindow() }
        Controls.MenuItem { text: i18n("New Books…"); onTriggered: root.runFileAction(root.newBooks) }
        Controls.MenuItem { text: i18n("Open Books…"); onTriggered: root.runFileAction(root.openBooks) }
        Controls.Menu { id: popupRecent; title: i18n("Open Recent")
            Instantiator { model: root.recentBooks
                delegate: Controls.MenuItem { required property var modelData; text: modelData.name; onTriggered: root.runFileAction(function() { root.openSource(modelData) }) }
                onObjectAdded: function(index, object) { popupRecent.insertItem(index, object) }
                onObjectRemoved: function(index, object) { popupRecent.removeItem(object) }
            }
        }
        Controls.MenuSeparator {}
        Controls.MenuItem { text: i18n("Save a Copy As…"); enabled: root.hasBooks; onTriggered: root.saveCopy() }
        Controls.MenuItem { text: i18n("Close Window"); onTriggered: root.closeWindow() }
        Controls.MenuSeparator {}
        Controls.MenuItem { text: i18n("Connect to a Server…"); onTriggered: root.runFileAction(root.connectServer) }
        Controls.MenuSeparator {}
        Controls.MenuItem { text: i18n("Quit"); onTriggered: WindowManager.quit() }
    }
    Dialogs.FileDialog {
        id: openDialog
        title: i18n("Open Books…")
        nameFilters: ["Kabacus (*.kabacus)"]
        onAccepted: { const path = root.localPath(selectedFile); root.openSource({ kind: "local", path: path, name: path.split("/").pop().replace(/\.kabacus$/, "") }) }
    }
    Dialogs.FileDialog {
        id: saveDialog
        property string mode: "new"
        title: mode === "new" ? i18n("New Books…") : i18n("Save a Copy As…")
        fileMode: Dialogs.FileDialog.SaveFile
        defaultSuffix: "kabacus"
        nameFilters: ["Kabacus (*.kabacus)"]
        onAccepted: {
            if (mode === "copy") { const error = root.ledger.saveCopy(root.localPath(selectedFile)); if (error) root.showPassiveNotification(error) }
            else { setupDialog.path = root.localPath(selectedFile); setupDialog.open() }
        }
    }
    Kirigami.Dialog {
        id: setupDialog
        property string problem: ""
        property string path: ""
        title: i18n("New Books…")
        standardButtons: Kirigami.Dialog.NoButton
        preferredWidth: Kirigami.Units.gridUnit * 28
        ColumnLayout {
            Controls.Label { text: setupDialog.path; wrapMode: Text.WrapAnywhere; Layout.fillWidth: true }
            Controls.Label { text: setupDialog.problem; visible: text !== ""; wrapMode: Text.Wrap; Layout.fillWidth: true }
            Kirigami.FormLayout {
                Controls.TextField { id: booksName; Accessible.name: i18n("Name"); Kirigami.FormData.label: i18n("Name"); text: "Household"; Layout.fillWidth: true }
                Controls.TextField { id: currency; Accessible.name: i18n("Currency"); Kirigami.FormData.label: i18n("Currency"); text: "USD"; Layout.fillWidth: true }
                Controls.TextField { id: firstAccount; Accessible.name: i18n("First account"); Kirigami.FormData.label: i18n("First account"); text: "assets:bank:checking"; Layout.fillWidth: true }
            }
            Controls.Button { text: i18n("Create books"); enabled: booksName.text !== "" && currency.text !== "" && firstAccount.text !== ""; onClicked: {
                const error = root.ledger.newBooks(setupDialog.path, booksName.text, currency.text, firstAccount.text)
                if (error) { setupDialog.problem = error; return }
                setupDialog.problem = ""
                setupDialog.close()
                while (root.pageStack.layers.depth > 1) root.pageStack.layers.pop()
                root.bookSource = { kind: "local", path: setupDialog.path, name: booksName.text }
                root.current = "Overview"
                root.pageStack.clear()
                root.pageStack.push(overviewPage)
                root.remember()
                root.openAccountSetup()
            } }
        }
    }
    Kirigami.Dialog {
        id: connectDialog
        title: i18n("Connect to a Server…")
        standardButtons: Kirigami.Dialog.NoButton
        preferredWidth: Kirigami.Units.gridUnit * 30
        ColumnLayout {
            Kirigami.FormLayout {
                Controls.TextField { id: serverAddress; Accessible.name: i18n("Server address"); Kirigami.FormData.label: i18n("Server address"); placeholderText: "https://books.example.org"; Layout.fillWidth: true }
                Controls.TextField { id: privateCa; Accessible.name: i18n("Private CA"); Kirigami.FormData.label: i18n("Private CA"); Layout.fillWidth: true }
            }
            Controls.Button { text: i18n("Test connection"); onClicked: { const result = JSON.parse(root.ledger.testConnection("remote", "", serverAddress.text, privateCa.text)); root.showPassiveNotification(result.error || result.message) } }
            Controls.Button { text: i18n("Connect"); enabled: serverAddress.text.startsWith("https://"); onClicked: { root.openSource({ kind: "remote", url: serverAddress.text, name: serverAddress.text.replace("https://", ""), private_ca: privateCa.text }); connectDialog.close() } }
        }
    }
    Timer {
        interval: 500; repeat: true; running: root.hasBooks
        onTriggered: { const next = JSON.parse(root.ledger.agentActivity()) || {}; if (next.expires_at !== root.agent.expires_at) root.ledger.check(); root.agent = next }
    }
}
