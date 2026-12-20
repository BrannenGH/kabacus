// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: AGPL-3.0-or-later

use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use kabacus_server::{
    api,
    config::{AuthConfig, AuthMode, Config},
    state::AppState,
};
use kabacus_store::{AnyStore, SqliteStore};
use std::sync::Arc;
use tower::ServiceExt;

async fn app(web_dir: Option<std::path::PathBuf>) -> axum::Router {
    branded_app(web_dir, None).await
}

async fn branded_app(
    web_dir: Option<std::path::PathBuf>,
    deployment: Option<std::path::PathBuf>,
) -> axum::Router {
    let mut config = Config {
        web_dir,
        deployment,
        auth: AuthConfig {
            mode: AuthMode::None,
            ..Default::default()
        },
        ..Default::default()
    };
    config.load_deployment().unwrap();
    let store = AnyStore::Sqlite(SqliteStore::in_memory().unwrap());
    api::router(Arc::new(AppState::with_store(config, store).await.unwrap()))
}

#[tokio::test]
async fn hosts_assets_without_changing_api_routes() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("assets")).unwrap();
    std::fs::write(dir.path().join("index.html"), "<title>Kabacus</title>").unwrap();
    std::fs::write(dir.path().join("assets/app.js"), "export {};").unwrap();
    std::fs::write(dir.path().join("assets/de.json"), "{}").unwrap();
    std::fs::write(
        dir.path().join("manifest.webmanifest"),
        r#"{"name":"Cedar Books"}"#,
    )
    .unwrap();
    std::fs::write(dir.path().join("private.kabacus"), "not an asset").unwrap();
    std::fs::write(dir.path().join("sw.js"), "/* worker */").unwrap();
    std::fs::create_dir(dir.path().join("wasm")).unwrap();
    std::fs::write(dir.path().join("wasm/kabacus_wasm_bg.wasm"), b"\0asm").unwrap();
    let app = app(Some(dir.path().to_path_buf())).await;
    for (path, status, mime) in [
        ("/app/", 200, Some("text/html; charset=utf-8")),
        (
            "/app/accounts?account=assets%3Abank%3Achecking",
            200,
            Some("text/html; charset=utf-8"),
        ),
        ("/app/sw.js", 200, Some("text/javascript; charset=utf-8")),
        (
            "/app/wasm/kabacus_wasm_bg.wasm",
            200,
            Some("application/wasm"),
        ),
        ("/app/accounts/unknown", 404, None),
        (
            "/app/manifest.webmanifest",
            200,
            Some("application/manifest+json"),
        ),
        (
            "/app/assets/app.js",
            200,
            Some("text/javascript; charset=utf-8"),
        ),
        (
            "/app/assets/de.json",
            200,
            Some("application/json; charset=utf-8"),
        ),
        ("/app/missing.js", 404, None),
        ("/app/private.kabacus", 404, None),
        ("/app/assets/../index.html", 404, None),
        ("/transactions/missing", 404, None),
        ("/version", 200, None),
    ] {
        let response = app
            .clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), status, "{path}");
        if let Some(mime) = mime {
            assert_eq!(response.headers()["content-type"], mime);
            assert_eq!(response.headers()["x-content-type-options"], "nosniff");
            assert_eq!(response.headers()["cache-control"], "no-store");
            assert!(!response
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .is_empty());
        }
    }
}

const CEDAR: &str = include_str!("../../../apps/kabacus-ui/tests/fixtures/deployment.json");
const MANIFEST: &str = r##"{"name":"Kabacus","short_name":"Kabacus","description":"Your double-entry books, on this computer.","theme_color":"#304E41","icons":[{"src":"icon.svg","sizes":"any","type":"image/svg+xml"}],"file_handlers":[{"action":"./?open-books","accept":{"application/x-kabacus":[".kabacus"]}}]}"##;

async fn get(app: &axum::Router, path: &str) -> (u16, Option<String>, Vec<u8>) {
    let response = app
        .clone()
        .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status().as_u16();
    let mime = response
        .headers()
        .get("content-type")
        .map(|value| value.to_str().unwrap().to_owned());
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, mime, body.to_vec())
}

fn json(body: &[u8]) -> serde_json::Value {
    serde_json::from_slice(body).unwrap()
}

