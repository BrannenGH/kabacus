// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef } from "react";
import { t } from "./i18n";
import { useDialogHistory } from "./phone-history";

export const destinations = ["Overview", "Register", "Funds", "Cards", "Loans", "People", "Reports", "Activity", "Recurring"];
export const pageLabels = { Overview: "Overview", Register: "Accounts", Funds: "Satchels", Recurring: "Recurring", Cards: "Credit", Loans: "Loans", People: "People", Reports: "Reports", Activity: "Activity", Assistant: "Assistant", Settings: "Settings" };
const paths = {
  Overview: "M3 10l9-7 9 7M5 9v12h14V9M9 21v-8h6v8",
  Register: "M4 4h16v16H4zM8 8h8M8 12h8M8 16h5",
  Funds: "M9 7 6.5 2.5 12 3.5 17.5 2.5 15 7C18 10 21 14 20.5 18Q20 22 12 22T3.5 18C3 14 6 10 9 7ZM7.5 7h9",
  Recurring: "M4 11a8 8 0 0 1 14-5l2 2m0-5v5h-5m5 5a8 8 0 0 1-14 5l-2-2m0 5v-5h5",
  Cards: "M3 5h18v14H3zM3 10h18M7 15h3",
  Loans: "M3 9l9-6 9 6M4 10h16M6 11v7M12 11v7M18 11v7M3 21h18",
  People: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M15 4a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-4M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  Reports: "M4 3v18h17M8 16v-5M13 16V7M18 16V4",
  Activity: "M3 12a9 9 0 1 0 3-7M3 3v5h5M12 7v5l3 2",
  Settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M8 3l1 2h6l1-2 4 4-2 1v8l2 1-4 4-1-2H9l-1 2-4-4 2-1V8L4 7z",
  More: "M4 12h1M11 12h1M18 12h1",
  Assistant: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
  Search: "M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15M16 16l5 5",
  Chevron: "M6 9l6 6 6-6",
  Back: "M15 5l-7 7 7 7",
  Forward: "M9 5l7 7-7 7",
  Close: "M6 6l12 12M18 6L6 18",
  Info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 7.5v.01",
  Overflow: "M12 5.5v.01M12 12v.01M12 18.5v.01",
  Add: "M12 4v16M4 12h16", Refresh: "M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 13-3l2 2M4 17l2 2a8 8 0 0 0 13-3",
  Window: "M4 4h16v16H4zM4 8h16M14 12l3 3 3-3M17 8v7",
  Attach: "M21 11l-9 9a6 6 0 0 1-8.5-8.5l8.6-8.6A4 4 0 1 1 18 8.8l-8.6 8.6a2 2 0 0 1-2.8-2.8L15 6.2",
};
// Back and Forward point the other way in a right-to-left language.
const directional = new Set(["Back", "Forward"]);
export function Icon({ name }) {
  const extra = name === "Funds" ? " satchel-icon" : directional.has(name) ? " directional" : "";
  return <svg className={`line-icon${extra}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] || paths.Register} /></svg>; }
// A modal sheet: its title, a close button, and Back or Esc to close it.
export function Sheet({ id, className, title, close, onClose, onKeyDown, children }) {
  useDialogHistory({ onClose });
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); ref.current.querySelector("[data-autofocus]")?.focus(); }, []);
  return <dialog ref={ref} className={className} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onKeyDown={onKeyDown}>
    <div className="dialog-heading"><h2 id={id}>{title}</h2><button className="quiet" onClick={onClose}>{close}</button></div>
    {children}
  </dialog>;
}
// Keyed by command id, as in the KDE app's chooser.
const choices = {
  "transaction.spent": ["Register", "Money left an account"],
  "transaction.received": ["Register", "Income or a refund"],
  "transaction.transfer": ["Register", "Between two bank accounts"],
  "reserve.setAside": ["Funds", "Move money into, out of or between satchels"],
  "card.pay": ["Cards", "Money set aside"],
  "split.record": ["People", "They owe you, or you owe them"],
  "settle.record": ["People", "Money you paid them or they paid you"],
  "transaction.postings": ["Register", "Any two accounts"],
};
export function AddChooser({ commands, onChoose, onSetup, onClose }) {
  return <Sheet id="add-title" className="add-chooser" title={t("Add — what happened?")} close={t("Cancel")} onClose={onClose} onKeyDown={(e) => {
    const command = commands[Number(e.key) - 1];
    if (/^[1-8]$/.test(e.key) && command) { e.preventDefault(); onChoose(command); }
  }}>
    <p>{t("Choose what happened. The form fills in the lines. You see the changes before you save.")}</p>
    <div className="choice-grid">{commands.map((command, i) => <button data-choice data-autofocus={i === 0 || undefined} key={command.id} onClick={() => onChoose(command)}>
      <Icon name={choices[command.id]?.[0] || "Register"} /><span><strong>{t(command.label)}</strong>{choices[command.id] && <small>{t(choices[command.id][1])}</small>}</span>
    </button>)}
      <button onClick={onSetup}><Icon name="Register" /><strong>{t("Set up accounts")}</strong></button>
    </div>
  </Sheet>;
}

export function isReserveAccount(account) {
  return account.kind === "pre-allocation" || account.kind === "debt-reserve";
}

export function bookLocation(book, identity) {
  const place = book?.local ? t("On this computer") : location.host;
  const detail = book?.location || identity;
  return detail ? t("%1 · %2", place, detail) : place;
}

export function BooksSheet({ book, onClose, onAction }) {
  return <Sheet id="books-title" className="books-sheet" title={t("Books")} close={t("Close")} onClose={onClose}>
    <div className="location"><strong>{book?.name || "Kabacus"}</strong><small>{bookLocation(book)}</small></div>
    <h3>{t("Open Recent")}</h3>
    {(book?.recent || []).map((source, i) => <button key={i} className="quiet" onClick={() => {onClose(); book.openRecent(source);}}>{source.name || source.filename || source.url || source.path}</button>)}
    {[["new", "New Books…"], ["open", "Open Books…"], ["save-copy", "Save a Copy As…"], ["connect", "Connect to a Server…"]].map(([id, label]) => <button key={id} className="quiet" onClick={() => onAction(id)}>{t(label)}</button>)}
  </Sheet>;

}
