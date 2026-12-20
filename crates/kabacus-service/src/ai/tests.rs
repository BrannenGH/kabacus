// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

use super::*;
use crate::ai::transport::{Sink, Streamed};
use crate::local::LocalCaller;
use crate::state::{KindTable, Settings};
use kabacus_store::{AnyStore, SqliteStore, Who};
use std::collections::VecDeque;

const CHECKING: &str = "assets:bank:checking";
const GROCERIES: &str = "expenses:food:groceries";

/// What a request carried: URL, key, body, public only.
type Sent = (String, Option<String>, Value, bool);

/// Answers each request with the next scripted reply and keeps what it was sent.
#[derive(Default)]
struct Script {
    replies: Mutex<VecDeque<Value>>,
    sent: Mutex<Vec<Sent>>,
}

impl Script {
    fn new(replies: impl IntoIterator<Item = Value>) -> Arc<Self> {
        Arc::new(Self {
            replies: Mutex::new(replies.into_iter().collect()),
            ..Default::default()
        })
    }
    fn then(&self, reply: Value) {
        self.replies.lock().unwrap().push_back(reply);
    }
    fn sent(&self) -> Vec<Sent> {
        self.sent.lock().unwrap().clone()
    }
}

impl Transport for Script {
    fn send(&self, request: Request) -> Reply<'_> {
        self.sent.lock().unwrap().push((
            request.url.to_string(),
            request.key,
            request.body,
            request.public_only,
        ));
        let reply = self.replies.lock().unwrap().pop_front();
        Box::pin(async move { reply.ok_or_else(|| problem("ai_service", "no reply scripted")) })
    }

    /// The scripted reply as server-sent events, cut in awkward places.
    fn stream<'a>(&'a self, request: Request, sink: &'a Sink<'a>) -> Streamed<'a> {
        let reply = self.send(request);
        Box::pin(async move {
            let message = reply.await?["choices"][0]["message"].clone();
            let mut events = String::new();
            let content = message["content"].as_str().unwrap_or_default();
            let middle = content
                .char_indices()
                .nth(content.chars().count() / 2)
                .map_or(0, |(i, _)| i);
            for piece in [&content[..middle], &content[middle..]] {
                let delta = json!({"choices": [{"delta": {"content": piece}}]});
                events.push_str(&format!("data: {delta}\n\n"));
            }
            for (index, call) in message["tool_calls"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
            {
                let arguments = call["function"]["arguments"].as_str().unwrap_or_default();
                let half = arguments.len() / 2;
                let first = json!({"choices": [{"delta": {"tool_calls": [{"index": index, "id": call["id"],
                    "function": {"name": call["function"]["name"], "arguments": &arguments[..half]}}]}}]});
                let second = json!({"choices": [{"delta": {"tool_calls": [{"index": index,
                    "function": {"arguments": &arguments[half..]}}]}}]});
                events.push_str(&format!("data: {first}\n\ndata: {second}\n\n"));
            }
            events.push_str("data: [DONE]\n\n");
            for chunk in events.as_bytes().chunks(7) {
                sink(chunk);
            }
            Ok(None)
        })
    }
}

fn answer(content: &str) -> Value {
    json!({"choices": [{"message": {"role": "assistant", "content": content}}]})
}

fn tool_call(name: &str, arguments: Value) -> Value {
    json!({"choices": [{"message": {"role": "assistant", "content": null, "tool_calls": [
        {"id": "call_cedar_1", "type": "function", "function": {"name": name, "arguments": arguments.to_string()}}
    ]}}]})
}

fn server_config() -> ServerConfig {
    ServerConfig {
        base_url: Some("https://llm.cedar-household.example/v1".into()),
        model: Some("household-small".into()),
        api_key: Some("sk-server-4b21".into()),
        ..Default::default()
    }
}

