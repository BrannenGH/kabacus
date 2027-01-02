// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { Recurring } from "./recurring";
import { Reserves } from "./reserves";
import { t, initializeLocale } from "./i18n";
import { Workspace } from "./workspace";
import { DeploymentWorkspace } from "./deployment";
import { useDialogHistory, keepsUnsavedChange } from "./phone-history";
import { readRoute, routeHref, nativeHref, workspacePages } from "./routes";
import { PhonePicker } from "./phone-picker";
import { useMedia, phoneQuery, desktopQuery } from "./form-factor";
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Api, exactAmount } from "./api";
import { stored } from "./local-books";
import { lastKnown } from "./last-known";
import "./style.css";
import { Reports } from "./reports";
import { AmountField } from "./amount-field";
import { Amount } from "./amount";
import { moneySide, registerLines } from "./amount-format";
import { accountCurrency, currencies } from "./operations";
import { OperationDialog } from "./operation-dialog";
import { Loans, People } from "./accounts";
import { Settings } from "./settings";
import { Assistant, Insights, linkDestination } from "./assistant";
import { Overview } from "./overview";
import { Activity } from "./activity";
import { AccountSetup } from "./account-setup";
import { CardDetails } from "./card-details";
import icon from "./icon.svg";
import { destinations, pageLabels, Icon, AddChooser, BooksSheet, bookLocation, isReserveAccount } from "./navigation";
import { AccountWorkspace, isIdleAccount, registerEntries, workspaceCurrent } from "./account-workspace";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const name = (account) => account.display_name || account.account;
const uncategorizedAccount = "expenses:uncategorized";
const accountWorkspaces = ["Funds", "Recurring"];
function Empty({ children }) {
  return <p className="empty">{children}</p>;
}
function CreditPage({ data, api, phone, selected, onSelect, disabled, onOperation }) {
  const entries = data.cash.cards.map(card => ({
    account: card.card,
    label: card.display_name || card.card,
    amounts: [card.owed].filter(Boolean),
    group: "",
  }));
  const current = workspaceCurrent(phone, selected, entries);
  const card = data.cash.cards.find(item => item.card === current);
  return <AccountWorkspace phone={phone} selected={current} entries={entries} onSelect={onSelect} listLabel="Credit" fallback={false} emptyLabel="No credit cards">
    {card && <section className="panel">
      <div className="panel-heading card-actions">
        <button onClick={() => onOperation({ kind: "purchase", card: card.card })} disabled={disabled}>{t("Record purchase")}</button>
        <button className="secondary" onClick={() => onOperation({ kind: "payment", card: card.card })} disabled={disabled}>{t("Pay card")}</button>
        {data.cash.unreserved_count > 0 && (
          <button className="secondary" onClick={() => onOperation({ kind: "fix" })} disabled={disabled}>{t("Add all reserve lines")}</button>
        )}
      </div>
      <div className="panel-heading">
        <div>
          <h2>{t("Set Aside for Credit Card Payments")}</h2>
          <p>{t("Set aside enough to pay each card in full.")}</p>
        </div>
        <span className="badge">{t("%1 unreserved", card.unreserved_count)}</span>
      </div>
      <article className="home">
        <h3>{card.display_name || card.card}</h3>
        <dl>
          {[[t("Owes"), card.owed], [t("Money set aside"), card.reserve_balance], [t("Still needed"), card.difference]].map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd><Amount value={value} /></dd></div>
          ))}
        </dl>
        <small>{t("%1 unreserved", card.unreserved_count)}</small>
        <CardDetails card={card} api={api} onOperation={disabled ? undefined : onOperation} />
      </article>
    </section>}
  </AccountWorkspace>;
}
export function App({ auth, book, onFileAction, deployment, nativeLink }) {
  const phone = useMedia(phoneQuery);
  const [api] = useState(() => book?.api || new Api(auth.token));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [sessionEnded, setSessionEnded] = useState(false);
  const [loading, setLoading] = useState(false);
  const native = !!window.__KABACUS_NATIVE__;
  const localBookId = !native && book?.local ? book.id : undefined;
  const scope = (deployment?.server || book?.source?.url)?.replace(/\/$/, "");
  const link = nativeLink && nativeLink.server === scope ? nativeLink : null;
  const linkedRoute = link && {
    page: link.page, registerOpen: link.register,
    account: link.page === "Register" ? link.account : "",
    workspaceAccount: workspacePages.includes(link.page) ? link.account : "",
  };
  const initial = useRef();
  if (!initial.current) {
    const savedPage = book?.state?.page || "Overview";
    const savedAccount = book?.state?.account || "";
    const books = new URLSearchParams(location.search).get("books");
    const route = localBookId && books !== String(localBookId) ? null : readRoute(location, native);
    initial.current = linkedRoute || route || {
      page: savedPage,
      account: savedPage === "Register" ? savedAccount : "",
      registerOpen: savedPage === "Register" && !!savedAccount,
      workspaceAccount: workspacePages.includes(savedPage) ? savedAccount : "",
    };
  }
  const [route, setRoute] = useState(initial.current);
  const { page: destination, account: openedAccount, registerOpen, workspaceAccount } = route;
  const page = !phone && destination === "More" ? "Overview" : destination;
  const [form, setForm] = useState(null);
  const [operationForm, setOperationForm] = useState(null);
  const [bankStatus, setBankStatus] = useState(null);
  const [showAllAccounts, setShowAllAccounts] = useState(() => {
    try { return localStorage.getItem("kabacus.showAllAccounts") === "1"; } catch { return false; }
  });
  const [bankSyncProblem, setBankSyncProblem] = useState(null);
  const [replacingBankConnection, setReplacingBankConnection] = useState(false);
  const [selectedRow,setSelectedRow]=useState(book?.state?.selected||"");
  const [chooser, setChooser] = useState(false);
  const [accountSetup, setAccountSetup] = useState(!!book?.setup);
  const [bookMenu, setBookMenu] = useState(false);
  const controller = useRef();
  const [toolbar, setToolbar] = useState(null);
  const accountWorkspace = accountWorkspaces.includes(page);
  const accountDetail = phone && accountWorkspace && workspaceAccount;
  const listDetailOpen = phone && ["Cards", "Loans", "People"].includes(page) && !!workspaceAccount;
  const listDetailTitle = listDetailOpen && (
    data?.accounts.find(item => item.account === workspaceAccount)?.display_name
    || data?.cash.cards.find(item => item.card === workspaceAccount)?.display_name
    || ""
  );
  const accountTitle = accountDetail && (
    data?.accounts.find(item => item.account === workspaceAccount)?.display_name
    || data?.cash.cards.find(item => item.card === workspaceAccount)?.display_name || workspaceAccount
  );
  const accountHeading = useRef(null);
  const selectWorkspaceAccount = account => navigate(page, "", false, account);
  useEffect(() => {
    if (!phone || !accountWorkspace) return;
    accountHeading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [phone, page, workspaceAccount]);
  const [phoneSearch, setPhoneSearch] = useState(false);
  const [registerQuery, setRegisterQuery] = useState("");
  const registerSearch = useRef(null);
  const phoneSearchButton = useRef(null);
  const categorizing = openedAccount === uncategorizedAccount;
  const registerTitle = categorizing ? t("Categorize") : openedAccount
    ? name(data?.accounts.find(a => a.account === openedAccount) || { account: openedAccount })
    : t("All transactions");
  const locationBeforeBack = useRef();
  locationBeforeBack.current = location.pathname + location.search + location.hash;
  const applyRoute = next => {
    setRoute(next);
    setPhoneSearch(false);
    setRegisterQuery("");
  };
  const closeRouteForms = () => {
    setForm(null); setOperationForm(null); setChooser(false); setBookMenu(false);
    setReplacingBankConnection(false);
  };
  useEffect(() => {
    const fallback = initial.current;
    const back = () => {
      if (keepsUnsavedChange()) {
        history.pushState({ kabacusBack: true }, "", locationBeforeBack.current);
        return;
      }
      closeRouteForms();
      applyRoute(readRoute(location, native) || fallback);
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const navigate = (page, account = "", registerOpen = false, workspaceAccount = "") => {
    const next = { page, account, registerOpen, workspaceAccount };
    const href = routeHref(next, localBookId, native);
    if (locationBeforeBack.current !== href) {
      history.pushState({ kabacusBack: true }, "", href);
      locationBeforeBack.current = href;
    }
    applyRoute(next);
  };
  const initialLocation = useRef(false);
  useEffect(() => {
    if (!auth.signedIn || initialLocation.current) return;
    initialLocation.current = true;
    if (!readRoute(location, native) && route.page !== "Overview") {
      const href = routeHref(route, localBookId, native);
      history.replaceState(history.state, "", href);
      locationBeforeBack.current = href;
    }
  }, [auth.signedIn]);
  const appliedLink = useRef(link);
  useEffect(() => {
    if (!link || link === appliedLink.current) return;
    appliedLink.current = link;
    if (keepsUnsavedChange()) return;
    closeRouteForms();
    const { page, account, registerOpen, workspaceAccount } = linkedRoute;
    navigate(page, account, registerOpen, workspaceAccount);
  }, [link]);
  const openRegister = account => navigate("Register", account, true);
  const backFromPage = () => {
    if (history.state?.kabacusBack) history.back();
    else go(registerOpen || accountDetail || listDetailOpen ? page : "More");
  };
  const destinationLink = item => ({
    href: routeHref({ page: item }, localBookId, native),
    onClick: event => {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      go(item);
    },
  });
  const openInKabacus = !native && !book?.local &&
    location.protocol === "https:" && destination !== "More"
    ? nativeHref(route, location.origin) : null;
  function focusRegisterSearch() {
    if (!data) return;
    if (page !== "Register" || (phone && !registerOpen)) {
      if (keepsUnsavedChange()) return;
      openRegister("");
    }
    if (phone) setPhoneSearch(true);
    requestAnimationFrame(() => registerSearch.current?.focus());
  }
  function closePhoneSearch() {
    setRegisterQuery("");
    setPhoneSearch(false);
    phoneSearchButton.current?.focus();
  }
  function onSearchKey(event) {
    if (event.key === "ArrowDown") {
      const row = document.querySelector("[data-register-row]");
      if (row) { event.preventDefault(); row.focus(); }
      return;
    }
    if (event.key !== "Escape") return;
    if (registerQuery) setRegisterQuery("");
    else if (phone) closePhoneSearch();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const retry = useRef();
  const serverHost = deployment ? new URL(deployment.server).host : location.host;
  const identity = deployment ? auth.identity : book?.location || auth.username;
  const delay = useRef(3000);
  const latestRefresh = useRef();
  // The last books shown, so a reopened app shows them at once while it loads the current ones.
  const savedKey = JSON.stringify(["snapshot", book?.id || location.origin, auth.identity || ""]);
  useEffect(() => {
    if (!auth.signedIn) return;
    stored("state", "get", savedKey).then(saved => {
      if (saved?.app === __APP_VERSION__) setData(current => current || saved.data);
    }).catch(() => {});
  }, [savedKey, auth.signedIn]);
  const signOut = auth.signOut && (async () => {
    await stored("state", "delete", savedKey).catch(() => {});
    await auth.signOut();
  });
  async function refresh() {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    setError("");
    try {
      const snapshot = await api.snapshot(current.signal);
      setData(snapshot);
      stored("state", "put", savedKey, { app: __APP_VERSION__, data: snapshot }).catch(() => {});
      clearTimeout(retry.current);
      delay.current = 3000;
    } catch (e) {
      // The session could not be renewed: sign in again rather than show old books.
      if (e.status === 401 && auth.signIn) setSessionEnded(true);
      if (e.name !== "AbortError") {
        setError(e.message);
        clearTimeout(retry.current);
        retry.current = setTimeout(
          () => latestRefresh.current(),
          delay.current,
        );
        delay.current = Math.min(delay.current * 2, 60000);
      }
    } finally {
      if (!current.signal.aborted) setLoading(false);
    }
  }
  latestRefresh.current = refresh;
  useEffect(() => {
    let day = new Date().toDateString();
    const tick = () => {
      const now = new Date().toDateString();
      if (day !== now) {
        day = now;
        latestRefresh.current();
      }
    };
    const resume = () => {
      if (document.visibilityState === "visible") {
        day = new Date().toDateString();
        latestRefresh.current();
      }
    };
    const timer = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [api]);
  useEffect(()=>{if(book?.activity?.expires_at)latestRefresh.current();},[book?.activity?.expires_at]);
  const go = (destination, replaceBankConnection = false) => {
    if (keepsUnsavedChange()) return;
    setReplacingBankConnection(replaceBankConnection);
    setForm(null); setOperationForm(null);
    navigate(destination);
  };
  const fixWarning = (warning) => {
    if (warning.code === "uncategorized" || warning.code === "clearing-not-cleared") {
      if (!keepsUnsavedChange()) openRegister(warning.code === "uncategorized" ? uncategorizedAccount : warning.accounts[0]);
    } else go(warning.code?.includes("reserve") ? "Cards" : warning.code?.includes("fund") ? "Funds" : "Register");
  };
  const openInsight = (link) => {
    if (keepsUnsavedChange()) return;
    if (link.page === "account" || link.page === "import") {
      openRegister(link.target);
      if (link.page === "import") setOperationForm({ kind: "statement-import", account: link.target });
    } else if (link.page === "transaction") {
      const tx = data?.transactions.find(item => String(item.id) === link.target);
      if (tx) setOperationForm({ kind: "edit", tx });
      else openRegister("");
    } else go(linkDestination(link) || "Overview");
  };
  const beginAdd=()=>{
    if(keepsUnsavedChange())return;
    setForm(null);setOperationForm(null);setChooser(true);
  };
  const choose = (command) => {
    setChooser(false);
    const account = page === "Funds" ? workspaceAccount : openedAccount;
    const kind = { "transaction.spent": "transaction", "transaction.received": "received", "reserve.setAside": "allocation" }[command.id];
    if (kind) setForm(kind === "received" ? {kind, to: account} : { kind, from: account });
    else setOperationForm({ kind: { "settle.record": "settle", "card.pay": "payment", "split.record": "split", "transaction.split": "split", "transaction.transfer": "transfer", "transaction.postings": "postings" }[command.id], account });
  };
  const rememberedAccount = workspacePages.includes(page) ? workspaceAccount : openedAccount;
  const windowTitle = deployment?.name || `${t(pageLabels[page] || "More")} — Kabacus`;
  useEffect(() => { document.title = windowTitle; }, [windowTitle]);
  useEffect(() => { book?.remember?.({ page, account: rememberedAccount, selected: selectedRow }, windowTitle); },
    [page, rememberedAccount, selectedRow, book?.id, windowTitle]);
  const latest = useRef();
  latest.current = { data, error, go, beginAdd, bookMenu, focusRegisterSearch };
  useEffect(() => {
    let goUntil = 0;
    const keys = (event) => {
      const { data, error, go, beginAdd } = latest.current;
      const editing = event.target.closest("input, textarea, select, [contenteditable=true]");
      if (document.querySelector(".workspace-dialog[open], .account-setup[open]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        const form = document.querySelector(".bookkeeping-dialog form");
        if (form?.checkValidity()) { event.preventDefault(); form.requestSubmit(); }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f"
        && data && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        latest.current.focusRegisterSearch();
        return;
      }
      const native=!!window.__TAURI_INTERNALS__;
      if(native&&(event.ctrlKey||event.metaKey)&&/^[1-9]$/.test(event.key)){event.preventDefault();go(destinations[Number(event.key)-1]);return;}
      if((event.ctrlKey||event.metaKey)&&event.key===","){event.preventDefault();go("Settings");return;}
      if(native&&((event.ctrlKey&&event.key.toLowerCase()==="n")||event.key==="F5")){event.preventDefault();if(event.key==="F5")latestRefresh.current();else if(data&&!error)beginAdd();return;}
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        if (latest.current.bookMenu) setBookMenu(false);
        return;
      }
      if (editing || event.altKey || event.ctrlKey || event.metaKey || document.querySelector("dialog[open]")) return;
      if (event.key.toLowerCase() === "g") { goUntil = Date.now() + 1500; return; }
      if (/^[1-9]$/.test(event.key) && Date.now() < goUntil) { event.preventDefault(); go(destinations[Number(event.key)-1]); goUntil = 0; }
      else if (event.key.toLowerCase() === "n" && data && !error) { event.preventDefault(); beginAdd(); }
      else if (event.key.toLowerCase() === "r") { event.preventDefault(); latestRefresh.current(); }
      else if (event.key === "/") { event.preventDefault(); latest.current.focusRegisterSearch(); }
    };
    window.addEventListener("keydown", keys); return () => window.removeEventListener("keydown", keys);
  }, []);
  const saved = () => {
    refresh();
  };
  const simplefinOffered = data?.commands?.commands?.some(command => command.tool === "get_simplefin_connection");
  const automaticBankSync = bankStatus?.automatic_sync && Number.isInteger(bankStatus?.pending_count);
  const openBankSync = () => bankStatus?.connected ? setOperationForm({kind: "bank-sync"}) : go("Settings");
  const openPendingImport = () => setOperationForm({ kind: "bank-sync", pending: true });
  async function reloadBankStatus(signal) {
    if (!simplefinOffered) return;
    try { setBankStatus(await api.request("/simplefin/connection", {signal})); }
    catch (failure) { if (failure.name !== "AbortError") setBankStatus(null); }
  }
  useEffect(() => {
    if (!simplefinOffered) { setBankStatus(null); return; }
    const abort = new AbortController();
    reloadBankStatus(abort.signal);
    return () => abort.abort();
  }, [api, simplefinOffered]);
  const importNotice = useRef(0);
  useEffect(() => {
    const count = Number.isInteger(bankStatus?.pending_count) ? bankStatus.pending_count : 0;
    if (count > importNotice.current && typeof Notification !== "undefined") {
      const body = t("Transactions to import (%1)", count);
      const show = () => { try { new Notification("Kabacus", { body }); } catch { /* the session has no notification service */ } };
      if (Notification.permission === "granted") show();
      else if (Notification.permission === "default") Notification.requestPermission().then(permission => { if (permission === "granted") show(); }).catch(() => {});
    }
    importNotice.current = count;
  }, [bankStatus]);

  useEffect(() => {
    setBankSyncProblem(null);
    if (!auth.signedIn || !automaticBankSync) return;
    const abort = new AbortController();
    let syncing = false;
    async function run() {
      if (syncing || document.visibilityState !== "visible" || document.querySelector("dialog[open]")) return;
      syncing = true;
      try {
        const { head } = await api.request("/version", { signal: abort.signal });
        const result = await api.request("/simplefin/sync", {
          method: "POST", head, body: { automatic: true }, signal: abort.signal,
        });
        if (!abort.signal.aborted) {
          if (!result.skipped) setBankSyncProblem(null);
          reloadBankStatus(abort.signal);
        }
      } catch (error) {
        if (!abort.signal.aborted && error.status !== 409 && error.status !== 403) setBankSyncProblem(error);
      } finally {
        syncing = false;
      }
    }
    run();
    const timer = setInterval(run, 15 * 60 * 1000);
    document.addEventListener("visibilitychange", run);
    return () => {
      abort.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [api, auth.signedIn, automaticBankSync]);

  useEffect(() => {
    if (!auth.signedIn) return;
    latestRefresh.current();
    const wake = () => {
      if (document.visibilityState === "visible") latestRefresh.current();
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    const interval = setInterval(wake, 60000);
    return () => {
      controller.current?.abort();
      clearTimeout(retry.current);
      clearInterval(interval);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [auth.signedIn]);
  useEffect(() => {
    if (!auth.signedIn || !data || book?.local || !auth.identity) return;
    const key = JSON.stringify(["kabacus.account-setup", book?.source?.url || serverHost, auth.identity]);
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "shown");
    setAccountSetup(true);
  }, [auth.signedIn, auth.identity, data, book?.local, book?.source?.url, serverHost]);

  if (!auth.signedIn || sessionEnded)
    return (
      <main className="signin">
        <img className="brand-icon" src={icon} alt="" />
        <h1>{t("Sign in to %1", book?.filename || location.host)}</h1>
        <p>{t("Not signed in")}</p>
        <button className="quiet" onClick={()=>onFileAction?.("welcome")}>{t("Back to my books")}</button>
        <button onClick={() => auth.signIn().then(() => { setSessionEnded(false); refresh(); }).catch((e) => setError(e.message))}>
          {t("Sign in")}
        </button>
        {error && <p role="alert">{error}</p>}
      </main>
    );

  return (
    <div className="shell">
      {phone && <header className="phone-appbar">
        {registerOpen || accountDetail || listDetailOpen || ["Loans", "People", "Reports", "Activity", "Recurring", "Assistant", "Settings"].includes(page)
          ? <><button className="quiet" aria-label={t("Back")} title={t("Back")} onClick={backFromPage}><Icon name="Back" /></button><strong>{registerOpen ? registerTitle : listDetailTitle || accountTitle || t(pageLabels[page])}</strong></>
          : deployment
            ? <span className="phone-books-name deployment-brand"><img className="brand-icon" src={deployment.logo || icon} alt="" /><span>{deployment.name}</span></span>
            : <button className="quiet phone-books-name" aria-haspopup="dialog" onClick={() => setBookMenu(true)}><span>{book?.name || "Kabacus"}</span><Icon name="Chevron" /></button>}
        {!accountWorkspace && <button ref={phoneSearchButton} className="quiet" aria-label={t("Search")} title={t("Search")} aria-expanded={phoneSearch && page === "Register"} onClick={phoneSearch ? closePhoneSearch : focusRegisterSearch}><Icon name="Search" /></button>}
        {/* A native popover closes on Esc, a tap outside or a choice. */}
        <button className="quiet overflow-button" aria-label={t("More")} title={t("More")} popoverTarget="phone-overflow"><Icon name="Overflow" /></button>
        <div id="phone-overflow" className="phone-overflow" popover="auto" onClick={(event) => { if (event.target.closest("button, a")) event.currentTarget.hidePopover(); }}>
          <button className="quiet" data-action="refresh" onClick={refresh}>{t("Refresh")}</button>
          {registerOpen && data?.accounts.some(item => item.account === openedAccount && !item.synthetic && ((item.kind === "money" || item.kind === "revolving-debt") || (/^(assets|liabilities):/.test(item.account) && !["parent", "debt-reserve", "pre-allocation"].includes(item.kind)))) && <button className="quiet" disabled={!!error || loading} onClick={() => setOperationForm({kind: "statement-import", account: openedAccount})}>{t("Import statement…")}</button>}
          {bankStatus && registerOpen && data?.accounts.some(item => item.account === openedAccount && item.simplefin_linked) && <button className="quiet" onClick={openBankSync}>{bankStatus.connected ? t("Sync") : t("Connect")}</button>}
          {registerOpen && <button className="quiet" onClick={() => setOperationForm({kind: "reconcile", account: openedAccount})}>{t("Reconcile…")}</button>}
          {!deployment && <button className="quiet" onClick={() => setBookMenu(true)}>{t("Books")}</button>}
          {openInKabacus && <a className="quiet native-link" href={openInKabacus}>{t("Open a book in Kabacus.")}</a>}
        </div>
      </header>}
      {phone && phoneSearch && page === "Register" && <div className="phone-search"><input ref={registerSearch} type="search" name="search" autoComplete="off" spellCheck={false} aria-label={t("Search")} placeholder={t("Search payee, memo, account")} value={registerQuery} onChange={e => setRegisterQuery(e.target.value)} onKeyDown={onSearchKey} autoFocus /></div>}
      {phone && bookMenu && <BooksSheet book={book} onClose={() => setBookMenu(false)} onAction={id => {setBookMenu(false); onFileAction?.(id);}} />}
      {!phone && <>
      <aside>
        {deployment ? <div className="brand deployment-brand">
          <img className="brand-icon" src={deployment.logo || icon} alt="" /><span>{deployment.name}<small>{serverHost}</small></span>
        </div> : !window.__KABACUS_NATIVE_MENU__ && <button className="brand quiet" aria-haspopup="menu" popoverTarget="book-menu">
          <img className="brand-icon" src={icon} alt="" /><span>{book?.name || "Kabacus"}<small>{book?.filename || location.host}</small></span><Icon name="Chevron" />
        </button>}
        {!deployment && !window.__KABACUS_NATIVE_MENU__ && <div id="book-menu" className="book-menu" role="menu" aria-label={t("Books")} popover="auto"
          onToggle={event => { if (event.newState === "open") event.currentTarget.firstElementChild?.focus(); }}
          onBlur={event => {
            const menu = event.currentTarget;
            if (event.relatedTarget && !menu.contains(event.relatedTarget) && event.relatedTarget.popoverTargetElement !== menu && menu.matches(":popover-open")) menu.hidePopover();
          }}
          onKeyDown={event => {
            const items = Array.from(event.currentTarget.children);
            const index = items.indexOf(event.target);
            const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length, Home: 0, End: items.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            event.stopPropagation();
            items[next]?.focus();
          }}>{[
          ["new-window", "New Window"], ["new", "New Books…"], ["open", "Open Books…"], ["recent", "Open Recent"], ["save-copy", "Save a Copy As…"], ["close", "Close Window"], ["connect", "Connect to a Server…"]
        ].map(([id, label]) => <button role="menuitem" tabIndex={-1} key={id} onClick={event => { event.currentTarget.parentElement.hidePopover(); onFileAction?.(id); }}>{t(label)}</button>)}</div>}
        <form className="sidebar-search" role="search" onSubmit={event => {
          event.preventDefault();
          const text = event.currentTarget.elements["sidebar-search"].value.trim();
          if (!data || keepsUnsavedChange()) return;
          event.currentTarget.reset();
          openRegister("");
          setRegisterQuery(text);
        }}><input type="search" name="sidebar-search" autoComplete="off" spellCheck={false} aria-label={t("Search payee, memo, account")} placeholder={t("Search payee, memo, account")} /></form>
        <div className="nav-spacer" />
        <nav aria-label={t("Go")}>
          <a {...destinationLink("Assistant")} data-destination="Assistant" aria-label={t("Assistant")} className={page === "Assistant" ? "active" : ""} aria-current={page === "Assistant" ? "page" : undefined}><Icon name="Assistant" />{t("Assistant")}</a>
          {destinations.map(item => (
            <a
              key={item}
              {...destinationLink(item)}
              data-destination={item}
              aria-label={t(pageLabels[item])}
              className={page === item ? "active" : ""}
              aria-current={page === item ? "page" : undefined}
            >
              <Icon name={item} />
              {t(pageLabels[item])}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <a className="quiet settings-action" data-destination="Settings" aria-current={page === "Settings" ? "page" : undefined} aria-label={t("Settings")} title={t("Settings")} {...destinationLink("Settings")}><Icon name="Settings" />{t("Settings")}</a>
          {openInKabacus && <a className="quiet native-link" href={openInKabacus}>{t("Open a book in Kabacus.")}</a>}
          <div className="location"><span className="status-dot" /> <strong>{book?.local ? t("On this computer") : serverHost}</strong><small>{identity ? t("%1 · %2", identity, t("All changes saved")) : t("All changes saved")}</small></div>
          {book?.activity?.agent && <p role="status">{t("%1 is working in these books", book.activity.agent)}</p>}
          {signOut && <button className="quiet" onClick={signOut}>{t("Sign out")}</button>}
        </div>
      </aside></>}
      <div className="workspace">
        <main aria-busy={loading || undefined}>
          <div className={page === "Overview" ? "page-heading overview-heading" : "page-heading"}>
            <div>

              <h1 ref={accountHeading} tabIndex={phone && accountWorkspace ? -1 : undefined}>{accountTitle || (page === "Funds" ? t("Money I’ve Set Aside") : t(pageLabels[page] || "More"))}</h1>

            </div>
            <div className="header-actions">
              {accountWorkspace && !phone && <div className={page === "Funds" ? "satchel-toolbar" : undefined} ref={setToolbar} />}
              {!accountWorkspace && <button disabled={!data || loading || !!error} data-action="add" aria-label={t("Add")} onClick={beginAdd}><Icon name="Add" />{t("Add")}</button>}
              <button className="secondary" data-action="refresh" aria-label={t("Refresh")} onClick={refresh} disabled={loading}><Icon name="Refresh" />{loading ? t("Loading…") : t("Refresh")}</button>
            </div>
          </div>
          {error && (
            <div className="banner error" role="alert">
              {error}{" "}
              <button className="quiet" onClick={refresh}>
                {t("Retry")}
              </button>
              {auth.signIn && (
                <button
                  className="quiet"
                  onClick={() =>
                    auth.signIn().catch((e) => setError(e.message))
                  }
                >
                  {t("Sign in")}
                </button>
              )}
            </div>
          )}
          {phone && page === "More" && <section className="phone-more">
            {["Recurring", "Loans", "People", "Reports", "Activity", "Assistant", "Settings"].map(item => <a key={item} data-destination={item} className={item === "Settings" ? "quiet settings-action" : "quiet"} {...destinationLink(item)}><Icon name={item} />{t(pageLabels[item])}<Icon name="Forward" /></a>)}
            {!deployment && <><h2>{t("Books")}</h2><div className="location"><strong>{book?.name || "Kabacus"}</strong><small>{bookLocation(book, auth.username)}</small></div>
            <button className="quiet" onClick={() => setBookMenu(true)}>{t("Switch Books…")}</button>
            <button className="quiet" onClick={() => onFileAction?.("connect")}>{t("Connect to a Server…")}</button></>}
          </section>}
          {page === "Assistant" && <Assistant api={api} onSettings={() => go("Settings")} onChanged={saved} />}
          {page === "Settings" && (
            <Settings onUpdated={refresh}
              data={data}
              api={api}
              auth={{ ...auth, signOut }} book={book} deployment={deployment} bankStatus={bankStatus} bankSyncProblem={bankSyncProblem?.message} replacingBankConnection={replacingBankConnection} onBankChanged={() => { setBankSyncProblem(null); reloadBankStatus(); refresh(); }} onBankSync={openBankSync}
            />
          )}
          {!data ? (
            // Without books there is nothing to show; an error says why above.
            !error && <Empty>{t("Loading…")}</Empty>
          ) : (
            <>
              {page !== "Overview" && data.cash.warnings
                .filter(warning => warning.code !== "uncategorized" || page !== "Register" || !categorizing)
                .filter(warning => page !== "Register" || warning.code !== "duplicate-display-name" ||
                  !warning.accounts?.length || !warning.accounts.every(id => data.accounts.some(account =>
                    account.account === id && isReserveAccount(account))))
                .map((warning, i) => (
                  <div className="banner warning" key={i}>
                    {warning.message}
                    <button className="quiet" onClick={() => fixWarning(warning)}>
                      {t("Fix")}
                    </button>
                  </div>
                ))}
              {page === "Overview" && <Overview data={data} api={api} onSaved={refresh} onFix={fixWarning}
                insights={<Insights api={api} revision={data.version?.head} onOpen={openInsight} />}
                onAccount={openRegister} onReserve={(fund)=>setForm({kind:"allocation",from:fund?.home,to:fund?.account})}
                onReserves={() => go("Funds")} onCredit={() => go("Cards")}
                pending={bankStatus?.pending_count} onReviewImports={openPendingImport}
                reconnect={bankSyncProblem?.code === "simplefin_reconnect" ? bankSyncProblem.message : null}
                onReconnect={() => go("Settings", true)} />}
              {page === "Loans" && (
                <Loans data={data} phone={phone} selected={workspaceAccount} onSelect={selectWorkspaceAccount}>
                  {account => <Register
                    key={account}
                    phone={phone} query={registerQuery} onQuery={setRegisterQuery}
                    searchRef={registerSearch} onSearchKey={onSearchKey}
                    data={data} api={api} account={account} onAccountChange={selectWorkspaceAccount}
                    selected={selectedRow} onSelect={setSelectedRow} activity={book?.activity}
                    bankStatus={bankStatus} onBankSync={openBankSync}
                    onOperation={!error && !loading ? setOperationForm : undefined}
                  />}
                </Loans>
              )}
              {page === "People" && <People api={api} phone={phone} person={workspaceAccount} onPerson={selectWorkspaceAccount} />}
              {page === "Reports" && <Reports api={api} data={data} />}
              {page === "Register" && (
                <AccountWorkspace className="transactions-workspace" phone={phone} selected={openedAccount}
                  entries={registerEntries(data, showAllAccounts)} fallback={false} open={!phone || registerOpen}
                  onSelect={openRegister}
                  leading={<>
                    <button className={`panel all-transactions${openedAccount === "" ? " selected" : ""}`} aria-current={openedAccount === "" || undefined} onClick={() => openRegister("")}>{t("All transactions")}<Icon name="Forward" /></button>
                    {(showAllAccounts || data.accounts.some(isIdleAccount)) && <label className="show-all-accounts">
                      <input type="checkbox" role="switch" checked={showAllAccounts} onChange={event => {
                        setShowAllAccounts(event.target.checked);
                        try { localStorage.setItem("kabacus.showAllAccounts", event.target.checked ? "1" : "0"); } catch { /* Storage may be unavailable. */ }
                      }} />{t("Show all")}
                    </label>}
                  </>}>
                  {(!phone || registerOpen) && <Register
                    key={categorizing ? "categorize" : "register"}
                    phone={phone} query={registerQuery} onQuery={setRegisterQuery}
                    searchRef={registerSearch} onSearchKey={onSearchKey}
                    data={data}
                    api={api}
                    account={openedAccount}
                    onAccountChange={openRegister}
                    selected={selectedRow} onSelect={setSelectedRow} activity={book?.activity}
                    bankStatus={bankStatus} onBankSync={openBankSync}
                    onOperation={!error && !loading ? setOperationForm : undefined}
                  />}
                </AccountWorkspace>
              )}
              {page === "Recurring" && <Recurring api={api} accounts={data.accounts} commodity={data.cash.cash_on_hand.commodity} revision={data.version?.head}
                onSaved={saved} phone={phone} account={workspaceAccount} onAccount={selectWorkspaceAccount} toolbar={toolbar} />}
              {page === "Funds" && <Reserves api={api} accounts={data.accounts} cash={data.cash} revision={data.version?.head}
                phone={phone} account={workspaceAccount} onAccount={selectWorkspaceAccount} toolbar={toolbar} onCredit={() => go("Cards")}
                onSaved={saved} onAllocate={fund => setForm(fund ? { kind: "allocation", from: fund.home, to: fund.account } : "allocation")} onPayment={id => {
                  const tx = data.transactions.find(item => String(item.id) === String(id));
                  if (tx) setOperationForm({ kind: "edit", tx });
                }} />}
              {page === "Cards" && (
                <CreditPage data={data} api={api} phone={phone} selected={workspaceAccount} onSelect={selectWorkspaceAccount}
                  disabled={loading || !!error} onOperation={setOperationForm} />
              )}
              {page === "Activity" && (
                <Activity api={api} data={data} onOpen={setOperationForm} />
              )}

            </>
          )}
        </main>
      </div>
      {phone && <>
        <nav className="phone-tabs" aria-label={t("Go")}>{["Overview", "Register", "Funds", "Cards", "More"].map(item => <a key={item} data-destination={item} aria-label={t(item === "More" ? "More" : pageLabels[item])} aria-current={(item === page || (item === "More" && ["Loans", "People", "Reports", "Activity", "Recurring", "Assistant", "Settings"].includes(page))) ? "page" : undefined} {...destinationLink(item)}><Icon name={item} /><span>{t(item === "More" ? "More" : pageLabels[item])}</span></a>)}</nav>
        {!["Overview", "More", "Reports", "Activity", "Recurring", "Assistant", "Settings"].includes(page) && <button className="phone-fab" aria-label={t("Add")} title={t("Add")} disabled={!data || loading || !!error} onClick={beginAdd}><Icon name="Add" /></button>}
      </>}
      {chooser && data?.commands?.add && <AddChooser commands={data.commands.add} onChoose={choose}
        onSetup={() => { setChooser(false); setAccountSetup(true); }}
        onClose={() => setChooser(false)} />}
      {accountSetup && data && <AccountSetup
        active={!operationForm} data={data} api={api} status={bankStatus} local={book?.local}
        disabled={!!error || loading}
        onBankChanged={() => { reloadBankStatus(); refresh(); }}
        onImport={setOperationForm} onClose={() => setAccountSetup(false)} />}
      {operationForm && (
        <OperationDialog
          key={`${operationForm.kind}:${operationForm.tx?.id || ""}`}
          onInspect={setOperationForm}
          {...operationForm}
          disabled={!!error || loading}
          data={data}
          api={api}
          onClose={() => setOperationForm(null)}
          onSaved={(result) => { setOperationForm(null); saved(result); }}
          onUpdated={() => { saved(); if (operationForm.kind === "bank-sync") reloadBankStatus(); }}
          onCategorize={() => { setOperationForm(null); setAccountSetup(false); openRegister(uncategorizedAccount); }}
          onSwitch={(values) => {
            setOperationForm(null);
            setForm({ kind: "transaction", keepSpent: true, from: values.card, to: values.category, description: values.description, memo: values.memo, amount: values.amount });
          }}
        />
      )}
      {form && (
        <WriteDialog
          kind={typeof form === "string" ? form : form.kind}
          defaults={typeof form === "object" ? form : {}}
          disabled={!!error || loading}
          data={data}
          api={api}
          onClose={() => setForm(null)}
          onSaved={(result) => { setForm(null); saved(result); }}
          onSwitch={(values) => {
            setForm(null);
            setOperationForm({ kind: "purchase", card: values.card, prefill: values });
          }}
        />
      )}
    </div>
  );
}
// Mount only the rows near the window. A full register of thousands of
// transactions is too much DOM to scroll.
function useSlice(count, fallback) {
  const anchor = useRef(null);
  const [unit, setUnit] = useState(fallback);
  const [range, setRange] = useState([0, Math.min(count, 20)]);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      const box = anchor.current;
      if (!box || !count) return;
      const sample = box.querySelector("tbody tr:not([aria-hidden='true'])");
      const height = sample?.getBoundingClientRect().height || 0;
      if (height > 48 && Math.abs(height - unit) > 2) setUnit(Math.round(height));
      const size = Math.max(unit, 48);
      const top = box.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(-top / size) - 4);
      let end = Math.min(count, Math.max(start + 1, Math.ceil((-top + window.innerHeight) / size) + 8));
      // The last rows sit inside one screen of leftover spacer, so mount them
      // or the scroll stops on the row before the end.
      if ((count - end) * size <= window.innerHeight + size) end = count;
      setRange((prev) => (prev[0] === start && prev[1] === end ? prev : [start, end]));
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [count, unit]);
  const start = Math.min(range[0], count);
  const end = Math.min(Math.max(range[1], start), count);
  return { anchor, start, end, before: start * unit, after: Math.max(0, count - end) * unit };
}
function BlockSpacer({ height }) {
  if (height <= 0) return null;
  return <div aria-hidden="true" style={{ height }} />;
}
function Transactions({ transactions, onOperation, selected, onSelect, activity }) {
  const slice = useSlice(transactions.length, 120);
  if (!transactions.length) return <Empty>{t("No transactions")}</Empty>;
  return (
    <div className="table-wrap" ref={slice.anchor}>
      <BlockSpacer height={slice.before} />
      <table>
        <thead>
          <tr>
            <th>{t("Date")}</th>
            <th>{t("Payee")}</th>
            <th>{t("Postings")}</th>
            <th>{t("Details")}</th>
          </tr>
        </thead>
        <tbody>
          {transactions.slice(slice.start, slice.end).map((tx) => (
            <tr key={tx.id} aria-selected={selected===String(tx.id)} onClick={()=>onSelect?.(String(tx.id))} onFocus={()=>onSelect?.(String(tx.id))} className={activity?.changed?.includes(tx.id)?"agent-changed":""} title={activity?.changed?.includes(tx.id)?activity.changed_by:undefined}
              data-register-row={!onOperation || undefined} tabIndex={onOperation ? undefined : 0}>
              <td className="date">{tx.date}</td>
              <td>
                <strong title={tx.payee}>{tx.payee || "—"}</strong>
                <small className="block" title={tx.memo}>{tx.memo}</small>
                {onOperation && <div className="row-actions">
                  {[["edit", "Edit"], ["void", "Void"], ["status", "Review"]].map(([kind, label]) => (
                    <button key={kind} className="quiet" data-register-row={kind === "edit" || undefined}
                      title={kind === "edit" ? tx.payee : undefined}
                      onClick={() => onOperation({ kind, tx })}>{t(label)}</button>
                  ))}
                </div>}
              </td>
              <td>
                {tx.postings.map((posting, i) => (
                  <div className="posting" key={i}>
                    <span>{posting.account}</span>
                    <Amount value={posting.amount} />
                  </div>
                ))}
              </td>
              <td>
                <span className={`badge ${tx.unreserved ? "attention" : ""}`}>
                  {tx.unreserved
                    ? t("unreserved")
                    : ["*", "cleared"].includes(tx.status)
                      ? t("Check")
                      : ["!", "pending"].includes(tx.status)
                        ? t("Review")
                        : t("Unknown")}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <BlockSpacer height={slice.after} />
    </div>
  );
}
// The dot shows a cleared transaction to the eye; the hidden word reads it out.
function ClearedMark({ status }) {
  const cleared = ["*", "cleared"].includes(status);
  return <span className="cleared-mark"><span aria-hidden="true">{cleared ? "●" : "○"}</span>{cleared && <span className="visually-hidden">{t("Cleared")}</span>}</span>;
}
// Newest day first, and within a day the latest entry first. Only the days
// near the window are mounted; the spacers keep the scroll length.
function RegisterDays({ rows, row }) {
  const groups = useMemo(() => {
    const byDay = new Map();
    rows.forEach((entry, index) => {
      const list = byDay.get(entry.date);
      if (list) list.push([entry, index]);
      else byDay.set(entry.date, [[entry, index]]);
    });
    return [...byDay.keys()].sort().reverse().map((day) => {
      const items = byDay.get(day).reverse();
      return { day, items, height: 40 + items.length * 80 };
    });
  }, [rows]);
  const anchor = useRef(null);
  const [range, setRange] = useState([0, 2]);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      const node = anchor.current;
      if (!node || !groups.length) return;
      const top = node.getBoundingClientRect().top;
      const viewTop = -top - 80;
      const viewBottom = -top + window.innerHeight + 160;
      let offset = 0;
      let start = 0;
      while (start < groups.length && offset + groups[start].height < viewTop) {
        offset += groups[start].height;
        start += 1;
      }
      let end = start;
      let cursor = offset;
      while (end < groups.length && cursor < viewBottom) {
        cursor += groups[end].height;
        end += 1;
      }
      if (end === start) end = Math.min(groups.length, start + 1);
      const tail = groups.slice(end).reduce((sum, group) => sum + group.height, 0);
      if (tail <= window.innerHeight + 80) end = groups.length;
      setRange((prev) => (prev[0] === start && prev[1] === end ? prev : [start, end]));
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [groups]);
  const start = Math.min(range[0], groups.length);
  const end = Math.min(Math.max(range[1], start), groups.length);
  const before = groups.slice(0, start).reduce((sum, group) => sum + group.height, 0);
  const after = groups.slice(end).reduce((sum, group) => sum + group.height, 0);
  return <div className="phone-register" ref={anchor}>
    {before > 0 && <div style={{ height: before }} />}
    {groups.slice(start, end).map((group) => <section key={group.day}>
      <h3>{group.day}</h3>{group.items.map(([entry, index]) => row(entry, index))}
    </section>)}
    {after > 0 && <div style={{ height: after }} />}
  </div>;
}
function Register({ phone, query, onQuery, searchRef, onSearchKey, data, api, onOperation, account = "", onAccountChange: setAccount, selected, onSelect, activity, bankStatus, onBankSync }) {
  const [unreserved, setUnreserved] = useState(false);
  const unreservedSwitch = useRef(null);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const current = result?.account === account ? result : null;
  const kind = data.accounts.find(a => a.account === account)?.kind;
  const lines = useMemo(() => current?.lines && registerLines(current.lines, kind), [current, kind]);
  const error = current?.error;
  useEffect(() => {
    setResult(null);
    if (!account) return;
    const controller = new AbortController();
    api
      .request(`/register/${encodeURIComponent(account)}`, {
        signal: controller.signal,
      })
      .then(lines => { if (!controller.signal.aborted) setResult({ account, lines }); })
      .catch((e) => {
        if (!controller.signal.aborted) setResult({ account, error: e.message });
      });
    return () => controller.abort();
  }, [account, data, api, attempt]);
  // Filtering every transaction waits for typing to settle.
  const settledQuery = useDeferredValue(query.trim());
  const searchQuery = settledQuery.toLowerCase();
  const byId = useMemo(() => new Map(data.transactions.map((tx) => [tx.id, tx])), [data.transactions]);
  const transactions = useMemo(() => data.transactions.filter(
    (tx) =>
      (!unreserved || tx.unreserved) &&
      `${tx.payee} ${tx.memo} ${tx.postings.map((p) => p.account).join(" ")}`
        .toLowerCase()
        .includes(searchQuery),
  ), [data.transactions, unreserved, searchQuery]);
  const visibleLines = useMemo(() => (lines || []).filter(
    (line) =>
      (!unreserved || byId.get(line.id)?.unreserved) &&
      `${line.payee} ${line.memo} ${line.other_account}`.toLowerCase().includes(searchQuery),
  ), [lines, unreserved, searchQuery, byId]);
  const lineWindow = useSlice(visibleLines.length, 64);
  const noRows = account ? !visibleLines.length : !transactions.length;
  function onRowKey(event) {
    if (!event.target.matches("[data-register-row]") || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    const rows = Array.from(event.currentTarget.querySelectorAll("[data-register-row]"));
    const next = rows[rows.indexOf(event.target) + (event.key === "ArrowUp" ? -1 : 1)];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }
  return (
    <section className="panel" onKeyDown={onRowKey}>
      <div className="panel-heading">
        <div>
          <h2>{t(account === uncategorizedAccount ? "Categorize" : "Transactions")}</h2>
        </div>
      </div>
      <div className="filters" hidden={phone}>
        <label className="checkbox">
          <input
            ref={unreservedSwitch}
            type="checkbox"
            checked={unreserved}
            onChange={(e) => setUnreserved(e.target.checked)}
          />
          {t("Unreserved only")}
        </label>
        {account && onOperation && (
          <>
            <span>
              {t(
                data.accounts.find((a) => a.account === account)?.synthetic
                  ? "Synthetic account"
                  : "Real account",
              )}
            </span>
            <button
              className="secondary"
              onClick={() => onOperation({ kind: "account-type", account })}
            >
              {t("Account type")}
            </button>
            {bankStatus && data.accounts.some(item => item.account === account && item.simplefin_linked) && <button className="secondary" onClick={onBankSync}>{bankStatus.connected ? t("Sync") : t("Connect")}</button>}
            {data.accounts.some(item => item.account === account && !item.synthetic && ((item.kind === "money" || item.kind === "revolving-debt") || (/^(assets|liabilities):/.test(item.account) && !["parent", "debt-reserve", "pre-allocation"].includes(item.kind)))) && (
              <button className="secondary" onClick={() => onOperation({ kind: "statement-import", account })}>{t("Import statement…")}</button>
            )}
            <button
              onClick={() =>
                onOperation({
                  kind: "reconcile",
                  account,
                })
              }
            >
              {t("Reconcile…")}
            </button>
          </>
        )}
        <label>
          {t("Search")}
          <input
            ref={phone ? null : searchRef}
            type="search"
            name="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder={t("Search payee, memo, account")}
          />
        </label>
        <label>
          {t("Account")}
          <select value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">{t("All")}</option>
            {data.accounts.map((a) => (
              <option key={a.account} value={a.account}>
                {name(a)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <div className="empty">
          <div role="alert">
            <strong>{t("Can't load this register")}</strong>
            <p>{error}</p>
          </div>
          <button className="secondary" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>{t("Retry")}</button>
        </div>
      ) : account && !lines ? (
        <p className="empty" role="status">{t("Loading…")}</p>
      ) : noRows ? (
        <div className="empty">
          <p role="status">{settledQuery ? t("No transactions match “%1”", settledQuery)
            : t(unreserved ? "No unreserved transactions" : "No transactions")}</p>
          {settledQuery ? <button className="secondary" onClick={() => { onQuery(""); searchRef.current?.focus(); }}>{t("Clear search")}</button>
            : unreserved && <button className="secondary" onClick={() => { setUnreserved(false); unreservedSwitch.current?.focus(); }}>{t("All transactions")}</button>}
        </div>
      ) : phone && !account ? <RegisterDays rows={transactions} row={tx => <button key={tx.id} className="register-row quiet" data-register-row onClick={() => onOperation?.({kind:"edit",tx})}><ClearedMark status={tx.status} /><span className="grow"><strong>{tx.payee}</strong><small>{tx.memo}</small></span><Amount value={moneySide(tx, data.accounts)} flow /></button>} /> : !account ? (
        <Transactions
          transactions={[...transactions].reverse()}
          onOperation={onOperation}
          selected={selected} onSelect={onSelect} activity={activity}
        />
      ) : (
        phone ? <RegisterDays rows={visibleLines} row={(line, i) => <button className="register-row quiet" data-register-row key={`${line.id}-${i}`} onClick={() => {onSelect?.(String(line.id)); const tx = byId.get(line.id); if (tx && onOperation) onOperation({kind: "edit", tx});}}>
            <ClearedMark status={byId.get(line.id)?.status} />
            <span className="grow"><strong>{line.payee}</strong><small>{line.memo || line.other_account}</small></span><span><Amount value={line.amount} flow /><small><Amount value={line.balance} /></small></span>
          </button>} /> :
        <div className="table-wrap" ref={lineWindow.anchor}>
          <BlockSpacer height={lineWindow.before} />
          <table>
            <thead>
              <tr>
                <th>{t("Date")}</th>
                <th>{t("Payee")}</th>
                <th>{t("Account")}</th>
                <th>{t("Amount")}</th>
                <th>{t("Money")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleLines.slice(lineWindow.start, lineWindow.end).map((line, offset) => {
                const i = lineWindow.start + offset;
                return (
                  <tr key={`${line.id}-${i}`} aria-selected={selected===String(line.id)} onClick={()=>onSelect?.(String(line.id))} onFocus={()=>onSelect?.(String(line.id))} className={activity?.changed?.includes(line.id)?"agent-changed":""} title={activity?.changed?.includes(line.id)?activity.changed_by:undefined}
                    data-register-row={!(onOperation && byId.has(line.id)) || undefined}
                    tabIndex={onOperation && byId.has(line.id) ? undefined : 0}>
                    <td>{line.date}</td>
                    <td>
                      {onOperation &&
                      byId.get(line.id) ? (
                        <button
                          className="quiet"
                          data-register-row
                          title={[line.amount?.formatted, line.memo, ["*", "cleared"].includes(byId.get(line.id)?.status) ? t("Cleared") : ""].filter(Boolean).join(" · ")}
                          onClick={() =>
                            onOperation({
                              kind: "edit",
                              tx: byId.get(line.id),
                            })
                          }
                        >
                          {line.payee}
                        </button>
                      ) : (
                        line.payee
                      )}
                      <small className="block" title={line.memo}>{line.memo}</small>
                    </td>
                    <td>{line.other_account}</td>
                    <td>
                      <Amount value={line.amount} flow />
                    </td>
                    <td>
                      <Amount value={line.balance} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <BlockSpacer height={lineWindow.after} />
        </div>
      )}
    </section>
  );
}
function WriteDialog({
  disabled,
  defaults = {},
  kind,
  data,
  api,
  onClose,
  onSaved,
  onSwitch,
}) {
  const wide = useMedia(desktopQuery);
  const phone = useMedia(phoneQuery);
  const generation = useRef(0);
  const timer = useRef();
  const previewRef = useRef();
  const busyRef = useRef();
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [currency, setCurrency] = useState(accountCurrency(data, defaults.from || defaults.to));
  const headRef = useRef(data.version.head);
  const [conflictDiff, setConflictDiff] = useState("");
  async function previewAgain() {
    const version=await api.request("/version");headRef.current=version.head;setPreview(null);setBlocked(false);setError("");
  }
  async function theirChange() {const history=await api.request("/history");if(history[0])setConflictDiff(await api.text(`/history/${history[0].hash}`));}
  const dialog = useRef();
  const formRef = useRef();
  const draft = useRef({});
  const [payees, setPayees] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [typedTo, setTypedTo] = useState(defaults.to || "");
  const [typedFrom, setTypedFrom] = useState(defaults.from || "");
  useDialogHistory({ onClose, preview, setPreview, dirty, busy });
  const close = () => {
    if (!busy && (!dirty || window.confirm(t("Discard this change?"))))
      onClose();
  };
  useEffect(() => {
    dialog.current.show();
    // Spent from a card (a card's register) is a card purchase, unless the
    // person switched back to Spent.
    if (kind === "transaction" && !defaults.keepSpent && data.cash.cards.some((c) => c.card === defaults.from))
      onSwitch?.({ card: defaults.from, description: defaults.description, memo: defaults.memo, amount: defaults.amount, category: defaults.to || "" });
  }, []);
  useEffect(() => {
    if (preview) return;
    for (const [name, value] of Object.entries(draft.current)) {
      if (name === "currency") continue;
      const field = formRef.current?.elements.namedItem(name);
      if (field) {
        if (field.type === "checkbox") field.checked = value === "on";
        else field.value = value;
      }
    }
  }, [preview, phone]);
  const allocation = kind === "allocation";
  const received = kind === "received";
  const transfer = kind === "transfer";
  const incomeAccounts = data.accounts.filter((a) => a.kind === "income");
  const moneyAccounts = data.accounts.filter((a) => a.kind === "money" || a.kind === "non-liquid" && a.account.startsWith("assets:"));
  const spending = !allocation && !received && !transfer;
  // A category typed that doesn't exist yet: this write creates it.
  function newCategory(value) {
    const typed = value.trim();
    if (!spending || !typed || accountPath(typed) !== typed) return "";
    if (data.accounts.some((a) => a.account === typed)) return "";
    return typed.includes(":")
      ? typed
      : "expenses:" + typed.toLowerCase().split(/\s+/).join("-");
  }
  function accountPath(value) {
    const typed = value.trim();
    if (data.accounts.some((a) => a.account === typed)) return typed;
    const matches = data.accounts.filter(
      (a) => name(a).toLocaleLowerCase() === typed.toLocaleLowerCase(),
    );
    return matches.length === 1 ? matches[0].account : typed;
  }
  function allocationBalance(value) {
    const account = accountPath(value);
    return data.cash.funds.find(f => f.account === account)?.balance ||
      data.cash.homes.find(h => h.account === account)?.free;
  }
  useEffect(() => {
    if (allocation) return;
    const c = new AbortController();
    api
      .request("/payees", {
        signal: c.signal,
      })
      .then(setPayees)
      .catch(() => {});
    return () => c.abort();
  }, [api, allocation]);
  function recall(value) {
    const known = payees.find((p) => p.payee === value);
    const tx = known?.last;
    if (!tx || tx.postings.length !== 2 || tx.postings.some(p => p.cost) || tx.postings[0].amount.commodity !== tx.postings[1].amount.commodity) return;
    const from = tx.postings.find((p) => p.amount.exact.startsWith("-"));
    const to = tx.postings.find((p) => !p.amount.exact.startsWith("-"));
    if (!from || !to) return;
    setCurrency(to.amount.commodity);
    for (const [field, value] of Object.entries({
      from: from.account,
      to: to.account,
      amount: to.amount.exact,
      memo: tx.memo || "",
    }))
      formRef.current.elements.namedItem(field).value = value;
  }
  previewRef.current = preview;
  busyRef.current = busy;
  useEffect(() => () => clearTimeout(timer.current), []);
  function schedule() {
    clearTimeout(timer.current);
    if (!wide || disabled || blocked) return;
    const run = () => {
      if (previewRef.current) return;
      if (busyRef.current) {
        timer.current = setTimeout(run, 150);
        return;
      }
      if (formRef.current?.checkValidity()) formRef.current.requestSubmit();
    };
    timer.current = setTimeout(run, 700);
  }
  function changed(event) {
    setDirty(true);
    event.currentTarget.dataset.dirty = "true";
    draft.current = Object.fromEntries(new FormData(event.currentTarget));
    setTypedTo(draft.current.to || "");
    setTypedFrom(draft.current.from || "");
    generation.current++;
    setPreview(null);
    setError("");
    schedule();
  }
  async function submit(event) {
    event.preventDefault();
    clearTimeout(timer.current);
    const currentGeneration = generation.current;
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      if (preview) {
        const result = await api.write(preview.path, preview.body, preview.head, false);
        onSaved(result);
      } else {
        const fields = Object.fromEntries(new FormData(event.currentTarget));
        let path, body;
        if (allocation) {
          exactAmount(
            fields.amount,
            data.commodity.symbol,
            data.commodity.places,
          );
          path = "/allocations";
          body = {
            from: fields.from,
            to: fields.new_fund === "on" ? fields.to : accountPath(fields.to),
            amount: fields.amount,
            date: fields.date,
            new_fund: fields.new_fund === "on",
          };
        } else {
          const amount = exactAmount(
            fields.amount,
            currency,
            currencies(data).find(c => c.symbol === currency)?.places,
          );
          path = "/transactions";
          const fresh = newCategory(fields.to);
          body = {
            date: fields.date,
            description:
              fields.description +
              (fields.memo?.trim() ? " | " + fields.memo.trim() : ""),
            ...(fresh && { new_accounts: [fresh] }),
            postings: [
              {
                account: fresh || accountPath(fields.to),
                amount,
              },
              {
                account: fields.from,
                amount: {
                  ...amount,
                  mantissa: (-BigInt(amount.mantissa)).toString(),
                },
              },
            ],
            tags: [],
          };
        }
        const result = await api.write(path, body, headRef.current, true);
        if (currentGeneration !== generation.current) return;
        setPreview({
          path,
          body,
          head: headRef.current,
          result,
        });
      }
    } catch (e) {
      if (currentGeneration !== generation.current) return;
      setError(e.message);
      if (e.status === 409) {
        setPreview(null);
        setBlocked(true);
      }
    } finally {
      setBusy(false);
    }
  }
  const amountField = <AmountField data={data}
    input={{name:"amount", autoFocus:phone, pattern:"[0-9]+([.][0-9]+)?", placeholder:"0.00", defaultValue:defaults.amount,
      "aria-label":t("%1 (%2)", t("Amount"), allocation ? data.commodity.symbol : currency)}}
    currency={allocation ? null : {name:"currency",value:currency,onChange:e=>setCurrency(e.target.value)}} />;
  return (
    <dialog
      aria-labelledby="dialog-title"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="bookkeeping-dialog"
    >
      <form ref={formRef} onSubmit={submit} onChange={changed}>
        <div className="dialog-heading">
          <div>
            <h2 id="dialog-title">
              {phone && preview ? t("Review") : allocation
                ? t("Set money aside")
                : received
                  ? t("Received")
                  : transfer ? t("Transfer") : t("Spent")}
            </h2>
          </div>
          <button
            type="button"
            className="quiet"
            aria-label={t(phone && preview ? "Back" : "Cancel")}
            onClick={() => phone && preview ? setPreview(null) : close()}
            disabled={busy}
          >
            {phone ? t(preview ? "Edit" : "Cancel") : <Icon name="Close" />}
          </button>
        </div>
        {error && !blocked && (
          <div className="banner error" role="alert">
            {error}
          </div>
        )}
        {blocked && (
          <section className="conflict-panel" role="alert"><h3>{t("Someone saved first")}</h3><p>{error}</p><button type="button" onClick={()=>theirChange().catch(e=>setError(e.message))}>{t("See their change")}</button><button type="button" onClick={()=>setBlocked(false)}>{t("Keep editing")}</button><button type="button" onClick={()=>previewAgain().catch(e=>setError(e.message))}>{t("Preview again")}</button>{conflictDiff&&<pre>{conflictDiff}</pre>}</section>
        )}
          <div hidden={blocked} className={wide ? "editor-grid" : undefined}>
            <div hidden={!wide && !!preview}>
              <div className="form-fields">
                {phone && amountField}
                <label>
                  {t("Date")}
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={today()}
                  />
                </label>
                {!allocation && (
                  <label>
                    {t("Payee")}
                    <input
                      name="description"
                      autoComplete="off"
                      list="known-payees"
                      defaultValue={defaults.description}
                      onChange={(e) => recall(e.target.value)}
                      required
                      autoFocus={!phone}
                      placeholder={t("Payee")}
                    />
                    <datalist id="known-payees">
                      {payees.map((p) => (
                        <option key={p.payee} value={p.payee} />
                      ))}
                    </datalist>
                  </label>
                )}
                {!allocation && (
                  <label>
                    {t("Memo")}
                    <input name="memo" autoComplete="off" defaultValue={defaults.memo} />
                  </label>
                )}
                <label>
                  {t("From")}
                  <select
                    name="from"
                    aria-label={t("From")}
                    aria-describedby={allocation && allocationBalance(typedFrom) ? "allocation-from-balance" : undefined}
                    onChange={e => {
                      if (!received && !allocation) setCurrency(accountCurrency(data, e.target.value));
                      if (spending && data.cash.cards.some((c) => c.card === e.target.value)) {
                        const fields = Object.fromEntries(new FormData(formRef.current));
                        const category = accountPath(fields.to || "");
                        onSwitch?.({
                          card: e.target.value,
                          description: fields.description,
                          memo: fields.memo,
                          amount: fields.amount,
                          category: data.accounts.some((a) => a.account === category && a.kind === "expense") ? category : "",
                        });
                      }
                    }}
                    required
                    defaultValue={
                      defaults.from ||
                      (received && incomeAccounts.length === 1
                        ? incomeAccounts[0].account
                        : "")
                    }
                  >
                    <option value="">{t("Account")}</option>
                    {(received ? incomeAccounts : data.accounts).map((a) => (
                      <option key={a.account} value={a.account}>
                        {name(a)}
                      </option>
                    ))}
                  </select>
                  {allocation && allocationBalance(typedFrom) && <small id="allocation-from-balance" className="account-balance"><Amount value={allocationBalance(typedFrom)} /></small>}
                </label>
                <label>
                  {t("To")}
                  {received ? (
                    <select
                      name="to"
                      aria-label={t("To")}
                      onChange={e => setCurrency(accountCurrency(data, e.target.value))}
                      required
                      defaultValue={
                        defaults.to ||
                        (moneyAccounts.length === 1 ? moneyAccounts[0].account : "")
                      }
                    >
                      <option value="">{t("Account")}</option>
                      {moneyAccounts.map((a) => (
                        <option key={a.account} value={a.account}>
                          {name(a)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      name="to"
                      aria-label={t("To")}
                      aria-describedby={allocation && allocationBalance(typedTo) ? "allocation-to-balance" : undefined}
                      autoComplete="off"
                      list="accounts"
                      defaultValue={defaults.to || ""}
                      required
                      placeholder={allocation ? t("Satchel") : t("Account")}
                    />
                  )}
                  <datalist id="accounts">
                    {data.accounts.map((a) => (
                      <option key={a.account} value={name(a)}>
                        {a.account}
                      </option>
                    ))}
                  </datalist>
                  {allocation && allocationBalance(typedTo) && <small id="allocation-to-balance" className="account-balance"><Amount value={allocationBalance(typedTo)} /></small>}
                </label>
                {newCategory(typedTo) && (
                  <p className="banner warning" role="status">
                    {t("%1 is a new category. Make sure that the spelling is correct. Kabacus adds the category when you save.", typedTo.trim())}
                  </p>
                )}
                {!phone && amountField}
                {allocation && (
                  <label className="checkbox">
                    <input name="new_fund" type="checkbox" />
                    {t("Satchel name")}
                  </label>
                )}
              </div>
            </div>
            {preview && (
              <section className="preview">
                <h3>{t("Review before saving")}</h3><p className="balanced-badge">{t("Balanced · checked against revision %1", preview.head)}</p>
                <pre>{preview.result.preview || preview.result.after}</pre>
                {preview.result.cash_on_hand && (
                  <div className="list-row">
                    <strong>{t("Cash on Hand")}</strong>
                    <span>
                      {t(
                        "%1 → %2",
                        preview.result.cash_on_hand.before.formatted,
                        preview.result.cash_on_hand.after.formatted,
                      )}
                    </span>
                  </div>
                )}
                {preview.result.balances?.map((balance, i) => (
                  <div className="list-row" key={i}>
                    <span>{balance.account}</span>
                    <span>
                      <Amount value={balance.before} /> →{" "}
                      <Amount value={balance.after} />
                    </span>
                  </div>
                ))}
                {preview.result.warnings?.map((warning, i) => (
                  <p className="banner warning" key={i}>
                    {warning.message || warning.code}
                  </p>
                ))}
                {preview.result.unreserved && (
                  <p className="banner warning">
                    {t(
                      "A card transaction has no reserve lines. Kabacus will flag it.",
                    )}
                  </p>
                )}
              </section>
            )}
          </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => (preview ? setPreview(null) : close())}
          >
            {preview ? t("Back to edit") : t("Cancel")}
          </button>
          <button disabled={busy || blocked || disabled}>
            {busy
              ? t("Checking with the server…")
              : preview
                ? t("Save")
                : t(phone ? "Review" : "Preview")}
          </button>
        </div>
      </form>
      <PhonePicker form={formRef} />
    </dialog>
  );
}
const nativeLauncher =
  window.__KABACUS_LAUNCHER__ ||
  (window.__TAURI_INTERNALS__ &&
    (location.protocol === "tauri:" ||
      location.hostname === "tauri.localhost"));
initializeLocale().then(async () => {
  // A server's deployment profile, read at startup; anywhere else it's the ordinary app.
  const deployment = nativeLauncher ? window.__KABACUS_DEPLOYMENT__
    : await lastKnown("kabacus.deployment", () => fetch(new URL("deployment.json", document.baseURI)).then(r => r.ok ? r.json() : null)).catch(() => null);
  const root = createRoot(document.getElementById("root"));
  if ("serviceWorker" in navigator && !nativeLauncher) {
    navigator.serviceWorker.register(new URL("./sw.js", document.baseURI)).catch(() => {});
  }
  if (deployment) {
    root.render(<DeploymentWorkspace Application={App} deployment={deployment} native={nativeLauncher} />);
    return;
  }
  const query=new URLSearchParams(location.search);
  if(query.has("connect"))sessionStorage.setItem("kabacus.connect","1");
  if(query.has("returnTo")){try{const back=new URL(query.get("returnTo"));if(back.protocol==="https:"||back.origin===location.origin)sessionStorage.setItem("kabacus.return",back.href);}catch{}}
  let auth=null;
  if(!nativeLauncher && location.pathname.startsWith("/app/")) {
    // The sign-in library loads only for books served from a server.
    try { auth=await (await import("./auth")).initializeAuth(); } catch { /* Local books remain available offline. */ }
  }
  root.render(<Workspace Application={App} hosted={auth}/>);
});
