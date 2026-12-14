// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

#[cfg(target_os = "ios")]
mod keychain;

use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};

/// # Safety
/// Input must point to a readable, NUL-terminated string for the call.
#[no_mangle]
pub unsafe extern "C" fn kabacus_exchange(input: *const c_char) -> *mut c_char {
    let reply = std::panic::catch_unwind(|| {
        if input.is_null() {
            return json!({"error": "Missing request."});
        }
        let bytes = unsafe { CStr::from_ptr(input) }.to_bytes();
        match serde_json::from_slice::<Value>(bytes) {
            Ok(request) => {
                #[cfg(target_os = "ios")]
                let store = (request["op"] == "connect").then(|| {
                    std::sync::Arc::new(keychain::Keychain)
                        as std::sync::Arc<dyn kabacus_kde::secrets::SecretStore>
                });
                #[cfg(not(target_os = "ios"))]
                let store = None;
                kabacus_mobile::exchange(request, store)
            }
            Err(_) => json!({"error": "Invalid request."}),
        }
    })
    .unwrap_or_else(|_| json!({"error": "Kabacus could not complete the operation."}));
    CString::new(reply.to_string()).map_or(std::ptr::null_mut(), CString::into_raw)
}

/// # Safety
/// Reply must be null or an allocation returned by kabacus_exchange, freed once.
#[no_mangle]
pub unsafe extern "C" fn kabacus_free_reply(reply: *mut c_char) {
    if !reply.is_null() {
        drop(unsafe { CString::from_raw(reply) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_input_returns_an_owned_error() {
        let reply = unsafe { kabacus_exchange(c"broken".as_ptr()) };
        assert_eq!(
            unsafe { CStr::from_ptr(reply) }.to_str().unwrap(),
            r#"{"error":"Invalid request."}"#
        );
        unsafe { kabacus_free_reply(reply) };
    }
}