async fn books(
    ai: Option<ServerConfig>,
    script: Arc<Script>,
) -> (Service, LocalCaller, LocalCaller) {
    let store = AnyStore::Sqlite(SqliteStore::in_memory().unwrap());
    let dana = store.local_user("Dana Okafor").await.unwrap();
    let riley = store.local_user("Riley Chen").await.unwrap();
    let ledger = store.create_ledger("Cedar household", dana).await.unwrap();
    store
        .set_membership(ledger, riley, Some(kabacus_store::Role::Read))
        .await
        .unwrap();
    let journal = format!(
        "commodity USD1.00\naccount {CHECKING}\naccount {GROCERIES}\naccount expenses:dining\naccount income:salary\n\n\
         2026-11-02 Harbor Street Market\n    {GROCERIES}  USD84.12\n    {CHECKING}\n\n\
         2026-11-15 Northwind Payroll\n    {CHECKING}  USD2400.00\n    income:salary\n"
    );
    let source = kabacus_ledger::MemorySource(std::collections::BTreeMap::from([(
        "/scratch/household.journal".into(),
        journal,
    )]));
    let book = kabacus_ledger::import(&source, std::path::Path::new("/scratch/household.journal"))
        .unwrap()
        .book;
    let who = Who {
        user: dana,
        actor: "cli".into(),
        kind: "new".into(),
        summary: "New household books".into(),
        details: json!({}),
    };
    store.import(ledger, &book, &who).await.unwrap();
    let per_member = ai.is_some();
    let state = Service::new(
        store,
        ledger,
        Settings {
            per_member,
            ai,
            ..Default::default()
        },
        KindTable {
            rules: kabacus_core::default_kind_rules(),
            reserve_template: kabacus_core::DEFAULT_RESERVE_TEMPLATE.into(),
        },
    )
    .with_ai_transport(script);
    (
        state,
        LocalCaller::new("Dana Okafor", "app"),
        LocalCaller::new("Riley Chen", "app"),
    )
}

fn own(base_url: &str, key: Option<&str>) -> SettingsBody {
    SettingsBody {
        base_url: Some(base_url.into()),
        model: Some("deepseek-chat".into()),
        api_key: key.map(Into::into),
        ..Default::default()
    }
}

fn question(text: &str) -> ChatBody {
    ChatBody {
        messages: vec![ChatMessage {
            role: Role::User,
            content: text.into(),
            attachments: vec![],
        }],
        stream_id: None,
    }
}

#[tokio::test]
async fn a_members_own_endpoint_wins_over_the_servers_and_stays_theirs() {
    let script = Script::new([
        answer("From the server."),
        answer("From DeepSeek."),
        answer("Again from the server."),
    ]);
    let (state, dana, riley) = books(Some(server_config()), script.clone()).await;
    assert_eq!(settings(&state, &dana).await.unwrap()["source"], "server");
    chat(&state, &dana, question("How much is in checking?"))
        .await
        .unwrap();

    let saved = set_settings(
        &state,
        &dana,
        own("https://api.deepseek.com/v1/", Some("sk-dana-91c0")),
    )
    .await
    .unwrap();
    assert_eq!(saved["source"], "user");
    assert_eq!(saved["user"]["api_key_set"], true);
    assert!(!saved.to_string().contains("sk-dana-91c0"));
    assert!(!saved.to_string().contains("sk-server-4b21"));
    chat(&state, &dana, question("How much is in checking?"))
        .await
        .unwrap();
    chat(&state, &riley, question("How much is in checking?"))
        .await
        .unwrap();

    let sent = script.sent();
    assert_eq!(
        sent[0].0,
        "https://llm.cedar-household.example/v1/chat/completions"
    );
    assert_eq!(sent[0].1.as_deref(), Some("sk-server-4b21"));
    assert!(!sent[0].3);
    assert_eq!(sent[1].0, "https://api.deepseek.com/v1/chat/completions");
    assert_eq!(sent[1].1.as_deref(), Some("sk-dana-91c0"));
    assert_eq!(sent[1].2["model"], "deepseek-chat");
    assert!(sent[1].3, "a member's endpoint on a server must be public");
    assert_eq!(
        sent[2].1.as_deref(),
        Some("sk-server-4b21"),
        "Riley still uses the server's"
    );

    assert_eq!(
        clear_settings(&state, &dana).await.unwrap()["source"],
        "server"
    );
}

