import React from "react";
import {
  Minus,
  Monitor,
  Moon,
  Settings,
  Square,
  Sun,
  Unplug,
  X,
} from "lucide-react";
import { formatCurrency, formatSignedCurrency } from "../lib/format";
import { getDict } from "../lib/i18n";
import { isMacOS, windowControls } from "../lib/tauri";
import { useTradingStore } from "../store/useTradingStore";
import type { ThemeMode } from "../types/trading";

export const TopBar: React.FC = () => {
  const status = useTradingStore((s) => s.status);
  const ibkrConfig = useTradingStore((s) => s.ibkrConfig);
  const connecting = useTradingStore((s) => s.connecting);
  const account = useTradingStore((s) => s.account);
  const language = useTradingStore((s) => s.language);
  const themeMode = useTradingStore((s) => s.themeMode);
  const connectBroker = useTradingStore((s) => s.connectBroker);
  const disconnectBroker = useTradingStore((s) => s.disconnectBroker);
  const setSettingsOpen = useTradingStore((s) => s.setSettingsOpen);
  const setLanguage = useTradingStore((s) => s.setLanguage);
  const setThemeMode = useTradingStore((s) => s.setThemeMode);

  const t = getDict(language);
  const mac = isMacOS();
  const isMock = status.mode === "mock";

  const cycleTheme = () => {
    const order: ThemeMode[] = ["dark", "light", "system"];
    const next = order[(order.indexOf(themeMode) + 1) % order.length];
    setThemeMode(next);
  };

  const themeIcon =
    themeMode === "dark" ? (
      <Moon className="h-3.5 w-3.5" />
    ) : themeMode === "light" ? (
      <Sun className="h-3.5 w-3.5" />
    ) : (
      <Monitor className="h-3.5 w-3.5" />
    );

  const themeLabel =
    themeMode === "dark"
      ? t.themeDark
      : themeMode === "light"
        ? t.themeLight
        : t.themeSystem;

  const dailyColor =
    account.dailyPnl > 0
      ? "text-[var(--color-up)]"
      : account.dailyPnl < 0
        ? "text-[var(--color-down)]"
        : "text-[var(--text-primary)]";
  const unrealizedColor =
    account.unrealizedPnl > 0
      ? "text-[var(--color-up)]"
      : account.unrealizedPnl < 0
        ? "text-[var(--color-down)]"
        : "text-[var(--text-primary)]";

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={() => windowControls.toggleMaximize()}
      className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] py-2 select-none"
    >
      {/* Left Cluster: macOS Traffic Lights + Brand + Status + Mode + Gateway + i18n + Theme */}
      <div className="flex items-center gap-2.5 pl-3.5 min-w-0">
        {mac && (
          <div className="flex items-center gap-2 pr-3 border-r border-[var(--border-hairline)]">
            <button
              type="button"
              aria-label={t.closeWindow}
              title={t.closeWindow}
              onClick={() => windowControls.close()}
              className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#ff5f56] hover:brightness-110 cursor-pointer"
            >
              <X className="h-2 w-2 text-[#4d0000] opacity-0 group-hover:opacity-100" />
            </button>
            <button
              type="button"
              aria-label={t.minimize}
              title={t.minimize}
              onClick={() => windowControls.minimize()}
              className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#ffbd2e] hover:brightness-110 cursor-pointer"
            >
              <Minus className="h-2 w-2 text-[#6b4800] opacity-0 group-hover:opacity-100" />
            </button>
            <button
              type="button"
              aria-label={t.maximize}
              title={t.maximize}
              onClick={() => windowControls.toggleMaximize()}
              className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#27c93f] hover:brightness-110 cursor-pointer"
            >
              <Square className="h-1.5 w-1.5 text-[#004d0a] opacity-0 group-hover:opacity-100" />
            </button>
          </div>
        )}

        {/* Brand */}
        <div className="flex items-center gap-2 pr-1">
          <span className="flex h-6 w-6 items-center justify-center bg-[var(--color-gold)] text-[var(--color-gold-ink)] font-num text-[11px] font-extrabold rounded-[5px] shrink-0">
            IB
          </span>
          <span className="font-semibold tracking-tight text-[13px] text-[var(--text-primary)] whitespace-nowrap">
            {t.appName}
          </span>
        </div>

        {/* Live Status Pill */}
        <div
          className="flex items-center gap-1.5 px-2.5 h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[5px] shrink-0"
          title={status.message}
        >
          <span className="relative flex h-2 w-2">
            {status.connected && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--color-up)] opacity-60" />
            )}
            <span
              className={`relative inline-flex h-2 w-2 rounded-full ${
                connecting
                  ? "bg-[var(--color-gold)]"
                  : status.connected
                    ? "bg-[var(--color-up)]"
                    : "bg-[var(--color-down)]"
              }`}
            />
          </span>
          <span className="text-[11px] font-medium text-[var(--color-up)] whitespace-nowrap">
            {connecting ? t.connecting : status.connected ? t.connected : t.disconnected}
          </span>
        </div>

        {/* Mode Switcher (MOCK / IBKR 4004) */}
        <div className="flex items-center h-7 border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-[5px] p-0.5 shrink-0">
          <button
            type="button"
            disabled={connecting}
            onClick={() => connectBroker("mock")}
            className={`px-2.5 h-full text-[11px] font-semibold transition-colors cursor-pointer rounded-[4px] whitespace-nowrap ${
              isMock && status.connected
                ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.mockMode}
          </button>
          <button
            type="button"
            disabled={connecting}
            onClick={() => connectBroker("ibkr", ibkrConfig)}
            className={`px-2.5 h-full text-[11px] font-semibold font-num transition-colors cursor-pointer rounded-[4px] whitespace-nowrap ${
              !isMock && status.connected
                ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.ibkrMode} {ibkrConfig.port}
          </button>
        </div>

        {/* Gateway Config Trigger */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={t.gatewayTitle}
          className="hidden xl:flex items-center gap-1.5 px-2.5 h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer rounded-[5px] shrink-0"
        >
          <Settings className="h-3.5 w-3.5 text-[var(--color-gold)]" />
          <span className="font-num text-[11px] whitespace-nowrap">
            {ibkrConfig.host}:{ibkrConfig.port} · ID:{ibkrConfig.clientId}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={t.gatewayTitle}
          className="flex xl:hidden h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-[5px] shrink-0"
        >
          <Settings className="h-3.5 w-3.5 text-[var(--color-gold)]" />
        </button>

        {status.connected && (
          <button
            type="button"
            onClick={() => disconnectBroker()}
            title={t.disconnectTip}
            className="flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--color-down)] hover:border-[var(--color-down)]/50 transition-colors cursor-pointer rounded-[5px] shrink-0"
          >
            <Unplug className="h-3.5 w-3.5" />
          </button>
        )}

        {/* 中 / EN Language Switcher */}
        <div
          className="flex items-center h-7 border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-[5px] p-0.5 shrink-0"
          role="group"
          aria-label="Language"
        >
          <button
            type="button"
            onClick={() => setLanguage("zh")}
            className={`px-2 h-full text-[11px] font-bold transition-colors cursor-pointer rounded-[4px] ${
              language === "zh"
                ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            中
          </button>
          <button
            type="button"
            onClick={() => setLanguage("en")}
            className={`px-2 h-full font-num text-[10px] font-bold transition-colors cursor-pointer rounded-[4px] ${
              language === "en"
                ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            EN
          </button>
        </div>

        {/* Dark / Light / System Theme Switcher */}
        <button
          type="button"
          onClick={cycleTheme}
          title={`${t.themeDark} / ${t.themeLight} / ${t.themeSystem}`}
          className="flex items-center gap-1.5 px-2.5 h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer rounded-[5px] shrink-0"
        >
          {themeIcon}
          <span className="text-[11px] whitespace-nowrap">{themeLabel}</span>
        </button>
      </div>

      {/* Draggable Center Spacer */}
      <div data-tauri-drag-region className="flex-1 h-full min-w-3" />

      {/* Right Cluster: Account KPI Strip + Frameless Window Controls (Win/Linux top-right) */}
      <div className="flex items-center shrink-0">
        <div className="flex items-center gap-4 px-4">
          <MetricCell label={t.netLiq} value={formatCurrency(account.netLiq)} />
          <MetricCell label={t.buyingPower} value={formatCurrency(account.buyingPower)} />
          <MetricCell
            label={t.dailyPnl}
            value={formatSignedCurrency(account.dailyPnl)}
            valueClass={dailyColor}
          />
          <MetricCell
            label={t.unrealizedPnl}
            value={formatSignedCurrency(account.unrealizedPnl)}
            valueClass={unrealizedColor}
            className="hidden lg:flex"
          />
        </div>

        {!mac && (
          <div className="flex items-center h-12 border-l border-[var(--border-hairline)]">
            <button
              type="button"
              aria-label={t.minimize}
              title={t.minimize}
              onClick={() => windowControls.minimize()}
              className="flex h-12 w-11 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={t.maximize}
              title={t.maximize}
              onClick={() => windowControls.toggleMaximize()}
              className="flex h-12 w-11 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              type="button"
              aria-label={t.closeWindow}
              title={t.closeWindow}
              onClick={() => windowControls.close()}
              className="flex h-12 w-11 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--color-down)] hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

interface MetricCellProps {
  label: string;
  value: string;
  valueClass?: string;
  className?: string;
}

const MetricCell: React.FC<MetricCellProps> = ({
  label,
  value,
  valueClass = "text-[var(--text-primary)]",
  className = "flex",
}) => (
  <div className={`${className} items-baseline gap-1.5 whitespace-nowrap`}>
    <span className="text-[11px] text-[var(--text-muted)]">{label}</span>
    <span className={`font-num text-[12px] font-semibold ${valueClass}`}>{value}</span>
  </div>
);
