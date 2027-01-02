// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Cash on Hand first, beside the free money it comes from, then the
// warnings that put it at risk (each with the one action that fixes it),
// then the reserves and cards it's kept apart from. Each figure says what it
// means behind its ⓘ, and every row opens where it can be changed.
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import org.kde.kirigami as Kirigami
import me.hallb.kabacus

Kirigami.ScrollablePage {
    id: page
    objectName: "overview"
    title: i18n("Overview")

    required property var app
    readonly property var ledger: app.ledger
    readonly property var overview: fetch.value
    readonly property int reservePreviewLimit: 5
    readonly property int warningCount: overview ? overview.warnings.length : 0
    readonly property int pendingCount: page.app.bankStatus?.pending_count || 0
    readonly property string problem: fetch.problem
    property Fetch fetch: Fetch { ledger: page.ledger; view: "overview"; owner: page }

    // Each warning's one fix.
    function fix(w) {
        if (w.target === "card") app.go("Cards", { focusCard: w.account })
        else if (w.target === "register") app.go("Accounts", { open: w.account || "expenses:uncategorized" })
        else if (w.target === "funds") app.go("Funds")
        else if (w.target === "settings") app.openSettings()
    }

    actions: [addAction, page.app.searchAction, page.app.refreshAction]
    Kirigami.Action {
        id: addAction
        text: i18n("Add")
        icon.name: "list-add"
        displayHint: Kirigami.DisplayHint.KeepVisible
        enabled: page.app.canWrite
        onTriggered: page.app.openChooser()
    }

    ColumnLayout {
        spacing: Kirigami.Units.largeSpacing

        Controls.Button {
            id: pendingImport
            visible: page.app.canWrite && page.pendingCount > 0
            Layout.fillWidth: true
            Layout.minimumHeight: 48
            text: i18n("Transactions to import (%1)", page.pendingCount)
            Accessible.name: text
            onClicked: page.app.openPendingImport()
            contentItem: RowLayout {
                Controls.Label {
                    text: pendingImport.text
                    Layout.fillWidth: true
                    wrapMode: Text.Wrap
                }
                Kirigami.Icon {
                    source: "go-next"
                    Layout.preferredWidth: Kirigami.Units.iconSizes.small
                    Layout.preferredHeight: Kirigami.Units.iconSizes.small
                }
            }
            background: Rectangle {
                radius: Kirigami.Units.smallSpacing
                color: pendingImport.down || pendingImport.hovered
                    ? Kirigami.Theme.backgroundColor : Kirigami.Theme.alternateBackgroundColor
                border.color: pendingImport.activeFocus ? Kirigami.Theme.highlightColor : Kirigami.Theme.neutralTextColor
                border.width: pendingImport.activeFocus ? 2 : 1
            }
        }

        Kirigami.PlaceholderMessage {
            visible: page.overview === null
            Layout.fillWidth: true
            text: page.app.needsSignIn ? i18n("Not signed in") : page.problem !== "" ? i18n("Can't load Cash on Hand") : i18n("Loading…")
            explanation: page.problem
        }

        // Two columns, each card half the page, where there's room (a
        // desktop or tablet window); one on a phone, and beside a register
        // on a wide window, where the page is a narrow column.
        GridLayout {
            id: grid
            visible: page.overview !== null
            columns: !page.app.narrow && page.width >= Kirigami.Units.gridUnit * 30 ? 2 : 1
            uniformCellWidths: true
            columnSpacing: Kirigami.Units.largeSpacing
            rowSpacing: Kirigami.Units.largeSpacing
            Layout.fillWidth: true

            // Cash on Hand, and the sum it comes from behind Money on Hand.
            Controls.Pane {
                Layout.row: page.app.narrow ? 0 : page.warningCount
                Layout.column: 0
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.alignment: Qt.AlignTop
                contentItem: ColumnLayout {
                    spacing: Kirigami.Units.smallSpacing
                    Controls.Pane {
                        Layout.fillWidth: true
                        padding: Kirigami.Units.gridUnit
                        bottomPadding: 3 * Kirigami.Units.gridUnit
                        background: Canvas {
                            onWidthChanged: requestPaint()
                            onHeightChanged: requestPaint()
                            onPaint: {
                                const ctx = getContext("2d")
                                ctx.reset()
                                for (const edge of [0, 8]) {
                                    const right = width - edge
                                    const bottom = height - edge
                                    ctx.beginPath()
                                    ctx.moveTo(edge + 14, edge)
                                    ctx.lineTo(right - 14, edge)
                                    ctx.quadraticCurveTo(right, edge, right, edge + 14)
                                    ctx.lineTo(right, bottom - 32)
                                    ctx.lineTo(width / 2, bottom)
                                    ctx.lineTo(edge, bottom - 32)
                                    ctx.lineTo(edge, edge + 14)
                                    ctx.quadraticCurveTo(edge, edge, edge + 14, edge)
                                    ctx.closePath()
                                    if (edge === 0) {
                                        ctx.fillStyle = "#522942"
                                        ctx.fill()
                                    } else {
                                        ctx.strokeStyle = "#e4b891"
                                        ctx.setLineDash([4, 5])
                                        ctx.stroke()
                                    }
                                }
                            }
                        }
                        contentItem: ColumnLayout {
                            RowLayout {
                                Kirigami.Heading { text: i18n("In your pocket"); level: 3; color: "white"; horizontalAlignment: Text.AlignHCenter; Layout.fillWidth: true; wrapMode: Text.Wrap }
                                InfoButton {
                                    icon.color: "white"
                                    text: i18n("About your pocket")
                                    topic: i18n("In your pocket")
                                    explanation: i18n("You can spend this money now. We left out the money you set aside for bills and card payments.")
                                }
                            }
                            Money {
                                objectName: "cashOnHand"
                                amount: page.overview ? page.overview.cash_on_hand : null
                                font.pointSize: Kirigami.Theme.defaultFont.pointSize * 2.6
                                font.weight: Font.Medium
                                colored: false
                                Layout.fillWidth: true
                                wrapMode: Text.Wrap
                                color: "white"
                                horizontalAlignment: Text.AlignHCenter
                                Accessible.name: i18nc("%1 is an amount", "Available to spend %1", text)
                            }
                            Controls.Label { text: i18n("Available to spend"); color: "white"; horizontalAlignment: Text.AlignHCenter; Layout.fillWidth: true; wrapMode: Text.Wrap }
                        }
                    }
                    Controls.Button {
                        id: shortfall
                        readonly property var bill: page.overview?.next_shortfall
                        visible: !!bill
                        Layout.fillWidth: true
                        Layout.minimumHeight: 48
                        text: bill ? [bill.name, i18n("Due %1", new Date(bill.due + "T12:00:00").toLocaleDateString(Qt.locale(), Locale.ShortFormat)),
                            i18nc("%1 is an amount", "%1 still needed", bill.amount.formatted)].join(" · ") : ""
                        contentItem: Controls.Label { text: shortfall.text; textFormat: Text.PlainText; wrapMode: Text.Wrap }
                        onClicked: page.app.go("Funds")
                    }
                    Repeater {
                        model: page.overview?.duplicate_satchels || []
                        delegate: DuplicateSatchel {
                            required property var modelData
                            app: page.app
                            group: modelData
                            Layout.fillWidth: true
                        }
                    }
                    Kirigami.Separator { Layout.fillWidth: true }
                    // Closed at first, on every form factor: Cash on Hand is
                    // the figure, the sum is there when asked for.
                    RowLayout {
                        Layout.fillWidth: true
                        Controls.ToolButton {
                            id: breakdown
                            objectName: "moneyOnHand"
                            checkable: true
                            text: i18n("How it's worked out")
                            Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                            icon.name: checked ? "arrow-up" : "arrow-down"
                            display: Controls.AbstractButton.TextBesideIcon
                            Accessible.name: i18n("Money on Hand")
                        }
                        InfoButton {
                            visible: breakdown.checked
                            text: i18n("About Money on Hand")
                            topic: i18n("Money on Hand")
                            explanation: i18n("This total includes the money in your bank accounts and the money people owe you. Your pocket excludes what people owe you and what you set aside.")
                        }
                        Item { Layout.fillWidth: true }
                        Money { visible: breakdown.checked; amount: page.overview ? page.overview.money_on_hand : null; colored: false }
                    }
                    GridLayout {
                        visible: breakdown.checked
                        columns: 2
                        Layout.fillWidth: true
                        // Wraps rather than elides: translations run longer.
                        Controls.Label { text: i18n("− Money set aside"); Layout.fillWidth: true; wrapMode: Text.Wrap }
                        Money { amount: page.overview ? page.overview.future_allocations : null; colored: false }
                        Controls.Label { text: i18n("− Receivables (owed to you)"); Layout.fillWidth: true; wrapMode: Text.Wrap }
                        Money { amount: page.overview ? page.overview.receivables : null; colored: false }
                    }
                    Insights { app: page.app; Layout.fillWidth: true }
                    Item { Layout.fillHeight: true }
                }
            }

            // Only accounts with free money (views.rs leaves the rest
            // off); each opens its register.
            Kirigami.AbstractCard {
                Layout.row: page.warningCount + (grid.columns === 1 ? 1 : 0)
                Layout.column: grid.columns - 1
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.alignment: Qt.AlignTop
                contentItem: ColumnLayout {
                    Kirigami.Heading { text: i18n("Available by account"); level: 3; Layout.fillWidth: true; wrapMode: Text.Wrap }
                    Repeater {
                        model: page.overview ? page.overview.homes : []
                        delegate: Controls.ItemDelegate {
                            id: homeDelegate
                            required property var modelData
                            Layout.fillWidth: true
                            Layout.minimumHeight: page.app.narrow ? 56 : implicitHeight
                            Accessible.name: i18nc("%1 is an account, %2 its free money", "%1 free %2", modelData.name, modelData.free.text)
                            onClicked: page.app.showRegister(modelData.account, modelData.name)
                            contentItem: RowLayout {
                                Controls.Label { text: homeDelegate.modelData.name; elide: Text.ElideRight; Layout.fillWidth: true }
                                Money { amount: homeDelegate.modelData.free; colored: false }
                            }
                        }
                    }
                    Controls.Label {
                        visible: page.overview !== null && page.overview.homes.length === 0
                        text: i18n("No account has free money right now.")
                        wrapMode: Text.Wrap
                        Layout.fillWidth: true
                    }
                    Item { Layout.fillHeight: true }
                }
            }

            // Warnings, each with its fix, across the page.
            Repeater {
                model: page.overview ? page.overview.warnings : []
                delegate: Kirigami.InlineMessage {
                    id: warningDelegate
                    required property int index
                    Layout.row: index + (page.app.narrow ? 1 : 0)
                    Layout.column: 0
                    required property var modelData
                    Layout.fillWidth: true
                    Layout.columnSpan: grid.columns
                    visible: true
                    text: modelData.message
                    type: modelData.code === "negative-free-money" ? Kirigami.MessageType.Error
                        : modelData.code === "unclassified" || modelData.code === "duplicate-display-name"
                            ? Kirigami.MessageType.Information : Kirigami.MessageType.Warning
                    actions: modelData.action !== "" ? [fixAction] : []
                    Kirigami.Action {
                        id: fixAction
                        text: warningDelegate.modelData.action
                        onTriggered: page.fix(warningDelegate.modelData)
                    }
                }
            }

            // Reserves (funds): only those with money in them (views.rs
            // leaves the rest off; the Reserves page has them all). Each
            // opens the set-aside form for it, where it can be topped up,
            // released or moved.
            Kirigami.AbstractCard {
                Layout.row: page.warningCount + (grid.columns === 1 ? 3 : 1)
                Layout.column: 0
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.alignment: Qt.AlignTop
                contentItem: ColumnLayout {
                    RowLayout {
                        Kirigami.Heading { text: i18n("Satchels"); level: 3; Layout.fillWidth: true; wrapMode: Text.Wrap }
                        Money { amount: page.overview ? page.overview.funds_total : null; colored: false }
                    }
                    Controls.Label { text: i18n("Money set aside"); Layout.fillWidth: true; wrapMode: Text.Wrap }
                    Repeater {
                        model: page.overview ? page.overview.funds.slice(0, page.reservePreviewLimit) : []
                        delegate: Controls.ItemDelegate {
                            id: fundDelegate
                            required property var modelData
                            Layout.fillWidth: true
                            Layout.minimumHeight: page.app.narrow ? 56 : implicitHeight
                            Accessible.name: modelData.name
                            enabled: page.app.canWrite
                            onClicked: page.app.openForm("set_aside", { from: modelData.home, to: modelData.account })
                            contentItem: RowLayout {
                                Canvas {
                                    Layout.preferredWidth: 30
                                    Layout.preferredHeight: 30
                                    readonly property color ink: Kirigami.Theme.textColor
                                    onInkChanged: requestPaint()
                                    onPaint: {
                                        const ctx = getContext("2d")
                                        ctx.reset()
                                        ctx.scale(width / 24, height / 24)
                                        ctx.strokeStyle = ink
                                        ctx.lineWidth = 1.6
                                        ctx.lineJoin = "round"
                                        ctx.lineCap = "round"
                                        ctx.beginPath()
                                        ctx.moveTo(9, 7)
                                        ctx.lineTo(6.5, 2.5)
                                        ctx.lineTo(12, 3.5)
                                        ctx.lineTo(17.5, 2.5)
                                        ctx.lineTo(15, 7)
                                        ctx.bezierCurveTo(18, 10, 21, 14, 20.5, 18)
                                        ctx.quadraticCurveTo(20, 22, 12, 22)
                                        ctx.quadraticCurveTo(4, 22, 3.5, 18)
                                        ctx.bezierCurveTo(3, 14, 6, 10, 9, 7)
                                        ctx.closePath()
                                        ctx.moveTo(7.5, 7)
                                        ctx.lineTo(16.5, 7)
                                        ctx.stroke()
                                    }
                                }
                                Controls.Label { text: fundDelegate.modelData.name; elide: Text.ElideRight; Layout.fillWidth: true }
                                Money { amount: fundDelegate.modelData.amount; colored: false }
                            }
                        }
                    }
                    Controls.Button {
                        visible: page.overview !== null && page.overview.funds.length > page.reservePreviewLimit
                        Layout.minimumHeight: page.app.narrow ? 48 : implicitHeight
                        text: page.app.labels.Funds
                        icon.name: page.LayoutMirroring.enabled ? "go-previous" : "go-next"
                        flat: true
                        onClicked: page.app.go("Funds")
                    }
                    Controls.Label {
                        visible: page.overview !== null && page.overview.funds.length === 0
                        text: i18n("Nothing is set aside yet")
                        wrapMode: Text.Wrap
                        Layout.fillWidth: true
                    }
                    Item { Layout.fillHeight: true }
                }
            }

            // Each card opens on the Cards page.
            Kirigami.AbstractCard {
                Layout.row: page.warningCount + (grid.columns === 1 ? 2 : 1)
                Layout.column: grid.columns - 1
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.alignment: Qt.AlignTop
                contentItem: ColumnLayout {
                    Kirigami.Heading { text: page.app.labels.Cards; level: 3; Layout.fillWidth: true; wrapMode: Text.Wrap }
                    Repeater {
                        model: page.overview ? page.overview.cards : []
                        delegate: Controls.ItemDelegate {
                            id: cardDelegate
                            required property var modelData
                            Layout.fillWidth: true
                            Layout.minimumHeight: page.app.narrow ? 56 : implicitHeight
                            Accessible.name: modelData.name
                            onClicked: page.app.go("Cards", { focusCard: modelData.card })
                            contentItem: ColumnLayout {
                                RowLayout {
                                    Layout.fillWidth: true
                                    Controls.Label { text: cardDelegate.modelData.name; elide: Text.ElideRight; Layout.fillWidth: true }
                                    Kirigami.Chip {
                                        closable: false
                                        checkable: false
                                        text: cardDelegate.modelData.covered ? i18nc("a card's reserve covers what it owes", "covered") : i18nc("%1 is an amount", "%1 still needed", cardDelegate.modelData.short.text)
                                        onClicked: page.app.go("Cards", { focusCard: cardDelegate.modelData.card })
                                    }
                                }
                                GridLayout {
                                    columns: 2
                                    Layout.fillWidth: true
                                    Controls.Label { text: i18n("Owes"); Layout.fillWidth: true; wrapMode: Text.Wrap }
                                    Money { amount: cardDelegate.modelData.owed; colored: false }
                                    Controls.Label { text: i18n("Set Aside for Credit Card Payments"); Layout.fillWidth: true; wrapMode: Text.Wrap }
                                    Money { amount: cardDelegate.modelData.reserve; colored: false }
                                }
                            }
                        }
                    }
                    Controls.Label {
                        text: i18n("Set aside enough to pay each card in full.")
                        wrapMode: Text.Wrap
                        Layout.fillWidth: true
                    }
                    Item { Layout.fillHeight: true }
                }
            }
        }

        Controls.Label {
            Layout.fillWidth: true
            visible: text.length > 0
            text: page.overview?.activity_problem ?? ""
            wrapMode: Text.Wrap
        }
        Repeater {
            model: page.overview?.activity ?? []
            delegate: Kirigami.AbstractCard {
                id: activityCard
                required property int index
                required property var modelData
                readonly property string heading: index === 0 ? i18n("Cash flow") : i18n("Income statement")
                readonly property var labels: index === 0
                    ? [i18n("Cash in"), i18n("Cash out"), i18n("Net:")]
                    : [i18n("Income"), i18n("Expenses"), i18n("Net income")]
                Layout.fillWidth: true
                contentItem: ColumnLayout {
                    Controls.Label {
                        text: activityCard.heading
                        font.bold: true
                        Accessible.role: Accessible.Heading
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: Kirigami.Units.smallSpacing * 2
                        Repeater {
                            model: activityCard.labels
                            delegate: RowLayout {
                                id: legendEntry
                                required property int index
                                required property string modelData
                                Rectangle {
                                    implicitWidth: 9
                                    implicitHeight: 9
                                    radius: legendEntry.index === 2 ? 5 : 0
                                    color: legendEntry.index === 0 ? Kirigami.Theme.highlightColor : Kirigami.Theme.textColor
                                    opacity: legendEntry.index === 1 ? 0.65 : 1
                                }
                                Controls.Label { text: legendEntry.modelData }
                            }
                        }
                    }
                    Canvas {
                        id: chart
                        Layout.fillWidth: true
                        Layout.preferredHeight: Kirigami.Units.gridUnit * 8
                        readonly property var chartData: activityCard.modelData
                        readonly property color accent: Kirigami.Theme.highlightColor
                        readonly property color ink: Kirigami.Theme.textColor
                        readonly property color surface: Kirigami.Theme.backgroundColor
                        readonly property bool mirrored: chart.LayoutMirroring.enabled
                        Accessible.role: Accessible.Chart
                        Accessible.name: activityCard.heading
                        onChartDataChanged: requestPaint()
                        onWidthChanged: requestPaint()
                        onHeightChanged: requestPaint()
                        onAccentChanged: requestPaint()
                        onInkChanged: requestPaint()
                        onSurfaceChanged: requestPaint()
                        onMirroredChanged: requestPaint()
                        onPaint: {
                            const ctx = getContext("2d")
                            ctx.reset()
                            const points = chartData.points
                            if (!points.length) return
                            const y = v => 10 + v * (height - 34) / 1000
                            const zero = y(chartData.zero)
                            const stride = (width - 32) / points.length
                            const bar = Math.min(10, stride / 3)
                            ctx.fillStyle = ink
                            ctx.fillRect(mirrored ? 8 : 24, zero, width - 32, 1)
                            ctx.textAlign = mirrored ? "left" : "right"
                            ctx.fillText("0", mirrored ? width - 20 : 20, Math.max(12, zero + 4))
                            for (let i = 0; i < points.length; i++) {
                                const along = 24 + stride * (i + 0.5)
                                const x = mirrored ? width - along : along
                                const positions = points[i].positions
                                for (let j = 0; j < 2; j++) {
                                    const end = y(positions[j])
                                    ctx.fillStyle = j === 0 ? accent : ink
                                    ctx.globalAlpha = j === 0 ? 1 : 0.65
                                    ctx.fillRect(x + (j === 0 ? -bar - 1 : 1) * (mirrored ? -1 : 1)
                                        - (mirrored ? bar : 0), Math.min(zero, end), bar, Math.abs(end - zero))
                                }
                                ctx.globalAlpha = 1
                                ctx.fillStyle = ink
                                ctx.strokeStyle = surface
                                ctx.beginPath()
                                ctx.arc(x, y(positions[2]), 3.5, 0, 2 * Math.PI)
                                ctx.fill()
                                ctx.stroke()
                                if (i === 0 || i === Math.floor(points.length / 2) || i === points.length - 1) {
                                    ctx.textAlign = "center"
                                    ctx.fillText(points[i].month, Math.max(25, Math.min(width - 25, x)), height - 4)
                                }
                            }
                        }
                    }
                    Controls.Button {
                        id: details
                        text: i18n("Details")
                        checkable: true
                    }
                    Repeater {
                        model: details.checked ? activityCard.modelData.points : []
                        delegate: ColumnLayout {
                            id: monthRow
                            required property var modelData
                            Layout.fillWidth: true
                            Controls.Button {
                                id: monthDetails
                                text: monthRow.modelData.month
                                checkable: true
                            }
                            Repeater {
                                model: monthDetails.checked ? activityCard.labels : []
                                delegate: RowLayout {
                                    id: amountRow
                                    required property int index
                                    required property string modelData
                                    Layout.fillWidth: true
                                    Controls.Label { text: amountRow.modelData; wrapMode: Text.Wrap; Layout.fillWidth: true }
                                    Money { amount: monthRow.modelData.amounts[amountRow.index]; colored: false }
                                }
                            }
                            Repeater {
                                model: monthDetails.checked ? monthRow.modelData.cash_details : []
                                delegate: RowLayout {
                                    id: cashDetail
                                    required property var modelData
                                    Layout.fillWidth: true
                                    Controls.Label { text: cashDetail.modelData.name; wrapMode: Text.Wrap; Layout.fillWidth: true }
                                    Money { amount: cashDetail.modelData.amount; colored: false }
                                }
                            }
                        }
                    }
                }
            }
        }
        // On a phone, room for the floating Add button.
        Item { visible: page.app.narrow; Layout.preferredHeight: Kirigami.Units.gridUnit * 4 }
    }
}
