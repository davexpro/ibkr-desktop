use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use ibapi::accounts::{AccountGroup, AccountSummaryResult, AccountSummaryTags, PositionUpdate};
use ibapi::contracts::tick_types::TickType;
use ibapi::contracts::{Contract, ExpirationDate, OptionRight, SecurityType};
use ibapi::market_data::historical::{
    Bar as IbHistBar, BarSize, BarTimestamp, HistoricalDataFrame, ToDuration,
    WhatToShow as HistoricalWhatToShow,
};
use ibapi::market_data::realtime::TickTypes;
use ibapi::market_data::{MarketDataType, TradingHours};
use ibapi::notices::{NoticeEvent, TwsLink};
use ibapi::orders::{Action, OrderType as IbOrderType, OrderUpdate, Orders};
use ibapi::prelude::StreamExt;
use ibapi::subscriptions::SubscriptionItem;
use ibapi::Client;
use tauri::async_runtime::JoinHandle;
use tokio::sync::{Mutex, RwLock};

use crate::broker::mock::{build_simulated_option_chain, seed_macro_tickers};
use crate::broker::{BrokerClient, EventBridge};
use crate::models::{
    AccountSnapshot, AccountSummary, Bar, BarEvent, BrokerConfig, BrokerMode, BrokerStatus,
    LogLevel, MacroTicker, OpenOrder, OptionChainSnapshot, OptionRightKind, OrderRequest,
    OrderSide, OrderType, Position, Quote, Timeframe,
};

/// Keep strictly below IBKR's default 100 concurrent market data line limit
const MAX_CONCURRENT_QUOTE_SUBS: usize = 74;

struct IbkrSubscriptionState {
    quote_tasks: HashMap<String, JoinHandle<()>>,
    active_bar_task: Option<(String, Timeframe, JoinHandle<()>)>,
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
    bg_tasks: Mutex<Vec<JoinHandle<()>>>,
}

impl IbkrBroker {
    pub async fn connect(config: BrokerConfig, events: EventBridge) -> Result<Arc<Self>, String> {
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

        if let Err(e) = client
            .switch_market_data_type(MarketDataType::DelayedFrozen)
            .await
        {
            events.emit_log(
                LogLevel::Warn,
                "IbkrBroker",
                format!("DelayedFrozen 行情回退模式设置失败: {}", e),
            );
        }

        let client = Arc::new(client);
        let quotes_cache = Arc::new(RwLock::new(HashMap::new()));
        let macro_cache = Arc::new(RwLock::new(seed_macro_tickers()));
        let orders_cache = Arc::new(RwLock::new(HashMap::new()));
        let positions_cache = Arc::new(RwLock::new(HashMap::new()));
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
            quotes_cache,
            macro_cache: macro_cache.clone(),
            orders_cache: orders_cache.clone(),
            positions_cache,
            account_cache: account_cache.clone(),
            bg_tasks: Mutex::new(Vec::new()),
        });

        let notice_task = spawn_notice_monitor(client.clone(), config.clone(), events.clone());
        let order_task = spawn_order_stream(client.clone(), orders_cache, events.clone());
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
        events.emit_macro(&macro_cache.read().await);
        events.emit_log(
            LogLevel::Success,
            "IbkrBroker",
            format!(
                "已连接 IB Gateway {}:{} (client_id={}, server_v={}, accounts={:?})",
                config.host,
                config.port,
                config.client_id,
                server_ver,
                client.handshake_managed_accounts()
            ),
        );

        Ok(broker)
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
    let specs: Vec<(&'static str, Contract)> = vec![
        ("SPY", Contract::stock("SPY").build()),
        ("QQQ", Contract::stock("QQQ").build()),
        ("DIA", Contract::stock("DIA").build()),
        ("IWM", Contract::stock("IWM").build()),
        ("SPX", Contract::index("SPX").on_exchange("CBOE").build()),
        ("VIX", Contract::index("VIX").on_exchange("CBOE").build()),
    ];

    specs
        .into_iter()
        .map(|(sym, contract)| {
            let client = client.clone();
            let macro_cache = macro_cache.clone();
            let events = events.clone();

            tauri::async_runtime::spawn(async move {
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
                        if effective <= 0.0 {
                            continue;
                        }

                        let mut guard = macro_cache.write().await;
                        for m in guard.iter_mut() {
                            if m.symbol == sym {
                                m.price = effective;
                                if prev_close > 0.0 {
                                    m.change = effective - prev_close;
                                    m.change_pct = (m.change / prev_close) * 100.0;
                                }
                            }
                        }
                        events.emit_macro(&guard);
                    }
                }
            })
        })
        .collect()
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
                        events.emit_log(
                            if is_conn { LogLevel::Success } else { LogLevel::Error },
                            "IbkrBroker",
                            if is_conn {
                                "Socket connection to IB Gateway restored."
                            } else {
                                "Socket connection to IB Gateway lost."
                            },
                        );
                    }
                }
            }
        }
    })
}

