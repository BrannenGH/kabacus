// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! Every tool of the books, by name: what MCP serves and what the AI
//! assistant's chat calls. One implementation, so the two can't drift.

use crate::caller::{Caller, Permission};
use crate::commands::*;
use crate::error::Error;
use crate::ops::WriteOp;
use crate::service::{self, WriteResultDto};
use crate::{simplefin, skills, Service};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

/// One tool: its name, what it does, and whether it only reads.
pub struct Tool {
    pub name: &'static str,
    pub read_only: bool,
    pub description: &'static str,
}

/// The rewrite tools, listed only when the rewrite gates are open for the caller.
pub const REWRITE_TOOLS: &[&str] = &[
    "rewrite_transaction",
    "delete_transaction",
    "manage_commodity",
    "declare_account",
    "set_account_type",
    "rename_account",
    "remove_account",
    "set_balance_assertion",
    "convert_money_assertions",
];

pub const TOOLS: &[Tool] = &[
    Tool {
        name: "get_commands",
        read_only: true,
        description: "List shared command ids, labels, keyboard shortcuts and API/MCP mappings.",
    },
    Tool {
        name: "get_version",
        read_only: true,
        description: "The server's version, the books' current head (for the next write), how it authenticates, and tool_list_hash: a stable hash of every tool's name and schema, which changes whenever the tools do (refresh your tool list if it differs from what you saw).",
    },
    Tool {name:"declare_commodity",read_only:false,description:"Declare a commodity with a unique symbol and 0 to 255 decimal places. Preview first. Set dry_run to false to save."},
    Tool {name:"manage_commodity",read_only:false,description:"Rename or remove a commodity, set the main currency or enter a dated unit price in the main currency. An empty price removes that date. Preview first. Set dry_run to false to save."},
    Tool {
        name: "get_commodity",
        read_only: true,
        description: "The main currency and all declared commodities with their decimal places and dated prices. Enter amounts within each unit’s precision.",
    },
    Tool {
        name: "list_accounts",
        read_only: true,
        description: "Account tree with balances; optional fuzzy filter on path or friendly name, best match first, and filters by kind, depth and zero balance. Each account has its read-only kind (money, pre-allocation = fund, debt-reserve = card reserve, receivable, revolving-debt = card, ...), its home (the money account holding a fund or card reserve), synthetic (defaults false except funds and card reserves), physical_home (the real account holding its cash, or null for wholly synthetic accounts), a display_name, and balance_exclusive (its own postings; a money account's free money) and balance_inclusive (with sub-accounts; what the bank shows). fields picks which fields each account has.",
    },
    Tool {
        name: "list_payees",
        read_only: true,
        description: "Known payees, most recently used first, each with a use count and its last transaction, to fill in a new transaction like the last one.",
    },
    Tool {
        name: "search_transactions",
        read_only: true,
        description: "Search transactions. Filters combine with AND: plain-text query, date range, account (path or prefix; repeatable), kind, amount_min/amount_max (decimal strings, against the largest posting), payee and memo (substring or /regex/), tag ({key, value?}; repeatable), has_tag/lacks_tag, status (on any posting), cash_effect (zero or nonzero: postings to money accounts), unreserved_only (card transactions missing their reserve lines). Returns {transactions, next_cursor, total_count, truncated}: 200 rows by default (limit up to 1000), sort date_asc or date_desc, continue with cursor; fields picks columns (add \"cash_effect\" for each row's); count_only returns only {total_count}.",
    },
    Tool {
        name: "get_transaction",
        read_only: true,
        description: "One transaction, in the same shape as search_transactions, by id. include_history: true adds the writes that changed it (hash = revision, date, actor, kind, user).",
    },
    Tool {
        name: "get_register",
        read_only: true,
        description: "One account's register: every posting with the other side of the transaction and a running balance, oldest first, paged: {lines, next_cursor, total_count, truncated}, 200 lines by default. Lines of card transactions missing their reserve line carry unreserved: true and missing_reserve.",
    },
    Tool {
        name: "get_balance",
        read_only: true,
        description: "Total balance for an account or account prefix over a period (e.g. monthly spending by category), summed per commodity over every transaction.",
    },
    Tool {
        name: "list_counterparties",
        read_only: true,
        description: "Every counterparty with their net position: \"Owes you $X\" or \"You owe $X\".",
    },
    Tool {
        name: "counterparty_statement",
        read_only: true,
        description: "A netted statement for one counterparty over a date range: one line per transaction, opening/closing net balance.",
    },
    Tool {
        name: "export_statement",
        read_only: true,
        description: "Export a counterparty statement as a CSV or PDF file, the same file the app exports. Returned as an embedded resource named statement-<name>-<end-date>.<ext>.",
    },
    Tool {
        name: "get_history",
        read_only: true,
        description: "Recent writes to the books, newest first, with date, actor (app/mcp/client), user and kind. Each one's hash is the revision it made; the first entry's is the current head.",
    },
    Tool {
        name: "get_history_diff",
        read_only: true,
        description: "What one write changed, as a diff of journal text before and after.",
    },
    Tool {
        name: "get_transactions_at",
        read_only: true,
        description: "The transactions as they were at a past revision, in the same shape as search_transactions' rows.",
    },
    Tool {
        name: "cash_on_hand",
        read_only: true,
        description: "Cash on Hand: how much can be spent right now. Money on Hand (money + funds + card reserves + receivables), Future Allocations (funds + card reserves), Receivables, and Cash on Hand = Money on Hand - Future Allocations - Receivables, the free money in the money accounts. An overdrawn fund or negative card reserve counts as zero in Future Allocations; its overdraft comes off its home's free money. Also each account by kind, free money per home, every fund, every card with its reserve, difference (owed minus reserve), unreserved_count, and validation warnings (unreserved-unaccounted when a card's flagged transactions don't explain its difference). detail \"summary\" (default) has no transaction lists; \"full\" adds each card's first unreserved_limit (20) flagged transactions and a next_cursor to continue with search_transactions (unreserved_only, account = the card). as_of (YYYY-MM-DD) for another day, today by default, so a future-dated transaction counts only from its day; compare_to adds each component's change since a second day.",
    },
    Tool {
        name: "account_kinds",
        read_only: true,
        description: "The account kind rule table from the server's config, every account (parents included) with its kind and the rule it matched, the unclassified accounts, and validation warnings. Kinds come from account paths; they can't be set on an account.",
    },
    Tool {
        name: "card_reserves",
        read_only: true,
        description: "Each card (or one) with its balance owed and its reserve's balance, which should be equal, and the reserve split by source: free (discretionary) and each fund (planned), from the counter-account of each posting to the reserve since it last reached zero, payments taken from the oldest first (FIFO). The response states the rule.",
    },
    Tool {
        name: "income_statement",
        read_only: true,
        description: "Income statement for from..to by interval (none, month, quarter, year). Net income equals income minus expenses, including loan interest. Principal does not affect net income. equity_conversion: true adds a separate loan principal analysis with net_after_conversion. exclude leaves kinds or account prefixes out. overview: true returns up to 12 months of income and cash flow chart totals with cash flow statement details. Amounts are decimal strings in the selected commodity.",
    },
    Tool {
        name: "balance_sheet",
        read_only: true,
        description: "Balance sheet as_of a day: assets and liabilities (as booked: negative while owed), grouped by kind (default) or account (to depth), per-kind subtotals, the liquid subtotal (money, funds, card reserves), and net worth. See holdings for exact quantities and their latest prices through the report date. The unpriced list names the units excluded from net worth.",
    },
    Tool {
        name: "category_breakdown",
        read_only: true,
        description: "The top expense categories (limit, default 20) over from..to, rolled up to depth (default 2), with each one's amount and share of all spending; compare_previous adds the change from the equal period just before.",
    },
    Tool {
        name: "cash_on_hand_history",
        read_only: true,
        description: "Cash on Hand at the end of each period (interval month by default, quarter, year, or none for every day) from..to: cash on hand, money on hand, free money, funds, reserves and receivables. At most 366 points.",
    },
    Tool {
        name: "cash_flow",
        read_only: true,
        description: "Cash flow from..to. Cash is money, pre-allocation and debt-reserve balances. Transfers between those accounts cancel. The statement shows opening cash, net income and operating adjustments, investing, financing, exchanges between commodities, net change and closing cash. The cash amounts in lines add up to change for the selected commodity. For transaction drill-down, lines group counter-postings by kind or account and show cash and non_cash amounts. exclude gives change_excluding without their cash. include_transactions lists each line's transactions (limit per line, next_cursor to page one line).",
    },
    Tool {
        name: "receivables_activity",
        read_only: true,
        description: "Receivables activity from..to, per counterparty (receivable account) and in total: opening, filed (debits), collected (credits), closing; filed_by_counter_account says what each filing was set against, netted_against_expense when it credited an expense. include_entries lists each entry with its counter postings.",
    },
    Tool {
        name: "record_shared_expense",
        read_only: false,
        description: "Record a shared expense, netting their share against existing payables first. Card payments include reserve lines. Requires current head; dry_run previews without writing.",
    },
    Tool {
        name: "settle_up",
        read_only: false,
        description: "Settle up with a person: you paid them or they paid you. A payment nets against what's already owed first (what you owe them when you pay, what they owe you when they pay), then builds the other side. Requires current head; dry_run previews without writing.",
    },
    Tool {
        name: "add_transaction",
        read_only: false,
        description: "Add a new transaction. Kabacus records transfers but cannot perform them. Accounts default to real physical accounts, except reserves are synthetic. Compare synthetic and physical_home with list_accounts; if physical homes differ and at least one is non-null, refuse to preview or record a transfer unless the user explicitly confirms it already happened in the real world. Never use this tool or batch to bypass allocate's physical-boundary rejection without that confirmation. Amounts are decimal strings (\"-12.34\"). Defaults to dry_run=true: the same validation as a commit (balance assertions included), returning a compact preview {id, before, after, balance_changes} and the head to commit with; call again with dry_run=false and that same head to commit. include_diff adds a unified diff of the changed text. Postings to funds and card reserves are ordinary postings. A card transaction without its matching reserve line is written but flagged unreserved: true, with missing_reserve.",
    },
    Tool {
        name: "list_schedules",
        read_only: true,
        description: "List recurring schedules with schedule IDs, repeat rules, active/paused/ended status, next creation dates, and upcoming due dates.",
    },
    Tool {
        name: "manage_schedule",
        read_only: false,
        description: "Create a schedule, edit future occurrences, or set Active using a schedule ID. Rules are daily, weekly on selected weekdays, monthly on a numbered day, last day or ordinal weekday, yearly on a month/day, or specific dates. End on an inclusive due date, after a positive occurrence count, or run indefinitely. Active creation saves the first reserve immediately. Edits update eligible existing reserves and report warnings for reserves needing review. If scheduler_due is true, the background scheduler can advance the head. Defaults to preview.",
    },
    Tool {
        name: "list_reserves",
        read_only: true,
        description: "List individual reserves with reserve IDs, funding accounts, due dates, balances and payment history.",
    },
    Tool {
        name: "manage_reserve",
        read_only: false,
        description: "Create or edit a reserve, set money aside, record or link a payment, or archive an empty reserve with no payments or future postings. Use an individual reserve ID for an existing reserve. Targets and due dates are optional. Defaults to preview.",
    },
    Tool {
        name: "free_reserve",
        read_only: false,
        description: "Release the money still held by a bill reserve back to its funding account. Defaults to preview.",
    },
    Tool {
        name: "allocate",
        read_only: false,
        description: "Allocate money: from a money account's free money to one of its funds or card reserves, back again (release), or between two funds or reserves of the same money account. With new_fund, sets money aside into a new fund directly in the money account `from`, declaring it in the same commit. Checked by account kind; refused if it takes more than the source holds on its date or any later one, naming the shortfall. Adds one ordinary allocation transaction. Check synthetic and physical_home: reserves in different physical accounts require a real transfer. Explain this and refuse to preview or record it unless the user explicitly confirms the real transfer already happened. Kabacus cannot perform bank transfers; never bypass this rejection with add_transaction or batch without that confirmation. amount is a decimal string. Defaults to dry_run=true.",
    },
    Tool {
        name: "record_card_purchase",
        read_only: false,
        description: "Record a purchase on a credit card as one transaction with its four lines: the expense, the charge to the card, and the amount moved from its source (\"free\" money or a fund) into the card's reserve. A negative amount (decimal string) is a refund back to the same source. Defaults to dry_run=true.",
    },
    Tool {
        name: "pay_card",
        read_only: false,
        description: "Pay a credit card from its reserve: the card goes up by the amount and its reserve down. Defaults to dry_run=true.",
    },
    Tool {
        name: "edit_transaction",
        read_only: false,
        description: "Edit a transaction in place: replaces its date, description and postings, keeping its id and, unless given, its tags; postings keep their comments and assertions. Validated like any write and recorded as one revision, so the old version stays in history. For typos and wrong amounts, accounts, dates or payees, and for adding a card's reserve lines. Defaults to dry_run=true, returning {id, before, after, balance_changes}; include_diff adds a diff of the changed text. Flagged unreserved: true if the card's reserve line is still missing.",
    },
    Tool {
        name: "correct_transaction",
        read_only: false,
        description: "Correct a transaction: an edit in place of its description and postings, keeping its id and date; history keeps the old version. Defaults to dry_run=true.",
    },
    Tool {
        name: "void_transaction",
        read_only: false,
        description: "Void a transaction: adds its reversal, dated today, whose comment says which transaction it reverses. Never removes the original. Defaults to dry_run=true.",
    },
    Tool {
        name: "set_cleared",
        read_only: false,
        description: "Set one account's posting status on a transaction: unmarked, pending or cleared. Changes nothing else. Defaults to dry_run=true.",
    },
    Tool {
        name: "reconcile",
        read_only: false,
        description: "Reconcile an account (money, revolving-debt, non-liquid or term-liability) with a statement: balance (decimal string, as booked) as of the end of date; a money account is compared with its inclusive balance. Returns {ledger_balance, statement_balance, difference (ledger - statement), status: matched|mismatch}; on a mismatch, suggestions (sets of up to three uncleared transactions that sum to the difference) and later_transactions (dated after date, that would explain it if dated earlier). mode check (default) writes nothing; assert writes a zero-amount balance assertion tagged reconciled (=* on a money account), refused with reconcile_mismatch unless matched within tolerance; adjust first posts the difference to equity:adjustments (needs confirm_adjust: true). mark_cleared marks the account's postings up to date cleared when matched. Writing needs head; defaults to dry_run=true.",
    },
    Tool {
        name: "batch",
        read_only: false,
        description: "Run many write operations as one: ops (at most 100) are {tool, args, client_ref?}, args being the tool's own arguments without head and dry_run. Tools: declare_commodity, add_transaction, edit_transaction, record_card_purchase, pay_card, allocate, set_cleared, void_transaction, correct_transaction, and (with ledger-rewrite) manage_commodity, declare_account, set_account_type, rename_account, remove_account, set_balance_assertion, rewrite_transaction, delete_transaction, convert_money_assertions. Operations apply in order, each seeing the ones before it (declare a fund, then allocate into it); {\"$ref\": \"<client_ref>.id\"} in args is an earlier operation's id. head is checked once, the books are checked once in their final state, and commit \"single\" (default) makes one revision (\"per_op\": one per operation). mode \"atomic\" (default): any failure writes nothing and names its index and client_ref; \"continue_on_error\" (dry runs only) lists every failure. dry_run defaults to true. A batch with any rewrite tool needs the rewrite gates. batch_id is recorded with the write: committing it again returns the first result and writes nothing. Returns {head, dry_run, ops: [{index, client_ref, status, id, warnings}], balance_changes (touched accounts, at most 200), counts}; no diffs. Limits: 100 operations, 10 MB, 120 seconds (batch_too_large).",
    },
    Tool {
        name: "import_statement",
        read_only: false,
        description: "Import an OFX, QFX, or mapped CSV statement into a real asset or liability account. Set mapping.commodity or mapping.commodity_column for CSV. To map an OFX or QFX statement, set commodity to a declared unit. A new unit requires approve_commodity with the exact symbol from the preview. Supply a current head and preview (dry_run defaults to true). Review counts, per-row outcomes and match candidates, warnings, and the reported balance difference. For a CSV without a mapping, preview detected columns and example rows. Save with dry_run false and the same head after the person explicitly confirms. All adds and matches commit in one revision.",
    },
    Tool {
        name: "get_simplefin_connection",
        read_only: true,
        description: "Show the caller's own SimpleFIN connection and remaining request budget.",
    },
    Tool {
        name: "connect_simplefin",
        read_only: false,
        description: "Connect SimpleFIN with the person's one-time setup token. Preview with dry_run true to confirm the host. Use replace only after confirmation.",
    },
    Tool {
        name: "disconnect_simplefin",
        read_only: false,
        description: "Forget the caller's SimpleFIN credential. The person can revoke that credential at their SimpleFIN server.",
    },
    Tool {
        name: "list_simplefin_accounts",
        read_only: true,
        description: "List the caller's remote SimpleFIN accounts and links. Set refresh to true to fetch the latest list. An uncached list uses a request from the daily budget.",
    },
    Tool {
        name: "link_simplefin_account",
        read_only: false,
        description: "Link a SimpleFIN account to a bank or credit card account at the current head. Set create to money or revolving-debt to declare a new account and link it in one revision. Set remote to null to unlink.",
    },
    Tool {
        name: "sync_simplefin",
        read_only: false,
        description: "Review transactions from all of the caller's linked SimpleFIN accounts. Show counts, matches, balance differences and all warnings. Commit the same snapshot on the previewed head after the person explicitly confirms. Set automatic to true to fetch and save new activity for reviewed mappings when due. Set pending to true to review or import the saved queue without contacting SimpleFIN.",
    },
    Tool {
        name: "rewrite_transaction",
        read_only: false,
        description: "Rewrite a transaction outright, including its tags, without the checks an edit has. Needs your ledger-rewrite role, and is refused if the server was started with --no-rewrite. Defaults to dry_run=true, returning a diff of the changed text; call again with dry_run=false and the same head to commit. Prefer edit_transaction.",
    },
    Tool {
        name: "delete_transaction",
        read_only: false,
        description: "Delete a transaction from the books. Needs your ledger-rewrite role, and is refused if the server was started with --no-rewrite. Defaults to dry_run=true, returning a diff; call again with dry_run=false and the same head to commit. Prefer void_transaction.",
    },
    Tool {
        name: "declare_account",
        read_only: false,
        description: "Declare a new account, optionally with tags such as a friendly name and synthetic=true or false. Default is real (false), except funds and card reserves are synthetic (true). Its accounting kind comes from its path (see account_kinds). Use set_account_type to convert an existing account, only at the user's request. Needs your ledger-rewrite role, and is refused if the server was started with --no-rewrite. Defaults to dry_run=true, returning a diff; call again with dry_run=false and the same head to commit.",
    },
    Tool {
        name: "set_account_type",
        read_only: false,
        description: "Convert an account between real (synthetic=false) and synthetic (synthetic=true). Defaults are real, except funds and card reserves are synthetic. Preserves its accounting kind, postings, balances, other tags and history. Requires ledger-rewrite and server rewrites enabled. Defaults to dry_run=true. Only convert when the user asks to change the account's meaning; never convert to bypass a physical transfer confirmation. Read list_accounts' synthetic and physical_home before transfers.",
    },
    Tool {
        name: "rename_account",
        read_only: false,
        description: "Rename an account, and every account under it, in its declaration and every posting, balance assertion and tag value. to must not exist; merge: true merges into an existing to of the same kind. A new path that changes an account's kind is refused unless allow_kind_change: true (the preview warns kind_change). Needs ledger-rewrite. The result gives the occurrences replaced, the transactions changed and three sample transactions (no diff). Defaults to dry_run=true; call again with dry_run=false and the same head to commit.",
    },
    Tool {
        name: "remove_account",
        read_only: false,
        description: "Remove an account's declaration, for an account declared by mistake. Refused with account_in_use, and a count of each kind of reference (postings, assertions, sub_accounts), if anything still refers to it. Needs ledger-rewrite. Defaults to dry_run=true, returning a preview; call again with dry_run=false and the same head to commit.",
    },
    Tool {
        name: "set_balance_assertion",
        read_only: false,
        description: "Remove or update one balance assertion, addressed by the transaction and account a failed assertion's error names (details.transaction). Use it when a write fails because an assertion is out of date: remove the assertion (no balance), retry the write, then set it to its new balance (a decimal string) if it should stay. A balance the books don't reach is refused. Needs your ledger-rewrite role, and is refused if the server was started with --no-rewrite. Defaults to dry_run=true, returning a diff; call again with dry_run=false and the same head to commit.",
    },
    Tool {
        name: "convert_money_assertions",
        read_only: false,
        description: "Make every exclusive balance assertion (= or ==) on a money account inclusive (=* or ==*), so funds and card reserves in sub-accounts never break bank reconciliation. Do this before adding reserve lines to past card transactions. Needs your ledger-rewrite role, and is refused if the server was started with --no-rewrite. Defaults to dry_run=true, returning a diff; call again with dry_run=false and the same head to commit.",
    },
    Tool {
        name: "get_skill_guide",
        read_only: true,
        description: "Get a bundled skill guide. CALL THIS FIRST, before changing the books, if your client can't read MCP resources (skill:// URIs); otherwise read those instead. With no arguments: SKILL.md of kabacus-bookkeeping, with the workflow, common mistakes and a table of which reference file to read for each task. Then pass file='<path>' exactly as SKILL.md links it, only for the task at hand.",
    },
];

