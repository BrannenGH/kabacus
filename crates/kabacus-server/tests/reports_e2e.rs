// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Reconcile through `/mcp`. Report totals are unit-tested in
//! `kabacus-core`.

mod support;

use kabacus_testkit::{spawn_server_with_journal, TestServer};
use serde_json::json;
use support::*;

const ACCOUNTS: &str = "account assets:bank:checking\n\
    account assets:bank:checking:insurance\n\
    account assets:receivable:sam\n\
    account assets:investments:brokerage\n\
    account liabilities:loans:house\n\
    account liabilities:credit-card:visa\n\
    account assets:bank:checking:card-visa\n\
    account income:salary\n\
    account income:interest\n\
    account expenses:food:groceries\n\
    account expenses:food:dining\n\
    account expenses:interest:house\n\
    account equity:adjustments\n";

/// A year of synthetic books, Oct 2025 to Sep 2026.
fn year() -> String {
    let mut out = String::from(
        "2025-09-30 Opening\n    assets:bank:checking  USD10000.00\n    liabilities:loans:house  USD-100000.00\n    equity:opening\n\n",
    );
    for m in 0..12 {
        let (y, mo) = if m < 3 { (2025, 10 + m) } else { (2026, m - 2) };
        let d = |day: u32| format!("{y}-{mo:02}-{day:02}");
        out.push_str(&format!(
            "{} Pay\n    assets:bank:checking  USD{}.00\n    income:salary\n\n",
            d(1),
            3000 + m * 10
        ));
        out.push_str(&format!(
            "{} Groceries\n    expenses:food:groceries  USD{}.{:02}\n    assets:bank:checking\n\n",
            d(5),
            100 + m * 3,
            m * 7 % 100
        ));
        out.push_str(&format!(
            "{} Dinner, Sam's half\n    expenses:food:dining  USD40.00\n    assets:receivable:sam  USD40.00\n    assets:bank:checking  USD-80.00\n\n",
            d(9)
        ));
        out.push_str(&format!(
            "{} Sam repays\n    assets:bank:checking  USD40.00\n    assets:receivable:sam\n\n",
            d(20)
        ));
        out.push_str(&format!(
            "{} Mortgage\n    liabilities:loans:house  USD380.00\n    assets:bank:checking\n\n",
            d(15)
        ));
        out.push_str(&format!(
            "{} Co-owner's share\n    assets:receivable:sam  USD190.00\n    liabilities:loans:house\n\n",
            d(15)
        ));
        out.push_str(&format!(
            "{} Interest accrual\n    expenses:interest:house  USD300.00\n    liabilities:loans:house\n\n",
            d(28)
        ));
        out.push_str(&format!(
            "{} Interest\n    assets:bank:checking  USD0.04\n    income:interest\n\n",
            d(27)
        ));
    }
    out.push_str("2026-09-10 Invest\n    assets:investments:brokerage  USD100.00\n    assets:bank:checking\n\n");
    out.push_str("2026-09-11 Insurance fund\n    assets:bank:checking:insurance  USD250.00\n    assets:bank:checking\n\n");
    out.push_str("2026-09-12 Card dinner\n    expenses:food:dining  USD30.00\n    liabilities:credit-card:visa\n    assets:bank:checking  USD-30.00\n    assets:bank:checking:card-visa  USD30.00\n\n");
    out
}

async fn spawn_year() -> (TestServer, Client) {
    let server = spawn_server_with_journal(&format!("{ACCOUNTS}\n{}", year()), |_| {}).await;
    let client = connect(&server).await;
    (server, client)
}

fn cents(s: &str) -> i64 {
    let negative = s.starts_with('-');
    let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
    let places = s.split('.').nth(1).map_or(0, str::len);
    let n: i64 = digits.parse().unwrap_or(0) * 10i64.pow(2 - places.min(2) as u32);
    if negative {
        -n
    } else {
        n
    }
}

