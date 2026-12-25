// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useState } from "react";
import { t } from "./i18n";
import { BankConnections } from "./bank-connections";
import { AiSettings } from "./assistant";

function CommoditySettings({ api, data, onUpdated }) {
  const [action,setAction]=useState("declare");
  const [symbol,setSymbol]=useState("");
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [sheet,setSheet]=useState(null);
  const main=data.commodity.symbol;
  const units=data.commodity.commodities || [data.commodity];
  const current=symbol || main;
  useEffect(()=>{
    const controller=new AbortController();
    Promise.resolve(api.request("/reports/balance-sheet?group_by=account&depth=99",{signal:controller.signal}))
      .then(value=>{if(!controller.signal.aborted)setSheet(value);})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[api,data.version.head]);
  async function save(event){
    event.preventDefault();
    const form=event.currentTarget;
    const fields=Object.fromEntries(new FormData(form));
    const body={...fields,action};
    if(action==="declare")body.places=Number(fields.places);
    else body.symbol=current;
    setSaving(true);
    setError("");
    try{
      await api.write("/commodity",body,data.version.head,false);
      form.reset();
      setSymbol("");
      setAction("declare");
      onUpdated();
    }catch(problem){setError(problem.message);}
    finally{setSaving(false);}
  }
  return <section>
    <h2>{t("Currency")}</h2>
    <p>{t("Main currency")} · {main}</p>
    <ul>{units.map(c=><li key={c.symbol}>{c.symbol} · {t("Decimal places")} {c.places}
      {Object.entries(c.prices||{}).map(([date,v])=><div key={date}>{date} · {v} {main}</div>)}
    </li>)}</ul>
    <form data-form="commodity" onSubmit={save} className="form-fields">
      <label>{t("Action")}<select value={action} onChange={event=>setAction(event.target.value)}>
        <option value="declare">{t("Add")}</option>
        <option value="rename">{t("Edit")}</option>
        <option value="remove">{t("Remove %1", current)}</option>
        <option value="set_main">{t("Main currency")}</option>
        <option value="price">{t("Unit price")}</option>
      </select></label>
      {action!=="declare" && <label>{t("Currency")}<select value={current} onChange={e=>setSymbol(e.target.value)}>{units.map(c=><option key={c.symbol}>{c.symbol}</option>)}</select></label>}
      {["declare","rename"].includes(action) && <label>{t("Name")}<input name={action==="declare"?"symbol":"to"} required/></label>}
      {action==="declare" && <label>{t("Decimal places")}<input name="places" type="number" inputMode="numeric" min="0" max="255" required/></label>}
      {action==="price" && <><label>{t("Date")}<input name="date" type="date" required/></label>
        <label>{t("Unit price")} ({main})<input name="price" inputMode="decimal" required/></label></>}
      {error && <p role="alert">{error}</p>}
      <button data-action="save-commodity" aria-label={t("Save") + " · " + t("Currency")} disabled={saving || (action==="price" && current===main)}>{t("Save")}</button>
    </form>
    {sheet?.holdings?.map(h=><p key={h.commodity}>{h.quantity} {h.commodity} · {h.value==null?t("No price"):`${h.value} ${main} · ${h.price_date}`}</p>)}
    {sheet?.net_worth!=null && <p>{t("Net worth")} · {sheet.net_worth} {main}</p>}
  </section>;
}

export function Settings({ onUpdated, data, auth, book, api, deployment, bankStatus, bankSyncProblem, replacingBankConnection, onBankChanged, onBankSync }) {
  const [error, setError] = useState("");
  const settings = book?.settings || { reopen: true, automation: false, control_port: 7979 };
  async function change(values) {
    try {
      await book?.onSettings?.(values);
      setError("");
    } catch (failure) {
      setError(String(failure.message || failure));
    }
  }

  return <div className="panel settings-panel">
    {!deployment && <section>
      <h2>{t("When Kabacus starts")}</h2>
      <label className="checkbox"><input type="checkbox" checked={settings.reopen} onChange={e => change({ reopen: e.target.checked })}/>{t("Reopen my windows")}</label>
      <p className="muted">{t("Show Welcome when this is off.")}</p>
    </section>}
    {window.__TAURI_INTERNALS__ && <section>
      <h2>{t("Automation")}</h2>
      <label className="checkbox"><input type="checkbox" checked={settings.automation} onChange={e => change({ automation: e.target.checked })}/>{t("Let agents drive this window")}</label>
      <label>{t("Control port")}<input type="number" min="1" max="65535" defaultValue={settings.control_port || 7979} onBlur={e => change({ control_port: Number(e.target.value) })}/></label>
    </section>}
    {error && <p role="alert" className="banner error">{error}</p>}
    {data?.commodity && <CommoditySettings api={api} data={data} onUpdated={onUpdated}/> }
    {data && <BankConnections data={data} api={api} status={bankStatus} automaticProblem={bankSyncProblem} startSetup={replacingBankConnection} onChanged={onBankChanged} onSync={onBankSync} local={book?.local}/>}
    <AiSettings api={api} />
    <section>
      <h2>{t("Account")}</h2>
      <p>{book?.local ? t("On this computer") : auth.identity || book?.location}</p>
      {auth.signOut && <button onClick={auth.signOut}>{t("Sign out")}</button>}
    </section>
    <section>
      <h2>{t("About")}</h2>
      <p>Kabacus {__APP_VERSION__}</p>
      <a href={data?.version.source_url || "https://github.com/BrannenGH/kabacus"} target="_blank" rel="noreferrer">{t("Open the source code")}</a>
    </section>
  </div>;
}
