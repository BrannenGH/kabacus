// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::books::{with_tags, WorkingCopy};
use crate::caller::{Caller, Permission};
use crate::error::Error;
use crate::ops::{self, Applied, OpError, WriteOp};
use crate::reserves::{self, decode, encode, invalid, read_tags, Plan};
use crate::service::{self, WriteResultDto};
use crate::Service;
use chrono::{Datelike, Days, Months, NaiveDate};
use kabacus_ledger::Book;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

const TAG: &str = "kabacus-recurring";

#[cfg(test)]
mod tests {
    use super::*;

    fn date(value: &str) -> NaiveDate {
        value.parse().unwrap()
    }

    #[test]
    fn numbered_months_keep_the_anchor_and_ordinal_months_skip() {
        let first = date("2028-01-31");
        let rule = Rule::Monthly {
            interval: 1,
            day: MonthlyDay::Numbered { day: 31 },
        };
        assert_eq!(
            rule.on_or_after(first, date("2028-02-01")),
            Some(date("2028-02-29"))
        );
        assert_eq!(
            rule.on_or_after(first, date("2028-03-01")),
            Some(date("2028-03-31"))
        );
        let rule = Rule::Monthly {
            interval: 1,
            day: MonthlyDay::Ordinal {
                ordinal: 5,
                weekday: 0,
            },
        };
        assert_eq!(
            rule.on_or_after(first, date("2028-02-01")),
            Some(date("2028-05-29"))
        );
    }

    #[test]
    fn alternate_weeks_and_leap_years() {
        let first = date("2026-06-05");
        let rule = Rule::Weekly {
            interval: 2,
            weekdays: vec![4, 6],
        };
        assert_eq!(
            rule.on_or_after(first, date("2026-06-06")),
            Some(date("2026-06-07"))
        );
        assert_eq!(
            rule.on_or_after(first, date("2026-06-08")),
            Some(date("2026-06-19"))
        );
        let first = date("2028-02-29");
        let rule = Rule::Yearly {
            interval: 1,
            month: 2,
            day: 29,
        };
        assert_eq!(
            rule.on_or_after(first, date("2029-01-01")),
            Some(date("2029-02-28"))
        );
        assert_eq!(
            rule.on_or_after(first, date("2032-01-01")),
            Some(date("2032-02-29"))
        );
    }
}

/// Calendar recurrence anchored at the first due date.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Rule {
    Daily {
        interval: u32,
    },
    Weekly {
        interval: u32,
        /// Monday is 0 and Sunday is 6. Weeks begin on Monday.
        weekdays: Vec<u32>,
    },
    Monthly {
        interval: u32,
        day: MonthlyDay,
    },
    Yearly {
        interval: u32,
        month: u32,
        day: u32,
    },
    /// A finite list of ISO calendar dates, sorted and deduplicated on save.
    SpecificDates {
        dates: Vec<NaiveDate>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MonthlyDay {
    Numbered {
        day: u32,
    },
    Last,
    Ordinal {
        /// From 1 (first) to 5 (fifth). Skip months without the selected weekday.
        ordinal: u32,
        /// Monday is 0 and Sunday is 6.
        weekday: u32,
    },
}

/// Omit for an indefinite schedule. A date limit is inclusive.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum End {
    Date { due: NaiveDate },
    Count { occurrences: u32 },
}

fn clamped(month: NaiveDate, day: u32) -> Option<NaiveDate> {
    (1..=day).rev().find_map(|day| month.with_day(day))
}

impl Rule {
    fn valid(&self) -> bool {
        match self {
            Self::Daily { interval } => *interval > 0,
            Self::Weekly { interval, weekdays } => {
                *interval > 0 && !weekdays.is_empty() && weekdays.iter().all(|day| *day <= 6)
            }
            Self::Monthly { interval, day } => {
                *interval > 0
                    && match day {
                        MonthlyDay::Numbered { day } => (1..=31).contains(day),
                        MonthlyDay::Last => true,
                        MonthlyDay::Ordinal { ordinal, weekday } => {
                            (1..=5).contains(ordinal) && *weekday <= 6
                        }
                    }
            }
            Self::Yearly {
                interval,
                month,
                day,
            } => *interval > 0 && NaiveDate::from_ymd_opt(2000, *month, *day).is_some(),
            Self::SpecificDates { dates } => !dates.is_empty(),
        }
    }

