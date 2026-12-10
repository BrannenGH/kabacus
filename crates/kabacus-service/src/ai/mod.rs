// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! The AI assistant: chat, insights and import suggestions from any
//! OpenAI-compatible chat completions endpoint. A member's own endpoint
//! wins over the server's. The model reads the books only through the
//! read routes, with the caller's own permissions, and never writes.

use crate::caller::{Caller, Permission};
use crate::dispatch;
use crate::error::Error;
use crate::service::{invalid, require};
use crate::Service;
use kabacus_core::{AccountKind, AccountName};
use kabacus_store::simplefin::Owner;
use kabacus_store::BookStore;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use url::Url;

mod transport;
pub use transport::{Http, Reply, Request, Transport};

#[cfg(test)]
mod tests;

const MAX_ROUNDS: usize = 6;
const TOOL_RESULT_CHARS: usize = 12_000;
const MAX_MESSAGES: usize = 40;
const MAX_MESSAGE_CHARS: usize = 8_000;
const MAX_IMPORT_ROWS: usize = 100;
const MAX_INSIGHTS: usize = 5;
const MAX_EXAMPLES: usize = 150;

/// The screens an insight can open. Each app maps them to its own pages.
pub const LINK_PAGES: &[&str] = &[
    "account",
    "transaction",
    "funds",
    "cards",
    "recurring",
    "reports",
    "people",
    "import",
    "bank",
];

/// The server's own endpoint (`[ai]` in its configuration), for members
/// who don't set their own.
#[derive(Clone, Deserialize)]
#[serde(default)]
pub struct ServerConfig {
    pub enabled: bool,
    /// An OpenAI-compatible API base, such as `https://api.openai.com/v1`.
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            base_url: None,
            model: None,
            api_key: None,
        }
    }
}

impl std::fmt::Debug for ServerConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServerConfig")
            .field("enabled", &self.enabled)
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .finish_non_exhaustive()
    }
}

/// What a member saved for themself.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Stored {
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    base_url: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Default, Clone, Deserialize, Serialize, JsonSchema)]
pub struct SettingsBody {
    /// false turns the assistant off for this person. Leave it out to use it when an endpoint is set.
    pub enabled: Option<bool>,
    /// The person's own OpenAI-compatible API base, such as https://api.openai.com/v1. Leave it out to use the server's.
    pub base_url: Option<String>,
    /// The model name at that endpoint. Required with base_url.
    pub model: Option<String>,
    /// Leave it out to keep the saved key for the same endpoint. Send "" to remove it.
    pub api_key: Option<String>,
}

#[derive(Clone, Copy, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Clone, Deserialize, Serialize, JsonSchema)]
pub struct ChatMessage {
    pub role: Role,
    pub content: String,
}

#[derive(Clone, Deserialize, Serialize, JsonSchema)]
pub struct ChatBody {
    /// The conversation so far, oldest first, ending with the person's question.
    pub messages: Vec<ChatMessage>,
}

#[derive(Clone, Default, Deserialize, Serialize, JsonSchema)]
pub struct InsightsQuery {
    /// true checks the books again even if they did not change.
    #[serde(default)]
    pub refresh: bool,
    /// The language of the messages, such as "de" or "pt_BR".
    pub language: Option<String>,
}

#[derive(Clone, Deserialize, Serialize, JsonSchema)]
pub struct SuggestRow {
    pub import_id: String,
    pub date: String,
    pub amount: String,
    pub description: String,
}

#[derive(Clone, Deserialize, Serialize, JsonSchema)]
pub struct SuggestBody {
    /// The new rows of a statement preview, at most 100.
    pub rows: Vec<SuggestRow>,
}

#[derive(Clone, Deserialize, JsonSchema)]
pub struct SuggestParams {
    /// The bank or card account the statement is for.
    pub account: String,
    #[serde(flatten)]
    pub body: SuggestBody,
}

/// The transport and the insights each owner saw last, by head.
pub struct Assistant {
    transport: Arc<dyn Transport>,
    insights: Mutex<HashMap<Owner, (String, Value)>>,
}

