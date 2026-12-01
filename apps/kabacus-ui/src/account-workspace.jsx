// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { Amount } from "./amount";
import { t } from "./i18n";
import { Icon } from "./navigation";

export function WorkspaceActions({ toolbar, children }) {
  const actions = <div className="account-workspace-actions">{children}</div>;
  return toolbar ? createPortal(actions, toolbar) : actions;
}

export function AccountWorkspace({ phone, selected, onSelect, entries, children }) {
  const [query, setQuery] = useState("");
  const picking = phone && !selected && entries.length > 0;
  const needle = picking ? query.trim().toLocaleLowerCase() : "";
  const rows = entries.filter(entry => !needle || [entry.label, entry.account]
    .some(text => text.toLocaleLowerCase().includes(needle)));
  return <div className="account-workspace">
    {(!phone || picking) && <div className="account-sidebar panel account-list">
      {picking ? <input type="search" aria-label={t("Search")} placeholder={t("Search")}
        value={query} onChange={event => setQuery(event.target.value)} />
        : <h2 className="workspace-accounts-heading">{t("Accounts")}</h2>}
      {["Bank & cash", "Credit"].map(group => {
        const members = rows.filter(entry => entry.group === group);
        return members.length > 0 && <section key={group}>
          <h2>{t(group)}</h2>
          {members.map(entry => <button key={entry.account} className={entry.account === selected ? "selected" : "quiet"}
            aria-current={entry.account === selected || undefined} onClick={() => { setQuery(""); onSelect(entry.account); }}>
            <span>{entry.label}{entry.note && <small>{entry.note}</small>}</span>
            {entry.amounts?.length > 0 && <span className="workspace-account-amounts">
              {entry.amounts.map(amount => <Amount key={amount.commodity} value={amount} />)}
            </span>}
            {picking && <Icon name="Forward" />}
          </button>)}
        </section>;
      })}
      {!rows.length && <p className="empty">{t("No accounts")}</p>}
    </div>}
    {!picking && children}
  </div>;
}
