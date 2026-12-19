<!-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me> -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Kabacus design review

This review uses the source for KDE, web, Android, and iOS. Rendered layouts,
assistive technology behavior, and task completion rates need separate checks.
The [design system](README.md) records the proposed direction.

## What works

- The web and KDE shells share two width cutoffs. They keep main destinations
  visible as the window grows. Android already uses the native Material bar
  and rail. This is a sound base for the native expression in
  [Selvedge](https://brannen.hallb.me/design).
- Transaction review gives users a place to check changes before saving.
  The [web dialog](../apps/kabacus-ui/src/operation-dialog.jsx),
  [KDE preview](../crates/kabacus-kde/qml/PreviewPane.qml), and
  [Android editor](../apps/kabacus-android/app/src/main/java/me/hallb/kabacus/Editor.kt)
  give the design system a common pattern to build on.
- KDE already uses tabular figures and a separate foreground for selected
  amounts. Web has flat reading surfaces that can carry a more restrained palette.
- iOS already uses system tabs and split navigation, with tabular figures
  in Overview and ledger rows.
- The latest usability pass adds report retry and end-aligned amounts on
  web. It also preserves Assistant drafts on failure and keeps Cancel
  visible beside Review on KDE phones. Carry those treatments into the
  shared patterns.

## Priorities

| Priority | Finding and impact | Design response |
|---|---|---|
| High | KDE and web put Credit in the phone bar and use the Reserves label. Android and iOS use Funds in the phone bar and place cards under More. The same operation has a different path and vocabulary. | Agree on labels and primary destinations across all four apps. Keep each platform's native navigation. Decide whether Credit merits a phone slot after testing the flow. |
| High | The token check covers selected text and fill roles on reference backgrounds. Web has its own color values and the native apps can use platform colors. A passing token check leaves real focus, selection, and control pairs unverified. | Test rendered role pairs on all four platforms, including selected ledger rows, status tints, and focus next to fixed bars. Keep decorative rules separate from control edges. |
| Medium | Android uses a local 600 dp cutoff and one rail layout above it. Its editor stays in one pane. Web and KDE distinguish tablet and wide layouts. Wide windows can leave space unused in Android. | Use the shared width policy when adopting adaptive layout. Check whether a wider review pane makes the edit-and-save flow easier before changing the editor. |

## First verification flow

Start in a scratch book on Overview. Find Accounts, open a register, and add
a transaction. Enter an invalid amount, correct it, review the result, and
save. Confirm that the saved row is easy to locate and that focus returns
to the expected place. Repeat with a stale preview, then resize with an open
draft and use Back from review. Check that the draft survives each recovery.

Run the flow on phone and desktop with keyboard or touch as appropriate.
Check whether users can identify the current book, destination, and next
action at each step. Observe users doing the task before changing which
destinations receive a phone slot.
