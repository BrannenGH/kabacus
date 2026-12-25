// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

//! The MCP tools: one or more per API route ([`kabacus_service::catalog::ENDPOINTS`])
//! except the AI assistant's, plus `get_balance` and `get_skill_guide`. Each
//! runs [`kabacus_service::tools`], which the AI assistant's chat also uses.

use crate::skills;
use crate::{CallerHandle, Metadata, ToolLists};
use kabacus_service::caller::Caller;
use kabacus_service::error::Error as ApiError;
use kabacus_service::search::SearchQuery;
use kabacus_service::simplefin;
use kabacus_service::Service;
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::tool::Extension;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    ListResourcesResult, ListToolsResult, PaginatedRequestParams, ProtocolVersion,
    ReadResourceRequestParams, ReadResourceResponse, ReadResourceResult, Resource,
    ResourceContents, ServerCapabilities, ServerConfig, SubscriptionFilter,
};
use rmcp::service::{RequestContext, SubscriptionContext};
use rmcp::RoleServer;
use rmcp::{schemars, tool, tool_handler, tool_router, ErrorData as McpError, ServerHandler};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

use kabacus_service::reserves::{FreeReserveParams, ManageReserveParams};

type Parts = http::request::Parts;

pub use kabacus_service::tools::REWRITE_TOOLS;

/// Every error as `{code, message, path?, details?}` in the error's
/// data, with the message also as the error's own.
pub fn to_mcp_error(e: impl Into<ApiError>) -> McpError {
    let e = e.into();
    let body = e.body();
    let data = serde_json::to_value(&body).ok();
    match &e {
        ApiError::Internal(_) => McpError::internal_error(body.message, data),
        ApiError::Denied { .. } | ApiError::RewriteDisabled => {
            McpError::invalid_request(body.message, data)
        }
        _ => McpError::invalid_params(body.message, data),
    }
}

fn structured<T: Serialize>(value: &T) -> Result<CallToolResult, McpError> {
    Ok(CallToolResult::structured(
        serde_json::to_value(value).map_err(|e| McpError::internal_error(e.to_string(), None))?,
    ))
}

/// The caller, as `/mcp`'s middleware authenticated it.
fn principal(parts: &Parts) -> Result<&dyn Caller, McpError> {
    parts
        .extensions
        .get::<CallerHandle>()
        .map(|h| h.0.as_ref())
        .ok_or_else(|| McpError::internal_error("the request wasn't authenticated", None))
}

// --- shared params ---------------------------------------------------------

/// A tool's arguments as JSON, described by `T`'s schema;
/// [`kabacus_service::tools`] parses them.
pub struct Args<T>(Value, std::marker::PhantomData<T>);

impl<'de, T> Deserialize<'de> for Args<T> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Value::deserialize(deserializer).map(|value| Args(value, std::marker::PhantomData))
    }
}

impl<T: schemars::JsonSchema> schemars::JsonSchema for Args<T> {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        T::schema_name()
    }
    fn schema_id() -> std::borrow::Cow<'static, str> {
        T::schema_id()
    }
    fn inline_schema() -> bool {
        T::inline_schema()
    }
    fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
        T::json_schema(generator)
    }
}

pub use kabacus_service::commands::*;

#[derive(Clone)]
pub struct KabacusMcp {
    state: Arc<Service>,
    simplefin_transport: Arc<dyn simplefin::Transport>,
    metadata: Option<Arc<dyn Metadata>>,
    local: Option<kabacus_service::local::LocalCaller>,
    lists: Arc<ToolLists>,
    books: Arc<
        std::collections::BTreeMap<String, (Arc<Service>, kabacus_service::local::LocalCaller)>,
    >,
    tool_router: ToolRouter<Self>,
}

/// A stable hash of tools' names and schemas.
fn hash_tools(tools: &[rmcp::model::Tool]) -> String {
    let mut tools: Vec<Value> = tools
        .iter()
        .map(|t| serde_json::to_value(t).unwrap_or_default())
        .collect();
    tools.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    let canonical = canonical_json(&Value::Array(tools));
    format!("{:016x}", kabacus_service::batch::fnv(canonical.as_bytes()))
}

