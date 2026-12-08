// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "vitest";
import { reserveSections } from "./reserve-list";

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
