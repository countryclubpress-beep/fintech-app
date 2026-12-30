import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Bitcoin,
  CreditCard,
  DollarSign,
  Search,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { moneyAbs, plainCopy, receiptWhen } from '../data';
import { useStore } from '../store';
import type { Contact, Transaction, WithdrawalRecord } from '../types';
import { Avatar, BotFace, Sheet, cx } from '../ui';

type FilterKey = 'all' | 'sent' | 'received' | 'card' | 'invest';
type StatusKey = 'all' | 'completed' | 'pending';
type DateKey = 'all' | 'today' | '7d' | '30d';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'sent', label: 'Sent' },
  { key: 'received', label: 'Received' },
  { key: 'card', label: 'Card' },
  { key: 'invest', label: 'Investing' },
];

const STATUS_FILTERS: { key: StatusKey; label: string }[] = [
  { key: 'all', label: 'All statuses' },
  { key: 'completed', label: 'Completed' },
  { key: 'pending', label: 'Pending' },
];

const DATE_FILTERS: { key: DateKey; label: string }[] = [
  { key: 'all', label: 'All dates' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
];

const MERCHANT_TONES = ['#FF3008', '#2F6BFF', '#7A3BFF', '#00A86B', '#E0A100', '#D6336C', '#0E8F9E'];

function matchesFilter(tx: Transaction, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'sent') return tx.type === 'send' || tx.type === 'cashout';
  if (filter === 'received') return tx.type === 'receive' || tx.type === 'add';
  if (filter === 'card') return tx.category === 'card';
  return tx.category === 'bitcoin' || tx.category === 'stock';
}

function withinDate(iso: string, dateFilter: DateKey): boolean {
  if (dateFilter === 'all') return true;
  const when = new Date(iso).getTime();
  if (Number.isNaN(when)) return true;
  const day = 24 * 60 * 60 * 1000;
  if (dateFilter === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return when >= start.getTime();
  }
  return Date.now() - when <= (dateFilter === '7d' ? 7 : 30) * day;
}

