// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";

export function useNativeLink() {
  const [link, setLink] = useState(null);
  useEffect(() => {
    if (!window.__KABACUS_NATIVE__) return;
    let active = true;
    async function receive() {
      const next = await window.__TAURI_INTERNALS__.invoke("take_deep_link");
      if (active && next) setLink(next);
    }
    const check = () => receive().catch(() => {});
    window.addEventListener("kabacus-deep-link", check);
    check();
    return () => {
      active = false;
      window.removeEventListener("kabacus-deep-link", check);
    };
  }, []);
  return [link, setLink];
}
