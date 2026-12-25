// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

use super::{clean_text, encode_id, ImportError, Row, SourceKind};
use crate::correction::reversal_pair_ids;
use crate::funds::{card_and_reserve, UNCATEGORIZED};
use crate::{
    plan_card_purchase, AccountKind, AccountName, Chart, Money, PlannedTransaction, PostingKind,
    PurchaseSource, Tag, Transaction,
};
use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

const IMPORT_ID: &str = "import-id";
const IMPORT_TARGET: &str = "import-target";
const SIMPLEFIN_FEED: &str = "simplefin-feed";
const SIMPLEFIN_TARGET_FEED: &str = "simplefin-target-feed";
const SIMPLEFIN_TRANSFER_DAYS: u64 = 30;

struct Candidate {
    id: u64,
    transfer: bool,
}

/// Record the target separately from the public import ID so another posting
/// in the transaction cannot make the same ID a duplicate in a second account.
pub fn import_tags(target: &str, id: &str) -> [Tag; 2] {
    [
        (IMPORT_ID.into(), id.into()),
        (IMPORT_TARGET.into(), format!("{}/{id}", encode_id(target))),
    ]
}

pub struct SimplefinFeed {
    pub key: String,
    pub accept_legacy: bool,
}

impl SimplefinFeed {
    pub fn tag(&self, target: &str) -> Tag {
        (
            SIMPLEFIN_TARGET_FEED.into(),
            format!("{}/{}", encode_id(target), self.key),
        )
    }

