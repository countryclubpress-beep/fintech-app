import { useEffect, useState } from 'react';
import { apiGet, apiSend, errorMessage } from '../api';

interface AdminInfo {
  id: string;
  email: string;
}

type Tab = 'overview' | 'users' | 'support' | 'transactions';

export default function AdminApp() {
  const [admin, setAdmin] = useState<AdminInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');

  useEffect(() => {
    apiGet('/api/admin/me')
      .then((data) => setAdmin(data.admin))
      .catch(() => setAdmin(null))
      .finally(() => setChecking(false));
  }, []);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setLoginError(null);
    try {
      const data = await apiSend('POST', '/api/admin/login', { email, password });
      setAdmin(data.admin);
      setPassword('');
    } catch (error) {
      setLoginError(errorMessage(error, 'Could not sign in.'));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    try {
      await apiSend('POST', '/api/admin/logout');
    } catch {
      /* ignore */
    }
    setAdmin(null);
  };

  if (checking) {
    return <div style={{ padding: 24, fontFamily: 'system-ui' }}>Loading admin portal...</div>;
  }

  if (!admin) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f5f5f7', fontFamily: 'system-ui' }}>
        <form
          onSubmit={login}
          style={{ width: 360, padding: 28, borderRadius: 20, background: '#fff', boxShadow: '0 10px 40px rgba(0,0,0,0.08)' }}
        >
          <h1 style={{ margin: '0 0 6px', fontSize: 24 }}>Admin portal</h1>
          <p style={{ margin: '0 0 18px', color: '#6b6b70', fontSize: 14 }}>Sign in with an administrator account.</p>
          {loginError && (
            <div style={{ marginBottom: 12, color: '#d70015', fontSize: 13 }} role="alert">
              {loginError}
            </div>
          )}
          <label style={{ display: 'block', marginBottom: 12, fontSize: 13, fontWeight: 600 }}>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ width: '100%', height: 44, marginTop: 6, border: 0, borderRadius: 12, background: '#f2f2f4', padding: '0 12px', fontSize: 14 }}
            />
          </label>
          <label style={{ display: 'block', marginBottom: 16, fontSize: 13, fontWeight: 600 }}>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ width: '100%', height: 44, marginTop: 6, border: 0, borderRadius: 12, background: '#f2f2f4', padding: '0 12px', fontSize: 14 }}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            style={{ width: '100%', height: 46, border: 0, borderRadius: 12, background: '#000', color: '#fff', fontSize: 15, fontWeight: 650, opacity: busy ? 0.5 : 1 }}
          >
            {busy ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f7', fontFamily: 'system-ui', color: '#000' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', background: '#fff', borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
        <div>
          <strong style={{ fontSize: 18 }}>Admin portal</strong>
          <span style={{ marginLeft: 12, color: '#6b6b70', fontSize: 13 }}>{admin.email}</span>
        </div>
        <button
          type="button"
          onClick={logout}
          style={{ border: 0, background: '#f2f2f4', borderRadius: 10, padding: '8px 12px', fontSize: 13, fontWeight: 600 }}
        >
          Sign out
        </button>
      </header>
      <nav style={{ display: 'flex', gap: 8, padding: '12px 20px', background: '#fff', borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
        {(['overview', 'users', 'support', 'transactions'] as Tab[]).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            style={{
              border: 0,
              borderRadius: 999,
              padding: '8px 14px',
              background: tab === item ? '#000' : '#f2f2f4',
              color: tab === item ? '#fff' : '#000',
              fontSize: 13,
              fontWeight: 600,
              textTransform: 'capitalize',
            }}
          >
            {item}
          </button>
        ))}
      </nav>
      <main style={{ padding: 20 }}>
        {tab === 'overview' && <OverviewTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'support' && <SupportTab />}
        {tab === 'transactions' && <TransactionsTab />}
      </main>
    </div>
  );
}

function OverviewTab() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiGet('/api/admin/overview')
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }, []);
  if (error) return <p style={{ color: '#d70015' }}>{error}</p>;
  if (!data) return <p>Loading...</p>;
  const items = [
    ['Users', data.users],
    ['Active users', data.activeUsers],
    ['Suspended', data.suspendedUsers],
    ['Pending deposits', `${data.pendingDeposits.count} (${(data.pendingDeposits.amountCents / 100).toFixed(2)})`],
    ['Active withdrawals', `${data.activeWithdrawals.count} (${(data.activeWithdrawals.amountCents / 100).toFixed(2)})`],
    ['Support unread', data.supportUnread],
    ['Ledger transactions', data.ledgerTransactions],
    ['Payment provider configured', data.provider?.stripe ? 'Yes' : 'No'],
  ];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ padding: 16, borderRadius: 16, background: '#fff', boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
          <div style={{ fontSize: 12, color: '#6b6b70', fontWeight: 600 }}>{label}</div>
          <div style={{ marginTop: 6, fontSize: 22, fontWeight: 750 }}>{value}</div>
        </div>
      ))}
    </div>
  );
}

