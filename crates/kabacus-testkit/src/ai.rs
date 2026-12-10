// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! A stand-in OpenAI-compatible service on a loopback port.

use axum::{routing::post, Json, Router};
use serde_json::{json, Value};

/// The insight the fake service gives, with a link to Funds.
pub const INSIGHT: &str = "Set money aside for the winter heating bill.";
/// The fake service's answer to every question.
pub const ANSWER: &str = "Checking holds 1,000.00 USD.";

/// Serve the fake service; returns its base URL (`http://127.0.0.1:<port>/v1`).
pub async fn spawn_fake_service() -> String {
    async fn complete(Json(request): Json<Value>) -> Json<Value> {
        let system = request["messages"][0]["content"].as_str().unwrap_or("");
        let content = if system.starts_with("You check a household") {
            json!({"insights": [{"kind": "suggestion", "message": INSIGHT, "link": {"page": "funds"}}]})
                .to_string()
        } else {
            ANSWER.to_string()
        };
        Json(json!({"choices": [{"message": {"role": "assistant", "content": content}}]}))
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = Router::new().route("/v1/chat/completions", post(complete));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{address}/v1")
}
