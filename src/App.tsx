import React, { useEffect, useState } from "react";
import { Lock, ShieldAlert, Unlock } from "lucide-react";
import { BottomPanel } from "./components/BottomPanel";
import { ChartPanel } from "./components/ChartPanel";
import { MacroTickerBar } from "./components/MacroTickerBar";
import { OptionsChainWindow } from "./components/OptionsChainWindow";
import { OrderTicket } from "./components/OrderTicket";
import { ResizeHandle } from "./components/ResizeHandle";
import { SettingsWindow } from "./components/SettingsWindow";
import { ToastStack } from "./components/ToastStack";
import { TopBar } from "./components/TopBar";
import { Watchlist } from "./components/Watchlist";
import { getDict } from "./lib/i18n";
import { getWindowLaunchParams, windowControls } from "./lib/tauri";
import { useTradingStore } from "./store/useTradingStore";

const MainTerminalWindow: React.FC = () => {
  const bootstrap = useTradingStore((s) => s.bootstrap);
  const status = useTradingStore((s) => s.status);
  const account = useTradingStore((s) => s.account);
  const language = useTradingStore((s) => s.language);
  const readOnlyMode = useTradingStore((s) => s.readOnlyMode);
  const watchlistCollapsed = useTradingStore((s) => s.watchlistCollapsed);
  const showMacroBar = useTradingStore((s) => s.showMacroBar);
  const setWatchlistWidth = useTradingStore((s) => s.setWatchlistWidth);
  const setOrderTicketWidth = useTradingStore((s) => s.setOrderTicketWidth);
  const setBottomPanelHeight = useTradingStore((s) => s.setBottomPanelHeight);
  const persistPreferences = useTradingStore((s) => s.persistPreferences);
  const toggleReadOnlyMode = useTradingStore((s) => s.toggleReadOnlyMode);

  const t = getDict(language);

  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let active = true;

    bootstrap().then((fn) => {
      if (active) {
        cleanup = fn;
      } else {
        fn();
      }
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [bootstrap]);

  // Track Tauri window maximized state to switch seamlessly between rounded-12px and flush corners
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;

    const syncMax = async () => {
      const maxed = await windowControls.isMaximized();
      if (active) setIsMaximized(maxed);
    };

    void syncMax();
    windowControls
      .onResized(() => {
        void syncMax();
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Global keyboard shortcuts: Cmd/Ctrl + B Watchlist; Cmd/Ctrl + O Options Window; Cmd/Ctrl + , Settings Window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "b") {
        e.preventDefault();
        useTradingStore.getState().toggleWatchlistCollapsed();
      } else if (key === "o") {
        e.preventDefault();
        void useTradingStore.getState().openOptionsWindow();
      } else if (key === ",") {
        e.preventDefault();
        void useTradingStore.getState().openSettingsWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      className={`flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-strong)]/80 ${
        isMaximized
          ? "rounded-none"
          : "rounded-[12px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
      }`}
    >
      {/* Generously Spaced 56px Frameless Custom Titlebar */}
      <TopBar />

      {/* High-Visibility LIVE Real-Money Warning Banner */}
      {status.connected && account.isLive && (
        <div
          role="status"
          className="flex h-8 shrink-0 items-center justify-between gap-3 border-b border-[var(--color-down)]/50 bg-[var(--color-down)]/15 px-4 text-[11px] text-[var(--color-down)]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--color-down)] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--color-down)]" />
            </span>
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span className="font-bold whitespace-nowrap">
              {t.liveBannerWarning} · {account.accountId}
            </span>
            <span className="hidden md:inline text-[var(--color-down)]/85 truncate">
              — {t.liveBannerSub}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void toggleReadOnlyMode()}
            className={`flex h-6 items-center gap-1 px-2.5 rounded-[4px] border text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
              readOnlyMode
                ? "border-[var(--color-gold)] bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                : "border-[var(--color-down)]/60 bg-[var(--bg-panel)]/80 text-[var(--color-down)] hover:bg-[var(--color-down)] hover:text-white"
            }`}
          >
            {readOnlyMode ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
            <span>{readOnlyMode ? t.readOnlyUnlockBtn : t.readOnlyLockBtn}</span>
          </button>
        </div>
      )}

      {/* Compact Read-Only Protection Banner */}
      {readOnlyMode && (
        <div
          role="status"
          className="flex h-7 shrink-0 items-center justify-between gap-3 border-b border-[var(--color-gold)]/45 bg-[var(--color-gold-soft)] px-4 text-[11px] text-[var(--color-gold)]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span className="font-semibold truncate">{t.readOnlyBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => void toggleReadOnlyMode()}
            className="flex h-5.5 items-center gap-1 px-2.5 rounded-[4px] border border-[var(--color-gold)]/60 bg-[var(--bg-panel)]/90 text-[11px] font-semibold text-[var(--color-gold)] hover:bg-[var(--color-gold)] hover:text-[var(--color-gold-ink)] cursor-pointer shrink-0 transition-colors"
          >
            <Unlock className="h-3 w-3" />
            <span>{t.readOnlyUnlockBtn}</span>
          </button>
        </div>
      )}

      {/* Version B Main Cockpit with Draggable Width & Height Splitters */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          <main className="flex flex-1 min-h-0 overflow-hidden">
            <Watchlist />
            {!watchlistCollapsed && (
              <ResizeHandle
                orientation="vertical"
                onDragDelta={(delta) =>
                  setWatchlistWidth(useTradingStore.getState().watchlistWidth + delta)
                }
                onDragEnd={() => persistPreferences()}
                onDoubleClick={() => {
                  setWatchlistWidth(252);
                  persistPreferences();
                }}
              />
            )}
            <ChartPanel />
          </main>

          <ResizeHandle
            orientation="horizontal"
            onDragDelta={(delta) =>
              setBottomPanelHeight(useTradingStore.getState().bottomPanelHeight - delta)
            }
            onDragEnd={() => persistPreferences()}
            onDoubleClick={() => {
              setBottomPanelHeight(236);
              persistPreferences();
            }}
          />

          <BottomPanel />
        </div>

        <ResizeHandle
          orientation="vertical"
          onDragDelta={(delta) =>
            setOrderTicketWidth(useTradingStore.getState().orderTicketWidth - delta)
          }
          onDragEnd={() => persistPreferences()}
          onDoubleClick={() => {
            setOrderTicketWidth(324);
            persistPreferences();
          }}
        />

        <OrderTicket />
      </div>

      {/* Bottom Live Scrolling SPX / SPY / QQQ / VIX Macro Ticker Footer */}
      {showMacroBar && <MacroTickerBar />}

      <ToastStack />
    </div>
  );
};

export const App: React.FC = () => {
  const { kind, symbol } = getWindowLaunchParams();

  if (kind === "settings") {
    return <SettingsWindow />;
  }
  if (kind === "options") {
    return <OptionsChainWindow initialSymbol={symbol} />;
  }
  return <MainTerminalWindow />;
};

export default App;
