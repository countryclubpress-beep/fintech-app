// End-to-end test of the Worker Supabase backend (server/supabase.js) against
// an in-memory mock of Supabase Auth + PostgREST. This checks the HTTP contract
// (cookies, routes, query strings, response shapes) without a live project.
// The SQL rules themselves are tested separately in scripts/migrate/test-sql.mjs.
//
// Usage: node scripts/migrate/test-worker.mjs

import http from 'node:http';
import { randomUUID } from 'node:crypto';

const tables = {};
const T = (name) => (tables[name] ||= []);
const usersByEmail = new Map();
const usersById = new Map();
const accessTokens = new Map();
const refreshTokens = new Map();
const mailLog = [];

const now = () => new Date().toISOString();
const rnd = (p) => `${p}_${randomUUID().replace(/-/g, '')}`;
const profile = (id) => T('profiles').find((p) => p.id === id);
const acct = (uid, type) => T('accounts').find((a) => a.user_id === uid && a.type === `user_${type}`);
const cashAcct = (uid) => acct(uid, 'cash');
const holdAcct = (uid) => acct(uid, 'hold');
const postedTx = (id) => T('ledger_transactions').find((t) => t.id === id)?.status === 'posted';
const balanceOf = (accountId) =>
  T('ledger_entries').filter((e) => e.account_id === accountId && postedTx(e.transaction_id)).reduce((s, e) => s + e.amount_cents, 0);

function createAuthUser(email, password, meta = {}, confirmed = true) {
  const id = randomUUID();
  const user = { id, email: email.toLowerCase(), password: password || null, confirmed, meta };
  usersByEmail.set(user.email, user);
  usersById.set(id, user);
  // emulate public.handle_new_user() trigger
  if (!T('profiles').some((p) => p.id === id)) {
    const fullName = meta.full_name || email.split('@')[0];
    let tag = (meta.cashtag || fullName).toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user';
    while (T('profiles').some((p) => p.cashtag === tag)) tag = `${tag}${Math.floor(100 + Math.random() * 900)}`.slice(0, 20);
    T('profiles').push({ id, legacy_user_id: null, email: user.email, role: 'user', status: 'active', full_name: fullName, cashtag: tag, phone: '', avatar_color: '#00A86B', avatar_url: null, last_login_at: null, created_at: now(), updated_at: now() });
    T('accounts').push({ id: `acct:${id}:cash`, user_id: id, type: 'user_cash', name: 'Cash balance', created_at: now() });
    T('accounts').push({ id: `acct:${id}:hold`, user_id: id, type: 'user_hold', name: 'Reserved for withdrawals', created_at: now() });
    T('account_controls').push({ user_id: id, locked: false, lock_reason: null, outgoing_enabled: true, incoming_enabled: true, card_frozen: false, updated_at: now() });
    T('preferences').push({ user_id: id, push_notifications: true, face_id: false, online_payments: true, contactless: true, round_ups: false, privacy_public_profile: true, updated_at: now() });
    T('sandbox_accounts').push({ user_id: id, cash_cents: 100000, updated_at: now() });
    T('transaction_test_settings').push({ user_id: id, default_outcome: 'accepted', decline_reason: '', updated_at: now() });
    T('portal_account_states').push({ user_id: id, preview_state: 'active', updated_at: now() });
    T('notifications').push({ id: rnd('ntf'), user_id: id, kind: 'account', title: 'Welcome to Cash App', body: 'Your account is ready. Add money to start using your balance.', read: false, created_at: now() });
  }
  return user;
}

function issueSession(user) {
  const access = rnd('at');
  const refresh = rnd('rt');
  accessTokens.set(access, user.id);
  refreshTokens.set(refresh, user.id);
  return { access_token: access, refresh_token: refresh, expires_in: 3600, token_type: 'bearer', user: { id: user.id, email: user.email } };
}

function sessionFromAuthHeader(req) {
  const auth = req.headers.authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  const userId = accessTokens.get(token);
  return userId ? { user: usersById.get(userId), token } : { user: null, token };
}

function matchFilters(row, filters) {
  for (const [key, expr] of filters) {
    const value = row[key];
    if (expr.startsWith('eq.')) {
      const want = decodeURIComponent(expr.slice(3));
      if (String(value) !== want) return false;
    } else if (expr.startsWith('neq.')) {
      if (String(value) === decodeURIComponent(expr.slice(4))) return false;
    } else if (expr.startsWith('in.(')) {
      const list = expr.slice(4, -1).split(',').map((v) => decodeURIComponent(v).replace(/^"|"$/g, ''));
      if (!list.includes(String(value))) return false;
    } else if (expr === 'is.null') {
      if (value !== null && value !== undefined) return false;
    } else if (expr === 'is.true') {
      if (value !== true) return false;
    } else if (expr === 'is.false') {
      if (value !== false) return false;
    } else if (expr.startsWith('gt.')) {
      if (!(Number(value) > Number(expr.slice(3)))) return false;
    }
  }
  return true;
}

function queryRows(table, searchParams) {
  const reserved = new Set(['select', 'order', 'limit', 'on_conflict', 'columns']);
  const filters = [];
  let orExpr = null;
  for (const [key, val] of searchParams.entries()) {
    if (reserved.has(key)) continue;
    if (key === 'or') {
      orExpr = val;
      continue;
    }
    filters.push([key, val]);
  }
  let rows = T(table).filter((row) => matchFilters(row, filters));
  if (orExpr) {
    const inner = orExpr.replace(/^\(/, '').replace(/\)$/, '');
    const parts = inner.split(/,(?=[a-z_]+\.(?:eq|neq)\.)/);
    rows = rows.filter((row) =>
      parts.some((part) => {
        const idx = part.indexOf('.eq.');
        if (idx === -1) return false;
        const col = part.slice(0, idx);
        const want = part.slice(idx + 4);
        return String(row[col]) === want;
      }),
    );
  }
  const order = searchParams.get('order');
  if (order) {
    const [col, dir] = order.split('.');
    rows = [...rows].sort((a, b) => {
      const av = a[col];
      const bv = b[col];
      const cmp = av === bv ? 0 : av > bv ? 1 : -1;
      return dir === 'desc' ? -cmp : cmp;
    });
  }
  const limit = searchParams.get('limit');
  if (limit) rows = rows.slice(0, Number(limit));
  return rows.map((row) => ({ ...row }));
}

function walletError(status, code, error) {
  return { ok: false, status, code, error };
}

const moneyText = (cents) => `$${(cents / 100).toFixed(2)}`;

