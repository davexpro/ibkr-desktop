use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{Datelike, Duration as ChronoDuration, Utc};
use rand::Rng;
use tokio::sync::RwLock;
use tauri::async_runtime::JoinHandle;

use crate::broker::{BrokerClient, EventBridge};
use crate::models::{
    AccountSnapshot, AccountSummary, Bar, BarEvent, BrokerMode, BrokerStatus, LogLevel,
    MacroTicker, OpenOrder, OptionChainSnapshot, OptionChainStrikeRow, OptionExpiryInfo,
    OptionLegQuote, OptionRightKind, OrderRequest, OrderSide, OrderType, Position, Quote,
    Timeframe,
};

struct PositionRecord {
    symbol: String,
    display_symbol: String,
    is_option: bool,
    multiplier: f64,
    quantity: f64,
    avg_cost: f64,
    last_known_price: f64,
}

struct MockInner {
    connected: bool,
    cash: f64,
    realized_pnl: f64,
    starting_net_liq: f64,
    next_order_id: i32,
    subscribed_symbols: HashSet<String>,
    quotes: HashMap<String, Quote>,
    macro_tickers: Vec<MacroTicker>,
    positions: HashMap<String, PositionRecord>,
    orders: HashMap<i32, OpenOrder>,
    active_chart: Option<(String, Timeframe)>,
    bars_cache: HashMap<(String, Timeframe), Vec<Bar>>,
}

pub struct MockBroker {
    inner: Arc<RwLock<MockInner>>,
    events: EventBridge,
    engine_task: RwLock<Option<JoinHandle<()>>>,
}

impl MockBroker {
    pub fn start(events: EventBridge, initial_watchlist: Vec<String>) -> Arc<Self> {
        let now_ms = Utc::now().timestamp_millis();
        let mut quotes = HashMap::new();
        let mut subscribed_symbols = HashSet::new();

        for sym in &initial_watchlist {
            let s = sym.trim().to_uppercase();
            if !s.is_empty() {
                subscribed_symbols.insert(s.clone());
                quotes.insert(s.clone(), seed_quote(&s, now_ms));
            }
        }

        // Seed realistic active positions matching Version B prototype feel
        let mut positions = HashMap::new();
        let seed_positions = [
            ("NVDA", 600.0, 129.50),
            ("AAPL", 350.0, 234.80),
            ("TSLA", 150.0, 394.08),
        ];
        for (sym, qty, avg) in seed_positions {
            let q = quotes
                .entry(sym.to_string())
                .or_insert_with(|| seed_quote(sym, now_ms));
            positions.insert(
                sym.to_string(),
                PositionRecord {
                    symbol: sym.to_string(),
                    display_symbol: sym.to_string(),
                    is_option: false,
                    multiplier: 1.0,
                    quantity: qty,
                    avg_cost: avg,
                    last_known_price: q.last,
                },
            );
        }

        // Seed a resting NVDA limit buy order so Open Orders & chart reference line appear immediately
        let mut orders = HashMap::new();
        orders.insert(
            1001,
            OpenOrder {
                order_id: 1001,
                symbol: "NVDA".to_string(),
                contract_label: "NVDA".to_string(),
                is_option: false,
                side: OrderSide::Buy,
                order_type: OrderType::Lmt,
                quantity: 100.0,
                filled: 0.0,
                remaining: 100.0,
                limit_price: Some(136.50),
                stop_price: None,
                avg_fill_price: None,
                outside_rth: true,
                status: "Submitted".to_string(),
                timestamp: now_ms,
            },
        );

        let initial_macro = seed_macro_tickers();
        let inner = Arc::new(RwLock::new(MockInner {
            connected: true,
            cash: 52_770.0,
            realized_pnl: 1_218.65,
            starting_net_liq: 280_400.0,
            next_order_id: 1002,
            subscribed_symbols,
            quotes,
            macro_tickers: initial_macro,
            positions,
            orders,
            active_chart: Some(("NVDA".to_string(), Timeframe::M5)),
            bars_cache: HashMap::new(),
        }));

        let broker = Arc::new(Self {
            inner: inner.clone(),
            events: events.clone(),
            engine_task: RwLock::new(None),
        });

        let handle = tauri::async_runtime::spawn(run_mock_engine(inner, events.clone()));
        if let Ok(mut guard) = broker.engine_task.try_write() {
            *guard = Some(handle);
        }

        events.emit_status(&BrokerStatus {
            connected: true,
            mode: BrokerMode::Mock,
            host: "mock://local-sim".to_string(),
            port: 4002,
            client_id: 101,
            message: "模拟行情与撮合引擎运行中 (500ms)".to_string(),
        });
        events.emit_log(
            LogLevel::Success,
            "MockBroker",
            "Simulation engine active — streaming 500ms equity quotes, SPX/SPY/QQQ/VIX macro tape, bars & option chain.",
        );

        broker
    }
}

