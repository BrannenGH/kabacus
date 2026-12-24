// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import { t } from "./i18n";
import { ImportReview, decisionList } from "./statement-import";
import { suggestCategories, useAiSettings } from "./assistant";
import { useDialogHistory } from "./phone-history";

function bankError(error) {
  return error.code === "simplefin_payment"
    ? t("Your SimpleFIN account is not paid. Kabacus can get bank transactions only from a paid SimpleFIN account.")
    : error.message;
}

const newAccountPrefixes = { money: "assets:bank:", "revolving-debt": "liabilities:credit-card:" };

export function BankConnections({ data, api, status, automaticProblem, startSetup, onChanged, onSync, local }) {
  const [token, setToken] = useState("");
  const [confirmed, setConfirmed] = useState(null);
  const [remote, setRemote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState(!!startSetup);
  const [newAccount, setNewAccount] = useState(null);
  const helpLink = useRef(null);
  const setupButton = useRef(null);
  const restoreSetupFocus = useRef(false);
  useEffect(() => {
    if (editing) helpLink.current?.focus();
    else if (restoreSetupFocus.current) {
      restoreSetupFocus.current = false;
      setupButton.current?.focus();
    }
  }, [editing]);
  function cancelSetup() {
    restoreSetupFocus.current = true;
    setEditing(false);
    setToken("");
    setConfirmed(null);
    setProblem("");
  }
  const targets = data.accounts.filter(account => !account.synthetic && ["money", "revolving-debt"].includes(account.kind));
  async function perform(run, onError) {
    setNotice(""); setProblem(""); setBusy(true);
    try { await run(); }
    catch (error) {
      if (!onError?.(error)) setProblem(bankError(error));
      onChanged();
    }
    finally { setBusy(false); }
  }
  async function connect(dry_run) {
    await perform(async () => {
      const reply = await api.request("/simplefin/connection", { method: "PUT", body: { token, dry_run, replace: !dry_run && !!confirmed?.connected } });
      if (dry_run) setConfirmed(reply);
      else {
        setRemote(reply); setNewAccount(null); setToken(""); setConfirmed(null); setEditing(false);
        onChanged();
      }
    }, error => {
      if (!dry_run && error.code === "simplefin_connected") {
        setConfirmed({ ...confirmed, connected: true });
        return true;
      }
      if (!dry_run && error.code === "simplefin_payment") {
        setRemote(null); setNewAccount(null);
        setToken(""); setConfirmed(null); setEditing(false);
      }
      return false;
    });
  }
  async function link(account, target, create) {
    await perform(async () => {
      const current = await api.request("/version");
      await api.request(`/accounts/${encodeURIComponent(target || account.linked)}/simplefin-link`, { method: "PUT", head: current.head, body: { remote: target ? { conn_id: account.conn_id, id: account.id } : null, ...(create && { create }) } });
      setRemote(previous => ({ ...previous, accounts: previous.accounts.map(candidate => candidate.id === account.id && candidate.conn_id === account.conn_id ? { ...candidate, linked: target || null } : candidate) }));
      setNewAccount(null);
      onChanged();
    });
  }
  const occupied = new Set([...(remote?.other_links || []), ...(remote?.accounts || []).map(account => account.linked)]);
  const groups = remote?.connections || [];
  function accountName(target) { return targets.find(item => item.account === target)?.display_name || target; }
  return <section className="bank-connections" aria-labelledby="bank-connections-title">
    <h2 id="bank-connections-title">{t("Bank connections")}</h2>
    {status && !local && (status.connected || editing) && <h3>{t("Your bank connection")}</h3>}
    {(problem || automaticProblem) && <p role="alert" className="banner error">{problem || t(automaticProblem)}</p>}
    {notice && <p role="status">{notice}</p>}
    {busy && <p role="status">{t("Checking with the server…")}</p>}
    {!status || (!status.connected && !editing) ? <>
      <button ref={setupButton} disabled={!status} aria-describedby={!status ? "simplefin-unavailable" : undefined} onClick={() => setEditing(true)}>{t("Connect SimpleFIN")}</button>
      {!status && <p id="simplefin-unavailable" className="muted">{t("SimpleFIN is unavailable.")}</p>}
    </> : !editing ? <>
      <p>{status.host}</p>
      <p className="muted">{t("Requests remaining today: %1", status.remaining)}</p>
      <div className="bank-controls">
        {onSync && <button disabled={busy} onClick={onSync}>{t("Sync")}</button>}
        <button className="secondary" disabled={busy} onClick={() => perform(async () => { setRemote(await api.request("/simplefin/accounts?refresh=true")); setNewAccount(null); onChanged(); })}>{t("Refresh accounts")}</button>
        <button ref={setupButton} className="quiet" disabled={busy} onClick={() => setEditing(true)}>{t("Replace connection")}</button>
        <button className="quiet" disabled={busy} onClick={() => perform(async () => {
          const reply = await api.request("/simplefin/connection", { method: "DELETE" });
          setRemote(null); setNewAccount(null); setNotice(reply.message); onChanged();
        })}>{t("Disconnect")}</button>
      </div>
    </> : <form className="form-fields bank-setup" onSubmit={event => { event.preventDefault(); connect(!confirmed); }}>
      <a ref={helpLink} href="https://bridge.simplefin.org/simplefin/create" target="_blank" rel="noreferrer">{t("Get a SimpleFIN setup token")}</a>
      <label>{t("Setup token")}<input type="password" autoComplete="off" spellCheck={false} value={token} disabled={busy} onChange={event => { setToken(event.target.value); setConfirmed(null); setProblem(""); }}/></label>
      {confirmed && <>
        <p>{t("Connect to %1?", confirmed.host)}</p>
        {local && <p className="banner">{t("Keep this file safe. A person with this file can read the transactions of your connected banks until you remove the access on your SimpleFIN server.")}</p>}
        {confirmed.connected && <p>{t("This replaces your current bank connection.")}</p>}
      </>}
      <div className="dialog-actions bank-actions">
        <button type="button" className="secondary" disabled={busy} onClick={cancelSetup}>{t("Cancel")}</button>
        <button disabled={busy || !token.trim()}>{confirmed ? (confirmed.connected ? t("Replace connection") : t("Connect")) : t("Connect SimpleFIN")}</button>
      </div>
    </form>}
    {(remote?.warnings || status?.warnings || []).map((warning, index) => <p key={index} className="banner">{warning.message}</p>)}
    {!editing && groups.map(connection => <section key={connection.conn_id}>
      <h3>{connection.name}</h3>
      {remote.accounts.filter(account => account.conn_id === connection.conn_id).map(account => {
        const creating = newAccount?.account === account ? newAccount : null;
        return <div key={account.id} className="statement-link-row">
          <label>{account.name}<small className="muted">{account.balance} {account.currency}</small>
            <select disabled={busy} value={creating ? ":" + creating.kind : account.linked || ""} onChange={event => {
              const choice = event.target.value;
              if (choice.startsWith(":")) setNewAccount({ account, kind: choice.slice(1), name: "" });
              else if (choice || account.linked) link(account, choice);
              else setNewAccount(null);
            }}>
              <option value="">{t("Don’t import")}</option>
              {account.linked ? <option value={account.linked}>{accountName(account.linked)}</option> : <>
                {targets.filter(target => !occupied.has(target.account)).map(target => <option key={target.account} value={target.account}>{target.display_name || target.account}</option>)}
                <option value=":money">{t("New bank account…")}</option>
                <option value=":revolving-debt">{t("New credit card…")}</option>
              </>}
            </select>
          </label>
          {creating && <form className="form-fields" onSubmit={event => {
            event.preventDefault();
            link(account, newAccountPrefixes[creating.kind] + creating.name.trim(), creating.kind);
          }}>
            <label>{t("Name")}<input autoFocus value={creating.name} disabled={busy} onChange={event => setNewAccount({ ...creating, name: event.target.value })}/></label>
            <div className="dialog-actions bank-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setNewAccount(null)}>{t("Cancel")}</button>
              <button disabled={busy || !creating.name.trim() || creating.name.includes(":")}>{t("Add")}</button>
            </div>
          </form>}
        </div>;
      })}
    </section>)}
    {!!remote?.other_links?.length && <section><h3>{t("Linked through another member’s connection")}</h3><ul>{remote.other_links.map(account => <li key={account}>{accountName(account)}</li>)}</ul></section>}
  </section>;
}

export function BankSync({ api, data, onClose, onUpdated, onCategorize, pending = false }) {
  const dialog = useRef(null);
  const [result, setResult] = useState(null);
  const [approved, setApproved] = useState({});
  const additions = (result?.accounts || []).flatMap(group=>(group.warnings || [])
    .filter(w=>w.code==="new_commodity").map(w=>[group.account,w.commodity]));
  const [confirmed, setConfirmed] = useState(null);
  const [starts, setStarts] = useState({});
  const [decisions, setDecisions] = useState({});
  const [suggestions, setSuggestions] = useState({});
  const [ai] = useAiSettings(api);
  const [reviewAgain, setReviewAgain] = useState(false);
  const [rangeChanged, setRangeChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current.show();
    if (pending) review(true);
  }, []);
  useDialogHistory({ onClose, preview: result, setPreview: setResult, dirty: false, busy });
  function accountName(target) { return data.accounts.find(account => account.account === target)?.display_name || target; }
  function setStart(account, date) {
    setStarts(previous => {
      const next = { ...previous };
      if (date) next[account] = date;
      else delete next[account];
      return next;
    });
    setDecisions(previous => {
      const next = { ...previous };
      delete next[account];
      return next;
    });
    setRangeChanged(true);
  }
  async function review(dryRun, cursors = {}) {
    setError(""); setBusy(true);
    try {
      const head = !dryRun || (result && !rangeChanged) ? result.head : (await api.request("/version")).head;
      const choices = Object.fromEntries(Object.entries(decisions).map(([account, rows]) => [account, decisionList(rows)]));
      const reply = await api.request("/simplefin/sync", { method: "POST", head, body: { dry_run: dryRun, approved_commodities: approved, snapshot: rangeChanged ? null : result?.snapshot, ...(pending ? { pending } : { starts }), decisions: choices, cursors, limit: 100 } });
      if (dryRun) { setResult(reply); setReviewAgain(false); setRangeChanged(false); }
      else { setConfirmed(reply); onUpdated(); }
    } catch (failure) {
      setError(bankError(failure));
      if (failure.status === 409 || failure.code === "snapshot_expired") {
        setDecisions({});
        setReviewAgain(true);
        setRangeChanged(true);
      }
    } finally { setBusy(false); }
  }
  async function suggest(account) {
    setError(""); setBusy(true);
    try {
      const found = await suggestCategories(api, account.account, account.rows);
      setSuggestions(previous => ({ ...previous, [account.account]: { ...previous[account.account], ...Object.fromEntries(found.map(item => [item.import_id, item])) } }));
      if (found.length) {
        setDecisions(previous => ({ ...previous, [account.account]: { ...Object.fromEntries(found.map(item => [item.import_id, `add:${item.category}`])), ...previous[account.account] } }));
        setReviewAgain(true);
      }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const reviewed = result && !reviewAgain && !rangeChanged;
  const canImport = reviewed && additions.every(([account,symbol])=>approved[account]===symbol) && result.counts.new + result.counts.matched > 0;
  return <dialog ref={dialog} className="bookkeeping-dialog" aria-labelledby="sync-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="dialog-heading"><div><h2 id="sync-title">{confirmed ? t("Import complete") : t("Sync bank transactions")}</h2></div><button className="quiet" disabled={busy} onClick={onClose}>{confirmed ? t("Close") : t("Cancel")}</button></div>
    {error && <p role="alert" className="banner error">{error}</p>}
    {busy && <p role="status">{t("Checking with the server…")}</p>}
    {confirmed ? <><p role="status">{t("Imported %1 new and matched %2 transactions.", confirmed.counts.new, confirmed.counts.matched)}</p><button onClick={onCategorize}>{t("Categorize")}</button></> : <>
      {result?.warnings?.map((warning, index) => <p key={index} className="banner">{warning.message}</p>)}
      {additions.map(([account, symbol])=><label key={account}><input type="checkbox" checked={approved[account]===symbol} onChange={e=>setApproved({...approved,[account]:e.target.checked?symbol:""})}/>{t("Add")} {symbol} · {accountName(account)}</label>)}
      {result?.accounts.map(account => <section className="bank-sync-account" key={account.account}>
        <h3>{accountName(account.account)}</h3>
        {account.other_connection ? <p>{t("Linked through another member’s connection")}</p> : account.unavailable ? <p>{t("This account is unavailable")}</p> : <>
          {!pending && <label>{t("Start date")}<input type="date" value={starts[account.account] ?? account.since ?? ""} onChange={event => setStart(account.account, event.target.value)}/></label>}
          {ai?.available && account.rows?.some(row => row.outcome === "new") && <button type="button" className="secondary" data-action="suggest-categories" disabled={busy} onClick={() => suggest(account)}>{t("Suggest categories")}</button>}
          <ImportReview result={account} decisions={decisions[account.account] || {}} suggestions={suggestions[account.account]} onDecision={(id, choice) => { setDecisions(previous => ({ ...previous, [account.account]: { ...previous[account.account], [id]: choice } })); setReviewAgain(true); }}/>
          {account.next_cursor && !reviewAgain && !rangeChanged && <button className="secondary" onClick={() => review(true, { [account.account]: account.next_cursor })} disabled={busy}>{t("Load more")}</button>}
        </>}
      </section>)}
      <div className="dialog-actions">{reviewed && !canImport
        ? <button disabled={busy} onClick={onClose}>{t("Close")}</button>
        : <button disabled={busy} onClick={() => review(!canImport)}>{canImport ? t("Import") : t("Review")}</button>}</div>
    </>}
  </dialog>;
}
