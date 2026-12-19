// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! A stand-in OpenAI-compatible service on a loopback port.

use axum::response::{IntoResponse, Response};
use axum::http::StatusCode;
use axum::{routing::post, Json, Router};
use serde_json::{json, Value};

/// The insight the fake service gives, with a link to Funds.
pub const INSIGHT: &str = "Set money aside for the winter heating bill.";
/// What the fake service asks after it previews the lunch.
pub const ASKED: &str = "This records the 18.40 USD lunch at Harbor Street Cafe. Save it?";
/// Its answer after the person says yes and it saves the lunch.
pub const ANSWER: &str = "I saved the 18.40 USD lunch.";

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
        // The chat streams and uses the books' tools: it reads the head,
        // previews the lunch and asks; after "Yes" it saves the lunch.
        let messages = request["messages"].as_array().cloned().unwrap_or_default();
        let tools: Vec<&Value> = messages.iter().filter(|m| m["role"] == "tool").collect();
        let question = messages.iter().rev().find(|m| m["role"] == "user");
        if question.is_some_and(|m| m["content"] == "Check the balance at Cedar Bank") {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
        let saving = question.is_some_and(|m| m["content"] == "Yes");
        let call = |id: &str, name: &str, arguments: Value| {
            json!({"tool_calls": [{"index": 0, "id": id, "function":
                {"name": name, "arguments": arguments.to_string()}}]})
        };
        let deltas = match tools.as_slice() {
            [] => vec![call("call_head", "get_version", json!({}))],
            [version] => {
                let head =
                    serde_json::from_str::<Value>(version["content"].as_str().unwrap_or("{}"))
                        .unwrap_or_default()["head"]
                        .clone();
                vec![call(
                    "call_lunch",
                    "add_transaction",
                    json!({"head": head, "dry_run": !saving,
                    "date": "2026-10-25", "description": "Harbor Street Cafe",
                    "postings": [{"account": "expenses:dining", "amount": "18.40"},
                        {"account": "assets:bank:checking"}]}),
                )]
            }
            _ => vec![json!({"content": if saving { ANSWER } else { ASKED }})],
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