impl Default for Assistant {
    fn default() -> Self {
        Self::new(Arc::new(Http))
    }
}

impl Assistant {
    pub fn new(transport: Arc<dyn Transport>) -> Self {
        Self {
            transport,
            insights: Default::default(),
        }
    }
    fn forget(&self, owner: Owner) {
        self.insights
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&owner);
    }
}

pub(crate) fn problem(code: &'static str, message: impl Into<String>) -> Error {
    Error::Import {
        code,
        message: message.into(),
    }
}

fn not_set() -> Error {
    problem("ai_off", "Set up the AI assistant in Settings to use this")
}

pub(crate) fn public_url_problem() -> Error {
    problem("ai_url", "Use a public HTTPS address for the AI service")
}

fn store_error(_: kabacus_store::StoreError) -> Error {
    problem("ai_store", "The AI settings could not be read or saved")
}

async fn owner(state: &Service, caller: &dyn Caller) -> Result<Owner, Error> {
    require(caller, Permission::Read)?;
    if !state.settings.per_member {
        return Ok(Owner::Local);
    }
    Ok(Owner::Member(
        state.user_of(caller).await.map_err(Error::Internal)?,
    ))
}

async fn load(state: &Service, owner: Owner) -> Result<Stored, Error> {
    let text = state
        .store
        .ai_settings(state.ledger, owner)
        .await
        .map_err(store_error)?;
    Ok(text
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default())
}

/// The server's endpoint, when it has a usable one.
fn server(state: &Service) -> Option<&ServerConfig> {
    state
        .settings
        .ai
        .as_ref()
        .filter(|config| config.enabled && config.base_url.is_some() && config.model.is_some())
}

fn view(state: &Service, stored: &Stored) -> Value {
    let server = server(state);
    let source = if stored.enabled == Some(false) {
        None
    } else if stored.base_url.is_some() {
        Some("user")
    } else {
        server.map(|_| "server")
    };
    json!({
        "available": source.is_some(),
        "source": source,
        "user": {"enabled": stored.enabled, "base_url": stored.base_url, "model": stored.model,
            "api_key_set": stored.api_key.is_some()},
        "server": {"available": server.is_some(), "model": server.and_then(|s| s.model.clone())},
    })
}

pub async fn settings(state: &Service, caller: &dyn Caller) -> Result<Value, Error> {
    let owner = owner(state, caller).await?;
    Ok(view(state, &load(state, owner).await?))
}

fn clean(text: Option<String>, limit: usize, field: &str) -> Result<Option<String>, Error> {
    let text = text.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
    if text.as_ref().is_some_and(|t| t.len() > limit) {
        return Err(invalid(field, format!("The {field} is too long")));
    }
    Ok(text)
}

/// A member's base URL: any HTTP(S) address in local books; on a server,
/// public HTTPS only, since the server makes the request.
fn check_url(state: &Service, text: &str) -> Result<String, Error> {
    let bad = || {
        invalid(
            "base_url",
            "Enter the HTTPS address of the AI service".into(),
        )
    };
    let url = Url::parse(text).map_err(|_| bad())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
    {
        return Err(bad());
    }
    if state.settings.ai.is_some() {
        crate::simplefin::transport::validate_url(text, None).map_err(|_| public_url_problem())?;
    }
    Ok(text.trim_end_matches('/').to_owned())
}

