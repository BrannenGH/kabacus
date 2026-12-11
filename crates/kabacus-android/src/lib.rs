// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

mod secrets;

use anyhow::{anyhow, ensure, Result};
use jni::{
    objects::{JByteArray, JObject},
    sys::jbyteArray,
    JNIEnv,
};
use kabacus_client::{BooksRequest, ClientError, KabacusClient, LocalBooks};
use kabacus_kde::{
    auth::{Auth, PendingSignIn},
    model,
    secrets::SecretStore,
    views, writes,
};
use kabacus_service::local::LocalCaller;
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{Arc, LazyLock},
};
use tokio::{
    runtime::Runtime,
    sync::{Mutex, Notify},
};

#[derive(Default)]
struct Session {
    client: Option<KabacusClient>,
    auth: Option<Auth>,
    signing_in: Option<PendingSignIn>,
}

static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| Runtime::new().expect("Android runtime"));
static SESSION: LazyLock<Mutex<Session>> = LazyLock::new(Mutex::default);
static SIGN_IN_CANCEL: LazyLock<Notify> = LazyLock::new(Notify::new);

#[no_mangle]
extern "system" fn Java_me_hallb_kabacus_NativeBooks_exchange(
    env: JNIEnv,
    _: JObject,
    input: JByteArray,
    secret_store: JObject,
) -> jbyteArray {
    let reply = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<Value> {
        let bytes = env.convert_byte_array(input)?;
        let request: Value = serde_json::from_slice(&bytes)?;
        if request["op"] == "cancel_sign_in" {
            SIGN_IN_CANCEL.notify_one();
            return Ok(json!({ "value": null }));
        }
        // Android's default temporary directory is outside the app sandbox.
        let cache = request["cache_dir"]
            .as_str()
            .ok_or_else(|| anyhow!("No app cache directory."))?;
        if let Err(existing) = tempfile::env::override_temp_dir(Path::new(cache)) {
            ensure!(
                existing == Path::new(cache),
                "The app cache directory changed."
            );
        }
        let store = if request["op"] == "connect" {
            Some(Arc::new(secrets::AndroidSecrets::new(&env, secret_store)?) as Arc<dyn SecretStore>)
        } else {
            None
        };
        RUNTIME.block_on(async {
            // A chat can take minutes: it runs without the session lock, so
            // its progress and the rest of the app can still be read.
            let chat = request["op"] == "request"
                && request["request"]["path"]
                    .as_str()
                    .is_some_and(|path| path.starts_with("/ai/chat"));
            let result = if chat {
                let client = SESSION.lock().await.client();
                match client {
                    Ok(client) => books_request(&client, &request).await,
                    Err(error) => Err(error),
                }
            } else if let Some(store) = store {
                SESSION.lock().await.connect(&request, store).await
            } else {
                SESSION.lock().await.dispatch(request).await
            };
            let mut session = SESSION.lock().await;
            match result {
                Ok(value) => Ok(json!({ "value": value })),
                Err(error) => {
                    let expired = session.auth.as_mut().is_some_and(|auth| {
                        if let Some(model) = error.downcast_ref::<model::ModelError>() {
                            auth.note_error(model)
                        } else if matches!(
                            error.downcast_ref::<ClientError>(),
                            Some(ClientError::SessionExpired(_) | ClientError::Unauthorized)
                        ) {
                            auth.note_error(&model::ModelError::Client(ClientError::Unauthorized))
                        } else {
                            false
                        }
                    });
                    Ok(json!({ "error": error.to_string(), "expired": expired }))
                }
            }
        })
    }));
    let envelope = match reply {
        Ok(Ok(value)) => value,
        Ok(Err(error)) => json!({ "error": error.to_string() }),
        Err(_) => json!({ "error": "Kabacus could not complete the operation." }),
    };
    env.byte_array_from_slice(envelope.to_string().as_bytes())
        .map(JByteArray::into_raw)
        .unwrap_or(std::ptr::null_mut())
}

