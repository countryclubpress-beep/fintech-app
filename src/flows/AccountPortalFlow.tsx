import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { cx } from '../ui';

interface CardProfile {
  id: string;
  display_name: string;
  network: string;
  cardholder_name: string;
  masked_number: string;
  expiry_month: number | null;
  expiry_year: number | null;
  appearance: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

interface SimulatedTransaction {
  id: string;
  title: string;
  type: string;
  amount_cents: number;
  status: string;
  decline_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface RealTransaction {
  id: string;
  kind: string;
  amountCents: number;
  reference: string;
  description: string;
  createdAt: string;
  status: string;
}

interface SecurityEvent {
  id: string;
  kind: string;
  detail: string;
  ip?: string;
  created_at: string;
}

type PortalTab =
  | 'overview'
  | 'account'
  | 'cards'
  | 'transactions'
  | 'generator'
  | 'status'
  | 'security'
  | 'activity';

const TABS: Array<{ id: PortalTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'account', label: 'Account settings' },
  { id: 'cards', label: 'Cards' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'generator', label: 'Generator' },
  { id: 'status', label: 'Status' },
  { id: 'security', label: 'Security' },
  { id: 'activity', label: 'Activity logs' },
];

async function api(path: string, options?: RequestInit) {
  const response = await fetch(path, { credentials: 'include', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || 'Request failed.');
  return data;
}

const jsonHeaders = { 'Content-Type': 'application/json' };

export function AccountPortalFlow({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<PortalTab>('overview');
  const [cards, setCards] = useState<CardProfile[]>([]);
  const [transactions, setTransactions] = useState<SimulatedTransaction[]>([]);
  const [realTxs, setRealTxs] = useState<RealTransaction[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEvent[]>([]);
  const [settings, setSettings] = useState({ defaultOutcome: 'accepted', declineReason: '' });
  const [previewState, setPreviewState] = useState<'active' | 'locked' | 'suspended'>('active');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [realKindFilter, setRealKindFilter] = useState('');
  const [realDateFrom, setRealDateFrom] = useState('');
  const [realDateTo, setRealDateTo] = useState('');
  const [accountInfo, setAccountInfo] = useState<any>(null);
  const [profileForm, setProfileForm] = useState({ fullName: '', cashtag: '', phone: '' });
  const [lockPassword, setLockPassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [pwForm, setPwForm] = useState({ current: '', next: '' });
  const [genForm, setGenForm] = useState({
    startDate: '2024-01-01',
    endDate: '2024-12-31',
    description: 'Generated test transaction',
    type: 'test_payment',
    status: 'completed',
    minAmount: '1.00',
    maxAmount: '50.00',
    count: '20',
  });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  const [cardForm, setCardForm] = useState({
    displayName: '',
    network: 'Visa',
    cardholderName: '',
    maskedNumber: '',
    expiryMonth: '',
    expiryYear: '',
    appearance: 'default',
    isDefault: false,
    editingId: null as string | null,
  });

  const [txForm, setTxForm] = useState({
    title: '',
    type: 'test_payment',
    amount: '',
    status: 'pending',
    declineReason: '',
  });
  const [editingTxId, setEditingTxId] = useState<string | null>(null);

  const loadCards = async () => {
    const data = await api('/api/portal/card-profiles');
    setCards(data.cardProfiles || []);
  };

  const loadTransactions = async () => {
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (typeFilter) params.set('type', typeFilter);
    const data = await api(`/api/portal/simulated-transactions?${params.toString()}`);
    setTransactions(data.simulatedTransactions || []);
  };

  const loadSettings = async () => {
    const data = await api('/api/portal/test-settings');
    setSettings({
      defaultOutcome: data.settings?.defaultOutcome || 'accepted',
      declineReason: data.settings?.declineReason || '',
    });
  };

  const loadActivity = async () => {
    const data = await api('/api/security-events');
    setSecurityEvents(data.events || []);
  };

  const applyAccount = (data: any) => {
    setAccountInfo(data);
    setRealTxs(data.transactions || []);
    setProfileForm({
      fullName: data.profile?.fullName || '',
      cashtag: data.profile?.cashtag || '',
      phone: data.profile?.phone || '',
    });
  };

  const loadAccount = async () => {
    const [data, state] = await Promise.all([api('/api/summary'), api('/api/portal/account-state')]);
    applyAccount(data);
    setPreviewState(state.previewState || 'active');
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await Promise.all([loadCards(), loadTransactions(), loadSettings(), loadAccount(), loadActivity()]);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load Account Administration.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (loading) return;
    loadTransactions().catch((e) => setError(e instanceof Error ? e.message : 'Failed to load transactions.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, typeFilter]);

  useEffect(() => {
    if (loading || tab !== 'activity') return;
    loadActivity().catch((e) => setError(e instanceof Error ? e.message : 'Failed to load activity logs.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const flash = (text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage(''), 2600);
  };

  const resetCardForm = () => {
    setCardForm({
      displayName: '',
      network: 'Visa',
      cardholderName: '',
      maskedNumber: '',
      expiryMonth: '',
      expiryYear: '',
      appearance: 'default',
      isDefault: false,
      editingId: null,
    });
  };

  const saveCard = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    const body = {
      displayName: cardForm.displayName,
      network: cardForm.network,
      cardholderName: cardForm.cardholderName,
      maskedNumber: cardForm.maskedNumber,
      expiryMonth: cardForm.expiryMonth ? Number(cardForm.expiryMonth) : null,
      expiryYear: cardForm.expiryYear ? Number(cardForm.expiryYear) : null,
      appearance: cardForm.appearance,
      isDefault: cardForm.isDefault,
    };
    try {
      if (cardForm.editingId) {
        await api(`/api/portal/card-profiles/${cardForm.editingId}`, {
          method: 'PATCH',
          headers: jsonHeaders,
          body: JSON.stringify(body),
        });
      } else {
        await api('/api/portal/card-profiles', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify(body),
        });
      }
      resetCardForm();
      await loadCards();
      flash(cardForm.editingId ? 'Card profile updated.' : 'Card profile added.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save card profile.');
    }
  };

  const deleteCard = async (id: string) => {
    if (!window.confirm('Remove this card profile?')) return;
    try {
      await api(`/api/portal/card-profiles/${id}`, { method: 'DELETE' });
      await loadCards();
      flash('Card profile removed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove card profile.');
    }
  };

  const editCard = (card: CardProfile) => {
    setCardForm({
      displayName: card.display_name,
      network: card.network,
      cardholderName: card.cardholder_name,
      maskedNumber: card.masked_number,
      expiryMonth: card.expiry_month ? String(card.expiry_month) : '',
      expiryYear: card.expiry_year ? String(card.expiry_year) : '',
      appearance: card.appearance,
      isDefault: Boolean(card.is_default),
      editingId: card.id,
    });
  };

  const resetTxForm = () => {
    setTxForm({ title: '', type: 'test_payment', amount: '', status: 'pending', declineReason: '' });
    setEditingTxId(null);
  };

  const editSimulated = (tx: SimulatedTransaction) => {
    setTxForm({
      title: tx.title,
      type: tx.type,
      amount: (tx.amount_cents / 100).toFixed(2),
      status: tx.status,
      declineReason: tx.decline_reason || '',
    });
    setEditingTxId(tx.id);
  };

  const saveSimulatedTransaction = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    const amountCents = Math.round(Number(txForm.amount) * 100);
    if (!Number.isFinite(amountCents) || amountCents === 0) {
      setError('Enter a non-zero amount.');
      return;
    }
    const body = {
      title: txForm.title,
      type: txForm.type,
      amountCents,
      status: txForm.status,
      declineReason: txForm.status === 'failed' ? txForm.declineReason || settings.declineReason || 'Declined' : null,
    };
    try {
      if (editingTxId) {
        await api(`/api/portal/simulated-transactions/${editingTxId}`, {
          method: 'PATCH',
          headers: jsonHeaders,
          body: JSON.stringify(body),
        });
      } else {
        await api('/api/portal/simulated-transactions', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify(body),
        });
      }
      resetTxForm();
      await loadTransactions();
      flash(editingTxId ? 'Test transaction updated.' : 'Test transaction created.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save test transaction.');
    }
  };

  const updateSimulated = async (id: string, patch: Record<string, unknown>) => {
    try {
      await api(`/api/portal/simulated-transactions/${id}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify(patch),
      });
      await loadTransactions();
      flash('Test transaction updated.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update transaction.');
    }
  };

  const deleteSimulatedTransaction = async (id: string) => {
    if (!window.confirm('Remove this simulated transaction?')) return;
    try {
      await api(`/api/portal/simulated-transactions/${id}`, { method: 'DELETE' });
      await loadTransactions();
      flash('Test transaction removed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove transaction.');
    }
  };

  const saveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      await api('/api/portal/test-settings', {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ defaultOutcome: settings.defaultOutcome, declineReason: settings.declineReason }),
      });
      flash('Test settings saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save test settings.');
    }
  };

  const setControl = async (patch: Record<string, boolean>) => {
    setError('');
    try {
      await api('/api/account/controls', { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(patch) });
      await loadAccount();
      flash('Account control saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update account control.');
    }
  };

  const toggleCardFreeze = async () => {
    setError('');
    const next = !accountInfo?.controls?.cardFrozen;
    try {
      await api('/api/card/freeze', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ frozen: next }) });
      await loadAccount();
      flash(next ? 'Cash Card frozen.' : 'Cash Card unfrozen.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update the Cash Card.');
    }
  };

  const setPreference = async (key: string, value: boolean) => {
    setError('');
    try {
      await api('/api/preferences', { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ [key]: value }) });
      await loadAccount();
      flash('Preference saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save preference.');
    }
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      const data = await api('/api/profile', {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({
          fullName: profileForm.fullName,
          cashtag: profileForm.cashtag,
          phone: profileForm.phone,
        }),
      });
      applyAccount(data);
      flash('Account settings saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save account settings.');
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      await api('/api/auth/password', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ currentPassword: pwForm.current, newPassword: pwForm.next }),
      });
      setPwForm({ current: '', next: '' });
      await loadActivity();
      flash('Password changed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to change password.');
    }
  };

  const lockAccount = async () => {
    if (!lockPassword) {
      setError('Enter your password to lock the account.');
      return;
    }
    setError('');
    try {
      await api('/api/account/controls', {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ locked: true, password: lockPassword }),
      });
      setLockPassword('');
      await Promise.all([loadAccount(), loadActivity()]);
      flash('Account locked.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to lock account.');
    }
  };

  const unlockAccount = async () => {
    if (!lockPassword) {
      setError('Enter your password to unlock the account.');
      return;
    }
    setError('');
    try {
      await api('/api/account/controls', {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ locked: false, password: lockPassword }),
      });
      setLockPassword('');
      await Promise.all([loadAccount(), loadActivity()]);
      flash('Account unlocked.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to unlock account.');
    }
  };

  const deleteAccount = async () => {
    if (!deletePassword) {
      setError('Enter your password to delete the account.');
      return;
    }
    if (!window.confirm('Delete this account and its data? This cannot be undone.')) return;
    setError('');
    setDeleting(true);
    try {
      await api('/api/auth/delete-account', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ password: deletePassword }),
      });
      window.location.href = '/';
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete the account.');
    } finally {
      setDeleting(false);
    }
  };

  const savePreviewState = async (next: 'active' | 'locked' | 'suspended') => {
    setError('');
    try {
      await api('/api/portal/account-state', {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ previewState: next }),
      });
      setPreviewState(next);
      flash('Account status preview saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save account status preview.');
    }
  };

  const generateHistory = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      const result = await api('/api/portal/simulated-transactions/generate', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          startDate: genForm.startDate,
          endDate: genForm.endDate,
          titles: [genForm.description || 'Generated test transaction'],
          types: [genForm.type],
          statuses: [genForm.status],
          minAmountCents: Math.round(Number(genForm.minAmount) * 100),
          maxAmountCents: Math.round(Number(genForm.maxAmount) * 100),
          count: Number(genForm.count),
        }),
      });
      await loadTransactions();
      flash(`Generated ${result.generated} test records. These are test records only.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate history.');
    }
  };

  const money = (cents: number) => `$${(Math.abs(cents) / 100).toFixed(2)}`;
  const when = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
  };

  const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const toMs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;
  const visibleTx = transactions.filter((tx) => {
    const t = new Date(tx.created_at).getTime();
    if (fromMs !== null && t < fromMs) return false;
    if (toMs !== null && t > toMs) return false;
    return true;
  });

  const realFromMs = realDateFrom ? new Date(`${realDateFrom}T00:00:00`).getTime() : null;
  const realToMs = realDateTo ? new Date(`${realDateTo}T23:59:59`).getTime() : null;
  const visibleReal = realTxs.filter((tx) => {
    if (realKindFilter && tx.kind !== realKindFilter) return false;
    const t = new Date(tx.createdAt).getTime();
    if (realFromMs !== null && t < realFromMs) return false;
    if (realToMs !== null && t > realToMs) return false;
    return true;
  });

  const prefs = accountInfo?.preferences || {};
  const controls = accountInfo?.controls || {};
  const realStatus = accountInfo?.user?.status || 'active';

  return (
    <div className="flow-screen account-portal-flow">
      <header className="flow-header">
        <button type="button" className="round-btn" aria-label="Back" onClick={onClose}>
          <ArrowLeft size={22} />
        </button>
        <h1 className="flow-title">Account Administration</h1>
        <span />
      </header>

      <div className="portal-tabs" role="tablist" aria-label="Account administration sections">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={cx('portal-tab', tab === item.id && 'active')}
            onClick={() => {
              setTab(item.id);
              setError('');
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flow-body account-portal-body">
        {error && (
          <p className="portal-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="portal-note portal-success" role="status">
            {message}
          </p>
        )}
        {loading && <p className="portal-loading">Loading…</p>}

        {!loading && tab === 'overview' && accountInfo && (
          <section className="portal-section">
            <h2>Account overview</h2>
            <p className="portal-note">Personal configuration for this account only.</p>
            <div className="portal-card-row">
              <div>
                <strong>Profile</strong>
                <span>
                  {accountInfo.profile?.fullName} • ${accountInfo.profile?.cashtag} • {accountInfo.user?.email}
                </span>
              </div>
            </div>
            <div className="portal-card-row">
              <div>
                <strong>Account status</strong>
                <span>
                  {realStatus}
                  {controls.locked ? ' • Locked' : ' • Unlocked'}
                </span>
              </div>
            </div>
            <div className="portal-card-row">
              <div>
                <strong>Available balance</strong>
                <span>{money(accountInfo.balances?.availableCents || 0)}</span>
              </div>
            </div>
            <div className="portal-card-row">
              <div>
                <strong>Cash Card</strong>
                <span>{controls.cardFrozen ? 'Frozen' : 'Active'}</span>
              </div>
            </div>
            <div className="portal-card-row">
              <div>
                <strong>Payment controls</strong>
                <span>
                  Outgoing {controls.outgoingEnabled ? 'enabled' : 'disabled'} • Incoming{' '}
                  {controls.incomingEnabled ? 'enabled' : 'disabled'}
                </span>
              </div>
            </div>
            <div className="portal-card-row">
              <div>
                <strong>Card profiles</strong>
                <span>{cards.length} saved</span>
              </div>
            </div>
            <p className="portal-note">
              Use the tabs above to manage account settings, cards, transactions, the generator, status,
              security, and activity logs.
            </p>
          </section>
        )}

        {!loading && tab === 'account' && accountInfo && (
          <section className="portal-section">
            <h2>Account settings</h2>
            <p className="portal-note">Changes apply to your own account only.</p>
            <form className="portal-form" onSubmit={saveProfile}>
              <label className="portal-field">
                <span>Full name</span>
                <input
                  value={profileForm.fullName}
                  onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                  placeholder="Full name"
                  maxLength={60}
                  required
                />
              </label>
              <label className="portal-field">
                <span>$Cashtag</span>
                <input
                  value={profileForm.cashtag}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      cashtag: e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase().slice(0, 20),
                    })
                  }
                  placeholder="cashtag"
                  maxLength={20}
                  required
                />
              </label>
              <label className="portal-field">
                <span>Phone</span>
                <input
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value.slice(0, 30) })}
                  placeholder="Phone (optional)"
                  maxLength={30}
                />
              </label>
              <button type="submit" className="btn btn-black btn-block">
                Save account settings
              </button>
              <p className="portal-note">
                Email: {accountInfo.user?.email} • Account ID: {accountInfo.user?.id}
              </p>
            </form>

            <h2>Preferences</h2>
            {[
              ['pushNotifications', 'Push notifications'],
              ['faceId', 'Require Face ID'],
              ['onlinePayments', 'Online payments'],
              ['contactless', 'Contactless'],
              ['roundUps', 'Round-ups'],
              ['publicProfile', 'Public profile'],
            ].map(([key, label]) => (
              <label key={key} className="portal-checkbox">
                <input
                  type="checkbox"
                  checked={Boolean(prefs[key])}
                  onChange={(e) => setPreference(key, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </section>
        )}

        {!loading && tab === 'cards' && (
          <section className="portal-section">
            <h2>Cash Card settings</h2>
            <div className="portal-card-row">
              <div>
                <strong>Cash Card</strong>
                <span>{controls.cardFrozen ? 'Frozen — card payments are blocked' : 'Active'}</span>
              </div>
              <button type="button" className="btn btn-surface" onClick={toggleCardFreeze}>
                {controls.cardFrozen ? 'Unfreeze' : 'Freeze'}
              </button>
            </div>
            <p className="portal-note">
              Card profiles below are personal settings for this account. They do not contain full card numbers.
            </p>

            <form className="portal-form" onSubmit={saveCard}>
              <h2>{cardForm.editingId ? 'Edit card profile' : 'Add card profile'}</h2>
              <label className="portal-field">
                <span>Display name</span>
                <input
                  placeholder="Display name"
                  value={cardForm.displayName}
                  onChange={(e) => setCardForm({ ...cardForm, displayName: e.target.value })}
                  required
                />
              </label>
              <div className="portal-row">
                <label className="portal-field">
                  <span>Network</span>
                  <select value={cardForm.network} onChange={(e) => setCardForm({ ...cardForm, network: e.target.value })}>
                    <option>Visa</option>
                    <option>Mastercard</option>
                    <option>Amex</option>
                    <option>Discover</option>
                  </select>
                </label>
                <label className="portal-field">
                  <span>Appearance</span>
                  <select value={cardForm.appearance} onChange={(e) => setCardForm({ ...cardForm, appearance: e.target.value })}>
                    <option value="default">Default</option>
                    <option value="dark">Dark</option>
                    <option value="color">Color</option>
                  </select>
                </label>
              </div>
              <label className="portal-field">
                <span>Cardholder name</span>
                <input
                  placeholder="Cardholder name"
                  value={cardForm.cardholderName}
                  onChange={(e) => setCardForm({ ...cardForm, cardholderName: e.target.value })}
                />
              </label>
              <label className="portal-field">
                <span>Last 4 digits</span>
                <input
                  placeholder="e.g. 4242"
                  inputMode="numeric"
                  maxLength={4}
                  value={cardForm.maskedNumber}
                  onChange={(e) => setCardForm({ ...cardForm, maskedNumber: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                />
              </label>
              <div className="portal-row">
                <label className="portal-field">
                  <span>Expiry month</span>
                  <input
                    placeholder="MM"
                    type="number"
                    min={1}
                    max={12}
                    value={cardForm.expiryMonth}
                    onChange={(e) => setCardForm({ ...cardForm, expiryMonth: e.target.value })}
                  />
                </label>
                <label className="portal-field">
                  <span>Expiry year</span>
                  <input
                    placeholder="YYYY"
                    type="number"
                    min={2000}
                    max={2100}
                    value={cardForm.expiryYear}
                    onChange={(e) => setCardForm({ ...cardForm, expiryYear: e.target.value })}
                  />
                </label>
              </div>
              <label className="portal-checkbox">
                <input
                  type="checkbox"
                  checked={cardForm.isDefault}
                  onChange={(e) => setCardForm({ ...cardForm, isDefault: e.target.checked })}
                />
                Default card
              </label>
              <div className="portal-row">
                <button type="submit" className="btn btn-black">
                  {cardForm.editingId ? 'Save changes' : 'Add card'}
                </button>
                {cardForm.editingId && (
                  <button type="button" className="btn btn-surface" onClick={resetCardForm}>
                    Cancel
                  </button>
                )}
              </div>
              <p className="portal-note">Only the last 4 digits are stored. Never enter a full card number, CVV, or PIN.</p>
            </form>

            <ul className="portal-list">
              {cards.map((card) => (
                <li key={card.id} className="portal-card-row">
                  <div>
                    <strong>{card.display_name}</strong>
                    <span>
                      {card.network} • {card.masked_number || 'No number'} • {card.expiry_month || '--'}/
                      {card.expiry_year || '--'}
                      {card.is_default ? ' • Default' : ''}
                    </span>
                  </div>
                  <div className="portal-actions">
                    <button type="button" onClick={() => editCard(card)}>
                      Edit
                    </button>
                    <button type="button" onClick={() => deleteCard(card.id)} aria-label="Delete card profile">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </li>
              ))}
              {cards.length === 0 && <li className="portal-empty">No card profiles yet.</li>}
            </ul>
          </section>
        )}

        {!loading && tab === 'transactions' && (
          <section className="portal-section">
            <h2>Transaction controls</h2>
            <p className="portal-note">These controls apply to your real wallet money movement.</p>
            <div className="portal-card-row">
              <div>
                <strong>Outgoing payments</strong>
                <span>{controls.outgoingEnabled ? 'Enabled' : 'Disabled'}</span>
              </div>
              <button
                type="button"
                className="btn btn-surface"
                onClick={() => setControl({ outgoingEnabled: !controls.outgoingEnabled })}
              >
                {controls.outgoingEnabled ? 'Turn off' : 'Turn on'}
              </button>
            </div>
            <div className="portal-card-row">
              <div>
                <strong>Incoming payments</strong>
                <span>{controls.incomingEnabled ? 'Enabled' : 'Disabled'}</span>
              </div>
              <button
                type="button"
                className="btn btn-surface"
                onClick={() => setControl({ incomingEnabled: !controls.incomingEnabled })}
              >
                {controls.incomingEnabled ? 'Turn off' : 'Turn on'}
              </button>
            </div>

            <h2>Real transaction history</h2>
            <div className="portal-row">
              <select value={realKindFilter} onChange={(e) => setRealKindFilter(e.target.value)} aria-label="Filter by type">
                <option value="">All types</option>
                <option value="transfer">Transfers</option>
                <option value="test_credit">Money added</option>
                <option value="deposit">Deposits</option>
                <option value="adjustment">Adjustments</option>
              </select>
            </div>
            <div className="portal-row">
              <input type="date" value={realDateFrom} onChange={(e) => setRealDateFrom(e.target.value)} aria-label="From date" />
              <input type="date" value={realDateTo} onChange={(e) => setRealDateTo(e.target.value)} aria-label="To date" />
            </div>
            <ul className="portal-list">
              {visibleReal.map((tx) => (
                <li key={tx.id} className="portal-card-row">
                  <div>
                    <strong>{tx.description || tx.kind}</strong>
                    <span>
                      {money(tx.amountCents)} • {tx.kind} • {tx.status} • {when(tx.createdAt)} • {tx.reference}
                    </span>
                  </div>
                </li>
              ))}
              {visibleReal.length === 0 && <li className="portal-empty">No real transactions match these filters.</li>}
            </ul>

            <h2>Test transaction controls</h2>
            <p className="portal-note">
              Test transactions are stored separately from real ledger history. They never change your real balance.
            </p>
            <form className="portal-form" onSubmit={saveSimulatedTransaction}>
              <h2>{editingTxId ? 'Edit test transaction' : 'Create test transaction'}</h2>
              <label className="portal-field">
                <span>Description</span>
                <input
                  placeholder="Description"
                  value={txForm.title}
                  onChange={(e) => setTxForm({ ...txForm, title: e.target.value })}
                  required
                />
              </label>
              <div className="portal-row">
                <label className="portal-field">
                  <span>Type</span>
                  <select value={txForm.type} onChange={(e) => setTxForm({ ...txForm, type: e.target.value })}>
                    <option value="test_payment">Test payment</option>
                    <option value="test_deposit">Test deposit</option>
                    <option value="test_withdrawal">Test withdrawal</option>
                  </select>
                </label>
                <label className="portal-field">
                  <span>Status</span>
                  <select value={txForm.status} onChange={(e) => setTxForm({ ...txForm, status: e.target.value })}>
                    <option value="completed">Accepted</option>
                    <option value="failed">Declined</option>
                    <option value="pending">Pending</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
              </div>
              <label className="portal-field">
                <span>Amount (dollars)</span>
                <input
                  placeholder="Amount (dollars)"
                  inputMode="decimal"
                  value={txForm.amount}
                  onChange={(e) => setTxForm({ ...txForm, amount: e.target.value })}
                  required
                />
              </label>
              {txForm.status === 'failed' && (
                <label className="portal-field">
                  <span>Decline reason</span>
                  <input
                    placeholder="Decline reason"
                    value={txForm.declineReason}
                    onChange={(e) => setTxForm({ ...txForm, declineReason: e.target.value })}
                  />
                </label>
              )}
              <div className="portal-row">
                <button type="submit" className="btn btn-black">
                  <Plus size={16} /> {editingTxId ? 'Save test transaction' : 'Add test transaction'}
                </button>
                {editingTxId && (
                  <button type="button" className="btn btn-surface" onClick={resetTxForm}>
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <h2>Test transaction records</h2>
            <div className="portal-row">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
                <option value="">All statuses</option>
                <option value="completed">Accepted</option>
                <option value="failed">Declined</option>
                <option value="pending">Pending</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by type">
                <option value="">All types</option>
                <option value="test_payment">Test payment</option>
                <option value="test_deposit">Test deposit</option>
                <option value="test_withdrawal">Test withdrawal</option>
              </select>
            </div>
            <div className="portal-row">
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="From date" />
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="To date" />
            </div>
            <ul className="portal-list">
              {visibleTx.map((tx) => (
                <li key={tx.id} className="portal-card-row">
                  <div>
                    <strong>{tx.title} (TEST)</strong>
                    <span>
                      {money(tx.amount_cents)} • {tx.status} • {tx.type} • {when(tx.created_at)}
                      {tx.decline_reason ? ` • ${tx.decline_reason}` : ''}
                    </span>
                  </div>
                  <div className="portal-actions">
                    <button type="button" onClick={() => editSimulated(tx)}>
                      Edit
                    </button>
                    <button type="button" onClick={() => updateSimulated(tx.id, { status: 'completed' })}>
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSimulated(tx.id, { status: 'failed', declineReason: settings.declineReason || 'Declined' })
                      }
                    >
                      Decline
                    </button>
                    <button type="button" onClick={() => deleteSimulatedTransaction(tx.id)} aria-label="Delete test transaction">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </li>
              ))}
              {visibleTx.length === 0 && <li className="portal-empty">No test transactions match these filters.</li>}
            </ul>
          </section>
        )}

        {!loading && tab === 'generator' && (
          <section className="portal-section">
            <h2>Historical test-data generator</h2>
            <form className="portal-form" onSubmit={generateHistory}>
              <p className="portal-note">Generated records are test data. They never change your real balance.</p>
              <div className="portal-row">
                <label className="portal-field">
                  <span>Start date</span>
                  <input
                    type="date"
                    value={genForm.startDate}
                    onChange={(e) => setGenForm({ ...genForm, startDate: e.target.value })}
                  />
                </label>
                <label className="portal-field">
                  <span>End date</span>
                  <input
                    type="date"
                    value={genForm.endDate}
                    onChange={(e) => setGenForm({ ...genForm, endDate: e.target.value })}
                  />
                </label>
              </div>
              <label className="portal-field">
                <span>Description</span>
                <input
                  placeholder="Description"
                  value={genForm.description}
                  onChange={(e) => setGenForm({ ...genForm, description: e.target.value })}
                />
              </label>
              <div className="portal-row">
                <label className="portal-field">
                  <span>Type</span>
                  <select value={genForm.type} onChange={(e) => setGenForm({ ...genForm, type: e.target.value })}>
                    <option value="test_payment">Test payment</option>
                    <option value="test_deposit">Test deposit</option>
                    <option value="test_withdrawal">Test withdrawal</option>
                  </select>
                </label>
                <label className="portal-field">
                  <span>Status</span>
                  <select value={genForm.status} onChange={(e) => setGenForm({ ...genForm, status: e.target.value })}>
                    <option value="completed">Accepted</option>
                    <option value="failed">Declined</option>
                    <option value="pending">Pending</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
              </div>
              <div className="portal-row">
                <label className="portal-field">
                  <span>Min amount</span>
                  <input
                    placeholder="Min amount"
                    inputMode="decimal"
                    value={genForm.minAmount}
                    onChange={(e) => setGenForm({ ...genForm, minAmount: e.target.value })}
                  />
                </label>
                <label className="portal-field">
                  <span>Max amount</span>
                  <input
                    placeholder="Max amount"
                    inputMode="decimal"
                    value={genForm.maxAmount}
                    onChange={(e) => setGenForm({ ...genForm, maxAmount: e.target.value })}
                  />
                </label>
              </div>
              <label className="portal-field">
                <span>Number of records (1-500)</span>
                <input
                  placeholder="Number of records (1-500)"
                  type="number"
                  min={1}
                  max={500}
                  value={genForm.count}
                  onChange={(e) => setGenForm({ ...genForm, count: e.target.value })}
                />
              </label>
              <button type="submit" className="btn btn-black btn-block">
                Generate test records
              </button>
            </form>

            <h2>Test transaction outcomes</h2>
            <form className="portal-form" onSubmit={saveSettings}>
              <label className="portal-field">
                <span>Default outcome</span>
                <select
                  value={settings.defaultOutcome}
                  onChange={(e) => setSettings({ ...settings, defaultOutcome: e.target.value })}
                >
                  <option value="accepted">Accept test transaction</option>
                  <option value="declined">Decline test transaction</option>
                  <option value="pending">Keep test transaction pending</option>
                  <option value="cancelled">Cancel test transaction</option>
                </select>
              </label>
              <label className="portal-field">
                <span>Default decline reason</span>
                <input
                  placeholder="Default decline reason"
                  value={settings.declineReason}
                  onChange={(e) => setSettings({ ...settings, declineReason: e.target.value })}
                />
              </label>
              <button type="submit" className="btn btn-surface btn-block">
                Save test settings
              </button>
              <p className="portal-note">
                These controls affect only simulated transactions and never override a real payment provider response.
              </p>
            </form>
          </section>
        )}

        {!loading && tab === 'status' && (
          <section className="portal-section">
            <h2>Account status</h2>
            <div className="portal-card-row">
              <div>
                <strong>Real account status</strong>
                <span>
                  {realStatus}
                  {controls.locked ? ' • Locked' : ' • Unlocked'}
                </span>
              </div>
            </div>
            <p className="portal-note">
              {controls.locked
                ? 'Your account is locked. Money movement is blocked until you unlock it in Security.'
                : 'Your account can move money while outgoing and incoming controls allow it.'}
            </p>

            <h2>Account status preview</h2>
            <p className="portal-note">
              Preview how the app labels your account in different states. This is a saved test setting. It does not
              lock, suspend, or restrict the real account.
            </p>
            <div className="portal-card-row">
              <div>
                <strong>Preview state</strong>
                <span>{previewState}</span>
              </div>
            </div>
            <div className="portal-row">
              <button
                type="button"
                className={cx('btn', previewState === 'active' ? 'btn-black' : 'btn-surface')}
                onClick={() => savePreviewState('active')}
              >
                Active
              </button>
              <button
                type="button"
                className={cx('btn', previewState === 'locked' ? 'btn-black' : 'btn-surface')}
                onClick={() => savePreviewState('locked')}
              >
                Locked
              </button>
              <button
                type="button"
                className={cx('btn', previewState === 'suspended' ? 'btn-black' : 'btn-surface')}
                onClick={() => savePreviewState('suspended')}
              >
                Suspended
              </button>
            </div>
          </section>
        )}

        {!loading && tab === 'security' && (
          <section className="portal-section">
            <h2>Security settings</h2>
            <div className="portal-card-row">
              <div>
                <strong>Password</strong>
                <span>Password is verified on the server.</span>
              </div>
            </div>
            <form className="portal-form" onSubmit={changePassword}>
              <label className="portal-field">
                <span>Current password</span>
                <input
                  type="password"
                  placeholder="Current password"
                  autoComplete="current-password"
                  value={pwForm.current}
                  onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })}
                  required
                />
              </label>
              <label className="portal-field">
                <span>New password</span>
                <input
                  type="password"
                  placeholder="8+ characters, letters and numbers"
                  autoComplete="new-password"
                  value={pwForm.next}
                  onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
                  required
                />
              </label>
              <button type="submit" className="btn btn-black btn-block">
                Change password
              </button>
              <p className="portal-note">Changing your password signs out your other sessions.</p>
            </form>

            <h2>Account lock</h2>
            <p className="portal-note">Locking the real account blocks money movement until you unlock it.</p>
            <form className="portal-form" onSubmit={(e) => e.preventDefault()}>
              <label className="portal-field">
                <span>Account password</span>
                <input
                  type="password"
                  placeholder="Account password"
                  autoComplete="current-password"
                  value={lockPassword}
                  onChange={(e) => setLockPassword(e.target.value)}
                />
              </label>
              <div className="portal-row">
                <button type="button" className="btn btn-black" onClick={lockAccount}>
                  Lock account
                </button>
                <button type="button" className="btn btn-surface" onClick={unlockAccount}>
                  Unlock account
                </button>
              </div>
              <p className="portal-note">Current state: {controls.locked ? 'Locked' : 'Unlocked'}.</p>
            </form>

            <h2>Delete account</h2>
            <p className="portal-note">
              This removes your sign-in and your account data. It cannot be undone.
            </p>
            <form
              className="portal-form"
              onSubmit={(e) => {
                e.preventDefault();
                deleteAccount();
              }}
            >
              <label className="portal-field">
                <span>Account password</span>
                <input
                  type="password"
                  placeholder="Account password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                />
              </label>
              <button type="submit" className="btn btn-surface btn-block" disabled={deleting}>
                {deleting ? 'Deleting...' : 'Delete account'}
              </button>
            </form>
          </section>
        )}

        {!loading && tab === 'activity' && (
          <section className="portal-section">
            <h2>Activity logs</h2>
            <p className="portal-note">Recent account and security activity for this account only.</p>
            <ul className="portal-list">
              {securityEvents.map((event) => (
                <li key={event.id} className="portal-card-row">
                  <div>
                    <strong>{event.kind.replace(/_/g, ' ')}</strong>
                    <span>
                      {event.detail || 'No detail'} • {when(event.created_at)}
                      {event.ip ? ` • ${event.ip}` : ''}
                    </span>
                  </div>
                </li>
              ))}
              {securityEvents.length === 0 && <li className="portal-empty">No activity recorded yet.</li>}
            </ul>
            <button type="button" className="btn btn-surface btn-block" onClick={() => loadActivity()}>
              Refresh activity
            </button>
          </section>
        )}
      </div>
    </div>
  );
}

export default AccountPortalFlow;