async fn run_mock_engine(inner: Arc<RwLock<MockInner>>, events: EventBridge) {
    let mut ticker = tokio::time::interval(Duration::from_millis(500));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        ticker.tick().await;
        let now_ms = Utc::now().timestamp_millis();

        let (quotes_to_emit, macro_to_emit, bar_to_emit, filled_orders, account_summary, positions_vec) = {
            let mut state = inner.write().await;
            if !state.connected {
                break;
            }

            let mut rng = rand::rng();
            let symbols: Vec<String> = state.subscribed_symbols.iter().cloned().collect();
            let mut emitted_quotes = Vec::with_capacity(symbols.len());

            for sym in symbols {
                let quote = state
                    .quotes
                    .entry(sym.clone())
                    .or_insert_with(|| seed_quote(&sym, now_ms));

                let vol_factor = symbol_volatility(&sym);
                let delta_pct: f64 = rng.random_range(-vol_factor..vol_factor);
                let new_last = round2((quote.last * (1.0 + delta_pct)).max(1.0));
                let spread = round2((new_last * 0.00035).max(0.01));
                let bid = round2((new_last - spread / 2.0).max(0.01));
                let ask = round2(bid + spread);
                let bid_size = (rng.random_range(2..=45) * 100) as f64;
                let ask_size = (rng.random_range(2..=45) * 100) as f64;
                let trade_vol = rng.random_range(80..=2400) as f64;

                quote.last = new_last;
                if new_last > quote.day_high {
                    quote.day_high = new_last;
                }
                if new_last < quote.day_low {
                    quote.day_low = new_last;
                }
                quote.change = round2(new_last - quote.prev_close);
                quote.change_pct = if quote.prev_close > 0.0 {
                    round2((quote.change / quote.prev_close) * 100.0)
                } else {
                    0.0
                };
                quote.bid = bid;
                quote.bid_size = bid_size;
                quote.ask = ask;
                quote.ask_size = ask_size;
                quote.volume += trade_vol;
                quote.turnover += trade_vol * new_last;
                quote.implied_vol = round2(
                    (quote.implied_vol + rng.random_range(-0.08_f64..0.08_f64)).clamp(12.0, 120.0),
                );
                quote.timestamp = now_ms;

                emitted_quotes.push(quote.clone());
            }

            // Update macro scrolling ticker bar (SPX / SPY / QQQ / VIX / DIA / IWM / US10Y / AAPL / TSLA)
            let quotes_snapshot: HashMap<String, Quote> = state.quotes.clone();
            for item in &mut state.macro_tickers {
                if let Some(q) = quotes_snapshot.get(&item.symbol) {
                    item.price = q.last;
                    item.change = q.change;
                    item.change_pct = q.change_pct;
                } else {
                    let step = if item.is_volatility {
                        0.0032
                    } else if item.is_yield {
                        0.0008
                    } else {
                        0.00055
                    };
                    let move_pct: f64 = rng.random_range(-step..step);
                    let prev_base = item.price - item.change;
                    let next_price = round2((item.price * (1.0 + move_pct)).max(0.5));
                    item.price = next_price;
                    item.change = round2(next_price - prev_base);
                    item.change_pct = if prev_base.abs() > 1e-6 {
                        round2((item.change / prev_base) * 100.0)
                    } else {
                        0.0
                    };
                }
            }
            let emitted_macro = state.macro_tickers.clone();

            // Update active chart latest bar
            let bar_event = if let Some((ref sym, tf)) = state.active_chart.clone() {
                if let Some(q) = state.quotes.get(sym).cloned() {
                    let bars = state
                        .bars_cache
                        .entry((sym.clone(), tf))
                        .or_insert_with(|| generate_historical_bars(sym, tf, q.last, now_ms));

                    let interval = tf.interval_ms();
                    let bucket_ts = (now_ms / interval) * interval;
                    let inc_vol = rng.random_range(120..=2400) as f64;

                    let updated_bar = match bars.last_mut() {
                        Some(last_bar) if last_bar.timestamp == bucket_ts => {
                            last_bar.close = q.last;
                            if q.last > last_bar.high {
                                last_bar.high = q.last;
                            }
                            if q.last < last_bar.low {
                                last_bar.low = q.last;
                            }
                            last_bar.volume += inc_vol;
                            last_bar.clone()
                        }
                        _ => {
                            let prev_close = bars.last().map(|b| b.close).unwrap_or(q.last);
                            let new_bar = Bar {
                                timestamp: bucket_ts,
                                open: prev_close,
                                high: prev_close.max(q.last),
                                low: prev_close.min(q.last),
                                close: q.last,
                                volume: inc_vol,
                            };
                            bars.push(new_bar.clone());
                            if bars.len() > 500 {
                                bars.remove(0);
                            }
                            new_bar
                        }
                    };

                    Some(BarEvent {
                        symbol: sym.clone(),
                        timeframe: tf,
                        bar: updated_bar,
                    })
                } else {
                    None
                }
            } else {
                None
            };

            // Check resting LMT & STP orders for simulated fill
            let order_ids: Vec<i32> = state.orders.keys().copied().collect();
            let mut newly_filled = Vec::new();
            for oid in order_ids {
                let maybe_fill = state.orders.get(&oid).and_then(|ord| {
                    if ord.status != "Submitted" || ord.is_option {
                        return None;
                    }
                    let q = state.quotes.get(&ord.symbol)?;
                    match ord.order_type {
                        OrderType::Lmt => {
                            let lmt = ord.limit_price?;
                            let triggered = match ord.side {
                                OrderSide::Buy => q.ask <= lmt,
                                OrderSide::Sell => q.bid >= lmt,
                            };
                            if triggered {
                                Some((ord.symbol.clone(), ord.contract_label.clone(), ord.side, ord.remaining, lmt))
                            } else {
                                None
                            }
                        }
                        OrderType::Stp => {
                            let stp = ord.stop_price?;
                            let triggered = match ord.side {
                                OrderSide::Buy => q.last >= stp,
                                OrderSide::Sell => q.last <= stp,
                            };
                            if triggered {
                                let fill_px = match ord.side {
                                    OrderSide::Buy => q.ask,
                                    OrderSide::Sell => q.bid,
                                };
                                Some((ord.symbol.clone(), ord.contract_label.clone(), ord.side, ord.remaining, fill_px))
                            } else {
                                None
                            }
                        }
                        OrderType::Mkt => None,
                    }
                });

                if let Some((sym, label, side, qty, fill_price)) = maybe_fill {
                    apply_fill_locked(&mut state, &sym, &sym, &label, false, 1.0, side, qty, fill_price);
                    if let Some(ord) = state.orders.get_mut(&oid) {
                        ord.filled = ord.quantity;
                        ord.remaining = 0.0;
                        ord.avg_fill_price = Some(fill_price);
                        ord.status = "Filled".to_string();
                        ord.timestamp = now_ms;
                        newly_filled.push(ord.clone());
                    }
                }
            }

            let (account, positions) = compute_account_and_positions(&state);
            (
                emitted_quotes,
                emitted_macro,
                bar_event,
                newly_filled,
                account,
                positions,
            )
        };

        for q in quotes_to_emit {
            events.emit_quote(&q);
        }
        events.emit_macro(&macro_to_emit);
        if let Some(be) = bar_to_emit {
            events.emit_bar(&be);
        }
        for filled in filled_orders {
            events.emit_order(&filled);
            events.emit_log(
                LogLevel::Success,
                "MockFill",
                format!(
                    "Order #{} FILLED: {:?} {} {} @ ${:.2}",
                    filled.order_id,
                    filled.side,
                    filled.quantity,
                    filled.contract_label,
                    filled.avg_fill_price.unwrap_or(0.0)
                ),
            );
        }
        events.emit_account(&account_summary);
        events.emit_positions(&positions_vec);
    }
}

