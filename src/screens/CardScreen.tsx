import { useEffect, useState, type ReactNode } from 'react';
import {
  Banknote,
  ChevronRight,
  Coins,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Lock,
  LockOpen,
  Nfc,
  SlidersHorizontal,
  Snowflake,
  X,
} from 'lucide-react';
import { apiGet } from '../api';
import { copyText } from '../clipboard';
import { useStore } from '../store';
import type { Transaction } from '../types';
import { Sheet, Toggle, TxRow, cx } from '../ui';

interface CardProfile {
  id: string;
  display_name: string;
  network: string;
  cardholder_name: string;
  masked_number: string;
  expiry_month: number | null;
  expiry_year: number | null;
  is_default: number;
}

function ControlRow({
  icon,
  title,
  sub,
  checked,
  onChange,
  tone = '',
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  tone?: string;
}) {
  return (
    <div className="control-row">
      <span className={cx('control-icon', tone)}>{icon}</span>
      <div className="control-copy">
        <strong>{title}</strong>
        <span>{sub}</span>
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

export function CardScreen({
  onBack,
  onOpenTx,
  onOpenAccountPortal,
  onWithdraw,
}: {
  onBack: () => void;
  onOpenTx: (tx: Transaction) => void;
  onOpenAccountPortal?: () => void;
  onWithdraw?: () => void;
}) {
  const {
    profile,
    cardFrozen,
    toggleFreeze,
    settings,
    setSetting,
    transactions,
    notify,
  } = useStore();
  const [sheet, setSheet] = useState<'details' | null>(null);
  const [cards, setCards] = useState<CardProfile[]>([]);
  const [showDigits, setShowDigits] = useState(true);

  useEffect(() => {
    let active = true;
    apiGet('/api/portal/card-profiles')
      .then((data) => {
        if (active) setCards(data.cardProfiles || []);
      })
      .catch(() => {
        /* card profiles are optional for the preview */
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);

  const card = cards.find((item) => item.is_default) || cards[0] || null;
  const cardTx = transactions.filter((tx) => tx.category === 'card');
  const displayName = (card?.cardholder_name || profile.name || 'Cardholder').toUpperCase();
  const last4 = (card?.masked_number || '').replace(/\D/g, '').slice(-4);
  const maskedNumber = last4 ? `•••• •••• •••• ${last4}` : '•••• •••• •••• ••••';
  const expiry =
    card?.expiry_month && card?.expiry_year
      ? `${String(card.expiry_month).padStart(2, '0')}/${String(card.expiry_year).slice(-2)}`
      : '--/--';
  const groups = ['••••', '••••', '••••', showDigits && last4 ? last4 : '••••'];

  const handleFreeze = () => {
    toggleFreeze();
    notify(cardFrozen ? 'Card unfrozen.' : 'Card frozen.');
  };

  const copyCard = async () => {
    const text = last4
      ? `Preview card ending in ${last4} — ${card?.cardholder_name || profile.name}`
      : `Preview card — ${card?.cardholder_name || profile.name}`;
    const ok = await copyText(text);
    notify(ok ? 'Card preview details copied.' : 'Could not copy card details.');
  };

  return (
    <div className="screen card-screen cash-card-screen">
      <header className="cash-card-bar">
        <button type="button" className="ca-glass-btn" aria-label="Close Virtual card" onClick={onBack}>
          <X size={26} />
        </button>
        <div className="cash-card-title">
          <h1>Virtual card</h1>
          <span className="cash-card-badge">Preview</span>
        </div>
        <button
          type="button"
          className="ca-glass-btn"
          aria-label="Copy card preview details"
          onClick={copyCard}
        >
          <Copy size={22} />
        </button>
      </header>

      <div className="cash-vcard-wrap">
        <div className={cx('cash-vcard', cardFrozen && 'is-frozen')}>
          <div className="cash-vcard-strip">
            <span className="cash-vcard-preview">PREVIEW CARD</span>
            <button
              type="button"
              className="cash-vcard-eye"
              aria-label={showDigits ? 'Hide last 4 digits' : 'Show last 4 digits'}
              aria-pressed={showDigits}
              onClick={() => setShowDigits((value) => !value)}
            >
              {showDigits ? <Eye size={22} /> : <EyeOff size={22} />}
            </button>
          </div>
          <div className="cash-vcard-body">
            <div
              className="cash-vcard-number"
              aria-label={showDigits && last4 ? `Preview card number ending in ${last4}` : 'Card digits hidden'}
            >
              {groups.map((group, index) => (
                <span key={index} className={cx('cash-vcard-group', index === 3 && 'last')}>
                  {group}
                </span>
              ))}
            </div>
            <div className="cash-vcard-row">
              <span className="cash-vcard-holder">{displayName}</span>
              <span className="cash-vcard-brand" aria-hidden="true">
                PREVIEW
              </span>
            </div>
            <div className="cash-vcard-meta">
              <span>CVV •••</span>
              <span>EXP ••/••</span>
            </div>
          </div>
          {cardFrozen && (
            <div className="frozen-overlay">
              <Snowflake size={30} />
              <span>Card frozen</span>
            </div>
          )}
        </div>

        <div className="cash-card-tools">
          <button
            type="button"
            className="ca-glass-btn cash-tool-btn"
            aria-label="Card information and settings"
            onClick={() => setSheet('details')}
          >
            <SlidersHorizontal size={23} />
          </button>
          <button
            type="button"
            className={cx('ca-glass-btn cash-tool-btn', cardFrozen && 'is-locked')}
            aria-label={cardFrozen ? 'Unfreeze card' : 'Freeze card'}
            aria-pressed={cardFrozen}
            onClick={handleFreeze}
          >
            {cardFrozen ? <LockOpen size={23} /> : <Lock size={23} />}
          </button>
        </div>
      </div>

      <button
        type="button"
        className="cash-atm-promo"
        onClick={onWithdraw}
        disabled={!onWithdraw}
      >
        <span className="cash-atm-copy">
          <strong>Withdraw money to your linked bank</strong>
          <span>Cash out from your available balance</span>
        </span>
        <span className="cash-atm-art" aria-hidden="true">
          <Banknote size={46} strokeWidth={1.6} />
          <span className="cash-atm-band" />
        </span>
      </button>

      <p className="cash-card-note">
        Preview only. This app does not issue a physical or network-enabled payment card. Only the
        last 4 digits of saved card profiles are stored.
      </p>

      <section className="cash-card-panel">
        <h2 className="cash-panel-title">Card controls</h2>
        <div className="control-list">
          <ControlRow
            icon={<Snowflake size={19} />}
            tone="blue"
            title="Freeze card"
            sub={cardFrozen ? 'Card is frozen' : 'Card is active'}
            checked={cardFrozen}
            onChange={handleFreeze}
          />
          <ControlRow
            icon={<Globe size={19} />}
            title="Online payments"
            sub="Allow online and in-app payments"
            checked={settings.onlinePayments}
            onChange={(value) => {
              setSetting('onlinePayments', value);
              notify(value ? 'Online payments on.' : 'Online payments off.');
            }}
          />
          <ControlRow
            icon={<Nfc size={19} />}
            title="Contactless payments"
            sub="Tap to pay in stores"
            checked={settings.contactless}
            onChange={(value) => {
              setSetting('contactless', value);
              notify(value ? 'Contactless payments on.' : 'Contactless payments off.');
            }}
          />
          <ControlRow
            icon={<Coins size={19} />}
            tone="green"
            title="Round-ups"
            sub="Round spare change into Bitcoin"
            checked={settings.roundUps}
            onChange={(value) => {
              setSetting('roundUps', value);
              notify(value ? 'Round-ups on.' : 'Round-ups off.');
            }}
          />
        </div>
      </section>

      <section className="cash-card-panel">
        <div className="cash-panel-head">
          <h2 className="cash-panel-title">Card activity</h2>
          <span className="cash-panel-count">{cardTx.length} purchases</span>
        </div>
        {cardTx.length > 0 ? (
          <div className="tx-list">
            {cardTx.slice(0, 4).map((tx) => (
              <TxRow key={tx.id} tx={tx} onClick={onOpenTx} />
            ))}
          </div>
        ) : (
          <div className="empty-card">
            <strong>No card purchases yet</strong>
            <span>Card purchases will show up here.</span>
          </div>
        )}
        {onOpenAccountPortal && (
          <button type="button" className="cash-panel-link" onClick={onOpenAccountPortal}>
            Manage card profiles
            <ChevronRight size={18} />
          </button>
        )}
      </section>

      {sheet === 'details' && (
        <Sheet title="Card information" onClose={() => setSheet(null)}>
          <div className="details-box">
            <div className="kv-row">
              <span>Card number</span>
              <strong className="mono">{maskedNumber}</strong>
            </div>
            <div className="kv-row">
              <span>Cardholder</span>
              <strong>{card?.cardholder_name || profile.name}</strong>
            </div>
            <div className="kv-row">
              <span>Network</span>
              <strong>{card?.network || 'Preview only'}</strong>
            </div>
            <div className="kv-row">
              <span>Expiry</span>
              <strong>{expiry}</strong>
            </div>
            <div className="kv-row">
              <span>Status</span>
              <strong>{cardFrozen ? 'Frozen' : 'Active'}</strong>
            </div>
            <div className="kv-row">
              <span>Profile</span>
              <strong>{card?.display_name || 'No saved profile'}</strong>
            </div>
          </div>
          <p className="sheet-copy center">
            Only the last 4 digits are stored. Card numbers, CVV, and PIN are never stored or shown.
          </p>
          {onOpenAccountPortal && (
            <button
              type="button"
              className="btn btn-surface btn-block"
              onClick={() => {
                setSheet(null);
                onOpenAccountPortal();
              }}
            >
              Manage card profiles
            </button>
          )}
        </Sheet>
      )}
    </div>
  );
}
