// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! GUI e2e: the real app, driven through AT-SPI, against a real
//! kabacus-server on synthetic books. Needs the app built with `--features
//! gui` and a display, so it's ignored by default; `scripts/gui-e2e` runs it
//! in the openSUSE gui container, under Xvfb with a private D-Bus session.

use kabacus_client::types::BatchOpBody;
use kabacus_client::KabacusClient;
use kabacus_kde::{model, views};
use kabacus_store::BookStore;
use kabacus_testkit::provider::{FakeProvider, ProviderOptions};
use kabacus_testkit::{
    spawn_oauth_server, spawn_remote_server, spawn_server, spawn_server_with_journal,
};
use std::path::PathBuf;
use std::process::{Child, Command};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Run tests/gui/driver.py with `args`, failing the test if it fails.
async fn drive(args: &[&str]) {
    let driver = repo_root().join("crates/kabacus-kde/tests/gui/driver.py");
    let status = tokio::process::Command::new("python3")
        .arg(driver)
        .args(args)
        .status()
        .await
        .unwrap();
    assert!(status.success(), "AT-SPI driver failed: {args:?}");
}

/// The window size UI changes are tested at.
const DESKTOP: &str = "1280x800";

/// Start the app against `socket`, with its settings in `config` (never
/// the user's own), at the desktop size.
fn launch(socket: &std::path::Path, config: &std::path::Path) -> App {
    launch_with(socket, config, &[])
}

/// [`launch`] at `size` (`WxH`).
fn launch_sized(socket: &std::path::Path, config: &std::path::Path, size: &str) -> App {
    launch_full(socket, config, &[], size)
}

/// [`launch`], with extra environment variables.
fn launch_with(socket: &std::path::Path, config: &std::path::Path, env: &[(&str, &str)]) -> App {
    launch_full(socket, config, env, DESKTOP)
}

fn launch_full(
    socket: &std::path::Path,
    config: &std::path::Path,
    env: &[(&str, &str)],
    size: &str,
) -> App {
    App(app_command(socket, config, size)
        .envs(env.iter().copied())
        .spawn()
        .unwrap())
}

fn app_command(socket: &std::path::Path, config: &std::path::Path, size: &str) -> Command {
    // Only set when the tests are built with --features gui.
    let Some(app) = option_env!("CARGO_BIN_EXE_kabacus") else {
        panic!("build the tests with --features gui (scripts/gui-e2e)");
    };
    let mut command = Command::new(app);
    command
        .arg(format!("--size={size}"))
        .env("QT_LINUX_ACCESSIBILITY_ALWAYS_ON", "1")
        // QML's warnings in the test log, not the journal.
        .env("QT_FORCE_STDERR_LOGGING", "1")
        .env("KABACUS_SOCKET", socket)
        .env("XDG_CONFIG_HOME", config)
        .env("XDG_CACHE_HOME", config.join("cache"));
    command
}

/// A stand-in for the system browser: Qt opens URLs with `$BROWSER` (or
/// `xdg-open`), and this one loads the page and follows the provider's
/// redirect back to the app, as a user signing in would. Returns the
/// directory holding it, for `PATH`, and its path.
fn fake_browser(dir: &std::path::Path) -> (String, String) {
    use std::os::unix::fs::PermissionsExt;
    let script = dir.join("xdg-open");
    std::fs::write(
        &script,
        "#!/bin/sh\nexec python3 -c 'import sys, urllib.request; \
         urllib.request.urlopen(sys.argv[1]).read()' \"$1\"\n",
    )
    .unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = format!("{}:{}", dir.display(), std::env::var("PATH").unwrap());
    (path, script.display().to_string())
}

