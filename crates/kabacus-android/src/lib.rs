// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

mod secrets;

use jni::{
    objects::{JByteArray, JObject},
    sys::jbyteArray,
    JNIEnv,
};
use kabacus_kde::secrets::SecretStore;
use serde_json::{json, Value};
use std::sync::Arc;

#[no_mangle]
extern "system" fn Java_me_hallb_kabacus_NativeBooks_exchange(
    env: JNIEnv,
    _: JObject,
    input: JByteArray,
    secret_store: JObject,
) -> jbyteArray {
    let reply =
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> anyhow::Result<Value> {
            let bytes = env.convert_byte_array(input)?;
            let request: Value = serde_json::from_slice(&bytes)?;
            let store = if request["op"] == "connect" {
                Some(Arc::new(secrets::AndroidSecrets::new(&env, secret_store)?)
                    as Arc<dyn SecretStore>)
            } else {
                None
            };
            Ok(kabacus_mobile::exchange(request, store))
        }));
    let envelope = match reply {
        Ok(Ok(value)) => value,
        Ok(Err(error)) => json!({ "error": error.to_string() }),
        Err(_) => json!({ "error": "Kabacus could not complete the operation." }),
    };
    env.byte_array_from_slice(envelope.to_string().as_bytes())
        .map(JByteArray::into_raw)
        .unwrap_or(std::ptr::null_mut())
}