function withdrawalJson(id) {
  const w = T('withdrawals').find((x) => x.id === id);
  if (!w) return null;
  return {
    id: w.id,
    reference: w.reference,
    amountCents: w.amount_cents,
    status: w.status,
    destinationLabel: w.destination_label,
    paymentMethodId: w.payment_method_id,
    provider: w.provider,
    providerRef: w.provider_ref,
    failureReason: w.failure_reason,
    ledgerTxId: w.ledger_tx_id,
    createdAt: w.created_at,
    updatedAt: w.updated_at,
    completedAt: w.completed_at,
    reversedAt: w.reversed_at,
    events: T('withdrawal_events')
      .filter((ev) => ev.withdrawal_id === w.id)
      .sort((a, b) => a.id - b.id)
      .map((ev) => ({ at: ev.created_at, status: ev.status, message: ev.message })),
  };
}

let seq = 1000;
function nextId() {
  seq += 1;
  return seq;
}

function rpc(fn, args) {
  const uid = args.p_user;
  if (fn === 'wallet_balance') {
    const cash = cashAcct(uid)?.id;
    const hold = holdAcct(uid)?.id;
    return {
      availableCents: cash ? balanceOf(cash) : 0,
      holdCents: hold ? T('ledger_entries').filter((e) => e.account_id === hold).reduce((s, e) => s + e.amount_cents, 0) : 0,
      pendingCents: T('deposits').filter((d) => d.user_id === uid && d.status === 'pending').reduce((s, d) => s + d.amount_cents, 0),
      sandboxCashCents: T('sandbox_accounts').find((s) => s.user_id === uid)?.cash_cents || 0,
    };
  }
  if (fn === 'wallet_list_transactions') {
    const ids = new Set(T('accounts').filter((a) => a.user_id === uid).map((a) => a.id));
    const txMap = new Map();
    for (const e of T('ledger_entries')) {
      if (!ids.has(e.account_id)) continue;
      const t = T('ledger_transactions').find((x) => x.id === e.transaction_id);
      if (!t || t.status !== 'posted' || t.kind === 'withdrawal_hold' || t.kind === 'withdrawal_release') continue;
      const cur = txMap.get(t.id) || { ...t, amount: 0 };
      cur.amount += e.amount_cents;
      txMap.set(t.id, cur);
    }
    return [...txMap.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, 300)
      .map((t) => ({ id: t.id, kind: t.kind, amountCents: t.amount, reference: t.reference, description: t.description || '', metadata: t.metadata || {}, createdAt: t.created_at, status: t.status }));
  }
  if (fn === 'withdrawal_list') {
    return T('withdrawals')
      .filter((w) => w.user_id === uid)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, 100)
      .map((w) => withdrawalJson(w.id));
  }
  if (fn === 'wallet_transfer') {
    const sender = profile(args.p_sender);
    const tag = String(args.p_to_cashtag || '').trim().replace(/^\$/, '').toLowerCase();
    if (!/^[a-z0-9_]{2,20}$/.test(tag)) return walletError(400, 'invalid_cashtag', 'Enter a valid $Cashtag.');
    if (!sender) return walletError(401, 'unauthenticated', 'Sign in to continue.');
    const recipient = T('profiles').find((p) => p.cashtag === tag);
    if (!recipient) return walletError(404, 'recipient_not_found', `No account was found for $${tag}.`);
    if (recipient.id === args.p_sender) return walletError(400, 'self_transfer', 'You cannot send money to yourself.');
    const sc = T('account_controls').find((c) => c.user_id === args.p_sender) || {};
    if (sender.status !== 'active') return walletError(403, 'account_inactive', 'This account is not active. Contact support.');
    if (sc.locked) return walletError(403, 'account_locked', 'Your account is locked. Unlock it to send money.');
    if (sc.outgoing_enabled === false) return walletError(403, 'outgoing_disabled', 'Outgoing transfers are turned off in your account controls.');
    const rc = T('account_controls').find((c) => c.user_id === recipient.id) || {};
    if (recipient.status !== 'active' || rc.locked || rc.incoming_enabled === false) return walletError(403, 'recipient_incoming_disabled', `$${tag} cannot receive money right now.`);
    const key = args.p_idempotency_key ? `${args.p_sender}:${String(args.p_idempotency_key).slice(0, 120)}` : null;
    if (key) {
      const existing = T('ledger_transactions').find((t) => t.idempotency_key === key);
      if (existing) return { ok: true, duplicate: true, transactionId: existing.id, reference: existing.reference };
    }
    if (!Number.isInteger(args.p_amount_cents) || args.p_amount_cents <= 0) return walletError(400, 'invalid_amount', 'Enter an amount greater than $0.00.');
    if (args.p_amount_cents > 5000000) return walletError(400, 'amount_too_large', 'This amount is above the single transfer limit.');
    const bal = balanceOf(cashAcct(args.p_sender)?.id);
    if (bal < args.p_amount_cents) return walletError(400, 'insufficient_funds', `Not enough cash. You have ${moneyText(bal)}.`);
    const txId = rnd('ltx');
    const ref = `TR-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    T('ledger_transactions').push({ id: txId, user_id: args.p_sender, kind: 'transfer', status: 'posted', reference: ref, description: args.p_note || '', metadata: { from_tag: sender.cashtag, to_tag: recipient.cashtag, note: args.p_note || '' }, idempotency_key: key, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: cashAcct(args.p_sender).id, amount_cents: -args.p_amount_cents, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: cashAcct(recipient.id).id, amount_cents: args.p_amount_cents, created_at: now() });
    if (args.p_request_id) {
      const req = T('transfer_requests').find((r) => r.id === args.p_request_id && r.payer_id === args.p_sender && r.requester_id === recipient.id && r.status === 'pending');
      if (req) Object.assign(req, { status: 'paid', ledger_tx_id: txId, updated_at: now() });
    }
    T('notifications').push({ id: rnd('ntf'), user_id: recipient.id, kind: 'request', title: `You received ${moneyText(args.p_amount_cents)}`, body: `${sender.full_name} ($${sender.cashtag}) sent you money.`, read: false, created_at: now() });
    T('app_events').push({ id: nextId(), user_id: recipient.id, kind: 'transfer', created_at: now() });
    T('app_events').push({ id: nextId(), user_id: args.p_sender, kind: 'transfer', created_at: now() });
    return { ok: true, duplicate: false, transactionId: txId, reference: ref, amountCents: args.p_amount_cents, to: { id: recipient.id, name: recipient.full_name, cashtag: recipient.cashtag }, createdAt: now() };
  }
  if (fn === 'wallet_test_credit') {
    const p = profile(uid);
    const c = T('account_controls').find((x) => x.user_id === uid) || {};
    if (!p) return walletError(401, 'unauthenticated', 'Sign in to continue.');
    if (p.status !== 'active') return walletError(403, 'account_inactive', 'This account is not active.');
    if (c.locked) return walletError(403, 'account_locked', 'Your account is locked.');
    if (!Number.isInteger(args.p_amount_cents) || args.p_amount_cents < 1 || args.p_amount_cents > 5000000) return walletError(400, 'invalid_amount', 'Enter a test credit between $0.01 and $50,000.00.');
    const key = args.p_idempotency_key ? `${uid}:${String(args.p_idempotency_key).slice(0, 120)}` : null;
    if (key) {
      const existing = T('ledger_transactions').find((t) => t.idempotency_key === key);
      if (existing) return { ok: true, duplicate: true, transactionId: existing.id };
    }
    const txId = rnd('ltx');
    const ref = `TC-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    T('ledger_transactions').push({ id: txId, user_id: uid, kind: 'test_credit', status: 'posted', reference: ref, description: 'Money added', metadata: { test: true, amountCents: args.p_amount_cents }, idempotency_key: key, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: cashAcct(uid).id, amount_cents: args.p_amount_cents, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: 'platform:clearing', amount_cents: -args.p_amount_cents, created_at: now() });
    T('simulated_transactions').push({ id: rnd('simtx'), user_id: uid, title: 'Money added', type: 'test_deposit', amount_cents: args.p_amount_cents, status: 'completed', decline_reason: null, created_at: now(), updated_at: now() });
    T('notifications').push({ id: rnd('ntf'), user_id: uid, kind: 'deposit', title: 'Money added', body: 'simulated', read: false, created_at: now() });
    T('app_events').push({ id: nextId(), user_id: uid, kind: 'test_credit', created_at: now() });
    return { ok: true, duplicate: false, transactionId: txId, reference: ref, amountCents: args.p_amount_cents };
  }
  if (fn === 'wallet_withdrawal_request') {
    const p = profile(uid);
    if (!p) return walletError(401, 'unauthenticated', 'Sign in to continue.');
    if (!Number.isInteger(args.p_amount_cents) || args.p_amount_cents <= 0) return walletError(400, 'invalid_amount', 'Enter a withdrawal amount greater than $0.00.');
    if (args.p_amount_cents > 5000000) return walletError(400, 'amount_too_large', 'This amount is above the single withdrawal limit.');
    const key = args.p_idempotency_key ? String(args.p_idempotency_key).slice(0, 120) : null;
    if (key) {
      const existing = T('withdrawals').find((w) => w.user_id === uid && w.idempotency_key === key);
      if (existing) return { ok: true, duplicate: true, withdrawal: withdrawalJson(existing.id) };
    }
    const c = T('account_controls').find((x) => x.user_id === uid) || {};
    if (p.status !== 'active') return walletError(403, 'account_inactive', 'This account is not active.');
    if (c.locked) return walletError(403, 'account_locked', 'Your account is locked.');
    if (c.outgoing_enabled === false) return walletError(403, 'outgoing_disabled', 'Outgoing transfers are turned off.');
    const bal = balanceOf(cashAcct(uid)?.id);
    if (bal < args.p_amount_cents) return walletError(400, 'insufficient_funds', `Not enough cash. You have ${moneyText(bal)}.`);
    const wdId = rnd('wd');
    const ref = `WR-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    const txId = rnd('ltx');
    T('withdrawals').push({ id: wdId, user_id: uid, amount_cents: args.p_amount_cents, reference: ref, status: 'pending', destination_label: 'Internal withdrawal request', payment_method_id: null, provider: 'internal_request', provider_ref: null, idempotency_key: key, failure_reason: null, ledger_tx_id: txId, created_at: now(), updated_at: now(), completed_at: null, reversed_at: null });
    T('ledger_transactions').push({ id: txId, user_id: uid, kind: 'withdrawal_hold', status: 'posted', reference: `wd-hold:${wdId}`, description: 'Funds reserved for internal withdrawal request', metadata: { withdrawal_id: wdId, internal_request: true }, idempotency_key: null, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: cashAcct(uid).id, amount_cents: -args.p_amount_cents, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: holdAcct(uid).id, amount_cents: args.p_amount_cents, created_at: now() });
    T('withdrawal_events').push({ id: nextId(), withdrawal_id: wdId, status: 'pending', message: 'Withdrawal request submitted. Funds are reserved pending review. No external bank transfer has been sent.', created_at: now() });
    T('app_events').push({ id: nextId(), user_id: uid, kind: 'withdrawal', created_at: now() });
    return { ok: true, duplicate: false, withdrawal: withdrawalJson(wdId) };
  }
  if (fn === 'wallet_cancel_withdrawal') {
    const w = T('withdrawals').find((x) => x.id === args.p_id && x.user_id === args.p_user);
    if (!w) return walletError(404, 'not_found', 'Withdrawal request not found.');
    if (w.provider !== 'internal_request') return walletError(400, 'not_cancellable', 'Only internal withdrawal requests can be cancelled here.');
    if (w.status !== 'pending') return walletError(409, 'not_pending', 'This withdrawal request is no longer pending.');
    const txId = rnd('ltx');
    Object.assign(w, { status: 'cancelled', failure_reason: 'Cancelled by user', updated_at: now() });
    T('ledger_transactions').push({ id: txId, user_id: w.user_id, kind: 'withdrawal_release', status: 'posted', reference: `wd-cancel:${w.id}`, description: 'Withdrawal request cancelled, funds released', metadata: { withdrawal_id: w.id }, idempotency_key: null, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: holdAcct(w.user_id).id, amount_cents: -w.amount_cents, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: cashAcct(w.user_id).id, amount_cents: w.amount_cents, created_at: now() });
    T('withdrawal_events').push({ id: nextId(), withdrawal_id: w.id, status: 'cancelled', message: 'Withdrawal request cancelled. Funds returned to your available balance.', created_at: now() });
    T('notifications').push({ id: rnd('ntf'), user_id: w.user_id, kind: 'withdrawal', title: 'Withdrawal request cancelled', body: 'cancelled', read: false, created_at: now() });
    T('app_events').push({ id: nextId(), user_id: w.user_id, kind: 'withdrawal', created_at: now() });
    return { ok: true, withdrawal: withdrawalJson(w.id) };
  }
  if (fn === 'withdrawal_json') {
    return withdrawalJson(args.p_id);
  }
  if (fn === 'wallet_sandbox_trade') {
    let acctRow = T('sandbox_accounts').find((s) => s.user_id === uid);
    if (!acctRow) {
      acctRow = { user_id: uid, cash_cents: 0, updated_at: now() };
      T('sandbox_accounts').push(acctRow);
    }
    if (args.p_amount_cents <= 0) return walletError(400, 'invalid_amount', 'Enter an amount greater than $0.00.');
    const symbol = args.p_symbol;
    const price = args.p_price_cents;
    if (args.p_side === 'buy') {
      if (acctRow.cash_cents < args.p_amount_cents) return walletError(400, 'insufficient_sandbox_cash', 'Not enough sandbox cash for this order.');
      const units = args.p_amount_cents / price;
      acctRow.cash_cents -= args.p_amount_cents;
      let holding = T('sandbox_holdings').find((h) => h.user_id === uid && h.symbol === symbol);
      if (!holding) {
        holding = { user_id: uid, symbol, units: 0, cost_basis_cents: 0, updated_at: now() };
        T('sandbox_holdings').push(holding);
      }
      holding.units += units;
      holding.cost_basis_cents += args.p_amount_cents;
      return { ok: true, side: 'buy', symbol, amountCents: args.p_amount_cents, units, priceCents: price, sandbox: true };
    }
    const holding = T('sandbox_holdings').find((h) => h.user_id === uid && h.symbol === symbol);
    if (!holding || holding.units <= 0) return walletError(400, 'no_holding', 'You do not hold this asset in the sandbox.');
    const max = Math.floor(holding.units * price + 1e-6);
    const sellAll = args.p_amount_cents >= max - 1;
    const value = sellAll ? max : args.p_amount_cents;
    const unitsSold = sellAll ? holding.units : args.p_amount_cents / price;
    holding.units = sellAll ? 0 : holding.units - unitsSold;
    holding.cost_basis_cents = sellAll ? 0 : Math.round(holding.cost_basis_cents * (1 - unitsSold / (holding.units + unitsSold)));
    acctRow.cash_cents += value;
    return { ok: true, side: 'sell', symbol, amountCents: value, units: unitsSold, priceCents: price, sandbox: true };
  }
  if (fn === 'admin_overview') {
    return {
      users: T('profiles').length,
      activeUsers: T('profiles').filter((p) => p.status === 'active' && p.role === 'user').length,
      suspendedUsers: T('profiles').filter((p) => p.status === 'suspended').length,
      pendingDeposits: { count: T('deposits').filter((d) => d.status === 'pending').length, amountCents: 0 },
      activeWithdrawals: { count: T('withdrawals').filter((w) => ['pending', 'processing'].includes(w.status)).length, amountCents: 0 },
      supportUnread: 0,
      ledgerTransactions: T('ledger_transactions').filter((t) => t.status === 'posted').length,
      provider: { stripe: false },
    };
  }
  if (fn === 'admin_list_users') {
    const q = String(args.p_query || '').toLowerCase();
    return T('profiles')
      .filter((p) => !q || p.email.includes(q) || p.full_name.toLowerCase().includes(q) || p.cashtag.includes(q) || p.id.includes(q))
      .map((p) => {
        const c = T('account_controls').find((x) => x.user_id === p.id) || {};
        return { id: p.id, email: p.email, role: p.role, status: p.status, fullName: p.full_name, cashtag: p.cashtag, createdAt: p.created_at, lastLoginAt: p.last_login_at, availableCents: balanceOf(cashAcct(p.id)?.id), locked: !!c.locked, outgoingEnabled: c.outgoing_enabled !== false, incomingEnabled: c.incoming_enabled !== false, cardFrozen: !!c.card_frozen };
      });
  }
  if (fn === 'admin_user_ledger') {
    return T('ledger_transactions')
      .filter((t) => t.user_id === args.p_user)
      .map((t) => ({ id: t.id, kind: t.kind, status: t.status, reference: t.reference, description: t.description || '', createdAt: t.created_at, userCents: T('ledger_entries').filter((e) => e.transaction_id === t.id).reduce((s, e) => s + e.amount_cents, 0) }));
  }
  if (fn === 'admin_transactions') {
    return T('ledger_transactions')
      .filter((t) => (!args.p_kind || t.kind === args.p_kind) && (!args.p_status || t.status === args.p_status))
      .map((t) => {
        const p = profile(t.user_id) || {};
        return { id: t.id, userId: t.user_id, email: p.email || '', fullName: p.full_name || '', cashtag: p.cashtag || '', kind: t.kind, status: t.status, reference: t.reference, description: t.description || '', metadata: t.metadata || {}, amountCents: T('ledger_entries').filter((e) => e.transaction_id === t.id).reduce((s, e) => s + e.amount_cents, 0), createdAt: t.created_at };
      });
  }
  if (fn === 'wallet_admin_adjustment') {
    const admin = profile(args.p_admin);
    if (!admin || admin.role !== 'admin' || admin.status !== 'active') return walletError(403, 'forbidden', 'Administrator access is required.');
    const target = profile(args.p_user);
    if (!target) return walletError(404, 'not_found', 'User not found.');
    if (!Number.isInteger(args.p_amount_cents) || args.p_amount_cents === 0) return walletError(400, 'invalid_amount', 'Enter a non-zero adjustment amount.');
    if (String(args.p_reason || '').length < 3) return walletError(400, 'reason_required', 'Enter a reason for this adjustment.');
    if (!/^[A-Za-z0-9:_-]{4,60}$/.test(String(args.p_reference || ''))) return walletError(400, 'invalid_reference', 'Enter a unique reference.');
    if (T('ledger_transactions').some((t) => t.reference === args.p_reference)) return walletError(409, 'reference_exists', 'That reference was already used.');
    if (args.p_amount_cents < 0 && balanceOf(cashAcct(args.p_user)?.id) < -args.p_amount_cents) return walletError(400, 'insufficient_funds', 'The user does not have enough available cash for this debit.');
    const txId = rnd('ltx');
    T('ledger_transactions').push({ id: txId, user_id: args.p_user, kind: 'adjustment', status: 'posted', reference: args.p_reference, description: args.p_reason, metadata: {}, idempotency_key: null, created_by: args.p_admin, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: cashAcct(args.p_user).id, amount_cents: args.p_amount_cents, created_at: now() });
    T('ledger_entries').push({ id: nextId(), transaction_id: txId, account_id: 'platform:adjustments', amount_cents: -args.p_amount_cents, created_at: now() });
    T('admin_audit_logs').push({ id: rnd('aud'), admin_user_id: args.p_admin, action: 'ledger.adjustment', target_type: 'user', target_id: args.p_user, details: { amountCents: args.p_amount_cents, reference: args.p_reference, reason: args.p_reason }, created_at: now() });
    return { ok: true, transactionId: txId, reference: args.p_reference, amountCents: args.p_amount_cents };
  }
  throw new Error(`mock: unknown rpc ${fn}`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  let body = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }
  const send = (status, data, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(data === undefined ? '' : JSON.stringify(data));
  };
  const path = url.pathname;

  try {
    // ---------- GoTrue mock ----------
    if (path === '/auth/v1/signup' && req.method === 'POST') {
      const email = String(body.email || '').toLowerCase();
      if (usersByEmail.has(email)) return send(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
      const user = createAuthUser(email, body.password, body.data || {}, true);
      return send(200, issueSession(user));
    }
    if (path === '/auth/v1/token') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const user = usersByEmail.get(String(body.email || '').toLowerCase());
        if (!user || !user.password || user.password !== body.password) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        if (!user.confirmed) return send(400, { error: 'invalid_grant', error_code: 'email_not_confirmed', error_description: 'Email not confirmed' });
        return send(200, issueSession(user));
      }
      if (grant === 'refresh_token') {
        const userId = refreshTokens.get(body.refresh_token);
        if (!userId) return send(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
        refreshTokens.delete(body.refresh_token);
        return send(200, issueSession(usersById.get(userId)));
      }
      if (grant === 'pkce') {
        if (body.auth_code === 'good-code') return send(200, issueSession(usersByEmail.get('alice@example.com')));
        return send(400, { error: 'invalid_grant' });
      }
    }
    if (path === '/auth/v1/user' && req.method === 'GET') {
      const { user } = sessionFromAuthHeader(req);
      if (!user) return send(401, { msg: 'invalid JWT' });
      return send(200, { id: user.id, email: user.email });
    }
    if (path === '/auth/v1/user' && req.method === 'PUT') {
      const { user } = sessionFromAuthHeader(req);
      if (!user) return send(401, { msg: 'invalid JWT' });
      if (body?.password) user.password = body.password;
      return send(200, { id: user.id, email: user.email });
    }
    if (path === '/auth/v1/logout') {
      const { token } = sessionFromAuthHeader(req);
      accessTokens.delete(token);
      return send(204);
    }
    if (path === '/auth/v1/recover') {
      mailLog.push({ type: 'recover', email: body?.email, redirect: url.searchParams.get('redirect_to') });
      return send(200, {});
    }
    if (path === '/auth/v1/resend') {
      mailLog.push({ type: 'resend', email: body?.email });
      return send(200, {});
    }
    if (path === '/auth/v1/verify') {
      if (body?.token_hash === 'recovery-ok' && body?.type === 'recovery') return send(200, issueSession(usersByEmail.get('alice@example.com')));
      if (body?.token_hash === 'signup-ok' && body?.type === 'signup') return send(200, issueSession(usersByEmail.get('bob@example.com')));
      return send(403, { msg: 'invalid token' });
    }
    const logoutAll = path.match(/^\/auth\/v1\/admin\/users\/([^/]+)\/logout$/);
    if (logoutAll && req.method === 'POST') {
      for (const [token, userId] of [...refreshTokens.entries()]) if (userId === logoutAll[1]) refreshTokens.delete(token);
      return send(204);
    }
    const adminDelete = path.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (adminDelete && req.method === 'DELETE') {
      const id = adminDelete[1];
      const user = usersById.get(id);
      if (!user) return send(404, { msg: 'User not found' });
      usersById.delete(id);
      usersByEmail.delete(user.email);
      for (const [token, uid] of [...accessTokens.entries()]) if (uid === id) accessTokens.delete(token);
      for (const [token, uid] of [...refreshTokens.entries()]) if (uid === id) refreshTokens.delete(token);
      // cascade
      for (const table of Object.keys(tables)) {
        if (table === 'profiles') T(table).splice(0, T(table).length, ...T(table).filter((r) => r.id !== id));
        else T(table).splice(0, T(table).length, ...T(table).filter((r) => r.user_id !== id));
      }
      return send(204);
    }
    if (path === '/auth/v1/admin/users' && req.method === 'POST') {
      const user = createAuthUser(body.email, body.password, body.user_metadata || {}, true);
      return send(200, { id: user.id, email: user.email });
    }

    // ---------- PostgREST mock ----------
    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.slice('/rest/v1/rpc/'.length);
      return send(200, rpc(fn, body || {}));
    }
    if (path.startsWith('/rest/v1/')) {
      const table = path.slice('/rest/v1/'.length);
      if (req.method === 'HEAD') {
        return send(200, undefined, { 'content-range': `0-0/${T(table).length}` });
      }
      if (req.method === 'GET') {
        return send(200, queryRows(table, url.searchParams));
      }
      if (req.method === 'POST') {
        const rows = Array.isArray(body) ? body : [body];
        const onConflict = url.searchParams.get('on_conflict');
        const prefer = req.headers.prefer || '';
        for (const row of rows) {
          if (onConflict && prefer.includes('ignore-duplicates') && T(table).some((r) => r[onConflict] === row[onConflict])) continue;
          if (onConflict && prefer.includes('merge-duplicates')) {
            const existing = T(table).find((r) => r[onConflict] === row[onConflict]);
            if (existing) {
              Object.assign(existing, row);
              continue;
            }
          }
          T(table).push({ ...row });
        }
        if (prefer.includes('return=representation')) return send(201, rows);
        return send(201);
      }
      if (req.method === 'PATCH') {
        const reserved = new Set(['select', 'order', 'limit', 'on_conflict']);
        const filters = [...url.searchParams.entries()].filter(([k]) => !reserved.has(k));
        const matched = T(table).filter((row) => matchFilters(row, filters));
        for (const row of matched) Object.assign(row, body || {});
        if ((req.headers.prefer || '').includes('return=representation')) return send(200, matched);
        return send(204);
      }
      if (req.method === 'DELETE') {
        const reserved = new Set(['select', 'order', 'limit', 'on_conflict']);
        const filters = [...url.searchParams.entries()].filter(([k]) => !reserved.has(k));
        const remaining = T(table).filter((row) => !matchFilters(row, filters));
        T(table).splice(0, T(table).length, ...remaining);
        return send(204);
      }
    }
    send(404, { error: `mock: no route ${req.method} ${path}` });
  } catch (error) {
    send(500, { error: String(error.stack || error) });
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

// Seed platform accounts and a cached BTC market.
T('accounts').push({ id: 'platform:clearing', user_id: null, type: 'clearing', name: 'clearing', created_at: now() });
T('accounts').push({ id: 'platform:adjustments', user_id: null, type: 'adjustments', name: 'adjustments', created_at: now() });
const ttl = Date.now() + 120_000;
T('market_cache').push({ key: 'btc:price', value: { priceUsd: 50000, priceCents: 5000000, change24hPct: 1.5 }, updated_at: Date.now(), expires_at: ttl });
T('market_cache').push({ key: 'btc:series:1D', value: { series: [[Date.now() - 3600000, 49000], [Date.now(), 50000]], rangeChangePct: 2.0 }, updated_at: Date.now(), expires_at: ttl });

const env = {
  SUPABASE_URL: base,
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  APP_ORIGIN: 'https://app.example',
};
const { handleSupabaseApi } = await import('../../server/supabase.js');

const jar = new Map();
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
function applySetCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const cookie of list) {
    const [pair] = cookie.split(';');
    const idx = pair.indexOf('=');
    const name = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (!value || /Max-Age=0/i.test(cookie)) jar.delete(name);
    else jar.set(name, value);
  }
}
let passed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) passed += 1;
  else {
    failures.push(`${name}${detail ? ` -> ${detail}` : ''}`);
    console.error(`FAIL ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}
