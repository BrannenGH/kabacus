// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React from "react";
import { t } from "./i18n";
import { OverviewDetails } from "./overview-details";
import { Amount } from "./amount";
import { formatReserveDate } from "./reserves";
import { Icon } from "./navigation";
const reservePreviewLimit = 5;
const nonzero = (a) => a && !/^[-+]?0(?:\.0+)?$/.test(a.exact);
export function Overview({ data, api, onAccount, onReserve, onReserves, onCredit, onFix, pending, onReviewImports, reconnect, onReconnect, insights }) {
  const cash = data.cash;
  const bill = cash.next_shortfall;
  const funds = cash.funds.filter(fund => nonzero(fund.balance));
  return <div className="overview-layout">
    <div className="overview-cash">
    <section className="cash-summary" aria-labelledby="spendable-heading">
      <div className="pocket">
        <svg viewBox="0 0 358 187" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 18Q0 0 18 0H340Q358 0 358 18V132Q358 148 342 152L191 185Q179 188 167 185L16 152Q0 148 0 132Z" fill="currentColor" />
          <path d="M8 19Q8 8 19 8H339Q350 8 350 19V130Q350 142 339 144L190 177Q179 180 168 177L19 144Q8 142 8 130Z" fill="none" stroke="#e4b891" strokeWidth="1.4" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="cash-label">
          <h2 id="spendable-heading">{t("In your pocket")}</h2>
          <details className="info-button">
            <summary aria-label={t("About Cash on Hand")}><Icon name="Info" /></summary>
            <p>{t("This is the free money that you can spend now. It does not include reserves or card reserves.")}</p>
          </details>
        </div>
        <div className="cash-total"><Amount value={cash.cash_on_hand} /></div>
        <p className="overview-caption">{t("Available to spend")}</p>
      </div>
      <details className="cash-breakdown">
        <summary>{t("How it's worked out")}</summary>
        <dl>{[
          ["Money on Hand", cash.money_on_hand],
          ["Set aside in reserves", cash.future_allocations],
          ["Owes you", cash.receivables],
          ["Available to spend", cash.cash_on_hand],
        ].map(([label, value], i) => <div key={label} className={i === 3 ? "total-line" : ""}>
          <dt>{t(label)}{i === 0 && <details className="info-button">
            <summary aria-label={t("About Money on Hand")}><Icon name="Info" /></summary>
            <p>{t("This is all the money in your bank accounts, plus the money that people owe you. It includes reserves and card reserves. Cash on Hand is this total minus reserves, card reserves and the money that people owe you.")}</p>
          </details>}</dt>
          <dd>{i === 1 || i === 2 ? "− " : ""}<Amount value={value} /></dd>
        </div>)}</dl>
      </details>
    </section>
    {insights}
    </div>
    <div className="overview-warnings">
      {bill && <button className="banner warning next-shortfall" onClick={onReserves}>
        <span>{bill.name}<small>{t("Due %1", formatReserveDate(bill.due))}</small></span>
        <span><Amount value={bill.amount} /><small>{t("Still to reserve")}</small></span>
      </button>}
      {cash.warnings.map((warning, i) => <div className="banner warning" key={i}>
        {warning.message}<button className="quiet" onClick={() => onFix(warning)}>{t("Fix")}</button>
      </div>)}
      {reconnect && <div className="banner warning" role="status">
        {reconnect}<button className="quiet" onClick={onReconnect}>{t("Replace connection")}</button>
      </div>}
      <div aria-live="polite">{pending > 0 && <div className="banner warning">
        <span id="pending-import-count">{t("Transactions to import (%1)", pending)}</span>
        <button className="quiet" aria-describedby="pending-import-count" onClick={onReviewImports}>{t("Review")}</button>
      </div>}</div>
    </div>
    <section className="panel free-accounts">
      <h2>{t("Available by account")}</h2>
      {cash.homes.filter(home => nonzero(home.free)).map(home => <button className="overview-row quiet" key={home.account} onClick={() => onAccount(home.account)}>
        <span>{home.display_name || home.account}</span><Amount value={home.free} />
      </button>)}
      {!cash.homes.some(home => nonzero(home.free)) && <p className="empty">{t("No account has free money right now.")}</p>}
    </section>
    <section className="panel overview-reserves">
      <h2>{t("Satchels")}</h2>
      <p className="overview-caption">{t("Money set aside")}</p>
      {funds.slice(0, reservePreviewLimit).map(fund => <button className="overview-row quiet" key={fund.account} onClick={() => onReserve(fund)}>
        <Icon name="Funds" />
        <span>{fund.display_name || fund.account}</span><Amount value={fund.balance} /><Icon name="Forward" />
      </button>)}
      {funds.length > reservePreviewLimit && <button className="quiet" onClick={onReserves}>
        <span>{t("Reserves")}</span><Icon name="Forward" />
      </button>}
      {!funds.length && <><p>{t("Nothing is set aside yet")}</p><p className="muted">{t("A reserve keeps money for a future cost, for example property tax or car repairs. The money stays in your bank account.")}</p><button onClick={() => onReserve(null)}>{t("Set aside")}</button></>}
    </section>
    <section className="panel overview-credit">
      <h2>{t("Credit")}</h2>
      {cash.cards.filter(card => nonzero(card.owed)).map(card => <button className="overview-row quiet" key={card.card} onClick={onCredit}>
        <Icon name="Cards" />
        <span>{card.display_name || card.card}<small>{nonzero(card.difference) ? t("Still to reserve") : t("Reserved")}</small></span>
        <span className="card-amounts"><small>{t("Owes")}</small><Amount value={card.owed} />{nonzero(card.difference) && <><small>{t("Set Aside for Credit Card Payments")}</small><Amount value={card.reserve_balance} /></>}</span>
      </button>)}
      <p className="muted">{t("Each card's reserve should equal what it owes.")}</p>
    </section>
    <div className="overview-trend"><OverviewDetails api={api} data={data} /></div>
  </div>;
}
