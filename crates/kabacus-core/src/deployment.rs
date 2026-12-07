// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

//! The deployment profile: one server, its name, logo and accent. Read at
//! runtime by kabacus-server and the apps, and checked the same way by both.

use base64::prelude::*;
use serde::{Deserialize, Serialize};
use url::Url;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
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
    pub fn load(path: &std::path::Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|error| {
            format!(
                "Couldn't read deployment profile {}: {error}",
                path.display()
            )
        })?;
        Self::parse(&text)
    }

    pub fn parse(text: &str) -> Result<Self, String> {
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
        if !deployment.logo.is_empty() && deployment.logo_png().is_none() {
            return Err("The deployment logo must be a PNG data URL".into());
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

    /// The logo's PNG bytes and its width and height, from the IHDR chunk.
    pub fn logo_png(&self) -> Option<(Vec<u8>, u32, u32)> {
        let data = BASE64_STANDARD
            .decode(self.logo.strip_prefix("data:image/png;base64,")?)
            .ok()?;
        if data.len() < 24 || !data.starts_with(b"\x89PNG\r\n\x1a\n") || &data[12..16] != b"IHDR" {
            return None;
        }
        let size = |at: usize| u32::from_be_bytes(data[at..at + 4].try_into().unwrap());
        let (width, height) = (size(16), size(20));
        Some((data, width, height))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOGO: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVR4nGNgQAIGKVH/QZgBF6ChApgEOqaTAgCxET2hjnZxFgAAAABJRU5ErkJggg==";

    #[test]
    fn deployment_validates_its_origin_and_branding() {
        let mut value = serde_json::json!({
            "server": "https://books.cedar.example:8443/",
            "name": "Cedar Books",
            "logo": LOGO,
            "accent": "#30645A",
        });
        let deployment = Deployment::parse(&value.to_string()).unwrap();
        assert_eq!(deployment.server, "https://books.cedar.example:8443");
        assert_eq!(deployment.name, "Cedar Books");
        let (_, width, height) = deployment.logo_png().unwrap();
        assert_eq!((width, height), (8, 8));

        for (field, invalid) in [
            ("server", "http://books.cedar.example"),
            ("server", "https://books.cedar.example/ledger"),
            ("server", "https://maya@books.cedar.example"),
            ("server", "https://books.cedar.example/?returnTo=another"),
            ("logo", "https://assets.cedar.example/logo.png"),
            ("logo", "data:image/png;base64,R0lGODlhAQABAAAAACw="),
            ("accent", "url(https://assets.cedar.example/accent)"),
            ("name", " "),
        ] {
            let original = std::mem::replace(&mut value[field], invalid.into());
            assert!(Deployment::parse(&value.to_string()).is_err(), "{field}");
            value[field] = original;
        }
        value["support"] = "help@cedar.example".into();
        assert!(
            Deployment::parse(&value.to_string()).is_err(),
            "unknown key"
        );
        assert!(Deployment::parse("null").is_err());
    }
}
