import { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown } from 'lucide-react';
import {
  CHART_RANGES,
  assetQty,
  formatRaw,
  getAsset,
  getHolding,
  moneyAbs,
  rangeWord,
  rawFromNumber,
  rawToNumber,
  round2,
  pressBackspace,
  pressDigit,
  pressDot,
  seriesChange,
  signedMoney,
  type ChartRange,
} from '../data';
import { PriceChart } from '../PriceChart';
import { useStore } from '../store';
import {
  AssetBadge,
  FlowHeader,
  Numpad,
  SheetScreen,
  SuccessView,
  cx,
} from '../ui';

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

export function TradeFlow({
  symbol,
  side,
  onClose,
  onFinish,
}: {
  symbol: string;
  side: 'buy' | 'sell';
  onClose: () => void;
  onFinish?: () => void;
}) {
  const { balance, holdings, buyAsset, sellAsset, notify } = useStore();
  const asset = getAsset(symbol);
  const holding = getHolding(holdings, asset);
  const isBuy = side === 'buy';

  const maxBuy = round2(balance);
  const maxSell = round2(holding.units * asset.price);

  const [raw, setRaw] = useState('');
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [done, setDone] = useState<{ amount: number; units: number }>({ amount: 0, units: 0 });

  const amount = rawToNumber(raw);
  const overBalance = isBuy && amount > maxBuy + 0.0001;
  const overHolding = !isBuy && amount > maxSell + 0.0001;
  const invalid = amount <= 0 || overBalance || overHolding;

  const units =
    amount > 0
      ? !isBuy && amount >= maxSell - 0.005 && maxSell > 0
        ? holding.units
        : amount / asset.price
      : 0;

  const buyPresets = [25, 50, 100, 250].filter((value) => value <= maxBuy + 0.0001);
  const sellPresets = [25, 50, 75, 100].map((pct) => ({
    pct,
    label: pct === 100 ? 'Max' : `${pct}%`,
    value: round2((maxSell * pct) / 100),
  }));

  const errorText = overBalance
    ? `Not enough cash. You have ${moneyAbs(balance)}.`
    : overHolding
      ? `You only have ${moneyAbs(maxSell)} of ${asset.name} to sell.`
      : '';

  const handleConfirm = async () => {
    if (invalid) return;
    const ok = isBuy ? await buyAsset(asset, amount) : await sellAsset(asset, amount);
    if (!ok) {
      notify('The order could not be completed. Check the amount and try again.');
      return;
    }
    const actualUnits =
      !isBuy && amount >= maxSell - 0.005 ? holding.units : amount / asset.price;
    setDone({ amount, units: actualUnits });
    setStep('success');
  };

  if (step === 'success') {
    return (
      <div className="flow-screen success-flow">
        <SuccessView
          title={
            isBuy
              ? `You bought ${moneyAbs(done.amount)} of ${asset.name}`
              : `You sold ${moneyAbs(done.amount)} of ${asset.name}`
          }
          subtitle={
            isBuy
              ? `${assetQty(done.units, asset)} ${asset.kind === 'stock' ? 'were' : 'was'} added to your portfolio.`
              : `${assetQty(done.units, asset)} ${asset.kind === 'stock' ? 'were' : 'was'} sold from your portfolio.`
          }
          onDone={onFinish ?? onClose}
        >
          <div className="success-note">Cash balance {moneyAbs(balance)}</div>
        </SuccessView>
      </div>
    );
  }

  return (
    <SheetScreen>
      <FlowHeader title={`${isBuy ? 'Buy' : 'Sell'} ${asset.name}`} onClose={onClose} />
      <div className="flow-body trade-flow">
        <div className="trade-asset">
          <AssetBadge asset={asset} size={42} />
          <div className="trade-asset-main">
            <strong>{asset.name}</strong>
            <span>
              {asset.symbol} • {moneyAbs(asset.price)}
            </span>
          </div>
          <span className={cx('change-pill', asset.change >= 0 ? 'up' : 'down')}>
            {signedPct(asset.change)}
          </span>
        </div>

        <div className="amount-display" aria-live="polite">
          <span className="amount-currency">$</span>
          <span
            className={cx(
              'amount-number',
              !raw && 'empty',
              formatRaw(raw).length > 8 && 'compact',
            )}
          >
            {raw ? formatRaw(raw) : '0'}
          </span>
        </div>
        <div className={cx('balance-line', (overBalance || overHolding) && 'error')}>
          {isBuy
            ? `Cash balance ${moneyAbs(balance)}`
            : `Available to sell ${moneyAbs(maxSell)} (${assetQty(holding.units, asset)})`}
        </div>
        {errorText && <div className="error-text">{errorText}</div>}
        <div className="trade-conversion">
          {amount > 0 && !invalid
            ? `You'll ${isBuy ? 'get' : 'sell'} ≈ ${assetQty(units, asset)}`
            : isBuy
              ? 'Enter an amount in dollars'
              : 'Enter an amount to sell'}
        </div>

        <div className="amount-quick trade-quick">
          {isBuy
            ? buyPresets.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={cx('quick-amt', rawToNumber(raw) === value && 'active')}
                  onClick={() => setRaw(String(value))}
                >
                  ${value}
                </button>
              ))
            : sellPresets.map((preset) => (
                <button
                  key={preset.pct}
                  type="button"
                  disabled={preset.value <= 0}
                  className={cx('quick-amt', rawToNumber(raw) === preset.value && 'active')}
                  onClick={() => setRaw(rawFromNumber(preset.value))}
                >
                  {preset.label}
                </button>
              ))}
        </div>

        <div className="keypad-area">
          <Numpad
            onDigit={(digit) => setRaw((current) => pressDigit(current, digit))}
            onDot={() => setRaw((current) => pressDot(current))}
            onBackspace={() => setRaw((current) => pressBackspace(current))}
          />
        </div>

        <div className="trade-submit">
          <button
            type="button"
            className="btn btn-black btn-block btn-lg"
            disabled={invalid}
            onClick={handleConfirm}
          >
            {isBuy ? 'Buy' : 'Sell'}
            {amount > 0 && !invalid ? ` ${moneyAbs(amount)} of ${asset.name}` : ` ${asset.name}`}
          </button>
          <p className="fine-print center">
            Order at {moneyAbs(asset.price)} per {asset.kind === 'bitcoin' ? 'BTC' : 'share'}.
          </p>
        </div>
      </div>
    </SheetScreen>
  );
}

