// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::books::{with_tags, WorkingCopy};
use crate::caller::{Caller, Permission};
use crate::ops::{self, Applied, OpError, WriteOp};
use crate::service::{self, WriteResultDto};
use crate::{error::Error, Service};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::NaiveDate;
use kabacus_core::{AccountName, Amount, Money, Transaction};
use kabacus_ledger::Book;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

const LEGACY_PLAN: &str = "kabacus-reserve";
const BILL: &str = "kabacus-reserve-occurrence";
const PAYMENT: &str = "kabacus-reserve-payment";

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct Plan {
    pub name: String,
    pub category: Option<String>,
    pub target: Option<String>,
    pub due: Option<NaiveDate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct PlanUpdate {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    #[schemars(with = "String")]
    pub name: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub category: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub target: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub due: Option<Option<NaiveDate>>,
}

// Preserve the distinction between omitted fields and explicit nulls.
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    Create {
        home: String,
        plan: Plan,
        adopt: Option<String>,
        /// Confirm a possible duplicate in the reviewed draft.
        #[serde(default)]
        keep: bool,
    },
    Update {
        /// Individual reserve ID from list_reserves.
        id: String,
        /// Omit plan fields to keep their current values. Send null to clear category, target or due.
        plan: PlanUpdate,
    },
    /// Acknowledge one group from duplicate_satchels without moving money.
    KeepSatchels { ids: Vec<String> },
    /// Archive an empty reserve with no payment history.
    Archive { id: String },
    Fund {
        /// Individual reserve ID from list_reserves.
        id: String,
        amount: String,
        date: NaiveDate,
    },
    Free {
        /// Individual reserve ID from list_reserves.
        id: String,
        date: NaiveDate,
    },
    Pay {
        /// Individual reserve ID from list_reserves.
        id: String,
        date: NaiveDate,
        amount: String,
        category: Option<String>,
        card: Option<String>,
        transaction: Option<u64>,
    },
}

#[derive(Deserialize, JsonSchema)]
pub struct ManageReserveParams {
    pub operation: Action,
    pub head: String,
    pub dry_run: Option<bool>,
}

