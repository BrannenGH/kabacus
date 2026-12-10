// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! A stand-in OpenAI-compatible service on a loopback port.

use axum::response::{IntoResponse, Response};
use axum::{routing::post, Json, Router};
use serde_json::{json, Value};

/// The insight the fake service gives, with a link to Funds.
pub const INSIGHT: &str = "Set money aside for the winter heating bill.";
/// The fake service's answer, after it proposes [`PROPOSED`].
pub const ANSWER: &str = "I can record the 18.40 USD lunch. Select Save changes to record it.";
/// The account the proposed change spends from.
pub const PROPOSED: &str = "assets:bank:checking";

/// Serve the fake service; returns its base URL (`http://127.0.0.1:<port>/v1`).
pub async fn spawn_fake_service() -> String {
    async fn complete(Json(request): Json<Value>) -> Response {
        let system = request["messages"][0]["content"].as_str().unwrap_or("");
        if system.starts_with("You check a household") {
            let content = json!({"insights": [{"kind": "suggestion", "message": INSIGHT, "link": {"page": "funds"}}]})
                .to_string();
            return Json(
                json!({"choices": [{"message": {"role": "assistant", "content": content}}]}),
            )
            .into_response();
        }
        // The chat streams: it proposes a lunch, then answers.
        let proposed = request["messages"]
            .as_array()
            .is_some_and(|messages| messages.iter().any(|m| m["role"] == "tool"));
        let lunch = json!({"date": "2026-10-25", "description": "Harbor Street Cafe",
            "postings": [{"account": "expenses:dining", "amount": "18.40"}, {"account": PROPOSED}]});
        let deltas = if proposed {
            vec![
                json!({"content": "I can record the 18.40 USD lunch. "}),
                json!({"content": "Select Save changes to record it."}),
            ]
        } else {
            vec![
                json!({"tool_calls": [{"index": 0, "id": "call_lunch", "function":
                {"name": "propose_add_transaction", "arguments": lunch.to_string()}}]}),
            ]
        };
        let mut events: String = deltas
            .iter()
            .map(|delta| format!("data: {}\n\n", json!({"choices": [{"delta": delta}]})))
            .collect();
        events.push_str("data: [DONE]\n\n");
        ([("content-type", "text/event-stream")], events).into_response()
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = Router::new().route("/v1/chat/completions", post(complete));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{address}/v1")
}