    fn on_or_after(&self, first: NaiveDate, from: NaiveDate) -> Option<NaiveDate> {
        let from = from.max(first);
        match self {
            Self::SpecificDates { dates } => dates.iter().copied().find(|date| *date >= from),
            Self::Daily { interval } => {
                let step = u64::from(*interval);
                let distance = (from - first).num_days() as u64;
                first.checked_add_days(Days::new(distance.div_ceil(step) * step))
            }
            Self::Weekly { interval, weekdays } => {
                let first_day = u64::from(first.weekday().num_days_from_monday());
                let distance = (from - first).num_days() as u64 + first_day;
                let step = u64::from(*interval) * 7;
                let week = distance / step * step;
                weekdays
                    .iter()
                    .filter_map(|day| {
                        let mut offset = week + u64::from(*day);
                        if offset < distance {
                            offset += step;
                        }
                        first.checked_add_days(Days::new(offset - first_day))
                    })
                    .min()
            }
            Self::Yearly {
                interval,
                month,
                day,
            } => {
                let step = i64::from(*interval);
                let start = i64::from(first.year());
                let year = start + i64::from(from.year() - first.year()) / step * step;
                [year, year + step]
                    .into_iter()
                    .filter_map(|year| {
                        clamped(
                            NaiveDate::from_ymd_opt(i32::try_from(year).ok()?, *month, 1)?,
                            *day,
                        )
                    })
                    .find(|due| *due >= from)
            }
            Self::Monthly { interval, day } => {
                let first_month = first.with_day(1)?;
                let distance =
                    (from.year() - first.year()) * 12 + from.month() as i32 - first.month() as i32;
                let mut offset = distance as u32 / interval * interval;
                // The Gregorian weekday pattern repeats after 400 years.
                for _ in 0..=4800 {
                    let month = first_month.checked_add_months(Months::new(offset))?;
                    let due = match day {
                        MonthlyDay::Numbered { day } => clamped(month, *day),
                        MonthlyDay::Last => clamped(month, 31),
                        MonthlyDay::Ordinal { ordinal, weekday } => month.with_day(
                            1 + (7 + weekday - month.weekday().num_days_from_monday()) % 7
                                + (ordinal - 1) * 7,
                        ),
                    };
                    if due.is_some_and(|date| date >= from) {
                        return due;
                    }
                    offset = offset.checked_add(*interval)?;
                }
                None
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct Definition {
    pub name: String,
    pub home: String,
    pub reserve_name: String,
    pub target: Option<String>,
    pub category: Option<String>,
    /// First due date in the rule. For specific dates, use the earliest date.
    pub first_due: NaiveDate,
    pub rule: Rule,
    pub end: Option<End>,
}

impl Definition {
    fn plan(&self, due: Option<NaiveDate>) -> Plan {
        Plan {
            name: self.reserve_name.clone(),
            due,
            target: self.target.clone(),
            category: self.category.clone(),
        }
    }

    fn covers(&self, due: NaiveDate) -> bool {
        self.rule.on_or_after(self.first_due, due) == Some(due)
            && !matches!(self.end, Some(End::Date { due: end }) if due > end)
    }

    fn validate(&mut self, wc: &WorkingCopy) -> Result<(), OpError> {
        if let Rule::SpecificDates { dates } = &mut self.rule {
            dates.sort_unstable();
            dates.dedup();
            if dates.first() != Some(&self.first_due) {
                return Err(invalid(
                    "The first due date must be the earliest specific date",
                ));
            }
        }
        if self.name.trim().is_empty() || self.name.len() > 160 || self.name.contains(['\r', '\n'])
        {
            return Err(invalid("Enter a schedule name"));
        }
        if !self.rule.valid()
            || self.rule.on_or_after(self.first_due, self.first_due) != Some(self.first_due)
            || matches!(self.end, Some(End::Count { occurrences: 0 }))
            || matches!(self.end, Some(End::Date { due }) if due < self.first_due)
        {
            return Err(invalid(
                "Check the repeat rule, first due date, and end condition",
            ));
        }
        reserves::validate_home(wc, &self.home)?;
        reserves::validate(wc, &self.plan(None))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Schedule {
    id: String,
    definition: Definition,
    active: bool,
    last_due: Option<NaiveDate>,
    created: u32,
    activation_floor: Option<NaiveDate>,
}

impl Schedule {
    fn next(&self, from: Option<NaiveDate>, created: u32) -> Option<NaiveDate> {
        if matches!(self.definition.end, Some(End::Count { occurrences }) if created >= occurrences)
        {
            return None;
        }
        let mut lower = self
            .definition
            .first_due
            .max(self.activation_floor.unwrap_or(NaiveDate::MIN));
        if let Some(last) = from {
            lower = lower.max(last.succ_opt()?);
        }
        let due = self
            .definition
            .rule
            .on_or_after(self.definition.first_due, lower)?;
        if matches!(self.definition.end, Some(End::Date { due: end }) if due > end) {
            return None;
        }
        Some(due)
    }

    fn preview(&self) -> Vec<NaiveDate> {
        let mut last = self.last_due;
        (0..5)
            .map_while(|index| {
                last = self.next(last, self.created.saturating_add(index));
                last
            })
            .collect()
    }

    fn view(&self, today: NaiveDate) -> serde_json::Value {
        let next = self.next(self.last_due, self.created);
        let status = match (next, self.active) {
            (None, _) => "ended",
            (Some(_), true) => "active",
            (Some(_), false) => "paused",
        };
        let creation = (status == "active").then(|| {
            self.last_due
                .and_then(|date| date.succ_opt())
                .unwrap_or(today)
        });
        serde_json::json!({
            "id": self.id, "definition": self.definition, "active": status == "active",
            "status": status, "next_creation": creation, "next_due": next,
            "due_dates": self.preview(),
        })
    }
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    Create {
        definition: Definition,
        active: bool,
    },
    /// Change defaults and dates using a schedule ID.
    Update { id: String, definition: Definition },
    /// Pause or resume using a schedule ID.
    SetActive { id: String, active: bool },
}

#[derive(Deserialize, JsonSchema)]
pub struct ManageScheduleParams {
    pub operation: Action,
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

fn schedules(book: &Book) -> impl Iterator<Item = (&str, Schedule)> {
    book.accounts.values().flat_map(|account| {
        read_tags::<Schedule>(&account.tags, TAG)
            .into_iter()
            .filter(|entry| entry.definition.rule.valid())
            .map(|mut entry| {
                entry.definition.home = account.name.to_string();
                (account.name.as_str(), entry)
            })
    })
}

fn save(wc: &mut WorkingCopy, location: &str, schedule: &Schedule) -> Result<(), OpError> {
    let home = schedule.definition.home.as_str();
    for account in [Some(location), (location != home).then_some(home)]
        .into_iter()
        .flatten()
    {
        let comment = &wc
            .book
            .accounts
            .get(account)
            .ok_or_else(|| OpError::NotFound(account.into()))?
            .tags;
        let mut tags = kabacus_core::declared_tags(comment);
        tags.retain(|(key, value)| {
            key != TAG || !decode::<Schedule>(value).is_some_and(|entry| entry.id == schedule.id)
        });
        if account == home {
            tags.push((TAG.into(), encode(schedule)?));
        }
        wc.declare(account, &with_tags(comment, &tags));
    }
    Ok(())
}

fn create_occurrence(
    wc: &mut WorkingCopy,
    schedule: &mut Schedule,
    due: NaiveDate,
) -> Result<(), OpError> {
    reserves::create(
        wc,
        &schedule.definition.home,
        schedule.definition.plan(Some(due)),
        None,
        Some(reserves::Occurrence {
            schedule: schedule.id.clone(),
            due,
        }),
    )?;
    schedule.last_due = Some(schedule.last_due.map_or(due, |last| last.max(due)));
    schedule.created = schedule.created.saturating_add(1);
    Ok(())
}

fn generate(wc: &mut WorkingCopy, schedule: &mut Schedule) -> Result<(), OpError> {
    if let Some(due) = schedule.next(schedule.last_due, schedule.created) {
        create_occurrence(wc, schedule, due)?;
    }
    if schedule.next(schedule.last_due, schedule.created).is_none() {
        schedule.active = false;
    }
    Ok(())
}

fn revise_occurrences(
    wc: &mut WorkingCopy,
    location: &str,
    schedule: &Schedule,
    definition: &Definition,
    today: NaiveDate,
    warnings: &mut Vec<String>,
) -> Result<bool, OpError> {
    let bills: Vec<_> = reserves::reserves(&wc.book)
        .map(|(account, bill)| (account.to_owned(), bill))
        .collect();
    let mut replaced_latest = false;
    for (account, mut bill) in bills {
        if bill.archived.is_some() {
            continue;
        }
        let home = account.rsplit_once(':').map(|(parent, _)| parent);
        let Some(source) = &bill.source else {
            if home == Some(location)
                && bill.plan.name == schedule.definition.reserve_name
                && bill.plan.due.is_some_and(|due| {
                    schedule.last_due.is_some_and(|last| due <= last)
                        && schedule.definition.covers(due)
                })
            {
                warnings.push(format!("Reserve {} may belong to this schedule. Review it separately because its schedule was never recorded.", bill.id));
            }
            continue;
        };
        if source.schedule != schedule.id {
            continue;
        }
        let due = source.due;
        if !definition.covers(due) {
            if bill.plan.due == Some(due)
                && reserves::can_archive(&wc.book, &account, &bill.id, today)
            {
                bill.archived = Some(today);
                reserves::save_reserve(wc, &account, &bill)?;
                replaced_latest |= schedule.last_due == Some(due);
            } else {
                warnings.push(format!(
                    "Reserve {} is outside the updated schedule and was kept.",
                    bill.id
                ));
            }
        } else if home == Some(definition.home.as_str())
            && reserves::can_archive(&wc.book, &account, &bill.id, today)
        {
            let old = &schedule.definition;
            if old.reserve_name != definition.reserve_name {
                bill.plan.name.clone_from(&definition.reserve_name);
            }
            if old.target != definition.target {
                bill.plan.target.clone_from(&definition.target);
            }
            if old.category != definition.category {
                bill.plan.category.clone_from(&definition.category);
            }
            reserves::save_reserve(wc, &account, &bill)?;
        }
    }
    Ok(replaced_latest)
}

pub(crate) fn apply(
    wc: &mut WorkingCopy,
    action: Action,
    today: NaiveDate,
) -> Result<Applied, OpError> {
    let mut warnings = Vec::new();
    let (location, mut schedule, generate_now) = match action {
        Action::Create {
            mut definition,
            active,
        } => {
            definition.validate(wc)?;
            let last = schedules(&wc.book)
                .filter_map(|(_, entry)| entry.id.strip_prefix('s')?.parse::<u64>().ok())
                .max()
                .unwrap_or(0);
            let id = format!(
                "s{}",
                last.checked_add(1)
                    .ok_or_else(|| invalid("Schedule ID limit reached"))?
            );
            (
                definition.home.clone(),
                Schedule {
                    id,
                    definition,
                    active,
                    last_due: None,
                    created: 0,
                    activation_floor: None,
                },
                active,
            )
        }
        Action::Update { id, mut definition } => {
            definition.validate(wc)?;
            let (location, mut schedule) = find(&wc.book, &id)?;
            let replaced_latest =
                revise_occurrences(wc, &location, &schedule, &definition, today, &mut warnings)?;
            let earlier = definition.first_due < schedule.definition.first_due;
            schedule.definition = definition;
            if schedule.active && earlier {
                if let Some(due) = schedule.next(None, schedule.created).filter(|due| {
                    schedule.last_due.is_some_and(|last| *due < last)
                        && !reserves::reserves(&wc.book).any(|(_, bill)| {
                            bill.source.as_ref().is_some_and(|source| {
                                source.schedule == schedule.id && source.due == *due
                            })
                        })
                }) {
                    create_occurrence(wc, &mut schedule, due)?;
                }
            }
            if schedule.next(schedule.last_due, schedule.created).is_none() {
                schedule.active = false;
            }
            let generate_now = schedule.active && replaced_latest;
            (location, schedule, generate_now)
        }
        Action::SetActive { id, active } => {
            let (location, mut schedule) = find(&wc.book, &id)?;
            let resume = active && !schedule.active;
            schedule.active = active;
            if resume {
                schedule.activation_floor = Some(today);
            }
            (location, schedule, resume)
        }
    };
    let due_dates = schedule.preview();
    if generate_now {
        generate(wc, &mut schedule)?;
    }
    save(wc, &location, &schedule)?;
    let mut applied = Applied::new(None, "schedule", schedule.definition.name.clone());
    applied.details = serde_json::json!({
        "schedule": schedule.view(today),
        "due_dates": due_dates,
        "warnings": warnings,
        "scheduler_due": eligible(&schedule, today),
    });
    Ok(applied)
}

fn find(book: &Book, id: &str) -> Result<(String, Schedule), OpError> {
    schedules(book)
        .find(|(_, entry)| entry.id == id)
        .map(|(location, entry)| (location.into(), entry))
        .ok_or_else(|| OpError::NotFound(id.into()))
}

pub(crate) fn advance(
    wc: &mut WorkingCopy,
    id: &str,
    today: NaiveDate,
) -> Result<Applied, OpError> {
    let (location, mut schedule) = find(&wc.book, id)?;
    let mut applied = Applied::new(None, "automatic-reserve", schedule.definition.name.clone());
    if eligible(&schedule, today) {
        generate(wc, &mut schedule)?;
        save(wc, &location, &schedule)?;
        applied.subject = format!(
            "{} ({})",
            schedule.definition.reserve_name,
            schedule.last_due.unwrap()
        );
    }
    Ok(applied)
}

fn eligible(schedule: &Schedule, today: NaiveDate) -> bool {
    schedule.active
        && schedule.last_due.is_none_or(|due| due < today)
        && schedule.next(schedule.last_due, schedule.created).is_some()
}

/// Advance every schedule that is due, and return the books it leaves.
pub async fn reconcile(
    state: &Service,
    today: NaiveDate,
) -> Result<std::sync::Arc<crate::cache::Snapshot>, OpError> {
    let actor = crate::local::LocalCaller::new(crate::state::SERVER_USER, "recurring");
    loop {
        let snapshot = state.books_at(None).await?;
        let Some((_, schedule)) =
            schedules(&snapshot.book).find(|(_, entry)| eligible(entry, today))
        else {
            return Ok(snapshot);
        };
        match ops::write(
            state,
            &actor,
            WriteOp::AdvanceSchedule {
                id: schedule.id,
                today,
            },
            &snapshot.key,
            false,
        )
        .await
        {
            Ok(_) | Err(OpError::Conflict { .. }) => {}
            Err(error) => return Err(error),
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn track_open_book(state: &std::sync::Arc<Service>) {
    let state = std::sync::Arc::downgrade(state);
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(30));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            let Some(state) = state.upgrade() else { break };
            if reconcile(&state, reserves::today()).await.is_err() {
                tracing::warn!("recurring reserve reconciliation failed");
            }
        }
    });
}

pub async fn list(state: &Service, caller: &dyn Caller) -> Result<serde_json::Value, Error> {
    service::require(caller, Permission::Read)?;
    let today = reserves::today();
    let snapshot = state.books_snapshot().await.map_err(Error::Internal)?;
    let mut entries: Vec<_> = schedules(&snapshot.book).map(|(_, entry)| entry).collect();
    entries.sort_by(|a, b| (&a.definition.name, &a.id).cmp(&(&b.definition.name, &b.id)));
    let schedules: Vec<_> = entries.iter().map(|entry| entry.view(today)).collect();
    Ok(serde_json::json!({ "head": snapshot.key, "schedules": schedules }))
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
        WriteOp::Schedule {
            action: body.action,
            today: reserves::today(),
        },
        head,
        body.dry_run,
        false,
    )
    .await
}
