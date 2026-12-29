use std::sync::Arc;

use tokio::sync::RwLock;

use crate::broker::mock::MockBroker;
use crate::broker::{BrokerClient, EventBridge};
use crate::models::{AppPreferences, BrokerConfig, LogLevel};
use crate::storage::SqliteStore;

pub struct AppState {
    pub broker: RwLock<Arc<dyn BrokerClient>>,
    pub db: Arc<SqliteStore>,
    pub events: EventBridge,
}

impl AppState {
    pub fn initialize(events: EventBridge) -> Self {
        let db = Arc::new(
            SqliteStore::open_default().expect("failed to initialize SQLite storage database"),
        );
        let initial_watchlist = db
            .get_watchlist()
            .unwrap_or_else(|_| vec!["NVDA".to_string(), "AAPL".to_string()]);

        events.emit_log(
            LogLevel::Info,
            "SQLite",
            format!("Loaded persistent SQLite database at {}", db.db_path_display()),
        );

        let mock: Arc<dyn BrokerClient> = MockBroker::start(events.clone(), initial_watchlist);

        Self {
            broker: RwLock::new(mock),
            db,
            events,
        }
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
