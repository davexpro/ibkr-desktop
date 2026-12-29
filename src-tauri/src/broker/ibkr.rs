use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{NaiveDate, Utc};
use ibapi::accounts::{AccountGroup, AccountSummaryResult, AccountSummaryTags, PositionUpdate};
use ibapi::contracts::tick_types::TickType;
use ibapi::contracts::{Contract, Exchange, ExpirationDate, OptionRight, SecurityType};
use ibapi::market_data::historical::{
    Bar as IbHistBar, BarSize, BarTimestamp, HistoricalDataFrame, ToDuration,
    WhatToShow as HistoricalWhatToShow,
};
use ibapi::market_data::realtime::TickTypes;
use ibapi::market_data::{MarketDataType, TradingHours};
use ibapi::notices::{NoticeEvent, TwsLink};
use ibapi::orders::{Action, OrderType as IbOrderType, OrderUpdate, Orders, TimeInForce};
use ibapi::prelude::StreamExt;
use ibapi::subscriptions::SubscriptionItem;
use ibapi::Client;
use tauri::async_runtime::JoinHandle;
use tokio::sync::{Mutex, RwLock};

use crate::broker::{BrokerClient, EventBridge};
use crate::models::{
    AccountSnapshot, AccountSummary, Bar, BarEvent, BrokerConfig, BrokerMode, BrokerStatus,
    LogLevel, MacroTicker, OpenOrder, OptionChainSnapshot, OptionChainStrikeRow, OptionExpiryInfo,
    OptionLegQuote, OptionRightKind, OrderRequest, OrderSide, OrderType, Position, Quote,
    SymbolSearchItem, TimeInForceKind, Timeframe,
};

/// Keep strictly below IBKR's default 100 concurrent market data line limit
const MAX_CONCURRENT_QUOTE_SUBS: usize = 64;

struct IbkrSubscriptionState {
    quote_tasks: HashMap<String, JoinHandle<()>>,
    active_bar_task: Option<(String, Timeframe, JoinHandle<()>)>,
}

struct CachedOptionGrid {
    expiries: Vec<OptionExpiryInfo>,
    strikes: Vec<f64>,
}

pub struct IbkrBroker {
    client: Arc<Client>,
    config: BrokerConfig,
    events: EventBridge,
    subs: Mutex<IbkrSubscriptionState>,
    quotes_cache: Arc<RwLock<HashMap<String, Quote>>>,
    macro_cache: Arc<RwLock<Vec<MacroTicker>>>,
    orders_cache: Arc<RwLock<HashMap<i32, OpenOrder>>>,
    positions_cache: Arc<RwLock<HashMap<String, Position>>>,
    account_cache: Arc<RwLock<AccountSummary>>,
    active_bar_state: Arc<RwLock<Option<(String, Timeframe, Bar)>>>,
    option_grid_cache: Arc<RwLock<HashMap<String, CachedOptionGrid>>>,
    contract_cache: Arc<RwLock<HashMap<String, Contract>>>,
    bg_tasks: Mutex<Vec<JoinHandle<()>>>,
}

fn default_future_exchange(symbol: &str) -> Option<&'static str> {
    match symbol {
        "MNQ" | "MES" | "NQ" | "ES" | "RTY" | "M2K" | "6E" | "6J" | "6B" | "6A" | "6C" | "NKD" => {
            Some("CME")
        }
        "YM" | "MYM" | "ZB" | "ZN" | "ZF" | "ZT" | "ZC" | "ZS" | "ZW" => Some("CBOT"),
        "CL" | "MCL" | "NG" | "RB" | "HO" => Some("NYMEX"),
        "GC" | "MGC" | "SI" | "SIL" | "HG" => Some("COMEX"),
        _ => None,
    }
}

fn build_known_index_contract(symbol: &str) -> Option<Contract> {
    match symbol {
        "SPX" | "VIX" | "OEX" | "XSP" => Some(Contract::index(symbol).on_exchange("CBOE").build()),
        "NDX" => Some(Contract::index("NDX").on_exchange("NASDAQ").build()),
        "RUT" => Some(Contract::index("RUT").on_exchange("RUSSELL").build()),
        "DJI" | "INDU" => Some(Contract::index(symbol).on_exchange("CBOT").build()),
        _ => None,
    }
}

fn sec_type_code(sec: &Option<SecurityType>) -> &'static str {
    match sec {
        Some(SecurityType::Future) | Some(SecurityType::ContinuousFuture) => "FUT",
        Some(SecurityType::Index) => "IND",
        Some(SecurityType::Option) | Some(SecurityType::FuturesOption) => "OPT",
        _ => "STK",
    }
}

async fn resolve_ib_contract(
    client: &Arc<Client>,
    contract_cache: &Arc<RwLock<HashMap<String, Contract>>>,
    symbol: &str,
) -> Contract {
    let sym = symbol.trim().to_uppercase();

    // 1) Instant hit from previously resolved positions / futures / lookups
    if let Some(cached) = contract_cache.read().await.get(&sym).cloned() {
        return cached;
    }

    // 2) Well-known US indexes (SPX, VIX, NDX, RUT, DJI)
    if let Some(idx_contract) = build_known_index_contract(&sym) {
        contract_cache
            .write()
            .await
            .insert(sym, idx_contract.clone());
        return idx_contract;
    }

    // 3) Well-known US futures roots (MNQ, MES, NQ, ES, YM, GC, CL, etc.) -> resolve nearest active front-month
    if let Some(exch) = default_future_exchange(&sym) {
        let mut query = Contract::stock(&sym).build();
        query.security_type = Some(SecurityType::Future);
        query.exchange = Exchange::from(exch);
        query.primary_exchange = Exchange::from("");
        if let Ok(Ok(details)) = tokio::time::timeout(
            Duration::from_secs(5),
            client.contract_details(&query).fetch(),
        )
        .await
        {
            let today = Utc::now().date_naive();
            let mut candidates: Vec<(NaiveDate, Contract)> = details
                .into_iter()
                .filter_map(|d| {
                    let exp = d.contract.last_trade_date_or_contract_month.as_ref()?.date()?;
                    let nd = NaiveDate::from_ymd_opt(
                        exp.year() as i32,
                        exp.month() as u32,
                        exp.day() as u32,
                    )?;
                    if nd >= today {
                        Some((nd, d.contract))
                    } else {
                        None
                    }
                })
                .collect();
            candidates.sort_by_key(|(nd, _)| *nd);
            if let Some((_, front)) = candidates.into_iter().next() {
                contract_cache.write().await.insert(sym, front.clone());
                return front;
            }
        }
    }

    // 4) Default to US equity on SMART/USD
    Contract::stock(&sym).build()
}

/// Fallback contract discovery when IBKR rejects a symbol with [200] No security definition
async fn discover_contract_fallback(
    client: &Arc<Client>,
    contract_cache: &Arc<RwLock<HashMap<String, Contract>>>,
    symbol: &str,
) -> Option<Contract> {
    let sym = symbol.trim().to_uppercase();

    // Try matching_symbols first for stocks/indexes/ETFs/futures
    if let Ok(Ok(descs)) = tokio::time::timeout(
        Duration::from_secs(4),
        client.matching_symbols(&sym),
    )
    .await
    {
        for d in descs {
            let candidate_sym = d.contract.symbol.to_string().to_uppercase();
            if candidate_sym != sym {
                continue;
            }
            let ccy = d.contract.currency.to_string();
            if !ccy.is_empty() && ccy != "USD" {
                continue;
            }
            if matches!(
                d.contract.security_type,
                Some(SecurityType::Future) | Some(SecurityType::Index) | Some(SecurityType::Stock)
            ) {
                let mut probe = d.contract.clone();
                if probe.exchange.to_string().is_empty() {
                    if matches!(probe.security_type, Some(SecurityType::Future)) {
                        probe.exchange =
                            Exchange::from(default_future_exchange(&sym).unwrap_or("CME"));
                    } else {
                        probe.exchange = Exchange::from("SMART");
                    }
                }
                if let Ok(Ok(details)) = tokio::time::timeout(
                    Duration::from_secs(4),
                    client.contract_details(&probe).fetch(),
                )
                .await
                {
                    if let Some(first) = details.first() {
                        let resolved = first.contract.clone();
                        contract_cache.write().await.insert(sym, resolved.clone());
                        return Some(resolved);
                    }
                }
            }
        }
    }

    // Try direct future contract_details across major CME Group exchanges
    for exch in ["CME", "CBOT", "NYMEX", "COMEX"] {
        let mut q = Contract::stock(&sym).build();
        q.security_type = Some(SecurityType::Future);
        q.exchange = Exchange::from(exch);
        if let Ok(Ok(details)) = tokio::time::timeout(
            Duration::from_secs(3),
            client.contract_details(&q).fetch(),
        )
        .await
        {
            if let Some(first) = details.first() {
                let resolved = first.contract.clone();
                contract_cache.write().await.insert(sym, resolved.clone());
                return Some(resolved);
            }
        }
    }

    None
}