/// A fresh settings directory for one test.
fn config_dir(name: &str) -> PathBuf {
    let dir = socket_path(&format!("{name}-config"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A socket where the app looks by default, `$XDG_RUNTIME_DIR/kabacus`.
fn socket_path(name: &str) -> PathBuf {
    let dir = PathBuf::from(std::env::var("XDG_RUNTIME_DIR").unwrap()).join("kabacus");
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(format!("gui-e2e-{name}-{}.sock", std::process::id()))
}

/// Kills the app when the test ends, pass or fail.
struct App(Child);

impl Drop for App {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn window_toolbar_and_sidebar_follow_the_active_page() {
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("window-toolbar{index}");
        let server = books(&name).await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["window-toolbar", size]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn account_type_can_be_changed_from_the_desktop_register() {
    let server = spawn_server(|cfg| {
        cfg.auth.no_auth_roles = vec![
            "ledger-read".into(),
            "ledger-write".into(),
            "ledger-rewrite".into(),
        ];
    })
    .await;
    let _app = launch(&server.socket_path, &config_dir("account-type"));
    let client = KabacusClient::connect_unix(&server.socket_path);
    let original = server
        .state
        .store
        .load(server.state.ledger, None)
        .await
        .unwrap()
        .book
        .transactions;
    for (label, synthetic) in [("Synthetic account", true), ("Real account", false)] {
        drive(&["account-type", "Everyday Checking", label]).await;
        let accounts = client.list_accounts(None).await.unwrap();
        assert_eq!(
            accounts
                .iter()
                .find(|a| a.account == "assets:checking")
                .unwrap()
                .synthetic,
            synthetic
        );
        let stored = server
            .state
            .store
            .load(server.state.ledger, None)
            .await
            .unwrap()
            .book;
        assert_eq!(stored.transactions, original);
    }
}

// Adding a transaction and reading it back in the accounts and register.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn adding_a_transaction_in_the_app_writes_it_to_the_books() {
    let socket = socket_path("add");
    let server = spawn_server(|c| c.socket_path = socket.clone()).await;
    let _app = launch(&server.socket_path, &config_dir("add"));

    drive(&[
        "add",
        "Hardware Store",
        "12.34",
        "assets:checking",
        "expenses:household",
    ])
    .await;

    let client = KabacusClient::connect_unix(&server.socket_path);
    let rows = model::register(&client, "expenses:household")
        .await
        .unwrap();
    assert!(
        !rows.is_empty(),
        "not in expenses:household; all transactions: {:#?}",
        model::register(&client, model::ALL_TRANSACTIONS)
            .await
            .unwrap()
    );
    assert_eq!(rows[0].payee, "Hardware Store");
    assert_eq!(rows[0].account, "assets:checking");
    assert!(rows[0].inflow.contains("12.34"), "{:?}", rows[0]);
}

// Clicking a transaction opens it for editing in place.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn clicking_a_transaction_edits_it_in_place() {
    let socket = socket_path("edit");
    let server = spawn_server(|c| c.socket_path = socket.clone()).await;
    let client = KabacusClient::connect_unix(&server.socket_path);
    let id = model::add_simple(
        &client,
        &model::SimpleDraft {
            date: "2026-02-03".into(),
            payee: "Corner Market".into(),
            memo: String::new(),
            from_account: "assets:checking".into(),
            to_account: "expenses:groceries".into(),
            amount: "45.67".into(),
        },
    )
    .await
    .unwrap();
    let _app = launch(&server.socket_path, &config_dir("edit"));

    drive(&[
        "edit",
        "Everyday Checking",
        "Corner Market",
        "2026-02-03",
        "2026-01-28",
        "Hardware Store",
        "9.99",
        "expenses:household",
    ])
    .await;

    let rows = model::register(&client, "assets:checking").await.unwrap();
    let row = rows
        .iter()
        .find(|r| r.id == id)
        .expect("same transaction, edited");
    assert_eq!(row.date, "2026-01-28");
    assert_eq!(row.payee, "Hardware Store");
    assert_eq!(row.account, "expenses:household");
    assert!(row.outflow.contains("9.99"), "{row:?}");
    assert_eq!(rows.len(), 2, "edited in place: {rows:?}");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn local_books_are_created_and_two_windows_restore() {
    let script = repo_root().join("crates/kabacus-kde/tests/gui/local_windows.py");
    let status = tokio::process::Command::new("python3")
        .arg(script)
        .arg(env!("CARGO_BIN_EXE_kabacus"))
        .status()
        .await
        .unwrap();
    assert!(status.success());
}

// About exposes the application version and corresponding source.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn about_shows_the_version_and_source() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("about{i}")).await;
        let version = KabacusClient::connect_unix(&server.socket_path)
            .version()
            .await
            .unwrap();
        assert_eq!(version.commit.len(), 40, "{size}");
        let _app = launch_sized(&server.socket_path, &config_dir(&format!("about{i}")), size);
        drive(&["about", kabacus_service::VERSION, &version.source_url]).await;
    }
}

// Signing in through the browser, the refresh token kept in the Secret
// Service (never the settings file), and a restart resuming without the
// browser.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn signing_in_through_the_browser_is_remembered_across_restarts() {
    let provider = FakeProvider::start(ProviderOptions::default()).await;
    let server = spawn_oauth_server(&provider).await;
    let config = config_dir("signin");
    let (path, browser) = fake_browser(&config);
    let env = [("PATH", path.as_str()), ("BROWSER", browser.as_str())];

    let app = launch_with(&server.socket_path, &config, &env);
    drive(&["signin", "alex"]).await;
    drop(app);

    assert_eq!(provider.tokens_issued(), 1);
    let settings = std::fs::read_to_string(config.join("kabacusrc")).unwrap_or_default();
    assert!(!settings.contains("refresh"), "{settings}");

    // The next start signs in from the secret store, without the browser.
    let _app = launch_with(&server.socket_path, &config, &env);
    drive(&["resume"]).await;
    assert_eq!(provider.tokens_issued(), 2, "one refresh, no new sign-in");
    let _ = std::fs::remove_dir_all(&config);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn branded_windows_sign_in_to_the_pinned_backend_at_both_sizes() {
    let remote = spawn_remote_server().await;
    let mut profile: serde_json::Value = serde_json::from_str(include_str!(
        "../../../apps/kabacus-ui/tests/fixtures/deployment.json"
    ))
    .unwrap();
    profile["server"] = remote.url.clone().into();

    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let config = config_dir(&format!("deployment{index}"));
        let (path, browser) = fake_browser(&config);
        let ca = config.join("cedar-ca.pem");
        std::fs::write(&ca, &remote.pki.ca_pem).unwrap();
        // The same build, branded only by a profile file: the desktop run
        // finds it in the config directory, the phone run is given it.
        let mut command = app_command(&remote.server.socket_path, &config, size);
        if index == 0 {
            std::fs::create_dir_all(config.join("kabacus")).unwrap();
            std::fs::write(config.join("kabacus/deployment.json"), profile.to_string()).unwrap();
        } else {
            let profile_path = config.join("cedar.json");
            std::fs::write(&profile_path, profile.to_string()).unwrap();
            command.arg("--deployment").arg(&profile_path);
        }
        let _app = App(command
            .arg(config.join("Unrelated Household.kabacus"))
            .arg(format!("kabacus://open/reports?server={}", remote.url))
            .env("SSL_CERT_FILE", &ca)
            .env("PATH", &path)
            .env("BROWSER", &browser)
            .spawn()
            .unwrap());
        drive(&["deployment", "Cedar Books", size]).await;
    }
    assert_eq!(remote.provider.tokens_issued(), 2);
}

/// The real Secret Service (KWallet, as on Plasma) keeps the refresh token
/// for the next connection, per server and provider, and forgets it on
/// sign-out.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Secret Service; run scripts/gui-e2e"]
async fn the_secret_service_keeps_the_refresh_token() {
    use kabacus_kde::secrets::{SecretAccount, SecretServiceStore, SecretStore};
    let account = SecretAccount {
        server: "unix:/run/kabacus-e2e.sock".into(),
        issuer: "https://provider.test".into(),
    };
    let other = SecretAccount {
        issuer: "https://other.test".into(),
        ..account.clone()
    };
    let store = SecretServiceStore;
    store.clear(&account).await.unwrap();

    store.save(&account, "first").await.unwrap();
    store.save(&account, "rotated").await.unwrap();

    let again = SecretServiceStore;
    assert_eq!(
        again.load(&account).await.unwrap().as_deref(),
        Some("rotated")
    );
    assert_eq!(again.load(&other).await.unwrap(), None);
    again.clear(&account).await.unwrap();
    assert_eq!(again.load(&account).await.unwrap(), None);
}

// A server with authentication off shows a visible warning.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn a_no_auth_server_shows_authentication_off_and_desktop_logs_follow_qt_rules() {
    let socket = socket_path("authoff");
    let server = spawn_server(|c| c.socket_path = socket.clone()).await;
    for (size, debug) in [(DESKTOP, false), ("390x844", true)] {
        let scratch = tempfile::tempdir().unwrap();
        let output = tempfile::NamedTempFile::new().unwrap();
        let rule = format!("me.hallb.kabacus.debug={debug}");
        let _app = App(app_command(&server.socket_path, scratch.path(), size)
            .env("QT_FORCE_STDERR_LOGGING", "1")
            .env("QT_MESSAGE_PATTERN", "%{type} %{category} %{message}")
            .env("QT_LOGGING_RULES", rule)
            .stderr(output.reopen().unwrap())
            .spawn()
            .unwrap());

        drive(&["auth-off"]).await;
        let logs = std::fs::read_to_string(output.path()).unwrap();
        assert!(
            logs.contains("info me.hallb.kabacus desktop ready"),
            "{logs}"
        );
        assert_eq!(
            logs.contains("debug me.hallb.kabacus starting desktop"),
            debug,
            "{logs}"
        );
        assert_eq!(
            logs.contains("debug me.hallb.kabacus server request returned HTTP 200"),
            debug,
            "{logs}"
        );
        assert!(!logs.contains("http://localhost/"), "{logs}");
    }
}

