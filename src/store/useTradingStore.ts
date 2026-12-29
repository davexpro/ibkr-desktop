import { create } from "zustand";
import { attachTauriEventListeners, brokerApi, isTauriRuntime } from "../lib/tauri";
import { applyThemeMode, readStoredThemeMode, resolveTheme, THEME_STORAGE_KEY } from "../lib/theme";
import type {
  AccountSummary,
  AppPreferences,
  Bar,
  BarEvent,
  BrokerConfig,
  BrokerMode,
  BrokerStatus,
  CenterView,
  Language,
  LogLevel,
  MacroTicker,
  OpenOrder,
  OptionChainSnapshot,
  OptionLegQuote,
  OrderRequest,
  OrderSide,
  Position,
  Quote,
  ResolvedTheme,
  SystemLog,
  ThemeMode,
  TicketAssetMode,
  Timeframe,
  ToastItem,
} from "../types/trading";

type BarSubscriber = (event: BarEvent) => void;
const barSubscribers = new Set<BarSubscriber>();

export function subscribeLiveBarUpdates(fn: BarSubscriber): () => void {
  barSubscribers.add(fn);
  return () => {
    barSubscribers.delete(fn);
  };
}

interface TradingState {
  initialized: boolean;
  connecting: boolean;
  status: BrokerStatus;
  ibkrConfig: BrokerConfig;
  watchlist: string[];
  watchlistCollapsed: boolean;
  watchlistWidth: number;
  orderTicketWidth: number;
  bottomPanelHeight: number;
  marginCardHeight: number;
  activeSymbol: string;
  timeframe: Timeframe;
  centerView: CenterView;
  ticketAssetMode: TicketAssetMode;
  language: Language;
  quotes: Record<string, Quote>;
  macroTickers: MacroTicker[];
  optionChain: OptionChainSnapshot | null;
  optionChainLoading: boolean;
  selectedOption: OptionLegQuote | null;
  account: AccountSummary;
  positions: Position[];
  orders: OpenOrder[];
  logs: SystemLog[];
  toasts: ToastItem[];
  indicators: {
    ma: boolean;
    vol: boolean;
  };
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  settingsOpen: boolean;
  ticketPresetPrice: number | null;
  ticketPresetSide: OrderSide | null;
  ticketPresetRevision: number;

  bootstrap: () => Promise<() => void>;
  persistPreferences: () => void;
  setActiveSymbol: (symbol: string) => void;
  setTimeframe: (tf: Timeframe) => void;
  setCenterView: (view: CenterView) => void;
  setTicketAssetMode: (mode: TicketAssetMode) => void;
  toggleWatchlistCollapsed: () => void;
  setWatchlistWidth: (width: number) => void;
  setOrderTicketWidth: (width: number) => void;
  setBottomPanelHeight: (height: number) => void;
  setMarginCardHeight: (height: number) => void;
  setLanguage: (lang: Language) => void;
  toggleIndicator: (key: "ma" | "vol") => void;
  setThemeMode: (mode: ThemeMode) => void;
  syncSystemTheme: () => void;
  setSettingsOpen: (open: boolean) => void;
  pushToast: (level: LogLevel, title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
  clearLogs: () => void;
  prefillTicketPrice: (price: number, side?: OrderSide) => void;

  loadOptionChain: (symbol?: string, expiry?: string | null) => Promise<void>;
  selectOptionContract: (leg: OptionLegQuote, openTicket?: boolean) => void;

  connectBroker: (mode: BrokerMode, config?: BrokerConfig) => Promise<void>;
  disconnectBroker: () => Promise<void>;
  addSymbol: (symbol: string) => Promise<void>;
  removeSymbol: (symbol: string) => Promise<void>;
  fetchBars: (symbol: string, timeframe: Timeframe) => Promise<Bar[]>;
  placeOrder: (req: OrderRequest) => Promise<OpenOrder | null>;
  cancelOrder: (orderId: number) => Promise<void>;
  refreshSnapshot: () => Promise<void>;
}

const initialThemeMode = readStoredThemeMode();
const initialResolvedTheme = resolveTheme(initialThemeMode);
const DEFAULT_WATCHLIST = ["NVDA", "AAPL", "SPY", "QQQ", "TSLA", "MSFT"];

const FALLBACK_MACRO: MacroTicker[] = [
  { symbol: "SPX", labelZh: "标普500", labelEn: "S&P 500", price: 5984.2, change: 40.42, changePct: 0.68, isVolatility: false, isYield: false },
  { symbol: "SPY", labelZh: "SPY", labelEn: "SPY", price: 596.3, change: 3.85, changePct: 0.65, isVolatility: false, isYield: false },
  { symbol: "QQQ", labelZh: "QQQ", labelEn: "QQQ", price: 514.85, change: 5.7, changePct: 1.12, isVolatility: false, isYield: false },
  { symbol: "VIX", labelZh: "恐慌VIX", labelEn: "VIX", price: 14.32, change: -0.82, changePct: -5.4, isVolatility: true, isYield: false },
  { symbol: "DIA", labelZh: "道指ETF", labelEn: "DIA", price: 432.18, change: 1.46, changePct: 0.34, isVolatility: false, isYield: false },
  { symbol: "IWM", labelZh: "罗素2000", labelEn: "IWM", price: 224.9, change: -0.63, changePct: -0.28, isVolatility: false, isYield: false },
  { symbol: "US10Y", labelZh: "美债10Y", labelEn: "US10Y", price: 4.54, change: 0.02, changePct: 0.44, isVolatility: false, isYield: true },
];

const initialAccount: AccountSummary = {
  accountId: "U8492014",
  netLiq: 284_619.4,
  buyingPower: 512_840.0,
  cash: 52_770.0,
  maintMargin: 52_370.0,
  excessLiquidity: 232_249.4,
  marginRatioPct: 18.4,
  dailyPnl: 4_218.65,
  unrealizedPnl: 12_844.5,
  realizedPnl: 1_218.65,
  currency: "USD",
};

function makeLocalLog(level: LogLevel, source: string, message: string): SystemLog {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    level,
    source,
    message,
  };
}

