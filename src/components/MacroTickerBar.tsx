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

  const statusText = status.connected ? t.footerStableIbkr(status.port) : t.footerOffline;

  const clickableSymbols = new Set(["SPY", "QQQ", "DIA", "IWM", "AAPL", "TSLA", "NVDA", "SPX"]);
  const looped = macroTickers.length > 0 ? [...macroTickers, ...macroTickers] : [];

  return (
    <footer className="flex h-9 shrink-0 items-center border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] overflow-hidden">
      {/* Left Fixed Connection Health */}
      <div className="flex h-full shrink-0 items-center gap-2 border-r border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4">
        <span
          className={`h-2 w-2 rounded-full ${
            status.connected ? "bg-[var(--color-up)]" : "bg-[var(--color-down)]"
          }`}
        />
        <span
          className={`text-[11px] font-medium whitespace-nowrap ${
            status.connected ? "text-[var(--color-up)]" : "text-[var(--color-down)]"
          }`}
        >
          {statusText}
        </span>
      </div>

      {/* Live Real IBKR Macro Ticker Marquee (Zero Mock Fallback) */}
      <div className="macro-marquee-viewport relative flex-1 min-w-0 overflow-hidden h-full flex items-center">
        {looped.length > 0 ? (
          <div className="macro-marquee-track items-center gap-7 px-5">
            {looped.map((item, index) => {
              const isUp = item.changePct > 0;
              const isDown = item.changePct < 0;
              const deltaColor = isUp
                ? "text-[var(--color-up)]"
                : isDown
                  ? "text-[var(--color-down)]"
                  : "text-[var(--text-secondary)]";
              const isClickable = clickableSymbols.has(item.symbol);

              return (
                <button
                  key={`${item.symbol}-${index}`}
                  type="button"
                  disabled={!isClickable}
                  onClick={() => isClickable && setActiveSymbol(item.symbol)}
                  className={`flex items-center gap-2 whitespace-nowrap font-num text-[12px] bg-transparent border-0 p-0 ${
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
                    {item.symbol}
                  </span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {item.price >= 1000
                      ? item.price.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })
                      : formatPrice(item.price)}
                  </span>
                  <span className={`font-medium ${deltaColor}`}>
                    {formatSignedPct(item.changePct)}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="px-4 text-[11px] text-[var(--text-muted)]">
            {status.connected ? t.footerWaitingMacro : t.footerOffline}
          </div>
        )}
      </div>
    </footer>
  );
};
