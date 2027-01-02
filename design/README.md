<!-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me> -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Kabacus design system

The [Kabacus manual](https://kabacus.hallb.me/wiki) defines product behavior.

## Visual direction

Give the current book, page title, amounts, and next action a clear order.
Use familiar names, exact figures and plain language. Show the amount still
needed in money. Keep detailed calculations available on demand.

Use crisp type, clean white surfaces, and fine edges where sections meet.
Use the plum Kabacus emblem as the mark of identity. Keep the working
surfaces matte and leave room around important figures. Use hairline rules
and brief transitions that show a change of state.

Use a black-and-white PWA shell with plum as the primary theme color. Keep
the ground and reading surfaces neutral. Use plum for the primary action,
links, keyboard focus, and selection. The
[Kabacus emblem](../apps/kabacus-ui/src/icon.svg) uses two open side posts
and two rails, with one round bead on the upper left and one on the lower
right. Check the mark at app-icon and favicon sizes.
Use [Selvedge](https://brannen.hallb.me/design) for restraint and fine edges.
Keep the working surfaces flat and reserve elevation for overlays.

Align the app bar, page heading, and content to a common grid. On Overview,
center the spendable amount inside a plum pocket with a fine inset seam.
Outline each drawstring bag with the same stroke as the navigation icons.
Keep its name and balance beside the icon.
Show the next shortfall with the name, due date and
amount still needed. In Accounts, carry the
same surface through the ledger. Use signs and labels for financial meaning.
Explain financial terms in plain language. Green marks money flowing in.
Red marks money flowing out. Use neutral ink for totals and for transfers
between accounts in the same book. Keep signs and labels visible in every mode.

### Signature details

- **The AI Assistant.** When enabled, show timely suggestions in the context
  of the book. Give each suggestion a specific reason and a link to the
  relevant records.
- **The amount line.** Use one prominent total on Overview. Set it in
  light ink on plum with tabular figures. Align the supporting amounts on one
  edge and keep their labels on the other. Use the same alignment in the
  register and transaction review.
- **The fine rule.** Use a single hairline to mark a change in hierarchy,
  for example between a total and its breakdown or above a review footer.
  Group related items with space. Use a table for a ledger and native
  separators where the platform supplies them.
- **The plum accent.** Pair one filled plum action with quieter secondary
  actions. Give the selected destination a pale plum surface and a clear
  state. Keep the navigation bar, dialogs, and controls in their familiar
  places. On native apps, express these roles through the platform theme.
- **The finished interaction.** Keep pressed feedback immediate and still.
  Keep action labels visible, let focus follow the task, and put the save
  result next to the work it confirms. Preserve the draft when the user
  goes back from review.

Use Inter with a system sans-serif fallback on web. Use the system font on
KDE, Android, and iOS. Use Playfair Display for editorial material outside the app.
Use the Kabacus mark for identity and platform symbolic icons for commands.
Keep icon-only actions named and give rail icons a tooltip on focus or hover.
Use action names on buttons and sidebar items. Keep key combinations out of
these labels. Let native application menus show shortcuts in the usual way.

### Native apps

Carry the figure hierarchy, aligned amounts, fine separators, and plum
emblem across the native apps. Keep the same order on Overview: page title, cash
total, then the breakdown. In transaction review, align the before and
after amounts and put one primary Save action in the native action area.

- **KDE.** Use Kirigami pages and headings, Qt Quick Controls, and the
  system font and icons. Use `Kirigami.Theme` for surfaces, text, and
  contrast pairs. Let Breeze and other KDE themes supply their own focus,
  selection, and default-button treatment. Use plum for the emblem and
  app-owned identity details. Keep ledger text in the theme foreground. See [Colors and themes in Kirigami](https://develop.kde.org/docs/getting-started/kirigami/style-colors/).
- **Android.** Use Material 3 navigation, buttons, sheets, and typography.
  Set plum in the branded light and dark `MaterialTheme` color schemes
  with paired `primary` and `onPrimary` roles. Keep the existing dynamic
  color behavior where available. With a dynamic scheme, keep plum in the
  emblem and let Material supply the control colors. Use a flat
  `Surface` and `HorizontalDivider` for the cash summary. See
  [Material Design 3 in Compose](https://developer.android.com/develop/ui/compose/designsystems/material3).
- **iOS.** Use the existing SwiftUI `TabView` in compact widths and
  `NavigationSplitView` in regular widths. Use system surfaces and text,
  plum for the app tint, and `monospacedDigit()` for comparable amounts.
  Keep system Back, sheet actions, and Dynamic Type.

Compare Overview and review in KDE light and dark themes, Android branded
and dynamic schemes, and iOS light and dark appearances. The cash total,
breakdown, and primary action should have the same visual order in every scheme.

## Foundations

Use these role names in designs and reviews. These values specify web
appearance. KDE maps surfaces, type, controls, and focus to Kirigami and Qt
Quick Controls. Android maps them to Material 3, including system dynamic
color where available. iOS maps them to SwiftUI system roles. Verify the
resulting pairs in each platform theme.

| Web role | Light | Dark | Use |
|---|---|---|---|
| Ground | `#F7F7F8` | `#121214` | Shell background around the workspace |
| Surface | `#FFFFFF` | `#1B1B1E` | Ledger, form, and panel backgrounds |
| Ink | `#18181B` | `#F4F4F5` | Working text and ordinary balances |
| Muted ink | `#5C5C65` | `#B0B0BA` | Captions and secondary labels |
| Rule | `#E1E1E5` | `#3B3B42` | Decorative separators |
| Control edge | `#767680` | `#80808A` | Boundaries that identify a control on ground or surface |
| Primary action / on action | `#633653` / `#FFFFFF` | `#D6ACCF` / `#18181B` | Filled primary buttons |
| Plum accent | `#633653` | `#D6ACCF` | Links, focus rings, and selected labels |
| Selection surface | `#F2EAF1` | `#382839` | Selected row or destination, paired with plum or ink |

Keep the existing [semantic tokens](tokens.json) for signed balances, warnings,
row tints, and allocation fills as the baseline. Use neutral ink for ordinary
balances and a sign or label with each semantic color. Use distinct labels
for selection, correction, and attention.
On selected rows, use the selection foreground and retain the amount's sign.
Check every semantic token on its actual surface before adopting the new
palette. Separate the focus ring from filled controls with a gap in the
surrounding surface color. Check the ring against its actual surroundings.

| Scale | Target | Mapping |
|---|---|---|
| Page title, section title | 28/36, 20/28 | Web size/line height in CSS px. Use native title roles elsewhere. |
| Body, supporting text | 16/24, 14/20 | Use native body and label roles. Let text wrap and scale. |
| Amounts | Body in rows, 32/40 for the overview total | Use tabular lining figures where the font supports them. |
| Space | 4, 8, 12, 16, 24, 32 | Use 8 for related items, 16 for control groups, and 24 or 32 between sections. Use logical units and native spacing equivalents. |
| Icon | 16 inline, 24 for controls | Keep the icon separate from the hit area. |
| Corner | 4 for tags, 8 for web controls and panels | Use native shapes for native components. |
| Motion | Immediate press feedback, up to 150 ms for a web state transition | Keep layout stable. Honor reduced motion and show financial data immediately. |

Use at least 4.5:1 for normal text and 3:1 for large text and meaningful control
boundaries or graphics. Aim for 48 × 48 logical units on touch controls
(CSS px on web, Qt logical px on KDE, dp on Android). Use at least 44 × 44 pt
on iOS. On web with a pointer,
use at least 24 × 24 CSS px for targets. Keep keyboard focus visible and clear
of sticky bars and overlays. Use visible labels for fields and text alongside
status icons. Support zoom, large system text, and right-to-left layout.

## Window layouts

| Available width | Shell | Content |
|---|---|---|
| Below 600 | Labeled bottom navigation and native back | One pane. Show a detail or review on its own screen when it needs the space. |
| 600–1199 | Icon rail with named destinations | Desktop layout with room for list and detail where both fit. |
| 1200 and above | Labeled sidebar or native navigation rail | Keep related content visible side by side where useful. |

Read the width cutoffs from [shared tokens](tokens.json). Web uses CSS px,
KDE uses Qt logical px, and Android should use the equivalent dp policy.
Use the iOS size class to select the native navigation layout.
Keep the current page, selection, scroll position, and draft when the window
changes size. Keep the primary destinations in a stable order. Group infrequent
destinations under **More** on phones and preserve access to each destination.
Place Assistant immediately above Overview in the sidebar.
Keep Overview as the default page.
Keep book identity visible above the workspace. Respect safe areas and reserve
space for the keyboard, fixed bars, and bottom actions.

## Component patterns

### Ledger and amount

```text
Account register                           [Add transaction]
Date         Payee                  Amount          Status
10 Dec       Juniper Market        −$42.18         Cleared
11 Dec       Northline Payroll   +$2,450.00         Pending
```

- **Anatomy.** Account title, optional filters, labeled columns or stacked row
  fields, primary row label, amount, and optional status. Align comparable
  amounts at the inline end. Use localized values from the model and preserve
  their sign, currency, and precision.
- **Variants and states.** Use a table for comparison and a stacked list on
  narrow windows. Keep payee, amount, and status available in both. Give
  selection its own role and state. Use text for corrected and unreserved
  entries. Show a labeled empty state or an inline retry when a read fails.
- **Use.** Compare entries in Accounts. Use a form for edits. Provide a named
  row action and a predictable focus return from detail. A tint alone cannot
  identify a correction. Use the row tint with a visible correction label.

### Form and review

```text
Add transaction → Enter details → Review changes → Save
                                       ↑
                           Change details and review again
```

- **Anatomy.** Title, visible field labels, optional hints, inline errors,
  review summary, and action area. Show affected accounts, amounts, and
  warnings in review. Include before and after values when the preview
  supplies them.
- **Variants and states.** Use one pane for each step on phones and an adjacent
  preview when space permits. Use native layers or dialogs for the task.
  Label pending work and prevent duplicate saves. On validation failure, keep
  inputs and move focus to the error summary or first invalid field. On a stale
  preview, keep the draft and require a fresh review. After success, return to
  the relevant record and announce the result.
- **Use.** Give each step one prominent action. Put **Back** or **Cancel**
  beside it using the native platform order. Link errors to fields and return
  focus to the initiating control after dismissal. Use a progress indicator
  with a label for a slow save. Use a persistent message with a recovery action
  for a failure that blocks save.

### Cash summary and charts

- **Anatomy.** Book context, metric label, amount, optional comparison period,
  and a labeled breakdown. Use the total as the first reading point and
  separate supporting figures with a rule or space.
- **Variants and states.** Use the same order in one column and in wider
  layouts. Name each series and give it a shape, label, or pattern as well as
  color. Provide the values in a table or list. Distinguish zero from missing
  data and show when displayed data is out of date.
- **Use.** Show the cash total and allocation breakdown on Overview. Use a
  ledger for exact entry-by-entry comparisons. Keep the table available by
  keyboard and touch. Provide period and unit labels with each chart.

### Assistant

On Overview, place enabled Assistant suggestions below the cash summary.
Use a plain section with a short title, a reason based on book data, and an
action that opens the relevant screen. Keep suggestions separate from
validation errors. Omit the section when no suggestions are available.

Use the standard form states in the composer. Keep the question and
attachments available after a failed request. Leave Enter available to
confirm text during input method composition. Keep streamed replies readable
without moving keyboard focus. Give any proposed write a distinct review
with an explicit primary action. Use the same amount and warning roles
as transaction review.

## Implementation and verification

- [Shared tokens](tokens.json) feed the [generated QML singleton](generated/Theme.qml)
  and the web media aliases. Edit the source before regenerating QML with
  `cargo run -p xtask -- design-generate`. Keep app-specific theme roles
  together in each app's theme. Move shared literals into tokens as the apps
  adopt the design together.
- Use the [web styles](../apps/kabacus-ui/src/style.css), [KDE shell](../crates/kabacus-kde/qml/Main.qml),
  [Android shell](../apps/kabacus-android/app/src/main/java/me/hallb/kabacus/MainActivity.kt),
  and [iOS workspace](../apps/kabacus-ios/Kabacus/Workspace.swift)
  as the implementation entry points.
- Run `cargo run -p xtask -- design-generate --check` for token changes. CI
  checks generated QML and selected semantic contrast pairs. Check rendered
  control, focus, text, and chart pairs separately in light and dark.
- For UI changes, cover the same flow on KDE, web, and Android with synthetic
  books at 390 × 844 and 1280 × 800. Check the rail at a tablet width and both
  edges of each breakpoint. Include keyboard and screen reader access, scaled
  text, reduced motion, and the failure path for the component under test.
  Check the equivalent compact and regular layouts on iPhone and iPad.

## Changelog

- 1.0 (2026-12-10) defines the visual direction, platform mappings, and core patterns.
- 1.1 (2026-12-19) documents cash-flow colors and the Overview suggestion pattern.
