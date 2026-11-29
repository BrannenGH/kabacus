// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{ClientError, KabacusClient};
use base64::prelude::*;
use reqwest::Url;
use serde::{Deserialize, Serialize};

pub const AUTH_REQUIRED: &str = "This server doesn't use sign-in (authentication is off)";
pub const CONNECTION_LOCKED: &str = "The deployment fixes the server address";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Deployment {
    pub server: String,
    pub name: String,
    #[serde(default)]
    pub logo: String,
    #[serde(default)]
    pub accent: String,
}

impl Deployment {
    pub fn for_app() -> Result<Option<Self>, String> {
        let embedded = include_str!(concat!(env!("OUT_DIR"), "/deployment.json"));
        if embedded == "null" && option_env!("KABACUS_DEPLOYMENT_FILE").is_none() {
            return std::env::var_os("KABACUS_DEPLOYMENT_FILE")
                .map(|path| {
                    let profile = std::fs::read_to_string(path)
                        .map_err(|_| "Couldn't read deployment profile")?;
                    Self::parse(&profile)
                })
                .transpose();
        }
        Self::parse(embedded).map(Some)
    }

    fn parse(text: &str) -> Result<Self, String> {
        let mut deployment: Self =
            serde_json::from_str(text).map_err(|e| format!("Invalid deployment profile: {e}"))?;
        let url = Url::parse(&deployment.server).map_err(|_| "Invalid deployment server")?;
        let origin = url.origin().ascii_serialization();
        if url.scheme() != "https"
            || (deployment.server != origin && deployment.server != format!("{origin}/"))
        {
            return Err("The deployment server must be an HTTPS origin".into());
        }
        deployment.server = origin;
        if deployment.name.trim().is_empty() || deployment.name.chars().any(char::is_control) {
            return Err("The deployment needs a display name".into());
        }
        if !deployment.logo.is_empty() {
            let bytes = deployment
                .logo
                .strip_prefix("data:image/png;base64,")
                .and_then(|data| BASE64_STANDARD.decode(data).ok());
            if !bytes.is_some_and(|data| {
                data.len() >= 24
                    && data.starts_with(b"\x89PNG\r\n\x1a\n")
                    && &data[12..16] == b"IHDR"
            }) {
                return Err("The deployment logo must be a PNG data URL".into());
            }
        }
        let accent = deployment.accent.as_bytes();
        if !accent.is_empty()
            && !(accent.len() == 7
                && accent[0] == b'#'
                && accent[1..].iter().all(u8::is_ascii_hexdigit))
        {
            return Err("The deployment accent must be a #RRGGBB color".into());
        }
        Ok(deployment)
    }

    pub fn connect(&self) -> Result<KabacusClient, ClientError> {
        KabacusClient::connect_https_inner(self.server.clone(), None, true)
    }

    pub fn workspace_filename(&self) -> String {
        let digest = ring::digest::digest(&ring::digest::SHA256, self.server.as_bytes());
        format!(
            "kabacus-windows-{}.json",
            BASE64_URL_SAFE_NO_PAD.encode(digest)
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deployment_validates_its_origin_and_branding() {
        let mut value = serde_json::json!({
            "server": "https://books.cedar.example:8443/",
            "name": "Cedar Books",
            "accent": "#30645A",
        });
        let deployment = Deployment::parse(&value.to_string()).unwrap();
        assert_eq!(deployment.server, "https://books.cedar.example:8443");
        assert_eq!(deployment.name, "Cedar Books");

        for (field, invalid) in [
            ("server", "http://books.cedar.example"),
            ("server", "https://books.cedar.example/ledger"),
            ("server", "https://maya@books.cedar.example"),
            ("server", "https://books.cedar.example/?returnTo=another"),
            ("logo", "https://assets.cedar.example/logo.png"),
            ("accent", "url(https://assets.cedar.example/accent)"),
            ("name", " "),
        ] {
            let original = std::mem::replace(&mut value[field], invalid.into());
            assert!(Deployment::parse(&value.to_string()).is_err(), "{field}");
            value[field] = original;
            if value[field].is_null() {
                value.as_object_mut().unwrap().remove(field);
            }
        }
        assert!(Deployment::parse("null").is_err());
    }

    #[tokio::test]
    async fn deployment_requires_a_session_before_requesting_books() {
        let deployment =
            Deployment::parse(r#"{"server":"https://books.cedar.example","name":"Cedar Books"}"#)
                .unwrap();
        let client = deployment.connect().unwrap();
        assert!(matches!(
            client.list_accounts(None).await,
            Err(ClientError::SessionExpired(_))
        ));
    }
}
