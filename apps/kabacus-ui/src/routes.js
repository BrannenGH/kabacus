// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
const paths = {
  Overview: "overview", Register: "accounts", Funds: "reserves", Cards: "credit",
  Loans: "loans", People: "people", Reports: "reports", Activity: "activity",
  Recurring: "recurring", Assistant: "assistant", Settings: "settings", More: "more",
};
export const workspacePages = ["Funds", "Cards", "Loans", "People", "Recurring"];

export function parseRoute(slug, query) {
  const page = Object.keys(paths).find(key => paths[key] === slug);
  if (!page) return null;
  const detail = query.get("account") || "";
  const account = page === "Register" ? detail : "";
  return {
    page, account, registerOpen: page === "Register" && (!!account || query.get("view") === "transactions"),
    workspaceAccount: workspacePages.includes(page) ? detail : "",
  };
}

export function readRoute(url = location, native = false) {
  if (native) {
    const [slug, query] = url.hash.slice(1).split("?");
    return parseRoute(slug, new URLSearchParams(query));
  }
  const base = url.pathname.startsWith("/app/") ? "/app/" : "/";
  return parseRoute(url.pathname.slice(base.length), new URLSearchParams(url.search));
}

function routeQuery({ account, workspaceAccount, registerOpen }) {
  const query = new URLSearchParams();
  if (account || workspaceAccount) query.set("account", account || workspaceAccount);
  else if (registerOpen) query.set("view", "transactions");
  return query;
}

export function routeHref(route, bookId, native = false, url = location) {
  const query = routeQuery(route);
  if (bookId) query.set("books", bookId);
  const path = paths[route.page] + (query.size ? `?${query}` : "");
  // History can only change the fragment of the bundled tauri: URL.
  if (native) return url.pathname + url.search + "#" + path;
  return (url.pathname.startsWith("/app/") ? "/app/" : "/") + path;
}

export function nativeHref(route, server) {
  const query = routeQuery(route);
  query.set("server", server);
  return `kabacus://open/${paths[route.page]}?${query}`;
}