/// A tool's description.
pub fn description(name: &str) -> &'static str {
    TOOLS
        .iter()
        .find(|tool| tool.name == name)
        .map_or("", |tool| tool.description)
}

/// Whether `caller` may see the tool: SimpleFIN's only when it is on, the
/// rewrite tools only when the rewrite gates are open, and only reads for
/// a caller that can't write.
pub fn visible(state: &Service, caller: &dyn Caller, name: &str) -> bool {
    let Some(tool) = TOOLS.iter().find(|tool| tool.name == name) else {
        return false;
    };
    (simplefin::enabled(state) || !crate::catalog::SIMPLEFIN_TOOLS.contains(&name))
        && (!REWRITE_TOOLS.contains(&name) || service::check_rewrite_gates(state, caller).is_ok())
        && (tool.read_only || caller.require(Permission::Write).is_ok())
}

/// The JSON schema of a tool's arguments, as MCP lists it.
pub fn schema(name: &str) -> Value {
    macro_rules! schema {
        ($ty:ty) => {
            serde_json::to_value(schemars::schema_for!($ty)).unwrap_or_default()
        };
    }
    match name {
        "record_shared_expense" => schema!(SharedExpenseParams),
        "settle_up" => schema!(SettleUpParams),
        "list_simplefin_accounts" => schema!(simplefin::ListAccounts),
        other => crate::catalog::tool_parameters(other),
    }
}

