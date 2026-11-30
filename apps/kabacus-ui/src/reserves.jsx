// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";

function localDate() {
  return new Date().toLocaleDateString("sv-SE");
}

const titles = {
  create: "New reserve", update: "Edit reserve", delete: "Stop recurring reserve",
  fund: "Set aside", pay: "Record payment", free: "Free Reserve",
};

export function Reserves({ api, accounts, legacyFunds, revision, onSaved, onPayment, onAllocate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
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
  const [transactions, setTransactions] = useState([]);
  const requested = useRef(null);
  useEffect(() => {
    if (editor?.action !== "pay") return;
    const controller = new AbortController();
    api.request("/transactions", { signal: controller.signal }).then(setTransactions).catch(() => {});
    return () => controller.abort();
  }, [api, editor]);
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
        due: fields.due || null, monthly: Boolean(fields.monthly) || Boolean(entry?.plan?.monthly),
      };
    } else if (action !== "delete") {
      operation.date = fields.date || localDate();
      operation.amount = fields.amount;
      operation.category = fields.category;
      operation.card = fields.card || null;
      operation.transaction = fields.transaction ? Number(fields.transaction) : null;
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
      setPreview(null);
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }
  const active = data?.bills.filter(bill => !bill.payment || Number(bill.funded) !== 0) || [];
  const history = data?.bills.filter(bill => bill.payment && Number(bill.funded) === 0) || [];
  function billRow(bill) {
    const overdue = !bill.payment && bill.plan.due && bill.plan.due < localDate();
    return <article className="list-row bill-reserve" key={bill.id}>
      <div>
        <h3>{bill.plan.name}</h3>
        <small>{[bill.month?.slice(0, 7), label(bill.home), bill.plan.category && label(bill.plan.category)].filter(Boolean).join(" · ")}</small>
        <div className={overdue ? "attention" : ""}>{bill.payment
          ? <button type="button" className="quiet" onClick={() => onPayment(bill)}>{t("Paid")}</button>
          : bill.plan.due ? t("Due %1", bill.plan.due) : ""}</div>
      </div>
      <div className="bill-reserve-amount">
        <strong>{bill.plan.target && !bill.payment
          ? t("%1 of %2 set aside", format(bill.funded), format(bill.plan.target))
          : t("%1 set aside", format(bill.funded))}</strong>
        {bill.plan.target && !bill.payment && <progress
          aria-label={t("Set aside")}
          value={Math.max(0, Math.min(Number(bill.funded), Number(bill.plan.target)))}
          max={Number(bill.plan.target)} />}
      </div>
      <div className="bill-reserve-actions">
        {!bill.payment && <>
          <button className="secondary" onClick={() => open("fund", bill)}>{t("Set aside")}</button>
          <button onClick={() => open("pay", bill)}>{t("Record payment")}</button>
        </>}
        {Number(bill.funded) > 0 && <button className="secondary" onClick={() => open("free", bill)}>{t("Free Reserve")}</button>}
      </div>
    </article>;
  }
  return <section className="panel bill-reserves">
    <div className="panel-heading">
      <h2>{t("Reserves")}</h2>
      <div className="bill-reserve-actions">
        <button className="secondary" onClick={() => onAllocate()}>{t("Set money aside")}</button>
        <button disabled={!data} onClick={() => open("create")}>{t("New reserve")}</button>
      </div>
    </div>
    {error && !editor && <p role="alert">{error}</p>}
    {active.map(billRow)}
    {data && !active.length && <p>{t("No bills to fund.")}</p>}
    {legacyFunds.filter(fund => !data?.bills.some(bill => bill.account === fund.account)).map(fund => <div className="list-row" key={fund.account}>
      <div><h3>{fund.display_name || fund.account}</h3><small>{label(fund.home)}</small></div>
      <strong>{fund.balance.formatted}</strong>
      <div className="bill-reserve-actions">
        <button className="secondary" onClick={() => onAllocate(fund)}>{t("Set aside")}</button>
        <button className="secondary" onClick={() => open("create", {
          home: fund.home, adopt: fund.account, plan: { name: fund.display_name || fund.account },
        })}>{t("Edit reserve")}</button>
      </div>
    </div>)}
    {data?.schedules.length > 0 && <details>
      <summary>{t("Manage reserves")}</summary>
      {data.schedules.map(([home, schedule]) => <div className="list-row" key={schedule.id}>
        <div><h3>{schedule.plan.name}</h3><small>{label(home)}{schedule.plan.monthly && ` · ${t("Monthly")}`}</small></div>
        <div className="bill-reserve-actions">
          <button className="secondary" onClick={() => open("update", { ...schedule, home })}>{t("Edit")}</button>
          {schedule.plan.monthly && <button className="secondary" onClick={() => open("delete", schedule)}>{t("Stop recurring reserve")}</button>}
        </div>
      </div>)}
    </details>}
    {history.length > 0 && <details onToggle={event => setShowHistory(event.currentTarget.open)}>
      <summary>{t("History")}</summary>
      {showHistory && history.map(billRow)}
    </details>}
    {editor && <dialog ref={dialog} className="bookkeeping-dialog" onCancel={close}>
      <form className="bill-reserve-form" onSubmit={submit} onChange={() => { requested.current = null; setPreview(null); }}>
        <h2>{t(titles[action])}</h2>
        {entry && <p>{entry.plan.name}</p>}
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
          {action === "create" && !entry?.adopt && <label><input type="checkbox" name="monthly" /> {t("Repeat monthly")}</label>}
        </>}
        {["fund", "pay", "free"].includes(action) && <label>{t("Date")}<input name="date" type="date" required defaultValue={localDate()} /></label>}
        {["fund", "pay"].includes(action) && <label>{t("Amount")}<input name="amount" required inputMode="decimal" autoFocus /></label>}
        {action === "free" && <p>{t("Return %1 to free money.", format(entry.funded))}</p>}
        {action === "pay" && <>
          <label>{t("Category")}<select name="category" required defaultValue={entry.plan.category || ""}>
            <option value="">{t("Category")}</option>
            {categoryOptions.map(a => <option key={a.account} value={a.account}>{label(a.account)}</option>)}
          </select></label>
          <label>{t("Paid with")}<select name="card"><option value="">{label(entry.home)}</option>
            {accounts.filter(a => a.kind === "revolving-debt").map(a => <option key={a.account} value={a.account}>{label(a.account)}</option>)}
          </select></label>
          <label>{t("Link existing payment")}<select name="transaction" onChange={event => {
            const form = event.currentTarget.form;
            const tx = transactions.find(tx => String(tx.id) === event.target.value);
            const posting = tx?.postings.find(p => p.account === entry.home || accounts.some(a => a.account === p.account && a.kind === "revolving-debt"));
            if (posting) {
              form.elements.date.value = tx.date;
              form.elements.amount.value = posting.amount.exact.replace(/^-/, "");
              form.elements.card.value = posting.account === entry.home ? "" : posting.account;
            }
          }}>
            <option value="">{t("None")}</option>
            {transactions.filter(tx => tx.postings.some(p => p.amount.exact.startsWith("-") && (p.account === entry.home || accounts.some(a => a.account === p.account && a.kind === "revolving-debt")))).map(tx =>
              <option key={tx.id} value={tx.id}>{tx.date} · {tx.description}</option>)}
          </select></label>
        </>}
        {preview?.cash_on_hand && <p role="status">{t("Cash on Hand")} <strong>{preview.cash_on_hand.before.formatted} → {preview.cash_on_hand.after.formatted}</strong></p>}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={close}>{t("Cancel")}</button>
          <button disabled={busy}>{t(preview ? "Save" : "Review")}</button>
        </div>
      </form>
    </dialog>}
  </section>;
}
