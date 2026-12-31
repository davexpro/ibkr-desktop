use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection};

use crate::models::{
    AppPreferences, BrokerConfig, GatewayProfile, StorageInfo, TimeInForceKind, Timeframe,
};

const DEFAULT_WATCHLIST: &[&str] = &["NVDA", "AAPL", "SPY", "QQQ", "TSLA", "MSFT"];

pub struct SqliteStore {
    conn: Mutex<Connection>,
    db_path: PathBuf,
}

impl SqliteStore {
    pub fn open_default() -> Result<Self, String> {
        let db_dir = dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("ibkr-desktop");
        fs::create_dir_all(&db_dir)
            .map_err(|e| format!("Failed creating SQLite config directory: {}", e))?;

        let db_path = db_dir.join("ibkr_desktop.db");
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed opening SQLite database {:?}: {}", db_path, e))?;

        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS watchlist (
                symbol TEXT PRIMARY KEY,
                sort_order INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS gateway_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                host TEXT NOT NULL,
                port INTEGER NOT NULL,
                client_id INTEGER NOT NULL,
                is_live INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Failed initializing SQLite schema: {}", e))?;

        let store = Self {
            conn: Mutex::new(conn),
            db_path,
        };
        store.seed_if_empty(&db_dir)?;
        Ok(store)
    }

    pub fn db_path_display(&self) -> String {
        self.db_path.to_string_lossy().to_string()
    }

    pub fn get_storage_info(&self) -> Result<StorageInfo, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        let watchlist_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM watchlist", [], |r| r.get(0))
            .unwrap_or(0);
        let settings_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM app_settings", [], |r| r.get(0))
            .unwrap_or(0);
        Ok(StorageInfo {
            db_path: self.db_path.to_string_lossy().to_string(),
            watchlist_count: watchlist_count.max(0) as usize,
            settings_count: settings_count.max(0) as usize,
        })
    }

    fn seed_if_empty(&self, db_dir: &PathBuf) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM watchlist", [], |row| row.get(0))
            .map_err(|e| format!("SQLite query failed: {}", e))?;

        let now = Utc::now().timestamp_millis();

