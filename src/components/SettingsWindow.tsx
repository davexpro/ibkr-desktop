import React, { useEffect, useState } from "react";
import {
  Activity,
  Database,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Settings,
  ShieldCheck,
  Square,
  Sun,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import { formatCurrency } from "../lib/format";
import { getDict } from "../lib/i18n";
import { isMacOS, windowControls } from "../lib/tauri";
import { useTradingStore } from "../store/useTradingStore";
import type { MarketDataMode, ThemeMode, TimeInForceKind } from "../types/trading";
import { ToastStack } from "./ToastStack";

type SettingsTab = "gateway" | "market" | "risk" | "appearance" | "storage";

const QTY_PRESETS = [10, 50, 100, 500];
const NOTIONAL_PRESETS = [25_000, 50_000, 100_000, 500_000, 1_000_000];

export const SettingsWindow: React.FC = () => {
  const bootstrap = useTradingStore((s) => s.bootstrap);
  const status = useTradingStore((s) => s.status);
  const ibkrConfig = useTradingStore((s) => s.ibkrConfig);
  const gatewayProfiles = useTradingStore((s) => s.gatewayProfiles);
  const account = useTradingStore((s) => s.account);
  const connecting = useTradingStore((s) => s.connecting);
  const language = useTradingStore((s) => s.language);
  const themeMode = useTradingStore((s) => s.themeMode);
  const watchlist = useTradingStore((s) => s.watchlist);
  const watchlistWidth = useTradingStore((s) => s.watchlistWidth);
  const orderTicketWidth = useTradingStore((s) => s.orderTicketWidth);
  const bottomPanelHeight = useTradingStore((s) => s.bottomPanelHeight);
  const marginCardHeight = useTradingStore((s) => s.marginCardHeight);
  const defaultOrderQty = useTradingStore((s) => s.defaultOrderQty);
  const defaultTif = useTradingStore((s) => s.defaultTif);
  const defaultOutsideRth = useTradingStore((s) => s.defaultOutsideRth);
  const confirmBeforeOrder = useTradingStore((s) => s.confirmBeforeOrder);
  const maxOrderNotional = useTradingStore((s) => s.maxOrderNotional);
  const marketDataMode = useTradingStore((s) => s.marketDataMode);
  const showMacroBar = useTradingStore((s) => s.showMacroBar);
  const readOnlyMode = useTradingStore((s) => s.readOnlyMode);
  const storageInfo = useTradingStore((s) => s.storageInfo);

  const connectBroker = useTradingStore((s) => s.connectBroker);
  const saveBrokerConfig = useTradingStore((s) => s.saveBrokerConfig);
  const saveGatewayProfile = useTradingStore((s) => s.saveGatewayProfile);
  const deleteGatewayProfile = useTradingStore((s) => s.deleteGatewayProfile);
  const disconnectBroker = useTradingStore((s) => s.disconnectBroker);
  const setLanguage = useTradingStore((s) => s.setLanguage);
  const setThemeMode = useTradingStore((s) => s.setThemeMode);
  const updatePreferences = useTradingStore((s) => s.updatePreferences);
  const resetLayoutSizes = useTradingStore((s) => s.resetLayoutSizes);
  const loadStorageInfo = useTradingStore((s) => s.loadStorageInfo);
  const pushToast = useTradingStore((s) => s.pushToast);

  const t = getDict(language);
  const mac = isMacOS();

  const [isMaximized, setIsMaximized] = useState(false);
  const [activeTab, setActiveTab] = useState<SettingsTab>("gateway");
  const [host, setHost] = useState(ibkrConfig.host);
  const [port, setPort] = useState(String(ibkrConfig.port));
  const [clientId, setClientId] = useState(String(ibkrConfig.clientId));

  const [draftQty, setDraftQty] = useState(String(defaultOrderQty));
  const [draftTif, setDraftTif] = useState<TimeInForceKind>(defaultTif);
  const [draftOutsideRth, setDraftOutsideRth] = useState(defaultOutsideRth);
  const [draftConfirm, setDraftConfirm] = useState(confirmBeforeOrder);
  const [draftMaxNotional, setDraftMaxNotional] = useState(String(maxOrderNotional));
  const [draftDataMode, setDraftDataMode] = useState<MarketDataMode>(marketDataMode);
  const [draftMacroBar, setDraftMacroBar] = useState(showMacroBar);
  const [draftReadOnly, setDraftReadOnly] = useState(readOnlyMode);
  const [saving, setSaving] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetIsLive, setPresetIsLive] = useState(false);

  // Bootstrap store for this child window
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let active = true;
    bootstrap().then((fn) => {
      if (active) cleanup = fn;
      else fn();
    });
    return () => {
      active = false;
      cleanup?.();
    };
  }, [bootstrap]);

  // Track maximize state for rounded corners
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;
    const syncMax = async () => {
      const maxed = await windowControls.isMaximized();
      if (active) setIsMaximized(maxed);
    };
    void syncMax();
    windowControls.onResized(() => void syncMax()).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Keyboard shortcut: Esc or Cmd/Ctrl+W closes child window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "w")) {
        e.preventDefault();
        void windowControls.close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Sync drafts whenever SQLite preferences / config load
  useEffect(() => {
    setHost(ibkrConfig.host);
    setPort(String(ibkrConfig.port));
    setClientId(String(ibkrConfig.clientId));
  }, [ibkrConfig]);

  useEffect(() => {
    setDraftQty(String(defaultOrderQty));
    setDraftTif(defaultTif);
    setDraftOutsideRth(defaultOutsideRth);
    setDraftConfirm(confirmBeforeOrder);
    setDraftMaxNotional(String(maxOrderNotional));
    setDraftDataMode(marketDataMode);
    setDraftMacroBar(showMacroBar);
    setDraftReadOnly(readOnlyMode);
  }, [
    defaultOrderQty,
    defaultTif,
    defaultOutsideRth,
    confirmBeforeOrder,
    maxOrderNotional,
    marketDataMode,
    showMacroBar,
    readOnlyMode,
  ]);

  const buildBrokerConfig = () => {
    const rawPort = Number.parseInt(port, 10);
    const parsedPort = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 4004;
    const rawClientId = Number.parseInt(clientId, 10);
    const parsedClientId = Number.isFinite(rawClientId) && rawClientId >= 0 ? rawClientId : 101;
    return {
      host: host.trim() || "127.0.0.1",
      port: parsedPort,
      clientId: parsedClientId,
    };
  };

  const commitPreferences = async (showToast = true, includeBrokerConfig = true) => {
    const parsedQty = Math.max(1, Math.round(Number.parseFloat(draftQty) || 100));
    const parsedMaxNotional = Math.max(
      1000,
      Math.round(Number.parseFloat(draftMaxNotional) || 100_000)
    );
    setSaving(true);
    try {
      if (includeBrokerConfig) {
        const ok = await saveBrokerConfig(buildBrokerConfig());
        if (!ok) return;
      }
      await updatePreferences({
        defaultOrderQty: parsedQty,
        defaultTif: draftTif,
        defaultOutsideRth: draftOutsideRth,
        confirmBeforeOrder: draftConfirm,
        maxOrderNotional: parsedMaxNotional,
        marketDataMode: draftDataMode,
        showMacroBar: draftMacroBar,
        readOnlyMode: draftReadOnly,
      });
      if (showToast) {
        pushToast("success", t.settingsSavedToast);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cfg = buildBrokerConfig();
    await commitPreferences(false, true);
    await connectBroker(cfg);
  };

  const handleOpenAddPreset = () => {
    const cfg = buildBrokerConfig();
    const guessedLive = cfg.port === 4001 || cfg.port === 4003 || cfg.port === 7496;
    setPresetIsLive(guessedLive);
    setPresetName(
      guessedLive
        ? language === "zh"
          ? "实盘服务器"
          : "Live Server"
        : language === "zh"
          ? "模拟盘服务器"
          : "Paper Server"
    );
    setAddingPreset(true);
  };

  const handleConfirmSavePreset = async () => {
    const cfg = buildBrokerConfig();
    const name = presetName.trim();
    if (!name) return;
    const saved = await saveGatewayProfile({
      id: `gw-${Date.now()}`,
      name,
      host: cfg.host,
      port: cfg.port,
      clientId: cfg.clientId,
      isLive: presetIsLive,
    });
    if (saved) {
      await saveBrokerConfig(cfg);
      setAddingPreset(false);
      setPresetName("");
      pushToast("success", t.presetSavedToast, `${name} (${cfg.host}:${cfg.port})`);
    }
  };

  const navItems: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: "gateway", label: t.tabGateway, icon: <Server className="h-4 w-4" /> },
    { id: "market", label: t.tabMarketData, icon: <Activity className="h-4 w-4" /> },
    { id: "risk", label: t.tabTradingRisk, icon: <ShieldCheck className="h-4 w-4" /> },
    { id: "appearance", label: t.tabAppearance, icon: <Palette className="h-4 w-4" /> },
    { id: "storage", label: t.tabStorage, icon: <Database className="h-4 w-4" /> },
  ];

  const quoteLinesPct = Math.min(100, Math.round((watchlist.length / 74) * 100));

  return (
    <div
      className={`flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-strong)]/80 ${
        isMaximized
          ? "rounded-none"
          : "rounded-[12px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
      }`}
    >
      {/* Generous 56px Frameless Custom Title Bar */}
      <header
        data-tauri-drag-region
        onDoubleClick={() => void windowControls.toggleMaximize()}
        className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] select-none"
      >
        <div className="flex items-center gap-3 pl-4 min-w-0">
          {mac && (
            <div className="flex items-center gap-2 pr-3 border-r border-[var(--border-hairline)]">
              <button
                type="button"
                aria-label={t.closeWindow}
                title={t.closeWindow}
                onClick={() => void windowControls.close()}
                className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#ff5f56] hover:brightness-110 cursor-pointer"
              >
                <X className="h-2 w-2 text-[#4d0000] opacity-0 group-hover:opacity-100" />
              </button>
              <button
                type="button"
                aria-label={t.minimize}
                title={t.minimize}
                onClick={() => void windowControls.minimize()}
                className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#ffbd2e] hover:brightness-110 cursor-pointer"
              >
                <Minus className="h-2 w-2 text-[#6b4800] opacity-0 group-hover:opacity-100" />
              </button>
              <button
                type="button"
                aria-label={t.maximize}
                title={t.maximize}
                onClick={() => void windowControls.toggleMaximize()}
                className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#27c93f] hover:brightness-110 cursor-pointer"
              >
                <Square className="h-1.5 w-1.5 text-[#004d0a] opacity-0 group-hover:opacity-100" />
              </button>
            </div>
          )}

          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/30">
            <Settings className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[14px] font-semibold text-[var(--text-primary)] m-0 leading-tight truncate">
              {t.gatewayTitle}
            </h1>
            <p className="text-[11px] text-[var(--text-muted)] m-0 truncate">
              {t.settingsSubtitle}
            </p>
          </div>
        </div>

        <div data-tauri-drag-region className="flex-1 h-full min-w-4" />

        {!mac ? (
          <div className="flex items-center h-14 border-l border-[var(--border-hairline)] shrink-0">
            <button
              type="button"
              aria-label={t.minimize}
              onClick={() => void windowControls.minimize()}
              className="flex h-14 w-12 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={t.maximize}
              onClick={() => void windowControls.toggleMaximize()}
              className="flex h-14 w-12 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              type="button"
              aria-label={t.closeWindow}
              onClick={() => void windowControls.close()}
              className="flex h-14 w-12 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--color-down)] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="pr-4 shrink-0">
            <span className="font-num text-[11px] text-[var(--text-muted)]">
              {status.mode.toUpperCase()} · {account.accountId}
            </span>
          </div>
        )}
      </header>

      {/* Main Split Body */}
      <form
        onSubmit={handleSaveAndConnect}
        className="flex flex-1 min-h-0 flex-col overflow-hidden"
      >
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left Navigation Sidebar */}
          <nav
            aria-label="Settings sections"
            className="flex w-[204px] shrink-0 flex-col gap-2 border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 p-3.5"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-medium rounded-[6px] transition-colors cursor-pointer border ${
                    active
                      ? "bg-[var(--color-gold-soft)] text-[var(--color-gold)] border-[var(--color-gold)]/40 font-semibold"
                      : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}

            {/* Live Connection Mini Pill at Bottom of Sidebar */}
            <div className="mt-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3 text-[11px]">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    status.connected ? "bg-[var(--color-up)]" : "bg-[var(--color-down)]"
                  }`}
                />
                <span>{status.connected ? t.connected : t.disconnected}</span>
              </div>
              <div className="font-num text-[10px] text-[var(--text-muted)] mt-1 truncate">
                {status.host}:{status.port}
              </div>
              <div className="font-num text-[10px] text-[var(--text-secondary)] mt-0.5 truncate flex items-center gap-1.5">
                <span>
                  {t.accountLabel}: {account.accountId}
                </span>
                {status.connected && (
                  <span
                    className={`px-1 py-0.25 text-[9px] font-bold rounded-xs ${
                      account.isLive
                        ? "bg-[var(--color-down)] text-white"
                        : "bg-[var(--color-up-soft)] text-[var(--color-up)]"
                    }`}
                  >
                    {account.isLive ? "LIVE" : "PAPER"}
                  </span>
                )}
              </div>
            </div>
          </nav>

          {/* Right Tab Content */}
          <div className="flex-1 min-w-0 overflow-y-auto terminal-scroll p-6 bg-[var(--bg-panel)]">
            {activeTab === "gateway" && (
              <div className="flex flex-col gap-4 max-w-[600px]">
                {/* Live Status Card */}
                <div className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        status.connected ? "bg-[var(--color-up)]" : "bg-[var(--color-down)]"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
                        <span>{t.gatewayStatusCard}</span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] rounded-xs font-num ${
                            status.connected
                              ? "bg-[var(--color-up-soft)] text-[var(--color-up)]"
                              : "bg-[var(--color-down-soft)] text-[var(--color-down)]"
                          }`}
                        >
                          {status.connected ? t.connected : t.disconnected} ·{" "}
                          {status.mode.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5 truncate">
                        {status.message}
                      </p>
                    </div>
                  </div>
                  <div className="text-right font-num text-[11px] shrink-0">
                    <div className="text-[var(--text-secondary)]">{account.accountId}</div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {formatCurrency(account.netLiq)}
                    </div>
                  </div>
                </div>

                {/* Host / Port / Client ID */}
                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-6 flex flex-col gap-1.5">
                    <label htmlFor="ib-host" className="text-[11px] text-[var(--text-secondary)]">
                      {t.hostLabel}
                    </label>
                    <input
                      id="ib-host"
                      type="text"
                      autoFocus
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      placeholder="10.10.66.21"
                      className="h-9 px-3 font-num text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                    />
                  </div>
                  <div className="col-span-3 flex flex-col gap-1.5">
                    <label htmlFor="ib-port" className="text-[11px] text-[var(--text-secondary)]">
                      {t.portLabel}
                    </label>
                    <input
                      id="ib-port"
                      type="number"
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      className="h-9 px-3 font-num text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                    />
                  </div>
                  <div className="col-span-3 flex flex-col gap-1.5">
                    <label
                      htmlFor="ib-client-id"
                      className="text-[11px] text-[var(--text-secondary)]"
                    >
                      {t.clientIdLabel}
                    </label>
                    <input
                      id="ib-client-id"
                      type="number"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="h-9 px-3 font-num text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                    />
                  </div>
                </div>

                {/* Saved Gateway Profiles (SQLite-persisted Paper & Live servers) */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {t.gatewayPresetsLabel}
                    </span>
                    <button
                      type="button"
                      onClick={handleOpenAddPreset}
                      className="flex items-center gap-1 h-6.5 px-2.5 text-[11px] font-semibold border border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] text-[var(--color-gold)] hover:brightness-110 rounded-[5px] cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{t.saveAsPresetBtn}</span>
                    </button>
                  </div>

                  {addingPreset && (
                    <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--color-gold)]/50 bg-[var(--bg-elevated)] p-2.5">
                      <input
                        type="text"
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder={t.presetNamePlaceholder}
                        className="h-8 flex-1 min-w-[140px] px-2.5 text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                      />
                      <div className="flex items-center border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 rounded-[5px]">
                        <button
                          type="button"
                          onClick={() => setPresetIsLive(false)}
                          className={`px-2 py-1 text-[10px] font-bold rounded-[4px] cursor-pointer ${
                            !presetIsLive
                              ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                              : "text-[var(--text-secondary)]"
                          }`}
                        >
                          PAPER
                        </button>
                        <button
                          type="button"
                          onClick={() => setPresetIsLive(true)}
                          className={`px-2 py-1 text-[10px] font-bold rounded-[4px] cursor-pointer ${
                            presetIsLive
                              ? "bg-[var(--color-down)] text-white"
                              : "text-[var(--text-secondary)]"
                          }`}
                        >
                          LIVE
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleConfirmSavePreset()}
                        className="h-8 px-3 bg-[var(--color-gold)] text-[var(--color-gold-ink)] text-[11px] font-bold rounded-[5px] cursor-pointer hover:brightness-110"
                      >
                        {t.presetSaveConfirm}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingPreset(false)}
                        className="h-8 px-2 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {t.cancel}
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    {gatewayProfiles.map((p) => {
                      const active =
                        host.trim() === p.host &&
                        Number(port) === p.port &&
                        Number(clientId) === p.clientId;
                      return (
                        <div
                          key={p.id}
                          onClick={() => {
                            setHost(p.host);
                            setPort(String(p.port));
                            setClientId(String(p.clientId));
                          }}
                          className={`group flex items-center justify-between px-3.5 py-2.5 border text-[11px] cursor-pointer rounded-[6px] transition-colors ${
                            active
                              ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          <div className="flex flex-col items-start min-w-0">
                            <div className="flex items-center gap-1.5 max-w-full">
                              <span className="font-semibold truncate">{p.name}</span>
                              <span
                                className={`px-1 py-0.25 text-[9px] font-bold rounded-xs shrink-0 ${
                                  p.isLive
                                    ? "bg-[var(--color-down)] text-white"
                                    : "bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-muted)]"
                                }`}
                              >
                                {p.isLive ? "LIVE" : "PAPER"}
                              </span>
                            </div>
                            <span className="font-num text-[10px] opacity-80 truncate max-w-full">
                              {p.host} · ID:{p.clientId}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 ml-2 shrink-0">
                            <span className="font-num text-[12px] font-bold">:{p.port}</span>
                            {gatewayProfiles.length > 1 && (
                              <button
                                type="button"
                                title={t.presetDeletedToast}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void deleteGatewayProfile(p.id);
                                  pushToast("info", t.presetDeletedToast, p.name);
                                }}
                                className="flex h-5 w-5 items-center justify-center rounded-[4px] opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-[var(--color-down)] hover:bg-[var(--color-down-soft)] transition-all cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed rounded-[6px] border border-[var(--border-hairline)]/70 bg-[var(--bg-canvas)]/60 p-3.5 m-0">
                  {t.gatewayHint}
                </p>
              </div>
            )}

            {activeTab === "market" && (
              <div className="flex flex-col gap-4 max-w-[600px]">
                <div className="flex flex-col gap-2.5">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    {t.marketDataModeLabel}
                  </span>

                  {(
                    [
                      {
                        id: "delayed_frozen" as const,
                        title: t.delayedFrozenTitle,
                        desc: t.delayedFrozenDesc,
                        badge: "DELAYED_FROZEN",
                      },
                      {
                        id: "realtime" as const,
                        title: t.realtimeTitle,
                        desc: t.realtimeDesc,
                        badge: "REALTIME",
                      },
                    ] as const
                  ).map((opt) => {
                    const selected = draftDataMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraftDataMode(opt.id)}
                        className={`flex flex-col gap-1 p-3.5 text-left border rounded-[6px] transition-colors cursor-pointer ${
                          selected
                            ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)]/70"
                            : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[12px] font-semibold ${
                              selected ? "text-[var(--color-gold)]" : "text-[var(--text-primary)]"
                            }`}
                          >
                            {opt.title}
                          </span>
                          <span className="font-num px-1.5 py-0.5 text-[10px] font-bold bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] rounded-xs">
                            {opt.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] m-0 leading-relaxed">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t.activeSubscriptionsLabel}
                    </span>
                    <span className="font-num font-bold text-[var(--color-gold)]">
                      {watchlist.length} / 74
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[var(--bg-canvas)] overflow-hidden border border-[var(--border-hairline)]">
                    <div
                      style={{ width: `${quoteLinesPct}%` }}
                      className="h-full bg-[var(--color-gold)] transition-all"
                    />
                  </div>
                  <p className="text-[10px] text-[var(--text-muted)] m-0">
                    {t.subscriptionLimitNote}
                  </p>
                </div>

                <SettingSwitchRow
                  label={t.showMacroBarLabel}
                  checked={draftMacroBar}
                  onToggle={() => setDraftMacroBar((v) => !v)}
                />
              </div>
            )}

            {activeTab === "risk" && (
              <div className="flex flex-col gap-4 max-w-[600px]">
                {/* One-Click Read-Only Lock Mode */}
                <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--color-gold)]/35 bg-[var(--bg-elevated)] px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                      {t.readOnlySettingLabel}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draftReadOnly}
                      onClick={() => setDraftReadOnly((v) => !v)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        draftReadOnly ? "bg-[var(--color-gold)]" : "bg-[var(--border-strong)]"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--bg-canvas)] transition-transform ${
                          draftReadOnly ? "translate-x-4.5" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 leading-relaxed">
                    {t.readOnlySettingDesc}
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="pref-default-qty"
                    className="text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    {t.defaultOrderQtyLabel}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="pref-default-qty"
                      type="number"
                      min="1"
                      step="1"
                      value={draftQty}
                      onChange={(e) => setDraftQty(e.target.value)}
                      className="h-9 w-36 px-3 font-num text-[12px] font-semibold bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                    />
                    <div className="flex items-center gap-1.5">
                      {QTY_PRESETS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setDraftQty(String(q))}
                          className={`h-8 px-3 font-num text-[11px] border rounded-[5px] cursor-pointer ${
                            Number(draftQty) === q
                              ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)] font-bold"
                              : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
                  <span className="text-[12px] text-[var(--text-primary)]">
                    {t.defaultTifLabel}
                  </span>
                  <div className="flex items-center border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 rounded-[5px]">
                    {(["DAY", "GTC"] as const).map((tif) => (
                      <button
                        key={tif}
                        type="button"
                        onClick={() => setDraftTif(tif)}
                        className={`px-3.5 py-1 font-num text-[11px] font-bold rounded-[4px] cursor-pointer transition-colors ${
                          draftTif === tif
                            ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {tif}
                      </button>
                    ))}
                  </div>
                </div>

                <SettingSwitchRow
                  label={t.defaultOutsideRthLabel}
                  checked={draftOutsideRth}
                  onToggle={() => setDraftOutsideRth((v) => !v)}
                />
                <SettingSwitchRow
                  label={t.confirmBeforeOrderLabel}
                  checked={draftConfirm}
                  onToggle={() => setDraftConfirm((v) => !v)}
                />

                <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--color-gold)]/30 bg-[var(--color-gold-soft)]/30 p-4">
                  <label
                    htmlFor="pref-max-notional"
                    className="text-[11px] font-semibold text-[var(--color-gold)]"
                  >
                    {t.maxOrderNotionalLabel}
                  </label>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="relative flex items-center">
                      <span className="pointer-events-none absolute left-2.5 font-num text-[12px] text-[var(--text-muted)]">
                        $
                      </span>
                      <input
                        id="pref-max-notional"
                        type="number"
                        min="1000"
                        step="1000"
                        value={draftMaxNotional}
                        onChange={(e) => setDraftMaxNotional(e.target.value)}
                        className="h-9 w-40 pl-6 pr-3 font-num text-[12px] font-bold bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {NOTIONAL_PRESETS.map((cap) => (
                        <button
                          key={cap}
                          type="button"
                          onClick={() => setDraftMaxNotional(String(cap))}
                          className={`h-8 px-2.5 font-num text-[11px] border rounded-[5px] cursor-pointer ${
                            Number(draftMaxNotional) === cap
                              ? "border-[var(--color-gold)] bg-[var(--color-gold)] text-[var(--color-gold-ink)] font-bold"
                              : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {cap >= 1_000_000 ? "$1M" : `$${cap / 1000}K`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--text-secondary)] m-0 leading-relaxed">
                    {t.maxOrderNotionalDesc}
                  </p>
                </div>
              </div>
            )}

            {activeTab === "appearance" && (
              <div className="flex flex-col gap-4 max-w-[600px]">
                <div className="flex items-center justify-between rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
                  <span className="text-[12px] font-medium text-[var(--text-primary)]">
                    {t.languageLabel}
                  </span>
                  <div className="flex items-center border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 rounded-[5px]">
                    <button
                      type="button"
                      onClick={() => setLanguage("zh")}
                      className={`px-3.5 py-1 text-[11px] font-semibold rounded-[4px] cursor-pointer ${
                        language === "zh"
                          ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      简体中文
                    </button>
                    <button
                      type="button"
                      onClick={() => setLanguage("en")}
                      className={`px-3.5 py-1 text-[11px] font-semibold rounded-[4px] cursor-pointer ${
                        language === "en"
                          ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      English
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4">
                  <span className="text-[12px] font-medium text-[var(--text-primary)]">
                    {t.themeLabel}
                  </span>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: "dark" as ThemeMode, label: t.themeDark, icon: <Moon className="h-3.5 w-3.5" /> },
                        { id: "light" as ThemeMode, label: t.themeLight, icon: <Sun className="h-3.5 w-3.5" /> },
                        { id: "system" as ThemeMode, label: t.themeSystem, icon: <Monitor className="h-3.5 w-3.5" /> },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setThemeMode(opt.id)}
                        className={`flex items-center justify-center gap-1.5 h-9 border rounded-[6px] text-[12px] font-semibold cursor-pointer transition-colors ${
                          themeMode === opt.id
                            ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-[12px] font-medium text-[var(--text-primary)]">
                      {t.layoutResetLabel}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {t.layoutResetDesc}
                    </span>
                    <span className="font-num text-[10px] text-[var(--text-secondary)] mt-1">
                      Watchlist {watchlistWidth}px · Ticket {orderTicketWidth}px · Bottom{" "}
                      {bottomPanelHeight}px · Margin {marginCardHeight}px
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      resetLayoutSizes();
                      pushToast("info", t.layoutResetDone);
                    }}
                    className="flex shrink-0 items-center gap-1.5 h-9 px-3.5 border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--color-gold)] hover:text-[var(--color-gold)] cursor-pointer rounded-[5px]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.resetLayoutBtn}</span>
                  </button>
                </div>
              </div>
            )}

            {activeTab === "storage" && (
              <div className="flex flex-col gap-4 max-w-[600px]">
                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      {t.sqlitePathLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadStorageInfo()}
                      className="flex items-center gap-1 px-2.5 py-1 text-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-xs cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t.refreshSnapshot}
                    </button>
                  </div>
                  <code className="block w-full break-all rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 font-num text-[11px] text-[var(--color-gold)] select-all">
                    {storageInfo?.dbPath ?? "ibkr_desktop.sqlite3 (AppDataDir)"}
                  </code>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {t.sqliteWatchlistCount}
                    </div>
                    <div className="font-num text-[24px] font-bold text-[var(--text-primary)] mt-1">
                      {storageInfo?.watchlistCount ?? watchlist.length}
                    </div>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {t.sqliteSettingsCount}
                    </div>
                    <div className="font-num text-[24px] font-bold text-[var(--color-gold)] mt-1">
                      {storageInfo?.settingsCount ?? "—"}
                    </div>
                  </div>
                </div>

                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed rounded-[6px] border border-[var(--border-hairline)]/70 bg-[var(--bg-canvas)]/60 p-3.5 m-0">
                  {t.sqliteNote}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5">
          <div className="flex items-center gap-2.5">
            {status.connected && (
              <button
                type="button"
                disabled={connecting}
                onClick={() => void disconnectBroker()}
                className="flex items-center gap-1.5 h-9 px-3.5 border border-[var(--color-down)]/40 bg-[var(--color-down-soft)] text-[12px] font-semibold text-[var(--color-down)] hover:brightness-110 cursor-pointer rounded-[6px]"
              >
                <Unplug className="h-3.5 w-3.5" />
                <span>{t.disconnectBtn}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void windowControls.close()}
              className="h-9 px-3.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t.closeWindow}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void commitPreferences(true)}
              className="h-9 px-4 border border-[var(--border-strong)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[12px] font-semibold text-[var(--text-primary)] cursor-pointer rounded-[6px]"
            >
              {t.savePreferencesBtn}
            </button>
            <button
              type="submit"
              disabled={connecting || saving}
              className="h-9 px-5 bg-[var(--color-gold)] hover:brightness-110 text-[var(--color-gold-ink)] text-[12px] font-bold cursor-pointer disabled:opacity-50 rounded-[6px]"
            >
              {connecting ? t.connecting : t.saveAndConnect}
            </button>
          </div>
        </div>
      </form>

      <ToastStack />
    </div>
  );
};

interface SettingSwitchRowProps {
  label: string;
  checked: boolean;
  onToggle: () => void;
}

const SettingSwitchRow: React.FC<SettingSwitchRowProps> = ({ label, checked, onToggle }) => (
  <div className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
    <span className="text-[12px] text-[var(--text-primary)]">{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
        checked ? "bg-[var(--color-gold)]" : "bg-[var(--border-strong)]"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--bg-canvas)] transition-transform ${
          checked ? "translate-x-4.5" : "translate-x-1"
        }`}
      />
    </button>
  </div>
);
