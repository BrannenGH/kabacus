<!-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me> -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Kabacus for iOS

SwiftUI provides the iPhone and iPad interface. `kabacus-ios` exposes a
small C interface to the Rust session shared with Android. Both apps use
KDE's Qt-independent views and write previews over `kabacus-client`.
Credentials from OAuth discovery and PKCE sign-in are saved in Keychain.
The existing provider configuration needs to allow loopback redirects.

## Build and test

Use macOS with Xcode 16 or later, XcodeGen, and the stable Rust toolchain.

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
cd apps/kabacus-ios
xcodegen generate
open Kabacus.xcodeproj
```

Select an iPhone or iPad simulator and run the Kabacus scheme. The deployment
target is iOS 17. For a physical device select your development team in Xcode
and use a bundle identifier available to that team.

Run the smoke test on a scratch simulator via Product → Test, or use:

```sh
xcodebuild test -project Kabacus.xcodeproj -scheme Kabacus \
  -destination 'platform=iOS Simulator,name=iPhone 16' CODE_SIGNING_ALLOWED=NO
```

From the repository root, `cargo test --locked -p kabacus-ios -p kabacus-mobile`
checks the bridge and shared engine without Xcode. Use synthetic books.

Files imports a private working copy of an existing `.kabacus` file. To
export a consistent snapshot use **Settings → Save a copy → Export book copy**.
