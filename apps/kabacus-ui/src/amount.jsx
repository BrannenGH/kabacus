// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React from "react";
// `flow`: money in or out, so money in is green too.
export function Amount({ value, flow = false }) {
  const exact = value?.exact ?? "";
  const tone = exact.startsWith("-") ? "negative" : flow && /[1-9]/.test(exact) ? "positive" : "";
  return <span className={`amount ${tone}`}>{value?.formatted ?? "—"}</span>;
}
