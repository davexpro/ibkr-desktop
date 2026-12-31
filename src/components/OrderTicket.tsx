import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Lock,
  Minus,
  Plus,
  Table2,
} from "lucide-react";
import {
  formatCurrency,
  formatQty,
  formatSignedCurrency,
  formatSignedPct,
  formatTickPrice,
  getTickDecimals,
  snapToTick,
} from "../lib/format";
import { DEFAULT_INDEX_OPTION_CLASS, getDict, inferAssetSecType } from "../lib/i18n";
import { useTradingStore } from "../store/useTradingStore";
import type { OrderSide, OrderType, TimeInForceKind } from "../types/trading";
import { ResizeHandle } from "./ResizeHandle";

export const OrderTicket: React.FC = () => {
  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const quote = useTradingStore((s) => s.quotes[s.activeSymbol]);
  const positions = useTradingStore((s) => s.positions);
  const account = useTradingStore((s) => s.account);
  const connected = useTradingStore((s) => s.status.connected);
  const language = useTradingStore((s) => s.language);
  const orderTicketWidth = useTradingStore((s) => s.orderTicketWidth);
  const marginCardHeight = useTradingStore((s) => s.marginCardHeight);
  const setMarginCardHeight = useTradingStore((s) => s.setMarginCardHeight);
  const persistPreferences = useTradingStore((s) => s.persistPreferences);
  const ticketAssetMode = useTradingStore((s) => s.ticketAssetMode);
  const selectedOption = useTradingStore((s) => s.selectedOption);
  const presetPrice = useTradingStore((s) => s.ticketPresetPrice);
  const presetSide = useTradingStore((s) => s.ticketPresetSide);
  const presetRev = useTradingStore((s) => s.ticketPresetRevision);
  const defaultOrderQty = useTradingStore((s) => s.defaultOrderQty);
  const defaultTif = useTradingStore((s) => s.defaultTif);
  const defaultOutsideRth = useTradingStore((s) => s.defaultOutsideRth);
  const confirmBeforeOrder = useTradingStore((s) => s.confirmBeforeOrder);
  const maxOrderNotional = useTradingStore((s) => s.maxOrderNotional);
  const readOnlyMode = useTradingStore((s) => s.readOnlyMode);

  const setTicketAssetMode = useTradingStore((s) => s.setTicketAssetMode);
  const openOptionsWindow = useTradingStore((s) => s.openOptionsWindow);
  const placeOrder = useTradingStore((s) => s.placeOrder);

  const t = getDict(language);
  const isOptMode = ticketAssetMode === "option";

  const [side, setSide] = useState<OrderSide>("BUY");
  const [orderType, setOrderType] = useState<OrderType>("LMT");
  const [tif, setTif] = useState<TimeInForceKind>(defaultTif);
  const [priceInput, setPriceInput] = useState<string>("");
  const [stopInput, setStopInput] = useState<string>("");
  const [trailMode, setTrailMode] = useState<"percent" | "amount">("percent");
  const [trailOffsetInput, setTrailOffsetInput] = useState<string>("2.0");
  const [trailStopInput, setTrailStopInput] = useState<string>("");
  const [bracketEnabled, setBracketEnabled] = useState<boolean>(false);
  const [tpInput, setTpInput] = useState<string>("");
  const [slInput, setSlInput] = useState<string>("");
  const [qtyInput, setQtyInput] = useState<string>(String(defaultOrderQty));
  const [sliderPct, setSliderPct] = useState<number>(25);
  const [outsideRth, setOutsideRth] = useState<boolean>(defaultOutsideRth);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [awaitingConfirm, setAwaitingConfirm] = useState<boolean>(false);

  const currentPos = positions.find((p) => !p.isOption && p.symbol === activeSymbol);
  const heldQty = Math.abs(currentPos?.quantity ?? 0);
  const assetSecType = inferAssetSecType(activeSymbol, quote?.secType || currentPos?.secType);
  const isIndex = !isOptMode && assetSecType === "IND";
  const isFuture = !isOptMode && assetSecType === "FUT";
  const defaultIdxOptClass = DEFAULT_INDEX_OPTION_CLASS[activeSymbol] || activeSymbol;

  const activeBid = isOptMode ? (selectedOption?.bid ?? 0) : (quote?.bid ?? 0);
  const activeBidSize = isOptMode ? (selectedOption?.bidSize ?? 0) : (quote?.bidSize ?? 0);
  const activeAsk = isOptMode ? (selectedOption?.ask ?? 0) : (quote?.ask ?? 0);
  const activeAskSize = isOptMode ? (selectedOption?.askSize ?? 0) : (quote?.askSize ?? 0);
  const activeLast = isOptMode ? (selectedOption?.last ?? 0) : (quote?.last ?? 0);
  const multiplier = isOptMode
    ? Math.max(1, selectedOption?.multiplier ?? 100)
    : Math.max(1, quote?.multiplier ?? currentPos?.multiplier ?? 1);
  const minTick = isOptMode
    ? activeLast >= 3
      ? 0.05
      : 0.01
    : quote?.minTick && quote.minTick > 0
      ? quote.minTick
      : currentPos?.minTick && currentPos.minTick > 0
        ? currentPos.minTick
        : isFuture
          ? 0.25
          : 0.01;
  const tickDecimals = Math.max(2, getTickDecimals(minTick));
  const unitLabel = isOptMode ? t.contractUnit : isFuture ? t.futureUnit : t.shareUnit;

  // Sync defaults when user updates SettingsModal preferences
  useEffect(() => {
    setTif(defaultTif);
    setOutsideRth(defaultOutsideRth);
    if (!isOptMode && !isFuture) {
      setQtyInput(String(defaultOrderQty));
    }
  }, [defaultOrderQty, defaultTif, defaultOutsideRth, isOptMode, isFuture]);

  // Sync limit/stop price cleanly on symbol or contract mode switch
  useEffect(() => {
    setAwaitingConfirm(false);
    setBracketEnabled(false);
    setTpInput("");
    setSlInput("");
    setTrailStopInput("");
    if (isOptMode && selectedOption) {
      const px = selectedOption.ask > 0 ? selectedOption.ask : selectedOption.last;
      const optTick = px >= 3 ? 0.05 : 0.01;
      const snapped = snapToTick(px, optTick);
      setPriceInput(snapped.toFixed(2));
      setStopInput(snapped.toFixed(2));
      setQtyInput("5");
      setSliderPct(25);
    } else {
      const q = useTradingStore.getState().quotes[activeSymbol];
      const pos = useTradingStore
        .getState()
        .positions.find((p) => !p.isOption && p.symbol === activeSymbol);
      const isFutSym = q?.secType === "FUT" || pos?.secType === "FUT";
      const symTick =
        q?.minTick && q.minTick > 0
          ? q.minTick
          : pos?.minTick && pos.minTick > 0
            ? pos.minTick
            : isFutSym
              ? 0.25
              : 0.01;
      const dec = Math.max(2, getTickDecimals(symTick));
      if (q && q.last > 0) {
        setPriceInput(snapToTick(q.last, symTick).toFixed(dec));
        setStopInput(snapToTick(q.last * 1.005, symTick).toFixed(dec));
      } else {
        setPriceInput("");
      }
      // Safety default: 1 contract for Futures instead of 100 equity shares
      setQtyInput(isFutSym ? "1" : String(useTradingStore.getState().defaultOrderQty || 100));
      setSliderPct(25);
    }
  }, [activeSymbol, isOptMode, selectedOption?.contractKey, isFuture]);

  // Fill initial quote once it arrives
  useEffect(() => {
    if (!isOptMode && !priceInput && quote && quote.last > 0) {
      setPriceInput(snapToTick(quote.last, minTick).toFixed(tickDecimals));
      setStopInput(snapToTick(quote.last * 1.005, minTick).toFixed(tickDecimals));
    }
  }, [quote, priceInput, isOptMode, minTick, tickDecimals]);

  // External preset trigger (clicking T-chain or Bid/Ask)
  useEffect(() => {
    if (presetRev > 0 && presetPrice != null) {
      setOrderType("LMT");
      setPriceInput(snapToTick(presetPrice, minTick).toFixed(tickDecimals));
      if (presetSide) setSide(presetSide);
    }
  }, [presetRev, presetPrice, presetSide, minTick, tickDecimals]);

  const parsedPrice = Number.parseFloat(priceInput);
  const parsedStop = Number.parseFloat(stopInput);
  const parsedTrailOffset = Number.parseFloat(trailOffsetInput);
  const parsedTrailStop = Number.parseFloat(trailStopInput);
  const parsedTp = Number.parseFloat(tpInput);
  const parsedSl = Number.parseFloat(slInput);
  const parsedQty = Number.parseFloat(qtyInput);

  const effectivePrice =
    orderType === "MKT" || orderType === "TRAIL"
      ? side === "BUY"
        ? activeAsk || activeLast
        : activeBid || activeLast
      : orderType === "STP"
        ? Number.isFinite(parsedStop)
          ? parsedStop
          : activeLast
        : Number.isFinite(parsedPrice)
          ? parsedPrice
          : 0;

  const estimatedAmount =
    Number.isFinite(parsedQty) && parsedQty > 0 && effectivePrice > 0
      ? parsedQty * effectivePrice * multiplier
      : 0;
  const exceedsRiskCap = estimatedAmount > maxOrderNotional;

  const trailInvalid =
    orderType === "TRAIL" &&
    (!Number.isFinite(parsedTrailOffset) ||
      parsedTrailOffset <= 0 ||
      (trailMode === "percent" && parsedTrailOffset >= 100));

  const switchSide = (nextSide: OrderSide) => {
    if (nextSide === side) return;
    setSide(nextSide);
    setAwaitingConfirm(false);
    if (bracketEnabled) {
      const base = effectivePrice > 0 ? effectivePrice : activeLast;
      if (base > 0) {
        if (nextSide === "BUY") {
          setTpInput(snapToTick(base * 1.02, minTick).toFixed(tickDecimals));
          setSlInput(snapToTick(base * 0.98, minTick).toFixed(tickDecimals));
        } else {
          setTpInput(snapToTick(base * 0.98, minTick).toFixed(tickDecimals));
          setSlInput(snapToTick(base * 1.02, minTick).toFixed(tickDecimals));
        }
      }
    }
  };

  const toggleBracket = () => {
    const next = !bracketEnabled;
    setBracketEnabled(next);
    setAwaitingConfirm(false);
    if (next && !tpInput && !slInput) {
      const base = effectivePrice > 0 ? effectivePrice : activeLast;
      if (base > 0) {
        if (side === "BUY") {
          setTpInput(snapToTick(base * 1.02, minTick).toFixed(tickDecimals));
          setSlInput(snapToTick(base * 0.98, minTick).toFixed(tickDecimals));
        } else {
          setTpInput(snapToTick(base * 0.98, minTick).toFixed(tickDecimals));
          setSlInput(snapToTick(base * 1.02, minTick).toFixed(tickDecimals));
        }
      }
    }
  };

  const stepPrice = (steps: number) => {
    setAwaitingConfirm(false);
    const delta = steps * minTick;
    if (orderType === "STP") {
      const base = Number.isFinite(parsedStop) ? parsedStop : activeLast;
      setStopInput(snapToTick(Math.max(minTick, base + delta), minTick).toFixed(tickDecimals));
    } else {
      const base = Number.isFinite(parsedPrice) ? parsedPrice : activeLast;
      setOrderType("LMT");
      setPriceInput(snapToTick(Math.max(minTick, base + delta), minTick).toFixed(tickDecimals));
    }
  };

  const applyQuickPrice = (target: "bid" | "mid" | "ask") => {
    setAwaitingConfirm(false);
    let val = activeLast;
    if (target === "bid" && activeBid > 0) val = activeBid;
    if (target === "ask" && activeAsk > 0) val = activeAsk;
    if (target === "mid" && activeBid > 0 && activeAsk > 0) {
      val = (activeBid + activeAsk) / 2;
    }
    if (val <= 0) return;
    const snapped = snapToTick(val, minTick).toFixed(tickDecimals);
    if (orderType === "STP") {
      setStopInput(snapped);
    } else {
      setOrderType("LMT");
      setPriceInput(snapped);
    }
  };

  const handleSliderChange = (pct: number) => {
    setSliderPct(pct);
    setAwaitingConfirm(false);
    if (pct <= 0) {
      setQtyInput("1");
      return;
    }
    const px = Math.max(effectivePrice, activeLast, 1);
    if (side === "SELL" && !isOptMode && heldQty > 0) {
      const target = Math.max(1, Math.round((heldQty * pct) / 100));
      setQtyInput(String(target));
      return;
    }
    const budget = isOptMode ? Math.min(account.cash, account.buyingPower * 0.25) : account.buyingPower;
    const maxUnits = Math.max(1, Math.floor(budget / (px * multiplier)));
    const target = Math.max(1, Math.floor((maxUnits * pct) / 100));
    setQtyInput(String(Math.min(target, isOptMode ? 500 : 10000)));
  };

  const executeOrder = async () => {
    if (submitting || !connected || readOnlyMode) return;
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) return;
    if (orderType === "LMT" && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) return;
    if (orderType === "STP" && (!Number.isFinite(parsedStop) || parsedStop <= 0)) return;
    if (trailInvalid) return;
    if (isOptMode && !selectedOption) {
      void openOptionsWindow(activeSymbol);
      return;
    }

    const useBracket = !isOptMode && orderType !== "TRAIL" && bracketEnabled;
    const tpVal =
      useBracket && Number.isFinite(parsedTp) && parsedTp > 0
        ? snapToTick(parsedTp, minTick)
        : null;
    const slVal =
      useBracket && Number.isFinite(parsedSl) && parsedSl > 0
        ? snapToTick(parsedSl, minTick)
        : null;

    setSubmitting(true);
    setAwaitingConfirm(false);
    try {
      await placeOrder({
        symbol: activeSymbol,
        side,
        orderType,
        quantity: parsedQty,
        limitPrice: orderType === "LMT" ? snapToTick(parsedPrice, minTick) : null,
        stopPrice:
          orderType === "STP"
            ? snapToTick(parsedStop, minTick)
            : orderType === "TRAIL" && Number.isFinite(parsedTrailStop) && parsedTrailStop > 0
              ? snapToTick(parsedTrailStop, minTick)
              : null,
        tif,
        outsideRth:
          orderType === "MKT" || orderType === "TRAIL" || isOptMode ? false : outsideRth,
        optionContract:
          isOptMode && selectedOption
            ? {
                expiry: selectedOption.expiry,
                expiryLabel:
                  language === "zh"
                    ? selectedOption.expiryLabelZh.split(" ")[0]
                    : selectedOption.expiryLabelEn.split(" ")[0],
                strike: selectedOption.strike,
                right: selectedOption.right,
                multiplier: Math.max(1, selectedOption.multiplier ?? 100),
                tradingClass: selectedOption.tradingClass || "",
                exchange: selectedOption.exchange || "",
                isFuturesOption: Boolean(selectedOption.isFuturesOption),
              }
            : null,
        estimatedPrice: effectivePrice > 0 ? effectivePrice : null,
        trailingPercent:
          orderType === "TRAIL" && trailMode === "percent" ? parsedTrailOffset : null,
        trailingAmount:
          orderType === "TRAIL" && trailMode === "amount" ? parsedTrailOffset : null,
        takeProfitPrice: tpVal,
        stopLossPrice: slVal,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !connected || readOnlyMode) return;
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) return;
    if (orderType === "LMT" && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) return;
    if (orderType === "STP" && (!Number.isFinite(parsedStop) || parsedStop <= 0)) return;
    if (trailInvalid) return;
    if (isOptMode && !selectedOption) {
      void openOptionsWindow(activeSymbol);
      return;
    }
    if (confirmBeforeOrder && !awaitingConfirm) {
      setAwaitingConfirm(true);
      return;
    }
    await executeOrder();
  };

  const isBuy = side === "BUY";
  const marginPct = Math.min(100, Math.max(0, account.marginRatioPct));
  const riskLevel =
    marginPct < 35
      ? { label: t.riskLow, color: "var(--color-up)", bg: "var(--color-up-soft)" }
      : marginPct < 65
        ? { label: t.riskMed, color: "var(--color-gold)", bg: "var(--color-gold-soft)" }
        : { label: t.riskHigh, color: "var(--color-down)", bg: "var(--color-down-soft)" };

  // Semi-circle gauge arc math (radius 30, circumference half = PI * 30 ≈ 94.25)
  const arcLen = 94.25;
  const arcOffset = arcLen - (arcLen * marginPct) / 100;

  const ctaTitle = (() => {
    if (submitting) return t.submitting;
    const qtyText = Number.isFinite(parsedQty) ? formatQty(parsedQty) : "0";
    if (isOptMode && selectedOption) {
      const actionText = isBuy ? t.buy : t.sell;
      const rightCh = selectedOption.right;
      return `${actionText} ${qtyText} ${t.contractUnit} ${selectedOption.symbol} ${selectedOption.strike.toFixed(0)}${rightCh}`;
    }
    const actionText = isBuy ? t.buy : t.sell;
    return `${actionText} ${activeSymbol} · ${qtyText} ${unitLabel}`;
  })();

  return (
    <aside
      style={{ width: `${orderTicketWidth}px` }}
      className="flex shrink-0 flex-col bg-[var(--bg-panel)] overflow-hidden"
    >
      {/* Top Asset Mode Switch: adapts cleanly for Equity / Futures / Index */}
      <div className="grid grid-cols-2 h-13 shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 gap-1.5">
        <button
          type="button"
          onClick={() => setTicketAssetMode("stock")}
          className={`text-[12px] font-semibold transition-colors cursor-pointer rounded-[5px] truncate px-1 ${
            !isOptMode
              ? "bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border-strong)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          {isIndex ? t.indexOverview : isFuture ? t.futuresTrade : t.stockTrade}
        </button>
        <button
          type="button"
          onClick={() => void openOptionsWindow(activeSymbol)}
          className={`flex items-center justify-center gap-1 text-[12px] font-semibold transition-colors cursor-pointer rounded-[5px] truncate px-1 ${
            isOptMode || isIndex
              ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)] hover:brightness-110"
              : "text-[var(--color-gold)] hover:bg-[var(--color-gold-soft)]"
          }`}
        >
          <span className="truncate">
            {isIndex
              ? `${t.indexOptionSelect} ${defaultIdxOptClass}`
              : isFuture
                ? t.futuresOptionSelect
                : t.optionSelect}
          </span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        </button>
      </div>

      {/* Index Non-Tradeable Spot Panel (Direct Gateway to Index Options e.g. SPXW / NDXP / RUTW) */}
      {isIndex ? (
        <div className="flex flex-1 min-h-0 flex-col justify-between overflow-y-auto terminal-scroll p-4 gap-4">
          <div className="flex flex-col gap-3.5">
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-num text-[15px] font-bold text-[var(--text-primary)]">
                  {activeSymbol}
                </span>
                <span className="px-2 py-0.5 text-[10px] font-semibold rounded-[4px] bg-sky-500/15 text-sky-400 border border-sky-500/35">
                  {t.usIndex}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`font-num text-[22px] font-bold ${
                    (quote?.change ?? 0) > 0
                      ? "text-[var(--color-up)]"
                      : (quote?.change ?? 0) < 0
                        ? "text-[var(--color-down)]"
                        : "text-[var(--text-primary)]"
                  }`}
                >
                  {formatTickPrice(quote?.last, minTick)}
                </span>
                {quote && (
                  <span
                    className={`font-num text-[12px] font-semibold ${
                      quote.change > 0
                        ? "text-[var(--color-up)]"
                        : quote.change < 0
                          ? "text-[var(--color-down)]"
                          : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {formatSignedCurrency(quote.change)} ({formatSignedPct(quote.changePct)})
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-hairline)]/60 text-[11px]">
                <div className="flex flex-col">
                  <span className="text-[10px] text-[var(--text-muted)]">{t.prevClose}</span>
                  <span className="font-num font-semibold text-[var(--text-primary)]">
                    {formatTickPrice(quote?.prevClose, minTick)}
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[10px] text-[var(--text-muted)]">{t.dayHigh}</span>
                  <span className="font-num font-semibold text-[var(--color-up)]">
                    {formatTickPrice(quote?.dayHigh, minTick)}
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[10px] text-[var(--text-muted)]">{t.dayLow}</span>
                  <span className="font-num font-semibold text-[var(--color-down)]">
                    {formatTickPrice(quote?.dayLow, minTick)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--color-gold)]/40 bg-[var(--color-gold-soft)]/50 p-3.5 flex flex-col gap-2">
              <div className="text-[12px] font-semibold text-[var(--color-gold)]">
                {t.indexNotTradeableTitle}
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed m-0">
                {t.indexNotTradeableDesc(activeSymbol, defaultIdxOptClass)}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!connected}
            onClick={() => void openOptionsWindow(activeSymbol)}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--color-gold)] text-[var(--color-gold-ink)] text-[13px] font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
          >
            <Table2 className="h-4 w-4" />
            <span>{t.openIndexOptionsBtn(activeSymbol, defaultIdxOptClass)}</span>
            <ArrowUpRight className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <>

      {/* Selected Option Contract Summary + Greeks (only in Option mode) */}
      {isOptMode && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
          {selectedOption ? (
            <>
              <div className="flex items-center justify-between gap-1">
                <span className="font-num text-[11px] font-bold text-[var(--text-primary)] truncate">
                  {selectedOption.symbol}{" "}
                  {language === "zh"
                    ? selectedOption.expiryLabelZh.split(" ")[0]
                    : selectedOption.expiryLabelEn.split(" ")[0]}{" "}
                  {selectedOption.strike.toFixed(1)}{" "}
                  {selectedOption.right === "C" ? t.callWord : t.putWord}
                </span>
                <span
                  className={`px-1 text-[9px] font-bold rounded-xs ${
                    selectedOption.right === "C"
                      ? "bg-[var(--color-up-soft)] text-[var(--color-up)]"
                      : "bg-[var(--color-down-soft)] text-[var(--color-down)]"
                  }`}
                >
                  {selectedOption.right === "C" ? "CALL" : "PUT"}
                </span>
              </div>
              <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                {t.daysLeft(selectedOption.dte)} · {t.multiplierLabel}
              </div>
              <div className="flex items-center justify-between font-num text-[10px] mt-1 pt-1 border-t border-[var(--border-hairline)]/60">
                <span className="text-[var(--color-gold)]">
                  Δ{" "}
                  {selectedOption.delta != null
                    ? selectedOption.delta >= 0
                      ? `+${selectedOption.delta.toFixed(2)}`
                      : selectedOption.delta.toFixed(2)
                    : "—"}
                </span>
                <span className="text-[var(--text-secondary)]">
                  Γ {selectedOption.gamma != null ? selectedOption.gamma.toFixed(3) : "—"}
                </span>
                <span className="text-[var(--color-down)]">
                  Θ {selectedOption.theta != null ? selectedOption.theta.toFixed(2) : "—"}
                </span>
                <span className="text-[var(--text-secondary)]">
                  V {selectedOption.vega != null ? selectedOption.vega.toFixed(2) : "—"}
                </span>
                <span className="text-[var(--color-gold)]">
                  IV {selectedOption.iv != null ? `${selectedOption.iv.toFixed(1)}%` : "—"}
                </span>
              </div>
            </>
          ) : (
            <div className="text-[10px] text-[var(--text-muted)] py-1">{t.selectOptionHint}</div>
          )}
        </div>
      )}

      {/* Clickable L1 Bid / Ask Strip */}
      <div className="grid grid-cols-2 gap-px border-b border-[var(--border-hairline)] bg-[var(--border-hairline)] shrink-0">
        <button
          type="button"
          onClick={() => applyQuickPrice("bid")}
          className="flex flex-col items-start bg-[var(--bg-panel)] hover:bg-[var(--color-up-soft)] px-3.5 py-2.5 transition-colors cursor-pointer text-left"
        >
          <div className="flex w-full items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>{t.bidOne}</span>
            <span className="font-num">× {formatQty(activeBidSize)}</span>
          </div>
          <span className="font-num text-[15px] font-bold text-[var(--color-up)] mt-0.5">
            {formatTickPrice(activeBid, minTick)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => applyQuickPrice("ask")}
          className="flex flex-col items-end bg-[var(--bg-panel)] hover:bg-[var(--color-down-soft)] px-3.5 py-2.5 transition-colors cursor-pointer text-right"
        >
          <div className="flex w-full items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span className="font-num">× {formatQty(activeAskSize)}</span>
            <span>{t.askOne}</span>
          </div>
          <span className="font-num text-[15px] font-bold text-[var(--color-down)] mt-0.5">
            {formatTickPrice(activeAsk, minTick)}
          </span>
        </button>
      </div>

      {/* Futures Contract Specs Strip (Multiplier & Tick Dollar Value) */}
      {isFuture && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/80 px-3.5 py-1.5 text-[11px] font-num shrink-0">
          <span className="font-semibold text-[var(--color-gold)]">
            {t.futuresPointValue(multiplier)}
          </span>
          <span className="text-[var(--text-secondary)]">
            {t.futuresTickValue(minTick, (minTick * multiplier).toFixed(2))}
          </span>
        </div>
      )}

      {/* Main Order Form Body */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-1 min-h-0 flex-col justify-between overflow-y-auto terminal-scroll px-3.5 py-3.5 gap-3.5"
      >
        <div className="flex flex-col gap-3.5">
          {/* BUY / SELL Prominent Buttons */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => switchSide("BUY")}
              className={`h-9 font-bold text-[13px] border transition-colors cursor-pointer rounded-[6px] ${
                isBuy
                  ? "bg-[var(--color-up)] border-[var(--color-up)] text-[#04140e]"
                  : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--color-up)]"
              }`}
            >
              {isOptMode ? t.buyToOpen : t.buy}
            </button>
            <button
              type="button"
              onClick={() => switchSide("SELL")}
              className={`h-9 font-bold text-[13px] border transition-colors cursor-pointer rounded-[6px] ${
                !isBuy
                  ? "bg-[var(--color-down)] border-[var(--color-down)] text-white"
                  : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--color-down)]"
              }`}
            >
              {isOptMode ? t.sellToClose : t.sell}
            </button>
          </div>

          {/* Order Type Tabs (LMT / MKT / STP / TRAIL) + DAY/GTC TIF */}
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] gap-1">
            <div className="flex items-center gap-3">
              {(
                [
                  { id: "LMT", label: t.orderLmt },
                  { id: "MKT", label: t.orderMkt },
                  { id: "STP", label: t.orderStp },
                  { id: "TRAIL", label: t.orderTrail },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setOrderType(tab.id);
                    setAwaitingConfirm(false);
                  }}
                  className={`pb-2 text-[12px] font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    orderType === tab.id
                      ? "border-[var(--color-gold)] text-[var(--color-gold)]"
                      : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 pb-1.5 shrink-0">
              {(["DAY", "GTC"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setTif(item)}
                  className={`px-1.5 py-0.5 font-num text-[10px] font-bold rounded-[4px] cursor-pointer ${
                    tif === item
                      ? "bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          {/* Price / Stop / Trail Offset Inputs */}
          {orderType === "TRAIL" ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="ticket-trail-offset" className="text-[var(--text-muted)]">
                  {t.trailOffsetLabel}
                </label>
                <div
                  className="flex items-center border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-[4px] p-0.5"
                  role="group"
                  aria-label={t.trailOffsetLabel}
                >
                  <button
                    type="button"
                    aria-pressed={trailMode === "percent"}
                    onClick={() => {
                      setTrailMode("percent");
                      setTrailOffsetInput("2.0");
                    }}
                    className={`px-2 py-0.5 text-[10px] font-bold rounded-[3px] cursor-pointer ${
                      trailMode === "percent"
                        ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {t.trailModePct}
                  </button>
                  <button
                    type="button"
                    aria-pressed={trailMode === "amount"}
                    onClick={() => {
                      setTrailMode("amount");
                      const defAmt =
                        activeLast > 0
                          ? snapToTick(Math.max(minTick * 4, activeLast * 0.01), minTick)
                          : minTick * 10;
                      setTrailOffsetInput(defAmt.toFixed(tickDecimals));
                    }}
                    className={`px-2 py-0.5 text-[10px] font-bold rounded-[3px] cursor-pointer ${
                      trailMode === "amount"
                        ? "bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {t.trailModeAmt}
                  </button>
                </div>
              </div>

              <div className="relative flex items-center">
                <input
                  id="ticket-trail-offset"
                  type="number"
                  step={trailMode === "percent" ? "0.1" : String(minTick)}
                  min={trailMode === "percent" ? "0.05" : String(minTick)}
                  max={trailMode === "percent" ? "99" : undefined}
                  value={trailOffsetInput}
                  onChange={(e) => {
                    setTrailOffsetInput(e.target.value);
                    setAwaitingConfirm(false);
                  }}
                  className="h-9 w-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-3 pr-10 text-right font-num text-[13px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[6px]"
                />
                <span className="pointer-events-none absolute right-3 font-num text-[11px] font-bold text-[var(--color-gold)]">
                  {trailMode === "percent" ? "%" : "$"}
                </span>
              </div>

              {trailMode === "percent" && (
                <div className="grid grid-cols-4 gap-1.5">
                  {[0.5, 1, 2, 5].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setTrailOffsetInput(String(pct))}
                      className={`h-7 font-num text-[11px] font-semibold border rounded-[4px] cursor-pointer ${
                        Number(trailOffsetInput) === pct
                          ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor="ticket-trail-seed" className="text-[10px] text-[var(--text-muted)]">
                  {t.trailStopSeedLabel}
                </label>
                <input
                  id="ticket-trail-seed"
                  type="number"
                  step={String(minTick)}
                  min={String(minTick)}
                  value={trailStopInput}
                  placeholder={t.trailStopSeedPlaceholder}
                  onChange={(e) => setTrailStopInput(e.target.value)}
                  className="h-8 w-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-num text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 focus:border-[var(--color-gold)] focus:outline-none rounded-[5px]"
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="ticket-price" className="text-[var(--text-muted)]">
                  {orderType === "STP" ? t.stopPriceLabel : t.priceLabel}
                </label>
                <div className="flex items-center gap-1.5">
                  {minTick !== 0.01 && (
                    <span className="px-1.5 py-0.25 font-num text-[10px] font-semibold bg-[var(--color-gold-soft)] text-[var(--color-gold)] rounded-[3px]">
                      {t.minTickLabel} {minTick}
                    </span>
                  )}
                  <span className="text-[var(--text-muted)]">{t.currencyUnit}</span>
                </div>
              </div>

              {orderType !== "MKT" ? (
                <>
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => stepPrice(-1)}
                      aria-label="Decrease price by min tick"
                      className="flex h-9 w-9 shrink-0 items-center justify-center border border-r-0 border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-l-[6px]"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      id="ticket-price"
                      type="number"
                      step={String(minTick)}
                      min={String(minTick)}
                      value={orderType === "STP" ? stopInput : priceInput}
                      onChange={(e) =>
                        orderType === "STP"
                          ? setStopInput(e.target.value)
                          : setPriceInput(e.target.value)
                      }
                      className="h-9 w-full min-w-0 border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-center font-num text-[13px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => stepPrice(1)}
                      aria-label="Increase price by min tick"
                      className="flex h-9 w-9 shrink-0 items-center justify-center border border-l-0 border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-r-[6px]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyQuickPrice("bid")}
                      className="h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--color-up)] hover:border-[var(--color-up)]/50 cursor-pointer rounded-[4px]"
                    >
                      {t.bidBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickPrice("mid")}
                      className="h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-[4px]"
                    >
                      {t.midBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickPrice("ask")}
                      className="h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--color-down)] hover:border-[var(--color-down)]/50 cursor-pointer rounded-[4px]"
                    >
                      {t.askBtn}
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex h-9 items-center justify-center border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-secondary)] rounded-[6px]">
                  {t.mktPlaceholder} (~{formatTickPrice(effectivePrice, minTick)})
                </div>
              )}
            </div>
          )}

          {/* Quantity + Warm Gold 0%–100% Slider */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="ticket-qty" className="text-[var(--text-muted)]">
                {isOptMode ? t.contractsLabel : t.qtyLabel}
              </label>
              <span className="font-num text-[var(--text-secondary)]">
                {isOptMode
                  ? t.contractUnitNote
                  : `${t.heldPos} ${formatQty(heldQty)} ${unitLabel}`}
              </span>
            </div>

            <div className="relative flex items-center">
              <input
                id="ticket-qty"
                type="number"
                step="1"
                min="1"
                value={qtyInput}
                onChange={(e) => setQtyInput(e.target.value)}
                className="h-9 w-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-3 pr-10 text-right font-num text-[13px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[6px]"
              />
              <span className="pointer-events-none absolute right-3 text-[11px] text-[var(--text-muted)]">
                {unitLabel}
              </span>
            </div>

            {isFuture && (
              <div className="grid grid-cols-4 gap-1.5">
                {[1, 2, 5, 10].map((lots) => (
                  <button
                    key={lots}
                    type="button"
                    onClick={() => {
                      setQtyInput(String(lots));
                      setAwaitingConfirm(false);
                    }}
                    className={`h-7 font-num text-[11px] font-semibold border rounded-[4px] cursor-pointer ${
                      Number(qtyInput) === lots
                        ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {lots} {unitLabel}
                  </button>
                ))}
              </div>
            )}

            {/* Binance-style Warm Gold Slider */}
            <div className="pt-1">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={sliderPct}
                onChange={(e) => handleSliderChange(Number(e.target.value))}
                style={{
                  background: `linear-gradient(to right, var(--color-gold) 0%, var(--color-gold) ${sliderPct}%, var(--border-strong) ${sliderPct}%, var(--border-strong) 100%)`,
                }}
                className="gold-slider"
              />
              <div className="flex items-center justify-between mt-1.5 font-num text-[11px] text-[var(--text-muted)]">
                {[0, 25, 50, 75, 100].map((mark) => (
                  <button
                    key={mark}
                    type="button"
                    onClick={() => handleSliderChange(mark)}
                    className={`cursor-pointer transition-colors ${
                      sliderPct === mark
                        ? "text-[var(--color-gold)] font-bold"
                        : "hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {mark}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Collapsible Bracket TP / SL Section (for LMT / MKT / STP equity/futures orders) */}
          {!isOptMode && orderType !== "TRAIL" && (
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70">
              <button
                type="button"
                aria-expanded={bracketEnabled}
                aria-controls="ticket-bracket-panel"
                onClick={toggleBracket}
                className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-semibold cursor-pointer hover:bg-[var(--bg-hover)]/60 rounded-[6px] transition-colors"
              >
                <span
                  className={
                    bracketEnabled ? "text-[var(--color-gold)]" : "text-[var(--text-secondary)]"
                  }
                >
                  {t.bracketToggle}
                </span>
                <span className="flex items-center gap-1.5 text-[var(--text-muted)]">
                  {bracketEnabled && (
                    <span className="px-1.5 py-0.25 text-[9px] font-bold bg-[var(--color-gold-soft)] text-[var(--color-gold)] rounded-xs">
                      OCA
                    </span>
                  )}
                  {bracketEnabled ? (
                    <ChevronUp className="h-3.5 w-3.5 text-[var(--color-gold)]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>

              {bracketEnabled && (
                <div
                  id="ticket-bracket-panel"
                  className="flex flex-col gap-2 px-3 pb-3 pt-1 border-t border-[var(--border-hairline)]/60"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="ticket-bracket-tp"
                        className="text-[10px] font-medium text-[var(--color-up)]"
                      >
                        {t.takeProfitLabel}
                      </label>
                      <input
                        id="ticket-bracket-tp"
                        type="number"
                        step={String(minTick)}
                        min={String(minTick)}
                        value={tpInput}
                        onChange={(e) => {
                          setTpInput(e.target.value);
                          setAwaitingConfirm(false);
                        }}
                        placeholder="—"
                        className="h-8 w-full border border-[var(--color-up)]/40 bg-[var(--bg-panel)] px-2 text-right font-num text-[12px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-up)] focus:outline-none rounded-[5px]"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="ticket-bracket-sl"
                        className="text-[10px] font-medium text-[var(--color-down)]"
                      >
                        {t.stopLossLabel}
                      </label>
                      <input
                        id="ticket-bracket-sl"
                        type="number"
                        step={String(minTick)}
                        min={String(minTick)}
                        value={slInput}
                        onChange={(e) => {
                          setSlInput(e.target.value);
                          setAwaitingConfirm(false);
                        }}
                        placeholder="—"
                        className="h-8 w-full border border-[var(--color-down)]/40 bg-[var(--bg-panel)] px-2 text-right font-num text-[12px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-down)] focus:outline-none rounded-[5px]"
                      />
                    </div>
                  </div>
                  <span className="text-[10px] text-[var(--text-muted)] leading-snug">
                    {t.bracketSectionHint}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Outside RTH Switch (Stocks / Futures) */}
          {!isOptMode && (
            <div className="flex flex-col gap-1 py-1">
              <label
                className={`flex items-center justify-between ${
                  orderType === "MKT" || orderType === "TRAIL"
                    ? "opacity-50 cursor-not-allowed"
                    : "cursor-pointer"
                }`}
              >
                <span className="text-[12px] text-[var(--text-secondary)]">
                  {isFuture ? t.futuresOutsideRth : t.outsideRth}
                </span>
                <button
                  type="button"
                  role="switch"
                  disabled={orderType === "MKT" || orderType === "TRAIL"}
                  aria-checked={
                    orderType === "MKT" || orderType === "TRAIL" ? false : outsideRth
                  }
                  onClick={() =>
                    orderType !== "MKT" && orderType !== "TRAIL" && setOutsideRth((v) => !v)
                  }
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    orderType === "MKT" || orderType === "TRAIL"
                      ? "bg-[var(--border-strong)] cursor-not-allowed"
                      : outsideRth
                        ? "bg-[var(--color-gold)] cursor-pointer"
                        : "bg-[var(--border-strong)] cursor-pointer"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--bg-canvas)] transition-transform ${
                      orderType !== "MKT" && orderType !== "TRAIL" && outsideRth
                        ? "translate-x-4.5"
                        : "translate-x-1"
                    }`}
                  />
                </button>
              </label>
              {(orderType === "MKT" || orderType === "TRAIL") && (
                <span className="text-[10px] text-[var(--text-muted)]">
                  {t.mktOutsideRthNote}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Estimated Amount + Risk Guard Warning + Primary Submit CTA */}
        <div className="flex flex-col gap-2.5 pt-2 border-t border-[var(--border-hairline)]/60">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[var(--text-muted)]">
              {isOptMode
                ? t.estPremium
                : isFuture
                  ? `${t.futuresNotionalLabel} (×${multiplier})`
                  : t.estAmount}
            </span>
            <span className="font-num text-[14px] font-bold text-[var(--text-primary)]">
              {formatCurrency(estimatedAmount)}
            </span>
          </div>

          {readOnlyMode && (
            <div className="flex items-center gap-2 rounded-[5px] border border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] px-2.5 py-1.5 text-[11px] text-[var(--color-gold)]">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.readOnlyGuardMsg}</span>
            </div>
          )}

          {exceedsRiskCap && (
            <div className="flex items-center gap-2 rounded-[5px] border border-[var(--color-down)]/40 bg-[var(--color-down-soft)] px-2.5 py-1.5 text-[11px] text-[var(--color-down)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {t.riskCapExceeded(formatCurrency(maxOrderNotional))}
              </span>
            </div>
          )}

          {awaitingConfirm ? (
            <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)]/50 p-2.5">
              <div className="text-[11px] font-semibold text-[var(--color-gold)]">
                {t.confirmOrderTitle} · {tif} · {formatCurrency(estimatedAmount)}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAwaitingConfirm(false)}
                  className="h-9 border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[12px] font-semibold text-[var(--text-primary)] rounded-[5px] cursor-pointer"
                >
                  {t.confirmOrderBack}
                </button>
                <button
                  type="button"
                  disabled={submitting || readOnlyMode}
                  onClick={() => void executeOrder()}
                  className={`h-9 text-[12px] font-bold rounded-[5px] cursor-pointer disabled:opacity-50 ${
                    isBuy
                      ? "bg-[var(--color-up)] text-[#04140e]"
                      : "bg-[var(--color-down)] text-white"
                  }`}
                >
                  {t.confirmOrderSubmit}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="submit"
              disabled={
                submitting ||
                !connected ||
                readOnlyMode ||
                trailInvalid ||
                !Number.isFinite(parsedQty) ||
                parsedQty <= 0 ||
                exceedsRiskCap
              }
              className={`flex h-10 w-full items-center justify-center font-bold tracking-wide text-[13px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed rounded-[6px] ${
                isBuy
                  ? "bg-[var(--color-up)] hover:bg-[var(--color-up-hover)] text-[#04140e]"
                  : "bg-[var(--color-down)] hover:bg-[var(--color-down-hover)] text-white"
              }`}
            >
              {ctaTitle}
            </button>
          )}
        </div>
      </form>
        </>
      )}

      {/* Draggable divider between Order Ticket form and Margin Ratio card */}
      <ResizeHandle
        orientation="horizontal"
        onDragDelta={(delta) =>
          setMarginCardHeight(useTradingStore.getState().marginCardHeight - delta)
        }
        onDragEnd={() => persistPreferences()}
        onDoubleClick={() => {
          setMarginCardHeight(144);
          persistPreferences();
        }}
      />

      {/* Bottom Pinned Margin Ratio Arc Gauge Card (Resizable Height) */}
      <div
        style={{ height: `${marginCardHeight}px` }}
        className="shrink-0 overflow-y-auto terminal-scroll bg-[var(--bg-elevated)]/60 px-4 py-3 flex flex-col justify-center"
      >
        <div className="flex items-center justify-between mb-2">
          <span className="text-[12px] font-semibold text-[var(--text-primary)]">
            {t.marginRatio}
          </span>
          <span
            style={{ color: riskLevel.color, backgroundColor: riskLevel.bg }}
            className="px-2 py-0.5 text-[10px] font-semibold rounded-[4px]"
          >
            {riskLevel.label}
          </span>
        </div>

        <div className="flex items-center gap-3.5">
          {/* Semi-circular SVG Arc Gauge */}
          <div className="relative flex w-[84px] h-[50px] shrink-0 items-end justify-center">
            <svg viewBox="0 0 80 46" className="w-full h-full overflow-visible">
              <path
                d="M 10 40 A 30 30 0 0 1 70 40"
                fill="none"
                stroke="var(--border-strong)"
                strokeWidth="6"
                strokeLinecap="round"
              />
              <path
                d="M 10 40 A 30 30 0 0 1 70 40"
                fill="none"
                stroke={riskLevel.color}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={arcLen}
                strokeDashoffset={arcOffset}
              />
            </svg>
            <span
              style={{ color: riskLevel.color }}
              className="absolute bottom-0.5 font-num text-[12px] font-bold"
            >
              {marginPct.toFixed(1)}%
            </span>
          </div>

          <div className="flex-1 flex flex-col gap-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">{t.maintMargin}</span>
              <span className="font-num font-semibold text-[var(--text-primary)]">
                {formatCurrency(account.maintMargin)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">{t.excessLiq}</span>
              <span className="font-num font-semibold text-[var(--color-up)]">
                {formatCurrency(account.excessLiquidity)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">{t.acctNetLiq}</span>
              <span className="font-num font-semibold text-[var(--text-primary)]">
                {formatCurrency(account.netLiq)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