pub async fn set_settings(
    state: &Service,
    caller: &dyn Caller,
    body: SettingsBody,
) -> Result<Value, Error> {
    let owner = owner(state, caller).await?;
    let old = load(state, owner).await?;
    let base_url = clean(body.base_url, 2000, "base_url")?
        .map(|url| check_url(state, &url))
        .transpose()?;
    let model = clean(body.model, 200, "model")?;
    if base_url.is_some() && model.is_none() {
        return Err(invalid(
            "model",
            "Enter the model name for this AI service".into(),
        ));
    }
    let api_key = match body.api_key {
        Some(key) => clean(Some(key), 4000, "api_key")?,
        // A key is only ever sent to the endpoint it was entered for.
        None if old.base_url == base_url => old.api_key,
        None => None,
    };
    let stored = Stored {
        enabled: body.enabled,
        model: model.filter(|_| base_url.is_some()),
        api_key: api_key.filter(|_| base_url.is_some()),
        base_url,
    };
    let text = (stored != Stored::default())
        .then(|| serde_json::to_string(&stored))
        .transpose()
        .map_err(|e| Error::Internal(e.into()))?;
    state
        .store
        .set_ai_settings(state.ledger, owner, text.as_deref())
        .await
        .map_err(store_error)?;
    state.ai.forget(owner);
    Ok(view(state, &stored))
}

pub async fn clear_settings(state: &Service, caller: &dyn Caller) -> Result<Value, Error> {
    let owner = owner(state, caller).await?;
    state
        .store
        .set_ai_settings(state.ledger, owner, None)
        .await
        .map_err(store_error)?;
    state.ai.forget(owner);
    Ok(view(state, &Stored::default()))
}

struct Provider {
    url: Url,
    model: String,
    key: Option<String>,
    public_only: bool,
}

fn endpoint(base: &str) -> Result<Url, Error> {
    Url::parse(&format!("{}/chat/completions", base.trim_end_matches('/'))).map_err(|_| not_set())
}

fn provider(state: &Service, stored: Stored) -> Result<Provider, Error> {
    if stored.enabled == Some(false) {
        return Err(not_set());
    }
    if let (Some(base), Some(model)) = (&stored.base_url, stored.model) {
        return Ok(Provider {
            url: endpoint(base)?,
            model,
            key: stored.api_key,
            public_only: state.settings.ai.is_some(),
        });
    }
    let config = server(state).ok_or_else(not_set)?;
    Ok(Provider {
        url: endpoint(config.base_url.as_deref().unwrap_or_default())?,
        model: config.model.clone().unwrap_or_default(),
        key: config.api_key.clone(),
        public_only: false,
    })
}

async fn ready(state: &Service, caller: &dyn Caller) -> Result<(Owner, Provider), Error> {
    let owner = owner(state, caller).await?;
    let stored = load(state, owner).await?;
    Ok((owner, provider(state, stored)?))
}

async fn complete(
    state: &Service,
    provider: &Provider,
    messages: &[Value],
    tools: Option<Value>,
) -> Result<Value, Error> {
    let mut body = json!({"model": provider.model, "messages": messages});
    if let Some(tools) = tools {
        body["tools"] = tools;
    }
    let reply = state
        .ai
        .transport
        .send(Request {
            url: provider.url.clone(),
            key: provider.key.clone(),
            body,
            public_only: provider.public_only,
        })
        .await?;
    reply
        .pointer("/choices/0/message")
        .filter(|message| message.is_object())
        .cloned()
        .ok_or_else(transport::unreadable)
}

/// The read routes the model may call: (tool, path, what it returns).
const TOOLS: &[(&str, &str, &str)] = &[
    (
        "list_accounts",
        "/accounts",
        "The accounts with their kinds, friendly names and balances.",
    ),
    (
        "cash_on_hand",
        "/cash-on-hand",
        "Cash on Hand: the money free to spend after funds and card reserves.",
    ),
    (
        "search_transactions",
        "/transactions",
        "Transactions found by text, account, payee, dates or amount.",
    ),
    (
        "get_register",
        "/register/{account}",
        "The transactions of one account with a running balance.",
    ),
    (
        "list_reserves",
        "/reserves",
        "Funds and card reserves with their targets and balances.",
    ),
    (
        "list_schedules",
        "/recurring",
        "Recurring bills and income.",
    ),
    (
        "income_statement",
        "/reports/income-statement",
        "Income and expenses for a period.",
    ),
    (
        "category_breakdown",
        "/reports/categories",
        "Spending by category for a period.",
    ),
    (
        "cash_flow",
        "/reports/cash-flow",
        "Money in and out over time.",
    ),
    (
        "list_counterparties",
        "/counterparties",
        "People who owe money or are owed money.",
    ),
];

