import React, { useState } from "react";
import { ArrowUpRight, Check, Minus, Pencil, Plus, RefreshCw, Trash2, X, XCircle } from "lucide-react";
import {
  formatClock,
  formatQty,
  formatSignedCurrency,
  formatSignedPct,
  formatTickPrice,
  getTickDecimals,
  snapToTick,
} from "../lib/format";
import { getDict } from "../lib/i18n";
import { useTradingStore } from "../store/useTradingStore";
import type { OpenOrder, Position, TimeInForceKind } from "../types/trading";
import { OptionsChainPanel } from "./OptionsChainPanel";

type BottomTab = "positions" | "orders" | "options" | "history" | "logs";

export const BottomPanel: React.FC = () => {
  const [tab, setTab] = useState<BottomTab>("positions");
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [editQty, setEditQty] = useState<string>("");
  const [editLimit, setEditLimit] = useState<string>("");
  const [editStop, setEditStop] = useState<string>("");
  const [editTif, setEditTif] = useState<TimeInForceKind>("DAY");
  const [editOutsideRth, setEditOutsideRth] = useState<boolean>(false);
  const [savingEdit, setSavingEdit] = useState<boolean>(false);

  const positions = useTradingStore((s) => s.positions);
  const orders = useTradingStore((s) => s.orders);
  const logs = useTradingStore((s) => s.logs);
  const account = useTradingStore((s) => s.account);
  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const bottomPanelHeight = useTradingStore((s) => s.bottomPanelHeight);
  const language = useTradingStore((s) => s.language);
  const readOnlyMode = useTradingStore((s) => s.readOnlyMode);

  const setActiveSymbol = useTradingStore((s) => s.setActiveSymbol);
  const openOptionsWindow = useTradingStore((s) => s.openOptionsWindow);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const modifyOrder = useTradingStore((s) => s.modifyOrder);
  const cancelOrder = useTradingStore((s) => s.cancelOrder);
  const refreshSnapshot = useTradingStore((s) => s.refreshSnapshot);
  const clearLogs = useTradingStore((s) => s.clearLogs);

  const t = getDict(language);

  const workingOrders = orders.filter(
    (o) => o.status === "Submitted" || o.status === "PreSubmitted" || o.status === "PendingCancel"
  );
  const filledHistory = orders.filter((o) => o.status === "Filled" || o.status === "Cancelled");

  const handleClosePosition = async (pos: Position) => {
    if (readOnlyMode || Math.abs(pos.quantity) <= 0) return;
    await placeOrder({
      symbol: pos.symbol,
      side: pos.quantity > 0 ? "SELL" : "BUY",
      orderType: "MKT",
      quantity: Math.abs(pos.quantity),
      limitPrice: null,
      stopPrice: null,
      tif: "DAY",
      outsideRth: false,
      optionContract: null,
      contractId: pos.contractId && pos.contractId > 0 ? pos.contractId : null,
      estimatedPrice: pos.marketPrice > 0 ? pos.marketPrice : pos.avgCost,
    });
  };

  const beginEditOrder = (ord: OpenOrder) => {
    if (readOnlyMode) return;
    const tick = ord.minTick && ord.minTick > 0 ? ord.minTick : 0.01;
    const dec = Math.max(2, getTickDecimals(tick));
    setEditingOrderId(ord.orderId);
    setEditQty(String(ord.quantity));
    setEditLimit(ord.limitPrice != null ? ord.limitPrice.toFixed(dec) : "");
    setEditStop(ord.stopPrice != null ? ord.stopPrice.toFixed(dec) : "");
    setEditTif(ord.tif || "DAY");
    setEditOutsideRth(ord.outsideRth);
  };

  const cancelEditOrder = () => {
    setEditingOrderId(null);
    setSavingEdit(false);
  };

  const stepEditPrice = (ord: OpenOrder, deltaSteps: number) => {
    const tick = ord.minTick && ord.minTick > 0 ? ord.minTick : 0.01;
    const dec = Math.max(2, getTickDecimals(tick));
    if (ord.orderType === "STP") {
      const base = Number.parseFloat(editStop) || ord.stopPrice || tick;
      setEditStop(snapToTick(Math.max(tick, base + deltaSteps * tick), tick).toFixed(dec));
    } else {
      const base = Number.parseFloat(editLimit) || ord.limitPrice || tick;
      setEditLimit(snapToTick(Math.max(tick, base + deltaSteps * tick), tick).toFixed(dec));
    }
  };

  const handleSaveModify = async (ord: OpenOrder) => {
    if (savingEdit || readOnlyMode) return;
    const parsedQty = Number.parseFloat(editQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) return;

    const tick = ord.minTick && ord.minTick > 0 ? ord.minTick : 0.01;
    const parsedLmt = Number.parseFloat(editLimit);
    const parsedStp = Number.parseFloat(editStop);

    const nextLimit =
      ord.orderType === "LMT" && Number.isFinite(parsedLmt) && parsedLmt > 0
        ? snapToTick(parsedLmt, tick)
        : ord.limitPrice;
    const nextStop =
      (ord.orderType === "STP" || ord.orderType === "TRAIL") &&
      Number.isFinite(parsedStp) &&
      parsedStp > 0
        ? snapToTick(parsedStp, tick)
        : ord.stopPrice;

    setSavingEdit(true);
    try {
      const updated = await modifyOrder({
        orderId: ord.orderId,
        quantity: parsedQty,
        limitPrice: nextLimit,
        stopPrice: nextStop,
        tif: editTif,
        outsideRth:
          ord.isOption || ord.orderType === "MKT" || ord.orderType === "TRAIL"
            ? false
            : editOutsideRth,
      });
      if (updated) {
        setEditingOrderId(null);
      }
    } finally {
      setSavingEdit(false);
    }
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
                      onClick={() => {
                        if (pos.isOption) {
                          void openOptionsWindow(pos.symbol);
                        } else {
                          setActiveSymbol(pos.symbol);
                        }
                      }}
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
                        {!pos.isOption && pos.secType === "FUT" && (
                          <span className="ml-2 px-1.5 py-0.5 text-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--color-gold)] rounded-xs">
                            {t.usFuture}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-primary)]">
                        {formatQty(pos.quantity)}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right text-[var(--text-secondary)]">
                        ${formatTickPrice(pos.avgCost, pos.minTick)}
                      </td>
                      <td className="px-4 py-2.5 font-num text-right font-semibold text-[var(--text-primary)]">
                        ${formatTickPrice(pos.marketPrice, pos.minTick)}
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
                          disabled={readOnlyMode}
                          title={readOnlyMode ? t.readOnlyGuardMsg : t.closePosBtn}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleClosePosition(pos);
                          }}
                          className="h-7 px-3 text-[11px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--color-down)] hover:text-[var(--color-down)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed rounded-[4px]"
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
                  const isEditing = tab === "orders" && editingOrderId === ord.orderId;
                  const ordTick = ord.minTick && ord.minTick > 0 ? ord.minTick : 0.01;
                  const sideClass =
                    ord.side === "BUY" ? "text-[var(--color-up)]" : "text-[var(--color-down)]";
                  const statusBadge =
                    ord.status === "Filled"
                      ? "bg-[var(--color-up-soft)] text-[var(--color-up)]"
                      : ord.status === "Cancelled"
                        ? "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                        : "bg-[var(--color-gold-soft)] text-[var(--color-gold)]";

                  const priceDisplay =
                    ord.avgFillPrice != null
                      ? `$${formatTickPrice(ord.avgFillPrice, ord.minTick)}`
                      : ord.orderType === "TRAIL"
                        ? ord.trailingPercent != null
                          ? `-${ord.trailingPercent.toFixed(2)}%${ord.stopPrice != null ? ` ($${formatTickPrice(ord.stopPrice, ord.minTick)})` : ""}`
                          : ord.trailingAmount != null
                            ? `-$${formatTickPrice(ord.trailingAmount, ord.minTick)}${ord.stopPrice != null ? ` ($${formatTickPrice(ord.stopPrice, ord.minTick)})` : ""}`
                            : "TRAIL"
                        : ord.limitPrice != null
                          ? `$${formatTickPrice(ord.limitPrice, ord.minTick)}`
                          : ord.stopPrice != null
                            ? `$${formatTickPrice(ord.stopPrice, ord.minTick)}`
                            : "MKT";

                  return (
                    <React.Fragment key={ord.orderId}>
                      <tr
                        onClick={() => {
                          if (ord.isOption) {
                            void openOptionsWindow(ord.symbol);
                          } else {
                            setActiveSymbol(ord.symbol);
                          }
                        }}
                        className={`cursor-pointer transition-colors ${
                          isEditing ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <td className="px-4 py-2.5 font-num text-[var(--text-secondary)]">
                          #{ord.orderId}
                          {ord.parentId != null && ord.parentId > 0 && (
                            <span
                              title={`Parent #${ord.parentId}`}
                              className="ml-1.5 px-1.5 py-0.25 text-[9px] font-semibold bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-muted)] rounded-xs"
                            >
                              {t.bracketChildTag} #{ord.parentId}
                            </span>
                          )}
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
                          {ord.ocaGroup && (
                            <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-[var(--color-gold-soft)] text-[var(--color-gold)] rounded-xs">
                              OCA
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-num text-right text-[var(--text-primary)]">
                          {formatQty(ord.filled)} / {formatQty(ord.quantity)}
                        </td>
                        <td className="px-4 py-2.5 font-num text-right text-[var(--text-primary)]">
                          {priceDisplay}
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
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {tab === "orders" && (
                                <button
                                  type="button"
                                  disabled={readOnlyMode}
                                  title={readOnlyMode ? t.readOnlyGuardMsg : t.modifyOrderBtn}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isEditing) {
                                      cancelEditOrder();
                                    } else {
                                      beginEditOrder(ord);
                                    }
                                  }}
                                  className={`inline-flex h-7 items-center gap-1 px-2.5 text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed rounded-[4px] ${
                                    isEditing
                                      ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                                      : "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--color-gold)] hover:text-[var(--color-gold)]"
                                  }`}
                                >
                                  <Pencil className="h-3 w-3" />
                                  {t.modifyOrderBtn}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={readOnlyMode}
                                title={readOnlyMode ? t.readOnlyGuardMsg : t.cancelOrderBtn}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void cancelOrder(ord.orderId);
                                }}
                                className="inline-flex h-7 items-center gap-1 px-2.5 text-[11px] font-semibold bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--color-down)] hover:text-[var(--color-down)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed rounded-[4px]"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                {t.cancelOrderBtn}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">—</span>
                          )}
                        </td>
                      </tr>

                      {isEditing && (
                        <tr className="bg-[var(--bg-elevated)]/90 border-b border-[var(--color-gold)]/40">
                          <td colSpan={9} className="px-4 py-2.5">
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="flex flex-wrap items-center justify-between gap-3"
                            >
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="text-[11px] font-semibold text-[var(--color-gold)] whitespace-nowrap">
                                  {t.modifyOrderTitle} #{ord.orderId}
                                </span>

                                <div className="flex items-center gap-1.5">
                                  <label
                                    htmlFor={`mod-qty-${ord.orderId}`}
                                    className="text-[11px] text-[var(--text-muted)]"
                                  >
                                    {t.modifyQtyLabel}
                                  </label>
                                  <input
                                    id={`mod-qty-${ord.orderId}`}
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={editQty}
                                    onChange={(e) => setEditQty(e.target.value)}
                                    className="h-7 w-20 px-2 font-num text-[12px] font-semibold text-right bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[4px]"
                                  />
                                </div>

                                {(ord.orderType === "LMT" || ord.orderType === "STP") && (
                                  <div className="flex items-center gap-1.5">
                                    <label
                                      htmlFor={`mod-px-${ord.orderId}`}
                                      className="text-[11px] text-[var(--text-muted)]"
                                    >
                                      {ord.orderType === "STP"
                                        ? t.modifyStopLabel
                                        : t.modifyPriceLabel}
                                    </label>
                                    <div className="flex items-center">
                                      <button
                                        type="button"
                                        aria-label="Decrease modified price"
                                        onClick={() => stepEditPrice(ord, -1)}
                                        className="flex h-7 w-7 items-center justify-center border border-r-0 border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-l-[4px]"
                                      >
                                        <Minus className="h-3 w-3" />
                                      </button>
                                      <input
                                        id={`mod-px-${ord.orderId}`}
                                        type="number"
                                        min={String(ordTick)}
                                        step={String(ordTick)}
                                        value={ord.orderType === "STP" ? editStop : editLimit}
                                        onChange={(e) =>
                                          ord.orderType === "STP"
                                            ? setEditStop(e.target.value)
                                            : setEditLimit(e.target.value)
                                        }
                                        className="h-7 w-24 px-2 font-num text-[12px] font-semibold text-center bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        aria-label="Increase modified price"
                                        onClick={() => stepEditPrice(ord, 1)}
                                        className="flex h-7 w-7 items-center justify-center border border-l-0 border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-r-[4px]"
                                      >
                                        <Plus className="h-3 w-3" />
                                      </button>
                                    </div>
                                    {ordTick !== 0.01 && (
                                      <span className="font-num text-[10px] text-[var(--color-gold)]">
                                        {t.minTickLabel} {ordTick}
                                      </span>
                                    )}
                                  </div>
                                )}

                                <div className="flex items-center border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 rounded-[4px]">
                                  {(["DAY", "GTC"] as const).map((item) => (
                                    <button
                                      key={item}
                                      type="button"
                                      onClick={() => setEditTif(item)}
                                      className={`px-2 py-0.5 font-num text-[10px] font-bold rounded-[3px] cursor-pointer ${
                                        editTif === item
                                          ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                      }`}
                                    >
                                      {item}
                                    </button>
                                  ))}
                                </div>

                                {!ord.isOption &&
                                  ord.orderType !== "MKT" &&
                                  ord.orderType !== "TRAIL" && (
                                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                                      <input
                                        type="checkbox"
                                        checked={editOutsideRth}
                                        onChange={(e) => setEditOutsideRth(e.target.checked)}
                                        className="accent-[var(--color-gold)] cursor-pointer"
                                      />
                                      <span>EXT</span>
                                    </label>
                                  )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingEdit || readOnlyMode}
                                  onClick={() => void handleSaveModify(ord)}
                                  className="inline-flex h-7 items-center gap-1 px-3 text-[11px] font-bold bg-[var(--color-gold)] text-[var(--color-gold-ink)] hover:brightness-110 cursor-pointer disabled:opacity-50 rounded-[4px]"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  {t.modifySaveBtn}
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEditOrder}
                                  className="inline-flex h-7 items-center gap-1 px-2.5 text-[11px] font-medium border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-[4px]"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  {t.modifyCancelBtn}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
