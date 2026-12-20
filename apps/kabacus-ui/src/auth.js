// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { readRoute } from "./routes";
import { t } from "./i18n";
import { ErrorResponse, UserManager, WebStorageStateStore } from "oidc-client-ts";
import { lastKnown } from "./last-known";
// Thrown when the session can't be renewed: the app asks to sign in again.
const sessionEnded = () =>
  Object.assign(new Error(t("Your session ended. Sign in again.")), { status: 401 });
export async function initializeAuth({ requireOAuth = false } = {}) {
  if (window.__KABACUS_NATIVE__) {
    if (!sessionStorage.getItem("kabacus.native-token")) {
      await new Promise((resolve, reject) => {
        const ready = () => {
          clearTimeout(timer);
          window.removeEventListener("kabacus-native-ready", ready);
          resolve();
        };
        const timer = setTimeout(() => {
          window.removeEventListener("kabacus-native-ready", ready);
          reject(new Error(t("Not signed in")));
        }, 30000);
        window.addEventListener("kabacus-native-ready", ready);
      });
    }
    if (!sessionStorage.getItem("kabacus.native-token"))
      throw new Error(t("Not signed in"));
    return {
      signedIn: !!sessionStorage.getItem("kabacus.native-token"),
      identity: sessionStorage.getItem("kabacus.native-user") || "",
      token: async () => {
        const token = sessionStorage.getItem("kabacus.native-token");
        if (!token) throw new Error(t("Your session ended. Sign in again."));
        return token;
      },
      signOut: async () => {
        location.href = "/app/?native-signout=1";
      },
    };
  }
  // How the server signs people in, as it said last time: a restart
  // needn't wait for it.
  const version = { auth: await lastKnown("kabacus.server-auth", async () => {
    let response;
    try {
      response = await fetch("/version", {
        signal: AbortSignal.timeout(30000),
        cache: "no-store",
        credentials: "omit",
        redirect: requireOAuth ? "error" : "follow",
      });
    } catch (error) {
      if (error.name === "TimeoutError" || error.name === "TypeError")
        throw new Error(t("Can't reach kabacus-server. Is it running?"));
      throw error;
    }
    if (!response.ok) throw new Error(t("Can't reach kabacus-server. Is it running?"));
    const { mode, issuer = null, app_client_id = null } = (await response.json()).auth;
    return { mode, issuer, app_client_id };
  }) };
  if (requireOAuth && version.auth.mode !== "oauth")
    throw new Error(t("Authentication off (local mode)"));
  if (version.auth.mode === "none")
    return {
      token: async () => null,
      signedIn: true,
    };
  if (!version.auth.issuer || !version.auth.app_client_id)
    throw new Error(
      t("The server uses OAuth, but it has no client ID for this app"),
    );
  const manager = new UserManager({
    authority: version.auth.issuer,
    client_id: version.auth.app_client_id,
    redirect_uri: `${location.origin}/app/`,
    response_type: "code",
    scope: "openid profile offline_access",
    userStore: new WebStorageStateStore({
      store: localStorage,
    }),
    stateStore: new WebStorageStateStore({
      store: localStorage,
    }),
    automaticSilentRenew: true,
    loadUserInfo: false,
  });
  if (new URLSearchParams(location.search).has("state")) {
    let destination = "/app/";
    try {
      const user = await manager.signinRedirectCallback();
      const target = new URL(user?.state?.destination || destination, location.origin);
      if (target.origin === location.origin && target.pathname.startsWith("/app/") && readRoute(target)) {
        destination = target.pathname + target.search;
      }
    } finally {
      history.replaceState({}, "", destination);
    }
  }
  // One renewal at a time: a rotating refresh token is spent by the first
  // request, so a second one made together would be refused.
  let renewing = null;
  const renew = () =>
    (renewing ??= manager.signinSilent().finally(() => {
      renewing = null;
    }));
  const user = await manager.getUser();
  // The access token lapses in minutes, the refresh token lives on: a
  // reopened app opens at once and renews with the first request. If the
  // provider refuses, that request asks to sign in again.
  return {
    signedIn: !!user && (!user.expired || !!user.refresh_token),
    identity:
      user?.profile?.preferred_username ||
      user?.profile?.name ||
      user?.profile?.sub ||
      "",
    token: async () => {
      let current = await manager.getUser();
      if (current?.expired && current.refresh_token) {
        try {
          current = await renew();
        } catch (error) {
          // The provider refused the refresh token; anything else (offline) may pass.
          throw error instanceof ErrorResponse ? sessionEnded() : error;
        }
      }
      if (!current || current.expired) throw sessionEnded();
      return current.access_token;
    },
    signIn: () => manager.signinRedirect({ state: { destination: location.pathname + location.search } }),
    signOut: async () => {
      try {
        await manager.revokeTokens();
      } finally {
        await manager.removeUser();
        location.reload();
      }
    },
  };
}