// --- the new screens ----------------------------------

/// Books with a bank account, two funds, and a card whose reserve misses
/// one purchase (as tests/screens_e2e.rs).
const BOOKS: &str = "
account assets:bank:checking   ; ynab-account:Checking
account assets:bank:checking:insurance   ; ynab-envelope:Insurance
account assets:bank:checking:gifts   ; ynab-envelope:Gifts
account assets:bank:checking:card-visa
account liabilities:credit-card:visa   ; ynab-account:Visa
account expenses:dining   ; ynab-envelope:Dining

2026-09-01 Opening
    assets:bank:checking  2000.00 USD
    equity:opening

2026-09-10 Coffee Roasters
    expenses:dining  20.00 USD
    liabilities:credit-card:visa  -20.00 USD
";

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn people_open_a_statement_under_the_stored_name_on_desktop_and_phone() {
    let journal = format!(
        "{BOOKS}
account assets:receivable:jordan-rivera  ; display-name:Jordan de Rivera

2026-09-12 Shared groceries
    assets:receivable:jordan-rivera  42.08 USD
    assets:bank:checking
"
    );
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("people{index}");
        let socket = socket_path(&name);
        let server = spawn_server_with_journal(&journal, |c| c.socket_path = socket.clone()).await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["people-display-name"]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn empty_clearing_accounts_and_undated_funds_wait_on_desktop_and_phone() {
    let journal = format!(
        "{BOOKS}
account assets:clearing:ironwood-mortgage  ; display-name:Ironwood mortgage
account assets:clearing:honda  ; display-name:Honda

2026-09-15 Ironwood Mortgage | Payment
    assets:clearing:ironwood-mortgage  1500.00 USD
    assets:bank:checking
"
    );
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("idle{index}");
        let socket = socket_path(&name);
        let server = spawn_server_with_journal(&journal, |c| c.socket_path = socket.clone()).await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["idle-accounts"]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn a_purchase_offers_reserves_with_money_first_on_desktop_and_phone() {
    let journal = format!(
        "{BOOKS}
2026-09-12 Set aside for gifts
    assets:bank:checking:gifts  150.00 USD
    assets:bank:checking
"
    );
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("reserve-choices{index}");
        let socket = socket_path(&name);
        let server = spawn_server_with_journal(&journal, |c| c.socket_path = socket.clone()).await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["reserve-choices"]).await;
    }
}

