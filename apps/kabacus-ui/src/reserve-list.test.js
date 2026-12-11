// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "vitest";
import { reserveChoices, reserveSections } from "./reserve-list";

const home = "assets:bank:checking";
const reserve = (id, name, funded, due, extra = {}) => ({
  id, home, funded, month: null, payment: null,
  plan: { name, category: null, due, target: null, monthly: false }, ...extra,
});
const bills = [
  reserve("mattress", "Mattress", "0.00", "2026-10-20"),
  reserve("passport", "Passport renewal", "0.00", "2026-10-17"),
  reserve("insurance", "Car insurance", "112.40", "2026-11-28"),
  reserve("gifts", "Holiday gifts", "60.00", "2026-12-20"),
  reserve("rent", "January rent", "0.00", "2027-01-01"),
  reserve("repairs", "Repairs", "35.00", null),
  reserve("electric", "Cedar Electric", "0.00", "2026-09-30", { payment: 83 }),
];
const names = list => list.map(bill => bill.plan.name);

test("an empty reserve past its due date leaves the list for history", () => {
  const { active, past } = reserveSections(bills, "2026-12-01");
  expect(names(active)).toEqual(["Car insurance", "Holiday gifts", "January rent", "Repairs"]);
  expect(names(past)).toEqual(["Mattress", "Passport renewal", "Cedar Electric"]);
});

test("a reserve still holding money stays listed after its due date", () => {
  const { active } = reserveSections(bills, "2026-12-01");
  expect(active[0].id).toBe("insurance");
});

test("an empty reserve due today is still listed", () => {
  const { active } = reserveSections(bills, "2026-10-20");
  expect(names(active)).toContain("Mattress");
});

test("an empty reserve with no due date waits in history", () => {
  const { active, past } = reserveSections([...bills, reserve("vacation", "Lake trip", "0.00", null)], "2026-12-01");
  expect(names(active)).not.toContain("Lake trip");
  expect(names(past)).toContain("Lake trip");
  expect(names(active)).toContain("Repairs");
});

test("search matches the name, account or category, ignoring case", () => {
  const describe = bill => [bill.home === home ? "Checking" : "", bill.plan.category ? "Groceries" : ""];
  const groceries = [...bills, reserve("market", "Thanksgiving", "20.00", "2026-11-26",
    { plan: { name: "Thanksgiving", category: "expenses:food", due: "2026-11-26" } })];
  expect(names(reserveSections(groceries, "2026-12-01", "PASSPORT", describe).past)).toEqual(["Passport renewal"]);
  expect(names(reserveSections(groceries, "2026-12-01", "grocer", describe).active)).toEqual(["Thanksgiving"]);
  expect(reserveSections(groceries, "2026-12-01", "checking", describe).active).toHaveLength(5);
  expect(reserveSections(groceries, "2026-12-01", "dentist", describe)).toEqual({ active: [], past: [] });
});

const fund = (name, amount, due = "") => ({ account: `${home}:${name.toLowerCase()}`, name, amount, due });
const funds = [
  fund("Groceries", "240.00", "2026-12-20"),
  fund("Car insurance", "112.40", "2026-12-12"),
  fund("Holiday gifts", "60.00", "2026-12-11"),
  fund("Repairs", "500.00"),
  fund("January rent", "0.00", "2027-01-01"),
  fund("Passport renewal", "0.00", "2026-10-17"),
  fund("Bathroom renovation", "0"),
];
const choiceNames = list => list.map(item => item.name);

test("reserves that cover the amount come first, nearest due date first", () => {
  const { ready, empty } = reserveChoices(funds, { date: "2026-12-10", amount: "100.00", today: "2026-12-10" });
  expect(choiceNames(ready)).toEqual(["Car insurance", "Groceries", "Repairs", "Holiday gifts", "January rent"]);
  expect(choiceNames(empty)).toEqual(["Bathroom renovation", "Passport renewal"]);
});

test("the due date is measured from the transaction's date", () => {
  const { ready } = reserveChoices(funds, { date: "2026-12-21", amount: "50", today: "2026-12-10" });
  expect(choiceNames(ready).slice(0, 3)).toEqual(["Groceries", "Car insurance", "Holiday gifts"]);
});

test("amounts compare exactly, without a rounding error", () => {
  const exact = [fund("Utilities", "0.30", "2026-12-30"), fund("Coffee", "0.29", "2026-12-11")];
  const { ready } = reserveChoices(exact, { date: "2026-12-10", amount: "0.3", today: "2026-12-10" });
  expect(choiceNames(ready)).toEqual(["Utilities", "Coffee"]);
});

test("with no amount yet, every reserve with money covers it", () => {
  const { ready } = reserveChoices(funds, { date: "", amount: "", today: "2026-12-10" });
  expect(choiceNames(ready)).toEqual(["Holiday gifts", "Car insurance", "Groceries", "January rent", "Repairs"]);
});
