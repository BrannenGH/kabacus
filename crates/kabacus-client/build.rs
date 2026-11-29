// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

fn main() {
    const KEY: &str = "KABACUS_DEPLOYMENT_FILE";
    println!("cargo::rerun-if-env-changed={KEY}");
    let profile = std::env::var_os(KEY).map_or_else(
        || "null".into(),
        |path| {
            println!(
                "cargo::rerun-if-changed={}",
                std::path::Path::new(&path).display()
            );
            std::fs::read_to_string(path).expect("read KABACUS_DEPLOYMENT_FILE")
        },
    );
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::fs::write(out.join("deployment.json"), profile).expect("embed deployment profile");
}
