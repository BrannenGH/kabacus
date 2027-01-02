# SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
#
# SPDX-License-Identifier: GPL-3.0-or-later

"""AT-SPI driver for tests/gui_e2e.rs. Drives the real UI and exits non-zero
with a message (and the app's accessibility tree) on failure. It works at
every window size: the drawer (wide), the icon rail (tablet) or the bottom
tabs and More (phone).

  driver.py add <payee> <amount> <from> <to>
  driver.py edit <account> <row-payee> <row-date> <new-date> <new-payee> <amount> <to>
  driver.py card-purchase <payee> <amount> <card> <category>
  driver.py set-aside <fund> <amount>
  driver.py fix-reserves
  driver.py conflict <payee> <amount> <card> <category> <sync-file>
  driver.py offline
  driver.py settings <socket>
  driver.py about <commit> <source-url>
  driver.py unchanged <account> <row-payee> <row-date>
  driver.py edit-modes <account> <row-payee> <row-date>
  driver.py discard-prompt <account> <row-payee> <row-date> <amount>
  driver.py new-fund <name> <amount>
  driver.py overdraw-warning <fund> <amount>
  driver.py language <overview> <cash-on-hand> <accounts> <money> <account>
  driver.py overview <account> <fund> <empty-fund>
  driver.py loans <loan> <loan-payee>
  driver.py reconcile <account> <statement-balance> <spending-account>
  driver.py assistant <insight> <question> <its question back> <answer>"""

import os
import subprocess
import sys
import time

import pyatspi
from gi.repository import GLib


def fail(msg):
    shot = os.environ.get("KABACUS_GUI_SHOT")
    if shot:
        subprocess.run(["import", "-window", "root", shot], check=False)
    print(f"FAIL: {msg}", file=sys.stderr)
    for a in pyatspi.Registry.getDesktop(0):
        if a is not None and a.name.lower() in ("kabacus", APP_TITLE.lower()):
            for frame in a:
                if frame is not None:
                    states = frame.getState()
                    print(f"window {frame.getRoleName()} {frame.name!r} showing={states.contains(pyatspi.STATE_SHOWING)}", file=sys.stderr)
    print("The app's accessibility tree:", file=sys.stderr)
    frame = app()
    if frame is not None:
        dump(frame)
    sys.exit(1)


def dump(node, depth=0):
    for child in node:
        if child is None:
            continue
        if child.name:
            try:
                text = child.queryText().getText(0, -1)
            except NotImplementedError:
                text = ""
            extra = f" = {text!r}" if text and text != child.name else ""
            print("  " * depth, child.getRoleName(), repr(child.name) + extra, file=sys.stderr)
        if depth < 8:
            dump(child, depth + 1)


def wait_for(what, find, timeout=20):
    deadline = time.time() + timeout
    while time.time() < deadline:
        # On a busy machine the app may not answer AT-SPI in time: a look
        # then fails or finds no window. That's "not yet", not a failure.
        try:
            found = find()
        except (GLib.Error, TypeError, AttributeError) as e:
            print(f"note: the app didn't answer ({e})", file=sys.stderr)
            found = None
        if found:
            return found
        time.sleep(0.2)
    fail(f"timed out waiting for {what}")


APP_TITLE = "Kabacus"


def app():
    """The window being worked in: a form, Settings or tool's own window
    while one is open (on the desktop they open in a window of their own,
    titled with the page's title), else the main window."""
    for a in pyatspi.Registry.getDesktop(0):
        # The application is "kabacus" (its binary); the window is titled
        # with its display name, "Kabacus".
        if a is not None and a.name.lower() in ("kabacus", APP_TITLE.lower()):
            main, dialogs = None, []
            for frame in a:
                if frame is None:
                    continue
                if frame.name.lower() == APP_TITLE.lower() or frame.name.endswith("— " + APP_TITLE):
                    main = main or frame
                elif frame.getState().contains(pyatspi.STATE_SHOWING):
                    dialogs.append(frame)
            if main is not None:
                return dialogs[-1] if dialogs else main
    return None


def find(root, name, role=None, showing=True, enabled=False):
    # Roles are pyatspi constants: their names differ between AT-SPI
    # versions (ROLE_PUSH_BUTTON is "push button", later "button").
    def match(n):
        if n is None or n.name != name:
            return False
        if role is not None and n.getRole() != role:
            return False
        return ((not showing or n.getState().contains(pyatspi.STATE_SHOWING))
                and (not enabled or n.getState().contains(pyatspi.STATE_ENABLED)))
    return pyatspi.findDescendant(root, match, breadth_first=True)


def press(node):
    # Qt can drop the node's accessible object while the press is being
    # handled, failing the reply; callers wait for the press's effect.
    try:
        node.queryAction().doAction(0)
    except GLib.Error as e:
        print(f"note: press reply lost ({e.message})", file=sys.stderr)


def key(keysym):
    pyatspi.Registry.generateKeyboardEvent(keysym, None, pyatspi.KEY_SYM)
    time.sleep(0.02)


