// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { decisionList } from "./statement-import";
import { linkDestination } from "./assistant";

describe("import decisions", () => {
  it("keeps a suggested category path whole", () => {
    expect(decisionList({
      "ofx:C-1": "add:expenses:food:groceries",
      "ofx:C-2": "add",
      "ofx:C-3": "match:42",
      "ofx:C-4": "skip",
    })).toEqual([
      { import_id: "ofx:C-1", action: "add", category: "expenses:food:groceries" },
      { import_id: "ofx:C-2", action: "add" },
      { import_id: "ofx:C-3", action: "match", transaction: 42 },
      { import_id: "ofx:C-4", action: "skip" },
    ]);
  });
});

describe("insight links", () => {
  it("open a page of this app, or nothing for an unknown one", () => {
    expect(linkDestination({ page: "funds" })).toBe("Funds");
    expect(linkDestination({ page: "bank" })).toBe("Settings");
    expect(linkDestination({ page: "shop" })).toBe(null);
  });
});
