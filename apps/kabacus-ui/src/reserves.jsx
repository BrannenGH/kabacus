// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";
import { reserveSections } from "./reserve-list";

function localDate() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function formatReserveDate(date, options = { dateStyle: "medium" }) {
  if (!date) return "";
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, { ...options, timeZone: "UTC" })
    .format(new Date(date + "T00:00:00Z"));
}

function monthLabel(month) {
  return formatReserveDate(month, { month: "long", year: "numeric" });
}

function placeMenu(event) {
  if (event.newState !== "open") return;
  const pop = event.currentTarget;
  const button = pop.previousElementSibling;
  const rect = button.getBoundingClientRect();
  const margin = 8;
  const top = Math.min(rect.bottom + 4, window.innerHeight - pop.offsetHeight - margin);
  const left = Math.max(margin, Math.min(rect.right - pop.offsetWidth, window.innerWidth - pop.offsetWidth - margin));
  pop.style.top = `${Math.max(margin, top)}px`;
  pop.style.left = `${left}px`;
  pop.querySelector("button")?.focus();
}

const titles = {
  create: "New reserve", update: "Edit reserve",
  fund: "Set aside", free: "Free Reserve",
};

function ActionMenu({ id, labelId, children }) {
  return <>
    <button type="button" className="quiet reserve-menu-button" aria-labelledby={labelId} aria-haspopup="menu" popoverTarget={id}>
      <span aria-hidden="true">⋮</span>
    </button>
    <div id={id} popover="auto" className="reserve-menu" role="menu" aria-labelledby={labelId} onToggle={placeMenu}
      onClick={event => { if (event.target.closest("button")) event.currentTarget.hidePopover(); }}>
      {children}
    </div>
  </>;
}

