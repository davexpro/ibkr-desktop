export type BrokerMode = "ibkr";
export type Language = "zh" | "en";
export type ThemeMode = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";
export type CenterView = "chart" | "options";
export type TicketAssetMode = "stock" | "option";
export type TimeInForceKind = "DAY" | "GTC";
export type MarketDataMode = "delayed_frozen" | "realtime";

export interface BrokerConfig {
  host: string;
  port: number;
  clientId: number;
}

export interface GatewayProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  clientId: number;
  isLive: boolean;
}

export interface AppPreferences {
  language: Language;
  themeMode: ThemeMode;
  watchlistCollapsed: boolean;
  activeSymbol: string;
  timeframe: Timeframe;
  watchlistWidth: number;
  orderTicketWidth: number;
  bottomPanelHeight: number;
  marginCardHeight: number;
  defaultOrderQty: number;
  defaultTif: TimeInForceKind;
  defaultOutsideRth: boolean;
  confirmBeforeOrder: boolean;
  maxOrderNotional: number;
  marketDataMode: MarketDataMode;
  showMacroBar: boolean;
  readOnlyMode: boolean;
}

export interface StorageInfo {
  dbPath: string;
  watchlistCount: number;
  settingsCount: number;
}

export interface SymbolSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  hasOptions: boolean;
}

export interface BrokerStatus {
  connected: boolean;
  mode: BrokerMode;
  host: string;
  port: number;
  clientId: number;
  message: string;
}

export type Timeframe = "1m" | "5m" | "15m" | "1h" | "1d";

export interface Quote {
  symbol: string;
  last: number;
  prevClose: number;
  dayHigh: number;
  dayLow: number;
  change: number;
  changePct: number;
  bid: number;
  bidSize: number;
  ask: number;
  askSize: number;
  volume: number;
  turnover: number;
  impliedVol: number | null;
  secType?: string;
  multiplier?: number;
  minTick?: number;
  session: string;
  timestamp: number;
}

export interface MacroTicker {
  symbol: string;
  labelZh: string;
  labelEn: string;
  price: number;
  change: number;
  changePct: number;
  isVolatility: boolean;
  isYield: boolean;
}

export interface Bar {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BarEvent {
  symbol: string;
  timeframe: Timeframe;
  bar: Bar;
}

export interface AccountSummary {
  accountId: string;
  isLive: boolean;
  netLiq: number;
  buyingPower: number;
  cash: number;
  maintMargin: number;
  excessLiquidity: number;
  marginRatioPct: number;
  dailyPnl: number;
  unrealizedPnl: number;
  realizedPnl: number;
  currency: string;
}

export interface Position {
  symbol: string;
  displaySymbol: string;
  isOption: boolean;
  contractId?: number;
  secType?: string;
  multiplier?: number;
  minTick?: number;
  quantity: number;
  avgCost: number;
  marketPrice: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export type OrderSide = "BUY" | "SELL";
export type OrderType = "LMT" | "MKT" | "STP" | "TRAIL";
export type OptionRightKind = "C" | "P";

export interface OptionContractSpec {
  expiry: string;
  expiryLabel: string;
  strike: number;
  right: OptionRightKind;
  multiplier: number;
  tradingClass?: string;
  exchange?: string;
  isFuturesOption?: boolean;
}

export interface OrderRequest {
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  limitPrice: number | null;
  stopPrice: number | null;
  tif: TimeInForceKind;
  outsideRth: boolean;
  optionContract: OptionContractSpec | null;
  contractId?: number | null;
  estimatedPrice?: number | null;
  trailingAmount?: number | null;
  trailingPercent?: number | null;
  takeProfitPrice?: number | null;
  stopLossPrice?: number | null;
}

export interface ModifyOrderRequest {
  orderId: number;
  quantity: number;
  limitPrice: number | null;
  stopPrice: number | null;
  tif: TimeInForceKind;
  outsideRth: boolean;
}

export interface OpenOrder {
  orderId: number;
  parentId?: number;
  symbol: string;
  contractLabel: string;
  isOption: boolean;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  filled: number;
  remaining: number;
  limitPrice: number | null;
  stopPrice: number | null;
  avgFillPrice: number | null;
  trailingAmount?: number | null;
  trailingPercent?: number | null;
  minTick?: number;
  ocaGroup?: string;
  tif: TimeInForceKind;
  outsideRth: boolean;
  status: string;
  timestamp: number;
}

export interface AccountSnapshot {
  account: AccountSummary;
  positions: Position[];
  openOrders: OpenOrder[];
}

export interface OptionExpiryInfo {
  expiry: string;
  labelZh: string;
  labelEn: string;
  dte: number;
  isMonthly: boolean;
  tradingClass?: string;
}

export interface OptionLegQuote {
  contractKey: string;
  symbol: string;
  tradingClass?: string;
  exchange?: string;
  isFuturesOption?: boolean;
  multiplier?: number;
  expiry: string;
  expiryLabelZh: string;
  expiryLabelEn: string;
  dte: number;
  strike: number;
  right: OptionRightKind;
  last: number;
  bid: number;
  ask: number;
  bidSize: number;
  askSize: number;
  volume: number;
  openInterest: number;
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  itm: boolean;
}

export interface OptionChainStrikeRow {
  strike: number;
  call: OptionLegQuote;
  put: OptionLegQuote;
}

export interface OptionChainSnapshot {
  symbol: string;
  secType?: string;
  tradingClass?: string;
  multiplier?: number;
  isFuturesOption?: boolean;
  underlyingPrice: number;
  iv: number | null;
  hv: number | null;
  pcr: number | null;
  expiries: OptionExpiryInfo[];
  selectedExpiry: string;
  rows: OptionChainStrikeRow[];
}

export type LogLevel = "info" | "success" | "warn" | "error";

export interface SystemLog {
  id: string;
  timestamp: number;
  level: LogLevel;
  source: string;
  message: string;
}

export interface ToastItem {
  id: string;
  level: LogLevel;
  title: string;
  detail?: string;
}