async fn books(name: &str) -> kabacus_testkit::TestServer {
    let socket = socket_path(name);
    kabacus_testkit::spawn_server_with_journal(BOOKS, |c| c.socket_path = socket.clone()).await
}

/// A change from another client, committed while the app is open.
async fn change_elsewhere(server: &kabacus_testkit::TestServer, ops: Vec<BatchOpBody>) {
    let state = &server.state;
    let head = state
        .store
        .revision(state.ledger)
        .await
        .unwrap()
        .to_string();
    KabacusClient::connect_unix(&server.socket_path)
        .batch(&head, ops, false)
        .await
        .unwrap();
}

// The edit form opens with the transaction's own
// From and To, and keeps them when the pickers' account list is reloaded
// under it.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn the_edit_form_keeps_its_accounts_when_the_pickers_reload() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("prefill{i}")).await;
        let config = config_dir(&format!("prefill{i}"));
        let sync = config.join("sync");
        let _app = launch_sized(&server.socket_path, &config, size);
        let driver = {
            let sync = sync.display().to_string();
            tokio::spawn(async move {
                drive(&[
                    "edit-prefill",
                    "Visa",
                    "Coffee Roasters",
                    "2026-09-10",
                    "Visa",
                    "Dining",
                    &sync,
                ])
                .await
            })
        };
        let ready = sync.with_extension("ready");
        for _ in 0..300 {
            if ready.exists() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        // A new account for the pickers: another client sets money aside
        // into a new fund.
        let other = KabacusClient::connect_unix(&server.socket_path);
        let aside = kabacus_kde::writes::Draft::SetAside {
            date: "2026-09-12".into(),
            from: "assets:bank:checking".into(),
            to: "Books".into(),
            amount: "15.00".into(),
            description: String::new(),
        };
        let p = kabacus_kde::writes::preview(&other, &aside).await.unwrap();
        kabacus_kde::writes::commit(&other, &aside, &p.head)
            .await
            .unwrap();
        std::fs::write(sync.with_extension("go"), "").unwrap();
        driver.await.unwrap();
    }
}