function readStoredLang(): Language {
  try {
    const v = localStorage.getItem("ibkr-desk-lang");
    if (v === "en" || v === "zh") return v;
  } catch {
    // ignore
  }
  return "zh";
}

export const useTradingStore = create<TradingState>((set, get) => ({
  initialized: false,
  connecting: false,
  status: {
    connected: false,
    mode: "mock",
    host: "10.10.66.21",
    port: 4004,
    clientId: 101,
    message: "正在初始化交易引擎...",
  },
  ibkrConfig: {
    host: "10.10.66.21",
    port: 4004,
    clientId: 101,
  },
  watchlist: DEFAULT_WATCHLIST,
  watchlistCollapsed: false,
  watchlistWidth: 228,
  orderTicketWidth: 296,
  bottomPanelHeight: 210,
  marginCardHeight: 126,
  activeSymbol: "NVDA",
  timeframe: "5m",
  centerView: "chart",
  ticketAssetMode: "stock",
  language: readStoredLang(),
  quotes: {},
  macroTickers: FALLBACK_MACRO,
  optionChain: null,
  optionChainLoading: false,
  selectedOption: null,
  account: initialAccount,
  positions: [],
  orders: [],
  logs: [],
  toasts: [],
  indicators: {
    ma: true,
    vol: true,
  },
  themeMode: initialThemeMode,
  resolvedTheme: initialResolvedTheme,
  settingsOpen: false,
  ticketPresetPrice: null,
  ticketPresetSide: null,
  ticketPresetRevision: 0,

  persistPreferences: () => {
    const s = get();
    try {
      localStorage.setItem("ibkr-desk-lang", s.language);
    } catch {
      // ignore
    }
    if (!isTauriRuntime()) return;
    const prefs: AppPreferences = {
      language: s.language,
      themeMode: s.themeMode,
      watchlistCollapsed: s.watchlistCollapsed,
      activeSymbol: s.activeSymbol,
      timeframe: s.timeframe,
      watchlistWidth: Math.round(s.watchlistWidth),
      orderTicketWidth: Math.round(s.orderTicketWidth),
      bottomPanelHeight: Math.round(s.bottomPanelHeight),
      marginCardHeight: Math.round(s.marginCardHeight),
    };
    brokerApi.saveAppPreferences(prefs).catch(() => {
      // Non-fatal preference write failure
    });
  },

  bootstrap: async () => {
    const initialMode = readStoredThemeMode();
    const initialRes = applyThemeMode(initialMode);
    set({ themeMode: initialMode, resolvedTheme: initialRes });

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => get().syncSystemTheme();
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        const nextMode = readStoredThemeMode();
        const nextResolved = applyThemeMode(nextMode);
        set({ themeMode: nextMode, resolvedTheme: nextResolved });
      }
    };
    mediaQuery.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);

    if (!isTauriRuntime()) {
      set((s) => ({
        initialized: true,
        status: {
          connected: false,
          mode: "mock",
          host: "browser-preview",
          port: 4002,
          clientId: 101,
          message: "请运行 npm run tauri dev 启动本地 Rust + SQLite 桌面引擎",
        },
        logs: [
          makeLocalLog(
            "warn",
            "Runtime",
            "当前在浏览器预览模式运行，请使用 `npm run tauri dev` 连接 Rust 后端与 SQLite 数据库。"
          ),
          ...s.logs,
        ],
      }));
      return () => {
        mediaQuery.removeEventListener("change", onMediaChange);
        window.removeEventListener("storage", onStorage);
      };
    }

    const detachEvents = await attachTauriEventListeners({
      onStatus: (status) => set({ status }),
      onQuote: (quote) =>
        set((state) => ({
          quotes: {
            ...state.quotes,
            [quote.symbol]: quote,
          },
        })),
      onBar: (barEvent) => {
        for (const sub of barSubscribers) {
          sub(barEvent);
        }
      },
      onMacro: (macroTickers) => set({ macroTickers }),
      onAccount: (account) => set({ account }),
      onPositions: (positions) => set({ positions }),
      onOrder: (order) =>
        set((state) => {
          const exists = state.orders.some((o) => o.orderId === order.orderId);
          const nextOrders = exists
            ? state.orders.map((o) => (o.orderId === order.orderId ? order : o))
            : [order, ...state.orders];
          return { orders: nextOrders };
        }),
      onLog: (log) =>
        set((state) => ({
          logs: [log, ...state.logs].slice(0, 300),
        })),
    });

    try {
      const [status, ibkrConfig, prefs, watchlist, snapshot, macroTickers] = await Promise.all([
        brokerApi.getBrokerStatus(),
        brokerApi.getBrokerConfig(),
        brokerApi.getAppPreferences(),
        brokerApi.getWatchlist(),
        brokerApi.getAccountSnapshot(),
        brokerApi.getMacroTickers(),
      ]);

      const prefTheme: ThemeMode =
        prefs.themeMode === "light" || prefs.themeMode === "dark" || prefs.themeMode === "system"
          ? prefs.themeMode
          : "dark";
      const resolvedTheme = applyThemeMode(prefTheme);
      const lang: Language = prefs.language === "en" ? "en" : "zh";
      const activeSymbol = watchlist.includes(prefs.activeSymbol)
        ? prefs.activeSymbol
        : (watchlist[0] ?? "NVDA");

      set((state) => ({
        initialized: true,
        status,
        ibkrConfig,
        watchlist,
        watchlistCollapsed: prefs.watchlistCollapsed,
        watchlistWidth: prefs.watchlistWidth || 228,
        orderTicketWidth: prefs.orderTicketWidth || 296,
        bottomPanelHeight: prefs.bottomPanelHeight || 210,
        marginCardHeight: prefs.marginCardHeight || 126,
        activeSymbol,
        timeframe: prefs.timeframe,
        language: lang,
        themeMode: prefTheme,
        resolvedTheme,
        account: snapshot.account,
        positions: snapshot.positions,
        orders: snapshot.openOrders,
        macroTickers: macroTickers.length > 0 ? macroTickers : state.macroTickers,
        logs: [
          makeLocalLog(
            "success",
            "SQLite",
            `已从本地 SQLite 加载 ${watchlist.length} 只自选股及用户偏好设置（${status.mode.toUpperCase()}）。`
          ),
          ...state.logs,
        ],
      }));

      await brokerApi.subscribeQuotes(watchlist);
      void get().loadOptionChain(activeSymbol, null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        initialized: true,
        logs: [makeLocalLog("error", "Bootstrap", msg), ...state.logs],
      }));
    }

    return () => {
      detachEvents();
      mediaQuery.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
    };
  },

  setActiveSymbol: (symbol) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    set({ activeSymbol: clean, selectedOption: null });
    get().persistPreferences();
    void get().loadOptionChain(clean, null);
  },

  setTimeframe: (timeframe) => {
    set({ timeframe });
    get().persistPreferences();
  },

  setCenterView: (centerView) => {
    set({ centerView });
    if (centerView === "options") {
      const s = get();
      if (!s.optionChain || s.optionChain.symbol !== s.activeSymbol) {
        void s.loadOptionChain(s.activeSymbol, null);
      }
    }
  },

  setTicketAssetMode: (ticketAssetMode) => {
    set({ ticketAssetMode });
    if (ticketAssetMode === "option") {
      const s = get();
      if (!s.selectedOption) {
        set({ centerView: "options" });
        void s.loadOptionChain(s.activeSymbol, null);
      }
    }
  },

  toggleWatchlistCollapsed: () => {
    set((s) => ({ watchlistCollapsed: !s.watchlistCollapsed }));
    get().persistPreferences();
  },

  setWatchlistWidth: (width) => {
    set({ watchlistWidth: Math.round(Math.min(440, Math.max(160, width))) });
  },

  setOrderTicketWidth: (width) => {
    set({ orderTicketWidth: Math.round(Math.min(460, Math.max(240, width))) });
  },

  setBottomPanelHeight: (height) => {
    set({ bottomPanelHeight: Math.round(Math.min(480, Math.max(120, height))) });
  },

  setMarginCardHeight: (height) => {
    set({ marginCardHeight: Math.round(Math.min(260, Math.max(96, height))) });
  },

  setLanguage: (language) => {
    set({ language });
    get().persistPreferences();
  },

  toggleIndicator: (key) =>
    set((state) => ({
      indicators: {
        ...state.indicators,
        [key]: !state.indicators[key],
      },
    })),

  setThemeMode: (mode) => {
    const resolved = applyThemeMode(mode);
    set({ themeMode: mode, resolvedTheme: resolved });
    get().persistPreferences();
  },

  syncSystemTheme: () => {
    const mode = get().themeMode;
    set({ resolvedTheme: resolveTheme(mode) });
  },

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  pushToast: (level, title, detail) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({
      toasts: [...state.toasts, { id, level, title, detail }].slice(-4),
    }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 3800);
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  clearLogs: () => set({ logs: [] }),

  prefillTicketPrice: (price, side) =>
    set((state) => ({
      ticketPresetPrice: Number(price.toFixed(2)),
      ticketPresetSide: side ?? state.ticketPresetSide,
      ticketPresetRevision: state.ticketPresetRevision + 1,
    })),

  loadOptionChain: async (symbol, expiry) => {
    const targetSym = (symbol ?? get().activeSymbol).trim().toUpperCase();
    if (!targetSym || !isTauriRuntime()) return;
    set({ optionChainLoading: true });
    try {
      const chain = await brokerApi.fetchOptionChain(targetSym, expiry ?? null);
      // Pre-select near-OTM call if none selected for this symbol
      const currentSelected = get().selectedOption;
      let nextSelected =
        currentSelected &&
        currentSelected.symbol === chain.symbol &&
        currentSelected.expiry === chain.selectedExpiry
          ? chain.rows
              .flatMap((r) => [r.call, r.put])
              .find((l) => l.contractKey === currentSelected.contractKey) ?? currentSelected
          : null;

      if (!nextSelected && chain.rows.length > 0) {
        const nearRow =
          chain.rows.find((r) => r.strike >= chain.underlyingPrice) ??
          chain.rows[Math.floor(chain.rows.length / 2)];
        nextSelected = nearRow.call;
      }

      set({
        optionChain: chain,
        optionChainLoading: false,
        selectedOption: nextSelected,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ optionChainLoading: false });
      get().pushToast("error", `期权链加载失败 (${targetSym})`, msg);
    }
  },

  selectOptionContract: (leg, openTicket = true) => {
    set((state) => ({
      selectedOption: leg,
      ticketAssetMode: openTicket ? "option" : state.ticketAssetMode,
      ticketPresetPrice: leg.ask > 0 ? leg.ask : leg.last,
      ticketPresetRevision: state.ticketPresetRevision + 1,
    }));
  },

  connectBroker: async (mode, config) => {
    if (!isTauriRuntime()) {
      get().pushToast("warn", "需要桌面运行环境", "请使用 `npm run tauri dev` 启动。");
      return;
    }
    set({ connecting: true });
    try {
      const status = await brokerApi.connectBroker(mode, config);
      const nextCfg = config ?? get().ibkrConfig;
      set({ status, ibkrConfig: nextCfg, connecting: false });
      get().pushToast(
        "success",
        mode === "ibkr"
          ? `已连接 IBKR (${nextCfg.host}:${nextCfg.port})`
          : "已切换至模拟撮合引擎",
        status.message
      );
      await get().refreshSnapshot();
      void get().loadOptionChain(get().activeSymbol, null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ connecting: false });
      get().pushToast("error", `连接 ${mode.toUpperCase()} 失败`, msg);
    }
  },

  disconnectBroker: async () => {
    if (!isTauriRuntime()) return;
    try {
      const status = await brokerApi.disconnectBroker();
      set({ status });
      get().pushToast("warn", "已断开经纪商连接", status.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "断开连接失败", msg);
    }
  },

  addSymbol: async (symbol) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    if (!isTauriRuntime()) {
      set((state) => ({
        watchlist: state.watchlist.includes(clean) ? state.watchlist : [clean, ...state.watchlist],
        activeSymbol: clean,
      }));
      return;
    }
    try {
      const watchlist = await brokerApi.addSymbol(clean);
      set({ watchlist, activeSymbol: clean, selectedOption: null });
      get().persistPreferences();
      void get().loadOptionChain(clean, null);
      get().pushToast("info", `已添加 ${clean}`, "已保存至 SQLite 并订阅行情");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "添加标的失败", msg);
    }
  },

  removeSymbol: async (symbol) => {
    const clean = symbol.trim().toUpperCase();
    if (!isTauriRuntime()) {
      set((state) => ({
        watchlist: state.watchlist.filter((s) => s !== clean),
      }));
      return;
    }
    try {
      const watchlist = await brokerApi.removeSymbol(clean);
      const nextActive =
        get().activeSymbol === clean ? (watchlist[0] ?? get().activeSymbol) : get().activeSymbol;
      set({ watchlist, activeSymbol: nextActive });
      get().persistPreferences();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "移除标的失败", msg);
    }
  },

  fetchBars: async (symbol, timeframe) => {
    if (!isTauriRuntime()) {
      return [];
    }
    try {
      return await brokerApi.fetchBars(symbol, timeframe);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        logs: [makeLocalLog("error", "ChartBars", `${symbol} (${timeframe}): ${msg}`), ...state.logs],
      }));
      get().pushToast("error", `加载 ${symbol} K线失败`, msg);
      return [];
    }
  },

  placeOrder: async (req) => {
    if (!isTauriRuntime()) {
      get().pushToast("warn", "需要桌面运行环境", "下单需要运行 Tauri 桌面端。");
      return null;
    }
    try {
      const order = await brokerApi.placeOrder(req);
      const priceLabel =
        order.avgFillPrice != null
          ? `@ $${order.avgFillPrice.toFixed(2)}`
          : order.limitPrice != null
            ? `LMT $${order.limitPrice.toFixed(2)}`
            : order.stopPrice != null
              ? `STP $${order.stopPrice.toFixed(2)}`
              : "MKT";
      get().pushToast(
        order.status === "Filled" ? "success" : "info",
        `#${order.orderId} ${order.side} ${order.quantity} ${order.contractLabel} (${order.status})`,
        `${priceLabel}${order.outsideRth ? " · Outside RTH" : ""}`
      );
      return order;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", `委托被拒绝 (${req.symbol})`, msg);
      return null;
    }
  },

  cancelOrder: async (orderId) => {
    if (!isTauriRuntime()) return;
    try {
      await brokerApi.cancelOrder(orderId);
      get().pushToast("warn", `已撤销订单 #${orderId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", `撤单 #${orderId} 失败`, msg);
    }
  },

  refreshSnapshot: async () => {
    if (!isTauriRuntime()) return;
    try {
      const snapshot = await brokerApi.getAccountSnapshot();
      set({
        account: snapshot.account,
        positions: snapshot.positions,
        orders: snapshot.openOrders,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        logs: [makeLocalLog("error", "Account", msg), ...state.logs],
      }));
    }
  },
}));
