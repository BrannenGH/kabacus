// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{ClientError, KabacusClient};
use base64::prelude::*;
pub use kabacus_core::deployment::Deployment;
use std::ffi::OsString;
use std::path::PathBuf;

pub const AUTH_REQUIRED: &str = "This server doesn't use sign-in (authentication is off)";
pub const CONNECTION_LOCKED: &str = "The deployment fixes the server address";
pub const FILE_VARIABLE: &str = "KABACUS_DEPLOYMENT_FILE";

/// The app's deployment profile, read when it starts: `--deployment PATH`,
/// then `$KABACUS_DEPLOYMENT_FILE`, then `deployment.json` in the app's
/// configuration directory. No profile means the ordinary app.
pub fn for_app() -> Result<Option<Deployment>, String> {
    let (path, required) =
        match locate(std::env::args_os().skip(1), std::env::var_os(FILE_VARIABLE)) {
            Some(path) => (path, true),
            None => match config_dir() {
                Some(dir) => (dir.join("kabacus").join("deployment.json"), false),
                None => return Ok(None),
            },
        };
    if !required && !path.exists() {
        return Ok(None);
    }
    Deployment::load(&path).map(Some)
}

/// An explicitly named profile: the command-line flag wins over the variable.
fn locate(mut args: impl Iterator<Item = OsString>, variable: Option<OsString>) -> Option<PathBuf> {
    while let Some(arg) = args.next() {
        if arg == "--deployment" {
            return args.next().map(PathBuf::from);
        }
        if let Some(path) = arg.to_str().and_then(|a| a.strip_prefix("--deployment=")) {
            return Some(path.into());
        }
    }
    variable.filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn config_dir() -> Option<PathBuf> {
    let var = |name| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    if cfg!(windows) {
        var("APPDATA")
    } else if cfg!(target_os = "macos") {
        var("HOME").map(|home| home.join("Library/Application Support"))
    } else {
        var("XDG_CONFIG_HOME").or_else(|| var("HOME").map(|home| home.join(".config")))
    }
}

pub fn connect(deployment: &Deployment) -> Result<KabacusClient, ClientError> {
    KabacusClient::connect_https_inner(deployment.server.clone(), None, true)
}

pub fn workspace_filename(deployment: &Deployment) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, deployment.server.as_bytes());
    format!(
        "kabacus-windows-{}.json",
        BASE64_URL_SAFE_NO_PAD.encode(digest)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> impl Iterator<Item = OsString> {
        list.iter()
            .map(OsString::from)
            .collect::<Vec<_>>()
            .into_iter()
    }

    #[test]
    fn the_flag_wins_over_the_variable_and_the_config_directory() {
        let variable = Some(OsString::from("/etc/cedar/deployment.json"));
        assert_eq!(
            locate(
                args(&[
                    "household.kabacus",
                    "--deployment",
                    "/opt/cedar/profile.json"
                ]),
                variable.clone()
            ),
            Some("/opt/cedar/profile.json".into())
        );
        assert_eq!(
            locate(
                args(&["--deployment=/opt/cedar/profile.json"]),
                variable.clone()
            ),
            Some("/opt/cedar/profile.json".into())
        );
        assert_eq!(
            locate(args(&["household.kabacus"]), variable),
            Some("/etc/cedar/deployment.json".into())
        );
        assert_eq!(locate(args(&[]), Some(OsString::new())), None);
        assert_eq!(locate(args(&[]), None), None);
    }

    #[test]
    fn a_named_profile_is_read_at_runtime() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deployment.json");
        std::fs::write(
            &path,
            r#"{"server":"https://books.cedar.example/","name":"Cedar Books"}"#,
        )
        .unwrap();
        let deployment = Deployment::load(&path).unwrap();
        assert_eq!(deployment.server, "https://books.cedar.example");
        assert!(Deployment::load(&dir.path().join("missing.json")).is_err());
    }

    #[tokio::test]
    async fn deployment_requires_a_session_before_requesting_books() {
        let deployment =
            Deployment::parse(r#"{"server":"https://books.cedar.example","name":"Cedar Books"}"#)
                .unwrap();
        let client = connect(&deployment).unwrap();
        assert!(matches!(
            client.list_accounts(None).await,
            Err(ClientError::SessionExpired(_))
        ));
    }
}
