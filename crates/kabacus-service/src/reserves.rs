// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::books::{with_tags, WorkingCopy};
use crate::caller::{Caller, Permission};
use crate::ops::{self, Applied, OpError, WriteOp};
use crate::service::{self, WriteResultDto};
use crate::{error::Error, Service};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{Datelike, Months, NaiveDate};
use kabacus_core::{AccountName, Amount, Money, Transaction};
use kabacus_ledger::Book;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

const PLAN: &str = "kabacus-reserve";
const BILL: &str = "kabacus-reserve-occurrence";
const PAYMENT: &str = "kabacus-reserve-payment";

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct Plan {
    pub name: String,
    pub category: Option<String>,
    pub target: Option<String>,
    pub due: Option<NaiveDate>,
    pub monthly: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    Create {
        home: String,
        plan: Plan,
        adopt: Option<String>,
    },
    Update {
        id: String,
        plan: Plan,
    },
    Delete {
        id: String,
    },
    Fund {
        id: String,
        amount: String,
        date: NaiveDate,
    },
    Free {
        id: String,
        date: NaiveDate,
    },
    Pay {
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
struct Schedule {
    id: String,
    plan: Plan,
    first_month: NaiveDate,
    deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Occurrence {
    id: String,
    schedule: String,
    month: Option<NaiveDate>,
    plan: Plan,
}

#[derive(Debug, Serialize)]
struct BillView {
    #[serde(flatten)]
    bill: Occurrence,
    home: String,
    account: String,
    funded: String,
    payment: Option<u64>,
}

fn read_tags<T: serde::de::DeserializeOwned>(comment: &str, key: &str) -> Vec<T> {
    kabacus_core::declared_tags(comment)
        .into_iter()
        .filter(|(tag, _)| tag == key)
        .filter_map(|(_, value)| URL_SAFE_NO_PAD.decode(value).ok())
        .filter_map(|value| serde_json::from_slice(&value).ok())
        .collect()
}

fn encode<T: Serialize>(data: &T) -> Result<String, OpError> {
    serde_json::to_vec(data)
        .map(|bytes| URL_SAFE_NO_PAD.encode(bytes))
        .map_err(|error| OpError::Other(error.into()))
}

fn month(date: NaiveDate) -> NaiveDate {
    date.with_day(1).expect("every month has a first day")
}

fn due_in(month: NaiveDate, day: u32) -> Option<NaiveDate> {
    (1..=day).rev().find_map(|day| month.with_day(day))
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

fn schedules(book: &Book) -> impl Iterator<Item = (&str, Schedule)> {
    book.accounts.values().flat_map(|account| {
        read_tags::<Schedule>(&account.tags, PLAN)
            .into_iter()
            .map(|entry| (account.name.as_str(), entry))
    })
}

fn occurrences(book: &Book) -> impl Iterator<Item = (&str, Occurrence)> {
    book.accounts.values().flat_map(|account| {
        read_tags::<Occurrence>(&account.tags, BILL)
            .into_iter()
            .map(|entry| (account.name.as_str(), entry))
    })
}

fn projected(schedule: &Schedule, period: Option<NaiveDate>) -> Occurrence {
    let mut plan = schedule.plan.clone();
    if let Some(period) = period {
        plan.due = plan.due.and_then(|date| due_in(period, date.day()));
    }
    let id = match period {
        Some(date) => format!("{}-{}", schedule.id, date.format("%Y-%m")),
        None => schedule.id.clone(),
    };
    Occurrence {
        id,
        schedule: schedule.id.clone(),
        month: period,
        plan,
    }
}

fn projections(schedule: &Schedule, as_of: NaiveDate) -> Vec<Occurrence> {
    if schedule.deleted {
        return vec![];
    }
    if !schedule.plan.monthly {
        return vec![projected(schedule, None)];
    }
    let current = month(as_of).max(schedule.first_month);
    let last = current
        .checked_add_months(Months::new(1))
        .unwrap_or(current);
    std::iter::successors(Some(schedule.first_month), |date| {
        date.checked_add_months(Months::new(1))
    })
    .take_while(|date| *date <= last)
    .map(|date| projected(schedule, Some(date)))
    .collect()
}

fn fund_path(home: &str, id: &str) -> String {
    format!("{home}:reserve-{id}")
}

fn parent(account: &str) -> &str {
    account.rsplit_once(':').map_or(account, |(home, _)| home)
}

fn payment(book: &Book, id: &str) -> Option<u64> {
    book.transactions.iter().rev().find_map(|tx| {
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

pub async fn list(state: &Service, caller: &dyn Caller) -> Result<serde_json::Value, Error> {
    service::require(caller, Permission::Read)?;
    let snapshot = state.books_snapshot().await.map_err(Error::Internal)?;
    let book = &snapshot.book;
    let commodity = crate::books::primary_commodity(book, &state.kind_rules_chart());
    let today = today();
    let schedules: Vec<_> = schedules(book)
        .filter(|(_, entry)| !entry.deleted)
        .collect();
    let mut bills: Vec<_> = occurrences(book)
        .map(|(account, bill)| (account.to_string(), bill))
        .collect();
    for (home, schedule) in &schedules {
        for bill in projections(schedule, today) {
            if !bills.iter().any(|(_, old)| old.id == bill.id) {
                bills.push((fund_path(home, &bill.id), bill));
            }
        }
    }
    let mut bills: Vec<_> = bills
        .into_iter()
        .map(|(account, bill)| BillView {
            funded: balance(book, &account, &commodity, today).to_string(),
            payment: payment(book, &bill.id),
            home: parent(&account).to_string(),
            account,
            bill,
        })
        .collect();
    bills.sort_by_key(|bill| (bill.bill.plan.due, bill.bill.month, bill.bill.id.clone()));
    Ok(
        serde_json::json!({ "head": snapshot.key, "commodity": commodity, "schedules": schedules, "bills": bills }),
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

fn invalid(message: impl Into<String>) -> OpError {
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

fn validate(wc: &WorkingCopy, plan: &Plan) -> Result<(), OpError> {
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

fn save_schedule(wc: &mut WorkingCopy, home: &str, entry: &Schedule) -> Result<Applied, OpError> {
    let comment = &wc
        .book
        .accounts
        .get(home)
        .ok_or_else(|| OpError::NotFound(home.into()))?
        .tags;
    let mut tags = kabacus_core::declared_tags(comment);
    if let Some(old) = read_tags::<Schedule>(comment, PLAN)
        .into_iter()
        .find(|item| item.id == entry.id)
    {
        let old = encode(&old)?;
        tags.retain(|(key, value)| key != PLAN || value != &old);
    }
    tags.push((PLAN.into(), encode(entry)?));
    let comment = with_tags(comment, &tags);
    let mut applied = Applied::new(None, "reserve", entry.plan.name.clone());
    applied.changes.push(wc.declare(home, &comment));
    applied.details = serde_json::json!({ "reserve": entry.id });
    Ok(applied)
}

fn materialize(wc: &mut WorkingCopy, id: &str) -> Result<(String, Occurrence), OpError> {
    if let Some((account, bill)) = occurrences(&wc.book).find(|(_, bill)| bill.id == id) {
        return Ok((account.to_string(), bill));
    }
    let (home, bill) = schedules(&wc.book)
        .find_map(|(home, schedule)| {
            projections(&schedule, today())
                .into_iter()
                .find(|bill| bill.id == id)
                .map(|bill| (home.to_string(), bill))
        })
        .ok_or_else(|| OpError::NotFound(id.into()))?;
    let account = fund_path(&home, id);
    kabacus_core::check_new_fund(&wc.chart(), &home, &account)
        .map_err(|error| invalid(error.to_string()))?;
    let display = match bill.month {
        Some(month) => format!("{} ({})", bill.plan.name, month.format("%Y-%m")),
        None => bill.plan.name.clone(),
    };
    let name = display.replace([',', ';'], " ");
    wc.declare(
        &account,
        &format!("kabacus-reserve-name:{name}, {BILL}:{}", encode(&bill)?),
    );
    Ok((account, bill))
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
        Action::Create { home, plan, adopt } => {
            validate(wc, &plan)?;
            let chart = wc.chart();
            if !wc.is_declared(&home)
                || chart.kind_of(&AccountName::new(&home)) != kabacus_core::AccountKind::Money
            {
                return Err(invalid("Select the account that holds the money"));
            }
            let last_id = schedules(&wc.book)
                .filter_map(|(_, entry)| entry.id.strip_prefix('r')?.parse::<u64>().ok())
                .max()
                .unwrap_or(0);
            let id = format!("r{}", last_id + 1);
            let entry = Schedule {
                id,
                plan,
                first_month: month(today()),
                deleted: false,
            };
            let mut applied = save_schedule(wc, &home, &entry)?;
            if let Some(account) = adopt {
                if entry.plan.monthly
                    || parent(&account) != home
                    || chart.kind_of(&AccountName::new(&account))
                        != kabacus_core::AccountKind::PreAllocation
                {
                    return Err(invalid(
                        "Select a fund in this account for a one-time reserve",
                    ));
                }
                let comment = &wc
                    .book
                    .accounts
                    .get(&account)
                    .ok_or_else(|| OpError::NotFound(account.clone()))?
                    .tags;
                if !read_tags::<Occurrence>(comment, BILL).is_empty() {
                    return Err(invalid("That fund is already linked to a reserve"));
                }
                let mut tags = kabacus_core::declared_tags(comment);
                tags.push((BILL.into(), encode(&projected(&entry, None))?));
                let comment = with_tags(comment, &tags);
                applied.changes.push(wc.declare(&account, &comment));
            }
            Ok(applied)
        }
        Action::Update { id, plan } => {
            validate(wc, &plan)?;
            let (home, mut entry) = find_schedule(&wc.book, &id)?;
            if plan.monthly != entry.plan.monthly {
                return Err(invalid(
                    "The recurrence of an existing reserve cannot be changed",
                ));
            }
            entry.plan = plan;
            let mut applied = save_schedule(wc, &home, &entry)?;
            if !entry.plan.monthly {
                let account = occurrences(&wc.book)
                    .find(|(_, bill)| bill.id == id)
                    .map(|(account, _)| account.to_string());
                if let Some(account) = account {
                    let comment = &wc.book.accounts[&account].tags;
                    let mut tags = kabacus_core::declared_tags(comment);
                    tags.retain(|(key, _)| key != BILL);
                    tags.push((BILL.into(), encode(&projected(&entry, None))?));
                    let comment = with_tags(comment, &tags);
                    applied.changes.push(wc.declare(&account, &comment));
                }
            }
            Ok(applied)
        }
        Action::Delete { id } => {
            let (home, mut entry) = find_schedule(&wc.book, &id)?;
            entry.deleted = true;
            save_schedule(wc, &home, &entry)
        }
        Action::Fund {
            id,
            amount: value,
            date,
        } => {
            let (account, _) = materialize(wc, &id)?;
            if payment(&wc.book, &id).is_some() {
                return Err(invalid("This bill has already been paid"));
            }
            allocate(wc, parent(&account), &account, amount(&value)?, date)
        }
        Action::Free { id, date } => {
            let (account, _) = materialize(wc, &id)?;
            let value = balance(&wc.book, &account, &wc.commodity(), date);
            if !value.is_positive() {
                return Err(invalid("This reserve has no money to free"));
            }
            let released = service::AmountDto::from(&Amount::new(&wc.commodity(), value.clone()));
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

fn find_schedule(book: &Book, id: &str) -> Result<(String, Schedule), OpError> {
    schedules(book)
        .find(|(_, entry)| entry.id == id && !entry.deleted)
        .map(|(home, entry)| (home.to_string(), entry))
        .ok_or_else(|| OpError::NotFound(id.into()))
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
    let category = category
        .or(bill.plan.category.as_deref())
        .ok_or_else(|| invalid("Select an expense category"))?;
    category_account(wc, category)?;
    if payment(&wc.book, id).is_some() {
        return Err(invalid("This bill has already been paid"));
    }
    let commodity = wc.commodity();
    let home = AccountName::new(parent(&account));
    let held = balance(&wc.book, &account, &commodity, date)
        .max(Money::zero())
        .min(value.clone());
    if held.is_positive() {
        ops::check_allocation_covered(wc, &account, &held, date)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monthly_dates_clamp_without_changing_the_next_month() {
        let february = NaiveDate::from_ymd_opt(2026, 2, 1).unwrap();
        let march = february.checked_add_months(Months::new(1)).unwrap();
        assert_eq!(due_in(february, 31).unwrap().day(), 28);
        assert_eq!(due_in(march, 31).unwrap().day(), 31);
    }
}
