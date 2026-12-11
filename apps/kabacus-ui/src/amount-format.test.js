// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { formatReserveAmount, moneySide, registerLines } from "./amount-format";

test("a dollar sign stands in front of a reserve amount", () => {
  expect(formatReserveAmount("3.00", "USD")).toBe("$3.00");
  expect(formatReserveAmount("3.00", "$")).toBe("$3.00");
  expect(formatReserveAmount("-12.50", "USD")).toBe("-$12.50");
  expect(formatReserveAmount("1.50", "EUR")).toBe("€1.50");
  expect(formatReserveAmount("100", "JPY")).toBe("JPY 100");
  expect(formatReserveAmount("3.00", "")).toBe("3.00");
});

const usd = (exact, formatted) => ({ commodity: "$", exact, formatted });

test("a category's register reads from the money's side", () => {
  const paycheck = { amount: usd("-2513.55", "-$2,513.55"), balance: usd("-2700.88", "-$2,700.88") };
  const power = { amount: usd("99.11", "$99.11"), balance: usd("0", "$0.00") };
  expect(registerLines([paycheck, power], "expense")).toEqual([
    { amount: usd("2513.55", "$2,513.55"), balance: usd("2700.88", "$2,700.88") },
    { amount: usd("-99.11", "-$99.11"), balance: usd("0", "$0.00") },
  ]);
  expect(registerLines([paycheck], "income")[0].amount.exact).toBe("2513.55");
  expect(registerLines([paycheck], "money")).toEqual([paycheck]);
});

const accounts = [
  { account: "assets:bank:checking", kind: "money" },
  { account: "assets:bank:savings", kind: "money" },
  { account: "expenses:uncategorized", kind: "expense" },
  { account: "income:salary", kind: "income" },
];
const posting = (account, exact) => ({ account, amount: usd(exact, exact) });

test("a transaction shows what came into or left the real accounts", () => {
  const paycheck = { postings: [posting("income:salary", "-2513.55"), posting("assets:bank:checking", "2513.55")] };
  expect(moneySide(paycheck, accounts).exact).toBe("2513.55");
  const power = { postings: [posting("expenses:uncategorized", "99.11"), posting("assets:bank:checking", "-99.11")] };
  expect(moneySide(power, accounts).exact).toBe("-99.11");
  const transfer = { postings: [posting("assets:bank:checking", "-40.00"), posting("assets:bank:savings", "40.00")] };
  expect(moneySide(transfer, accounts).exact).toBe("40.00");
  const recategorized = { postings: [posting("income:salary", "-5.00"), posting("expenses:uncategorized", "5.00")] };
  expect(moneySide(recategorized, accounts).exact).toBe("5.00");
});