fn tool_specs() -> Value {
    Value::Array(
        TOOLS
            .iter()
            .map(|(name, _, description)| {
                let mut schema = crate::catalog::tool_parameters(name);
                if let Some(object) = schema.as_object_mut() {
                    object.remove("$schema");
                    object.remove("title");
                }
                json!({"type": "function", "function": {"name": name, "description": description, "parameters": schema}})
            })
            .collect(),
    )
}

fn truncate(mut text: String, limit: usize) -> String {
    if text.len() > limit {
        let mut end = limit;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text.push_str("…(cut)");
    }
    text
}

/// One tool call, as the text the model reads back.
async fn call_tool(state: &Service, caller: &dyn Caller, name: &str, arguments: &str) -> String {
    let Some((_, template, _)) = TOOLS.iter().find(|(tool, ..)| *tool == name) else {
        return json!({"error": "unknown tool"}).to_string();
    };
    let mut args: Map<String, Value> = serde_json::from_str(arguments).unwrap_or_default();
    let mut path = template.to_string();
    if path.contains("{account}") {
        let account = args
            .remove("account")
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_default();
        let encoded =
            percent_encoding::utf8_percent_encode(&account, percent_encoding::NON_ALPHANUMERIC);
        path = path.replace("{account}", &encoded.to_string());
    }
    args.retain(|_, value| !value.is_null() && !value.is_array() && !value.is_object());
    match serde_urlencoded::to_string(&args) {
        Ok(query) if !query.is_empty() => path = format!("{path}?{query}"),
        Ok(_) => (),
        Err(_) => return json!({"error": "invalid arguments"}).to_string(),
    }
    let request = dispatch::Request {
        method: "GET".into(),
        path,
        head: None,
        body: Value::Null,
    };
    match dispatch::routes(state, caller, request, &crate::simplefin::Http).await {
        Ok(response) => truncate(
            String::from_utf8_lossy(&response.body).into_owned(),
            TOOL_RESULT_CHARS,
        ),
        Err(error) => json!({"error": error.body()}).to_string(),
    }
}