function UsersTab() {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('active');
  const [locked, setLocked] = useState(false);
  const [outgoingEnabled, setOutgoingEnabled] = useState(true);
  const [incomingEnabled, setIncomingEnabled] = useState(true);
  const [cardFrozen, setCardFrozen] = useState(false);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustReference, setAdjustReference] = useState('');
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const fetchUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet(`/api/admin/users?q=${encodeURIComponent(query)}`);
      setUsers(data.users || []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openUser = async (id: string) => {
    setActionMessage(null);
    try {
      const data = await apiGet(`/api/admin/users/${id}`);
      setSelected(data);
      setStatus(data.user.status);
      setLocked(Boolean(data.summary?.controls?.locked));
      setOutgoingEnabled(data.summary?.controls?.outgoingEnabled !== false);
      setIncomingEnabled(data.summary?.controls?.incomingEnabled !== false);
      setCardFrozen(Boolean(data.summary?.controls?.cardFrozen));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const saveRestrictions = async () => {
    if (!selected) return;
    setBusyAction(true);
    setActionMessage(null);
    try {
      await apiSend('POST', `/api/admin/users/${selected.user.id}/restrictions`, {
        status,
        locked,
        outgoingEnabled,
        incomingEnabled,
        cardFrozen,
        reason,
      });
      setActionMessage('Restrictions updated.');
      await openUser(selected.user.id);
    } catch (err) {
      setActionMessage(errorMessage(err));
    } finally {
      setBusyAction(false);
    }
  };

  const [busyAction, setBusyAction] = useState(false);

  const saveAdjustment = async () => {
    if (!selected) return;
    const amountCents = Math.round(Number(adjustAmount) * 100);
    if (!Number.isFinite(amountCents) || amountCents === 0) {
      setActionMessage('Enter a non-zero amount.');
      return;
    }
    if (adjustReason.trim().length < 3) {
      setActionMessage('Enter a reason.');
      return;
    }
    if (!/^[A-Za-z0-9:_-]{4,60}$/.test(adjustReference.trim())) {
      setActionMessage('Enter a valid reference.');
      return;
    }
    setBusyAction(true);
    setActionMessage(null);
    try {
      await apiSend('POST', `/api/admin/users/${selected.user.id}/adjustments`, {
        amountCents,
        reason: adjustReason.trim(),
        reference: adjustReference.trim(),
      });
      setActionMessage('Adjustment posted.');
      setAdjustAmount('');
      setAdjustReason('');
      setAdjustReference('');
      await openUser(selected.user.id);
    } catch (err) {
      setActionMessage(errorMessage(err));
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: selected ? '320px 1fr' : '1fr', gap: 16 }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchUsers();
          }}
          style={{ display: 'flex', gap: 8, marginBottom: 12 }}
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search users"
            style={{ flex: 1, height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }}
          />
          <button type="submit" style={{ border: 0, borderRadius: 10, background: '#000', color: '#fff', padding: '0 12px', fontSize: 13, fontWeight: 600 }}>
            Search
          </button>
        </form>
        {loading && <p>Loading...</p>}
        {error && <p style={{ color: '#d70015', fontSize: 13 }}>{error}</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 520, overflowY: 'auto' }}>
          {users.map((user) => (
            <button
              key={user.id}
              type="button"
              onClick={() => openUser(user.id)}
              style={{
                textAlign: 'left',
                border: 0,
                borderRadius: 12,
                padding: 10,
                background: selected?.user?.id === user.id ? '#f2f2f4' : 'transparent',
              }}
            >
              <div style={{ fontWeight: 650, fontSize: 14 }}>{user.fullName || user.email}</div>
              <div style={{ fontSize: 12, color: '#6b6b70' }}>
                {user.email} • {user.cashtag} • ${(user.availableCents / 100).toFixed(2)}
              </div>
            </button>
          ))}
        </div>
      </div>

      {selected && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
            <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{selected.user.fullName}</h2>
            <div style={{ fontSize: 13, color: '#6b6b70', marginBottom: 8 }}>
              {selected.user.email} • ${selected.user.cashtag} • {selected.user.status}
            </div>
            <div style={{ fontSize: 13, color: '#6b6b70' }}>
              Available: ${((selected.summary?.balances?.availableCents || 0) / 100).toFixed(2)}
            </div>
          </div>

          <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Restrictions</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              <label style={{ fontSize: 13, fontWeight: 600 }}>
                Status
                <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: '100%', height: 38, marginTop: 4, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 8px' }}>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
              </label>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, marginTop: 22 }}>
                <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> Locked
              </label>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={outgoingEnabled} onChange={(e) => setOutgoingEnabled(e.target.checked)} /> Outgoing enabled
              </label>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={incomingEnabled} onChange={(e) => setIncomingEnabled(e.target.checked)} /> Incoming enabled
              </label>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={cardFrozen} onChange={(e) => setCardFrozen(e.target.checked)} /> Card frozen
              </label>
            </div>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason (optional)"
              style={{ width: '100%', height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13, marginBottom: 10 }}
            />
            <button
              type="button"
              onClick={saveRestrictions}
              disabled={busyAction}
              style={{ border: 0, borderRadius: 10, background: '#000', color: '#fff', padding: '8px 14px', fontSize: 13, fontWeight: 600, opacity: busyAction ? 0.5 : 1 }}
            >
              Save restrictions
            </button>
          </div>

          <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Ledger adjustment</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              <input
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                placeholder="Amount (dollars, signed)"
                style={{ height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }}
              />
              <input
                value={adjustReference}
                onChange={(e) => setAdjustReference(e.target.value)}
                placeholder="Reference"
                style={{ height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }}
              />
            </div>
            <input
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder="Reason"
              style={{ width: '100%', height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13, marginBottom: 10 }}
            />
            <button
              type="button"
              onClick={saveAdjustment}
              disabled={busyAction}
              style={{ border: 0, borderRadius: 10, background: '#000', color: '#fff', padding: '8px 14px', fontSize: 13, fontWeight: 600, opacity: busyAction ? 0.5 : 1 }}
            >
              Post adjustment
            </button>
          </div>

          {actionMessage && (
            <p style={{ fontSize: 13, color: actionMessage.includes('updated') || actionMessage.includes('posted') ? '#008a12' : '#d70015' }}>
              {actionMessage}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SupportTab() {
  const [conversations, setConversations] = useState<any[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);

  const fetchConversations = async () => {
    try {
      const data = await apiGet('/api/admin/support');
      setConversations(data.conversations || []);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  useEffect(() => {
    fetchConversations();
  }, []);

  const openConversation = async (userId: string) => {
    setSelectedUserId(userId);
    try {
      const data = await apiGet(`/api/admin/support/${userId}/messages`);
      setMessages(data.messages || []);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const sendReply = async () => {
    if (!selectedUserId || !reply.trim()) return;
    try {
      await apiSend('POST', `/api/admin/support/${selectedUserId}/messages`, { body: reply.trim() });
      setReply('');
      await openConversation(selectedUserId);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: selectedUserId ? '320px 1fr' : '1fr', gap: 16 }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
        {error && <p style={{ color: '#d70015', fontSize: 13 }}>{error}</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 520, overflowY: 'auto' }}>
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              onClick={() => openConversation(conversation.userId)}
              style={{
                textAlign: 'left',
                border: 0,
                borderRadius: 12,
                padding: 10,
                background: selectedUserId === conversation.userId ? '#f2f2f4' : 'transparent',
              }}
            >
              <div style={{ fontWeight: 650, fontSize: 14 }}>{conversation.fullName || conversation.email}</div>
              <div style={{ fontSize: 12, color: '#6b6b70' }}>
                {conversation.lastMessage || 'No messages'} {conversation.unread ? `• ${conversation.unread} unread` : ''}
              </div>
            </button>
          ))}
        </div>
      </div>

      {selectedUserId && (
        <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ flex: 1, maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {messages.map((message) => {
              const fromSupport = message.sender === 'support';
              return (
                <div
                  key={message.id}
                  style={{
                    alignSelf: fromSupport ? 'flex-end' : 'flex-start',
                    maxWidth: '82%',
                    padding: '10px 12px',
                    borderRadius: 16,
                    background: fromSupport ? '#000' : '#f2f2f4',
                    color: fromSupport ? '#fff' : '#000',
                    fontSize: 14,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {message.body}
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={reply}
              onChange={(e) => setReply(e.target.value.slice(0, 2000))}
              placeholder="Reply as support"
              style={{ flex: 1, height: 40, border: 0, borderRadius: 12, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }}
            />
            <button
              type="button"
              onClick={sendReply}
              style={{ border: 0, borderRadius: 12, background: '#000', color: '#fff', padding: '0 14px', fontSize: 13, fontWeight: 600 }}
            >
              Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function TransactionsTab() {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  const fetchRows = async () => {
    try {
      const data = await apiGet(
        `/api/admin/transactions?q=${encodeURIComponent(query)}&kind=${encodeURIComponent(kind)}&status=${encodeURIComponent(status)}`,
      );
      setRows(data.transactions || []);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  useEffect(() => {
    fetchRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ background: '#fff', borderRadius: 16, padding: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          fetchRows();
        }}
        style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}
      >
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" style={{ height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }} />
        <input value={kind} onChange={(e) => setKind(e.target.value)} placeholder="Kind" style={{ height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }} />
        <input value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Status" style={{ height: 38, border: 0, borderRadius: 10, background: '#f2f2f4', padding: '0 10px', fontSize: 13 }} />
        <button type="submit" style={{ border: 0, borderRadius: 10, background: '#000', color: '#fff', padding: '0 12px', fontSize: 13, fontWeight: 600 }}>Filter</button>
      </form>
      {error && <p style={{ color: '#d70015', fontSize: 13 }}>{error}</p>}
      <div style={{ maxHeight: 520, overflowY: 'auto' }}>
        {rows.map((row) => (
          <div key={row.id} style={{ padding: '8px 0', borderBottom: '1px solid rgba(0,0,0,0.06)', fontSize: 13 }}>
            <strong>{row.kind}</strong> • {row.status} • ${(row.amountCents / 100).toFixed(2)} • {row.fullName || row.email} • {row.reference}
          </div>
        ))}
      </div>
    </div>
  );
}