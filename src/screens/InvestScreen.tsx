import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  TrendingUp,
} from 'lucide-react';
import {
  BTC,
  CHART_RANGES,
  STOCKS,
  assetQty,
  getHolding,
  moneyAbs,
  portfolioSeries,
  rangeWord,
  seriesChange,
  signedMoney,
  stocksCost,
  stocksToday,
  stocksValue,
  type ChartRange,
} from '../data';
import { btcRangeFetchedAt, liveBtc } from '../market';
import { PriceChart, SeriesChart } from '../PriceChart';
import { useStore } from '../store';
import type { AssetDef } from '../types';
import { AssetBadge, cx } from '../ui';

function plClass(value: number): string {
  if (value > 0.004) return 'gain';
  if (value < -0.004) return 'loss';
  return 'muted';
}

function signedPct(value: number): string {
  return `${value >= 0 ? '+' : '-'}${Math.abs(value).toFixed(2)}%`;
}

function RangeChips({
  range,
  onChange,
}: {
  range: ChartRange;
  onChange: (range: ChartRange) => void;
}) {
  return (
    <div className="range-row" role="group" aria-label="Chart time range">
      {CHART_RANGES.map((item) => (
        <button
          key={item.key}
          type="button"
          className={cx('range-chip', range === item.key && 'active')}
          aria-pressed={range === item.key}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function BitcoinPanel({ onTrade }: { onTrade: (side: 'buy' | 'sell') => void }) {
  const { holdings, refreshMarket } = useStore();
  const [range, setRange] = useState<ChartRange>('1D');
  const holding = getHolding(holdings, BTC);
  const value = holding.units * BTC.price;
  const rangePct = seriesChange('BTC', range);
  const up = rangePct >= 0;
  const live = liveBtc();
  const rangeFetched = btcRangeFetchedAt(range) > 0;
  const updatedLabel = live
    ? new Date(live.updatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    : '';
  const priceStatus = live?.stale
    ? `Cached market price · last updated ${updatedLabel}`
    : live
      ? `Live market price · updated ${updatedLabel}`
      : 'Sample price · live market data is not available';
  const chartStatus = live && rangeFetched
    ? live.stale
      ? 'Chart: cached CoinGecko data'
      : 'Chart: live CoinGecko data'
    : 'Chart: sample data, not live market data';

  useEffect(() => {
    void refreshMarket(range);
  }, [range, refreshMarket]);

  return (
    <section className="asset-page">
      <h2 className="asset-name">Bitcoin</h2>
      <div className="asset-big">{moneyAbs(value)}</div>
      <div className="asset-qty">
        ₿{holding.units.toFixed(6)} BTC <ArrowUpDown size={15} />
      </div>
      <div className={cx('asset-change', up ? 'gain' : 'loss')}>
        {up ? (
          <ArrowUp size={16} strokeWidth={2.6} />
        ) : (
          <ArrowDown size={16} strokeWidth={2.6} />
        )}
        {Math.abs(rangePct).toFixed(2)}% {rangeWord(range)}
      </div>
      <div className="asset-price">{moneyAbs(BTC.price)} USD</div>
      <div className={cx('market-status', live ? (live.stale ? 'cached' : 'live') : 'sample')} role="status">
        <span className="market-dot" aria-hidden="true" />
        <span>
          {priceStatus}
          <span className="market-chart-note">{chartStatus}</span>
        </span>
      </div>

      <div className="asset-chart">
        <PriceChart symbol="BTC" range={range} height={196} />
      </div>
      <RangeChips range={range} onChange={setRange} />

      <div className="asset-actions">
        <button type="button" className="btn btn-black" onClick={() => onTrade('buy')}>
          Buy
        </button>
        <button
          type="button"
          className="btn btn-black"
          onClick={() => onTrade('sell')}
          disabled={holding.units <= 0.00000001}
        >
          Sell
        </button>
      </div>

      <section className="about-card">
        <h3>About Bitcoin</h3>
        <p>{BTC.about}</p>
      </section>
    </section>
  );
}

function StockRow({
  stock,
  held,
  onOpen,
}: {
  stock: AssetDef;
  held: boolean;
  onOpen: (symbol: string) => void;
}) {
  const { holdings } = useStore();
  const holding = getHolding(holdings, stock);
  const value = holding.units * stock.price;
  const returnPct = holding.costBasis > 0 ? ((value - holding.costBasis) / holding.costBasis) * 100 : 0;
  const pct = held ? returnPct : stock.change;

  return (
    <button type="button" className="stock-row" onClick={() => onOpen(stock.symbol)}>
      <AssetBadge asset={stock} size={42} />
      <span className="stock-main">
        <strong>{stock.name}</strong>
        <span>
          {stock.symbol}
          {held ? ` • ${assetQty(holding.units, stock)}` : ''}
        </span>
      </span>
      <span className="stock-right">
        <strong>{held ? moneyAbs(value) : moneyAbs(stock.price)}</strong>
        <span className={pct >= 0 ? 'gain' : 'loss'}>
          {signedPct(pct)}
          {held ? ' total' : ''}
        </span>
      </span>
      <ChevronRight size={18} className="chevron" />
    </button>
  );
}

function StocksPanel({ onOpenAsset }: { onOpenAsset: (symbol: string) => void }) {
  const { holdings } = useStore();
  const [range, setRange] = useState<ChartRange>('1D');
  const value = stocksValue(holdings);
  const cost = stocksCost(holdings);
  const gain = value - cost;
  const gainPct = cost > 0 ? (gain / cost) * 100 : 0;
  const today = stocksToday(holdings);
  const up = today.pct >= 0;
  const series = portfolioSeries(holdings, range);
  const seriesPct = ((series[series.length - 1] - series[0]) / series[0]) * 100;
  const chartUp = seriesPct >= 0;
  const heldStocks = STOCKS.filter((stock) => getHolding(holdings, stock).units > 0.00005);
  const exploreStocks = STOCKS.filter((stock) => getHolding(holdings, stock).units <= 0.00005);

  return (
    <section className="asset-page">
      <h2 className="asset-name">Stocks</h2>
      <div className="asset-big">{moneyAbs(value)}</div>
      <div className={cx('asset-change', up ? 'gain' : 'loss')}>
        {up ? (
          <ArrowUp size={16} strokeWidth={2.6} />
        ) : (
          <ArrowDown size={16} strokeWidth={2.6} />
        )}
        {Math.abs(today.pct).toFixed(2)}% today
      </div>
      <div className="asset-price">{signedMoney(today.gain)}</div>

      <div className="asset-chart">
        <SeriesChart
          values={series}
          height={190}
          label={`Stocks portfolio chart, ${chartUp ? 'up' : 'down'} ${Math.abs(seriesPct).toFixed(2)} percent`}
        />
      </div>
      <RangeChips range={range} onChange={setRange} />

      {heldStocks.length > 0 ? (
        <section className="stock-section">
          <div className="section-head">
            <h3 className="section-title">Your stocks</h3>
            <span className={cx('small', plClass(gain))}>
              All time {signedMoney(gain)} ({signedPct(gainPct)})
            </span>
          </div>
          <div className="stock-list">
            {heldStocks.map((stock) => (
              <StockRow key={stock.symbol} stock={stock} held onOpen={onOpenAsset} />
            ))}
          </div>
        </section>
      ) : (
        <div className="empty-card">
          <strong>You do not own any stocks yet</strong>
          <span>Pick a company below to buy your first fractional share.</span>
        </div>
      )}

      {exploreStocks.length > 0 ? (
        <section className="stock-section">
          <div className="section-head">
            <h3 className="section-title">Explore stocks</h3>
            <span className="muted small">Fractional shares</span>
          </div>
          <div className="stock-list">
            {exploreStocks.map((stock) => (
              <StockRow key={stock.symbol} stock={stock} held={false} onOpen={onOpenAsset} />
            ))}
          </div>
        </section>
      ) : (
        <p className="empty-note">You own every stock. Sell one to see it here again.</p>
      )}
    </section>
  );
}

export function InvestScreen({
  mode,
  onModeChange,
  onBack,
  onTrade,
  onOpenAsset,
}: {
  mode: 'bitcoin' | 'stocks';
  onModeChange: (mode: 'bitcoin' | 'stocks') => void;
  onBack: () => void;
  onTrade: (side: 'buy' | 'sell') => void;
  onOpenAsset: (symbol: string) => void;
}) {
  return (
    <div className="screen invest-screen">
      <header className="screen-top">
        <button type="button" className="round-btn" aria-label="Back to Money" onClick={onBack}>
          <ArrowLeft size={22} />
        </button>
        <span />
        <span className="round-spacer" />
      </header>

      <div className="segmented" role="tablist" aria-label="Investment type">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'bitcoin'}
          className={cx(mode === 'bitcoin' && 'active')}
          onClick={() => onModeChange('bitcoin')}
        >
          Bitcoin
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'stocks'}
          className={cx(mode === 'stocks' && 'active')}
          onClick={() => onModeChange('stocks')}
        >
          Stocks
        </button>
      </div>

      {mode === 'bitcoin' ? (
        <BitcoinPanel onTrade={onTrade} />
      ) : (
        <StocksPanel onOpenAsset={onOpenAsset} />
      )}
    </div>
  );
}
