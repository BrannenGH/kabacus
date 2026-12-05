// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { formatReserveAmount } from "./amount-format";

test("a dollar sign stands in front of a reserve amount", () => {
  expect(formatReserveAmount("3.00", "USD")).toBe("$3.00");
  expect(formatReserveAmount("3.00", "$")).toBe("$3.00");
  expect(formatReserveAmount("-12.50", "USD")).toBe("-$12.50");
  expect(formatReserveAmount("1.50", "EUR")).toBe("€1.50");
  expect(formatReserveAmount("100", "JPY")).toBe("JPY 100");
  expect(formatReserveAmount("3.00", "")).toBe("3.00");
});
