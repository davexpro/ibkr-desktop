import React, { useEffect, useRef, useState } from "react";
import {
  dispose,
  init,
  registerOverlay,
  type Chart,
  type DeepPartial,
  type KLineData,
  type Period,
  type Styles,
} from "klinecharts";
import {
  CandlestickChart,
  Clock,
  Crosshair,
  GitCommitHorizontal,
  Minus,
  MoveUpRight,
  RefreshCw,
  SlidersHorizontal,
  Table2,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  formatSignedCurrency,
  formatSignedPct,
  formatTickPrice,
  formatVolume,
} from "../lib/format";
import {
  DEFAULT_INDEX_OPTION_CLASS,
  getDict,
  inferAssetSecType,
  TIMEFRAME_LABELS,
} from "../lib/i18n";
import { isMacOS } from "../lib/tauri";
import { subscribeLiveBarUpdates, useTradingStore } from "../store/useTradingStore";
import type { ResolvedTheme, Timeframe } from "../types/trading";
import { OptionsChainPanel } from "./OptionsChainPanel";

const TIMEFRAMES: { id: Timeframe; period: Period }[] = [
  { id: "1m", period: { type: "minute", span: 1 } },
  { id: "5m", period: { type: "minute", span: 5 } },
  { id: "15m", period: { type: "minute", span: 15 } },
  { id: "1h", period: { type: "hour", span: 1 } },
  { id: "1d", period: { type: "day", span: 1 } },
];

const TIMEFRAME_INTERVAL_MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "1d": 86_400_000,
};

