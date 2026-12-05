// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! The Plasma panel's snapshot once the window is gone. The running app
//! answers from the book on screen; this reads the configured book the
//! same way (`views::load` of `"panel"`).

use std::sync::Arc;
use std::time::Duration;

use crate::auth::{Auth, AuthStatus};
use crate::secrets::{SecretServiceStore, SecretStore};
use crate::settings::{ConnectionKind, Settings};

fn status(kind: &str) -> String {
    serde_json::json!({ "status": kind }).to_string()
}

fn book_label(settings: &Settings) -> String {
    let path = match settings.kind {
        ConnectionKind::Remote => return settings.server_url.trim().to_string(),
        ConnectionKind::Local if !settings.books_path.is_empty() => settings.books_path.clone(),
        ConnectionKind::Local => settings.socket_path.clone(),
    };
    std::path::Path::new(&path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .to_string()
}

/// `{status, book, available, recent}` for the panel, or a status alone
/// when the books can't be read.
pub fn snapshot_json() -> String {
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        return status("unavailable");
    };
    runtime.block_on(snapshot_async())
}

async fn snapshot_async() -> String {
    let settings = Settings::for_app();
    let Ok(base) = settings.connect() else {
        return status("unavailable");
    };
    let store: Arc<dyn SecretStore> = Arc::new(SecretServiceStore);
    let auth = match tokio::time::timeout(
        Duration::from_secs(5),
        Auth::connect(&base, &settings.server_id(), store),
    )
    .await
    {
        Ok(Ok(auth)) => auth,
        _ => return status("unavailable"),
    };
    if matches!(
        auth.view().status,
        AuthStatus::SignedOut | AuthStatus::Expired
    ) {
        return status("sign_in");
    }
    let client = auth.client(base);
    match tokio::time::timeout(
        Duration::from_secs(8),
        crate::views::load(&client, "panel", "{}"),
    )
    .await
    {
        Ok(Ok(mut value)) => {
            if let Some(object) = value.as_object_mut() {
                object.insert("status".into(), "ready".into());
                object.insert("book".into(), book_label(&settings).into());
            }
            value.to_string()
        }
        _ => status("unavailable"),
    }
}