async function call(method, path, body, { useCookies = true } = {}) {
  const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
  if (useCookies && jar.size) headers.cookie = cookieHeader();
  const request = new Request(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await handleSupabaseApi(request, env, { waitUntil() {} });
  applySetCookies(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

// ---- auth + registration ----
const regA = await call('POST', '/api/auth/register', { fullName: 'Alice One', email: 'alice@example.com', password: 'Passw0rdx', cashtag: 'alice' }, { useCookies: false });
check('register returns 201 with summary', regA.status === 201 && regA.data.ok === true && regA.data.user?.email === 'alice@example.com', JSON.stringify(regA.data).slice(0, 200));
check('register sets session cookies', jar.has('ca_session') && jar.has('ca_refresh'));
check('register creates profile and accounts', regA.data.profile?.cashtag === 'alice' && regA.data.balances?.sandboxCashCents === 100000);

const regB = await call('POST', '/api/auth/register', { fullName: 'Bob Two', email: 'bob@example.com', password: 'Passw0rdx', cashtag: 'bob' });
check('second user registers', regB.status === 201 && regB.data.profile?.cashtag === 'bob');
const bobJar = new Map(jar);
const bobId = regB.data.user.id;
const aliceId = regA.data.user.id;

// duplicate email/cashtag
const dupEmail = await call('POST', '/api/auth/register', { fullName: 'X', email: 'alice@example.com', password: 'Passw0rdx' }, { useCookies: false });
check('duplicate email rejected with 409', dupEmail.status === 409 && dupEmail.data.code === 'email_taken', JSON.stringify(dupEmail.data));

// Bob logout, then test session restore
await call('POST', '/api/auth/logout');
check('logout clears cookies', !jar.has('ca_session') && !jar.has('ca_refresh'));
const afterLogout = await call('GET', '/api/summary');
check('summary without session is 401', afterLogout.status === 401 && afterLogout.data.code === 'unauthenticated');

// login bob
const loginB = await call('POST', '/api/auth/login', { email: 'bob@example.com', password: 'Passw0rdx' }, { useCookies: false });
check('login returns summary + cookies', loginB.status === 200 && loginB.data.ok === true && jar.has('ca_session'), JSON.stringify(loginB.data).slice(0, 200));

// session restore after refresh with expired access token -> refresh cookie works
const stale = jar.get('ca_session');
accessTokens.delete(stale);
const restored = await call('GET', '/api/summary');
check('expired access token is refreshed automatically', restored.status === 200 && restored.data.user?.id === bobId && jar.get('ca_session') !== stale, `status=${restored.status}`);

// wrong password
const wrongLogin = await call('POST', '/api/auth/login', { email: 'bob@example.com', password: 'nope' }, { useCookies: false });
check('wrong password returns 401', wrongLogin.status === 401 && wrongLogin.data.code === 'invalid_credentials');

// ---- wallet: alice credits and sends to bob ----
jar.clear();
for (const [k, v] of bobJar) jar.set(k, v);
// Bob's session may have been invalidated by logout? bobJar was captured before logout of alice's session. Log bob in again to be safe.
await call('POST', '/api/auth/login', { email: 'alice@example.com', password: 'Passw0rdx' });
const emptyTransfer = await call('POST', '/api/transfers', { cashtag: 'bob', amountCents: 500, note: 'lunch' });
check('transfer with empty balance rejected', emptyTransfer.status === 400 && emptyTransfer.data.code === 'insufficient_funds', JSON.stringify(emptyTransfer.data));

const credit = await call('POST', '/api/test-credits', { amountCents: 10000, idempotencyKey: 'seed-1' });
check('test credit added', credit.status === 201 && credit.data.ok === true && credit.data.transactionId, JSON.stringify(credit.data));
const transfer = await call('POST', '/api/transfers', { cashtag: 'bob', amountCents: 1500, note: 'lunch', idempotencyKey: 'tr-1' });
check('transfer succeeds', transfer.status === 200 && transfer.data.ok === true && transfer.data.duplicate === false && transfer.data.reference?.startsWith('TR-'), JSON.stringify(transfer.data));
check('transfer response has recipient info', transfer.data.to?.cashtag === 'bob' && transfer.data.to?.name === 'Bob Two');
const transferDup = await call('POST', '/api/transfers', { cashtag: 'bob', amountCents: 1500, note: 'lunch', idempotencyKey: 'tr-1' });
check('duplicate transfer returns same transaction', transferDup.status === 200 && transferDup.data.duplicate === true && transferDup.data.transactionId === transfer.data.transactionId);
const tooLarge = await call('POST', '/api/transfers', { cashtag: 'bob', amountCents: 99999999 });
check('transfer above limit rejected', tooLarge.status === 400 && tooLarge.data.code === 'amount_too_large');
const selfTx = await call('POST', '/api/transfers', { cashtag: 'alice', amountCents: 100 });
check('self transfer rejected', selfTx.status === 400 && selfTx.data.code === 'self_transfer');

const summaryA = await call('GET', '/api/summary');
check('alice balance after credit and transfer', summaryA.data.balances?.availableCents === 8500, JSON.stringify(summaryA.data.balances));
check('alice sees her transactions', (summaryA.data.transactions || []).length === 2 && summaryA.data.transactions.some((t) => t.id === transfer.data.transactionId && t.amountCents === -1500), JSON.stringify(summaryA.data.transactions));

// ---- withdrawal request + cancel ----
const wd = await call('POST', '/api/withdrawals', { amountCents: 2000, idempotencyKey: 'wd-1' });
check('internal withdrawal request created', wd.status === 201 && wd.data.withdrawal?.status === 'pending' && wd.data.withdrawal?.provider === 'internal_request', JSON.stringify(wd.data).slice(0, 200));
const wdBusy = await call('POST', '/api/withdrawals', { amountCents: 2000, idempotencyKey: 'wd-1' });
check('duplicate withdrawal idempotent', wdBusy.status === 201 && wdBusy.data.duplicate === true && wdBusy.data.withdrawal?.id === wd.data.withdrawal?.id);
const sumHold = await call('GET', '/api/summary');
check('withdrawal reserves funds', sumHold.data.balances?.availableCents === 6500 && sumHold.data.balances?.holdCents === 2000, JSON.stringify(sumHold.data.balances));
const cancelled = await call('POST', `/api/withdrawals/${wd.data.withdrawal.id}/cancel`);
check('withdrawal cancel succeeds', cancelled.status === 200 && cancelled.data.withdrawal?.status === 'cancelled' && cancelled.data.withdrawal?.events?.length >= 2, JSON.stringify(cancelled.data).slice(0, 200));
const cancelledAgain = await call('POST', `/api/withdrawals/${wd.data.withdrawal.id}/cancel`);
check('second cancel returns 409', cancelledAgain.status === 409 && cancelledAgain.data.code === 'not_pending');
const sumBack = await call('GET', '/api/summary');
check('cancel returns funds', sumBack.data.balances?.availableCents === 8500 && sumBack.data.balances?.holdCents === 0, JSON.stringify(sumBack.data.balances));

// ---- account controls ----
const lockWrong = await call('PATCH', '/api/account/controls', { locked: true, password: 'wrong' });
check('lock requires correct password', lockWrong.status === 400 && lockWrong.data.code === 'wrong_password');
const lockOk = await call('PATCH', '/api/account/controls', { locked: true, password: 'Passw0rdx' });
check('lock succeeds', lockOk.status === 200 && lockOk.data.controls?.locked === true);
const lockedTransfer = await call('POST', '/api/transfers', { cashtag: 'bob', amountCents: 100, idempotencyKey: 'tr-locked' });
check('locked account cannot transfer', lockedTransfer.status === 403 && lockedTransfer.data.code === 'account_locked');
const unlockOk = await call('PATCH', '/api/account/controls', { locked: false, password: 'Passw0rdx' });
check('unlock succeeds', unlockOk.status === 200 && unlockOk.data.controls?.locked === false);
const outgoingOff = await call('PATCH', '/api/account/controls', { outgoingEnabled: false });
check('outgoing toggle works', outgoingOff.status === 200 && outgoingOff.data.controls?.outgoingEnabled === false);
const outgoingBlocked = await call('POST', '/api/transfers', { cashtag: 'bob', amountCents: 100, idempotencyKey: 'tr-out-off' });
check('outgoing disabled blocks transfer', outgoingBlocked.status === 403 && outgoingBlocked.data.code === 'outgoing_disabled');
await call('PATCH', '/api/account/controls', { outgoingEnabled: true });

// ---- user isolation: Bob cannot cancel Alice's withdrawal ----
await call('POST', '/api/auth/login', { email: 'bob@example.com', password: 'Passw0rdx' });
const bobCancel = await call('POST', `/api/withdrawals/${wd.data.withdrawal.id}/cancel`);
check('Bob cannot cancel Alice withdrawal request', bobCancel.status === 404, JSON.stringify(bobCancel.data));
const bobSummary = await call('GET', '/api/summary');
check('Bob sees only his own balance', bobSummary.data.user?.id === bobId && bobSummary.data.balances?.availableCents === 1500, JSON.stringify(bobSummary.data.balances));
check('Bob sees the incoming transfer', bobSummary.data.transactions?.some((t) => t.id === transfer.data.transactionId && t.amountCents === 1500));

// ---- requests ----
await call('POST', '/api/auth/login', { email: 'alice@example.com', password: 'Passw0rdx' });
const reqCreate = await call('POST', '/api/requests', { cashtag: 'bob', amountCents: 300, note: 'coffee' });
check('request money created', reqCreate.status === 201 && reqCreate.data.id);
await call('POST', '/api/auth/login', { email: 'bob@example.com', password: 'Passw0rdx' });
const payReq = await call('POST', `/api/requests/${reqCreate.data.id}/pay`, { idempotencyKey: 'pay-req-1' });
check('paying request succeeds', payReq.status === 200 && payReq.data.ok === true && payReq.data.amountCents === 300, JSON.stringify(payReq.data));
const payReqDup = await call('POST', `/api/requests/${reqCreate.data.id}/pay`, { idempotencyKey: 'pay-req-1' });
check('retry of a paid request is rejected (no double payment)', payReqDup.status === 409 && payReqDup.data.code === 'request_not_pending', JSON.stringify(payReqDup.data));

const reqListBob = await call('GET', '/api/summary');
const paidReq = (reqListBob.data.requests || []).find((r) => r.id === reqCreate.data.id);
check('request shows paid', paidReq?.status === 'paid');

// ---- profile, preferences, card ----
const profUpdate = await call('PATCH', '/api/profile', { fullName: 'Bob Updated', cashtag: 'bob', phone: '555-0100', avatarColor: '#112233' });
check('profile update works', profUpdate.status === 200 && profUpdate.data.profile?.fullName === 'Bob Updated' && profUpdate.data.ok === true);
const prefUpdate = await call('PATCH', '/api/preferences', { pushNotifications: false, roundUps: true });
check('preferences update works', prefUpdate.status === 200 && prefUpdate.data.preferences?.pushNotifications === false && prefUpdate.data.preferences?.roundUps === true);
const freeze = await call('POST', '/api/card/freeze', { frozen: true });
check('card freeze works', freeze.status === 200 && freeze.data.controls?.cardFrozen === true);

// ---- personal account administration ----
const goodCard = await call('POST', '/api/portal/card-profiles', { displayName: 'My Card', maskedNumber: '1234', expiryMonth: 12, expiryYear: 2030, isDefault: true });
check('card profile with last 4 works', goodCard.status === 201 && goodCard.data.id);
const badCard = await call('POST', '/api/portal/card-profiles', { displayName: 'Bad', maskedNumber: '4111111111111111' });
check('full card number rejected', badCard.status === 400 && badCard.data.code === 'invalid_card_number');
const cards = await call('GET', '/api/portal/card-profiles');
check('card profile masked', cards.data.cardProfiles?.[0]?.masked_number === '•••• 1234');
const gen = await call('POST', '/api/portal/simulated-transactions/generate', { startDate: '2026-01-01', endDate: '2026-01-31', count: 5 });
check('test history generator works', gen.status === 200 && gen.data.generated === 5);
const sims = await call('GET', '/api/portal/simulated-transactions?status=completed');
check('test history is separate from real transactions', (sims.data.simulatedTransactions || []).length === 5 && bobSummary.data.transactions.every((t) => t.kind !== 'test_payment'));
const settingsPatch = await call('PATCH', '/api/portal/test-settings', { defaultOutcome: 'declined', declineReason: 'Test decline' });
const settingsGet = await call('GET', '/api/portal/test-settings');
check('test settings saved', settingsPatch.status === 200 && settingsGet.data.settings?.defaultOutcome === 'declined');
const statePatch = await call('PATCH', '/api/portal/account-state', { previewState: 'locked' });
const stateGet = await call('GET', '/api/portal/account-state');
check('portal preview state saved', statePatch.status === 200 && stateGet.data.previewState === 'locked');

// ---- market (cached) + sandbox ----
const market = await call('GET', '/api/market/bitcoin?range=1D');
check('cached BTC market data returned', market.status === 200 && market.data.priceCents === 5000000 && market.data.series?.length === 2, JSON.stringify(market.data).slice(0, 160));
const buy = await call('POST', '/api/sandbox/trade', { symbol: 'BTC', side: 'buy', amountCents: 10000 });
check('sandbox buy works', buy.status === 200 && buy.data.ok === true && Math.abs(buy.data.units - 0.002) < 1e-9, JSON.stringify(buy.data));
const sell = await call('POST', '/api/sandbox/trade', { symbol: 'BTC', side: 'sell', amountCents: 5000 });
check('sandbox sell works', sell.status === 200 && sell.data.ok === true && Math.abs(sell.data.units - 0.001) < 1e-9, JSON.stringify(sell.data));

// ---- support + notifications ----
const supportPost = await call('POST', '/api/support/messages', { body: 'Hello support' });
check('support message sent', supportPost.status === 201);
const support = await call('GET', '/api/support');
check('support thread readable', support.status === 200 && support.data.messages?.length === 1 && support.data.messages[0].body === 'Hello support');
const readAll = await call('POST', '/api/notifications/read-all');
const summaryRead = await call('GET', '/api/summary');
check('notifications marked read', readAll.status === 200 && (summaryRead.data.notifications || []).every((n) => n.read === true));

// ---- password recovery + change + delete ----
const forgot = await call('POST', '/api/auth/forgot-password', { email: 'alice@example.com' }, { useCookies: false });
check('forgot password answers ok and asks Supabase to send email', forgot.status === 200 && mailLog.some((m) => m.type === 'recover' && m.redirect === 'https://app.example/reset-password'));
const exchange = await call('POST', '/api/auth/session', { token_hash: 'recovery-ok', type: 'recovery' }, { useCookies: false });
check('recovery link exchange sets session', exchange.status === 200 && exchange.data.recovery === true && jar.has('ca_session'), JSON.stringify(exchange.data));
const resetPw = await call('POST', '/api/auth/reset-password', { password: 'NewPassw0rd' });
check('reset password succeeds', resetPw.status === 200 && resetPw.data.ok === true, JSON.stringify(resetPw.data));
const loginNew = await call('POST', '/api/auth/login', { email: 'alice@example.com', password: 'NewPassw0rd' }, { useCookies: false });
check('login works with new password', loginNew.status === 200);
const loginOld = await call('POST', '/api/auth/login', { email: 'alice@example.com', password: 'Passw0rdx' }, { useCookies: false });
check('old password no longer works', loginOld.status === 401);

// change password while signed in as bob
await call('POST', '/api/auth/login', { email: 'bob@example.com', password: 'Passw0rdx' });
const changePw = await call('POST', '/api/auth/password', { currentPassword: 'Passw0rdx', newPassword: 'BobPassw0rd' });
check('change password succeeds', changePw.status === 200 && changePw.data.ok === true, JSON.stringify(changePw.data));

// delete bob account
const delWrong = await call('POST', '/api/auth/delete-account', { password: 'wrong' });
check('delete account needs password', delWrong.status === 400 && delWrong.data.code === 'wrong_password');
const delOk = await call('POST', '/api/auth/delete-account', { password: 'BobPassw0rd' });
check('delete account succeeds and clears session', delOk.status === 200 && !jar.has('ca_session'), JSON.stringify(delOk.data));
const afterDelete = await call('GET', '/api/summary');
check('deleted account session is invalid', afterDelete.status === 401);
const bobGone = await call('POST', '/api/auth/login', { email: 'bob@example.com', password: 'BobPassw0rd' }, { useCookies: false });
check('deleted account cannot login', bobGone.status === 401);

// ---- admin dashboard ----
await call('POST', '/api/auth/register', { fullName: 'Admin User', email: 'admin@example.com', password: 'AdminPassw0rd' }, { useCookies: false });
const adminProfile = T('profiles').find((p) => p.email === 'admin@example.com');
adminProfile.role = 'admin';
const adminBad = await call('POST', '/api/admin/login', { email: 'alice@example.com', password: 'NewPassw0rd' }, { useCookies: false });
check('non-admin cannot use admin login', adminBad.status === 401);
const adminLogin = await call('POST', '/api/admin/login', { email: 'admin@example.com', password: 'AdminPassw0rd' }, { useCookies: false });
check('admin login works', adminLogin.status === 200 && jar.has('ca_admin_session'), JSON.stringify(adminLogin.data));
const overview = await call('GET', '/api/admin/overview');
check('admin overview works', overview.status === 200 && overview.data.users === 2, JSON.stringify(overview.data));
const usersList = await call('GET', '/api/admin/users?q=');
check('admin user list works', usersList.status === 200 && usersList.data.users?.length === 2);
const detail = await call('GET', `/api/admin/users/${aliceId}`);
check('admin user detail works', detail.status === 200 && detail.data.user?.email === 'alice@example.com' && Array.isArray(detail.data.ledger));
const adjustment = await call('POST', `/api/admin/users/${aliceId}/adjustments`, { amountCents: 250, reason: 'Goodwill credit', reference: 'ADJ-TEST-1' });
check('admin adjustment works', adjustment.status === 200 && adjustment.data.ok === true && adjustment.data.amountCents === 250, JSON.stringify(adjustment.data));
const adjDup = await call('POST', `/api/admin/users/${aliceId}/adjustments`, { amountCents: 250, reason: 'Goodwill credit', reference: 'ADJ-TEST-1' });
check('duplicate adjustment rejected', adjDup.status === 409 && adjDup.data.code === 'reference_exists');
const adminTx = await call('GET', '/api/admin/transactions');
check('admin transactions list works', adminTx.status === 200 && Array.isArray(adminTx.data.transactions));
const audit = await call('GET', '/api/admin/audit-logs');
check('admin audit log populated', audit.status === 200 && audit.data.logs?.length >= 1, JSON.stringify(audit.data).slice(0, 120));
const restrict = await call('POST', `/api/admin/users/${aliceId}/restrictions`, { status: 'suspended', locked: true, reason: 'Review' });
check('admin restriction works', restrict.status === 200 && restrict.data.after?.status === 'suspended' && restrict.data.after?.controls?.locked === true, JSON.stringify(restrict.data));
const adminMe = await call('GET', '/api/admin/me');
check('admin me works', adminMe.status === 200 && adminMe.data.admin?.email === 'admin@example.com');
await call('POST', '/api/admin/logout');
const adminAfterLogout = await call('GET', '/api/admin/overview');
check('admin session cleared after logout', adminAfterLogout.status === 401);

server.close();
console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
