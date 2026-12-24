// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Drive kabacus-server's `/mcp` endpoint with an `rmcp` client
//! over streamable HTTP, the way an MCP client would, against
//! a real server on synthetic books.

mod support;

use kabacus_server::api::ENDPOINTS;
use kabacus_server::mcp::REWRITE_TOOLS;
use kabacus_testkit::{spawn_server, TestServer};
use rmcp::model::{CallToolRequestParams, ReadResourceRequestParams, ResourceContents};
use serde_json::{json, Value};
use support::{call, connect, object, store_head, Client};

async fn try_call(client: &Client, name: &'static str, args: Value) -> Result<Value, String> {
    client
        .call_tool(CallToolRequestParams::new(name).with_arguments(object(args)))
        .await
        .map(|r| r.structured_content.expect("structured content"))
        .map_err(|e| e.to_string())
}

async fn tool_names(client: &Client) -> Vec<String> {
    client
        .list_all_tools()
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.name.to_string())
        .collect()
}

fn groceries(head: &str, dry_run: bool) -> Value {
    json!({
        "date": "2026-02-01",
        "description": "Grocery Store",
        "postings": [
            {"account": "expenses:groceries", "amount": {"commodity": "USD", "mantissa": 2000, "places": 2}},
            {"account": "assets:checking"}
        ],
        "head": head,
        "dry_run": dry_run,
    })
}

#[tokio::test]
async fn reserve_update_preserves_omitted_plan_fields() {
    let server =
        kabacus_testkit::spawn_server_with_journal("account assets:bank:checking\n", |_| {}).await;
    let client = connect(&server).await;
    let plan = json!({
        "name": "Holiday groceries",
        "category": "expenses:groceries",
        "target": "150.00",
        "due": "2027-01-07",
    });
    let (created, head) = support::commit(
        &client,
        "manage_reserve",
        json!({
            "operation": {"action": "create", "home": "assets:bank:checking", "plan": plan},
            "head": store_head(&server).await,
        }),
    )
    .await;
    let id = &created["details"]["reserve"];
    let mut update = json!({
        "operation": {"action": "update", "id": id, "plan": {"name": "January groceries"}},
        "head": head,
    });

    call(&client, "manage_reserve", update.clone()).await;
    let bills = call(&client, "list_reserves", json!({})).await;
    assert_eq!(bills["head"], head);
    assert_eq!(bills["bills"][0]["plan"], plan);

    let (_, head) = support::commit(&client, "manage_reserve", update.clone()).await;
    let mut expected = plan;
    expected["name"] = json!("January groceries");
    let bills = call(&client, "list_reserves", json!({})).await;
    assert_eq!(bills["bills"][0]["plan"], expected);

    update["head"] = json!(head);
    update["operation"]["plan"] = json!({"target": null, "due": null});
    support::commit(&client, "manage_reserve", update).await;
    expected["target"] = Value::Null;
    expected["due"] = Value::Null;
    let bills = call(&client, "list_reserves", json!({})).await;
    assert_eq!(bills["bills"][0]["plan"], expected);
    client.cancel().await.unwrap();
}

/// A server whose rewrite gates are open for the local principal.
async fn spawn_rewrite_server() -> TestServer {
    spawn_server(support::rewrites).await
}

/// Every API route has its MCP tool(s): the MCP endpoint can do whatever
/// the app can.
#[tokio::test]
async fn there_is_a_tool_for_every_api_endpoint() {
    let server = spawn_rewrite_server().await;
    let client = connect(&server).await;
    let names = tool_names(&client).await;

    for endpoint in ENDPOINTS {
        for tool in endpoint.mcp_tools {
            assert!(
                names.iter().any(|n| n == tool),
                "{} {} has no MCP tool {tool}; tools: {names:?}",
                endpoint.method,
                endpoint.path
            );
        }
    }

    // Annotations match read-only vs write; void and delete
    // are flagged destructive.
    let tools = client.list_all_tools().await.unwrap();
    for name in ["allocate", "add_transaction"] {
        let description = tools
            .iter()
            .find(|tool| tool.name == name)
            .unwrap()
            .description
            .as_deref()
            .unwrap();
        assert!(description.contains("physical accounts"), "{name}");
        assert!(description.contains("explicitly confirms"), "{name}");
        assert!(description.contains("already happened"), "{name}");
    }
    let hint = |name: &str| {
        tools
            .iter()
            .find(|t| t.name == name)
            .unwrap()
            .annotations
            .clone()
            .unwrap()
    };
    for read in [
        "list_accounts",
        "cash_on_hand",
        "account_kinds",
        "card_reserves",
        "get_skill_guide",
        "get_history_diff",
    ] {
        assert_eq!(hint(read).read_only_hint, Some(true), "{read}");
    }
    for destructive in ["void_transaction", "delete_transaction"] {
        assert_eq!(
            hint(destructive).destructive_hint,
            Some(true),
            "{destructive}"
        );
    }
    client.cancel().await.unwrap();
}

