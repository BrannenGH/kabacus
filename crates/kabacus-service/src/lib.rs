// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! Shared reads, reports and validated writes over a book store.

/// The version of the whole app: `KABACUS_VERSION` when the build sets it
/// (scripts/package-version), else the crate's.
pub const VERSION: &str = kabacus_ledger::VERSION;

pub mod account_edit;
pub mod ai;
pub mod bank_import;
pub mod batch;
pub mod books;
pub mod cache;
pub mod caller;
pub mod commands;
pub mod diff;
pub mod error;
pub mod import;
pub mod ops;
pub mod reports;
pub mod search;
pub mod service;
pub mod settle;
pub mod simplefin;
pub mod skills;
pub mod split;
pub mod state;
pub mod tools;

pub use state::Service;

pub mod catalog;
pub mod dispatch;
pub mod local;

pub mod script;

pub mod setup;

pub mod recurring;
pub mod reserves;
