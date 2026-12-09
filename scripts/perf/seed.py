#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
# SPDX-License-Identifier: GPL-3.0-or-later
"""Put two years of synthetic household payments in scratch books.

Usage: seed.py <base url> <transactions>
"""
import datetime
import json
import random
import sys
import urllib.request

base, count = sys.argv[1], int(sys.argv[2])
random.seed(7)
PAYEES = {
    "expenses:groceries": ["Fresh Thyme Market", "Corner Market", "Hy-Vee", "Trader Joe's"],
    "expenses:dining": ["Blue Bottle Coffee", "Panera Bread", "Chipotle", "Thai Basil"],
    "expenses:fuel": ["Shell", "Casey's", "Kwik Trip"],
    "expenses:utilities": ["MidAmerican Energy", "City Water"],
    "expenses:rent": ["Oakwood Apartments"],
    "expenses:pets": ["Petco", "Banfield Pet Hospital"],
    "expenses:entertainment": ["AMC Theatres", "Steam", "Spotify"],
    "expenses:household": ["Target", "Home Depot"],
}
ACCOUNTS = [*PAYEES, "liabilities:visa", "income:salary"]
START = datetime.date(2024, 1, 1)
BATCH = 80  # The server accepts a maximum of 100 operations in a batch.


def request(method, path, body=None, head=None):
    headers = {"content-type": "application/json"}
    if head:
        headers["If-Match"] = head
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data, headers, method=method)
    try:
        with urllib.request.urlopen(req) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        sys.exit(f"{method} {path}: {error.code} {error.read().decode()[:500]}")


def transaction(k):
    date = (START + datetime.timedelta(days=k * 730 // count)).isoformat()
    if k % 15 == 0:
        amount, account, other = f"{random.randint(2500, 3200)}.00", "assets:bank:checking", "income:salary"
        description = "Acme Corp payroll"
    else:
        account = random.choice(list(PAYEES))
        amount = f"{random.randint(3, 180)}.{random.randint(0, 99):02d}"
        other = random.choice(["assets:bank:checking", "liabilities:visa"])
        description = random.choice(PAYEES[account])
    postings = [{"account": account, "amount": amount}, {"account": other}]
    return {"tool": "add_transaction", "args": {"date": date, "description": description, "postings": postings}}


done = 0
ops = [{"tool": "declare_account", "args": {"account": a}} for a in ACCOUNTS]
while done < count:
    take = min(BATCH, count - done)
    ops += [transaction(done + i) for i in range(take)]
    head = request("GET", "/version")["head"]
    request("POST", "/batch", {"head": head, "dry_run": False, "ops": ops}, head)
    done += take
    ops = []
print(f"seeded {done} transactions")