function monthHeading(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'This month';
  const now = new Date();
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()) {
    return 'This month';
  }
  return date.toLocaleDateString('en-US', {
    month: 'long',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

function firstDisplayName(name: string): string {
  if (name.startsWith('$')) return name;
  return name.trim().split(/\s+/)[0] || name;
}

function merchantTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return MERCHANT_TONES[hash % MERCHANT_TONES.length];
}

function TxMedia({ tx }: { tx: Transaction }) {
  if (tx.category === 'person') {
    return <Avatar name={tx.title} color={tx.avatarColor ?? '#333338'} size={66} />;
  }
  if (tx.category === 'bank' || tx.type === 'cashout' || tx.type === 'add') {
    return (
      <span className="act-ic act-ic-cash">
        <DollarSign size={34} strokeWidth={2.5} />
      </span>
    );
  }
  if (tx.category === 'income') {
    return (
      <span className="act-ic act-ic-cash">
        <Banknote size={31} strokeWidth={2} />
      </span>
    );
  }
  if (tx.category === 'bitcoin') {
    return (
      <span className="act-ic act-ic-btc">
        <Bitcoin size={32} strokeWidth={2.1} />
      </span>
    );
  }
  if (tx.category === 'stock') {
    return (
      <span className="act-ic act-ic-stock">
        <TrendingUp size={31} strokeWidth={2.1} />
      </span>
    );
  }
  if (tx.category === 'card') {
    if (!tx.title || /^card/i.test(tx.title)) {
      return (
        <span className="act-ic act-ic-card">
          <CreditCard size={29} strokeWidth={2} />
        </span>
      );
    }
    return (
      <span className="act-ic act-ic-mono" style={{ background: merchantTone(tx.title) }}>
        {tx.title.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <span className="act-ic act-ic-card">
      <DollarSign size={31} strokeWidth={2.4} />
    </span>
  );
}

const WITHDRAWAL_SUFFIX: Partial<Record<WithdrawalRecord['status'], string>> = {
  pending: ' · Pending',
  processing: ' · Processing',
  cancelled: ' · Cancelled',
  failed: ' · Failed',
  reversed: ' · Reversed',
  completed: '',
};

type RowItem =
  | { kind: 'tx'; date: string; tx: Transaction }
  | { kind: 'wd'; date: string; wd: WithdrawalRecord };

export function ActivityScreen({
  onOpenTx,
  onSearch,
  onOpenWithdrawal,
  onOpenProfile,
  onPay,
  onPayContact,
  onGetPaid,
}: {
  onOpenTx: (tx: Transaction) => void;
  onSearch: () => void;
  onOpenWithdrawal: (withdrawalId: string) => void;
  onOpenProfile: () => void;
  onPay: () => void;
  onPayContact: (contact: Contact) => void;
  onGetPaid: () => void;
}) {
  const { profile, transactions, withdrawals } = useStore();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [statusFilter, setStatusFilter] = useState<StatusKey>('all');
  const [dateFilter, setDateFilter] = useState<DateKey>('all');
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/contacts', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.contacts)) return;
        setContacts(data.contacts as Contact[]);
      })
      .catch(() => {
        /* the circle row still shows the Get paid shortcut */
      });
    return () => {
      active = false;
    };
  }, []);

  const withdrawalRequests = withdrawals.filter((item) => {
    if (!withinDate(item.createdAt, dateFilter)) return false;
    if (item.status === 'completed' && item.provider !== 'internal_request') return false;
    if (statusFilter === 'completed') return item.status === 'completed' || item.status === 'processing';
    if (statusFilter === 'pending') return item.status === 'pending' || item.status === 'processing';
    return true;
  });

  const filtered = transactions.filter((tx) => {
    if (!matchesFilter(tx, filter)) return false;
    if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
    if (!withinDate(tx.date, dateFilter)) return false;
    return true;
  });

  const groups = useMemo(() => {
    const items: RowItem[] = [
      ...filtered.map((tx) => ({ kind: 'tx' as const, date: tx.date, tx })),
      ...withdrawalRequests.map((wd) => ({ kind: 'wd' as const, date: wd.createdAt, wd })),
    ];
    items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const next: { label: string; items: RowItem[] }[] = [];
    items.forEach((item) => {
      const label = monthHeading(item.date);
      const last = next[next.length - 1];
      if (last && last.label === label) last.items.push(item);
      else next.push({ label, items: [item] });
    });
    return next;
  }, [filtered, withdrawalRequests]);

  const activeFilterCount =
    (filter !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0) + (dateFilter !== 'all' ? 1 : 0);

  const resetFilters = () => {
    setFilter('all');
    setStatusFilter('all');
    setDateFilter('all');
  };

  const filterButton = (
    <button
      type="button"
      className="cash-filter-btn"
      aria-label={activeFilterCount > 0 ? `Filter activity, ${activeFilterCount} active` : 'Filter activity'}
      onClick={() => setFilterOpen(true)}
    >
      <SlidersHorizontal size={18} />
      {activeFilterCount > 0 && <span className="cash-filter-count">{activeFilterCount}</span>}
    </button>
  );

  return (
    <div className="screen activity-screen cash-activity">
      <header className="cash-act-bar">
        <button
          type="button"
          className="ca-glass-btn"
          aria-label="Open payment keypad"
          onClick={onPay}
        >
          <BotFace size={26} />
        </button>
        <div className="cash-act-bar-right">
          <button
            type="button"
            className="ca-glass-btn"
            aria-label="Search activity"
            onClick={onSearch}
          >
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

      <div className="cash-people" role="group" aria-label="Quick actions and contacts">
        <button type="button" className="cash-person" onClick={onGetPaid}>
          <span className="cash-person-circle cash-person-green" aria-hidden="true">
            <Banknote size={31} strokeWidth={1.8} />
          </span>
          <span className="cash-person-name">Get paid</span>
        </button>
        {contacts.slice(0, 8).map((contact) => (
          <button
            key={contact.id}
            type="button"
            className="cash-person"
            aria-label={`Pay ${contact.name}`}
            onClick={() => onPayContact(contact)}
          >
            <span className="cash-person-circle">
              <Avatar name={contact.name} color={contact.color} size={72} />
            </span>
            <span className="cash-person-name">{firstDisplayName(contact.name)}</span>
          </button>
        ))}
      </div>

      {groups.length === 0 ? (
        <section className="cash-act-group">
          <div className="cash-act-heading">
            <h2>This month</h2>
            {filterButton}
          </div>
          <div className="cash-empty">
            <strong>{activeFilterCount > 0 ? 'No matching activity' : 'No activity yet'}</strong>
            <span>
              {activeFilterCount > 0
                ? 'Change or reset the filters to see more transactions.'
                : 'Send, receive, or add money to see it here.'}
            </span>
            {activeFilterCount > 0 && (
              <button type="button" className="cash-empty-btn" onClick={resetFilters}>
                Reset filters
              </button>
            )}
          </div>
        </section>
      ) : (
        groups.map((group, index) => (
          <section className="cash-act-group" key={group.label}>
            {index === 0 ? (
              <div className="cash-act-heading">
                <h2>{group.label}</h2>
                {filterButton}
              </div>
            ) : (
              <h2 className="cash-act-month">{group.label}</h2>
            )}
            <div className="cash-tx-list">
              {group.items.map((item) => {
                if (item.kind === 'wd') {
                  const { wd } = item;
                  const voided = wd.status === 'cancelled' || wd.status === 'failed' || wd.status === 'reversed';
                  return (
                    <button
                      key={`wd_${wd.id}`}
                      type="button"
                      className={cx('cash-tx-row', voided && 'is-declined')}
                      onClick={() => onOpenWithdrawal(wd.id)}
                    >
                      <span className="cash-tx-media" aria-hidden="true">
                        <span className="act-ic act-ic-cash">
                          <DollarSign size={34} strokeWidth={2.5} />
                        </span>
                      </span>
                      <span className="cash-tx-body">
                        <span className="cash-tx-title">
                          {wd.provider === 'internal_request' ? 'Withdrawal request' : 'Withdrawal'}
                        </span>
                        <span className="cash-tx-sub">{wd.destination}</span>
                        <span className="cash-tx-when">
                          {receiptWhen(wd.createdAt)}
                          {WITHDRAWAL_SUFFIX[wd.status] ?? ''}
                        </span>
                      </span>
                      <span className="cash-tx-amt">{moneyAbs(wd.amount)}</span>
                    </button>
                  );
                }
                const { tx } = item;
                const declined = tx.status === 'declined';
                const suffix =
                  tx.status === 'declined' ? ' · Declined' : tx.status === 'pending' ? ' · Pending' : '';
                const subtitle = plainCopy(tx.note ?? tx.subtitle) || 'Cash balance';
                const amountText = tx.amount < 0 ? moneyAbs(tx.amount) : `+${moneyAbs(tx.amount)}`;
                return (
                  <button
                    key={tx.id}
                    type="button"
                    className={cx('cash-tx-row', declined && 'is-declined')}
                    onClick={() => onOpenTx(tx)}
                  >
                    <span className="cash-tx-media" aria-hidden="true">
                      <TxMedia tx={tx} />
                    </span>
                    <span className="cash-tx-body">
                      <span className="cash-tx-title">{tx.title}</span>
                      <span className="cash-tx-sub">{subtitle}</span>
                      <span className="cash-tx-when">
                        {receiptWhen(tx.date)}
                        {suffix}
                      </span>
                    </span>
                    <span className="cash-tx-amt">{amountText}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}

      {filterOpen && (
        <Sheet title="Filters" onClose={() => setFilterOpen(false)}>
          <div className="cash-filter-section">
            <span className="cash-filter-label">Type</span>
            <div className="cash-filter-chips" role="group" aria-label="Transaction type">
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={cx('cash-chip', filter === item.key && 'active')}
                  aria-pressed={filter === item.key}
                  onClick={() => setFilter(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="cash-filter-section">
            <label className="cash-filter-label" htmlFor="activity-status-filter">
              Status
            </label>
            <select
              id="activity-status-filter"
              className="cash-filter-select"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as StatusKey)}
            >
              {STATUS_FILTERS.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div className="cash-filter-section">
            <label className="cash-filter-label" htmlFor="activity-date-filter">
              Date
            </label>
            <select
              id="activity-date-filter"
              className="cash-filter-select"
              value={dateFilter}
              onChange={(event) => setDateFilter(event.target.value as DateKey)}
            >
              {DATE_FILTERS.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div className="cash-filter-actions">
            <button
              type="button"
              className="btn btn-soft"
              onClick={resetFilters}
              disabled={activeFilterCount === 0}
            >
              Reset
            </button>
            <button type="button" className="btn btn-black" onClick={() => setFilterOpen(false)}>
              Done
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