export function Reserves({ api, accounts, legacyFunds, revision, onSaved, onPayment, onAllocate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [query, setQuery] = useState("");
  const dialog = useRef();
  useEffect(() => {
    const controller = new AbortController();
    api.request("/reserves", { signal: controller.signal }).then(setData).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [api, revision]);
  useEffect(() => {
    if (editor) dialog.current.showModal();
  }, [editor]);
  const requested = useRef(null);
  const open = (action, entry = null) => {
    setError("");
    setPreview(null);
    setEditor({ action, entry });
  };
  const close = () => {
    requested.current = null;
    setError("");
    setEditor(null);
  };
  const label = account => accounts.find(a => a.account === account)?.display_name || account;
  const categoryOptions = accounts.filter(a => a.kind === "expense");
  const format = amount => data?.commodity ? `${amount} ${data.commodity}` : amount;
  const { action, entry } = editor || {};
  const editingPlan = action === "create" || action === "update";
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const operation = { action, id: entry?.id };
    if (editingPlan) {
      operation.home = entry?.adopt ? entry.home : fields.home;
      operation.adopt = entry?.adopt || null;
      operation.plan = {
        name: fields.name, category: fields.category || null, target: fields.target || null,
        due: fields.due || null,
      };
    } else {
      operation.date = fields.date || localDate();
      if (action !== "free") operation.amount = fields.amount;
    }
    requested.current = JSON.stringify(operation);
    setError("");
    setBusy(true);
    const submitted = requested.current;
    try {
      const result = await api.request("/reserves", {
        method: "POST", head: preview?.head || data.head,
        body: { ...operation, dry_run: !preview },
      });
      if (submitted !== requested.current) return;
      if (preview) {
        close();
        onSaved();
      } else setPreview(result);
    } catch (error) {
      if (submitted !== requested.current) return;
      setPreview(null);
      setError(error.message);
      if (error.status === 409) {
        try {
          const latest = await api.request("/reserves");
          setData(latest);
        } catch (refreshError) {
          setError(refreshError.message);
        }
      }
    } finally {
      setBusy(false);
    }
  }
  const describe = bill => [label(bill.home), bill.plan.category && label(bill.plan.category)];
  const { active, past: history } = reserveSections(data?.bills || [], data?.today || localDate(), query, describe);
  function billRow(bill, slot) {
    const meta = [monthLabel(bill.month), label(bill.home), bill.plan.category && label(bill.plan.category)].filter(Boolean);
    return <article className="reserve-row" key={bill.id}>
      <div className="reserve-main">
        <h3 id={`reserve-name-${slot}`}>{bill.plan.name}</h3>
        <small>
          {meta.join(" · ")}
          {(meta.length > 0 && (bill.payment || bill.plan.due)) && " · "}
          {bill.payment
            ? t("Paid")
            : bill.plan.due ? t("Due %1", formatReserveDate(bill.plan.due)) : ""}
        </small>
        {bill.plan.target && !bill.payment && <progress
          aria-label={t("Set aside")}
          value={Math.max(0, Math.min(Number(bill.funded), Number(bill.plan.target)))}
          max={Number(bill.plan.target)} />}
      </div>
      <strong className="amount">{bill.plan.target && !bill.payment
        ? t("%1 of %2 set aside", format(bill.funded), format(bill.plan.target))
        : t("%1 set aside", format(bill.funded))}</strong>
      <ActionMenu id={`reserve-menu-${slot}`} labelId={`reserve-name-${slot}`}>
        <button type="button" role="menuitem" onClick={() => open("update", bill)}>{t("Edit reserve")}</button>
        <button type="button" role="menuitem" onClick={() => open("fund", bill)}>{t("Set aside")}</button>
        {Number(bill.funded) > 0 && <button type="button" role="menuitem" onClick={() => open("free", bill)}>{t("Free Reserve")}</button>}
        {bill.payment && <button type="button" role="menuitem" onClick={() => onPayment(bill.payment)}>{t("Open transaction")}</button>}
        {bill.payments?.slice(1).map(id => <button key={id} type="button" role="menuitem" onClick={() => onPayment(id)}>{t("Open transaction")} #{id}</button>)}
      </ActionMenu>
    </article>;
  }
  return <section className="panel bill-reserves">
    <div className="panel-heading">
      <h2>{t("Reserves")}</h2>
      <div className="reserve-toolbar">
        <button className="secondary" onClick={() => onAllocate()}>{t("Set money aside")}</button>
        <button disabled={!data} onClick={() => open("create")}>{t("New reserve")}</button>
      </div>
    </div>
    {data?.bills.length > 0 && <input type="search" className="reserve-search" aria-label={t("Search")} placeholder={t("Search")}
      value={query} onChange={event => setQuery(event.target.value)} />}
    {error && !editor && <p role="alert">{error}</p>}
    {active.map((bill, index) => billRow(bill, `active-${index}`))}
    {data && !active.length && !query && <p>{t("No bills to fund.")}</p>}
    {legacyFunds.filter(fund => !data?.bills.some(bill => bill.account === fund.account)
      && (fund.display_name || fund.account).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map((fund, index) => <article className="reserve-row" key={fund.account}>
      <div className="reserve-main">
        <h3 id={`reserve-name-legacy-${index}`}>{fund.display_name || fund.account}</h3>
        <small>{label(fund.home)}</small>
      </div>
      <strong className="amount">{fund.balance.formatted}</strong>
      <ActionMenu id={`reserve-menu-legacy-${index}`} labelId={`reserve-name-legacy-${index}`}>
        <button type="button" role="menuitem" onClick={() => onAllocate(fund)}>{t("Set aside")}</button>
        <button type="button" role="menuitem" onClick={() => open("create", {
          home: fund.home, adopt: fund.account, plan: { name: fund.display_name || fund.account },
        })}>{t("Edit reserve")}</button>
      </ActionMenu>
    </article>)}
    {query ? history.map((bill, index) => billRow(bill, `history-${index}`)) : history.length > 0 && <details onToggle={event => setShowHistory(event.currentTarget.open)}>
      <summary>{t("History")}</summary>
      {showHistory && history.map((bill, index) => billRow(bill, `history-${index}`))}
    </details>}
    {editor && <dialog ref={dialog} className="bookkeeping-dialog" aria-labelledby="reserve-dialog-title" onCancel={event => {
      if (busy) event.preventDefault();
      else close();
    }}>
      <form className="bill-reserve-form" onSubmit={submit} onChange={() => { requested.current = null; setPreview(null); }}>
        <h2 id="reserve-dialog-title">{t(titles[action])}</h2>
        {entry && <p>{[entry.plan.name, monthLabel(entry.month)].filter(Boolean).join(" · ")}</p>}
        <fieldset className="bill-reserve-fields" disabled={busy}>
        {editingPlan && <>
          <label>{t("Name")}<input name="name" required defaultValue={entry?.plan?.name} autoFocus /></label>
          {action === "create" && <label>{t("Account")}<select name="home" required defaultValue={entry?.home} disabled={Boolean(entry?.adopt)}>
            {accounts.filter(a => a.kind === "money").map(a => <option key={a.account} value={a.account}>{label(a.account)}</option>)}
          </select></label>}
          <label>{t("Category")}<select name="category" defaultValue={entry?.plan?.category || ""}>
            <option value="">{t("None")}</option>
            {categoryOptions.map(a => <option key={a.account} value={a.account}>{label(a.account)}</option>)}
          </select></label>
          <label>{t("Target amount (optional)")}<input name="target" inputMode="decimal" defaultValue={entry?.plan?.target || ""} /></label>
          <label>{t("Due date (optional)")}<input name="due" type="date" defaultValue={entry?.plan?.due || ""} /></label>
        </>}
        {["fund", "free"].includes(action) && <label>{t("Date")}<input name="date" type="date" required defaultValue={localDate()} /></label>}
        {action === "fund" && <label>{t("Amount")}<input name="amount" required inputMode="decimal" autoFocus /></label>}
        {action === "free" && preview?.details?.released && <p>{t("Return %1 to free money.", preview.details.released.formatted)}</p>}
        </fieldset>
        {preview?.cash_on_hand && <p role="status">{t("Cash on Hand")} <strong>{preview.cash_on_hand.before.formatted} → {preview.cash_on_hand.after.formatted}</strong></p>}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={close}>{t("Cancel")}</button>
          <button disabled={busy}>{t(preview ? "Save" : "Review")}</button>
        </div>
      </form>
    </dialog>}
  </section>;
}