#[tokio::test]
async fn a_key_is_never_sent_to_an_endpoint_it_was_not_entered_for() {
    let (state, dana, _) = books(None, Script::new([])).await;
    set_settings(
        &state,
        &dana,
        own("https://api.deepseek.com/v1", Some("sk-dana-91c0")),
    )
    .await
    .unwrap();
    let kept = set_settings(&state, &dana, own("https://api.deepseek.com/v1", None))
        .await
        .unwrap();
    assert_eq!(kept["user"]["api_key_set"], true);
    let moved = set_settings(&state, &dana, own("https://api.x.ai/v1", None))
        .await
        .unwrap();
    assert_eq!(moved["user"]["api_key_set"], false);
}

#[tokio::test]
async fn a_server_refuses_a_members_private_endpoint_but_local_books_allow_one() {
    let (server, dana, _) = books(Some(server_config()), Script::new([])).await;
    for url in [
        "http://api.openai.com/v1",
        "https://127.0.0.1:11434/v1",
        "https://ollama.local/v1",
    ] {
        let error = set_settings(&server, &dana, own(url, None))
            .await
            .unwrap_err();
        assert_eq!(error.code(), "ai_url", "{url}");
    }
    let (local, dana, _) = books(None, Script::new([])).await;
    let saved = set_settings(&local, &dana, own("http://localhost:11434/v1", None))
        .await
        .unwrap();
    assert_eq!(saved["source"], "user");
}

