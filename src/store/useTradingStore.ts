import { create } from "zustand";
import { attachTauriEventListeners, brokerApi, isTauriRuntime } from "../lib/tauri";
import { applyThemeMode, readStoredThemeMode, resolveTheme, THEME_STORAGE_KEY } from "../lib/theme";
import type {
  AccountSummary,
  AppPreferences,
  Bar,
  BarEvent,
  BrokerConfig,
  BrokerStatus,
  CenterView,
  GatewayProfile,
  Language,
  LogLevel,
  MacroTicker,
  MarketDataMode,
  ModifyOrderRequest,
  OpenOrder,
  OptionChainSnapshot,
  OptionLegQuote,
  OrderRequest,
  OrderSide,
  Position,
  Quote,
  ResolvedTheme,
  StorageInfo,
  SymbolSearchItem,
  SystemLog,
  ThemeMode,
  TicketAssetMode,
  Timeframe,
  TimeInForceKind,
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
  connectionRevision: number;
  status: BrokerStatus;
  ibkrConfig: BrokerConfig;
  gatewayProfiles: GatewayProfile[];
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
  defaultOrderQty: number;
  defaultTif: TimeInForceKind;
  defaultOutsideRth: boolean;
  confirmBeforeOrder: boolean;
  maxOrderNotional: number;
  marketDataMode: MarketDataMode;
  showMacroBar: boolean;
  readOnlyMode: boolean;
  storageInfo: StorageInfo | null;
  ticketPresetPrice: number | null;
  ticketPresetSide: OrderSide | null;
  ticketPresetRevision: number;

  bootstrap: (opts?: {
    initialSymbol?: string | null;
    isOptionsWindow?: boolean;
  }) => Promise<() => void>;
  persistPreferences: () => void;
  updatePreferences: (
    patch: Partial<{
      defaultOrderQty: number;
      defaultTif: TimeInForceKind;
      defaultOutsideRth: boolean;
      confirmBeforeOrder: boolean;
      maxOrderNotional: number;
      marketDataMode: MarketDataMode;
      showMacroBar: boolean;
      readOnlyMode: boolean;
    }>
  ) => Promise<void>;
  toggleReadOnlyMode: () => Promise<void>;
  resetLayoutSizes: () => void;
  loadStorageInfo: () => Promise<void>;
  searchSymbols: (query: string) => Promise<SymbolSearchItem[]>;
  setActiveSymbol: (symbol: string, persist?: boolean) => void;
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
  openSettingsWindow: () => Promise<void>;
  openOptionsWindow: (symbol?: string) => Promise<void>;
  pushToast: (level: LogLevel, title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
  clearLogs: () => void;
  prefillTicketPrice: (price: number, side?: OrderSide) => void;

  loadOptionChain: (symbol?: string, expiry?: string | null) => Promise<void>;
  selectOptionContract: (leg: OptionLegQuote, openTicket?: boolean) => void;

  connectBroker: (config?: BrokerConfig) => Promise<void>;
  saveBrokerConfig: (config: BrokerConfig) => Promise<boolean>;
  loadGatewayProfiles: () => Promise<void>;
  saveGatewayProfile: (profile: GatewayProfile) => Promise<boolean>;
  deleteGatewayProfile: (id: string) => Promise<void>;
  disconnectBroker: () => Promise<void>;
  addSymbol: (symbol: string) => Promise<void>;
  removeSymbol: (symbol: string) => Promise<void>;
  fetchBars: (symbol: string, timeframe: Timeframe) => Promise<Bar[]>;
  placeOrder: (req: OrderRequest) => Promise<OpenOrder | null>;
  modifyOrder: (req: ModifyOrderRequest) => Promise<OpenOrder | null>;
  cancelOrder: (orderId: number) => Promise<void>;
  refreshSnapshot: () => Promise<void>;
}

const initialThemeMode = readStoredThemeMode();
const initialResolvedTheme = resolveTheme(initialThemeMode);

const EMPTY_ACCOUNT: AccountSummary = {
  accountId: "—",
  isLive: false,
  netLiq: 0,
  buyingPower: 0,
  cash: 0,
  maintMargin: 0,
  excessLiquidity: 0,
  marginRatioPct: 0,
  dailyPnl: 0,
  unrealizedPnl: 0,
  realizedPnl: 0,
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
  connectionRevision: 0,
  status: {
    connected: false,
    mode: "ibkr",
    host: "10.10.66.21",
    port: 4004,
    clientId: 101,
    message: "正在连接 IBKR 网关...",
  },
  ibkrConfig: {
    host: "10.10.66.21",
    port: 4004,
    clientId: 101,
  },
  gatewayProfiles: [],
  watchlist: [],
  watchlistCollapsed: false,
  watchlistWidth: 252,
  orderTicketWidth: 324,
  bottomPanelHeight: 236,
  marginCardHeight: 144,
  activeSymbol: "NVDA",
  timeframe: "5m",
  centerView: "chart",
  ticketAssetMode: "stock",
  language: readStoredLang(),
  quotes: {},
  macroTickers: [],
  optionChain: null,
  optionChainLoading: false,
  selectedOption: null,
  account: EMPTY_ACCOUNT,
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
  defaultOrderQty: 100,
  defaultTif: "DAY",
  defaultOutsideRth: true,
  confirmBeforeOrder: false,
  maxOrderNotional: 100_000,
  marketDataMode: "delayed_frozen",
  showMacroBar: true,
  readOnlyMode: false,
  storageInfo: null,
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
      defaultOrderQty: s.defaultOrderQty,
      defaultTif: s.defaultTif,
      defaultOutsideRth: s.defaultOutsideRth,
      confirmBeforeOrder: s.confirmBeforeOrder,
      maxOrderNotional: s.maxOrderNotional,
      marketDataMode: s.marketDataMode,
      showMacroBar: s.showMacroBar,
      readOnlyMode: s.readOnlyMode,
    };
    brokerApi.saveAppPreferences(prefs).catch(() => {
      // Non-fatal preference write failure
    });
  },

  updatePreferences: async (patch) => {
    set((s) => ({ ...s, ...patch }));
    if (!isTauriRuntime()) return;
    const s = get();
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
      defaultOrderQty: s.defaultOrderQty,
      defaultTif: s.defaultTif,
      defaultOutsideRth: s.defaultOutsideRth,
      confirmBeforeOrder: s.confirmBeforeOrder,
      maxOrderNotional: s.maxOrderNotional,
      marketDataMode: s.marketDataMode,
      showMacroBar: s.showMacroBar,
      readOnlyMode: s.readOnlyMode,
    };
    try {
      await brokerApi.saveAppPreferences(prefs);
      void get().loadStorageInfo();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "保存设置失败", msg);
    }
  },

  toggleReadOnlyMode: async () => {
    const next = !get().readOnlyMode;
    await get().updatePreferences({ readOnlyMode: next });
    const lang = get().language;
    get().pushToast(
      next ? "warn" : "info",
      next
        ? lang === "zh"
          ? "已开启只读保护模式"
          : "Read-Only Protection Enabled"
        : lang === "zh"
          ? "已解除只读锁定，恢复交易"
          : "Read-Only Unlocked — Trading Active",
      next
        ? lang === "zh"
          ? "Rust 后端已拦截所有下单、改单、撤单与平仓指令"
          : "All place/modify/cancel/close commands are blocked in backend"
        : undefined
    );
  },

  resetLayoutSizes: () => {
    set({
      watchlistCollapsed: false,
      watchlistWidth: 252,
      orderTicketWidth: 324,
      bottomPanelHeight: 236,
      marginCardHeight: 144,
    });
    get().persistPreferences();
  },

  loadStorageInfo: async () => {
    if (!isTauriRuntime()) return;
    try {
      const storageInfo = await brokerApi.getStorageInfo();
      set({ storageInfo });
    } catch {
      // ignore
    }
  },

  searchSymbols: async (query) => {
    const q = query.trim();
    if (!q || !isTauriRuntime()) return [];
    try {
      return await brokerApi.searchSymbols(q);
    } catch {
      return [];
    }
  },

  bootstrap: async (opts) => {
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
        activeSymbol: opts?.initialSymbol || s.activeSymbol,
        status: {
          connected: false,
          mode: "ibkr",
          host: "10.10.66.21",
          port: 4004,
          clientId: 101,
          message: "请运行 npm run tauri dev 启动本地 Rust IBKR 引擎",
        },
        logs: [
          makeLocalLog(
            "warn",
            "Runtime",
            "当前在浏览器预览模式运行，请使用 `npm run tauri dev` 连接真实 IBKR 网关。"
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
      onStatus: (nextStatus) => {
        const wasConnected = get().status.connected;
        set((state) => ({
          status: nextStatus,
          connecting: false,
          connectionRevision: nextStatus.connected
            ? state.connectionRevision + 1
            : state.connectionRevision,
          quotes: nextStatus.connected ? state.quotes : {},
          macroTickers: nextStatus.connected ? state.macroTickers : [],
          optionChain: nextStatus.connected ? state.optionChain : null,
          selectedOption: nextStatus.connected ? state.selectedOption : null,
        }));

        if (nextStatus.connected && !wasConnected) {
          const cur = get();
          if (cur.watchlist.length > 0) {
            void brokerApi.subscribeQuotes(cur.watchlist);
          }
          void cur.refreshSnapshot();
          if (opts?.isOptionsWindow) {
            void cur.loadOptionChain(cur.activeSymbol, null);
          }
        }
      },
      onQuote: (quote) =>
        set((state) => {
          const nextChain =
            state.optionChain &&
            state.optionChain.symbol === quote.symbol &&
            quote.last > 0
              ? { ...state.optionChain, underlyingPrice: quote.last }
              : state.optionChain;
          return {
            quotes: {
              ...state.quotes,
              [quote.symbol]: quote,
            },
            optionChain: nextChain,
          };
        }),
      onBar: (barEvent) => {
        for (const sub of barSubscribers) {
          sub(barEvent);
        }
      },
      onMacro: (macroTickers) => set({ macroTickers }),
      onOptionLeg: (leg) =>
        set((state) => {
          const chain = state.optionChain;
          if (!chain || chain.symbol !== leg.symbol || chain.selectedExpiry !== leg.expiry) {
            return state;
          }
          let updatedAny = false;
          const rows = chain.rows.map((row) => {
            if (Math.abs(row.strike - leg.strike) > 1e-4) return row;
            updatedAny = true;
            return leg.right === "C" ? { ...row, call: leg } : { ...row, put: leg };
          });
          if (!updatedAny) return state;

          const nextSelected =
            state.selectedOption && state.selectedOption.contractKey === leg.contractKey
              ? leg
              : state.selectedOption;

          return {
            optionChain: { ...chain, rows },
            selectedOption: nextSelected,
          };
        }),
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
      onOrders: (orders) => set({ orders }),
      onLog: (log) =>
        set((state) => ({
          logs: [log, ...state.logs].slice(0, 300),
        })),
      onPreferences: (prefs) => {
        const nextTheme: ThemeMode =
          prefs.themeMode === "light" || prefs.themeMode === "dark" || prefs.themeMode === "system"
            ? prefs.themeMode
            : "dark";
        const resolvedTheme = applyThemeMode(nextTheme);
        const nextLang: Language = prefs.language === "en" ? "en" : "zh";
        set({
          language: nextLang,
          themeMode: nextTheme,
          resolvedTheme,
          watchlistCollapsed: prefs.watchlistCollapsed,
          watchlistWidth: prefs.watchlistWidth || 228,
          orderTicketWidth: prefs.orderTicketWidth || 296,
          bottomPanelHeight: prefs.bottomPanelHeight || 210,
          marginCardHeight: prefs.marginCardHeight || 126,
          defaultOrderQty: prefs.defaultOrderQty || 100,
          defaultTif: prefs.defaultTif === "GTC" ? "GTC" : "DAY",
          defaultOutsideRth: prefs.defaultOutsideRth ?? true,
          confirmBeforeOrder: prefs.confirmBeforeOrder ?? false,
          maxOrderNotional: prefs.maxOrderNotional || 100_000,
          marketDataMode: prefs.marketDataMode === "realtime" ? "realtime" : "delayed_frozen",
          showMacroBar: prefs.showMacroBar ?? true,
          readOnlyMode: prefs.readOnlyMode ?? false,
        });
      },
      onConfig: (ibkrConfig) => set({ ibkrConfig }),
      onWatchlist: (watchlist) => set({ watchlist }),
      onOptionsSymbol: (sym) => {
        if (opts?.isOptionsWindow) {
          get().setActiveSymbol(sym, false);
        }
      },
    });

    try {
      const [status, ibkrConfig, gatewayProfiles, prefs, watchlist, snapshot, macroTickers] =
        await Promise.all([
          brokerApi.getBrokerStatus(),
          brokerApi.getBrokerConfig(),
          brokerApi.getGatewayProfiles(),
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
      const activeSymbol =
        opts?.initialSymbol?.trim().toUpperCase() ||
        (watchlist.includes(prefs.activeSymbol) ? prefs.activeSymbol : (watchlist[0] ?? "NVDA"));

      set((state) => ({
        initialized: true,
        status,
        connectionRevision: status.connected ? state.connectionRevision + 1 : state.connectionRevision,
        ibkrConfig,
        gatewayProfiles,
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
        defaultOrderQty: prefs.defaultOrderQty || 100,
        defaultTif: prefs.defaultTif === "GTC" ? "GTC" : "DAY",
        defaultOutsideRth: prefs.defaultOutsideRth ?? true,
        confirmBeforeOrder: prefs.confirmBeforeOrder ?? false,
        maxOrderNotional: prefs.maxOrderNotional || 100_000,
        marketDataMode: prefs.marketDataMode === "realtime" ? "realtime" : "delayed_frozen",
        showMacroBar: prefs.showMacroBar ?? true,
        readOnlyMode: prefs.readOnlyMode ?? false,
        account: snapshot.account,
        positions: snapshot.positions,
        orders: snapshot.openOrders,
        macroTickers,
        logs: [
          makeLocalLog(
            "info",
            "SQLite",
            `已加载 ${watchlist.length} 只自选股及网关配置（${ibkrConfig.host}:${ibkrConfig.port} · ID:${ibkrConfig.clientId}）。`
          ),
          ...state.logs,
        ],
      }));

      if (status.connected) {
        await brokerApi.subscribeQuotes(watchlist);
        if (opts?.isOptionsWindow) {
          void get().loadOptionChain(activeSymbol, null);
        }
      }
      void get().loadStorageInfo();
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

  setActiveSymbol: (symbol, persist = true) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    set({ activeSymbol: clean, selectedOption: null, optionChain: null });
    if (persist) {
      get().persistPreferences();
    }
    if (get().status.connected && (!persist || get().centerView === "options")) {
      void get().loadOptionChain(clean, null);
    }
  },

  setTimeframe: (timeframe) => {
    set({ timeframe });
    get().persistPreferences();
  },

  setCenterView: (centerView) => {
    set({ centerView });
    if (centerView === "options" && get().status.connected) {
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
        void s.openOptionsWindow(s.activeSymbol);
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

  openSettingsWindow: async () => {
    if (!isTauriRuntime()) {
      window.open(
        `${window.location.origin}${window.location.pathname}?window=settings`,
        "ibkr-settings",
        "width=840,height=588"
      );
      return;
    }
    try {
      await brokerApi.openChildWindow("settings");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "无法打开设置窗口", msg);
    }
  },

  openOptionsWindow: async (symbol) => {
    const target = (symbol ?? get().activeSymbol).trim().toUpperCase();
    if (!isTauriRuntime()) {
      window.open(
        `${window.location.origin}${window.location.pathname}?window=options&symbol=${encodeURIComponent(target)}`,
        "ibkr-options",
        "width=1340,height=820"
      );
      return;
    }
    try {
      await brokerApi.openChildWindow("options", target);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "无法打开期权链窗口", msg);
    }
  },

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
    if (!targetSym || !isTauriRuntime() || !get().status.connected) return;
    set({ optionChainLoading: true });
    try {
      const chain = await brokerApi.fetchOptionChain(targetSym, expiry ?? null);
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
    const refPx = leg.ask > 0 ? leg.ask : leg.last > 0 ? leg.last : leg.bid;
    set((state) => ({
      selectedOption: leg,
      ticketAssetMode: openTicket ? "option" : state.ticketAssetMode,
      ticketPresetPrice: refPx > 0 ? refPx : null,
      ticketPresetRevision: state.ticketPresetRevision + 1,
    }));
  },

  connectBroker: async (config) => {
    if (!isTauriRuntime()) {
      get().pushToast("warn", "需要桌面运行环境", "请使用 `npm run tauri dev` 启动。");
      return;
    }
    const targetCfg = config ?? get().ibkrConfig;
    set({
      connecting: true,
      ibkrConfig: targetCfg,
      quotes: {},
      macroTickers: [],
      optionChain: null,
      selectedOption: null,
    });
    try {
      const status = await brokerApi.connectBroker(targetCfg);
      set((state) => ({
        status,
        ibkrConfig: targetCfg,
        connecting: false,
        connectionRevision: state.connectionRevision + 1,
      }));
      get().pushToast(
        "success",
        `已连接 IBKR (${targetCfg.host}:${targetCfg.port})`,
        status.message
      );
      await get().refreshSnapshot();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ connecting: false });
      get().pushToast("error", "连接 IBKR 失败", msg);
    }
  },

  saveBrokerConfig: async (config) => {
    if (!isTauriRuntime()) {
      set({ ibkrConfig: config });
      return true;
    }
    try {
      const saved = await brokerApi.saveBrokerConfig(config);
      set({ ibkrConfig: saved });
      void get().loadStorageInfo();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "保存网关配置失败", msg);
      return false;
    }
  },

  loadGatewayProfiles: async () => {
    if (!isTauriRuntime()) return;
    try {
      const gatewayProfiles = await brokerApi.getGatewayProfiles();
      set({ gatewayProfiles });
    } catch {
      // ignore
    }
  },

  saveGatewayProfile: async (profile) => {
    if (!isTauriRuntime()) return false;
    try {
      const gatewayProfiles = await brokerApi.saveGatewayProfile(profile);
      set({ gatewayProfiles });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "保存服务器预设失败", msg);
      return false;
    }
  },

  deleteGatewayProfile: async (id) => {
    if (!isTauriRuntime()) return;
    try {
      const gatewayProfiles = await brokerApi.deleteGatewayProfile(id);
      set({ gatewayProfiles });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", "删除服务器预设失败", msg);
    }
  },

  disconnectBroker: async () => {
    if (!isTauriRuntime()) return;
    try {
      const status = await brokerApi.disconnectBroker();
      set({
        status,
        quotes: {},
        macroTickers: [],
        optionChain: null,
        selectedOption: null,
        account: EMPTY_ACCOUNT,
        positions: [],
        orders: [],
      });
      get().pushToast("warn", "已断开 IBKR 网关", status.message);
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
      set({ watchlist, activeSymbol: clean, selectedOption: null, optionChain: null });
      get().persistPreferences();
      get().pushToast("info", `已添加 ${clean}`, "已保存至 SQLite 并订阅 IBKR 行情");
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
    if (!isTauriRuntime() || !get().status.connected) {
      return [];
    }
    try {
      return await brokerApi.fetchBars(symbol, timeframe);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        logs: [
          makeLocalLog("error", "ChartBars", `${symbol} (${timeframe}): ${msg}`),
          ...state.logs,
        ],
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
          : order.orderType === "TRAIL"
            ? order.trailingPercent != null
              ? `TRAIL ${order.trailingPercent.toFixed(2)}%`
              : order.trailingAmount != null
                ? `TRAIL $${order.trailingAmount.toFixed(2)}`
                : "TRAIL"
            : order.limitPrice != null
              ? `LMT $${order.limitPrice.toFixed(2)}`
              : order.stopPrice != null
                ? `STP $${order.stopPrice.toFixed(2)}`
                : "MKT";
      const bracketSuffix =
        req.takeProfitPrice != null || req.stopLossPrice != null
          ? ` · Bracket${req.takeProfitPrice != null ? ` TP $${req.takeProfitPrice.toFixed(2)}` : ""}${req.stopLossPrice != null ? ` SL $${req.stopLossPrice.toFixed(2)}` : ""}`
          : "";
      get().pushToast(
        order.status === "Filled" ? "success" : "info",
        `#${order.orderId} ${order.side} ${order.quantity} ${order.contractLabel} (${order.status})`,
        `${priceLabel}${order.outsideRth ? " · Outside RTH" : ""}${bracketSuffix}`
      );
      return order;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", `委托被拒绝 (${req.symbol})`, msg);
      return null;
    }
  },

  modifyOrder: async (req) => {
    if (!isTauriRuntime()) {
      get().pushToast("warn", "需要桌面运行环境", "改单需要运行 Tauri 桌面端。");
      return null;
    }
    try {
      const order = await brokerApi.modifyOrder(req);
      const px =
        order.limitPrice != null
          ? `LMT $${order.limitPrice.toFixed(2)}`
          : order.stopPrice != null
            ? `STP $${order.stopPrice.toFixed(2)}`
            : order.orderType;
      get().pushToast(
        "success",
        `已修改挂单 #${order.orderId} (${order.contractLabel})`,
        `${order.quantity} · ${px} · ${order.tif}`
      );
      return order;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast("error", `改单 #${req.orderId} 失败`, msg);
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
    if (!isTauriRuntime() || !get().status.connected) return;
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
