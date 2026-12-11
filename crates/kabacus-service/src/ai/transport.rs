// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

use super::problem;
use crate::error::Error;
use serde_json::Value;
use std::future::Future;
use std::pin::Pin;
use url::Url;

const RESPONSE_LIMIT: usize = 4 * 1024 * 1024;

/// One chat completions request.
pub struct Request {
    pub url: Url,
    pub key: Option<String>,
    pub body: Value,
    /// A member's own endpoint on a server: public HTTPS addresses only.
    pub public_only: bool,
}

#[cfg(not(target_arch = "wasm32"))]
pub type Reply<'a> = Pin<Box<dyn Future<Output = Result<Value, Error>> + Send + 'a>>;
#[cfg(target_arch = "wasm32")]
pub type Reply<'a> = Pin<Box<dyn Future<Output = Result<Value, Error>> + 'a>>;

/// Takes each piece of a streamed reply as it arrives.
#[cfg(not(target_arch = "wasm32"))]
pub type Sink<'a> = dyn Fn(&[u8]) + Send + Sync + 'a;
#[cfg(target_arch = "wasm32")]
pub type Sink<'a> = dyn Fn(&[u8]) + 'a;

/// `None` when the reply came as server-sent events (given to the sink),
/// or the reply's JSON when the service ignored `"stream": true`.
#[cfg(not(target_arch = "wasm32"))]
pub type Streamed<'a> = Pin<Box<dyn Future<Output = Result<Option<Value>, Error>> + Send + 'a>>;
#[cfg(target_arch = "wasm32")]
pub type Streamed<'a> = Pin<Box<dyn Future<Output = Result<Option<Value>, Error>> + 'a>>;

#[cfg(not(target_arch = "wasm32"))]
pub trait Transport: Send + Sync {
    fn send(&self, request: Request) -> Reply<'_>;
    /// Sends a request with `"stream": true` in its body.
    fn stream<'a>(&'a self, request: Request, sink: &'a Sink<'a>) -> Streamed<'a>;
}

#[cfg(target_arch = "wasm32")]
pub trait Transport {
    fn send(&self, request: Request) -> Reply<'_>;
    /// Sends a request with `"stream": true` in its body.
    fn stream<'a>(&'a self, request: Request, sink: &'a Sink<'a>) -> Streamed<'a>;
}

fn is_event_stream(content_type: &str) -> bool {
    content_type
        .to_ascii_lowercase()
        .starts_with("text/event-stream")
}

fn network() -> Error {
    problem("ai_network", "Couldn't reach the AI service")
}

/// The reply's JSON, or the error its status means.
fn reply(status: u16, body: &[u8]) -> Result<Value, Error> {
    match status {
        200..=299 => serde_json::from_slice(body).map_err(|_| unreadable()),
        401 | 403 => Err(problem("ai_key", "The AI service refused the API key")),
        404 => Err(problem(
            "ai_model",
            "Check the address and the model of the AI service",
        )),
        429 => Err(problem(
            "ai_busy",
            "The AI service is busy or over its limit. Try again later.",
        )),
        _ => Err(problem("ai_service", "The AI service returned an error")),
    }
}

pub(crate) fn unreadable() -> Error {
    problem(
        "ai_reply",
        "The AI service sent a reply that Kabacus cannot read",
    )
}

pub struct Http;

#[cfg(not(target_arch = "wasm32"))]
async fn post(request: Request) -> Result<reqwest::Response, Error> {
    use crate::simplefin::transport::public_ip;
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(120));
    if request.public_only {
        // Pin the checked addresses, as for SimpleFIN, so DNS can't
        // turn a member's endpoint into a request to the server's network.
        builder = builder.https_only(true).no_proxy();
        if request.url.domain().is_some() {
            let host = request.url.host_str().ok_or_else(network)?;
            let port = request.url.port_or_known_default().ok_or_else(network)?;
            let addresses: Vec<_> = tokio::net::lookup_host((host, port))
                .await
                .map_err(|_| network())?
                .collect();
            if addresses.is_empty() || addresses.iter().any(|address| !public_ip(address.ip())) {
                return Err(super::public_url_problem());
            }
            builder = builder.resolve_to_addrs(host, &addresses);
        }
    }
    let client = builder.build().map_err(|_| network())?;
    let mut send = client
        .post(request.url)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(serde_json::to_vec(&request.body).map_err(|e| Error::Internal(e.into()))?);
    if let Some(key) = request.key {
        send = send.bearer_auth(key);
    }
    send.send().await.map_err(|_| network())
}

