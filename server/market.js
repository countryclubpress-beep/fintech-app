// CoinGecko-backed Bitcoin market data with D1 caching and stale fallback.

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
const PRICE_TTL_MS = 60_000;
const SERIES_TTL_MS = 300_000;

const RANGE_DAYS = {
  '1D': 1,
  '1W': 7,
  '1M': 30,
  '1Y': 365,
  ALL: 'max',
};

async function readCache(db, key) {
  try {
    const row = await db.prepare('SELECT value, updated_at, expires_at FROM market_cache WHERE key = ?').bind(key).first();
    if (!row) return null;
    const value = JSON.parse(row.value);
    return { value, updatedAt: row.updated_at, expiresAt: row.expires_at, stale: Date.now() > row.expires_at };
  } catch {
    return null;
  }
}

async function writeCache(db, key, value, ttlMs) {
  const now = Date.now();
  try {
    await db
      .prepare('INSERT OR REPLACE INTO market_cache (key, value, updated_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(key, JSON.stringify(value), now, now + ttlMs)
      .run();
  } catch {
    // Cache writes are best effort.
  }
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getBtcPrice(env) {
  const db = env.DB;
  const cacheKey = 'btc:price';
  const cached = await readCache(db, cacheKey);
  if (cached && !cached.stale) {
    return { ...cached.value, updatedAt: cached.updatedAt, stale: false, source: 'coingecko' };
  }
  const data = await fetchJson(`${COINGECKO_BASE}/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true`);
  if (data?.bitcoin?.usd) {
    const priceUsd = Number(data.bitcoin.usd);
    const change24hPct = Number(data.bitcoin.usd_24h_change || 0);
    const value = { priceUsd, priceCents: Math.round(priceUsd * 100), change24hPct };
    await writeCache(db, cacheKey, value, PRICE_TTL_MS);
    return { ...value, updatedAt: Date.now(), stale: false, source: 'coingecko' };
  }
  if (cached) {
    return { ...cached.value, updatedAt: cached.updatedAt, stale: true, source: 'coingecko' };
  }
  return null;
}

export async function getBtcMarket(env, range) {
  const normalized = Object.prototype.hasOwnProperty.call(RANGE_DAYS, range) ? range : '1D';
  const days = RANGE_DAYS[normalized];

  const price = await getBtcPrice(env);
  if (!price) return null;

  const cacheKey = `btc:series:${normalized}`;
  const cached = await readCache(env.DB, cacheKey);
  let series = cached?.value?.series || null;
  let rangeChangePct = cached?.value?.rangeChangePct ?? price.change24hPct;

  if (!series || cached?.stale) {
    const data = await fetchJson(
      `${COINGECKO_BASE}/coins/bitcoin/market_chart?vs_currency=usd&days=${days}`,
    );
    if (data?.prices?.length) {
      series = data.prices.map(([ts, p]) => [Number(ts), Number(p)]);
      const first = series[0][1];
      const last = series[series.length - 1][1];
      rangeChangePct = first ? ((last - first) / first) * 100 : price.change24hPct;
      await writeCache(env.DB, cacheKey, { series, rangeChangePct }, SERIES_TTL_MS);
    } else if (!series && cached) {
      series = cached.value.series;
      rangeChangePct = cached.value.rangeChangePct;
    }
  }

  if (!series || series.length < 2) {
    // Fallback: flat series around current price.
    const now = Date.now();
    series = [
      [now - 3600_000, price.priceUsd],
      [now, price.priceUsd],
    ];
    rangeChangePct = price.change24hPct;
  }

  return {
    priceUsd: price.priceUsd,
    priceCents: price.priceCents,
    change24hPct: price.change24hPct,
    range: normalized,
    rangeChangePct,
    series,
    updatedAt: price.updatedAt || Date.now(),
    stale: Boolean(price.stale) || Boolean(cached?.stale),
    source: 'coingecko',
  };
}
