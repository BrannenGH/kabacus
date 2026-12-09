// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

// What `load` answered last time, at once, so starting needn't wait for the
// server. `load` runs again in the background: a changed answer is kept and
// the page reloads with it. With nothing kept yet, this waits for `load`.
export async function lastKnown(key, load) {
  let saved = null;
  try { saved = localStorage.getItem(key); } catch { /* no storage: always ask */ }
  const fresh = load().then(value => {
    const text = JSON.stringify(value);
    try { localStorage.setItem(key, text); } catch { return value; }
    if (saved !== null && text !== saved) location.reload();
    return value;
  });
  if (saved === null) return fresh;
  fresh.catch(() => { /* Offline: the kept answer stands. */ });
  return JSON.parse(saved);
}
