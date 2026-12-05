// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useState } from "react";
import { AccountWorkspace, workspaceCurrent } from "./account-workspace";
import { t } from "./i18n";

function nonzero(account) {
  return (account.balance_inclusive || account.balances || []).some(
    (balance) => !/^[-+]?0(?:\.0+)?$/.test(balance.exact),
  );
}

export function Loans({ data, phone, selected, onSelect, children }) {
  const entries = data.accounts
    .filter((account) => nonzero(account) && account.kind === "term-liability")
    .map((account) => ({
      account: account.account,
      label: account.display_name || account.account,
      amounts: account.balance_inclusive?.length ? account.balance_inclusive : account.balances || [],
      group: "Loans",
    }));
  const current = workspaceCurrent(phone, selected, entries);
  return (
    <AccountWorkspace phone={phone} selected={current} entries={entries} onSelect={onSelect} listLabel="Loans" fallback={false} emptyLabel="">
      {current && children(current)}
    </AccountWorkspace>
  );
}

function personDisplayName(person) {
  return person.display_name || person.name
    .split(/[-_ ]+/)
    .filter(Boolean)
    .map((word) => word.replace(/^./u, (first) => first.toUpperCase()))
    .join(" ");
}

export function People({ api, phone, person, onPerson }) {
  const [people, setPeople] = useState(null);
  const [statement, setStatement] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const now = new Date();
  const [from, setFrom] = useState(`${now.getFullYear() - 1}-01-01`);
  const [to, setTo] = useState(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
  );
  useEffect(() => {
    const c = new AbortController();
    api
      .request("/counterparties", { signal: c.signal })
      .then(setPeople)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => c.abort();
  }, [api]);
  const listed = (people || []).filter((item) => !/^[-+]?0(?:\.0+)?$/.test(item.net.exact));
  const entries = listed.map((item) => ({
    account: item.name,
    label: personDisplayName(item),
    note: item.label,
    amounts: [item.net],
    group: "",
  }));
  const current = workspaceCurrent(phone, person, entries);
  const selected = listed.find((item) => item.name === current);
  const query = new URLSearchParams({ from, to, open_items: String(open) });
  const path = current
    ? `/counterparties/${encodeURIComponent(current)}/statement?${query}`
    : "";
  useEffect(() => {
    setStatement(null);
    setError("");
    if (!path) return;
    const c = new AbortController();
    api
      .request(path, { signal: c.signal })
      .then(setStatement)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => c.abort();
  }, [api, path]);
  async function download(format) {
    try {
      await api.download(`${path}&format=${format}`, `statement.${format}`);
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <AccountWorkspace phone={phone} selected={current} entries={entries} onSelect={onPerson} listLabel="People" fallback={false} emptyLabel="">
      {error && (
        <p className="banner error" role="alert">
          {error}
        </p>
      )}
      {current && (
        <section className="panel">
          <div className="filters">
            <label>
              {t("From")}
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              {t("To")}
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            <label className="checkbox">
              <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
              {t("Open items only")}
            </label>
          </div>
          {statement ? (
            <>
              <div className="panel-heading">
                <h2>{selected ? personDisplayName(selected) : statement.name}</h2>
                <button className="secondary" onClick={() => download("csv")}>CSV</button>
                <button className="secondary" onClick={() => download("pdf")}>PDF</button>
              </div>
              <div className="list-row">
                <span>{t("Opening")}</span>
                <span className="amount">{statement.opening_balance.formatted}</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t("Date")}</th>
                      <th>{t("Payee")}</th>
                      <th>{t("Amount")}</th>
                      <th>{t("Money")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.lines.map((line, i) => (
                      <tr key={i}>
                        <td>{line.date}</td>
                        <td>{line.description}</td>
                        <td>{line.net_amount.formatted}</td>
                        <td>{line.running_balance.formatted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="list-row">
                <span>{t("Closing")}</span>
                <span className="amount">{statement.closing_balance.formatted}</span>
              </div>
            </>
          ) : (
            !error && <p className="empty">{t("Loading…")}</p>
          )}
        </section>
      )}
      {!people && !error && <p className="empty">{t("Loading…")}</p>}
    </AccountWorkspace>
  );
}