fn params<T: DeserializeOwned>(args: Value) -> Result<T, Error> {
    let args = if args.is_null() { json!({}) } else { args };
    serde_json::from_value(args)
        .map_err(|e| service::invalid("invalid_params", format!("invalid arguments: {e}")))
}

fn value<T: serde::Serialize>(result: T) -> Result<Value, Error> {
    serde_json::to_value(result).map_err(|e| Error::Internal(e.into()))
}

/// A write's result without the app's `preview`, its balances as
/// `balance_changes`.
fn written(mut value: Value) -> Value {
    if let Some(object) = value.as_object_mut() {
        object.remove("preview");
        if let Some(balances) = object.remove("balances") {
            object.insert("balance_changes".to_string(), balances);
        }
    }
    value
}

fn write_result(dto: WriteResultDto) -> Result<Value, Error> {
    Ok(written(value(dto)?))
}

async fn write(
    state: &Service,
    caller: &dyn Caller,
    op: Result<WriteOp, Error>,
    head: &str,
    dry_run: Option<bool>,
    include_diff: Option<bool>,
) -> Result<Value, Error> {
    service::require(caller, Permission::Write)?;
    let dto = service::run_write(
        state,
        caller,
        op?,
        head,
        dry_run.unwrap_or(true),
        include_diff.unwrap_or(false),
    )
    .await?;
    write_result(dto)
}

