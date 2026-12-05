// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! `kabacus`: the Kirigami app for local and remote books.

use cxx_qt_lib::{QQmlApplicationEngine, QString, QUrl};

// The library holds the bridge and QML module; without a reference rustc
// wouldn't link it (and its Qt initializers) into the binary.
extern crate kabacus_kde;

fn main() {
    if std::env::args().any(|arg| arg == "--panel") {
        cxx_qt::init_crate!(kabacus_kde);
        kabacus_kde::logging::init();
        let mut app = kabacus_kde::translation::application();
        kabacus_kde::translation::init();
        kabacus_kde::translation::serve_panel();
        if let Some(app) = app.as_mut() {
            app.exec();
        }
        return;
    }

    if std::env::args().nth(1).as_deref() == Some("cli") {
        let cli = if cfg!(windows) {
            "kabacus-cli.exe"
        } else {
            "kabacus-cli"
        };
        let sibling = std::env::current_exe().ok().map(|p| p.with_file_name(cli));
        let program = sibling
            .filter(|p| p.is_file())
            .unwrap_or_else(|| cli.into());
        match std::process::Command::new(program)
            .args(std::env::args().skip(2))
            .status()
        {
            Ok(status) => std::process::exit(status.code().unwrap_or(1)),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
    }

    cxx_qt::init_crate!(kabacus_kde);
    kabacus_kde::logging::init();
    log::debug!("starting desktop");
    let deployment = kabacus_kde::bridge::app_deployment().unwrap_or_else(|error| {
        log::error!("desktop startup failed: load deployment profile ({error})");
        std::process::exit(1);
    });
    let mut app = kabacus_kde::translation::application();
    if let Some(mut app) = app.as_mut() {
        // Matches the desktop entry's StartupWMClass; the binary, the
        // package and the settings file are lowercase, the name people
        // see is capitalized, as KDE apps' are.
        app.as_mut().set_application_name(&QString::from("kabacus"));
        app.as_mut().set_application_display_name(&QString::from(
            deployment.map_or("Kabacus", |profile| profile.name.as_str()),
        ));
        if deployment.is_some() {
            if let Ok(executable) = std::env::current_exe() {
                if let Some(name) = executable.file_name().and_then(|name| name.to_str()) {
                    cxx_qt_lib::QGuiApplication::set_desktop_file_name(&QString::from(name));
                }
            }
        }
        app.set_organization_domain(&QString::from("hallb.me"));
    }
    kabacus_kde::translation::init();
    let mut engine = QQmlApplicationEngine::new();
    if let Some(mut engine) = engine.as_mut() {
        kabacus_kde::translation::setup_qml(engine.as_mut());
        let _created = engine.as_mut().on_object_created(|_, object, _| {
            if object.is_null() {
                log::error!("desktop startup failed: create window");
            } else {
                log::info!("desktop ready");
            }
        });
        engine.load(&QUrl::from("qrc:/qt/qml/me/hallb/kabacus/qml/Main.qml"));
    }
    if let Some(app) = app.as_mut() {
        app.exec();
    }
}