#[tokio::test]
async fn turning_it_off_or_having_no_endpoint_stops_every_request() {
    let script = Script::new([]);
    let (state, dana, _) = books(Some(server_config()), script.clone()).await;
    set_settings(
        &state,
        &dana,
        SettingsBody {
            enabled: Some(false),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        chat(&state, &dana, question("Hi"))
            .await
            .unwrap_err()
            .code(),
        "ai_off"
    );
    let (local, dana, _) = books(None, script.clone()).await;
    assert_eq!(settings(&local, &dana).await.unwrap()["available"], false);
    assert_eq!(
        insights(&local, &dana, InsightsQuery::default())
            .await
            .unwrap_err()
            .code(),
        "ai_off"
    );
    assert!(script.sent().is_empty());
}

#[tokio::test]
async fn chat_has_the_mcp_tools_and_reads_the_books_with_them() {
    let script = Script::new([
        tool_call("get_register", json!({"account": CHECKING})),
        tool_call("ai_chat", json!({})),
        answer("Checking holds USD 2,315.88."),
    ]);
    let (state, dana, _) = books(None, script.clone()).await;
    set_settings(&state, &dana, own("http://localhost:11434/v1", None))
        .await
        .unwrap();
    let reply = chat(&state, &dana, question("What is in checking?"))
        .await
        .unwrap();
    assert_eq!(reply["message"]["content"], "Checking holds USD 2,315.88.");
    assert_eq!(reply["changed"], false);
    let sent = script.sent();
    assert_eq!(sent.len(), 3);
    let offered: Vec<&str> = sent[0].2["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["function"]["name"].as_str().unwrap())
        .collect();
    let expected: Vec<&str> = crate::tools::TOOLS
        .iter()
        .map(|tool| tool.name)
        .filter(|name| crate::tools::visible(&state, &dana, name))
        .collect();
    assert_eq!(offered, expected, "every MCP tool the caller may use");
    assert!(offered.contains(&"batch") && offered.contains(&"get_skill_guide"));
    let system = sent[0].2["messages"][0]["content"].as_str().unwrap();
    assert!(
        system.contains("kabacus-bookkeeping"),
        "the MCP instructions"
    );
    let register = sent[1].2["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(register.contains("Northwind Payroll"), "{register}");
    let refused = sent[2].2["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(refused.contains("unknown tool"), "AI tools are not tools");
}

#[tokio::test]
async fn insights_validate_links_and_refresh_at_most_every_five_minutes() {
    let reply = json!({"insights": [
        {"kind": "warning", "message": "Groceries are higher than usual.", "link": {"page": "account", "target": GROCERIES}},
        {"kind": "warning", "message": "Check this account.", "link": {"page": "account", "target": "assets:bank:nowhere"}},
        {"kind": "suggestion", "message": "Review the payroll deposit.", "link": {"page": "transaction", "target": 2}},
        {"kind": "suggestion", "message": "Import a statement.", "link": {"page": "import", "target": GROCERIES}},
        {"kind": "suggestion", "message": "Open the shop.", "link": {"page": "shop"}},
        {"kind": "suggestion", "message": "Set up a fund for gifts.", "link": {"page": "funds"}}
    ]});
    let script = Script::new([answer(&format!("```json\n{reply}\n```"))]);
    let (state, dana, _) = books(None, script.clone()).await;
    set_settings(&state, &dana, own("http://localhost:11434/v1", None))
        .await
        .unwrap();
    let query = InsightsQuery {
        language: Some("de".into()),
        ..Default::default()
    };
    let found = insights_at(&state, &dana, query.clone(), 1_000)
        .await
        .unwrap();
    let kept: Vec<_> = found["insights"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["message"].clone())
        .collect();
    assert_eq!(
        kept,
        [
            json!("Groceries are higher than usual."),
            json!("Review the payroll deposit."),
            json!("Set up a fund for gifts.")
        ]
    );
    assert_eq!(
        found["insights"][1]["link"],
        json!({"page": "transaction", "target": "2"})
    );
    let refresh = InsightsQuery {
        refresh: true,
        ..query
    };
    assert_eq!(
        insights_at(&state, &dana, refresh.clone(), 300_999)
            .await
            .unwrap(),
        found
    );
    assert_eq!(script.sent().len(), 1);

    script.then(answer(r#"{"insights":[]}"#));
    let (first, second) = tokio::join!(
        insights_at(&state, &dana, refresh.clone(), 301_000),
        insights_at(&state, &dana, refresh, 301_000),
    );
    let replies = [first.unwrap(), second.unwrap()];
    assert!(replies.iter().any(|reply| reply["insights"] == json!([])));
    assert_eq!(
        insights_at(
            &state,
            &dana,
            InsightsQuery {
                language: Some("de".into()),
                ..Default::default()
            },
            301_001
        )
        .await
        .unwrap()["insights"],
        json!([])
    );
    assert_eq!(script.sent().len(), 2);
    assert!(script.sent()[0].2["messages"][0]["content"]
        .as_str()
        .unwrap()
        .contains("code de"));
}

#[tokio::test]
async fn import_suggestions_name_only_existing_categories_for_the_rows_asked() {
    let reply = json!({"suggestions": [
        {"import_id": "ofx:C-1", "category": GROCERIES},
        {"import_id": "ofx:C-1", "category": "expenses:dining"},
        {"import_id": "ofx:C-2", "category": "expenses:pets"},
        {"import_id": "ofx:C-3", "category": CHECKING},
        {"import_id": "ofx:C-9", "category": GROCERIES}
    ]});
    let script = Script::new([answer(&reply.to_string())]);
    let (state, dana, _) = books(None, script.clone()).await;
    set_settings(&state, &dana, own("http://localhost:11434/v1", None))
        .await
        .unwrap();
    let row = |id: &str, description: &str| SuggestRow {
        import_id: id.into(),
        date: "2026-12-01".into(),
        amount: "-42.10".into(),
        description: description.into(),
    };
    let body = SuggestBody {
        rows: vec![
            row("ofx:C-1", "HARBOR ST MARKET #12"),
            row("ofx:C-2", "PAWS & CO"),
            row("ofx:C-3", "TRANSFER"),
        ],
    };
    let found = suggest_categories(&state, &dana, CHECKING, body)
        .await
        .unwrap();
    assert_eq!(
        found["suggestions"],
        json!([{"import_id": "ofx:C-1", "category": GROCERIES, "name": GROCERIES}])
    );
    let input = script.sent()[0].2["messages"][1]["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(
        input.contains("Harbor Street Market"),
        "earlier choices are examples"
    );
    assert!(!input.contains("\"account\":\"assets:bank:checking\""));
}

#[test]
fn streamed_events_rebuild_the_text_and_the_tool_calls() {
    let mut events = Events::default();
    for chunk in [
        "data: {\"choices\":[{\"delta\":{\"content\":\"Check\"}}]}\n\nda",
        "ta: {\"choices\":[{\"delta\":{\"content\":\"ing\"}}]}\n\n: keep-alive\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_7\",\"function\":{\"name\":\"get_register\",\"arguments\":\"{\\\"acc\"}}]}}]}\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"ount\\\":1}\"}}]}}]}\n",
        "data: [DONE]\n",
    ] {
        events.feed(chunk.as_bytes());
    }
    assert_eq!(events.content, "Checking");
    let message = events.message();
    assert_eq!(message["tool_calls"][0]["id"], "call_7");
    assert_eq!(message["tool_calls"][0]["function"]["name"], "get_register");
    assert_eq!(
        message["tool_calls"][0]["function"]["arguments"],
        "{\"account\":1}"
    );
}

fn streamed(text: &str, id: &str) -> ChatBody {
    ChatBody {
        stream_id: Some(id.into()),
        ..question(text)
    }
}

fn grocery_run() -> Value {
    json!({"date": "2026-11-20", "description": "Harbor Street Market",
        "postings": [{"account": GROCERIES, "amount": "52.40"}, {"account": CHECKING}]})
}

#[tokio::test]
async fn chat_previews_then_writes_the_books_as_mcp_does() {
    let script = Script::new([]);
    let (state, dana, _) = books(None, script.clone()).await;
    set_settings(&state, &dana, own("http://localhost:11434/v1", None))
        .await
        .unwrap();
    let before = version_head(&state).await.unwrap();
    let mut preview = grocery_run();
    preview["head"] = json!(before);
    let mut commit = preview.clone();
    commit["dry_run"] = json!(false);
    script.then(tool_call("add_transaction", preview));
    script.then(answer("This adds USD 52.40 to groceries. Save it?"));
    let reply = chat(
        &state,
        &dana,
        streamed("Add groceries, 52.40 today", "cedar-7f2a"),
    )
    .await
    .unwrap();
    assert!(script.sent()[0].2["stream"].as_bool().unwrap());
    assert_eq!(reply["changed"], false, "a preview writes nothing");
    assert_eq!(version_head(&state).await.unwrap(), before);
    let previewed = script.sent()[1].2["messages"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(previewed.contains("balance_changes"), "{previewed}");
    let done = progress(
        &state,
        &dana,
        ProgressQuery {
            id: "cedar-7f2a".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(done["active"], false);

    script.then(tool_call("add_transaction", commit));
    script.then(answer("Saved."));
    let mut yes = question("Add groceries, 52.40 today");
    yes.messages.push(ChatMessage {
        role: Role::Assistant,
        content: "This adds USD 52.40 to groceries. Save it?".into(),
        attachments: vec![],
    });
    yes.messages.push(ChatMessage {
        role: Role::User,
        content: "Yes".into(),
        attachments: vec![],
    });
    let reply = chat(&state, &dana, yes).await.unwrap();
    assert_eq!(reply["changed"], true);
    assert_ne!(version_head(&state).await.unwrap(), before);
}

#[tokio::test]
async fn a_member_who_may_only_read_gets_only_the_reads() {
    let script = Script::new([
        tool_call("add_transaction", grocery_run()),
        answer("You can only read these books."),
    ]);
    let (state, _, mut riley) = books(Some(server_config()), script.clone()).await;
    riley.read_only = true;
    let reply = chat(&state, &riley, question("Add groceries"))
        .await
        .unwrap();
    assert_eq!(reply["changed"], false);
    let sent = script.sent();
    assert!(sent[0].2["tools"]
        .as_array()
        .unwrap()
        .iter()
        .all(|tool| tool["function"]["name"] != "add_transaction"));
    let refused = sent[1].2["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(refused.contains("unknown tool"), "{refused}");
}

#[tokio::test]
async fn turning_the_servers_service_off_leaves_a_members_own_service_on() {
    let script = Script::new([answer("From DeepSeek.")]);
    let off = ServerConfig {
        enabled: false,
        ..server_config()
    };
    let (state, dana, riley) = books(Some(off), script.clone()).await;
    assert_eq!(settings(&state, &riley).await.unwrap()["available"], false);
    set_settings(
        &state,
        &dana,
        own("https://api.deepseek.com/v1", Some("sk-dana-91c0")),
    )
    .await
    .unwrap();
    assert_eq!(settings(&state, &dana).await.unwrap()["source"], "user");
    chat(&state, &dana, question("How much is in checking?"))
        .await
        .unwrap();
    assert_eq!(
        script.sent()[0].0,
        "https://api.deepseek.com/v1/chat/completions"
    );
}

#[tokio::test]
async fn the_chat_sends_attached_files_to_the_model() {
    let script = Script::new([answer("I see two rows.")]);
    let (state, dana, _) = books(Some(server_config()), script.clone()).await;
    let mut body = question("Record these");
    body.messages[0].attachments = vec![
        Attachment {
            filename: "checking-may.csv".into(),
            content_type: "text/csv".into(),
            text: Some("date,payee,amount\n2026-05-02,Fresh Thyme,-48.17\n".into()),
            base64: None,
        },
        Attachment {
            filename: "receipt.jpg".into(),
            content_type: "image/jpeg".into(),
            text: None,
            base64: Some("/9j/4AAQSkZJRg==".into()),
        },
    ];
    chat(&state, &dana, body).await.unwrap();
    let sent = &script.sent()[0].2["messages"];
    let parts = &sent[sent.as_array().unwrap().len() - 1]["content"];
    let text = parts[0]["text"].as_str().unwrap();
    assert!(text.starts_with("Record these"));
    assert!(text.contains("checking-may.csv") && text.contains("Fresh Thyme,-48.17"));
    assert_eq!(parts[1]["type"], "image_url");
    assert_eq!(
        parts[1]["image_url"]["url"],
        "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
    );

    for wrong in [
        Attachment {
            filename: "statement.pdf".into(),
            content_type: "application/pdf".into(),
            text: None,
            base64: Some("JVBERi0x".into()),
        },
        Attachment {
            filename: "notes.txt".into(),
            content_type: "text/plain".into(),
            text: None,
            base64: None,
        },
    ] {
        let mut body = question("Read this");
        body.messages[0].attachments = vec![wrong];
        let error = chat(&state, &dana, body).await.unwrap_err();
        assert!(
            matches!(&error, Error::Invalid { rule, .. } if rule == "attachments"),
            "{error:?}"
        );
    }
    assert_eq!(script.sent().len(), 1);
}

#[test]
fn a_file_from_disk_becomes_text_or_an_image() {
    let csv = attachment("checking-may.csv", b"date,payee,amount\n").unwrap();
    assert_eq!(
        (csv.content_type.as_str(), csv.text.as_deref()),
        ("text/csv", Some("date,payee,amount\n"))
    );
    let photo = attachment("Receipt.JPG", &[0xff, 0xd8, 0xff]).unwrap();
    assert_eq!(
        (photo.content_type.as_str(), photo.base64.as_deref()),
        ("image/jpeg", Some("/9j/"))
    );
    assert!(attachment("statement.pdf", &[0x25, 0x50, 0x44, 0x46, 0xe2, 0xff]).is_err());
}
