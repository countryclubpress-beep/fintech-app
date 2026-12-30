import type {
  AssetDef,
  BankAccount,
  Contact,
  Holding,
  Holdings,
  State,
  Transaction,
  WithdrawalStatus,
} from './types';
import { liveBtc, liveBtcChange, liveBtcSeries } from './market';

export const STORAGE_KEY = 'cash-app-clone-state-v1';

export const BANK: BankAccount = {
  name: 'Chase',
  type: 'Checking',
  last4: '4821',
  color: '#117ACA',
};

export const PROFILE_COLOR = '#00A86B';

/** Identifier of the simulated linked bank destination for withdrawals. */
export const BANK_DESTINATION_ID = `bank_${BANK.name.toLowerCase()}_${BANK.type.toLowerCase()}_${BANK.last4}`;

/** Simulated Cash App account suffix shown next to the balance. */
export const CASH_ACCT_LAST4 = '4465';

export const CONTACTS: Contact[] = [
  { id: 'c1', name: 'Maya Chen', cashtag: 'mayachen', color: '#1F8A70' },
  { id: 'c2', name: 'Sam Rivera', cashtag: 'samrivera', color: '#C0562B' },
  { id: 'c3', name: 'Alex Park', cashtag: 'alexpark', color: '#5B5BD6' },
  { id: 'c4', name: 'Priya Shah', cashtag: 'priyashah', color: '#A63D7A' },
  { id: 'c5', name: 'Noah Williams', cashtag: 'noahw', color: '#2B6CB0' },
  { id: 'c6', name: 'Emma Lopez', cashtag: 'emmalopez', color: '#8A6D1F' },
];

export const BTC: AssetDef = {
  symbol: 'BTC',
  name: 'Bitcoin',
  price: 108420,
  change: 2.41,
  kind: 'bitcoin',
  badge: '₿',
  bg: '#F7931A',
  fg: '#ffffff',
  about:
    'Bitcoin is a decentralized digital currency. You can buy, sell, and hold it directly here at the current market price.',
};

export const STOCKS: AssetDef[] = [
  {
    symbol: 'AAPL',
    name: 'Apple',
    price: 228.42,
    change: 0.84,
    kind: 'stock',
    badge: 'AAPL',
    bg: '#F2F2F7',
    fg: '#111114',
    about: 'Apple designs consumer electronics, software, and services.',
  },
  {
    symbol: 'TSLA',
    name: 'Tesla',
    price: 352.1,
    change: -1.32,
    kind: 'stock',
    badge: 'TSLA',
    bg: '#E82127',
    fg: '#ffffff',
    about: 'Tesla builds electric vehicles, batteries, and energy products.',
  },
  {
    symbol: 'NVDA',
    name: 'Nvidia',
    price: 141.75,
    change: 3.12,
    kind: 'stock',
    badge: 'NVDA',
    bg: '#76B900',
    fg: '#0b1a00',
    about: 'Nvidia designs graphics processors and accelerated computing chips.',
  },
  {
    symbol: 'AMZN',
    name: 'Amazon',
    price: 214.3,
    change: 0.45,
    kind: 'stock',
    badge: 'AMZN',
    bg: '#FF9900',
    fg: '#111114',
    about: 'Amazon runs e-commerce, cloud computing, and digital streaming businesses.',
  },
  {
    symbol: 'NFLX',
    name: 'Netflix',
    price: 912.45,
    change: -0.28,
    kind: 'stock',
    badge: 'NFLX',
    bg: '#E50914',
    fg: '#ffffff',
    about: 'Netflix is a streaming service for films, series, and games.',
  },
  {
    symbol: 'SPOT',
    name: 'Spotify',
    price: 482.6,
    change: 1.18,
    kind: 'stock',
    badge: 'SPOT',
    bg: '#1DB954',
    fg: '#062b12',
    about: 'Spotify is an audio streaming service for music and podcasts.',
  },
];

export const ALL_ASSETS: AssetDef[] = [BTC, ...STOCKS];

export const ASSETS: Record<string, AssetDef> = Object.fromEntries(
  ALL_ASSETS.map((asset) => [asset.symbol, asset]),
);

export function getAsset(symbol: string): AssetDef {
  const asset = ASSETS[symbol] ?? STOCKS[0];
  if (asset.kind === 'bitcoin') {
    const live = liveBtc();
    if (live) return { ...asset, price: live.price, change: live.change };
  }
  return asset;
}