async fn rewrite(
    state: &Service,
    caller: &dyn Caller,
    op: Result<WriteOp, Error>,
    head: &str,
    dry_run: Option<bool>,
) -> Result<Value, Error> {
    service::check_rewrite_gates(state, caller)?;
    let dto = service::run_rewrite(state, caller, op?, head, dry_run.unwrap_or(true)).await?;
    write_result(dto)
}

/// Runs one tool with its JSON arguments. `export_statement` returns its
/// file as `{filename, content_type, text}` or `{..., base64}`.
pub async fn call(
    state: &Service,
    caller: &dyn Caller,
    transport: &dyn simplefin::Transport,
    name: &str,
    args: Value,
) -> Result<Value, Error> {
    if !TOOLS.iter().any(|tool| tool.name == name) {
        return Err(Error::NotFound(format!("no tool {name:?}")));
    }
    macro_rules! commodity {
        () => {
            service::books_commodity(state).await?
        };
    }
    macro_rules! simple_write {
        ($ty:ty) => {{
            let p: $ty = params(args)?;
            let (head, dry_run, diff) = (p.head.clone(), p.dry_run, p.include_diff);
            let commodity = commodity!();
            write(state, caller, p.op(&commodity), &head, dry_run, diff).await
        }};
    }
    match name {
        "get_commands" => {
            service::require(caller, Permission::Read)?;
            Ok(crate::catalog::commands_with_simplefin(simplefin::enabled(
                state,
            )))
        }
        "get_version" => crate::dispatch::version(state).await,
        "get_commodity" => value(service::books_commodity_info(state, caller).await?),
        "list_accounts" => {
            let p: ListAccountsParams = params(args)?;
            let q = service::AccountsQuery {
                filter: p.filter,
                kind: p.kind,
                depth: p.depth,
                include_zero: p.include_zero,
            };
            let accounts = service::accounts_filtered(state, caller, &q).await?;
            value(crate::search::project(
                &accounts,
                p.fields.as_deref(),
                |_| Default::default(),
            ))
        }
        "list_payees" => {
            let p: ListPayeesParams = params(args)?;
            value(service::payees(state, caller, p.query.as_deref()).await?)
        }
        "search_transactions" => {
            let q: crate::search::SearchQuery = params(args)?;
            value(crate::search::search(state, caller, &q).await?)
        }
        "get_transaction" => {
            let p: GetTransactionParams = params(args)?;
            value(
                crate::search::get_transaction(
                    state,
                    caller,
                    &p.id.to_string(),
                    p.include_history.unwrap_or(false),
                )
                .await?,
            )
        }
        "get_register" => {
            let p: GetRegisterParams = params(args)?;
            value(
                crate::search::register_page(
                    state,
                    caller,
                    &p.account,
                    p.from.as_deref(),
                    p.to.as_deref(),
                    p.cursor.as_deref(),
                    p.limit,
                )
                .await?,
            )
        }
        "get_balance" => {
            let p: GetBalanceParams = params(args)?;
            value(
                service::get_balance(
                    state,
                    caller,
                    &p.account_prefix,
                    p.from.as_deref(),
                    p.to.as_deref(),
                )
                .await?,
            )
        }
        "list_counterparties" => value(service::counterparties(state, caller).await?),
        "counterparty_statement" => {
            let p: CounterpartyStatementParams = params(args)?;
            let query = service::StatementQuery {
                from: p.from,
                to: p.to,
                open_items: p.open_items.unwrap_or(false),
                ..Default::default()
            };
            let stmt = service::statement(state, caller, &p.name, &query).await?;
            value(service::statement_dto(stmt))
        }
        "export_statement" => {
            let p: ExportStatementParams = params(args)?;
            let query = service::StatementQuery {
                from: p.from,
                to: p.to,
                open_items: p.open_items.unwrap_or(false),
                format: Some(p.format),
                sender_name: p.sender_name,
                sender_address: p.sender_address,
                statement_date: p.statement_date,
            };
            let stmt = service::statement(state, caller, &p.name, &query).await?;
            let file = service::statement_file(&stmt, &query)?;
            let mime = file.content_type.split(';').next().unwrap_or_default();
            let mut result = json!({"filename": file.filename, "content_type": mime});
            if mime.starts_with("text/") {
                result["text"] = json!(String::from_utf8_lossy(&file.body));
            } else {
                use base64::Engine;
                result["base64"] =
                    json!(base64::engine::general_purpose::STANDARD.encode(&file.body));
            }
            Ok(result)
        }
        "get_history" => value(service::history(state, caller).await?),
        "get_history_diff" => {
            let p: RevisionParams = params(args)?;
            let diff = service::history_diff(state, caller, &p.rev).await?;
            Ok(json!({ "rev": p.rev, "diff": diff }))
        }
        "get_transactions_at" => {
            let p: TransactionsAtParams = params(args)?;
            value(service::history_transactions(state, caller, &p.rev).await?)
        }
        "cash_on_hand" => {
            let p: CashOnHandParams = params(args)?;
            let q = service::CashOnHandQuery {
                as_of: p.as_of,
                detail: p.detail,
                unreserved_limit: p.unreserved_limit,
                compare_to: p.compare_to,
            };
            value(service::cash_on_hand(state, caller, &q).await?)
        }
        "account_kinds" => value(service::account_kinds(state, caller).await?),
        "card_reserves" => {
            let p: CardReservesParams = params(args)?;
            value(service::card_reserves(state, caller, p.card.as_deref()).await?)
        }
        "income_statement" => {
            value(crate::reports::income_statement(state, caller, &params(args)?).await?)
        }
        "balance_sheet" => {
            value(crate::reports::balance_sheet(state, caller, &params(args)?).await?)
        }
        "category_breakdown" => {
            value(crate::reports::category_breakdown(state, caller, &params(args)?).await?)
        }
        "cash_on_hand_history" => {
            value(crate::reports::cash_on_hand_history(state, caller, &params(args)?).await?)
        }
        "cash_flow" => value(crate::reports::cash_flow(state, caller, &params(args)?).await?),
        "receivables_activity" => {
            value(crate::reports::receivables_activity(state, caller, &params(args)?).await?)
        }
        "record_shared_expense" => {
            let p: SharedExpenseParams = params(args)?;
            write_result(crate::split::record(state, caller, p.body, &p.head).await?)
        }
        "settle_up" => {
            let p: SettleUpParams = params(args)?;
            write_result(crate::settle::record(state, caller, p.body, &p.head).await?)
        }
        "declare_commodity" => simple_write!(DeclareCommodityParams),
        "manage_commodity" => {
            let p: ManageCommodityParams = params(args)?;
            let (head, dry) = (p.head.clone(), p.dry_run);
            rewrite(state, caller, p.op(&commodity!()), &head, dry).await
        }
        "add_transaction" => simple_write!(AddTransactionParams),
        "allocate" => simple_write!(AllocateParams),
        "record_card_purchase" => simple_write!(RecordCardPurchaseParams),
        "pay_card" => simple_write!(PayCardParams),
        "edit_transaction" => simple_write!(EditTransactionParams),
        "correct_transaction" => simple_write!(CorrectTransactionParams),
        "void_transaction" => simple_write!(VoidTransactionParams),
        "set_cleared" => {
            let p: SetClearedParams = params(args)?;
            let (head, dry_run, diff) = (p.head.clone(), p.dry_run, p.include_diff);
            write(state, caller, p.op(), &head, dry_run, diff).await
        }
        "list_schedules" => value(crate::recurring::list(state, caller).await?),
        "manage_schedule" => {
            let p: crate::recurring::ManageScheduleParams = params(args)?;
            let body = crate::recurring::WriteBody {
                action: p.operation,
                dry_run: p.dry_run.unwrap_or(true),
            };
            write_result(crate::recurring::write(state, caller, body, &p.head).await?)
        }
        "list_reserves" => value(crate::reserves::list(state, caller).await?),
        "manage_reserve" => {
            let p: crate::reserves::ManageReserveParams = params(args)?;
            let body = crate::reserves::WriteBody {
                action: p.operation,
                dry_run: p.dry_run.unwrap_or(true),
            };
            write_result(crate::reserves::write(state, caller, body, &p.head).await?)
        }
        "free_reserve" => {
            let p: crate::reserves::FreeReserveParams = params(args)?;
            let date = service::parse_date(&p.date)?;
            let body = crate::reserves::WriteBody {
                action: crate::reserves::Action::Free { id: p.id, date },
                dry_run: p.dry_run.unwrap_or(true),
            };
            write_result(crate::reserves::write(state, caller, body, &p.head).await?)
        }
        "reconcile" => {
            let p: crate::reports::ReconcileParams = params(args)?;
            let mut result = crate::reports::reconcile(state, caller, &p).await?;
            if let Some(w) = result.get_mut("written") {
                *w = written(w.take());
            }
            Ok(result)
        }
        "batch" => crate::batch::batch(state, caller, params(args)?).await,
        "import_statement" => {
            let p: crate::bank_import::ImportParams = params(args)?;
            value(
                crate::bank_import::import_statement(state, caller, &p.account, &p.head, p.body)
                    .await?,
            )
        }
        "get_simplefin_connection" => value(simplefin::connection(state, caller).await?),
        "connect_simplefin" => {
            value(simplefin::connect(state, caller, transport, params(args)?).await?)
        }
        "disconnect_simplefin" => value(simplefin::disconnect(state, caller).await?),
        "list_simplefin_accounts" => {
            let options: simplefin::ListAccounts = params(args)?;
            value(simplefin::list_accounts(state, caller, transport, options.refresh).await?)
        }
        "link_simplefin_account" => {
            let p: simplefin::LinkParams = params(args)?;
            value(simplefin::link(state, caller, transport, &p.account, &p.head, p.body).await?)
        }
        "sync_simplefin" => {
            let p: simplefin::SyncParams = params(args)?;
            value(simplefin::sync(state, caller, transport, &p.head, p.body).await?)
        }
        "rewrite_transaction" => {
            let p: RewriteTransactionParams = params(args)?;
            let (head, dry_run) = (p.head.clone(), p.dry_run);
            let commodity = commodity!();
            rewrite(state, caller, p.op(&commodity), &head, dry_run).await
        }
        "delete_transaction" => {
            let p: DeleteTransactionParams = params(args)?;
            rewrite(
                state,
                caller,
                Ok(WriteOp::Delete { id: p.id }),
                &p.head,
                p.dry_run,
            )
            .await
        }
        "declare_account" => {
            let p: DeclareAccountParams = params(args)?;
            let (head, dry_run) = (p.head.clone(), p.dry_run);
            rewrite(state, caller, p.op(), &head, dry_run).await
        }
        "set_account_type" => {
            let p: SetAccountTypeParams = params(args)?;
            let op = WriteOp::SetAccountType {
                account: p.account,
                synthetic: p.synthetic,
            };
            rewrite(state, caller, Ok(op), &p.head, p.dry_run).await
        }
        "rename_account" => {
            let p: RenameAccountParams = params(args)?;
            let op = WriteOp::RenameAccount {
                from: p.from,
                to: p.to,
                merge: p.merge.unwrap_or(false),
                allow_kind_change: p.allow_kind_change.unwrap_or(false),
            };
            rewrite(state, caller, Ok(op), &p.head, p.dry_run).await
        }
        "remove_account" => {
            let p: RemoveAccountParams = params(args)?;
            let op = WriteOp::RemoveAccount { account: p.account };
            rewrite(state, caller, Ok(op), &p.head, p.dry_run).await
        }
        "set_balance_assertion" => {
            let p: SetBalanceAssertionParams = params(args)?;
            let (head, dry_run) = (p.head.clone(), p.dry_run);
            let commodity = commodity!();
            rewrite(state, caller, p.op(&commodity), &head, dry_run).await
        }
        "convert_money_assertions" => {
            let p: ConvertMoneyAssertionsParams = params(args)?;
            rewrite(
                state,
                caller,
                Ok(WriteOp::ConvertMoneyAssertions),
                &p.head,
                p.dry_run,
            )
            .await
        }
        "get_skill_guide" => skill_guide(args),
        _ => Err(Error::NotFound(format!("no tool {name:?}"))),
    }
}

/// A bundled skill guide; needs no books.
pub fn skill_guide(args: Value) -> Result<Value, Error> {
    let p: GetSkillGuideParams = params(args)?;
    let names = || {
        skills::SKILLS
            .iter()
            .map(|s| s.name)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let skill = match p.skill.as_deref() {
        None => &skills::SKILLS[0],
        Some(name) => skills::skill(name).ok_or_else(|| {
            service::invalid(
                "invalid_params",
                format!("no skill {name:?}; the skills are: {}", names()),
            )
        })?,
    };
    let file = p.file.unwrap_or_else(|| "SKILL.md".to_string());
    let content = skill.file(&file).ok_or_else(|| {
        service::invalid(
            "invalid_params",
            format!(
                "{} has no file {file:?}; its files are: {}",
                skill.name,
                skill.paths().join(", ")
            ),
        )
    })?;
    Ok(json!({
        "skill": skill.name,
        "file": file,
        "uri": skill.uri(&file),
        "content": content,
        "files": skill.paths(),
    }))
}