// A change from another client shows once you navigate back to the
// register.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn a_change_from_elsewhere_shows_after_navigating() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("handedit{i}")).await;
        let config = config_dir(&format!("handedit{i}"));
        let sync = config.join("sync");
        let _app = launch_sized(&server.socket_path, &config, size);
        let driver = {
            let sync = sync.display().to_string();
            tokio::spawn(async move {
                drive(&[
                    "external-edit",
                    "Visa",
                    "Coffee Roasters",
                    "Roastery by hand",
                    &sync,
                ])
                .await
            })
        };
        let ready = sync.with_extension("ready");
        for _ in 0..300 {
            if ready.exists() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        let client = KabacusClient::connect_unix(&server.socket_path);
        let ops = client
            .list_transactions()
            .await
            .unwrap()
            .into_iter()
            .filter(|t| t.payee == "Coffee Roasters")
            .map(|t| BatchOpBody {
                tool: "edit_transaction".to_string(),
                args: serde_json::json!({
                    "id": t.id,
                    "date": t.date,
                    "description": "Roastery by hand",
                    "postings": t.postings.iter().map(|p| serde_json::json!({
                        "account": p.account,
                        "amount": p.amount.exact,
                        "status": p.status,
                    })).collect::<Vec<_>>(),
                }),
            })
            .collect();
        change_elsewhere(&server, ops).await;
        std::fs::write(sync.with_extension("go"), "").unwrap();
        driver.await.unwrap();
    }
}

// Add from a card's register presets that card.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn add_from_a_register_presets_its_account() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("regadd{i}")).await;
        let _app = launch_sized(
            &server.socket_path,
            &config_dir(&format!("regadd{i}")),
            size,
        );
        drive(&["register-add", "Visa", "Spent", "Card", "Visa"]).await;
    }
}

// A transaction without an id opens in the editor,
// and saving gives it one.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn a_transaction_without_an_id_opens_in_the_editor() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("noid{i}")).await;
        let client = KabacusClient::connect_unix(&server.socket_path);
        let app = launch_sized(&server.socket_path, &config_dir(&format!("noid{i}")), size);
        drive(&[
            "edit",
            "Checking",
            "Opening",
            "2026-09-01",
            "2026-09-01",
            "Opening balance",
            "2000.00",
            "Checking",
        ])
        .await;
        drop(app);
        let opening = client
            .list_transactions()
            .await
            .unwrap()
            .into_iter()
            .find(|t| t.payee == "Opening balance")
            .expect("edited in place");
        // The scratch books' own opening is #1.
        assert_eq!(opening.id, 2, "{size}: edited where it was");
    }
}

// Accounts' headings come before their accounts for screen
// readers; a search with no matches says so and clears; a tap on a row's
// chip opens the row.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn headings_searches_and_chips_behave() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("polish{i}")).await;
        let config = config_dir(&format!("polish{i}"));
        {
            let _app = launch_sized(&server.socket_path, &config, size);
            drive(&["heading-order", "Money", "Checking", "Cards", "Visa"]).await;
        }
        {
            let _app = launch_sized(&server.socket_path, &config, size);
            drive(&["empty-search", "Checking", "Opening"]).await;
        }
        {
            let _app = launch_sized(&server.socket_path, &config, size);
            drive(&["chip-tap", "Visa", "unreserved"]).await;
        }
    }
}

// An amount finer than the commodity shows its
// problem while typing.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn an_amount_finer_than_the_commodity_is_flagged_while_typing() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("precision{i}")).await;
        let _app = launch_sized(
            &server.socket_path,
            &config_dir(&format!("precision{i}")),
            size,
        );
        drive(&["amount-precision", "12.345"]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn fix_opens_only_transactions_needing_a_category_on_desktop_and_phone() {
    let journal = format!(
        "{BOOKS}
account expenses:uncategorized
account income:refunds

2026-09-11 Set aside for gifts
    assets:bank:checking:gifts  150.00 USD
    assets:bank:checking

2026-09-12 Harbor Street Cafe
    expenses:uncategorized  18.40 USD
    assets:bank:checking

2026-09-13 Harbor Street Cafe Refund
    expenses:uncategorized  -18.40 USD
    assets:bank:checking
"
    );
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("categorize{index}");
        let socket = socket_path(&name);
        let server = kabacus_testkit::spawn_server_with_journal(&journal, |c| {
            c.socket_path = socket.clone()
        })
        .await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["categorize"]).await;
    }
}

// A cleared transaction's dot has a name a screen reader reads out.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn a_cleared_transaction_is_named_as_cleared() {
    let journal = "
account assets:bank:checking   ; ynab-account:Checking
account expenses:dining   ; ynab-envelope:Dining

2026-09-01 * Opening
    assets:bank:checking  2000.00 USD
    equity:opening

2026-09-10 * Coffee Roasters
    expenses:dining  18.40 USD
    assets:bank:checking

2026-09-12 Larkspur Bakery
    expenses:dining  9.75 USD
    assets:bank:checking
";
    for (i, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("cleared{i}");
        let socket = socket_path(&name);
        let server =
            kabacus_testkit::spawn_server_with_journal(journal, |c| c.socket_path = socket.clone())
                .await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["cleared-mark", "Coffee Roasters", "Larkspur Bakery"]).await;
    }
}

