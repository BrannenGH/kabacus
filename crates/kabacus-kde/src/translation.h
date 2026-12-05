/*
 * SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

#pragma once

// KI18n for the app (src/translation.rs): the catalog domain, i18n() and
// friends in QML, and lookups for the Rust side's i18n! macros.

#include <cstdint>
#include <vector>
#include <memory>

#include <QtCore/QByteArray>
#include <QtCore/QCoreApplication>
#include <QtCore/QProcess>
#include <QtCore/QString>
#include <QtCore/QStringList>
#include <QtCore/QVariantMap>
#include <QtDBus/QDBusConnection>
#include <QtDBus/QDBusConnectionInterface>
#include <QtDBus/QDBusMessage>
#include <QtDBus/QDBusServiceWatcher>
#include <QtDBus/QDBusVirtualObject>
#include <QtGui/QGuiApplication>
#include <QtWidgets/QApplication>
#include <QtQml/QQmlApplicationEngine>
#include <QtQml/QQmlContext>

#include <KLocalizedString>
// KF 6.8 replaced KLocalizedContext with KLocalizedQmlContext, in its own
// library; build.rs defines KABACUS_KI18N_QML when that library is there.
// Older KF6 (or a build without it) still has KLocalizedContext.
#ifdef KABACUS_KI18N_QML
#include <KLocalizedQmlContext>
#else
#include <KLocalizedContext>
#endif

#include "rust/cxx.h"

// Before any lookup and before QML loads: everything the app shows is in
// the "kabacus" catalog (share/locale/<lang>/LC_MESSAGES/kabacus.mo).
inline void kabacus_set_domain()
{
    KLocalizedString::setApplicationDomain(QByteArrayLiteral("kabacus"));
}

// Mirrors the app for a language written right to left (translation.rs
// decides from the catalog). Kirigami's windows turn on LayoutMirroring
// from this, so layouts, alignment and the drawers all flip.
inline void kabacus_set_right_to_left(bool right_to_left)
{
    QGuiApplication::setLayoutDirection(right_to_left ? Qt::RightToLeft : Qt::LeftToRight);
}

// Shared by every window, including windows created later by QML.
inline void kabacus_setup_menu_state(QQmlApplicationEngine &engine)
{
    auto *state = engine.singletonInstance<QObject *>("me.hallb.kabacus", "WindowManager");
    Q_ASSERT(state);
    const auto bus = QDBusConnection::sessionBus();
    const auto service = QStringLiteral("com.canonical.AppMenu.Registrar");
    auto *watcher = new QDBusServiceWatcher(service, bus,
        QDBusServiceWatcher::WatchForOwnerChange, state);
    const auto update = [state, bus, service]() {
        const bool available = !qEnvironmentVariableIsSet("KDE_NO_GLOBAL_MENU")
            && bus.isConnected() && bus.interface()
            && bus.interface()->isServiceRegistered(service);
        state->setProperty("globalMenuAvailable", available);
    };
    QObject::connect(watcher, &QDBusServiceWatcher::serviceOwnerChanged, state, update);
    update();
}

// The helper process calls this. Declared by the cxx bridge.
::rust::String kabacus_panel_snapshot() noexcept;

inline bool kabacus_claim_panel(QDBusConnectionInterface::ServiceQueueOptions queue,
                                QDBusConnectionInterface::ServiceReplacementOptions replacement)
{
    auto *iface = QDBusConnection::sessionBus().interface();
    if (!iface) return false;
    return iface->registerService(QStringLiteral("me.hallb.kabacus.Panel"), queue, replacement).isValid();
}

class KabacusPanel : public QDBusVirtualObject
{
public:
    explicit KabacusPanel(QObject *state) : QDBusVirtualObject(state), state(state)
    {
        auto bus = QDBusConnection::sessionBus();
        // Take the name from the helper, and don't let the helper take it back.
        const bool claimed = kabacus_claim_panel(QDBusConnectionInterface::ReplaceExistingService,
                                                  QDBusConnectionInterface::DontAllowReplacement);
        if (claimed)
            bus.registerVirtualObject(QStringLiteral("/Panel"), this);
    }

    QString introspect(const QString &) const override
    {
        return QStringLiteral(
            "<interface name='me.hallb.kabacus.Panel'>"
            "<method name='Snapshot'><arg type='s' direction='out'/></method>"
            "</interface>");
    }

    bool handleMessage(const QDBusMessage &message, const QDBusConnection &bus) override
    {
        if (message.interface() != QStringLiteral("me.hallb.kabacus.Panel")
            || message.member() != QStringLiteral("Snapshot") || !message.arguments().isEmpty()) {
            return false;
        }
        QString snapshot;
        if (!QMetaObject::invokeMethod(state, "panelSnapshot", Q_RETURN_ARG(QString, snapshot))) {
            return false;
        }
        return bus.send(message.createReply(snapshot));
    }

private:
    QObject *state;
};

// Keeps me.hallb.kabacus.Panel after the window process is gone, queued
// behind the window while it runs. A second helper exits.
class KabacusPanelHelper : public QDBusVirtualObject
{
public:
    explicit KabacusPanelHelper(QObject *parent) : QDBusVirtualObject(parent)
    {
        auto bus = QDBusConnection::sessionBus();
        auto *iface = bus.interface();
        if (!iface) return;
        // A newer app replaces this helper so the snapshot follows that
        // app's books after it exits.
        const auto helper = iface->registerService(QStringLiteral("me.hallb.kabacus.PanelHelper"),
                                                    QDBusConnectionInterface::ReplaceExistingService,
                                                    QDBusConnectionInterface::AllowReplacement);
        if (!helper.isValid()) {
            QMetaObject::invokeMethod(QCoreApplication::instance(), "quit", Qt::QueuedConnection);
            return;
        }
        bus.registerVirtualObject(QStringLiteral("/Panel"), this);
        claim();
        auto *watcher = new QDBusServiceWatcher(QStringLiteral("me.hallb.kabacus.Panel"), bus,
                                                QDBusServiceWatcher::WatchForOwnerChange, this);
        QObject::connect(watcher, &QDBusServiceWatcher::serviceOwnerChanged, this,
                         [this](const QString &, const QString &, const QString &newOwner) {
                             if (newOwner != QDBusConnection::sessionBus().baseService())
                                 claim();
                         });
        auto *replaced = new QDBusServiceWatcher(QStringLiteral("me.hallb.kabacus.PanelHelper"), bus,
                                                 QDBusServiceWatcher::WatchForOwnerChange, this);
        QObject::connect(replaced, &QDBusServiceWatcher::serviceOwnerChanged, this,
                         [](const QString &, const QString &, const QString &newOwner) {
                             if (newOwner != QDBusConnection::sessionBus().baseService())
                                 QCoreApplication::quit();
                         });
    }

    QString introspect(const QString &) const override
    {
        return QStringLiteral(
            "<interface name='me.hallb.kabacus.Panel'>"
            "<method name='Snapshot'><arg type='s' direction='out'/></method>"
            "</interface>");
    }

    bool handleMessage(const QDBusMessage &message, const QDBusConnection &bus) override
    {
        if (message.interface() != QStringLiteral("me.hallb.kabacus.Panel")
            || message.member() != QStringLiteral("Snapshot") || !message.arguments().isEmpty()) {
            return false;
        }
        const rust::String snapshot = kabacus_panel_snapshot();
        return bus.send(message.createReply(
            QString::fromUtf8(snapshot.data(), qsizetype(snapshot.size()))));
    }

    void claim()
    {
        kabacus_claim_panel(QDBusConnectionInterface::QueueService,
                            QDBusConnectionInterface::AllowReplacement);
    }
};

inline void kabacus_serve_panel()
{
    new KabacusPanelHelper(QCoreApplication::instance());
}

// One helper per session, started with the window so it is already queued
// when the window exits (including a kill, which runs no close handler).
inline void kabacus_ensure_panel_helper()
{
    auto bus = QDBusConnection::sessionBus();
    if (!bus.isConnected() || !bus.interface()) return;
    QProcess::startDetached(QCoreApplication::applicationFilePath(), {QStringLiteral("--panel")});
}

inline void kabacus_notify(rust::Str title, rust::Str body)
{
    auto bus = QDBusConnection::sessionBus();
    if (!bus.isConnected()) return;
    auto message = QDBusMessage::createMethodCall(
        QStringLiteral("org.freedesktop.Notifications"),
        QStringLiteral("/org/freedesktop/Notifications"),
        QStringLiteral("org.freedesktop.Notifications"),
        QStringLiteral("Notify"));
    message << QStringLiteral("Kabacus")
            << quint32(0)
            << QStringLiteral("kabacus")
            << QString::fromUtf8(title.data(), qsizetype(title.size()))
            << QString::fromUtf8(body.data(), qsizetype(body.size()))
            << QStringList()
            << QVariantMap()
            << qint32(5000);
    bus.call(message, QDBus::NoBlock);
}

// Gives QML i18n(), i18nc(), i18np() and i18ncp().
inline void kabacus_setup_qml(QQmlApplicationEngine &engine)
{
#ifdef KABACUS_KI18N_QML
    auto *context = new KLocalizedQmlContext(&engine);
#else
    auto *context = new KLocalizedContext(&engine);
#endif
    engine.rootContext()->setContextObject(context);
    kabacus_setup_menu_state(engine);
    new KabacusPanel(engine.singletonInstance<QObject *>("me.hallb.kabacus", "WindowManager"));
    kabacus_ensure_panel_helper();
}

inline QByteArray kabacus_bytes(rust::Str text)
{
    return QByteArray(text.data(), qsizetype(text.size()));
}

// One lookup for the Rust macros (crate::i18n::Translator): the count
// (when plural) is %1, then the arguments in order. KI18n's lookups are
// thread-safe, and the screens are built on the tokio runtime's threads.
inline rust::String kabacus_translate(rust::Str context, rust::Str singular, rust::Str plural,
                                      bool has_count, std::int64_t count,
                                      rust::Slice<const rust::String> args)
{
    // KLocalizedString keeps copies, but these must outlive the
    // ki18n*() calls, which take C strings.
    const QByteArray c = kabacus_bytes(context);
    const QByteArray s = kabacus_bytes(singular);
    const QByteArray p = kabacus_bytes(plural);
    KLocalizedString text;
    if (has_count) {
        text = c.isEmpty() ? ki18np(s.constData(), p.constData())
                           : ki18ncp(c.constData(), s.constData(), p.constData());
        text = text.subs(qlonglong(count));
    } else {
        text = c.isEmpty() ? ki18n(s.constData()) : ki18nc(c.constData(), s.constData());
    }
    for (const rust::String &arg : args) {
        text = text.subs(QString::fromUtf8(arg.data(), qsizetype(arg.size())));
    }
    const QByteArray out = text.toString().toUtf8();
    return rust::String(out.constData(), std::size_t(out.size()));
}

// Qt Labs Platform uses widgets for native menus outside Plasma.
inline std::unique_ptr<QGuiApplication> kabacus_application(const rust::Slice<const rust::String> args)
{
    static std::vector<QByteArray> storage;
    static std::vector<char*> argv;
    for (const auto &arg : args) storage.emplace_back(arg.data(), static_cast<int>(arg.size()));
    for (auto &arg : storage) argv.push_back(arg.data());
    static int argc = static_cast<int>(argv.size());
    argv.push_back(nullptr);
    return std::make_unique<QApplication>(argc, argv.data());
}
