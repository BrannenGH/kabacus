// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const appVersion = process.env.KABACUS_VERSION || JSON.parse(readFileSync("package.json", "utf8")).version;
const amount = (exact) => ({
  commodity: "USD",
  exact,
  formatted: `${exact.startsWith("-") ? "-" : ""}$${exact.replace("-", "")}`,
});
const overviewActivity = {
  commodity: "USD",
  periods: [
    { label: "2026-09", cash: ["4100.00", "-2300.00", "1800.00"], income: ["3500.00", "-2800.00", "700.00"] },
    { label: "2026-10", cash: ["3200.00", "-4200.00", "-1000.00"], income: ["3200.00", "-4550.75", "-1350.75"],
      cash_details: [{ key: "operating", amount: "-680.00" }, { key: "investing", amount: "0.00" },
        { key: "financing", amount: "-320.00" }, { key: "closing_cash", amount: "2900.00" }] },
  ],
};
const version = {
  server_version: "0.2.12",
  commit: "7a9fce322640ecba4268aa2edf2c8013e8f33329",
  source_url: "https://github.com/BrannenGH/kabacus",
  head: "42",
  books: "42",
  auth: { mode: "none" },
};
const accounts = [
  { account: "assets:bank:checking", display_name: "Checking", kind: "money", synthetic: false },
  {
    account: "assets:bank:checking:travel",
    display_name: "Travel",
    kind: "pre-allocation",
    synthetic: true,
    home: "assets:bank:checking",
  },
  { account: "expenses:groceries", display_name: "Groceries", kind: "expense" },
];
accounts.push(
  { account: "income:salary", display_name: "Salary", kind: "income" },
  {
    account: "assets:receivable:jordan",
    display_name: "Jordan Rivera",
    kind: "receivable",
  },
  {
    account: "assets:bank:checking:card-everyday",
    display_name: "Everyday card reserve",
    kind: "debt-reserve",
    home: "assets:bank:checking",
  },
);
const transaction = {
  id: 12,
  date: "2026-10-23",
  payee: "Maple Market",
  memo: "Weekly groceries",
  status: "*",
  postings: [
    { account: "expenses:groceries", amount: amount("84.25") },
    { account: "assets:bank:checking", amount: amount("-84.25") },
  ],
};
const cash = {
  cash_on_hand: amount("4520.75"),
  money_on_hand: amount("6200.75"),
  future_allocations: amount("1800.00"),
  receivables: amount("120.00"),
  homes: [
    {
      account: accounts[0].account,
      display_name: "Checking",
      inclusive: amount("6200.75"),
      free: amount("3900.75"),
      funds: amount("1800.00"),
      reserves: amount("500.00"),
    },
  ],
  funds: [
    {
      account: accounts[1].account,
      display_name: "Travel",
      home: accounts[0].account,
      balance: amount("1800.00"),
    },
  ],
  cards: [
    {
      card: "liabilities:card:everyday",
      display_name: "Everyday card",
      owed: amount("500.00"),
      reserve_balance: amount("500.00"),
      difference: amount("0.00"),
      unreserved_count: 0,
    },
  ],
  unreserved_count: 0,
  warnings: [],
};
async function setup(page, conflict = false, shownTransaction = transaction, suppliedAccounts = accounts, suppliedCommodity = { symbol: "USD", places: 2 }, simplefin = false, signedIn = false, beforeOpen, url = "/app/?connect=1") {
  const writes = [];
  const currentAccounts = structuredClone(suppliedAccounts);
  const currentVersion = { ...version };
  if (signedIn) {
    const issuer = "https://login.cedar.example";
    const clientId = "cedar-books-web";
    currentVersion.auth = { mode: "oauth", issuer, app_client_id: clientId };
    await page.addInitScript(({ issuer, clientId }) => {
      localStorage.setItem(`oidc.user:${issuer}:${clientId}`, JSON.stringify({
        access_token: "cedar-demo-token", expires_at: Math.floor(Date.now() / 1000) + 600,
        token_type: "Bearer", profile: { sub: "rivera", preferred_username: "jordan.rivera" },
      }));
    }, { issuer, clientId });
  }
  let bankConnected = simplefin === "pending";
  let bankPending = 0;
  const bank = { host: "bridge.simplefin.org", connections: [{ conn_id: "Cedar Bank", name: "Cedar Bank" }], accounts: [
    { id: "Everyday Checking", conn_id: "Cedar Bank", name: "Everyday Checking", balance: "-18.40", currency: "CAD", linked: null },
  ], warnings: [] };
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (
      path.startsWith("/app/") ||
      path.startsWith("/node_modules/") ||
      path.startsWith("/@") ||
      path.startsWith("/src/")
    )
      return route.continue();
    if (path === "/reserves" && route.request().method() === "GET")
      return route.fulfill({ json: { head: currentVersion.head, commodity: "USD", schedules: [], bills: [] } });
    if (path === "/recurring" && route.request().method() === "GET")
      return route.fulfill({ json: { head: currentVersion.head, schedules: [] } });
    if (simplefin && path === "/simplefin/connection") {
      if (route.request().method() === "GET") return route.fulfill({ json: { connected: bankConnected, automatic_sync: bankConnected, host: bank.host, remaining: 19, pending_count: bankPending } });
      const body = route.request().postDataJSON();
      writes.push({ body, path });
      if (body.dry_run) return route.fulfill({ json: { host: bank.host, connected: false } });
      bankConnected = true;
      return route.fulfill({ json: bank });
    }
    if (simplefin && path === "/simplefin/accounts") return route.fulfill({ json: bank });
    if (["POST", "PATCH", "PUT"].includes(route.request().method())) {
      const body = route.request().postDataJSON();
      writes.push({ body, headers: route.request().headers(), path });
      if (simplefin && path.endsWith("/simplefin-link")) {
        bank.accounts[0].linked = accounts[0].account;
        currentAccounts[0].simplefin_linked = true;
        currentVersion.head = "43";
        return route.fulfill({ json: { head: "43", linked: true } });
      }
      if (simplefin && path === "/simplefin/sync") {
        if (body.automatic) {
          if (simplefin !== "pending") return route.fulfill({ json: { head: currentVersion.head, skipped: "needs_review" } });
          if (currentVersion.head === "42") bankPending = 1;
          return route.fulfill({ json: { head: currentVersion.head, pending_count: bankPending } });
        }
        const counts = { new: 1, matched: 0, duplicate: 0, skipped: 0 };
        if (!body.dry_run) {
          bankPending = 0;
          currentVersion.head = "44";
          currentAccounts.push({ account: "expenses:uncategorized", display_name: "Uncategorized", kind: "expense" });
        }
        return route.fulfill({ json: { head: currentVersion.head, snapshot: "cedar-snapshot", counts, warnings: [], accounts: [{
          account: accounts[0].account, counts, since: "2026-10-01", source: { currency: bank.accounts[0].currency }, warnings: [], rows: [{
            import_id: "simplefin:HC7862", date: "2026-10-25", description: "Harbor Street Cafe", amount: "-18.40", outcome: "new",
          }],
        }] } });
      }
      if (path.endsWith("/import")) {
        return route.fulfill({ json: {
          head: body.dry_run ? "42" : "43", dry_run: body.dry_run,
          counts: { new: 1, matched: 0, duplicate: 0, skipped: 0 },
          rows: [{ import_id: "ofx:HB0291", date: "2026-10-25", description: "Harbor Street Cafe", amount: "-18.40", outcome: "new" }],
          warnings: [],
        } });
      }
      if (path === "/reconcile" && body.mode === "check")
        return route.fulfill({
          json: {
            status: "matched",
            ledger_balance: "6200.75",
            date: "2026-10-25",
          },
        });
      if (conflict && !body.dry_run)
        return route.fulfill({ status: 409, json: { message: "Stale head" } });
      if (path.endsWith("/type")) {
        const account = decodeURIComponent(path.slice("/accounts/".length, -"/type".length));
        if (!body.dry_run) {
          currentAccounts.find((a) => a.account === account).synthetic = body.synthetic;
          currentVersion.head = currentVersion.books = String(BigInt(currentVersion.head) + 1n);
        }
        return route.fulfill({ json: {
          head: currentVersion.head,
          details: { account, synthetic: body.synthetic },
          warnings: [], balances: [],
        } });
      }
      return route.fulfill({
        json: {
          head: body.dry_run ? "42" : "43",
          preview:
            "2026-10-25 Maple Market\n    expenses:groceries  $84.25\n    assets:bank:checking  -$84.25",
          warnings: [],
          balances: [],
        },
      });
    }
    const fixtures = {
      "/commands": {commands: simplefin ? [{tool:"get_simplefin_connection"}] : [], add: [
        ["transaction.spent","Spent"],["transaction.received","Received"],["transaction.transfer","Transfer"],["reserve.setAside","Set aside"],["card.pay","Pay a card"],["split.record","Split with someone"],["settle.record","Settle up with someone"],["transaction.postings","Postings"]
      ].map(([id,label],i)=>({id,label,key:String(i+1)}))},
      "/version": currentVersion,
      "/commodity": suppliedCommodity,
      "/cash-on-hand": cash,
      "/reports/income-statement": overviewActivity,
      "/accounts": currentAccounts,
      "/transactions": Array.isArray(shownTransaction) ? shownTransaction : [shownTransaction],
      "/counterparties": [
        { name: "jordan-rivera", display_name: "Jordan de Rivera", net: amount("42.08"), label: "Owes you" },
        { name: "casey-ng", net: amount("12.00"), label: "Owes you" },
      ],
      "/counterparties/jordan-rivera/statement": {
        name: "Jordan Rivera",
        opening_balance: amount("0.00"),
        closing_balance: amount("42.08"),
        lines: [
          {
            date: "2026-10-25",
            description: "Maple Market shared groceries",
            net_amount: amount("42.08"),
            running_balance: amount("42.08"),
            open: true,
          },
        ],
      },
      "/payees": [{ payee: transaction.payee, count: 1, last: transaction }],
      "/history": [
        {
          hash: "42",
          revision: 42,
          summary: "Recorded Maple Market",
          user: "Morgan Reed",
          date: "2026-10-23T12:00:00Z",
          kind: "add",
        },
      ],
      "/register/assets%3Abank%3Achecking": [
        {
          id: 12,
          date: transaction.date,
          payee: transaction.payee,
          memo: transaction.memo,
          other_account: "expenses:groceries",
          amount: amount("-84.25"),
          balance: amount("6200.75"),
        },
      ],
      "/register/expenses%3Auncategorized": simplefin && currentVersion.head === "44" ? [{
        id: 5088, date: "2026-10-25", payee: "Harbor Street Cafe", status: "*",
        other_account: accounts[0].account, amount: amount("18.40"), balance: amount("18.40"),
      }] : [],
      "/register/assets%3Abank%3Achecking%3Atravel": [],
      "/register/assets%3Ainvestments%3Amonero": [],
    };
    if (fixtures[path]) return route.fulfill({ json: fixtures[path] });
    return route.continue();
  });
  await beforeOpen?.();
  await page.goto(url);
  if (url === "/app/?connect=1") await expect(page.locator(".overview-layout")).toBeVisible();
  return writes;
}
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`account links survive reload and history at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const href = "/app/accounts?account=assets%3Abank%3Achecking";
    await setup(page, false, transaction, accounts, undefined, false, false, undefined, href);
    const selected = page.locator(viewport.width === 390 ? ".phone-appbar strong" : ".account-list button.selected");
    await expect(selected).toContainText("Checking");
    await page.reload();
    await expect(selected).toContainText("Checking");
    const overview = page.locator("nav").getByRole("link", { name: "Overview", exact: true });
    await expect(overview).toHaveAttribute("href", "/app/overview");
    await overview.click();
    await expect(page).toHaveURL(/\/app\/overview$/);
    await page.goBack();
    await expect(page).toHaveURL(href);
    await expect(page.getByText("Maple Market").first()).toBeVisible();
    await page.goForward();
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  });

  test(`Fix opens only transactions needing a category at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const category = "expenses:uncategorized";
    const needsCategory = [
      { ...transaction, id: 13, payee: "Harbor Street Cafe", memo: "", postings: [
        { account: category, amount: amount("18.40") }, { account: accounts[0].account, amount: amount("-18.40") },
      ] },
      { ...transaction, id: 14, payee: "Harbor Street Cafe Refund", memo: "", postings: [
        { account: category, amount: amount("-18.40") }, { account: accounts[0].account, amount: amount("18.40") },
      ] },
    ];
    await setup(page, false, transaction, [...accounts, { account: category, display_name: "Uncategorized", kind: "expense" }]);
    await page.route("**/cash-on-hand?*", route => route.fulfill({ json: {
      ...cash, warnings: [{ code: "uncategorized", message: "2 transactions need a category", accounts: [category] }],
    } }));
    await page.route("**/transactions", route => route.fulfill({ json: [transaction, ...needsCategory] }));
    await page.route("**/register/expenses%3Auncategorized", route => route.fulfill({ json: needsCategory.map(tx => ({
      id: tx.id, date: tx.date, payee: tx.payee, memo: tx.memo, other_account: accounts[0].account,
      amount: tx.postings[0].amount, balance: amount(tx.id === 13 ? "18.40" : "0.00"),
    })) }));
    await page.reload();

    const main = page.getByRole("main");
    const overviewFix = main.locator(".overview-warnings").getByRole("button", { name: "Fix" });
    const register = main.locator(".transactions-workspace > section");
    const expectFiltered = async () => {
      await expect(register.getByText("Harbor Street Cafe", { exact: true })).toBeVisible();
      await expect(register.getByText("Harbor Street Cafe Refund", { exact: true })).toBeVisible();
      await expect(register.getByText("Maple Market", { exact: true })).toHaveCount(0);
    };
    await overviewFix.click();
    await expectFiltered();
    if (viewport.width === 390) await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("navigation", { name: "Go" }).getByRole("link", { name: "Accounts", exact: true }).click();

    const all = main.getByRole("button", { name: "All transactions", exact: true });
    await all.click();
    await expect(register.getByText("Maple Market", { exact: true })).toBeVisible();
    if (viewport.width === 390) await page.getByRole("button", { name: "Back", exact: true }).click();
    await main.getByRole("button", { name: "Fix", exact: true }).click();
    await expectFiltered();
    await expect(register.getByRole("heading", { name: "Categorize", exact: true })).toBeVisible();
    if (viewport.width === 390) await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(all).toHaveClass(/\bpanel\b/);
    await expect(all.locator("svg[aria-hidden=true]")).toBeVisible();
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`money in reads green and its category picker starts at the top at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const category = "expenses:uncategorized";
    const refund = { ...transaction, id: 14, payee: "Harbor Street Cafe Refund", memo: "", postings: [
      { account: category, amount: amount("-18.40") }, { account: accounts[0].account, amount: amount("18.40") },
    ] };
    const renewal = { account: "assets:bank:checking:passport-renewal", display_name: "Passport renewal",
      kind: "pre-allocation", synthetic: true, home: accounts[0].account };
    await setup(page, false, transaction, [...accounts, renewal, { account: category, display_name: "Uncategorized", kind: "expense" }]);
    await page.route("**/cash-on-hand?*", route => route.fulfill({ json: {
      ...cash, funds: [...cash.funds, { ...renewal, balance: amount("0.00") }],
      warnings: [{ code: "uncategorized", message: "1 transaction needs a category", accounts: [category] }],
    } }));
    await page.route("**/transactions", route => route.fulfill({ json: [transaction, refund] }));
    await page.route("**/register/expenses%3Auncategorized", route => route.fulfill({ json: [{
      id: refund.id, date: refund.date, payee: refund.payee, memo: "", other_account: accounts[0].account,
      amount: amount("-18.40"), balance: amount("-18.40"),
    }] }));
    await page.reload();

    const main = page.getByRole("main");
    await main.locator(".overview-warnings").getByRole("button", { name: "Fix" }).click();
    const register = main.locator(".transactions-workspace > section");
    await expect(register.locator(".amount.positive").first()).toHaveText("$18.40");
    await expect(register.locator(".amount.negative")).toHaveCount(0);
    await register.getByText("Harbor Street Cafe Refund", { exact: true }).click();
    const form = page.locator(".bookkeeping-dialog");
    await form.locator('select[name="from"]').click();
    const picker = page.locator(".phone-picker");
    await expect(picker.locator(".picker-path button")).toHaveText(["From"]);
    await expect(picker.getByRole("button", { name: "Income ›", exact: true })).toBeVisible();
    for (const group of ["Assets", "Bank", "Checking"]) await picker.getByRole("button", { name: `${group} ›`, exact: true }).click();
    await expect(picker.locator(".picker-options button")).toHaveText([/^Everyday card reserve$/, /^Travel\$1800\.00$/, /^Passport renewal\$0\.00$/]);
    await expect(picker.getByRole("heading", { name: "History" })).toBeVisible();
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`Accounts shows bank and credit balances without reserve rows (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page, false, transaction, [
      { ...accounts[0], balances: [amount("3900.75")], balance_inclusive: [amount("6200.75")] },
      ...accounts.slice(1),
      { ...accounts[1], account: "assets:bank:savings:travel", home: "assets:bank:savings" },
      { account: "liabilities:card:everyday", display_name: "Everyday card", kind: "revolving-debt", balances: [amount("-500.00")] },
    ]);
    const warning = "2 accounts are all called Travel (fund)";
    await page.route("**/cash-on-hand?*", route => route.fulfill({ json: {
      ...cash, warnings: [{ code: "duplicate-display-name", message: warning, accounts: [accounts[1].account, "assets:bank:savings:travel"] }],
    } }));
    await page.reload();
    await expect(page.locator(".banner.warning").filter({ hasText: warning })).toHaveCount(0);
    await page.getByRole("navigation", { name: "Go" }).getByRole("link", { name: "Accounts", exact: true }).click();
    const list = page.locator(".account-list");
    await expect(list.getByRole("button", { name: "Checking $6200.75" })).toBeVisible();
    await expect(list.getByRole("button", { name: "Everyday card -$500.00", exact: true })).toBeVisible();
    await expect(page.locator(".banner.warning").filter({ hasText: warning })).toHaveCount(0);
    await expect(list.getByRole("button", { name: /Travel|Everyday card reserve/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "All transactions", exact: true })).toBeVisible();
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`Accounts hides empty clearing accounts until Show all (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page, false, transaction, [
      ...accounts,
      { account: "assets:clearing:ironwood-mortgage", display_name: "Ironwood mortgage", kind: "clearing",
        balances: [amount("2140.00")], balance_inclusive: [amount("2140.00")] },
      { account: "assets:clearing:honda", display_name: "Honda", kind: "clearing",
        balances: [amount("0.00")], balance_inclusive: [amount("0.00")] },
    ]);
    const openAccounts = () => page.getByRole("navigation", { name: "Go" }).getByRole("link", { name: "Accounts", exact: true }).click();
    await openAccounts();
    const list = page.locator(".account-list");
    await expect(list.getByRole("heading", { name: "Clearing", exact: true })).toBeVisible();
    await expect(list.getByRole("button", { name: "Ironwood mortgage $2140.00" })).toBeVisible();
    await expect(list.getByRole("button", { name: /Honda/ })).toHaveCount(0);
    const showAll = page.getByRole("switch", { name: "Show all", exact: true });
    await showAll.check();
    await expect(list.getByRole("button", { name: "Honda $0.00" })).toBeVisible();
    await page.reload();
    await openAccounts();
    await expect(showAll).toBeChecked();
    await expect(list.getByRole("button", { name: "Honda $0.00" })).toBeVisible();
    await showAll.uncheck();
    await expect(list.getByRole("button", { name: /Honda/ })).toHaveCount(0);
  });
}

async function fillTransaction(page) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Spent/ }).click();
  await page.getByLabel("Payee", { exact: true }).fill("Maple Market");
  await page.getByLabel("From").selectOption(accounts[0].account);
  await page.getByRole("dialog").getByLabel("To").fill("expenses:groceries");
  await page.getByLabel("Amount (USD)").fill("84.25");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(
    page.getByRole("heading", { name: "Review before saving", exact: true }),
  ).toBeVisible();
}
for (const target of [accounts[0], accounts[1]]) {
  test(`account register converts ${target.display_name} after preview`, async ({ page }) => {
    const writes = await setup(page);
    await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
    await page.getByRole("combobox", { name: "Account", exact: true }).selectOption(target.account);
    for (const synthetic of [!target.synthetic, target.synthetic]) {
      const value = String(synthetic);
      const label = synthetic ? "Synthetic account" : "Real account";
      await page.getByRole("button", { name: "Account type", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox", { name: "Account type", exact: true }).selectOption(value);
      await expect(dialog.getByText("Review before saving", { exact: true })).toBeVisible();
      expect(writes.at(-1).body).toEqual({ synthetic: value === "true", dry_run: true });
      const previewHead = writes.at(-1).headers["if-match"];
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).not.toBeVisible();
      await expect(page.getByText(label, { exact: true })).toBeVisible();
      expect(writes.at(-1).path).toBe(`/accounts/${encodeURIComponent(target.account)}/type`);
      expect(writes.at(-1).body.dry_run).toBe(false);
      expect(writes.at(-1).headers["if-match"]).toBe(previewHead);
    }
  });
}

test("account type conflicts keep the edit open without changing the displayed type", async ({ page }) => {
  const writes = await setup(page, true);
  await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
  await page.getByRole("combobox", { name: "Account", exact: true }).selectOption(accounts[0].account);
  await page.getByRole("button", { name: "Account type", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Account type", exact: true }).selectOption("true");
  await expect(dialog.getByText("Review before saving", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Preview", exact: true })).toBeDisabled();
  await expect(page.locator(".filters").getByText("Real account", { exact: true })).toBeVisible();
  expect(writes.at(-1).body.dry_run).toBe(false);
});

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`each Add choice describes itself at ${size.width} px`, async ({ page }) => {
    await page.setViewportSize(size);
    await setup(page);
    await page.getByRole("button", { name: /^Add/ }).first().click();
    const choices = page.getByRole("dialog").locator("[data-choice]");
    await expect(choices).toHaveText([
      /^Spent\s*Money left an account/,
      /^Received\s*Income or a refund/,
      /^Transfer\s*Between two bank accounts/,
      /^Set aside\s*Move money into, out of or between satchels/,
      /^Pay a card\s*Money set aside/,
      /^Split with someone\s*They owe you, or you owe them/,
      /^Settle up with someone\s*Money you paid them or they paid you/,
      /^Postings\s*Any two accounts/,
    ]);
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`plum workspace at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await setup(page, false, transaction, accounts, undefined, false, false, async () => {
      await page.route("**/ai/settings", route => route.fulfill({ json: { available: true } }));
      await page.route("**/ai/insights?*", route => route.fulfill({ json: { insights: [{
        kind: "suggestion", message: "Set aside $85.00 for the electric bill.", link: { page: "funds" },
      }] } }));
      await page.route("**/transactions", route => route.request().method() === "POST"
        ? route.fulfill({ json: {
          head: "42",
          preview: "Cedar Cafe payroll\n    assets:bank:checking  $42.18\n    income:salary  -$42.18",
          cash_on_hand: { before: amount("4520.75"), after: amount("4562.93") },
          warnings: [], balances: [],
        } })
        : route.fallback());
    });
    const navigation = page.getByRole("navigation", { name: "Go" });
    const current = navigation.locator('[aria-current="page"]');
    await expect(current).toHaveAccessibleName("Overview");
    await expect(page.locator("kbd")).toHaveCount(0);
    if (viewport.width === 1280) {
      await expect(navigation.getByRole("link").nth(0)).toHaveAccessibleName("Assistant");
      await expect(navigation.getByRole("link").nth(1)).toHaveAccessibleName("Overview");
      await page.keyboard.press("g");
      await page.keyboard.press("2");
      await expect(current).toHaveAccessibleName("Accounts");
      await page.keyboard.press("g");
      await page.keyboard.press("1");
      await expect(current).toHaveAccessibleName("Overview");
    }
    await expect(page.locator(".cash-total")).toHaveCSS("color", "rgb(255, 251, 245)");
    await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCSS("background-color", "rgb(99, 54, 83)");
    await expect(page.locator(".cash-summary + .insights")).toContainText("Set aside $85.00 for the electric bill.");
    await page.getByText("How it's worked out", { exact: true }).click();
    const overview = testInfo.outputPath(`overview-${viewport.width}.png`);
    await page.screenshot({ path: overview });
    await testInfo.attach(`overview-${viewport.width}`, { path: overview, contentType: "image/png" });
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Received/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Payee", { exact: true }).fill("Cedar Cafe payroll");
    await dialog.locator('select[name="from"]').selectOption({ label: "Salary" });
    await dialog.locator('select[name="to"]').selectOption({ label: "Checking" });
    await dialog.getByLabel("Amount (USD)").fill("42.18");
    await dialog.getByRole("button", { name: viewport.width === 390 ? "Review" : "Preview", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    const review = testInfo.outputPath(`review-${viewport.width}.png`);
    await page.screenshot({ path: review });
    await testInfo.attach(`review-${viewport.width}`, { path: review, contentType: "image/png" });
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();
  });
}

