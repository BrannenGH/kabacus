// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

const dateOf = bill => bill.plan.due || bill.month || "";

function isPast(bill, today) {
  return Number(bill.funded) === 0 && Boolean(bill.payment || !bill.plan.due || bill.plan.due < today);
}

// Reserves still in use by due date (undated last); empty ones that are paid,
// past their due date or undated, newest first.
export function reserveSections(bills, today, query = "", describe = () => []) {
  const needle = query.trim().toLocaleLowerCase();
  const matches = bill => !needle || [bill.plan.name, ...describe(bill)]
    .some(text => text && text.toLocaleLowerCase().includes(needle));
  const shown = bills.filter(matches);
  const active = shown.filter(bill => !isPast(bill, today)).sort((a, b) =>
    Number(!dateOf(a)) - Number(!dateOf(b)) || dateOf(a).localeCompare(dateOf(b))
    || a.plan.name.localeCompare(b.plan.name));
  const past = shown.filter(bill => isPast(bill, today))
    .sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  return { active, past };
}

// Exact decimal text as an integer scaled to `places` (invalid text is 0).
function scaled(text, places) {
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(String(text ?? "").trim());
  if (!match) return 0n;
  const value = BigInt((match[2] || "0") + (match[3] || "").padEnd(places, "0").slice(0, places));
  return match[1] ? -value : value;
}
const day = date => Date.parse(`${date}T00:00:00Z`) / 86400000;

// Reserves for paying a transaction: those with enough money first, then by
// how near their due date is to the transaction's date (undated last).
// Empty reserves with no due date or one before today go in `empty`.
export function reserveChoices(funds, { date, amount, today, places = 2 }) {
  const isEmpty = fund => scaled(fund.amount, places) === 0n && (!fund.due || fund.due < today);
  const need = scaled(amount, places);
  const covers = fund => scaled(fund.amount, places) >= need;
  const when = date || today;
  const near = fund => fund.due ? Math.abs(day(fund.due) - day(when)) : Infinity;
  const byName = (a, b) => a.name.localeCompare(b.name);
  const ready = funds.filter(fund => !isEmpty(fund)).sort((a, b) =>
    Number(covers(b)) - Number(covers(a)) || (near(a) === near(b) ? 0 : near(a) - near(b)) || byName(a, b));
  return { ready, empty: funds.filter(isEmpty).sort(byName) };
}
