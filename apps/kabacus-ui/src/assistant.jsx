// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";
import { Icon } from "./navigation";

// The model can take more than a read's usual 30 seconds.
const slow = { timeout: 120000 };

export function useAiSettings(api) {
  const [settings, setSettings] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.request("/ai/settings", { signal: controller.signal }).then(
      value => { if (!controller.signal.aborted) setSettings(value); },
      failure => { if (!controller.signal.aborted) setLoadError(String(failure.message || failure)); },
    );
    return () => controller.abort();
  }, [api, attempt]);
  const retry = () => { setLoadError(""); setAttempt(attempt + 1); };
  return [settings, setSettings, loadError, retry];
}

// Where an insight's link goes, as a page of this app.
export function linkDestination(link) {
  const pages = { funds: "Funds", cards: "Cards", recurring: "Recurring", reports: "Reports", people: "People", bank: "Settings" };
  return pages[link?.page] || null;
}

export function Insights({ api, page, account, data, refresh, onOpen, onAssistant }) {
  const [insights, setInsights] = useState([]);
  const [dismissed, setDismissed] = useState([]);
  const pending = useRef();
  const settingsOpen = page === "Settings";
  useEffect(() => {
    if (!refresh) return;
    let current = true;
    const language = document.documentElement.lang.replace("-", "_");
    if (!pending.current) {
      pending.current = api.request(`/ai/insights?language=${encodeURIComponent(language)}`, slow)
        .finally(() => { pending.current = null; });
    }
    pending.current.then(
      reply => { if (current) setInsights(reply.insights); },
      failure => { if (current && failure.code === "ai_off") setInsights([]); },
    );
    return () => { current = false; };
  }, [api, refresh, settingsOpen]);

  const items = insights.filter(item => {
    if (dismissed.includes(item.message)) return false;
    const { page: destination, target } = item.link;
    if (["account", "import"].includes(destination) && !data.accounts.some(row => row.account === target)) return false;
    if (destination === "transaction" && !data.transactions.some(row => String(row.id) === target)) return false;
    if (page === "Overview") return true;
    if (destination === "transaction") return page === "Register" && !account;
    if (destination === "account" || destination === "import") {
      return page === "Register" && (!account || account === target);
    }
    return linkDestination(item.link) === page;
  });
  if (!items.length) return null;
  return <section className="insights" aria-label={t("Assistant")}>
    {items.slice(0, 1).map(item =>
      <div key={item.message} className={`banner ${item.kind === "warning" ? "warning" : "suggestion"}`} data-insight={item.link.page}>
        <span>{item.message}</span>
        {linkDestination(item.link) === page
          ? <button className="quiet" onClick={onAssistant}>{t("Assistant")}</button>
          : <button className="quiet" onClick={() => onOpen(item.link)}>{t("Open")}</button>}
        <button className="quiet" onClick={() => setDismissed(old => [...old, item.message])}>{t("Dismiss")}</button>
      </div>)}
  </section>;
}

const imageTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const maxImageBytes = 5 * 1024 * 1024;
const maxTextChars = 200_000;

/** Reads a chosen file as the chat sends it: text, or an image as base64. */
export async function readAttachment(file) {
  const content_type = file.type || "text/plain";
  if (imageTypes.includes(content_type)) {
    if (file.size > maxImageBytes) throw new Error(t("%1 is too large to attach.", file.name));
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { filename: file.name, content_type, base64: btoa(binary) };
  }
  if (content_type.startsWith("image/")) throw new Error(t("Kabacus cannot attach %1. Attach a text file or an image.", file.name));
  const text = await file.text();
  if (text.length > maxTextChars) throw new Error(t("%1 is too large to attach.", file.name));
  return { filename: file.name, content_type, text };
}

export function Assistant({ api, onSettings, onChanged }) {
  const [settings, , loadError, retry] = useAiSettings(api);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState("");
  const [error, setError] = useState("");
  const end = useRef(null);
  const picker = useRef(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [messages, busy, partial]);
  if (!settings) return <div className="panel assistant">
    {loadError ? <>
      <p className="banner error" role="alert">{loadError}</p>
      <div className="chat-actions"><button onClick={retry}>{t("Retry")}</button></div>
    </> : <p role="status">{t("Loading…")}</p>}
  </div>;
  if (!settings.available) return <div className="panel assistant">
    <p>{t("Set up the AI assistant in Settings to use this")}</p>
    <div className="chat-actions"><button onClick={onSettings}>{t("Settings")}</button></div>
  </div>;
  async function attach(event) {
    const chosen = [...event.target.files];
    event.target.value = "";
    setError("");
    try {
      const read = await Promise.all(chosen.map(readAttachment));
      setFiles(current => [...current, ...read].slice(0, 4));
    } catch (failure) { setError(failure.message); }
  }
  async function send(event) {
    event.preventDefault();
    const question = text.trim();
    if ((!question && !files.length) || busy) return;
    const asked = [...messages, { role: "user", content: question, ...(files.length && { attachments: files }) }];
    setMessages(asked); setText(""); setFiles([]); setBusy(true); setError(""); setPartial("");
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
      if (reply.changed) onChanged?.();
    } catch (failure) {
      setError(failure.message);
      setMessages(messages); setText(question); setFiles(asked.at(-1).attachments || []);
    } finally { answered = true; setPartial(""); setBusy(false); }
  }
  return <div className="panel assistant">
    <div className="assistant-heading">
      <p className="muted">{t("Kabacus sends data from your books to this service.")}</p>
      {messages.length > 0 && <button type="button" className="secondary" disabled={busy} onClick={() => { setMessages([]); setFiles([]); setError(""); }}>{t("New conversation")}</button>}
    </div>
    <ol className="chat" aria-live="polite">
      {messages.map((message, index) => <li key={index} className={message.role}>
        {message.content}
        {message.attachments?.length > 0 && <ul className="attachments">{message.attachments.map((file, i) => <li key={i}><Icon name="Attach" />{file.filename}</li>)}</ul>}
      </li>)}
      {busy && <li className="assistant" role="status">{partial || t("Loading…")}</li>}
      <li ref={end} aria-hidden="true" />
    </ol>
    {error && <p className="banner error" role="alert">{error}</p>}
    <form className="chat-input" onSubmit={send}>
      {files.length > 0 && <ul className="attachments" aria-label={t("Attached files")}>
        {files.map((file, index) => <li key={index}><Icon name="Attach" />{file.filename}
          <button type="button" className="quiet" aria-label={t("Remove %1", file.filename)} onClick={() => setFiles(files.filter((_, i) => i !== index))}><Icon name="Close" /></button>
        </li>)}
      </ul>}
      <textarea name="question" rows={2} aria-label={t("Ask about your books")} placeholder={t("Ask about your books")} value={text} readOnly={busy}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event); }} />
      <div className="chat-actions">
        <input ref={picker} type="file" name="attachment" multiple hidden accept=".csv,.tsv,.ofx,.qfx,.qif,.txt,.json,text/*,image/png,image/jpeg,image/webp,image/gif" onChange={attach} />
        <button type="button" className="secondary" disabled={busy || files.length >= 4} onClick={() => picker.current?.click()}><Icon name="Attach" />{t("Attach file")}</button>
        <button disabled={busy || (!text.trim() && !files.length)}>{t("Send")}</button>
      </div>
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
