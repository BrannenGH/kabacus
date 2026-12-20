// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "vitest";
import { nativeHref, readRoute, routeHref } from "./routes";

test("the native link carries the same view and account as the web address", () => {
  const url = new URL("https://books.example.org/app/accounts?account=assets%3Abank%3Achecking");
  const route = readRoute(url);
  expect(route).toMatchObject({ page: "Register", account: "assets:bank:checking", registerOpen: true });
  expect(nativeHref(route, url.origin)).toBe(
    "kabacus://open/accounts?account=assets%3Abank%3Achecking&server=https%3A%2F%2Fbooks.example.org",
  );
});

test("unknown paths do not select a destination", () => {
  expect(readRoute(new URL("https://books.example.org/app/accounts/unknown"))).toBeNull();
});

test("the bundled webview keeps its entry path when navigating", () => {
  const shell = new URL("tauri://localhost/index.html");
  const href = routeHref({ page: "Register", account: "assets:bank:checking" }, undefined, true, shell);
  expect(href).toBe("/index.html#accounts?account=assets%3Abank%3Achecking");
  expect(readRoute(new URL(href, shell), true)).toMatchObject({
    page: "Register", account: "assets:bank:checking", registerOpen: true,
  });
});
