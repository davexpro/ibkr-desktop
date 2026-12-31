pub mod ibkr;

use async_trait::async_trait;
use tauri::{AppHandle, Emitter};

use crate::models::{
    AccountSnapshot, AccountSummary, AppPreferences, Bar, BarEvent, BrokerConfig, BrokerMode,
    BrokerStatus, LogLevel, MacroTicker, ModifyOrderRequest, OpenOrder, OptionChainSnapshot,
    OptionLegQuote, OrderRequest, Position, Quote, SymbolSearchItem, SystemLog, Timeframe,
};

pub const EVENT_BROKER_STATUS: &str = "broker:status";
pub const EVENT_MARKET_QUOTE: &str = "market:quote";
pub const EVENT_MARKET_BAR: &str = "market:bar";
pub const EVENT_MARKET_MACRO: &str = "market:macro";
pub const EVENT_MARKET_OPTION_LEG: &str = "market:option_leg";
pub const EVENT_ACCOUNT_UPDATE: &str = "account:update";
pub const EVENT_POSITION_UPDATE: &str = "position:update";
pub const EVENT_ORDER_UPDATE: &str = "order:update";
pub const EVENT_ORDERS_SNAPSHOT: &str = "orders:snapshot";
pub const EVENT_SYSTEM_LOG: &str = "system:log";
pub const EVENT_PREFERENCES_UPDATE: &str = "app:preferences";
pub const EVENT_CONFIG_UPDATE: &str = "app:config";
pub const EVENT_WATCHLIST_UPDATE: &str = "app:watchlist";
pub const EVENT_OPTIONS_SYMBOL: &str = "options:select-symbol";

#[derive(Clone)]
pub struct EventBridge {
    app: AppHandle,
}

impl EventBridge {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    pub fn emit_status(&self, status: &BrokerStatus) {
        let _ = self.app.emit(EVENT_BROKER_STATUS, status);
    }

    pub fn emit_quote(&self, quote: &Quote) {
        let _ = self.app.emit(EVENT_MARKET_QUOTE, quote);
    }

    pub fn emit_bar(&self, bar_event: &BarEvent) {
        let _ = self.app.emit(EVENT_MARKET_BAR, bar_event);
    }

    pub fn emit_macro(&self, tickers: &[MacroTicker]) {
        let _ = self.app.emit(EVENT_MARKET_MACRO, tickers);
    }

    pub fn emit_option_leg(&self, leg: &OptionLegQuote) {
        let _ = self.app.emit(EVENT_MARKET_OPTION_LEG, leg);
    }

    pub fn emit_account(&self, summary: &AccountSummary) {
        let _ = self.app.emit(EVENT_ACCOUNT_UPDATE, summary);
    }

    pub fn emit_positions(&self, positions: &[Position]) {
        let _ = self.app.emit(EVENT_POSITION_UPDATE, positions);
    }

    pub fn emit_order(&self, order: &OpenOrder) {
        let _ = self.app.emit(EVENT_ORDER_UPDATE, order);
    }

    pub fn emit_orders(&self, orders: &[OpenOrder]) {
        let _ = self.app.emit(EVENT_ORDERS_SNAPSHOT, orders);
    }

    pub fn emit_log(&self, level: LogLevel, source: impl Into<String>, message: impl Into<String>) {
        let log = SystemLog::new(level, source, message);
        let _ = self.app.emit(EVENT_SYSTEM_LOG, &log);
    }

    pub fn emit_preferences(&self, prefs: &AppPreferences) {
        let _ = self.app.emit(EVENT_PREFERENCES_UPDATE, prefs);
    }

    pub fn emit_config(&self, config: &BrokerConfig) {
        let _ = self.app.emit(EVENT_CONFIG_UPDATE, config);
    }

    pub fn emit_watchlist(&self, symbols: &[String]) {
        let _ = self.app.emit(EVENT_WATCHLIST_UPDATE, symbols);
    }

    pub fn emit_options_symbol(&self, symbol: &str) {
        let _ = self.app.emit(EVENT_OPTIONS_SYMBOL, symbol);
    }
}

#[async_trait]
pub trait BrokerClient: Send + Sync {
    fn mode(&self) -> BrokerMode;
    async fn status(&self) -> BrokerStatus;
    async fn disconnect(&self) -> Result<(), String>;
    async fn subscribe_quotes(&self, symbols: Vec<String>) -> Result<(), String>;
    async fn fetch_bars(&self, symbol: &str, timeframe: Timeframe) -> Result<Vec<Bar>, String>;
    async fn fetch_option_chain(
        &self,
        symbol: &str,
        expiry: Option<String>,
    ) -> Result<OptionChainSnapshot, String>;
    async fn unsubscribe_option_chain(&self) -> Result<(), String>;
    async fn get_macro_tickers(&self) -> Result<Vec<MacroTicker>, String>;
    async fn search_symbols(&self, query: &str) -> Result<Vec<SymbolSearchItem>, String>;
    async fn set_market_data_mode(&self, mode: &str) -> Result<(), String>;
    async fn estimate_order_notional(&self, req: &OrderRequest) -> Option<(f64, f64, f64)>;
    async fn estimate_modify_notional(&self, req: &ModifyOrderRequest) -> Option<(f64, f64, f64)>;
    async fn place_order(&self, req: OrderRequest) -> Result<OpenOrder, String>;
    async fn modify_order(&self, req: ModifyOrderRequest) -> Result<OpenOrder, String>;
    async fn cancel_order(&self, order_id: i32) -> Result<(), String>;
    async fn get_account_snapshot(&self) -> Result<AccountSnapshot, String>;
}