#[derive(Deserialize, JsonSchema)]
pub struct FreeReserveParams {
    /// The individual reserve ID.
    pub id: String,
    pub date: String,
    pub head: String,
    pub dry_run: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct WriteBody {
    #[serde(flatten)]
    pub action: Action,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Reserve {
    pub id: String,
    pub plan: Plan,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Occurrence>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived: Option<NaiveDate>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    kept_with: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Occurrence {
    pub schedule: String,
    pub due: NaiveDate,
}

#[derive(Deserialize)]
struct LegacyPlan {
    id: String,
    plan: Plan,
    deleted: bool,
}

#[derive(Debug, Serialize)]
struct BillView {
    #[serde(flatten)]
    bill: Reserve,
    home: String,
    account: String,
    funded: String,
    payment: Option<u64>,
    payments: Vec<u64>,
}

pub(crate) fn read_tags<T: serde::de::DeserializeOwned>(comment: &str, key: &str) -> Vec<T> {
    kabacus_core::declared_tags(comment)
        .into_iter()
        .filter(|(tag, _)| tag == key)
        .filter_map(|(_, value)| decode(&value))
        .collect()
}

pub(crate) fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Option<T> {
    serde_json::from_slice(&URL_SAFE_NO_PAD.decode(value).ok()?).ok()
}

pub(crate) fn encode<T: Serialize>(data: &T) -> Result<String, OpError> {
    serde_json::to_vec(data)
        .map(|bytes| URL_SAFE_NO_PAD.encode(bytes))
        .map_err(|error| OpError::Other(error.into()))
}

pub(crate) fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

pub(crate) fn reserves(book: &Book) -> impl Iterator<Item = (&str, Reserve)> {
    book.accounts.values().flat_map(|account| {
        let mut entries = read_tags::<Reserve>(&account.tags, BILL);
        for (key, value) in kabacus_core::declared_tags(&account.tags) {
            if key != LEGACY_PLAN {
                continue;
            }
            let Some(raw) = decode::<serde_json::Value>(&value) else {
                continue;
            };
            if raw["plan"]["monthly"].as_bool() != Some(false) {
                continue;
            }
            if let Ok(entry) = serde_json::from_value::<LegacyPlan>(raw) {
                if !entry.deleted
                    && !book.accounts.values().any(|other| {
                        read_tags::<Reserve>(&other.tags, BILL)
                            .iter()
                            .any(|bill| bill.id == entry.id)
                    })
                {
                    entries.push(Reserve {
                        id: entry.id,
                        plan: entry.plan,
                        source: None,
                        archived: None,
                        kept_with: Vec::new(),
                    });
                }
            }
        }
        entries
            .into_iter()
            .map(|entry| (account.name.as_str(), entry))
    })
}

fn fund_path(home: &str, id: &str) -> String {
    format!("{home}:reserve-{id}")
}

fn parent(account: &str) -> &str {
    account.rsplit_once(':').map_or(account, |(home, _)| home)
}

fn payments<'a>(book: &'a Book, id: &'a str) -> impl Iterator<Item = u64> + 'a {
    book.transactions.iter().rev().filter_map(move |tx| {
        let linked = tx
            .tags
            .iter()
            .any(|(key, value)| key == PAYMENT && value == id);
        (linked
            && !book.transactions.iter().any(|other| {
                other.comment.lines().next() == Some(&kabacus_core::reversal_note(tx))
            }))
        .then_some(tx.id)
    })
}

fn balance(book: &Book, account: &str, commodity: &str, date: NaiveDate) -> Money {
    book.transactions
        .iter()
        .filter(|tx| tx.date <= date)
        .flat_map(|tx| &tx.postings)
        .filter(|posting| {
            posting.account.as_str() == account && posting.amount.commodity == commodity
        })
        .map(|posting| posting.amount.money.clone())
        .sum()
}

fn reserve_account(book: &Book, location: &str, id: &str) -> String {
    if read_tags::<Reserve>(&book.accounts[location].tags, BILL)
        .iter()
        .any(|entry| entry.id == id)
    {
        location.to_string()
    } else {
        fund_path(location, id)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Shortfall {
    pub name: String,
    pub due: NaiveDate,
    pub amount: service::AmountDto,
}

pub(crate) fn next_shortfall(
    book: &Book,
    day: NaiveDate,
    commodity: &str,
    funds: &[kabacus_core::funds::FundLine],
) -> Option<Shortfall> {
    let mut upcoming: Vec<_> = reserves(book)
        .filter(|(_, bill)| {
            bill.archived.is_none()
                && bill.plan.target.is_some()
                && bill.plan.due.is_some_and(|due| due >= day)
        })
        .collect();
    upcoming.sort_by_key(|(_, bill)| bill.plan.due);
    upcoming.into_iter().find_map(|(location, bill)| {
        let target = amount(bill.plan.target.as_deref()?).ok()?;
        let account = reserve_account(book, location, &bill.id);
        let held = funds
            .iter()
            .find(|f| f.account.as_str() == account)
            .map_or_else(Money::zero, |f| f.balance.money.clone().max(Money::zero()));
        let missing = target - held;
        if !missing.is_positive() || payments(book, &bill.id).next().is_some() {
            return None;
        }
        Some(Shortfall {
            name: bill.plan.name,
            due: bill.plan.due?,
            amount: service::AmountDto::from(&Amount::new(commodity, missing)),
        })
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct Duplicate {
    pub name: String,
    pub home: String,
    pub due: NaiveDate,
    pub ids: Vec<String>,
    pub items: Vec<DuplicateItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DuplicateItem {
    pub recurring: bool,
    pub amount: String,
}

pub(crate) fn duplicates(
    book: &Book,
    chart: &kabacus_core::Chart,
    day: NaiveDate,
    commodity: &str,
) -> Vec<Duplicate> {
    let mut groups = std::collections::BTreeMap::new();
    for (location, bill) in reserves(book) {
        let Some(due) = bill.plan.due else { continue };
        if bill.archived.is_some() {
            continue;
        }
        let account = reserve_account(book, location, &bill.id);
        let key = (
            due,
            parent(&account).to_owned(),
            bill.plan.name.trim().to_lowercase(),
        );
        groups
            .entry(key)
            .or_insert_with(Vec::new)
            .push((account, bill));
    }
    let mut matches = Vec::new();
    for ((due, home, _), mut group) in groups {
        if group.len() < 2 {
            continue;
        }
        group.sort_by(|a, b| a.1.id.cmp(&b.1.id));
        let ids: Vec<_> = group.iter().map(|(_, bill)| bill.id.clone()).collect();
        if group[0].1.kept_with == ids {
            continue;
        }
        let items = group
            .iter()
            .map(|(account, bill)| DuplicateItem {
                recurring: bill.source.is_some(),
                amount: kabacus_core::format_money(&Amount::new(
                    commodity,
                    balance(book, account, commodity, day),
                )),
            })
            .collect();
        matches.push(Duplicate {
            name: group[0].1.plan.name.trim().to_owned(),
            home: chart.display_name(&AccountName::new(home)),
            due,
            ids,
            items,
        });
    }
    matches
}

fn keep_satchels(wc: &mut WorkingCopy, group: &Duplicate) -> Result<(), OpError> {
    let (account, mut bill) = materialize(wc, &group.ids[0])?;
    bill.kept_with.clone_from(&group.ids);
    save_reserve(wc, &account, &bill)
}

pub async fn list(state: &Service, caller: &dyn Caller) -> Result<serde_json::Value, Error> {
    service::require(caller, Permission::Read)?;
    let snapshot = state.books_snapshot().await.map_err(Error::Internal)?;
    let book = &snapshot.book;
    let commodity = crate::books::primary_commodity(book, &state.kind_rules_chart());
    let today = today();
    let mut bills: Vec<_> = reserves(book)
        .filter(|(_, bill)| bill.archived.is_none())
        .map(|(location, bill)| {
            let account = reserve_account(book, location, &bill.id);
            let payments: Vec<_> = payments(book, &bill.id).collect();
            BillView {
                funded: balance(book, &account, &commodity, today).to_string(),
                payment: payments.first().copied(),
                payments,
                home: parent(&account).to_string(),
                account,
                bill,
            }
        })
        .collect();
    bills.sort_by_key(|bill| (bill.bill.plan.due, bill.bill.id.clone()));
    Ok(
        serde_json::json!({ "head": snapshot.key, "commodity": commodity, "today": today, "bills": bills }),
    )
}

pub async fn write(
    state: &Service,
    caller: &dyn Caller,
    body: WriteBody,
    head: &str,
) -> Result<WriteResultDto, Error> {
    service::require(caller, Permission::Write)?;
    service::run_write(
        state,
        caller,
        WriteOp::Reserve(body.action),
        head,
        body.dry_run,
        false,
    )
    .await
}

pub(crate) fn invalid(message: impl Into<String>) -> OpError {
    OpError::invalid("reserve", message)
}

fn amount(text: &str) -> Result<Money, OpError> {
    let value = text
        .parse::<Money>()
        .map_err(|_| invalid("Enter an exact decimal amount"))?;
    if !value.is_positive() {
        return Err(invalid("Amount must be positive"));
    }
    Ok(value)
}

pub(crate) fn validate(wc: &WorkingCopy, plan: &Plan) -> Result<(), OpError> {
    if plan.name.trim().is_empty() || plan.name.len() > 160 || plan.name.contains(['\r', '\n']) {
        return Err(invalid("Enter a reserve name"));
    }
    if let Some(target) = &plan.target {
        amount(target)?;
    }
    if let Some(category) = &plan.category {
        category_account(wc, category)?;
    }
    Ok(())
}

fn category_account(wc: &WorkingCopy, category: &str) -> Result<(), OpError> {
    if !wc.is_declared(category)
        || wc.chart().kind_of(&AccountName::new(category)) != kabacus_core::AccountKind::Expense
    {
        return Err(invalid("Select an existing expense category"));
    }
    Ok(())
}

pub(crate) fn validate_home(wc: &WorkingCopy, home: &str) -> Result<(), OpError> {
    if !wc.is_declared(home)
        || wc.chart().kind_of(&AccountName::new(home)) != kabacus_core::AccountKind::Money
    {
        return Err(invalid("Select the account that holds the money"));
    }
    Ok(())
}

pub(crate) fn save_reserve(
    wc: &mut WorkingCopy,
    account: &str,
    reserve: &Reserve,
) -> Result<(), OpError> {
    let comment = wc
        .book
        .accounts
        .get(account)
        .map_or("", |entry| entry.tags.as_str());
    let mut tags = kabacus_core::declared_tags(comment);
    tags.retain(|(key, _)| key != BILL && key != "kabacus-reserve-name");
    tags.push((
        "kabacus-reserve-name".into(),
        reserve.plan.name.replace([',', ';', ':'], " "),
    ));
    tags.push((BILL.into(), encode(reserve)?));
    wc.declare(account, &with_tags(comment, &tags));
    Ok(())
}

pub(crate) fn create(
    wc: &mut WorkingCopy,
    home: &str,
    plan: Plan,
    adopt: Option<String>,
    source: Option<Occurrence>,
) -> Result<String, OpError> {
    validate(wc, &plan)?;
    validate_home(wc, home)?;
    let account_ids = wc.book.accounts.keys().filter_map(|path| {
        path.rsplit(':')
            .next()?
            .strip_prefix("reserve-r")?
            .parse::<u64>()
            .ok()
    });
    let last_id = reserves(&wc.book)
        .filter_map(|(_, entry)| entry.id.strip_prefix('r')?.parse::<u64>().ok())
        .chain(account_ids)
        .max()
        .unwrap_or(0);
    let id = format!(
        "r{}",
        last_id
            .checked_add(1)
            .ok_or_else(|| invalid("Reserve ID limit reached"))?
    );
    let account = if let Some(account) = adopt {
        if parent(&account) != home
            || !wc.is_declared(&account)
            || wc.chart().kind_of(&AccountName::new(&account))
                != kabacus_core::AccountKind::PreAllocation
            || reserves(&wc.book).any(|(existing, _)| existing == account)
        {
            return Err(invalid("Select an unlinked fund in this account"));
        }
        account
    } else {
        let default = fund_path(home, &id);
        let chart = wc.chart();
        let account = source
            .as_ref()
            .and_then(|source| {
                let name = plan.name.replace(|ch: char| !ch.is_alphanumeric(), " ");
                kabacus_core::new_fund_account(home, &format!("{name} {} {id}", source.due)).ok()
            })
            .filter(|path| chart.get(path).is_none())
            .unwrap_or(default);
        kabacus_core::check_new_fund(&wc.chart(), home, &account)
            .map_err(|error| invalid(error.to_string()))?;
        account
    };
    save_reserve(
        wc,
        &account,
        &Reserve {
            id: id.clone(),
            plan,
            source,
            archived: None,
            kept_with: Vec::new(),
        },
    )?;
    Ok(id)
}

fn materialize(wc: &mut WorkingCopy, id: &str) -> Result<(String, Reserve), OpError> {
    let (location, bill) = reserves(&wc.book)
        .find(|(_, bill)| bill.id == id && bill.archived.is_none())
        .map(|(account, bill)| (account.to_string(), bill))
        .ok_or_else(|| OpError::NotFound(id.into()))?;
    if read_tags::<Reserve>(&wc.book.accounts[&location].tags, BILL)
        .iter()
        .any(|entry| entry.id == id)
    {
        return Ok((location, bill));
    }
    let account = fund_path(&location, id);
    kabacus_core::check_new_fund(&wc.chart(), &location, &account)
        .map_err(|error| invalid(error.to_string()))?;
    save_reserve(wc, &account, &bill)?;
    Ok((account, bill))
}

pub(crate) fn can_archive(book: &Book, account: &str, id: &str, day: NaiveDate) -> bool {
    let mut balances = std::collections::BTreeMap::<&str, Money>::new();
    for tx in &book.transactions {
        if tx
            .tags
            .iter()
            .any(|(key, value)| key == PAYMENT && value == id)
        {
            return false;
        }
        for posting in &tx.postings {
            if posting.account.as_str() == account {
                if tx.date > day {
                    return false;
                }
                let balance = balances
                    .entry(&posting.amount.commodity)
                    .or_insert_with(Money::zero);
                *balance = balance.clone() + posting.amount.money.clone();
            }
        }
    }
    balances.values().all(Money::is_zero)
}

pub(crate) fn archived_accounts(book: &Book, day: NaiveDate) -> std::collections::HashSet<&str> {
    book.accounts
        .values()
        .filter_map(|account| {
            read_tags::<Reserve>(&account.tags, BILL)
                .iter()
                .any(|bill| bill.archived.is_some_and(|date| date <= day))
                .then_some(account.name.as_str())
        })
        .collect()
}

fn allocate(
    wc: &mut WorkingCopy,
    from: &str,
    to: &str,
    value: Money,
    date: NaiveDate,
) -> Result<Applied, OpError> {
    ops::apply(
        wc,
        WriteOp::Allocate {
            from: from.into(),
            to: to.into(),
            amount: value,
            date,
            description: None,
            new_fund: false,
        },
    )
}

pub(crate) fn apply(wc: &mut WorkingCopy, action: Action) -> Result<Applied, OpError> {
    match action {
        Action::KeepSatchels { ids } => {
            let group = duplicates(&wc.book, &wc.chart(), today(), &wc.commodity())
                .into_iter()
                .find(|group| group.ids == ids)
                .ok_or_else(|| invalid("Review the matching satchels again"))?;
            keep_satchels(wc, &group)?;
            let mut applied = Applied::new(None, "reserve", group.name.clone());
            applied.details = serde_json::json!({ "duplicate": group });
            Ok(applied)
        }
        Action::Create {
            home,
            plan,
            adopt,
            keep,
        } => {
            let mut applied = Applied::new(None, "reserve", plan.name.clone());
            let dated = plan.due.is_some();
            let id = create(wc, &home, plan, adopt, None)?;
            applied.details = serde_json::json!({ "reserve": id });
            if !dated {
                return Ok(applied);
            }
            if let Some(group) = duplicates(&wc.book, &wc.chart(), today(), &wc.commodity())
                .into_iter()
                .find(|g| g.ids.contains(&id))
            {
                if keep {
                    keep_satchels(wc, &group)?;
                }
                applied.details["duplicate"] = serde_json::json!(group);
            }
            Ok(applied)
        }
        Action::Update { id, plan } => {
            let (account, mut bill) = materialize(wc, &id)?;
            bill.plan = Plan {
                name: plan.name.unwrap_or(bill.plan.name),
                category: plan.category.unwrap_or(bill.plan.category),
                target: plan.target.unwrap_or(bill.plan.target),
                due: plan.due.unwrap_or(bill.plan.due),
            };
            validate(wc, &bill.plan)?;
            let applied = Applied::new(None, "reserve", bill.plan.name.clone());
            save_reserve(wc, &account, &bill)?;
            Ok(applied)
        }
        Action::Archive { id } => {
            let (account, mut bill) = materialize(wc, &id)?;
            let day = today();
            if !can_archive(&wc.book, &account, &id, day) {
                return Err(invalid(
                    "Only empty reserves with no payments or future postings can be archived",
                ));
            }
            bill.archived = Some(day);
            save_reserve(wc, &account, &bill)?;
            let mut applied = Applied::new(None, "reserve", bill.plan.name);
            applied.details = serde_json::json!({ "archived_reserve": id });
            Ok(applied)
        }
        Action::Fund {
            id,
            amount: value,
            date,
        } => {
            let (account, _) = materialize(wc, &id)?;
            allocate(wc, parent(&account), &account, amount(&value)?, date)
        }
        Action::Free { id, date } => {
            let (account, _) = materialize(wc, &id)?;
            let value = balance(&wc.book, &account, &wc.commodity(), date);
            if !value.is_positive() {
                return Err(invalid("This reserve has no money to free"));
            }
            let released = service::AmountDto::from(&Amount::new(wc.commodity(), value.clone()));
            let mut applied = allocate(wc, &account, parent(&account), value, date)?;
            applied.details = serde_json::json!({ "released": released });
            Ok(applied)
        }
        Action::Pay {
            id,
            date,
            amount: value,
            category,
            card,
            transaction,
        } => pay(
            wc,
            &id,
            date,
            amount(&value)?,
            category.as_deref(),
            card.as_deref(),
            transaction,
        ),
    }
}

fn pay(
    wc: &mut WorkingCopy,
    id: &str,
    date: NaiveDate,
    value: Money,
    category: Option<&str>,
    card: Option<&str>,
    existing: Option<u64>,
) -> Result<Applied, OpError> {
    let (account, bill) = materialize(wc, id)?;
    let linked_category = existing
        .and_then(|id| wc.find(id))
        .and_then(|index| {
            wc.tx(index).postings.iter().find(|posting| {
                wc.chart().kind_of(&posting.account) == kabacus_core::AccountKind::Expense
            })
        })
        .map(|posting| posting.account.to_string());
    let category = linked_category
        .as_deref()
        .or(category)
        .or(bill.plan.category.as_deref())
        .ok_or_else(|| invalid("Select an expense category"))?;
    category_account(wc, category)?;
    let commodity = wc.commodity();
    let home = AccountName::new(parent(&account));
    let held = balance(&wc.book, &account, &commodity, date)
        .max(Money::zero())
        .min(value.clone());
    if held.is_positive() {
        ops::check_allocation_covered(wc, &account, &held, date)?;
    }
    let shortfall = value.clone() - held.clone();
    if existing.is_none() && shortfall.is_positive() {
        ops::check_allocation_covered(wc, home.as_str(), &shortfall, date)?;
    }
    let tag = (PAYMENT.into(), id.into());
    let chart = wc.chart();
    let paying = card.map_or_else(|| home.clone(), AccountName::new);
    let description = bill.plan.name.clone();
    let mut plan = if let Some(card) = card {
        let reserve = chart.reserve_for(&paying);
        if chart
            .get(reserve.as_str())
            .and_then(|account| account.home.as_ref())
            != Some(&home)
        {
            return Err(invalid("The card must use this reserve’s funding account"));
        }
        kabacus_core::plan_card_purchase(
            &chart,
            card,
            category,
            value.clone(),
            &kabacus_core::PurchaseSource::Free,
            &description,
        )
        .map_err(|error| invalid(error.to_string()))?
    } else {
        kabacus_core::PlannedTransaction {
            description,
            postings: vec![
                (AccountName::new(category), value.clone()),
                (home.clone(), -value.clone()),
            ],
        }
    };
    if held.is_positive() {
        // Keep a full bank or card posting for statement matching.
        plan.postings
            .push((AccountName::new(&account), -held.clone()));
        plan.postings.push((home, held));
    }
    if let Some(tx_id) = existing {
        let index = wc
            .find(tx_id)
            .ok_or_else(|| OpError::NotFound(tx_id.to_string()))?;
        let original = wc.tx(index).clone();
        if original.date != date
            || original.tags.iter().any(|(key, _)| key == PAYMENT)
            || !original.postings.iter().any(|posting| {
                posting.account == paying
                    && posting.amount.commodity == commodity
                    && posting.amount.money == -value.clone()
            })
            || original.postings.len() != if card.is_some() { 4 } else { 2 }
            || !original.postings.iter().any(|posting| {
                chart.kind_of(&posting.account) == kabacus_core::AccountKind::Expense
                    && posting.amount.money == value
            })
            || original.postings.iter().any(|posting| {
                posting.cost.is_some()
                    || posting.balance_assertion.is_some()
                    || posting.kind != kabacus_core::PostingKind::Real
                    || posting.amount.commodity != commodity
            })
            || (card.is_some()
                && original.postings.iter().any(|posting| {
                    chart.kind_of(&posting.account) != kabacus_core::AccountKind::Expense
                        && !plan.postings.iter().any(|(account, amount)| {
                            *account == posting.account && *amount == posting.amount.money
                        })
                }))
        {
            return Err(invalid(
                "Select a simple payment with the same date, amount, and payment account",
            ));
        }
        let mut changed: Transaction = original.clone();
        changed.tags.push(tag);
        changed.postings =
            plan.postings
                .into_iter()
                .map(|(account, money)| {
                    let prior = original.postings.iter().find(|posting| {
                        posting.account == account && posting.amount.money == money
                    });
                    prior.cloned().unwrap_or_else(|| kabacus_core::Posting {
                        account,
                        amount: Amount::new(&commodity, money),
                        status: kabacus_core::Status::Unmarked,
                        kind: kabacus_core::PostingKind::Real,
                        comment: String::new(),
                        tags: vec![],
                        cost: None,
                        balance_assertion: None,
                    })
                })
                .collect();
        let mut applied = Applied::new(
            Some(tx_id),
            "reserve",
            format!("Link reserve payment #{tx_id}"),
        );
        applied.changes.push(wc.replace(index, changed)?);
        applied.before.push(original);
        applied.after.push(wc.tx(index).clone());
        Ok(applied)
    } else {
        ops::add_planned(wc, plan, date, vec![tag])
    }
}
