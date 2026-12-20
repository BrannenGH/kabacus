// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useState } from "react";
import { useNativeLink } from "./native-links";
import { Api } from "./api";
import { NativeApi } from "./local-books";
import { t } from "./i18n";
import { keepsUnsavedChange } from "./phone-history";
import icon from "./icon.svg";

const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);

export function DeploymentWorkspace({ Application, deployment, native }) {
  const [nativeLink] = useNativeLink();
  const [auth, setAuth] = useState(null);
  const [book, setBook] = useState(null);
  const [settings, setSettings] = useState(null);
  const [activity, setActivity] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const wrongOrigin = !native && location.origin !== deployment.server;

  async function run(action) {
    setError("");
    setBusy(true);
    try { await action(); }
    catch (failure) { setError(String(failure.message || failure)); }
    finally { setBusy(false); }
  }

  async function signOut() {
    await run(async () => {
      await invoke("sign_out");
      setBook(null);
      setActivity(null);
    });
  }

  async function openNative(interactive) {
    const metadata = await invoke("open_deployment", { interactive });
    if (!metadata) return;
    setSettings(await invoke("workspace_state"));
    setBook({ ...metadata, name: deployment.name, api: new NativeApi() });
  }

  async function initialize() {
    if (wrongOrigin) return;
    await run(async () => {
      if (native) await openNative(false);
      else {
        const { initializeAuth } = await import("./auth");
        const session = await initializeAuth({ requireOAuth: true });
        setAuth(session);
        if (session.signedIn) {
          setBook({
            id: deployment.server, name: deployment.name, filename: location.host,
            local: false, api: new Api(session.token, { locked: true }),
          });
        }
      }
    });
  }

  useEffect(() => {
    document.title = deployment.name;
    if (deployment.logo) {
      for (const link of document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')) {
        link.removeAttribute("type");
        link.href = deployment.logo;
      }
    }
    if (deployment.accent) document.documentElement.style.setProperty("--deployment-accent", deployment.accent);
    initialize();
    if (!native) return;
    invoke("configure_menu", { labels: { file: t("File"), close: t("Close Window"), quit: t("Quit") } }).catch(() => {});
    const action = (event) => {
      if (!keepsUnsavedChange() && ["close", "quit"].includes(event.detail))
        invoke(event.detail === "close" ? "close_window" : "quit").catch(() => {});
    };
    const quit = () => invoke("approve_quit", { approved: !keepsUnsavedChange() }).catch(() => {});
    window.addEventListener("kabacus-file-action", action);
    window.addEventListener("kabacus-quit-check", quit);
    return () => {
      window.removeEventListener("kabacus-file-action", action);
      window.removeEventListener("kabacus-quit-check", quit);
    };
  }, []);

  useEffect(() => {
    if (!native || !book) return;
    const timer = setInterval(() => invoke("agent_activity").then(setActivity).catch(() => {}), 500);
    return () => clearInterval(timer);
  }, [book]);

  const signIn = native ? () => run(() => openNative(true)) : auth?.signIn
    ? () => run(auth.signIn) : initialize;
  if (book) {
    const session = native ? {
      signedIn: true, identity: book.identity,
      signIn, signOut,
    } : auth;
    return <>
      <Application nativeLink={nativeLink} deployment={deployment} auth={session} book={{ ...book, activity, settings,
        onSettings: async change => {
          const next = { ...settings, ...change };
          await invoke("save_workspace_settings", { settings: next });
          setSettings(next);
        },
      }}/>
      {error && <p className="save-toast" role="alert">{error}</p>}
    </>;
  }

  return <main className="signin deployment-signin" aria-busy={!wrongOrigin && busy}>
    <img className="brand-icon" src={deployment.logo || icon} alt="" />
    <h1>{t("Sign in to %1", deployment.name)}</h1>
    {wrongOrigin ? <a className="deployment-link" href={`${deployment.server}/app/`}>{t("Sign in")}</a>
      : <button disabled={busy} onClick={signIn}>{t(error && !native && !auth ? "Retry" : "Sign in")}</button>}
    {error && <p role="alert">{error}</p>}
  </main>;
}
