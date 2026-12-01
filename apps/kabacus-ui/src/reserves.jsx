// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useEffect, useMemo, useRef, useState } from "react";
import { t } from "./i18n";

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

function withoutTrailingZeros(exact) {
  return exact.includes(".") ? exact.replace(/0+$/, "").replace(/\.$/, "") : exact;
}

function paymentOptions(transactions, accounts, bills, home) {
  const linked = new Set(bills.map(bill => String(bill.payment)));
  const kinds = new Map(accounts.map(account => [account.account, account.kind]));
  return transactions.flatMap(tx => {
    if (linked.has(String(tx.id)) || tx.tags?.some(([key]) => key === "kabacus-reserve-payment")) return [];
    const debit = tx.postings.find(p => p.amount.exact.startsWith("-")
      && (p.account === home || kinds.get(p.account) === "revolving-debt"));
    if (!debit) return [];
    const expense = tx.postings.find(p => kinds.get(p.account) === "expense"
      && p.amount.commodity === debit.amount.commodity
      && withoutTrailingZeros(p.amount.exact) === withoutTrailingZeros(debit.amount.exact.slice(1)));
    if (!expense || tx.postings.length !== (debit.account === home ? 2 : 4)) return [];
    return [{ tx, debit, expense }];
  }).sort((a, b) => b.tx.date.localeCompare(a.tx.date));
}

const titles = {
  create: "New reserve", update: "Edit reserve",
  fund: "Set aside", pay: "Record payment", free: "Free Reserve",
};

export function Reserves({ api, accounts, transactions, legacyFunds, revision, onSaved, onPayment, onAllocate }) {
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
  const requested = useRef(null);
  const [transaction, setTransaction] = useState("");
  const [paymentQuery, setPaymentQuery] = useState("");
  const open = (action, entry = null) => {
    setError("");
    setPreview(null);
    setTransaction("");
    setPaymentQuery("");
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
  const options = useMemo(
    () => (action === "pay" && data ? paymentOptions(transactions, accounts, data.bills, entry.home) : []),
    [action, data, transactions, accounts, entry],
  );
  // A few thousand ordinary payments cannot be a single select. Eight matches
  // stay reachable through the search, and a short list is unchanged.
  const shown = useMemo(() => {
    if (options.length <= 8) return options;
    const query = paymentQuery.trim().toLowerCase();
    const matches = (query
      ? options.filter(({ tx }) => `${tx.date} ${tx.payee} ${tx.memo}`.toLowerCase().includes(query))
      : options).slice(0, 8);
    const selected = options.find(option => String(option.tx.id) === transaction);
    if (selected && !matches.includes(selected)) matches.push(selected);
    return matches;
  }, [options, paymentQuery, transaction]);
  const linked = options.find(option => String(option.tx.id) === transaction);
  const editingPlan = action === "create" || action === "update";
  async function submit(event) {
    event.preventDefault();
    if (transaction && !linked) {
      setError(t("The books changed while you were editing. Review again."));
      return;
    }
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
      operation.date = linked?.tx.date || fields.date || localDate();
      operation.amount = linked?.debit.amount.exact.slice(1) || fields.amount;
      operation.category = linked?.expense.account || fields.category;
      const source = linked?.debit.account || fields.card;
      operation.card = source && source !== entry?.home ? source : null;
      operation.transaction = linked?.tx.id ?? null;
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
  const active = (data?.bills.filter(bill => !bill.payment || Number(bill.funded) !== 0) || [])
    .sort((a, b) => {
      const aDate = a.plan.due || a.month;
      const bDate = b.plan.due || b.month;
      return Number(!aDate) - Number(!bDate) || (aDate || "").localeCompare(bDate || "");
    });
  const history = (data?.bills.filter(bill => bill.payment && Number(bill.funded) === 0) || [])
    .sort((a, b) => (b.month || b.plan.due || "").localeCompare(a.month || a.plan.due || ""));
  function billRow(bill) {
    const overdue = !bill.payment && bill.plan.due && bill.plan.due < (data?.today || localDate());
    return <article className="list-row bill-reserve" key={bill.id}>
      <div>
        <h3>{bill.plan.name}</h3>
        <small>{[monthLabel(bill.month), label(bill.home), bill.plan.category && label(bill.plan.category)].filter(Boolean).join(" · ")}</small>
        <div className={overdue ? "attention" : ""}>{bill.payment
          ? <>{t("Paid")} · <button type="button" className="quiet" onClick={() => onPayment(bill.payment)}>{t("Open transaction")}</button>{bill.payments?.slice(1).map(id => <button key={id} type="button" className="quiet" onClick={() => onPayment(id)}>{t("Open transaction")} #{id}</button>)}</>
          : bill.plan.due ? <>{overdue && <strong>{t("Overdue")} · </strong>}{t("Due %1", formatReserveDate(bill.plan.due))}</> : ""}</div>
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
        <button className="secondary" onClick={() => open("update", bill)}>{t("Edit reserve")}</button>
        <>
          <button className="secondary" onClick={() => open("fund", bill)}>{t("Set aside")}</button>
          <button onClick={() => open("pay", bill)}>{t("Record payment")}</button>
        </>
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
    {history.length > 0 && <details onToggle={event => setShowHistory(event.currentTarget.open)}>
      <summary>{t("History")}</summary>
      {showHistory && history.map(billRow)}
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
        {["fund", "pay", "free"].includes(action) && <label>{t("Date")}{linked
          ? <input name="date" type="date" value={linked.tx.date} readOnly />
          : <input name="date" type="date" required defaultValue={localDate()} />}</label>}
        {["fund", "pay"].includes(action) && <label>{t("Amount")}{linked
          ? <input name="amount" value={linked.debit.amount.exact.slice(1)} readOnly />
          : <input name="amount" required inputMode="decimal" autoFocus />}</label>}
        {action === "free" && preview?.details?.released && <p>{t("Return %1 to free money.", preview.details.released.formatted)}</p>}
        {action === "pay" && <>
          <label>{t("Category")}<select name="category" required disabled={!!linked} key={linked?.tx.id || "manual"} defaultValue={linked?.expense.account || entry.plan.category || ""}>
            <option value="">{t("Category")}</option>
            {categoryOptions.map(a => <option key={a.account} value={a.account}>{label(a.account)}</option>)}
          </select></label>
          <label>{t("Paid with")}<select name="card" disabled={!!linked} key={linked?.tx.id || "manual"}
            defaultValue={linked?.debit.account === entry.home ? "" : linked?.debit.account || ""}><option value="">{label(entry.home)}</option>
            {accounts.filter(a => a.kind === "revolving-debt").map(a => <option key={a.account} value={a.account}>{label(a.account)}</option>)}
          </select></label>
          {options.length > 8 && <label>{t("Search")}<input name="payment-search" type="search" value={paymentQuery} autoComplete="off" spellCheck={false} onChange={event => setPaymentQuery(event.target.value)} /></label>}
          <label>{t("Link existing payment")}<select name="transaction" value={transaction}
            onChange={event => setTransaction(event.target.value)}>
            <option value="">{t("None")}</option>
            {shown.map(({ tx }) => <option key={tx.id} value={tx.id}>
              {formatReserveDate(tx.date)} · {tx.payee} {tx.memo}
            </option>)}
          </select></label>
        </>}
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
