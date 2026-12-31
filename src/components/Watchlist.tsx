import React, { useEffect, useRef, useState } from "react";
import { ChevronsLeft, ChevronsRight, Loader2, Plus, Search, X } from "lucide-react";
import { formatPrice, formatSignedPct, formatTickPrice } from "../lib/format";
import { getCompanySubtitle, getDict, inferAssetSecType } from "../lib/i18n";
import { isMacOS } from "../lib/tauri";
import { useTradingStore } from "../store/useTradingStore";
import type { SymbolSearchItem } from "../types/trading";

export const Watchlist: React.FC = () => {
  const [input, setInput] = useState("");
  const [searchResults, setSearchResults] = useState<SymbolSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchWrapRef = useRef<HTMLFormElement | null>(null);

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
  const searchSymbols = useTradingStore((s) => s.searchSymbols);

  const t = getDict(language);
  const mac = isMacOS();
  const heldSet = new Set(positions.map((p) => p.symbol));

  // Debounced live US equity contract search (IBKR matching_symbols / Mock catalog)
  useEffect(() => {
    const q = input.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      setDropdownOpen(false);
      setHighlightIdx(0);
      return;
    }

    let cancelled = false;
    setSearching(true);
    setDropdownOpen(true);

    const timer = window.setTimeout(async () => {
      try {
        const items = await searchSymbols(q);
        if (!cancelled) {
          setSearchResults(items);
          setHighlightIdx(0);
        }
      } finally {
        if (!cancelled) {
          setSearching(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [input, searchSymbols]);

  // Close search dropdown when clicking outside
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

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

  const pickAndAddSymbol = async (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setDropdownOpen(false);
    setInput("");
    setSearchResults([]);
    await addSymbol(clean);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dropdownOpen && searchResults.length > 0 && highlightIdx < searchResults.length) {
      await pickAndAddSymbol(searchResults[highlightIdx].symbol);
      return;
    }
    await pickAndAddSymbol(input);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setDropdownOpen(false);
      return;
    }
    if (!dropdownOpen || searchResults.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((idx) => (idx + 1) % searchResults.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((idx) => (idx - 1 + searchResults.length) % searchResults.length);
    }
  };

  if (collapsed) {
    return (
      <aside className="flex w-[54px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] overflow-hidden">
        <div className="flex h-13 shrink-0 items-center justify-center border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={toggleCollapsed}
            title={`${t.expandWatchlist} (${mac ? "⌘B" : "Ctrl+B"})`}
            className="flex h-8 w-8 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--color-gold)] hover:border-[var(--color-gold)]/50 cursor-pointer rounded-[5px]"
          >
            <ChevronsRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto terminal-scroll py-2 flex flex-col items-center gap-1.5">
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
                className={`flex w-11 flex-col items-center py-2 border transition-colors cursor-pointer rounded-[5px] ${
                  isActive
                    ? "bg-[var(--bg-active)] border-[var(--color-gold)]/60 text-[var(--color-gold)]"
                    : "border-transparent hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                }`}
              >
                <span className="font-num text-[11px] font-bold leading-none">
                  {sym.slice(0, 4)}
                </span>
                <span className={`mt-1.5 h-1 w-3.5 rounded-full ${dotColor}`} />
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
      <div className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-3.5">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
            {t.watchlist}
          </span>
          <span className="font-num px-2 py-0.5 text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] rounded-[4px]">
            {watchlist.length}
          </span>
        </div>

        <button
          type="button"
          onClick={toggleCollapsed}
          title={`${t.collapseWatchlist} (${mac ? "⌘B" : "Ctrl+B"})`}
          className="flex items-center gap-1.5 px-2 h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--color-gold)] hover:border-[var(--color-gold)]/50 transition-colors cursor-pointer rounded-[5px]"
        >
          <span className="font-num text-[10px] text-[var(--text-muted)]">
            {mac ? "⌘B" : ""}
          </span>
          <ChevronsLeft className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Add Symbol Search + Real IBKR Matching Dropdown */}
      <form
        ref={searchWrapRef}
        onSubmit={handleSubmit}
        className="relative border-b border-[var(--border-hairline)] p-3"
      >
        <div className="relative flex items-center">
          {searching ? (
            <Loader2 className="pointer-events-none absolute left-2.5 h-4 w-4 animate-spin text-[var(--color-gold)]" />
          ) : (
            <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-[var(--text-muted)]" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={input}
            onFocus={() => input.trim() && setDropdownOpen(true)}
            onKeyDown={handleInputKeyDown}
            onChange={(e) => setInput(e.target.value.toUpperCase())}
            placeholder={t.searchPlaceholder}
            maxLength={12}
            className="w-full h-9 pl-8.5 pr-9 bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--color-gold)] focus:outline-none text-[12px] font-num uppercase text-[var(--text-primary)] placeholder:text-[var(--text-muted)] placeholder:normal-case placeholder:font-sans rounded-[6px]"
          />
          <span className="pointer-events-none absolute right-2.5 font-num text-[10px] text-[var(--text-muted)]">
            {mac ? "⌘K" : "⏎"}
          </span>
        </div>

        {dropdownOpen && input.trim().length > 0 && (
          <div className="absolute left-3 right-3 top-[calc(100%-6px)] z-30 max-h-64 overflow-y-auto terminal-scroll rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-xl">
            {searching && searchResults.length === 0 && (
              <div className="px-3 py-2.5 text-[12px] text-[var(--text-muted)]">
                {t.searchLoading}
              </div>
            )}

            {!searching && searchResults.length === 0 && (
              <div className="px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
                {t.searchNoResult}
              </div>
            )}

            {searchResults.map((item, idx) => (
              <button
                key={`${item.symbol}-${item.exchange}`}
                type="button"
                onMouseEnter={() => setHighlightIdx(idx)}
                onClick={() => void pickAndAddSymbol(item.symbol)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors cursor-pointer border-b border-[var(--border-hairline)]/40 last:border-b-0 ${
                  idx === highlightIdx
                    ? "bg-[var(--bg-active)] text-[var(--color-gold)]"
                    : "hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-num text-[12px] font-bold">{item.symbol}</span>
                    {item.hasOptions && (
                      <span className="px-1.5 py-0.25 text-[10px] font-semibold bg-[var(--color-gold-soft)] text-[var(--color-gold)] rounded-xs">
                        {t.optionBadge}
                      </span>
                    )}
                    <span className="font-num text-[10px] text-[var(--text-muted)]">
                      {item.exchange}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                    {item.name}
                  </div>
                </div>
                <Plus className="h-4 w-4 shrink-0 text-[var(--color-gold)]" />
              </button>
            ))}

            <button
              type="button"
              onClick={() => void pickAndAddSymbol(input)}
              className="flex w-full items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3 py-2 text-[11px] font-semibold text-[var(--color-gold)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <span className="font-num truncate">
                + {input.trim().toUpperCase()} · {t.searchAddDirect}
              </span>
              <span className="font-num text-[10px] opacity-75">⏎</span>
            </button>
          </div>
        )}
      </form>

      {/* Column Headers */}
      <div className="grid grid-cols-[1fr_auto_66px_16px] items-center gap-2 border-b border-[var(--border-hairline)] px-3.5 py-2 text-[11px] text-[var(--text-muted)] bg-[var(--bg-elevated)]/50">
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

          const rowSecType = inferAssetSecType(
            sym,
            q?.secType || positions.find((p) => !p.isOption && p.symbol === sym)?.secType
          );
          const assetPill =
            rowSecType === "IND"
              ? {
                  label: t.indexBadgeShort,
                  cls: "bg-sky-500/15 text-sky-400 border border-sky-500/35",
                }
              : rowSecType === "FUT"
                ? {
                    label: t.futureBadgeShort,
                    cls: "bg-[var(--color-up-soft)] text-[var(--color-up)] border border-[var(--color-up)]/35",
                  }
                : {
                    label: t.optionBadge,
                    cls: "bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/30",
                  };

          return (
            <div
              key={sym}
              onClick={() => setActiveSymbol(sym)}
              className={`group grid grid-cols-[1fr_auto_66px_16px] items-center gap-2 px-3.5 py-2.5 cursor-pointer transition-colors border-l-2 ${
                isActive
                  ? "bg-[var(--bg-active)] border-l-[var(--color-gold)]"
                  : "border-l-transparent hover:bg-[var(--bg-hover)]"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-num text-[13px] font-bold text-[var(--text-primary)] truncate">
                    {sym}
                  </span>
                  <span
                    className={`px-1 py-0.25 text-[10px] leading-tight font-semibold rounded-xs shrink-0 ${assetPill.cls}`}
                  >
                    {assetPill.label}
                  </span>
                  {isHeld && (
                    <span
                      title={t.heldPos}
                      className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--color-gold)] shrink-0"
                    />
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                  {getCompanySubtitle(sym, language, rowSecType)}
                </div>
              </div>

              <div className="font-num text-[13px] font-semibold text-right text-[var(--text-primary)]">
                {formatTickPrice(q?.last, q?.minTick)}
              </div>

              <div className="flex justify-end">
                <span
                  className={`font-num inline-flex min-w-[62px] justify-center px-1.5 py-1 text-[11px] font-semibold rounded-[4px] ${badgeClass}`}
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
                className="flex h-5 w-5 items-center justify-center text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--color-down)] transition-opacity cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}

        {watchlist.length === 0 && (
          <div className="p-6 text-center text-[12px] text-[var(--text-muted)]">
            {t.watchlistEmpty}
          </div>
        )}
      </div>

      {/* Footer Summary */}
      <div className="flex h-9 shrink-0 items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3.5 text-[11px]">
        <span className="text-[var(--text-muted)]">
          {t.watchlistSummary(watchlist.length, heldSet.size)}
        </span>
        <span className="font-medium text-[var(--color-up)]">
          {inferAssetSecType(activeSymbol, quotes[activeSymbol]?.secType) === "FUT"
            ? t.sessionGlobex
            : inferAssetSecType(activeSymbol, quotes[activeSymbol]?.secType) === "IND"
              ? t.sessionIndex
              : t.sessionRth}
        </span>
      </div>
    </aside>
  );
};