#[tokio::test]
async fn the_same_bundle_serves_the_deployment_named_in_the_config() {
    let bundle = tempfile::tempdir().unwrap();
    std::fs::write(bundle.path().join("index.html"), "<title>Kabacus</title>").unwrap();
    std::fs::write(bundle.path().join("manifest.webmanifest"), MANIFEST).unwrap();
    let profile = bundle.path().join("cedar.json");
    std::fs::write(&profile, CEDAR).unwrap();

    let stock = app(Some(bundle.path().to_path_buf())).await;
    assert_eq!(
        json(&get(&stock, "/app/deployment.json").await.2),
        serde_json::Value::Null
    );
    assert_eq!(
        json(&get(&stock, "/app/manifest.webmanifest").await.2),
        json(MANIFEST.as_bytes())
    );
    assert_eq!(get(&stock, "/app/deployment-logo.png").await.0, 404);

    let cedar = branded_app(Some(bundle.path().to_path_buf()), Some(profile)).await;
    let (status, mime, body) = get(&cedar, "/app/deployment.json").await;
    assert_eq!(
        (status, mime.as_deref()),
        (200, Some("application/json; charset=utf-8"))
    );
    assert_eq!(json(&body), json(CEDAR.as_bytes()));

    let (_, mime, body) = get(&cedar, "/app/manifest.webmanifest").await;
    assert_eq!(mime.as_deref(), Some("application/manifest+json"));
    let manifest = json(&body);
    assert_eq!(manifest["name"], "Cedar Books");
    assert_eq!(manifest["short_name"], "Cedar Books");
    assert_eq!(manifest["theme_color"], "#30645A");
    assert_eq!(
        manifest["icons"],
        serde_json::json!([{"src": "deployment-logo.png", "sizes": "8x8", "type": "image/png"}])
    );
    assert!(manifest.get("file_handlers").is_none());
    assert!(manifest.get("description").is_none());

    let (status, mime, body) = get(&cedar, "/app/deployment-logo.png").await;
    assert_eq!((status, mime.as_deref()), (200, Some("image/png")));
    assert!(body.starts_with(b"\x89PNG"));
}

#[test]
fn an_invalid_deployment_profile_stops_the_server() {
    let dir = tempfile::tempdir().unwrap();
    let mut cedar: serde_json::Value = serde_json::from_str(CEDAR).unwrap();
    for (field, invalid) in [
        ("server", "http://books.cedar.example"),
        ("logo", "https://assets.cedar.example/logo.png"),
        ("accent", "teal"),
        ("name", ""),
        ("support", "help@cedar.example"),
    ] {
        let mut profile = cedar.clone();
        profile[field] = invalid.into();
        let path = dir.path().join(format!("{field}.json"));
        std::fs::write(&path, profile.to_string()).unwrap();
        let mut config = Config {
            deployment: Some(path),
            ..Default::default()
        };
        assert!(config.load_deployment().is_err(), "{field}");
    }
    let mut config = Config {
        deployment: Some(dir.path().join("missing.json")),
        ..Default::default()
    };
    let error = config.load_deployment().unwrap_err();
    assert!(error.contains("missing.json"), "{error}");
    cedar["server"] = "https://books.cedar.example/".into();
    let path = dir.path().join("cedar.json");
    std::fs::write(&path, cedar.to_string()).unwrap();
    let mut config = Config {
        deployment: Some(path),
        ..Default::default()
    };
    config.load_deployment().unwrap();
    assert_eq!(
        config.deployment_profile.unwrap().server,
        "https://books.cedar.example"
    );
}

#[tokio::test]
async fn web_hosting_is_opt_in() {
    let response = app(None)
        .await
        .oneshot(Request::builder().uri("/app/").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), 404);
}

#[tokio::test]
async fn request_logs_use_route_templates_and_allowlisted_methods() {
    let app = app(None).await;
    let output = tempfile::NamedTempFile::new().unwrap();
    let subscriber = tracing_subscriber::fmt()
        .with_ansi(false)
        .with_writer(output.reopen().unwrap())
        .finish();
    tracing::subscriber::set_global_default(subscriber).unwrap();

    for (method, path, status) in [
        ("GET", "/register/Marina%20Lopez?memo=GardenClub", 200),
        ("GET", "/app/assets/PrivateInvoice.pdf", 404),
        ("GET", "/Marina%40example.org", 404),
        ("PrivateClient", "/version", 405),
        ("POST", "/mcp", 400),
    ] {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", "Bearer synthetic-bearer-token")
            .header("kabacus-client-hint", "Marina-Lopez")
            .body(Body::from("synthetic-private-body"))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), status, "{method} {path}");
    }

    let logs = std::fs::read_to_string(output.path()).unwrap();
    for expected in [
        "route=/register/{account}",
        "route=/app/{*path}",
        "route=unmatched",
        "method=OTHER",
        "route=/mcp",
        "status=405",
        "elapsed_ms=",
    ] {
        assert!(logs.contains(expected), "missing {expected} in {logs}");
    }
    for private in [
        "Marina",
        "GardenClub",
        "PrivateInvoice",
        "PrivateClient",
        "synthetic-bearer-token",
        "synthetic-private-body",
    ] {
        assert!(!logs.contains(private), "logged {private} in {logs}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn refuses_symlinks_outside_the_bundle() {
    let bundle = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.js"), "private").unwrap();
    std::os::unix::fs::symlink(outside.path(), bundle.path().join("assets")).unwrap();
    let response = app(Some(bundle.path().to_path_buf()))
        .await
        .oneshot(
            Request::builder()
                .uri("/app/assets/secret.js")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 404);
}
