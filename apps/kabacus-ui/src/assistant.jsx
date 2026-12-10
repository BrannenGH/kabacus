// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";

// The model can take more than a read's usual 30 seconds.
const slow = { timeout: 120000 };

export function useAiSettings(api) {
  const [settings, setSettings] = useState(null);
  useEffect(() => { api.request("/ai/settings").then(setSettings, () => setSettings(null)); }, [api]);
  return [settings, setSettings];
}

// Where an insight's link goes, as a page of this app.
export function linkDestination(link) {
  const pages = { funds: "Funds", cards: "Cards", recurring: "Recurring", reports: "Reports", people: "People", bank: "Settings" };
  return pages[link?.page] || null;
}

export function Insights({ api, revision, onOpen }) {
  const [settings] = useAiSettings(api);
  const [insights, setInsights] = useState([]);
  const [dismissed, setDismissed] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!settings?.available) return;
    let current = true;
    const language = document.documentElement.lang.replace("-", "_");
    api.request(`/ai/insights?language=${encodeURIComponent(language)}`, slow)
      .then(reply => { if (current) { setInsights(reply.insights); setError(""); } },
        failure => { if (current) setError(failure.message); });
    return () => { current = false; };
  }, [settings?.available, revision]);
  if (!settings?.available) return null;
  return <section className="insights" aria-label={t("Assistant")}>
    {error && <p className="banner">{error}</p>}
    {insights.filter(item => !dismissed.includes(item.message)).map(item =>
      <div key={item.message} className={`banner ${item.kind === "warning" ? "warning" : "suggestion"}`} data-insight={item.link.page}>
        <span>{item.message}</span>
        <button className="quiet" onClick={() => onOpen(item.link)}>{t("Open")}</button>
        <button className="quiet" aria-label={t("Dismiss")} title={t("Dismiss")} onClick={() => setDismissed(old => [...old, item.message])}>×</button>
      </div>)}
  </section>;
}

// A balance change of a proposal, as one line.
export function changeLine(change) {
  return t("%1: %2 to %3", change.account, change.before.formatted, change.after.formatted);
}

export function Assistant({ api, onSettings, onSaved }) {
  const [settings] = useAiSettings(api);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState("");
  const [proposal, setProposal] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [messages, busy, partial, proposal]);
  if (settings && !settings.available) return <div className="panel">
    <p>{t("Set up the AI assistant in Settings to use this")}</p>
    <button onClick={onSettings}>{t("Settings")}</button>
  </div>;
  async function send(event) {
    event.preventDefault();
    const question = text.trim();
    if (!question || busy) return;
    const asked = [...messages, { role: "user", content: question }];
    setMessages(asked); setText(""); setBusy(true); setError(""); setNotice(""); setPartial(""); setProposal(null);
    const stream_id = crypto.randomUUID();
    let answered = false;
    (async () => {
      while (!answered) {
        await new Promise(resolve => setTimeout(resolve, 400));
        const progress = await api.request(`/ai/chat/progress?id=${stream_id}`).catch(() => null);
        if (!answered && progress?.text) setPartial(progress.text);
      }
    })();
    try {
      const reply = await api.request("/ai/chat", { method: "POST", body: { messages: asked, stream_id }, ...slow });
      setMessages([...asked, reply.message]);
      setProposal(reply.proposal || null);
    } catch (failure) {
      setError(failure.message);
      setMessages(messages); setText(question);
    } finally { answered = true; setPartial(""); setBusy(false); }
  }
  async function save() {
    setBusy(true); setError("");
    try {
      await api.request("/batch", { method: "POST", body: { head: proposal.head, ops: proposal.ops, dry_run: false } });
      setProposal(null); setNotice(t("Saved")); onSaved?.();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <div className="panel assistant">
    <p className="muted">{t("Kabacus sends data from your books to this service.")}</p>
    <ol className="chat" aria-live="polite">
      {messages.map((message, index) => <li key={index} className={message.role}>{message.content}</li>)}
      {busy && <li className="assistant" role="status">{partial || t("Loading…")}</li>}
      <li ref={end} aria-hidden="true" />
    </ol>
    {proposal && <section className="proposal" aria-labelledby="proposal-title">
      <h3 id="proposal-title">{t("Changes to save")}</h3>
      <ul>{proposal.balance_changes.map(change => <li key={change.account}>{changeLine(change)}</li>)}</ul>
      <div className="dialog-actions">
        <button disabled={busy} onClick={save}>{t("Save changes")}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setProposal(null)}>{t("Discard")}</button>
      </div>
    </section>}
    {notice && <p className="banner" role="status">{notice}</p>}
    {error && <p className="banner error" role="alert">{error}</p>}
    <form className="chat-input" onSubmit={send}>
      <textarea name="question" rows={2} aria-label={t("Ask about your books")} placeholder={t("Ask about your books")} value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) send(event); }} />
      <button disabled={busy || !text.trim()}>{t("Send")}</button>
      {messages.length > 0 && <button type="button" className="secondary" disabled={busy} onClick={() => { setMessages([]); setError(""); setProposal(null); setNotice(""); }}>{t("New conversation")}</button>}
    </form>
  </div>;
}

export function AiSettings({ api }) {
  const [settings, setSettings] = useAiSettings(api);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (settings) setForm({ enabled: settings.user.enabled !== false, base_url: settings.user.base_url || "", model: settings.user.model || "", api_key: "" });
  }, [settings]);
  if (!settings || !form) return null;
  async function change(method, body) {
    setBusy(true); setError("");
    try { setSettings(await api.request("/ai/settings", { method, body })); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  function save(event) {
    event.preventDefault();
    change("PUT", { enabled: form.enabled ? null : false, base_url: form.base_url, model: form.model, ...(form.api_key && { api_key: form.api_key }) });
  }
  const status = settings.source === "user" ? t("Uses your own AI service.")
    : settings.source === "server" ? t("Uses the server's AI service.") : t("The AI assistant is off.");
  return <section className="ai-settings">
    <h2>{t("AI assistant")}</h2>
    <p role="status">{status}</p>
    <form className="form-fields" onSubmit={save}>
      <label className="checkbox"><input type="checkbox" name="ai-enabled" checked={form.enabled} onChange={event => setForm({ ...form, enabled: event.target.checked })} />{t("Use the AI assistant")}</label>
      <label>{t("Service address")}<input name="ai-base-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://api.openai.com/v1" value={form.base_url} onChange={event => setForm({ ...form, base_url: event.target.value })} /></label>
      <label>{t("Model")}<input name="ai-model" autoComplete="off" spellCheck={false} value={form.model} onChange={event => setForm({ ...form, model: event.target.value })} /></label>
      <label>{t("API key")}<input name="ai-api-key" type="password" autoComplete="off" placeholder={settings.user.api_key_set ? t("A key is saved") : ""} value={form.api_key} onChange={event => setForm({ ...form, api_key: event.target.value })} /></label>
      <p className="muted">{t("Kabacus sends data from your books to this service.")}</p>
      {error && <p className="banner error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button disabled={busy}>{t("Save")}</button>
        {settings.source === "user" && settings.server.available && <button type="button" className="secondary" disabled={busy} onClick={() => change("DELETE")}>{t("Use the server's AI service")}</button>}
      </div>
    </form>
  </section>;
}

export async function suggestCategories(api, account, rows) {
  const asked = rows.filter(row => row.outcome === "new").map(({ import_id, date, amount, description }) => ({ import_id, date, amount, description }));
  const reply = await api.request(`/accounts/${encodeURIComponent(account)}/import/suggestions`, { method: "POST", body: { rows: asked } });
  return reply.suggestions;
}