test("desktop navigation and account register", async ({ page }) => {
  await setup(page);
  await page.screenshot({ path: "test-results/overview.png", fullPage: true });
  // The sidebar's search finds transactions in every account.
  const sidebarSearch = page.getByRole("searchbox", { name: "Search payee, memo, account", exact: true });
  await sidebarSearch.fill("Maple");
  await sidebarSearch.press("Enter");
  await expect(sidebarSearch).toHaveValue("");
  await expect(page.getByRole("searchbox", { name: "Search", exact: true })).toHaveValue("Maple");
  await expect(page.locator(".transactions-workspace").getByText("Maple Market", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Accounts", exact: true })
    .click();
  await page.getByLabel("Search", { exact: true }).fill("Maple");
  await expect(page.getByText("Maple Market", { exact: true })).toBeVisible();
  await page
    .getByRole("combobox", { name: "Account", exact: true })
    .selectOption(accounts[0].account);
  await expect(
    page.getByRole("cell", { name: "$6200.75", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Satchels", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Travel" })).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Credit", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Everyday card" }),
  ).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Activity", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Recorded Maple Market" }),
  ).toBeVisible();
});
for (const width of [1280, 390]) {
  test(`register search and recovery at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await setup(page);
    let failRegister = true;
    await page.route("**/register/assets%3Abank%3Achecking", route => failRegister
      ? route.fulfill({ status: 503, json: { message: "Checking is temporarily unavailable." } })
      : route.fallback());
    await page.locator('[data-destination="Register"]:visible').click();
    if (width === 390) await page.getByRole("button", { name: /Checking/ }).first().click();
    else await page.getByRole("combobox", { name: "Account", exact: true }).selectOption(accounts[0].account);
    await expect(page.getByText("Can't load this register", { exact: true })).toBeVisible();
    await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
    failRegister = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    const register = page.locator(".transactions-workspace > section");
    await expect(register.getByText("Maple Market", { exact: true })).toBeVisible();

    await page.keyboard.press("Control+f");
    const search = page.getByRole("searchbox", { name: "Search", exact: true });
    await expect(search).toBeFocused();
    await search.fill("  Maple Market  ");
    await expect(register.getByText("Maple Market", { exact: true })).toBeVisible();
    await search.fill("Cedar Ferry");
    await expect(register.getByText("No transactions match “Cedar Ferry”")).toBeVisible();
    await register.getByRole("button", { name: "Clear search" }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(register.getByText("Maple Market", { exact: true })).toBeVisible();
    await search.press("ArrowDown");
    await expect(register.getByRole("button", { name: /Maple Market/ }).first()).toBeFocused();
    await page.keyboard.press("Control+f");
    if (width === 390) {
      await search.press("Escape");
      await expect(page.getByRole("button", { name: "Search", exact: true })).toBeFocused();
      await expect(page.locator(".phone-appbar")).toContainText("Checking");
    } else {
      await expect(page.getByRole("combobox", { name: "Account", exact: true })).toHaveValue(accounts[0].account);
      await page.getByLabel("Unreserved only", { exact: true }).check();
      await expect(register.getByText("No unreserved transactions")).toBeVisible();
      await register.getByRole("button", { name: "All transactions" }).click();
      await expect(register.getByText("Maple Market", { exact: true })).toBeVisible();
    }
  });

  test(`activity filter and revision retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await setup(page);
    if (width === 390) await page.getByRole("navigation", { name: "Go" }).getByRole("link", { name: "More", exact: true }).click();
    await page.getByRole("link", { name: "Activity", exact: true }).click();
    const actor = page.getByRole("combobox", { name: "Activity", exact: true });
    await actor.selectOption("mcp");
    await expect(page.getByText("No changes", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(actor).toBeFocused();
    const revision = page.getByRole("button", { name: "Recorded Maple Market" });
    let failRevision = true;
    await page.route("**/history/42", route => failRevision
      ? route.fulfill({ status: 503, json: { message: "History is temporarily unavailable." } })
      : route.fulfill({ contentType: "text/plain", body: "+ Maple Market" }));
    await revision.click();
    await expect(page.getByRole("alert")).toContainText("History is temporarily unavailable.");
    await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
    failRevision = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText("+ Maple Market", { exact: true })).toBeVisible();
  });
}

test("requires a preview before saving exact balanced postings", async ({
  page,
}) => {
  const writes = await setup(page);
  await fillTransaction(page);
  expect(writes).toHaveLength(1);
  expect(writes[0].body.dry_run).toBe(true);
  expect(writes[0].body.postings.map((p) => p.amount.mantissa)).toEqual([
    "8425",
    "-8425",
  ]);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1].headers["if-match"]).toBe('"42"');
  expect(writes[1].body.dry_run).toBe(false);
});
test("stale save requires refreshing and a new preview", async ({ page }) => {
  const writes = await setup(page, true);
  await fillTransaction(page);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("books changed");
  await expect(page.getByRole("button", { name: "Preview", exact:true })).toBeDisabled();
  expect(writes).toHaveLength(2);
});