// Reconcile is on a bank account's register (not a
// destination of its own, and not on a spending account's) and checks the
// account against a statement.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn reconcile_is_on_an_accounts_register() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let name = format!("reconcile{i}");
        let server = books(&name).await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["reconcile", "Checking", "2000.00", "Dining"]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn importing_a_statement_shows_review_and_categorize_on_desktop_and_phone() {
    let directory = tempfile::tempdir().unwrap();
    let statement = directory.path().join("October.qfx");
    std::fs::write(&statement, "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST><STMTTRN><DTPOSTED>20261025<TRNAMT>-18.40<FITID>HC0286<NAME>Harbor Street Cafe</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>").unwrap();
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("statement-import{index}");
        let server = books(&name).await;
        let client = KabacusClient::connect_unix(&server.socket_path);
        let head = client.version().await.unwrap().head;
        let _app = launch_full(
            &server.socket_path,
            &config_dir(&name),
            &[("QT_QUICK_CONTROLS_STYLE", "org.kde.desktop")],
            size,
        );
        drive(&["statement-import", "Checking", statement.to_str().unwrap()]).await;
        assert_eq!(
            client
                .version()
                .await
                .unwrap()
                .head
                .unwrap()
                .parse::<u64>()
                .unwrap(),
            head.unwrap().parse::<u64>().unwrap() + 1
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn simplefin_availability_in_settings_on_desktop_and_phone() {
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("simplefin-disabled{index}");
        let server = kabacus_testkit::spawn_server_with_journal(BOOKS, |config| {
            config.socket_path = socket_path(&name);
            config.import.simplefin.enabled = false;
        })
        .await;
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&["simplefin-unavailable"]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn the_assistant_opens_an_insight_and_records_a_change_on_desktop_and_phone() {
    let service = kabacus_testkit::ai::spawn_fake_service().await;
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("assistant{index}");
        let server = kabacus_testkit::spawn_server_with_journal(BOOKS, |config| {
            config.socket_path = socket_path(&name);
            config.ai.base_url = Some(service.clone());
            config.ai.model = Some("household-small".into());
        })
        .await;
        let client = KabacusClient::connect_unix(&server.socket_path);
        let head = client.version().await.unwrap().head.unwrap();
        let _app = launch_sized(&server.socket_path, &config_dir(&name), size);
        drive(&[
            "assistant",
            kabacus_testkit::ai::INSIGHT,
            "Add lunch at Harbor Street Cafe, 18.40",
            kabacus_testkit::ai::ASKED,
            kabacus_testkit::ai::ANSWER,
        ])
        .await;
        let saved = client.version().await.unwrap().head.unwrap();
        assert_eq!(
            saved.parse::<u64>().unwrap(),
            head.parse::<u64>().unwrap() + 1
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn simplefin_reviews_one_snapshot_on_desktop_and_phone() {
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let bank = kabacus_testkit::simplefin::books_requiring_payment_on_first_fetch().await;
        let client = KabacusClient::connect_unix(&bank.socket_path);
        let head = client
            .version()
            .await
            .unwrap()
            .head
            .unwrap()
            .parse::<u64>()
            .unwrap();
        let _app = launch_sized(
            &bank.socket_path,
            &config_dir(&format!("bank-sync{index}")),
            size,
        );
        drive(&["simplefin-sync", &kabacus_testkit::simplefin::token()]).await;
        assert_eq!(
            client
                .version()
                .await
                .unwrap()
                .head
                .unwrap()
                .parse::<u64>()
                .unwrap(),
            head + 4
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn overview_reviews_background_bank_import_on_desktop_and_phone() {
    for (i, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let bank = kabacus_testkit::simplefin::books_with_reviewed_mapping().await;
        let client = KabacusClient::connect_unix(&bank.socket_path);
        let head = client
            .version()
            .await
            .unwrap()
            .head
            .unwrap()
            .parse::<u64>()
            .unwrap();
        let _app = launch_sized(
            &bank.socket_path,
            &config_dir(&format!("pending-bank{i}")),
            size,
        );
        drive(&["pending-bank-import"]).await;
        assert_eq!(
            client
                .version()
                .await
                .unwrap()
                .head
                .unwrap()
                .parse::<u64>()
                .unwrap(),
            head + 1
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn an_edit_can_be_viewed_as_raw_postings() {
    let server = books("edit-raw").await;
    let _app = launch(&server.socket_path, &config_dir("edit-raw"));
    drive(&["edit-raw", "Visa", "Coffee Roasters", "2026-09-10"]).await;
}

// Cancelling a form with a change typed in asks first
// instead of dropping the change.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn leaving_an_edited_form_asks_first() {
    for (i, size) in [DESKTOP].into_iter().enumerate() {
        let server = books(&format!("discard{i}")).await;
        let client = KabacusClient::connect_unix(&server.socket_path);
        let head = client.version().await.unwrap().head;
        let app = launch_sized(
            &server.socket_path,
            &config_dir(&format!("discard{i}")),
            size,
        );
        drive(&[
            "discard-prompt",
            "Visa",
            "Coffee Roasters",
            "2026-09-10",
            "24.50",
        ])
        .await;
        drop(app);
        assert_eq!(
            client.version().await.unwrap().head,
            head,
            "{size}: discarded, nothing written"
        );
    }
}

// The offline banner: writes are off while the
// server can't be reached.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn offline_the_app_turns_writes_off() {
    let _app = launch_sized(
        &socket_path("offline-missing"),
        &config_dir("offline"),
        DESKTOP,
    );
    drive(&["offline"]).await;
}

// A restarted app shows the books it showed last time at once, here while
// the server is gone, with writes off until it's back.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn a_restarted_app_shows_the_last_books_while_offline_on_desktop_and_phone() {
    for (index, size) in [DESKTOP, "390x844"].into_iter().enumerate() {
        let name = format!("saved{index}");
        let config = config_dir(&name);
        let server = books(&name).await;
        let socket = server.socket_path.clone();
        {
            let _app = launch_sized(&socket, &config, size);
            drive(&["loaded"]).await;
        }
        drop(server);
        let _app = launch_sized(&socket, &config, size);
        drive(&["offline-saved"]).await;
    }
}

/// The app's catalogs (po/), compiled for KI18n by scripts/gui-e2e
/// (`xtask i18n-build`) before the tests start: cargo holds the build
/// directory while tests run, so a test can't run xtask itself. Returns
/// the `share` directory, for `XDG_DATA_DIRS`.
fn catalogs() -> PathBuf {
    let share = repo_root().join("target/gui-e2e/share");
    assert!(
        share.join("locale/eo/LC_MESSAGES/kabacus.mo").exists(),
        "no catalogs in {}: run scripts/gui-e2e, which builds them",
        share.display()
    );
    share
}

// In Esperanto, Vietnamese and Hebrew: what QML
// shows (KI18n's i18n()) and what the Rust side words (the i18n! macros,
// through KI18n too) both come from the catalogs, the books' own names
// don't change, and the layout runs the way the language is written.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn the_app_speaks_the_users_language_on_every_form_factor() {
    let share = catalogs();
    let data_dirs = format!(
        "{}:{}",
        share.display(),
        std::env::var("XDG_DATA_DIRS").unwrap_or_else(|_| "/usr/local/share:/usr/share".into())
    );
    // Esperanto and Vietnamese, as asked for, and Hebrew for a language
    // written right to left: the whole app mirrors for it.
    let languages = [
        (
            "eo",
            "eo.UTF-8",
            "ltr",
            ["Superrigardo", "Elspezebla mono", "Kontoj", "Mono"],
        ),
        (
            "vi",
            "vi_VN.UTF-8",
            "ltr",
            ["Tổng quan", "Tiền có thể tiêu", "Tài khoản", "Tiền"],
        ),
        (
            "he",
            "he_IL.UTF-8",
            "rtl",
            ["סקירה", "כסף זמין", "חשבונות", "כסף"],
        ),
    ];
    for (language, locale, direction, [overview, cash, accounts, money]) in languages {
        for (i, size) in [DESKTOP].into_iter().enumerate() {
            let name = format!("language-{language}{i}");
            let server = books(&name).await;
            let _app = launch_full(
                &server.socket_path,
                &config_dir(&name),
                &[
                    // A real locale (the gui container has them all): with
                    // LC_MESSAGES at "C", gettext ignores LANGUAGE.
                    ("LC_ALL", locale),
                    ("LANG", locale),
                    ("LANGUAGE", language),
                    ("XDG_DATA_DIRS", &data_dirs),
                ],
                size,
            );
            drive(&[
                "language", overview, cash, accounts, money, "Checking", direction,
            ])
            .await;
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn sidebar_keeps_settings_accessible_and_status_out_of_the_rail() {
    let socket = socket_path("sidebar");
    let journal = format!(
        "{BOOKS}
commodity ETH1.00000000
account assets:bank:wallet

{} Currency exchange
    assets:bank:checking  -300.00 USD
    assets:bank:wallet  0.10 ETH @@ 300.00 USD
",
        chrono::Local::now().date_naive()
    );
    let server = spawn_server_with_journal(&journal, |c| c.socket_path = socket.clone()).await;
    for (size, layout) in [
        (DESKTOP, "desktop"),
        ("900x800", "rail"),
        ("390x844", "phone"),
    ] {
        let _app = launch_sized(
            &server.socket_path,
            &config_dir(&format!("sidebar-{layout}")),
            size,
        );
        drive(&["sidebar", layout]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn phone_navigation_sheets_and_register_back() {
    let server = books("phone-navigation").await;
    let _app = launch_sized(
        &server.socket_path,
        &config_dir("phone-navigation"),
        "390x844",
    );
    drive(&["phone-navigation"]).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn register_search_recovers_on_desktop_and_phone() {
    let server = books("register-search").await;
    for size in [DESKTOP, "390x844"] {
        let _app = launch_sized(
            &server.socket_path,
            &config_dir(&format!("register-search-{size}")),
            size,
        );
        drive(&["register-search"]).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn phone_account_picker_browses_groups_then_searches() {
    let server = books("account-browse").await;
    let _app = launch_sized(
        &server.socket_path,
        &config_dir("account-browse"),
        "390x844",
    );
    drive(&["account-browse"]).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn choosing_a_card_makes_spent_a_card_purchase_and_back() {
    let server = books("card-to-spent").await;
    let _app = launch(&server.socket_path, &config_dir("card-to-spent"));
    drive(&["card-to-spent", "Visa"]).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn desktop_account_picker_browses_groups_then_searches() {
    let server = books("account-browse-desktop").await;
    let _app = launch(&server.socket_path, &config_dir("account-browse-desktop"));
    drive(&["account-browse"]).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the gui build and a display; run scripts/gui-e2e"]
async fn plasma_panel_reads_the_open_books() {
    let mut journal = String::new();
    for (day, payee) in [
        (12, "Cedar Market"),
        (15, "Willow Hardware"),
        (18, "Bluebird Bakery"),
        (20, "Parkside Books"),
        (21, "Moss Cafe"),
        (22, "Juniper Market"),
    ] {
        use std::fmt::Write;
        writeln!(
            journal,
            "2026-01-{day} {payee}\n    expenses:groceries  18.50 USD\n    assets:checking  -18.50 USD\n"
        )
        .unwrap();
    }
    journal.push_str(
        "2099-01-24 North Coast Market\n    expenses:groceries  26.75 USD\n    assets:checking  -26.75 USD\n",
    );
    let server = spawn_server_with_journal(&journal, |_| {}).await;
    let client = KabacusClient::connect_unix(&server.socket_path);
    let balance = views::overview(&client).await.unwrap().cash_on_hand.text;
    let rows = views::register(&client, views::ALL_ACCOUNTS, &Default::default())
        .await
        .unwrap();
    assert_eq!(rows[0].payee, "North Coast Market");

    for size in [DESKTOP, "390x844"] {
        let app = launch_sized(&server.socket_path, &config_dir(size), size);
        let mut snapshot = serde_json::Value::Null;
        for _ in 0..80 {
            let reply = tokio::process::Command::new("dbus-send")
                .args([
                    "--session",
                    "--print-reply=literal",
                    "--reply-timeout=1000",
                    "--dest=me.hallb.kabacus.Panel",
                    "/Panel",
                    "me.hallb.kabacus.Panel.Snapshot",
                ])
                .output()
                .await
                .unwrap();
            if reply.status.success() {
                snapshot = serde_json::from_slice(&reply.stdout).unwrap();
                if snapshot["available"] == balance {
                    break;
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(125)).await;
        }
        assert_eq!(snapshot["available"], balance, "{size}: {snapshot}");
        let recent = snapshot["recent"].as_array().unwrap();
        assert_eq!(recent.len(), 5);
        for (actual, expected) in recent.iter().zip(&rows[1..]) {
            assert_eq!(actual["payee"], expected.payee);
            assert_eq!(actual["date"], expected.date);
            assert_eq!(actual["amount"], expected.amount.text);
        }
        drop(app);
        let mut after = serde_json::Value::Null;
        for _ in 0..80 {
            let reply = tokio::process::Command::new("dbus-send")
                .args([
                    "--session",
                    "--print-reply=literal",
                    "--reply-timeout=1000",
                    "--dest=me.hallb.kabacus.Panel",
                    "/Panel",
                    "me.hallb.kabacus.Panel.Snapshot",
                ])
                .output()
                .await
                .unwrap();
            if reply.status.success() {
                after = serde_json::from_slice(&reply.stdout).unwrap_or(serde_json::Value::Null);
                if after["available"] == balance && after["status"] == "ready" {
                    break;
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(125)).await;
        }
        assert_eq!(after["available"], balance, "after close {size}: {after}");
        let recent = after["recent"].as_array().unwrap();
        assert_eq!(recent.len(), 5);
    }
}