/// JSON with object keys sorted, so the same tools always hash the same.
fn canonical_json(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let fields: Vec<String> = keys
                .into_iter()
                .map(|k| format!("{}:{}", Value::String(k.clone()), canonical_json(&map[k])))
                .collect();
            format!("{{{}}}", fields.join(","))
        }
        Value::Array(items) => format!(
            "[{}]",
            items
                .iter()
                .map(canonical_json)
                .collect::<Vec<_>>()
                .join(",")
        ),
        other => other.to_string(),
    }
}

/// The hash of all the tools of the server. The tools do not change after
/// the build, thus the function calculates the hash one time only.
pub fn tool_list_hash() -> String {
    static HASH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    HASH.get_or_init(|| hash_tools(&KabacusMcp::tool_router().list_all()))
        .clone()
}

impl KabacusMcp {
    pub fn new(
        state: Arc<Service>,
        local: Option<kabacus_service::local::LocalCaller>,
        metadata: Option<Arc<dyn Metadata>>,
        lists: Arc<ToolLists>,
    ) -> Self {
        Self {
            state,
            simplefin_transport: Arc::new(simplefin::Http),
            local,
            metadata,
            lists,
            books: Default::default(),
            tool_router: Self::tool_router(),
        }
    }

    pub fn with_simplefin_transport(mut self, transport: Arc<dyn simplefin::Transport>) -> Self {
        self.simplefin_transport = transport;
        self
    }

    /// Additional stores are selected through protocol metadata, without changing tool schemas.
    pub fn with_books(
        mut self,
        books: impl IntoIterator<Item = (String, Arc<Service>, kabacus_service::local::LocalCaller)>,
    ) -> Self {
        self.books = Arc::new(
            books
                .into_iter()
                .map(|(id, state, caller)| (id, (state, caller)))
                .collect(),
        );
        self
    }

    fn prepare(&self, context: &mut RequestContext<RoleServer>) {
        if let Some(parts) = context.extensions.get_mut::<Parts>() {
            if let (Some(name), Some(caller)) = (
                parts
                    .headers
                    .get("Kabacus-Agent-Name")
                    .and_then(|v| v.to_str().ok())
                    .filter(|v| !v.is_empty()),
                parts.extensions.get::<CallerHandle>(),
            ) {
                let agent = name.chars().take(256).collect();
                let caller = caller.0.clone();
                parts
                    .extensions
                    .insert(CallerHandle(Arc::new(crate::AgentCaller { caller, agent })));
            }
            return;
        }
        if let Some(mut caller) = self.local.clone() {
            if let Some(info) = context.peer.peer_info() {
                caller.agent = Some(info.client_info.name.clone());
            }
            let (mut parts, _) = http::Request::new(()).into_parts();
            parts.extensions.insert(CallerHandle(Arc::new(caller)));
            context.extensions.insert(parts);
        }
    }

    /// The tools `principal` may see: all but the rewrite tools unless the
    /// rewrite gates are open for them.
    pub fn visible_tools(&self, principal: &dyn Caller) -> Vec<rmcp::model::Tool> {
        self.tool_router
            .list_all()
            .into_iter()
            .filter(|t| kabacus_service::tools::visible(&self.state, principal, &t.name))
            .collect()
    }

    /// The hash of the tools `principal` sees.
    pub fn visible_hash(&self, principal: &dyn Caller) -> String {
        hash_tools(&self.visible_tools(principal))
    }

    /// Runs a tool of [`kabacus_service::tools`], the implementation MCP and
    /// the AI assistant share.
    async fn run(
        &self,
        parts: &Parts,
        name: &str,
        args: Value,
    ) -> Result<CallToolResult, McpError> {
        let value = kabacus_service::tools::call(
            &self.state,
            principal(parts)?,
            self.simplefin_transport.as_ref(),
            name,
            args,
        )
        .await
        .map_err(to_mcp_error)?;
        Ok(CallToolResult::structured(value))
    }
}