export const WITHDRAWAL_STATUS_LABEL: Record<WithdrawalStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
  reversed: 'Reversed',
  cancelled: 'Cancelled',
};

export function isActiveWithdrawal(status: WithdrawalStatus): boolean {
  return status === 'pending' || status === 'processing';
}

const AVATAR_PALETTE = [
  '#1F8A70',
  '#C0562B',
  '#5B5BD6',
  '#A63D7A',
  '#2B6CB0',
  '#8A6D1F',
  '#0F766E',
  '#BE3A5A',
];

export function cleanTag(tag: string): string {
  return tag.trim().replace(/^\$/, '').toLowerCase();
}

export function colorForTag(tag: string): string {
  const t = cleanTag(tag);
  const contact = CONTACTS.find((c) => c.cashtag === t);
  if (contact) return contact.color;
  let hash = 0;
  for (let i = 0; i < t.length; i += 1) hash = (hash * 31 + t.charCodeAt(i)) % 9973;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function uid(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

/** Stable 4-digit account suffix derived from an id (for "Cash balance ••1234" labels). */
export function accountSuffix(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return String(hash % 10000).padStart(4, '0');
}

export function moneyAbs(value: number): string {
  return usd.format(Math.abs(value) < 0.005 ? 0 : Math.abs(value));
}

export function money(value: number): string {
  const sign = value < -0.005 ? '-' : '';
  return `${sign}${moneyAbs(value)}`;
}

export function signedMoney(value: number): string {
  const sign = value < -0.005 ? '-' : '+';
  return `${sign}${moneyAbs(value)}`;
}

export function compactMoney(value: number): string {
  return usd.format(value);
}

export function formatRaw(raw: string): string {
  if (!raw) return '0';
  const [intPart, fracPart] = raw.split('.');
  const withCommas = (intPart || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return raw.includes('.') ? `${withCommas}.${fracPart ?? ''}` : withCommas;
}

export function pressDigit(raw: string, digit: string): string {
  if (raw === '' || raw === '0') return digit === '0' && raw === '0' ? '0' : digit;
  const [intPart, fracPart] = raw.split('.');
  if (fracPart !== undefined) {
    if (fracPart.length >= 2) return raw;
    return raw + digit;
  }
  if (intPart.length >= 7) return raw;
  return raw + digit;
}

export function pressDot(raw: string): string {
  if (raw.includes('.')) return raw;
  return raw === '' ? '0.' : `${raw}.`;
}

export function pressBackspace(raw: string): string {
  return raw.slice(0, -1);
}

export function rawToNumber(raw: string): number {
  const n = Number(raw || '0');
  if (!Number.isFinite(n)) return 0;
  return Math.floor(n * 100) / 100;
}

export function rawFromNumber(value: number): string {
  return String(round2(value));
}

export function assetQty(units: number, asset: AssetDef): string {
  return asset.kind === 'bitcoin'
    ? `${units.toFixed(6)} BTC`
    : `${units.toFixed(4)} ${Math.abs(units - 1) < 0.00005 ? 'share' : 'shares'}`;
}

export function initials(name: string): string {
  const s = name.trim().replace(/^\$/, '');
  if (!s) return '?';
  const parts = s.split(/\s+/);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return s.slice(0, 2).toUpperCase();
}

export function dayDiff(iso: string): number {
  const now = new Date();
  const then = new Date(iso);
  const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startThen = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime();
  return Math.round((startNow - startThen) / 86_400_000);
}

export function shortDate(iso: string): string {
  const diff = dayDiff(iso);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function groupLabel(iso: string): string {
  const diff = dayDiff(iso);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function fullDate(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function timeOnly(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Removes legacy demo/simulation wording from stored record text before display. */
export function plainCopy(text: string): string {
  return text
    .replace(/\s*\((?:simulated|demo)\)/gi, '')
    .replace(/simulated bank/gi, 'bank')
    .replace(/simulated provider/gi, 'bank')
    .replace(/simulated\s+/gi, '')
    .replace(/\.?\s*No real bank transfer was made\.?/gi, '.')
    .replace(/\.?\s*Demo only\.?/gi, '')
    .replace(/\s*•\s*No real bank transfer/gi, '')
    .replace(/\s*•\s*No real payout/gi, '')
    .trim();
}

/** Row timestamp like the current Activity feed: time for today, else a short date. */
export function rowWhen(iso: string): string {
  const diff = dayDiff(iso);
  if (diff <= 0) return timeOnly(iso);
  if (diff === 1) return 'Yesterday';
  return shortDate(iso);
}

/** Receipt timestamp line, e.g. "Today at 5:07 PM". */
export function receiptWhen(iso: string): string {
  const diff = dayDiff(iso);
  const time = timeOnly(iso);
  if (diff <= 0) return `Today at ${time}`;
  if (diff === 1) return `Yesterday at ${time}`;
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const day = d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
  return `${day} at ${time}`;
}

export function timeAgo(iso: string): string {
  const delta = Math.max(0, Date.now() - new Date(iso).getTime());
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return shortDate(iso);
}

/* ------------------------------------------------------------------ */
/* Market chart series (deterministic, simulated)                      */
/* ------------------------------------------------------------------ */

export type ChartRange = '1D' | '1W' | '1M' | '1Y' | 'ALL';

export const CHART_RANGES: { key: ChartRange; label: string; from: string; word: string }[] = [
  { key: '1D', label: '1D', from: 'Today', word: 'today' },
  { key: '1W', label: '1W', from: 'Last week', word: 'past week' },
  { key: '1M', label: '1M', from: 'Last month', word: 'past month' },
  { key: '1Y', label: '1Y', from: 'Last year', word: 'past year' },
  { key: 'ALL', label: 'ALL', from: 'All time', word: 'all time' },
];

const seriesCache = new Map<string, number[]>();

export function getSeries(symbol: string, range: ChartRange): number[] {
  if (symbol === 'BTC') {
    const live = liveBtcSeries(range);
    if (live && live.length > 1) return live;
  }
  const cacheKey = `${symbol}:${range}`;
  const cached = seriesCache.get(cacheKey);
  if (cached) return cached;

  const asset = getAsset(symbol);
  const config = {
    '1D': { n: 30, drift: asset.change / 100, vol: 0.014 },
    '1W': { n: 36, drift: asset.change >= 0 ? 0.032 : -0.016, vol: 0.032 },
    '1M': {
      n: 44,
      drift: asset.kind === 'bitcoin' ? 0.11 : asset.change >= 0 ? 0.068 : 0.034,
      vol: 0.05,
    },
    '1Y': { n: 56, drift: asset.kind === 'bitcoin' ? 0.46 : 0.3, vol: 0.1 },
    ALL: { n: 64, drift: asset.kind === 'bitcoin' ? 5.2 : 2.1, vol: 0.3 },
  }[range];

  let seed = asset.symbol.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + range.charCodeAt(0) * 37;
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };

  const { n, drift, vol } = config;
  const start = asset.price / (1 + drift);
  const raw: number[] = [];
  let noise = 0;
  for (let i = 0; i < n; i += 1) {
    const progress = i / (n - 1);
    noise = noise * 0.86 + (rand() - 0.5) * vol * 0.9;
    raw.push(start * (1 + drift * progress) * (1 + noise));
  }
  const scale = asset.price / raw[n - 1];
  const series = raw.map((v) => v * scale);
  series[n - 1] = asset.price;
  seriesCache.set(cacheKey, series);
  return series;
}

export function seriesChange(symbol: string, range: ChartRange): number {
  if (symbol === 'BTC') {
    const live = liveBtcChange(range);
    if (live !== null) return live;
  }
  const asset = getAsset(symbol);
  // Keep the 1D label equal to the quoted daily change in the market line.
  if (range === '1D') return asset.change;
  const series = getSeries(symbol, range);
  return ((series[series.length - 1] - series[0]) / series[0]) * 100;
}

export function rangeFromLabel(range: ChartRange): string {
  return CHART_RANGES.find((r) => r.key === range)?.from ?? '';
}

export function rangeWord(range: ChartRange): string {
  return CHART_RANGES.find((r) => r.key === range)?.word ?? 'today';
}

/* ------------------------------------------------------------------ */
/* Portfolio helpers                                                   */
/* ------------------------------------------------------------------ */

export function getHolding(holdings: Holdings, asset: AssetDef): Holding {
  if (asset.kind === 'bitcoin') return holdings.btc;
  return holdings.stocks[asset.symbol] ?? { units: 0, costBasis: 0 };
}

export function holdingValue(holdings: Holdings, asset: AssetDef): number {
  return getHolding(holdings, asset).units * asset.price;
}

export function stocksValue(holdings: Holdings): number {
  return STOCKS.reduce((sum, stock) => sum + holdingValue(holdings, stock), 0);
}

export function stocksCost(holdings: Holdings): number {
  return STOCKS.reduce((sum, stock) => sum + getHolding(holdings, stock).costBasis, 0);
}

export function portfolioValue(holdings: Holdings): number {
  return holdingValue(holdings, BTC) + stocksValue(holdings);
}

/** Weighted daily change for the stocks in the portfolio (equal weights when empty). */
export function stocksToday(holdings: Holdings): { pct: number; gain: number } {
  const held = STOCKS.filter((stock) => getHolding(holdings, stock).units > 0.00005);
  const list = held.length > 0 ? held : STOCKS;
  const weights = list.map((stock) => {
    const h = getHolding(holdings, stock);
    return h.units > 0.00005 ? h.units * stock.price : 1;
  });
  const total = weights.reduce((sum, value) => sum + value, 0) || 1;
  const pct = list.reduce((sum, stock, index) => sum + stock.change * weights[index], 0) / total;
  const gain = held.reduce((sum, stock) => {
    const value = holdingValue(holdings, stock);
    return sum + (value * stock.change) / (100 + stock.change);
  }, 0);
  return { pct, gain };
}

/** Combined, value-weighted chart series for the stocks portfolio. */
export function portfolioSeries(holdings: Holdings, range: ChartRange): number[] {
  const held = STOCKS.filter((stock) => getHolding(holdings, stock).units > 0.00005);
  const list = held.length > 0 ? held : STOCKS;
  const weightFor = (stock: AssetDef) => {
    const h = getHolding(holdings, stock);
    return h.units > 0.00005 ? h.units * stock.price : 1;
  };
  const total = list.reduce((sum, stock) => sum + weightFor(stock), 0) || 1;
  const series = list.map((stock) => getSeries(stock.symbol, range));
  const n = series[0].length;
  return Array.from({ length: n }, (_, i) =>
    list.reduce((sum, stock, si) => {
      const s = series[si];
      return sum + (s[i] / s[n - 1]) * (weightFor(stock) / total);
    }, 0) * 100,
  );
}

/* ------------------------------------------------------------------ */
/* Seed data                                                           */
/* ------------------------------------------------------------------ */

export function seedState(): State {
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  const transactions: Transaction[] = [
    {
      id: 'seed_tx_1',
      type: 'send',
      title: 'Maya Chen',
      subtitle: 'Sent to $mayachen',
      note: 'Dinner at Lupa',
      amount: -45,
      date: ago(42),
      status: 'completed',
      method: 'Cash balance',
      category: 'person',
      avatarColor: colorForTag('mayachen'),
      meta: { cashtag: 'mayachen' },
    },
    {
      id: 'seed_tx_2',
      type: 'card',
      title: 'Blue Bottle Coffee',
      subtitle: 'Cash Card ••4821',
      note: 'Coffee',
      amount: -6.75,
      date: ago(190),
      status: 'completed',
      method: 'Cash Card ••4821',
      category: 'card',
      icon: 'coffee',
    },
    {
      id: 'seed_tx_3',
      type: 'receive',
      title: 'Alex Park',
      subtitle: 'Received from $alexpark',
      note: 'Concert tickets',
      amount: 32.5,
      date: ago(1230),
      status: 'completed',
      method: 'Cash App',
      category: 'person',
      avatarColor: colorForTag('alexpark'),
      meta: { cashtag: 'alexpark' },
    },
    {
      id: 'seed_tx_4',
      type: 'receive',
      title: 'Paycheck',
      subtitle: 'Acme Design Co. • Direct deposit',
      note: 'Payroll',
      amount: 2450,
      date: ago(1560),
      status: 'completed',
      method: 'Direct deposit',
      category: 'income',
    },
    {
      id: 'seed_tx_5',
      type: 'buy',
      title: 'Bought Bitcoin',
      subtitle: '0.001426 BTC at $105,210.00',
      amount: -150,
      date: ago(2880),
      status: 'completed',
      method: 'Cash balance',
      category: 'bitcoin',
      meta: { symbol: 'BTC', units: 0.00142572, price: 105210 },
    },
    {
      id: 'seed_tx_6',
      type: 'card',
      title: 'Whole Foods Market',
      subtitle: 'Cash Card ••4821',
      amount: -84.32,
      date: ago(4320),
      status: 'completed',
      method: 'Cash Card ••4821',
      category: 'card',
      icon: 'grocery',
    },
    {
      id: 'seed_tx_7',
      type: 'add',
      title: 'Added cash',
      subtitle: 'From Chase Checking ••4821',
      amount: 500,
      date: ago(5760),
      status: 'completed',
      method: 'Bank transfer',
      category: 'bank',
    },
    {
      id: 'seed_tx_8',
      type: 'card',
      title: 'Lyft',
      subtitle: 'Cash Card ••4821',
      amount: -18.9,
      date: ago(7200),
      status: 'completed',
      method: 'Cash Card ••4821',
      category: 'card',
      icon: 'transport',
    },
    {
      id: 'seed_tx_9',
      type: 'card',
      title: 'Netflix',
      subtitle: 'Cash Card ••4821',
      amount: -15.49,
      date: ago(8640),
      status: 'completed',
      method: 'Cash Card ••4821',
      category: 'card',
      icon: 'streaming',
    },
    {
      id: 'seed_tx_10',
      type: 'buy',
      title: 'Bought Apple',
      subtitle: '2.4000 shares at $196.20',
      amount: -470.88,
      date: ago(10_080),
      status: 'completed',
      method: 'Cash balance',
      category: 'stock',
      meta: { symbol: 'AAPL', units: 2.4, price: 196.2 },
    },
    {
      id: 'seed_tx_11',
      type: 'receive',
      title: 'Sam Rivera',
      subtitle: 'Received from $samrivera',
      note: 'Lunch',
      amount: 18.5,
      date: ago(11_520),
      status: 'completed',
      method: 'Cash App',
      category: 'person',
      avatarColor: colorForTag('samrivera'),
      meta: { cashtag: 'samrivera' },
    },
    {
      id: 'seed_tx_12',
      type: 'cashout',
      title: 'Cashed out',
      subtitle: 'To Chase Checking ••4821',
      amount: -200,
      date: ago(12_960),
      status: 'completed',
      method: 'Bank transfer',
      category: 'bank',
    },
  ];

  return {
    signedIn: true,
    profile: {
      name: 'Jordan Miles',
      cashtag: 'jordanmiles',
      email: 'jordan@example.com',
      phone: '(415) 555-0138',
      color: PROFILE_COLOR,
      joined: 'March 2023',
    },
    balance: 4280.5,
    pendingBalance: 0,
    sandboxCash: 1000,
    transactions,
    holdings: {
      btc: { units: 0.0124, costBasis: 1220 },
      stocks: {
        AAPL: { units: 2.4, costBasis: 470.88 },
        TSLA: { units: 1.25, costBasis: 387.5 },
        NVDA: { units: 4, costBasis: 473.6 },
      },
    },
    requests: [
      {
        id: 'seed_req_1',
        name: 'Sam Rivera',
        cashtag: 'samrivera',
        amount: 18.5,
        note: 'Movie tickets',
        direction: 'incoming',
        date: ago(125),
        status: 'pending',
        color: colorForTag('samrivera'),
      },
      {
        id: 'seed_req_2',
        name: 'Maya Chen',
        cashtag: 'mayachen',
        amount: 62,
        note: 'Cabin weekend',
        direction: 'outgoing',
        date: ago(1500),
        status: 'pending',
        color: colorForTag('mayachen'),
      },
    ],
    settings: {
      pushNotifications: true,
      faceId: true,
      onlinePayments: true,
      contactless: true,
      roundUps: true,
    },
    cardFrozen: false,
    controls: {
      locked: false,
      lockReason: null,
      outgoingEnabled: true,
      incomingEnabled: true,
      cardFrozen: false,
    },
    notifications: [
      {
        id: 'seed_n_1',
        kind: 'request',
        title: 'New request from Sam Rivera',
        body: 'Sam requested $18.50 for Movie tickets.',
        date: ago(125),
        read: false,
      },
      {
        id: 'seed_n_2',
        kind: 'market',
        title: 'Bitcoin is up 2.41% today',
        body: 'Your Bitcoin is worth about $1,344.41.',
        date: ago(300),
        read: false,
      },
      {
        id: 'seed_n_3',
        kind: 'card',
        title: 'Cash Card purchase',
        body: 'You spent $6.75 at Blue Bottle Coffee.',
        date: ago(190),
        read: true,
      },
      {
        id: 'seed_n_4',
        kind: 'deposit',
        title: 'Direct deposit received',
        body: '$2,450.00 from Acme Design Co. is now available.',
        date: ago(1560),
        read: true,
      },
    ],
    lastSynced: new Date(now).toISOString(),
    withdrawals: [],
    deposits: [],
    paymentMethods: [],
    provider: { name: 'stripe', deposits: false, withdrawals: false },
    supportUnread: 0,
    securityEvents: [],
    account: { id: 'seed_user', createdAt: new Date(now).toISOString() },
  };
}