impl IbkrBroker {
    pub async fn connect(
        config: BrokerConfig,
        market_data_mode: &str,
        events: EventBridge,
    ) -> Result<Arc<Self>, String> {
        let addr = format!("{}:{}", config.host, config.port);
        events.emit_log(
            LogLevel::Info,
            "IbkrBroker",
            format!(
                "正在连接 IB Gateway / TWS {}:{} (client_id={})...",
                config.host, config.port, config.client_id
            ),
        );

        let connect_fut = Client::builder()
            .address(&addr)
            .client_id(config.client_id)
            .tcp_no_delay(true)
            .connect();

        let client = tokio::time::timeout(Duration::from_secs(8), connect_fut)
            .await
            .map_err(|_| {
                let msg = format!(
                    "连接 {} 超时（请确认 IB Gateway 已运行且 API 端口开放）",
                    addr
                );
                events.emit_log(LogLevel::Error, "IbkrBroker", &msg);
                msg
            })?
            .map_err(|e| {
                let msg = format!("IBKR 握手失败 ({}): {}", addr, e);
                events.emit_log(LogLevel::Error, "IbkrBroker", &msg);
                msg
            })?;

        let md_type = if market_data_mode == "realtime" {
            MarketDataType::Realtime
        } else {
            MarketDataType::DelayedFrozen
        };
        if let Err(e) = client.switch_market_data_type(md_type).await {
            events.emit_log(
                LogLevel::Warn,
                "IbkrBroker",
                format!("行情数据类型设置失败 ({:?}): {}", md_type, e),
            );
        }

        let client = Arc::new(client);
        let quotes_cache = Arc::new(RwLock::new(HashMap::new()));
        let macro_cache = Arc::new(RwLock::new(Vec::new()));
        let orders_cache = Arc::new(RwLock::new(HashMap::new()));
        let positions_cache = Arc::new(RwLock::new(HashMap::new()));
        let active_bar_state = Arc::new(RwLock::new(None));
        let option_grid_cache = Arc::new(RwLock::new(HashMap::new()));
        let contract_cache = Arc::new(RwLock::new(HashMap::new()));

        let mut initial_summary = AccountSummary::default();
        if let Some(acct) = client.handshake_managed_accounts().first() {
            initial_summary.account_id = acct.clone();
        }
        let account_cache = Arc::new(RwLock::new(initial_summary));

        let broker = Arc::new(Self {
            client: client.clone(),
            config: config.clone(),
            events: events.clone(),
            subs: Mutex::new(IbkrSubscriptionState {
                quote_tasks: HashMap::new(),
                active_bar_task: None,
            }),
            quotes_cache: quotes_cache.clone(),
            macro_cache: macro_cache.clone(),
            orders_cache: orders_cache.clone(),
            positions_cache: positions_cache.clone(),
            account_cache: account_cache.clone(),
            active_bar_state,
            option_grid_cache,
            contract_cache: contract_cache.clone(),
            bg_tasks: Mutex::new(Vec::new()),
        });

        let notice_task = spawn_notice_monitor(client.clone(), config.clone(), events.clone());
        let order_task = spawn_order_stream(
            client.clone(),
            orders_cache,
            quotes_cache,
            positions_cache,
            account_cache.clone(),
            contract_cache,
            events.clone(),
        );
        let pnl_task = spawn_pnl_stream(client.clone(), account_cache, events.clone());
        let macro_tasks = spawn_macro_streams(client.clone(), macro_cache.clone(), events.clone());

        {
            let mut tasks = broker.bg_tasks.lock().await;
            tasks.push(notice_task);
            tasks.push(order_task);
            if let Some(pt) = pnl_task {
                tasks.push(pt);
            }
            tasks.extend(macro_tasks);
        }

        let server_ver = client.server_version();
        let status = BrokerStatus {
            connected: true,
            mode: BrokerMode::Ibkr,
            host: config.host.clone(),
            port: config.port,
            client_id: config.client_id,
            message: format!("IBKR 已连接 (server v{})", server_ver),
        };
        events.emit_status(&status);
        events.emit_log(
            LogLevel::Success,
            "IbkrBroker",
            format!(
                "已连接 IB Gateway {}:{} (client_id={}, server_v={}, accounts={:?}, md={:?})",
                config.host,
                config.port,
                config.client_id,
                server_ver,
                client.handshake_managed_accounts(),
                md_type
            ),
        );

        Ok(broker)
    }
}

async fn upsert_macro_ticker(
    macro_cache: &Arc<RwLock<Vec<MacroTicker>>>,
    events: &EventBridge,
    symbol: &str,
    label_zh: &str,
    label_en: &str,
    price: f64,
    prev_close: f64,
    is_volatility: bool,
) {
    if price <= 0.0 || !price.is_finite() {
        return;
    }
    let (change, change_pct) = if prev_close > 0.0 {
        let ch = price - prev_close;
        (ch, (ch / prev_close) * 100.0)
    } else {
        (0.0, 0.0)
    };

    let mut guard = macro_cache.write().await;
    if let Some(existing) = guard.iter_mut().find(|m| m.symbol == symbol) {
        existing.price = price;
        if prev_close > 0.0 {
            existing.change = change;
            existing.change_pct = change_pct;
        }
    } else {
        guard.push(MacroTicker {
            symbol: symbol.to_string(),
            label_zh: label_zh.to_string(),
            label_en: label_en.to_string(),
            price,
            change,
            change_pct,
            is_volatility,
            is_yield: false,
        });
        let order = ["SPX", "SPY", "QQQ", "VIX", "DIA", "IWM", "NVDA", "AAPL", "TSLA"];
        guard.sort_by_key(|m| {
            order
                .iter()
                .position(|k| *k == m.symbol.as_str())
                .unwrap_or(99)
        });
    }
    events.emit_macro(&guard);
}

async fn refresh_account_and_positions_bg(
    client: Arc<Client>,
    quotes_cache: Arc<RwLock<HashMap<String, Quote>>>,
    positions_cache: Arc<RwLock<HashMap<String, Position>>>,
    account_cache: Arc<RwLock<AccountSummary>>,
    contract_cache: Arc<RwLock<HashMap<String, Contract>>>,
    events: EventBridge,
) {
    let mut summary = account_cache.read().await.clone();
    let tags = &[
        AccountSummaryTags::NET_LIQUIDATION,
        AccountSummaryTags::BUYING_POWER,
        AccountSummaryTags::TOTAL_CASH_VALUE,
        AccountSummaryTags::MAINT_MARGIN_REQ,
        AccountSummaryTags::EXCESS_LIQUIDITY,
    ];
    if let Ok(mut sub) = client
        .account_summary(AccountGroup::from("All"), tags)
        .await
    {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(4);
        while let Ok(Some(item)) = tokio::time::timeout(
            deadline.saturating_duration_since(tokio::time::Instant::now()),
            sub.next(),
        )
        .await
        {
            match item {
                Ok(SubscriptionItem::Data(AccountSummaryResult::Summary(row))) => {
                    if !row.account.is_empty() {
                        summary.account_id = row.account;
                    }
                    let val: f64 = row.value.parse().unwrap_or(0.0);
                    match row.tag.as_str() {
                        "NetLiquidation" => summary.net_liq = val,
                        "BuyingPower" => summary.buying_power = val,
                        "TotalCashValue" => summary.cash = val,
                        "MaintMarginReq" => summary.maint_margin = val,
                        "ExcessLiquidity" => summary.excess_liquidity = val,
                        _ => {}
                    }
                }
                Ok(SubscriptionItem::Data(AccountSummaryResult::End)) => break,
                _ => {}
            }
        }
    }
    if summary.net_liq > 1.0 {
        summary.margin_ratio_pct =
            ((summary.maint_margin / summary.net_liq) * 100.0).clamp(0.0, 100.0);
    }

    let mut positions_map: HashMap<String, Position> = HashMap::new();
    if let Ok(mut pos_sub) = client.positions().await {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(4);
        while let Ok(Some(item)) = tokio::time::timeout(
            deadline.saturating_duration_since(tokio::time::Instant::now()),
            pos_sub.next(),
        )
        .await
        {
            match item {
                Ok(SubscriptionItem::Data(PositionUpdate::Position(pos))) => {
                    if pos.position.abs() <= 1e-6 {
                        continue;
                    }
                    // Cache exact IBKR contract (including Futures like MNQ/MES with exchange & expiry)
                    let sym_key = pos.contract.symbol.to_string().to_uppercase();
                    if !sym_key.is_empty() && !matches!(pos.contract.security_type, Some(SecurityType::Option)) {
                        let mut routable = pos.contract.clone();
                        if routable.exchange.to_string().is_empty() {
                            if matches!(routable.security_type, Some(SecurityType::Future)) {
                                routable.exchange = Exchange::from(
                                    default_future_exchange(&sym_key).unwrap_or("CME"),
                                );
                            } else {
                                routable.exchange = Exchange::from("SMART");
                            }
                        }
                        let mut c_guard = contract_cache.write().await;
                        c_guard.insert(sym_key.clone(), routable.clone());
                        if !routable.local_symbol.is_empty() {
                            c_guard.insert(routable.local_symbol.to_uppercase(), routable);
                        }
                    }

                    let mapped = map_ib_position(&pos, &quotes_cache).await;
                    positions_map.insert(mapped.display_symbol.clone(), mapped);
                }
                Ok(SubscriptionItem::Data(PositionUpdate::End)) => break,
                _ => {}
            }
        }
    }

    let mut positions: Vec<Position> = positions_map.values().cloned().collect();
    positions.sort_by(|a, b| a.display_symbol.cmp(&b.display_symbol));

    *positions_cache.write().await = positions_map;
    *account_cache.write().await = summary.clone();
    events.emit_account(&summary);
    events.emit_positions(&positions);
}

async fn map_ib_position(
    pos: &ibapi::accounts::Position,
    quotes_cache: &Arc<RwLock<HashMap<String, Quote>>>,
) -> Position {
    let sym = pos.contract.symbol.to_string().to_uppercase();
    let is_opt = matches!(pos.contract.security_type, Some(SecurityType::Option));
    let is_fut = matches!(pos.contract.security_type, Some(SecurityType::Future));
    let sec_type = sec_type_code(&pos.contract.security_type).to_string();
    let multiplier = pos
        .contract
        .multiplier
        .filter(|m| *m > 0.0 && m.is_finite())
        .unwrap_or(if is_opt { 100.0 } else { 1.0 });

    let display = if is_opt {
        format!(
            "{} {} {:.1}{}",
            sym,
            pos.contract
                .last_trade_date_or_contract_month
                .as_ref()
                .map(|d| d.to_string())
                .unwrap_or_default(),
            pos.contract.strike.unwrap_or(0.0),
            pos.contract.right.map(|r| r.as_str()).unwrap_or("")
        )
    } else if is_fut {
        if !pos.contract.local_symbol.is_empty() {
            format!("{} ({})", sym, pos.contract.local_symbol)
        } else {
            format!("{} (FUT)", sym)
        }
    } else {
        sym.clone()
    };

    // IBKR positions() reports average_cost ALREADY multiplied by contract multiplier for Futures & Options
    let unit_avg_cost = if (is_fut || is_opt) && multiplier > 1.0 {
        pos.average_cost / multiplier
    } else {
        pos.average_cost
    };

    let market_price = if is_opt {
        unit_avg_cost
    } else {
        quotes_cache
            .read()
            .await
            .get(&sym)
            .map(|q| q.last)
            .filter(|p| *p > 0.0)
            .unwrap_or(unit_avg_cost)
    };
    let market_value = market_price * pos.position * multiplier;
    let cost_basis = unit_avg_cost * pos.position * multiplier;
    let unrealized = market_value - cost_basis;
    let unrealized_pct = if cost_basis.abs() > 1e-6 {
        (unrealized / cost_basis.abs()) * 100.0
    } else {
        0.0
    };

    Position {
        symbol: sym,
        display_symbol: display,
        is_option: is_opt,
        sec_type,
        multiplier,
        quantity: pos.position,
        avg_cost: unit_avg_cost,
        market_price,
        market_value,
        unrealized_pnl: unrealized,
        unrealized_pnl_pct: unrealized_pct,
    }
}

