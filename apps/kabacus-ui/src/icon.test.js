// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// The KDE app installs the packaging copy as its theme icon; the web app,
// PWA and Tauri shell use the other two. The website shows the same mark.
describe("app icon", () => {
  const icons = {
    web: read("./icon.svg"),
    pwa: read("../public/icon.svg"),
    kde: read("../../../packaging/desktop/me.hallb.kabacus.svg"),
  };

  it("is the same artwork in every app", () => {
    expect(icons.pwa).toBe(icons.web);
    expect(icons.kde).toBe(icons.web);
  });

  it("uses the plum tile and two beads", () => {
    expect(icons.web).toContain('fill="#633653"');
    expect(icons.web.match(/<circle\b/g)).toHaveLength(2);
  });
});