    pub fn matches(&self, tx: &Transaction, target_prefix: &str) -> bool {
        tx.tags
            .iter()
            .filter(|(name, _)| name == SIMPLEFIN_TARGET_FEED)
            .find_map(|(_, value)| value.strip_prefix(target_prefix))
            .or_else(|| tx.tag(SIMPLEFIN_FEED))
            .map_or(self.accept_legacy, |key| key == self.key)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct Decision {
    pub import_id: String,
    #[serde(flatten)]
    pub action: Action,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    /// Adds the row as a new transaction. Its other side goes to
    /// `category` (an expense or income account), or uncategorized.
    Add {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category: Option<String>,
    },
    Skip,
    Match {
        transaction: u64,
    },
}

#[derive(Debug, Clone)]
pub enum Outcome {
    Duplicate,
    Skipped,
    Matched(u64),
    New(PlannedTransaction),
}

#[derive(Debug, Clone)]
pub struct PlannedRow {
    pub row: Row,
    pub outcome: Outcome,
    pub candidates: Vec<u64>,
}

pub struct PlanInput<'a> {
    pub chart: &'a Chart,
    pub transactions: &'a [Transaction],
    pub target: &'a str,
    pub commodity: &'a str,
    pub source: SourceKind,
    pub simplefin_feed: Option<&'a SimplefinFeed>,
    pub since: Option<NaiveDate>,
    pub decisions: &'a [Decision],
}

pub fn plan_rows(input: PlanInput<'_>, rows: Vec<Row>) -> Result<Vec<PlannedRow>, ImportError> {
    let PlanInput {
        chart,
        transactions,
        target,
        commodity,
        source,
        simplefin_feed,
        since,
        decisions,
    } = input;
    let account = chart
        .get(target)
        .filter(|a| !a.synthetic)
        .ok_or_else(|| ImportError::AccountKind(target.into()))?;
    match account.kind {
        AccountKind::Money
        | AccountKind::Receivable
        | AccountKind::Clearing
        | AccountKind::TermLiability
        | AccountKind::Payable => (),
        AccountKind::NonLiquid | AccountKind::Unclassified
            if target.starts_with("assets:") || target.starts_with("liabilities:") => {}
        AccountKind::RevolvingDebt => {
            card_and_reserve(chart, target)?;
        }
        _ => return Err(ImportError::AccountKind(target.into())),
    }
    let mut overrides = HashMap::new();
    let mut row_ids = HashMap::new();
    for row in &rows {
        let value = (row.date, &row.amount);
        if row_ids
            .insert(row.import_id.as_str(), value)
            .is_some_and(|prior| prior != value)
        {
            return Err(ImportError::Field {
                location: row.import_id.clone(),
                field: "ID".into(),
            });
        }
    }
    for decision in decisions {
        let id = decision.import_id.as_str();
        let category_ok = match &decision.action {
            Action::Add {
                category: Some(category),
            } => chart
                .get(category)
                .is_some_and(|a| matches!(a.kind, AccountKind::Expense | AccountKind::Income)),
            _ => true,
        };
        if !category_ok
            || !row_ids.contains_key(id)
            || overrides.insert(id, &decision.action).is_some()
        {
            return Err(ImportError::Decision(id.into()));
        }
    }

    let target_prefix = format!("{}/", encode_id(target));
    let source_prefix = format!("{}:", source.name());
    let mut ids = HashSet::new();
    let simplefin = matches!(source, SourceKind::Simplefin);
    let reversal_ids = reversal_pair_ids(transactions);
    let mut eligible: HashMap<Money, BTreeMap<NaiveDate, Vec<Candidate>>> = HashMap::new();
    for tx in transactions {
        let Some((amount, transfer)) = cash_effect(chart, tx, &account.account, commodity) else {
            continue;
        };
        let scoped: HashSet<_> = tx
            .tags
            .iter()
            .filter(|(key, _)| key == IMPORT_TARGET)
            .filter_map(|(_, value)| value.split_once('/').map(|(_, id)| id))
            .collect();
        let same_feed = simplefin_feed.is_none_or(|feed| feed.matches(tx, &target_prefix));
        let mut imported = false;
        for (key, value) in &tx.tags {
            let id = if key == IMPORT_TARGET {
                value.strip_prefix(&target_prefix)
            } else if key == IMPORT_ID && !scoped.contains(value.as_str()) {
                Some(value.as_str())
            } else {
                None
            };
            if let Some(id) = id {
                imported |= id.starts_with(&source_prefix);
                if same_feed {
                    ids.insert(id.to_owned());
                }
            }
        }
        if !imported && !reversal_ids.contains(&tx.id) {
            eligible
                .entry(amount)
                .or_default()
                .entry(tx.date)
                .or_default()
                .push(Candidate {
                    id: tx.id,
                    transfer: simplefin && transfer,
                });
        }
    }

    let mut claimed = HashSet::new();
    rows.into_iter()
        .map(|mut row| {
            if let Some(memo) = row.description.strip_prefix(" | ") {
                row.description = format!("{} | {memo}", clean_text(&account.display_name));
            } else if row.description.is_empty() {
                row.description = clean_text(&account.display_name);
            }
            let override_action = overrides.get(row.import_id.as_str()).copied();
            let mut candidates = Vec::new();
            let outcome = if ids.contains(&row.import_id) {
                Outcome::Duplicate
            } else if row.amount.is_zero()
                || since.is_some_and(|since| row.date < since)
                || override_action == Some(&Action::Skip)
            {
                if matches!(override_action, Some(Action::Match { .. })) {
                    return Err(ImportError::Decision(row.import_id));
                }
                Outcome::Skipped
            } else {
                if let Some(dates) = eligible.get(&row.amount) {
                    let (before, after) = if simplefin {
                        (SIMPLEFIN_TRANSFER_DAYS, SIMPLEFIN_TRANSFER_DAYS)
                    } else {
                        (5, 1)
                    };
                    let first = row
                        .date
                        .checked_sub_days(Days::new(before))
                        .unwrap_or(NaiveDate::MIN);
                    let last = row
                        .date
                        .checked_add_days(Days::new(after))
                        .unwrap_or(NaiveDate::MAX);
                    let claimed = &claimed;
                    let mut matches: Vec<_> = dates
                        .range(first..=last)
                        .flat_map(|(date, candidates)| {
                            let days = date.signed_duration_since(row.date).num_days();
                            candidates.iter().filter_map(move |candidate| {
                                ((candidate.transfer || (-5..=1).contains(&days))
                                    && !claimed.contains(&candidate.id))
                                .then_some((days.abs(), candidate.id))
                            })
                        })
                        .collect();
                    matches.sort_unstable();
                    candidates = matches.into_iter().map(|(_, id)| id).collect();
                }
                let chosen = match override_action {
                    Some(Action::Match { transaction }) if candidates.contains(transaction) => {
                        Some(*transaction)
                    }
                    Some(Action::Match { .. }) => return Err(ImportError::Decision(row.import_id)),
                    Some(Action::Add { .. }) => None,
                    _ => candidates.first().copied(),
                };
                ids.insert(row.import_id.clone());
                if let Some(id) = chosen {
                    claimed.insert(id);
                    Outcome::Matched(id)
                } else {
                    let category = match override_action {
                        Some(Action::Add {
                            category: Some(category),
                        }) => category.as_str(),
                        _ => UNCATEGORIZED,
                    };
                    Outcome::New(if account.kind == AccountKind::RevolvingDebt {
                        plan_card_purchase(
                            chart,
                            target,
                            category,
                            -row.amount.clone(),
                            &PurchaseSource::Free,
                            &row.description,
                        )?
                    } else {
                        PlannedTransaction {
                            description: row.description.clone(),
                            postings: vec![
                                (account.account.clone(), row.amount.clone()),
                                (AccountName::new(category), -row.amount.clone()),
                            ],
                        }
                    })
                }
            };
            Ok(PlannedRow {
                row,
                outcome,
                candidates,
            })
        })
        .collect()
}

/// Pure fund/reserve reallocations have no bank-feed cash effect.
fn cash_effect(
    chart: &Chart,
    tx: &Transaction,
    target: &AccountName,
    commodity: &str,
) -> Option<(Money, bool)> {
    let mut total = None;
    let mut external = false;
    let mut transfer = true;
    for p in &tx.postings {
        if p.kind != PostingKind::Real {
            continue;
        }
        // A priced exchange can have just one posting in the statement unit.
        if p.cost.as_ref().is_some_and(|cost| {
            p.amount.commodity == commodity || cost.amount.commodity == commodity
        }) {
            external = true;
        }
        if p.amount.commodity != commodity {
            continue;
        }
        let home = if &p.account == target {
            Some(target.clone())
        } else {
            chart.physical_home(p.account.as_str())
        };
        match home {
            Some(home) if &home == target => {
                let amount = &p.amount.money;
                total = Some(total.map_or_else(|| amount.clone(), |sum| sum + amount));
            }
            home => {
                external = true;
                transfer &= home
                    .as_ref()
                    .and_then(|home| chart.get(home.as_str()))
                    .is_some_and(|account| {
                        matches!(
                            account.kind,
                            AccountKind::Money | AccountKind::RevolvingDebt
                        )
                    });
            }
        }
    }
    total.filter(|_| external).map(|amount| (amount, transfer))
}
