use chrono::Utc;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BrokerMode {
    Ibkr,
}

impl Default for BrokerMode {
    fn default() -> Self {
        Self::Ibkr
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokerConfig {
    pub host: String,
    pub port: u16,
    pub client_id: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayProfile {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub client_id: i32,
    pub is_live: bool,
}

impl Default for BrokerConfig {
    fn default() -> Self {
        Self {
            host: "10.10.66.21".to_string(),
            port: 4004,
            client_id: 101,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum TimeInForceKind {
    Day,
    Gtc,
}

impl Default for TimeInForceKind {
    fn default() -> Self {
        Self::Day
    }
}

impl TimeInForceKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Day => "DAY",
            Self::Gtc => "GTC",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        if s.eq_ignore_ascii_case("GTC") {
            Self::Gtc
        } else {
            Self::Day
        }
    }
}

fn default_watchlist_width() -> u32 {
    252
}
fn default_order_ticket_width() -> u32 {
    324
}
fn default_bottom_panel_height() -> u32 {
    236
}
fn default_margin_card_height() -> u32 {
    144
}
fn default_order_qty() -> f64 {
    100.0
}
fn default_true() -> bool {
    true
}
fn default_max_notional() -> f64 {
    100_000.0
}
fn default_market_data_mode() -> String {
    "delayed_frozen".to_string()
}
fn default_min_tick() -> f64 {
    0.01
}
fn default_option_multiplier() -> u32 {
    100
}

/// Round any positive price strictly to the contract's nearest IBKR min_tick increment
/// (prevents Error 110: "The price does not conform to the minimum price variation").
pub fn snap_to_tick(price: f64, min_tick: f64) -> f64 {
    if !price.is_finite() || price <= 0.0 {
        return price;
    }
    let tick = if min_tick.is_finite() && min_tick > 1e-9 {
        min_tick
    } else {
        0.01
    };
    let steps = (price / tick).round().max(1.0);
    let snapped = steps * tick;
    // Eliminate IEEE-754 floating dust using exact decimal precision of `tick`
    // (e.g. 0.25 -> 2, 0.05 -> 2, 0.005 -> 3, 0.00005 -> 5, 1.0 -> 0).
    let decimals = {
        let s = format!("{:.6}", tick);
        let trimmed = s.trim_end_matches('0');
        trimmed
            .split('.')
            .nth(1)
            .map(|d| d.len() as i32)
            .unwrap_or(0)
    };
    let factor = 10_f64.powi(decimals);
    (snapped * factor).round() / factor
}

/// Detect whether an IBKR account identifier represents a Live real-money account.
/// IBKR Paper accounts are always prefixed with 'D' (DU..., DF..., DI...).
pub fn is_live_ibkr_account(account_id: &str, port: u16) -> bool {
    let trimmed = account_id.trim().to_uppercase();
    if trimmed.is_empty() || trimmed == "—" {
        return port == 4001 || port == 4003 || port == 7496;
    }
    !trimmed.starts_with('D')
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub language: String, // "zh" | "en"
    pub theme_mode: String, // "dark" | "light" | "system"
    pub watchlist_collapsed: bool,
    pub active_symbol: String,
    pub timeframe: Timeframe,
    #[serde(default = "default_watchlist_width")]
    pub watchlist_width: u32,
    #[serde(default = "default_order_ticket_width")]
    pub order_ticket_width: u32,
    #[serde(default = "default_bottom_panel_height")]
    pub bottom_panel_height: u32,
    #[serde(default = "default_margin_card_height")]
    pub margin_card_height: u32,
    #[serde(default = "default_order_qty")]
    pub default_order_qty: f64,
    #[serde(default)]
    pub default_tif: TimeInForceKind,
    #[serde(default = "default_true")]
    pub default_outside_rth: bool,
    #[serde(default)]
    pub confirm_before_order: bool,
    #[serde(default = "default_max_notional")]
    pub max_order_notional: f64,
    #[serde(default = "default_market_data_mode")]
    pub market_data_mode: String, // "delayed_frozen" | "realtime"
    #[serde(default = "default_true")]
    pub show_macro_bar: bool,
    #[serde(default)]
    pub read_only_mode: bool,
}

impl Default for AppPreferences {
    fn default() -> Self {
        Self {
            language: "zh".to_string(),
            theme_mode: "dark".to_string(),
            watchlist_collapsed: false,
            active_symbol: "NVDA".to_string(),
            timeframe: Timeframe::M5,
            watchlist_width: default_watchlist_width(),
            order_ticket_width: default_order_ticket_width(),
            bottom_panel_height: default_bottom_panel_height(),
            margin_card_height: default_margin_card_height(),
            default_order_qty: default_order_qty(),
            default_tif: TimeInForceKind::Day,
            default_outside_rth: true,
            confirm_before_order: false,
            max_order_notional: default_max_notional(),
            market_data_mode: default_market_data_mode(),
            show_macro_bar: true,
            read_only_mode: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub db_path: String,
    pub watchlist_count: usize,
    pub settings_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolSearchItem {
    pub symbol: String,
    pub name: String,
    pub exchange: String,
    pub currency: String,
    pub has_options: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokerStatus {
    pub connected: bool,
    pub mode: BrokerMode,
    pub host: String,
    pub port: u16,
    pub client_id: i32,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Timeframe {
    #[serde(rename = "1m")]
    M1,
    #[serde(rename = "5m")]
    M5,
    #[serde(rename = "15m")]
    M15,
    #[serde(rename = "1h")]
    H1,
    #[serde(rename = "1d")]
    D1,
}

impl Timeframe {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::M1 => "1m",
            Self::M5 => "5m",
            Self::M15 => "15m",
            Self::H1 => "1h",
            Self::D1 => "1d",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s {
            "1m" => Self::M1,
            "15m" => Self::M15,
            "1h" => Self::H1,
            "1d" => Self::D1,
            _ => Self::M5,
        }
    }

    pub fn interval_ms(&self) -> i64 {
        match self {
            Self::M1 => 60_000,
            Self::M5 => 300_000,
            Self::M15 => 900_000,
            Self::H1 => 3_600_000,
            Self::D1 => 86_400_000,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quote {
    pub symbol: String,
    pub last: f64,
    pub prev_close: f64,
    pub day_high: f64,
    pub day_low: f64,
    pub change: f64,
    pub change_pct: f64,
    pub bid: f64,
    pub bid_size: f64,
    pub ask: f64,
    pub ask_size: f64,
    pub volume: f64,
    pub turnover: f64,
    pub implied_vol: Option<f64>,
    #[serde(default)]
    pub sec_type: String,
    #[serde(default)]
    pub multiplier: f64,
    #[serde(default = "default_min_tick")]
    pub min_tick: f64,
    pub session: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroTicker {
    pub symbol: String,
    pub label_zh: String,
    pub label_en: String,
    pub price: f64,
    pub change: f64,
    pub change_pct: f64,
    pub is_volatility: bool,
    pub is_yield: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bar {
    pub timestamp: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BarEvent {
    pub symbol: String,
    pub timeframe: Timeframe,
    pub bar: Bar,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSummary {
    pub account_id: String,
    #[serde(default)]
    pub is_live: bool,
    pub net_liq: f64,
    pub buying_power: f64,
    pub cash: f64,
    pub maint_margin: f64,
    pub excess_liquidity: f64,
    pub margin_ratio_pct: f64,
    pub daily_pnl: f64,
    pub unrealized_pnl: f64,
    pub realized_pnl: f64,
    pub currency: String,
}

impl Default for AccountSummary {
    fn default() -> Self {
        Self {
            account_id: "—".to_string(),
            is_live: false,
            net_liq: 0.0,
            buying_power: 0.0,
            cash: 0.0,
            maint_margin: 0.0,
            excess_liquidity: 0.0,
            margin_ratio_pct: 0.0,
            daily_pnl: 0.0,
            unrealized_pnl: 0.0,
            realized_pnl: 0.0,
            currency: "USD".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Position {
    pub symbol: String,
    pub display_symbol: String,
    pub is_option: bool,
    #[serde(default)]
    pub contract_id: i32,
    #[serde(default)]
    pub sec_type: String,
    #[serde(default)]
    pub multiplier: f64,
    #[serde(default = "default_min_tick")]
    pub min_tick: f64,
    pub quantity: f64,
    pub avg_cost: f64,
    pub market_price: f64,
    pub market_value: f64,
    pub unrealized_pnl: f64,
    pub unrealized_pnl_pct: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OrderSide {
    Buy,
    Sell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OrderType {
    Lmt,
    Mkt,
    Stp,
    Trail,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OptionRightKind {
    C,
    P,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionContractSpec {
    pub expiry: String, // YYYYMMDD
    pub expiry_label: String,
    pub strike: f64,
    pub right: OptionRightKind,
    pub multiplier: u32,
    #[serde(default)]
    pub trading_class: String,
    #[serde(default)]
    pub exchange: String,
    #[serde(default)]
    pub is_futures_option: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderRequest {
    pub symbol: String,
    pub side: OrderSide,
    pub order_type: OrderType,
    pub quantity: f64,
    pub limit_price: Option<f64>,
    pub stop_price: Option<f64>,
    #[serde(default)]
    pub tif: TimeInForceKind,
    pub outside_rth: bool,
    pub option_contract: Option<OptionContractSpec>,
    /// Exact IBKR conId when closing a held position (Option / Future / Stock)
    #[serde(default)]
    pub contract_id: Option<i32>,
    /// Fallback price estimate used by backend RiskGuard for MKT / TRAIL orders if quote cache is cold
    #[serde(default)]
    pub estimated_price: Option<f64>,
    /// Trailing stop offset by fixed price amount (when order_type == TRAIL)
    #[serde(default)]
    pub trailing_amount: Option<f64>,
    /// Trailing stop offset by percentage (when order_type == TRAIL, e.g. 2.0 for 2%)
    #[serde(default)]
    pub trailing_percent: Option<f64>,
    /// Optional Bracket Take-Profit limit price attached as child order
    #[serde(default)]
    pub take_profit_price: Option<f64>,
    /// Optional Bracket Stop-Loss trigger price attached as child order
    #[serde(default)]
    pub stop_loss_price: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModifyOrderRequest {
    pub order_id: i32,
    pub quantity: f64,
    pub limit_price: Option<f64>,
    pub stop_price: Option<f64>,
    #[serde(default)]
    pub tif: TimeInForceKind,
    pub outside_rth: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOrder {
    pub order_id: i32,
    #[serde(default)]
    pub parent_id: i32,
    pub symbol: String,
    pub contract_label: String,
    pub is_option: bool,
    pub side: OrderSide,
    pub order_type: OrderType,
    pub quantity: f64,
    pub filled: f64,
    pub remaining: f64,
    pub limit_price: Option<f64>,
    pub stop_price: Option<f64>,
    pub avg_fill_price: Option<f64>,
    #[serde(default)]
    pub trailing_amount: Option<f64>,
    #[serde(default)]
    pub trailing_percent: Option<f64>,
    #[serde(default = "default_min_tick")]
    pub min_tick: f64,
    #[serde(default)]
    pub oca_group: String,
    #[serde(default)]
    pub tif: TimeInForceKind,
    pub outside_rth: bool,
    pub status: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSnapshot {
    pub account: AccountSummary,
    pub positions: Vec<Position>,
    pub open_orders: Vec<OpenOrder>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionExpiryInfo {
    pub expiry: String, // YYYYMMDD
    pub label_zh: String,
    pub label_en: String,
    pub dte: i32,
    pub is_monthly: bool,
    #[serde(default)]
    pub trading_class: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionLegQuote {
    pub contract_key: String,
    pub symbol: String,
    #[serde(default)]
    pub trading_class: String,
    #[serde(default)]
    pub exchange: String,
    #[serde(default)]
    pub is_futures_option: bool,
    #[serde(default = "default_option_multiplier")]
    pub multiplier: u32,
    pub expiry: String,
    pub expiry_label_zh: String,
    pub expiry_label_en: String,
    pub dte: i32,
    pub strike: f64,
    pub right: OptionRightKind,
    pub last: f64,
    pub bid: f64,
    pub ask: f64,
    pub bid_size: i32,
    pub ask_size: i32,
    pub volume: i32,
    pub open_interest: i32,
    pub iv: Option<f64>,
    pub delta: Option<f64>,
    pub gamma: Option<f64>,
    pub theta: Option<f64>,
    pub vega: Option<f64>,
    pub itm: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionChainStrikeRow {
    pub strike: f64,
    pub call: OptionLegQuote,
    pub put: OptionLegQuote,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionChainSnapshot {
    pub symbol: String,
    #[serde(default)]
    pub sec_type: String,
    #[serde(default)]
    pub trading_class: String,
    #[serde(default = "default_option_multiplier")]
    pub multiplier: u32,
    #[serde(default)]
    pub is_futures_option: bool,
    pub underlying_price: f64,
    pub iv: Option<f64>,
    pub hv: Option<f64>,
    pub pcr: Option<f64>,
    pub expiries: Vec<OptionExpiryInfo>,
    pub selected_expiry: String,
    pub rows: Vec<OptionChainStrikeRow>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Info,
    Success,
    Warn,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemLog {
    pub id: String,
    pub timestamp: i64,
    pub level: LogLevel,
    pub source: String,
    pub message: String,
}

impl SystemLog {
    pub fn new(level: LogLevel, source: impl Into<String>, message: impl Into<String>) -> Self {
        let now = Utc::now();
        Self {
            id: format!(
                "{}-{}",
                now.timestamp_nanos_opt().unwrap_or(0),
                rand::random::<u32>()
            ),
            timestamp: now.timestamp_millis(),
            level,
            source: source.into(),
            message: message.into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snap_to_tick_rounds_cleanly() {
        assert!((snap_to_tick(28071.31, 0.25) - 28071.25).abs() < 1e-9);
        assert!((snap_to_tick(28071.38, 0.25) - 28071.50).abs() < 1e-9);
        assert!((snap_to_tick(140.374, 0.01) - 140.37).abs() < 1e-9);
        assert!((snap_to_tick(3.13, 0.05) - 3.15).abs() < 1e-9);
        assert!((snap_to_tick(1.08432, 0.00005) - 1.08430).abs() < 1e-9);
        assert!((snap_to_tick(10.123, 0.005) - 10.125).abs() < 1e-9);
        assert!((snap_to_tick(100.6, 1.0) - 101.0).abs() < 1e-9);
        assert!((snap_to_tick(0.001, 0.01) - 0.01).abs() < 1e-9);
    }

    #[test]
    fn detects_live_vs_paper_account() {
        assert!(!is_live_ibkr_account("DUR394451", 4004));
        assert!(!is_live_ibkr_account("DU1234567", 4001));
        assert!(is_live_ibkr_account("U8492014", 4001));
        assert!(is_live_ibkr_account("U8492014", 4004));
        assert!(!is_live_ibkr_account("—", 4004));
        assert!(is_live_ibkr_account("—", 4001));
        assert!(is_live_ibkr_account("—", 4003));
        assert!(is_live_ibkr_account("—", 7496));
    }
}