        if count == 0 {
            let legacy_path = db_dir.join("state.json");
            let mut migrated_symbols: Vec<String> = Vec::new();
            let mut migrated_cfg: Option<BrokerConfig> = None;

            if let Ok(raw) = fs::read_to_string(&legacy_path) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(arr) = val.get("watchlist").and_then(|v| v.as_array()) {
                        for item in arr {
                            if let Some(s) = item.as_str() {
                                let clean = s.trim().to_uppercase();
                                if !clean.is_empty() && !migrated_symbols.contains(&clean) {
                                    migrated_symbols.push(clean);
                                }
                            }
                        }
                    }
                    if let Some(cfg_val) = val.get("ibkrConfig") {
                        if let Ok(cfg) = serde_json::from_value::<BrokerConfig>(cfg_val.clone()) {
                            migrated_cfg = Some(cfg);
                        }
                    }
                }
            }

            let seed_list: Vec<String> = if migrated_symbols.is_empty() {
                DEFAULT_WATCHLIST.iter().map(|s| s.to_string()).collect()
            } else {
                migrated_symbols
            };

            for (idx, sym) in seed_list.iter().enumerate() {
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO watchlist (symbol, sort_order, created_at) VALUES (?1, ?2, ?3)",
                    params![sym, idx as i64, now],
                );
            }

            if let Some(cfg) = migrated_cfg {
                let _ = Self::upsert_setting_locked(&conn, "ibkr_host", &cfg.host, now);
                let _ = Self::upsert_setting_locked(&conn, "ibkr_port", &cfg.port.to_string(), now);
                let _ = Self::upsert_setting_locked(
                    &conn,
                    "ibkr_client_id",
                    &cfg.client_id.to_string(),
                    now,
                );
            }
        }

        let defaults = [
            ("ibkr_host", "10.10.66.21"),
            ("ibkr_port", "4004"),
            ("ibkr_client_id", "101"),
            ("language", "zh"),
            ("theme_mode", "dark"),
            ("watchlist_collapsed", "false"),
            ("active_symbol", "NVDA"),
            ("timeframe", "5m"),
            ("watchlist_width", "252"),
            ("order_ticket_width", "324"),
            ("bottom_panel_height", "236"),
            ("margin_card_height", "144"),
            ("default_order_qty", "100"),
            ("default_tif", "DAY"),
            ("default_outside_rth", "true"),
            ("confirm_before_order", "false"),
            ("max_order_notional", "100000"),
            ("market_data_mode", "delayed_frozen"),
            ("show_macro_bar", "true"),
            ("read_only_mode", "false"),
        ];
        for (k, v) in defaults {
            let _ = conn.execute(
                "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
                params![k, v, now],
            );
        }

        let profile_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM gateway_profiles", [], |row| row.get(0))
            .unwrap_or(0);
        if profile_count == 0 {
            let default_profiles = [
                ("preset-paper-remote", "模拟盘服务器", "10.10.66.21", 4004_u16, 101_i32, 0_i32, 0_i64),
                ("preset-local-paper", "本地 Docker Paper", "127.0.0.1", 4002_u16, 101_i32, 0_i32, 1_i64),
                ("preset-local-live", "本地 Docker Live", "127.0.0.1", 4001_u16, 101_i32, 1_i32, 2_i64),
                ("preset-tws-paper", "TWS Paper", "127.0.0.1", 7497_u16, 101_i32, 0_i32, 3_i64),
            ];
            for (id, name, host, port, client_id, is_live, sort_order) in default_profiles {
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO gateway_profiles (id, name, host, port, client_id, is_live, sort_order, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![id, name, host, port as i64, client_id, is_live, sort_order, now],
                );
            }
        }

        Ok(())
    }

    fn upsert_setting_locked(
        conn: &Connection,
        key: &str,
        value: &str,
        now: i64,
    ) -> Result<(), String> {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value, now],
        )
        .map_err(|e| format!("Failed saving setting '{}': {}", key, e))?;
        Ok(())
    }

    fn get_setting_locked(conn: &Connection, key: &str) -> Option<String> {
        conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .ok()
    }

    pub fn get_watchlist(&self) -> Result<Vec<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare("SELECT symbol FROM watchlist ORDER BY sort_order ASC, created_at ASC")
            .map_err(|e| format!("SQLite prepare failed: {}", e))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("SQLite query_map failed: {}", e))?;

        let mut list = Vec::new();
        for item in rows {
            if let Ok(sym) = item {
                list.push(sym);
            }
        }
        Ok(list)
    }

    pub fn add_symbol(&self, symbol: &str) -> Result<Vec<String>, String> {
        let now = Utc::now().timestamp_millis();
        {
            let conn = self
                .conn
                .lock()
                .map_err(|_| "SQLite lock poisoned".to_string())?;
            let min_order: i64 = conn
                .query_row(
                    "SELECT COALESCE(MIN(sort_order), 1) FROM watchlist",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or(1);

            conn.execute(
                "INSERT OR IGNORE INTO watchlist (symbol, sort_order, created_at) VALUES (?1, ?2, ?3)",
                params![symbol, min_order - 1, now],
            )
            .map_err(|e| format!("Failed inserting symbol {}: {}", symbol, e))?;
        }
        self.get_watchlist()
    }

    pub fn remove_symbol(&self, symbol: &str) -> Result<Vec<String>, String> {
        {
            let conn = self
                .conn
                .lock()
                .map_err(|_| "SQLite lock poisoned".to_string())?;
            conn.execute("DELETE FROM watchlist WHERE symbol = ?1", params![symbol])
                .map_err(|e| format!("Failed removing symbol {}: {}", symbol, e))?;
        }
        self.get_watchlist()
    }

    pub fn get_broker_config(&self) -> Result<BrokerConfig, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        let default_cfg = BrokerConfig::default();
        let host = Self::get_setting_locked(&conn, "ibkr_host").unwrap_or(default_cfg.host);
        let port = Self::get_setting_locked(&conn, "ibkr_port")
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(default_cfg.port);
        let client_id = Self::get_setting_locked(&conn, "ibkr_client_id")
            .and_then(|v| v.parse::<i32>().ok())
            .unwrap_or(default_cfg.client_id);

        Ok(BrokerConfig {
            host,
            port,
            client_id,
        })
    }

    pub fn save_broker_config(&self, cfg: &BrokerConfig) -> Result<(), String> {
        let now = Utc::now().timestamp_millis();
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        Self::upsert_setting_locked(&conn, "ibkr_host", &cfg.host, now)?;
        Self::upsert_setting_locked(&conn, "ibkr_port", &cfg.port.to_string(), now)?;
        Self::upsert_setting_locked(&conn, "ibkr_client_id", &cfg.client_id.to_string(), now)?;
        Ok(())
    }

    pub fn get_gateway_profiles(&self) -> Result<Vec<GatewayProfile>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, host, port, client_id, is_live
                 FROM gateway_profiles
                 ORDER BY sort_order ASC, updated_at DESC",
            )
            .map_err(|e| format!("SQLite prepare failed: {}", e))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(GatewayProfile {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    host: row.get(2)?,
                    port: row.get::<_, i64>(3)?.clamp(1, 65535) as u16,
                    client_id: row.get(4)?,
                    is_live: row.get::<_, i64>(5)? != 0,
                })
            })
            .map_err(|e| format!("SQLite query_map failed: {}", e))?;

        let mut list = Vec::new();
        for item in rows {
            if let Ok(profile) = item {
                list.push(profile);
            }
        }
        Ok(list)
    }

    pub fn save_gateway_profile(&self, profile: &GatewayProfile) -> Result<Vec<GatewayProfile>, String> {
        let now = Utc::now().timestamp_millis();
        {
            let conn = self
                .conn
                .lock()
                .map_err(|_| "SQLite lock poisoned".to_string())?;
            let max_order: i64 = conn
                .query_row(
                    "SELECT COALESCE(MAX(sort_order), -1) FROM gateway_profiles",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or(-1);
            conn.execute(
                "INSERT INTO gateway_profiles (id, name, host, port, client_id, is_live, sort_order, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                   name = excluded.name,
                   host = excluded.host,
                   port = excluded.port,
                   client_id = excluded.client_id,
                   is_live = excluded.is_live,
                   updated_at = excluded.updated_at",
                params![
                    profile.id,
                    profile.name,
                    profile.host,
                    profile.port as i64,
                    profile.client_id,
                    if profile.is_live { 1_i64 } else { 0_i64 },
                    max_order + 1,
                    now
                ],
            )
            .map_err(|e| format!("Failed saving gateway profile '{}': {}", profile.name, e))?;
        }
        self.get_gateway_profiles()
    }

    pub fn delete_gateway_profile(&self, id: &str) -> Result<Vec<GatewayProfile>, String> {
        {
            let conn = self
                .conn
                .lock()
                .map_err(|_| "SQLite lock poisoned".to_string())?;
            conn.execute("DELETE FROM gateway_profiles WHERE id = ?1", params![id])
                .map_err(|e| format!("Failed deleting gateway profile '{}': {}", id, e))?;
        }
        self.get_gateway_profiles()
    }

    pub fn get_preferences(&self) -> Result<AppPreferences, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        let def = AppPreferences::default();
        let language = Self::get_setting_locked(&conn, "language").unwrap_or(def.language);
        let theme_mode = Self::get_setting_locked(&conn, "theme_mode").unwrap_or(def.theme_mode);
        let watchlist_collapsed = Self::get_setting_locked(&conn, "watchlist_collapsed")
            .map(|v| v == "true")
            .unwrap_or(def.watchlist_collapsed);
        let active_symbol =
            Self::get_setting_locked(&conn, "active_symbol").unwrap_or(def.active_symbol);
        let timeframe = Self::get_setting_locked(&conn, "timeframe")
            .map(|v| Timeframe::from_str_lossy(&v))
            .unwrap_or(def.timeframe);
        let watchlist_width = Self::get_setting_locked(&conn, "watchlist_width")
            .and_then(|v| v.parse::<u32>().ok())
            .map(|v| v.clamp(160, 440))
            .unwrap_or(def.watchlist_width);
        let order_ticket_width = Self::get_setting_locked(&conn, "order_ticket_width")
            .and_then(|v| v.parse::<u32>().ok())
            .map(|v| v.clamp(240, 460))
            .unwrap_or(def.order_ticket_width);
        let bottom_panel_height = Self::get_setting_locked(&conn, "bottom_panel_height")
            .and_then(|v| v.parse::<u32>().ok())
            .map(|v| v.clamp(120, 480))
            .unwrap_or(def.bottom_panel_height);
        let margin_card_height = Self::get_setting_locked(&conn, "margin_card_height")
            .and_then(|v| v.parse::<u32>().ok())
            .map(|v| v.clamp(96, 260))
            .unwrap_or(def.margin_card_height);
        let default_order_qty = Self::get_setting_locked(&conn, "default_order_qty")
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| *v >= 1.0)
            .unwrap_or(def.default_order_qty);
        let default_tif = Self::get_setting_locked(&conn, "default_tif")
            .map(|v| TimeInForceKind::from_str_lossy(&v))
            .unwrap_or(def.default_tif);
        let default_outside_rth = Self::get_setting_locked(&conn, "default_outside_rth")
            .map(|v| v == "true")
            .unwrap_or(def.default_outside_rth);
        let confirm_before_order = Self::get_setting_locked(&conn, "confirm_before_order")
            .map(|v| v == "true")
            .unwrap_or(def.confirm_before_order);
        let max_order_notional = Self::get_setting_locked(&conn, "max_order_notional")
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| *v >= 100.0)
            .unwrap_or(def.max_order_notional);
        let market_data_mode = Self::get_setting_locked(&conn, "market_data_mode")
            .filter(|v| v == "realtime" || v == "delayed_frozen")
            .unwrap_or(def.market_data_mode);
        let show_macro_bar = Self::get_setting_locked(&conn, "show_macro_bar")
            .map(|v| v == "true")
            .unwrap_or(def.show_macro_bar);
        let read_only_mode = Self::get_setting_locked(&conn, "read_only_mode")
            .map(|v| v == "true")
            .unwrap_or(def.read_only_mode);

        Ok(AppPreferences {
            language,
            theme_mode,
            watchlist_collapsed,
            active_symbol,
            timeframe,
            watchlist_width,
            order_ticket_width,
            bottom_panel_height,
            margin_card_height,
            default_order_qty,
            default_tif,
            default_outside_rth,
            confirm_before_order,
            max_order_notional,
            market_data_mode,
            show_macro_bar,
            read_only_mode,
        })
    }

    pub fn save_preferences(&self, prefs: &AppPreferences) -> Result<(), String> {
        let now = Utc::now().timestamp_millis();
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite lock poisoned".to_string())?;
        Self::upsert_setting_locked(&conn, "language", &prefs.language, now)?;
        Self::upsert_setting_locked(&conn, "theme_mode", &prefs.theme_mode, now)?;
        Self::upsert_setting_locked(
            &conn,
            "watchlist_collapsed",
            if prefs.watchlist_collapsed { "true" } else { "false" },
            now,
        )?;
        Self::upsert_setting_locked(&conn, "active_symbol", &prefs.active_symbol, now)?;
        Self::upsert_setting_locked(&conn, "timeframe", prefs.timeframe.as_str(), now)?;
        Self::upsert_setting_locked(
            &conn,
            "watchlist_width",
            &prefs.watchlist_width.clamp(160, 440).to_string(),
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "order_ticket_width",
            &prefs.order_ticket_width.clamp(240, 460).to_string(),
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "bottom_panel_height",
            &prefs.bottom_panel_height.clamp(120, 480).to_string(),
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "margin_card_height",
            &prefs.margin_card_height.clamp(96, 260).to_string(),
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "default_order_qty",
            &prefs.default_order_qty.max(1.0).to_string(),
            now,
        )?;
        Self::upsert_setting_locked(&conn, "default_tif", prefs.default_tif.as_str(), now)?;
        Self::upsert_setting_locked(
            &conn,
            "default_outside_rth",
            if prefs.default_outside_rth { "true" } else { "false" },
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "confirm_before_order",
            if prefs.confirm_before_order { "true" } else { "false" },
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "max_order_notional",
            &prefs.max_order_notional.max(100.0).to_string(),
            now,
        )?;
        Self::upsert_setting_locked(&conn, "market_data_mode", &prefs.market_data_mode, now)?;
        Self::upsert_setting_locked(
            &conn,
            "show_macro_bar",
            if prefs.show_macro_bar { "true" } else { "false" },
            now,
        )?;
        Self::upsert_setting_locked(
            &conn,
            "read_only_mode",
            if prefs.read_only_mode { "true" } else { "false" },
            now,
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open_in_memory() -> SqliteStore {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS watchlist (
                symbol TEXT PRIMARY KEY,
                sort_order INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS gateway_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                host TEXT NOT NULL,
                port INTEGER NOT NULL,
                client_id INTEGER NOT NULL,
                is_live INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            );
            ",
        )
        .expect("schema");
        let store = SqliteStore {
            conn: Mutex::new(conn),
            db_path: PathBuf::from(":memory:"),
        };
        store.seed_if_empty(&PathBuf::from("/nonexistent")).expect("seed");
        store
    }

    #[test]
    fn sqlite_persists_watchlist_config_and_preferences() {
        let store = open_in_memory();
        let initial = store.get_watchlist().unwrap();
        assert_eq!(initial[0], "NVDA");
        assert!(initial.contains(&"AAPL".to_string()));

        let after_add = store.add_symbol("META").unwrap();
        assert_eq!(after_add[0], "META");

        let after_remove = store.remove_symbol("TSLA").unwrap();
        assert!(!after_remove.contains(&"TSLA".to_string()));

        let cfg = BrokerConfig {
            host: "10.10.66.21".to_string(),
            port: 4004,
            client_id: 202,
        };
        store.save_broker_config(&cfg).unwrap();
        let loaded_cfg = store.get_broker_config().unwrap();
        assert_eq!(loaded_cfg.host, "10.10.66.21");
        assert_eq!(loaded_cfg.port, 4004);
        assert_eq!(loaded_cfg.client_id, 202);

        let prefs = AppPreferences {
            language: "en".to_string(),
            theme_mode: "light".to_string(),
            watchlist_collapsed: true,
            active_symbol: "META".to_string(),
            timeframe: Timeframe::H1,
            watchlist_width: 260,
            order_ticket_width: 340,
            bottom_panel_height: 280,
            margin_card_height: 150,
            default_order_qty: 50.0,
            default_tif: TimeInForceKind::Gtc,
            default_outside_rth: false,
            confirm_before_order: true,
            max_order_notional: 250_000.0,
            market_data_mode: "realtime".to_string(),
            show_macro_bar: false,
            read_only_mode: true,
        };
        store.save_preferences(&prefs).unwrap();
        let loaded_prefs = store.get_preferences().unwrap();
        assert_eq!(loaded_prefs.language, "en");
        assert_eq!(loaded_prefs.default_tif, TimeInForceKind::Gtc);
        assert!(loaded_prefs.confirm_before_order);
        assert_eq!(loaded_prefs.max_order_notional, 250_000.0);
        assert_eq!(loaded_prefs.market_data_mode, "realtime");
        assert!(!loaded_prefs.show_macro_bar);
        assert!(loaded_prefs.read_only_mode);

        let info = store.get_storage_info().unwrap();
        assert_eq!(info.watchlist_count, 6);
        assert!(info.settings_count >= 15);

        let profiles = store.get_gateway_profiles().unwrap();
        assert_eq!(profiles.len(), 4);
        let after_save = store
            .save_gateway_profile(&GatewayProfile {
                id: "live-prod".to_string(),
                name: "实盘主网关".to_string(),
                host: "10.10.66.22".to_string(),
                port: 4001,
                client_id: 0,
                is_live: true,
            })
            .unwrap();
        assert_eq!(after_save.len(), 5);
        assert!(after_save
            .iter()
            .any(|p| p.id == "live-prod" && p.port == 4001 && p.client_id == 0 && p.is_live));
        let after_del = store.delete_gateway_profile("live-prod").unwrap();
        assert_eq!(after_del.len(), 4);
    }
}
