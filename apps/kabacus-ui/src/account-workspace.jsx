// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { Amount } from "./amount";
import { t } from "./i18n";
import { Icon, isReserveAccount } from "./navigation";

export function WorkspaceActions({ toolbar, children, rowRef }) {
  const actions = <div ref={rowRef} className="account-workspace-actions">{children}</div>;
  return toolbar ? createPortal(actions, toolbar) : actions;
}

// The id to show. On a wide window an empty selection is the first entry,
// unless `fallback` is off (All transactions is a real selection).
export function workspaceCurrent(phone, selected, entries, fallback = true) {
  if (entries.some(entry => entry.account === selected)) return selected;
  if (!phone && fallback && entries.length) return entries[0].account;
  return "";
}

const balancesOf = account => account.balance_inclusive || account.balances || [];

// An empty clearing account is idle: its money has been split.
export function isIdleAccount(account) {
  return account.kind === "clearing" && balancesOf(account).every(balance => /^[-+]?0(?:\.0+)?$/.test(balance.exact));
}

export function registerEntries(data, showAll = false) {
  const groups = [["money", "Bank & cash"], ["revolving-debt", "Credit"], ["term-liability", "Loans"], ["receivable", "People"], ["payable", "People"], ["expense", "Spending"], ["income", "Income"], ["non-liquid", "Investments"], ["clearing", "Clearing"], ["unclassified", "Other"]];
  const neutral = account => account.kind === "income" || account.account.startsWith("equity:");
  const balances = balancesOf;
  const entries = [];
  for (const [kind, group] of groups) {
    for (const account of data.accounts) {
      if (isReserveAccount(account) || (!showAll && isIdleAccount(account))) continue;
      const accountKind = account.account.startsWith("equity:") ? "unclassified" : account.kind;
      if (accountKind !== kind) continue;
      const shown = balances(account).map(balance => neutral(account) && balance.exact.startsWith("-")
        ? { ...balance, formatted: balance.formatted.replace(/^-/, ""), exact: balance.exact.replace(/^-/, "") }
        : balance);
      entries.push({
        account: account.account,
        label: account.display_name || account.account,
        amounts: shown,
        group,
      });
    }
  }
  return entries;
}

export function AccountWorkspace({ phone, selected = "", onSelect, entries, children, leading, className = "", listLabel = "Accounts", fallback = true, open, emptyLabel = "No accounts" }) {
  const [query, setQuery] = useState("");
  const current = workspaceCurrent(phone, selected, entries, fallback);
  const detailOpen = open ?? (!phone || current !== "");
  const picking = phone && !detailOpen;
  const needle = picking ? query.trim().toLocaleLowerCase() : "";
  const rows = entries.filter(entry => !needle || [entry.label, entry.account, entry.note]
    .some(text => text?.toLocaleLowerCase().includes(needle)));
  const groups = [];
  for (const entry of rows) {
    const name = entry.group || "";
    let bucket = groups.find(group => group.name === name);
    if (!bucket) {
      bucket = { name, entries: [] };
      groups.push(bucket);
    }
    bucket.entries.push(entry);
  }
  return <div className={`account-workspace${className ? ` ${className}` : ""}`}>
    {(!phone || picking) && <div className="account-sidebar">
      {leading}
      <div className="account-sidebar panel account-list" aria-label={t(listLabel)}>
        {picking ? <input type="search" aria-label={t("Search")} placeholder={t("Search")}
          value={query} onChange={event => setQuery(event.target.value)} />
          : <h2 className="workspace-accounts-heading">{t(listLabel)}</h2>}
        {groups.map(group => <section key={group.name || "entries"}>
          {group.name && <h2>{t(group.name)}</h2>}
          {group.entries.map(entry => <button key={entry.account} className={entry.account === current ? "selected" : "quiet"}
            aria-current={entry.account === current || undefined} onClick={() => { setQuery(""); onSelect(entry.account); }}>
            <span>{entry.label}{entry.note && <small>{entry.note}</small>}</span>
            {entry.amounts?.length > 0 && <span className="workspace-account-amounts">
              {entry.amounts.map(amount => <Amount key={amount.commodity || amount.formatted} value={amount} />)}
            </span>}
            {picking && <Icon name="Forward" />}
          </button>)}
        </section>)}
        {!rows.length && emptyLabel && <p className="empty">{t(emptyLabel)}</p>}
      </div>
    </div>}
    {!picking && children}
  </div>;
}
