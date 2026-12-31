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
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if window.label() == "main" {
                    for label in ["settings", "options"] {
                        if let Some(child) = window.app_handle().get_webview_window(label) {
                            let _ = child.close();
                        }
                    }
                } else if window.label() == "options" {
                    let app_handle = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        if let Some(state) = app_handle.try_state::<std::sync::Arc<AppState>>() {
                            if let Some(broker) = state.broker.read().await.clone() {
                                let _ = broker.unsubscribe_option_chain().await;
                            }
                        }
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::connect_broker,
            commands::disconnect_broker,
            commands::get_broker_status,
            commands::get_broker_config,
            commands::save_broker_config,
            commands::get_gateway_profiles,
            commands::save_gateway_profile,
            commands::delete_gateway_profile,
            commands::get_app_preferences,
            commands::save_app_preferences,
            commands::open_child_window,
            commands::get_storage_info,
            commands::get_watchlist,
            commands::add_symbol,
            commands::remove_symbol,
            commands::search_symbols,
            commands::subscribe_quotes,
            commands::fetch_bars,
            commands::fetch_option_chain,
            commands::unsubscribe_option_chain,
            commands::get_macro_tickers,
            commands::place_order,
            commands::modify_order,
            commands::cancel_order,
            commands::get_account_snapshot,
        ])
        .run(tauri::generate_context!())
        .expect("error while running IBKR Desktop application");
}