export function AssetDetailFlow({
  symbol,
  onClose,
}: {
  symbol: string;
  onClose: () => void;
}) {
  const { holdings, balance } = useStore();
  const asset = getAsset(symbol);
  const [range, setRange] = useState<ChartRange>('1D');
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell' | null>(null);

  if (tradeSide) {
    return (
      <TradeFlow
        symbol={symbol}
        side={tradeSide}
        onClose={() => setTradeSide(null)}
        onFinish={() => setTradeSide(null)}
      />
    );
  }

  const holding = getHolding(holdings, asset);
  const value = holding.units * asset.price;
  const gain = value - holding.costBasis;
  const gainPct = holding.costBasis > 0 ? (gain / holding.costBasis) * 100 : 0;
  const rangePct = seriesChange(symbol, range);
  const up = rangePct >= 0;

  return (
    <div className="flow-screen detail-flow">
      <header className="flow-header">
        <button type="button" className="round-btn" aria-label="Back" onClick={onClose}>
          <ArrowLeft size={22} />
        </button>
        <span />
        <span className="round-spacer" />
      </header>
      <div className="flow-body asset-page asset-detail">
        <h1 className="asset-name">{asset.name}</h1>
        <div className="asset-big">{moneyAbs(asset.price)}</div>
        <div className="asset-qty">
          {asset.symbol} • {asset.kind === 'stock' ? 'Stock' : 'Crypto'} <ArrowUpDown size={15} />
        </div>
        <div className={cx('asset-change', up ? 'gain' : 'loss')}>
          {up ? (
            <ArrowUp size={16} strokeWidth={2.6} />
          ) : (
            <ArrowDown size={16} strokeWidth={2.6} />
          )}
          {Math.abs(rangePct).toFixed(2)}% {rangeWord(range)}
        </div>
        <div className="asset-price">USD</div>

        <div className="asset-chart">
          <PriceChart symbol={symbol} range={range} height={190} />
        </div>
        <RangeChips range={range} onChange={setRange} />

        <section className="position-card">
          <div className="kv-row">
            <span>Your position</span>
            <strong>{assetQty(holding.units, asset)}</strong>
          </div>
          <div className="kv-row">
            <span>Market value</span>
            <strong>{moneyAbs(value)}</strong>
          </div>
          <div className="kv-row">
            <span>Total return</span>
            <strong className={plClass(gain)}>
              {signedMoney(gain)} ({signedPct(gainPct)})
            </strong>
          </div>
        </section>

        <div className="asset-actions">
          <button type="button" className="btn btn-black" onClick={() => setTradeSide('buy')}>
            Buy
          </button>
          <button
            type="button"
            className="btn btn-black"
            disabled={holding.units <= 0.00000001}
            onClick={() => setTradeSide('sell')}
          >
            Sell
          </button>
        </div>

        <section className="about-card">
          <h3>About {asset.name}</h3>
          <p>{asset.about}</p>
        </section>

        <p className="fine-print">
          Cash available: {moneyAbs(balance)}. Sandbox orders fill at the displayed price. No real Bitcoin or stock is bought or sold.
        </p>
      </div>
    </div>
  );
}
