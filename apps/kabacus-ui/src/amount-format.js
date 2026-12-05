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
