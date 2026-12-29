import React, { useEffect, useState } from "react";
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
import { getWindowLaunchParams, windowControls } from "./lib/tauri";
import { useTradingStore } from "./store/useTradingStore";

const MainTerminalWindow: React.FC = () => {
  const bootstrap = useTradingStore((s) => s.bootstrap);
  const watchlistCollapsed = useTradingStore((s) => s.watchlistCollapsed);
  const showMacroBar = useTradingStore((s) => s.showMacroBar);
  const setWatchlistWidth = useTradingStore((s) => s.setWatchlistWidth);
  const setOrderTicketWidth = useTradingStore((s) => s.setOrderTicketWidth);
  const setBottomPanelHeight = useTradingStore((s) => s.setBottomPanelHeight);
  const persistPreferences = useTradingStore((s) => s.persistPreferences);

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