#[allow(clippy::too_many_arguments)]
fn apply_fill_locked(
    state: &mut MockInner,
    pos_key: &str,
    symbol: &str,
    display_symbol: &str,
    is_option: bool,
    multiplier: f64,
    side: OrderSide,
    qty: f64,
    fill_price: f64,
) {
    let signed_qty = match side {
        OrderSide::Buy => qty,
        OrderSide::Sell => -qty,
    };

    state.cash -= signed_qty * fill_price * multiplier;

    if let Some(existing) = state.positions.get_mut(pos_key) {
        let old_qty = existing.quantity;
        let new_qty = old_qty + signed_qty;
        existing.last_known_price = fill_price;

        if old_qty.signum() == signed_qty.signum() || old_qty == 0.0 {
            let total_cost = existing.avg_cost * old_qty.abs() + fill_price * qty;
            existing.quantity = new_qty;
            if new_qty.abs() > 1e-6 {
                existing.avg_cost = round2(total_cost / new_qty.abs());
            }
        } else {
            let closed_qty = old_qty.abs().min(qty);
            let pnl = if old_qty > 0.0 {
                (fill_price - existing.avg_cost) * closed_qty * multiplier
            } else {
                (existing.avg_cost - fill_price) * closed_qty * multiplier
            };
            state.realized_pnl += pnl;
            existing.quantity = new_qty;
            if new_qty.abs() <= 1e-6 {
                state.positions.remove(pos_key);
            } else if new_qty.signum() != old_qty.signum() {
                existing.avg_cost = round2(fill_price);
            }
        }
    } else if signed_qty.abs() > 1e-6 {
        state.positions.insert(
            pos_key.to_string(),
            PositionRecord {
                symbol: symbol.to_string(),
                display_symbol: display_symbol.to_string(),
                is_option,
                multiplier,
                quantity: signed_qty,
                avg_cost: round2(fill_price),
                last_known_price: round2(fill_price),
            },
        );
    }
}

fn compute_account_and_positions(state: &MockInner) -> (AccountSummary, Vec<Position>) {
    let mut positions = Vec::with_capacity(state.positions.len());
    let mut total_market_value = 0.0;
    let mut total_gross_exposure = 0.0;
    let mut total_unrealized = 0.0;

    for rec in state.positions.values() {
        let market_price = if rec.is_option {
            rec.last_known_price
        } else {
            state
                .quotes
                .get(&rec.symbol)
                .map(|q| q.last)
                .unwrap_or(rec.avg_cost)
        };
        let market_value = market_price * rec.quantity * rec.multiplier;
        let cost_basis = rec.avg_cost * rec.quantity * rec.multiplier;
        let unrealized = market_value - cost_basis;
        let unrealized_pct = if cost_basis.abs() > 1e-6 {
            (unrealized / cost_basis.abs()) * 100.0
        } else {
            0.0
        };

        total_market_value += market_value;
        total_gross_exposure += market_value.abs();
        total_unrealized += unrealized;

        positions.push(Position {
            symbol: rec.symbol.clone(),
            display_symbol: rec.display_symbol.clone(),
            is_option: rec.is_option,
            quantity: rec.quantity,
            avg_cost: round2(rec.avg_cost),
            market_price: round2(market_price),
            market_value: round2(market_value),
            unrealized_pnl: round2(unrealized),
            unrealized_pnl_pct: round2(unrealized_pct),
        });
    }

    positions.sort_by(|a, b| a.display_symbol.cmp(&b.display_symbol));

    let net_liq = state.cash + total_market_value;
    let maint_margin = round2((total_gross_exposure * 0.225).max(0.0));
    let excess_liquidity = round2((net_liq - maint_margin).max(0.0));
    let margin_ratio_pct = if net_liq > 1.0 {
        round2(((maint_margin / net_liq) * 100.0).clamp(0.0, 100.0))
    } else {
        0.0
    };
    let buying_power = round2((excess_liquidity * 2.25).max(0.0));
    let daily_pnl = round2(net_liq - state.starting_net_liq + state.realized_pnl);

    let summary = AccountSummary {
        account_id: "U8492014".to_string(),
        net_liq: round2(net_liq),
        buying_power,
        cash: round2(state.cash),
        maint_margin,
        excess_liquidity,
        margin_ratio_pct,
        daily_pnl,
        unrealized_pnl: round2(total_unrealized),
        realized_pnl: round2(state.realized_pnl),
        currency: "USD".to_string(),
    };

    (summary, positions)
}