/// Lets the model read the books until it answers.
async fn converse(
    state: &Service,
    caller: &dyn Caller,
    provider: &Provider,
    mut messages: Vec<Value>,
) -> Result<String, Error> {
    for _ in 0..MAX_ROUNDS {
        let message = complete(state, provider, &messages, Some(tool_specs())).await?;
        let calls = message["tool_calls"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if calls.is_empty() {
            return Ok(message["content"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .to_owned());
        }
        messages.push(message);
        for call in calls {
            let output = call_tool(
                state,
                caller,
                call["function"]["name"].as_str().unwrap_or_default(),
                call["function"]["arguments"].as_str().unwrap_or("{}"),
            )
            .await;
            messages.push(json!({"role": "tool", "tool_call_id": call["id"], "content": output}));
        }
    }
    Err(problem(
        "ai_unfinished",
        "The AI service did not finish its answer. Try a shorter question.",
    ))
}

fn today() -> String {
    crate::reserves::today().to_string()
}

async fn context(state: &Service) -> Result<String, Error> {
    let commodity = crate::service::books_commodity(state).await?;
    Ok(format!(
        "Today is {}. The books' main currency is {commodity}. Amounts are exact decimals.",
        today()
    ))
}

pub async fn chat(state: &Service, caller: &dyn Caller, body: ChatBody) -> Result<Value, Error> {
    let (_, provider) = ready(state, caller).await?;
    if body.messages.is_empty() || body.messages.len() > MAX_MESSAGES {
        return Err(invalid(
            "messages",
            format!("Send 1 to {MAX_MESSAGES} messages"),
        ));
    }
    if body
        .messages
        .iter()
        .any(|m| m.content.trim().is_empty() || m.content.len() > MAX_MESSAGE_CHARS)
    {
        return Err(invalid(
            "messages",
            format!("Each message must have 1 to {MAX_MESSAGE_CHARS} characters"),
        ));
    }
    let system = format!(
        "You are the assistant in Kabacus, a double-entry bookkeeping app for a household. \
         You help the person understand their books. Use the tools to read them; never guess numbers. \
         You cannot change the books: tell the person which screen to use instead. \
         Answer briefly, in plain text, in the language of the person's last message. {}",
        context(state).await?
    );
    let mut messages = vec![json!({"role": "system", "content": system})];
    messages.extend(
        body.messages
            .iter()
            .map(|m| json!({"role": m.role, "content": m.content})),
    );
    let content = converse(state, caller, &provider, messages).await?;
    if content.is_empty() {
        return Err(transport::unreadable());
    }
    Ok(json!({"message": {"role": "assistant", "content": content}}))
}

/// The first JSON object in a model's reply, which may sit in a code fence.
fn json_object(text: &str) -> Option<Value> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    serde_json::from_str(text.get(start..=end)?).ok()
}

pub async fn insights(
    state: &Service,
    caller: &dyn Caller,
    query: InsightsQuery,
) -> Result<Value, Error> {
    let (owner, provider) = ready(state, caller).await?;
    let snapshot = state.books_snapshot().await.map_err(Error::Internal)?;
    let head = snapshot.key.clone();
    if !query.refresh {
        let cache = state.ai.insights.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, insights)) = cache.get(&owner).filter(|(seen, _)| *seen == head) {
            return Ok(insights.clone());
        }
    }
    let language = query
        .language
        .filter(|l| {
            l.len() <= 20
                && l.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "_-@".contains(c))
        })
        .unwrap_or_else(|| "en".into());
    let system = format!(
        "You check a household's double-entry books in Kabacus for problems and useful next steps. \
         Use the tools to read the books. Look for things such as money that is overspent, funds or card \
         reserves that are short, uncategorized transactions, bills that are due, and people who owe money. \
         Reply with only a JSON object: {{\"insights\": [{{\"kind\": \"warning\" or \"suggestion\", \
         \"message\": \"one short sentence\", \"link\": {{\"page\": one of {pages:?}, \"target\": \"...\"}}}}]}}. \
         The target is the account path for \"account\" and \"import\", the transaction id for \"transaction\", \
         and absent for the other pages. Give at most {MAX_INSIGHTS} insights, the most important first, \
         or none if all is well. Write the messages in the language with the code {language}. {}",
        context(state).await?,
        pages = LINK_PAGES,
    );
    let messages = vec![
        json!({"role": "system", "content": system}),
        json!({"role": "user", "content": "Check my books now."}),
    ];
    let text = converse(state, caller, &provider, messages).await?;
    let found = json_object(&text).ok_or_else(transport::unreadable)?;
    let ids: HashSet<u64> = snapshot.transactions.iter().map(|tx| tx.id).collect();
    let chart = state.kind_rules_chart();
    let insights: Vec<Value> = found["insights"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| insight(item, &snapshot.declared, &ids, &chart))
        .take(MAX_INSIGHTS)
        .collect();
    let result = json!({"head": head, "insights": insights});
    state
        .ai
        .insights
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(owner, (head, result.clone()));
    Ok(result)
}