/// The whole body, up to the limit.
#[cfg(not(target_arch = "wasm32"))]
async fn read_all(response: &mut reqwest::Response) -> Result<Vec<u8>, Error> {
    let mut body = Vec::new();
    while let Some(bytes) = response.chunk().await.map_err(|_| network())? {
        if body.len().saturating_add(bytes.len()) > RESPONSE_LIMIT {
            return Err(unreadable());
        }
        body.extend_from_slice(&bytes);
    }
    Ok(body)
}

#[cfg(not(target_arch = "wasm32"))]
impl Transport for Http {
    fn send(&self, request: Request) -> Reply<'_> {
        Box::pin(async move {
            let mut response = post(request).await?;
            let status = response.status().as_u16();
            let body = read_all(&mut response).await?;
            reply(status, &body)
        })
    }

    fn stream<'a>(&'a self, request: Request, sink: &'a Sink<'a>) -> Streamed<'a> {
        Box::pin(async move {
            let mut response = post(request).await?;
            let status = response.status().as_u16();
            let events = response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(is_event_stream);
            if !(200..300).contains(&status) || !events {
                let body = read_all(&mut response).await?;
                return reply(status, &body).map(Some);
            }
            let mut total = 0usize;
            while let Some(bytes) = response.chunk().await.map_err(|_| network())? {
                total = total.saturating_add(bytes.len());
                if total > RESPONSE_LIMIT {
                    return Err(unreadable());
                }
                sink(&bytes);
            }
            Ok(None)
        })
    }
}

#[cfg(target_arch = "wasm32")]
async fn post(request: Request) -> Result<web_sys::Response, Error> {
    use wasm_bindgen::JsCast;
    use wasm_bindgen_futures::JsFuture;
    use web_sys::{RequestCredentials, RequestInit, RequestMode, RequestRedirect};
    let options = RequestInit::new();
    options.set_method("POST");
    options.set_mode(RequestMode::Cors);
    options.set_credentials(RequestCredentials::Omit);
    options.set_redirect(RequestRedirect::Error);
    let body = serde_json::to_string(&request.body).map_err(|e| Error::Internal(e.into()))?;
    options.set_body(&wasm_bindgen::JsValue::from_str(&body));
    let outbound = web_sys::Request::new_with_str_and_init(request.url.as_str(), &options)
        .map_err(|_| network())?;
    let headers = outbound.headers();
    headers
        .set("Content-Type", "application/json")
        .map_err(|_| network())?;
    if let Some(key) = request.key {
        headers
            .set("Authorization", &format!("Bearer {key}"))
            .map_err(|_| network())?;
    }
    let window = web_sys::window().ok_or_else(network)?;
    JsFuture::from(window.fetch_with_request(&outbound))
        .await
        .map_err(|_| network())?
        .dyn_into()
        .map_err(|_| network())
}

#[cfg(target_arch = "wasm32")]
async fn read_all(response: &web_sys::Response) -> Result<Vec<u8>, Error> {
    let bytes =
        wasm_bindgen_futures::JsFuture::from(response.array_buffer().map_err(|_| network())?)
            .await
            .map_err(|_| network())?;
    let bytes = js_sys::Uint8Array::new(&bytes);
    if bytes.length() as usize > RESPONSE_LIMIT {
        return Err(unreadable());
    }
    Ok(bytes.to_vec())
}

#[cfg(target_arch = "wasm32")]
impl Transport for Http {
    fn send(&self, request: Request) -> Reply<'_> {
        Box::pin(async move {
            let response = post(request).await?;
            reply(response.status(), &read_all(&response).await?)
        })
    }

    fn stream<'a>(&'a self, request: Request, sink: &'a Sink<'a>) -> Streamed<'a> {
        use wasm_bindgen::JsCast;
        use wasm_bindgen_futures::JsFuture;
        Box::pin(async move {
            let response = post(request).await?;
            let events = response
                .headers()
                .get("Content-Type")
                .ok()
                .flatten()
                .is_some_and(|v| is_event_stream(&v));
            let body = response.body().filter(|_| response.ok() && events);
            let Some(body) = body else {
                return reply(response.status(), &read_all(&response).await?).map(Some);
            };
            let reader: web_sys::ReadableStreamDefaultReader =
                body.get_reader().dyn_into().map_err(|_| network())?;
            let mut total = 0usize;
            loop {
                let chunk = JsFuture::from(reader.read()).await.map_err(|_| network())?;
                let done = js_sys::Reflect::get(&chunk, &"done".into()).map_err(|_| network())?;
                if done.as_bool().unwrap_or(true) {
                    return Ok(None);
                }
                let value = js_sys::Reflect::get(&chunk, &"value".into()).map_err(|_| network())?;
                let bytes = js_sys::Uint8Array::new(&value).to_vec();
                total = total.saturating_add(bytes.len());
                if total > RESPONSE_LIMIT {
                    return Err(unreadable());
                }
                sink(&bytes);
            }
        })
    }
}
