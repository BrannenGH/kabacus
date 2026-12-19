// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";
export function Activity({ api, data, onOpen }) {
  const [actor, setActor] = useState("");
  const actorSelect = useRef(null);
  const [selected, setSelected] = useState("");
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const current = result?.revision === selected && result.attempt === attempt ? result : null;
  useEffect(() => {
    if (!selected) return;
    const c = new AbortController();
    api
      .text(`/history/${encodeURIComponent(selected)}`, { signal: c.signal })
      .then(diff => { if (!c.signal.aborted) setResult({ revision: selected, attempt, diff }); })
      .catch((e) => {
        if (!c.signal.aborted) setResult({ revision: selected, attempt, error: e.message });
      });
    return () => c.abort();
  }, [api, selected, attempt]);
  const changes = data.history.filter((change) => !actor || change.actor === actor);
  return (
    <section className="panel">
      <div className="filters">
        <label>
          {t("Activity")}
          <select ref={actorSelect} value={actor} onChange={(e) => { setActor(e.target.value); setSelected(""); setResult(null); }}>
            {[
              ["", "All"],
              ["app", "This app"],
              ["cli", "kabacus-cli"],
              ["mcp", "MCP"],
              ["external", "External edit"],
            ].map(([value, label]) => (
              <option key={value} value={value}>
                {value === "cli" ? label : t(label)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {changes.map((change) => {
        const transactionId = change.summary.match(/\[#(\d+)\]/)?.[1];
        const transaction = transactionId && data.transactions.find(tx => String(tx.id) === transactionId);
        const expanded = selected === change.hash;
        return <React.Fragment key={change.hash}>
          <div className="list-row">
            <span className="history-number">{change.revision}</span>
            <div className="grow">
              <h2 className="subheading">
                <button
                  className="quiet"
                  aria-expanded={expanded}
                  aria-controls={expanded ? "activity-revision" : undefined}
                  onClick={() => {
                    setResult(null);
                    setSelected(expanded ? "" : change.hash);
                  }}
                >
                  {change.summary}
                </button>
              </h2>
              <small>
                {change.agent && <span className="agent-badge">{t("Agent")}: {change.agent} · </span>}
                {t("%1 · %2", change.user || change.actor || "", localTime(change.date))}
              </small>
            </div>
            {transaction && (
              <button
                className="secondary"
                onClick={() => onOpen({ kind: "edit", tx: transaction })}
              >
                {t("Open transaction")}
              </button>
            )}
          </div>
          {expanded && (
            <div className="preview" id="activity-revision">
              <h2 className="subheading">{t("What changes")}</h2>
              {current?.error ? <>
                <p className="banner error" role="alert">{current.error}</p>
                <button className="secondary" onClick={() => setAttempt(attempt + 1)}>{t("Retry")}</button>
              </> : current ? <pre>{current.diff}</pre> : <p role="status">{t("Loading…")}</p>}
            </div>
          )}
        </React.Fragment>;
      })}
      {!changes.length && <div className="empty">
        <p role="status">{t("No changes")}</p>
        {actor && <button className="secondary" onClick={() => { setActor(""); actorSelect.current?.focus(); }}>{t("All")}</button>}
      </div>}
    </section>
  );
}
// Matches the KDE app: the viewer's local time, to the minute.
function localTime(date) {
  const d = new Date(date);
  if (isNaN(d)) return date;
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
