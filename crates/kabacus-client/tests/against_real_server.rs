// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! The client's mapping of HTTP failures. The books contract covers a
//! successful write, and the service tests cover corrections and voids.

use kabacus_client::types::{AddTransactionBody, DraftAmount, DraftPostingBody};
use kabacus_client::KabacusClient;
use kabacus_testkit::TestServer;

async fn spawn_server() -> (TestServer, KabacusClient) {
    let server = kabacus_testkit::spawn_server(|_| {}).await;
    let client = KabacusClient::connect_unix(server.socket_path.clone()).with_client_hint("app");
    (server, client)
}
#[tokio::test]
async fn stale_if_match_surfaces_as_conflict_error() {
    let (_dir, client) = spawn_server().await;
    let body = AddTransactionBody {
        new_accounts: vec![],
        date: "2026-02-01".to_string(),
        description: "x".to_string(),
        postings: vec![
            DraftPostingBody {
                account: "expenses:groceries".to_string(),
                amount: Some(DraftAmount::from_money(
                    "USD",
                    kabacus_core::Money::from_decimal(100, 2),
                )),
                status: String::new(),
                balance_assertion: None,
                clear_balance_assertion: false,
            },
            DraftPostingBody {
                account: "assets:checking".to_string(),
                amount: None,
                status: String::new(),
                balance_assertion: None,
                clear_balance_assertion: false,
            },
        ],
        tags: vec![],
        dry_run: false,
    };
    let result = client
        .add_transaction("0000000000000000000000000000000000000000", body)
        .await;
    assert!(matches!(
        result,
        Err(kabacus_client::ClientError::Conflict { .. })
    ));
}
#[tokio::test]
async fn missing_role_surfaces_as_forbidden_error() {
    let server = kabacus_testkit::spawn_server(|cfg| {
        cfg.auth.no_auth_roles = vec!["ledger-write".to_string()];
    })
    .await;
    let client = KabacusClient::connect_unix(server.socket_path.clone());
    let result = client.list_transactions().await;
    assert!(
        matches!(result, Err(kabacus_client::ClientError::Forbidden(role)) if role == "ledger-read")
    );
}
