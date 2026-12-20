// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Public UI assets only; ledger access stays on the authenticated API.

use crate::state::AppState;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use axum::Router;
use kabacus_core::deployment::Deployment;
use std::sync::Arc;

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/app", get(|| async { Redirect::permanent("/app/") }))
        .route("/app/", get(index))
        .route("/app/{*path}", get(asset))
}

async fn index(State(state): State<Arc<AppState>>) -> Response {
    serve(&state, "index.html").await
}

async fn asset(State(state): State<Arc<AppState>>, Path(path): Path<String>) -> Response {
    let path = match path.as_str() {
        "overview" | "accounts" | "reserves" | "credit" | "loans" | "people" | "reports"
        | "activity" | "recurring" | "assistant" | "settings" | "more" => "index.html",
        path => path,
    };
    serve(&state, path).await
}

async fn serve(state: &AppState, path: &str) -> Response {
    let Some(root) = state.config.web_dir.as_ref() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // The deployment profile is the server's, read at startup; the web app
    // asks for it before it shows anything.
    let profile = state.config.deployment_profile.as_ref();
    if path == "deployment.json" {
        let body = serde_json::to_vec(&profile).expect("profile serializes");
        return respond("application/json; charset=utf-8", body);
    }
    if path == "deployment-logo.png" {
        return match profile.and_then(Deployment::logo_png) {
            Some((png, _, _)) => respond("image/png", png),
            None => StatusCode::NOT_FOUND.into_response(),
        };
    }
    // Serve the build's entry point and assets, never arbitrary files in web_dir.
    if !matches!(
        path,
        "index.html"
            | "manifest.webmanifest"
            | "icon.svg"
            | "apple-touch-icon.png"
            | "sw.js"
            | "inter-LICENSE.txt"
            | "wasm/kabacus_wasm.js"
            | "wasm/kabacus_wasm_bg.wasm"
    ) && !path.starts_with("assets/")
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    if path
        .split('/')
        .any(|part| part.is_empty() || part.starts_with('.') || part.contains('\\'))
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mime = match path.rsplit('.').next() {
        Some("html") if path == "index.html" => "text/html; charset=utf-8",
        Some("webmanifest") if path == "manifest.webmanifest" => "application/manifest+json",
        Some("json") => "application/json; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("txt") if path == "inter-LICENSE.txt" => "text/plain; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let Ok(root) = tokio::fs::canonicalize(root).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(file) = tokio::fs::canonicalize(root.join(path)).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !file.starts_with(&root) {
        return StatusCode::NOT_FOUND.into_response();
    }
    match tokio::fs::read(file).await {
        Ok(bytes) => match profile {
            Some(profile) if path == "manifest.webmanifest" => {
                respond(mime, branded_manifest(bytes, profile))
            }
            _ => respond(mime, bytes),
        },
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

fn respond(mime: &'static str, bytes: Vec<u8>) -> Response {
    ([
        ("content-type", mime),
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"),
    ], bytes).into_response()
}

/// The build's manifest as the deployment's app: its name, accent and logo,
/// and nothing about local books.
fn branded_manifest(bytes: Vec<u8>, profile: &Deployment) -> Vec<u8> {
    let Ok(serde_json::Value::Object(mut manifest)) = serde_json::from_slice(&bytes) else {
        return bytes;
    };
    manifest.insert("name".into(), profile.name.clone().into());
    manifest.insert("short_name".into(), profile.name.clone().into());
    manifest.remove("description");
    manifest.remove("file_handlers");
    if !profile.accent.is_empty() {
        manifest.insert("theme_color".into(), profile.accent.clone().into());
    }
    if let Some((_, width, height)) = profile.logo_png() {
        manifest.insert(
            "icons".into(),
            serde_json::json!([{
                "src": "deployment-logo.png",
                "sizes": format!("{width}x{height}"),
                "type": "image/png",
            }]),
        );
    }
    serde_json::to_vec(&manifest).expect("manifest serializes")
}
