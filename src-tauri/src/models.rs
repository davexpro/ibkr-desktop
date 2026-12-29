use chrono::Utc;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BrokerMode {
    Mock,
    Ibkr,
}

impl Default for BrokerMode {
    fn default() -> Self {
        Self::Mock
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokerConfig {
    pub host: String,
    pub port: u16,
    pub client_id: i32,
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

fn default_watchlist_width() -> u32 {
    228
}
fn default_order_ticket_width() -> u32 {
    296
}
fn default_bottom_panel_height() -> u32 {
    210
}
fn default_margin_card_height() -> u32 {
    126
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub language: String,          // "zh" | "en"
    pub theme_mode: String,        // "dark" | "light" | "system"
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
        }
    }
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
    pub implied_vol: f64,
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
            account_id: "DU8492014".to_string(),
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
    pub outside_rth: bool,
    pub option_contract: Option<OptionContractSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOrder {
    pub order_id: i32,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionLegQuote {
    pub contract_key: String,
    pub symbol: String,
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
    pub iv: f64,
    pub delta: f64,
    pub gamma: f64,
    pub theta: f64,
    pub vega: f64,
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
    pub underlying_price: f64,
    pub iv: f64,
    pub hv: f64,
    pub pcr: f64,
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