for (const [locale, direction] of [
  ["de-DE", "ltr"],
  ["ar", "rtl"],
]) {
  test(`loads the existing ${locale} catalog and ${direction} layout`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale,
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    await setup(page);
    const language = locale.split("-")[0];
    const response = await page.request.get(
      `/app/assets/i18n/${language}.json`,
    );
    const catalog = await response.json();
    expect(catalog.Overview).not.toBe("Overview");
    await expect(
      page.getByRole("heading", { name: catalog.Overview, exact: true }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", direction);
    await page.screenshot({
      path: `test-results/overview-${language}.png`,
      fullPage: true,
    });
    await context.close();
  });
}

for (const [locale, catalog, tag, width, height] of [
  ["zh-Hant-HK", "zh_TW", "zh-Hant", 1280, 800],
  ["sr-Latn-RS", "sr@latin", "sr-Latn", 390, 844],
]) {
  test.describe(`browser language ${locale}`, () => {
    test.use({ locale, viewport: { width, height } });

    test("uses the matching KDE translation", async ({ page }) => {
      await setup(page);
      const response = await page.request.get(`/app/assets/i18n/${catalog}.json`);
      const translations = await response.json();
      await expect(page.locator("html")).toHaveAttribute("lang", tag);
      await expect(page.getByRole("heading", { name: translations.Overview, exact: true })).toBeVisible();
      await expectContained(page.locator("html"));
    });
  });
}

test("reports preserve exact strings and switch periods", async ({
  page,
}) => {
  await setup(page);
  const requests = [];
  await page.route("**/reports/**", (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const fixture = url.pathname.endsWith("cash-flow")
      ? {
          commodity: "USD",
          statement: [
            { key: "opening_cash", amount: "9007199254740993.27" },
            { key: "operating", amount: "10.00" },
            { key: "closing_cash", amount: "9007199254741003.27" },
          ],
        }
      : url.pathname.endsWith("categories")
        ? {
            commodity: "USD",
            rows: [
              {
                account: "expenses:groceries",
                display_name: "Groceries",
                amount: "84.25",
                change: "-5.00",
              },
            ],
            previous_period: { label: "2026-09" },
          }
        : {
            commodity: "USD",
            income: [
              {
                account: "income:salary",
                display_name: "Salary",
                total: "5000.00",
              },
            ],
            expenses: [],
            totals: { income: ["5000.00"], expenses: ["0.00"] },
            net: ["5000.00"],
          };
    return route.fulfill({ json: fixture });
  });
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Reports", exact: true })
    .click();
  await expect(
    page.getByText("USD 9007199254740993.27", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Reports", exact: true })
    .selectOption("categories");
  await expect(
    page.getByRole("cell", { name: "USD 84.25", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Reports", exact: true })
    .selectOption("income-statement");
  await page.getByLabel("Date", { exact: true }).fill("2026-02");
  await expect
    .poll(() => requests.at(-1)?.searchParams.get("to"))
    .toBe("2026-02-28");
  await expect(page.getByText("Net income", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Salary" })).toBeVisible();
});

test("reconciliation is opened from a register and freezes the reviewed head", async ({
  page,
}) => {
  const writes = await setup(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Accounts", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Account", exact: true })
    .selectOption(accounts[0].account);
  await page.getByRole("button", { name: "Reconcile…", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Amount", { exact: true })
    .fill("6200.75");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Preview", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "Review before saving" }),
  ).toBeVisible();
  expect(writes[1]).toMatchObject({
    path: "/reconcile",
    body: { head: "42", balance: {commodity:"USD",mantissa:"620075",places:2}, mode: "assert", dry_run: true },
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(writes.at(-1).body.head).toBe("42");
  expect(writes.at(-1).body.dry_run).toBe(false);
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`currency settings require explicit precision at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await setup(page);
    await visit(page, "Settings", viewport.width === 390);
    const settings=page.locator('form[data-form="commodity"]');
    await settings.locator('input[name="symbol"]').fill("XMR");
    await settings.locator('input[name="places"]').fill("12");
    await expect(settings.locator('input[name="places"]')).toHaveValue("12");
    await expect(settings.locator('input[name="places"]')).toHaveAttribute("max","255");
    const save = settings.locator('[data-action="save-commodity"]');
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(() => writes.find(w=>w.body?.action==="declare")?.body).toMatchObject({action:"declare",symbol:"XMR",places:12,dry_run:false});
  });

  test(`statement import reviews and saves on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await setup(page);
    await page.locator("nav").getByRole("link", { name: "Accounts", exact: true }).click();
    await expect(page).toHaveTitle("Accounts — Kabacus");
    if (viewport.width === 390) {
      await page.getByRole("button", { name: new RegExp(accounts[0].display_name) }).first().click();
      await page.getByRole("banner").getByRole("button", { name: "More", exact: true }).click();
    } else {
      await page.getByRole("combobox", { name: "Account", exact: true }).selectOption(accounts[0].account);
    }
    await page.getByRole("button", { name: "Import statement…", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles({ name: "October.qfx", mimeType: "application/x-ofx", buffer: Buffer.from("<OFX>Harbor Street Cafe</OFX>") });
    await expect(dialog.getByText("Harbor Street Cafe", { exact: true })).toBeVisible();
    await expect(page).toHaveTitle("Accounts — Kabacus");
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Categorize", exact: true })).toBeVisible();
    expect(writes.map(write => write.body.dry_run)).toEqual([true, false]);
    expect(writes[1].headers["if-match"]).toBe('"42"');
  });
}
test("a lost connection keeps balances readable and prevents writes", async ({
  page,
}) => {
  await setup(page);
  await page.route("**/version", (route) =>
    route.fulfill({ status: 503, json: { message: "Server unavailable" } }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".overview-layout")).toContainText("$4520.75");
  await expect(
    page.getByRole("button", { name: "Add", exact: true }),
  ).toBeDisabled();
});

const savedSnapshots = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open("kabacus-local-books", 1);
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const query = db.transaction("state").objectStore("state").getAllKeys();
    query.onsuccess = () => { resolve(query.result.filter(key => key.startsWith('["snapshot"')).length); db.close(); };
    query.onerror = () => { reject(query.error); db.close(); };
  };
}));
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`reopened books show the last copy while the current one loads (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page);
    await expect.poll(() => savedSnapshots(page)).toBe(1);
    let answer;
    const held = new Promise(resolve => { answer = resolve; });
    await page.route("**/cash-on-hand?*", async route => {
      await held;
      await route.fulfill({ json: { ...cash, cash_on_hand: amount("4391.20") } });
    });
    await page.reload();
    await expect(page.locator(".overview-layout")).toContainText("$4520.75");
    await expect(page.locator("main[aria-busy=true]")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add", exact: true }).first()).toBeDisabled();
    answer();
    await expect(page.locator(".overview-layout")).toContainText("$4391.20");
    await expect(page.getByRole("button", { name: "Add", exact: true }).first()).toBeEnabled();
  });

  test(`a reopened app shows the last copy while the provider renews the session (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page, false, transaction, accounts, { symbol: "USD", places: 2 }, false, true);
    await expect.poll(() => savedSnapshots(page)).toBe(1);
    const issuer = "https://login.cedar.example";
    await page.addInitScript(issuer => {
      localStorage.setItem(`oidc.user:${issuer}:cedar-books-web`, JSON.stringify({
        access_token: "cedar-lapsed-token", refresh_token: "cedar-refresh-5b81", expires_at: Math.floor(Date.now() / 1000) - 600,
        token_type: "Bearer", profile: { sub: "rivera", preferred_username: "jordan.rivera" },
      }));
    }, issuer);
    let refuse;
    const held = new Promise(resolve => { refuse = resolve; });
    await page.route(`${issuer}/**`, async route => {
      if (route.request().url().includes("/.well-known/"))
        return route.fulfill({ json: { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` } });
      await held;
      return route.fulfill({ status: 400, json: { error: "invalid_grant" } });
    });
    await page.reload();
    await expect(page.locator(".overview-layout")).toContainText("$4520.75");
    refuse();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText("Your session ended. Sign in again.");
    await expect(page.locator(".overview-layout")).toHaveCount(0);
  });
}

test("people statements use dates and open-item filters and export authenticated files", async ({
  page,
}) => {
  await setup(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "People", exact: true })
    .click();
  await expect(page.getByRole("button", { name: /^Casey Ng/ })).toBeVisible();
  await page.getByRole("button", { name: /^Jordan de Rivera/ }).click();
  await expect(
    page.getByRole("heading", { name: "Jordan de Rivera" }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Maple Market shared groceries" }),
  ).toBeVisible();
  await page.getByLabel("Open items only").check();
  await page.route("**/counterparties/jordan-rivera/statement?**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("format") === "csv")
      return route.fulfill({
        contentType: "text/csv",
        body: "Date,Description,Amount\n2026-10-25,Maple Market shared groceries,42.08\n",
      });
    return route.fallback();
  });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("statement.csv");
});
test("shared-expense form delegates exact total and share to the server", async ({
  page,
}) => {
  const writes = await setup(page);
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await page.getByRole("button",{name:/^Split with someone/}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Payee", { exact: true }).fill("Maple Market");
  await dialog.getByLabel("Amount", { exact: true }).fill("84.17");
  await dialog.getByLabel("Their share", { exact: true }).fill("42.08");
  await dialog.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "Review before saving" }),
  ).toBeVisible();
  expect(writes[0]).toMatchObject({
    path: "/splits",
    body: {
      total: "84.17",
      their_share: "42.08",
      person: "jordan",
      dry_run: true,
    },
  });
});

test("returning from preview keeps a changed transaction draft", async ({
  page,
}) => {
  await setup(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Accounts", exact: true })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount", { exact: true }).fill("85.19");
  await dialog.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "Review before saving" }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Back to edit", exact: true })
    .click();
  await expect(dialog.getByLabel("Amount", { exact: true })).toHaveValue(
    "85.19",
  );
});

test("an edit can be viewed as raw postings", async ({ page }) => {
  await setup(page);
  await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "View as raw postings", exact: true }).click();
  const amounts = dialog.getByLabel("Amount", { exact: true });
  await expect(amounts).toHaveCount(2);
  await expect(amounts.nth(0)).toHaveValue("84.25");
  await expect(amounts.nth(1)).toHaveValue("-84.25");
  await expect(dialog.getByRole("button", { name: "View as raw postings" })).toHaveCount(0);
});

test("known payees recall account choices, exact amount, and memo", async ({
  page,
}) => {
  await setup(page);
  const memory = page.waitForResponse("**/payees");
  await page
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await page.getByRole("button", { name: /^Spent/ }).click();
  await memory;
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Payee", { exact: true }).fill("Maple Market");
  await expect(
    dialog.getByRole("combobox", { name: "From", exact: true }),
  ).toHaveValue("assets:bank:checking");
  await expect(
    dialog.getByRole("combobox", { name: "To", exact: true }),
  ).toHaveValue("expenses:groceries");
  await expect(dialog.getByLabel("Amount (USD)", { exact: true })).toHaveValue(
    "84.25",
  );
  await expect(dialog.getByLabel("Memo", { exact: true })).toHaveValue(
    "Weekly groceries",
  );
});

test("desktop live previews preserve typing and discard an older response", async ({
  page,
}) => {
  await setup(page);
  const previews = [];
  await page.route("**/transactions", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON();
    previews.push(body);
    if (previews.length === 1)
      await new Promise((resolve) => setTimeout(resolve, 1200));
    return route.fulfill({
      json: {
        head: "42",
        preview: body.postings[0].amount.mantissa,
        balances: [],
        warnings: [],
      },
    });
  });
  await page
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await page.getByRole("button", { name: /^Spent/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Payee", { exact: true }).fill("Cedar Hardware");
  await dialog.getByLabel("From").selectOption(accounts[0].account);
  await dialog.getByLabel("To").fill("expenses:groceries");
  await dialog.getByLabel("Amount (USD)").fill("84.17");
  await expect.poll(() => previews.length).toBe(1);
  await expect(dialog.getByLabel("Amount (USD)")).toBeEnabled();
  await dialog.getByLabel("Amount (USD)").fill("85.19");
  await expect(dialog.locator(".preview pre")).toHaveText("8519");
  expect(previews.every((body) => body.dry_run)).toBe(true);
  await expect(dialog.getByLabel("Amount (USD)")).toHaveValue("85.19");
});

test("native connection settings stay usable after a connection failure", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__KABACUS_LAUNCHER__ = true;
    window.__TAURI_INTERNALS__ = {
      invoke: async () => {
        throw new Error("Synthetic server unavailable");
      },
    };
  });
  await page.goto("/app/?connect=1");
  await page.getByRole("button", { name: "Connect to a Server…", exact: true }).click();
  await page.getByLabel("Server address").fill("https://books.example.org");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Synthetic server unavailable",
  );
  await expect(page.getByLabel("Server address")).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Connect", exact: true }),
  ).toBeEnabled();
});

test("the signed-out screen is centered on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/version", (route) =>
    route.fulfill({
      json: {
        ...version,
        auth: {
          mode: "oidc",
          issuer: "https://login.example.org/realms/household",
          app_client_id: "kabacus-app-7f3a",
        },
      },
    }),
  );
  await page.goto("/app/?connect=1");
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(button).toBeVisible();
  const heading = await page.getByRole("heading", { name: /^Sign in to / }).boundingBox();
  const action = await button.boundingBox();
  const middle = (box) => box.x + box.width / 2;
  expect(Math.abs(middle(heading) - 195)).toBeLessThan(2);
  expect(Math.abs(middle(action) - 195)).toBeLessThan(2);
  const top = heading.y;
  const bottom = action.y + action.height;
  expect(Math.abs((top + bottom) / 2 - 422)).toBeLessThan(80);
});

async function largeBalances(page) {
  const balance = {
    commodity: "USD",
    exact: "1234567890.25",
    formatted: "$1,234,567,890.25",
  };
  await page.route("**/cash-on-hand?**", (route) =>
    route.fulfill({
      json: {
        ...cash,
        cash_on_hand: balance,
        money_on_hand: balance,
        future_allocations: balance,
        receivables: balance,
      },
    }),
  );
  if (await page.locator(".overflow-button").isVisible()) await page.locator(".overflow-button").click();
  await page.locator('[data-action="refresh"]:visible').click();
  await expect(page.locator(".cash-total .amount").first()).toHaveText(
    balance.formatted,
  );
}
async function expectContained(locator) {
  const sizes = await locator.evaluate((node) => ({
    content: node.scrollWidth,
    available: node.clientWidth,
  }));
  expect(sizes.content).toBeLessThanOrEqual(sizes.available);
}

for (const locale of ["en-US", "de-DE", "ar"]) {
  test.describe(`phone reflow ${locale}`, () => {
    test.use({ locale, viewport: { width: 320, height: 740 } });

    test("accounts push a readable register grouped by day", async ({
      page,
    }) => {
      await setup(page);
      await page.locator('[data-destination="Register"]').click();
      await page.locator(".account-list button").filter({hasText:"Checking"}).first().click();
      await expect(page.locator(".phone-register")).toBeVisible();
      await expect(page.locator(".register-row").first()).toContainText("Maple Market");
      await expectContained(page.locator(".register-row").first());
      await expectContained(page.locator("html"));
    });

    test("large exact balances do not widen the page", async ({ page }) => {
      await setup(page);
      await largeBalances(page);
      await expectContained(page.locator("html"));
      for (const metric of await page.locator(".metric").all())
        await expectContained(metric);
    });

    test("Overview keeps Add above the pocket and clear of the balances", async ({ page }) => {
      await setup(page);
      const fab = await page.locator(".overview-heading [data-action=add]").boundingBox();
      const tabs = await page.locator(".phone-tabs").boundingBox();
      expect(fab.width).toBeGreaterThanOrEqual(48);
      expect(fab.y + fab.height).toBeLessThanOrEqual((await page.locator(".pocket").boundingBox()).y);
      expect(fab.y + fab.height).toBeLessThan(tabs.y);
      await expectContained(page.locator("html"));
    });

    test("settings expose the version and corresponding source", async ({ page }) => {
      await setup(page);
      await page.locator('[data-destination="More"]').click();
      await page.locator(".settings-action").click();
      await expect(page.getByText(`Kabacus ${appVersion}`, {exact:true})).toBeVisible();
      await expect(page.locator(`main a[href="${version.source_url}"]`)).toBeVisible();
      await expect(page.locator("main")).not.toContainText(version.commit);
    });
  });
}

test("desktop balances and connection details remain contained", async ({
  page,
}) => {
  await setup(page);
  await largeBalances(page);
  await expectContained(page.locator("html"));
  for (const metric of await page.locator(".metric").all())
    await expectContained(metric);
  await page.getByRole("link",{name:/^Settings/}).click();
  await expectContained(page.locator("main"));
  await expect(page.getByRole("link",{name:"Open the source code"})).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`received money uses named income and money accounts at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes = await setup(page);
    await page.getByRole("button",{name:"Add",exact:true}).click();
    await page.getByRole("button",{name:/^Received/}).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Received", exact: true })).toBeVisible();
    await dialog.getByLabel("Payee", { exact: true }).fill("Cedar Cafe payroll");
    await dialog.locator('select[name="from"]').selectOption({ label: "Salary" });
    await dialog.locator('select[name="to"]').selectOption({ label: "Checking" });
    await dialog.getByLabel("Amount (USD)").fill("650.25");
    await dialog.getByRole("button", { name: width < 600 ? "Review" : "Preview", exact: true }).click();
    await expect(dialog.locator(".preview")).toBeVisible();
    expect(writes.at(-1).body).toMatchObject({ dry_run: true, postings: [
      { account: accounts[0].account, amount: { mantissa: "65025", places: 2 } },
      { account: "income:salary", amount: { mantissa: "-65025", places: 2 } },
    ] });
    await dialog.getByRole("button", { name: "Back to edit" }).click();
    await expect(dialog.locator('select[name="to"]')).toHaveValue(accounts[0].account);
    await expect(dialog.getByLabel("Amount (USD)")).toHaveValue("650.25");
  });
  test(`reserve display names resolve to the account at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes = await setup(page);
    await page.getByRole("button",{name:"Add",exact:true}).click();
  await page.getByRole("button",{name:/^Set aside/}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("From").selectOption(accounts[0].account);
    await dialog.locator('input[name="to"]').fill("Travel");
    await dialog.getByLabel("Amount (USD)").fill("100.00");
    await dialog.getByRole("button", { name: width < 600 ? "Review" : "Preview", exact: true }).click();
    await expect(dialog.locator(".preview")).toBeVisible();
    expect(writes.at(-1).body).toMatchObject({ to: accounts[1].account, new_fund: false, dry_run: true });
  });
}

test("phone controls have readable input text and comfortable tap targets", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  for (const link of await page.locator("nav a").all())
    expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(48);
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await page.getByRole("button",{name:/^Set aside/}).click();
  for (const field of await page.locator('dialog input:not([type="checkbox"]), dialog select').all()) {
    expect(await field.evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
    expect((await field.boundingBox()).height).toBeGreaterThanOrEqual(48);
  }
});

for (const width of [320, 1440]) {
  test(`card actions remain inside their panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page);
    await page.getByRole("navigation").getByRole("link", { name: "Credit", exact: true }).click();
    if (width < 600) await page.locator(".account-list button").first().click();
    const heading = page.locator(".panel-heading").first();
    await expectContained(heading);
    const panel = await heading.boundingBox();
    for (const button of await heading.getByRole("button").all()) {
      const bounds = await button.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(panel.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(panel.x + panel.width);
    }
  });
}

test.describe("phone layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("shared tabs, More, Books and register Back", async ({ page }) => {
    await setup(page);
    const tabs = page.getByRole("navigation", { name: "Go" });
    await expect(tabs.getByRole("link")).toHaveText(["Overview", "Accounts", "Satchels", "Credit", "More"]);
    for (const tab of await tabs.getByRole("link").all()) {
      const box = await tab.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.y).toBeGreaterThan(740);
    }
    await tabs.getByRole("link", { name: "More", exact: true }).click();
    for (const label of ["Loans", "People", "Reports", "Activity", "Settings", "Books"])
      await expect(page.getByRole("main").getByRole(label === "Books" ? "heading" : "link", { name: label, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Switch Books…", exact: true }).click();
    const books = page.getByRole("dialog", { name: "Books", exact: true });
    for (const label of ["New Books…", "Open Books…", "Save a Copy As…", "Connect to a Server…"])
      await expect(books.getByRole("button", { name: label, exact: true })).toBeVisible();
    for (const label of ["New Window", "Close Window", "Quit"])
      await expect(books.getByRole("button", { name: label, exact: true })).toHaveCount(0);
    await books.getByRole("button", { name: "Close", exact: true }).click();
    await tabs.getByRole("link", { name: "Accounts", exact: true }).click();
    await page.getByRole("button", { name: /Checking/ }).first().click();
    await expect(page.locator(".phone-register")).toBeVisible();
    await page.goBack();
    await expect(page.locator(".account-list")).toBeVisible();
    await expect(page.locator(".phone-register")).toHaveCount(0);
  });
  test("browser Back returns from Review and protects an unsaved form", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: /^Spent/ }).click();
    const form = page.locator(".bookkeeping-dialog");
    await form.getByLabel("Amount (USD)").fill("84.25");
    await form.getByLabel("Payee", { exact: true }).fill("Maple Market");
    await form.locator('select[name="from"]').selectOption(accounts[0].account);
    await form.locator('input[name="to"]').fill("Groceries");
    await form.getByRole("button", { name: "Review", exact: true }).click();
    await expect(form.locator(".preview")).toBeVisible();
    await page.goBack();
    await expect(form.getByLabel("Amount (USD)")).toHaveValue("84.25");
    page.once("dialog", dialog => dialog.dismiss());
    await page.goBack();
    await expect(form).toBeVisible();
    page.once("dialog", dialog => dialog.accept());
    await page.goBack();
    await expect(form).toHaveCount(0);
    await expect(page.locator(".overview-layout")).toBeVisible();
  });
  test("Void stays in the edit overflow and previews before writing", async ({ page }) => {
    const writes = await setup(page);
    await page.getByRole("navigation").getByRole("link", {name:"Accounts",exact:true}).click();
    await page.locator(".account-list button").filter({hasText:"Checking"}).first().click();
    await page.locator(".register-row").first().click();
    const form = page.getByRole("dialog");
    await form.locator(".operation-overflow summary").click();
    await form.getByRole("button", {name:"Void",exact:true}).click();
    await form.getByRole("button", {name:"Review",exact:true}).click();
    expect(writes.at(-1).path).toBe("/transactions/12/corrections");
    expect(writes.at(-1).body.void).toBe(true);
    expect(writes.at(-1).body.dry_run).toBe(true);
  });
  for (const [label, kind, field, path] of [
    ["Rainy day savings", "Spent", "from", "assets:bank:savings"],
    ["Rainy day savings", "Received", "to", "assets:bank:savings"],
    ["Rainy day savings", "Split with someone", "paid_with", "assets:bank:savings"],
    ["Everyday card", "Spent", "card", "liabilities:card:everyday"],
    ["Everyday card", "Pay a card", "card", "liabilities:card:everyday"],
  ]) test(`register preset: ${kind} from ${label}`, async ({ page }) => {
    await setup(page, false, transaction, [...accounts,
      {account:"assets:bank:savings",display_name:"Rainy day savings",kind:"money"},
      {account:"liabilities:card:everyday",display_name:"Everyday card",kind:"revolving-debt"},
    ]);
    await page.route("**/register/**", route => route.fulfill({json:[]}));
    await page.getByRole("navigation").getByRole("link", {name:"Accounts",exact:true}).click();
    await page.locator(".account-list").getByRole("button", {name:label,exact:true}).click();
    await page.getByRole("button", {name:"Add",exact:true}).click();
    await page.locator(".add-chooser button[data-choice]").filter({hasText:kind}).click();
    await expect(page.locator(`.bookkeeping-dialog select[name="${field}"]`)).toHaveValue(path);
  });
  test("touch opens full-screen account and date pickers", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).tap();
    await page.getByRole("button", { name: /^Received/ }).tap();
    const form = page.locator(".bookkeeping-dialog");
    await form.locator('select[name="from"]').tap();
    let picker = page.locator(".phone-picker");
    await expect(picker).toBeVisible();
    expect((await picker.boundingBox()).height).toBeCloseTo(844, 0);
    await picker.getByRole("button", { name: "Salary", exact: true }).tap();
    await expect(form.locator('select[name="from"]')).toHaveValue("income:salary");
    await form.locator('input[name="date"]').tap();
    await expect(picker).toBeVisible();
    await picker.getByRole("button", { name: "Back", exact: true }).tap();
    await expect(picker).toHaveCount(0);
    const date = form.locator('input[name="date"]');
    await date.dispatchEvent("pointerdown", { pointerType: "touch", bubbles: true });
    await date.dispatchEvent("click", { pointerType: "mouse", bubbles: true });
    await expect(picker).toBeVisible();
  });
  test("typing in a picker lists matches from every group with where each lives", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).tap();
    await page.getByRole("button", { name: /^Spent/ }).tap();
    await page.locator('.bookkeeping-dialog input[name="to"]').tap();
    const picker = page.locator(".phone-picker");
    await picker.getByRole("searchbox", { name: "Search", exact: true }).fill("groc");
    await expect(picker.getByRole("button", { name: "Groceries", exact: true })).toContainText("Expenses");
    await expect(picker.getByRole("button", { name: "Income ›" })).toHaveCount(0);
    await picker.getByRole("button", { name: "Groceries", exact: true }).tap();
    await expect(page.locator('.bookkeeping-dialog input[name="to"]')).toHaveValue("Groceries");
  });
  test("the overflow menu views an edit as raw postings", async ({ page }) => {
    await setup(page);
    await page.getByRole("navigation", { name: "Go" }).getByRole("link", { name: "Accounts", exact: true }).tap();
    await page.getByRole("button", { name: "All transactions", exact: true }).tap();
    await page.locator(".register-row").filter({ hasText: "Maple Market" }).tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("More", { exact: true }).tap();
    await dialog.getByRole("button", { name: "View as raw postings", exact: true }).tap();
    await expect(dialog.getByLabel("Amount", { exact: true })).toHaveCount(2);
  });
  test("Add sheet, Amount first, Review and Save above the tabs", async ({ page }) => {
    const writes = await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.locator("button[data-choice]")).toHaveCount(8);
    await sheet.getByRole("button", { name: /^Spent/ }).click();
    const form = page.getByRole("dialog");
    await expect(form.locator(".form-fields input").first()).toHaveAttribute("name", "amount");
    await form.getByLabel("Amount (USD)").fill("84.25");
    await form.getByLabel("Payee", { exact: true }).fill("Maple Market");
    await form.locator('select[name="from"]').selectOption(accounts[0].account);
    await form.locator('input[name="to"]').fill("Groceries");
    await form.getByRole("button", { name: "Review", exact: true }).click();
    expect(writes.at(-1).body.dry_run).toBe(true);
    await expect(form.getByRole("heading", { name: "Review before saving", exact: true })).toBeVisible();
    await form.getByRole("button", { name: "Save", exact: true }).click();
    expect(writes.at(-1).body.dry_run).toBe(false);
    await expect(page.locator(".save-toast")).toHaveCount(0);
  });
});

