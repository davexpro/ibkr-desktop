export type BrokerMode = "mock" | "ibkr";
export type Language = "zh" | "en";
export type ThemeMode = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";
export type CenterView = "chart" | "options";
export type TicketAssetMode = "stock" | "option";

export interface BrokerConfig {
  host: string;
  port: number;
  clientId: number;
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
  impliedVol: number;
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
  quantity: number;
  avgCost: number;
  marketPrice: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export type OrderSide = "BUY" | "SELL";
export type OrderType = "LMT" | "MKT" | "STP";
export type OptionRightKind = "C" | "P";

export interface OptionContractSpec {
  expiry: string;
  expiryLabel: string;
  strike: number;
  right: OptionRightKind;
  multiplier: number;
}

export interface OrderRequest {
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  limitPrice: number | null;
  stopPrice: number | null;
  outsideRth: boolean;
  optionContract: OptionContractSpec | null;
}

export interface OpenOrder {
  orderId: number;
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
}

export interface OptionLegQuote {
  contractKey: string;
  symbol: string;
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
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  itm: boolean;
}

export interface OptionChainStrikeRow {
  strike: number;
  call: OptionLegQuote;
  put: OptionLegQuote;
}

export interface OptionChainSnapshot {
  symbol: string;
  underlyingPrice: number;
  iv: number;
  hv: number;
  pcr: number;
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
