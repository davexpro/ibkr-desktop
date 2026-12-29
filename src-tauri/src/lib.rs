pub mod broker;
pub mod commands;
pub mod models;
pub mod state;
pub mod storage;

use tauri::Manager;

use crate::broker::EventBridge;
use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let events = EventBridge::new(app.handle().clone());
            let app_state = AppState::initialize(events);
            app.manage(app_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::connect_broker,
            commands::disconnect_broker,
            commands::get_broker_status,
            commands::get_broker_config,
            commands::get_app_preferences,
            commands::save_app_preferences,
            commands::get_watchlist,
            commands::add_symbol,
            commands::remove_symbol,
            commands::subscribe_quotes,
            commands::fetch_bars,
            commands::fetch_option_chain,
            commands::get_macro_tickers,
            commands::place_order,
            commands::cancel_order,
            commands::get_account_snapshot,
        ])
        .run(tauri::generate_context!())
        .expect("error while running IBKR Desktop application");
}