def click(node):
    """A real left click in the middle of `node`, as a mouse user would."""
    x, y, w, h = node.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    pyatspi.Registry.generateMouseEvent(x + w // 2, y + h // 2, pyatspi.MOUSE_B1C)


def open_list_item(what, find_row, opened, timeout=30):
    """Open a list row with a real click, as a finger or mouse would, and
    wait until `opened()`. The row is scrolled into view first (on a phone
    it can be below the fold, or under the bottom tabs), and found afresh
    on each try: a row found just before its list reloads is gone by the
    time an AT-SPI press reaches it."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            fx, fy, fw, fh = app().queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            node = find_row()
            if node is None:
                time.sleep(0.2)
                continue
            _, y, _, h = node.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            # Room at the bottom for the tabs and the floating Add button.
            if y < fy + 60 or y + h > fy + fh - 160:
                wheel = "b5c" if y + h > fy + fh - 160 else "b4c"
                pyatspi.Registry.generateMouseEvent(fx + fw // 2, fy + fh // 2, wheel)
                time.sleep(0.3)
                continue
            click(node)
        except (GLib.Error, TypeError, AttributeError) as e:
            print(f"note: the row went away ({e})", file=sys.stderr)
            continue
        end = time.time() + 5
        while time.time() < end:
            try:
                if opened():
                    return
            except (GLib.Error, TypeError, AttributeError):
                pass
            time.sleep(0.2)
    fail(f"timed out opening {what}")


def set_text(node, text):
    # Qt Quick fields don't implement EditableText, so focus, clear and type.
    node.queryComponent().grabFocus()
    wait_for("focus", lambda: node.getState().contains(pyatspi.STATE_FOCUSED), 5)
    try:
        length = node.queryText().characterCount
    except NotImplementedError:  # editable combo boxes
        length = 40
    key(0xFF57)  # End
    for _ in range(length):
        key(0xFF08)  # BackSpace
    for ch in text:
        pyatspi.Registry.generateKeyboardEvent(0, ch, pyatspi.KEY_STRING)
        time.sleep(0.02)


def choose(combo_name, item_name):
    # The pickers are editable: focusing selects all, typing replaces,
    # and Tab moves on, committing the choice.
    set_text(find(app(), combo_name, pyatspi.ROLE_COMBO_BOX), item_name)
    pyatspi.Registry.generateKeyboardEvent(0xFF09, None, pyatspi.KEY_SYM)  # Tab


def choose_phone(combo_name, item_name):
    click(wait_for(f"the {combo_name} field", lambda: find(app(), combo_name, pyatspi.ROLE_COMBO_BOX)))
    search = wait_for("the full-screen account picker", lambda: find(app(), "Search", pyatspi.ROLE_TEXT))
    set_text(search, item_name)
    item = wait_for(f"the {item_name} choice", lambda: find(app(), item_name, pyatspi.ROLE_LIST_ITEM))
    _, _, width, height = item.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    if width < 48 or height < 48:
        fail(f"the {item_name} picker target is only {width} by {height}")
    click(item)
    wait_for("the picker to close", lambda: not find(app(), "Search", pyatspi.ROLE_TEXT))


def row(payee, date=None):
    name = f"{payee} {date}" if date else None
    return pyatspi.findDescendant(
        app(), lambda n: n is not None and n.getRole() == pyatspi.ROLE_LIST_ITEM
        and (n.name == name if name else n.name.startswith(payee + " ")))


def fill(date, payee, amount, to_name):
    frame = app()
    if date is not None:
        set_text(find(frame, "Date", pyatspi.ROLE_TEXT), date)
    set_text(find(frame, "Payee", pyatspi.ROLE_TEXT), payee)
    set_text(find(frame, "Amount", pyatspi.ROLE_TEXT), amount)
    choose("To", to_name)
    press(find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON))


def label_starting(prefix):
    return pyatspi.findDescendant(
        app(), lambda n: n is not None and n.name.startswith(prefix)
        and n.getState().contains(pyatspi.STATE_SHOWING))


def beside_its_field(name):
    """A form label (`name:`) lines up with its field: level with it on
    wide forms, above it where the form stacks them. Never level with what
    shows under the field (its error, a suggestion)."""
    label = wait_for(f"the {name}: label", lambda: find(app(), f"{name}:"), 10)
    field = find(app(), name, pyatspi.ROLE_COMBO_BOX)
    _, ly, _, lh = label.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    _, fy, _, fh = field.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    middle = ly + lh // 2
    if not (fy <= middle <= fy + fh or ly + lh <= fy + 2):
        fail(f"the {name}: label (y {ly}..{ly + lh}) isn't beside or above its field (y {fy}..{fy + fh})")


def find_any(name, roles):
    def match(n):
        return (n is not None and n.name == name and n.getRole() in roles
                and n.getState().contains(pyatspi.STATE_SHOWING))
    return pyatspi.findDescendant(app(), match, breadth_first=True)


def mirroring(first, second):
    """Whether the navigation is laid out right to left, from its first two
    destinations: in a row (a phone's bottom tabs) the first is to the
    right of the second; in a column (the drawer or its icon rail) the
    column is on the window's right side. Also says where they are."""
    fx, _, fw, _ = app().queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    x1, y1, w1, h1 = first.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    x2, y2, w2, h2 = second.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    if abs(y1 - y2) < min(h1, h2) / 2:
        return x1 > x2, f"the first tab is at x {x1} and the second at x {x2}"
    middle = x2 + w2 / 2
    return middle > fx + fw / 2, f"the navigation's middle is at x {middle:.0f} in a window from x {fx} to {fx + fw}"


def goto(name):
    """A destination: a bottom tab on a phone (People, Loans, Reports,
    Activity and Settings are under More there), else the drawer."""
    if find_any("More", {pyatspi.ROLE_PAGE_TAB}):
        tab = find_any(name, {pyatspi.ROLE_PAGE_TAB})
        if tab:
            click(tab)
            return
        click(find_any("More", {pyatspi.ROLE_PAGE_TAB}))
        click(wait_for(f"{name} under More", lambda: find_any(name, {pyatspi.ROLE_LIST_ITEM})))
        return
    click(wait_for(f"the {name} destination", lambda: find_any(name, {pyatspi.ROLE_LIST_ITEM})))


def find_last(root, name, role):
    """The last showing match: with a list and its detail side by side,
    the detail's header (both can offer the same action)."""
    found = pyatspi.findAllDescendants(root, lambda n: n is not None and n.name == name and n.getRole() == role
                                       and n.getState().contains(pyatspi.STATE_SHOWING))
    return found[-1] if found else None


def back():
    """Kirigami's own back button, in the page's header."""
    return find(app(), "Navigate Back", pyatspi.ROLE_PUSH_BUTTON)


def close_form():
    """Cancel an open form: its window closes, or its layer on a phone."""
    press(wait_for("Cancel", lambda: find(app(), "Cancel", pyatspi.ROLE_PUSH_BUTTON)))
    wait_for("the form to close", lambda: not find(app(), "Amount", pyatspi.ROLE_TEXT)
              and not find(app(), "Payee", pyatspi.ROLE_TEXT))


def books_loaded():
    """The books are there: Accounts lists the testkit's account."""
    goto("Accounts")
    wait_for("the accounts list", lambda: find(app(), "Everyday Checking", pyatspi.ROLE_LIST_ITEM))


def open_add(kind):
    """Add (the Overview's group, or the floating button), then a kind."""
    goto("Overview")
    press(wait_for("the Add button", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON)))
    click(wait_for(f"the {kind} choice", lambda: find(app(), kind, pyatspi.ROLE_LIST_ITEM)))
    wait_for("the form", lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))


def open_card_purchase(card):
    """Spent, then a card: the form turns into a card purchase."""
    open_add("Spent")
    _, _, width, _ = app().queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    (choose_phone if width < 600 else choose)("From", card)
    wait_for("the card purchase view", lambda: label_starting("This is a card purchase"))


def save():
    """Save from the form: directly where the preview is live (wide),
    else through Review before saving."""
    review = find(app(), "Review", pyatspi.ROLE_PUSH_BUTTON)
    if review is not None:
        press(review)
        wait_for("the review page", lambda: label_starting("Review before saving") or find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON), 90)
    press(wait_for("the Save button", lambda: find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON)))
    wait_for("the form to close after saving", lambda: find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON) is None, 90)


