use std::sync::Arc;

use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::models::{
    AccountSnapshot, AccountSummary, AppPreferences, Bar, BrokerConfig, BrokerMode, BrokerStatus,
    GatewayProfile, LogLevel, MacroTicker, ModifyOrderRequest, OpenOrder, OptionChainSnapshot,
    OrderRequest, StorageInfo, SymbolSearchItem, Timeframe,
};
use crate::state::AppState;

#[tauri::command]
pub async fn connect_broker(
    config: Option<BrokerConfig>,
    state: State<'_, Arc<AppState>>,
) -> Result<BrokerStatus, String> {
    let effective_config = config.unwrap_or_else(|| state.get_ibkr_config());
    state.connect_ibkr(effective_config).await
}

#[tauri::command]
pub async fn disconnect_broker(state: State<'_, Arc<AppState>>) -> Result<BrokerStatus, String> {
    state.disconnect_current().await
}

#[tauri::command]
pub async fn get_broker_status(state: State<'_, Arc<AppState>>) -> Result<BrokerStatus, String> {
    let broker_opt = state.broker.read().await.clone();
    match broker_opt {
        Some(broker) => Ok(broker.status().await),
        None => {
            let cfg = state.get_ibkr_config();
            Ok(BrokerStatus {
                connected: false,
                mode: BrokerMode::Ibkr,
                host: cfg.host,
                port: cfg.port,
                client_id: cfg.client_id,
                message: "未连接 IBKR 网关".to_string(),
            })
        }
    }
}

#[tauri::command]
pub async fn get_broker_config(state: State<'_, Arc<AppState>>) -> Result<BrokerConfig, String> {
    Ok(state.get_ibkr_config())
}

#[tauri::command]
pub async fn save_broker_config(
    config: BrokerConfig,
    state: State<'_, Arc<AppState>>,
) -> Result<BrokerConfig, String> {
    let clean_host = config.host.trim().to_string();
    if clean_host.is_empty() {
        return Err("主机地址 Host 不能为空".to_string());
    }
    if config.port == 0 {
        return Err("端口 Port 必须在 1–65535 之间".to_string());
    }
    if config.client_id < 0 {
        return Err("客户端 ID 不能小于 0".to_string());
    }
    let clean = BrokerConfig {
        host: clean_host,
        port: config.port,
        client_id: config.client_id,
    };
    state.set_ibkr_config(&clean)?;
    state.events.emit_config(&clean);
    state.events.emit_log(
        LogLevel::Info,
        "SQLite",
        format!(
            "已保存 IBKR 网关配置至 SQLite：{}:{} (Client ID: {})",
            clean.host, clean.port, clean.client_id
        ),
    );
    Ok(clean)
}

