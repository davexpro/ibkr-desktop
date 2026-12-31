export function formatPrice(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) {
    return "—";
  }
  return value.toFixed(decimals);
}

export function getTickDecimals(minTick?: number): number {
  const tick = minTick && Number.isFinite(minTick) && minTick > 1e-9 ? minTick : 0.01;
  const s = tick.toFixed(6).replace(/0+$/, "");
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : Math.min(6, s.length - dot - 1);
}

export function snapToTick(price: number, minTick?: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  const tick = minTick && Number.isFinite(minTick) && minTick > 1e-9 ? minTick : 0.01;
  const steps = Math.max(1, Math.round(price / tick));
  const decimals = getTickDecimals(tick);
  return Number((steps * tick).toFixed(decimals));
}

export function formatTickPrice(value: number | null | undefined, minTick?: number): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) {
    return "—";
  }
  const decimals = Math.max(2, getTickDecimals(minTick));
  return value.toFixed(decimals);
}

export function formatCurrency(value: number | null | undefined, compact = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  if (compact && Math.abs(value) >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(2)}M`;
  }
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatSignedCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

export function formatQty(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return Number.isInteger(value) ? value.toLocaleString("en-US") : value.toFixed(2);
}

export function formatVolume(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return "—";
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return Math.round(value).toString();
}

export function formatClock(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