fn spawn_pnl_stream(
    client: Arc<Client>,
    account_cache: Arc<RwLock<AccountSummary>>,
    events: EventBridge,
) -> Option<JoinHandle<()>> {
    let account_id = client.handshake_managed_accounts().first()?.clone();
    Some(tauri::async_runtime::spawn(async move {
        let mut sub = match client.pnl(account_id.as_str()).subscribe().await {
            Ok(s) => s,
            Err(e) => {
                events.emit_log(
                    LogLevel::Info,
                    "IbkrPnL",
                    format!("Account PnL stream unavailable: {}", e),
                );
                return;
            }
        };

        while let Some(res) = sub.next().await {
            match res {
                Ok(SubscriptionItem::Data(pnl)) => {
                    let mut guard = account_cache.write().await;
                    if let Some(d) = pnl.daily_pnl {
                        if d.is_finite() && d.abs() < 1e12 {
                            guard.daily_pnl = d;
                        }
                    }
                    if let Some(u) = pnl.unrealized_pnl {
                        if u.is_finite() && u.abs() < 1e12 {
                            guard.unrealized_pnl = u;
                        }
                    }
                    if let Some(r) = pnl.realized_pnl {
                        if r.is_finite() && r.abs() < 1e12 {
                            guard.realized_pnl = r;
                        }
                    }
                    let snapshot = guard.clone();
                    drop(guard);
                    events.emit_account(&snapshot);
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
    }))
}

fn spawn_macro_streams(
    client: Arc<Client>,
    macro_cache: Arc<RwLock<Vec<MacroTicker>>>,
    events: EventBridge,
) -> Vec<JoinHandle<()>> {
    let mut handles = Vec::new();

    // Real streaming ETFs for the macro marquee bar
    let etf_specs: &[(&str, &str, &str)] = &[
        ("SPY", "标普500ETF", "SPY"),
        ("QQQ", "纳指100ETF", "QQQ"),
        ("DIA", "道指ETF", "DIA"),
        ("IWM", "罗素2000", "IWM"),
    ];

    for &(sym, label_zh, label_en) in etf_specs {
        let client = client.clone();
        let macro_cache = macro_cache.clone();
        let events = events.clone();

        handles.push(tauri::async_runtime::spawn(async move {
            let contract = Contract::stock(sym).build();
            let mut sub = match client.market_data(&contract).streaming().subscribe().await {
                Ok(s) => s,
                Err(_) => return,
            };
            let mut prev_close = 0.0_f64;
            let mut last_px = 0.0_f64;
            let mut bid_px = 0.0_f64;
            let mut ask_px = 0.0_f64;

            while let Some(item) = sub.next().await {
                if let Ok(SubscriptionItem::Data(tick)) = item {
                    let mut changed = false;
                    match tick {
                        TickTypes::Price(p) if p.price > 0.0 => match p.tick_type {
                            TickType::Last | TickType::DelayedLast => {
                                last_px = p.price;
                                changed = true;
                            }
                            TickType::Bid | TickType::DelayedBid => {
                                bid_px = p.price;
                                changed = true;
                            }
                            TickType::Ask | TickType::DelayedAsk => {
                                ask_px = p.price;
                                changed = true;
                            }
                            TickType::Close | TickType::DelayedClose => {
                                prev_close = p.price;
                                if last_px == 0.0 {
                                    last_px = p.price;
                                }
                                changed = true;
                            }
                            _ => {}
                        },
                        TickTypes::PriceSize(ps) if ps.price > 0.0 => match ps.price_tick_type {
                            TickType::Last | TickType::DelayedLast => {
                                last_px = ps.price;
                                changed = true;
                            }
                            TickType::Bid | TickType::DelayedBid => {
                                bid_px = ps.price;
                                changed = true;
                            }
                            TickType::Ask | TickType::DelayedAsk => {
                                ask_px = ps.price;
                                changed = true;
                            }
                            TickType::Close | TickType::DelayedClose => {
                                prev_close = ps.price;
                                if last_px == 0.0 {
                                    last_px = ps.price;
                                }
                                changed = true;
                            }
                            _ => {}
                        },
                        _ => {}
                    }

                    if !changed {
                        continue;
                    }
                    let effective = if last_px > 0.0 {
                        last_px
                    } else if bid_px > 0.0 && ask_px > 0.0 {
                        (bid_px + ask_px) / 2.0
                    } else {
                        0.0
                    };
                    if effective > 0.0 {
                        upsert_macro_ticker(
                            &macro_cache,
                            &events,
                            sym,
                            label_zh,
                            label_en,
                            effective,
                            prev_close,
                            false,
                        )
                        .await;
                    }
                }
            }
        }));
    }

    // Real CBOE SPX & VIX index refresher using IBKR historical bars (reliable even on delayed Paper feeds)
    let index_client = client.clone();
    let index_cache = macro_cache.clone();
    let index_events = events.clone();
    handles.push(tauri::async_runtime::spawn(async move {
        let index_specs = [
            ("SPX", "标普500", "S&P 500", false),
            ("VIX", "恐慌VIX", "VIX", true),
        ];
        loop {
            for (sym, label_zh, label_en, is_vol) in index_specs {
                let contract = Contract::index(sym).on_exchange("CBOE").build();
                if let Ok(Ok(data)) = tokio::time::timeout(
                    Duration::from_secs(6),
                    index_client
                        .historical_data(&contract, BarSize::Day)
                        .duration(3.days())
                        .what_to_show(HistoricalWhatToShow::Trades)
                        .trading_hours(TradingHours::Regular)
                        .fetch(),
                )
                .await
                {
                    if let Some(latest) = data.bars.last() {
                        let prev = if data.bars.len() >= 2 {
                            data.bars[data.bars.len() - 2].close
                        } else {
                            latest.open
                        };
                        upsert_macro_ticker(
                            &index_cache,
                            &index_events,
                            sym,
                            label_zh,
                            label_en,
                            latest.close,
                            prev,
                            is_vol,
                        )
                        .await;
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    }));

    handles
}

fn spawn_notice_monitor(
    client: Arc<Client>,
    config: BrokerConfig,
    events: EventBridge,
) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        let mut notices = client.notice_stream();
        let mut last_connected = client.is_connected();

        loop {
            tokio::select! {
                maybe_event = notices.next() => {
                    match maybe_event {
                        Some(NoticeEvent::Notice(notice)) => {
                            let level = if notice.code == 1100 || notice.code == 2110 {
                                LogLevel::Error
                            } else if (2100..2200).contains(&notice.code) || notice.code == 10167 {
                                LogLevel::Info
                            } else {
                                LogLevel::Warn
                            };
                            events.emit_log(
                                level,
                                "IBKR-Notice",
                                format!("[{}] {}", notice.code, notice.message),
                            );

                            let link = client.link_state();
                            if matches!(link.tws, TwsLink::Lost { .. }) {
                                events.emit_status(&BrokerStatus {
                                    connected: false,
                                    mode: BrokerMode::Ibkr,
                                    host: config.host.clone(),
                                    port: config.port,
                                    client_id: config.client_id,
                                    message: format!("IBKR 连接中断 [{}]: {}", notice.code, notice.message),
                                });
                            } else if matches!(link.tws, TwsLink::Up) && client.is_connected() {
                                events.emit_status(&BrokerStatus {
                                    connected: true,
                                    mode: BrokerMode::Ibkr,
                                    host: config.host.clone(),
                                    port: config.port,
                                    client_id: config.client_id,
                                    message: format!("IBKR 已连接 ({}:{})", config.host, config.port),
                                });
                            }
                        }
                        Some(other) => {
                            events.emit_log(
                                LogLevel::Warn,
                                "IBKR-Notice",
                                format!("Transport notice: {:?}", other),
                            );
                        }
                        None => {
                            events.emit_status(&BrokerStatus {
                                connected: false,
                                mode: BrokerMode::Ibkr,
                                host: config.host.clone(),
                                port: config.port,
                                client_id: config.client_id,
                                message: "IBKR Socket 已关闭".to_string(),
                            });
                            events.emit_log(
                                LogLevel::Error,
                                "IbkrBroker",
                                "Connection to IB Gateway closed.",
                            );
                            break;
                        }
                    }
                }
                _ = tokio::time::sleep(Duration::from_secs(3)) => {
                    let is_conn = client.is_connected();
                    if is_conn != last_connected {
                        last_connected = is_conn;
                        events.emit_status(&BrokerStatus {
                            connected: is_conn,
                            mode: BrokerMode::Ibkr,
                            host: config.host.clone(),
                            port: config.port,
                            client_id: config.client_id,
                            message: if is_conn {
                                "IBKR 连接已恢复".to_string()
                            } else {
                                "IBKR 连接已断开".to_string()
                            },
                        });
                    }
                }
            }
        }
    })
}

fn spawn_order_stream(
    client: Arc<Client>,
    orders_cache: Arc<RwLock<HashMap<i32, OpenOrder>>>,
    quotes_cache: Arc<RwLock<HashMap<String, Quote>>>,
    positions_cache: Arc<RwLock<HashMap<String, Position>>>,
    account_cache: Arc<RwLock<AccountSummary>>,
    contract_cache: Arc<RwLock<HashMap<String, Contract>>>,
    events: EventBridge,
) -> JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        let mut sub = match client.order_update_stream().await {
            Ok(s) => s,
            Err(e) => {
                events.emit_log(
                    LogLevel::Warn,
                    "IbkrOrders",
                    format!("Unable to attach order update stream: {}", e),
                );
                return;
            }
        };

        while let Some(res) = sub.next().await {
            match res {
                Ok(SubscriptionItem::Data(update)) => match update {
                    OrderUpdate::OpenOrder(data) => {
                        let mut mapped = map_ib_order_data(&data);
                        let mut cache = orders_cache.write().await;
                        if let Some(prev) = cache.get(&mapped.order_id) {
                            if prev.filled > mapped.filled {
                                mapped.filled = prev.filled;
                                mapped.remaining = (mapped.quantity - mapped.filled).max(0.0);
                            }
                            if mapped.avg_fill_price.is_none() {
                                mapped.avg_fill_price = prev.avg_fill_price;
                            }
                        }
                        cache.insert(mapped.order_id, mapped.clone());
                        drop(cache);
                        events.emit_order(&mapped);
                    }
                    OrderUpdate::OrderStatus(st) => {
                        let status_str = format!("{:?}", st.status);
                        let should_refresh = status_str == "Filled" || status_str == "Cancelled";
                        let mut cache = orders_cache.write().await;
                        if let Some(existing) = cache.get_mut(&st.order_id) {
                            existing.status = status_str.clone();
                            existing.filled = st.filled;
                            existing.remaining = st.remaining;
                            if let Some(avg) = st.average_fill_price {
                                if avg > 0.0 {
                                    existing.avg_fill_price = Some(avg);
                                }
                            }
                            existing.timestamp = Utc::now().timestamp_millis();
                            let updated = existing.clone();
                            drop(cache);
                            events.emit_order(&updated);
                        }
                        if should_refresh {
                            let c = client.clone();
                            let qc = quotes_cache.clone();
                            let pc = positions_cache.clone();
                            let ac = account_cache.clone();
                            let cc = contract_cache.clone();
                            let ev = events.clone();
                            tauri::async_runtime::spawn(async move {
                                refresh_account_and_positions_bg(c, qc, pc, ac, cc, ev).await;
                            });
                        }
                    }
                    OrderUpdate::ExecutionData(exec) => {
                        events.emit_log(
                            LogLevel::Success,
                            "IbkrExec",
                            format!(
                                "成交回报: {} {} 股 @ ${:.2} (Order #{})",
                                exec.contract.symbol,
                                exec.execution.shares,
                                exec.execution.price,
                                exec.execution.order_id
                            ),
                        );
                        let c = client.clone();
                        let qc = quotes_cache.clone();
                        let pc = positions_cache.clone();
                        let ac = account_cache.clone();
                        let cc = contract_cache.clone();
                        let ev = events.clone();
                        tauri::async_runtime::spawn(async move {
                            refresh_account_and_positions_bg(c, qc, pc, ac, cc, ev).await;
                        });
                    }
                    _ => {}
                },
                Ok(SubscriptionItem::Notice(n)) => {
                    events.emit_log(
                        LogLevel::Warn,
                        "IbkrOrders",
                        format!("Order notice [{}]: {}", n.code, n.message),
                    );
                }
                Ok(SubscriptionItem::Gap(_)) => {}
                Err(e) => {
                    events.emit_log(
                        LogLevel::Error,
                        "IbkrOrders",
                        format!("Order stream error: {}", e),
                    );
                    break;
                }
            }
        }
    })
}

#[async_trait]
impl BrokerClient for IbkrBroker {
    fn mode(&self) -> BrokerMode {
        BrokerMode::Ibkr
    }

    async fn status(&self) -> BrokerStatus {
        let connected = self.client.is_connected();
        BrokerStatus {
            connected,
            mode: BrokerMode::Ibkr,
            host: self.config.host.clone(),
            port: self.config.port,
            client_id: self.config.client_id,
            message: if connected {
                format!("IBKR 已连接 ({}:{})", self.config.host, self.config.port)
            } else {
                "IBKR 未连接".to_string()
            },
        }
    }

    async fn disconnect(&self) -> Result<(), String> {
        {
            let mut subs = self.subs.lock().await;
            for (_, handle) in subs.quote_tasks.drain() {
                handle.abort();
            }
            if let Some((_, _, handle)) = subs.active_bar_task.take() {
                handle.abort();
            }
        }
        {
            let mut bg = self.bg_tasks.lock().await;
            for handle in bg.drain(..) {
                handle.abort();
            }
        }
        // Explicitly close TCP socket on IB Gateway so reconnecting with the same client_id works cleanly
        self.client.disconnect().await;
        self.events
            .emit_log(LogLevel::Warn, "IbkrBroker", "Disconnected from IB Gateway.");
        Ok(())
    }

    async fn subscribe_quotes(&self, symbols: Vec<String>) -> Result<(), String> {
        let mut desired_list: Vec<String> = Vec::new();
        let mut desired_set: HashSet<String> = HashSet::new();

        for raw in symbols {
            let sym = raw.trim().to_uppercase();
            if !sym.is_empty() && desired_set.insert(sym.clone()) {
                if desired_list.len() >= MAX_CONCURRENT_QUOTE_SUBS {
                    self.events.emit_log(
                        LogLevel::Warn,
                        "IbkrQuotes",
                        format!(
                            "已达到并发行情安全上限 ({})，跳过 {}",
                            MAX_CONCURRENT_QUOTE_SUBS, sym
                        ),
                    );
                    break;
                }
                desired_list.push(sym);
            }
        }

        let mut subs = self.subs.lock().await;

        let stale_symbols: Vec<String> = subs
            .quote_tasks
            .keys()
            .filter(|s| !desired_set.contains(*s))
            .cloned()
            .collect();

        for stale in stale_symbols {
            if let Some(handle) = subs.quote_tasks.remove(&stale) {
                handle.abort();
            }
        }

        for sym in desired_list {
            if subs.quote_tasks.contains_key(&sym) {
                if let Some(cached) = self.quotes_cache.read().await.get(&sym).cloned() {
                    self.events.emit_quote(&cached);
                }
                continue;
            }
            let client = self.client.clone();
            let quotes_cache = self.quotes_cache.clone();
            let macro_cache = self.macro_cache.clone();
            let positions_cache = self.positions_cache.clone();
            let active_bar_state = self.active_bar_state.clone();
            let contract_cache = self.contract_cache.clone();
            let events = self.events.clone();
            let symbol_owned = sym.clone();

            let handle = tauri::async_runtime::spawn(async move {
                let contract = resolve_ib_contract(&client, &contract_cache, &symbol_owned).await;
                let is_index = matches!(contract.security_type, Some(SecurityType::Index));
                let sec_type_str = sec_type_code(&contract.security_type).to_string();
                let mult = contract
                    .multiplier
                    .filter(|m| *m > 0.0 && m.is_finite())
                    .unwrap_or(1.0);

                // For CBOE indexes (SPX/VIX), seed real quote from latest IBKR daily bars since delayed bid/ask are -1
                if is_index {
                    if let Ok(Ok(data)) = tokio::time::timeout(
                        Duration::from_secs(6),
                        client
                            .historical_data(&contract, BarSize::Day)
                            .duration(3.days())
                            .what_to_show(HistoricalWhatToShow::Trades)
                            .trading_hours(TradingHours::Regular)
                            .fetch(),
                    )
                    .await
                    {
                        if let Some(latest) = data.bars.last() {
                            let prev = if data.bars.len() >= 2 {
                                data.bars[data.bars.len() - 2].close
                            } else {
                                latest.open
                            };
                            let change = latest.close - prev;
                            let change_pct = if prev > 0.0 {
                                (change / prev) * 100.0
                            } else {
                                0.0
                            };
                            let q = Quote {
                                symbol: symbol_owned.clone(),
                                last: latest.close,
                                prev_close: prev,
                                day_high: latest.high,
                                day_low: latest.low,
                                change,
                                change_pct,
                                bid: 0.0,
                                bid_size: 0.0,
                                ask: 0.0,
                                ask_size: 0.0,
                                volume: latest.volume.unwrap_or(0.0),
                                turnover: 0.0,
                                implied_vol: None,
                                sec_type: sec_type_str.clone(),
                                multiplier: mult,
                                session: "INDEX".to_string(),
                                timestamp: Utc::now().timestamp_millis(),
                            };
                            quotes_cache
                                .write()
                                .await
                                .insert(symbol_owned.clone(), q.clone());
                            events.emit_quote(&q);
                        }
                    }
                }

                let mut sub = match client.market_data(&contract).streaming().subscribe().await {
                    Ok(s) => s,
                    Err(e) => {
                        events.emit_log(
                            LogLevel::Error,
                            "IbkrQuotes",
                            format!("Failed to subscribe {}: {}", symbol_owned, e),
                        );
                        return;
                    }
                };

                while let Some(item) = sub.next().await {
                    match item {
                        Ok(SubscriptionItem::Data(tick)) => {
                            if let Some(q) = apply_ib_tick(
                                &quotes_cache,
                                &symbol_owned,
                                &sec_type_str,
                                mult,
                                tick,
                            )
                            .await
                            {
                                events.emit_quote(&q);

                                // 1) Sync watchlist equities into macro bar if present
                                if q.last > 0.0
                                    && matches!(
                                        q.symbol.as_str(),
                                        "SPY" | "QQQ" | "DIA" | "IWM" | "AAPL" | "TSLA" | "NVDA"
                                    )
                                {
                                    upsert_macro_ticker(
                                        &macro_cache,
                                        &events,
                                        &q.symbol,
                                        &q.symbol,
                                        &q.symbol,
                                        q.last,
                                        q.prev_close,
                                        false,
                                    )
                                    .await;
                                }

                                // 2) Mark-to-market matching stock OR futures position in real time
                                if q.last > 0.0 {
                                    let mut pos_guard = positions_cache.write().await;
                                    let mut pos_changed = false;
                                    for p in pos_guard.values_mut() {
                                        if !p.is_option && p.symbol == q.symbol {
                                            let p_mult = p.multiplier.max(1.0);
                                            p.market_price = q.last;
                                            p.market_value = q.last * p.quantity * p_mult;
                                            let cost = p.avg_cost * p.quantity * p_mult;
                                            p.unrealized_pnl = p.market_value - cost;
                                            p.unrealized_pnl_pct = if cost.abs() > 1e-6 {
                                                (p.unrealized_pnl / cost.abs()) * 100.0
                                            } else {
                                                0.0
                                            };
                                            pos_changed = true;
                                        }
                                    }
                                    if pos_changed {
                                        let mut vec: Vec<Position> =
                                            pos_guard.values().cloned().collect();
                                        vec.sort_by(|a, b| a.display_symbol.cmp(&b.display_symbol));
                                        drop(pos_guard);
                                        events.emit_positions(&vec);
                                    }
                                }

                                // 3) Drive live incremental K-line bar updates even on delayed Paper feeds
                                if q.last > 0.0 {
                                    let mut bar_guard = active_bar_state.write().await;
                                    if let Some((ref active_sym, tf, ref mut bar)) = *bar_guard {
                                        if active_sym == &q.symbol {
                                            let now_ms = Utc::now().timestamp_millis();
                                            let interval = tf.interval_ms();
                                            let bucket = (now_ms / interval) * interval;
                                            if bucket > bar.timestamp {
                                                *bar = Bar {
                                                    timestamp: bucket,
                                                    open: bar.close,
                                                    high: bar.close.max(q.last),
                                                    low: bar.close.min(q.last),
                                                    close: q.last,
                                                    volume: 0.0,
                                                };
                                            } else {
                                                bar.close = q.last;
                                                if q.last > bar.high {
                                                    bar.high = q.last;
                                                }
                                                if q.last < bar.low {
                                                    bar.low = q.last;
                                                }
                                            }
                                            let evt = BarEvent {
                                                symbol: active_sym.clone(),
                                                timeframe: tf,
                                                bar: bar.clone(),
                                            };
                                            drop(bar_guard);
                                            events.emit_bar(&evt);
                                        }
                                    }
                                }
                            }
                        }
                        Ok(SubscriptionItem::Notice(n)) => {
                            let lvl = if n.code == 10167 {
                                LogLevel::Info
                            } else {
                                LogLevel::Warn
                            };
                            events.emit_log(
                                lvl,
                                "IbkrQuotes",
                                format!("{} [{}]: {}", symbol_owned, n.code, n.message),
                            );
                        }
                        Ok(SubscriptionItem::Gap(_)) => {}
                        Err(e) => {
                            events.emit_log(
                                LogLevel::Error,
                                "IbkrQuotes",
                                format!("Quote stream ended for {}: {}", symbol_owned, e),
                            );
                            break;
                        }
                    }
                }
            });

            subs.quote_tasks.insert(sym, handle);
        }

        Ok(())
    }

    async fn fetch_bars(&self, symbol: &str, timeframe: Timeframe) -> Result<Vec<Bar>, String> {
        let sym = symbol.trim().to_uppercase();

        {
            let mut subs = self.subs.lock().await;
            if let Some((old_sym, old_tf, handle)) = subs.active_bar_task.take() {
                handle.abort();
                self.events.emit_log(
                    LogLevel::Info,
                    "IbkrBars",
                    format!(
                        "已取消旧 K 线订阅 ({} {})，切换至 {} {}",
                        old_sym,
                        old_tf.as_str(),
                        sym,
                        timeframe.as_str()
                    ),
                );
            }
        }

        let mut contract =
            resolve_ib_contract(&self.client, &self.contract_cache, &sym).await;
        let (bar_size, duration) = map_timeframe(timeframe);

        let mut attempt_idx = 0u8;
        let bars = loop {
            let is_index = matches!(contract.security_type, Some(SecurityType::Index));
            let trading_hours = if is_index {
                TradingHours::Regular
            } else {
                TradingHours::Extended
            };

            let sub_attempt = self
                .client
                .historical_data(&contract, bar_size)
                .duration(duration)
                .what_to_show(HistoricalWhatToShow::Trades)
                .trading_hours(trading_hours)
                .subscribe_with_updates()
                .await;

            match sub_attempt {
                Ok(mut sub) => {
                    let mut initial_bars: Vec<Bar> = Vec::new();
                    let mut retry_no_def = false;
                    let deadline = tokio::time::Instant::now() + Duration::from_secs(12);

                    loop {
                        let remaining =
                            deadline.saturating_duration_since(tokio::time::Instant::now());
                        if remaining.is_zero() {
                            break;
                        }
                        match tokio::time::timeout(remaining, sub.next()).await {
                            Ok(Some(Ok(SubscriptionItem::Data(HistoricalDataFrame::Bars(
                                bars,
                            ))))) => {
                                initial_bars = bars.iter().map(map_ib_bar).collect();
                            }
                            Ok(Some(Ok(SubscriptionItem::Data(HistoricalDataFrame::End {
                                ..
                            })))) => {
                                break;
                            }
                            Ok(Some(Ok(SubscriptionItem::Data(HistoricalDataFrame::Update(
                                bar,
                            ))))) => {
                                let mapped = map_ib_bar(&bar);
                                if let Some(last) = initial_bars.last_mut() {
                                    if last.timestamp == mapped.timestamp {
                                        *last = mapped;
                                    } else {
                                        initial_bars.push(mapped);
                                    }
                                } else {
                                    initial_bars.push(mapped);
                                }
                                break;
                            }
                            Ok(Some(Ok(SubscriptionItem::Notice(n)))) => {
                                let lvl = if n.code == 2188 {
                                    LogLevel::Info
                                } else {
                                    LogLevel::Warn
                                };
                                self.events.emit_log(
                                    lvl,
                                    "IbkrBars",
                                    format!("{} [{}]: {}", sym, n.code, n.message),
                                );
                            }
                            Ok(Some(Ok(SubscriptionItem::Gap(_)))) => {}
                            Ok(Some(Err(e))) => {
                                let err_str = e.to_string();
                                if attempt_idx == 0 && err_str.contains("200") {
                                    retry_no_def = true;
                                    break;
                                }
                                return Err(format!(
                                    "IBKR historical bars error for {}: {}",
                                    sym, err_str
                                ));
                            }
                            Ok(None) | Err(_) => break,
                        }
                    }

                    if retry_no_def {
                        attempt_idx += 1;
                        if let Some(discovered) =
                            discover_contract_fallback(&self.client, &self.contract_cache, &sym)
                                .await
                        {
                            self.events.emit_log(
                                LogLevel::Info,
                                "IbkrBars",
                                format!(
                                    "自动识别合约 {} -> {:?} ({} / {})，正在重新拉取 K 线...",
                                    sym,
                                    discovered.security_type,
                                    discovered.exchange,
                                    discovered.local_symbol
                                ),
                            );
                            contract = discovered;
                            continue;
                        }
                        return Err(format!(
                            "未找到 {} 的有效 IBKR 合约定义（请检查代码或交易所）",
                            sym
                        ));
                    }

                    if let Some(last_bar) = initial_bars.last().cloned() {
                        *self.active_bar_state.write().await =
                            Some((sym.clone(), timeframe, last_bar));
                    }

                    let events = self.events.clone();
                    let active_bar_state = self.active_bar_state.clone();
                    let sym_clone = sym.clone();
                    let handle = tauri::async_runtime::spawn(async move {
                        while let Some(item) = sub.next().await {
                            match item {
                                Ok(SubscriptionItem::Data(HistoricalDataFrame::Update(bar))) => {
                                    let mapped = map_ib_bar(&bar);
                                    *active_bar_state.write().await =
                                        Some((sym_clone.clone(), timeframe, mapped.clone()));
                                    events.emit_bar(&BarEvent {
                                        symbol: sym_clone.clone(),
                                        timeframe,
                                        bar: mapped,
                                    });
                                }
                                Ok(SubscriptionItem::Notice(n)) => {
                                    if n.code != 2188 {
                                        events.emit_log(
                                            LogLevel::Warn,
                                            "IbkrBars",
                                            format!("{} [{}]: {}", sym_clone, n.code, n.message),
                                        );
                                    }
                                }
                                Ok(_) => {}
                                Err(e) => {
                                    events.emit_log(
                                        LogLevel::Error,
                                        "IbkrBars",
                                        format!("Live bar stream ended for {}: {}", sym_clone, e),
                                    );
                                    break;
                                }
                            }
                        }
                    });

                    let mut subs = self.subs.lock().await;
                    subs.active_bar_task = Some((sym.clone(), timeframe, handle));
                    break initial_bars;
                }
                Err(sub_err) => {
                    let err_str = sub_err.to_string();
                    if attempt_idx == 0 && err_str.contains("200") {
                        attempt_idx += 1;
                        if let Some(discovered) =
                            discover_contract_fallback(&self.client, &self.contract_cache, &sym)
                                .await
                        {
                            contract = discovered;
                            continue;
                        }
                    }
                    self.events.emit_log(
                        LogLevel::Warn,
                        "IbkrBars",
                        format!(
                            "Live historical update unavailable ({}), falling back to snapshot fetch.",
                            err_str
                        ),
                    );
                    let data = self
                        .client
                        .historical_data(&contract, bar_size)
                        .duration(duration)
                        .what_to_show(HistoricalWhatToShow::Trades)
                        .trading_hours(trading_hours)
                        .fetch()
                        .await
                        .map_err(|e| format!("IBKR historical fetch failed for {}: {}", sym, e))?;

                    let fetched: Vec<Bar> = data.bars.iter().map(map_ib_bar).collect();
                    if let Some(last_bar) = fetched.last().cloned() {
                        *self.active_bar_state.write().await =
                            Some((sym.clone(), timeframe, last_bar));
                    }
                    break fetched;
                }
            }
        };

        let sec_type_str = sec_type_code(&contract.security_type).to_string();
        let mult = contract
            .multiplier
            .filter(|m| *m > 0.0 && m.is_finite())
            .unwrap_or(1.0);
        let is_index = matches!(contract.security_type, Some(SecurityType::Index));

        // Ensure active symbol (e.g., clicked MNQ/MES from Positions) also has a live quote subscription
        let mut current_sub_syms: Vec<String> = {
            let subs = self.subs.lock().await;
            subs.quote_tasks.keys().cloned().collect()
        };
        if !current_sub_syms.contains(&sym) {
            current_sub_syms.push(sym.clone());
            let _ = self.subscribe_quotes(current_sub_syms).await;
        }

        // Ensure quotes_cache has a real price even before streaming ticks arrive (critical for indexes/after-hours/futures)
        if let Some(last_bar) = bars.last() {
            let needs_seed = self
                .quotes_cache
                .read()
                .await
                .get(&sym)
                .map(|q| q.last <= 0.0)
                .unwrap_or(true);
            if needs_seed && last_bar.close > 0.0 {
                let first_open = bars.first().map(|b| b.open).unwrap_or(last_bar.open);
                let change = last_bar.close - first_open;
                let change_pct = if first_open > 0.0 {
                    (change / first_open) * 100.0
                } else {
                    0.0
                };
                let q = Quote {
                    symbol: sym.clone(),
                    last: last_bar.close,
                    prev_close: first_open,
                    day_high: last_bar.high,
                    day_low: last_bar.low,
                    change,
                    change_pct,
                    bid: 0.0,
                    bid_size: 0.0,
                    ask: 0.0,
                    ask_size: 0.0,
                    volume: last_bar.volume,
                    turnover: last_bar.volume * last_bar.close * mult,
                    implied_vol: None,
                    sec_type: sec_type_str,
                    multiplier: mult,
                    session: if is_index {
                        "INDEX".to_string()
                    } else if matches!(contract.security_type, Some(SecurityType::Future)) {
                        "FUT".to_string()
                    } else {
                        "RTH".to_string()
                    },
                    timestamp: Utc::now().timestamp_millis(),
                };
                self.quotes_cache.write().await.insert(sym, q.clone());
                self.events.emit_quote(&q);
            }
        }

        Ok(bars)
    }

    async fn fetch_option_chain(
        &self,
        symbol: &str,
        expiry: Option<String>,
    ) -> Result<OptionChainSnapshot, String> {
        let sym = symbol.trim().to_uppercase();
        let underlying_contract =
            resolve_ib_contract(&self.client, &self.contract_cache, &sym).await;
        let is_index = matches!(underlying_contract.security_type, Some(SecurityType::Index));
        let is_future = matches!(underlying_contract.security_type, Some(SecurityType::Future));
        if is_future {
            return Err(format!(
                "{} 为期货合约（{}），当前期权链面板仅支持美股正股及指数期权",
                sym, underlying_contract.local_symbol
            ));
        }

        // Resolve real underlying spot price (never hardcoded!)
        let mut spot = self
            .quotes_cache
            .read()
            .await
            .get(&sym)
            .map(|q| q.last)
            .filter(|p| *p > 0.0)
            .unwrap_or(0.0);

        if spot <= 0.0 {
            if let Ok(Ok(data)) = tokio::time::timeout(
                Duration::from_secs(5),
                self.client
                    .historical_data(&underlying_contract, BarSize::Day)
                    .duration(2.days())
                    .what_to_show(HistoricalWhatToShow::Trades)
                    .trading_hours(TradingHours::Regular)
                    .fetch(),
            )
            .await
            {
                if let Some(last_b) = data.bars.last() {
                    spot = last_b.close;
                }
            }
        }

        // Fetch & cache real IBKR option chain expiries & strikes
        let cached = self
            .option_grid_cache
            .read()
            .await
            .get(&sym)
            .map(|g| (g.expiries.clone(), g.strikes.clone()));

        let (expiries, all_strikes) = match cached {
            Some(pair) => pair,
            None => {
                let details = tokio::time::timeout(
                    Duration::from_secs(6),
                    self.client.contract_details(&underlying_contract).fetch(),
                )
                .await
                .map_err(|_| format!("查询 {} 合约详情超时", sym))?
                .map_err(|e| format!("查询 {} 合约详情失败: {}", sym, e))?;

                let con_id = details
                    .first()
                    .map(|d| d.contract.contract_id)
                    .filter(|id| *id > 0)
                    .ok_or_else(|| format!("未找到 {} 的 IBKR 合约 ID", sym))?;

                let sec_type = if is_index {
                    SecurityType::Index
                } else {
                    SecurityType::Stock
                };
                let chains = tokio::time::timeout(
                    Duration::from_secs(6),
                    self.client.option_chain(&sym, sec_type, con_id).fetch(),
                )
                .await
                .map_err(|_| format!("拉取 {} 期权链参数超时", sym))?
                .map_err(|e| format!("拉取 {} 期权链参数失败: {}", sym, e))?;

                let best = chains
                    .iter()
                    .find(|c| c.exchange.eq_ignore_ascii_case("SMART"))
                    .or_else(|| chains.iter().max_by_key(|c| c.strikes.len()))
                    .ok_or_else(|| format!("{} 当前没有可用的 IBKR 期权链", sym))?;

                let today = Utc::now().date_naive();
                let mut dated: Vec<(NaiveDate, String)> = best
                    .expirations
                    .iter()
                    .filter_map(|e| e.date())
                    .filter_map(|d| {
                        let nd = NaiveDate::from_ymd_opt(
                            d.year() as i32,
                            d.month() as u32,
                            d.day() as u32,
                        )?;
                        if nd >= today {
                            Some((nd, d.to_string()))
                        } else {
                            None
                        }
                    })
                    .collect();
                dated.sort_by_key(|(nd, _)| *nd);
                dated.dedup_by_key(|(nd, _)| *nd);

                let exps: Vec<OptionExpiryInfo> = dated
                    .into_iter()
                    .take(10)
                    .map(|(nd, ymd)| {
                        let dte = (nd - today).num_days().max(0) as i32;
                        let day = nd.format("%d").to_string().parse::<u32>().unwrap_or(1);
                        let month = nd.format("%m").to_string().parse::<u32>().unwrap_or(1);
                        let is_monthly = (15..=21).contains(&day);
                        OptionExpiryInfo {
                            expiry: ymd,
                            label_zh: if dte == 0 {
                                format!("{}月{}日 (0DTE)", month, day)
                            } else if is_monthly {
                                format!("{}月{}日 ({}天) 月度", month, day, dte)
                            } else {
                                format!("{}月{}日 ({}天)", month, day, dte)
                            },
                            label_en: if dte == 0 {
                                format!("{:02}/{:02} (0DTE)", month, day)
                            } else {
                                format!(
                                    "{:02}/{:02} ({}d){}",
                                    month,
                                    day,
                                    dte,
                                    if is_monthly { " M" } else { "" }
                                )
                            },
                            dte,
                            is_monthly,
                        }
                    })
                    .collect();

                if exps.is_empty() || best.strikes.is_empty() {
                    return Err(format!("{} 返回的 IBKR 期权到期日或行权价为空", sym));
                }

                let mut strikes = best.strikes.clone();
                strikes.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                strikes.dedup_by(|a, b| (*a - *b).abs() < 1e-6);

                self.option_grid_cache.write().await.insert(
                    sym.clone(),
                    CachedOptionGrid {
                        expiries: exps.clone(),
                        strikes: strikes.clone(),
                    },
                );
                (exps, strikes)
            }
        };

        let selected = expiry
            .and_then(|req| expiries.iter().find(|e| e.expiry == req).cloned())
            .unwrap_or_else(|| expiries[0].clone());

        // Pick 10 real strikes tightly centered around real underlying spot (<= 20 legs total)
        let selected_strikes: Vec<f64> = if spot > 0.0 && all_strikes.len() > 10 {
            let closest_idx = all_strikes
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    (**a - spot)
                        .abs()
                        .partial_cmp(&(**b - spot).abs())
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .map(|(i, _)| i)
                .unwrap_or(0);
            let start = closest_idx.saturating_sub(5);
            let end = (start + 10).min(all_strikes.len());
            let start = end.saturating_sub(10);
            all_strikes[start..end].to_vec()
        } else {
            all_strikes.into_iter().take(10).collect()
        };

        let exp_date: ExpirationDate = selected
            .expiry
            .parse()
            .map_err(|e| format!("Invalid expiry {}: {}", selected.expiry, e))?;

        // Concurrently collect REAL IBKR quotes for each Call & Put leg (2.6s bounded window)
        let mut leg_tasks = Vec::with_capacity(selected_strikes.len() * 2);
        for &strike in &selected_strikes {
            for right_kind in [OptionRightKind::C, OptionRightKind::P] {
                let client = self.client.clone();
                let sym_clone = sym.clone();
                let selected_clone = selected.clone();
                let exp_clone = exp_date.clone();
                leg_tasks.push(tauri::async_runtime::spawn(async move {
                    fetch_real_option_leg(
                        client,
                        &sym_clone,
                        &selected_clone,
                        exp_clone,
                        strike,
                        right_kind,
                        spot,
                    )
                    .await
                }));
            }
        }

        let mut leg_map: HashMap<(i64, bool), OptionLegQuote> = HashMap::new();
        for handle in leg_tasks {
            if let Ok(leg) = handle.await {
                let key = ((leg.strike * 100.0).round() as i64, leg.right == OptionRightKind::C);
                leg_map.insert(key, leg);
            }
        }

        let mut rows = Vec::with_capacity(selected_strikes.len());
        let mut total_call_vol: i64 = 0;
        let mut total_put_vol: i64 = 0;
        let mut iv_sum = 0.0_f64;
        let mut iv_count = 0usize;

        for strike in selected_strikes {
            let k = (strike * 100.0).round() as i64;
            let call = leg_map.remove(&(k, true)).unwrap_or_else(|| {
                empty_option_leg(&sym, &selected, strike, OptionRightKind::C, spot)
            });
            let put = leg_map.remove(&(k, false)).unwrap_or_else(|| {
                empty_option_leg(&sym, &selected, strike, OptionRightKind::P, spot)
            });
            total_call_vol += call.volume as i64;
            total_put_vol += put.volume as i64;
            if let Some(v) = call.iv {
                if v > 0.0 {
                    iv_sum += v;
                    iv_count += 1;
                }
            }
            if let Some(v) = put.iv {
                if v > 0.0 {
                    iv_sum += v;
                    iv_count += 1;
                }
            }
            rows.push(OptionChainStrikeRow { strike, call, put });
        }

        let pcr = if total_call_vol > 0 {
            Some(((total_put_vol as f64 / total_call_vol as f64) * 100.0).round() / 100.0)
        } else {
            None
        };
        let avg_iv = if iv_count > 0 {
            Some(((iv_sum / iv_count as f64) * 10.0).round() / 10.0)
        } else {
            None
        };

        self.events.emit_log(
            LogLevel::Info,
            "IbkrOptions",
            format!(
                "已从 IBKR 加载 {} {} 真实期权链（{} 档行权价，现价 ${:.2}）。",
                sym,
                selected.expiry,
                rows.len(),
                spot
            ),
        );

        Ok(OptionChainSnapshot {
            symbol: sym,
            underlying_price: spot,
            iv: avg_iv,
            hv: None,
            pcr,
            expiries,
            selected_expiry: selected.expiry,
            rows,
        })
    }

    async fn get_macro_tickers(&self) -> Result<Vec<MacroTicker>, String> {
        Ok(self.macro_cache.read().await.clone())
    }

    async fn search_symbols(&self, query: &str) -> Result<Vec<SymbolSearchItem>, String> {
        let pattern = query.trim();
        if pattern.is_empty() {
            return Ok(Vec::new());
        }
        match tokio::time::timeout(
            Duration::from_secs(4),
            self.client.matching_symbols(pattern),
        )
        .await
        {
            Ok(Ok(descs)) => {
                let mut seen = HashSet::new();
                let mut out = Vec::new();
                for d in descs {
                    if !matches!(
                        d.contract.security_type,
                        Some(SecurityType::Stock)
                            | Some(SecurityType::Index)
                            | Some(SecurityType::Future)
                    ) {
                        continue;
                    }
                    let ccy = d.contract.currency.to_string();
                    if !ccy.is_empty() && ccy != "USD" {
                        continue;
                    }
                    let sym = d.contract.symbol.to_string().to_uppercase();
                    if sym.is_empty() || !seen.insert(sym.clone()) {
                        continue;
                    }
                    let has_options = d
                        .derivative_security_types
                        .iter()
                        .any(|st| matches!(st, SecurityType::Option));
                    out.push(SymbolSearchItem {
                        symbol: sym,
                        name: d.contract.description.clone(),
                        exchange: d.contract.primary_exchange.to_string(),
                        currency: if ccy.is_empty() {
                            "USD".to_string()
                        } else {
                            ccy
                        },
                        has_options,
                    });
                    if out.len() >= 12 {
                        break;
                    }
                }
                Ok(out)
            }
            _ => Ok(Vec::new()),
        }
    }

    async fn set_market_data_mode(&self, mode: &str) -> Result<(), String> {
        let md_type = if mode == "realtime" {
            MarketDataType::Realtime
        } else {
            MarketDataType::DelayedFrozen
        };
        self.client
            .switch_market_data_type(md_type)
            .await
            .map_err(|e| format!("Failed switching IBKR market data mode: {}", e))?;
        self.events.emit_log(
            LogLevel::Success,
            "IbkrBroker",
            format!("已切换 IBKR 行情数据类型至 {:?}", md_type),
        );
        Ok(())
    }

    async fn place_order(&self, req: OrderRequest) -> Result<OpenOrder, String> {
        let sym = req.symbol.trim().to_uppercase();
        if sym.is_empty() {
            return Err("标的代码不能为空".to_string());
        }
        if req.quantity <= 0.0 {
            return Err("委托数量必须大于 0".to_string());
        }

        let (contract, contract_label, is_option) = if let Some(ref opt) = req.option_contract {
            let exp: ExpirationDate = opt
                .expiry
                .parse()
                .map_err(|e| format!("Invalid option expiry '{}': {}", opt.expiry, e))?;
            let right = match opt.right {
                OptionRightKind::C => OptionRight::Call,
                OptionRightKind::P => OptionRight::Put,
            };
            let right_ch = match opt.right {
                OptionRightKind::C => "C",
                OptionRightKind::P => "P",
            };
            let label = format!("{} {} {:.1}{}", sym, opt.expiry_label, opt.strike, right_ch);
            let mut opt_contract = Contract::option(&sym, exp, opt.strike, right);
            opt_contract.multiplier = Some(opt.multiplier.max(100) as f64);
            (opt_contract, label, true)
        } else {
            let resolved = resolve_ib_contract(&self.client, &self.contract_cache, &sym).await;
            let label = if matches!(resolved.security_type, Some(SecurityType::Future))
                && !resolved.local_symbol.is_empty()
            {
                format!("{} ({})", sym, resolved.local_symbol)
            } else {
                sym.clone()
            };
            (resolved, label, false)
        };

        let mut order = match (req.side, req.order_type) {
            (OrderSide::Buy, OrderType::Mkt) => self
                .client
                .order(&contract)
                .buy(req.quantity)
                .market()
                .build()
                .map_err(|e| e.to_string())?,
            (OrderSide::Buy, OrderType::Lmt) => {
                let price = req
                    .limit_price
                    .filter(|p| *p > 0.0)
                    .ok_or_else(|| "限价单必须输入大于 0 的委托价格".to_string())?;
                self.client
                    .order(&contract)
                    .buy(req.quantity)
                    .limit(price)
                    .build()
                    .map_err(|e| e.to_string())?
            }
            (OrderSide::Buy, OrderType::Stp) => {
                let stop_px = req
                    .stop_price
                    .filter(|p| *p > 0.0)
                    .ok_or_else(|| "条件委托必须输入大于 0 的触发价格".to_string())?;
                self.client
                    .order(&contract)
                    .buy(req.quantity)
                    .stop(stop_px)
                    .build()
                    .map_err(|e| e.to_string())?
            }
            (OrderSide::Sell, OrderType::Mkt) => self
                .client
                .order(&contract)
                .sell(req.quantity)
                .market()
                .build()
                .map_err(|e| e.to_string())?,
            (OrderSide::Sell, OrderType::Lmt) => {
                let price = req
                    .limit_price
                    .filter(|p| *p > 0.0)
                    .ok_or_else(|| "限价单必须输入大于 0 的委托价格".to_string())?;
                self.client
                    .order(&contract)
                    .sell(req.quantity)
                    .limit(price)
                    .build()
                    .map_err(|e| e.to_string())?
            }
            (OrderSide::Sell, OrderType::Stp) => {
                let stop_px = req
                    .stop_price
                    .filter(|p| *p > 0.0)
                    .ok_or_else(|| "条件委托必须输入大于 0 的触发价格".to_string())?;
                self.client
                    .order(&contract)
                    .sell(req.quantity)
                    .stop(stop_px)
                    .build()
                    .map_err(|e| e.to_string())?
            }
        };

        // IBKR rejects Market orders with outside_rth = true; enforce safely
        let effective_outside_rth = if req.order_type == OrderType::Mkt && req.outside_rth {
            self.events.emit_log(
                LogLevel::Warn,
                "IbkrOrder",
                "IBKR 不支持市价单在盘前盘后成交，已自动关闭此笔市价单的 Outside RTH 标志。",
            );
            false
        } else {
            req.outside_rth
        };

        order.outside_rth = effective_outside_rth;
        order.tif = match req.tif {
            TimeInForceKind::Day => TimeInForce::Day,
            TimeInForceKind::Gtc => TimeInForce::GoodTillCanceled,
        };
        order.transmit = true;

        let order_id = self.client.next_order_id();
        order.order_id = order_id;

        self.client
            .submit_order(order_id, &contract, &order)
            .await
            .map_err(|e| {
                let msg = format!("IBKR 下单失败 ({}): {}", contract_label, e);
                self.events.emit_log(LogLevel::Error, "IbkrOrder", &msg);
                msg
            })?;

        let record = OpenOrder {
            order_id,
            symbol: sym,
            contract_label: contract_label.clone(),
            is_option,
            side: req.side,
            order_type: req.order_type,
            quantity: req.quantity,
            filled: 0.0,
            remaining: req.quantity,
            limit_price: req.limit_price,
            stop_price: req.stop_price,
            avg_fill_price: None,
            tif: req.tif,
            outside_rth: effective_outside_rth,
            status: "PreSubmitted".to_string(),
            timestamp: Utc::now().timestamp_millis(),
        };

        self.orders_cache
            .write()
            .await
            .insert(order_id, record.clone());
        self.events.emit_order(&record);
        self.events.emit_log(
            LogLevel::Info,
            "IbkrOrder",
            format!(
                "已提交 IBKR 订单 #{} ({:?} {} {} {:?} {:?}{})",
                order_id,
                req.side,
                req.quantity,
                contract_label,
                req.order_type,
                req.tif,
                if effective_outside_rth { " [EXT]" } else { "" }
            ),
        );

        Ok(record)
    }

    async fn cancel_order(&self, order_id: i32) -> Result<(), String> {
        let _sub = self
            .client
            .cancel_order(order_id)
            .await
            .map_err(|e| format!("IBKR 撤单 #{} 失败: {}", order_id, e))?;

        if let Some(ord) = self.orders_cache.write().await.get_mut(&order_id) {
            ord.status = "PendingCancel".to_string();
            ord.timestamp = Utc::now().timestamp_millis();
            self.events.emit_order(ord);
        }
        self.events.emit_log(
            LogLevel::Warn,
            "IbkrOrder",
            format!("已发送撤单请求 Order #{}", order_id),
        );
        Ok(())
    }

    async fn get_account_snapshot(&self) -> Result<AccountSnapshot, String> {
        refresh_account_and_positions_bg(
            self.client.clone(),
            self.quotes_cache.clone(),
            self.positions_cache.clone(),
            self.account_cache.clone(),
            self.contract_cache.clone(),
            self.events.clone(),
        )
        .await;

        if let Ok(mut ord_sub) = self.client.open_orders().await {
            let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
            while let Ok(Some(item)) = tokio::time::timeout(
                deadline.saturating_duration_since(tokio::time::Instant::now()),
                ord_sub.next(),
            )
            .await
            {
                match item {
                    Ok(SubscriptionItem::Data(Orders::OpenOrder(data))) => {
                        let mapped = map_ib_order_data(&data);
                        self.orders_cache
                            .write()
                            .await
                            .insert(mapped.order_id, mapped);
                    }
                    Ok(SubscriptionItem::Data(Orders::OrderStatus(st))) => {
                        if let Some(existing) = self.orders_cache.write().await.get_mut(&st.order_id)
                        {
                            existing.status = format!("{:?}", st.status);
                            existing.filled = st.filled;
                            existing.remaining = st.remaining;
                            if let Some(avg) = st.average_fill_price {
                                if avg > 0.0 {
                                    existing.avg_fill_price = Some(avg);
                                }
                            }
                        }
                    }
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
        }

        let summary = self.account_cache.read().await.clone();
        let mut positions: Vec<Position> =
            self.positions_cache.read().await.values().cloned().collect();
        positions.sort_by(|a, b| a.display_symbol.cmp(&b.display_symbol));

        let mut open_orders: Vec<OpenOrder> =
            self.orders_cache.read().await.values().cloned().collect();
        open_orders.sort_by(|a, b| b.order_id.cmp(&a.order_id));

        self.events.emit_orders(&open_orders);

        Ok(AccountSnapshot {
            account: summary,
            positions,
            open_orders,
        })
    }
}

fn empty_option_leg(
    symbol: &str,
    exp: &OptionExpiryInfo,
    strike: f64,
    right: OptionRightKind,
    spot: f64,
) -> OptionLegQuote {
    let right_code = match right {
        OptionRightKind::C => "C",
        OptionRightKind::P => "P",
    };
    let itm = match right {
        OptionRightKind::C => spot > 0.0 && strike < spot,
        OptionRightKind::P => spot > 0.0 && strike > spot,
    };
    OptionLegQuote {
        contract_key: format!("{}-{}-{:.2}-{}", symbol, exp.expiry, strike, right_code),
        symbol: symbol.to_string(),
        expiry: exp.expiry.clone(),
        expiry_label_zh: exp.label_zh.clone(),
        expiry_label_en: exp.label_en.clone(),
        dte: exp.dte,
        strike,
        right,
        last: 0.0,
        bid: 0.0,
        ask: 0.0,
        bid_size: 0,
        ask_size: 0,
        volume: 0,
        open_interest: 0,
        iv: None,
        delta: None,
        gamma: None,
        theta: None,
        vega: None,
        itm,
    }
}

async fn fetch_real_option_leg(
    client: Arc<Client>,
    symbol: &str,
    exp: &OptionExpiryInfo,
    exp_date: ExpirationDate,
    strike: f64,
    right_kind: OptionRightKind,
    spot: f64,
) -> OptionLegQuote {
    let mut leg = empty_option_leg(symbol, exp, strike, right_kind, spot);
    let ib_right = match right_kind {
        OptionRightKind::C => OptionRight::Call,
        OptionRightKind::P => OptionRight::Put,
    };
    let mut contract = Contract::option(symbol, exp_date, strike, ib_right);
    contract.multiplier = Some(100.0);

    let Ok(mut sub) = client.market_data(&contract).streaming().subscribe().await else {
        return leg;
    };

    let deadline = tokio::time::Instant::now() + Duration::from_millis(2400);
    let mut close_fallback = 0.0_f64;

    while let Ok(Some(item)) = tokio::time::timeout(
        deadline.saturating_duration_since(tokio::time::Instant::now()),
        sub.next(),
    )
    .await
    {
        if let Ok(SubscriptionItem::Data(tick)) = item {
            match tick {
                TickTypes::Price(p) if p.price > 0.0 => match p.tick_type {
                    TickType::Bid | TickType::DelayedBid => leg.bid = p.price,
                    TickType::Ask | TickType::DelayedAsk => leg.ask = p.price,
                    TickType::Last | TickType::DelayedLast => leg.last = p.price,
                    TickType::Close | TickType::DelayedClose => close_fallback = p.price,
                    _ => {}
                },
                TickTypes::Size(s) if s.size >= 0.0 => match s.tick_type {
                    TickType::BidSize | TickType::DelayedBidSize => leg.bid_size = s.size as i32,
                    TickType::AskSize | TickType::DelayedAskSize => leg.ask_size = s.size as i32,
                    TickType::Volume | TickType::DelayedVolume => leg.volume = s.size as i32,
                    TickType::OptionCallOpenInterest | TickType::OptionPutOpenInterest => {
                        leg.open_interest = s.size as i32;
                    }
                    _ => {}
                },
                TickTypes::PriceSize(ps) => {
                    if ps.price > 0.0 {
                        match ps.price_tick_type {
                            TickType::Bid | TickType::DelayedBid => leg.bid = ps.price,
                            TickType::Ask | TickType::DelayedAsk => leg.ask = ps.price,
                            TickType::Last | TickType::DelayedLast => leg.last = ps.price,
                            TickType::Close | TickType::DelayedClose => close_fallback = ps.price,
                            _ => {}
                        }
                    }
                    if ps.size >= 0.0 {
                        match ps.size_tick_type {
                            TickType::BidSize | TickType::DelayedBidSize => {
                                leg.bid_size = ps.size as i32
                            }
                            TickType::AskSize | TickType::DelayedAskSize => {
                                leg.ask_size = ps.size as i32
                            }
                            TickType::Volume | TickType::DelayedVolume => {
                                leg.volume = ps.size as i32
                            }
                            _ => {}
                        }
                    }
                }
                TickTypes::OptionComputation(opt) => {
                    if let Some(iv) = opt.implied_volatility {
                        if iv > 0.0 && iv < 50.0 {
                            leg.iv = Some((iv * 1000.0).round() / 10.0);
                        }
                    }
                    if let Some(d) = opt.delta {
                        if d.is_finite() && d.abs() <= 1.0 {
                            leg.delta = Some((d * 100.0).round() / 100.0);
                        }
                    }
                    if let Some(g) = opt.gamma {
                        if g.is_finite() && g.abs() < 10.0 {
                            leg.gamma = Some((g * 1000.0).round() / 1000.0);
                        }
                    }
                    if let Some(th) = opt.theta {
                        if th.is_finite() && th.abs() < 100.0 {
                            leg.theta = Some((th * 100.0).round() / 100.0);
                        }
                    }
                    if let Some(v) = opt.vega {
                        if v.is_finite() && v.abs() < 100.0 {
                            leg.vega = Some((v * 100.0).round() / 100.0);
                        }
                    }
                }
                _ => {}
            }

            if leg.bid > 0.0 && leg.ask > 0.0 && leg.last > 0.0 && leg.volume > 0 {
                // Got full real quote bundle; give a tiny window for Greeks then return
                break;
            }
        }
    }

    if leg.last <= 0.0 {
        if leg.bid > 0.0 && leg.ask > 0.0 {
            leg.last = ((leg.bid + leg.ask) / 2.0 * 100.0).round() / 100.0;
        } else if close_fallback > 0.0 {
            leg.last = close_fallback;
        }
    }

    leg
}

fn map_timeframe(tf: Timeframe) -> (BarSize, ibapi::market_data::historical::Duration) {
    match tf {
        Timeframe::M1 => (BarSize::Min, 1.days()),
        Timeframe::M5 => (BarSize::Min5, 3.days()),
        Timeframe::M15 => (BarSize::Min15, 5.days()),
        Timeframe::H1 => (BarSize::Hour, 2.weeks()),
        Timeframe::D1 => (BarSize::Day, 6.months()),
    }
}

fn map_ib_bar(bar: &IbHistBar) -> Bar {
    let ts_ms = match bar.date {
        BarTimestamp::DateTime(dt) => dt.unix_timestamp() * 1000,
        BarTimestamp::Date(d) => {
            let dt = d.midnight().assume_utc();
            dt.unix_timestamp() * 1000
        }
    };
    Bar {
        timestamp: ts_ms,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume.unwrap_or(0.0),
    }
}

fn map_ib_order_data(data: &ibapi::orders::OrderData) -> OpenOrder {
    let side = match data.order.action {
        Action::Buy => OrderSide::Buy,
        _ => OrderSide::Sell,
    };
    let order_type = match data.order.order_type {
        Some(IbOrderType::Market) => OrderType::Mkt,
        Some(IbOrderType::Stop) => OrderType::Stp,
        _ => OrderType::Lmt,
    };
    let tif = match data.order.tif {
        TimeInForce::GoodTillCanceled => TimeInForceKind::Gtc,
        _ => TimeInForceKind::Day,
    };
    let is_option = matches!(data.contract.security_type, Some(SecurityType::Option));
    let sym = data.contract.symbol.to_string().to_uppercase();
    let contract_label = if is_option {
        let exp = data
            .contract
            .last_trade_date_or_contract_month
            .as_ref()
            .map(|d| d.to_string())
            .unwrap_or_default();
        let strike = data.contract.strike.unwrap_or(0.0);
        let right = data.contract.right.map(|r| r.as_str()).unwrap_or("");
        if !exp.is_empty() && strike > 0.0 {
            format!("{} {} {:.1}{}", sym, exp, strike, right)
        } else {
            sym.clone()
        }
    } else {
        sym.clone()
    };
    let status = data.order_state.status.to_string();
    OpenOrder {
        order_id: data.order.order_id,
        symbol: sym,
        contract_label,
        is_option,
        side,
        order_type,
        quantity: data.order.total_quantity,
        filled: 0.0,
        remaining: data.order.total_quantity,
        limit_price: data.order.limit_price,
        stop_price: data.order.aux_price,
        avg_fill_price: None,
        tif,
        outside_rth: data.order.outside_rth,
        status: if status.is_empty() {
            "Submitted".to_string()
        } else {
            status
        },
        timestamp: Utc::now().timestamp_millis(),
    }
}

async fn apply_ib_tick(
    cache: &Arc<RwLock<HashMap<String, Quote>>>,
    symbol: &str,
    sec_type: &str,
    multiplier: f64,
    tick: TickTypes,
) -> Option<Quote> {
    let now_ms = Utc::now().timestamp_millis();
    let mut map = cache.write().await;
    let entry = map.entry(symbol.to_string()).or_insert_with(|| Quote {
        symbol: symbol.to_string(),
        last: 0.0,
        prev_close: 0.0,
        day_high: 0.0,
        day_low: 0.0,
        change: 0.0,
        change_pct: 0.0,
        bid: 0.0,
        bid_size: 0.0,
        ask: 0.0,
        ask_size: 0.0,
        volume: 0.0,
        turnover: 0.0,
        implied_vol: None,
        sec_type: sec_type.to_string(),
        multiplier,
        session: if sec_type == "FUT" {
            "FUT".to_string()
        } else if sec_type == "IND" {
            "INDEX".to_string()
        } else {
            "RTH".to_string()
        },
        timestamp: now_ms,
    });
    entry.sec_type = sec_type.to_string();
    entry.multiplier = multiplier;

    let mut changed = false;
    match tick {
        TickTypes::Price(p) if p.price > 0.0 => match p.tick_type {
            TickType::Last | TickType::DelayedLast => {
                entry.last = p.price;
                if entry.day_high == 0.0 || p.price > entry.day_high {
                    entry.day_high = p.price;
                }
                if entry.day_low == 0.0 || p.price < entry.day_low {
                    entry.day_low = p.price;
                }
                changed = true;
            }
            TickType::Bid | TickType::DelayedBid => {
                entry.bid = p.price;
                changed = true;
            }
            TickType::Ask | TickType::DelayedAsk => {
                entry.ask = p.price;
                changed = true;
            }
            TickType::Close | TickType::DelayedClose => {
                entry.prev_close = p.price;
                if entry.last == 0.0 {
                    entry.last = p.price;
                }
                changed = true;
            }
            TickType::High | TickType::DelayedHigh => {
                entry.day_high = p.price;
                changed = true;
            }
            TickType::Low | TickType::DelayedLow => {
                entry.day_low = p.price;
                changed = true;
            }
            _ => {}
        },
        TickTypes::Size(s) if s.size >= 0.0 => match s.tick_type {
            TickType::BidSize | TickType::DelayedBidSize => {
                entry.bid_size = s.size;
                changed = true;
            }
            TickType::AskSize | TickType::DelayedAskSize => {
                entry.ask_size = s.size;
                changed = true;
            }
            TickType::Volume | TickType::DelayedVolume => {
                entry.volume = s.size;
                entry.turnover = entry.volume * entry.last;
                changed = true;
            }
            _ => {}
        },
        TickTypes::PriceSize(ps) => {
            if ps.price > 0.0 {
                match ps.price_tick_type {
                    TickType::Last | TickType::DelayedLast => {
                        entry.last = ps.price;
                        changed = true;
                    }
                    TickType::Bid | TickType::DelayedBid => {
                        entry.bid = ps.price;
                        changed = true;
                    }
                    TickType::Ask | TickType::DelayedAsk => {
                        entry.ask = ps.price;
                        changed = true;
                    }
                    TickType::Close | TickType::DelayedClose => {
                        entry.prev_close = ps.price;
                        if entry.last == 0.0 {
                            entry.last = ps.price;
                        }
                        changed = true;
                    }
                    TickType::High | TickType::DelayedHigh => {
                        entry.day_high = ps.price;
                        changed = true;
                    }
                    TickType::Low | TickType::DelayedLow => {
                        entry.day_low = ps.price;
                        changed = true;
                    }
                    _ => {}
                }
            }
            if ps.size >= 0.0 {
                match ps.size_tick_type {
                    TickType::BidSize | TickType::DelayedBidSize => {
                        entry.bid_size = ps.size;
                        changed = true;
                    }
                    TickType::AskSize | TickType::DelayedAskSize => {
                        entry.ask_size = ps.size;
                        changed = true;
                    }
                    TickType::Volume | TickType::DelayedVolume => {
                        entry.volume = ps.size;
                        entry.turnover = entry.volume * entry.last;
                        changed = true;
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }

    if !changed {
        return None;
    }

    if entry.last == 0.0 && entry.bid > 0.0 && entry.ask > 0.0 {
        entry.last = (entry.bid + entry.ask) / 2.0;
    }
    if entry.prev_close > 0.0 && entry.last > 0.0 {
        entry.change = entry.last - entry.prev_close;
        entry.change_pct = (entry.change / entry.prev_close) * 100.0;
    }
    entry.timestamp = now_ms;
    Some(entry.clone())
}
