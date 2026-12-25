// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useState } from "react";
import { currencies } from "./operations";
import { t } from "./i18n";
import { CashStatementRows } from "./overview-details";
const kinds = {
  "cash-flow": "Cash flow",
  "income-statement": "Income statement",
  categories: "Categories",
  "balance-sheet": "Net worth",
};
export function Reports({ api, data }) {
  const [month, setMonth] = useState(
    () =>
      `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`,
  );
  const [kind, setKind] = useState("cash-flow");
  const [commodity, setCommodity] = useState(data.commodity.symbol);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError("");
    const [year, number] = month.split("-").map(Number);
    if (!year || !number) return () => controller.abort();
    const to = new Date(year, number, 0).getDate();
    const end = `${month}-${String(to).padStart(2, "0")}`;
    const query = new URLSearchParams(kind === "balance-sheet" ? {
      as_of: end,
      group_by: "account",
      depth: "99",
    } : {
      from: `${month}-01`,
      to: end,
      compare_previous: "true",
      commodity,
      depth: "99",
    });
    api
      .request(`/reports/${kind}?${query}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult(value); })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [api, month, kind, commodity, attempt]);
  const value = (text) => (
    <span className="amount">
      {result?.commodity} {String(text ?? "—")}
    </span>
  );
  const rows = (list, columns) => (
    <div className="table-wrap">
      <table className="report-table">
        <thead>
          <tr>
            <th scope="col">{t("Account")}</th>
            {columns.map(([key, label]) => (
              <th key={key} scope="col">
                {t(label, result?.previous_period?.label || "—")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((row, index) => (
            <tr key={row.account || index}>
              <td>{row.display_name || row.account || row.group}</td>
              {columns.map(([key]) => (
                <td key={key}>{value(row[key])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!list.length && <p className="empty">{t("No transactions")}</p>}
    </div>
  );
  return (
    <section className="panel">
      <div className="filters">
        <label>
          {t("Reports")}
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(kinds).map(([key, label]) => (
              <option value={key} key={key}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Date")}
          <input
            type="month"
            required
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
        {kind !== "balance-sheet" && currencies(data).length > 1 && <label>{t("Currency")}<select value={commodity} onChange={e => setCommodity(e.target.value)}>{currencies(data).map(c => <option key={c.symbol} value={c.symbol}>{c.symbol}</option>)}</select></label>}
      </div>
      {error && (
        <div className="banner error">
          <span role="alert">{error}</span>
          <button className="quiet" onClick={() => setAttempt(attempt + 1)}>{t("Retry")}</button>
        </div>
      )}
      {!result ? (
        month && !error && <p className="empty" role="status">{t("Loading…")}</p>
      ) : (
        <>
          {kind === "balance-sheet" && <>
            <div className="panel-heading">
              <h2>{t("Net worth")}</h2>
              {value(result.net_worth)}
            </div>
            {[result, ...(result.holdings ?? [])].map(unit => (
              <section key={unit.commodity}>
                <h3>{unit.quantity} {unit.commodity}</h3>
                {unit.quantity != null && <p>
                  {unit.value == null ? t("No price") : `${unit.value} ${result.commodity} · ${t("Unit price")} ${unit.price} · ${unit.price_date}`}
                </p>}
                {[...(unit.assets ?? []), ...(unit.liabilities ?? [])].map(row => (
                  <div className="list-row" key={row.account}>
                    <span>{row.display_name || row.account}</span>
                    <span className="amount">{row.balance} {unit.commodity}</span>
                  </div>
                ))}
              </section>
            ))}
          </>}
          {kind === "cash-flow" && (
            <CashStatementRows rows={result.statement ?? []} commodity={result.commodity} />
          )}
          {kind === "categories" &&
            rows(result.rows || [], [
              ["amount", "Amount"],
              ["change", "vs %1"],
            ])}
          {kind === "income-statement" && (
            <>
              {[
                ["income", "Income"],
                ["expenses", "Expenses"],
              ].map(([key, label]) => (
                <section key={key}>
                  <div className="panel-heading">
                    <h2>{t(label)}</h2>
                    {value(result.totals?.[key]?.[0])}
                  </div>
                  {rows(result[key] || [], [["total", "Amount"]])}
                </section>
              ))}
              <div className="list-row">
                <span>{t("Net income")}</span>
                {value(result.net?.[0])}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