#[async_trait]
impl BrokerClient for MockBroker {
    fn mode(&self) -> BrokerMode {
        BrokerMode::Mock
    }

    async fn status(&self) -> BrokerStatus {
        let connected = self.inner.read().await.connected;
        BrokerStatus {
            connected,
            mode: BrokerMode::Mock,
            host: "mock://local-sim".to_string(),
            port: 4002,
            client_id: 101,
            message: if connected {
                "模拟行情与撮合引擎运行中 (500ms)".to_string()
            } else {
                "模拟引擎已断开".to_string()
            },
        }
    }

    async fn disconnect(&self) -> Result<(), String> {
        {
            let mut state = self.inner.write().await;
            state.connected = false;
        }
        if let Some(handle) = self.engine_task.write().await.take() {
            handle.abort();
        }
        self.events.emit_status(&BrokerStatus {
            connected: false,
            mode: BrokerMode::Mock,
            host: "mock://local-sim".to_string(),
            port: 4002,
            client_id: 101,
            message: "模拟引擎已断开".to_string(),
        });
        self.events
            .emit_log(LogLevel::Warn, "MockBroker", "Disconnected simulation engine.");
        Ok(())
    }

    async fn subscribe_quotes(&self, symbols: Vec<String>) -> Result<(), String> {
        let now_ms = Utc::now().timestamp_millis();
        let (initial_quotes, macro_snapshot) = {
            let mut state = self.inner.write().await;
            let mut next_set = HashSet::new();
            let mut out = Vec::new();
            for raw in symbols {
                let sym = raw.trim().to_uppercase();
                if sym.is_empty() {
                    continue;
                }
                next_set.insert(sym.clone());
                let q = state
                    .quotes
                    .entry(sym.clone())
                    .or_insert_with(|| seed_quote(&sym, now_ms))
                    .clone();
                out.push(q);
            }
            state.subscribed_symbols = next_set;
            (out, state.macro_tickers.clone())
        };

        for q in initial_quotes {
            self.events.emit_quote(&q);
        }
        self.events.emit_macro(&macro_snapshot);
        Ok(())
    }

    async fn fetch_bars(&self, symbol: &str, timeframe: Timeframe) -> Result<Vec<Bar>, String> {
        let sym = symbol.trim().to_uppercase();
        let now_ms = Utc::now().timestamp_millis();

        let mut state = self.inner.write().await;
        state.subscribed_symbols.insert(sym.clone());
        let current_price = state
            .quotes
            .entry(sym.clone())
            .or_insert_with(|| seed_quote(&sym, now_ms))
            .last;

        state.active_chart = Some((sym.clone(), timeframe));
        let bars = state
            .bars_cache
            .entry((sym.clone(), timeframe))
            .or_insert_with(|| generate_historical_bars(&sym, timeframe, current_price, now_ms))
            .clone();

        Ok(bars)
    }

    async fn fetch_option_chain(
        &self,
        symbol: &str,
        expiry: Option<String>,
    ) -> Result<OptionChainSnapshot, String> {
        let sym = symbol.trim().to_uppercase();
        let now_ms = Utc::now().timestamp_millis();
        let (underlying_price, base_iv) = {
            let mut state = self.inner.write().await;
            let q = state
                .quotes
                .entry(sym.clone())
                .or_insert_with(|| seed_quote(&sym, now_ms));
            (q.last, q.implied_vol)
        };

        Ok(build_simulated_option_chain(
            &sym,
            underlying_price,
            base_iv,
            expiry,
        ))
    }

    async fn get_macro_tickers(&self) -> Result<Vec<MacroTicker>, String> {
        Ok(self.inner.read().await.macro_tickers.clone())
    }

