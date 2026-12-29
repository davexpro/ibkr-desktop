import React, { useState } from "react";
import { ArrowUpRight, RefreshCw, Trash2, XCircle } from "lucide-react";
import {
  formatClock,
  formatPrice,
  formatQty,
  formatSignedCurrency,
  formatSignedPct,
} from "../lib/format";
import { getDict } from "../lib/i18n";
import { useTradingStore } from "../store/useTradingStore";
import { OptionsChainPanel } from "./OptionsChainPanel";

type BottomTab = "positions" | "orders" | "options" | "history" | "logs";

export const BottomPanel: React.FC = () => {
  const [tab, setTab] = useState<BottomTab>("positions");

  const positions = useTradingStore((s) => s.positions);
  const orders = useTradingStore((s) => s.orders);
  const logs = useTradingStore((s) => s.logs);
  const account = useTradingStore((s) => s.account);
  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const bottomPanelHeight = useTradingStore((s) => s.bottomPanelHeight);
  const language = useTradingStore((s) => s.language);

  const setActiveSymbol = useTradingStore((s) => s.setActiveSymbol);
  const openOptionsWindow = useTradingStore((s) => s.openOptionsWindow);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const cancelOrder = useTradingStore((s) => s.cancelOrder);
  const refreshSnapshot = useTradingStore((s) => s.refreshSnapshot);
  const clearLogs = useTradingStore((s) => s.clearLogs);

  const t = getDict(language);

  const workingOrders = orders.filter(
    (o) => o.status === "Submitted" || o.status === "PreSubmitted" || o.status === "PendingCancel"
  );
  const filledHistory = orders.filter((o) => o.status === "Filled" || o.status === "Cancelled");

  const handleClosePosition = async (symbol: string, qty: number) => {
    if (Math.abs(qty) <= 0) return;
    await placeOrder({
      symbol,
      side: qty > 0 ? "SELL" : "BUY",
      orderType: "MKT",
      quantity: Math.abs(qty),
      limitPrice: null,
      stopPrice: null,
      tif: "DAY",
      outsideRth: false,
      optionContract: null,
    });
  };

  return (
    <section
      style={{ height: `${bottomPanelHeight}px` }}
      className="flex shrink-0 flex-col bg-[var(--bg-panel)] overflow-hidden"
    >
      {/* Generously Spaced 48px Tab Header Bar */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4">
        <div className="flex items-center gap-6" role="tablist">
          <TabLink
            active={tab === "positions"}
            onClick={() => setTab("positions")}
            label={`${t.tabPositions} (${positions.length})`}
          />
          <TabLink
            active={tab === "orders"}
            onClick={() => setTab("orders")}
            label={`${t.tabOrders} (${workingOrders.length})`}
          />
          <TabLink
            active={tab === "options"}
            onClick={() => setTab("options")}
            label={t.tabOptionsQuick}
          />
          <TabLink
            active={tab === "history"}
            onClick={() => setTab("history")}
            label={t.tabHistory}
          />
          <TabLink
            active={tab === "logs"}
            onClick={() => setTab("logs")}
            label={t.tabLogs}
          />
        </div>

        <div className="flex items-center gap-3">
          {tab === "options" && (
            <button
              type="button"
              onClick={() => void openOptionsWindow(activeSymbol)}
              className="flex h-8 items-center gap-1.5 px-3 text-[12px] font-semibold text-[var(--color-gold)] border border-[var(--color-gold)]/40 bg-[var(--color-gold-soft)] hover:brightness-110 cursor-pointer rounded-[5px]"
            >
              <span>{t.optionsModalPopout}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="hidden md:inline font-num text-[12px] text-[var(--text-muted)]">
            {t.accountLabel}：{account.accountId}
          </span>
          {tab === "logs" ? (
            <button
              type="button"
              onClick={clearLogs}
              className="flex h-8 items-center gap-1.5 px-3 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] cursor-pointer rounded-[5px]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t.clearLogs}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => refreshSnapshot()}
              className="flex h-8 items-center gap-1.5 px-3 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] cursor-pointer rounded-[5px]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t.refreshSnapshot}
            </button>
          )}
        </div>
      </div>

      {/* Tab Body */}
      {tab === "options" ? (
        <OptionsChainPanel compact />
      ) : (
        <div className="flex-1 overflow-auto terminal-scroll">
          {tab === "positions" && (
            <table className="w-full border-collapse text-left text-[12px]">
              <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)]/95 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                <tr>
                  <th className="px-4 py-2.5 font-normal">{t.colSymbol}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colQty}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colAvgCost}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colLast}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colUnrealized}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colUnrealizedPct}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colAction}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]/50">
                {positions.map((pos) => {
                  const pnlColor =
                    pos.unrealizedPnl > 0
                      ? "text-[var(--color-up)]"
                      : pos.unrealizedPnl < 0
                        ? "text-[var(--color-down)]"
                        : "text-[var(--text-secondary)]";
                  const isSelected = !pos.isOption && pos.symbol === activeSymbol;

                  return (
                    <tr
                      key={pos.displaySymbol}
                      onClick={() => setActiveSymbol(pos.symbol)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <td className="px-4 py-2.5 font-num font-bold text-[var(--text-primary)]">
                        {pos.displaySymbol}
                        {pos.isOption && (
                          <span className="ml-2 px-1.5 py-0.5 text-[10px] bg-[var(--color-gold-soft)] text-[var(--color-gold)] rounded-xs">
                            {t.optionBadge}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-primary)]">
                        {formatQty(pos.quantity)}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-secondary)]">
                        ${formatPrice(pos.avgCost)}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right font-semibold text-[var(--text-primary)]">
                        ${formatPrice(pos.marketPrice)}
                      </td>
                      <td className={`px-4 py-2.5 font-num text-right font-semibold ${pnlColor}`}>
                        {formatSignedCurrency(pos.unrealizedPnl)}
                      </td>
                      <td className={`px-4 py-2.5 font-num text-right font-semibold ${pnlColor}`}>
                        {formatSignedPct(pos.unrealizedPnlPct)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleClosePosition(pos.symbol, pos.quantity);
                          }}
                          className="h-7 px-3 text-[11px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--color-down)] hover:text-[var(--color-down)] transition-colors cursor-pointer rounded-[4px]"
                        >
                          {t.closePosBtn}
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {positions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[12px] text-[var(--text-muted)]">
                      {t.noPositions}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {(tab === "orders" || tab === "history") && (
            <table className="w-full border-collapse text-left text-[12px]">
              <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)]/95 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                <tr>
                  <th className="px-4 py-2.5 font-normal">{t.colOrderId}</th>
                  <th className="px-4 py-2.5 font-normal">{t.colSymbol}</th>
                  <th className="px-4 py-2.5 font-normal">{t.colSide}</th>
                  <th className="px-4 py-2.5 font-normal">{t.colType}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colFilledTotal}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colOrderPrice}</th>
                  <th className="px-4 py-2.5 font-normal">{t.colStatus}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colTime}</th>
                  <th className="px-4 py-2.5 font-normal text-right">{t.colAction}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]/50">
                {(tab === "orders" ? workingOrders : filledHistory).map((ord) => {
                  const canCancel =
                    ord.status === "Submitted" || ord.status === "PreSubmitted";
                  const sideClass =
                    ord.side === "BUY" ? "text-[var(--color-up)]" : "text-[var(--color-down)]";
                  const statusBadge =
                    ord.status === "Filled"
                      ? "bg-[var(--color-up-soft)] text-[var(--color-up)]"
                      : ord.status === "Cancelled"
                        ? "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                        : "bg-[var(--color-gold-soft)] text-[var(--color-gold)]";

                  return (
                    <tr
                      key={ord.orderId}
                      onClick={() => setActiveSymbol(ord.symbol)}
                      className="hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5 font-num text-[var(--text-secondary)]">
                        #{ord.orderId}
                      </td>
                      <td className="px-4 py-2.5 font-num font-bold text-[var(--text-primary)]">
                        {ord.contractLabel}
                      </td>
                      <td className={`px-4 py-2.5 font-num font-bold ${sideClass}`}>
                        {ord.side === "BUY" ? t.buy : t.sell}
                      </td>
                      <td className="px-4 py-2.5 font-num text-[var(--text-secondary)]">
                        {ord.orderType}
                        <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-muted)] rounded-xs">
                          {ord.tif || "DAY"}
                        </span>
                        {ord.outsideRth && (
                          <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--color-gold)] rounded-xs">
                            EXT
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-primary)]">
                        {formatQty(ord.filled)} / {formatQty(ord.quantity)}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-primary)]">
                        {ord.avgFillPrice != null
                          ? `$${formatPrice(ord.avgFillPrice)}`
                          : ord.limitPrice != null
                            ? `$${formatPrice(ord.limitPrice)}`
                            : ord.stopPrice != null
                              ? `$${formatPrice(ord.stopPrice)}`
                              : "MKT"}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 font-num text-[11px] font-semibold rounded-[4px] ${statusBadge}`}
                        >
                          {ord.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-muted)]">
                        {formatClock(ord.timestamp)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {canCancel ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              cancelOrder(ord.orderId);
                            }}
                            className="inline-flex h-7 items-center gap-1 px-2.5 text-[11px] font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--color-down)] hover:text-[var(--color-down)] transition-colors cursor-pointer rounded-[4px]"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {t.cancelOrderBtn}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}

                {(tab === "orders" ? workingOrders : filledHistory).length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-[12px] text-[var(--text-muted)]">
                      {tab === "orders" ? t.noOrders : t.noHistory}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {tab === "logs" && (
            <div className="p-3.5 font-num text-[12px] space-y-2">
              {logs.map((log) => {
                const levelStyle =
                  log.level === "error"
                    ? "text-[var(--color-down)]"
                    : log.level === "warn"
                      ? "text-[var(--color-gold)]"
                      : log.level === "success"
                        ? "text-[var(--color-up)]"
                        : "text-[var(--color-accent)]";
                return (
                  <div
                    key={log.id}
                    className="flex items-start gap-3 leading-relaxed border-b border-[var(--border-hairline)]/40 pb-1.5"
                  >
                    <span className="text-[var(--text-muted)] shrink-0">
                      {formatClock(log.timestamp)}
                    </span>
                    <span className={`uppercase font-bold w-16 shrink-0 ${levelStyle}`}>
                      [{log.level}]
                    </span>
                    <span className="text-[var(--text-secondary)] shrink-0 w-28 truncate">
                      {log.source}
                    </span>
                    <span className="text-[var(--text-primary)] break-all">{log.message}</span>
                  </div>
                );
              })}
              {logs.length === 0 && (
                <div className="py-10 text-center font-sans text-[12px] text-[var(--text-muted)]">
                  {t.noLogs}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

interface TabLinkProps {
  active: boolean;
  onClick: () => void;
  label: string;
}

const TabLink: React.FC<TabLinkProps> = ({ active, onClick, label }) => (
  <button
    type="button"
    role="tab"
    aria-selected={active}
    onClick={onClick}
    className={`h-12 px-1 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
      active
        ? "border-[var(--color-gold)] text-[var(--color-gold)]"
        : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
    }`}
  >
    {label}
  </button>
);