/// One insight, if its link opens something that exists.
fn insight(
    item: &Value,
    declared: &HashSet<AccountName>,
    ids: &HashSet<u64>,
    chart: &kabacus_core::Chart,
) -> Option<Value> {
    let kind = item["kind"]
        .as_str()
        .filter(|k| matches!(*k, "warning" | "suggestion"))?;
    let message = item["message"].as_str()?.trim();
    if message.is_empty() || message.chars().count() > 300 {
        return None;
    }
    let page = item["link"]["page"]
        .as_str()
        .filter(|p| LINK_PAGES.contains(p))?;
    let target = match &item["link"]["target"] {
        Value::String(text) => Some(text.trim().to_owned()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    };
    let target = match page {
        "account" | "import" => {
            let account = AccountName::new(target?);
            if !declared.contains(&account) {
                return None;
            }
            if page == "import"
                && !matches!(
                    chart.kind_of(&account),
                    AccountKind::Money | AccountKind::RevolvingDebt
                )
            {
                return None;
            }
            Some(account.to_string())
        }
        "transaction" => Some(
            target?
                .parse::<u64>()
                .ok()
                .filter(|id| ids.contains(id))?
                .to_string(),
        ),
        _ => None,
    };
    Some(json!({"kind": kind, "message": message, "link": {"page": page, "target": target}}))
}

pub async fn suggest_categories(
    state: &Service,
    caller: &dyn Caller,
    account: &str,
    body: SuggestBody,
) -> Result<Value, Error> {
    let (_, provider) = ready(state, caller).await?;
    if body.rows.len() > MAX_IMPORT_ROWS {
        return Err(invalid(
            "rows",
            format!("Ask for at most {MAX_IMPORT_ROWS} rows at a time"),
        ));
    }
    let snapshot = state.books_snapshot().await.map_err(Error::Internal)?;
    if !snapshot.declared.contains(&AccountName::new(account)) {
        return Err(Error::NotFound(account.to_owned()));
    }
    if body.rows.is_empty() {
        return Ok(json!({"suggestions": []}));
    }
    let chart = state.kind_rules_chart();
    let names = crate::state::friendly_names(&snapshot.book);
    let is_category = |name: &AccountName| {
        name.as_str() != kabacus_core::funds::UNCATEGORIZED
            && matches!(
                chart.kind_of(name),
                AccountKind::Expense | AccountKind::Income
            )
    };
    let categories: BTreeMap<String, String> = snapshot
        .declared
        .iter()
        .filter(|name| is_category(name))
        .map(|name| {
            let path = name.to_string();
            let friendly = names.get(&path).cloned().unwrap_or_else(|| path.clone());
            (path, friendly)
        })
        .collect();
    if categories.is_empty() {
        return Ok(json!({"suggestions": []}));
    }
    // Earlier choices teach the model the household's own habits.
    let mut seen = HashSet::new();
    let mut examples = Vec::new();
    for tx in snapshot.transactions.iter().rev() {
        let mut picked = tx.postings.iter().filter(|p| is_category(&p.account));
        if let (Some(posting), None) = (picked.next(), picked.next()) {
            if seen.insert(tx.description.clone()) {
                examples.push(
                    json!({"description": tx.description, "category": posting.account.as_str()}),
                );
                if examples.len() == MAX_EXAMPLES {
                    break;
                }
            }
        }
    }
    let system = "You sort bank statement rows into the categories of a household's books. \
        A negative amount is money out of the account. Choose only from the given categories. \
        Reply with only a JSON object: {\"suggestions\": [{\"import_id\": \"...\", \"category\": \"<category account>\"}]}. \
        Leave out a row when no category fits well.";
    let rows: Vec<Value> = body
        .rows
        .iter()
        .map(|row| {
            json!({"import_id": row.import_id, "date": row.date, "amount": row.amount,
            "description": truncate(row.description.clone(), 300)})
        })
        .collect();
    let input = json!({
        "categories": categories.iter().map(|(account, name)| json!({"account": account, "name": name})).collect::<Vec<_>>(),
        "examples": examples,
        "rows": rows,
    });
    let messages = [
        json!({"role": "system", "content": system}),
        json!({"role": "user", "content": input.to_string()}),
    ];
    let message = complete(state, &provider, &messages, None).await?;
    let found = message["content"]
        .as_str()
        .and_then(json_object)
        .ok_or_else(transport::unreadable)?;
    let wanted: HashSet<&str> = body.rows.iter().map(|row| row.import_id.as_str()).collect();
    let mut answered = HashSet::new();
    let suggestions: Vec<Value> = found["suggestions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let id = item["import_id"].as_str()?;
            let category = item["category"].as_str()?;
            let name = categories.get(category)?;
            (wanted.contains(id) && answered.insert(id.to_owned()))
                .then(|| json!({"import_id": id, "category": category, "name": name}))
        })
        .collect();
    Ok(json!({"suggestions": suggestions}))
}
