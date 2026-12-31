import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AccountSnapshot,
  AccountSummary,
  AppPreferences,
  Bar,
  BarEvent,
  BrokerConfig,
  BrokerStatus,
  GatewayProfile,
  MacroTicker,
  ModifyOrderRequest,
  OpenOrder,
  OptionChainSnapshot,
  OptionLegQuote,
  OrderRequest,
  Position,
  Quote,
  StorageInfo,
  SymbolSearchItem,
  SystemLog,
  Timeframe,
} from "../types/trading";

export const TAURI_EVENTS = {
  BROKER_STATUS: "broker:status",
  MARKET_QUOTE: "market:quote",
  MARKET_BAR: "market:bar",
  MARKET_MACRO: "market:macro",
  MARKET_OPTION_LEG: "market:option_leg",
  ACCOUNT_UPDATE: "account:update",
  POSITION_UPDATE: "position:update",
  ORDER_UPDATE: "order:update",
  ORDERS_SNAPSHOT: "orders:snapshot",
  SYSTEM_LOG: "system:log",
  PREFERENCES_UPDATE: "app:preferences",
  CONFIG_UPDATE: "app:config",
  WATCHLIST_UPDATE: "app:watchlist",
  OPTIONS_SYMBOL: "options:select-symbol",
} as const;

export type AppWindowKind = "main" | "settings" | "options";

