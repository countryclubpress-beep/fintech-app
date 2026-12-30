import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ChevronRight,
  CreditCard,
  DollarSign,
  Eye,
  EyeOff,
  Landmark,
  Plus,
  Search,
  TrendingUp,
} from 'lucide-react';
import { apiGet } from '../api';
import {
  BTC,
  accountSuffix,
  getSeries,
  holdingValue,
  moneyAbs,
  stocksToday,
  stocksValue,
} from '../data';
import { Sparkline } from '../PriceChart';
import { useStore } from '../store';
import type { Transaction, WithdrawalRecord } from '../types';
import { Avatar, BotFace, Sheet, TxRow, cx } from '../ui';

function useBalanceFit(text: string) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const node = textRef.current;
    if (!wrap || !node) return;

    const fit = () => {
      node.style.fontSize = '';
      const base = parseFloat(getComputedStyle(node).fontSize) || 64;
      const available = wrap.clientWidth;
      const needed = node.scrollWidth;
      if (available > 0 && needed > available) {
        const next = Math.max(20, Math.floor(base * (available / needed) * 0.985 * 10) / 10);
        node.style.fontSize = `${next}px`;
      }
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(wrap);
    if (document.fonts?.ready) {
      document.fonts.ready.then(fit).catch(() => {});
    }
    return () => observer.disconnect();
  }, [text]);

  return { wrapRef, textRef };
}

interface HomeScreenProps {
  onAddCash: () => void;
  onCashOut: () => void;
  onOpenBank: () => void;
  onOpenCard: () => void;
  onOpenInvest: (mode: 'bitcoin' | 'stocks') => void;
  onPay: () => void;
  onReceive: () => void;
  onOpenProfile: () => void;
  onOpenSearch: () => void;
  onOpenActivity: () => void;
  onOpenTx: (tx: Transaction) => void;
  activeWithdrawal?: WithdrawalRecord;
  onOpenWithdrawal?: (id: string) => void;
}

