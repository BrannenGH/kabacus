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