/// A known 97.44 transaction left out: check says mismatch with a
/// difference of 97.44 and suggestions; once it's added, assert writes the
/// reconciled assertion and the books still check.
#[tokio::test]
async fn reconcile_finds_and_then_asserts_the_statement() {
    let (server, client) = spawn_year().await;
    let head = head(&client).await;
    let ledger = call(&client, "cash_on_hand", json!({"as_of": "2026-09-30"})).await;
    let inclusive = ledger["homes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|h| h["account"] == "assets:bank:checking")
        .unwrap()["inclusive"]
        .clone();
    let statement = cents(exact(&inclusive)) - 9744;
    let statement = format!("{}.{:02}", statement / 100, statement % 100);
    let args = json!({"account": "assets:bank:checking", "balance": statement, "date": "2026-09-30", "head": head});

    let check = call(&client, "reconcile", args.clone()).await;
    assert_eq!(check["status"], "mismatch", "{check}");
    assert_eq!(check["difference"], "97.44");
    assert!(check["suggestions"].is_array());
    assert!(check["later_transactions"].is_array());

    let mut assert = args.clone();
    assert["mode"] = json!("assert");
    let refused = fail(&client, "reconcile", assert.clone()).await;
    assert_eq!(refused["code"], "reconcile_mismatch");
    let mut adjust = args.clone();
    adjust["mode"] = json!("adjust");
    assert_eq!(
        fail(&client, "reconcile", adjust).await["code"],
        "validation_failed"
    );

    let (_, head) = commit(
        &client,
        "add_transaction",
        json!({"date": "2026-09-29", "description": "Hardware store", "head": head,
               "postings": [{"account": "expenses:food:groceries", "amount": "97.44"},
                            {"account": "assets:bank:checking"}]}),
    )
    .await;
    // An uncleared transaction that matches the difference is suggested.
    let suggested = call(
        &client,
        "reconcile",
        json!({"account": "assets:bank:checking", "balance": exact(&inclusive), "date": "2026-09-30"}),
    )
    .await;
    assert_eq!(suggested["difference"], "-97.44");
    assert!(
        suggested["suggestions"]
            .to_string()
            .contains("Hardware store"),
        "{suggested}"
    );

    assert["head"] = json!(head);
    assert["mark_cleared"] = json!(true);
    assert["dry_run"] = json!(false);
    let done = call(&client, "reconcile", assert).await;
    assert_eq!(done["status"], "matched");
    assert_eq!(done["dry_run"], false);
    let text = journal(&server).await;
    assert!(text.contains("reconciled:2026-09-30"), "{text}");
    assert!(
        text.contains("assets:bank:checking  USD0.00 =* USD"),
        "{text}"
    );
    let register = call(
        &client,
        "get_register",
        json!({"account": "assets:bank:checking", "to": "2026-09-30", "limit": 1000}),
    )
    .await;
    let lines = register["lines"].as_array().unwrap();
    assert!(lines.len() > 50);
    assert!(lines.iter().all(|l| l["status"] == "cleared"), "{register}");
    assert_checks(&server).await;
}

/// `adjust` with confirm_adjust posts the difference, then asserts.
#[tokio::test]
async fn reconcile_adjust_posts_the_difference() {
    let (_server, client) = spawn_year().await;
    let head = head(&client).await;
    let result = call(
        &client,
        "reconcile",
        json!({"account": "liabilities:loans:house", "balance": "-100000.00", "date": "2026-09-30",
               "mode": "adjust", "confirm_adjust": true, "head": head, "dry_run": false}),
    )
    .await;
    assert_eq!(result["status"], "mismatch");
    let loan = call(
        &client,
        "get_balance",
        json!({"account_prefix": "liabilities:loans:house", "to": "2026-09-30"}),
    )
    .await;
    assert_eq!(exact(&loan[0]), "-100000.00");
    let adjustments = call(
        &client,
        "get_balance",
        json!({"account_prefix": "equity:adjustments"}),
    )
    .await;
    assert_eq!(
        cents(exact(&adjustments[0])),
        cents(result["difference"].as_str().unwrap())
    );
}
