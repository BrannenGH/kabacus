// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const deployment = JSON.parse(readFileSync(new URL("./fixtures/deployment.json", import.meta.url)));
const issuer = "https://login.cedar.example";
const clientId = "cedar-books-web";
const vite = "http://127.0.0.1:5173";

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

async function serveDeployment(page, authMode = "oauth") {
  await page.route(`${deployment.server}/**`, async route => {
    const url = new URL(route.request().url());
    // The server's runtime profile; the bundle itself is the stock one.
    if (url.pathname === "/app/deployment.json") return route.fulfill({ json: deployment });
    if (url.pathname === "/version") {
      return route.fulfill({ json: { auth: { mode: authMode, issuer, app_client_id: clientId } } });
    }
    if (url.pathname.startsWith("/app/") || url.pathname.startsWith("/@")) {
      const response = await route.fetch({ url: vite + url.pathname + url.search });
      return route.fulfill({ response });
    }
    return route.fulfill({ status: 503, json: { message: "Books are temporarily unavailable" } });
  });
  await page.route(`${issuer}/**`, route => {
    if (route.request().url().includes("/.well-known/")) {
      return route.fulfill({ json: { issuer, authorization_endpoint: issuer + "/authorize", revocation_endpoint: issuer + "/revoke" } });
    }
    return route.fulfill({ body: "Cedar identity provider" });
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`the branded app starts at sign-in at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await serveDeployment(page);
    await page.goto(`${deployment.server}/app/?welcome&books=recent-household&returnTo=https://other.example`);
    await expect(page.getByRole("heading", { name: "Sign in to Cedar Books" })).toBeVisible();
    await expect(page).toHaveTitle("Cedar Books");
    await expect(page.locator(".brand-icon")).toHaveJSProperty("naturalWidth", 8);
    await expect(page.getByRole("heading")).toHaveCSS("border-top-color", "rgb(48, 100, 90)");
    await page.keyboard.press("Control+o");
    for (const action of ["New Books…", "Open Books…", "Connect to a Server…", "Back to my books"]) {
      await expect(page.getByRole("button", { name: action })).toHaveCount(0);
    }
    const request = page.waitForRequest(`${issuer}/authorize?*`);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const params = new URL((await request).url()).searchParams;
    expect(params.get("redirect_uri")).toBe(`${deployment.server}/app/`);
    expect(params.get("client_id")).toBe(clientId);
    expect(params.get("code_challenge_method")).toBe("S256");
  });

  test(`the signed-in app at ${viewport.width}px has a tenant identity and no books menu`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await serveDeployment(page);
    await page.addInitScript(({ issuer, clientId }) => {
      if (sessionStorage.getItem("cedar-test-session")) return;
      sessionStorage.setItem("cedar-test-session", "seeded");
      localStorage.setItem(`oidc.user:${issuer}:${clientId}`, JSON.stringify({
        access_token: "cedar-demo-token", expires_at: Math.floor(Date.now() / 1000) + 600,
        token_type: "Bearer", profile: { sub: "rivera", preferred_username: "jordan.rivera" },
      }));
    }, { issuer, clientId });
    await page.goto(`${deployment.server}/app/`);
    await expect(page.locator(".deployment-brand")).toContainText("Cedar Books");
    if (viewport.width < 600) await page.getByRole("navigation").getByRole("link", { name: "More", exact: true }).click();
    for (const action of ["Books", "Switch Books…", "Connect to a Server…"]) {
      await expect(page.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    }
    const saved = JSON.stringify(["snapshot", deployment.server, "jordan.rivera"]);
    const savedCopy = (put) => page.evaluate(({ saved, put }) => new Promise((resolve, reject) => {
      const request = indexedDB.open("kabacus-local-books", 1);
      request.onupgradeneeded = () => { request.result.createObjectStore("books", { keyPath: "id" }); request.result.createObjectStore("state"); };
      request.onsuccess = () => {
        const store = request.result.transaction("state", "readwrite").objectStore("state");
        const query = put ? store.put({ app: "0.0.0", data: null }, saved) : store.get(saved);
        query.onsuccess = () => { resolve(query.result); request.result.close(); };
        query.onerror = () => reject(query.error);
      };
    }), { saved, put });
    await savedCopy(true);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Sign out" }).last().click();
    await expect(page.getByRole("heading", { name: "Sign in to Cedar Books" })).toBeVisible();
    expect(await savedCopy(false)).toBeUndefined();
  });
}

test("a deployment rejects anonymous backend access", async ({ page }) => {
  await serveDeployment(page, "none");
  await page.goto(`${deployment.server}/app/`);
  await expect(page.getByRole("alert")).toHaveText("Authentication off (local mode)");
  await expect(page.getByRole("heading", { name: "Sign in to Cedar Books" })).toBeVisible();
});

test("a deployment opened at the wrong origin links only to its configured host", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await page.route(vite + "/app/deployment.json", route => route.fulfill({ json: deployment }));
  await page.goto(vite + "/app/?connect=1");
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", deployment.server + "/app/");
  expect(requests).not.toContain("/version");
});

test("the same bundle without a server profile is the ordinary app", async ({ page }) => {
  await page.route(vite + "/app/deployment.json", route => route.fulfill({ json: null }));
  await page.goto(vite + "/app/");
  await expect(page.locator("#root")).not.toBeEmpty();
  await expect(page.getByRole("heading", { name: "Sign in to Cedar Books" })).toHaveCount(0);
  await expect(page).not.toHaveTitle("Cedar Books");
});
