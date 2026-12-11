// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: CC0-1.0

plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.2.21"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21"
}

android {
    namespace = "me.hallb.kabacus"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "me.hallb.kabacus"
        minSdk = 28
        targetSdk = 36
        versionCode = providers.environmentVariable("KABACUS_VERSION_CODE").orNull?.toInt() ?: 1
        versionName = providers.environmentVariable("KABACUS_VERSION").getOrElse("0.2.0")
        ndk.abiFilters += listOf("arm64-v8a", "x86_64")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    buildFeatures.compose = true
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

val repository = rootProject.projectDir.resolve("../..")
val rustLibraries = layout.buildDirectory.dir("rust-jni")
val buildRust by tasks.registering(Exec::class) {
    workingDir(repository)
    inputs.files(fileTree(repository.resolve("crates")) {
        include("**/*.rs", "**/Cargo.toml")
        exclude("**/target/**")
    }, repository.resolve("Cargo.toml"), repository.resolve("Cargo.lock"),
        rootProject.file("build-rust"))
    outputs.dir(rustLibraries)
    doFirst {
        environment("ANDROID_NDK_HOME", android.ndkDirectory.absolutePath)
        commandLine("bash", rootProject.file("build-rust"), rustLibraries.get().asFile)
    }
}

android.sourceSets.getByName("main").jniLibs.srcDir(rustLibraries)
tasks.named("preBuild") { dependsOn(buildRust) }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.11.00"))
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation(platform("androidx.compose:compose-bom:2025.11.00"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test:runner:1.7.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