function computeBarCountdown(
  barTimestamp: number | undefined,
  tf: Timeframe,
  nowMs = Date.now()
): string {
  const intervalMs = TIMEFRAME_INTERVAL_MS[tf];
  let elapsedMs: number;
  if (
    barTimestamp != null &&
    Number.isFinite(barTimestamp) &&
    barTimestamp > 0 &&
    nowMs >= barTimestamp &&
    nowMs < barTimestamp + intervalMs
  ) {
    elapsedMs = nowMs - barTimestamp;
  } else {
    elapsedMs = nowMs % intervalMs;
  }

  const totalSecs = Math.max(0, Math.floor((intervalMs - 1 - elapsedMs) / 1000));
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  if (tf === "1d") {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

type DrawToolId =
  | "cursor"
  | "horizontalStraightLine"
  | "segment"
  | "rayLine"
  | "fibonacciLine"
  | "priceChannelLine";

interface TradingRefExtend {
  label: string;
  color: string;
  dashed?: boolean;
}

let overlayRegistered = false;
function ensureTradingOverlayRegistered() {
  if (overlayRegistered) return;
  overlayRegistered = true;
  registerOverlay<TradingRefExtend>({
    name: "tradingRefLine",
    totalStep: 2,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      const coord = coordinates[0];
      if (!coord) return [];
      const ext = overlay.extendData ?? { label: "", color: "#f0b90b", dashed: true };
      const y = coord.y;
      return [
        {
          type: "line",
          attrs: {
            coordinates: [
              { x: 0, y },
              { x: bounding.width, y },
            ],
          },
          styles: {
            style: ext.dashed === false ? "solid" : "dashed",
            color: ext.color,
            size: 1,
            dashedValue: [4, 4],
          },
          ignoreEvent: true,
        },
        {
          type: "text",
          attrs: {
            x: 10,
            y,
            text: ext.label,
            align: "left",
            baseline: "middle",
          },
          styles: {
            style: "fill",
            color: "#ffffff",
            size: 10,
            family: 'ui-monospace, "SF Mono", Menlo, monospace',
            weight: 600,
            backgroundColor: ext.color,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 2,
          },
          ignoreEvent: true,
        },
      ];
    },
  });
}

function buildChartStyles(theme: ResolvedTheme): DeepPartial<Styles> {
  const isDark = theme === "dark";
  const up = isDark ? "#00c087" : "#00996c";
  const down = isDark ? "#f6465d" : "#df2d48";
  const gridColor = isDark ? "#1a1f2c" : "#e5ebf3";
  const borderColor = isDark ? "#222630" : "#d6dde8";
  const textColor = isDark ? "#8d97ab" : "#475569";
  const crossBg = isDark ? "#252c3d" : "#1e293b";

  return {
    grid: {
      show: true,
      horizontal: { show: true, size: 1, color: gridColor, style: "dashed", dashedValue: [2, 3] },
      vertical: { show: true, size: 1, color: gridColor, style: "dashed", dashedValue: [2, 3] },
    },
    candle: {
      type: "candle_solid",
      bar: {
        upColor: up,
        downColor: down,
        noChangeColor: "#888888",
        upBorderColor: up,
        downBorderColor: down,
        noChangeBorderColor: "#888888",
        upWickColor: up,
        downWickColor: down,
        noChangeWickColor: "#888888",
      },
      priceMark: {
        show: true,
        high: { show: true, color: textColor, textSize: 10, textFamily: "ui-monospace, monospace" },
        low: { show: true, color: textColor, textSize: 10, textFamily: "ui-monospace, monospace" },
        last: {
          show: true,
          upColor: up,
          downColor: down,
          noChangeColor: "#888888",
          line: { show: true, style: "dashed", dashedValue: [3, 3], size: 1 },
          text: {
            show: true,
            size: 11,
            family: "ui-monospace, monospace",
            weight: 600,
            color: "#ffffff",
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 2,
          },
          extendTexts: [
            {
              show: true,
              position: "below_price",
              updateInterval: 1000,
              size: 10,
              family: "ui-monospace, monospace",
              weight: 600,
              color: "#ffffff",
              backgroundColor: null,
              paddingLeft: 5,
              paddingRight: 5,
              paddingTop: 1,
              paddingBottom: 2,
              borderRadius: 2,
            },
          ],
        },
      },
      tooltip: {
        showRule: "always",
        showType: "standard",
        title: { show: false, size: 11, family: "ui-monospace, monospace", color: textColor },
        legend: { size: 11, family: "ui-monospace, monospace", color: textColor },
      },
    },
    indicator: {
      bars: [
        {
          upColor: isDark ? "rgba(0, 192, 135, 0.45)" : "rgba(0, 153, 108, 0.42)",
          downColor: isDark ? "rgba(246, 70, 93, 0.45)" : "rgba(223, 45, 72, 0.42)",
          noChangeColor: "rgba(136, 136, 136, 0.4)",
          style: "fill",
        },
      ],
      lines: [
        { color: "#f0b90b", size: 1, style: "solid", smooth: false, dashedValue: [2, 2] },
        { color: "#3b82f6", size: 1, style: "solid", smooth: false, dashedValue: [2, 2] },
        { color: "#a855f7", size: 1, style: "solid", smooth: false, dashedValue: [2, 2] },
      ],
      tooltip: {
        showRule: "always",
        showType: "standard",
        title: { show: true, showName: true, showParams: true, size: 10, color: textColor },
        legend: { size: 10, family: "ui-monospace, monospace", color: textColor },
      },
    },
    xAxis: {
      axisLine: { show: true, color: borderColor, size: 1 },
      tickLine: { show: true, color: borderColor, size: 1, length: 3 },
      tickText: { color: textColor, size: 10, family: "ui-monospace, monospace" },
    },
    yAxis: {
      axisLine: { show: true, color: borderColor, size: 1 },
      tickLine: { show: true, color: borderColor, size: 1, length: 3 },
      tickText: { color: textColor, size: 10, family: "ui-monospace, monospace" },
    },
    separator: {
      size: 1,
      color: borderColor,
      fill: true,
      activeBackgroundColor: "rgba(240, 185, 11, 0.2)",
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, style: "dashed", dashedValue: [3, 3], size: 1, color: "#64748b" },
        text: {
          show: true,
          color: "#ffffff",
          size: 11,
          family: "ui-monospace, monospace",
          backgroundColor: crossBg,
          borderRadius: 2,
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 2,
          paddingBottom: 2,
        },
      },
      vertical: {
        show: true,
        line: { show: true, style: "dashed", dashedValue: [3, 3], size: 1, color: "#64748b" },
        text: {
          show: true,
          color: "#ffffff",
          size: 11,
          family: "ui-monospace, monospace",
          backgroundColor: crossBg,
          borderRadius: 2,
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 2,
          paddingBottom: 2,
        },
      },
    },
  };
}

