// Live Bitcoin market cache. The backend fetches CoinGecko with caching; this
// module holds the latest result so charts and asset rows render current data.

export type MarketRange = '1D' | '1W' | '1M' | '1Y' | 'ALL';

export interface BtcMarketView {
  priceUsd: number;
  priceCents: number;
  change24hPct: number;
  range: MarketRange;
  rangeChangePct: number;
  series: [number, number][];
  updatedAt: number;
  stale: boolean;
  source: string;
}

let livePriceUsd: number | null = null;
let liveChange24hPct = 0;
let liveUpdatedAt = 0;
let liveStale = false;
let version = 0;
const seriesByRange: Partial<Record<MarketRange, number[]>> = {};
const changeByRange: Partial<Record<MarketRange, number>> = {};
const fetchedAtByRange: Partial<Record<MarketRange, number>> = {};

const listeners = new Set<() => void>();

export function subscribeMarket(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  version += 1;
  listeners.forEach((fn) => fn());
}

export function marketVersion(): number {
  return version;
}

export function setBtcPrice(priceCents: number | null, change24hPct: number, updatedAt: number, stale = false) {
  if (typeof priceCents === 'number' && priceCents > 0) {
    livePriceUsd = priceCents / 100;
    liveChange24hPct = change24hPct || 0;
    liveUpdatedAt = updatedAt || Date.now();
    liveStale = stale;
    emit();
  }
}

export function setBtcMarket(data: BtcMarketView) {
  setBtcPrice(data.priceCents, data.change24hPct, data.updatedAt, data.stale);
  const range = data.range;
  const values = (data.series || []).map(([, price]) => price).filter((p) => Number.isFinite(p) && p > 0);
  if (values.length > 1) {
    seriesByRange[range] = values;
    changeByRange[range] = data.rangeChangePct;
    fetchedAtByRange[range] = Date.now();
    emit();
  }
}

export function liveBtc(): { price: number; change: number; updatedAt: number; stale: boolean } | null {
  if (livePriceUsd === null) return null;
  return { price: livePriceUsd, change: liveChange24hPct, updatedAt: liveUpdatedAt, stale: liveStale };
}

export function liveBtcSeries(range: MarketRange): number[] | null {
  return seriesByRange[range] ?? null;
}

export function liveBtcChange(range: MarketRange): number | null {
  return changeByRange[range] ?? null;
}

export function btcRangeFetchedAt(range: MarketRange): number {
  return fetchedAtByRange[range] || 0;
}
