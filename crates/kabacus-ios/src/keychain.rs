// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

use kabacus_kde::secrets::{SecretAccount, SecretStore, StoreFuture};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};

const SERVICE: &str = "me.hallb.kabacus.refresh-token";
const ITEM_NOT_FOUND: i32 = -25300;

pub struct Keychain;

fn key(account: &SecretAccount) -> String {
    serde_json::json!([account.server, account.issuer]).to_string()
}

impl SecretStore for Keychain {
    fn load<'a>(&'a self, account: &'a SecretAccount) -> StoreFuture<'a, Option<String>> {
        Box::pin(async move {
            match get_generic_password(SERVICE, &key(account)) {
                Ok(bytes) => String::from_utf8(bytes)
                    .map(Some)
                    .map_err(|e| e.to_string()),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(None),
                Err(error) => Err(error.to_string()),
            }
        })
    }

    fn save<'a>(&'a self, account: &'a SecretAccount, secret: &'a str) -> StoreFuture<'a, ()> {
        Box::pin(async move {
            set_generic_password(SERVICE, &key(account), secret.as_bytes())
                .map_err(|error| error.to_string())
        })
    }

    fn clear<'a>(&'a self, account: &'a SecretAccount) -> StoreFuture<'a, ()> {
        Box::pin(async move {
            match delete_generic_password(SERVICE, &key(account)) {
                Ok(()) => Ok(()),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(()),
                Err(error) => Err(error.to_string()),
            }
        })
    }
}
