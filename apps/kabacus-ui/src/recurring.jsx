// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";
import { AccountWorkspace, WorkspaceActions } from "./account-workspace";
import { useDialogHistory } from "./phone-history";

const periods = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly", specific_dates: "Specific dates" };
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const statuses = { active: "Active", paused: "Creation paused", ended: "Ended" };

function summary(rule) {
  switch (rule.type) {
    case "daily": return t("Every %1 days", rule.interval);
    case "weekly": return t("Every %1 weeks on %2", rule.interval, rule.weekdays.map(day => t(weekdays[day])).join(", "));
    case "yearly": return t("Every %1 years on %2", rule.interval, `${rule.month}/${rule.day}`);
    case "specific_dates": return rule.dates.join(", ");
    case "monthly": {
      const day = rule.day.type === "last" ? t("Last day") : rule.day.type === "ordinal"
        ? t("Week %1, %2", rule.day.ordinal, t(weekdays[rule.day.weekday])) : t("Day %1", rule.day.day);
      return t("Every %1 months on %2", rule.interval, day);
    }
  }
}

function definition(form, period, dayType, endType) {
  const data = new FormData(form);
  const value = name => data.get(name);
  const number = name => Number(value(name));
  let rule = { type: period, interval: number("interval") };
  if (period === "weekly") rule.weekdays = data.getAll("weekdays").map(Number);
  if (period === "monthly") {
    rule.day = { type: dayType };
    if (dayType === "numbered") rule.day.day = number("day");
    if (dayType === "ordinal") Object.assign(rule.day, { ordinal: number("ordinal"), weekday: number("weekday") });
  }
  if (period === "yearly") Object.assign(rule, { month: number("month"), day: number("day") });
  if (period === "specific_dates") rule = { type: period, dates: value("dates").trim().split(/[\s,]+/).filter(Boolean) };
  const end = endType === "date" ? { type: "date", due: value("endDate") }
    : endType === "count" ? { type: "count", occurrences: number("count") } : null;
  return { name: value("name"), reserve_name: value("reserveName"), home: value("home"),
    category: value("category") || null, target: value("target") || null, first_due: value("firstDue"), rule, end };
}

export function Recurring({ api, accounts, revision, onSaved, phone, account, onAccount, toolbar, commodity }) {
  const [data, setData] = useState(null);
  const [editor, setEditor] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api.request("/recurring", { signal: controller.signal }).then(setData).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [api, revision]);
  const homes = accounts.filter(item => item.kind === "money");
  const entries = homes.map(item => ({ account: item.account, label: item.display_name || item.account,
    amounts: item.balance_inclusive || item.balances, group: "Bank & cash" }));
  const home = phone ? account : homes.find(item => item.account === account)?.account
    || data?.schedules[0]?.definition.home || homes[0]?.account;
  const current = entries.find(entry => entry.account === home);
  const items = (data?.schedules || []).filter(item => !home || item.definition.home === home);
  const needle = query.trim().toLocaleLowerCase();
  const visible = items.filter(item => item.definition.name.toLocaleLowerCase().includes(needle));
  const open = next => { setError(""); setEditor(next); };
  return <>
    <WorkspaceActions toolbar={toolbar}>
      <button disabled={!data || !homes.length} onClick={() => open({ action: "create", home })}>{t("New schedule")}</button>
    </WorkspaceActions>
    {error && <p role="alert">{error}</p>}
    <AccountWorkspace phone={phone} selected={home} entries={entries} onSelect={next => {
      setQuery("");
      onAccount(next);
    }}>
      <section className="panel bill-reserves account-workspace-detail">
        {!phone && <div className="panel-heading"><h2>{current?.label || t("Recurring")}</h2></div>}
        <input type="search" className="reserve-search" aria-label={t("Search")} placeholder={t("Search")}
          value={query} onChange={event => setQuery(event.target.value)} />
        {visible.map(item => <article className="list-row bill-reserve" key={item.id}>
          <div>
            <h3>{item.definition.name}</h3>
            <p>{summary(item.definition.rule)}</p>
            {item.definition.target && <p className="amount">{item.definition.target} {commodity}</p>}
            <small>{item.next_creation ? t("Next creation %1", item.next_creation) : t(statuses[item.status])}</small>
          </div>
          <div className="bill-reserve-actions">
            <label><input type="checkbox" role="switch" checked={item.active} disabled={item.status === "ended"}
              onChange={event => open({ action: "set_active", item, active: event.target.checked })} /> {t("Active")}</label>
            <button className="secondary" onClick={() => open({ action: "update", item })}>{t("Edit")}</button>
          </div>
        </article>)}
      </section>
    </AccountWorkspace>
    {editor && <ScheduleEditor api={api} accounts={accounts} editor={editor} head={data.head}
      close={() => setEditor(null)} saved={result => {
        const item = result.details.schedule;
        setData({ head: result.head, schedules: [...data.schedules.filter(old => old.id !== item.id), item]
          .sort((a, b) => a.definition.name.localeCompare(b.definition.name)) });
        setEditor(null);
        onSaved();
      }} />}
  </>;
}