#[tool_router]
impl KabacusMcp {
    #[tool(
        description = kabacus_service::tools::description("get_commands"),
        annotations(read_only_hint = true)
    )]
    async fn get_commands(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_commands", args.0).await
    }

    // --- read tools ---------------------------------------------------------

    #[tool(
        description = kabacus_service::tools::description("get_version"),
        annotations(read_only_hint = true)
    )]
    async fn get_version(
        &self,
        Parameters(_): Parameters<NoParams>,
    ) -> Result<CallToolResult, McpError> {
        structured(&match &self.metadata {
            Some(metadata) => metadata.version().await,
            None => {
                let mut version = kabacus_service::dispatch::version(&self.state)
                    .await
                    .map_err(to_mcp_error)?;
                if !self.books.is_empty() {
                    version["open_books"] = json!(self.books.keys().collect::<Vec<_>>());
                }
                version
            }
        })
    }

    #[tool(
        description = kabacus_service::tools::description("get_commodity"),
        annotations(read_only_hint = true)
    )]
    async fn get_commodity(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_commodity", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("list_accounts"),
        annotations(read_only_hint = true)
    )]
    async fn list_accounts(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<ListAccountsParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "list_accounts", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("list_payees"),
        annotations(read_only_hint = true)
    )]
    async fn list_payees(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<ListPayeesParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "list_payees", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("search_transactions"),
        annotations(read_only_hint = true)
    )]
    async fn search_transactions(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<SearchQuery>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "search_transactions", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("get_transaction"),
        annotations(read_only_hint = true)
    )]
    async fn get_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<GetTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("get_register"),
        annotations(read_only_hint = true)
    )]
    async fn get_register(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<GetRegisterParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_register", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("get_balance"),
        annotations(read_only_hint = true)
    )]
    async fn get_balance(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<GetBalanceParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_balance", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("list_counterparties"),
        annotations(read_only_hint = true)
    )]
    async fn list_counterparties(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "list_counterparties", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("counterparty_statement"),
        annotations(read_only_hint = true)
    )]
    async fn counterparty_statement(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<CounterpartyStatementParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "counterparty_statement", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("export_statement"),
        annotations(read_only_hint = true)
    )]
    async fn export_statement(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<ExportStatementParams>>,
    ) -> Result<CallToolResult, McpError> {
        let file = kabacus_service::tools::call(
            &self.state,
            principal(&parts)?,
            self.simplefin_transport.as_ref(),
            "export_statement",
            args.0,
        )
        .await
        .map_err(to_mcp_error)?;
        let filename = file["filename"].as_str().unwrap_or_default();
        let uri = format!("kabacus://statements/{filename}");
        let mime = file["content_type"].as_str().unwrap_or_default();
        let contents = match file["text"].as_str() {
            Some(text) => ResourceContents::text(text, uri),
            None => ResourceContents::blob(file["base64"].as_str().unwrap_or_default(), uri),
        }
        .with_mime_type(mime);
        Ok(CallToolResult::success(vec![
            ContentBlock::text(format!("Exported {filename}")),
            ContentBlock::resource(contents),
        ]))
    }

    #[tool(
        description = kabacus_service::tools::description("get_history"),
        annotations(read_only_hint = true)
    )]
    async fn get_history(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_history", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("get_history_diff"),
        annotations(read_only_hint = true)
    )]
    async fn get_history_diff(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<RevisionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_history_diff", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("get_transactions_at"),
        annotations(read_only_hint = true)
    )]
    async fn get_transactions_at(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<TransactionsAtParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_transactions_at", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("cash_on_hand"),
        annotations(read_only_hint = true)
    )]
    async fn cash_on_hand(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<CashOnHandParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "cash_on_hand", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("account_kinds"),
        annotations(read_only_hint = true)
    )]
    async fn account_kinds(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "account_kinds", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("card_reserves"),
        annotations(read_only_hint = true)
    )]
    async fn card_reserves(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<CardReservesParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "card_reserves", args.0).await
    }

    // --- reports ------------------------------------------------------------

    #[tool(
        description = kabacus_service::tools::description("income_statement"),
        annotations(read_only_hint = true)
    )]
    async fn income_statement(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::IncomeStatementParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "income_statement", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("balance_sheet"),
        annotations(read_only_hint = true)
    )]
    async fn balance_sheet(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::BalanceSheetParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "balance_sheet", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("category_breakdown"),
        annotations(read_only_hint = true)
    )]
    async fn category_breakdown(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::CategoryBreakdownParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "category_breakdown", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("cash_on_hand_history"),
        annotations(read_only_hint = true)
    )]
    async fn cash_on_hand_history(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::CashHistoryParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "cash_on_hand_history", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("cash_flow"),
        annotations(read_only_hint = true)
    )]
    async fn cash_flow(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::CashFlowParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "cash_flow", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("receivables_activity"),
        annotations(read_only_hint = true)
    )]
    async fn receivables_activity(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::ReceivablesParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "receivables_activity", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("record_shared_expense"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn record_shared_expense(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<SharedExpenseParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "record_shared_expense", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("settle_up"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn settle_up(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<SettleUpParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "settle_up", args.0).await
    }

    // --- write tools --------------------------------------------------------

    #[tool(
        description = kabacus_service::tools::description("add_transaction"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn add_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<AddTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "add_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("list_schedules"),
        annotations(read_only_hint = true)
    )]
    async fn list_schedules(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "list_schedules", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("manage_schedule"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn manage_schedule(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::recurring::ManageScheduleParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "manage_schedule", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("list_reserves"),
        annotations(read_only_hint = true)
    )]
    async fn list_reserves(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<NoParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "list_reserves", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("manage_reserve"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn manage_reserve(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<ManageReserveParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "manage_reserve", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("free_reserve"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn free_reserve(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<FreeReserveParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "free_reserve", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("allocate"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn allocate(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<AllocateParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "allocate", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("record_card_purchase"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn record_card_purchase(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<RecordCardPurchaseParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "record_card_purchase", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("pay_card"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn pay_card(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<PayCardParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "pay_card", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("edit_transaction"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn edit_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<EditTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "edit_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("correct_transaction"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn correct_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<CorrectTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "correct_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("void_transaction"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn void_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<VoidTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "void_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("set_cleared"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn set_cleared(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<SetClearedParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "set_cleared", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("reconcile"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn reconcile(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::reports::ReconcileParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "reconcile", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("batch"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn batch(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::batch::BatchBody>>,
    ) -> Result<CallToolResult, McpError> {
        tokio::time::timeout(
            kabacus_service::batch::TIME_LIMIT,
            self.run(&parts, "batch", args.0),
        )
        .await
        .map_err(|_| {
            to_mcp_error(ApiError::BatchTooLarge(format!(
                "the batch took longer than {} seconds; split it into smaller batches",
                kabacus_service::batch::TIME_LIMIT.as_secs()
            )))
        })?
    }

    #[tool(
        description = kabacus_service::tools::description("import_statement"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn import_statement(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<kabacus_service::bank_import::ImportParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "import_statement", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("get_simplefin_connection"),
        annotations(read_only_hint = true)
    )]
    async fn get_simplefin_connection(
        &self,
        Extension(parts): Extension<Parts>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "get_simplefin_connection", Value::Null)
            .await
    }

    #[tool(
        description = kabacus_service::tools::description("connect_simplefin"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn connect_simplefin(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<simplefin::ConnectBody>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "connect_simplefin", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("disconnect_simplefin"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn disconnect_simplefin(
        &self,
        Extension(parts): Extension<Parts>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "disconnect_simplefin", Value::Null).await
    }

    #[tool(
        description = kabacus_service::tools::description("list_simplefin_accounts"),
        annotations(read_only_hint = true)
    )]
    async fn list_simplefin_accounts(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<simplefin::ListAccounts>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "list_simplefin_accounts", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("link_simplefin_account"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn link_simplefin_account(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<simplefin::LinkParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "link_simplefin_account", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("sync_simplefin"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn sync_simplefin(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<simplefin::SyncParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "sync_simplefin", args.0).await
    }

    // --- rewrite tools (gated; listed only when usable) ---------------------

    #[tool(
        description = kabacus_service::tools::description("rewrite_transaction"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn rewrite_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<RewriteTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "rewrite_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("delete_transaction"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn delete_transaction(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<DeleteTransactionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "delete_transaction", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("declare_commodity"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn declare_commodity(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<DeclareCommodityParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "declare_commodity", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("manage_commodity"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn manage_commodity(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<ManageCommodityParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "manage_commodity", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("declare_account"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn declare_account(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<DeclareAccountParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "declare_account", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("set_account_type"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn set_account_type(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<SetAccountTypeParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "set_account_type", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("rename_account"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn rename_account(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<RenameAccountParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "rename_account", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("remove_account"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn remove_account(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<RemoveAccountParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "remove_account", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("set_balance_assertion"),
        annotations(read_only_hint = false, destructive_hint = true)
    )]
    async fn set_balance_assertion(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<SetBalanceAssertionParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "set_balance_assertion", args.0).await
    }

    #[tool(
        description = kabacus_service::tools::description("convert_money_assertions"),
        annotations(read_only_hint = false, destructive_hint = false)
    )]
    async fn convert_money_assertions(
        &self,
        Extension(parts): Extension<Parts>,
        Parameters(args): Parameters<Args<ConvertMoneyAssertionsParams>>,
    ) -> Result<CallToolResult, McpError> {
        self.run(&parts, "convert_money_assertions", args.0).await
    }

    // --- skill guides -------------------------------------------------------

    #[tool(
        description = kabacus_service::tools::description("get_skill_guide"),
        annotations(read_only_hint = true, idempotent_hint = true, open_world_hint = false)
    )]
    async fn get_skill_guide(
        &self,
        Parameters(args): Parameters<Args<GetSkillGuideParams>>,
    ) -> Result<CallToolResult, McpError> {
        let guide = kabacus_service::tools::skill_guide(args.0).map_err(to_mcp_error)?;
        Ok(CallToolResult::structured(guide))
    }
}

impl KabacusMcp {
    fn caller<'a>(&self, context: &'a RequestContext<RoleServer>) -> Option<&'a dyn Caller> {
        context
            .extensions
            .get::<Parts>()
            .and_then(|parts| parts.extensions.get::<CallerHandle>().map(|h| h.0.as_ref()))
    }

    /// Whether this caller last listed a different set of tools.
    fn stale_for(&self, principal: &dyn Caller) -> bool {
        let seen = self.lists.seen(principal);
        seen.is_some_and(|seen| seen != self.visible_hash(principal))
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for KabacusMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_tool_list_changed()
                .enable_resources()
                .build(),
        )
        // The same version `get_version` reports.
        .with_server_info(Implementation::new(
            if self.local.is_some() {
                "kabacus-cli"
            } else {
                "kabacus-server"
            },
            kabacus_service::VERSION,
        ))
        .with_instructions(skills::instructions())
    }

    /// Only the tools this caller can use: the rewrite tools are hidden
    /// unless the rewrite gates are open for them (hidden by default).
    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        let mut context = context;
        self.prepare(&mut context);
        let parts = context
            .extensions
            .get::<Parts>()
            .ok_or_else(|| McpError::internal_error("no HTTP request", None))?;
        let principal = principal(parts)?;
        let tools = self.visible_tools(principal);
        self.lists.set_seen(principal, &hash_tools(&tools));
        Ok(ListToolsResult::with_all_items(tools))
    }

    /// A client still on a protocol without `subscriptions/listen`
    /// hears that its tool list is out of date with its next call.
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let mut context = context;
        self.prepare(&mut context);
        let legacy = context
            .protocol_version()
            .is_none_or(|v| v < ProtocolVersion::V_2026_07_28);
        if legacy {
            if let Some(principal) = self.caller(&context) {
                if self.stale_for(principal) {
                    let _ = context.peer.notify_tool_list_changed().await;
                }
            }
        }
        if let Some(id) = request
            .meta
            .as_ref()
            .and_then(|m| m.get("books"))
            .and_then(Value::as_str)
        {
            let (state, caller) = self.books.get(id).ok_or_else(|| {
                McpError::invalid_params("Only books passed with --books can be selected", None)
            })?;
            let mut selected = self.clone();
            selected.state = state.clone();
            selected.local = Some(caller.clone());
            context.extensions.remove::<Parts>();
            selected.prepare(&mut context);
            let tcc =
                rmcp::handler::server::tool::ToolCallContext::new(&selected, request, context);
            return selected.tool_router.call(tcc).await;
        }
        let tcc = rmcp::handler::server::tool::ToolCallContext::new(self, request, context);
        self.tool_router.call(tcc).await
    }

    /// `notifications/tools/list_changed` over `subscriptions/listen`.
    fn accepted_subscription_filter(
        &self,
        requested: &SubscriptionFilter,
    ) -> Option<SubscriptionFilter> {
        Some(match requested.tools_list_changed {
            Some(true) => SubscriptionFilter::builder().tools_list_changed().build(),
            _ => SubscriptionFilter::new(),
        })
    }

    /// Tell the client at once if its tool list is out of date (it
    /// reconnected after the server changed), then whenever the tools
    /// change, until it goes away.
    async fn listen(&self, context: SubscriptionContext) -> Result<(), McpError> {
        let principal = context
            .request_context()
            .extensions
            .get::<Parts>()
            .and_then(|parts| parts.extensions.get::<CallerHandle>())
            .map(|h| h.0.clone());
        if context.accepted().tools_list_changed != Some(true) {
            context.cancelled().await;
            return Ok(());
        }
        if principal.as_deref().is_some_and(|p| self.stale_for(p)) {
            let _ = context.sink().notify_tool_list_changed().await;
        }
        let mut changes = self.lists.subscribe();
        loop {
            tokio::select! {
                _ = context.cancelled() => return Ok(()),
                changed = changes.changed() => {
                    if changed.is_err() {
                        context.cancelled().await;
                        return Ok(());
                    }
                    let _ = context.sink().notify_tool_list_changed().await;
                }
            }
        }
    }

    /// Every bundled skill file, at `skill://<skill>/<path>`.
    async fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListResourcesResult, McpError> {
        let resources = skills::SKILLS
            .iter()
            .flat_map(|skill| {
                skill.files.iter().map(move |(path, body)| {
                    let mut resource =
                        Resource::new(skill.uri(path), format!("{}/{path}", skill.name));
                    resource.mime_type = Some("text/markdown".to_string());
                    resource.size = Some(body.len() as u64);
                    if *path == "SKILL.md" {
                        resource.description = Some(skill.description().to_string());
                    }
                    resource
                })
            })
            .collect();
        Ok(ListResourcesResult::with_all_items(resources))
    }

    async fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<ReadResourceResponse, McpError> {
        let (_, _, body) = skills::resolve_uri(&request.uri).ok_or_else(|| {
            McpError::resource_not_found(format!("no resource {}", request.uri), None)
        })?;
        Ok(ReadResourceResult::new(vec![
            ResourceContents::text(body, request.uri).with_mime_type("text/markdown")
        ])
        .into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// MCP lists exactly the shared tools, each with its read-only flag and
    /// the arguments the AI assistant's chat is told about, and no AI tool.
    #[test]
    fn mcp_lists_the_shared_tools() {
        let listed = KabacusMcp::tool_router().list_all();
        let mut names: Vec<&str> = listed.iter().map(|t| t.name.as_ref()).collect();
        let mut shared: Vec<&str> = kabacus_service::tools::TOOLS
            .iter()
            .map(|t| t.name)
            .collect();
        names.sort();
        shared.sort();
        assert_eq!(names, shared);
        let keys = |schema: &serde_json::Map<String, Value>| {
            let mut keys: Vec<String> = schema
                .get("properties")
                .and_then(Value::as_object)
                .map(|p| p.keys().cloned().collect())
                .unwrap_or_default();
            keys.sort();
            keys
        };
        for tool in &listed {
            let shared = kabacus_service::tools::TOOLS
                .iter()
                .find(|t| t.name == tool.name)
                .unwrap();
            let read_only = tool.annotations.as_ref().and_then(|a| a.read_only_hint);
            assert_eq!(
                read_only.unwrap_or(false),
                shared.read_only,
                "{}",
                tool.name
            );
            let schema = kabacus_service::tools::schema(&tool.name);
            assert_eq!(
                keys(&tool.input_schema),
                keys(schema.as_object().unwrap()),
                "{}",
                tool.name
            );
        }
        assert!(!names.iter().any(|name| name.contains("ai_")));
    }

    /// The hash is the same for the same tools in any order, and changes
    /// when any tool's schema does.
    #[test]
    fn the_tool_list_hash_follows_the_schemas() {
        let tools = KabacusMcp::tool_router().list_all();
        let mut reversed = tools.clone();
        reversed.reverse();
        assert_eq!(hash_tools(&tools), hash_tools(&reversed));
        assert_eq!(hash_tools(&tools), tool_list_hash());

        let mut changed = tools.clone();
        let schema = Arc::make_mut(&mut changed[0].input_schema);
        schema.insert("x-new-field".to_string(), json!(true));
        assert_ne!(hash_tools(&tools), hash_tools(&changed));

        let fewer = &tools[1..];
        assert_ne!(hash_tools(&tools), hash_tools(fewer));
    }
}
