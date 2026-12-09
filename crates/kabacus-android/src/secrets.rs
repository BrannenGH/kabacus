// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

use jni::{
    objects::{GlobalRef, JObject, JString, JValue},
    JNIEnv, JavaVM,
};
use kabacus_kde::secrets::{SecretAccount, SecretStore, StoreFuture};

pub struct AndroidSecrets {
    vm: JavaVM,
    store: GlobalRef,
}

impl AndroidSecrets {
    pub fn new(env: &JNIEnv, store: JObject) -> jni::errors::Result<Self> {
        Ok(Self {
            vm: env.get_java_vm()?,
            store: env.new_global_ref(store)?,
        })
    }

    fn access(
        &self,
        account: &SecretAccount,
        operation: &str,
        secret: &str,
    ) -> Result<Option<String>, String> {
        let mut env = self.vm.attach_current_thread().map_err(|e| e.to_string())?;
        let result = (|| -> jni::errors::Result<Option<String>> {
            env.with_local_frame(8, |env| {
                let key = env.new_string(format!("{}\n{}", account.server, account.issuer))?;
                let secret = env.new_string(secret)?;
                let operation = env.new_string(operation)?;
                let reply = env.call_method(
                    self.store.as_obj(), "access",
                    "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;",
                    &[JValue::Object(&key), JValue::Object(&operation), JValue::Object(&secret)],
                )?.l()?;
                if reply.is_null() {
                    Ok(None)
                } else {
                    let reply = JString::from(reply);
                    let text = env.get_string(&reply)?.into();
                    Ok(Some(text))
                }
            })
        })();
        if result.is_err() {
            let _ = env.exception_clear();
        }
        result.map_err(|_| "Android Keystore could not access the sign-in.".into())
    }
}

impl SecretStore for AndroidSecrets {
    fn load<'a>(&'a self, account: &'a SecretAccount) -> StoreFuture<'a, Option<String>> {
        Box::pin(async move { self.access(account, "load", "") })
    }

    fn save<'a>(&'a self, account: &'a SecretAccount, secret: &'a str) -> StoreFuture<'a, ()> {
        Box::pin(async move { self.access(account, "save", secret).map(|_| ()) })
    }

    fn clear<'a>(&'a self, account: &'a SecretAccount) -> StoreFuture<'a, ()> {
        Box::pin(async move { self.access(account, "clear", "").map(|_| ()) })
    }
}
