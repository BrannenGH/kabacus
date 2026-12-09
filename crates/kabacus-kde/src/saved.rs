// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! The screens' last replies, kept on disk so a restarted app shows the
//! books at once while it loads the current ones. One file per server or
//! books file in `$XDG_CACHE_HOME/kabacus/books`, readable only by the user.

use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

#[derive(serde::Serialize, serde::Deserialize)]
struct Saved {
    /// Replies from another version of the app may not suit its pages.
    app: String,
    replies: BTreeMap<String, String>,
}

/// Where the replies for `server_id` (`Settings::server_id`) are kept.
pub fn path(server_id: &str) -> PathBuf {
    let dir = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
        .unwrap_or_else(|| PathBuf::from("."));
    // A hash that changes with Rust only loses the saved copy.
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    server_id.hash(&mut hasher);
    dir.join(format!("kabacus/books/{:016x}.json", hasher.finish()))
}

/// The saved replies (`view|args`, reply), or none.
pub fn load(path: &Path) -> Vec<(String, String)> {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok())
        .filter(|saved| saved.app == env!("CARGO_PKG_VERSION"))
        .map(|saved| saved.replies.into_iter().collect())
        .unwrap_or_default()
}

/// Keep `replies`, replacing what was saved. A failure only costs the
/// saved copy, so it's logged and dropped.
pub fn save(path: &Path, replies: Vec<(String, String)>) {
    let saved = Saved {
        app: env!("CARGO_PKG_VERSION").into(),
        replies: replies.into_iter().collect(),
    };
    if let Err(e) = write(path, &serde_json::to_vec(&saved).unwrap_or_default()) {
        log::warn!("could not save the books for the next start: {}", e.kind());
    }
}

fn write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // Written aside and renamed, so a reader never sees half a file.
    let partial = path.with_extension("partial");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&partial)?.write_all(bytes)?;
    std::fs::rename(&partial, path)
}

/// Forget the saved replies (signed out).
pub fn remove(path: &Path) {
    let _ = std::fs::remove_file(path);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_come_back_until_they_are_removed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("kabacus/books/cedar.json");
        assert!(load(&file).is_empty());
        let replies = vec![
            ("accounts|{}".to_string(), r#"{"ok":[]}"#.to_string()),
            (
                "overview|{}".to_string(),
                r#"{"ok":{"cash":"4520.75"}}"#.to_string(),
            ),
        ];
        save(&file, replies.clone());
        assert_eq!(load(&file), replies);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0, "only the user may read the books");
        }
        remove(&file);
        assert!(load(&file).is_empty());
    }

    #[test]
    fn replies_from_another_version_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("maple.json");
        std::fs::write(&file, r#"{"app":"0.0.1","replies":{"overview|{}":"{}"}}"#).unwrap();
        assert!(load(&file).is_empty());
    }

    #[test]
    fn each_server_and_file_has_its_own_copy() {
        assert_ne!(
            path("https://books.cedar.example"),
            path("file:/srv/maple.kabacus")
        );
        assert_eq!(
            path("https://books.cedar.example"),
            path("https://books.cedar.example")
        );
    }
}
