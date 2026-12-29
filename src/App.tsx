import React, { useEffect } from "react";
import { BottomPanel } from "./components/BottomPanel";
import { ChartPanel } from "./components/ChartPanel";
import { ConnectionModal } from "./components/ConnectionModal";
import { MacroTickerBar } from "./components/MacroTickerBar";
import { OrderTicket } from "./components/OrderTicket";
import { ToastStack } from "./components/ToastStack";
import { TopBar } from "./components/TopBar";
import { Watchlist } from "./components/Watchlist";
import { useTradingStore } from "./store/useTradingStore";

export const App: React.FC = () => {
  const bootstrap = useTradingStore((s) => s.bootstrap);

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

  // Global keyboard shortcuts: Cmd/Ctrl + B toggles Watchlist; Cmd/Ctrl + O toggles Options Chain
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "b") {
        e.preventDefault();
        useTradingStore.getState().toggleWatchlistCollapsed();
      } else if (key === "o") {
        e.preventDefault();
        const cur = useTradingStore.getState().centerView;
        useTradingStore.getState().setCenterView(cur === "chart" ? "options" : "chart");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-hairline)]">
      {/* Frameless Custom Titlebar (macOS traffic lights / Win-Linux right controls) */}
      <TopBar />

      {/* Version B Main Cockpit: Left+Center stack beside Full-Height Right Order & Margin Rail */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          <main className="flex flex-1 min-h-0 overflow-hidden">
            <Watchlist />
            <ChartPanel />
          </main>
          <BottomPanel />
        </div>

        <OrderTicket />
      </div>

      {/* Bottom 28px Live Scrolling SPX / SPY / QQQ / VIX Macro Ticker Footer */}
      <MacroTickerBar />

      <ConnectionModal />
      <ToastStack />
    </div>
  );
};

export default App;
