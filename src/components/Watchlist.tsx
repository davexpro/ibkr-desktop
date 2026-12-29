import React, { useEffect, useRef, useState } from "react";
import { ChevronsLeft, ChevronsRight, Search, X } from "lucide-react";
import { formatPrice, formatSignedPct } from "../lib/format";
import { getCompanySubtitle, getDict } from "../lib/i18n";
import { isMacOS } from "../lib/tauri";
import { useTradingStore } from "../store/useTradingStore";

export const Watchlist: React.FC = () => {
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const watchlist = useTradingStore((s) => s.watchlist);
  const collapsed = useTradingStore((s) => s.watchlistCollapsed);
  const watchlistWidth = useTradingStore((s) => s.watchlistWidth);
  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const quotes = useTradingStore((s) => s.quotes);
  const positions = useTradingStore((s) => s.positions);
  const language = useTradingStore((s) => s.language);

  const setActiveSymbol = useTradingStore((s) => s.setActiveSymbol);
  const addSymbol = useTradingStore((s) => s.addSymbol);
  const removeSymbol = useTradingStore((s) => s.removeSymbol);
  const toggleCollapsed = useTradingStore((s) => s.toggleWatchlistCollapsed);

  const t = getDict(language);
  const mac = isMacOS();
  const heldSet = new Set(positions.map((p) => p.symbol));

  // Global Cmd/Ctrl + K focuses watchlist symbol search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (useTradingStore.getState().watchlistCollapsed) {
          useTradingStore.getState().toggleWatchlistCollapsed();
        }
        window.setTimeout(() => inputRef.current?.focus(), 20);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = input.trim().toUpperCase();
    if (!sym) return;
    await addSymbol(sym);
    setInput("");
  };

  if (collapsed) {
    return (
      <aside className="flex w-[44px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] overflow-hidden">
        <div className="flex h-10 shrink-0 items-center justify-center border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={toggleCollapsed}
            title={`${t.expandWatchlist} (${mac ? "⌘B" : "Ctrl+B"})`}
            className="flex h-6 w-6 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--color-gold)] hover:border-[var(--color-gold)]/50 cursor-pointer rounded-xs"
          >
            <ChevronsRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto terminal-scroll py-1 flex flex-col items-center gap-1">
          {watchlist.map((sym) => {
            const q = quotes[sym];
            const isActive = sym === activeSymbol;
            const pct = q?.changePct ?? 0;
            const dotColor =
              pct > 0
                ? "bg-[var(--color-up)]"
                : pct < 0
                  ? "bg-[var(--color-down)]"
                  : "bg-[var(--text-muted)]";

            return (
              <button
                key={sym}
                type="button"
                onClick={() => setActiveSymbol(sym)}
                title={`${sym} ${formatPrice(q?.last)} (${formatSignedPct(pct)})`}
                className={`flex w-9 flex-col items-center py-1.5 border transition-colors cursor-pointer rounded-xs ${
                  isActive
                    ? "bg-[var(--bg-active)] border-[var(--color-gold)]/60 text-[var(--color-gold)]"
                    : "border-transparent hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                }`}
              >
                <span className="font-num text-[10px] font-bold leading-none">
                  {sym.slice(0, 4)}
                </span>
                <span className={`mt-1 h-1 w-3 rounded-full ${dotColor}`} />
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  return (
    <aside
      style={{ width: `${watchlistWidth}px` }}
      className="flex shrink-0 flex-col bg-[var(--bg-panel)] overflow-hidden"
    >
      {/* Header + Collapse Button */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-2.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-semibold text-[var(--text-primary)]">
            {t.watchlist}
          </span>
          <span className="font-num px-1.5 py-0.25 text-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] rounded-xs">
            {watchlist.length}
          </span>
        </div>

        <button
          type="button"
          onClick={toggleCollapsed}
          title={`${t.collapseWatchlist} (${mac ? "⌘B" : "Ctrl+B"})`}
          className="flex items-center gap-1 px-1.5 h-6 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--color-gold)] hover:border-[var(--color-gold)]/50 transition-colors cursor-pointer rounded-xs"
        >
          <span className="font-num text-[9px] text-[var(--text-muted)]">
            {mac ? "⌘B" : ""}
          </span>
          <ChevronsLeft className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Add Symbol Search */}
      <form
        onSubmit={handleSubmit}
        className="border-b border-[var(--border-hairline)] p-2"
      >
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value.toUpperCase())}
            placeholder={t.searchPlaceholder}
            maxLength={12}
            className="w-full h-7 pl-7 pr-8 bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--color-gold)] focus:outline-none text-[11px] font-num uppercase text-[var(--text-primary)] placeholder:text-[var(--text-muted)] placeholder:normal-case placeholder:font-sans rounded-xs"
          />
          <span className="pointer-events-none absolute right-2 font-num text-[9px] text-[var(--text-muted)]">
            {mac ? "⌘K" : "⏎"}
          </span>
        </div>
      </form>

      {/* Column Headers */}
      <div className="grid grid-cols-[1fr_auto_58px_14px] items-center gap-1 border-b border-[var(--border-hairline)] px-2.5 py-1 text-[10px] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
        <span>{t.colCode}</span>
        <span className="text-right">{t.colLast}</span>
        <span className="text-right">{t.colChgPct}</span>
        <span />
      </div>

      {/* Scrollable Ticker List */}
      <div className="flex-1 overflow-y-auto terminal-scroll divide-y divide-[var(--border-hairline)]/50">
        {watchlist.map((sym) => {
          const q = quotes[sym];
          const isActive = sym === activeSymbol;
          const isHeld = heldSet.has(sym);
          const changePct = q?.changePct ?? 0;
          const isUp = changePct > 0;
          const isDown = changePct < 0;

          const badgeClass = isUp
            ? "bg-[var(--color-up-soft)] text-[var(--color-up)]"
            : isDown
              ? "bg-[var(--color-down-soft)] text-[var(--color-down)]"
              : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]";

          return (
            <div
              key={sym}
              onClick={() => setActiveSymbol(sym)}
              className={`group grid grid-cols-[1fr_auto_58px_14px] items-center gap-1 px-2.5 py-2 cursor-pointer transition-colors border-l-2 ${
                isActive
                  ? "bg-[var(--bg-active)] border-l-[var(--color-gold)]"
                  : "border-l-transparent hover:bg-[var(--bg-hover)]"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="font-num text-[12px] font-bold text-[var(--text-primary)] truncate">
                    {sym}
                  </span>
                  <span className="px-1 py-0 text-[9px] leading-tight font-semibold bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/30 rounded-xs shrink-0">
                    {t.optionBadge}
                  </span>
                  {isHeld && (
                    <span
                      title={t.heldPos}
                      className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--color-gold)] shrink-0"
                    />
                  )}
                </div>
                <div className="text-[10px] text-[var(--text-muted)] truncate">
                  {getCompanySubtitle(sym, language)}
                </div>
              </div>

              <div className="font-num text-[12px] font-semibold text-right text-[var(--text-primary)]">
                {formatPrice(q?.last)}
              </div>

              <div className="flex justify-end">
                <span
                  className={`font-num inline-flex min-w-[54px] justify-center px-1 py-0.5 text-[11px] font-semibold rounded-xs ${badgeClass}`}
                >
                  {q ? formatSignedPct(changePct) : "—"}
                </span>
              </div>

              <button
                type="button"
                title={`移除 ${sym}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeSymbol(sym);
                }}
                className="flex h-4 w-4 items-center justify-center text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--color-down)] transition-opacity cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        {watchlist.length === 0 && (
          <div className="p-4 text-center text-[11px] text-[var(--text-muted)]">
            {t.watchlistEmpty}
          </div>
        )}
      </div>

      {/* Footer Summary */}
      <div className="flex h-7 shrink-0 items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 text-[10px]">
        <span className="text-[var(--text-muted)]">
          {t.watchlistSummary(watchlist.length, heldSet.size)}
        </span>
        <span className="font-medium text-[var(--color-up)]">{t.sessionRth}</span>
      </div>
    </aside>
  );
};
