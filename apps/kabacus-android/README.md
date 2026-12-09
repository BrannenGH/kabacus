<!-- SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me> -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Kabacus for Android

Jetpack Compose and Material 3 provide the Android interface. The JNI library
links the Qt-independent read models and write previews used by Kirigami.
The same Kabacus client opens a private SQLite book or connects to a server
over HTTPS. Android Keystore encrypts saved sign-in credentials.

## Build and test

Use JDK 21, Gradle 8.13, the Android SDK and a current stable Rust toolchain.
Set `ANDROID_HOME` to the SDK path and put `sdkmanager` on your path.

```sh
sdkmanager 'platforms;android-36' 'build-tools;36.0.0' 'ndk;28.2.13676358'
rustup target add aarch64-linux-android x86_64-linux-android
gradle -p apps/kabacus-android :app:assembleDebug
cargo test -p kabacus-android --locked
```

The debug APK is at `app/build/outputs/apk/debug/app-debug.apk`. It supports
Android 9 and up on ARM64 and x86-64. With a scratch emulator or device
connected, run `gradle -p apps/kabacus-android :app:connectedDebugAndroidTest`.

Android's document picker imports a private working copy of a `.kabacus`
file. Use **Save a copy** to export a consistent database snapshot after
editing. Test only with synthetic books.
