<!--
SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>

SPDX-License-Identifier: CC-BY-SA-4.0
-->

# Kabacus

Double-entry bookkeeping from KDE, Android, a web interface or an MCP client. The books live in
a SQLite `.kabacus` file or PostgreSQL.

- `kabacus-service` provides shared reads, reports and validated writes
  over `kabacus-store` ([README](crates/kabacus-service/README.md)).
- `kabacus-server` serves the HTTP API and an MCP endpoint
  ([container image](container/README.md)).
- `apps/kabacus-ui` is the web interface the server hosts, with a Tauri
  desktop shell ([README](apps/kabacus-ui/README.md)).
- `kabacus-cli` provides local reports, atomic command scripts and stdio MCP.
- `kabacus-wasm` builds the shared SQLite store and service for the PWA.
- `kabacus-kde` is the Kirigami app ([README](crates/kabacus-kde/README.md)).
- `apps/kabacus-android` is the native Android app ([README](apps/kabacus-android/README.md)).
- `apps/kabacus-ios` is the native iPhone and iPad app ([README](apps/kabacus-ios/README.md)).

## Build and test

Everything runs in containers, so you only need podman:

    scripts/dev cargo test --workspace

Tests use synthetic books. Never point a development build at real ones.

## More

- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Design system: [design/README.md](design/README.md)
- Translations: [crates/kabacus-kde/README.md](crates/kabacus-kde/README.md)

## Licence

kabacus-server is AGPL-3.0-or-later; everything else, the libraries the
apps link included, is GPL-3.0-or-later.
Each file's licence is in its SPDX header or `REUSE.toml`; full texts are in
`LICENSES/`.
