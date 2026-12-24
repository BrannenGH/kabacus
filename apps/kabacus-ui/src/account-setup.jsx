// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import { BankConnections } from "./bank-connections";
import { t } from "./i18n";
import { Sheet } from "./navigation";

export function AccountSetup({ active, data, api, status, local, disabled, onBankChanged, onImport, onClose }) {
  const [step, setStep] = useState("accounts");
  const [account, setAccount] = useState("");
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, [step, active]);

  if (!active) return null;
  const accounts = data.accounts.filter(item => !item.synthetic && ((item.kind === "money" || item.kind === "revolving-debt") || (/^(assets|liabilities):/.test(item.account) && !["parent", "debt-reserve", "pre-allocation"].includes(item.kind))));
  const target = accounts.find(item => item.account === account);

  return <Sheet id="account-setup-title" className="add-chooser account-setup" title={t("Set up accounts")} close={t("Close")} onClose={onClose}>
    {step === "bank" ? <>
      <button type="button" className="quiet" ref={heading} onClick={() => setStep("accounts")}>{t("Back")}</button>
      <BankConnections data={data} api={api} status={status} onChanged={onBankChanged} local={local} />
    </> : <>
      <h3 tabIndex={-1} ref={heading}>{t(step === "accounts" ? "Accounts" : "Import transactions")}</h3>
      {step === "accounts" ? <div className="dialog-actions">
        {status && <button type="button" className="secondary" disabled={disabled} onClick={() => setStep("bank")}>{t("Bank connections")}</button>}
        <button type="button" onClick={() => setStep("import")}>{t("Continue")}</button>
      </div> : <>
        {accounts.length > 0 && <label className="form-fields">{t("Account")}
          <select value={target?.account || ""} onChange={event => setAccount(event.target.value)}>
            <option value="">—</option>
            {accounts.map(item => <option value={item.account} key={item.account}>{item.display_name || item.account}</option>)}
          </select>
        </label>}
        {!accounts.length && <p>{t("No accounts")}</p>}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={() => setStep("accounts")}>{t("Back")}</button>
          {status?.connected && accounts.some(item => item.simplefin_linked) &&
            <button type="button" className="secondary" disabled={disabled} onClick={() => onImport({ kind: "bank-sync" })}>{t("Sync bank transactions")}</button>}
          <button type="button" disabled={disabled || !target} onClick={() => onImport({ kind: "statement-import", account: target.account })}>{t("Import statement…")}</button>
        </div>
      </>}
    </>}
  </Sheet>;
}
