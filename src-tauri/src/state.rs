use std::sync::Arc;
use std::time::Duration;

use tokio::sync::RwLock;

use crate::broker::ibkr::IbkrBroker;
use crate::broker::{BrokerClient, EventBridge};
use crate::models::{AppPreferences, BrokerConfig, BrokerMode, BrokerStatus, LogLevel};
use crate::storage::SqliteStore;

pub struct AppState {
    pub broker: RwLock<Option<Arc<dyn BrokerClient>>>,
    pub db: Arc<SqliteStore>,
    pub events: EventBridge,
}

impl AppState {
    pub fn initialize(events: EventBridge) -> Arc<Self> {
        let db = Arc::new(
            SqliteStore::open_default().expect("failed to initialize SQLite storage database"),
        );

        events.emit_log(
            LogLevel::Info,
            "SQLite",
            format!("已加载本地 SQLite 数据库：{}", db.db_path_display()),
        );

        let state = Arc::new(Self {
            broker: RwLock::new(None),
            db,
            events,
        });

        // Auto-connect directly to the configured real IBKR Gateway on launch (zero mock data)
        let boot_state = state.clone();
        tauri::async_runtime::spawn(async move {
            let cfg = boot_state.get_ibkr_config();
            let _ = boot_state.connect_ibkr(cfg).await;
        });

        state
    }

    pub async fn connect_ibkr(&self, config: BrokerConfig) -> Result<BrokerStatus, String> {
        let _ = self.set_ibkr_config(&config);
        self.events.emit_config(&config);

        // Cleanly close and drop previous IBKR socket BEFORE reconnecting (prevents Error 326 client_id clash)
        let prev = { self.broker.write().await.take() };
        if let Some(old_broker) = prev {
            let _ = old_broker.disconnect().await;
            drop(old_broker);
            tokio::time::sleep(Duration::from_millis(180)).await;
        }

        let watchlist = self.db.get_watchlist().unwrap_or_default();
        let prefs = self.get_preferences();

        let ibkr: Arc<dyn BrokerClient> = match IbkrBroker::connect(
            config.clone(),
            &prefs.market_data_mode,
            self.events.clone(),
        )
        .await
        {
            Ok(client) => client,
            Err(err) => {
                let failed_status = BrokerStatus {
                    connected: false,
                    mode: BrokerMode::Ibkr,
                    host: config.host,
                    port: config.port,
                    client_id: config.client_id,
                    message: err.clone(),
                };
                self.events.emit_status(&failed_status);
                return Err(err);
            }
        };

        {
            *self.broker.write().await = Some(ibkr.clone());
        }

        let mut sub_symbols = watchlist.clone();

        // Hydrate real positions first so held Futures/Options contracts are cached before quote subscription
        if let Ok(snapshot) = ibkr.get_account_snapshot().await {
            for pos in &snapshot.positions {
                if !pos.is_option && !sub_symbols.contains(&pos.symbol) {
                    sub_symbols.push(pos.symbol.clone());
                }
            }
            self.events.emit_account(&snapshot.account);
            self.events.emit_positions(&snapshot.positions);
            self.events.emit_orders(&snapshot.open_orders);
        }

        let _ = ibkr.subscribe_quotes(sub_symbols).await;

        Ok(ibkr.status().await)
    }

    pub async fn disconnect_current(&self) -> Result<BrokerStatus, String> {
        let prev = { self.broker.write().await.take() };
        if let Some(old_broker) = prev {
            let _ = old_broker.disconnect().await;
            drop(old_broker);
        }
        let cfg = self.get_ibkr_config();
        let status = BrokerStatus {
            connected: false,
            mode: BrokerMode::Ibkr,
            host: cfg.host,
            port: cfg.port,
            client_id: cfg.client_id,
            message: "已断开 IBKR 网关连接".to_string(),
        };
        self.events.emit_status(&status);
        self.events.emit_account(&crate::models::AccountSummary::default());
        self.events.emit_positions(&[]);
        self.events.emit_orders(&[]);
        self.events.emit_macro(&[]);
        Ok(status)
    }

    pub fn get_ibkr_config(&self) -> BrokerConfig {
        self.db.get_broker_config().unwrap_or_default()
    }

    pub fn set_ibkr_config(&self, config: &BrokerConfig) -> Result<(), String> {
        self.db.save_broker_config(config)
    }

    pub fn get_preferences(&self) -> AppPreferences {
        self.db.get_preferences().unwrap_or_default()
    }

    pub fn save_preferences(&self, prefs: &AppPreferences) -> Result<(), String> {
        self.db.save_preferences(prefs)
    }
}
