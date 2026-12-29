import React from "react";
import { formatPrice, formatSignedPct } from "../lib/format";
import { getDict } from "../lib/i18n";
import { useTradingStore } from "../store/useTradingStore";

export const MacroTickerBar: React.FC = () => {
  const status = useTradingStore((s) => s.status);
  const macroTickers = useTradingStore((s) => s.macroTickers);
  const language = useTradingStore((s) => s.language);
  const setActiveSymbol = useTradingStore((s) => s.setActiveSymbol);
  const t = getDict(language);

  const statusText = !status.connected
    ? t.footerOffline
    : status.mode === "ibkr"
      ? t.footerStableIbkr(status.port)
      : t.footerStableMock;

  const clickableSymbols = new Set(["SPY", "QQQ", "DIA", "IWM", "AAPL", "TSLA", "NVDA"]);

  // Duplicate ticker list once to create seamless continuous horizontal scroll loop
  const looped = [...macroTickers, ...macroTickers];

  return (
    <footer className="flex h-7 shrink-0 items-center border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] overflow-hidden">
      {/* Left Fixed Connection Health */}
      <div className="flex h-full shrink-0 items-center gap-1.5 border-r border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3">
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            status.connected ? "bg-[var(--color-up)]" : "bg-[var(--color-down)]"
          }`}
        />
        <span
          className={`text-[10px] font-medium whitespace-nowrap ${
            status.connected ? "text-[var(--color-up)]" : "text-[var(--color-down)]"
          }`}
        >
          {statusText}
        </span>
      </div>

      {/* Live Scrolling Macro Ticker Marquee (SPX / SPY / QQQ / VIX / ...) */}
      <div className="macro-marquee-viewport relative flex-1 min-w-0 overflow-hidden h-full flex items-center">
        <div className="macro-marquee-track items-center gap-6 px-4">
          {looped.map((item, index) => {
            const isUp = item.changePct > 0;
            const isDown = item.changePct < 0;
            const deltaColor = isUp
              ? "text-[var(--color-up)]"
              : isDown
                ? "text-[var(--color-down)]"
                : "text-[var(--text-secondary)]";
            const label =
              item.symbol === "US10Y"
                ? language === "zh"
                  ? item.labelZh
                  : item.labelEn
                : item.symbol;
            const isClickable = clickableSymbols.has(item.symbol);

            return (
              <button
                key={`${item.symbol}-${index}`}
                type="button"
                disabled={!isClickable}
                onClick={() => isClickable && setActiveSymbol(item.symbol)}
                className={`flex items-center gap-1.5 whitespace-nowrap font-num text-[11px] bg-transparent border-0 p-0 ${
                  isClickable ? "cursor-pointer hover:opacity-85" : "cursor-default"
                }`}
              >
                <span
                  className={`font-semibold ${
                    item.isVolatility
                      ? "text-[var(--color-gold)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {item.isYield
                    ? `${item.price.toFixed(2)}%`
                    : item.price >= 1000
                      ? item.price.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })
                      : formatPrice(item.price)}
                </span>
                <span className={`font-medium ${deltaColor}`}>
                  {item.isYield
                    ? `${item.change >= 0 ? "+" : ""}${item.change.toFixed(2)}`
                    : formatSignedPct(item.changePct)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </footer>
  );
};