/// Every route in [`ENDPOINTS`] is really served (a stale entry would let
/// the parity check above pass for a route that no longer exists).
#[tokio::test]
async fn every_listed_endpoint_is_routed() {
    use tower::ServiceExt as _;
    let server = spawn_server(|_| {}).await;
    let head = store_head(&server).await;
    for endpoint in ENDPOINTS {
        let path = endpoint
            .path
            .replace("{id}", "nope")
            .replace("{index}", "0")
            .replace("{rev}", &head)
            .replace("{name}", "jordan")
            .replace("{account}", "assets:checking");
        let request = axum::http::Request::builder()
            .method(endpoint.method)
            .uri(&path)
            .header("if-match", &head)
            .header("content-type", "application/json")
            .body(axum::body::Body::from("{}"))
            .unwrap();
        let response = kabacus_server::api::router(server.state.clone())
            .oneshot(request)
            .await
            .unwrap();
        let status = response.status();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        assert_ne!(status, 405, "{} {path} isn't routed", endpoint.method);
        assert!(
            !(status == 404 && body.is_empty()),
            "{} {path} isn't routed",
            endpoint.method
        );
    }
}

/// Hidden unless usable, and refused when called anyway.
#[tokio::test]
async fn rewrite_tools_are_hidden_and_refused_until_the_gates_are_open() {
    // The server bans rewrites (--no-rewrite), even for a caller with the role.
    let server = spawn_server(|cfg| {
        cfg.allow_rewrite = false;
        support::rewrites(cfg);
    })
    .await;
    let client = connect(&server).await;
    let names = tool_names(&client).await;
    for tool in REWRITE_TOOLS {
        assert!(!names.iter().any(|n| n == tool), "{tool} is listed");
    }
    assert!(names.iter().any(|n| n == "edit_transaction"));

    let head = store_head(&server).await;
    let err = try_call(
        &client,
        "delete_transaction",
        json!({"id": 1, "head": head}),
    )
    .await
    .unwrap_err();
    assert!(err.contains("--no-rewrite"), "{err}");
    client.cancel().await.unwrap();

    // By default the server allows rewrites, but this principal lacks the role.
    let server = spawn_server(|_| {}).await;
    let client = connect(&server).await;
    let names = tool_names(&client).await;
    assert!(!names.iter().any(|n| n == "delete_transaction"));
    let err = try_call(
        &client,
        "delete_transaction",
        json!({"id": 1, "head": head, "dry_run": false}),
    )
    .await
    .unwrap_err();
    assert!(err.contains("ledger-rewrite"), "{err}");
    client.cancel().await.unwrap();
}
#[tokio::test]
async fn add_transaction_dry_run_then_commit_and_actor_is_mcp() {
    let server = spawn_server(|_| {}).await;
    let client = connect(&server).await;
    let head = call(&client, "get_version", json!({})).await["head"]
        .as_str()
        .unwrap()
        .to_string();

    // dry_run defaults to true: nothing committed yet.
    let mut args = object(groceries(&head, false));
    args.remove("dry_run");
    let preview = call(&client, "add_transaction", Value::Object(args)).await;
    assert_eq!(preview["head"], head, "dry run must not advance HEAD");

    let committed = call(&client, "add_transaction", groceries(&head, false)).await;
    assert_ne!(committed["head"], head);

    let last = support::change(&server, committed["head"].as_str().unwrap()).await;
    assert_eq!(last.actor, "mcp");
    assert_eq!(last.kind, "add");
    assert_eq!(last.details["auth"], "none");
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn skills_are_resources_named_in_the_instructions() {
    let server = spawn_server(|_| {}).await;
    let client = connect(&server).await;

    let instructions = client
        .peer_info()
        .and_then(|info| info.instructions.clone())
        .unwrap_or_default();
    assert!(
        instructions.contains("skill://kabacus-bookkeeping/SKILL.md"),
        "{instructions}"
    );
    assert!(instructions.contains("get_skill_guide"), "{instructions}");

    let resources = client.list_all_resources().await.unwrap();
    let uris: Vec<&str> = resources.iter().map(|r| r.uri.as_str()).collect();
    for expected in [
        "skill://kabacus-bookkeeping/SKILL.md",
        "skill://kabacus-bookkeeping/references/workflow.md",
        "skill://kabacus-bookkeeping/references/budget.md",
    ] {
        assert!(uris.contains(&expected), "missing {expected}: {uris:?}");
    }

    let read = client
        .read_resource(ReadResourceRequestParams::new(
            "skill://kabacus-bookkeeping/SKILL.md",
        ))
        .await
        .unwrap();
    let ResourceContents::TextResourceContents { text, .. } = &read.contents[0] else {
        panic!("expected text: {:?}", read.contents);
    };
    assert!(
        text.starts_with("---\nname: kabacus-bookkeeping\n"),
        "{text}"
    );

    assert!(client
        .read_resource(ReadResourceRequestParams::new(
            "skill://kabacus-bookkeeping/../Cargo.toml",
        ))
        .await
        .is_err());
    client.cancel().await.unwrap();
}
#[tokio::test]
async fn get_skill_guide_serves_skill_md_then_only_the_files_it_links() {
    let server = spawn_server(|_| {}).await;
    let client = connect(&server).await;

    let main = call(&client, "get_skill_guide", json!({})).await;
    assert_eq!(main["file"], "SKILL.md");
    assert!(main["content"]
        .as_str()
        .unwrap()
        .contains("## Reference files"));

    let budget = call(
        &client,
        "get_skill_guide",
        json!({"file": "references/budget.md"}),
    )
    .await;
    assert!(budget["content"].as_str().unwrap().contains("Cash on Hand"));

    let err = try_call(&client, "get_skill_guide", json!({"file": "../Cargo.toml"}))
        .await
        .unwrap_err();
    assert!(err.contains("references/budget.md"), "{err}");
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn journal_import_is_not_exposed() {
    use tower::ServiceExt as _;
    let server = spawn_rewrite_server().await;
    let client = connect(&server).await;
    assert!(!tool_names(&client)
        .await
        .iter()
        .any(|name| name == "import_journal"));
    assert!(try_call(
        &client,
        "import_journal",
        json!({"main": "books.journal", "files": {}})
    )
    .await
    .is_err());
    assert!(!ENDPOINTS.iter().any(|endpoint| endpoint.path == "/import"));
    let request = axum::http::Request::builder()
        .method("POST")
        .uri("/import")
        .header("content-type", "application/json")
        .body(axum::body::Body::from("{}"))
        .unwrap();
    let response = kabacus_server::api::router(server.state.clone())
        .oneshot(request)
        .await
        .unwrap();
    assert_eq!(response.status(), axum::http::StatusCode::NOT_FOUND);
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn statement_import_commits_once_with_postgres() {
    use kabacus_server::state::{find_or_create_ledger, KindTable};
    use kabacus_service::{
        bank_import::import_statement, local::LocalCaller, state::Settings, Service,
    };
    use kabacus_store::{AnyStore, BookStore, PostgresStore};
    let Some(url) = kabacus_store::testing::database().await else {
        return;
    };
    let store = AnyStore::Postgres(PostgresStore::connect(&url, 4).await.unwrap());
    let journal = kabacus_testkit::scratch_journal("account assets:bank:checking\n");
    kabacus_testkit::import_journal(&store, None, &journal).await;
    let ledger = find_or_create_ledger(&store, None).await.unwrap();
    let state = Service::new(
        store,
        ledger,
        Settings::default(),
        KindTable {
            rules: kabacus_core::default_kind_rules(),
            reserve_template: kabacus_core::DEFAULT_RESERVE_TEMPLATE.into(),
        },
    );
    let head = state.store.revision(ledger).await.unwrap();
    let caller = LocalCaller::new("Dana Okafor", "cli");
    let body = serde_json::from_value(json!({"format":"csv", "dry_run":false,
        "content":"Date,Payee,Amount\n2026-02-03,Northside Hardware,-18.40\n2026-02-04,Northside Hardware,18.40\n",
        "mapping":{"commodity":"USD","date":0,"description":[1],"amount":2}})).unwrap();
    let result = import_statement(
        &state,
        &caller,
        "assets:bank:checking",
        &head.to_string(),
        body,
    )
    .await
    .unwrap();
    assert_eq!(result["counts"]["new"], 2);
    assert_eq!(state.store.revision(ledger).await.unwrap(), head + 1);
}
