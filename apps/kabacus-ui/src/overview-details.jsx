// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useState } from "react";
import { t } from "./i18n";
export function OverviewDetails({ api, data }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController();
    setReport(null);
    setError("");
    const date = new Date();
    const to = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const start = new Date(date.getFullYear(), date.getMonth() - 11, 1);
    const from = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-01`;
    api
      .request(
        `/reports/income-statement?from=${from}&to=${to}&overview=true`,
        { signal: c.signal },
      )
      .then(result => {
        if (c.signal.aborted) return;
        const hasSeries = result?.periods?.every(period =>
          [period.cash, period.income].every(values => Array.isArray(values) && values.length === 3),
        );
        if (!hasSeries) throw new Error(t("The server had a problem."));
        setReport(result);
      })
      .catch((e) => {
        if (!c.signal.aborted && e.name !== "AbortError") setError(e.message);
      });
    return () => c.abort();
  }, [api, data]);
  if (error) return <p className="banner error" role="alert">{error}</p>;
  if (!report) return <p className="empty" role="status">{t("Loading…")}</p>;
  return (
    <>
      <MonthlyChart title="Cash flow" series="cash" labels={["Cash in", "Cash out", "Net:"]} report={report} />
      <MonthlyChart title="Income statement" series="income" labels={["Income", "Expenses", "Net income"]} report={report} />
    </>
  );
}

function MonthlyChart({ title, series, labels, report }) {
  const periods = report.periods;
  const exact = periods.flatMap(period => period[series]);
  const places = Math.max(0, ...exact.map(value => (value.split(".")[1] || "").length));
  const integers = exact.map(value => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(places, "0"));
  });
  const low = integers.reduce((a, b) => a < b ? a : b, 0n);
  const high = integers.reduce((a, b) => a > b ? a : b, 0n);
  const y = value => high === low ? 65 : 10 + Number((high - value) * 110n / (high - low));
  const zero = y(0n);
  const stride = 416 / Math.max(periods.length, 1);
  const x = index => 50 + stride * (index + 0.5);
  const rtl = document.documentElement.dir === "rtl";
  return (
    <section className="panel">
      <div className="panel-heading"><h2>{t(title)}</h2></div>
      <ul className="overview-legend">
        {labels.map((label, i) => (
          <li key={label}><span className={`overview-key series-${i}`} aria-hidden="true" />{t(label)}</li>
        ))}
      </ul>
      <svg role="img" aria-label={t(title)} viewBox="0 0 480 150" className="overview-chart" direction="ltr">
        <g transform={rtl ? "translate(480 0) scale(-1 1)" : undefined}>
          <line x1="50" x2="466" y1={zero} y2={zero} className="chart-baseline" />
          {periods.map(({ label }, i) => (
            <g key={label}>
              <title>{label} · {labels.map((name, j) => `${t(name)} ${report.commodity} ${periods[i][series][j]}`).join(" · ")}</title>
              {[0, 1].map(j => {
                const end = y(integers[i * 3 + j]);
                return <rect key={j} x={x(i) + (j - 1) * 11} y={Math.min(zero, end)}
                  width="10" height={Math.abs(end - zero)} className={`series-${j}`} />;
              })}
              <circle cx={x(i)} cy={y(integers[i * 3 + 2])} r="3.5" className="series-2" />
            </g>
          ))}
        </g>
        <text x={rtl ? 440 : 40} y={Math.max(14, zero + 4)} textAnchor={rtl ? "start" : "end"}>0</text>
        {periods.map(({ label }, i) => (
          (i === 0 || i === Math.floor(periods.length / 2) || i === periods.length - 1)
            && <text key={label} x={Math.min(449, Math.max(31, rtl ? 480 - x(i) : x(i)))}
              y="144" textAnchor="middle">{label}</text>
        ))}
      </svg>
      <details className="home">
        <summary>{t("Details")}</summary>
        <table className="overview-chart-values">
          <thead><tr><th scope="col">{t("Month")}</th>
            {labels.map(label => <th scope="col" key={label}>{t(label)}</th>)}
          </tr></thead>
          <tbody>
            {periods.map(period => (
              <tr key={period.label}>
                <td>{period.label}</td>
                {period[series].map((value, i) => <td key={labels[i]}>{report.commodity} {value}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {series === "cash" && [...periods].reverse().filter(period => period.cash_details?.length).map(period => (
          <details key={period.label}>
            <summary>{period.label}</summary>
            <CashStatementRows rows={period.cash_details} commodity={report.commodity} />
          </details>
        ))}
      </details>
    </section>
  );
}

const statementLabels = {
  opening_cash: "Opening",
  net_income: "Net income",
  receivables_collected: "Receivables collected",
  payables_paid: "Payables paid",
  increase_in_card_balances: "Increase in card balances",
  other_operating_adjustments: "Other operating adjustments",
  commodity_exchange: "Exchanged to other commodities",
  operating: "Operating",
  investing: "Investing",
  loan_principal: "Loan principal",
  co_owner_contribution: "Co-owner contribution",
  financing: "Financing",
  net_change_in_cash: "Net change in cash",
  closing_cash: "Closing",
};
const subtotalKeys = new Set(["opening_cash", "operating", "investing", "financing", "net_change_in_cash", "closing_cash"]);

export function CashStatementRows({ rows, commodity }) {
  return (
    <dl>
      {rows.map(({ key, amount }) => (
        <div className={`list-row${subtotalKeys.has(key) ? " report-subtotal" : ""}`} key={key}>
          <dt>{t(statementLabels[key] || key)}</dt>
          <dd className="amount">{commodity} {amount}</dd>
        </div>
      ))}
    </dl>
  );
}