/// One API request through `client`, as its JSON body.
async fn books_request(client: &KabacusClient, request: &Value) -> Result<Value> {
    let request: BooksRequest = serde_json::from_value(request["request"].clone())?;
    let response = client.request_books(request).await?;
    let body: Value = serde_json::from_slice(&response.body)?;
    ensure!(
        (200..300).contains(&response.status),
        "{}",
        body["message"]
            .as_str()
            .unwrap_or("The books rejected this operation.")
    );
    Ok(body)
}

impl Session {
    /// The open books' client, signed in when the server needs it.
    fn client(&self) -> Result<KabacusClient> {
        let base = self
            .client
            .clone()
            .ok_or_else(|| anyhow!("Open books first."))?;
        Ok(self
            .auth
            .as_ref()
            .map_or_else(|| base.clone(), |auth| auth.client(base.clone())))
    }

    async fn connect(&mut self, request: &Value, store: Arc<dyn SecretStore>) -> Result<Value> {
        let url = request["url"].as_str().unwrap_or_default();
        let ca = request["ca"].as_str().map(str::as_bytes);
        let client = KabacusClient::connect_https(url, ca)?.with_client_hint("app");
        let auth = Auth::connect(&client, url, store).await?;
        let state = serde_json::to_value(auth.view())?;
        *self = Session {
            client: Some(client),
            auth: Some(auth),
            signing_in: None,
        };
        Ok(state)
    }