test("shared breakpoint boundaries switch between tabs, rail and sidebar", async ({ page }) => {
  await setup(page);
  for (const [width, sidebar] of [[599, 0], [600, 80], [1199, 80], [1200, 240]]) {
    await page.setViewportSize({width, height: 844});
    if (!sidebar) {
      await expect(page.locator("aside")).toHaveCount(0);
      await expect(page.locator(".phone-tabs")).toBeVisible();
    } else {
      await expect(page.locator(".phone-tabs")).toHaveCount(0);
      await expect(page.locator("aside")).toBeVisible();
      expect((await page.locator("aside").boundingBox()).width).toBe(sidebar);
    }
  }
});

test("desktop split editing previews every posting and preserves the reviewed draft", async ({ page }) => {
  const split = { ...transaction, tags: [["trip", "Bergen"]], postings: [
    { account: "expenses:groceries", status: "!", amount: amount("60.00") },
    { account: "assets:receivable:jordan", status: "", amount: amount("24.25") },
    { account: "assets:bank:checking", status: "*", amount: amount("-84.25") },
  ] };
  const writes = await setup(page, false, split);
  await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const amounts = dialog.getByLabel("Amount", { exact: true });
  await expect(amounts).toHaveCount(3);
  await expect(amounts.nth(2)).toHaveValue("-84.25");
  await amounts.nth(0).fill("50.00");
  await amounts.nth(1).fill("34.25");
  await dialog.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Review before saving" })).toBeVisible();
  await dialog.getByRole("button", { name: "Back to edit", exact: true }).click();
  await expect(amounts.nth(0)).toHaveValue("50.00");
  await dialog.getByRole("button", { name: "Postings · 1", exact: true }).click();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByLabel("Account", { exact: true }).nth(2).fill("expenses:groceries");
  await amounts.nth(2).fill("50.00");
  await dialog.getByRole("button", { name: "Preview", exact: true }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const saved = writes.at(-1);
  expect(saved.headers["if-match"]).toBe('"42"');
  expect(saved.body).toMatchObject({ dry_run: false, tags: split.tags, postings: [
    { account: split.postings[1].account, status: "", amount: { mantissa: "3425" } },
    { account: split.postings[2].account, status: "*", amount: { mantissa: "-8425" } },
    { account: split.postings[0].account, status: "", amount: { mantissa: "5000" } },
  ] });
});

test("remote books reopen without asking after session storage is lost", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.locator('[data-destination="Register"]').click();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true, level: 1 })).toBeVisible();
  const rememberedPage = () => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('kabacus-local-books', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const query = db.transaction('state').objectStore('state').get('workspace');
      query.onsuccess = () => { resolve(query.result?.windows?.find(w => w.id === sessionStorage.getItem('kabacus.window'))?.page); db.close(); };
      query.onerror = () => { reject(query.error); db.close(); };
    };
  }));
  await expect.poll(rememberedPage).toBe('Register');
  await page.evaluate(() => sessionStorage.clear());
  let navigations = 0;
  page.on('request', request => { if (request.isNavigationRequest()) navigations++; });
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(navigations).toBe(1);
  expect(context.pages()).toHaveLength(1);
  await expect.poll(rememberedPage).toBe('Register');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true, level: 1 })).toBeVisible();
});

