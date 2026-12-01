// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "@playwright/test";

const usd = (exact) => ({
  commodity: "USD",
  exact,
  formatted: `${exact.startsWith("-") ? "-" : ""}$${exact.replace("-", "")}`,
});
const purposes = ["Property tax", "Car repairs", "Holiday", "School fees", "Medical", "Gifts", "Insurance", "Home repairs", "Groceries buffer", "Utilities", "Pet care", "Clothing", "Transit pass", "Emergency", "Furniture", "Garden", "Software", "Charity", "Dental", "Eye care"];
const payees = ["Maple Market", "Harbor Street Cafe", "Northline Transit", "Cedar Electric", "River and Pine", "Oak Street Pharmacy", "Weekly salary", "Linden Hardware", "Brightpath School", "Hearth Insurance"];
const reserves = Array.from({ length: 400 }, (_, i) => {
  const name = `${purposes[i % purposes.length]} ${2018 + (i % 9)}`;
  return {
    account: `assets:bank:checking:reserve-${i}`,
    display_name: name,
    kind: "pre-allocation",
    synthetic: true,
    home: "assets:bank:checking",
    balance: usd(((i % 17) * 25 + 40).toFixed(2)),
  };
});
const accounts = [
  { account: "assets:bank:checking", display_name: "Checking", kind: "money", synthetic: false },
  { account: "assets:bank:savings", display_name: "Savings", kind: "money", synthetic: false },
  { account: "expenses:groceries", display_name: "Groceries", kind: "expense" },
  { account: "expenses:utilities", display_name: "Utilities", kind: "expense" },
  { account: "income:salary", display_name: "Salary", kind: "income" },
  { account: "liabilities:card:everyday", display_name: "Everyday card", kind: "revolving-debt" },
  { account: "assets:bank:checking:cottage", display_name: "North County property tax and insurance reserve for the cottage", kind: "pre-allocation", synthetic: true, home: "assets:bank:checking" },
  ...reserves.map(({ account, display_name, kind, synthetic, home }) => ({ account, display_name, kind, synthetic, home })),
];
const transactions = Array.from({ length: 3000 }, (_, i) => {
  const date = `2025-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`;
  const payee = i % 40 === 0 ? "Weekly salary" : payees[i % payees.length];
  const income = payee === "Weekly salary";
  const exact = ((1200 + (i * 37) % 8800) / 100).toFixed(2);
  const bank = i % 11 === 0 ? "assets:bank:savings" : "assets:bank:checking";
  const expense = i % 5 === 0 ? "expenses:utilities" : "expenses:groceries";
  return {
    id: 1000 + i,
    date,
    payee,
    memo: income ? "Pay deposit" : `Receipt ${1000 + i}`,
    status: i % 3 === 0 ? "*" : "",
    postings: income
      ? [{ account: bank, amount: usd(exact) }, { account: "income:salary", amount: usd(`-${exact}`) }]
      : [{ account: expense, amount: usd(exact) }, { account: bank, amount: usd(`-${exact}`) }],
  };
});
const version = { server_version: "0.2.12", commit: "7a9fce322640ecba4268aa2edf2c8013e8f33329", source_url: "https://github.com/BrannenGH/kabacus", head: "42", books: "42", auth: { mode: "none" } };
const cash = {
  cash_on_hand: usd("4520.75"),
  money_on_hand: usd("18200.75"),
  future_allocations: usd("13680.00"),
  receivables: usd("0.00"),
  homes: [
    { account: "assets:bank:checking", display_name: "Checking", inclusive: usd("12000.00"), free: usd("3900.75"), funds: usd("8000.00"), reserves: usd("500.00") },
    { account: "assets:bank:savings", display_name: "Savings", inclusive: usd("6200.75"), free: usd("620.00"), funds: usd("5680.00"), reserves: usd("0.00") },
  ],
  funds: reserves.map((reserve) => ({ account: reserve.account, display_name: reserve.display_name, home: reserve.home, balance: reserve.balance })),
  cards: [{ card: "liabilities:card:everyday", display_name: "Everyday card", owed: usd("500.00"), reserve_balance: usd("500.00"), difference: usd("0.00"), unreserved_count: 0 }],
  unreserved_count: 0,
  warnings: [],
};