    async fn place_order(&self, req: OrderRequest) -> Result<OpenOrder, String> {
        let sym = req.symbol.trim().to_uppercase();
        if sym.is_empty() {
            return Err("Symbol cannot be empty".to_string());
        }
        if req.quantity <= 0.0 {
            return Err("Order quantity must be greater than 0".to_string());
        }
        if req.order_type == OrderType::Lmt {
            match req.limit_price {
                Some(p) if p > 0.0 => {}
                _ => return Err("Limit price must be greater than 0 for LMT orders".to_string()),
            }
        }
        if req.order_type == OrderType::Stp {
            match req.stop_price {
                Some(p) if p > 0.0 => {}
                _ => return Err("Stop trigger price must be greater than 0 for STP orders".to_string()),
            }
        }

        let now_ms = Utc::now().timestamp_millis();
        let (order, account, positions) = {
            let mut state = self.inner.write().await;
            let quote = state
                .quotes
                .entry(sym.clone())
                .or_insert_with(|| seed_quote(&sym, now_ms))
                .clone();

            let order_id = state.next_order_id;
            state.next_order_id += 1;

            let (pos_key, contract_label, is_option, multiplier, market_bid, market_ask) =
                if let Some(ref opt) = req.option_contract {
                    let right_str = match opt.right {
                        OptionRightKind::C => "C",
                        OptionRightKind::P => "P",
                    };
                    let key = format!("{}-{}-{:.1}-{}", sym, opt.expiry, opt.strike, right_str);
                    let label = format!("{} {} {:.1}{}", sym, opt.expiry_label, opt.strike, right_str);
                    let ref_px = req.limit_price.or(req.stop_price).unwrap_or(4.20).max(0.05);
                    (
                        key,
                        label,
                        true,
                        opt.multiplier.max(1) as f64,
                        round2((ref_px - 0.03).max(0.01)),
                        round2(ref_px + 0.03),
                    )
                } else {
                    (sym.clone(), sym.clone(), false, 1.0, quote.bid, quote.ask)
                };

            let immediate_fill_price = match req.order_type {
                OrderType::Mkt => Some(match req.side {
                    OrderSide::Buy => market_ask,
                    OrderSide::Sell => market_bid,
                }),
                OrderType::Lmt => {
                    let lmt = req.limit_price.unwrap_or(quote.last);
                    if is_option {
                        // In simulation, option limit orders at or near selected premium fill cleanly when crossing ask/bid
                        Some(lmt)
                    } else {
                        match req.side {
                            OrderSide::Buy if lmt >= market_ask => Some(market_ask.min(lmt)),
                            OrderSide::Sell if lmt <= market_bid => Some(market_bid.max(lmt)),
                            _ => None,
                        }
                    }
                }
                OrderType::Stp => None,
            };

            let order = if let Some(fill_price) = immediate_fill_price {
                let fp = round2(fill_price);
                apply_fill_locked(
                    &mut state,
                    &pos_key,
                    &sym,
                    &contract_label,
                    is_option,
                    multiplier,
                    req.side,
                    req.quantity,
                    fp,
                );
                OpenOrder {
                    order_id,
                    symbol: sym.clone(),
                    contract_label: contract_label.clone(),
                    is_option,
                    side: req.side,
                    order_type: req.order_type,
                    quantity: req.quantity,
                    filled: req.quantity,
                    remaining: 0.0,
                    limit_price: req.limit_price.map(round2),
                    stop_price: req.stop_price.map(round2),
                    avg_fill_price: Some(fp),
                    outside_rth: req.outside_rth,
                    status: "Filled".to_string(),
                    timestamp: now_ms,
                }
            } else {
                OpenOrder {
                    order_id,
                    symbol: sym.clone(),
                    contract_label: contract_label.clone(),
                    is_option,
                    side: req.side,
                    order_type: req.order_type,
                    quantity: req.quantity,
                    filled: 0.0,
                    remaining: req.quantity,
                    limit_price: req.limit_price.map(round2),
                    stop_price: req.stop_price.map(round2),
                    avg_fill_price: None,
                    outside_rth: req.outside_rth,
                    status: "Submitted".to_string(),
                    timestamp: now_ms,
                }
            };

            state.orders.insert(order_id, order.clone());
            let (account, positions) = compute_account_and_positions(&state);
            (order, account, positions)
        };

        self.events.emit_order(&order);
        self.events.emit_account(&account);
        self.events.emit_positions(&positions);

        let log_msg = if order.status == "Filled" {
            format!(
                "Order #{} FILLED: {:?} {} {} ({:?}) @ ${:.2}{}",
                order.order_id,
                order.side,
                order.quantity,
                order.contract_label,
                order.order_type,
                order.avg_fill_price.unwrap_or(0.0),
                if order.outside_rth { " [EXT]" } else { "" }
            )
        } else {
            format!(
                "Order #{} SUBMITTED: {:?} {} {} {:?} @ ${:.2}{}",
                order.order_id,
                order.side,
                order.quantity,
                order.contract_label,
                order.order_type,
                order.limit_price.or(order.stop_price).unwrap_or(0.0),
                if order.outside_rth { " [EXT]" } else { "" }
            )
        };
        self.events.emit_log(
            if order.status == "Filled" {
                LogLevel::Success
            } else {
                LogLevel::Info
            },
            "MockOrder",
            log_msg,
        );

        Ok(order)
    }

