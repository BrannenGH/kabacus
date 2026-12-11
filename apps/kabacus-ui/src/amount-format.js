// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

// A reserve amount is exact digits ("3.00") plus a commodity code.
// Known symbols sit in front of the digits, as the books' own money
// strings do ("$3.00", "-€1.50"). Anything else keeps the code in front.
const SYMBOLS = { USD: "$", EUR: "€", GBP: "£", $: "$", "€": "€", "£": "£" };

export function formatReserveAmount(amount, commodity) {
  const text = String(amount ?? "");
  if (!commodity) return text;
  const negative = text.startsWith("-");
  const digits = negative ? text.slice(1) : text;
  const symbol = SYMBOLS[commodity];
  return `${negative ? "-" : ""}${symbol || `${commodity} `}${digits}`;
}

const isNegative = exact => String(exact).startsWith("-");
const isZero = exact => !/[1-9]/.test(String(exact));

// The same amount with the other sign.
export function negated(value) {
  if (!value || isZero(value.exact)) return value;
  const flip = text => isNegative(text) ? text.slice(1) : `-${text}`;
  return { ...value, exact: flip(value.exact), formatted: flip(value.formatted) };
}

// Income and expense registers read from the money's side, so money that
// comes in is positive there too.
export function registerLines(lines, kind) {
  return ["expense", "income"].includes(kind)
    ? lines.map(line => ({ ...line, amount: negated(line.amount), balance: negated(line.balance) }))
    : lines;
}

// Exact sum of decimal strings, as a sign: -1, 0 or 1.
function signOfSum(exacts) {
  const places = Math.max(0, ...exacts.map(e => (String(e).split(".")[1] || "").length));
  const total = exacts.reduce((sum, e) => {
    const [whole, frac = ""] = String(e).replace("-", "").split(".");
    const value = BigInt((whole || "0") + frac.padEnd(places, "0"));
    return sum + (isNegative(e) ? -value : value);
  }, 0n);
  return total === 0n ? 0 : total < 0n ? -1 : 1;
}

// What a transaction moved in or out of the real accounts: their net side,
// or what moved between two of them; else its positive posting.
export function moneySide(tx, accounts) {
  const real = tx.postings.filter(p => accounts.some(a => a.account === p.account
    && ["money", "revolving-debt", "term-liability", "non-liquid"].includes(a.kind)));
  const sign = signOfSum(real.map(p => p.amount.exact));
  const shown = sign === 0 ? real.find(p => !isNegative(p.amount.exact))
    : real.find(p => isNegative(p.amount.exact) === (sign < 0));
  return (shown || tx.postings.find(p => !isNegative(p.amount.exact) && !isZero(p.amount.exact)) || tx.postings[0])?.amount;
}