def recurring_reserve():
    wait_for("loaded books", lambda: label_starting("Available to spend"))
    goto("Recurring")
    press(wait_for("New schedule", lambda: find(app(), "New schedule", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
    fill_fields(Name="Electric bills", **{"Satchel name": "Electric bill", "First due date": "2093-06-01"})
    press(wait_for("Review", lambda: find(app(), "Review", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
    wait_for("due date preview", lambda: label_starting("Upcoming due dates"))
    press(wait_for("Save", lambda: find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
    wait_for("the active schedule", lambda: label_starting("Next creation 2093-06-02"))
    goto("Satchels")
    wait_for("the created reserve", lambda: find(app(), "Electric bill"))
    if find(app(), "Record payment", pyatspi.ROLE_PUSH_BUTTON) is not None:
        fail("a reserve offers Record payment")
    if label_starting("Overdue"):
        fail("a reserve is marked overdue")
    search = wait_for("the reserve search", lambda: find(app(), "Search", pyatspi.ROLE_TEXT))
    set_text(search, "dentist")
    wait_for("the search to hide the reserve", lambda: find(app(), "Electric bill") is None)
    set_text(search, "electric")
    wait_for("the matching reserve", lambda: find(app(), "Electric bill"))


def open_row(account, payee, date):
    """Open one transaction in the edit form from its account's register."""
    goto("Accounts")
    click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
    click(wait_for(f"the {payee!r} row", lambda: row(payee, date)))
    wait_for("the edit form", lambda: label_starting("Edit transaction"))


def fill_fields(**fields):
    # Wait for each: a form that just opened may still be laying out.
    for name, value in fields.items():
        set_text(wait_for(name, lambda: find(app(), name, pyatspi.ROLE_TEXT)), value)


def main():
    global APP_TITLE
    command, args = sys.argv[1], sys.argv[2:]
    if command == "deployment":
        APP_TITLE = args[0]
    wait_for("the Kabacus window", app)
    if command == "people-display-name":
        goto("People")
        person = wait_for("stored person name", lambda: find(app(), "Jordan de Rivera"))
        click(person)
        wait_for("the person's statement", lambda: find(app(), "Shared groceries 2026-09-12"))
        return
    if command == "window-toolbar":
        desktop = args[0] == "1280x800"
        goto("Overview")
        wait_for("Overview window title", lambda: app().name == "Overview — Kabacus")
        add = wait_for("Add", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
        if desktop:
            refresh = wait_for("Refresh", lambda: find(app(), "Refresh", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
            nav = wait_for("sidebar Overview", lambda: find(app(), "Overview", pyatspi.ROLE_LIST_ITEM))
            search = wait_for("the sidebar search", lambda: find(app(), "Search payee, memo, account", pyatspi.ROLE_TEXT))
            add_x, add_y, _, _ = add.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            _, refresh_y, _, _ = refresh.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            nav_x, nav_y, nav_width, _ = nav.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            search_x, search_y, _, _ = search.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            if add_y != refresh_y or add_x < nav_x + nav_width:
                fail("Add and Refresh must share the page's header, beside the sidebar")
            if search_y > nav_y or search_x > nav_x + nav_width:
                fail("the search must head the sidebar")
            if find(app(), "Kabacus", pyatspi.ROLE_PUSH_BUTTON):
                fail("the toolbar duplicates the File menu")
            click(wait_for("File", lambda: find_any("File", {pyatspi.ROLE_MENU_BAR, pyatspi.ROLE_MENU, pyatspi.ROLE_MENU_ITEM})))
            wait_for("the file menu", lambda: find(app(), "New Books…", pyatspi.ROLE_MENU_ITEM))
            key(0xFF1B)  # Escape
            wait_for("the file menu to close", lambda: not find(app(), "New Books…", pyatspi.ROLE_MENU_ITEM))
            add = wait_for("Add", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
        click(add)
        spent = wait_for("Spent", lambda: find(app(), "Spent"))
        if desktop:
            key(ord("1"))
        else:
            click(spent)
        wait_for("the Spent form", lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))
        if desktop and app().name != "Spent":
            fail(f"the form isn't in a window of its own: {app().name!r}")
        close_form()
        wait_for("Add restored", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON))
        goto("Activity")
        wait_for("Activity window title", lambda: app().name == "Activity — Kabacus")
        goto("Accounts")
        wait_for("Accounts window title", lambda: app().name == "Accounts — Kabacus")
        wait_for("Visa in Accounts", lambda: find(app(), "Visa", pyatspi.ROLE_LIST_ITEM))
        for reserve in ("Insurance", "Gifts"):
            if find(app(), reserve, pyatspi.ROLE_LIST_ITEM):
                fail(f"{reserve} is listed in Accounts")
        for destination, action in [("Satchels", "Make a new satchel"), ("Recurring", "New schedule")]:
            goto(destination)
            click(wait_for("the Checking account", lambda: find(app(), "Checking", pyatspi.ROLE_LIST_ITEM)))
            wait_for(action, lambda: find(app(), action, pyatspi.ROLE_PUSH_BUTTON, enabled=True))
            if not desktop:
                press(wait_for("Back to accounts", back))
                wait_for("the account list to return", lambda: find(app(), "Checking", pyatspi.ROLE_LIST_ITEM))
        return
    if command == "deployment":
        brand, size = args
        wait_for("the branded sign-in heading", lambda: find(app(), "Sign in to " + brand))
        for action in ["Welcome to Kabacus", "New Books…", "Open Books…", "Connect to a Server…"]:
            if find(app(), action):
                fail(f"deployment offered {action}")
        button = wait_for("the Sign in button", lambda: find(app(), "Sign in", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
        press(button)
        wait_for("first sign-in setup", lambda: find(app(), "Set up accounts", pyatspi.ROLE_HEADING))
        click(wait_for("Close setup", lambda: find(app(), "Close", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the linked Reports page", lambda: find(app(), "Previous month", pyatspi.ROLE_PUSH_BUTTON))
        if size == "390x844":
            goto("More")
            if find(app(), "Switch Books…") or find(app(), "Connect to a Server…"):
                fail("deployment offered a different book source after sign-in")
        goto("Settings")
        press(wait_for("Sign out", lambda: find(app(), "Sign out", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the branded sign-in after sign-out", lambda: find(app(), "Sign in to " + brand))
        print("ok")
        return
    if command == "idle-accounts":
        # Empty clearing accounts wait behind Show all, empty funds with
        # no due date in History.
        toggles = {pyatspi.ROLE_TOGGLE_BUTTON, pyatspi.ROLE_PUSH_BUTTON, pyatspi.ROLE_CHECK_BOX, pyatspi.ROLE_CHECK_MENU_ITEM}
        goto("Accounts")
        wait_for("Ironwood mortgage in Accounts", lambda: find(app(), "Ironwood mortgage", pyatspi.ROLE_LIST_ITEM))
        if find(app(), "Honda", pyatspi.ROLE_LIST_ITEM):
            fail("the empty clearing account Honda is listed")
        press(wait_for("Show all", lambda: find_any("Show all", toggles)))
        wait_for("Honda after Show all", lambda: find(app(), "Honda", pyatspi.ROLE_LIST_ITEM))
        press(wait_for("Show all", lambda: find_any("Show all", toggles)))
        wait_for("Honda hidden again", lambda: not find(app(), "Honda", pyatspi.ROLE_LIST_ITEM))
        goto("Satchels")
        click(wait_for("the Checking account", lambda: find(app(), "Checking", pyatspi.ROLE_LIST_ITEM)))
        wait_for("Make a new satchel", lambda: find(app(), "Make a new satchel", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
        if find(app(), "Set aside for Gifts", pyatspi.ROLE_PUSH_BUTTON):
            fail("the empty fund Gifts is listed outside History")
        press(wait_for("History", lambda: find_any("History", toggles)))
        wait_for("Gifts in History", lambda: find(app(), "Set aside for Gifts", pyatspi.ROLE_PUSH_BUTTON))
        print("ok")
        return
    if command == "sidebar":
        books_loaded()
        status = find(app(), "All changes saved")
        if (status is not None) != (args[0] == "desktop"):
            fail("save status should only be visible in the expanded sidebar")
        if find(app(), "Settings", pyatspi.ROLE_PUSH_BUTTON):
            fail("Settings is duplicated outside the navigation list")
        goto("Overview")
        for title in ("Cash flow", "Income statement"):
            wait_for(title + " chart", lambda: find(app(), title, pyatspi.ROLE_HEADING, showing=False))
        goto("Reports")
        wait_for("exchange in cash flow", lambda: find(app(), "Exchanged to other commodities", showing=False))
        goto("Settings")
        wait_for("the Settings page", lambda: find(app(), "Reopen my windows", pyatspi.ROLE_CHECK_BOX))
        field = wait_for("commodity name", lambda: find(app(), "Name", pyatspi.ROLE_TEXT, showing=False))
        set_text(field, "XMR")
        wait_for("the selected wallet unit", lambda: field.queryText().getText(0, -1) == "XMR")
        print("ok")
        return
    if command == "phone-navigation":
        labels = ["Overview", "Accounts", "Satchels", "Credit", "More"]
        tabs = [wait_for(f"the {label} tab", lambda label=label: find_any(label, {pyatspi.ROLE_PAGE_TAB})) for label in labels]
        bounds = [tab.queryComponent().getExtents(pyatspi.DESKTOP_COORDS) for tab in tabs]
        if [b.x for b in bounds] != sorted(b.x for b in bounds):
            fail("phone tabs are out of order")
        if any(b.width < 48 or b.height < 48 for b in bounds):
            fail(f"a phone tab is smaller than 48 px: {bounds}")
        goto("Reports")
        wait_for("the phone report picker", lambda: find(app(), "Reports", pyatspi.ROLE_COMBO_BOX))
        picker = find(app(), "Reports", pyatspi.ROLE_COMBO_BOX)
        click(picker)
        key(0xFF57)  # End
        key(0xFF0D)  # Return
        wait_for("the month-end net worth", lambda: label_starting("Net worth"))
        goto("More")
        for label in ["Loans", "People", "Reports", "Activity", "Settings"]:
            wait_for(f"{label} under More", lambda label=label: find_any(label, {pyatspi.ROLE_LIST_ITEM}))
        click(wait_for("Switch Books", lambda: find(app(), "Switch Books…")))
        for label in ["New Books…", "Open Books…", "Save a Copy As…", "Connect to a Server…"]:
            wait_for(label, lambda label=label: find(app(), label))
        for label in ["New Window", "Close Window", "Quit"]:
            if find(app(), label):
                fail(f"{label} offered in phone Books sheet")
        click(wait_for("close Books", lambda: find(app(), "Close", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the Books sheet to close", lambda: not find(app(), "New Books…"))
        goto("Overview")
        press(wait_for("Search", lambda: find(app(), "Search", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("focused transaction search", lambda: (
            (field := find(app(), "Search", pyatspi.ROLE_TEXT))
            and field.getState().contains(pyatspi.STATE_FOCUSED)
        ))
        goto("Accounts")
        books_loaded()
        click(wait_for("the account", lambda: find(app(), "Everyday Checking", pyatspi.ROLE_LIST_ITEM)))
        wait_for("the register", lambda: find(app(), "Everyday Checking", pyatspi.ROLE_LABEL))
        press(wait_for("Back", back))
        wait_for("accounts after Back", lambda: find(app(), "Everyday Checking", pyatspi.ROLE_LIST_ITEM))
        print("ok")
        return
    if command == "register-search":
        width = app().queryComponent().getExtents(pyatspi.DESKTOP_COORDS).width
        books_loaded()
        click(wait_for("Checking", lambda: find(app(), "Checking", pyatspi.ROLE_LIST_ITEM)))
        wait_for("the opening transaction in Checking", lambda: row("Opening", "2026-09-01"))

        def search():
            return find(app(), "Search", pyatspi.ROLE_TEXT)

        def focused_search():
            field = search()
            return field if field and field.getState().contains(pyatspi.STATE_FOCUSED) else None

        press(wait_for("Search in the current register", lambda: find(app(), "Search", pyatspi.ROLE_PUSH_BUTTON)))
        field = wait_for("focused register search", focused_search)
        set_text(field, "  Cedar Ferry  ")
        wait_for("trimmed search with no matches", lambda: find(app(), "No transactions match “Cedar Ferry”"))
        click(wait_for("Clear search", lambda: find(app(), "Clear search", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("focus restored to search", focused_search)
        wait_for("the same register", lambda: find(app(), "Checking", pyatspi.ROLE_HEADING))
        wait_for("opening transaction", lambda: row("Opening", "2026-09-01"))
        key(0xff54)  # Down from the search field enters the transaction list.
        focused_row = wait_for("focused opening transaction", lambda: (
            (item := row("Opening", "2026-09-01"))
            and item.getState().contains(pyatspi.STATE_FOCUSED) and item
        ))
        if "2000" not in "".join(c for c in focused_row.description if c.isdigit()):
            fail("the focused row doesn't describe its amount")
        key(0xff0d)  # Enter opens the focused transaction.
        wait_for("the transaction form", lambda: find(app(), "Payee", pyatspi.ROLE_TEXT))
        close_form()
        goto("Activity")
        open_list_item("the MCP filter",
                       lambda: find(app(), "MCP", pyatspi.ROLE_CHECK_BOX),
                       lambda: find(app(), "No changes", pyatspi.ROLE_HEADING))
        press(wait_for("clear the activity filter", lambda: find(app(), "All", pyatspi.ROLE_PUSH_BUTTON)))
        revision = "import: main.journal"
        details = lambda: find(app(), "2", pyatspi.ROLE_LABEL) or find(app(), "2", pyatspi.ROLE_HEADING)
        open_list_item("the imported revision",
                       lambda: find(app(), revision, pyatspi.ROLE_LIST_ITEM), details)
        if width < 600:
            press(wait_for("Back from revision details", back))
            wait_for("the same Activity list", lambda: find(app(), revision, pyatspi.ROLE_LIST_ITEM))
        print("ok")
        return
    if command == "account-browse":
        # The picker browses groups, then lists matches from every group.
        open_add("Spent")
        click(wait_for("the Category field", lambda: find(app(), "Category", pyatspi.ROLE_COMBO_BOX)))
        wait_for("the full-screen account picker", lambda: find(app(), "Search", pyatspi.ROLE_TEXT))
        click(wait_for("the Expenses group", lambda: find(app(), "Expenses ›", pyatspi.ROLE_LIST_ITEM)))
        click(wait_for("the Dining choice", lambda: find(app(), "Dining", pyatspi.ROLE_LIST_ITEM)))
        wait_for("the picker to close", lambda: not find(app(), "Search", pyatspi.ROLE_TEXT))
        wait_for("Dining chosen", lambda: find(app(), "Category", pyatspi.ROLE_COMBO_BOX).description == "Dining")
        click(find(app(), "Category", pyatspi.ROLE_COMBO_BOX))
        set_text(wait_for("Search", lambda: find(app(), "Search", pyatspi.ROLE_TEXT)), "visa")
        wait_for("Visa among the matches", lambda: find(app(), "Visa", pyatspi.ROLE_LIST_ITEM))
        print("ok")
        return
    if command == "reserve-choices":
        # Satchels with money come first with their balance; empty ones
        # with no due date wait under History.
        open_card_purchase("Visa")
        fill_fields(Amount="20.00")
        click(wait_for("Satchel", lambda: find(app(), "Satchel", pyatspi.ROLE_RADIO_BUTTON)))
        click(wait_for("the Reserve field", lambda: find(app(), "Satchel", pyatspi.ROLE_COMBO_BOX)))
        wait_for("the reserve picker", lambda: find(app(), "Search", pyatspi.ROLE_TEXT))
        gifts = wait_for("Gifts with its balance", lambda: find(app(), "Gifts, $150.00", pyatspi.ROLE_LIST_ITEM))
        history = wait_for("the History heading", lambda: find(app(), "History", pyatspi.ROLE_LIST_ITEM))
        insurance = wait_for("Insurance under History", lambda: find(app(), "Insurance, $0.00", pyatspi.ROLE_LIST_ITEM))
        top = lambda node: node.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)[1]
        if not top(gifts) < top(history) < top(insurance):
            fail("the reserves are not in the order Gifts, History, Insurance")
        click(gifts)
        wait_for("the picker to close", lambda: not find(app(), "Search", pyatspi.ROLE_TEXT))
        wait_for("Gifts chosen", lambda: find(app(), "Satchel", pyatspi.ROLE_COMBO_BOX).description == "Gifts")
        print("ok")
        return
    if command == "about":
        version, source_url = args
        books_loaded()
        goto("Settings")
        wait_for("the application version", lambda: label_starting("Kabacus " + version))
        wait_for("the source button", lambda: find(app(), "Open the source code", pyatspi.ROLE_PUSH_BUTTON))
        print("ok")
        return
    if command == "signin":
        # Signed out at first: the banner's Sign in opens the browser, which
        # comes straight back signed in (tests/gui_e2e.rs's fake browser).
        (username,) = args
        press(wait_for("the Sign in button", lambda: find(app(), "Sign in", pyatspi.ROLE_PUSH_BUTTON)))
        books_loaded()
        goto("Settings")
        wait_for(f"signed in as {username}", lambda: label_starting(username))
        print("ok")
        return
    if command == "offline":
        # What was loaded stays; every write is off until it's back.
        # In a plain sentence; the raw error is behind Details.
        banner = wait_for("the offline banner", lambda: label_starting("Can't reach kabacus-server at "))
        if "reqwest" in banner.name or "Error {" in banner.name:
            fail(f"raw error in the banner: {banner.name!r}")
        press(wait_for("Details", lambda: find(app(), "Details", pyatspi.ROLE_PUSH_BUTTON)))
        details = wait_for("the details", lambda: find(app(), "Error details", pyatspi.ROLE_TEXT))
        if "request failed" not in details.queryText().getText(0, -1):
            fail("the details don't hold the raw error")
        key(0xFF1B)  # Escape
        add = wait_for("the Add button", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON))
        if add.getState().contains(pyatspi.STATE_ENABLED):
            fail("Add is enabled while offline")
        print("ok")
        return
    # The books' Cash on Hand, at the top of the Overview.
    def cash_on_hand():
        goto("Overview")
        wait_for("Cash on Hand", lambda: find(app(), "Available to spend $2,000.00"))
    if command == "loaded":
        cash_on_hand()
        print("ok")
        return
    if command == "offline-saved":
        # Restarted without its server: the books it showed last time, with
        # every write off until the server is back.
        wait_for("the offline banner", lambda: label_starting("Can't reach kabacus-server at "))
        # On screen at every size: on a phone the banner's buttons go
        # under its text, so it leaves room for the page.
        cash_on_hand()
        add = wait_for("the Add button", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON))
        if add.getState().contains(pyatspi.STATE_ENABLED):
            fail("Add is enabled while offline")
        print("ok")
        return
    if command == "language":
        # The app in another language: the Overview and its Cash on Hand
        # (QML's i18n), then Accounts and its Money heading (Rust's i18n!),
        # each named as given, and none of it left in English. `direction`
        # (ltr or rtl) is which way the language is written: the app
        # mirrors for rtl.
        overview, cash, accounts, money, account, direction = args
        wait_for(f"the {overview!r} page", lambda: find(app(), overview))
        wait_for(f"the {cash!r} label", lambda: find(app(), cash))
        for english in ("Overview", "Cash on Hand", "Accounts"):
            if find(app(), english):
                fail(f"{english!r} isn't translated")
        # A bottom tab on a phone, else the drawer or its icon rail.
        destinations = {pyatspi.ROLE_PAGE_TAB, pyatspi.ROLE_LIST_ITEM}
        destination = wait_for(f"the {accounts!r} destination",
                               lambda: find_any(accounts, destinations))
        first = wait_for(f"the {overview!r} destination", lambda: find_any(overview, destinations))
        mirrored, where = mirroring(first, destination)
        if mirrored != (direction == "rtl"):
            fail(f"written {direction}, but {where}")
        click(destination)
        wait_for(f"the {money!r} heading", lambda: find(app(), money))
        wait_for(f"the {account!r} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM))
        if find(app(), "Money"):
            fail("'Money' isn't translated")
        print("ok")
        return
    if command == "recurring-reserve":
        recurring_reserve()
        print("ok")
        return
    books_loaded()

    if command == "resume":
        if find(app(), "Sign in", pyatspi.ROLE_PUSH_BUTTON):
            fail("asked to sign in again after a restart")
    elif command == "auth-off":
        wait_for("the authentication-off indicator", lambda: label_starting("Authentication off (local mode)"))
        if find(app(), "Sign in", pyatspi.ROLE_PUSH_BUTTON):
            fail("offered sign-in on a no-auth server")
    elif command == "add":
        payee, amount, from_name, to_name = args
        open_add("Postings")
        fill_fields(Payee=payee, Amount=amount)
        choose("From", from_name)
        choose("To", to_name)
        save()
    elif command == "edit":
        account, old_payee, old_date, date, payee, amount, to_name = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        click(wait_for(f"the {old_payee!r} row", lambda: row(old_payee, old_date)))
        wait_for("the edit form", lambda: label_starting("Edit transaction"))
        fill_fields(Date=date, Payee=payee, Amount=amount)
        choose("To", to_name)
        save()
    elif command == "new-category":
        # A category typed in is made by saving, after a warning to check it.
        payee, amount, category = args
        open_add("Spent")
        fill_fields(Payee=payee, Amount=amount)
        choose("Category", category)
        wait_for("the new category warning", lambda: label_starting(f"{category} is a new category"), 10)
        save()
    elif command == "edit-split":
        account, payee, date = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        click(wait_for(f"the {payee!r} row", lambda: row(payee, date)))
        wait_for("the edit form", lambda: label_starting("Edit transaction"))
        for name, value in (("Amount 1", "15.00"), ("Amount 2", "5.00"), ("Amount 3", "-20.00")):
            set_text(wait_for(name, lambda: find(app(), name, pyatspi.ROLE_TEXT, showing=False)), value)
        save()
    elif command == "edit-raw":
        # An ordinary edit can be viewed as its raw postings.
        account, payee, date = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        click(wait_for(f"the {payee!r} row", lambda: row(payee, date)))
        wait_for("the edit form", lambda: label_starting("Edit transaction"))
        press(wait_for("View as raw postings", lambda: find(app(), "View as raw postings", pyatspi.ROLE_PUSH_BUTTON)))
        for name in ("Amount 1", "Amount 2"):
            wait_for(name, lambda name=name: find(app(), name, pyatspi.ROLE_TEXT, showing=False))
        if find(app(), "View as raw postings", pyatspi.ROLE_PUSH_BUTTON):
            fail("the raw postings offer to view as raw postings again")
    elif command == "edit-prefill":
        # The edit form shows the transaction's own accounts, and
        # keeps them when the pickers' account list is reloaded.
        account, payee, date, from_name, to_name, sync = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        click(wait_for(f"the {payee!r} row", lambda: row(payee, date)))
        wait_for("the edit form", lambda: label_starting("Edit transaction"))

        def shows(name, expected):
            picker = find(app(), name, pyatspi.ROLE_COMBO_BOX)
            return picker is not None and picker.description == expected

        def check(when):
            for name, expected in (("From", from_name), ("To", to_name)):
                if not shows(name, expected):
                    picker = find(app(), name, pyatspi.ROLE_COMBO_BOX)
                    fail(f"{when}: {name} shows {picker and picker.description!r}, not {expected!r}")

        wait_for("the pickers", lambda: shows("From", from_name) or None, 10)
        time.sleep(1)
        check("on opening")
        # Another client adds an account; F5 refreshes, reloading the
        # pickers' account list under the open form.
        open(sync + ".ready", "w").close()
        wait_for("the other write", lambda: os.path.exists(sync + ".go"), timeout=60)
        key(0xFFC2)  # F5
        time.sleep(3)
        check("after a reload")
    elif command == "external-edit":
        # A change from another client shows once you navigate back.
        account, payee, new_payee, sync = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        wait_for(f"the {payee!r} row", lambda: row(payee))
        open(sync + ".ready", "w").close()
        wait_for("the change from elsewhere", lambda: os.path.exists(sync + ".go"), timeout=60)
        goto("Overview")
        books_loaded()
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        wait_for(f"the edited {new_payee!r} row", lambda: row(new_payee))
    elif command == "register-add":
        # Add from a register presets its account.
        account, kind, field, expected = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        wait_for("the register", lambda: find(app(), account, pyatspi.ROLE_HEADING))
        time.sleep(1)
        # The register's own Add (the account list beside it has one too);
        # on a phone it's the floating Add.
        press(find_last(app(), "Add transaction", pyatspi.ROLE_PUSH_BUTTON)
              or find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON))
        click(wait_for(f"the {kind} choice", lambda: find(app(), kind, pyatspi.ROLE_LIST_ITEM)))
        wait_for("the form", lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))

        def shows():
            picker = find(app(), field, pyatspi.ROLE_COMBO_BOX)
            return picker is not None and picker.description == expected
        wait_for(f"{field} preset to {expected}", lambda: shows() or None, 10)
    elif command == "heading-order":
        # Each group's heading comes before its accounts
        # in the accessible tree, as on screen.
        pairs = list(zip(args[::2], args[1::2]))
        wait_for("the accounts", lambda: find(app(), pairs[0][1], pyatspi.ROLE_LIST_ITEM))
        order = []

        def walk(node):
            if node is None:
                return
            if node.getRole() in (pyatspi.ROLE_HEADING, pyatspi.ROLE_LIST_ITEM):
                order.append((node.getRole(), node.name))
            for child in node:
                walk(child)
        walk(app())
        for heading, item in pairs:
            names = [n for _, n in order]
            h = next((i for i, (r, n) in enumerate(order) if r == pyatspi.ROLE_HEADING and n == heading), None)
            a = next((i for i, (r, n) in enumerate(order) if r == pyatspi.ROLE_LIST_ITEM and n == item), None)
            if h is None or a is None or h > a:
                fail(f"heading {heading!r} at {h}, item {item!r} at {a}: {names}")
    elif command == "empty-search":
        # A search with no matches says so and offers to clear it.
        account, payee = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        wait_for(f"the {payee!r} row", lambda: row(payee))
        set_text(find(app(), "Search", pyatspi.ROLE_TEXT), "zzz")
        wait_for("the no-match message", lambda: label_starting("No transactions match"), 10)
        press(wait_for("Clear search", lambda: find(app(), "Clear search", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for(f"the {payee!r} row again", lambda: row(payee), 10)
    elif command == "chip-tap":
        # A tap on a row's chip opens the row, like the rest of it.
        account, chip = args
        click(wait_for(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM)))
        click(wait_for(f"the {chip!r} chip", lambda: find(app(), chip)))
        wait_for("the edit form", lambda: label_starting("Edit transaction"))
    elif command == "amount-precision":
        # The amount's problem shows while typing, before Save.
        (amount,) = args
        open_add("Spent")
        fill_fields(Amount=amount)
        wait_for("the precision problem", lambda: label_starting("Amount problem: Use at most 2 decimal places"), 10)
    elif command == "unchanged":
        # An edit opened and not changed has nothing to save: Save is off,
        # beside the live preview (wide) or on the Review page.
        account, payee, date = args
        open_row(account, payee, date)
        # Review where the preview isn't live (tablet, phone): wait for one
        # or the other, as the form may still be laying out.
        ready = wait_for("Review or the live preview", lambda: find(app(), "Review", pyatspi.ROLE_PUSH_BUTTON)
                         or find(app(), "Preview", pyatspi.ROLE_HEADING))
        if ready.getRole() == pyatspi.ROLE_PUSH_BUTTON:
            press(ready)
            wait_for("the review page", lambda: label_starting("Review before saving") or find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON), 90)
        wait_for("nothing to save", lambda: label_starting("Nothing to save"), 30)
        save_button = wait_for("the Save button", lambda: find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON))
        if save_button.getState().contains(pyatspi.STATE_ENABLED):
            fail("Save is on with nothing to save")
        # Leaving an unchanged form doesn't ask.
        close_form()
        if label_starting("Discard this change?"):
            fail("leaving an unchanged form asked to discard")
    elif command == "edit-modes":
        # A recorded transaction is edited in place or voided; nothing else.
        account, payee, date = args
        open_row(account, payee, date)
        wait_for("Edit in place", lambda: find(app(), "Edit in place", pyatspi.ROLE_RADIO_BUTTON))
        find(app(), "Void", pyatspi.ROLE_RADIO_BUTTON) or fail("no Void option")
        if find(app(), "Add a correction", pyatspi.ROLE_RADIO_BUTTON):
            fail("a correction is offered")
        field = find(app(), "Date", pyatspi.ROLE_TEXT)
        if not field.getState().contains(pyatspi.STATE_ENABLED):
            fail("an edit's Date can't be changed")
    elif command == "discard-prompt":
        # Cancelling a form with a change typed in asks first; Keep
        # editing keeps it, Discard drops it and closes the form.
        account, payee, date, amount = args
        open_row(account, payee, date)
        fill_fields(Amount=amount)
        press(find(app(), "Cancel", pyatspi.ROLE_PUSH_BUTTON))
        wait_for("the discard question", lambda: label_starting("Discard this change?"), 10)
        press(find(app(), "Keep editing", pyatspi.ROLE_PUSH_BUTTON))
        wait_for("the form, still open", lambda: label_starting("Edit transaction"), 10)
        typed = find(app(), "Amount", pyatspi.ROLE_TEXT).queryText().getText(0, -1)
        if typed != amount:
            fail(f"the typed amount is {typed!r}, not {amount!r}")
        press(find(app(), "Cancel", pyatspi.ROLE_PUSH_BUTTON))
        wait_for("the discard question again", lambda: label_starting("Discard this change?"), 10)
        press(find(app(), "Discard", pyatspi.ROLE_PUSH_BUTTON))
        wait_for("the form to close", lambda: not label_starting("Edit transaction"), 20)
        wait_for("the register", lambda: row(payee, date))
    elif command == "new-fund":
        # Set aside into a fund that doesn't exist yet: the name typed in
        # To becomes a new fund, made by the save.
        fund, amount = args
        goto("Satchels")
        press(wait_for("Put money in a satchel", lambda: find(app(), "Put money in a satchel", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the form", lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))
        fill_fields(Amount=amount)
        # A name that can't be a fund: the error shows under To, and To's
        # label stays beside its field, not halfway down beside the error.
        choose("To", "travel:japan")
        review = find(app(), "Review", pyatspi.ROLE_PUSH_BUTTON)
        if review is not None:
            press(review)
        wait_for("the To problem", lambda: label_starting("To problem: "), 90)
        beside_its_field("To")
        choose("To", fund)
        wait_for("the new-fund note", lambda: label_starting(f"{fund} is not a reserve. When you save, Kabacus adds it to "), 10)
        save()
    elif command == "overdraw-refused":
        # Setting aside more than is free: the server refuses it, and the
        # shortfall shows under Amount. Nothing is saved.
        fund, amount = args
        goto("Satchels")
        press(wait_for(f"Set aside for {fund}", lambda: find(app(), f"Set aside for {fund}", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the form", lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))
        fill_fields(Amount=amount)
        wait_for("the shortfall", lambda: label_starting("Amount problem: Checking has only"), 90)
    elif command == "overview":
        # Cash on Hand says what it means behind its info button (a dialog
        # on a click or tap, as a tooltip never shows on touch) and opens
        # into its sum; free money and reserves list only what holds money,
        # an account opening its register and a reserve the set-aside
        # form; KDE's menu bar is there except on a phone.
        account, fund, empty = args
        goto("Overview")
        wait_for("pocket balance", lambda: label_starting("Available to spend "))
        wait_for("pocket heading", lambda: find(app(), "In your pocket"))
        wait_for("satchels heading", lambda: find(app(), "Satchels", showing=False))
        wait_for("available-to-spend heading", lambda: find(app(), "Available to spend"))
        wait_for("available-by-account heading", lambda: find(app(), "Available by account"))
        meaning = "You can spend this money now"
        about = wait_for("Cash on Hand's info button", lambda: find(app(), "About your pocket", pyatspi.ROLE_PUSH_BUTTON))
        if label_starting(meaning):
            fail("what Cash on Hand means shows before it's asked for")
        press(about)
        wait_for("what Cash on Hand means", lambda: label_starting(meaning), 10)
        key(0xFF1B)  # Escape
        wait_for("the dialog to close", lambda: label_starting(meaning) is None, 10)

        toggles = {pyatspi.ROLE_TOGGLE_BUTTON, pyatspi.ROLE_PUSH_BUTTON, pyatspi.ROLE_CHECK_BOX}
        if label_starting("− Receivables"):
            fail("Money on Hand's sum is open before it's asked for")
        open_list_item("Money on Hand's sum", lambda: find_any("Money on Hand", toggles),
                       lambda: label_starting("− Receivables"))

        # Find off-screen rows too; open_list_item scrolls before clicking them.
        wait_for(f"the {fund} fund", lambda: find(app(), fund, pyatspi.ROLE_LIST_ITEM, showing=False))
        if find(app(), empty, pyatspi.ROLE_LIST_ITEM, showing=False):
            fail(f"the empty {empty} reserve is on the Overview")
        open_list_item(f"the {fund} reserve", lambda: find(app(), fund, pyatspi.ROLE_LIST_ITEM, showing=False),
                 lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))

        def to_is_fund():
            picker = find(app(), "To", pyatspi.ROLE_COMBO_BOX)
            return picker is not None and picker.description == f"{fund} · $300.00"
        wait_for(f"To preset to {fund}", lambda: to_is_fund() or None, 10)

        close_form()
        goto("Overview")
        open_list_item(f"{account}'s free money", lambda: pyatspi.findDescendant(
            app(), lambda n: n is not None and n.getRole() == pyatspi.ROLE_LIST_ITEM
            and n.name.startswith(f"{account} free ")),
            lambda: row("Opening"))

        goto("Overview")
        wait_for("the Overview", lambda: find(app(), "About your pocket", pyatspi.ROLE_PUSH_BUTTON, showing=False))
        # Qt reports a menu bar's titles as "menu bar".
        menus = {pyatspi.ROLE_MENU_BAR, pyatspi.ROLE_MENU, pyatspi.ROLE_MENU_ITEM, pyatspi.ROLE_PUSH_BUTTON}
        if find_any("More", {pyatspi.ROLE_PAGE_TAB}):
            if find_any("File", menus) or find_any("Go", menus):
                fail("a menu bar on a phone")
        else:
            click(wait_for("the Go menu", lambda: find_any("Go", menus), 10))
            click(wait_for("Go → Satchels", lambda: find_any("Satchels", {pyatspi.ROLE_MENU_ITEM, pyatspi.ROLE_PUSH_BUTTON}), 10))
            wait_for("the Satchels page", lambda: find(app(), "Make a new satchel", pyatspi.ROLE_PUSH_BUTTON), 20)
    elif command == "all-transactions":
        # All transactions lists real ones across accounts; fund transfers
        # come back with their switch.
        real, transfer = args
        goto("Accounts")
        open_list_item("All transactions", lambda: find(app(), "All transactions", pyatspi.ROLE_LIST_ITEM),
                 lambda: row(real))
        if row(transfer):
            fail(f"the fund transfer {transfer!r} shows by default")
        toggles = {pyatspi.ROLE_TOGGLE_BUTTON, pyatspi.ROLE_PUSH_BUTTON, pyatspi.ROLE_CHECK_BOX}
        press(wait_for("the Fund transfers switch", lambda: find_any("Fund transfers", toggles)))
        wait_for(f"the {transfer!r} fund transfer", lambda: row(transfer))
        if not row(real):
            fail(f"{real!r} went missing with fund transfers on")
    elif command == "categorize":
        goto("Accounts")
        open_list_item("All transactions", lambda: find(app(), "All transactions", pyatspi.ROLE_LIST_ITEM),
                       lambda: row("Coffee Roasters"))
        goto("Accounts")
        wait_for("the category warning", lambda: label_starting("2 transactions need a category"))
        press(wait_for("Fix", lambda: find(app(), "Fix", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the uncategorized purchase", lambda: row("Harbor Street Cafe", "2026-09-12"))
        wait_for("the uncategorized refund", lambda: row("Harbor Street Cafe Refund", "2026-09-13"))
        if row("Coffee Roasters"):
            fail("a categorized purchase is shown in the category register")
        # Money that came in starts its From picker at the top, where
        # Income is; reserves show their balance, empty ones under History.
        click(row("Harbor Street Cafe Refund", "2026-09-13"))
        wait_for("the edit form", lambda: label_starting("Edit transaction"))
        click(wait_for("the From field", lambda: find(app(), "From", pyatspi.ROLE_COMBO_BOX)))
        wait_for("the account picker", lambda: find(app(), "Search", pyatspi.ROLE_TEXT))
        wait_for("the Income group at the top", lambda: find(app(), "Income ›", pyatspi.ROLE_LIST_ITEM))
        for group in ["Assets ›", "Bank ›", "Checking ›"]:
            click(wait_for(f"the {group} group", lambda: find(app(), group, pyatspi.ROLE_LIST_ITEM)))
        gifts = wait_for("Gifts with its balance", lambda: find(app(), "Gifts, $150.00", pyatspi.ROLE_LIST_ITEM))
        history = wait_for("the History heading", lambda: find(app(), "History", pyatspi.ROLE_LIST_ITEM))
        insurance = wait_for("Insurance under History", lambda: find(app(), "Insurance, $0.00", pyatspi.ROLE_LIST_ITEM))
        top = lambda node: node.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)[1]
        if not top(gifts) < top(history) < top(insurance):
            fail("the reserves are not in the order Gifts, History, Insurance")
    elif command == "cleared-mark":
        # A cleared transaction says so to a screen reader; the filled dot
        # alone only shows it to the eye.
        cleared, uncleared = args
        goto("Accounts")
        open_list_item("All transactions", lambda: find(app(), "All transactions", pyatspi.ROLE_LIST_ITEM),
                 lambda: row(cleared))
        if "Cleared" not in row(cleared).description.split(" · "):
            fail(f"{cleared!r} is not described as cleared: {row(cleared).description!r}")
        if "Cleared" in row(uncleared).description.split(" · "):
            fail(f"{uncleared!r} is described as {row(uncleared).description!r}")
    elif command == "loans":
        # Loans lists each loan; a loan opens its register.
        loan, payee = args
        goto("Loans")
        open_list_item(f"the {loan} loan", lambda: find(app(), loan, pyatspi.ROLE_LIST_ITEM), lambda: row(payee))
    elif command == "simplefin-unavailable":
        goto("Settings")
        button = wait_for("SimpleFIN settings action", lambda: find(app(), "Connect SimpleFIN", pyatspi.ROLE_PUSH_BUTTON))
        if button.getState().contains(pyatspi.STATE_ENABLED):
            fail("SimpleFIN is offered by a server with the feature disabled")
        wait_for("SimpleFIN availability message", lambda: find(app(), "SimpleFIN is unavailable."))
    elif command == "assistant":
        insight, question, asked, answer = args
        goto("Overview")
        wait_for("the insight", lambda: label_starting(insight), 60)
        press(wait_for("Open", lambda: find(app(), "Open", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("Satchels", lambda: find_any("Money I’ve Set Aside", {pyatspi.ROLE_HEADING}))
        goto("Assistant")
        def say(text):
            set_text(wait_for("the question", lambda: find(app(), "Ask about your books", pyatspi.ROLE_TEXT)), text)
            press(wait_for("Send", lambda: find(app(), "Send", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))

        wait_for("Attach file", lambda: find(app(), "Attach file", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
        failed_question = "Check the balance at Cedar Bank"
        say(failed_question)
        def draft_restored():
            field = find(app(), "Ask about your books", pyatspi.ROLE_TEXT)
            send = find(app(), "Send", pyatspi.ROLE_PUSH_BUTTON, enabled=True)
            return field and send and field.queryText().getText(0, -1) == failed_question
        wait_for("the draft after an unavailable reply", draft_restored, 60)
        say(question)
        wait_for("the question back", lambda: label_starting(asked), 60)
        say("Yes")
        wait_for("the answer", lambda: label_starting(answer), 60)
    elif command == "pending-bank-import":
        def button(name):
            return wait_for(name, lambda: find(app(), name, pyatspi.ROLE_PUSH_BUTTON, enabled=True))

        goto("Overview")
        banner = "Transactions to import (1)"
        press(button(banner))
        wait_for("saved bank transaction", lambda: find(app(), "Harbor Street Cafe"))
        press(button("Cancel"))
        press(button(banner))
        wait_for("saved bank transaction", lambda: find(app(), "Harbor Street Cafe"))
        press(button("Import"))
        wait_for("successful import", lambda: find(app(), "Imported 1 new and matched 0 transactions."))
        press(button("Close"))
        wait_for("cleared Overview banner", lambda: not find(app(), banner, pyatspi.ROLE_PUSH_BUTTON))
    elif command == "simplefin-sync":
        token, = args

        def enabled_control(name, role, root=app):
            return wait_for(name, lambda: find(root(), name, role, enabled=True))

        def choose_action(name, root=app):
            press(enabled_control(name, pyatspi.ROLE_PUSH_BUTTON, root))

        def preview_connection():
            help_link = wait_for("setup instructions", lambda: find(app(), "Get a SimpleFIN setup token", pyatspi.ROLE_PUSH_BUTTON))
            help_link.queryComponent().grabFocus()
            key(0xFF09)  # Tab to the password field.
            for character in token:
                pyatspi.Registry.generateKeyboardEvent(0, character, pyatspi.KEY_STRING)
                time.sleep(0.02)
            choose_action("Connect SimpleFIN")
            wait_for("bridge host confirmation", lambda: find(app(), "Connect to bridge.simplefin.org?"))

        goto("Settings")
        choose_action("Connect SimpleFIN")
        preview_connection()
        choose_action("Connect")
        wait_for("payment required message", lambda: find(app(), "Your SimpleFIN account is not paid. Kabacus can get bank transactions only from a paid SimpleFIN account."))
        choose_action("Replace connection")
        preview_connection()
        wait_for("replacement confirmation", lambda: find(app(), "This replaces your current bank connection."))
        wait_for("replacement action", lambda: find(app(), "Replace connection", pyatspi.ROLE_PUSH_BUTTON))
        choose_action("Cancel")
        choose_action("Refresh accounts")

        def mapping(label):
            roles = {pyatspi.ROLE_MENU_ITEM, pyatspi.ROLE_LIST_ITEM}
            picker = enabled_control("Cedar Everyday", pyatspi.ROLE_COMBO_BOX)
            click(picker)
            wait_for("the mapping menu", lambda: find_any("Don’t import", roles))
            click(wait_for(label, lambda: find_any(label, roles)))
            wait_for("the mapping menu to close", lambda: not find_any("Don’t import", roles))

        mapping("Cedar Rewards")
        mapping("Don’t import")
        mapping("New credit card…")
        name = wait_for("card name", lambda: find(app(), "Name", pyatspi.ROLE_TEXT, enabled=True))
        set_text(name, "Cedar Travel")
        wait_for("the full card name", lambda: name.queryText().getText(0, -1) == "Cedar Travel")
        choose_action("Add", lambda: find_any("Bank connections", {pyatspi.ROLE_PANEL, pyatspi.ROLE_PAGE_TAB}))
        choose_action("Sync")
        choose_action("Review")
        wait_for("reviewed transaction", lambda: find(app(), "Harbor Street Cafe"))
        wait_for("reviewed amount in the feed currency", lambda: find(app(), "-18.40 CAD"))
        if find(app(), "Import", pyatspi.ROLE_PUSH_BUTTON, enabled=True):
            fail("the statement can add CAD without approval")
        press(enabled_control("Add CAD", pyatspi.ROLE_CHECK_BOX))
        choose_action("Import")
        choose_action("Categorize")
        wait_for("uncategorized transaction", lambda: label_starting("Harbor Street Cafe"))
        goto("Overview")
        wait_for("Overview", lambda: find(app(), "Cash on Hand") or find(app(), "Available to spend"))
        if find(app(), "Sync", pyatspi.ROLE_PUSH_BUTTON):
            fail("Overview offers manual SimpleFIN sync")
        # A second sync finds nothing new: it offers Close, not a disabled Review.
        goto("Settings")
        choose_action("Bank connections")
        choose_action("Sync")
        wait_for("the sync title", lambda: find(app(), "Sync bank transactions"))
        choose_action("Review")
        choose_action("Close")
        wait_for("the sync page to close", lambda: not find(app(), "Close", pyatspi.ROLE_PUSH_BUTTON, enabled=True))
    elif command == "statement-import":
        account, path = args
        goto("Overview")
        click(wait_for("Add", lambda: find(app(), "Add", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
        click(wait_for("Set up accounts", lambda: find(app(), "Set up accounts", pyatspi.ROLE_LIST_ITEM)))
        press(wait_for("Continue", lambda: find(app(), "Continue", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
        wait_for("the import step", lambda: find(app(), "Import transactions", pyatspi.ROLE_HEADING))
        combo = wait_for("Account", lambda: find(app(), "Account", pyatspi.ROLE_COMBO_BOX))
        click(combo)
        click(wait_for(account, lambda: find_any(account, {pyatspi.ROLE_LIST_ITEM, pyatspi.ROLE_MENU_ITEM})))
        click(wait_for("Import statement…", lambda: find(app(), "Import statement…", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
        press(wait_for("Statement file", lambda: find(app(), "Statement file", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("file chooser", lambda: pyatspi.findDescendant(pyatspi.Registry.getDesktop(0), lambda n: n is not None and n.name.startswith("Import statement…") and n.getRole() in (pyatspi.ROLE_DIALOG, pyatspi.ROLE_FILE_CHOOSER, pyatspi.ROLE_FRAME) and n.getState().contains(pyatspi.STATE_SHOWING)))
        # Plasma's picker opens with the filename entry focused.
        for character in path:
            pyatspi.Registry.generateKeyboardEvent(0, character, pyatspi.KEY_STRING)
            time.sleep(0.02)
        key(0xFF0D)  # Return
        wait_for("reviewed transaction", lambda: find(app(), "Harbor Street Cafe"))
        click(wait_for("Import", lambda: find(app(), "Import", pyatspi.ROLE_PUSH_BUTTON, enabled=True)))
        press(wait_for("Categorize", lambda: find(app(), "Categorize", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("uncategorized transaction", lambda: label_starting("Harbor Street Cafe"))
    elif command == "reconcile":
        # Reconcile isn't a destination: it's on the register of an
        # account a statement comes for, and not on a spending account's.
        account, balance, spending = args
        if find_any("More", {pyatspi.ROLE_PAGE_TAB}):
            click(find_any("More", {pyatspi.ROLE_PAGE_TAB}))
            wait_for("the More page", lambda: find_any("Activity", {pyatspi.ROLE_LIST_ITEM}))
        if find_any("Reconcile", {pyatspi.ROLE_LIST_ITEM}):
            fail("Reconcile is still a destination")
        reconcile = "Reconcile…"
        goto("Accounts")
        open_list_item(f"the {spending} account", lambda: find(app(), spending, pyatspi.ROLE_LIST_ITEM),
                 lambda: find(app(), "Add transaction", pyatspi.ROLE_PUSH_BUTTON))
        time.sleep(1)
        if find(app(), reconcile, pyatspi.ROLE_PUSH_BUTTON):
            fail(f"Reconcile is offered for {spending}")
        goto("Accounts")
        open_list_item(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM),
                 lambda: find(app(), reconcile, pyatspi.ROLE_PUSH_BUTTON))
        press(find(app(), reconcile, pyatspi.ROLE_PUSH_BUTTON))
        fill_fields(**{"Statement balance": balance})
        press(wait_for("Check", lambda: find(app(), "Check", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the match", lambda: label_starting("The balance on "), 30)
    elif command == "account-type":
        account, target = args
        goto("Accounts")
        open_list_item(f"the {account} account", lambda: find(app(), account, pyatspi.ROLE_LIST_ITEM),
                       lambda: find(app(), "More Actions"))
        click(wait_for("register actions", lambda: find(app(), "More Actions")))
        click(wait_for("Account type", lambda: find(app(), "Account type", pyatspi.ROLE_MENU_ITEM)))
        combo = wait_for("the account type selector", lambda: find(app(), "Account type", pyatspi.ROLE_COMBO_BOX, enabled=True))
        combo.queryComponent().grabFocus()
        wait_for("the account type selector to have focus", lambda: combo.getState().contains(pyatspi.STATE_FOCUSED))
        key(0x20)  # Space opens the selector without relying on its position during the transition.
        click(wait_for(f"the {target} option", lambda: find(app(), target)))
        wait_for(f"{target} selected", lambda: combo.description == target)
        save()
    elif command == "card-purchase":
        payee, amount, card, category = args
        open_card_purchase(card)
        _, _, width, _ = app().queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
        pick = choose_phone if width < 600 else choose
        fill_fields(Payee=payee, Amount=amount)
        pick("Category", category)
        save()
    elif command == "edit-purchase":
        # A recorded card purchase opens in the card purchase form.
        account, payee, date, amount = args
        open_row(account, payee, date)
        wait_for("the Paid from choice", lambda: find(app(), "In your pocket", pyatspi.ROLE_RADIO_BUTTON))
        if find(app(), "Amount 1", pyatspi.ROLE_TEXT, showing=False):
            fail("the card purchase opened as raw postings")
        fill_fields(Amount=amount)
        save()
    elif command == "card-to-spent":
        # A card makes Spent a card purchase; Switch to Spent goes back.
        (card,) = args
        open_card_purchase(card)
        click(wait_for("Switch to Spent", lambda: find(app(), "Switch to Spent")))
        wait_for("the card warning", lambda: label_starting("This account is a card"))
    elif command == "settle-up":
        # You paid them: it nets against what you owe them, then builds what they owe.
        (amount,) = args
        open_add("Settle up with someone")
        wait_for("the direction", lambda: find(app(), "I paid them", pyatspi.ROLE_RADIO_BUTTON))
        fill_fields(Amount=amount)
        save()
    elif command == "set-aside":
        fund, amount = args
        goto("Satchels")
        press(wait_for(f"Set aside for {fund}", lambda: find(app(), f"Set aside for {fund}", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the form", lambda: find(app(), "Amount", pyatspi.ROLE_TEXT))
        wait_for("the source balance", lambda: find(app(), "$2,000.00", pyatspi.ROLE_LABEL, showing=False))
        wait_for("the empty fund balance", lambda: find(app(), "$0.00", pyatspi.ROLE_LABEL, showing=False))
        fill_fields(Amount=amount)
        save()
    elif command == "fix-reserves":
        goto("Credit")
        press(wait_for("Add reserve lines", lambda: find(app(), "Add reserve lines", pyatspi.ROLE_PUSH_BUTTON)))
        wait_for("the fix form", lambda: label_starting("Fix reserve lines"))
        save()
    elif command == "conflict":
        # The books change between the preview and Save.
        payee, amount, card, category, sync = args
        open_card_purchase(card)
        fill_fields(Payee=payee, Amount=amount)
        choose("Category", category)
        # On the desktop the preview is live beside the form.
        wait_for("the live preview", lambda: label_starting("The books still check out"), 90)
        open(sync + ".ready", "w").close()
        wait_for("the other write", lambda: os.path.exists(sync + ".go"), timeout=60)
        press(find(app(), "Save", pyatspi.ROLE_PUSH_BUTTON))
        wait_for("the conflict dialog", lambda: label_starting("Someone saved first"))
        press(wait_for("Keep editing", lambda: find(app(), "Keep editing", pyatspi.ROLE_PUSH_BUTTON)))
    else:
        fail(f"unknown command {command!r}")
    print("ok")


if __name__ == "__main__":
    main()