export const ChartPanel: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const liveBarCallbackRef = useRef<((data: KLineData) => void) | null>(null);
  const [loadingBars, setLoadingBars] = useState(false);
  const [activeDrawTool, setActiveDrawTool] = useState<DrawToolId>("cursor");

  const activeSymbol = useTradingStore((s) => s.activeSymbol);
  const timeframe = useTradingStore((s) => s.timeframe);
  const centerView = useTradingStore((s) => s.centerView);
  const quote = useTradingStore((s) => s.quotes[s.activeSymbol]);
  const optionChain = useTradingStore((s) => s.optionChain);
  const brokerConnected = useTradingStore((s) => s.status.connected);
  const connecting = useTradingStore((s) => s.connecting);
  const connectionRevision = useTradingStore((s) => s.connectionRevision);
  const ibkrConfig = useTradingStore((s) => s.ibkrConfig);
  const indicators = useTradingStore((s) => s.indicators);
  const resolvedTheme = useTradingStore((s) => s.resolvedTheme);
  const language = useTradingStore((s) => s.language);
  const positions = useTradingStore((s) => s.positions);
  const orders = useTradingStore((s) => s.orders);

  const setTimeframe = useTradingStore((s) => s.setTimeframe);
  const setCenterView = useTradingStore((s) => s.setCenterView);
  const openOptionsWindow = useTradingStore((s) => s.openOptionsWindow);
  const openSettingsWindow = useTradingStore((s) => s.openSettingsWindow);
  const connectBroker = useTradingStore((s) => s.connectBroker);
  const toggleIndicator = useTradingStore((s) => s.toggleIndicator);
  const fetchBars = useTradingStore((s) => s.fetchBars);

  const t = getDict(language);
  const mac = isMacOS();

  const activeSymbolRef = useRef(activeSymbol);
  const timeframeRef = useRef(timeframe);
  const lastChartKeyRef = useRef<string>("");
  activeSymbolRef.current = activeSymbol;
  timeframeRef.current = timeframe;

  // 1) Mount & dispose KLineChart once (keep alive hidden when viewing Options Chain for instant switching!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    ensureTradingOverlayRegistered();
    const chart = init(el, {
      styles: buildChartStyles(useTradingStore.getState().resolvedTheme),
      formatter: {
        formatExtendText: ({ type, data, index }) => {
          if (type === "last_price" && index === 0) {
            return computeBarCountdown(data?.timestamp, timeframeRef.current);
          }
          return "";
        },
      },
    });
    if (!chart) return;
    chartRef.current = chart;

    chart.setDataLoader({
      getBars: async ({ type, callback }) => {
        if (type !== "init" && type !== "update") {
          callback([], false);
          return;
        }
        setLoadingBars(true);
        try {
          const bars = await useTradingStore
            .getState()
            .fetchBars(activeSymbolRef.current, timeframeRef.current);
          const klineData: KLineData[] = bars.map((b) => ({
            timestamp: b.timestamp,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
          }));
          callback(klineData, false);
        } finally {
          setLoadingBars(false);
        }
      },
      subscribeBar: ({ callback }) => {
        liveBarCallbackRef.current = callback;
      },
      unsubscribeBar: () => {
        liveBarCallbackRef.current = null;
      },
    });

    const initialInd = useTradingStore.getState().indicators;
    if (initialInd.ma) {
      chart.createIndicator({ name: "MA", paneId: "candle_pane", calcParams: [7, 25, 99] }, true);
    }
    if (initialInd.vol) {
      chart.createIndicator({ name: "VOL" });
    }

    const resizeObserver = new ResizeObserver(() => {
      chart.resize();
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      liveBarCallbackRef.current = null;
      dispose(el);
      chartRef.current = null;
    };
  }, []);

  // Resize when returning to chart tab
  useEffect(() => {
    if (centerView === "chart") {
      window.requestAnimationFrame(() => chartRef.current?.resize());
    }
  }, [centerView]);

  // 2) Live bar stream updates without React rerender
  useEffect(() => {
    return subscribeLiveBarUpdates((event) => {
      if (
        event.symbol === activeSymbolRef.current &&
        event.timeframe === timeframeRef.current &&
        liveBarCallbackRef.current
      ) {
        liveBarCallbackRef.current({
          timestamp: event.bar.timestamp,
          open: event.bar.open,
          high: event.bar.high,
          low: event.bar.low,
          close: event.bar.close,
          volume: event.bar.volume,
        });
      }
    });
  }, []);

  // 3) Reload bars whenever symbol, timeframe, or IBKR connection state changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const tfObj = TIMEFRAMES.find((tf) => tf.id === timeframe) ?? TIMEFRAMES[1];
    const key = `${activeSymbol}:${timeframe}`;
    const symbolOrTfChanged = lastChartKeyRef.current !== key;
    lastChartKeyRef.current = key;

    if (symbolOrTfChanged) {
      chart.setSymbol({
        ticker: activeSymbol,
        pricePrecision: 2,
        volumePrecision: 0,
      });
      chart.setPeriod(tfObj.period);
    } else {
      // Explicitly resetData when brokerConnected / connectionRevision changes on the same symbol+tf,
      // because KLineChart v10 skips getBars when ticker & period are unchanged.
      chart.resetData();
    }
  }, [activeSymbol, timeframe, brokerConnected, connectionRevision]);

  // 4) Sync MA / VOL indicators
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const existingMa = chart.getIndicators({ name: "MA", paneId: "candle_pane" });
    if (indicators.ma && existingMa.length === 0) {
      chart.createIndicator({ name: "MA", paneId: "candle_pane", calcParams: [7, 25, 99] }, true);
    } else if (!indicators.ma && existingMa.length > 0) {
      chart.removeIndicator({ name: "MA", paneId: "candle_pane" });
    }

    const existingVol = chart.getIndicators({ name: "VOL" });
    if (indicators.vol && existingVol.length === 0) {
      chart.createIndicator({ name: "VOL" });
    } else if (!indicators.vol && existingVol.length > 0) {
      chart.removeIndicator({ name: "VOL" });
    }
  }, [indicators.ma, indicators.vol]);

  // 5) Re-theme chart canvas
  useEffect(() => {
    chartRef.current?.setStyles(buildChartStyles(resolvedTheme));
  }, [resolvedTheme]);

  // 6) Sync localized Position Avg Cost & Pending Order Reference Lines
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    chart.removeOverlay({ groupId: "trading-refs" });
    const dataList = chart.getDataList();
    const anchorTs = dataList.length > 0 ? dataList[dataList.length - 1].timestamp : Date.now();

    const pos = positions.find(
      (p) => !p.isOption && p.symbol === activeSymbol && Math.abs(p.quantity) > 1e-6
    );
    if (pos && pos.avgCost > 0) {
      chart.createOverlay({
        name: "tradingRefLine",
        groupId: "trading-refs",
        paneId: "candle_pane",
        lock: true,
        points: [{ timestamp: anchorTs, value: pos.avgCost }],
        extendData: {
          label: `${t.avgCostLine} ${formatTickPrice(pos.avgCost, pos.minTick)}`,
          color: resolvedTheme === "dark" ? "#d49b00" : "#b87400",
          dashed: true,
        } satisfies TradingRefExtend,
      });
    }

    const activeOrders = orders.filter(
      (o) =>
        !o.isOption &&
        o.symbol === activeSymbol &&
        (o.limitPrice != null || o.stopPrice != null) &&
        (o.status === "Submitted" || o.status === "PreSubmitted")
    );

    for (const ord of activeOrders) {
      const px = ord.limitPrice ?? ord.stopPrice ?? 0;
      if (px <= 0) continue;
      const isBracketChild = (ord.parentId ?? 0) > 0;
      const prefix = isBracketChild
        ? ord.orderType === "LMT"
          ? t.takeProfitLine
          : t.stopLossLine
        : ord.orderType === "TRAIL"
          ? t.trailLine
          : ord.orderType === "STP"
            ? t.stopLine
            : ord.side === "BUY"
              ? t.limitBuyLine
              : t.limitSellLine;
      const lineColor = isBracketChild
        ? ord.orderType === "LMT"
          ? "#00c087"
          : "#f6465d"
        : ord.orderType === "TRAIL"
          ? "#f59e0b"
          : ord.side === "BUY"
            ? "#2563eb"
            : "#e53e56";
      chart.createOverlay({
        name: "tradingRefLine",
        groupId: "trading-refs",
        paneId: "candle_pane",
        lock: true,
        points: [{ timestamp: anchorTs, value: px }],
        extendData: {
          label: `${prefix} ${formatTickPrice(px, ord.minTick)}`,
          color: lineColor,
          dashed: true,
        } satisfies TradingRefExtend,
      });
    }
  }, [activeSymbol, positions, orders, resolvedTheme, loadingBars, language, t]);

  const handleSelectDrawTool = (tool: DrawToolId) => {
    setActiveDrawTool(tool);
    if (tool === "cursor" || !chartRef.current) return;
    chartRef.current.createOverlay({
      name: tool,
      groupId: "user-drawings",
      onDrawEnd: () => setActiveDrawTool("cursor"),
    });
  };

  const handleClearDrawings = () => {
    chartRef.current?.removeOverlay({ groupId: "user-drawings" });
    setActiveDrawTool("cursor");
  };

  const handleManualReload = async () => {
    const chart = chartRef.current;
    if (!chart) return;
    setLoadingBars(true);
    try {
      await fetchBars(activeSymbol, timeframe);
      chart.resetData();
    } finally {
      setLoadingBars(false);
    }
  };

  const change = quote?.change ?? 0;
  const isUp = change > 0;
  const isDown = change < 0;
  const priceColor = isUp
    ? "text-[var(--color-up)]"
    : isDown
      ? "text-[var(--color-down)]"
      : "text-[var(--text-primary)]";

  const drawTools: { id: DrawToolId; icon: React.ReactNode; label: string }[] = [
    { id: "cursor", icon: <Crosshair className="h-3.5 w-3.5" />, label: "十字星" },
    { id: "horizontalStraightLine", icon: <Minus className="h-3.5 w-3.5" />, label: "水平线" },
    { id: "segment", icon: <TrendingUp className="h-3.5 w-3.5" />, label: "趋势线段" },
    { id: "rayLine", icon: <MoveUpRight className="h-3.5 w-3.5" />, label: "射线" },
    { id: "fibonacciLine", icon: <SlidersHorizontal className="h-3.5 w-3.5" />, label: "斐波那契" },
    { id: "priceChannelLine", icon: <GitCommitHorizontal className="h-3.5 w-3.5" />, label: "价格通道" },
  ];

  const activePos = positions.find((p) => !p.isOption && p.symbol === activeSymbol);
  const activeSecType = inferAssetSecType(activeSymbol, quote?.secType || activePos?.secType);
  const activeMinTick = quote?.minTick || activePos?.minTick || (activeSecType === "FUT" ? 0.25 : 0.01);
  const activeMultiplier = quote?.multiplier || activePos?.multiplier || 1;
  const assetBadgeLabel =
    activeSecType === "FUT"
      ? t.usFuture
      : activeSecType === "IND"
        ? t.usIndex
        : t.usEquity;
  const assetBadgeClass =
    activeSecType === "IND"
      ? "bg-sky-500/15 text-sky-400 border border-sky-500/35"
      : activeSecType === "FUT"
        ? "bg-[var(--color-up-soft)] text-[var(--color-up)] border border-[var(--color-up)]/35"
        : "bg-[var(--color-gold-soft)] text-[var(--color-gold)]";
  const optionBtnBadge =
    activeSecType === "IND"
      ? DEFAULT_INDEX_OPTION_CLASS[activeSymbol] || t.tQuoteBadge
      : activeSecType === "FUT"
        ? "FOP"
        : t.tQuoteBadge;
  const sessionText =
    activeSecType === "FUT"
      ? t.sessionGlobex
      : activeSecType === "IND"
        ? t.sessionIndex
        : t.sessionRegular;

  return (
    <section className="flex flex-1 min-w-0 flex-col bg-[var(--bg-canvas)] overflow-hidden">
      {/* Instrument KPI Header Bar + K线图表 / 期权链 [T型] Primary Switcher */}
      <div className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 gap-3">
        <div className="flex items-center gap-4 min-w-0 overflow-hidden">
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-num text-[15px] font-bold tracking-tight text-[var(--text-primary)]">
              {activeSymbol}
            </span>
            <span className={`px-2 py-0.5 text-[11px] font-medium rounded-[4px] ${assetBadgeClass}`}>
              {assetBadgeLabel}
            </span>
            {activeSecType === "FUT" && (
              <span className="hidden xl:inline font-num px-1.5 py-0.5 text-[10px] font-semibold bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-secondary)] rounded-[4px]">
                ×{activeMultiplier} · Tick {activeMinTick}
              </span>
            )}
          </div>

          <div className="flex items-baseline gap-2 shrink-0">
            <span className={`font-num text-[16px] font-bold ${priceColor}`}>
              {formatTickPrice(quote?.last, activeMinTick)}
            </span>
            <span className={`font-num text-[12px] font-medium ${priceColor}`}>
              {quote
                ? `${formatSignedCurrency(quote.change)} (${formatSignedPct(quote.changePct)})`
                : "—"}
            </span>
          </div>

          {/* KPI Micro Metrics */}
          <div className="hidden lg:flex items-center gap-4 text-[11px] overflow-hidden">
            {centerView === "chart" ? (
              <>
                <KpiPair label={t.prevClose} value={formatTickPrice(quote?.prevClose, activeMinTick)} />
                <KpiPair label={t.dayHigh} value={formatTickPrice(quote?.dayHigh, activeMinTick)} />
                <KpiPair label={t.dayLow} value={formatTickPrice(quote?.dayLow, activeMinTick)} />
                <KpiPair label={t.volume} value={formatVolume(quote?.volume)} />
              </>
            ) : (
              <>
                <KpiPair
                  label={t.histVol}
                  value={optionChain?.hv != null ? `${optionChain.hv.toFixed(1)}%` : "—"}
                />
                <KpiPair
                  label={t.pcr}
                  value={optionChain?.pcr != null ? optionChain.pcr.toFixed(2) : "—"}
                />
              </>
            )}
            <KpiPair
              label={t.impliedVol}
              value={quote?.impliedVol != null ? `${quote.impliedVol.toFixed(1)}%` : "—"}
              valueClass="text-[var(--color-gold)]"
            />
            <KpiPair
              label={t.sessionLabel}
              value={sessionText}
              valueClass="text-[var(--color-up)]"
              className="hidden 2xl:flex"
            />
          </div>
        </div>

        {/* Prominent View Switcher: K线图表 | 期权链 [T型 / SPXW / FOP] */}
        <div className="flex items-center border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-[6px] p-0.5 gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setCenterView("chart")}
            className={`flex items-center gap-1.5 px-3 h-8 text-[12px] font-semibold transition-colors cursor-pointer rounded-[4px] whitespace-nowrap ${
              centerView === "chart"
                ? "bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent"
            }`}
          >
            <CandlestickChart className="h-3.5 w-3.5 text-[var(--color-gold)]" />
            <span>{t.viewChart}</span>
          </button>
          <button
            type="button"
            onClick={() => void openOptionsWindow(activeSymbol)}
            title={`${t.optionsModalTitle} (${mac ? "⌘O" : "Ctrl+O"})`}
            className="flex items-center gap-1.5 px-3 h-8 text-[12px] font-semibold transition-colors cursor-pointer rounded-[4px] whitespace-nowrap text-[var(--color-gold)] hover:bg-[var(--color-gold-soft)] border border-transparent"
          >
            <Table2 className="h-3.5 w-3.5" />
            <span>{t.viewOptions}</span>
            <span className="px-1.5 py-0.25 text-[10px] rounded-xs font-bold bg-[var(--color-gold-soft)] text-[var(--color-gold)]">
              {optionBtnBadge}
            </span>
          </button>
        </div>
      </div>

      {/* Sub-view 1: K-Line Chart with Toolbar + 44px Left Drawing Rail */}
      <div
        className={`flex-1 min-h-0 flex-col overflow-hidden ${
          centerView === "chart" ? "flex" : "hidden"
        }`}
      >
        {/* Chart Timeframe & Indicator Bar */}
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-panel)]/80 px-3.5 gap-2">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => setTimeframe(tf.id)}
                  className={`px-2.5 h-7 text-[12px] font-semibold transition-colors cursor-pointer rounded-[4px] ${
                    timeframe === tf.id
                      ? "bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/50"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  {TIMEFRAME_LABELS[tf.id][language]}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[var(--border-hairline)] mx-1" />

            <button
              type="button"
              onClick={() => toggleIndicator("ma")}
              className={`px-2.5 h-7 text-[12px] font-semibold border transition-colors cursor-pointer rounded-[4px] ${
                indicators.ma
                  ? "border-[var(--color-gold)]/50 bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              }`}
            >
              {t.indMa}
            </button>
            <button
              type="button"
              onClick={() => toggleIndicator("vol")}
              className={`px-2.5 h-7 text-[12px] font-semibold border transition-colors cursor-pointer rounded-[4px] ${
                indicators.vol
                  ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] bg-transparent text-[var(--text-muted)]"
              }`}
            >
              {t.indVol}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden xl:inline font-num text-[11px] text-[var(--text-muted)]">
              <span className="text-[#f0b90b]">MA(7)</span>{" "}
              <span className="text-[#3b82f6] ml-2">MA(25)</span>{" "}
              <span className="text-[#a855f7] ml-2">MA(99)</span>
            </span>
            <BarCountdownBadge timeframe={timeframe} title={t.barCountdownTip} />
            <button
              type="button"
              onClick={handleManualReload}
              title={t.refreshSnapshot}
              className="flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer rounded-[4px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingBars ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Body: 44px Left Drawing Rail + KLineChart Canvas */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="flex w-11 shrink-0 flex-col items-center justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] py-2">
            <div className="flex flex-col items-center gap-1.5">
              {drawTools.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  title={tool.label}
                  onClick={() => handleSelectDrawTool(tool.id)}
                  className={`flex h-8 w-8 items-center justify-center rounded-[5px] transition-colors cursor-pointer ${
                    activeDrawTool === tool.id
                      ? "bg-[var(--color-gold-soft)] text-[var(--color-gold)] border border-[var(--color-gold)]/50"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  {tool.icon}
                </button>
              ))}
            </div>

            <button
              type="button"
              title={t.clearDrawings}
              onClick={handleClearDrawings}
              className="flex h-8 w-8 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--color-down-soft)] hover:text-[var(--color-down)] transition-colors cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>

          <div className="relative flex-1 min-w-0 min-h-0 bg-[var(--bg-canvas)]">
            <div ref={containerRef} className="h-full w-full" />
            {loadingBars && (
              <div className="pointer-events-none absolute top-2 right-16 px-2 py-0.5 text-[10px] font-num bg-[var(--bg-panel)]/90 border border-[var(--border-hairline)] text-[var(--text-secondary)] rounded-xs">
                {t.loadingBars}
              </div>
            )}
            {!brokerConnected && (
              <div className="absolute inset-0 flex items-center justify-center bg-[var(--bg-canvas)]/75 backdrop-blur-[1px]">
                <div className="flex flex-col items-center gap-3 max-w-sm text-center rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-6 py-5 shadow-xl">
                  <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                    {connecting ? t.connecting : t.chartOfflineTitle}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] m-0 leading-relaxed">
                    {t.chartOfflineDesc}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={connecting}
                      onClick={() => void connectBroker(ibkrConfig)}
                      className="h-8 px-4 rounded-[5px] bg-[var(--color-gold)] text-[var(--color-gold-ink)] text-[11px] font-bold cursor-pointer hover:brightness-110 disabled:opacity-50 font-num"
                    >
                      {connecting
                        ? t.connecting
                        : `${t.connectIbkr} (${ibkrConfig.host}:${ibkrConfig.port})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSettingsWindow()}
                      className="h-8 px-3 rounded-[5px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      {t.openGatewaySettings}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sub-view 2: Full T-Shaped Options Chain */}
      {centerView === "options" && <OptionsChainPanel />}
    </section>
  );
};