    async fn cancel_order(&self, order_id: i32) -> Result<(), String> {
        let now_ms = Utc::now().timestamp_millis();
        let cancelled = {
            let mut state = self.inner.write().await;
            let ord = state
                .orders
                .get_mut(&order_id)
                .ok_or_else(|| format!("Order #{} not found", order_id))?;
            if ord.status == "Filled" || ord.status == "Cancelled" {
                return Err(format!("Order #{} is already {}", order_id, ord.status));
            }
            ord.status = "Cancelled".to_string();
            ord.remaining = 0.0;
            ord.timestamp = now_ms;
            ord.clone()
        };

        self.events.emit_order(&cancelled);
        self.events.emit_log(
            LogLevel::Warn,
            "MockOrder",
            format!(
                "Order #{} ({}) cancelled.",
                cancelled.order_id, cancelled.contract_label
            ),
        );
        Ok(())
    }

    async fn get_account_snapshot(&self) -> Result<AccountSnapshot, String> {
        let state = self.inner.read().await;
        let (account, positions) = compute_account_and_positions(&state);
        let mut open_orders: Vec<OpenOrder> = state.orders.values().cloned().collect();
        open_orders.sort_by(|a, b| b.order_id.cmp(&a.order_id));

        Ok(AccountSnapshot {
            account,
            positions,
            open_orders,
        })
    }
}

pub fn build_simulated_option_chain(
    symbol: &str,
    underlying_price: f64,
    base_iv_pct: f64,
    requested_expiry: Option<String>,
) -> OptionChainSnapshot {
    let today = Utc::now().date_naive();
    let offsets = [
        (4_i64, false),
        (11, false),
        (18, true),
        (25, false),
        (53, true),
        (81, true),
    ];

    let expiries: Vec<OptionExpiryInfo> = offsets
        .iter()
        .map(|&(days, is_monthly)| {
            let dt = today + ChronoDuration::days(days);
            let ymd = format!("{:04}{:02}{:02}", dt.year(), dt.month(), dt.day());
            let label_zh = if is_monthly {
                format!("{}月{}日 ({}天) 月度", dt.month(), dt.day(), days)
            } else {
                format!("{}月{}日 ({}天)", dt.month(), dt.day(), days)
            };
            let label_en = format!(
                "{:02}/{:02} ({}d){}",
                dt.month(),
                dt.day(),
                days,
                if is_monthly { " M" } else { "" }
            );
            OptionExpiryInfo {
                expiry: ymd,
                label_zh,
                label_en,
                dte: days as i32,
                is_monthly,
            }
        })
        .collect();

    let selected = requested_expiry
        .and_then(|req| expiries.iter().find(|e| e.expiry == req).cloned())
        .unwrap_or_else(|| expiries[1].clone());

    let step = if underlying_price >= 400.0 {
        5.0
    } else if underlying_price >= 150.0 {
        2.5
    } else if underlying_price >= 60.0 {
        2.0
    } else {
        1.0
    };

    let center_strike = (underlying_price / step).round() * step;
    let t_years = (selected.dte.max(1) as f64) / 365.0;
    let sqrt_t = t_years.sqrt();
    let iv_base = (base_iv_pct.max(14.0)) / 100.0;

    let mut rows = Vec::with_capacity(13);
    for idx in -6..=6 {
        let strike = round2((center_strike + (idx as f64) * step).max(step));
        let moneyness = (strike - underlying_price) / underlying_price.max(1.0);
        // Mild volatility smile/skew
        let skew = (moneyness.abs() * 0.35 + (-moneyness).max(0.0) * 0.18).min(0.25);
        let iv_call = (iv_base + skew * 0.25).clamp(0.12, 1.40);
        let iv_put = (iv_base + skew * 0.32).clamp(0.12, 1.40);

        let call = compute_leg(
            symbol,
            &selected,
            strike,
            OptionRightKind::C,
            underlying_price,
            iv_call,
            t_years,
            sqrt_t,
        );
        let put = compute_leg(
            symbol,
            &selected,
            strike,
            OptionRightKind::P,
            underlying_price,
            iv_put,
            t_years,
            sqrt_t,
        );

        rows.push(OptionChainStrikeRow { strike, call, put });
    }

    OptionChainSnapshot {
        symbol: symbol.to_string(),
        underlying_price: round2(underlying_price),
        iv: round2(base_iv_pct),
        hv: round2((base_iv_pct * 0.86).max(10.0)),
        pcr: 0.74,
        expiries,
        selected_expiry: selected.expiry,
        rows,
    }
}