export function HomeScreen({
  onAddCash,
  onCashOut,
  onOpenBank,
  onOpenCard,
  onOpenInvest,
  onPay,
  onReceive,
  onOpenProfile,
  onOpenSearch,
  onOpenActivity,
  onOpenTx,
  activeWithdrawal,
  onOpenWithdrawal,
}: HomeScreenProps) {
  const { profile, account, balance, holdings, transactions, paymentMethods } = useStore();
  const [hidden, setHidden] = useState(false);
  const [botOpen, setBotOpen] = useState(false);
  const [cardLast4, setCardLast4] = useState('');
  const balanceText = hidden ? '••••••' : moneyAbs(balance);
  const { wrapRef, textRef } = useBalanceFit(balanceText);

  useEffect(() => {
    let active = true;
    apiGet('/api/portal/card-profiles')
      .then((data) => {
        if (!active || !Array.isArray(data?.cardProfiles)) return;
        const cards = data.cardProfiles as Array<{ masked_number?: string; is_default?: number }>;
        const card = cards.find((item) => item.is_default) || cards[0];
        const digits = String(card?.masked_number || '').replace(/\D/g, '');
        if (digits) setCardLast4(digits.slice(-4));
      })
      .catch(() => {
        /* the card chip shows a masked placeholder when no card profile exists */
      });
    return () => {
      active = false;
    };
  }, []);

  const acctSuffix = accountSuffix(account?.id || profile.email || profile.cashtag);
  const btcValue = holdingValue(holdings, BTC);
  const stocksVal = stocksValue(holdings);
  const stockToday = stocksToday(holdings);
  const stockUp = stockToday.pct >= 0;
  const primaryMethod = paymentMethods[0] || null;
  const recent = transactions.slice(0, 4);

  const botActions = [
    { label: 'Send or request money', hint: 'Open the payment keypad', Icon: DollarSign, run: onPay },
    { label: 'Receive money', hint: 'Show your QR code', Icon: ArrowDownLeft, run: onReceive },
    { label: 'Add money', hint: 'Add to your available balance', Icon: Plus, run: onAddCash },
    { label: 'Find a transaction', hint: 'Search people and activity', Icon: Search, run: onOpenSearch },
    { label: 'Open my Cash Card', hint: 'Card preview and controls', Icon: CreditCard, run: onOpenCard },
  ];

  return (
    <div className="screen money-screen cash-home">
      <div className="cash-home-top">
        <header className="cash-home-bar">
          <button
            type="button"
            className="ca-glass-btn"
            aria-label="Open assistant"
            onClick={() => setBotOpen(true)}
          >
            <BotFace size={27} />
          </button>
          <div className="cash-home-bar-right">
            <button type="button" className="ca-glass-btn" aria-label="Search" onClick={onOpenSearch}>
              <Search size={23} />
            </button>
            <button
              type="button"
              className="ca-avatar-btn"
              aria-label="Open profile"
              onClick={onOpenProfile}
            >
              <Avatar name={profile.name} color={profile.color} size={46} />
            </button>
          </div>
        </header>

        <button
          type="button"
          className="cash-home-cardbtn"
          aria-label={cardLast4 ? `Open Virtual card ending in ${cardLast4}` : 'Open Virtual card'}
          onClick={onOpenCard}
        >
          <span className="cash-home-cardpill">
            <CreditCard size={16} />
            <span>{cardLast4 ? `•• ${cardLast4}` : '•• ••••'}</span>
          </span>
          <span className="cash-home-cardmark" aria-hidden="true">
            PREVIEW
          </span>
        </button>
      </div>

      <div className="cash-home-sheet">
        <div className="cash-balance-row">
          <button type="button" className="cash-balance-link" onClick={onOpenBank}>
            <span>
              Cash balance <span className="cash-balance-acct">•• {acctSuffix}</span>
            </span>
            <ChevronRight size={20} strokeWidth={2.4} />
          </button>
          <button
            type="button"
            className="cash-eye-btn"
            aria-label={hidden ? 'Show balance' : 'Hide balance'}
            onClick={() => setHidden((value) => !value)}
          >
            {hidden ? <Eye size={25} /> : <EyeOff size={25} />}
          </button>
        </div>

        <div ref={wrapRef} className={cx('cash-balance-amount', hidden && 'masked')}>
          <span ref={textRef} className="balance-amount-text">
            {balanceText}
          </span>
        </div>

        <div className="cash-home-actions">
          <button type="button" className="cash-pill cash-pill-solid" onClick={onAddCash}>
            Add money
          </button>
          <button type="button" className="cash-pill cash-pill-ghost" onClick={onCashOut}>
            Withdraw
          </button>
        </div>

        {activeWithdrawal && onOpenWithdrawal && (
          <button
            type="button"
            className="cash-home-wd"
            onClick={() => onOpenWithdrawal(activeWithdrawal.id)}
          >
            <span className="wd-spinner sm" aria-hidden="true" />
            <span className="cash-home-wd-copy">
              <strong>
                {activeWithdrawal.provider === 'internal_request'
                  ? 'Withdrawal request pending'
                  : 'Withdrawal in progress'}
              </strong>
              <span>
                {moneyAbs(activeWithdrawal.amount)} to {activeWithdrawal.destination}
              </span>
            </span>
            <ChevronRight size={18} />
          </button>
        )}

        <section className="cash-status-card" aria-label="Green status">
          <div className="cash-status-row">
            <span className="cash-status-mark" aria-hidden="true" />
            <strong>Green status</strong>
            <span className="cash-status-note">Not tracked in this app</span>
          </div>
          <div className="cash-status-bar" aria-hidden="true">
            <span style={{ width: 0 }} />
          </div>
          <p className="cash-status-fine">
            Cash App Green benefits are not part of this app.
          </p>
        </section>

        <div className="applets cash-home-applets">
          <button type="button" className="applet" onClick={() => onOpenInvest('bitcoin')}>
            <span className="applet-copy">
              <strong>Bitcoin</strong>
              <span className="applet-value">{moneyAbs(btcValue)}</span>
              <span className="applet-sub gain">
                <ArrowUp size={14} strokeWidth={2.6} /> {Math.abs(BTC.change).toFixed(2)}% today
              </span>
            </span>
            <Sparkline values={getSeries('BTC', '1D')} />
          </button>

          <button type="button" className="applet" onClick={() => onOpenInvest('stocks')}>
            <span className="applet-copy">
              <strong>Stocks</strong>
              <span className="applet-value">{moneyAbs(stocksVal)}</span>
              <span className={cx('applet-sub', stockUp ? 'gain' : 'loss')}>
                {stockUp ? (
                  <ArrowUp size={14} strokeWidth={2.6} />
                ) : (
                  <ArrowDown size={14} strokeWidth={2.6} />
                )}
                {Math.abs(stockToday.pct).toFixed(2)}% today
              </span>
            </span>
            <span className="applet-circle">
              <TrendingUp size={28} strokeWidth={2.2} />
            </span>
          </button>

          <button type="button" className="applet" onClick={onOpenBank}>
            <span className="applet-copy">
              <strong>Accounts</strong>
              <span className="applet-value">
                {primaryMethod ? `${primaryMethod.label} ••${primaryMethod.last4}` : 'No linked account'}
              </span>
              <span className="applet-sub">
                {primaryMethod ? 'Linked for payouts' : 'Internal balance wallet'}
              </span>
            </span>
            <span className="applet-circle">
              <Landmark size={27} strokeWidth={2.2} />
            </span>
          </button>
        </div>

        <section className="home-activity">
          <div className="section-head">
            <h2 className="section-title">Recent activity</h2>
            <button type="button" className="text-btn" onClick={onOpenActivity}>
              See all
            </button>
          </div>
          {recent.length > 0 ? (
            <div className="home-activity-card">
              {recent.map((tx) => (
                <TxRow key={tx.id} tx={tx} onClick={onOpenTx} />
              ))}
            </div>
          ) : (
            <div className="cash-empty">
              <strong>No activity yet</strong>
              <span>Send, receive, or add money to see it here.</span>
            </div>
          )}
        </section>
      </div>

      {botOpen && (
        <Sheet title="Assistant" onClose={() => setBotOpen(false)}>
          <div className="bot-hello">
            <span className="bot-avatar">
              <BotFace size={28} />
            </span>
            <div>
              <strong>Hi {profile.name.split(' ')[0]}</strong>
              <p>What do you want to do?</p>
            </div>
          </div>
          <div className="bot-actions">
            {botActions.map(({ label, hint, Icon, run }) => (
              <button
                key={label}
                type="button"
                className="bot-action"
                onClick={() => {
                  setBotOpen(false);
                  run();
                }}
              >
                <span className="bot-action-icon">
                  <Icon size={18} />
                </span>
                <span className="bot-action-copy">
                  <strong>{label}</strong>
                  <span>{hint}</span>
                </span>
                <ChevronRight size={18} className="chevron" />
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
