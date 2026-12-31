import React, { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { formatPrice, formatVolume } from "../lib/format";
import { getDict } from "../lib/i18n";
import { useTradingStore } from "../store/useTradingStore";
import type { OptionLegQuote } from "../types/trading";

interface OptionsChainPanelProps {
  compact?: boolean;
  selectIntoMainTicket?: boolean;
}

export const OptionsChainPanel: React.FC<OptionsChainPanelProps> = ({
  compact = false,
  selectIntoMainTicket = true,
}) => {
  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const connected = useTradingStore((s) => s.status.connected);
  const connectionRevision = useTradingStore((s) => s.connectionRevision);
  const optionChain = useTradingStore((s) => s.optionChain);
  const loading = useTradingStore((s) => s.optionChainLoading);
  const selectedOption = useTradingStore((s) => s.selectedOption);
  const language = useTradingStore((s) => s.language);
  const loadOptionChain = useTradingStore((s) => s.loadOptionChain);
  const selectOptionContract = useTradingStore((s) => s.selectOptionContract);

  const [nearOnly, setNearOnly] = useState(false);
  const [liquidOnly, setLiquidOnly] = useState(false);
  const [showGreeks, setShowGreeks] = useState(!compact);
  const lastLoadedKeyRef = useRef<string>("");

  const t = getDict(language);

  // Auto-load real IBKR option chain whenever panel mounts, symbol changes, or connection resets
  useEffect(() => {
    if (!connected || !activeSymbol) return;
    const key = `${activeSymbol}:${connectionRevision}`;
    if (optionChain && optionChain.symbol === activeSymbol) {
      lastLoadedKeyRef.current = key;
      return;
    }
    if (loading || lastLoadedKeyRef.current === key) return;
    lastLoadedKeyRef.current = key;
    void loadOptionChain(activeSymbol, null);
  }, [connected, activeSymbol, connectionRevision, optionChain, loading, loadOptionChain]);

  const visibleRows = useMemo(() => {
    if (!optionChain) return [];
    let rows = optionChain.rows;
    if (liquidOnly) {
      rows = rows.filter((r) => r.call.volume >= 3000 || r.put.volume >= 3000);
    }
    if (nearOnly && rows.length > 9) {
      const spot = optionChain.underlyingPrice;
      const closestIdx = rows.reduce(
        (best, row, idx) =>
          Math.abs(row.strike - spot) < Math.abs(rows[best].strike - spot) ? idx : best,
        0
      );
      const start = Math.max(0, closestIdx - (compact ? 2 : 4));
      const end = Math.min(rows.length, closestIdx + (compact ? 3 : 5));
      rows = rows.slice(start, end);
    }
    return rows;
  }, [optionChain, nearOnly, liquidOnly, compact]);

  const spotIndex = useMemo(() => {
    if (!optionChain) return -1;
    const spot = optionChain.underlyingPrice;
    for (let i = 0; i < visibleRows.length; i++) {
      if (visibleRows[i].strike > spot) return i;
    }
    return visibleRows.length;
  }, [optionChain, visibleRows]);

  const handleSelectLeg = (leg: OptionLegQuote) => {
    selectOptionContract(leg, selectIntoMainTicket);
  };

  if (!optionChain) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2.5 bg-[var(--bg-canvas)] text-[var(--text-muted)] text-[12px]">
        <div className="flex items-center gap-2">
          {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--color-gold)]" />}
          <span>
            {!connected
              ? t.chartOfflineTitle
              : loading
                ? `${t.viewOptions} (${activeSymbol})...`
                : t.selectOptionHint}
          </span>
        </div>
        {connected && !loading && (
          <button
            type="button"
            onClick={() => {
              lastLoadedKeyRef.current = "";
              void loadOptionChain(activeSymbol, null);
            }}
            className="h-7 px-3 rounded-[5px] border border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] text-[11px] font-semibold text-[var(--color-gold)] cursor-pointer hover:brightness-110"
          >
            {t.refreshSnapshot} {activeSymbol}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-[var(--bg-canvas)] overflow-hidden">
      {/* Expiry Date Strip (independently scrollable so leftmost 0DTE pill never clips) + Filters */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-3.5 py-2">
        <div className="flex flex-1 min-w-0 items-center gap-1.5 overflow-x-auto terminal-scroll py-0.5 pr-1">
          {optionChain.expiries.map((exp) => {
            const active = exp.expiry === optionChain.selectedExpiry;
            const tooltip = [
              exp.expiry,
              t.daysLeft(exp.dte),
              exp.tradingClass || undefined,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <button
                key={exp.expiry}
                type="button"
                title={tooltip}
                onClick={() => loadOptionChain(activeSymbol, exp.expiry)}
                className={`h-7 px-2.5 font-num text-[11px] font-semibold transition-colors cursor-pointer rounded-[4px] whitespace-nowrap shrink-0 border ${
                  active
                    ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)] border-[var(--color-gold)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:text-[var(--text-primary)]"
                }`}
              >
                {language === "zh" ? exp.labelZh : exp.labelEn}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => setNearOnly((v) => !v)}
            className={`h-7 px-2.5 text-[11px] font-medium border rounded-[4px] cursor-pointer ${
              nearOnly
                ? "border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            }`}
          >
            {nearOnly ? t.filterStrikesNear : t.filterStrikesAll}
          </button>
          <button
            type="button"
            onClick={() => setLiquidOnly((v) => !v)}
            className={`h-7 px-2.5 text-[11px] font-medium border rounded-[4px] cursor-pointer ${
              liquidOnly
                ? "border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            }`}
          >
            {t.filterLiquid}
          </button>
          {!compact && (
            <button
              type="button"
              onClick={() => setShowGreeks((v) => !v)}
              className={`h-7 px-2.5 text-[11px] font-medium border rounded-[4px] cursor-pointer ${
                showGreeks
                  ? "border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              }`}
            >
              {t.filterGreeks}
            </button>
          )}
          <span
            className="hidden sm:inline-flex items-center gap-1.5 h-7 px-2 rounded-[4px] border border-[var(--color-up)]/35 bg-[var(--color-up-soft)] text-[10px] font-semibold text-[var(--color-up)] select-none"
            title={t.liveStreamTag}
          >
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--color-up)] opacity-70" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--color-up)]" />
            </span>
            <span>{t.liveStreamTag}</span>
          </span>
          <button
            type="button"
            onClick={() => loadOptionChain(activeSymbol, optionChain.selectedExpiry)}
            title={t.refreshSnapshot}
            className="flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-[4px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* T-Shaped Options Chain Table */}
      <div className="flex-1 overflow-auto terminal-scroll">
        <table className="w-full border-collapse text-right font-num text-[12px]">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-[var(--border-hairline)] text-[11px] font-semibold">
              <th
                colSpan={showGreeks ? 7 : 5}
                className="bg-[var(--color-up-soft)] text-[var(--color-up)] text-center py-2 border-r border-[var(--border-hairline)]"
              >
                {t.callsHeader}
              </th>
              <th className="bg-[var(--bg-elevated)] text-[var(--color-gold)] text-center py-2 px-3 border-r border-[var(--border-hairline)]">
                {t.strikeHeader}
              </th>
              <th
                colSpan={showGreeks ? 7 : 5}
                className="bg-[var(--color-down-soft)] text-[var(--color-down)] text-center py-2"
              >
                {t.putsHeader}
              </th>
            </tr>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[11px] text-[var(--text-muted)]">
              {showGreeks && <th className="px-2.5 py-2 font-normal">{t.optDelta}</th>}
              {showGreeks && <th className="px-2.5 py-2 font-normal">{t.optIv}</th>}
              <th className="px-2.5 py-2 font-normal">{t.optOi}</th>
              <th className="px-2.5 py-2 font-normal">{t.optVol}</th>
              <th className="px-2.5 py-2 font-normal">{t.optBid}</th>
              <th className="px-2.5 py-2 font-normal">{t.optAsk}</th>
              <th className="px-2.5 py-2 font-normal border-r border-[var(--border-hairline)]">
                {t.optLast}
              </th>
              <th className="px-2.5 py-2 font-normal text-center bg-[var(--bg-elevated)] border-r border-[var(--border-hairline)]">
                USD
              </th>
              <th className="px-2.5 py-2 font-normal">{t.optLast}</th>
              <th className="px-2.5 py-2 font-normal">{t.optBid}</th>
              <th className="px-2.5 py-2 font-normal">{t.optAsk}</th>
              <th className="px-2.5 py-2 font-normal">{t.optVol}</th>
              <th className="px-2.5 py-2 font-normal">{t.optOi}</th>
              {showGreeks && <th className="px-2.5 py-2 font-normal">{t.optIv}</th>}
              {showGreeks && <th className="px-2.5 py-2 font-normal">{t.optDelta}</th>}
            </tr>
          </thead>

          <tbody className="divide-y divide-[var(--border-hairline)]/50">
            {visibleRows.map((row, idx) => {
              const callSelected = selectedOption?.contractKey === row.call.contractKey;
              const putSelected = selectedOption?.contractKey === row.put.contractKey;
              const callBg = callSelected
                ? "bg-[var(--bg-active)]"
                : row.call.itm
                  ? "bg-[var(--itm-call-bg)]"
                  : "bg-transparent";
              const putBg = putSelected
                ? "bg-[var(--bg-active)]"
                : row.put.itm
                  ? "bg-[var(--itm-put-bg)]"
                  : "bg-transparent";

              return (
                <React.Fragment key={row.strike}>
                  {idx === spotIndex && (
                    <tr className="bg-[var(--color-gold-soft)] border-y border-[var(--color-gold)]/50">
                      <td
                        colSpan={showGreeks ? 15 : 11}
                        className="py-1.5 text-center text-[11px] font-semibold text-[var(--color-gold)]"
                      >
                        {t.spotDividerPrefix} {formatPrice(optionChain.underlyingPrice)} ·{" "}
                        <span className="text-[var(--text-secondary)] font-normal">
                          {t.spotDividerHint}
                        </span>
                      </td>
                    </tr>
                  )}
                  <tr className="transition-colors">
                    {/* CALL side cells */}
                    {showGreeks && (
                      <td
                        onClick={() => handleSelectLeg(row.call)}
                        className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${callBg} ${
                          callSelected ? "text-[var(--color-gold)] font-bold" : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {row.call.delta != null
                          ? row.call.delta >= 0
                            ? `+${row.call.delta.toFixed(2)}`
                            : row.call.delta.toFixed(2)
                          : "—"}
                      </td>
                    )}
                    {showGreeks && (
                      <td
                        onClick={() => handleSelectLeg(row.call)}
                        className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${callBg} ${
                          callSelected ? "text-[var(--color-gold)]" : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {row.call.iv != null ? `${row.call.iv.toFixed(1)}%` : "—"}
                      </td>
                    )}
                    <td
                      onClick={() => handleSelectLeg(row.call)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${callBg} text-[var(--text-secondary)]`}
                    >
                      {row.call.openInterest > 0 ? formatVolume(row.call.openInterest) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.call)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${callBg} text-[var(--text-primary)]`}
                    >
                      {row.call.volume > 0 ? formatVolume(row.call.volume) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.call)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${callBg} text-[var(--color-up)]`}
                    >
                      {row.call.bid > 0 ? formatPrice(row.call.bid) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.call)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${callBg} text-[var(--color-up)]`}
                    >
                      {row.call.ask > 0 ? formatPrice(row.call.ask) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.call)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] font-semibold border-r border-[var(--border-hairline)] ${callBg} text-[var(--text-primary)]`}
                    >
                      {row.call.last > 0 ? formatPrice(row.call.last) : "—"}
                    </td>

                    {/* Center Strike Spine */}
                    <td
                      className={`px-3 py-2 text-center font-bold border-r border-[var(--border-hairline)] ${
                        callSelected || putSelected
                          ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                          : "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      }`}
                    >
                      {row.strike.toFixed(1)}
                    </td>

                    {/* PUT side cells */}
                    <td
                      onClick={() => handleSelectLeg(row.put)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] font-semibold ${putBg} text-[var(--text-primary)]`}
                    >
                      {row.put.last > 0 ? formatPrice(row.put.last) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.put)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${putBg} text-[var(--color-down)]`}
                    >
                      {row.put.bid > 0 ? formatPrice(row.put.bid) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.put)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${putBg} text-[var(--color-down)]`}
                    >
                      {row.put.ask > 0 ? formatPrice(row.put.ask) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.put)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${putBg} text-[var(--text-primary)]`}
                    >
                      {row.put.volume > 0 ? formatVolume(row.put.volume) : "—"}
                    </td>
                    <td
                      onClick={() => handleSelectLeg(row.put)}
                      className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${putBg} text-[var(--text-secondary)]`}
                    >
                      {row.put.openInterest > 0 ? formatVolume(row.put.openInterest) : "—"}
                    </td>
                    {showGreeks && (
                      <td
                        onClick={() => handleSelectLeg(row.put)}
                        className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${putBg} ${
                          putSelected ? "text-[var(--color-gold)]" : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {row.put.iv != null ? `${row.put.iv.toFixed(1)}%` : "—"}
                      </td>
                    )}
                    {showGreeks && (
                      <td
                        onClick={() => handleSelectLeg(row.put)}
                        className={`px-2.5 py-2 cursor-pointer hover:bg-[var(--bg-hover)] ${putBg} ${
                          putSelected ? "text-[var(--color-gold)] font-bold" : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {row.put.delta != null ? row.put.delta.toFixed(2) : "—"}
                      </td>
                    )}
                  </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
