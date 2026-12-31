import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  Table2,
  Unlock,
  X,
} from "lucide-react";
import {
  formatCurrency,
  formatPrice,
  formatQty,
  formatSignedCurrency,
  formatSignedPct,
  snapToTick,
} from "../lib/format";
import { DEFAULT_INDEX_OPTION_CLASS, getDict, inferAssetSecType } from "../lib/i18n";
import { isMacOS, windowControls } from "../lib/tauri";
import { useTradingStore } from "../store/useTradingStore";
import type { OrderSide, OrderType, TimeInForceKind } from "../types/trading";
import { OptionsChainPanel } from "./OptionsChainPanel";
import { ResizeHandle } from "./ResizeHandle";
import { ToastStack } from "./ToastStack";

const CONTRACT_PRESETS = [1, 5, 10, 20];

interface OptionsChainWindowProps {
  initialSymbol?: string | null;
}

export const OptionsChainWindow: React.FC<OptionsChainWindowProps> = ({ initialSymbol }) => {
  const bootstrap = useTradingStore((s) => s.bootstrap);
  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const quote = useTradingStore((s) => s.quotes[s.activeSymbol]);
  const optionChain = useTradingStore((s) => s.optionChain);
  const optionChainLoading = useTradingStore((s) => s.optionChainLoading);
  const selectedOption = useTradingStore((s) => s.selectedOption);
  const account = useTradingStore((s) => s.account);
  const connected = useTradingStore((s) => s.status.connected);
  const language = useTradingStore((s) => s.language);
  const defaultTif = useTradingStore((s) => s.defaultTif);
  const confirmBeforeOrder = useTradingStore((s) => s.confirmBeforeOrder);
  const maxOrderNotional = useTradingStore((s) => s.maxOrderNotional);
  const readOnlyMode = useTradingStore((s) => s.readOnlyMode);

  const loadOptionChain = useTradingStore((s) => s.loadOptionChain);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const toggleReadOnlyMode = useTradingStore((s) => s.toggleReadOnlyMode);

  const t = getDict(language);
  const mac = isMacOS();

  const [isMaximized, setIsMaximized] = useState(false);
  const [ticketWidth, setTicketWidth] = useState(368);
  const [side, setSide] = useState<OrderSide>("BUY");
  const [orderType, setOrderType] = useState<OrderType>("LMT");
  const [tif, setTif] = useState<TimeInForceKind>(defaultTif);
  const [priceInput, setPriceInput] = useState<string>("");
  const [stopInput, setStopInput] = useState<string>("");
  const [qtyInput, setQtyInput] = useState<string>("5");
  const [sliderPct, setSliderPct] = useState<number>(20);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [awaitingConfirm, setAwaitingConfirm] = useState<boolean>(false);

  // Bootstrap store for standalone Options window
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let active = true;
    bootstrap({ initialSymbol, isOptionsWindow: true }).then((fn) => {
      if (active) cleanup = fn;
      else fn();
    });
    return () => {
      active = false;
      cleanup?.();
    };
  }, [bootstrap, initialSymbol]);

  // Track maximized state for frameless rounded window border
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;
    const syncMax = async () => {
      const maxed = await windowControls.isMaximized();
      if (active) setIsMaximized(maxed);
    };
    void syncMax();
    windowControls.onResized(() => void syncMax()).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Keyboard shortcuts: Cmd/Ctrl + W closes this window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "w") {
        e.preventDefault();
        void windowControls.close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    setTif(defaultTif);
  }, [defaultTif]);

  useEffect(() => {
    if (!selectedOption) return;
    const refPx =
      side === "BUY"
        ? selectedOption.ask > 0
          ? selectedOption.ask
          : selectedOption.last
        : selectedOption.bid > 0
          ? selectedOption.bid
          : selectedOption.last;
    setPriceInput(refPx.toFixed(2));
    setStopInput(refPx.toFixed(2));
    setAwaitingConfirm(false);
  }, [selectedOption?.contractKey]);

  const bid = selectedOption?.bid ?? 0;
  const ask = selectedOption?.ask ?? 0;
  const last = selectedOption?.last ?? 0;

  const parsedPrice = Number.parseFloat(priceInput);
  const parsedStop = Number.parseFloat(stopInput);
  const parsedQty = Number.parseFloat(qtyInput);

  const effectivePrice =
    orderType === "MKT"
      ? side === "BUY"
        ? ask || last
        : bid || last
      : orderType === "STP"
        ? Number.isFinite(parsedStop)
          ? parsedStop
          : last
        : Number.isFinite(parsedPrice)
          ? parsedPrice
          : 0;

  const optMultiplier = Math.max(
    1,
    selectedOption?.multiplier ?? optionChain?.multiplier ?? 100
  );
  const isFop = Boolean(selectedOption?.isFuturesOption ?? optionChain?.isFuturesOption);

  const estimatedPremium =
    Number.isFinite(parsedQty) && parsedQty > 0 && effectivePrice > 0
      ? parsedQty * effectivePrice * optMultiplier
      : 0;

  const breakeven =
    selectedOption && effectivePrice > 0
      ? selectedOption.right === "C"
        ? selectedOption.strike + effectivePrice
        : Math.max(0, selectedOption.strike - effectivePrice)
      : null;

  const exceedsRiskCap = estimatedPremium > maxOrderNotional;
  const optMinTick = effectivePrice >= 3 ? 0.05 : 0.01;

  const stepPrice = (steps: number) => {
    setAwaitingConfirm(false);
    const delta = steps * optMinTick;
    if (orderType === "STP") {
      const base = Number.isFinite(parsedStop) ? parsedStop : last;
      setStopInput(snapToTick(Math.max(optMinTick, base + delta), optMinTick).toFixed(2));
    } else {
      const base = Number.isFinite(parsedPrice) ? parsedPrice : last;
      setOrderType("LMT");
      setPriceInput(snapToTick(Math.max(optMinTick, base + delta), optMinTick).toFixed(2));
    }
  };

  const applyQuickPrice = (target: "bid" | "mid" | "ask") => {
    setAwaitingConfirm(false);
    let val = last;
    if (target === "bid" && bid > 0) val = bid;
    if (target === "ask" && ask > 0) val = ask;
    if (target === "mid" && bid > 0 && ask > 0) val = (bid + ask) / 2;
    if (val <= 0) return;
    const tick = val >= 3 ? 0.05 : 0.01;
    const snapped = snapToTick(val, tick).toFixed(2);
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
    const px = Math.max(effectivePrice, last, 0.25);
    const budget = Math.min(account.cash || account.netLiq * 0.25, account.buyingPower * 0.25);
    const maxContracts = Math.max(1, Math.floor(budget / (px * optMultiplier)));
    const target = Math.max(1, Math.min(200, Math.floor((maxContracts * pct) / 100)));
    setQtyInput(String(target));
  };

  const executeOrder = async () => {
    if (!selectedOption || submitting || !connected || readOnlyMode) return;
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) return;
    if (orderType === "LMT" && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) return;
    if (orderType === "STP" && (!Number.isFinite(parsedStop) || parsedStop <= 0)) return;

    setSubmitting(true);
    setAwaitingConfirm(false);
    try {
      await placeOrder({
        symbol: selectedOption.symbol,
        side,
        orderType,
        quantity: parsedQty,
        limitPrice: orderType === "LMT" ? snapToTick(parsedPrice, optMinTick) : null,
        stopPrice: orderType === "STP" ? snapToTick(parsedStop, optMinTick) : null,
        tif,
        outsideRth: false,
        estimatedPrice: effectivePrice > 0 ? effectivePrice : null,
        optionContract: {
          expiry: selectedOption.expiry,
          expiryLabel:
            language === "zh"
              ? selectedOption.expiryLabelZh.split(" ")[0]
              : selectedOption.expiryLabelEn.split(" ")[0],
          strike: selectedOption.strike,
          right: selectedOption.right,
          multiplier: optMultiplier,
          tradingClass: selectedOption.tradingClass || "",
          exchange: selectedOption.exchange || "",
          isFuturesOption: Boolean(selectedOption.isFuturesOption),
        },
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOption || submitting || !connected || readOnlyMode) return;
    if (confirmBeforeOrder && !awaitingConfirm) {
      setAwaitingConfirm(true);
      return;
    }
    await executeOrder();
  };

  const isBuy = side === "BUY";
  const spotChange = quote?.change ?? 0;
  const spotColor =
    spotChange > 0
      ? "text-[var(--color-up)]"
      : spotChange < 0
        ? "text-[var(--color-down)]"
        : "text-[var(--text-primary)]";

  const secType = inferAssetSecType(activeSymbol, optionChain?.secType || quote?.secType);
  const activeTradingClass =
    selectedOption?.tradingClass ||
    optionChain?.tradingClass ||
    DEFAULT_INDEX_OPTION_CLASS[activeSymbol] ||
    "";
  const optionClassBadge =
    secType === "IND"
      ? `${t.indexOptionTag}${activeTradingClass ? ` · ${activeTradingClass}` : ""}`
      : secType === "FUT"
        ? `${t.futuresOptionTag}${activeTradingClass ? ` · ${activeTradingClass}` : ""}`
        : t.equityOptionTag;

  return (
    <div
      className={`flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-strong)]/80 ${
        isMaximized
          ? "rounded-none"
          : "rounded-[12px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
      }`}
    >
      {/* Generous 56px Frameless Custom Title Bar */}
      <header
        data-tauri-drag-region
        onDoubleClick={() => void windowControls.toggleMaximize()}
        className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] select-none"
      >
        <div className="flex items-center gap-3 pl-4 min-w-0 overflow-hidden">
          {mac && (
            <div className="flex items-center gap-2 pr-3 border-r border-[var(--border-hairline)] shrink-0">
              <button
                type="button"
                aria-label={t.closeWindow}
                title={t.closeWindow}
                onClick={() => void windowControls.close()}
                className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#ff5f56] hover:brightness-110 cursor-pointer"
              >
                <X className="h-2 w-2 text-[#4d0000] opacity-0 group-hover:opacity-100" />
              </button>
              <button
                type="button"
                aria-label={t.minimize}
                title={t.minimize}
                onClick={() => void windowControls.minimize()}
                className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#ffbd2e] hover:brightness-110 cursor-pointer"
              >
                <Minus className="h-2 w-2 text-[#6b4800] opacity-0 group-hover:opacity-100" />
              </button>
              <button
                type="button"
                aria-label={t.maximize}
                title={t.maximize}
                onClick={() => void windowControls.toggleMaximize()}
                className="group flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#27c93f] hover:brightness-110 cursor-pointer"
              >
                <Square className="h-1.5 w-1.5 text-[#004d0a] opacity-0 group-hover:opacity-100" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/30">
              <Table2 className="h-4 w-4" />
            </div>
            <h1 className="text-[14px] font-semibold text-[var(--text-primary)] m-0 whitespace-nowrap">
              {t.optionsModalTitle}
            </h1>
          </div>

          <div className="h-5 w-px bg-[var(--border-hairline)] shrink-0" />

          {/* Active Underlying Spot + Asset Class Badge + IV/HV/PCR */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-num text-[15px] font-bold text-[var(--text-primary)]">
              {activeSymbol}
            </span>
            <span className="px-2 py-0.5 text-[11px] font-semibold bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/30 rounded-[4px] whitespace-nowrap">
              {optionClassBadge}
            </span>
            <span className={`font-num text-[14px] font-bold ${spotColor}`}>
              {formatPrice(quote?.last ?? optionChain?.underlyingPrice)}
            </span>
            {quote && (
              <span className={`font-num text-[11px] font-medium ${spotColor}`}>
                {formatSignedCurrency(quote.change)} ({formatSignedPct(quote.changePct)})
              </span>
            )}
          </div>

          {optionChain && (
            <div className="hidden lg:flex items-center gap-3 font-num text-[11px] text-[var(--text-secondary)] shrink-0">
              <span>
                IV{" "}
                <strong className="text-[var(--color-gold)]">
                  {optionChain.iv != null ? `${optionChain.iv.toFixed(1)}%` : "—"}
                </strong>
              </span>
              <span>
                HV{" "}
                <strong className="text-[var(--text-primary)]">
                  {optionChain.hv != null ? `${optionChain.hv.toFixed(1)}%` : "—"}
                </strong>
              </span>
              <span>
                PCR{" "}
                <strong className="text-[var(--text-primary)]">
                  {optionChain.pcr != null ? optionChain.pcr.toFixed(2) : "—"}
                </strong>
              </span>
            </div>
          )}
        </div>

        <div data-tauri-drag-region className="flex-1 h-full min-w-3" />

        <div className="flex items-center shrink-0">
          <div className="flex items-center gap-2 pr-4">
            {connected && account.isLive && (
              <span className="flex items-center gap-1 px-2 h-8 rounded-[5px] bg-[var(--color-down)] text-white text-[11px] font-bold whitespace-nowrap">
                <ShieldAlert className="h-3.5 w-3.5" />
                {t.liveAccountBadge}
              </span>
            )}
            <button
              type="button"
              aria-pressed={readOnlyMode}
              onClick={() => void toggleReadOnlyMode()}
              title={readOnlyMode ? t.readOnlyUnlockBtn : t.readOnlyLockBtn}
              className={`flex h-8 items-center gap-1.5 px-2.5 border text-[11px] font-semibold rounded-[5px] cursor-pointer transition-colors ${
                readOnlyMode
                  ? "border-[var(--color-gold)] bg-[var(--color-gold)] text-[var(--color-gold-ink)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {readOnlyMode ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              <span>{readOnlyMode ? t.readOnlyLocked : t.readOnlyUnlocked}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadOptionChain(activeSymbol, optionChain?.selectedExpiry ?? null)}
              title={t.refreshSnapshot}
              className="flex h-8 items-center gap-1.5 px-3 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[5px] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${optionChainLoading ? "animate-spin" : ""}`} />
              <span>{t.refreshSnapshot}</span>
            </button>
          </div>

          {!mac && (
            <div className="flex items-center h-14 border-l border-[var(--border-hairline)]">
              <button
                type="button"
                aria-label={t.minimize}
                onClick={() => void windowControls.minimize()}
                className="flex h-14 w-12 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={t.maximize}
                onClick={() => void windowControls.toggleMaximize()}
                className="flex h-14 w-12 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Square className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label={t.closeWindow}
                onClick={() => void windowControls.close()}
                className="flex h-14 w-12 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--color-down)] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Split: Left T-Quote Matrix | Resizable Divider | Right Option Order Ticket */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          <OptionsChainPanel selectIntoMainTicket={false} />
        </div>

        <ResizeHandle
          orientation="vertical"
          onDragDelta={(delta) =>
            setTicketWidth((w) => Math.round(Math.min(500, Math.max(300, w - delta))))
          }
          onDoubleClick={() => setTicketWidth(368)}
        />

        <aside
          style={{ width: `${ticketWidth}px` }}
          className="flex shrink-0 flex-col bg-[var(--bg-panel)] overflow-hidden"
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 px-4">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              {t.optionTicketHeader}
            </span>
            <span className="font-num text-[11px] text-[var(--text-muted)]">
              {t.multiplierValue(optMultiplier)}
            </span>
          </div>

          {selectedOption ? (
            <>
              {/* Selected Contract Card + Full Greeks */}
              <div className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 px-4 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-num text-[14px] font-bold text-[var(--text-primary)] truncate">
                    {selectedOption.tradingClass || selectedOption.symbol}{" "}
                    {language === "zh"
                      ? selectedOption.expiryLabelZh.split(" ")[0]
                      : selectedOption.expiryLabelEn.split(" ")[0]}{" "}
                    {selectedOption.strike.toFixed(1)}{" "}
                    {selectedOption.right === "C" ? t.callWord : t.putWord}
                  </span>
                  <span
                    className={`px-2 py-0.5 font-num text-[11px] font-bold rounded-[4px] shrink-0 ${
                      selectedOption.right === "C"
                        ? "bg-[var(--color-up-soft)] text-[var(--color-up)]"
                        : "bg-[var(--color-down-soft)] text-[var(--color-down)]"
                    }`}
                  >
                    {selectedOption.right === "C" ? "CALL" : "PUT"}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-1.5">
                  <span>{t.daysLeft(selectedOption.dte)}</span>
                  <span className="font-num">
                    Vol {selectedOption.volume.toLocaleString()} · OI{" "}
                    {selectedOption.openInterest.toLocaleString()}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-1.5 mt-3 pt-3 border-t border-[var(--border-hairline)]/60 font-num text-center">
                  <GreekCell
                    label="Delta"
                    value={
                      selectedOption.delta != null
                        ? selectedOption.delta >= 0
                          ? `+${selectedOption.delta.toFixed(2)}`
                          : selectedOption.delta.toFixed(2)
                        : "—"
                    }
                    highlight
                  />
                  <GreekCell
                    label="Gamma"
                    value={selectedOption.gamma != null ? selectedOption.gamma.toFixed(3) : "—"}
                  />
                  <GreekCell
                    label="Theta"
                    value={selectedOption.theta != null ? selectedOption.theta.toFixed(2) : "—"}
                    danger
                  />
                  <GreekCell
                    label="Vega"
                    value={selectedOption.vega != null ? selectedOption.vega.toFixed(2) : "—"}
                  />
                  <GreekCell
                    label="IV"
                    value={selectedOption.iv != null ? `${selectedOption.iv.toFixed(1)}%` : "—"}
                    highlight
                  />
                </div>
              </div>

              {/* Clickable L1 Bid / Ask */}
              <div className="grid grid-cols-2 gap-px border-b border-[var(--border-hairline)] bg-[var(--border-hairline)] shrink-0">
                <button
                  type="button"
                  onClick={() => applyQuickPrice("bid")}
                  className="flex flex-col items-start bg-[var(--bg-panel)] hover:bg-[var(--color-up-soft)] px-3.5 py-2.5 transition-colors cursor-pointer text-left"
                >
                  <div className="flex w-full items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span>{t.bidOne}</span>
                    <span className="font-num">× {selectedOption.bidSize}</span>
                  </div>
                  <span className="font-num text-[15px] font-bold text-[var(--color-up)]">
                    {formatPrice(bid)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => applyQuickPrice("ask")}
                  className="flex flex-col items-end bg-[var(--bg-panel)] hover:bg-[var(--color-down-soft)] px-3.5 py-2.5 transition-colors cursor-pointer text-right"
                >
                  <div className="flex w-full items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span className="font-num">× {selectedOption.askSize}</span>
                    <span>{t.askOne}</span>
                  </div>
                  <span className="font-num text-[15px] font-bold text-[var(--color-down)]">
                    {formatPrice(ask)}
                  </span>
                </button>
              </div>

              {/* Option Order Form */}
              <form
                onSubmit={handleSubmit}
                className="flex flex-1 min-h-0 flex-col justify-between overflow-y-auto terminal-scroll p-4 gap-3.5"
              >
                <div className="flex flex-col gap-3.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSide("BUY");
                        setAwaitingConfirm(false);
                      }}
                      className={`h-9 font-bold text-[13px] border transition-colors cursor-pointer rounded-[6px] ${
                        isBuy
                          ? "bg-[var(--color-up)] border-[var(--color-up)] text-[#04140e]"
                          : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--color-up)]"
                      }`}
                    >
                      {t.buyToOpen}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSide("SELL");
                        setAwaitingConfirm(false);
                      }}
                      className={`h-9 font-bold text-[13px] border transition-colors cursor-pointer rounded-[6px] ${
                        !isBuy
                          ? "bg-[var(--color-down)] border-[var(--color-down)] text-white"
                          : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--color-down)]"
                      }`}
                    >
                      {t.sellToClose}
                    </button>
                  </div>

                  {/* Order Type + TIF Row */}
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)]">
                    <div className="flex items-center gap-4">
                      {(
                        [
                          { id: "LMT", label: t.orderLmt },
                          { id: "MKT", label: t.orderMkt },
                          { id: "STP", label: t.orderStp },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setOrderType(tab.id);
                            setAwaitingConfirm(false);
                          }}
                          className={`pb-2 text-[12px] font-semibold border-b-2 transition-colors cursor-pointer ${
                            orderType === tab.id
                              ? "border-[var(--color-gold)] text-[var(--color-gold)]"
                              : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1 pb-1.5">
                      {(["DAY", "GTC"] as const).map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setTif(item)}
                          className={`px-2 py-0.5 font-num text-[11px] font-bold rounded-[4px] cursor-pointer ${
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

                  {/* Price Input */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="opt-win-price" className="text-[var(--text-muted)]">
                        {orderType === "STP" ? t.stopPriceLabel : t.priceLabel}
                      </label>
                      <span className="text-[var(--text-muted)]">{t.currencyUnit}</span>
                    </div>

                    {orderType !== "MKT" ? (
                      <>
                        <div className="flex items-center">
                          <button
                            type="button"
                            onClick={() => stepPrice(-1)}
                            aria-label="Decrease option price"
                            className="flex h-9 w-9 shrink-0 items-center justify-center border border-r-0 border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-l-[6px]"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            id="opt-win-price"
                            type="number"
                            step={String(optMinTick)}
                            min={String(optMinTick)}
                            value={orderType === "STP" ? stopInput : priceInput}
                            onChange={(e) => {
                              setAwaitingConfirm(false);
                              orderType === "STP"
                                ? setStopInput(e.target.value)
                                : setPriceInput(e.target.value);
                            }}
                            className="h-9 w-full min-w-0 border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-center font-num text-[13px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => stepPrice(1)}
                            aria-label="Increase option price"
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
                        {t.mktPlaceholder} (~{formatPrice(effectivePrice)})
                      </div>
                    )}
                  </div>

                  {/* Contracts Quantity + Quick Presets + Gold Slider */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="opt-win-qty" className="text-[var(--text-muted)]">
                        {t.contractsLabel}
                      </label>
                      <span className="font-num text-[var(--text-secondary)]">
                        {t.contractUnitNoteDynamic(optMultiplier, isFop)}
                      </span>
                    </div>

                    <div className="relative flex items-center">
                      <input
                        id="opt-win-qty"
                        type="number"
                        step="1"
                        min="1"
                        value={qtyInput}
                        onChange={(e) => {
                          setQtyInput(e.target.value);
                          setAwaitingConfirm(false);
                        }}
                        className="h-9 w-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pl-3 pr-10 text-right font-num text-[13px] font-semibold text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-[6px]"
                      />
                      <span className="pointer-events-none absolute right-3 text-[11px] text-[var(--text-muted)]">
                        {t.contractUnit}
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {CONTRACT_PRESETS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => {
                            setQtyInput(String(n));
                            setAwaitingConfirm(false);
                          }}
                          className={`h-7 font-num text-[11px] font-semibold border rounded-[4px] cursor-pointer ${
                            Number(qtyInput) === n
                              ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {n} {t.contractUnit}
                        </button>
                      ))}
                    </div>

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
                            className={`cursor-pointer ${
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
                </div>

                {/* Payoff Summary + Risk Warning + Submit CTA */}
                <div className="flex flex-col gap-2 pt-2.5 border-t border-[var(--border-hairline)]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">{t.estPremium}</span>
                    <span className="font-num text-[13px] font-bold text-[var(--text-primary)]">
                      {formatCurrency(estimatedPremium)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">{t.breakevenLabel}</span>
                    <span className="font-num text-[12px] font-semibold text-[var(--color-gold)]">
                      {breakeven != null ? `$${formatPrice(breakeven)}` : "—"}
                    </span>
                  </div>

                  {readOnlyMode && (
                    <div className="flex items-center gap-1.5 rounded-[5px] border border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] px-2.5 py-1.5 text-[10px] text-[var(--color-gold)]">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span>{t.readOnlyGuardMsg}</span>
                    </div>
                  )}

                  {exceedsRiskCap && (
                    <div className="flex items-center gap-1.5 rounded-[5px] border border-[var(--color-down)]/40 bg-[var(--color-down-soft)] px-2.5 py-1.5 text-[10px] text-[var(--color-down)]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{t.riskCapExceeded(formatCurrency(maxOrderNotional))}</span>
                    </div>
                  )}

                  {awaitingConfirm ? (
                    <div className="flex flex-col gap-1.5 rounded-[5px] border border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)]/50 p-2.5">
                      <div className="text-[10px] font-semibold text-[var(--color-gold)]">
                        {t.confirmOrderTitle} · {tif} · {formatCurrency(estimatedPremium)}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAwaitingConfirm(false)}
                          className="h-8 border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[11px] font-semibold text-[var(--text-primary)] rounded-[5px] cursor-pointer"
                        >
                          {t.confirmOrderBack}
                        </button>
                        <button
                          type="button"
                          disabled={submitting || readOnlyMode}
                          onClick={() => void executeOrder()}
                          className={`h-8 text-[11px] font-bold rounded-[5px] cursor-pointer disabled:opacity-50 ${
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
                        !Number.isFinite(parsedQty) ||
                        parsedQty <= 0 ||
                        exceedsRiskCap
                      }
                      className={`flex h-10 w-full items-center justify-center font-bold tracking-wide text-[12px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed rounded-[5px] ${
                        isBuy
                          ? "bg-[var(--color-up)] hover:bg-[var(--color-up-hover)] text-[#04140e]"
                          : "bg-[var(--color-down)] hover:bg-[var(--color-down-hover)] text-white"
                      }`}
                    >
                      {submitting
                        ? t.submitting
                        : `${isBuy ? t.buyToOpen : t.sellToClose} ${
                            Number.isFinite(parsedQty) ? formatQty(parsedQty) : "0"
                          } ${t.contractUnit} ${selectedOption.tradingClass || selectedOption.symbol} ${selectedOption.strike.toFixed(0)}${selectedOption.right}`}
                    </button>
                  )}
                </div>
              </form>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-center text-[12px] text-[var(--text-muted)]">
              {t.optionSearchNoContract}
            </div>
          )}
        </aside>
      </div>

      <ToastStack />
    </div>
  );
};

interface GreekCellProps {
  label: string;
  value: string;
  highlight?: boolean;
  danger?: boolean;
}

const GreekCell: React.FC<GreekCellProps> = ({ label, value, highlight, danger }) => (
  <div className="flex flex-col rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]/60 py-1.5">
    <span className="text-[10px] text-[var(--text-muted)]">{label}</span>
    <span
      className={`text-[11px] font-bold mt-0.5 ${
        danger
          ? "text-[var(--color-down)]"
          : highlight
            ? "text-[var(--color-gold)]"
            : "text-[var(--text-primary)]"
      }`}
    >
      {value}
    </span>
  </div>
);
