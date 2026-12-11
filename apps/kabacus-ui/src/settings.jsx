// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useState } from "react";
import { t } from "./i18n";
import { BankConnections } from "./bank-connections";
import { AiSettings } from "./assistant";

export function Settings({ data, auth, book, api, deployment, bankStatus, bankSyncProblem, replacingBankConnection, onBankChanged, onBankSync }) {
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