test.describe("mobile exploration regressions", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("opening an account picker does not select the option under the finger", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).tap();
    await page.getByRole("button", { name: /^Spent/ }).tap();
    const form = page.locator(".bookkeeping-dialog");
    const from = form.locator('select[name="from"]');
    await from.tap();
    const picker = page.locator(".phone-picker");
    await expect(picker).toBeVisible();
    await expect(from).toHaveValue("");
    for (const group of ["Assets ›", "Bank ›"]) await picker.getByRole("button", { name: group, exact: true }).tap();
    await picker.getByRole("button", { name: "Checking", exact: true }).tap();
    await expect(picker).toHaveCount(0);
    await expect(from).toHaveValue(accounts[0].account);
    await form.locator('input[name="to"]').tap();
    await expect(picker).toBeVisible();
    await page.goBack();
    await expect(picker).toHaveCount(0);
    await expect(form).toBeVisible();
    await expect(from).toHaveValue(accounts[0].account);
  });

  for (const sheet of ["Add", "Books"]) {
    test(`browser Back closes the ${sheet} sheet and choosing an action keeps the form open`, async ({ page }) => {
      await setup(page);
      const open = async () => sheet === "Add"
        ? page.getByRole("button", { name: "Add", exact: true }).tap()
        : page.locator(".phone-books-name").tap();
      await open();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".overview-layout")).toBeVisible();
      await expect(page).toHaveURL(/\/app\/\?connect=1$/);
      await open();
      if (sheet === "Add") {
        await page.getByRole("button", { name: /^Received/ }).tap();
        await expect(page.locator(".bookkeeping-dialog")).toBeVisible();
        await page.getByLabel("Amount (USD)").fill("48.73");
        page.once("dialog", dialog => dialog.dismiss());
        await page.goBack();
        await expect(page.getByLabel("Amount (USD)")).toHaveValue("48.73");
        page.once("dialog", dialog => dialog.accept());
        await page.goBack();
      } else {
        await page.getByRole("button", { name: "Connect to a Server…", exact: true }).tap();
        await expect(page.getByRole("dialog", { name: "Connect to a Server…", exact: true })).toBeVisible();
        await page.goBack();
      }
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".overview-layout")).toBeVisible();
    });
  }

  for (const choice of ["Received", "Card purchase"]) {
    test(`rotation preserves the ${choice} draft and reviewed amount`, async ({ page }) => {
      const writes = await setup(page, false, transaction, [...accounts,
        { account: "liabilities:card:everyday", display_name: "Everyday card", kind: "revolving-debt" },
      ]);
      await page.getByRole("button", { name: "Add", exact: true }).tap();
      await page.locator(".add-chooser button[data-choice]").filter({ hasText: choice === "Card purchase" ? "Spent" : choice }).tap();
      if (choice === "Card purchase") await page.locator('.bookkeeping-dialog select[name="from"]').selectOption("liabilities:card:everyday");
      const form = page.locator(".bookkeeping-dialog");
      const amount = form.locator('input[name="amount"]');
      await amount.fill("48.73");
      await form.getByLabel("Payee", { exact: true }).fill("Cedar Cafe refund");
      await form.locator('input[name="date"]').fill("2026-10-25");
      if (choice === "Card purchase")
        await form.locator('select[name="card"]').selectOption("liabilities:card:everyday");
      for (const [width, height] of [[844, 390], [1280, 800], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(amount).toHaveValue("48.73");
        await expect(form.getByLabel("Payee", { exact: true })).toHaveValue("Cedar Cafe refund");
        await expect(form.locator('input[name="date"]')).toHaveValue("2026-10-25");
      }
      await form.getByRole("button", { name: "Review", exact: true }).click();
      await expect(form.locator(".preview")).toBeVisible();
      const body = writes.at(-1).body;
      expect(body.dry_run).toBe(true);
      if (choice === "Received") expect(body.postings[0].amount).toEqual({ commodity: "USD", mantissa: "4873", places: 2 });
      else expect(body.amount).toBe("48.73");
    });
  }
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`stakeholder review at ${viewport.width}px`, () => {
    test.use({ viewport });
    test("review a recurring satchel that matches a manual one", async ({ page }) => {
      await setup(page);
      const duplicate = { name: "Mortgage", home: "Checking", due: "2093-06-01", ids: ["r2", "r3"],
        items: [{ recurring: false, amount: "$725.00" }, { recurring: true, amount: "$0.00" }] };
      const writes = [];
      let kept = false;
      await page.route("**/cash-on-hand?**", route => route.fulfill({ json: {
        ...cash, duplicate_satchels: kept ? [] : [duplicate],
      } }));
      await page.route("**/reserves", route => {
        const body = route.request().postDataJSON();
        writes.push(body);
        kept = !body.dry_run;
        return route.fulfill({ json: { head: "42", details: { duplicate } } });
      });
      await page.reload();
      const notice = page.locator(".duplicate-satchel");
      await expect(notice).toContainText("Mortgage");
      await notice.getByRole("button", { name: "Review" }).click();
      await expect(notice).toContainText("$725.00");
      await expect(notice).toContainText("Recurring");
      expect(kept).toBe(false);
      await notice.getByRole("button", { name: "Keep both" }).click();
      await expect(notice).toHaveCount(0);
      expect(writes.map(write => write.dry_run)).toEqual([true, false]);
      expect(writes[1].ids).toEqual(duplicate.ids);
    });
    test("satchel actions fit together and respond to available space", async ({ page }) => {
      await setup(page);
      await visit(page, "Funds", viewport.width === 390);
      await expect(page.getByRole("heading", { name: "Money I’ve Set Aside", level: 1 })).toBeVisible();
      const buttons = page.locator(".account-workspace-actions button");
      const full = ["Put money in a satchel", "Make a new satchel"];
      const short = ["Put In", "New"];
      await expect(buttons).toHaveText(viewport.width === 390 ? short : full, { useInnerText: true });
      await expect(page.getByRole("link", { name: "Satchels", exact: true })).toBeVisible();
      const row = page.locator(".account-workspace-actions");
      await row.evaluate(el => { el.style.width = "240px"; });
      await expect(buttons).toHaveText(short, { useInnerText: true });
      expect(await buttons.evaluateAll(nodes => nodes[0].offsetTop === nodes[1].offsetTop)).toBe(true);
      await row.evaluate(el => { el.style.width = "480px"; });
      await expect(buttons).toHaveText(full, { useInnerText: true });
      await row.evaluate(el => { el.style.removeProperty("width"); });
      await expect(buttons).toHaveText(viewport.width === 390 ? short : full, { useInnerText: true });
      await buttons.first().click();
      await expect(page.getByRole("dialog")).toContainText("Set money aside");
    });
    test("review a duplicate before saving a new satchel", async ({ page }) => {
      await setup(page);
      const writes = [];
      await page.route("**/reserves", route => {
        if (route.request().method() === "GET") return route.fallback();
        const body = route.request().postDataJSON();
        writes.push(body);
        return route.fulfill({ json: { head: "42", details: { duplicate: {
          name: body.plan.name, home: "Checking", due: body.plan.due, ids: ["r4", "r5"],
          items: [{ recurring: true, amount: "$70.00" }, { recurring: false, amount: "$0.00" }],
        } } } });
      });
      await visit(page, "Funds", viewport.width === 390);
      if (viewport.width === 390) await page.getByRole("button", { name: /^Checking/ }).click();
      await page.getByRole("button", { name: /^(New|Make a new satchel)$/ }).click();
      const editor = page.getByRole("dialog");
      await editor.getByLabel("Name", { exact: true }).fill("Water bill");
      await editor.getByLabel("Due date (optional)").fill("2093-06-01");
      await editor.getByRole("button", { name: "Review" }).click();
      await expect(editor).toContainText("Possible duplicate");
      await expect(editor).toContainText("$70.00");
      await editor.getByRole("button", { name: "Keep both" }).click();
      await expect(editor).toHaveCount(0);
      expect(writes.map(write => write.dry_run)).toEqual([true, false]);
      expect(writes[1].keep).toBe(true);
    });
    test("zero-balance reserves offer a next action", async ({ page }) => {
      await setup(page);
      await page.route("**/cash-on-hand?**", route => route.fulfill({ json: {
        ...cash, funds: cash.funds.map(fund => ({ ...fund, balance: amount("0.00") })),
      } }));
      await page.keyboard.press("r");
      const reserves = page.locator(".overview-reserves");
      await expect(reserves.getByText("Nothing is set aside yet", { exact: true })).toBeVisible();
      await reserves.getByRole("button", { name: "Set aside", exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    });
    test("activity filters CLI changes and explains an empty filter", async ({ page }) => {
      await setup(page);
      await page.route("**/history", route => route.fulfill({ json: [
        { hash: "43", revision: 43, summary: "Recorded Northwind Logistics", actor: "cli", user: "Dana Okafor", date: "2026-10-24T12:00:00Z" },
        { hash: "42", revision: 42, summary: "Recorded Maple Market", actor: "app", user: "Dana Okafor", date: "2026-10-23T12:00:00Z" },
      ] }));
      await page.keyboard.press("r");
      if (viewport.width < 600) await page.locator('[data-destination="More"]').click();
      await page.locator('[data-destination="Activity"]').click();
      const filter = page.getByRole("combobox", { name: "Activity", exact: true });
      await filter.selectOption("cli");
      await expect(page.getByRole("heading", { name: "Recorded Northwind Logistics" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Recorded Maple Market" })).toHaveCount(0);
      await filter.selectOption("mcp");
      await expect(page.getByText("No changes", { exact: true })).toBeVisible();
      await filter.selectOption("");
      await expect(page.getByRole("heading", { name: "Recorded Maple Market" })).toBeVisible();
    });
    test("monthly charts clear errors after a successful refresh", async ({ page }) => {
      await setup(page);
      await page.route("**/reports/income-statement?**overview=true", route => route.fulfill({ status: 503, json: { message: "Reports temporarily unavailable" } }));
      await page.route("**/version", route => route.fulfill({ json: { ...version, head: "43", books: "43" } }));
      await page.keyboard.press("r");
      const trend = page.locator(".overview-trend");
      await expect(trend.locator(".error")).toBeVisible();
      await page.route("**/reports/income-statement?**overview=true", route => route.fulfill({ json: overviewActivity }));
      await page.route("**/version", route => route.fulfill({ json: { ...version, head: "43", books: "43" } }));
      await page.keyboard.press("r");
      await expect(trend.getByRole("img", { name: "Cash flow" })).toBeVisible();
      await expect(trend.getByRole("img", { name: "Income statement" })).toBeVisible();
      const income = trend.locator("section").filter({ has: page.getByRole("heading", { name: "Income statement" }) });
      await income.getByText("Details", { exact: true }).click();
      await expect(income.getByRole("cell", { name: "USD -4550.75" })).toBeVisible();
      await expect(income.getByRole("cell", { name: "USD -1350.75" })).toBeVisible();
      const flow = trend.locator("section").filter({ has: page.getByRole("heading", { name: "Cash flow" }) });
      await flow.getByText("Details", { exact: true }).click();
      await flow.locator("summary").getByText("2026-10", { exact: true }).click();
      await expect(flow.getByText("Financing", { exact: true })).toBeVisible();
      await expect(flow.getByText("USD 2900.00", { exact: true })).toBeVisible();
      await expect(trend.locator(".error")).toHaveCount(0);
    });
  });
}

const walletCommodity = { symbol: "USD", places: 2, commodities: [
  {symbol:"USD",places:2},{symbol:"ETH",places:18},{symbol:"XMR",places:12},
] };
const walletAccounts = [
  {...accounts[0], balances:[amount("4193.46")]},
  {account:"assets:investments:ethereum",display_name:"Ethereum wallet",kind:"non-liquid",balances:[{commodity:"ETH",exact:"1.634567890123456789",formatted:"ETH 1.634567890123456789"}]},
  {account:"assets:investments:monero",display_name:"Monero wallet",kind:"non-liquid",balances:[{commodity:"XMR",exact:"12.345678901234",formatted:"XMR 12.345678901234"}]},
  {account:"expenses:fees:platform",display_name:"Platform fees",kind:"expense"},
  {account:"expenses:fees:broker",display_name:"Broker fees",kind:"expense"},
];

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  for (const colorScheme of ["light", "dark"]) {
    test.describe(`spendable overview ${viewport.width}px ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });
      test("shows available money on Overview and its dated change on Satchels", async ({ page }) => {
        await setup(page);
        await page.route("**/cash-on-hand?**", route => route.fulfill({ json: {
          ...cash,
          cash_on_hand: amount("284.50"),
          money_on_hand: amount("2939.50"),
          future_allocations: amount("2655.00"),
          receivables: amount("0.00"),
          homes: [
            { ...cash.homes[0], inclusive: amount("2839.50"), free: amount("184.50"), funds: amount("2155.00") },
            { account: "assets:bank:savings", display_name: "Savings", inclusive: amount("100.00"),
              free: amount("100.00"), funds: amount("0.00"), reserves: amount("0.00") },
          ],
          funds: [["Mortgage", "1850.00"], ["Utilities", "220.00"], ["Going out", "85.00"]].map(([name, balance]) => ({
            account: "assets:bank:checking:" + name.toLowerCase().replace(" ", "-"),
            home: accounts[0].account, display_name: name, balance: amount(balance),
          })),
          next_shortfall: { name: "Utilities", due: "2027-01-08", amount: amount("32.00") },
          change: { compare_to: "2026-09-25", cash_on_hand: amount("393.95") },
        } }));
        await page.reload();
        const summary = page.locator(".cash-summary");
        await expect(summary.getByRole("heading", { name: "In your pocket", exact: true })).toBeVisible();
        await expect(summary.getByText("Available to spend", { exact: true }).first()).toBeVisible();
        await expect(page.getByRole("heading", { name: "Satchels", exact: true })).toBeVisible();
        await expect(page.locator(".overview-reserves")).toContainText("Money set aside");
        await expect(summary.locator(".pocket")).toBeVisible();
        const satchel = page.locator(".overview-reserves .satchel-icon").first();
        await expect(satchel).toBeVisible();
        for (const icon of [satchel, page.locator('[data-destination="Funds"]:visible svg').first()]) {
          await expect(icon).toHaveAttribute("fill", "none");
          await expect(icon).toHaveAttribute("stroke", "currentColor");
          await expect(icon).toHaveAttribute("stroke-width", "1.6");
        }
        await expect(page.locator('[data-destination="Funds"]:visible').first()).toHaveAccessibleName("Satchels");
        await expect(page.locator(".next-shortfall")).toContainText("Still needed");
        await expect(page.locator(".next-shortfall")).toContainText("Utilities");
        await expect(page.locator(".next-shortfall")).toContainText("$32.00");
        await expect(summary.locator(".cash-total")).toHaveText("$284.50");
        await expect(page.locator(".free-accounts .amount")).toHaveText(["$184.50", "$100.00"]);
        await expect(page.getByText("Change in unassigned money", { exact: true })).toHaveCount(0);
        await expect(page.locator(".page-heading")).not.toContainText(/at a glance/i);
        await expect(page.getByRole("heading", { name: "Available by account" })).toBeVisible();
        const typography = await summary.locator(".cash-total").evaluate(node => {
          const style = getComputedStyle(node);
          return { family: style.fontFamily, numbers: style.fontVariantNumeric };
        });
        expect(typography.family).not.toContain("Playfair");
        expect(typography.numbers).toContain("lining-nums");
        expect(typography.numbers).toContain("tabular-nums");
        const contrasts = await summary.locator(".pocket").evaluate(panel => {
          const luminance = color => {
            const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(c => {
              const v = c / 255;
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            });
            return channels.reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
          };
          const background = luminance(getComputedStyle(panel.querySelector("svg")).color);
          return [panel.querySelector("h2"), panel.querySelector(".cash-total")].map(node => {
            const foreground = luminance(getComputedStyle(node).color);
            return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
          });
        });
        for (const contrast of contrasts) expect(contrast).toBeGreaterThanOrEqual(4.5);
        await page.screenshot({ path: `test-results/pocket-${viewport.width}-${colorScheme}.png` });
        await summary.getByText("How it's worked out", { exact: true }).click();
        await expect(summary.locator("dl")).toBeVisible();
        await expect(summary.locator("dd .amount")).toHaveText(["$2939.50", "$2655.00", "$0.00", "$284.50"]);
        await expect(summary.locator(".total-line")).toContainText("Available to spend");
        await summary.getByLabel("About your pocket", { exact: true }).click();
        const explanation = summary.locator(".cash-label .info-button p");
        await expect(explanation).toBeVisible();
        const bounds = await explanation.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
        await summary.getByLabel("About your pocket", { exact: true }).click();
        const info = summary.locator(".cash-label summary");
        await info.hover();
        const tipBottom = await info.evaluate(node => {
          const tip = getComputedStyle(node, "::after");
          return node.getBoundingClientRect().bottom - parseFloat(tip.bottom);
        });
        expect(tipBottom).toBeLessThanOrEqual((await summary.locator(".cash-total").boundingBox()).y);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `test-results/spendable-${viewport.width}-${colorScheme}.png`, fullPage: true });
        await visit(page, "Funds", viewport.width === 390);
        await expect(page.getByText("Change in unassigned money", { exact: true })).toBeVisible();
        await expect(page.getByText("+$393.95 since 2026-09-25", { exact: true })).toBeVisible();
      });
    });
  }
}

test("spendable changes retain negative and zero meanings", async ({ page }) => {
  await setup(page);
  for (const [exact, expected] of [["-93.95", "-$93.95"], ["0.00", "$0.00"]]) {
    await page.route("**/cash-on-hand?**", route => route.fulfill({ json: {
      ...cash, change: { compare_to: "2026-09-25", cash_on_hand: amount(exact) },
    } }));
    await page.reload();
    await visit(page, "Funds", false);
    await expect(page.getByText(`${expected} since 2026-09-25`, { exact: true })).toBeVisible();
  }
});

for (const phone of [false, true]) test(`choosing a card turns Spent into a card purchase, and back, on ${phone ? "phone" : "desktop"}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  await setup(page, false, transaction, [...accounts,
    { account: "liabilities:card:everyday", display_name: "Everyday card", kind: "revolving-debt" },
  ]);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Spent/ }).click();
  const form = page.locator(".bookkeeping-dialog");
  await form.getByLabel("Payee", { exact: true }).fill("Corner Market");
  await form.getByLabel("Amount (USD)").fill("42.18");
  await form.locator('select[name="from"]').selectOption("liabilities:card:everyday");
  await expect(form.getByText("This is a card purchase")).toBeVisible();
  await expect(form.locator('select[name="card"]')).toHaveValue("liabilities:card:everyday");
  await expect(form.getByLabel("Payee", { exact: true })).toHaveValue("Corner Market");
  await expect(form.locator('input[name="amount"]')).toHaveValue("42.18");
  await form.getByRole("button", { name: "Switch to Spent" }).click();
  await expect(form.getByText("This is a card purchase")).toHaveCount(0);
  await expect(form.locator('select[name="from"]')).toHaveValue("liabilities:card:everyday");
  await expect(form.getByLabel("Payee", { exact: true })).toHaveValue("Corner Market");
  await expect(form.locator('input[name="amount"]')).toHaveValue("42.18");
});
test("on desktop a click browses account groups and typing searches them all", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Spent/ }).click();
  const form = page.locator(".bookkeeping-dialog");
  const picker = page.locator(".phone-picker");
  await form.locator('select[name="from"]').click();
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("button")).toContainText(["Back", "Search", "Assets ›", "Expenses ›", "Income ›"].slice(2));
  await picker.getByRole("button", { name: "Assets ›", exact: true }).click();
  await picker.getByRole("button", { name: "Bank ›", exact: true }).click();
  await picker.getByRole("button", { name: "Checking", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(form.locator('select[name="from"]')).toHaveValue("assets:bank:checking");
  await form.locator('input[name="to"]').click();
  await page.keyboard.type("groc");
  await picker.getByRole("button", { name: "Groceries", exact: true }).click();
  await expect(form.locator('input[name="to"]')).toHaveValue("Groceries");
});
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`design review at ${viewport.width}px`, () => {
    test.use({ viewport, timezoneId: "UTC" });
    const phone = viewport.width < 600;
    test("credit offers reserve lines only when a card needs them", async ({ page }) => {
      await setup(page);
      await page.locator('[data-destination="Cards"]:visible').click();
      if (phone) await page.locator(".account-list button").first().click();
      await expect(page.getByRole("button", { name: "Record purchase", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Add all reserve lines", exact: true })).toHaveCount(0);
      await page.route("**/cash-on-hand?**", route => route.fulfill({ json: {
        ...cash, unreserved_count: 2, cards: cash.cards.map(card => ({ ...card, unreserved_count: 2 })),
      } }));
      await page.keyboard.press("r");
      await expect(page.getByRole("button", { name: "Add all reserve lines", exact: true })).toBeVisible();
    });
    test("a purchase offers the reserves that cover it and are due soonest first", async ({ page }) => {
      await setup(page);
      const fund = (name, exact) => ({ account: `assets:bank:checking:${name.toLowerCase().replace(/ /g, "-")}`,
        display_name: name, home: "assets:bank:checking", balance: amount(exact) });
      const funds = [fund("Car insurance", "112.40"), fund("Holiday gifts", "60.00"),
        fund("Passport renewal", "0.00"), fund("Bathroom renovation", "0.00"), ...cash.funds];
      const bill = (name, due) => ({ id: name, account: fund(name, "0").account, home: "assets:bank:checking",
        funded: "0", payment: null, payments: [], plan: { name, category: null, target: null, due } });
      await page.route("**/cash-on-hand?**", route => route.fulfill({ json: { ...cash, funds } }));
      await page.route("**/reserves", route => route.fulfill({ json: { head: "42", commodity: "USD", today: "2026-12-10",
        bills: [bill("Car insurance", "2026-12-12"), bill("Holiday gifts", "2026-12-11"), bill("Passport renewal", "2026-10-17")] } }));
      await page.keyboard.press("r");
      await page.locator('[data-destination="Cards"]:visible').click();
      if (phone) await page.locator(".account-list button").first().click();
      await page.getByRole("button", { name: "Record purchase", exact: true }).click();
      const form = page.locator(".bookkeeping-dialog");
      await form.locator('input[name="date"]').fill("2026-12-10");
      await form.locator('input[name="amount"]').fill("100.00");
      await form.locator('select[name="source"]').click();
      const picker = page.locator(".phone-picker");
      await expect(picker.locator(".picker-options button")).toHaveText([
        /^In your pocket/, /^Car insurance\$112\.40 · Dec 12, 2026/, /^Travel\$1800\.00$/,
        /^Holiday gifts\$60\.00 · Dec 11, 2026/, /^Bathroom renovation\$0\.00$/, /^Passport renewal\$0\.00 · Oct 17, 2026/,
      ]);
      await expect(picker.getByRole("heading", { name: "History" })).toBeVisible();      await picker.getByRole("button", { name: /^Car insurance/ }).click();
      await expect(form.locator('select[name="source"]')).toHaveValue("assets:bank:checking:car-insurance");
    });
    test("reserves name their bank account", async ({ page }) => {
      await setup(page);
      await page.locator('[data-destination="Funds"]:visible').click();
      if (phone) await page.getByRole("button", { name: /^Checking/ }).click();
      const row = page.locator(".reserve-row").filter({ hasText: "Travel" });
      await expect(row.locator("small")).toHaveText("Checking");
    });
    test("activity shows when a change was made in local time", async ({ page }) => {
      await setup(page);
      if (phone) await page.locator('[data-destination="More"]').click();
      await page.locator('[data-destination="Activity"]:visible').click();
      await expect(page.getByText("Morgan Reed · 2026-10-23 12:00", { exact: true })).toBeVisible();
    });
    test("account list rows are legible", async ({ page }) => {
      await setup(page);
      await page.locator('[data-destination="Register"]:visible').click();
      const sizes = await page.locator(".account-list button").evaluateAll(buttons =>
        buttons.map(b => parseFloat(getComputedStyle(b).fontSize)));
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(13);
      expect(new Set(sizes).size).toBe(1);
    });
  });
}
test("a transaction row leads with its payee and the book status has no stray separator", async ({ page }) => {
  await setup(page);
  await expect(page.locator(".sidebar-bottom .location small")).toHaveText("All changes saved");
  await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
  const cell = page.locator("tbody tr").first().locator("td").nth(1);
  await expect(cell).toHaveText(/^Maple Market/);
});

const accessLint = createRequire(import.meta.url).resolve("@accesslint/core/iife");
const everyPage = ["Overview", "Register", "Funds", "Cards", "Loans", "People", "Reports", "Activity", "Recurring", "Settings"];
async function visit(page, destination, phone) {
  if (phone && !["Overview", "Register", "Funds", "Cards"].includes(destination))
    await page.locator('nav.phone-tabs [data-destination="More"]').click();
  if (!phone && destination === "Settings") await page.locator(".settings-action").click();
  else await page.locator(`[data-destination="${destination}"]:visible`).click();
  await expect(page.locator("main h1")).toBeVisible();
}
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  for (const colorScheme of ["light", "dark"]) {
    test.describe(`accessibility at ${viewport.width}px ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });
      const phone = viewport.width < 600;
      test("every page passes the WCAG 2.2 rule engine, keeps text at least 12px and draws icons as SVG", async ({ page }) => {
        await setup(page);
        const findings = {};
        for (const destination of everyPage) {
          await visit(page, destination, phone);
          await page.addScriptTag({ path: accessLint });
          const found = await page.evaluate(() => {
            const violations = window.AccessLint.runAudit(document).violations
              .map(v => `${v.ruleId} ${v.selector}: ${v.message}`);
            const small = [...document.querySelectorAll("body *")]
              .filter(el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
              .filter(el => el.checkVisibility() && parseFloat(getComputedStyle(el).fontSize) < 12)
              .map(el => `${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 20)}" is ${getComputedStyle(el).fontSize}`);
            // Icons are drawn as SVG, not as text characters a screen reader reads out.
            const glyphs = /[✕ⓘ⌄›]/.test(document.body.innerText) ? ["a text glyph is used as an icon"] : [];
            return [...violations, ...small, ...glyphs];
          });
          if (found.length) findings[destination] = found;
        }
        expect(findings).toEqual({});
      });
    });
  }
}
test("a transaction row is selected from the keyboard as well as by pointer", async ({ page }) => {
  await setup(page);
  await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
  const row = page.locator("tbody tr").first();
  await expect(row).toHaveAttribute("aria-selected", "false");
  await row.getByRole("button", { name: "Edit", exact: true }).focus();
  await expect(row).toHaveAttribute("aria-selected", "true");
});
test("each change in Activity is one tab stop", async ({ page }) => {
  await setup(page);
  await page.locator('[data-destination="Activity"]').click();
  const row = page.locator(".list-row").first();
  await expect(row.getByRole("button")).toHaveCount(1);
});
for (const colorScheme of ["light", "dark"]) {
  test(`the ${colorScheme} browser bar matches the phone app bar`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page);
    const [theme, bar] = await page.evaluate(() => {
      const meta = [...document.querySelectorAll('meta[name="theme-color"]')].find(m => matchMedia(m.media).matches);
      const probe = document.createElement("i");
      probe.style.color = meta.content;
      document.body.append(probe);
      return [getComputedStyle(probe).color, getComputedStyle(document.querySelector(".phone-appbar")).backgroundColor];
    });
    expect(theme).toBe(bar);
  });
}
test.describe("phone focus", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a focused control is not hidden under the tabs", async ({ page }) => {
    const categories = ["Groceries", "Dining out", "Fuel", "Pharmacy", "Pet supplies", "Hardware", "Gifts", "Streaming", "Parking", "Haircuts", "Books", "Garden", "Laundry", "Bakery", "Coffee", "Cinema", "Charity", "Taxi"]
      .map(name => ({ account: `expenses:${name.toLowerCase().replace(" ", "-")}`, display_name: name, kind: "expense" }));
    await setup(page, false, transaction, [...accounts, ...categories]);
    await page.locator('nav.phone-tabs [data-destination="Register"]').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    const below = await page.locator(".account-list button").evaluateAll(buttons =>
      buttons.findIndex(b => b.getBoundingClientRect().top > innerHeight));
    expect(below).toBeGreaterThan(0);
    // Safari and Firefox scroll a newly focused control just into view
    // (nearest edge); Chromium centres it, so ask for the nearest edge.
    const next = page.locator(".account-list button").nth(below);
    await next.evaluate(b => { b.focus({ preventScroll: true }); b.scrollIntoView({ block: "nearest" }); });
    const tabsTop = await page.locator("nav.phone-tabs").evaluate(n => n.getBoundingClientRect().top);
    const box = await next.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(tabsTop);
  });
  test("search and payee fields stay out of the browser's autofill", async ({ page }) => {
    await setup(page);
    await page.locator('nav.phone-tabs [data-destination="Register"]').click();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const search = page.getByRole("searchbox", { name: "Search", exact: true });
    await expect(search).toHaveAttribute("autocomplete", "off");
    await expect(search).toHaveAttribute("spellcheck", "false");
  });
});
test.describe("phone cleared marks", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a cleared transaction is read out as cleared", async ({ page }) => {
    await setup(page);
    await page.locator('nav.phone-tabs [data-destination="Register"]').click();
    await page.getByRole("button", { name: "All transactions", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Cleared Maple Market/ })).toBeVisible();
  });
});
test("the page says it is busy while books load and shows no stray label after a failure", async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await setup(page);
  await page.route("**/cash-on-hand?**", async route => { await held; await route.fulfill({ status: 503, json: { message: "Books are temporarily unavailable" } }); });
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "true");
  release();
  await expect(page.getByRole("alert").first()).toContainText("Books are temporarily unavailable");
  await expect(page.locator("main")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("main p.empty")).toHaveCount(0);
});
test.describe("typographic restraint", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("account groups are labelled in sentence case and dialogs carry no label above their title", async ({ page }) => {
    await setup(page);
    await page.getByRole("navigation").getByRole("link", { name: "Accounts", exact: true }).click();
    const heading = page.locator(".account-list h2").first();
    await expect(heading).toHaveCSS("text-transform", "none");
    await expect(heading).toHaveCSS("letter-spacing", "normal");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.locator(".add-chooser button[data-choice]").first().click();
    await expect(page.locator(".bookkeeping-dialog .dialog-heading p")).toHaveCount(0);
  });
  test("running text stays under 80 characters a line", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const perLine = await page.locator(".add-chooser > p").evaluate(p => {
      const context = document.createElement("canvas").getContext("2d");
      context.font = getComputedStyle(p).font;
      const average = context.measureText(p.textContent).width / p.textContent.length;
      return p.getBoundingClientRect().width / average;
    });
    expect(perLine).toBeLessThan(80);
  });
});
test.describe("phone overflow menu", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("closes after a choice, on Esc and on a tap outside", async ({ page }) => {
    await setup(page);
    const menu = page.locator("#phone-overflow");
    const open = page.locator(".overflow-button");
    await open.click();
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds.height).toBeLessThan(160);
    expect(bounds.width).toBeLessThan(240);
    await menu.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(menu).toBeHidden();
    await open.click();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await open.click();
    await page.locator(".cash-total").click();
    await expect(menu).toBeHidden();
  });
});
test.describe("touch feedback on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a pressed button darkens at once and days out of view skip layout", async ({ page }) => {
    await setup(page);
    const tab = page.locator('nav.phone-tabs [data-destination="Register"]');
    await expect(tab).toHaveCSS("transition-property", "filter");
    const box = await tab.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(tab).toHaveCSS("filter", "brightness(0.86)");
    await page.mouse.up();
    await page.getByRole("button", { name: "All transactions", exact: true }).click();
    await expect(page.locator(".phone-register section").first()).toHaveCSS("content-visibility", "auto");
  });
});