export function getWindowLaunchParams(): { kind: AppWindowKind; symbol: string | null } {
  if (typeof window === "undefined") {
    return { kind: "main", symbol: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawKind = params.get("window");
  const kind: AppWindowKind =
    rawKind === "settings" || rawKind === "options" ? rawKind : "main";
  const rawSym = params.get("symbol")?.trim().toUpperCase() || null;
  return { kind, symbol: rawSym };
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isMacOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac/i.test(navigator.platform || navigator.userAgent);
}

export const windowControls = {
  async minimize(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().minimize();
  },
  async toggleMaximize(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().toggleMaximize();
  },
  async isMaximized(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    try {
      return await getCurrentWindow().isMaximized();
    } catch {
      return false;
    }
  },
  async onResized(cb: () => void): Promise<() => void> {
    if (!isTauriRuntime()) return () => {};
    return getCurrentWindow().onResized(cb);
  },
  async close(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().close();
  },
  async startDragging(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().startDragging();
  },
};

export const brokerApi = {
  connectBroker(config?: BrokerConfig): Promise<BrokerStatus> {
    return invoke<BrokerStatus>("connect_broker", { config: config ?? null });
  },
  disconnectBroker(): Promise<BrokerStatus> {
    return invoke<BrokerStatus>("disconnect_broker");
  },
  getBrokerStatus(): Promise<BrokerStatus> {
    return invoke<BrokerStatus>("get_broker_status");
  },
  getBrokerConfig(): Promise<BrokerConfig> {
    return invoke<BrokerConfig>("get_broker_config");
  },
  saveBrokerConfig(config: BrokerConfig): Promise<BrokerConfig> {
    return invoke<BrokerConfig>("save_broker_config", { config });
  },
  getGatewayProfiles(): Promise<GatewayProfile[]> {
    return invoke<GatewayProfile[]>("get_gateway_profiles");
  },
  saveGatewayProfile(profile: GatewayProfile): Promise<GatewayProfile[]> {
    return invoke<GatewayProfile[]>("save_gateway_profile", { profile });
  },
  deleteGatewayProfile(id: string): Promise<GatewayProfile[]> {
    return invoke<GatewayProfile[]>("delete_gateway_profile", { id });
  },
  getAppPreferences(): Promise<AppPreferences> {
    return invoke<AppPreferences>("get_app_preferences");
  },
  saveAppPreferences(prefs: AppPreferences): Promise<void> {
    return invoke<void>("save_app_preferences", { prefs });
  },
  openChildWindow(kind: "settings" | "options", symbol?: string | null): Promise<void> {
    return invoke<void>("open_child_window", { kind, symbol: symbol ?? null });
  },
  getStorageInfo(): Promise<StorageInfo> {
    return invoke<StorageInfo>("get_storage_info");
  },
  getWatchlist(): Promise<string[]> {
    return invoke<string[]>("get_watchlist");
  },
  addSymbol(symbol: string): Promise<string[]> {
    return invoke<string[]>("add_symbol", { symbol });
  },
  removeSymbol(symbol: string): Promise<string[]> {
    return invoke<string[]>("remove_symbol", { symbol });
  },
  searchSymbols(query: string): Promise<SymbolSearchItem[]> {
    return invoke<SymbolSearchItem[]>("search_symbols", { query });
  },
  subscribeQuotes(symbols: string[]): Promise<void> {
    return invoke<void>("subscribe_quotes", { symbols });
  },
  fetchBars(symbol: string, timeframe: Timeframe): Promise<Bar[]> {
    return invoke<Bar[]>("fetch_bars", { symbol, timeframe });
  },
  fetchOptionChain(symbol: string, expiry?: string | null): Promise<OptionChainSnapshot> {
    return invoke<OptionChainSnapshot>("fetch_option_chain", {
      symbol,
      expiry: expiry ?? null,
    });
  },
  unsubscribeOptionChain(): Promise<void> {
    return invoke<void>("unsubscribe_option_chain");
  },
  getMacroTickers(): Promise<MacroTicker[]> {
    return invoke<MacroTicker[]>("get_macro_tickers");
  },
  placeOrder(req: OrderRequest): Promise<OpenOrder> {
    return invoke<OpenOrder>("place_order", { req });
  },
  modifyOrder(req: ModifyOrderRequest): Promise<OpenOrder> {
    return invoke<OpenOrder>("modify_order", { req });
  },
  cancelOrder(orderId: number): Promise<void> {
    return invoke<void>("cancel_order", { orderId });
  },
  getAccountSnapshot(): Promise<AccountSnapshot> {
    return invoke<AccountSnapshot>("get_account_snapshot");
  },
};

export interface StreamHandlers {
  onStatus: (status: BrokerStatus) => void;
  onQuote: (quote: Quote) => void;
  onBar: (bar: BarEvent) => void;
  onMacro: (tickers: MacroTicker[]) => void;
  onOptionLeg?: (leg: OptionLegQuote) => void;
  onAccount: (account: AccountSummary) => void;
  onPositions: (positions: Position[]) => void;
  onOrder: (order: OpenOrder) => void;
  onOrders?: (orders: OpenOrder[]) => void;
  onLog: (log: SystemLog) => void;
  onPreferences?: (prefs: AppPreferences) => void;
  onConfig?: (config: BrokerConfig) => void;
  onWatchlist?: (symbols: string[]) => void;
  onOptionsSymbol?: (symbol: string) => void;
}

export async function attachTauriEventListeners(handlers: StreamHandlers): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }

  const unlisteners: UnlistenFn[] = await Promise.all([
    listen<BrokerStatus>(TAURI_EVENTS.BROKER_STATUS, (e) => handlers.onStatus(e.payload)),
    listen<Quote>(TAURI_EVENTS.MARKET_QUOTE, (e) => handlers.onQuote(e.payload)),
    listen<BarEvent>(TAURI_EVENTS.MARKET_BAR, (e) => handlers.onBar(e.payload)),
    listen<MacroTicker[]>(TAURI_EVENTS.MARKET_MACRO, (e) => handlers.onMacro(e.payload)),
    listen<OptionLegQuote>(TAURI_EVENTS.MARKET_OPTION_LEG, (e) => handlers.onOptionLeg?.(e.payload)),
    listen<AccountSummary>(TAURI_EVENTS.ACCOUNT_UPDATE, (e) => handlers.onAccount(e.payload)),
    listen<Position[]>(TAURI_EVENTS.POSITION_UPDATE, (e) => handlers.onPositions(e.payload)),
    listen<OpenOrder>(TAURI_EVENTS.ORDER_UPDATE, (e) => handlers.onOrder(e.payload)),
    listen<OpenOrder[]>(TAURI_EVENTS.ORDERS_SNAPSHOT, (e) => handlers.onOrders?.(e.payload)),
    listen<SystemLog>(TAURI_EVENTS.SYSTEM_LOG, (e) => handlers.onLog(e.payload)),
    listen<AppPreferences>(TAURI_EVENTS.PREFERENCES_UPDATE, (e) =>
      handlers.onPreferences?.(e.payload)
    ),
    listen<BrokerConfig>(TAURI_EVENTS.CONFIG_UPDATE, (e) => handlers.onConfig?.(e.payload)),
    listen<string[]>(TAURI_EVENTS.WATCHLIST_UPDATE, (e) => handlers.onWatchlist?.(e.payload)),
    listen<string>(TAURI_EVENTS.OPTIONS_SYMBOL, (e) => handlers.onOptionsSymbol?.(e.payload)),
  ]);

  return () => {
    for (const unlisten of unlisteners) {
      unlisten();
    }
  };
}
