import {
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Banknote,
  Bitcoin,
  Car,
  Check,
  ChevronLeft,
  Coffee,
  CreditCard,
  DollarSign,
  Play,
  ShoppingCart,
  TrendingUp,
  X,
} from 'lucide-react';
import { assetQty, getAsset, initials, rowWhen, signedMoney } from './data';
import type { AssetDef, Transaction } from './types';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ */
/* Brand + identity                                                    */
/* ------------------------------------------------------------------ */

/* Official site logo: white dollar glyph on a green field. */
const LOGO_GLYPH =
  'M42.47 23.8c.5.5 1.33.5 1.8-.0l2.5-2.6c.53-.5.5-1.4-.06-1.94a19.73 19.73 0 0 0-6.72-3.84l.79-3.8c.17-.83-.45-1.61-1.28-1.61h-4.84a1.32 1.32 0 0 0-1.28 1.06l-.7 3.38c-6.44.33-11.9 3.6-11.9 10.3 0 5.8 4.51 8.29 9.28 10 4.51 1.72 6.9 2.36 6.9 4.78 0 2.49-2.38 3.95-5.9 3.95-3.2 0-6.56-1.07-9.16-3.68a1.3 1.3 0 0 0-1.84-.0l-2.7 2.7a1.36 1.36 0 0 0 .0 1.92c2.1 2.07 4.76 3.57 7.792 4.4l-.74 3.57c-.17.83.44 1.6 1.27 1.61l4.85.04a1.32 1.32 0 0 0 1.3-1.06l.7-3.39C40.28 49.07 45 44.8 45 38.57c0-5.74-4.7-8.16-10.4-10.13-3.26-1.21-6.08-2.04-6.08-4.53 0-2.42 2.63-3.38 5.27-3.38 3.36 0 6.59 1.39 8.7 3.29z';

export function LogoMark({
  size = 36,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx('logo-mark', className)}
      style={{ width: size, height: size, borderRadius: size * 0.28 }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 1000 1000" focusable="false">
        <rect width="1000" height="1000" fill="#00E000" />
        <g transform="translate(-218.81 -218.81) scale(22.4277)">
          <path fill="#FFFFFF" d={LOGO_GLYPH} />
        </g>
      </svg>
    </span>
  );
}

export function Avatar({
  name,
  color,
  size = 40,
  className = '',
}: {
  name: string;
  color: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx('avatar', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.34)),
        background: `linear-gradient(145deg, ${color} 0%, ${color} 52%, #111 190%)`,
      }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

/** Simple smiley used for the Moneybot button (official top-left Money button). */
export function BotFace({ size = 24, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M5.5 9.2v1.6" />
      <path d="M12 9.2v1.6" />
      <path d="M18.5 9.2v1.6" />
      <path d="M5.5 15c1.8 2.1 4 3.1 6.5 3.1s4.7-1 6.5-3.1" />
    </svg>
  );
}

export function AssetBadge({
  asset,
  size = 38,
  className = '',
}: {
  asset: AssetDef;
  size?: number;
  className?: string;
}) {
  const fontSize =
    asset.kind === 'bitcoin'
      ? Math.round(size * 0.56)
      : asset.badge.length >= 4
        ? Math.round(size * 0.245)
        : Math.round(size * 0.27);
  return (
    <span
      className={cx('asset-badge', asset.kind, className)}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        background: asset.bg,
        color: asset.fg,
        fontSize,
      }}
      aria-hidden="true"
    >
      {asset.badge}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Navigation chrome                                                   */
/* ------------------------------------------------------------------ */

export function FlowHeader({
  title,
  onBack,
  onClose,
  right,
}: {
  title: string;
  onBack?: () => void;
  onClose?: () => void;
  right?: ReactNode;
}) {
  const handler = onBack ?? onClose;
  return (
    <header className="flow-header">
      {handler ? (
        <button
          type="button"
          className="round-btn"
          aria-label={onBack ? 'Back' : 'Close'}
          onClick={handler}
        >
          <ArrowLeft size={22} />
        </button>
      ) : (
        <span className="round-spacer" />
      )}
      <h1 className="flow-title">{title}</h1>
      <div className="flow-header-right">{right ?? <span className="round-spacer" />}</div>
    </header>
  );
}

/** Modal-style full screen: dimmed top strip with a rounded white sheet. */
export function SheetScreen({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flow-screen sheet-flow', className)}>
      <div className="modal-sheet">{children}</div>
    </div>
  );
}

export function Sheet({
  title,
  onClose,
  children,
  className = '',
}: {
  title?: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  // Sheets always mount at the app shell, so a scrolled screen cannot clip them.
  const portalTarget = document.getElementById('app-shell') ?? document.body;
  return createPortal(
    <div className="sheet-layer">
      <button
        type="button"
        className="sheet-backdrop"
        aria-label="Close panel"
        onClick={onClose}
      />
      <section
        className={cx('sheet', className)}
        role="dialog"
        aria-modal="true"
        aria-label={title ?? 'Details'}
      >
        <div className="sheet-handle" aria-hidden="true" />
        {title && (
          <div className="sheet-head">
            <h2>{title}</h2>
            <button type="button" className="round-btn subtle" aria-label="Close" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
        )}
        <div className="sheet-body">{children}</div>
      </section>
    </div>,
    portalTarget,
  );
}

/* ------------------------------------------------------------------ */
/* Form controls                                                       */
/* ------------------------------------------------------------------ */

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={cx('switch', checked && 'on')}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" />
    </button>
  );
}

const NUMPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'] as const;

export function Numpad({
  onDigit,
  onDot,
  onBackspace,
}: {
  onDigit: (digit: string) => void;
  onDot: () => void;
  onBackspace: () => void;
}) {
  return (
    <div className="numpad" role="group" aria-label="Numeric keypad">
      {NUMPAD_KEYS.map((key) => {
        if (key === 'back') {
          return (
            <button
              key={key}
              type="button"
              className="num-key num-key-util"
              aria-label="Delete"
              onClick={onBackspace}
            >
              <ChevronLeft size={30} strokeWidth={2.6} />
            </button>
          );
        }
        return (
          <button
            key={key}
            type="button"
            className="num-key"
            aria-label={key === '.' ? 'Decimal point' : key}
            onClick={() => (key === '.' ? onDot() : onDigit(key))}
          >
            {key}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Success view                                                        */
/* ------------------------------------------------------------------ */

export function SuccessView({
  title,
  subtitle,
  note,
  onDone,
  onReceipt,
  doneLabel = 'Done',
  children,
}: {
  title: string;
  subtitle?: string;
  note?: string;
  onDone: () => void;
  onReceipt?: () => void;
  doneLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="success-view" role="status" aria-live="polite">
      <div className="success-top">
        <button type="button" className="round-btn" aria-label="Close" onClick={onDone}>
          <X size={21} />
        </button>
      </div>
      <div className="success-main">
        <div className="success-check">
          <Check size={32} strokeWidth={3.2} />
        </div>
        <h1 className="success-title">{title}</h1>
        {note && <p className="success-note-line">For {note}</p>}
        {subtitle && <p className="success-subtitle">{subtitle}</p>}
        {children}
      </div>
      <div className="success-bottom">
        {onReceipt && (
          <button type="button" className="btn btn-soft btn-block btn-lg" onClick={onReceipt}>
            Receipt
          </button>
        )}
        <button type="button" className="btn btn-black btn-block btn-lg" onClick={onDone}>
          {doneLabel}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Transaction rows                                                    */
/* ------------------------------------------------------------------ */

function txIconStyle(tx: Transaction, asset?: AssetDef, size = 44): ReactNode {
  if (tx.category === 'person') {
    return <Avatar name={tx.title} color={tx.avatarColor ?? '#333338'} size={size} />;
  }
  if (asset) {
    return <AssetBadge asset={asset} size={size} />;
  }
  // Cash App shows bank deposits and withdrawals as a solid green circle with a white $.
  if (tx.category === 'bank' || tx.type === 'cashout' || tx.type === 'add') {
    return (
      <span className="tx-icon tone-cash" style={{ width: size, height: size }} aria-hidden="true">
        <DollarSign size={Math.round(size * 0.52)} strokeWidth={2.6} />
      </span>
    );
  }
  let Icon = CreditCard;
  let tone = 'neutral';
  if (tx.category === 'card') {
    if (tx.icon === 'coffee') Icon = Coffee;
    else if (tx.icon === 'grocery') Icon = ShoppingCart;
    else if (tx.icon === 'transport') Icon = Car;
    else if (tx.icon === 'streaming') Icon = Play;
    else Icon = CreditCard;
  } else if (tx.category === 'income') {
    Icon = Banknote;
    tone = 'green';
  } else if (tx.category === 'bitcoin') {
    Icon = Bitcoin;
    tone = 'orange';
  } else if (tx.category === 'stock') {
    Icon = TrendingUp;
    tone = 'green';
  }
  return (
    <span
      className={cx('tx-icon', `tone-${tone}`)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
}

export function TxRow({
  tx,
  onClick,
}: {
  tx: Transaction;
  onClick?: (tx: Transaction) => void;
}) {
  const asset = tx.meta?.symbol ? getAsset(tx.meta.symbol) : undefined;
  return (
    <button type="button" className="tx-row" onClick={() => onClick?.(tx)}>
      <span className="tx-visual">{txIconStyle(tx, asset, 48)}</span>
      <span className="tx-main">
        <span className="tx-title">{tx.title}</span>
        <span className="tx-sub">{tx.note ?? tx.subtitle}</span>
        <span className="tx-when">{rowWhen(tx.date)}</span>
      </span>
      <span className="tx-right">
        <span className={cx('tx-amount', tx.amount > 0 && 'in')}>
          {signedMoney(tx.amount)}
        </span>
      </span>
    </button>
  );
}

export function TxIconLarge({ tx }: { tx: Transaction }) {
  const asset = tx.meta?.symbol ? getAsset(tx.meta.symbol) : undefined;
  return <span className="tx-visual tx-visual-lg">{txIconStyle(tx, asset, 64)}</span>;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

export function pillStyle(color: string): CSSProperties {
  return { color, background: `${color}1f` };
}

export function assetTradeSummary(units: number, asset: AssetDef): string {
  return `${assetQty(units, asset)} at $${asset.price.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