for (const width of [390, 1280]) {
  test(`set-aside shows selected fund totals at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const writes = await setup(page);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: /^Set aside/ }).click();
    const form = page.locator(".bookkeeping-dialog");
    await form.getByLabel("From", { exact: true }).selectOption(accounts[1].account);
    await form.locator('input[name="to"]').fill("Checking");
    await expect(form.locator(".account-balance")).toHaveText(["$1800.00", "$3900.75"]);
    await form.getByLabel("From", { exact: true }).selectOption(accounts[0].account);
    await form.locator('input[name="to"]').fill("Travel");
    await expect(form.locator(".account-balance")).toHaveText(["$3900.75", "$1800.00"]);
    await form.getByLabel("Amount (USD)").fill("100.00");
    await form.getByRole("button", { name: width < 600 ? "Review" : "Preview", exact: true }).click();
    await expect(form.locator(".preview")).toBeVisible();
    expect(writes.at(-1).body).toMatchObject({ from: accounts[0].account, to: accounts[1].account, amount: "100.00", dry_run: true });
    await form.getByRole("button", { name: "Back to edit", exact: true }).click();
    await expect(form.locator(".account-balance")).toHaveText(["$3900.75", "$1800.00"]);
    await form.locator('input[name="to"]').fill("Rainy day");
    await expect(form.locator(".account-balance")).toHaveText(["$3900.75"]);
  });
}

test("People and Reports filters fill the phone panel evenly", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await visit(page, "People", true);
  const person = page.locator(".account-list button").first();
  const list = page.locator(".account-list");
  const listBox = await list.boundingBox();
  const personBox = await person.boundingBox();
  expect(personBox.x - listBox.x).toBeCloseTo(listBox.x + listBox.width - personBox.x - personBox.width);
  for (const screen of ["Reports"]) {
    await visit(page, screen, true);
    const select = page.getByRole("combobox", { name: screen, exact: true });
    const filters = select.locator("xpath=../..");
    const panel = await filters.boundingBox();
    const field = await select.boundingBox();
    expect(field.x - panel.x).toBeCloseTo(panel.x + panel.width - field.x - field.width);
    if (screen === "Reports") {
      await select.selectOption("income-statement");
      const date = await page.getByLabel("Date", { exact: true }).boundingBox();
      expect(date.x).toBeCloseTo(field.x);
      expect(date.width).toBeCloseTo(field.width);
    }
  }
});

test("phone date field fits the form", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Set aside/ }).click();
  const date = page.locator('.bookkeeping-dialog input[type="date"]');
  const field = await date.boundingBox();
  expect(field.x + field.width).toBeLessThanOrEqual(374);
  expect(field.x).toBeGreaterThanOrEqual(16);
  expect(field.height).toBeGreaterThanOrEqual(48);
  await date.fill("2026-12-01");
  await expect(date).toHaveValue("2026-12-01");
  expect(await page.locator(".bookkeeping-dialog").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

for (const width of [1280, 900, 390]) {
  test(`sidebar status and Settings work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await setup(page);
    const status = page.locator(".sidebar-bottom .location");
    if (width === 1280) await expect(status).toBeVisible();
    else await expect(status).toBeHidden();
    if (width === 390) await page.locator("nav").getByRole("link", { name: "More", exact: true }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    if (width === 390) await expect(page.locator(".phone-appbar").getByText("Settings", { exact: true })).toBeVisible();
    else await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`transaction card and Settings have balanced spacing on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page);
    await visit(page, "Register", viewport.width === 390);
    const card = page.getByRole("button", { name: "All transactions", exact: true });
    const offsets = await card.evaluate(button => {
      const bounds = button.getBoundingClientRect();
      const text = document.createRange();
      text.selectNode(button.firstChild);
      const center = rect => rect.y + rect.height / 2;
      return [text.getBoundingClientRect(), button.querySelector("svg").getBoundingClientRect()]
        .map(rect => Math.abs(center(rect) - center(bounds)));
    });
    expect(Math.max(...offsets)).toBeLessThanOrEqual(1);

    await visit(page, "Settings", viewport.width === 390);
    const heading = page.getByRole("heading", { name: "When Kabacus starts" });
    const inset = await heading.evaluate(element => {
      const panel = element.closest(".panel").getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      return [bounds.left - panel.left, panel.right - bounds.right, bounds.top - panel.top];
    });
    expect(Math.min(...inset)).toBeGreaterThanOrEqual(16);
    expect(inset[0]).toBe(inset[1]);
    const bank = page.getByRole("region", { name: "Bank connections" });
    await expect(bank.getByRole("button", { name: "Connect SimpleFIN", exact: true })).toBeDisabled();
    await expect(bank.getByText("SimpleFIN is unavailable.")).toBeVisible();
  });

  test(`SimpleFIN recovers setup and maps cards in a second currency on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const card = { account: "liabilities:credit-card:cedar", display_name: "Cedar Rewards", kind: "revolving-debt" };
    await setup(page, false, transaction, [...accounts, card], { symbol: "USD", places: 2 }, true);
    const connection = { host: "bridge.simplefin.org", connected: false, remaining: 18 };
    const attempts = [];
    await page.route("**/simplefin/connection", async route => {
      if (route.request().method() === "GET") return route.fulfill({ json: connection });
      const body = route.request().postDataJSON();
      if (body.dry_run) return route.fulfill({ json: { ...connection } });
      attempts.push(body);
      connection.connected = true;
      if (!body.replace) return route.fulfill({ status: 422, json: { code: "simplefin_connected", message: "Confirm replacing your current SimpleFIN connection" } });
      return route.fulfill({ status: 422, json: { code: "simplefin_payment", message: '{"errlist":[{"msg":"Payment required."}]}' } });
    });
    await page.route("**/simplefin/accounts?refresh=true", route => route.fulfill({ json: {
      connections: [{ conn_id: "Cedar Cards", name: "Cedar Cards" }],
      accounts: ["Harbor Rewards", "Maple Travel"].map(name => ({ id: name, conn_id: "Cedar Cards", name, balance: "-87.71", currency: "CAD" })),
    } }));
    const links = [];
    await page.route("**/accounts/*/simplefin-link", async route => {
      links.push({ path: decodeURIComponent(new URL(route.request().url()).pathname), body: route.request().postDataJSON() });
      await route.fulfill({ json: { head: "43", linked: true } });
    });

    await visit(page, "Settings", viewport.width === 390);
    const section = page.getByRole("region", { name: "Bank connections" });
    await section.getByRole("button", { name: "Connect SimpleFIN", exact: true }).click();
    await section.getByLabel("Setup token").fill("cedar-demo-token");
    await section.getByRole("button", { name: "Connect SimpleFIN", exact: true }).click();
    await section.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(section.getByText("This replaces your current bank connection.")).toBeVisible();
    expect(attempts).toHaveLength(1);
    await section.getByRole("button", { name: "Replace connection", exact: true }).click();
    await expect(section.getByRole("alert")).toHaveText("Your SimpleFIN account is not paid. Kabacus can get bank transactions only from a paid SimpleFIN account.");
    await expect(section.getByLabel("Setup token")).toBeHidden();
    expect(attempts.map(body => body.replace)).toEqual([false, true]);

    const syncButton = section.getByRole("button", { name: "Sync", exact: true });
    const refreshButton = section.getByRole("button", { name: "Refresh accounts", exact: true });
    const replaceButton = section.getByRole("button", { name: "Replace connection", exact: true });
    const disconnectButton = section.getByRole("button", { name: "Disconnect", exact: true });
    const [sync, refresh, replace, disconnect] = await Promise.all(
      [syncButton, refreshButton, replaceButton, disconnectButton].map(button => button.boundingBox()),
    );
    expect(sync.y).toBe(refresh.y);
    expect(replace.y).toBe(disconnect.y);
    expect(replace.y).toBeGreaterThanOrEqual(sync.y + sync.height);
    expect(replace.x).toBe(sync.x);
    expect(Math.min(sync.height, refresh.height, replace.height, disconnect.height)).toBeGreaterThanOrEqual(44);
    await section.getByRole("button", { name: "Refresh accounts", exact: true }).click();
    const existing = section.getByRole("combobox", { name: /Harbor Rewards/ });
    await existing.selectOption({ label: "Cedar Rewards" });
    await expect(existing).toHaveValue(card.account);

    const create = section.getByRole("combobox", { name: /Maple Travel/ });
    await create.selectOption({ label: "New credit card…" });
    await section.getByRole("textbox", { name: "Name" }).fill("Maple Travel");
    await section.getByRole("button", { name: "Add", exact: true }).click();
    await expect(create).toHaveValue("liabilities:credit-card:Maple Travel");
    expect(links).toEqual([
      { path: "/accounts/liabilities:credit-card:cedar/simplefin-link", body: { remote: { conn_id: "Cedar Cards", id: "Harbor Rewards" } } },
      { path: "/accounts/liabilities:credit-card:Maple Travel/simplefin-link", body: { create: "revolving-debt", remote: { conn_id: "Cedar Cards", id: "Maple Travel" } } },
    ]);
    await visit(page, "Overview", viewport.width === 390);
    await expect(page.getByRole("heading", { name: "In your pocket" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sync", exact: true })).toHaveCount(0);
  });

  test(`Overview offers connection replacement after an expired SimpleFIN link on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page, false, transaction, accounts, { symbol: "USD", places: 2 }, "pending");
    await page.route("**/simplefin/sync", route => route.fulfill({ status: 422, json: {
      code: "simplefin_reconnect", message: "Reconnect to SimpleFIN to continue",
    } }));
    await page.reload();
    const banner = page.locator(".overview-warnings");
    await expect(banner).toContainText("Reconnect to SimpleFIN to continue");
    await banner.getByRole("button", { name: "Replace connection", exact: true }).click();
    await expect(page.getByRole("region", { name: "Bank connections" }).getByLabel("Setup token")).toBeVisible();
  });

  test(`Overview opens the background import queue on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await setup(page, false, transaction, accounts, { symbol: "USD", places: 2 }, "pending");
    const banner = page.getByRole("button", { name: "Review", exact: true }).and(page.locator(".overview-warnings button"));
    await expect(page.getByText("Transactions to import (1)", { exact: true })).toBeVisible();
    await expect(banner).toBeVisible();
    expect(writes.every(write => write.body.automatic)).toBe(true);
    await banner.click();
    const review = page.getByRole("dialog");
    await expect(review.getByText("Harbor Street Cafe", { exact: true })).toBeVisible();
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(banner).toBeVisible();
    await page.reload();
    await banner.click();
    await review.getByRole("button", { name: "Import", exact: true }).click();
    await expect(review.getByText("Import complete", { exact: true })).toBeVisible();
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await expect(banner).toBeHidden();
    const reviewWrites = writes.filter(write => write.body.pending);
    expect(reviewWrites.map(write => write.body.dry_run)).toEqual([true, true, false]);
    expect(reviewWrites.at(-1).headers["if-match"]).toBe('"42"');
  });

  test(`SimpleFIN connects and reviews one snapshot on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await setup(page, false, transaction, accounts, { symbol: "USD", places: 2 }, true);
    if (viewport.width === 390) await page.locator("nav").getByRole("link", { name: "More", exact: true }).click();
    await page.getByRole("link", { name: /^Settings/ }).click();
    const section = page.getByRole("region", { name: "Bank connections" });
    const openSetup = section.getByRole("button", { name: "Connect SimpleFIN", exact: true });
    await expect(section.getByLabel("Setup token")).toBeHidden();
    await openSetup.click();
    await expect(section.getByRole("link", { name: "Get a SimpleFIN setup token" })).toBeFocused();
    await section.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(section.getByLabel("Setup token")).toBeHidden();
    await expect(openSetup).toBeFocused();
    await openSetup.click();
    await section.getByLabel("Setup token").fill("cedar-demo-token");
    await section.getByRole("button", { name: "Connect SimpleFIN" }).click();
    await expect(section.getByText("Connect to bridge.simplefin.org?", { exact: true })).toBeVisible();
    await section.getByRole("button", { name: "Connect", exact: true }).click();
    await section.getByRole("combobox", { name: /Everyday Checking/ }).selectOption(accounts[0].account);
    await section.getByRole("button", { name: "Sync", exact: true }).click();
    const review = page.getByRole("dialog");
    await review.getByRole("button", { name: "Review", exact: true }).click();
    await expect(review.getByText("Harbor Street Cafe", { exact: true })).toBeVisible();
    await expect(review.getByText("-18.40 CAD", { exact: true })).toBeVisible();
    await review.getByRole("button", { name: "Import", exact: true }).click();
    await review.getByRole("button", { name: "Categorize" }).click();
    await expect(review).not.toBeVisible();
    await expect(page.getByText("Harbor Street Cafe", { exact: true })).toBeVisible();
    await expect.poll(() => writes.some(write => write.path === "/simplefin/sync" && write.body.automatic)).toBe(true);
    const sync = writes.filter(write => write.path === "/simplefin/sync" && !write.body.automatic);
    expect(sync.map(write => !!write.body.dry_run)).toEqual([true, false]);
    expect(sync[1].body.snapshot).toBe("cedar-snapshot");
    expect(sync[1].headers["if-match"]).toBe('"43"');

    await page.route("**/simplefin/sync", route => {
      const counts = { new: 0, matched: 0, duplicate: 1, skipped: 0 };
      return route.fulfill({ json: { head: "44", snapshot: "cedar-snapshot-2", counts, warnings: [], accounts: [{
        account: accounts[0].account, counts, since: "2026-10-01", source: { currency: "CAD" }, warnings: [], rows: [],
      }] } });
    });
    await visit(page, "Settings", viewport.width === 390);
    await section.getByRole("button", { name: "Sync", exact: true }).click();
    await review.getByRole("button", { name: "Review", exact: true }).click();
    const heading = review.getByRole("heading", { name: "Sync bank transactions" });
    await expect(heading).toBeVisible();
    if (viewport.width === 390) await expect(heading).toHaveCSS("text-align", "center");
    const close = review.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeEnabled();
    await review.getByLabel("Start date").fill("2026-09-15");
    await expect(review.getByRole("button", { name: "Review", exact: true })).toBeEnabled();
    await review.getByRole("button", { name: "Review", exact: true }).click();
    await close.click();
    await expect(review).not.toBeVisible();
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`bill reserves at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("a paid bill offers explicit release of the remaining cash", async ({ page }) => {
      await setup(page);
      const calls = [];
      const bill = {
        id: "r1-2026-11", month: "2026-11-01", payment: 12, funded: "3.00",
        account: "assets:bank:checking:reserve-r1-2026-11", home: accounts[0].account,
        plan: { name: "Electric bill", category: null, target: "50.00", due: null, monthly: true },
      };
      await page.route("**/reserves", async route => {
        if (route.request().method() === "GET") {
          return route.fulfill({ json: { head: "42", commodity: "USD", bills: [bill], schedules: [] } });
        }
        const body = route.request().postDataJSON();
        calls.push({ body, head: route.request().headers()["if-match"] });
        if (!body.dry_run) bill.funded = "0.00";
        return route.fulfill({ json: {
          head: "42",
          cash_on_hand: { before: amount("950.00"), after: amount("953.00") },
        } });
      });
      await page.locator('[data-destination="Funds"]:visible').click();
      if (viewport.width < 600) await page.getByRole("button", { name: /^Checking/ }).click();
      const row = page.locator(".reserve-row").filter({ hasText: "Electric bill" });
      await expect(row.getByText("$3.00 set aside")).toBeVisible();
      await expect(row.getByRole("button", { name: "Record payment" })).toHaveCount(0);
      await row.getByRole("button", { name: "Electric bill" }).click();
      await page.getByRole("menuitem", { name: "Return to pocket" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Review" }).click();
      await expect(dialog.getByRole("status")).toContainText("$950.00 → $953.00");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toHaveCount(0);
      expect(calls.map(call => [call.body.action, call.body.id, call.body.dry_run, call.head]))
        .toEqual([["free", bill.id, true, '"42"'], ["free", bill.id, false, '"42"']]);
    });

    test("empty reserves with no due date wait in History", async ({ page }) => {
      await setup(page);
      const home = accounts[0].account;
      const bill = (id, name, funded) => ({ id, month: null, payment: null, funded, home,
        account: `${home}:${id}`, plan: { name, category: null, target: null, due: null } });
      await page.route("**/cash-on-hand?*", route => route.fulfill({ json: { ...cash, funds: [
        ...cash.funds, { account: `${home}:garden`, display_name: "Garden beds", home, balance: amount("0.00") },
      ] } }));
      await page.route("**/reserves", route => route.fulfill({ json: { head: "42", commodity: "USD", today: "2026-10-01",
        bills: [bill("lake-trip", "Lake trip", "0.00"), bill("repairs", "Repairs", "35.00")], schedules: [] } }));
      await page.reload();
      await page.locator('[data-destination="Funds"]:visible').click();
      if (viewport.width < 600) await page.getByRole("button", { name: /^Checking/ }).click();
      const rows = page.locator(".reserve-row");
      await expect(rows.getByRole("heading")).toHaveText(["Repairs", "Travel"]);
      await page.getByText("History", { exact: true }).click();
      await expect(rows.getByRole("heading", { name: "Lake trip" })).toBeVisible();
      await expect(rows.getByRole("heading", { name: "Garden beds" })).toBeVisible();
    });

    test("a long reserve list is a compact row and has no payment action", async ({ page }) => {
      await setup(page);
      const names = ["Property tax", "Car repairs", "Winter trip", "Passport renewal", "Dental visit", "School fees", "Roof fund", "Holiday gifts"];
      const bills = Array.from({ length: 80 }, (_, i) => ({
        id: `household-${i + 1}`,
        month: null,
        payment: null,
        funded: i % 5 === 0 ? "40.00" : "0.00",
        account: i === 0 ? accounts[1].account : `assets:bank:checking:reserve-${i + 1}`,
        home: accounts[0].account,
        plan: {
          name: `${names[i % names.length]} ${2026 + (i % 3)}`,
          category: null,
          target: i % 2 ? "100.00" : null,
          due: `2026-${String((i % 12) + 1).padStart(2, "0")}-05`,
        },
      }));
      await page.route("**/reserves", async route => {
        if (route.request().method() === "GET") {
          return route.fulfill({ json: { head: "42", commodity: "USD", today: "2026-01-01", bills, schedules: [] } });
        }
        return route.fulfill({ json: { head: "42" } });
      });
      await page.locator('[data-destination="Funds"]:visible').click();
      if (viewport.width < 600) await page.getByRole("button", { name: /^Checking/ }).click();
      await expect(page.getByRole("button", { name: "Record payment" })).toHaveCount(0);
      await expect(page.locator(".reserve-row")).toHaveCount(80);
      const row = page.locator(".reserve-row").first();
      const box = await row.boundingBox();
      expect(box.height).toBeLessThan(120);
      await row.getByRole("button").click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem", { name: "Set aside" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Edit satchel" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Record payment" })).toHaveCount(0);
      await menu.getByRole("menuitem", { name: "Edit satchel" }).click();
      const editor = page.getByRole("dialog");
      await expect(editor).toBeVisible();
      // iOS scrolls the page behind a modal unless the root itself is locked;
      // Chromium doesn't chain touch scrolls, so check the lock directly.
      const locked = () => page.evaluate(() => [getComputedStyle(document.documentElement).overflow,
        getComputedStyle(document.querySelector("dialog[open]") || document.body).overscrollBehaviorY]);
      expect(await locked()).toEqual(["hidden", "contain"]);
      await editor.getByRole("button", { name: "Cancel" }).click();
      expect((await locked())[0]).not.toBe("hidden");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      const targeted = page.locator(".reserve-row", { hasText: "of $100.00" }).first();
      await targeted.scrollIntoViewIfNeeded();
      expect((await targeted.boundingBox()).height).toBeLessThan(120);
    });
  });
}

test.describe("reserve time zone", () => {
  test.use({ timezoneId: "America/Chicago", locale: "en-US" });

  test("reserve lifecycle preserves month, payment and release context", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-09-02T04:30:00Z"));
    const home = accounts[0].account;
    const category = accounts[2].account;
    const payment = { ...transaction, id: 83, date: "2026-08-28", payee: "Cedar Electric", memo: "July service",
      postings: [{ account: category, amount: amount("47.00") }, { account: home, amount: amount("-47.00") }] };
    await setup(page, false, [payment]);
    const august = { id: "august", home, funded: "50.00", month: "2026-08-01", payment: null,
      plan: { name: "Electric bill", category, due: "2026-08-31", target: null, monthly: true } };
    let head = "42";
    let reviewReply;
    const reviewGate = new Promise(resolve => { reviewReply = resolve; });
    const attempts = [];
    await page.route("**/reserves", async route => {
      if (route.request().method() === "GET") return route.fulfill({ json: {
        head, today: "2026-09-20", commodity: "USD", schedules: [], bills: [
          { ...august, id: "repairs", month: null, plan: { ...august.plan, name: "Repairs", due: null, monthly: false } },
          { ...august, id: "passport", month: null, funded: "0",
            plan: { ...august.plan, name: "Passport renewal", due: "2026-09-15", monthly: false } },
          august, { ...august, id: "july", month: "2026-07-01", funded: "0", payment: 83 },
        ],
      } });
      const given = route.request().headers()["if-match"];
      attempts.push(given);
      if (attempts.length === 1) await reviewGate;
      if (given !== `"${head}"`) return route.fulfill({ status: 409, json: { code: "head_conflict" } });
      return route.fulfill({ json: { head, details: { released: amount("20.00") },
        cash_on_hand: { before: amount("950.00"), after: amount("970.00") } } });
    });
    await page.locator('[data-destination="Funds"]:visible').click();
    const rows = page.locator(".reserve-row");
    await expect(rows.getByRole("heading")).toHaveText(["Electric bill", "Repairs", "Travel"]);
    const first = rows.first();
    await expect(page.locator(".bill-reserves")).not.toContainText("Overdue");
    await expect(first).toContainText("August 2026");
    await expect(first).toContainText("Due Aug 31, 2026");
    await expect(page.getByRole("button", { name: "Record payment" })).toHaveCount(0);
    await expect(first.getByRole("button")).toHaveCount(1);
    const box = await first.boundingBox();
    expect(box.height).toBeLessThan(120);
    await first.getByRole("button", { name: "Electric bill" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Record payment" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Set aside" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Edit satchel" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Return to pocket" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Date").fill("2026-08-20");
    await expect(dialog).not.toContainText("Return 50.00 USD");
    await dialog.getByRole("button", { name: "Review" }).click();
    await expect(dialog.getByLabel("Date")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    reviewReply();
    await expect(dialog).toContainText("Return $20.00 to your pocket.");
    head = "43";
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByRole("button", { name: "Review" }).click();
    await expect(dialog.getByRole("button", { name: "Save" })).toBeVisible();
    expect(attempts).toEqual(['"42"', '"42"', '"43"']);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const search = page.getByRole("searchbox", { name: "Search", exact: true });
    await search.fill("passport");
    await expect(page.locator(".reserve-row")).toHaveCount(1);
    await expect(page.locator(".reserve-row")).toContainText("Passport renewal");
    await search.fill("");
    await page.getByText("History", { exact: true }).click();
    const past = page.locator("details .reserve-row");
    await expect(past).toHaveCount(2);
    await expect(past.first()).toContainText("Passport renewal");
    await past.getByRole("button", { name: "Electric bill" }).click();
    await page.getByRole("menuitem", { name: "Open transaction", exact: true }).click();
    await expect(page.getByRole("dialog").getByLabel("Payee", { exact: true })).toHaveValue("Cedar Electric | July service");
  });
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`account workspaces at ${viewport.width}px`, () => {
    test.use({ viewport });
    const phone = viewport.width < 600;
    for (const destination of ["Funds", "Recurring"]) {
      test(`${destination} opens and filters an account detail`, async ({ page }) => {
        const savings = { account: "assets:bank:savings", display_name: "Rainy Day Savings", kind: "money" };
        await setup(page, false, transaction, [...accounts, savings]);
        const names = ["Electric bill", "Property tax"];
        const homes = [accounts[0].account, savings.account];
        if (destination === "Funds") {
          await page.route("**/reserves", route => route.fulfill({ json: {
            head: "42", commodity: "USD", bills: names.map((name, i) => ({
              id: `municipal-${i}`, home: homes[i], funded: "20.00", plan: { name },
            })),
          } }));
        } else {
          await page.route("**/recurring", route => route.fulfill({ json: {
            head: "42", schedules: names.map((name, i) => ({
              id: `municipal-${i}`, active: true, status: "active", next_creation: "2093-06-06",
              definition: { name, home: homes[i], rule: { type: "daily", interval: 14 } },
            })),
          } }));
        }
        await visit(page, destination, phone);
        if (phone) {
          await expect(page.getByRole("heading", { name: names[0] })).toHaveCount(0);
          await page.locator("main").getByRole("searchbox").fill("Rainy");
          await expect(page.getByRole("button", { name: /^Checking/ })).toHaveCount(0);
        } else {
          await expect(page.getByRole("heading", { name: names[0] })).toBeVisible();
        }
        await page.getByRole("button", { name: /^Rainy Day Savings/ }).click();
        await expect(page.getByRole("heading", { name: names[1] })).toBeVisible();
        await expect(page.getByRole("heading", { name: names[0] })).toHaveCount(0);
        await page.locator("main").getByRole("searchbox").fill("Electric");
        await expect(page.getByRole("heading", { name: names[1] })).toHaveCount(0);
        await page.locator("main").getByRole("searchbox").clear();
        await page.getByRole("button", { name: destination === "Funds" ? /^(New|Make a new satchel)$/ : "New schedule" }).click();
        const editor = page.getByRole("dialog");
        await expect(editor.getByRole("combobox", { name: "Account", exact: true })).toHaveValue(savings.account);
        await editor.getByRole("button", { name: "Cancel", exact: true }).click();
        if (phone) {
          await page.getByRole("button", { name: "Back", exact: true }).click();
          await expect(page.getByRole("button", { name: /^Rainy Day Savings/ })).toBeVisible();
        }
      });
    }
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`recurring schedules at ${viewport.width}px`, () => {
    test.use({ viewport });
    test("reviews a weekly rule and pauses using the schedule ID", async ({ page }) => {
      await setup(page);
      const calls = [];
      const schedules = [];
      await page.route("**/recurring", async route => {
        if (route.request().method() === "GET") return route.fulfill({ json: { head: "42", schedules } });
        const body = route.request().postDataJSON();
        calls.push(body);
        const item = { id: "s1", definition: body.definition || schedules[0].definition,
          active: body.active, status: body.active ? "active" : "paused",
          next_creation: body.active ? "2093-06-06" : null };
        if (!body.dry_run) schedules.splice(0, schedules.length, item);
        return route.fulfill({ json: { head: "42", details: { schedule: item, due_dates: ["2093-06-05", "2093-06-19"] } } });
      });
      if (viewport.width < 600) await page.getByRole("navigation").getByRole("link", { name: "More", exact: true }).click();
      await page.locator('[data-destination="Recurring"]:visible').click();
      if (viewport.width < 600) await page.getByRole("button", { name: /^Checking/ }).click();
      await page.getByRole("button", { name: "New schedule" }).click();
      const editor = page.getByRole("dialog");
      await editor.getByLabel("Name", { exact: true }).fill("Electric bills");
      await editor.getByLabel("Satchel name").fill("Electric bill");
      await editor.getByLabel("First due date").fill("2093-06-05");
      await editor.getByLabel("Repeat rule").selectOption("weekly");
      await editor.getByLabel("Interval").fill("2");
      await editor.getByLabel("Friday").check();
      await editor.getByRole("button", { name: "Review" }).click();
      await expect(editor.getByRole("status")).toContainText("2093-06-05, 2093-06-19");
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Next creation 2093-06-06")).toBeVisible();
      await page.getByRole("switch", { name: "Active" }).click();
      await editor.getByRole("button", { name: "Review" }).click();
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Creation paused")).toBeVisible();
      expect(calls[0].definition.rule).toEqual({ type: "weekly", interval: 2, weekdays: [4] });
      expect(calls.slice(-2)).toEqual([
        { action: "set_active", id: "s1", active: false, dry_run: true },
        { action: "set_active", id: "s1", active: false, dry_run: false },
      ]);
    });
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`workspace keyboard at ${viewport.width}px`, () => {
    test.use({ viewport });
    test("the connection dialog contains focus and Escape returns it", async ({ page }) => {
      await page.route("**/version", route => route.fulfill({ status: 404 }));
      await page.goto("/app/?welcome");
      const connect = page.getByRole("button", { name: "Connect to a Server…", exact: true });
      await connect.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByLabel("Server address")).toBeFocused();
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press("Tab");
        // Chromium also lets Tab reach its browser chrome from a modal.
        expect(await dialog.evaluate(el => el.contains(document.activeElement) || document.activeElement === document.body)).toBeTruthy();
      }
      await dialog.getByLabel("Server address").focus();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(connect).toBeFocused();
    });
  });
}

test("phone search is scoped to Accounts and reopens from another destination", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  const search = page.getByRole("button", { name: "Search", exact: true });
  expect(await search.getAttribute("title")).toBe("Search");
  await search.click();
  const input = page.locator(".phone-search input");
  await expect(input).toBeFocused();
  await input.fill("Maple");
  await page.locator('nav.phone-tabs [data-destination="Overview"]').click();
  await expect(input).toBeHidden();
  await search.click();
  await expect(input).toBeFocused();
});

test("the book popup leaves Quit to the application menu and shortcut", async ({ page }) => {
  await setup(page);
  await page.locator("button.brand").click();
  await expect(page.getByRole("menuitem", { name: /Quit/ })).toHaveCount(0);
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`account setup links an account and opens statement review at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await setup(page, false, transaction, accounts, undefined, true, true);
    const firstRun = page.getByRole("dialog", { name: "Set up accounts" });
    await firstRun.getByRole("button", { name: "Close", exact: true }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Add", exact: true })).toBeEnabled();
    await expect(firstRun).toBeHidden();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: "Set up accounts", exact: true }).click();
    const wizard = page.getByRole("dialog", { name: "Set up accounts" });
    await wizard.getByRole("button", { name: "Bank connections", exact: true }).click();
    await wizard.getByRole("button", { name: "Connect SimpleFIN", exact: true }).click();
    await wizard.getByLabel("Setup token").fill("cedar-setup-token");
    await wizard.getByRole("button", { name: "Connect SimpleFIN", exact: true }).click();
    await wizard.getByRole("button", { name: "Connect", exact: true }).click();
    await wizard.getByLabel(/Everyday Checking/).selectOption(accounts[0].account);
    await expect.poll(() => writes.some(write => write.path.endsWith("/simplefin-link"))).toBe(true);
    await wizard.getByRole("button", { name: "Back", exact: true }).click();
    await wizard.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(wizard.getByRole("button", { name: "Sync bank transactions", exact: true })).toBeEnabled();
    await wizard.getByRole("combobox", { name: "Account", exact: true }).selectOption(accounts[0].account);
    await wizard.getByRole("button", { name: "Import statement…", exact: true }).click();
    const importer = page.getByRole("dialog", { name: "Import statement…" });
    await importer.locator('input[type="file"]').setInputFiles({
      name: "October.qfx", mimeType: "application/x-ofx", buffer: Buffer.from("<OFX>Harbor Street Cafe</OFX>"),
    });
    await expect(page.getByRole("dialog").getByText("Harbor Street Cafe", { exact: true })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(wizard.getByRole("button", { name: "Import statement…", exact: true })).toBeEnabled();
    await wizard.getByRole("button", { name: "Close", exact: true }).click();
    await expect(wizard).toBeHidden();
    expect(writes.filter(write => write.path.endsWith("/import")).map(write => write.body.dry_run)).toEqual([true]);
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`exploratory repairs at ${viewport.width}px`, () => {
    test.use({ viewport });
    const phone = viewport.width === 390;
    const aiSettings = { available: true, source: "server", user: {}, server: { available: true } };

    test("net worth keeps holdings without a price visible", async ({ page }) => {
      await setup(page);
      await page.route("**/reports/balance-sheet?*", route => route.fulfill({ json: {
        commodity: "USD", net_worth: "525.00", assets: [], liabilities: [],
        holdings: [{ commodity: "XMR", quantity: "0.2904697", value: null, price: null }],
      } }));
      await visit(page, "Reports", phone);
      await page.locator(".filters select").first().selectOption("balance-sheet");
      await expect(page.getByText("0.2904697 XMR")).toBeVisible();
      await expect(page.getByText("No price", { exact: true })).toBeVisible();
      await expect(page.getByText("USD 525.00", { exact: true })).toBeVisible();
    });

    test("keeps the date field available after clearing the report period", async ({ page }) => {
      await setup(page);
      await page.route("**/reports/cash-flow?*", route => route.fulfill({ json: { commodity: "USD", statement: [{ key: "opening_cash", amount: "100.00" }] } }));
      await visit(page, "Reports", phone);
      const date = page.getByLabel("Date", { exact: true });
      await expect(page.getByText("USD 100.00")).toBeVisible();
      await date.fill("");
      await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
      await expect(date).toBeFocused();
      await date.fill("2026-10");
      await expect(page.getByText("USD 100.00")).toBeVisible();
    });

    test("retries a failed report from its error message", async ({ page }) => {
      await setup(page);
      let failed = true;
      await page.route("**/reports/cash-flow?*", route => failed
        ? route.fulfill({ status: 503, json: { message: "Reports are temporarily unavailable." } })
        : route.fulfill({ json: { commodity: "USD", statement: [{ key: "opening_cash", amount: "100.00" }] } }));
      await visit(page, "Reports", phone);
      await expect(page.getByRole("alert")).toContainText("Reports are temporarily unavailable.");
      failed = false;
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await expect(page.getByText("USD 100.00")).toBeVisible();
    });

    test("aligns cash flow statement amounts", async ({ page }) => {
      await setup(page);
      await page.route("**/reports/cash-flow?*", route => route.fulfill({ json: {
        commodity: "USD", statement: [
          { key: "opening_cash", amount: "100.00" },
          { key: "commodity_exchange", amount: "-91.50" },
          { key: "closing_cash", amount: "8.50" },
        ],
      } }));
      await visit(page, "Reports", phone);
      await expect(page.getByText("Exchanged to other commodities", { exact: true })).toBeVisible();
      const closing = page.getByText("Closing", { exact: true });
      await expect(closing).toBeVisible();
      await expect(page.getByText("USD 8.50", { exact: true })).toHaveCSS("text-align", "end");
    });

    test("shows the revision details with the selected Activity row", async ({ page }) => {
      await setup(page);
      await page.route("**/history", route => route.fulfill({ json: [
        { hash: "42", revision: 42, summary: "Recorded Maple Market", actor: "app", date: "2026-10-23" },
        ...Array.from({ length: 18 }, (_, i) => ({ hash: String(41 - i), revision: 41 - i, summary: "Recorded Cedar Bakery", actor: "app", date: "2026-10-22" })),
      ] }));
      await page.route("**/history/42", route => route.fulfill({ contentType: "text/plain", body: "+ Maple Market" }));
      await page.keyboard.press("r");
      await visit(page, "Activity", phone);
      const revision = page.getByRole("button", { name: "Recorded Maple Market" });
      await revision.click();
      await expect(revision).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByText("+ Maple Market", { exact: true })).toBeInViewport();
      await revision.click();
      await expect(page.getByText("+ Maple Market", { exact: true })).toHaveCount(0);
    });

    test("omits dead transaction actions from older revisions", async ({ page }) => {
      await setup(page);
      await page.route("**/history", route => route.fulfill({ json: [
        { hash: "42", revision: 42, summary: "Recorded Maple Market [#12]", actor: "app", date: "2026-10-23" },
        { hash: "41", revision: 41, summary: "Removed Cedar Bakery [#9]", actor: "app", date: "2026-10-22" },
      ] }));
      await page.keyboard.press("r");
      await visit(page, "Activity", phone);
      await expect(page.getByRole("button", { name: /Removed Cedar Bakery/ })).toBeVisible();
      const open = page.getByRole("button", { name: "Open transaction", exact: true });
      await expect(open).toHaveCount(1);
      await open.click();
      await expect(page.getByRole("dialog").getByLabel("Payee", { exact: true })).toHaveValue(/^Maple Market/);
    });

    test("keeps the Assistant composer unavailable until settings load", async ({ page }) => {
      await setup(page);
      let release;
      const held = new Promise(resolve => { release = resolve; });
      await page.route("**/ai/settings", async route => { await held; return route.fulfill({ json: aiSettings }); });
      await visit(page, "Assistant", phone);
      const question = page.getByLabel("Ask about your books");
      try {
        await expect(question).toHaveCount(0);
        await expect(page.getByRole("status").filter({ hasText: "Loading…" })).toBeVisible();
      } finally { release(); }
      await expect(question).toBeEditable();
    });

    test("lets users retry the Assistant settings check", async ({ page }) => {
      await setup(page);
      let failed = true;
      await page.route("**/ai/settings", route => failed
        ? route.fulfill({ status: 503, json: { message: "Assistant settings are temporarily unavailable." } })
        : route.fulfill({ json: aiSettings }));
      await visit(page, "Assistant", phone);
      await expect(page.getByRole("alert")).toContainText("Assistant settings are temporarily unavailable.");
      failed = false;
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await expect(page.getByLabel("Ask about your books")).toBeEditable();
    });

    test("keeps Enter available to confirm composed text in Assistant", async ({ page }) => {
      await setup(page);
      await page.route("**/ai/settings", route => route.fulfill({ json: aiSettings }));
      await page.route("**/ai/chat", route => route.fulfill({ json: { message: { role: "assistant", content: "Here is your balance." } } }));
      await visit(page, "Assistant", phone);
      const question = page.getByLabel("Ask about your books");
      await question.fill("今月の残高");
      await question.dispatchEvent("keydown", { key: "Enter", isComposing: true, cancelable: true });
      await expect(question).toHaveValue("今月の残高");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Here is your balance.")).toBeVisible();
    });

    test("keeps the submitted Assistant draft recoverable while a reply is pending", async ({ page }) => {
      await setup(page);
      await page.route("**/ai/settings", route => route.fulfill({ json: aiSettings }));
      let release;
      const held = new Promise(resolve => { release = resolve; });
      await page.route("**/ai/chat", async route => { await held; return route.fulfill({ status: 503, json: { message: "The reply could not be loaded." } }); });
      await visit(page, "Assistant", phone);
      const question = page.getByLabel("Ask about your books");
      await question.fill("How much did I spend at Maple Market?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      try { await expect(question).not.toBeEditable(); } finally { release(); }
      await expect(page.getByRole("alert")).toContainText("The reply could not be loaded.");
      await expect(question).toHaveValue("How much did I spend at Maple Market?");
      await expect(question).toBeEditable();
    });

    test("keeps a connection result tied to the address that was tested", async ({ page }) => {
      await page.route("**/version", route => new URL(route.request().url()).hostname === "ledger.cedar.example"
        ? route.fulfill({ json: version, headers: { "access-control-allow-origin": "*" } })
        : route.fulfill({ status: 404 }));
      await page.goto("/app/?welcome=1");
      await page.getByRole("button", { name: "Connect to a Server…", exact: true }).click();
      const address = page.getByLabel("Server address");
      await address.fill("https://ledger.cedar.example");
      await page.getByRole("button", { name: "Test connection", exact: true }).click();
      const connected = page.getByRole("status").filter({ hasText: "Connected" });
      await expect(connected).toBeVisible();
      await address.fill("https://ledger.maple.example");
      await expect(connected).toHaveCount(0);
    });

    if (phone) {
      test("returns from Assistant to More with a visible Back action", async ({ page }) => {
        await setup(page);
        await page.route("**/ai/settings", route => route.fulfill({ json: aiSettings }));
        await visit(page, "Assistant", phone);
        const bar = page.locator(".phone-appbar");
        await expect(bar).toContainText("Assistant");
        await bar.getByRole("button", { name: "Back", exact: true }).click();
        await expect(page.locator(".phone-more").getByRole("link", { name: "Assistant", exact: true })).toBeVisible();
      });

      test("gives the Assistant attachment remove action a phone-sized target", async ({ page }) => {
        await setup(page);
        await page.route("**/ai/settings", route => route.fulfill({ json: aiSettings }));
        await visit(page, "Assistant", phone);
        await page.locator('input[name="attachment"]').setInputFiles({
          name: "cedar-checking.csv", mimeType: "text/csv", buffer: Buffer.from("2026-10-25,Maple Market,-12.50"),
        });
        const remove = page.getByRole("button", { name: "Remove cedar-checking.csv" });
        const bounds = await remove.boundingBox();
        expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(44);
        await remove.click();
        await expect(remove).toHaveCount(0);
      });

      test("shows mobile book locations without an empty second field", async ({ page }) => {
        // A no-auth server has a host and no identity.
        await setup(page);
        await page.locator('nav.phone-tabs [data-destination="More"]').click();
      const host = new URL(page.url()).host;
      await expect(page.locator(".phone-more .location small")).toHaveText(host);
        await page.getByRole("button", { name: "Switch Books…", exact: true }).click();
      await expect(page.getByRole("dialog").locator(".location small")).toHaveText(host);
      });
    } else {
      test("marks Settings as the current desktop destination", async ({ page }) => {
        await setup(page);
        await visit(page, "Settings", phone);
        await expect(page.locator(".settings-action")).toHaveAttribute("aria-current", "page");
      });

      test("supports keyboard entry and escape in the desktop book menu", async ({ page }) => {
        await setup(page);
        const trigger = page.locator("aside button.brand");
        await trigger.focus();
        await trigger.press("Enter");
        const first = page.getByRole("menuitem", { name: /New Window/ });
        await expect(first).toBeFocused();
        await page.keyboard.press("ArrowDown");
        await expect(page.getByRole("menuitem", { name: "New Books…", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await expect(page.getByRole("menu")).toHaveCount(0);
        await trigger.click();
        await page.getByRole("heading", { name: "Overview", exact: true, level: 1 }).click();
        await expect(page.getByRole("menu")).toHaveCount(0);
      });
    }
  });
}
