// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
export default defineConfig({
  testDir: "./tests",
  use: {
    baseURL: "http://127.0.0.1:5173",
    viewport: { width: 1440, height: 1000 },
  },
  webServer: [{
    command: "npm run dev",
    url: "http://127.0.0.1:5173/app/",
    reuseExistingServer: !process.env.CI,
  }, {
    command: "npm run dev -- --port 5174",
    url: "http://127.0.0.1:5174/app/",
    env: { KABACUS_DEPLOYMENT_FILE: fileURLToPath(new URL("./tests/fixtures/deployment.json", import.meta.url)) },
  }],
  workers: 1,
});
