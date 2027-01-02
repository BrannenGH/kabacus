// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useEffect, useRef, useState } from "react";
import { formatReserveAmount } from "./amount-format";
import { t } from "./i18n";
import { reserveSections } from "./reserve-list";
import { AccountWorkspace, WorkspaceActions } from "./account-workspace";
import { Amount } from "./amount";
import { Icon } from "./navigation";
import { useDialogHistory } from "./phone-history";

function localDate() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function formatReserveDate(date, options = { dateStyle: "medium" }) {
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
  create: "New satchel", update: "Edit satchel",
  fund: "Set aside", free: "Return to pocket",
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

export function DuplicateDetails({ group, expanded = true }) {
  return <div role="status">
    <strong>{t("Possible duplicate")}</strong>
    <div>{group.name} · {group.home} · {t("Due %1", formatReserveDate(group.due))}</div>
    {expanded && group.items.map((item, i) => <div className="duplicate-item" key={group.ids[i]}>
      <span>{t(item.recurring ? "Recurring" : "One-time")}</span><strong>{item.amount}</strong>
    </div>)}
  </div>;
}

export function keepLabel(group) {
  return t(group.ids.length === 2 ? "Keep both" : "Keep all");
}

function SatchelActions({ toolbar, canFund, canCreate, onFund, onCreate }) {
  const ref = useRef(null);
  React.useLayoutEffect(() => {
    const row = ref.current;
    const fit = () => {
      row.classList.remove("compact");
      row.classList.toggle("compact", row.scrollWidth > row.clientWidth);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    document.fonts.addEventListener("loadingdone", fit);
    fit();
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [toolbar]);
  return <WorkspaceActions toolbar={toolbar} rowRef={ref}>
    <button className="secondary" disabled={!canFund} onClick={onFund} title={t("Put money in a satchel")}>
      <span>{t("Put money in a satchel")}</span><span>{t("Put In")}</span>
    </button>
    <button disabled={!canCreate} onClick={onCreate} title={t("Make a new satchel")}>
      <span>{t("Make a new satchel")}</span><span>{t("New")}</span>
    </button>
  </WorkspaceActions>;
}

export function Reserves({ api, accounts, cash, revision, onSaved, onPayment, onAllocate, onCredit, phone, account, onAccount, toolbar }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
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
    setDirty(false);
    setEditor({ action, entry });
  };
  const close = () => {
    requested.current = null;
    setError("");
    setDirty(false);
    setEditor(null);
  };
  useDialogHistory({ active: !!editor, onClose: close, preview, setPreview, dirty, busy });
  const label = account => accounts.find(a => a.account === account)?.display_name || account;
  const categoryOptions = accounts.filter(a => a.kind === "expense");
  const format = amount => formatReserveAmount(amount, data?.commodity);
  const { action, entry } = editor || {};
  const editingPlan = action === "create" || action === "update";
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const operation = { action, id: entry?.id };
    if (editingPlan) {
      operation.home = entry?.adopt ? entry.home : fields.home;
      operation.adopt = entry?.adopt || null;
      if (action === "create") operation.keep = true;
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
  const homes = new Map(cash.homes.map(item => [item.account, item]));
  const bankEntries = accounts.filter(item => item.kind === "money").map(item => ({
    account: item.account, label: label(item.account), amounts: [homes.get(item.account)?.free].filter(Boolean),
    note: t("In your pocket"), group: "Bank & cash",
  }));
  const entries = [...bankEntries, ...cash.cards.map(card => ({
    account: card.card, label: card.display_name || card.card,
    amounts: [card.difference].filter(Boolean), note: t("Still needed"), group: "Credit", card,
  }))];
  const change = cash.change?.cash_on_hand;
  const signedChange = change && `${!change.exact.startsWith("-") && /[1-9]/.test(change.exact) ? "+" : ""}${change.formatted}`;
  const home = phone ? account : entries.find(item => item.account === account)?.account || entries[0]?.account;
  const current = entries.find(item => item.account === home);
  const balance = homes.get(home);
  const bills = (data?.bills || []).filter(bill => !home || bill.home === home);
  const { active, past: history } = reserveSections(bills, data?.today || localDate(), query, describe);
  const needle = query.trim().toLocaleLowerCase();
  const planless = cash.funds.filter(fund => (!home || fund.home === home) && !bills.some(bill => bill.account === fund.account)
    && [fund.display_name || fund.account, label(fund.home)].some(text =>
      text.toLocaleLowerCase().includes(needle)));
  // Without a plan a fund has no due date: an empty one waits in History.
  const emptyFund = fund => /^[-+]?0(?:\.0+)?$/.test(fund.balance.exact);
  const pastFunds = planless.filter(emptyFund).length;
  const funds = planless.filter(fund => !emptyFund(fund) || showHistory || query);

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
        <button type="button" role="menuitem" onClick={() => open("update", bill)}>{t("Edit satchel")}</button>
        <button type="button" role="menuitem" onClick={() => open("fund", bill)}>{t("Set aside")}</button>
        {Number(bill.funded) > 0 && <button type="button" role="menuitem" onClick={() => open("free", bill)}>{t("Return to pocket")}</button>}
        {bill.payment && <button type="button" role="menuitem" onClick={() => onPayment(bill.payment)}>{t("Open transaction")}</button>}
        {bill.payments?.slice(1).map(id => <button key={id} type="button" role="menuitem" onClick={() => onPayment(id)}>{t("Open transaction")} #{id}</button>)}
      </ActionMenu>
    </article>;
  }
  return <>
    <SatchelActions toolbar={toolbar} canFund={!current?.card} canCreate={data && bankEntries.length && !current?.card}
      onFund={() => onAllocate(current ? { home } : null)}
      onCreate={() => open("create", current ? { home, plan: {} } : null)} />
    {error && !editor && <p role="alert">{error}</p>}
    {change && <p className="list-row">
      <span>{t("Change in unassigned money")}</span>
      <span>{t("%1 since %2", signedChange, cash.change.compare_to)}</span>
    </p>}
    <AccountWorkspace phone={phone} selected={home} entries={entries} onSelect={next => {
      setQuery("");
      setShowHistory(false);
      onAccount(next);
    }}>
      <section key={home} className="panel bill-reserves account-workspace-detail">
        {(!phone || balance) && <div className="panel-heading">
          <div>
            {!phone && <h2>{current?.label || t("Satchels")}</h2>}
            {balance && <p>{t("In your pocket")} <Amount value={balance.free} /> · {t("%1 set aside", balance.funds.formatted)}</p>}
          </div>
        </div>}
        {current?.card ? <div className="reserve-card-detail">
          <p>{t("Set Aside for Credit Card Payments")} <Amount value={current.card.reserve_balance} /></p>
          <p>{t("Still needed")} <Amount value={current.card.difference} /></p>
          <button className="secondary" onClick={onCredit}>{t("Credit")} <Icon name="Forward" /></button>
        </div> : <>
          <input type="search" className="reserve-search" aria-label={t("Search")} placeholder={t("Search")}
            value={query} onChange={event => setQuery(event.target.value)} />
          {active.map((bill, index) => billRow(bill, `active-${index}`))}
          {data && !active.length && !funds.length && !history.length && <p className="empty">{t("No bills to fund.")}</p>}
          {funds.map((fund, index) => <article className="reserve-row" key={fund.account}>
            <div className="reserve-main">
              <h3 id={`reserve-name-legacy-${index}`}>{fund.display_name || fund.account}</h3>
              <small>{label(fund.home)}</small>
            </div>
            <strong className="amount">{fund.balance.formatted}</strong>
            <ActionMenu id={`reserve-menu-legacy-${index}`} labelId={`reserve-name-legacy-${index}`}>
              <button type="button" role="menuitem" onClick={() => onAllocate(fund)}>{t("Set aside")}</button>
              <button type="button" role="menuitem" onClick={() => open("create", {
                home: fund.home, adopt: fund.account, plan: { name: fund.display_name || fund.account },
              })}>{t("Edit satchel")}</button>
            </ActionMenu>
          </article>)}
          {query ? history.map((bill, index) => billRow(bill, `history-${index}`)) : history.length + pastFunds > 0 && <details onToggle={event => setShowHistory(event.currentTarget.open)}>
            <summary>{t("History")}</summary>
            {showHistory && history.map((bill, index) => billRow(bill, `history-${index}`))}
          </details>}
        </>}
      </section>
    </AccountWorkspace>
    {editor && <dialog ref={dialog} className="bookkeeping-dialog" aria-labelledby="reserve-dialog-title" onCancel={event => {
      if (busy) event.preventDefault();
      else close();
    }}>
      <form className="bill-reserve-form" data-dirty={dirty} onSubmit={submit}
        onChange={() => { requested.current = null; setPreview(null); setDirty(true); }}>
        <h2 id="reserve-dialog-title">{t(titles[action])}</h2>
        {entry?.plan.name && <p>{[entry.plan.name, monthLabel(entry.month)].filter(Boolean).join(" · ")}</p>}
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
        {action === "free" && preview?.details?.released && <p>{t("Return %1 to your pocket.", preview.details.released.formatted)}</p>}
        </fieldset>
        {preview?.details?.duplicate && <DuplicateDetails group={preview.details.duplicate} />}
        {preview?.cash_on_hand && <p role="status">{t("Cash on Hand")} <strong>{preview.cash_on_hand.before.formatted} → {preview.cash_on_hand.after.formatted}</strong></p>}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={close}>{t("Cancel")}</button>
          <button disabled={busy}>{preview?.details?.duplicate ? keepLabel(preview.details.duplicate) : t(preview ? "Save" : "Review")}</button>
        </div>
      </form>
    </dialog>}
  </>;
}
