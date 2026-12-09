// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Server behavior around funds that the core and service tests do not
//! cover: inclusive assertion conversion, kind-rule reload, the removed
//! budget routes, the skill guide, and one reserve save over HTTP.
//! Cash on hand, allocation and card reserves are unit-tested in
//! `kabacus-core` and `kabacus-service`.

mod support;

use kabacus_core::{AccountKind, KindRule};
use kabacus_testkit::{spawn_server_with_journal, TestServer};
use rmcp::model::CallToolRequestParams;
use rmcp::service::RunningService;
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Value};

type Client = RunningService<RoleClient, ()>;

async fn connect(server: &TestServer) -> Client {
    let config = StreamableHttpClientTransportConfig::with_uri("http://localhost/mcp");
    let transport = StreamableHttpClientTransport::from_unix_socket_with_config(
        server.socket_path.to_str().unwrap(),
        config,
    );
    ().serve(transport).await.unwrap()
}

fn args_object(value: Value) -> serde_json::Map<String, Value> {
    match value {
        Value::Object(m) => m,
        _ => panic!("expected a JSON object"),
    }
}

async fn try_call(client: &Client, name: &'static str, args: Value) -> Result<Value, String> {
    client
        .call_tool(CallToolRequestParams::new(name).with_arguments(args_object(args)))
        .await
        .map(|r| r.structured_content.expect("structured content"))
        .map_err(|e| e.to_string())
}

async fn call(client: &Client, name: &'static str, args: Value) -> Value {
    try_call(client, name, args)
        .await
        .unwrap_or_else(|e| panic!("{name} failed: {e}"))
}

/// Preview, then commit with the same arguments; the new head.
async fn commit(client: &Client, name: &'static str, mut args: Value) -> (Value, String) {
    let preview = call(client, name, args.clone()).await;
    assert_eq!(
        preview["head"], args["head"],
        "a dry run must not advance HEAD"
    );
    args["dry_run"] = json!(false);
    let result = call(client, name, args).await;
    let head = result["head"].as_str().unwrap().to_string();
    (result, head)
}

fn exact(value: &Value) -> &str {
    value["exact"].as_str().unwrap()
}

fn find<'a>(list: &'a Value, key: &str, value: &str) -> &'a Value {
    list.as_array()
        .unwrap()
        .iter()
        .find(|item| item[key] == value)
        .unwrap_or_else(|| panic!("no {key} = {value} in {list}"))
}

fn usd(mantissa: i64) -> Value {
    json!({"commodity": "USD", "mantissa": mantissa, "places": 2})
}

const CARD_BOOKS: &str = "
account assets:bank:checking
account assets:bank:checking:insurance
account assets:bank:checking:card-rewards-visa
account assets:bank:savings
account assets:bank:savings:emergency-fund
account liabilities:credit-card:rewards-visa
account expenses:bills:insurance
account expenses:household:groceries

2026-09-01 Opening
    assets:bank:checking  2000.00 USD
    assets:bank:savings:emergency-fund  500.00 USD
    equity:opening
";

const INSURANCE: &str = "assets:bank:checking:insurance";

/// A server whose rewrite gates are open for the local principal.
async fn spawn_rewrite_server(journal: &str) -> TestServer {
    spawn_server_with_journal(journal, support::rewrites).await
}

const ASSERTED: &str = "
account assets:bank:checking
account assets:bank:checking:insurance
account liabilities:credit-card:spare-card

2026-09-01 Opening
    assets:bank:checking  1000.00 USD
    equity:opening

2026-09-28 Migration balance check
    assets:bank:checking  0.00 USD = 1000.00 USD
    liabilities:credit-card:spare-card  0.00 USD = 0.00 USD
";

