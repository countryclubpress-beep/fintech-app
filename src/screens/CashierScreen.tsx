import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  ChevronRight,
  CreditCard,
  Landmark,
  TrendingUp,
} from 'lucide-react';
import { moneyAbs } from '../data';
import { useStore } from '../store';
import type { Transaction } from '../types';
import { TxRow, cx } from '../ui';
import { WITHDRAWAL_STATUS_LABEL } from '../withdrawalProcessor';

export function CashierScreen({
  onBack,
  onAddMoney,
  onWithdraw,
  onOpenCard,
  onOpenInvest,
  onOpenActivity,
  onOpenWithdrawal,
  onOpenTx,
}: {
  onBack: () => void;
  onAddMoney: () => void;
  onWithdraw: () => void;
  onOpenCard: () => void;
  onOpenInvest: (mode: 'bitcoin' | 'stocks') => void;
  onOpenActivity: () => void;
  onOpenWithdrawal: (id: string) => void;
  onOpenTx: (tx: Transaction) => void;
}) {
  const { balance, pendingBalance, transactions, withdrawals, paymentMethods } = useStore();
  const activeWithdrawal = withdrawals.find(
    (item) => item.status === 'pending' || item.status === 'processing',
  );
  const recent = transactions.slice(0, 5);

  return (
    <div className="screen cashier-screen">
      <header className="screen-top">
        <button type="button" className="round-btn" aria-label="Back to Home" onClick={onBack}>
          <ArrowLeft size={22} />
        </button>
        <h1>Cashier</h1>
        <span className="round-spacer" />
      </header>

      <section className="cashier-balance-card">
        <span className="cashier-label">Available balance</span>
        <strong className="cashier-amount">{moneyAbs(balance)}</strong>
        {pendingBalance > 0.004 && (
          <span className="cashier-pending">Pending: {moneyAbs(pendingBalance)}</span>
        )}
        <div className="cashier-actions">
          <button type="button" className="btn btn-black" onClick={onAddMoney}>
            <ArrowDownToLine size={18} /> Add money
          </button>
          <button type="button" className="btn btn-surface" onClick={onWithdraw}>
            <ArrowUpFromLine size={18} /> Withdraw
          </button>
        </div>
      </section>

      {activeWithdrawal && (
        <button
          type="button"
          className="wd-banner"
          onClick={() => onOpenWithdrawal(activeWithdrawal.id)}
        >
          <span className="wd-banner-icon" aria-hidden="true">
            <span className="wd-spinner sm" />
          </span>
          <span className="wd-banner-copy">
            <strong>
              {activeWithdrawal.provider === 'internal_request'
                ? 'Withdrawal request pending'
                : 'Withdrawal in progress'}
            </strong>
            <span>
              {moneyAbs(activeWithdrawal.amount)} • {WITHDRAWAL_STATUS_LABEL[activeWithdrawal.status]}
            </span>
          </span>
          <ChevronRight size={18} />
        </button>
      )}

      <section className="cashier-section">
        <h2 className="section-title">Linked accounts</h2>
        {paymentMethods.length > 0 ? (
          <div className="cashier-list">
            {paymentMethods.map((method) => (
              <div key={method.id} className="cashier-row static">
                <span className="menu-icon">
                  <Landmark size={18} />
                </span>
                <span className="cashier-row-copy">
                  <strong>
                    {method.label} ••{method.last4}
                  </strong>
                  <span>{method.frozen ? 'Frozen' : 'Linked'}</span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-card">
            <strong>No external bank account linked</strong>
            <span>
              Add money credits your available balance. Withdrawals are saved as internal requests
              for review. No external bank transfer is sent.
            </span>
          </div>
        )}
      </section>

      <section className="cashier-section">
        <h2 className="section-title">Money tools</h2>
        <div className="cashier-list">
          <button type="button" className="cashier-row" onClick={onOpenCard}>
            <span className="menu-icon">
              <CreditCard size={18} />
            </span>
            <span className="cashier-row-copy">
              <strong>Cash Card</strong>
              <span>View card preview and controls</span>
            </span>
            <ChevronRight size={18} className="chevron" />
          </button>
          <button type="button" className="cashier-row" onClick={() => onOpenInvest('bitcoin')}>
            <span className="menu-icon">
              <TrendingUp size={18} />
            </span>
            <span className="cashier-row-copy">
              <strong>Bitcoin</strong>
              <span>Market data and sandbox trading</span>
            </span>
            <ChevronRight size={18} className="chevron" />
          </button>
        </div>
      </section>

      <section className="cashier-section">
        <div className="section-head">
          <h2 className="section-title">Recent activity</h2>
          <button type="button" className="text-btn" onClick={onOpenActivity}>
            See all
          </button>
        </div>
        {recent.length > 0 ? (
          <div className="tx-list">
            {recent.map((tx) => (
              <TxRow key={tx.id} tx={tx} onClick={onOpenTx} />
            ))}
          </div>
        ) : (
          <div className="empty-card">
            <strong>No activity yet</strong>
            <span>Your transactions will appear here.</span>
          </div>
        )}
      </section>
    </div>
  );
}