const BarCountdownBadge: React.FC<{ timeframe: Timeframe; title: string }> = React.memo(
  ({ timeframe, title }) => {
    const [text, setText] = useState(() => computeBarCountdown(undefined, timeframe));

    useEffect(() => {
      setText(computeBarCountdown(undefined, timeframe));
      const id = window.setInterval(() => {
        setText(computeBarCountdown(undefined, timeframe));
      }, 1000);
      return () => window.clearInterval(id);
    }, [timeframe]);

    return (
      <div
        title={title}
        className="flex items-center gap-1.5 h-7 px-2.5 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[4px] font-num text-[11px] font-semibold text-[var(--color-gold)] select-none"
      >
        <Clock className="h-3 w-3 shrink-0 opacity-85" />
        <span>{text}</span>
      </div>
    );
  }
);

interface KpiPairProps {
  label: string;
  value: string;
  valueClass?: string;
  className?: string;
}

const KpiPair: React.FC<KpiPairProps> = ({
  label,
  value,
  valueClass = "text-[var(--text-primary)]",
  className = "flex",
}) => (
  <div className={`${className} flex-col leading-snug shrink-0`}>
    <span className="text-[10px] text-[var(--text-muted)]">{label}</span>
    <span className={`font-num text-[12px] font-semibold ${valueClass}`}>{value}</span>
  </div>
);
