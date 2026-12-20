// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

use reqwest::Url;
use serde::Serialize;
use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DeepLink {
    pub server: String,
    pub page: &'static str,
    pub account: String,
    pub register: bool,
}

impl DeepLink {
    pub fn parse(value: &str) -> Option<Self> {
        let url = Url::parse(value).ok()?;
        if url.scheme() != "kabacus"
            || url.host_str() != Some("open")
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return None;
        }
        let page = match url.path() {
            "/overview" => "Overview",
            "/accounts" => "Register",
            "/reserves" => "Funds",
            "/credit" => "Cards",
            "/loans" => "Loans",
            "/people" => "People",
            "/reports" => "Reports",
            "/activity" => "Activity",
            "/recurring" => "Recurring",
            "/assistant" => "Assistant",
            "/settings" => "Settings",
            _ => return None,
        };
        let (mut server, mut account, mut register) = (None, String::new(), false);
        for (name, value) in url.query_pairs() {
            match name.as_ref() {
                "server" if server.is_none() => server = Url::parse(&value).ok(),
                "account" => account = value.into_owned(),
                "view" => register = value == "transactions",
                _ => {}
            }
        }
        let server = server?;
        let origin = server.origin().ascii_serialization();
        if server.scheme() != "https" || server.as_str().strip_suffix('/') != Some(&origin) {
            return None;
        }
        Some(Self {
            server: origin,
            page,
            register: page == "Register" && (register || !account.is_empty()),
            account,
        })
    }
}

pub fn books_argument(value: &str) -> Option<PathBuf> {
    if !value.ends_with(".kabacus") {
        return None;
    }
    if value.starts_with("file:") {
        return Url::parse(value).ok()?.to_file_path().ok();
    }
    if value.contains("://") {
        return None;
    }
    Some(value.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_known_views_on_an_https_origin() {
        let parse = DeepLink::parse;
        assert_eq!(
            parse("kabacus://open/accounts?account=assets%3Abank%3Achecking&server=https%3A%2F%2Fbooks.example.org"),
            Some(DeepLink {
                server: "https://books.example.org".into(),
                page: "Register",
                account: "assets:bank:checking".into(),
                register: true,
            }),
        );
        for bad in [
            "https://open/accounts?server=https%3A%2F%2Fbooks.example.org",
            "kabacus://other/accounts?server=https%3A%2F%2Fbooks.example.org",
            "kabacus://open/edit?server=https%3A%2F%2Fbooks.example.org",
            "kabacus://open/accounts?server=file%3A%2F%2F%2Fhousehold.kabacus",
            "kabacus://open/accounts?server=https%3A%2F%2Fbooks.example.org%2Fapp%2F",
        ] {
            assert_eq!(parse(bad), None);
        }
    }

    #[test]
    fn opens_book_paths_and_file_urls() {
        assert_eq!(
            books_argument("Cedar House.kabacus"),
            Some("Cedar House.kabacus".into())
        );
        assert!(books_argument("kabacus://open/accounts?account=household.kabacus").is_none());
        #[cfg(unix)]
        assert_eq!(
            books_argument("file:///tmp/Cedar%20House.kabacus"),
            Some("/tmp/Cedar House.kabacus".into()),
        );
    }
}