#[allow(clippy::too_many_arguments)]
fn compute_leg(
    symbol: &str,
    exp: &OptionExpiryInfo,
    strike: f64,
    right: OptionRightKind,
    spot: f64,
    sigma: f64,
    t_years: f64,
    sqrt_t: f64,
) -> OptionLegQuote {
    let r = 0.045;
    let d1 = ((spot / strike).ln() + (r + 0.5 * sigma * sigma) * t_years) / (sigma * sqrt_t);
    let d2 = d1 - sigma * sqrt_t;
    let nd1 = norm_cdf(d1);
    let nd2 = norm_cdf(d2);
    let pdf_d1 = (-0.5 * d1 * d1).exp() / (2.0 * std::f64::consts::PI).sqrt();
    let disc = (-r * t_years).exp();

    let (theo, delta, theta_yr, itm) = match right {
        OptionRightKind::C => {
            let price = (spot * nd1 - strike * disc * nd2).max(0.05);
            let th = -(spot * pdf_d1 * sigma) / (2.0 * sqrt_t) - r * strike * disc * nd2;
            (price, nd1, th, strike <= spot)
        }
        OptionRightKind::P => {
            let price = (strike * disc * (1.0 - nd2) - spot * (1.0 - nd1)).max(0.05);
            let th = -(spot * pdf_d1 * sigma) / (2.0 * sqrt_t) + r * strike * disc * (1.0 - nd2);
            (price, nd1 - 1.0, th, strike >= spot)
        }
    };

    let gamma = (pdf_d1 / (spot * sigma * sqrt_t)).clamp(0.001, 0.25);
    let theta = (theta_yr / 365.0).clamp(-5.0, -0.01);
    let vega = ((spot * pdf_d1 * sqrt_t) / 100.0).clamp(0.01, 2.5);

    let half_spread = (theo * 0.012).clamp(0.02, 0.18);
    let bid = round2((theo - half_spread).max(0.01));
    let ask = round2((theo + half_spread).max(bid + 0.02));
    let last = round2((bid + ask) / 2.0);

    // Deterministic liquidity distribution peaking near ATM
    let atm_weight = (-(spot - strike).abs() / (spot * 0.06).max(1.0)).exp();
    let seed = ((strike * 10.0) as i32).abs()
        + match right {
            OptionRightKind::C => 17,
            OptionRightKind::P => 53,
        };
    let volume = ((1800.0 + 16500.0 * atm_weight) * (0.75 + ((seed % 7) as f64) * 0.07)) as i32;
    let open_interest = ((6500.0 + 26000.0 * atm_weight) * (0.80 + ((seed % 5) as f64) * 0.08)) as i32;
    let bid_size = 80 + (seed * 19) % 340;
    let ask_size = 75 + (seed * 23) % 310;

    let right_code = match right {
        OptionRightKind::C => "C",
        OptionRightKind::P => "P",
    };

    OptionLegQuote {
        contract_key: format!("{}-{}-{:.1}-{}", symbol, exp.expiry, strike, right_code),
        symbol: symbol.to_string(),
        expiry: exp.expiry.clone(),
        expiry_label_zh: exp.label_zh.clone(),
        expiry_label_en: exp.label_en.clone(),
        dte: exp.dte,
        strike,
        right,
        last,
        bid,
        ask,
        bid_size,
        ask_size,
        volume,
        open_interest,
        iv: round2(sigma * 100.0),
        delta: round2(delta),
        gamma: (gamma * 1000.0).round() / 1000.0,
        theta: round2(theta),
        vega: round2(vega),
        itm,
    }
}

/// Fast Abramowitz & Stegun normal CDF approximation
fn norm_cdf(x: f64) -> f64 {
    let sign = if x < 0.0 { -1.0 } else { 1.0 };
    let z = x.abs() / std::f64::consts::SQRT_2;
    let t = 1.0 / (1.0 + 0.3275911 * z);
    let poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t
        + 0.254829592)
        * t;
    let erf = 1.0 - poly * (-z * z).exp();
    0.5 * (1.0 + sign * erf)
}

