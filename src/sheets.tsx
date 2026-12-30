import type { ReactNode } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronRight,
  Copy,
  DollarSign,
  Hash,
  Info,
  Landmark,
  ListX,
  LogOut,
  MessageCircle,
  RotateCcw,
  Send,
  User,
  X,
} from 'lucide-react';
import { assetQty, getAsset, moneyAbs, plainCopy, receiptWhen, signedMoney } from './data';
import { useStore } from './store';
import type { Transaction } from './types';
import { Sheet, TxIconLarge, cx } from './ui';
import { copyText } from './clipboard';
import { WITHDRAWAL_STATUS_LABEL } from './withdrawalProcessor';

export function BankSheet({
  onClose,
  onAddCash,
  onCashOut,
}: {
  onClose: () => void;
  onAddCash: () => void;
  onCashOut: () => void;
}) {
  const { paymentMethods } = useStore();

  return (
    <Sheet title="Accounts" onClose={onClose}>
      {paymentMethods.length > 0 ? (
        <div className="bank-list">
          {paymentMethods.map((method) => (
            <div className="bank-card" key={method.id}>
              <span className="bank-logo" style={{ background: '#1f2937' }} aria-hidden="true">
                <Landmark size={18} color="#fff" />
              </span>
              <div className="bank-info">
                <strong>
                  {method.label} ••{method.last4}
                </strong>
                <span>{method.frozen ? 'Frozen' : 'Linked account'}</span>
              </div>
              <span className={cx('pill', method.frozen ? 'pill-muted' : 'pill-green')}>
                {method.frozen ? 'Frozen' : 'Linked'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-card">
          <strong>No external bank account linked</strong>
          <span>
            Your available balance is held in this application&apos;s internal ledger. Add money adds an
            internal credit. Withdrawals are saved as internal requests for review. No external bank
            transfer is sent.
          </span>
        </div>
      )}

      <div className="sheet-actions two">
        <button
          type="button"
          className="btn btn-black"
          onClick={() => {
            onClose();
            onAddCash();
          }}
        >
          <ArrowDownToLine size={18} /> Add money
        </button>
        <button
          type="button"
          className="btn btn-soft"
          onClick={() => {
            onClose();
            onCashOut();
          }}
        >
          <ArrowUpFromLine size={18} /> Withdraw
        </button>
      </div>
    </Sheet>
  );
}

function ReceiptRow({
  icon,
  label,
  children,
  action,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rd-row">
      <span className="rd-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="rd-copy">
        <strong>{label}</strong>
        <span>{children}</span>
      </span>
      {action}
    </div>
  );
}

export function TransactionSheet({
  tx,
  onClose,
  onSendAgain,
}: {
  tx: Transaction;
  onClose: () => void;
  onSendAgain?: (tx: Transaction) => void;
}) {
  const { profile, withdrawals, notify } = useStore();
  const txId = `D-${tx.id.replace(/^tx_/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9) || '000000000'}`;
  const asset = tx.meta?.symbol ? getAsset(tx.meta.symbol) : undefined;
  const withdrawal = tx.meta?.withdrawalId
    ? withdrawals.find((item) => item.id === tx.meta?.withdrawalId)
    : undefined;
  const isWithdrawal = tx.type === 'cashout';
  const isAdd = tx.type === 'add';
  const isPerson = tx.category === 'person';
  const isIncoming = tx.amount > 0;
  const isPending = tx.status === 'pending';
  const internalWithdrawal = withdrawal?.provider === 'internal_request';

  let statusDetail = 'Transaction completed';
  if (isPending) statusDetail = 'Pending confirmation';
  else if (isWithdrawal) {
    statusDetail = internalWithdrawal
      ? 'Internal withdrawal request — no external bank transfer'
      : 'Withdrawal completed';
  } else if (isAdd) {
    statusDetail =
      tx.method === 'Demo wallet' || /demo/i.test(tx.subtitle)
        ? 'Added to your available balance (internal credit, not a bank deposit)'
        : 'Money added to your available balance';
  } else if (tx.category === 'card') statusDetail = 'Card purchase completed';
  else if (tx.category === 'bitcoin' || tx.category === 'stock') {
    statusDetail = 'Sandbox order filled at the displayed price';
  } else if (tx.category === 'income') statusDetail = 'Balance adjustment applied';
  else if (isPerson) {
    statusDetail =
      tx.type === 'send' ? 'Payment sent successfully' : 'Payment received successfully';
  }

  const copyValue = async (label: string, value: string) => {
    const ok = await copyText(value);
    notify(ok ? `${label} copied.` : `Could not copy ${label.toLowerCase()}.`);
  };

  return (
    <Sheet onClose={onClose} className="receipt-sheet">
      <div className="receipt-top">
        <button type="button" className="round-btn subtle" aria-label="Close receipt" onClick={onClose}>
          <X size={21} />
        </button>
      </div>

      <div className="receipt-identity">
        <TxIconLarge tx={tx} />
        <div className="receipt-identity-copy">
          <h2 className="receipt-name">{tx.title}</h2>
          <p className="receipt-when">{receiptWhen(tx.date)}</p>
          {tx.note && <p className="receipt-for">For {tx.note}</p>}
        </div>
      </div>

      <div className={cx('receipt-amount', isIncoming && 'in')}>{signedMoney(tx.amount)}</div>

      <div className="receipt-divider" />

      <h3 className="receipt-heading">Transaction details</h3>
      <div className="rd-list">
        <ReceiptRow
          icon={isPending ? <Info size={22} /> : <Check size={24} strokeWidth={2.4} />}
          label={isPending ? 'Pending' : 'Status'}
        >
          {statusDetail}
        </ReceiptRow>

        {isPerson && (
          <ReceiptRow icon={<User size={23} />} label="Payment between">
            {tx.type === 'send'
              ? `To: ${tx.title} ($${tx.meta?.cashtag ?? ''})`
              : `From: ${tx.title} ($${tx.meta?.cashtag ?? ''})`}
            <br />
            {tx.type === 'send'
              ? `From: You ($${profile.cashtag})`
              : `To: You ($${profile.cashtag})`}
          </ReceiptRow>
        )}

        {(isWithdrawal || isAdd) && (
          <ReceiptRow
            icon={<Landmark size={21} />}
            label={isWithdrawal ? (internalWithdrawal ? 'Request type' : 'Destination') : 'Source'}
          >
            {isWithdrawal
              ? internalWithdrawal
                ? 'Internal withdrawal request'
                : tx.subtitle.replace(/^To /, '')
              : tx.subtitle.replace(/^From /, '')}
          </ReceiptRow>
        )}

        {!isWithdrawal && (
          <ReceiptRow icon={<DollarSign size={21} />} label="Balance source">
            {tx.method ?? 'Available balance'}
          </ReceiptRow>
        )}

        {isWithdrawal && (
          <ReceiptRow icon={<DollarSign size={21} />} label="Transfer method">
            {internalWithdrawal
              ? 'Internal request'
              : plainCopy(tx.method ?? 'Withdrawal')}
          </ReceiptRow>
        )}

        {asset && tx.meta?.units !== undefined && (
          <ReceiptRow icon={<DollarSign size={22} />} label={`${asset.name} quantity`}>
            {assetQty(tx.meta.units, asset)}
            {tx.meta.price !== undefined ? ` at ${moneyAbs(tx.meta.price)}` : ''}
          </ReceiptRow>
        )}

        <ReceiptRow
          icon={<ListX size={23} />}
          label="Fees"
          action={
            <button
              type="button"
              className="rd-info"
              aria-label="About fees"
              onClick={() => notify('No fees apply to this transaction.')}
            >
              <Info size={21} />
            </button>
          }
        >
          None applied
        </ReceiptRow>

        {withdrawal && (
          <ReceiptRow icon={<RotateCcw size={22} />} label="Withdrawal status">
            {WITHDRAWAL_STATUS_LABEL[withdrawal.status]}
          </ReceiptRow>
        )}

        {tx.meta?.reference && (
          <ReceiptRow
            icon={<Hash size={21} />}
            label="Reference"
            action={
              <button
                type="button"
                className="rd-copy-btn"
                aria-label="Copy reference"
                onClick={() => copyValue('Reference', tx.meta?.reference ?? '')}
              >
                <Copy size={17} />
              </button>
            }
          >
            <span className="mono">{tx.meta.reference}</span>
          </ReceiptRow>
        )}

        <ReceiptRow
          icon={<Hash size={21} />}
          label="Transaction number"
          action={
            <button
              type="button"
              className="rd-copy-btn"
              aria-label="Copy transaction number"
              onClick={() => copyValue('Transaction number', `#${txId}`)}
            >
              <Copy size={17} />
            </button>
          }
        >
          <span className="mono">#{txId}</span>
        </ReceiptRow>
      </div>

      {isPerson && tx.meta?.cashtag && onSendAgain && (
        <>
          <div className="receipt-divider" />
          <h3 className="receipt-heading">What you can do</h3>
          <div className="rd-actions">
            <button type="button" className="rd-action" onClick={() => onSendAgain(tx)}>
              <Send size={23} />
              <span>Send again</span>
              <ChevronRight size={20} className="chevron" />
            </button>
          </div>
        </>
      )}

      <div className="receipt-divider" />

      <div className="receipt-legal">
        <strong>Receipt details</strong>
        <span>This receipt is generated from the stored transaction record.</span>
        <span>Test and internal records are kept separate from externally confirmed transactions.</span>
      </div>
    </Sheet>
  );
}

export function HelpSheet({
  onClose,
  onOpenSupport,
}: {
  onClose: () => void;
  onOpenSupport?: () => void;
}) {
  return (
    <Sheet title="Help & support" onClose={onClose}>
      <div className="faq-list">
        <details>
          <summary>How do I send money?</summary>
          <p>
            Tap Pay, enter an amount, choose a recipient or enter a $Cashtag, add an optional note,
            then confirm. The transfer posts to the secure account ledger.
          </p>
        </details>
        <details>
          <summary>How do I add money?</summary>
          <p>
            On Home or the Cashier, tap Add money and enter an amount. This adds an internal credit to
            your available balance. It is not an external bank deposit.
          </p>
        </details>
        <details>
          <summary>How do withdrawals work?</summary>
          <p>
            Withdraw creates an internal withdrawal request and reserves the amount. You can cancel
            the request while it is pending. No external bank transfer is sent unless a payout
            provider is linked.
          </p>
        </details>
        <details>
          <summary>Where is my account stored?</summary>
          <p>
            Your account, balance, and activity are stored on the application server and linked to
            your sign-in. You can use them again on any device.
          </p>
        </details>
        <details>
          <summary>Is the Cash Card a real payment card?</summary>
          <p>
            No. The Cash Card screen is a preview and settings panel. This app does not issue a
            physical or network-enabled card.
          </p>
        </details>
      </div>
      <button
        type="button"
        className="btn btn-soft btn-block"
        onClick={() => {
          onClose();
          onOpenSupport?.();
        }}
      >
        <MessageCircle size={17} /> Contact support
      </button>
    </Sheet>
  );
}

export function SignOutSheet({ onClose }: { onClose: () => void }) {
  const { signOut } = useStore();
  return (
    <Sheet title="Sign out?" onClose={onClose}>
      <p className="sheet-copy">
        Your account stays saved on the server. You can sign in again at any time.
      </p>
      <div className="sheet-actions two">
        <button type="button" className="btn btn-soft" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            onClose();
            signOut();
          }}
        >
          <LogOut size={17} /> Sign out
        </button>
      </div>
    </Sheet>
  );
}