async function install(page) {
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/app/") || path.startsWith("/node_modules/") || path.startsWith("/@") || path.startsWith("/src/")) return route.continue();
    const fixtures = {
      "/commands": { commands: [], add: [{ id: "transaction.spent", label: "Spent", key: "1" }] },
      "/version": version,
      "/commodity": { symbol: "USD", places: 2 },
      "/cash-on-hand": cash,
      "/reports/cash-on-hand-history": { commodity: "USD", points: [] },
      "/accounts": accounts,
      "/transactions": transactions,
      "/counterparties": [],
      "/payees": [],
      "/history": [{ hash: "42", revision: 42, summary: "Recorded Maple Market", user: "Morgan Reed", date: "2026-10-23T12:00:00Z", kind: "add" }],
      "/reserves": { head: "42", commodity: "USD", schedules: [], today: "2026-12-01", bills: [{
        id: "property-tax", month: "2026-12", home: "assets:bank:checking", account: reserves[0].account, funded: "40.00", payment: null,
        plan: { name: "Property tax 2026", due: "2026-12-15", target: "2400.00", category: "expenses:utilities" },
      }] },
    };
    if (fixtures[path]) return route.fulfill({ json: fixtures[path] });
    if (path.startsWith("/register/")) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { message: path } });
  });
}

test("hundreds of reserves and thousands of transactions stay usable", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await install(page);
  await page.goto("/app/?connect=1");
  await expect(page.locator(".overview-layout")).toBeVisible({ timeout: 20_000 });
  const reservePreview = page.locator(".overview-reserves");
  await expect(reservePreview.locator(".overview-row")).toHaveCount(5);

  const icon = await page.locator("nav .line-icon").first().evaluate((el) => Math.round(el.getBoundingClientRect().width));
  expect(icon).toBe(16);
  const pad = await page.locator(".cash-summary").evaluate((el) => parseFloat(getComputedStyle(el).paddingTop));
  expect(pad % 4).toBe(0);

  await page.locator('[data-destination="Register"]:visible').click();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  expect(await page.locator("tbody tr").count()).toBeLessThan(80);
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    return page.getByText("Pay deposit").count();
  }).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  const fits = await page.locator('input[name="search"]').evaluate((el) => {
    const style = getComputedStyle(el);
    const canvas = document.createElement("canvas").getContext("2d");
    canvas.font = style.font;
    const text = canvas.measureText(el.placeholder).width;
    const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    return el.clientWidth - pad >= text && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
  });
  expect(fits).toBe(true);
  const name = page.locator(".account-list button", { hasText: "cottage" }).locator("span").first();
  await expect(name).toBeVisible();
  const clipped = await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).textOverflow === "ellipsis");
  expect(clipped).toBe(true);

  await page.locator('[data-destination="Overview"]:visible').click();
  await reservePreview.getByRole("button", { name: "Reserves", exact: true }).click();
  await expect(page.locator(".reserve-row")).toHaveCount(reserves.length);
  await expect(page.getByRole("button", { name: "Record payment", exact: true })).toHaveCount(0);
  await page.locator(".reserve-row").first().getByRole("button").click();
  await expect(page.getByRole("menuitem", { name: "Set aside" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Edit reserve" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator('[data-destination="Overview"]:visible').click();
  await expect(page.locator(".overview-layout")).toBeVisible();
  const gutter = await page.locator(".workspace > main").evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  expect(gutter).toBe(24);
  const endGutter = await page.locator(".workspace > main").evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
  expect(endGutter).toBe(24);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const covered = await page.evaluate(() => {
    const fab = document.querySelector(".phone-fab").getBoundingClientRect();
    return [...document.querySelectorAll(".overview-layout .amount")].some((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.right > fab.left && box.left < fab.right && box.bottom > fab.top && box.top < fab.bottom;
    });
  });
  expect(covered).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 0));
  const phoneIcon = await page.locator(".cash-summary .line-icon").first().evaluate((el) => Math.round(el.getBoundingClientRect().width));
  expect(phoneIcon).toBe(24);
  const search = page.getByRole("button", { name: "Search", exact: true });
  await search.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => search.evaluate((el) => getComputedStyle(el, "::after").content)).toContain("Search");

  await expect(reservePreview.locator(".overview-row")).toHaveCount(5);
  await search.click();
  const input = page.getByRole("searchbox", { name: "Search" });
  await expect(input).toBeFocused();
  await expect(page.locator(".register-row").first()).toBeVisible();
  expect(await page.locator(".register-row").count()).toBeLessThan(80);
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    return page.getByText("Pay deposit").count();
  }, { timeout: 20_000 }).toBeGreaterThan(0);
  await input.fill("Receipt 3999");
  await expect(page.locator(".register-row")).toHaveCount(1);
  await expect(page.locator(".register-row")).toContainText("Receipt 3999");
});

test("connect can be cancelled from the keyboard and a live server is not an error", async ({ page }) => {
  await page.goto("/app/?welcome=1");
  await page.getByRole("button", { name: "Connect to a Server…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Connect to a Server…" }).click();
  await page.route("https://books.cedar.example/version", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ auth: { mode: "none" } }),
  }));
  await page.getByLabel("Server address").fill("https://books.cedar.example");
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Connected");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