/// Money account assertions become inclusive, so a fund no
/// longer breaks them; new ones are written inclusive.
#[tokio::test]
async fn money_assertions_are_converted_to_inclusive_and_written_inclusive() {
    let server = spawn_rewrite_server(ASSERTED).await;
    let client = connect(&server).await;
    let head = support::store_head(&server).await;

    let report = call(&client, "cash_on_hand", json!({})).await;
    let warning = find(&report["warnings"], "code", "exclusive-assertion");
    assert_eq!(warning["accounts"], json!(["assets:bank:checking"]));
    assert!(warning["message"]
        .as_str()
        .unwrap()
        .contains("convert_money_assertions"));

    // Before: moving money into a fund breaks the exclusive assertion.
    let allocation = |head: &str| json!({"from": "assets:bank:checking", "to": INSURANCE, "amount": "100.00", "date": "2026-09-20", "head": head});
    let error = try_call(&client, "allocate", allocation(&head))
        .await
        .unwrap_err();
    assert!(error.contains("you asserted"), "{error}");

    let preview = call(&client, "convert_money_assertions", json!({"head": head})).await;
    let diff = preview["diff"].as_str().unwrap();
    assert!(
        diff.contains("+    assets:bank:checking  USD0.00 =* USD1000.00"),
        "{diff}"
    );
    // Not a money account: unchanged.
    assert!(
        !diff.contains("+    liabilities:credit-card:spare-card"),
        "{diff}"
    );
    assert_eq!(
        support::store_head(&server).await,
        head,
        "a preview changes nothing"
    );
    let head = support::rewrite(&client, "convert_money_assertions", json!({"head": head})).await
        ["head"]
        .as_str()
        .unwrap()
        .to_string();
    let last = &call(&client, "get_history", json!({})).await[0];
    assert_eq!(last["kind"], "rewrite");

    let (_, head) = commit(&client, "allocate", allocation(&head)).await;
    let report = call(&client, "cash_on_hand", json!({})).await;
    assert!(report["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .all(|w| w["code"] != "exclusive-assertion"));
    let again = try_call(&client, "convert_money_assertions", json!({"head": head}))
        .await
        .unwrap_err();
    assert!(again.contains("already inclusive"), "{again}");

    // New assertions on a money account are inclusive; on others, plain.
    let preview = call(
        &client,
        "add_transaction",
        json!({
            "date": "2026-09-30",
            "description": "Check",
            "postings": [
                {"account": "assets:bank:checking", "amount": usd(0), "balance_assertion": usd(100000)},
                {"account": "liabilities:credit-card:spare-card", "amount": usd(0), "balance_assertion": usd(0)},
            ],
            "head": head,
        }),
    )
    .await;
    let rendered = preview["after"].as_str().unwrap();
    assert!(
        rendered.contains("assets:bank:checking  USD0.00 =* USD1000.00"),
        "{rendered}"
    );
    assert!(
        rendered.contains("liabilities:credit-card:spare-card  USD0.00 = USD0.00"),
        "{rendered}"
    );

    let opening = support::book(&server)
        .await
        .transactions
        .iter()
        .find(|t| t.description == "Opening" && t.date.to_string() == "2026-09-01")
        .unwrap()
        .id;
    let preview = call(
        &client,
        "set_balance_assertion",
        json!({"transaction": opening, "account": "assets:bank:checking", "balance": usd(100000), "head": head}),
    )
    .await;
    assert!(
        preview["diff"]
            .as_str()
            .unwrap()
            .contains("+    assets:bank:checking  USD1000.00 =* "),
        "{preview}"
    );
    client.cancel().await.unwrap();
}

/// The rule table is the config's, and a reload picks up a
/// changed one; a broken file keeps the rules in use.
#[tokio::test]
async fn kind_rules_come_from_the_config_and_reload() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("kabacus.toml");
    let rules = |kind: &str| {
        format!("card_reserve_account = \"assets:reserves:{{card}}\"\n\n[[account_kinds]]\npattern = \"assets:checking\"\nkind = \"{kind}\"\n")
    };
    std::fs::write(&file, rules("money")).unwrap();
    let config = kabacus_server::config::Config::load_from_file(&file).unwrap();
    let server = spawn_server_with_journal("", move |cfg| {
        cfg.config_file = config.config_file.clone();
        cfg.account_kinds = config.account_kinds.clone();
        cfg.card_reserve_account = config.card_reserve_account.clone();
    })
    .await;
    assert_eq!(
        server.state.kind_table().rules,
        [KindRule::new("assets:checking", AccountKind::Money)]
    );
    let client = connect(&server).await;
    let kinds = call(&client, "account_kinds", json!({})).await;
    assert_eq!(kinds["rules"].as_array().unwrap().len(), 1);
    assert_eq!(kinds["card_reserve_account"], "assets:reserves:{card}");
    assert_eq!(
        find(&kinds["accounts"], "account", "assets:checking")["kind"],
        "money"
    );
    let report = call(&client, "cash_on_hand", json!({})).await;
    assert_eq!(exact(&report["cash_on_hand"]), "1000.00");
    let money = json!({"kind": "money", "count_only": true});
    let found = call(&client, "search_transactions", money.clone()).await;
    assert_eq!(found["total_count"], 1, "{found}");

    std::fs::write(&file, rules("non-liquid")).unwrap();
    server.state.reload_kinds().unwrap();
    // The books did not change, but the kinds of their accounts changed.
    let found = call(&client, "search_transactions", money).await;
    assert_eq!(found["total_count"], 0, "{found}");
    let kinds = call(&client, "account_kinds", json!({})).await;
    assert_eq!(
        find(&kinds["accounts"], "account", "assets:checking")["kind"],
        "non-liquid"
    );
    let report = call(&client, "cash_on_hand", json!({})).await;
    assert_eq!(exact(&report["cash_on_hand"]), "0.00");

    std::fs::write(&file, rules("parent")).unwrap();
    assert!(server.state.reload_kinds().is_err());
    let kinds = call(&client, "account_kinds", json!({})).await;
    assert_eq!(
        find(&kinds["accounts"], "account", "assets:checking")["kind"],
        "non-liquid"
    );
    client.cancel().await.unwrap();
}

/// One HTTP request to the server's unix socket: status and JSON body.
async fn http(
    server: &TestServer,
    method: &str,
    path: &str,
    if_match: Option<&str>,
    body: Option<Value>,
) -> (u16, Value) {
    use http_body_util::BodyExt;
    use hyper_util::client::legacy::Client;
    use hyperlocal::UnixClientExt;
    let client: Client<hyperlocal::UnixConnector, http_body_util::Full<bytes::Bytes>> =
        Client::unix();
    let mut request = hyper::Request::builder()
        .method(method)
        .uri(hyperlocal::Uri::new(&server.socket_path, path))
        .header("content-type", "application/json");
    if let Some(head) = if_match {
        request = request.header("if-match", head);
    }
    let body = body
        .map(|b| serde_json::to_vec(&b).unwrap())
        .unwrap_or_default();
    let response = client
        .request(
            request
                .body(http_body_util::Full::new(bytes::Bytes::from(body)))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// R6.1: monthly budgeting is gone from both surfaces.
#[tokio::test]
async fn the_monthly_budget_is_gone() {
    let server = spawn_server_with_journal(CARD_BOOKS, |_| {}).await;
    let client = connect(&server).await;
    let names: Vec<String> = client
        .list_all_tools()
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.name.to_string())
        .collect();
    for gone in ["budget", "move_budget"] {
        assert!(!names.iter().any(|n| n == gone), "{gone} in {names:?}");
    }
    for present in ["allocate", "cash_on_hand", "card_reserves"] {
        assert!(names.iter().any(|n| n == present), "{present} missing");
    }
    let head = support::store_head(&server).await;
    let (status, _) = http(&server, "GET", "/budget?month=2026-09", None, None).await;
    assert_eq!(status, 404);
    let (status, _) = http(
        &server,
        "POST",
        "/budget/moves",
        Some(&head),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, 404);
    client.cancel().await.unwrap();
}

/// R6.3: the bundled guide teaches funds, reserves, the patterns and Cash
/// on Hand, and nothing of the monthly budget.
#[tokio::test]
async fn the_skill_guide_describes_funds_reserves_and_cash_on_hand() {
    let server = spawn_server_with_journal("", |_| {}).await;
    let client = connect(&server).await;
    let guide = call(
        &client,
        "get_skill_guide",
        json!({"file": "references/budget.md"}),
    )
    .await;
    let text = guide["content"].as_str().unwrap();
    for wanted in [
        "= Money on Hand - Future Allocations - Receivables",
        "allocate(",
        "record_card_purchase(",
        "pay_card(",
        "card_reserves(",
        "unreserved",
        "convert_money_assertions",
        "Purchase from a fund on a card",
        "Mortgage or loan from a fund",
    ] {
        assert!(text.contains(wanted), "{wanted:?} missing from the guide");
    }
    for gone in ["Ready to Assign", "move_budget", "envelope:", "Overspent"] {
        assert!(!text.contains(gone), "{gone:?} still in the guide");
    }
    let main = call(&client, "get_skill_guide", json!({})).await;
    let main = main["content"].as_str().unwrap();
    assert!(main.contains("`allocate`"), "{main}");
    assert!(!main.contains("move_budget"), "{main}");
    client.cancel().await.unwrap();
}

#[tokio::test]
async fn named_reserve_http_preview_does_not_write_and_save_keeps_totals_exact() {
    let server = spawn_server_with_journal(CARD_BOOKS, |_| {}).await;
    let head = support::store_head(&server).await;
    let (_, before) = http(&server, "GET", "/cash-on-hand", None, None).await;
    let mut body = json!({
        "from": "assets:bank:checking", "to": "Emergency Savings",
        "new_fund": true, "amount": "100.25", "date": "2026-09-02", "dry_run": true
    });
    let (status, preview) = http(
        &server,
        "POST",
        "/allocations",
        Some(&head),
        Some(body.clone()),
    )
    .await;
    assert_eq!(status, 200, "{preview}");
    assert_eq!(support::store_head(&server).await, head);
    assert!(!support::book(&server)
        .await
        .accounts
        .contains_key("assets:bank:checking:emergency-savings"));
    body["dry_run"] = json!(false);
    let (status, saved) = http(&server, "POST", "/allocations", Some(&head), Some(body)).await;
    assert_eq!(status, 201, "{saved}");
    let (_, after) = http(&server, "GET", "/cash-on-hand", None, None).await;
    assert_eq!(after["money_on_hand"], before["money_on_hand"]);
    assert_eq!(
        exact(
            &find(
                &after["funds"],
                "account",
                "assets:bank:checking:emergency-savings"
            )["balance"]
        ),
        "100.25"
    );
    support::assert_checks(&server).await;
}