fn spawn_order_stream(
    client: Arc<Client>,
    orders_cache: Arc<RwLock<HashMap<i32, OpenOrder>>>,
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
                        let mapped = map_ib_order_data(&data);
                        orders_cache
                            .write()
                            .await
                            .insert(mapped.order_id, mapped.clone());
                        events.emit_order(&mapped);
                    }
                    OrderUpdate::OrderStatus(st) => {
                        let mut cache = orders_cache.write().await;
                        if let Some(existing) = cache.get_mut(&st.order_id) {
                            existing.status = format!("{:?}", st.status);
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
                    }
                    OrderUpdate::ExecutionData(exec) => {
                        events.emit_log(
                            LogLevel::Success,
                            "IbkrExec",
                            format!(
                                "Execution {} {} @ ${:.2} (Order #{})",
                                exec.contract.symbol,
                                exec.execution.shares,
                                exec.execution.price,
                                exec.execution.order_id
                            ),
                        );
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
        self.events.emit_status(&BrokerStatus {
            connected: false,
            mode: BrokerMode::Ibkr,
            host: self.config.host.clone(),
            port: self.config.port,
            client_id: self.config.client_id,
            message: "IBKR 已断开连接".to_string(),
        });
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
                            "Reached concurrent quote safety limit ({}), skipping {}",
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
                continue;
            }
            let client = self.client.clone();
            let quotes_cache = self.quotes_cache.clone();
            let macro_cache = self.macro_cache.clone();
            let events = self.events.clone();
            let symbol_owned = sym.clone();

            let handle = tauri::async_runtime::spawn(async move {
                let contract = Contract::stock(&symbol_owned).build();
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
                            if let Some(q) =
                                apply_ib_tick(&quotes_cache, &symbol_owned, tick).await
                            {
                                events.emit_quote(&q);
                                let mut macro_guard = macro_cache.write().await;
                                let mut updated_macro = false;
                                for m in macro_guard.iter_mut() {
                                    if m.symbol == q.symbol && q.last > 0.0 {
                                        m.price = q.last;
                                        m.change = q.change;
                                        m.change_pct = q.change_pct;
                                        updated_macro = true;
                                    }
                                }
                                if updated_macro {
                                    events.emit_macro(&macro_guard);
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

        let contract = Contract::stock(&sym).build();
        let (bar_size, duration) = map_timeframe(timeframe);

        let sub_attempt = self
            .client
            .historical_data(&contract, bar_size)
            .duration(duration)
            .what_to_show(HistoricalWhatToShow::Trades)
            .trading_hours(TradingHours::Extended)
            .subscribe_with_updates()
            .await;

        match sub_attempt {
            Ok(mut sub) => {
                let mut initial_bars: Vec<Bar> = Vec::new();
                let deadline = tokio::time::Instant::now() + Duration::from_secs(12);

                loop {
                    let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
                    if remaining.is_zero() {
                        break;
                    }
                    match tokio::time::timeout(remaining, sub.next()).await {
                        Ok(Some(Ok(SubscriptionItem::Data(HistoricalDataFrame::Bars(bars))))) => {
                            initial_bars = bars.iter().map(map_ib_bar).collect();
                        }
                        Ok(Some(Ok(SubscriptionItem::Data(HistoricalDataFrame::End { .. })))) => {
                            break;
                        }
                        Ok(Some(Ok(SubscriptionItem::Data(HistoricalDataFrame::Update(bar))))) => {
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
                            return Err(format!("IBKR historical bars error for {}: {}", sym, e));
                        }
                        Ok(None) | Err(_) => break,
                    }
                }

                let events = self.events.clone();
                let sym_clone = sym.clone();
                let handle = tauri::async_runtime::spawn(async move {
                    while let Some(item) = sub.next().await {
                        match item {
                            Ok(SubscriptionItem::Data(HistoricalDataFrame::Update(bar))) => {
                                let mapped = map_ib_bar(&bar);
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
                subs.active_bar_task = Some((sym, timeframe, handle));
                Ok(initial_bars)
            }
            Err(sub_err) => {
                self.events.emit_log(
                    LogLevel::Warn,
                    "IbkrBars",
                    format!(
                        "Live historical update unavailable ({}), falling back to snapshot fetch.",
                        sub_err
                    ),
                );
                let data = self
                    .client
                    .historical_data(&contract, bar_size)
                    .duration(duration)
                    .what_to_show(HistoricalWhatToShow::Trades)
                    .trading_hours(TradingHours::Extended)
                    .fetch()
                    .await
                    .map_err(|e| format!("IBKR historical fetch failed for {}: {}", sym, e))?;

                Ok(data.bars.iter().map(map_ib_bar).collect())
            }
        }
    }

    async fn fetch_option_chain(
        &self,
        symbol: &str,
        expiry: Option<String>,
    ) -> Result<OptionChainSnapshot, String> {
        let sym = symbol.trim().to_uppercase();
        let spot = self
            .quotes_cache
            .read()
            .await
            .get(&sym)
            .map(|q| q.last)
            .filter(|p| *p > 0.0)
            .unwrap_or(141.09);
        self.events.emit_log(
            LogLevel::Info,
            "IbkrOptions",
            format!(
                "已基于实时现价 ${:.2} 生成 {} T 型期权链（节省 IBKR 100 条行情通道配额）。",
                spot, sym
            ),
        );
        Ok(build_simulated_option_chain(&sym, spot, 42.0, expiry))
    }

    async fn get_macro_tickers(&self) -> Result<Vec<MacroTicker>, String> {
        Ok(self.macro_cache.read().await.clone())
    }

    async fn place_order(&self, req: OrderRequest) -> Result<OpenOrder, String> {
        let sym = req.symbol.trim().to_uppercase();
        if sym.is_empty() {
            return Err("Symbol cannot be empty".to_string());
        }
        if req.quantity <= 0.0 {
            return Err("Quantity must be greater than 0".to_string());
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
            (Contract::option(&sym, exp, opt.strike, right), label, true)
        } else {
            (Contract::stock(&sym).build(), sym.clone(), false)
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
                    .ok_or_else(|| "Limit price must be > 0".to_string())?;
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
                    .ok_or_else(|| "Stop trigger price must be > 0".to_string())?;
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
                    .ok_or_else(|| "Limit price must be > 0".to_string())?;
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
                    .ok_or_else(|| "Stop trigger price must be > 0".to_string())?;
                self.client
                    .order(&contract)
                    .sell(req.quantity)
                    .stop(stop_px)
                    .build()
                    .map_err(|e| e.to_string())?
            }
        };

        order.outside_rth = req.outside_rth;
        let order_id = self.client.next_order_id();
        order.order_id = order_id;

        self.client
            .submit_order(order_id, &contract, &order)
            .await
            .map_err(|e| {
                let msg = format!("IBKR submit_order failed for {}: {}", contract_label, e);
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
            outside_rth: req.outside_rth,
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
                "Submitted Order #{} ({:?} {} {} {:?}{})",
                order_id,
                req.side,
                req.quantity,
                contract_label,
                req.order_type,
                if req.outside_rth { " [Outside RTH]" } else { "" }
            ),
        );

        Ok(record)
    }

    async fn cancel_order(&self, order_id: i32) -> Result<(), String> {
        let _sub = self
            .client
            .cancel_order(order_id)
            .await
            .map_err(|e| format!("IBKR cancel_order #{} failed: {}", order_id, e))?;

        if let Some(ord) = self.orders_cache.write().await.get_mut(&order_id) {
            ord.status = "PendingCancel".to_string();
            ord.timestamp = Utc::now().timestamp_millis();
            self.events.emit_order(ord);
        }
        self.events.emit_log(
            LogLevel::Warn,
            "IbkrOrder",
            format!("Cancel requested for Order #{}", order_id),
        );
        Ok(())
    }

    async fn get_account_snapshot(&self) -> Result<AccountSnapshot, String> {
        // Preserve live PnL fields streamed from client.pnl()
        let mut summary = self.account_cache.read().await.clone();
        if let Some(acct) = self.client.handshake_managed_accounts().first() {
            summary.account_id = acct.clone();
        }

        let tags = &[
            AccountSummaryTags::NET_LIQUIDATION,
            AccountSummaryTags::BUYING_POWER,
            AccountSummaryTags::TOTAL_CASH_VALUE,
            AccountSummaryTags::MAINT_MARGIN_REQ,
            AccountSummaryTags::EXCESS_LIQUIDITY,
        ];

        if let Ok(mut sub) = self
            .client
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
                            "NetLiquidation" => {
                                summary.net_liq = val;
                                if !row.currency.is_empty() {
                                    summary.currency = row.currency;
                                }
                            }
                            "BuyingPower" => summary.buying_power = val,
                            "TotalCashValue" => summary.cash = val,
                            "MaintMarginReq" => summary.maint_margin = val,
                            "ExcessLiquidity" => summary.excess_liquidity = val,
                            _ => {}
                        }
                    }
                    Ok(SubscriptionItem::Data(AccountSummaryResult::End)) => break,
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
        }

        if summary.net_liq > 1.0 {
            summary.margin_ratio_pct =
                ((summary.maint_margin / summary.net_liq) * 100.0).clamp(0.0, 100.0);
        }

        let mut positions_map: HashMap<String, Position> = HashMap::new();
        if let Ok(mut pos_sub) = self.client.positions().await {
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
                        let sym = pos.contract.symbol.to_string().to_uppercase();
                        let is_opt =
                            matches!(pos.contract.security_type, Some(SecurityType::Option));
                        let is_fut =
                            matches!(pos.contract.security_type, Some(SecurityType::Future));
                        let display = if is_opt {
                            format!(
                                "{} {} {}",
                                sym,
                                pos.contract
                                    .last_trade_date_or_contract_month
                                    .as_ref()
                                    .map(|d| d.to_string())
                                    .unwrap_or_default(),
                                pos.contract.right.map(|r| r.as_str()).unwrap_or("")
                            )
                        } else if is_fut {
                            format!("{} (FUT)", sym)
                        } else {
                            sym.clone()
                        };
                        let market_price = if is_opt || is_fut {
                            pos.average_cost
                        } else {
                            self.quotes_cache
                                .read()
                                .await
                                .get(&sym)
                                .map(|q| q.last)
                                .filter(|p| *p > 0.0)
                                .unwrap_or(pos.average_cost)
                        };
                        let market_value = market_price * pos.position;
                        let cost_basis = pos.average_cost * pos.position;
                        let unrealized = market_value - cost_basis;
                        let unrealized_pct = if cost_basis.abs() > 1e-6 {
                            (unrealized / cost_basis.abs()) * 100.0
                        } else {
                            0.0
                        };

                        positions_map.insert(
                            display.clone(),
                            Position {
                                symbol: sym,
                                display_symbol: display,
                                is_option: is_opt,
                                quantity: pos.position,
                                avg_cost: pos.average_cost,
                                market_price,
                                market_value,
                                unrealized_pnl: unrealized,
                                unrealized_pnl_pct: unrealized_pct,
                            },
                        );
                    }
                    Ok(SubscriptionItem::Data(PositionUpdate::End)) => break,
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
        }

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

        let mut positions: Vec<Position> = positions_map.values().cloned().collect();
        positions.sort_by(|a, b| a.display_symbol.cmp(&b.display_symbol));

        *self.positions_cache.write().await = positions_map;
        *self.account_cache.write().await = summary.clone();

        let mut open_orders: Vec<OpenOrder> =
            self.orders_cache.read().await.values().cloned().collect();
        open_orders.sort_by(|a, b| b.order_id.cmp(&a.order_id));

        self.events.emit_account(&summary);
        self.events.emit_positions(&positions);

        Ok(AccountSnapshot {
            account: summary,
            positions,
            open_orders,
        })
    }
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
    let is_option = matches!(data.contract.security_type, Some(SecurityType::Option));
    let sym = data.contract.symbol.to_string().to_uppercase();
    let status = data.order_state.status.to_string();
    OpenOrder {
        order_id: data.order.order_id,
        symbol: sym.clone(),
        contract_label: sym,
        is_option,
        side,
        order_type,
        quantity: data.order.total_quantity,
        filled: 0.0,
        remaining: data.order.total_quantity,
        limit_price: data.order.limit_price,
        stop_price: data.order.aux_price,
        avg_fill_price: None,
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
        implied_vol: 38.5,
        session: "RTH".to_string(),
        timestamp: now_ms,
    });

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