function ScheduleEditor({ api, accounts, editor, head, close, saved }) {
  const { action, item, active, home } = editor;
  const current = item?.definition;
  const [period, setPeriod] = useState(current?.rule.type || "monthly");
  const [dayType, setDayType] = useState(current?.rule.day?.type || "numbered");
  const [endType, setEndType] = useState(current?.end?.type || "");
  const [preview, setPreview] = useState(null);
  const [reviewHead, setReviewHead] = useState(head);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  useDialogHistory({ onClose: close, preview, setPreview, dirty, busy });
  const toggling = action === "set_active";
  async function submit(event) {
    event.preventDefault();
    const operation = { action, id: item?.id };
    if (toggling) operation.active = active;
    else {
      operation.definition = definition(event.currentTarget, period, dayType, endType);
      if (action === "create") operation.active = new FormData(event.currentTarget).has("active");
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.request("/recurring", { method: "POST", head: preview?.head || reviewHead,
        body: { ...operation, dry_run: !preview } });
      if (preview) saved(result);
      else setPreview(result);
    } catch (failure) {
      setError(failure.message);
      setPreview(null);
      if (failure.status === 409) {
        const latest = await api.request("/recurring").catch(() => null);
        if (latest) setReviewHead(latest.head);
      }
    } finally {
      setBusy(false);
    }
  }
  const numberField = (label, name, max, initial = 1) => <label>{t(label)}
    <input type="number" min="1" max={max} required name={name} defaultValue={initial} /></label>;
  return <dialog ref={dialog} className="bookkeeping-dialog" aria-labelledby="schedule-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2 id="schedule-editor-title">{t(toggling ? (active ? "Resume schedule" : "Pause schedule")
      : action === "update" ? "Edit schedule" : "New schedule")}</h2>
    <form className="bill-reserve-form" data-dirty={dirty} onSubmit={submit}
      onChange={() => { setPreview(null); setDirty(true); }}>
      {toggling ? <p>{current.name}</p> : <fieldset disabled={busy}>
        <label>{t("Name")}<input name="name" required defaultValue={current?.name} /></label>
        <label>{t("Reserve name")}<input name="reserveName" required defaultValue={current?.reserve_name} /></label>
        <label>{t("Account")}<select name="home" defaultValue={current?.home || home}>
          {accounts.filter(account => account.kind === "money").map(account => <option key={account.account} value={account.account}>{account.display_name || account.account}</option>)}
        </select></label>
        <label>{t("Category")}<select name="category" defaultValue={current?.category || ""}>
          <option value="">{t("None")}</option>
          {accounts.filter(account => account.kind === "expense").map(account => <option key={account.account} value={account.account}>{account.display_name || account.account}</option>)}
        </select></label>
        <label>{t("Target amount (optional)")}<input name="target" inputMode="decimal" defaultValue={current?.target} /></label>
        <label>{t("First due date")}<input type="date" name="firstDue" required defaultValue={current?.first_due} /></label>
        <label>{t("Repeat rule")}<select value={period} onChange={event => setPeriod(event.target.value)}>
          {Object.entries(periods).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></label>
        {period !== "specific_dates" && numberField("Interval", "interval", 4294967295, current?.rule.interval)}
        {period === "weekly" && <fieldset><legend>{t("Weekdays")}</legend>
          {weekdays.map((name, index) => <label key={name}><input type="checkbox" name="weekdays"
            value={index} defaultChecked={current?.rule.weekdays?.includes(index)} /> {t(name)}</label>)}
        </fieldset>}
        {period === "monthly" && <label>{t("Day")}<select value={dayType} onChange={event => setDayType(event.target.value)}>
          <option value="numbered">{t("Numbered day")}</option><option value="last">{t("Last day")}</option><option value="ordinal">{t("Ordinal weekday")}</option>
        </select></label>}
        {period === "monthly" && dayType === "ordinal" && <>
          {numberField("Week", "ordinal", 5, current?.rule.day?.ordinal)}
          <label>{t("Weekday")}<select name="weekday" defaultValue={current?.rule.day?.weekday}>
            {weekdays.map((name, index) => <option key={name} value={index}>{t(name)}</option>)}
          </select></label>
        </>}
        {period === "yearly" && numberField("Month", "month", 12, current?.rule.month)}
        {(period === "yearly" || (period === "monthly" && dayType === "numbered"))
          && numberField("Day", "day", 31, period === "yearly" && current?.rule.type === "yearly" ? current.rule.day : current?.rule.day?.day)}
        {period === "specific_dates" && <label>{t("Specific dates (YYYY-MM-DD)")}
          <textarea name="dates" required defaultValue={current?.rule.dates?.join("\n")} /></label>}
        <label>{t("End condition")}<select value={endType} onChange={event => setEndType(event.target.value)}>
          <option value="">{t("None")}</option><option value="date">{t("End date")}</option><option value="count">{t("Occurrences")}</option>
        </select></label>
        {endType === "date" && <label>{t("End date")}<input type="date" name="endDate" required defaultValue={current?.end?.due} /></label>}
        {endType === "count" && numberField("Occurrences", "count", 4294967295, current?.end?.occurrences)}
        {action === "create" && <label><input type="checkbox" name="active" defaultChecked /> {t("Active")}</label>}
      </fieldset>}
      {preview && <p role="status">{preview.details.due_dates.length
        ? t("Upcoming due dates %1", preview.details.due_dates.join(", ")) : t("Ended")}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="bill-reserve-actions">
        <button type="button" className="secondary" disabled={busy} onClick={close}>{t("Cancel")}</button>
        <button disabled={busy}>{t(preview ? "Save" : "Review")}</button>
      </div>
    </form>
  </dialog>;
}