    async fn dispatch(&mut self, request: Value) -> Result<Value> {
        let text = |key: &str| request[key].as_str().unwrap_or_default();
        let caller = || LocalCaller::for_app("local");
        let op = text("op");
        match op {
            "create" | "open" => {
                let books = if op == "create" {
                    LocalBooks::create(
                        text("path"),
                        text("name"),
                        text("currency"),
                        text("account"),
                        caller(),
                    )
                    .await?
                } else {
                    LocalBooks::open(text("path"), caller()).await?
                };
                let name = books.name().await?;
                *self = Session {
                    client: Some(KabacusClient::from_local(books)),
                    ..Session::default()
                };
                return Ok(json!({ "name": name, "status": "local" }));
            }
            "close" => {
                *self = Self::default();
                return Ok(Value::Null);
            }
            "sign_in" => {
                let auth = self
                    .auth
                    .as_ref()
                    .ok_or_else(|| anyhow!("Connect to a server first."))?;
                let _ = tokio::time::timeout(std::time::Duration::ZERO, SIGN_IN_CANCEL.notified())
                    .await;
                let pending = auth.begin_sign_in().await?;
                let url = pending.authorize_url.clone();
                self.signing_in = Some(pending);
                return Ok(json!(url));
            }
            "finish_sign_in" => {
                let pending = self
                    .signing_in
                    .take()
                    .ok_or_else(|| anyhow!("Start sign-in first."))?;
                let auth = self
                    .auth
                    .as_mut()
                    .ok_or_else(|| anyhow!("Connect to a server first."))?;
                tokio::select! {
                    biased;
                    result = pending.finish() => auth.signed_in(result?),
                    _ = SIGN_IN_CANCEL.notified() => {}
                }
                return Ok(serde_json::to_value(auth.view())?);
            }
            "sign_out" => {
                let auth = self
                    .auth
                    .as_mut()
                    .ok_or_else(|| anyhow!("Connect to a server first."))?;
                let warning = auth.sign_out().await.err().map(|error| error.to_string());
                let mut state = serde_json::to_value(auth.view())?;
                state["warning"] = json!(warning);
                return Ok(state);
            }
            _ => {}
        }
        let client = self.client()?;
        match op {
            "load" => Ok(views::load(&client, text("view"), &request["args"].to_string()).await?),
            "preview" => {
                let draft = serde_json::from_value(request["draft"].clone())?;
                Ok(serde_json::to_value(
                    writes::preview(&client, &draft).await?,
                )?)
            }
            "commit" => {
                let draft = serde_json::from_value(request["draft"].clone())?;
                Ok(serde_json::to_value(
                    writes::commit(&client, &draft, text("head")).await?,
                )?)
            }
            "edit" => {
                let id = text("id");
                let mut draft = model::editor_data(&client, id).await?;
                draft["id"] = json!(id);
                draft["kind"] = if let Some(purchase) = draft["purchase"].as_object().cloned() {
                    for (key, value) in purchase {
                        draft[key] = value;
                    }
                    json!("card_purchase")
                } else if draft["complex"] == true {
                    json!("edit_postings")
                } else {
                    json!("edit")
                };
                Ok(draft)
            }
            "copy" => {
                let local = client
                    .local_books()
                    .await?
                    .ok_or_else(|| anyhow!("Open local books first."))?;
                local.save_copy(text("path")).await?;
                Ok(Value::Null)
            }
            "attachment" => {
                use base64::{engine::general_purpose::STANDARD, Engine};
                let bytes = STANDARD.decode(text("content_base64"))?;
                Ok(serde_json::to_value(kabacus_service::ai::attachment(
                    text("filename"),
                    &bytes,
                )?)?)
            }
            "import_limit" => Ok(json!(
                kabacus_service::bank_import::Limits::default().max_bytes
            )),
            "statement_import" => {
                let body = serde_json::from_value(request["body"].clone())?;
                Ok(client
                    .import_statement(text("account"), text("head"), &body)
                    .await?)
            }
            "head" => Ok(json!(client.version().await?.head)),
            "request" => books_request(&client, &request).await,
            _ => Err(anyhow!("Unknown Kabacus operation.")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn android_creates_and_reopens_local_books() {
        let scratch = tempfile::tempdir().unwrap();
        let path = scratch.path().join("household.kabacus");
        let mut session = Session::default();
        let create = json!({
            "op": "create", "path": path, "name": "Household", "currency": "USD", "account": "assets:bank:checking",
        });
        assert_eq!(
            session.dispatch(create.clone()).await.unwrap()["name"],
            "Household"
        );
        assert!(session.dispatch(create).await.is_err());
        session.dispatch(json!({"op":"close"})).await.unwrap();
        session
            .dispatch(json!({"op":"open", "path":path}))
            .await
            .unwrap();
        let accounts = session
            .dispatch(json!({"op":"load", "view":"picker"}))
            .await
            .unwrap();
        assert!(accounts["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|account| account["account"] == "assets:bank:checking"));

        let draft = json!({"kind":"simple", "date":"2026-01-12", "payee":"Northwind Payroll",
            "from":"income:earnings", "to":"assets:bank:checking", "amount":"42.18"});
        let preview = session
            .dispatch(json!({"op":"preview", "draft":draft}))
            .await
            .unwrap();
        let save = json!({"op":"commit", "draft":draft, "head":preview["head"]});
        session.dispatch(save.clone()).await.unwrap();
        assert!(session.dispatch(save).await.is_err());

        let rows = session
            .dispatch(json!({"op":"load", "view":"register",
            "args":{"account":"assets:bank:checking"}}))
            .await
            .unwrap();
        assert_eq!(rows[0]["payee"], "Northwind Payroll");
        assert_eq!(rows[0]["amount"]["exact"], "42.18");
    }

    /// A stand-in OpenAI-compatible service: `answer` turns each request's body into a reply.
    async fn fake_service(answer: fn(&Value) -> (&'static str, String)) -> u16 {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut seen = Vec::new();
                let mut buffer = [0; 8192];
                let body = loop {
                    let read = socket.read(&mut buffer).await.unwrap();
                    seen.extend_from_slice(&buffer[..read]);
                    let text = String::from_utf8_lossy(&seen).into_owned();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length: usize = text[..end]
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|v| v.trim().parse().unwrap())
                            })
                            .unwrap_or(0);
                        if seen.len() >= end + 4 + length {
                            break serde_json::from_slice::<Value>(
                                &seen[end + 4..end + 4 + length],
                            )
                            .unwrap();
                        }
                    }
                    assert!(read > 0, "the request ended early");
                };
                let (kind, reply) = answer(&body);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", reply.len());
                socket.write_all(head.as_bytes()).await.unwrap();
                socket.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        port
    }

    /// The Android test's stand-in: insights, then a chat that previews a gift and saves it after "Yes".
    fn household_service(body: &Value) -> (&'static str, String) {
        if body["stream"] != true {
            let content = json!({"insights": [{"kind": "suggestion",
                "message": "Set money aside for the winter heating bill.", "link": {"page": "funds"}}]});
            return ("application/json", json!({"choices": [{"message": {"role": "assistant", "content": content.to_string()}}]}).to_string());
        }
        let messages = body["messages"].as_array().unwrap();
        let tools: Vec<&Value> = messages.iter().filter(|m| m["role"] == "tool").collect();
        let saving =
            messages.iter().rev().find(|m| m["role"] == "user").unwrap()["content"] == "Yes";
        let call = |name: &str, arguments: Value| {
            json!({"tool_calls": [{"index": 0, "id": format!("call_{name}"),
            "function": {"name": name, "arguments": arguments.to_string()}}]})
        };
        let delta = match tools.len() {
            0 => call("get_version", json!({})),
            1 => {
                let head = serde_json::from_str::<Value>(tools[0]["content"].as_str().unwrap())
                    .unwrap()["head"]
                    .clone();
                call(
                    "add_transaction",
                    json!({"head": head, "dry_run": !saving, "date": "2026-12-05",
                    "description": "Grandma Ruth | Birthday gift",
                    "postings": [{"account": "expenses:food:groceries", "amount": "25.00"}, {"account": "income:gifts"}],
                    "new_accounts": ["expenses:food:groceries", "income:gifts"]}),
                )
            }
            _ => json!({"content": if saving { "Saved." } else { "Save it?" }}),
        };
        (
            "text/event-stream",
            format!(
                "data: {}\n\ndata: [DONE]\n\n",
                json!({"choices": [{"delta": delta}]})
            ),
        )
    }

    #[tokio::test]
    async fn android_local_books_get_insights_from_a_service_on_this_device() {
        let scratch = tempfile::tempdir().unwrap();
        let mut session = Session::default();
        session
            .dispatch(
                json!({"op": "create", "path": scratch.path().join("maple.kabacus"),
                "name": "Maple household", "currency": "USD", "account": "assets:bank:checking"}),
            )
            .await
            .unwrap();
        let port = fake_service(household_service).await;
        let saved = session
            .dispatch(json!({"op": "request", "request": {"method": "PUT", "path": "/ai/settings",
                "body": {"base_url": format!("http://127.0.0.1:{port}/v1"), "model": "household-small", "api_key": "sk-maple-7c19"}}}))
            .await
            .unwrap();
        assert_eq!(saved["available"], true, "{saved}");
        let found = session
            .dispatch(json!({"op": "request", "request": {"method": "GET", "path": "/ai/insights?language=en_US"}}))
            .await
            .unwrap();
        assert_eq!(found["insights"][0]["link"]["page"], "funds", "{found}");

        let mut messages =
            vec![json!({"role": "user", "content": "Record the 25.00 gift from Grandma Ruth"})];
        for (asked, answer) in [(None, "Save it?"), (Some("Yes"), "Saved.")] {
            if let Some(asked) = asked {
                messages.push(json!({"role": "user", "content": asked}));
            }
            let reply = session
                .dispatch(
                    json!({"op": "request", "request": {"method": "POST", "path": "/ai/chat",
                    "body": {"messages": messages, "stream_id": "maple-chat-1"}}}),
                )
                .await
                .unwrap();
            assert_eq!(reply["message"]["content"], answer, "{reply}");
            messages.push(reply["message"].clone());
        }
    }
}
