use std::sync::Arc;

use tauri::State;

use crate::broker::ibkr::IbkrBroker;
use crate::broker::mock::MockBroker;
use crate::broker::BrokerClient;
use crate::models::{
    AccountSnapshot, AppPreferences, Bar, BrokerConfig, BrokerMode, BrokerStatus, LogLevel,
    MacroTicker, OpenOrder, OptionChainSnapshot, OrderRequest, Timeframe,
};
use crate::state::AppState;

#[tauri::command]
pub async fn connect_broker(
    mode: BrokerMode,
    config: Option<BrokerConfig>,
    state: State<'_, AppState>,
) -> Result<BrokerStatus, String> {
    let effective_config = match config {
        Some(cfg) => {
            let _ = state.set_ibkr_config(&cfg);
            cfg
        }
        None => state.get_ibkr_config(),
    };

    let prev = state.broker.read().await.clone();
    let _ = prev.disconnect().await;

    let watchlist = state.db.get_watchlist().unwrap_or_default();

    let next_broker: Arc<dyn BrokerClient> = match mode {
        BrokerMode::Mock => MockBroker::start(state.events.clone(), watchlist.clone()),
        BrokerMode::Ibkr => {
            match IbkrBroker::connect(effective_config.clone(), state.events.clone()).await {
                Ok(ibkr) => ibkr,
                Err(err) => {
                    let failed_status = BrokerStatus {
                        connected: false,
                        mode: BrokerMode::Ibkr,
                        host: effective_config.host,
                        port: effective_config.port,
                        client_id: effective_config.client_id,
                        message: err.clone(),
                    };
                    state.events.emit_status(&failed_status);
                    return Err(err);
                }
            }
        }
    };

    {
        let mut guard = state.broker.write().await;
        *guard = next_broker.clone();
    }

    let _ = next_broker.subscribe_quotes(watchlist).await;
    Ok(next_broker.status().await)
}

#[tauri::command]
pub async fn disconnect_broker(state: State<'_, AppState>) -> Result<BrokerStatus, String> {
    let broker = state.broker.read().await.clone();
    broker.disconnect().await?;
    Ok(broker.status().await)
}

#[tauri::command]
pub async fn get_broker_status(state: State<'_, AppState>) -> Result<BrokerStatus, String> {
    let broker = state.broker.read().await.clone();
    Ok(broker.status().await)
}

#[tauri::command]
pub async fn get_broker_config(state: State<'_, AppState>) -> Result<BrokerConfig, String> {
    Ok(state.get_ibkr_config())
}

#[tauri::command]
pub async fn get_app_preferences(state: State<'_, AppState>) -> Result<AppPreferences, String> {
    Ok(state.get_preferences())
}

#[tauri::command]
pub async fn save_app_preferences(
    prefs: AppPreferences,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.save_preferences(&prefs)
}

#[tauri::command]
pub async fn get_watchlist(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.db.get_watchlist()
}

#[tauri::command]
pub async fn add_symbol(symbol: String, state: State<'_, AppState>) -> Result<Vec<String>, String> {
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
    let broker = state.broker.read().await.clone();
    let _ = broker.subscribe_quotes(updated.clone()).await;
    state.events.emit_log(
        LogLevel::Info,
        "Watchlist",
        format!("已将 {} 保存至 SQLite 自选股并订阅实时行情。", normalized),
    );
    Ok(updated)
}

#[tauri::command]
pub async fn remove_symbol(
    symbol: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let normalized = symbol.trim().to_uppercase();
    let updated = state.db.remove_symbol(&normalized)?;
    let broker = state.broker.read().await.clone();
    let _ = broker.subscribe_quotes(updated.clone()).await;
    state.events.emit_log(
        LogLevel::Info,
        "Watchlist",
        format!("已从 SQLite 自选股移除 {}。", normalized),
    );
    Ok(updated)
}

#[tauri::command]
pub async fn subscribe_quotes(
    symbols: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let broker = state.broker.read().await.clone();
    broker.subscribe_quotes(symbols).await
}

#[tauri::command]
pub async fn fetch_bars(
    symbol: String,
    timeframe: Timeframe,
    state: State<'_, AppState>,
) -> Result<Vec<Bar>, String> {
    let broker = state.broker.read().await.clone();
    broker.fetch_bars(&symbol, timeframe).await
}

#[tauri::command]
pub async fn fetch_option_chain(
    symbol: String,
    expiry: Option<String>,
    state: State<'_, AppState>,
) -> Result<OptionChainSnapshot, String> {
    let broker = state.broker.read().await.clone();
    broker.fetch_option_chain(&symbol, expiry).await
}

#[tauri::command]
pub async fn get_macro_tickers(state: State<'_, AppState>) -> Result<Vec<MacroTicker>, String> {
    let broker = state.broker.read().await.clone();
    broker.get_macro_tickers().await
}

#[tauri::command]
pub async fn place_order(
    req: OrderRequest,
    state: State<'_, AppState>,
) -> Result<OpenOrder, String> {
    let broker = state.broker.read().await.clone();
    broker.place_order(req).await
}

#[tauri::command]
pub async fn cancel_order(order_id: i32, state: State<'_, AppState>) -> Result<(), String> {
    let broker = state.broker.read().await.clone();
    broker.cancel_order(order_id).await
}

#[tauri::command]
pub async fn get_account_snapshot(
    state: State<'_, AppState>,
) -> Result<AccountSnapshot, String> {
    let broker = state.broker.read().await.clone();
    broker.get_account_snapshot().await
}