pub fn seed_macro_tickers() -> Vec<MacroTicker> {
    vec![
        MacroTicker {
            symbol: "SPX".to_string(),
            label_zh: "标普500".to_string(),
            label_en: "S&P 500".to_string(),
            price: 5984.20,
            change: 40.42,
            change_pct: 0.68,
            is_volatility: false,
            is_yield: false,
        },
        MacroTicker {
            symbol: "SPY".to_string(),
            label_zh: "SPY".to_string(),
            label_en: "SPY".to_string(),
            price: 596.30,
            change: 3.85,
            change_pct: 0.65,
            is_volatility: false,
            is_yield: false,
        },
        MacroTicker {
            symbol: "QQQ".to_string(),
            label_zh: "QQQ".to_string(),
            label_en: "QQQ".to_string(),
            price: 514.85,
            change: 5.70,
            change_pct: 1.12,
            is_volatility: false,
            is_yield: false,
        },
        MacroTicker {
            symbol: "VIX".to_string(),
            label_zh: "恐慌VIX".to_string(),
            label_en: "VIX".to_string(),
            price: 14.32,
            change: -0.82,
            change_pct: -5.40,
            is_volatility: true,
            is_yield: false,
        },
        MacroTicker {
            symbol: "DIA".to_string(),
            label_zh: "道指ETF".to_string(),
            label_en: "DIA".to_string(),
            price: 432.18,
            change: 1.46,
            change_pct: 0.34,
            is_volatility: false,
            is_yield: false,
        },
        MacroTicker {
            symbol: "IWM".to_string(),
            label_zh: "罗素2000".to_string(),
            label_en: "IWM".to_string(),
            price: 224.90,
            change: -0.63,
            change_pct: -0.28,
            is_volatility: false,
            is_yield: false,
        },
        MacroTicker {
            symbol: "US10Y".to_string(),
            label_zh: "美债10Y".to_string(),
            label_en: "US10Y".to_string(),
            price: 4.54,
            change: 0.02,
            change_pct: 0.44,
            is_volatility: false,
            is_yield: true,
        },
        MacroTicker {
            symbol: "AAPL".to_string(),
            label_zh: "AAPL".to_string(),
            label_en: "AAPL".to_string(),
            price: 248.15,
            change: 2.90,
            change_pct: 1.18,
            is_volatility: false,
            is_yield: false,
        },
        MacroTicker {
            symbol: "TSLA".to_string(),
            label_zh: "TSLA".to_string(),
            label_en: "TSLA".to_string(),
            price: 412.88,
            change: -7.78,
            change_pct: -1.85,
            is_volatility: false,
            is_yield: false,
        },
    ]
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn base_price_for_symbol(symbol: &str) -> f64 {
    match symbol {
        "AAPL" => 248.15,
        "NVDA" => 138.42,
        "SPY" => 596.30,
        "QQQ" => 514.85,
        "TSLA" => 412.88,
        "MSFT" => 442.10,
        "AMZN" => 224.60,
        "META" => 602.40,
        "GOOGL" => 191.25,
        "AMD" => 136.80,
        "NFLX" => 896.50,
        "AVGO" => 232.40,
        _ => {
            let hash: u32 = symbol
                .bytes()
                .fold(2166136261u32, |acc, b| acc.wrapping_mul(16777619) ^ (b as u32));
            round2(25.0 + (hash % 420) as f64 + ((hash >> 8) % 99) as f64 / 100.0)
        }
    }
}

fn base_iv_for_symbol(symbol: &str) -> f64 {
    match symbol {
        "SPY" => 15.2,
        "QQQ" => 21.4,
        "AAPL" => 26.8,
        "MSFT" => 24.5,
        "NVDA" => 48.2,
        "TSLA" => 62.4,
        "AMD" => 51.6,
        _ => 34.5,
    }
}

fn symbol_volatility(symbol: &str) -> f64 {
    match symbol {
        "SPY" | "QQQ" => 0.0006,
        "AAPL" | "MSFT" | "GOOGL" => 0.0012,
        "NVDA" | "AMD" | "TSLA" => 0.0024,
        _ => 0.0016,
    }
}

fn seed_quote(symbol: &str, now_ms: i64) -> Quote {
    let base = base_price_for_symbol(symbol);
    let mut rng = rand::rng();
    let offset_pct: f64 = match symbol {
        "NVDA" => 0.0324,
        "AAPL" => 0.0118,
        "SPY" => 0.0065,
        "QQQ" => 0.0112,
        "TSLA" => -0.0185,
        "MSFT" => 0.0094,
        _ => rng.random_range(-0.018..0.022),
    };
    let prev_close = round2(base / (1.0 + offset_pct));
    let spread = round2((base * 0.0003).max(0.01));
    let bid = round2(base - spread / 2.0);
    let ask = round2(bid + spread);
    let change = round2(base - prev_close);
    let change_pct = round2((change / prev_close) * 100.0);
    let day_high = round2(base.max(prev_close) * (1.0 + rng.random_range(0.004..0.012)));
    let day_low = round2(base.min(prev_close) * (1.0 - rng.random_range(0.004..0.012)));
    let volume = rng.random_range(12_000_000..=52_000_000) as f64;

    Quote {
        symbol: symbol.to_string(),
        last: base,
        prev_close,
        day_high,
        day_low,
        change,
        change_pct,
        bid,
        bid_size: (rng.random_range(6..=28) * 100) as f64,
        ask,
        ask_size: (rng.random_range(6..=28) * 100) as f64,
        volume,
        turnover: round2(volume * base),
        implied_vol: base_iv_for_symbol(symbol),
        session: "RTH".to_string(),
        timestamp: now_ms,
    }
}

fn generate_historical_bars(
    symbol: &str,
    timeframe: Timeframe,
    anchor_close: f64,
    now_ms: i64,
) -> Vec<Bar> {
    let count = 180usize;
    let interval = timeframe.interval_ms();
    let current_bucket = (now_ms / interval) * interval;
    let mut rng = rand::rng();

    let scale = match timeframe {
        Timeframe::M1 => 1.0,
        Timeframe::M5 => 1.8,
        Timeframe::M15 => 2.8,
        Timeframe::H1 => 4.6,
        Timeframe::D1 => 9.5,
    };
    let step_vol = symbol_volatility(symbol) * scale;

    let mut closes = vec![0.0f64; count];
    closes[count - 1] = anchor_close;
    for i in (0..(count - 1)).rev() {
        let move_pct: f64 = rng.random_range(-step_vol..step_vol);
        closes[i] = round2((closes[i + 1] / (1.0 + move_pct)).max(1.0));
    }

    let mut bars = Vec::with_capacity(count);
    for i in 0..count {
        let ts = current_bucket - ((count - 1 - i) as i64) * interval;
        let open = if i == 0 {
            round2(closes[0] * (1.0 + rng.random_range(-step_vol * 0.5..step_vol * 0.5)))
        } else {
            closes[i - 1]
        };
        let close = closes[i];
        let body_hi = open.max(close);
        let body_lo = open.min(close);
        let wick_up = body_hi * rng.random_range(0.0..step_vol * 0.75);
        let wick_dn = body_lo * rng.random_range(0.0..step_vol * 0.75);
        let high = round2(body_hi + wick_up);
        let low = round2((body_lo - wick_dn).max(0.01));
        let base_vol = match timeframe {
            Timeframe::M1 => 18_000.0,
            Timeframe::M5 => 75_000.0,
            Timeframe::M15 => 190_000.0,
            Timeframe::H1 => 620_000.0,
            Timeframe::D1 => 18_500_000.0,
        };
        let volume = (base_vol * rng.random_range(0.35_f64..2.1_f64)).round();

        bars.push(Bar {
            timestamp: ts,
            open,
            high,
            low,
            close,
            volume,
        });
    }

    bars
}