#[tauri::command]
pub async fn get_gateway_profiles(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<GatewayProfile>, String> {
    state.db.get_gateway_profiles()
}

#[tauri::command]
pub async fn save_gateway_profile(
    profile: GatewayProfile,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<GatewayProfile>, String> {
    let clean_host = profile.host.trim().to_string();
    let clean_name = profile.name.trim().to_string();
    if clean_name.is_empty() {
        return Err("预设名称不能为空".to_string());
    }
    if clean_host.is_empty() {
        return Err("主机地址 Host 不能为空".to_string());
    }
    if profile.port == 0 {
        return Err("端口 Port 必须在 1–65535 之间".to_string());
    }
    if profile.client_id < 0 {
        return Err("客户端 ID 不能小于 0".to_string());
    }
    let id = if profile.id.trim().is_empty() {
        format!("gw-{}", chrono::Utc::now().timestamp_millis())
    } else {
        profile.id.trim().to_string()
    };
    let clean = GatewayProfile {
        id,
        name: clean_name,
        host: clean_host,
        port: profile.port,
        client_id: profile.client_id,
        is_live: profile.is_live,
    };
    state.db.save_gateway_profile(&clean)
}

#[tauri::command]
pub async fn delete_gateway_profile(
    id: String,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<GatewayProfile>, String> {
    state.db.delete_gateway_profile(id.trim())
}

#[tauri::command]
pub async fn get_app_preferences(
    state: State<'_, Arc<AppState>>,
) -> Result<AppPreferences, String> {
    Ok(state.get_preferences())
}

#[tauri::command]
pub async fn save_app_preferences(
    prefs: AppPreferences,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let prev = state.get_preferences();
    state.save_preferences(&prefs)?;
    state.events.emit_preferences(&prefs);
    if prev.market_data_mode != prefs.market_data_mode {
        if let Some(broker) = state.broker.read().await.clone() {
            let _ = broker.set_market_data_mode(&prefs.market_data_mode).await;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn open_child_window(
    app: AppHandle,
    kind: String,
    symbol: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let label = match kind.as_str() {
        "settings" => "settings",
        "options" => "options",
        _ => return Err(format!("Unknown window kind: {}", kind)),
    };

    let clean_symbol = symbol
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| state.get_preferences().active_symbol);

    if let Some(existing) = app.get_webview_window(label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        if label == "options" && !clean_symbol.is_empty() {
            state.events.emit_options_symbol(&clean_symbol);
        }
        return Ok(());
    }

    match label {
        "settings" => {
            WebviewWindowBuilder::new(
                &app,
                "settings",
                WebviewUrl::App("index.html?window=settings".into()),
            )
            .title("系统设置 · IBKR 桌面端")
            .inner_size(840.0, 588.0)
            .min_inner_size(700.0, 480.0)
            .resizable(true)
            .decorations(false)
            .transparent(true)
            .shadow(true)
            .center()
            .build()
            .map_err(|e| format!("无法打开系统设置窗口: {}", e))?;
        }
        "options" => {
            let url = format!("index.html?window=options&symbol={}", clean_symbol);
            WebviewWindowBuilder::new(&app, "options", WebviewUrl::App(url.into()))
                .title(format!("期权链 (T型) · {}", clean_symbol))
                .inner_size(1340.0, 820.0)
                .min_inner_size(1020.0, 620.0)
                .resizable(true)
                .decorations(false)
                .transparent(true)
                .shadow(true)
                .center()
                .build()
                .map_err(|e| format!("无法打开期权链窗口: {}", e))?;
        }
        _ => unreachable!(),
    }

    Ok(())
}

#[tauri::command]
pub async fn get_storage_info(state: State<'_, Arc<AppState>>) -> Result<StorageInfo, String> {
    state.db.get_storage_info()
}

#[tauri::command]
pub async fn get_watchlist(state: State<'_, Arc<AppState>>) -> Result<Vec<String>, String> {
    state.db.get_watchlist()
}

#[tauri::command]
pub async fn add_symbol(
    symbol: String,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<String>, String> {
    let normalized = symbol.trim().to_uppercase();
    if normalized.is_empty() || normalized.len() > 12 {
        return Err("请输入有效的美股代码（如 AAPL、NVDA）".to_string());
    }
    if !normalized
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("标的代码包含非法字符".to_string());
    }

    let updated = state.db.add_symbol(&normalized)?;
    state.events.emit_watchlist(&updated);
    if let Some(broker) = state.broker.read().await.clone() {
        let _ = broker.subscribe_quotes(updated.clone()).await;
    }
    state.events.emit_log(
        LogLevel::Info,
        "Watchlist",
        format!("已将 {} 保存至 SQLite 自选股并订阅 IBKR 行情。", normalized),
    );
    Ok(updated)
}

#[tauri::command]
pub async fn remove_symbol(
    symbol: String,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<String>, String> {
    let normalized = symbol.trim().to_uppercase();
    let updated = state.db.remove_symbol(&normalized)?;
    state.events.emit_watchlist(&updated);
    if let Some(broker) = state.broker.read().await.clone() {
        let _ = broker.subscribe_quotes(updated.clone()).await;
    }
    state.events.emit_log(
        LogLevel::Info,
        "Watchlist",
        format!("已从 SQLite 自选股移除 {}。", normalized),
    );
    Ok(updated)
}

#[tauri::command]
pub async fn search_symbols(
    query: String,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<SymbolSearchItem>, String> {
    let Some(broker) = state.broker.read().await.clone() else {
        return Ok(Vec::new());
    };
    broker.search_symbols(&query).await
}

#[tauri::command]
pub async fn subscribe_quotes(
    symbols: Vec<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let Some(broker) = state.broker.read().await.clone() else {
        return Ok(());
    };
    broker.subscribe_quotes(symbols).await
}

#[tauri::command]
pub async fn fetch_bars(
    symbol: String,
    timeframe: Timeframe,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<Bar>, String> {
    let Some(broker) = state.broker.read().await.clone() else {
        return Ok(Vec::new());
    };
    broker.fetch_bars(&symbol, timeframe).await
}

#[tauri::command]
pub async fn fetch_option_chain(
    symbol: String,
    expiry: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<OptionChainSnapshot, String> {
    let Some(broker) = state.broker.read().await.clone() else {
        return Err("未连接 IBKR 网关，无法拉取真实期权链数据".to_string());
    };
    broker.fetch_option_chain(&symbol, expiry).await
}

#[tauri::command]
pub async fn unsubscribe_option_chain(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    if let Some(broker) = state.broker.read().await.clone() {
        let _ = broker.unsubscribe_option_chain().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn get_macro_tickers(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<MacroTicker>, String> {
    let Some(broker) = state.broker.read().await.clone() else {
        return Ok(Vec::new());
    };
    broker.get_macro_tickers().await
}

#[tauri::command]
pub async fn place_order(
    req: OrderRequest,
    state: State<'_, Arc<AppState>>,
) -> Result<OpenOrder, String> {
    let prefs = state.get_preferences();
    if prefs.read_only_mode {
        let msg = "只读保护已开启：当前禁止下单和平仓（点击顶部解锁图标可恢复交易）".to_string();
        state.events.emit_log(LogLevel::Warn, "ReadOnly", &msg);
        return Err(msg);
    }

    let Some(broker) = state.broker.read().await.clone() else {
        return Err("未连接 IBKR 网关，无法提交委托".to_string());
    };

    // Full backend RiskGuard covering LMT / MKT / STP / TRAIL across Stocks, Futures (real multiplier), and Options
    if let Some((ref_price, multiplier, notional)) = broker.estimate_order_notional(&req).await {
        if notional > prefs.max_order_notional {
            let msg = format!(
                "风控拦截：预估名义金额 ${:.2}（{} × ${:.2} × 乘数 {:.0}）超过单笔上限 ${:.2}（可在「系统设置 → 交易与风控」调整）",
                notional, req.quantity, ref_price, multiplier, prefs.max_order_notional
            );
            state.events.emit_log(LogLevel::Error, "RiskGuard", &msg);
            return Err(msg);
        }
    }

    broker.place_order(req).await
}

#[tauri::command]
pub async fn modify_order(
    req: ModifyOrderRequest,
    state: State<'_, Arc<AppState>>,
) -> Result<OpenOrder, String> {
    let prefs = state.get_preferences();
    if prefs.read_only_mode {
        let msg = "只读保护已开启：当前禁止改单（点击顶部解锁图标可恢复交易）".to_string();
        state.events.emit_log(LogLevel::Warn, "ReadOnly", &msg);
        return Err(msg);
    }

    let Some(broker) = state.broker.read().await.clone() else {
        return Err("未连接 IBKR 网关，无法改单".to_string());
    };

    if let Some((ref_price, multiplier, notional)) = broker.estimate_modify_notional(&req).await {
        if notional > prefs.max_order_notional {
            let msg = format!(
                "风控拦截：改单后名义金额 ${:.2}（{} × ${:.2} × 乘数 {:.0}）超过单笔上限 ${:.2}",
                notional, req.quantity, ref_price, multiplier, prefs.max_order_notional
            );
            state.events.emit_log(LogLevel::Error, "RiskGuard", &msg);
            return Err(msg);
        }
    }

    broker.modify_order(req).await
}

#[tauri::command]
pub async fn cancel_order(
    order_id: i32,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let prefs = state.get_preferences();
    if prefs.read_only_mode {
        let msg = "只读保护已开启：当前禁止撤单（点击顶部解锁图标可恢复交易）".to_string();
        state.events.emit_log(LogLevel::Warn, "ReadOnly", &msg);
        return Err(msg);
    }

    let Some(broker) = state.broker.read().await.clone() else {
        return Err("未连接 IBKR 网关，无法撤单".to_string());
    };
    broker.cancel_order(order_id).await
}

#[tauri::command]
pub async fn get_account_snapshot(
    state: State<'_, Arc<AppState>>,
) -> Result<AccountSnapshot, String> {
    let Some(broker) = state.broker.read().await.clone() else {
        return Ok(AccountSnapshot {
            account: AccountSummary::default(),
            positions: Vec::new(),
            open_orders: Vec::new(),
        });
    };
    broker.get_account_snapshot().await
}
