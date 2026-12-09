// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { afterEach, expect, test, vi } from "vitest";
import { lastKnown } from "./last-known";

function stubs() {
  const values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  });
  vi.stubGlobal("location", { reload: vi.fn() });
  return values;
}
afterEach(() => vi.unstubAllGlobals());

const profile = { name: "Cedar Books", server: "https://books.cedar.example" };

test("the first start waits for the answer and keeps it", async () => {
  const values = stubs();
  expect(await lastKnown("kabacus.profile", async () => profile)).toEqual(profile);
  expect(values.get("kabacus.profile")).toBe(JSON.stringify(profile));
  expect(location.reload).not.toHaveBeenCalled();
});

test("a later start uses the kept answer without waiting", async () => {
  stubs().set("kabacus.profile", JSON.stringify(profile));
  const never = new Promise(() => {});
  expect(await lastKnown("kabacus.profile", () => never)).toEqual(profile);
});

test("a changed answer is kept and the page reloads with it", async () => {
  const values = stubs();
  values.set("kabacus.profile", JSON.stringify(profile));
  const renamed = { ...profile, name: "Cedar Household Books" };
  let answer;
  const loading = new Promise(resolve => { answer = resolve; });
  expect(await lastKnown("kabacus.profile", () => loading)).toEqual(profile);
  answer(renamed);
  await vi.waitFor(() => expect(location.reload).toHaveBeenCalledOnce());
  expect(values.get("kabacus.profile")).toBe(JSON.stringify(renamed));
});

test("offline, the kept answer stands", async () => {
  const values = stubs();
  values.set("kabacus.profile", JSON.stringify(null));
  expect(await lastKnown("kabacus.profile", () => Promise.reject(new TypeError("Failed to fetch")))).toBe(null);
  await new Promise(resolve => setTimeout(resolve));
  expect(location.reload).not.toHaveBeenCalled();
  expect(values.get("kabacus.profile")).toBe("null");
});
