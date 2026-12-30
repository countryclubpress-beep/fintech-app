// Cash App clone backend: Cloudflare Worker + D1.
// Money movements are posted to a double-entry ledger. Balances are derived
// from ledger entries only. Provider webhooks are signed and idempotent.

import SCHEMA from './schema.js';
import {
  ADMIN_COOKIE,
  PLATFORM_ADJUSTMENTS,
  PLATFORM_CLEARING,
  PLATFORM_REVENUE,
  USER_COOKIE,
  addAuditLog,
  addNotification,
  addSecurityEvent,
  appEventStatements,
  balanceQuery,
  cashAccountId,
  checkOrigin,
  clearCookie,
  createSession,
  destroySession,
  emitEvents,
  ensurePlatformAccounts,
  ensureUserAccounts,
  fail,
  getBalances,
  hashPassword,
  holdAccountId,
  isValidCashtag,
  isValidEmail,
  json,
  ledgerStatements,
  notificationStatements,
  nowIso,
  parseJson,
  randomCode,
  randomId,
  readBody,
  sessionCookie,
  sessionUser,
  validatePassword,
  verifyPassword,
} from './lib.js';
import { getBtcMarket, getBtcPrice } from './market.js';
import { handleSupabaseApi, supabaseConfigured } from './supabase.js';
// Stripe integration is intentionally not used in this phase. Bank/card deposits and
// withdrawals remain unavailable until a legitimate payment provider is connected.
const paymentProviderConfigured = () => false;

// ---------- sandbox (prototype) trading prices ----------
// Stocks have no live feed yet; their prices are fixed prototype values and are
// kept in the isolated sandbox environment, never in the real cash ledger.
const SANDBOX_STOCK_PRICES = {
  AAPL: 22842,
  TSLA: 35210,
  NVDA: 14175,
  AMZN: 21430,
  NFLX: 91245,
  SPOT: 48260,
};
const SANDBOX_START_CENTS = 100000; // $1,000.00 play balance for the trading sandbox
const MAX_AMOUNT_CENTS = 5_000_000; // $50,000.00 per single operation
const MIN_DEPOSIT_CENTS = 100; // $1.00

const schemaReady = new WeakMap();

async function ensureSchema(db) {
  if (schemaReady.has(db)) return schemaReady.get(db);
  const promise = (async () => {
    // Only an incompatible and empty users table may be dropped. A missing
    // password_hash column with real rows is a hard error instead of data loss.
    let usersTableExists = true;
    let compatible = true;
    try {
      await db.prepare('SELECT password_hash FROM users LIMIT 1').run();
    } catch {
      compatible = false;
      try {
        await db.prepare('SELECT COUNT(*) AS n FROM users').first();
      } catch {
        usersTableExists = false;
      }
    }

    if (!compatible) {
      let userCount = 0;
      if (usersTableExists) {
        const row = await db.prepare('SELECT COUNT(*) AS n FROM users').first();
        userCount = row?.n || 0;
      }
      if (usersTableExists && userCount > 0) {
        throw new Error('Existing users table is incompatible with this schema and contains data; manual migration is required.');
      }
      if (usersTableExists && userCount === 0) {
        const drops = [
          'transaction_test_settings', 'simulated_transactions', 'card_profiles', 'webhook_events', 'app_events', 'market_cache', 'sandbox_orders', 'sandbox_holdings', 'sandbox_accounts',
          'security_events', 'admin_audit_logs', 'support_messages', 'support_conversations', 'preferences',
          'account_controls', 'notifications', 'payment_methods', 'transfer_requests', 'withdrawal_events',
          'withdrawals', 'deposits', 'ledger_entries', 'ledger_transactions', 'accounts', 'sessions', 'profiles', 'users',
        ];
        for (const table of drops) {
          try {
            await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
          } catch {
            /* ignore */
          }
        }
      }
    }

    const statements = String(SCHEMA)
      .replace(/\s+/g, ' ')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s + ';');
    for (const statement of statements) {
      await db.prepare(statement).run();
    }
    await ensurePlatformAccounts(db);
  })();
  schemaReady.set(db, promise);
  return promise;
}

const bootReady = new WeakMap();

async function ensureAdminFromEnv(env) {
  const email = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = env.ADMIN_PASSWORD || '';
  if (!email || !password || !isValidEmail(email)) return;
  const existing = await env.DB.prepare('SELECT id, role, password_hash FROM users WHERE email = ?').bind(email).first();
  if (existing) {
    if (existing.role !== 'admin') {
      await env.DB.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?").bind(nowIso(), existing.id).run();
    }
    return;
  }
  const now = nowIso();
  const id = randomId('usr');
  const tag = await generateCashtag(env.DB, 'Admin', email);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, email, password_hash, role, status, created_at, updated_at) VALUES (?, ?, ?, 'admin', 'active', ?, ?)",
    ).bind(id, email, await hashPassword(password), now, now),
    env.DB.prepare('INSERT INTO profiles (user_id, full_name, cashtag, phone, avatar_color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
      id,
      'Support Admin',
      tag,
      '',
      '#00A86B',
      now,
      now,
    ),
    env.DB.prepare('INSERT INTO account_controls (user_id, updated_at) VALUES (?, ?)').bind(id, now),
    env.DB.prepare('INSERT INTO preferences (user_id, updated_at) VALUES (?, ?)').bind(id, now),
  ]);
  await ensureUserAccounts(env.DB, id);
}

async function ensureBoot(env) {
  await ensureSchema(env.DB);
  if (bootReady.has(env.DB)) return bootReady.get(env.DB);
  const promise = ensureAdminFromEnv(env).catch(() => {
    /* admin bootstrap is optional; never block ordinary auth on it */
  });
  bootReady.set(env.DB, promise);
  await promise;
}

// ---------- utilities ----------

function sanitizeMaskedCardNumber(value) {
  const raw = String(value || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) return raw.slice(0, 32);
  if (digits.length > 4) return null;
  return `•••• ${digits}`;
}

function intCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const cents = Math.round(value);
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

async function generateCashtag(db, fullName, email) {
  const source = (fullName || email.split('@')[0] || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 16);
  let base = source.length >= 2 ? source : `user${source}`;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}${Math.floor(100 + Math.random() * 900)}`.slice(0, 20);
    if (!isValidCashtag(candidate)) continue;
    const taken = await db.prepare('SELECT 1 AS x FROM profiles WHERE cashtag = ?').bind(candidate).first();
    if (!taken) return candidate;
  }
  return `user${randomCode(6).toLowerCase()}`;
}

async function getControlsRow(db, userId) {
  let row = await db.prepare('SELECT * FROM account_controls WHERE user_id = ?').bind(userId).first();
  if (!row) {
    await db.prepare('INSERT OR IGNORE INTO account_controls (user_id, updated_at) VALUES (?, ?)').bind(userId, nowIso()).run();
    row = await db.prepare('SELECT * FROM account_controls WHERE user_id = ?').bind(userId).first();
  }
  return row;
}

async function getPrefsRow(db, userId) {
  let row = await db.prepare('SELECT * FROM preferences WHERE user_id = ?').bind(userId).first();
  if (!row) {
    await db.prepare('INSERT OR IGNORE INTO preferences (user_id, updated_at) VALUES (?, ?)').bind(userId, nowIso()).run();
    row = await db.prepare('SELECT * FROM preferences WHERE user_id = ?').bind(userId).first();
  }
  return row;
}

function mapControls(row) {
  return {
    locked: Boolean(row?.locked),
    lockReason: row?.lock_reason || null,
    outgoingEnabled: Boolean(row?.outgoing_enabled ?? 1),
    incomingEnabled: Boolean(row?.incoming_enabled ?? 1),
    cardFrozen: Boolean(row?.card_frozen),
    updatedAt: row?.updated_at || null,
  };
}

function mapPreferences(row) {
  return {
    pushNotifications: Boolean(row?.push_notifications ?? 1),
    faceId: Boolean(row?.face_id),
    onlinePayments: Boolean(row?.online_payments ?? 1),
    contactless: Boolean(row?.contactless ?? 1),
    roundUps: Boolean(row?.round_ups),
    publicProfile: Boolean(row?.privacy_public_profile ?? 1),
  };
}

async function mapWithdrawalRows(db, rows) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const events = await db
    .prepare(`SELECT * FROM withdrawal_events WHERE withdrawal_id IN (${placeholders}) ORDER BY id ASC`)
    .bind(...ids)
    .all();
  const grouped = {};
  for (const ev of events.results || []) {
    (grouped[ev.withdrawal_id] ||= []).push({ at: ev.created_at, status: ev.status, message: ev.message });
  }
  return rows.map((w) => ({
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
    events: grouped[w.id] || [],
  }));
}

async function buildSummary(env, userId) {
  const db = env.DB;
  const user = await db
    .prepare('SELECT id, email, role, status, created_at, last_login_at FROM users WHERE id = ?')
    .bind(userId)
    .first();
  if (!user) return null;
  const [
    profile,
    controlsRow,
    prefsRow,
    balances,
    methods,
    txRows,
    depositRows,
    withdrawalRows,
    requestRows,
    notificationRows,
    holdingRows,
    securityRows,
    supportUnreadRow,
    priceCache,
  ] = await Promise.all([
    db.prepare('SELECT * FROM profiles WHERE user_id = ?').bind(userId).first(),
    getControlsRow(db, userId),
    getPrefsRow(db, userId),
    getBalances(db, userId),
    db.prepare('SELECT * FROM payment_methods WHERE user_id = ? ORDER BY created_at ASC').bind(userId).all(),
    db
      .prepare(
        `SELECT t.id, t.kind, t.reference, t.description, t.metadata, t.created_at, t.status,
                e.amount_cents AS amount_cents
         FROM ledger_transactions t
         JOIN ledger_entries e ON e.transaction_id = t.id
         JOIN accounts a ON a.id = e.account_id AND a.user_id = ?
         WHERE t.status = 'posted'
           AND t.kind NOT IN ('withdrawal_hold', 'withdrawal_release')
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT 300`,
      )
      .bind(userId)
      .all(),
    db.prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').bind(userId).all(),
    db.prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').bind(userId).all(),
    db
      .prepare(
        `SELECT r.*, rp.full_name AS requester_name, rp.cashtag AS requester_tag, rp.avatar_color AS requester_color,
                pp.full_name AS payer_name, pp.cashtag AS payer_tag, pp.avatar_color AS payer_color
         FROM transfer_requests r
         JOIN profiles rp ON rp.user_id = r.requester_id
         JOIN profiles pp ON pp.user_id = r.payer_id
         WHERE r.requester_id = ? OR r.payer_id = ?
         ORDER BY r.created_at DESC LIMIT 100`,
      )
      .bind(userId, userId)
      .all(),
    db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').bind(userId).all(),
    db.prepare('SELECT symbol, units, cost_basis_cents FROM sandbox_holdings WHERE user_id = ?').bind(userId).all(),
    db.prepare('SELECT id, kind, detail, created_at FROM security_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 25').bind(userId).all(),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM support_messages m
         JOIN support_conversations c ON c.id = m.conversation_id
         WHERE c.user_id = ? AND m.sender_type = 'support' AND m.read_by_user = 0`,
      )
      .bind(userId)
      .first(),
    db.prepare("SELECT value, updated_at FROM market_cache WHERE key = 'btc:price'").bind().first(),
  ]);

  const holdings = { btc: { units: 0, costBasisCents: 0 }, stocks: {} };
  for (const row of holdingRows.results || []) {
    const entry = { units: row.units, costBasisCents: row.cost_basis_cents };
    if (row.symbol === 'BTC') holdings.btc = entry;
    else holdings.stocks[row.symbol] = entry;
  }

  const withdrawals = await mapWithdrawalRows(db, withdrawalRows.results || []);

  let market = null;
  if (priceCache) {
    const value = parseJson(priceCache.value, {});
    market = {
      priceCents: value.priceCents ?? null,
      priceUsd: value.priceUsd ?? null,
      change24hPct: value.change24hPct ?? 0,
      updatedAt: priceCache.updated_at,
      source: 'coingecko',
    };
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      createdAt: user.created_at,
      lastLoginAt: user.last_login_at,
    },
    profile: profile
      ? {
          fullName: profile.full_name,
          cashtag: profile.cashtag,
          phone: profile.phone || '',
          avatarColor: profile.avatar_color || '#00A86B',
          avatarUrl: profile.avatar_url || null,
          joinedAt: profile.created_at,
        }
      : null,
    controls: mapControls(controlsRow),
    preferences: mapPreferences(prefsRow),
    balances,
    provider: {
      name: 'none',
      deposits: false,
      withdrawals: false,
    },
    paymentMethods: (methods.results || []).map((m) => ({
      id: m.id,
      kind: m.kind,
      label: m.label,
      last4: m.last4,
      brand: m.brand,
      provider: m.provider,
      frozen: Boolean(m.frozen),
      isDefault: Boolean(m.is_default),
      createdAt: m.created_at,
    })),
    transactions: (txRows.results || []).map((t) => ({
      id: t.id,
      kind: t.kind,
      amountCents: t.amount_cents,
      reference: t.reference,
      description: t.description || '',
      metadata: parseJson(t.metadata, {}),
      createdAt: t.created_at,
      status: t.status,
    })),
    deposits: (depositRows.results || []).map((d) => ({
      id: d.id,
      amountCents: d.amount_cents,
      reference: d.reference,
      status: d.status,
      provider: d.provider,
      failureReason: d.failure_reason,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      creditedAt: d.credited_at,
    })),
    withdrawals,
    requests: (requestRows.results || []).map((r) => ({
      id: r.id,
      direction: r.requester_id === userId ? 'outgoing' : 'incoming',
      amountCents: r.amount_cents,
      note: r.note || '',
      status: r.status,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      name: r.requester_id === userId ? r.payer_name : r.requester_name,
      cashtag: r.requester_id === userId ? r.payer_tag : r.requester_tag,
      color: r.requester_id === userId ? r.payer_color : r.requester_color,
    })),
    notifications: (notificationRows.results || []).map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      read: Boolean(n.read),
      createdAt: n.created_at,
    })),
    holdings,
    securityEvents: (securityRows.results || []).map((e) => ({
      id: e.id,
      kind: e.kind,
      detail: e.detail,
      createdAt: e.created_at,
    })),
    supportUnread: supportUnreadRow?.n || 0,
    market,
  };
}

// ---------- ledger transitions (deposits, withdrawals) ----------

async function applyDepositSuccess(env, deposit, providerPaymentRef = null) {
  const db = env.DB;
  const now = nowIso();
  const txId = randomId('ltx');
  const reference = `dep:${deposit.id}`;
  const userId = deposit.user_id;
  const amount = deposit.amount_cents;
  const stmts = [
    db
      .prepare(
        `UPDATE deposits SET status = 'succeeded', credited_at = ?, updated_at = ?,
           provider_payment_ref = COALESCE(?, provider_payment_ref)
         WHERE id = ? AND status = 'pending'`,
      )
      .bind(now, now, providerPaymentRef, deposit.id),
    db
      .prepare(
        `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
         SELECT ?, ?, 'deposit', 'posted', ?, 'Deposit confirmed by payment provider', ?, ?
         WHERE (SELECT status FROM deposits WHERE id = ?) = 'succeeded'
           AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE reference = ?)`,
      )
      .bind(txId, userId, reference, JSON.stringify({ deposit_id: deposit.id, provider: deposit.provider, provider_ref: deposit.provider_ref }), now, deposit.id, reference),
    ...ledgerEntrySelectStmts(db, {
      txId,
      when: 'EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)',
      whenParams: [txId],
      rows: [
        [PLATFORM_CLEARING, -amount],
        [cashAccountId(userId), amount],
      ],
      now,
      guardTxExists: true,
    }),
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
         SELECT ?, ?, 'deposit', 'Deposit received', ?, 0, ?
         WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(randomId('ntf'), userId, `A deposit of $${(amount / 100).toFixed(2)} was added to your Cash balance.`, now, txId),
    db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(userId, 'deposit', now),
  ];
  const results = await db.batch(stmts);
  return results[0]?.meta?.changes === 1;
}

// Build INSERT ... SELECT entries guarded by a condition so a whole batch either
// posts a balanced transaction or posts nothing.
function ledgerEntrySelectStmts(db, { txId, rows, now, when, whenParams }) {
  return rows
    .filter(([, amount]) => amount !== 0)
    .map(([accountId, amount]) =>
      db
        .prepare(
          `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ? WHERE ${when || '1=1'}`,
        )
        .bind(txId, accountId, amount, now, ...(whenParams || [])),
    );
}

async function applyDepositFailure(env, deposit, status, reason) {
  const db = env.DB;
  const now = nowIso();
  const results = await db.batch([
    db
      .prepare("UPDATE deposits SET status = ?, failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(status, reason, now, deposit.id),
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
         SELECT ?, ?, 'deposit', ?, ?, 0, ?
         WHERE (SELECT status FROM deposits WHERE id = ?) = ?`,
      )
      .bind(
        randomId('ntf'),
        deposit.user_id,
        status === 'canceled' ? 'Deposit canceled' : 'Deposit failed',
        status === 'canceled'
          ? `Your deposit of $${(deposit.amount_cents / 100).toFixed(2)} was canceled. No money was added.`
          : `Your deposit of $${(deposit.amount_cents / 100).toFixed(2)} did not complete. ${reason || ''}`.trim(),
        now,
        deposit.id,
        status,
      ),
    db
      .prepare(
        `INSERT INTO app_events (user_id, kind, created_at)
         SELECT ?, 'deposit', ? WHERE (SELECT status FROM deposits WHERE id = ?) = ?`,
      )
      .bind(deposit.user_id, now, deposit.id, status),
  ]);
  return results[0]?.meta?.changes === 1;
}

async function applyDepositReversal(env, deposit, reason = 'Reversed by payment provider') {
  const db = env.DB;
  const now = nowIso();
  const txId = randomId('ltx');
  const reference = `dep-rev:${deposit.id}`;
  const amount = deposit.amount_cents;
  const stmts = [
    db
      .prepare("UPDATE deposits SET status = 'reversed', failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'succeeded'")
      .bind(reason, now, deposit.id),
    db
      .prepare(
        `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
         SELECT ?, ?, 'deposit_reversal', 'posted', ?, 'Deposit reversed', ?, ?
         WHERE (SELECT status FROM deposits WHERE id = ?) = 'reversed'
           AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE reference = ?)`,
      )
      .bind(txId, deposit.user_id, reference, JSON.stringify({ deposit_id: deposit.id }), now, deposit.id, reference),
    ...ledgerEntrySelectStmts(db, {
      txId,
      rows: [
        [cashAccountId(deposit.user_id), -amount],
        [PLATFORM_CLEARING, amount],
      ],
      now,
      when: 'EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)',
      whenParams: [txId],
    }),
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
         SELECT ?, ?, 'deposit', 'Deposit reversed', ?, 0, ?
         WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(
        randomId('ntf'),
        deposit.user_id,
        `A deposit of $${(deposit.amount_cents / 100).toFixed(2)} was reversed by the payment provider.`,
        now,
        txId,
      ),
    db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(deposit.user_id, 'deposit', now),
  ];
  await db.batch(stmts);
}

async function applyWithdrawalCompleted(env, withdrawal) {
  const db = env.DB;
  const now = nowIso();
  const txId = randomId('ltx');
  const reference = `wd-settle:${withdrawal.id}`;
  const amount = withdrawal.amount_cents;
  const stmts = [
    db
      .prepare("UPDATE withdrawals SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ? AND status IN ('pending','processing')")
      .bind(now, now, withdrawal.id),
    db
      .prepare(
        `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
         SELECT ?, ?, 'withdrawal_settle', 'posted', ?, ?, ?, ?
         WHERE (SELECT status FROM withdrawals WHERE id = ?) = 'completed'
           AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE reference = ?)`,
      )
      .bind(
        txId,
        withdrawal.user_id,
        reference,
        `Withdrawal to ${withdrawal.destination_label}`,
        JSON.stringify({ withdrawal_id: withdrawal.id, reference: withdrawal.reference }),
        now,
        withdrawal.id,
        reference,
      ),
    ...ledgerEntrySelectStmts(db, {
      txId,
      rows: [
        [holdAccountId(withdrawal.user_id), -amount],
        [PLATFORM_CLEARING, amount],
      ],
      now,
      when: 'EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)',
      whenParams: [txId],
    }),
    db
      .prepare(
        `INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at)
         SELECT ?, 'completed', 'Withdrawal completed.', ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(withdrawal.id, now, txId),
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
         SELECT ?, ?, 'withdrawal', 'Withdrawal completed', ?, 0, ?
         WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(
        randomId('ntf'),
        withdrawal.user_id,
        `$${(amount / 100).toFixed(2)} was sent to ${withdrawal.destination_label}.`,
        now,
        txId,
      ),
    db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(withdrawal.user_id, 'withdrawal', now),
  ];
  const results = await db.batch(stmts);
  return results[0]?.meta?.changes === 1;
}

async function applyWithdrawalFailed(env, withdrawal, reason) {
  const db = env.DB;
  const now = nowIso();
  const txId = randomId('ltx');
  const reference = `wd-release:${withdrawal.id}`;
  const amount = withdrawal.amount_cents;
  const failureReason = reason || 'The payment provider could not complete this withdrawal.';
  const stmts = [
    db
      .prepare("UPDATE withdrawals SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ? AND status IN ('pending','processing')")
      .bind(failureReason, now, withdrawal.id),
    db
      .prepare(
        `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
         SELECT ?, ?, 'withdrawal_release', 'posted', ?, 'Withdrawal failed, funds released', ?, ?
         WHERE (SELECT status FROM withdrawals WHERE id = ?) = 'failed'
           AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE reference = ?)`,
      )
      .bind(txId, withdrawal.user_id, reference, JSON.stringify({ withdrawal_id: withdrawal.id }), now, withdrawal.id, reference),
    ...ledgerEntrySelectStmts(db, {
      txId,
      rows: [
        [holdAccountId(withdrawal.user_id), -amount],
        [cashAccountId(withdrawal.user_id), amount],
      ],
      now,
      when: 'EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)',
      whenParams: [txId],
    }),
    db
      .prepare(
        `INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at)
         SELECT ?, 'failed', ?, ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(withdrawal.id, `Withdrawal failed. $${(amount / 100).toFixed(2)} returned to your available balance. ${failureReason}`, now, txId),
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
         SELECT ?, ?, 'withdrawal', 'Withdrawal failed', ?, 0, ?
         WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(
        randomId('ntf'),
        withdrawal.user_id,
        `Your withdrawal of $${(amount / 100).toFixed(2)} failed. The money is back in your available balance.`,
        now,
        txId,
      ),
    db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(withdrawal.user_id, 'withdrawal', now),
  ];
  const results = await db.batch(stmts);
  return results[0]?.meta?.changes === 1;
}

async function applyWithdrawalReversed(env, withdrawal, reason = 'Returned by the bank') {
  const db = env.DB;
  const now = nowIso();
  const txId = randomId('ltx');
  const reference = `wd-rev:${withdrawal.id}`;
  const amount = withdrawal.amount_cents;
  const stmts = [
    db
      .prepare("UPDATE withdrawals SET status = 'reversed', reversed_at = ?, failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'completed'")
      .bind(now, reason, now, withdrawal.id),
    db
      .prepare(
        `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
         SELECT ?, ?, 'withdrawal_reversal', 'posted', ?, 'Withdrawal reversed, funds returned', ?, ?
         WHERE (SELECT status FROM withdrawals WHERE id = ?) = 'reversed'
           AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE reference = ?)`,
      )
      .bind(txId, withdrawal.user_id, reference, JSON.stringify({ withdrawal_id: withdrawal.id }), now, withdrawal.id, reference),
    ...ledgerEntrySelectStmts(db, {
      txId,
      rows: [
        [PLATFORM_CLEARING, -amount],
        [cashAccountId(withdrawal.user_id), amount],
      ],
      now,
      when: 'EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)',
      whenParams: [txId],
    }),
    db
      .prepare(
        `INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at)
         SELECT ?, 'reversed', ?, ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(withdrawal.id, `Withdrawal reversed. $${(amount / 100).toFixed(2)} returned to your available balance.`, now, txId),
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
         SELECT ?, ?, 'withdrawal', 'Withdrawal reversed', ?, 0, ?
         WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
      )
      .bind(
        randomId('ntf'),
        withdrawal.user_id,
        `Your bank returned $${(amount / 100).toFixed(2)}. The money is back in your available balance.`,
        now,
        txId,
      ),
    db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(withdrawal.user_id, 'withdrawal', now),
  ];
  const results = await db.batch(stmts);
  return results[0]?.meta?.changes === 1;
}

// ---------- transfer core ----------

async function performTransfer(env, fromUser, { toCashtag, amountCents, note, idempotencyKey, requestId }) {
  const db = env.DB;
  const tag = String(toCashtag || '').trim().replace(/^[$]/, '').toLowerCase();
  if (!isValidCashtag(tag)) return { status: 400, body: { error: 'Enter a valid $Cashtag.', code: 'invalid_cashtag' } };
  const recipient = await db
    .prepare(
      `SELECT u.id, u.status, p.full_name, p.cashtag, p.avatar_color
       FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.cashtag = ?`,
    )
    .bind(tag)
    .first();
  if (!recipient) return { status: 404, body: { error: `No account was found for $${tag}.`, code: 'recipient_not_found' } };
  if (recipient.id === fromUser.id) return { status: 400, body: { error: 'You cannot send money to yourself.', code: 'self_transfer' } };

  const controls = await getControlsRow(db, fromUser.id);
  if (fromUser.status !== 'active') return { status: 403, body: { error: 'This account is not active. Contact support.', code: 'account_inactive' } };
  if (controls.locked) return { status: 403, body: { error: 'Your account is locked. Unlock it to send money.', code: 'account_locked' } };
  if (!controls.outgoing_enabled) return { status: 403, body: { error: 'Outgoing transfers are turned off in your account controls.', code: 'outgoing_disabled' } };
  const recipientControls = await getControlsRow(db, recipient.id);
  if (recipient.status !== 'active') return { status: 403, body: { error: `$${tag} cannot receive money right now.`, code: 'recipient_inactive' } };
  if (!recipientControls.incoming_enabled || recipientControls.locked) {
    return { status: 403, body: { error: `$${tag} cannot receive money right now.`, code: 'recipient_incoming_disabled' } };
  }

  const key = idempotencyKey ? `${fromUser.id}:${String(idempotencyKey).slice(0, 120)}` : null;
  if (key) {
    const existing = await db.prepare('SELECT * FROM ledger_transactions WHERE idempotency_key = ?').bind(key).first();
    if (existing) return { status: 200, body: { ok: true, duplicate: true, transactionId: existing.id, reference: existing.reference } };
  }

  if (!Number.isInteger(amountCents) || amountCents <= 0) return { status: 400, body: { error: 'Enter an amount greater than $0.00.', code: 'invalid_amount' } };
  if (amountCents > MAX_AMOUNT_CENTS) return { status: 400, body: { error: 'This amount is above the single transfer limit.', code: 'amount_too_large' } };

  const now = nowIso();
  const txId = randomId('ltx');
  const reference = `TR-${randomCode(10)}`;
  const metadata = JSON.stringify({
    from_user_id: fromUser.id,
    from_tag: fromUser.cashtag,
    from_name: fromUser.fullName,
    to_user_id: recipient.id,
    to_tag: recipient.cashtag,
    to_name: recipient.full_name,
    note: (note || '').slice(0, 200),
  });

  const cashFrom = cashAccountId(fromUser.id);
  const cashTo = cashAccountId(recipient.id);
  const batch = [
    db
      .prepare(
        `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, idempotency_key, created_at)
         VALUES (?, ?, 'transfer', 'posted', ?, ?, ?, ?, ?)`,
      )
      .bind(txId, fromUser.id, reference, (note || '').slice(0, 200), metadata, key, now),
    db
      .prepare(
        `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
         SELECT ?, ?, ?, ?
         WHERE (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                JOIN accounts a ON a.id = e.account_id
                JOIN ledger_transactions t ON t.id = e.transaction_id
                WHERE a.user_id = ? AND a.type = 'user_cash' AND t.status = 'posted') >= ?`,
      )
      .bind(txId, cashFrom, -amountCents, now, fromUser.id, amountCents),
    db
      .prepare(
        `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
         SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = ? AND account_id = ?)`,
      )
      .bind(txId, cashTo, amountCents, now, txId, cashFrom),
  ];
  let results;
  try {
    results = await db.batch(batch);
  } catch (error) {
    if (key && String(error?.message || '').toLowerCase().includes('unique')) {
      const existing = await db.prepare('SELECT * FROM ledger_transactions WHERE idempotency_key = ?').bind(key).first();
      if (existing) return { status: 200, body: { ok: true, duplicate: true, transactionId: existing.id, reference: existing.reference } };
    }
    const reason = String(error?.message || '').trim();
    return { status: 400, body: { error: reason ? `This transfer could not be completed: ${reason}` : 'This transfer could not be completed.', code: 'transfer_failed' } };
  }
  if (results[2]?.meta?.changes !== 1) {
    await db.prepare('DELETE FROM ledger_entries WHERE transaction_id = ?').bind(txId).run();
    await db.prepare('DELETE FROM ledger_transactions WHERE id = ?').bind(txId).run();
    const bal = await balanceQuery(db, fromUser.id);
    return {
      status: 400,
      body: { error: `Not enough cash. You have $${((bal?.cents || 0) / 100).toFixed(2)}.`, code: 'insufficient_funds' },
    };
  }

  const after = [
    ...(requestId
      ? [
          db
            .prepare("UPDATE transfer_requests SET status = 'paid', ledger_tx_id = ?, updated_at = ? WHERE id = ? AND payer_id = ? AND requester_id = ? AND status = 'pending'")
            .bind(txId, now, requestId, fromUser.id, recipient.id),
        ]
      : []),
    ...notificationStatements(db, [
      {
        userId: recipient.id,
        kind: 'request',
        title: `You received $${(amountCents / 100).toFixed(2)}`,
        body: `${fromUser.fullName} ($${fromUser.cashtag}) sent you money.${note ? ` Note: ${note}` : ''}`,
      },
      ...(requestId
        ? [
            {
              userId: recipient.id,
              kind: 'request',
              title: 'Request paid',
              body: `${fromUser.fullName} paid your request of $${(amountCents / 100).toFixed(2)}.`,
            },
          ]
        : []),
    ]),
    ...appEventStatements(db, [
      { userId: recipient.id, kind: 'transfer' },
      { userId: fromUser.id, kind: 'transfer' },
    ]),
  ];
  if (after.length) await db.batch(after);

  return {
    status: 200,
    body: {
      ok: true,
      duplicate: false,
      transactionId: txId,
      reference,
      amountCents,
      to: { id: recipient.id, name: recipient.full_name, cashtag: recipient.cashtag },
      createdAt: now,
    },
  };
}

// ---------- support ----------

async function ensureConversation(db, userId) {
  let convo = await db.prepare('SELECT * FROM support_conversations WHERE user_id = ?').bind(userId).first();
  if (!convo) {
    const id = randomId('sup');
    const now = nowIso();
    await db
      .prepare('INSERT OR IGNORE INTO support_conversations (id, user_id, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, userId, 'Support', 'open', now, now)
      .run();
    convo = await db.prepare('SELECT * FROM support_conversations WHERE user_id = ?').bind(userId).first();
  }
  return convo;
}

// ---------- main API ----------

async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const db = env.DB;

  if (path === '/api/health') {
    return json({
      ok: true,
      service: 'cash-app-clone',
      time: nowIso(),
      provider: { name: 'none', deposits: false, withdrawals: false },
    });
  }

  // Webhooks have their own signature verification and no browser origin.

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !checkOrigin(request, env)) {
    return fail('This request origin is not allowed.', 403, 'bad_origin');
  }

  // ---------- auth ----------
  if (path === '/api/auth/register' && method === 'POST') {
    const body = await readBody(request);
    const fullName = String(body.fullName || '').trim().slice(0, 60);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    let cashtag = String(body.cashtag || '').trim().replace(/^[$]/, '').toLowerCase();
    if (!fullName) return fail('Enter your full name.', 400, 'invalid_name');
    if (!isValidEmail(email)) return fail('Enter a valid email address.', 400, 'invalid_email');
    const pwError = validatePassword(password);
    if (pwError) return fail(pwError, 400, 'weak_password');
    if (cashtag) {
      if (!isValidCashtag(cashtag)) return fail('Cashtags use 2-20 lowercase letters, numbers, or underscores.', 400, 'invalid_cashtag');
      const taken = await db.prepare('SELECT 1 AS x FROM profiles WHERE cashtag = ?').bind(cashtag).first();
      if (taken) return fail('That cashtag is already in use.', 409, 'cashtag_taken');
    } else {
      cashtag = await generateCashtag(db, fullName, email);
    }
    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existing) return fail('An account with this email already exists.', 409, 'email_taken');
    const now = nowIso();
    const userId = randomId('usr');
    const passwordHash = await hashPassword(password);
    try {
      await db.batch([
        db
          .prepare("INSERT INTO users (id, email, password_hash, role, status, created_at, updated_at) VALUES (?, ?, ?, 'user', 'active', ?, ?)")
          .bind(userId, email, passwordHash, now, now),
        db
          .prepare('INSERT INTO profiles (user_id, full_name, cashtag, phone, avatar_color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(userId, fullName, cashtag, String(body.phone || '').slice(0, 30), '#00A86B', now, now),
        db.prepare('INSERT INTO accounts (id, user_id, type, name, created_at) VALUES (?, ?, ?, ?, ?)').bind(cashAccountId(userId), userId, 'user_cash', 'Cash balance', now),
        db.prepare('INSERT INTO accounts (id, user_id, type, name, created_at) VALUES (?, ?, ?, ?, ?)').bind(holdAccountId(userId), userId, 'user_hold', 'Reserved for withdrawals', now),
        db.prepare('INSERT INTO account_controls (user_id, updated_at) VALUES (?, ?)').bind(userId, now),
        db.prepare('INSERT INTO preferences (user_id, updated_at) VALUES (?, ?)').bind(userId, now),
        db.prepare('INSERT INTO sandbox_accounts (user_id, cash_cents, updated_at) VALUES (?, ?, ?)').bind(userId, SANDBOX_START_CENTS, now),
        db.prepare('INSERT OR IGNORE INTO transaction_test_settings (user_id, default_outcome, decline_reason, updated_at) VALUES (?, ?, ?, ?)').bind(userId, 'accepted', '', now),
        db.prepare("INSERT OR IGNORE INTO portal_account_states (user_id, preview_state, updated_at) VALUES (?, 'active', ?)").bind(userId, now),
        db
          .prepare('INSERT INTO notifications (id, user_id, kind, title, body, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
          .bind(randomId('ntf'), userId, 'account', 'Welcome to Cash App', 'Your account is ready. Add money to start using your balance.', now),
      ]);
    } catch (error) {
      if (String(error?.message || '').toLowerCase().includes('unique')) {
        return fail('An account with this email or cashtag already exists.', 409, 'account_exists');
      }
      return fail('The account could not be created.', 500, 'register_failed');
    }
    await addSecurityEvent(db, request, userId, 'account_created', 'Account registered');
    const session = await createSession(db, request, userId, 'user');
    const summary = await buildSummary(env, userId);
    return json({ ok: true, ...summary }, 201, { 'Set-Cookie': sessionCookie(request, USER_COOKIE, session.token, session.maxAgeSeconds) });
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const body = await readBody(request);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    if (!user) return fail('Email or password is incorrect.', 401, 'invalid_credentials');
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      return fail('Too many failed attempts. Try again in a few minutes.', 429, 'login_throttled');
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const fails = (user.failed_login_count || 0) + 1;
      const lockUntil = fails >= 10 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await db
        .prepare('UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?')
        .bind(lockUntil ? 0 : fails, lockUntil, nowIso(), user.id)
        .run();
      await addSecurityEvent(db, request, user.id, 'login_failed', 'Wrong password');
      return fail('Email or password is incorrect.', 401, 'invalid_credentials');
    }
    if (user.status === 'suspended') {
      return fail('This account is suspended. Contact support for help.', 403, 'account_suspended');
    }
    await db
      .prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?')
      .bind(nowIso(), nowIso(), user.id)
      .run();
    await addSecurityEvent(db, request, user.id, 'login', 'Signed in with password');
    const session = await createSession(db, request, user.id, 'user');
    const summary = await buildSummary(env, user.id);
    return json({ ok: true, ...summary }, 200, { 'Set-Cookie': sessionCookie(request, USER_COOKIE, session.token, session.maxAgeSeconds) });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    await destroySession(db, request, USER_COOKIE);
    return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(request, USER_COOKIE) });
  }

  // ---------- admin auth ----------
  if (path === '/api/admin/login' && method === 'POST') {
    const body = await readBody(request);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    if (!user || user.role !== 'admin') return fail('Email or password is incorrect.', 401, 'invalid_credentials');
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      return fail('Too many failed attempts. Try again in a few minutes.', 429, 'login_throttled');
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const fails = (user.failed_login_count || 0) + 1;
      const lockUntil = fails >= 10 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await db
        .prepare('UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?')
        .bind(lockUntil ? 0 : fails, lockUntil, nowIso(), user.id)
        .run();
      await addSecurityEvent(db, request, user.id, 'admin_login_failed', 'Wrong admin password');
      return fail('Email or password is incorrect.', 401, 'invalid_credentials');
    }
    await db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?').bind(nowIso(), nowIso(), user.id).run();
    await addSecurityEvent(db, request, user.id, 'admin_login', 'Administrator signed in');
    const session = await createSession(db, request, user.id, 'admin');
    return json(
      { ok: true, admin: { id: user.id, email: user.email } },
      200,
      { 'Set-Cookie': sessionCookie(request, ADMIN_COOKIE, session.token, session.maxAgeSeconds) },
    );
  }

  if (path === '/api/admin/logout' && method === 'POST') {
    await destroySession(db, request, ADMIN_COOKIE);
    return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(request, ADMIN_COOKIE) });
  }

  if (path.startsWith('/api/admin/')) {
    return handleAdmin(request, env, url, path, method);
  }

  // ---------- everything below needs a signed-in user ----------
  const user = await sessionUser(db, request, USER_COOKIE, 'user');
  if (!user) return fail('Sign in to continue.', 401, 'unauthenticated');

  if (path === '/api/summary' && method === 'GET') {
    const summary = await buildSummary(env, user.id);
    if (!summary) return fail('Account not found.', 404, 'not_found');
    return json(summary);
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const summary = await buildSummary(env, user.id);
    return json(summary);
  }

  if (path === '/api/auth/password' && method === 'POST') {
    const body = await readBody(request);
    const row = await db.prepare('SELECT id, password_hash FROM users WHERE id = ?').bind(user.id).first();
    const ok = row && (await verifyPassword(String(body.currentPassword || ''), row.password_hash));
    if (!ok) return fail('Current password is incorrect.', 400, 'wrong_password');
    const pwError = validatePassword(String(body.newPassword || ''));
    if (pwError) return fail(pwError, 400, 'weak_password');
    await db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(body.newPassword), nowIso(), user.id).run();
    await db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, user.tokenHash).run();
    await addSecurityEvent(db, request, user.id, 'password_changed', 'Password changed');
    await addNotification(db, { userId: user.id, kind: 'security', title: 'Password changed', body: 'Your password was changed. Other sessions were signed out.' });
    await emitEvents(db, [{ userId: user.id, kind: 'security' }]);
    return json({ ok: true });
  }

  if (path === '/api/profile' && method === 'PATCH') {
    const body = await readBody(request);
    const fullName = String(body.fullName ?? '').trim().slice(0, 60);
    const cashtag = String(body.cashtag ?? '').trim().replace(/^[$]/, '').toLowerCase();
    const phone = String(body.phone ?? '').slice(0, 30);
    const avatarColor = String(body.avatarColor ?? '').trim();
    const avatarUrl = body.avatarUrl === null ? null : typeof body.avatarUrl === 'string' ? body.avatarUrl.trim().slice(0, 500) : undefined;
    if (!fullName) return fail('Enter your name.', 400, 'invalid_name');
    if (!isValidCashtag(cashtag)) return fail('Cashtags use 2-20 lowercase letters, numbers, or underscores.', 400, 'invalid_cashtag');
    const taken = await db.prepare('SELECT user_id FROM profiles WHERE cashtag = ? AND user_id != ?').bind(cashtag, user.id).first();
    if (taken) return fail('That cashtag is already in use.', 409, 'cashtag_taken');
    if (avatarColor && !/^#[0-9a-fA-F]{6}$/.test(avatarColor)) return fail('Choose a valid avatar color.', 400, 'invalid_color');
    if (avatarUrl && !/^https?:\/\//.test(avatarUrl)) return fail('Avatar image must be an http(s) link.', 400, 'invalid_avatar');
    const current = await db.prepare('SELECT * FROM profiles WHERE user_id = ?').bind(user.id).first();
    await db
      .prepare(
        `UPDATE profiles SET full_name = ?, cashtag = ?, phone = ?, avatar_color = ?, avatar_url = ?, updated_at = ? WHERE user_id = ?`,
      )
      .bind(fullName, cashtag, phone, avatarColor || current?.avatar_color || '#00A86B', avatarUrl === undefined ? current?.avatar_url || null : avatarUrl, nowIso(), user.id)
      .run();
    await emitEvents(db, [{ userId: user.id, kind: 'profile' }]);
    const summary = await buildSummary(env, user.id);
    return json({ ok: true, ...summary });
  }

  if (path === '/api/preferences' && method === 'PATCH') {
    const body = await readBody(request);
    const current = await getPrefsRow(db, user.id);
    const map = {
      pushNotifications: 'push_notifications',
      faceId: 'face_id',
      onlinePayments: 'online_payments',
      contactless: 'contactless',
      roundUps: 'round_ups',
      publicProfile: 'privacy_public_profile',
    };
    const values = {};
    for (const [key, column] of Object.entries(map)) {
      if (typeof body[key] === 'boolean') values[column] = body[key] ? 1 : 0;
    }
    if (Object.keys(values).length === 0) return fail('No preference was provided.', 400, 'invalid_preferences');
    const next = { ...current, ...values };
    await db
      .prepare(
        `UPDATE preferences SET push_notifications = ?, face_id = ?, online_payments = ?, contactless = ?, round_ups = ?, privacy_public_profile = ?, updated_at = ? WHERE user_id = ?`,
      )
      .bind(
        next.push_notifications,
        next.face_id,
        next.online_payments,
        next.contactless,
        next.round_ups,
        next.privacy_public_profile,
        nowIso(),
        user.id,
      )
      .run();
    await emitEvents(db, [{ userId: user.id, kind: 'preferences' }]);
    const row = await getPrefsRow(db, user.id);
    return json({ ok: true, preferences: mapPreferences(row) });
  }

  // ---------- account controls ----------
  if (path === '/api/account/controls' && method === 'PATCH') {
    const body = await readBody(request);
    const controls = await getControlsRow(db, user.id);
    if (body.locked === true) {
      // Locking needs the account password as security verification.
      const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
      if (!(await verifyPassword(String(body.password || ''), row?.password_hash))) {
        return fail('Enter your password to lock your account.', 400, 'wrong_password');
      }
      if (controls.locked) return json({ ok: true, controls: mapControls(controls) });
      await db.prepare('UPDATE account_controls SET locked = 1, lock_reason = ?, updated_at = ? WHERE user_id = ?').bind('Locked by account owner', nowIso(), user.id).run();
      await addSecurityEvent(db, request, user.id, 'account_locked', 'Account locked by owner');
      await addNotification(db, { userId: user.id, kind: 'security', title: 'Account locked', body: 'Your account is locked. Money movement is blocked until you unlock it.' });
      await emitEvents(db, [{ userId: user.id, kind: 'controls' }]);
      return json({ ok: true, controls: mapControls(await getControlsRow(db, user.id)) });
    }
    if (body.locked === false) {
      const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
      if (!(await verifyPassword(String(body.password || ''), row?.password_hash))) {
        return fail('Enter your password to unlock your account.', 400, 'wrong_password');
      }
      if (user.status !== 'active') return fail('This account is suspended. Contact support to restore it.', 403, 'account_suspended');
      await db.prepare('UPDATE account_controls SET locked = 0, lock_reason = NULL, updated_at = ? WHERE user_id = ?').bind(nowIso(), user.id).run();
      await addSecurityEvent(db, request, user.id, 'account_unlocked', 'Account unlocked by owner');
      await addNotification(db, { userId: user.id, kind: 'security', title: 'Account unlocked', body: 'Your account is unlocked. Money movement is available again.' });
      await emitEvents(db, [{ userId: user.id, kind: 'controls' }]);
      return json({ ok: true, controls: mapControls(await getControlsRow(db, user.id)) });
    }
    const sets = [];
    const params = [];
    if (typeof body.outgoingEnabled === 'boolean') {
      sets.push('outgoing_enabled = ?');
      params.push(body.outgoingEnabled ? 1 : 0);
    }
    if (typeof body.incomingEnabled === 'boolean') {
      sets.push('incoming_enabled = ?');
      params.push(body.incomingEnabled ? 1 : 0);
    }
    if (sets.length === 0) return fail('No control was provided.', 400, 'invalid_controls');
    sets.push('updated_at = ?');
    params.push(nowIso(), user.id);
    await db.prepare(`UPDATE account_controls SET ${sets.join(', ')} WHERE user_id = ?`).bind(...params).run();
    await addSecurityEvent(db, request, user.id, 'controls_changed', JSON.stringify(body));
    await emitEvents(db, [{ userId: user.id, kind: 'controls' }]);
    return json({ ok: true, controls: mapControls(await getControlsRow(db, user.id)) });
  }

  if (path === '/api/card/freeze' && method === 'POST') {
    const body = await readBody(request);
    const controls = await getControlsRow(db, user.id);
    const frozen = typeof body.frozen === 'boolean' ? body.frozen : !controls.card_frozen;
    await db.prepare('UPDATE account_controls SET card_frozen = ?, updated_at = ? WHERE user_id = ?').bind(frozen ? 1 : 0, nowIso(), user.id).run();
    await addSecurityEvent(db, request, user.id, frozen ? 'card_frozen' : 'card_unfrozen', 'Cash Card status changed');
    await emitEvents(db, [{ userId: user.id, kind: 'controls' }]);
    return json({ ok: true, controls: mapControls(await getControlsRow(db, user.id)) });
  }

  // ---------- payment methods ----------
  if (path === '/api/payment-methods' && method === 'GET') {
    const rows = await db.prepare('SELECT * FROM payment_methods WHERE user_id = ? ORDER BY created_at ASC').bind(user.id).all();
    return json({ paymentMethods: rows.results || [] });
  }

  if (path === '/api/payment-methods' && method === 'POST') {
    if (!paymentProviderConfigured()) {
      return fail('Linking a bank account is not available yet. A payment provider has not been connected.', 503, 'provider_not_configured');
    }
    const body = await readBody(request);
    const label = String(body.label || '').trim().slice(0, 80);
    const last4 = String(body.last4 || '').replace(/\D/g, '').slice(-4);
    const providerRef = String(body.providerRef || '').trim().slice(0, 200);
    const providerAccount = body.providerAccount ? String(body.providerAccount).trim().slice(0, 200) : null;
    if (!label || last4.length !== 4 || !providerRef) {
      return fail('Enter the bank label, last 4 digits, and provider reference.', 400, 'invalid_payment_method');
    }
    const id = randomId('pm');
    const now = nowIso();
    ;


    await db
      .prepare(
        `INSERT INTO payment_methods (id, user_id, kind, label, last4, brand, provider, provider_ref, provider_account, frozen, is_default, created_at, updated_at)
         VALUES (?, ?, 'bank', ?, ?, 'bank', 'stripe', ?, ?, 0, 0, ?, ?)`,
      )
      .bind(id, user.id, label, last4, providerRef, providerAccount, now, now)
      .run();
    await addSecurityEvent(db, request, user.id, 'payment_method_linked', `${label} ••${last4}`);
    await emitEvents(db, [{ userId: user.id, kind: 'methods' }]);
    return json({ ok: true, id }, 201);
  }

  const methodMatch = path.match(/^\/api\/payment-methods\/([^/]+)\/freeze$/);
  if (methodMatch && method === 'POST') {
    const body = await readBody(request);
    const row = await db.prepare('SELECT * FROM payment_methods WHERE id = ? AND user_id = ?').bind(methodMatch[1], user.id).first();
    if (!row) return fail('Payment method not found.', 404, 'not_found');
    const frozen = typeof body.frozen === 'boolean' ? body.frozen : !row.frozen;
    await db.prepare('UPDATE payment_methods SET frozen = ?, updated_at = ? WHERE id = ?').bind(frozen ? 1 : 0, nowIso(), row.id).run();
    await addSecurityEvent(db, request, user.id, frozen ? 'payment_method_frozen' : 'payment_method_unfrozen', `${row.label} ••${row.last4}`);
    await emitEvents(db, [{ userId: user.id, kind: 'methods' }]);
    return json({ ok: true, frozen });
  }

  // ---------- contacts (registered accounts a user can pay) ----------
  if (path === '/api/contacts' && method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT u.id, p.full_name, p.cashtag, p.avatar_color
         FROM users u JOIN profiles p ON p.user_id = u.id
         WHERE u.id != ? AND u.status = 'active'
         ORDER BY p.full_name ASC LIMIT 200`,
      )
      .bind(user.id)
      .all();
    return json({
      contacts: (rows.results || []).map((c) => ({
        id: c.id,
        name: c.full_name || `$${c.cashtag}`,
        cashtag: c.cashtag,
        color: c.avatar_color || '#00A86B',
      })),
    });
  }

  // ---------- transfers & requests ----------
  if (path === '/api/transfers' && method === 'POST') {
    const body = await readBody(request);
    const profile = await db.prepare('SELECT full_name, cashtag FROM profiles WHERE user_id = ?').bind(user.id).first();
    const result = await performTransfer(
      env,
      { id: user.id, status: user.status, fullName: profile?.full_name || '', cashtag: profile?.cashtag || '' },
      {
        toCashtag: body.cashtag,
        amountCents: intCents(body.amountCents),
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '',
        idempotencyKey: body.idempotencyKey || null,
        requestId: body.requestId || null,
      },
    );
    return json(result.body, result.status);
  }

  if (path === '/api/requests' && method === 'POST') {
    const body = await readBody(request);
    const tag = String(body.cashtag || '').trim().replace(/^[$]/, '').toLowerCase();
    const amountCents = intCents(body.amountCents);
    const controls = await getControlsRow(db, user.id);
    if (user.status !== 'active') return fail('This account is not active.', 403, 'account_inactive');
    if (controls.locked) return fail('Your account is locked.', 403, 'account_locked');
    if (!isValidCashtag(tag)) return fail('Enter a valid $Cashtag.', 400, 'invalid_cashtag');
    if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) {
      return fail('Enter an amount between $0.01 and $50,000.00.', 400, 'invalid_amount');
    }
    const payer = await db
      .prepare('SELECT u.id, u.status, p.full_name, p.cashtag FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.cashtag = ?')
      .bind(tag)
      .first();
    if (!payer) return fail(`No account was found for $${tag}.`, 404, 'recipient_not_found');
    if (payer.id === user.id) return fail('You cannot request money from yourself.', 400, 'self_request');
    const requester = await db.prepare('SELECT full_name, cashtag FROM profiles WHERE user_id = ?').bind(user.id).first();
    const id = randomId('req');
    const now = nowIso();
    await db.batch([
      db
        .prepare("INSERT INTO transfer_requests (id, requester_id, payer_id, amount_cents, note, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)")
        .bind(id, user.id, payer.id, amountCents, String(body.note || '').slice(0, 200), now, now),
      ...notificationStatements(db, [
        {
          userId: payer.id,
          kind: 'request',
          title: `${requester?.full_name || 'Someone'} requested $${(amountCents / 100).toFixed(2)}`,
          body: `$${requester?.cashtag || ''} requested money${body.note ? `: ${String(body.note).slice(0, 80)}` : '.'}`,
        },
      ]),
      ...appEventStatements(db, [{ userId: payer.id, kind: 'request' }, { userId: user.id, kind: 'request' }]),
    ]);
    return json({ ok: true, id }, 201);
  }

  const reqAction = path.match(/^\/api\/requests\/([^/]+)\/(pay|decline|cancel)$/);
  if (reqAction && method === 'POST') {
    const [, reqId, action] = reqAction;
    const requestRow = await db.prepare('SELECT * FROM transfer_requests WHERE id = ?').bind(reqId).first();
    if (!requestRow || (requestRow.payer_id !== user.id && requestRow.requester_id !== user.id)) {
      return fail('Request not found.', 404, 'not_found');
    }
    if (action === 'pay') {
      if (requestRow.payer_id !== user.id) return fail('Only the person who received the request can pay it.', 403, 'forbidden');
      if (requestRow.status !== 'pending') return fail('This request is no longer pending.', 409, 'request_not_pending');
      const body = await readBody(request);
      const profile = await db.prepare('SELECT full_name, cashtag FROM profiles WHERE user_id = ?').bind(user.id).first();
      const requesterProfile = await db.prepare('SELECT full_name, cashtag FROM profiles WHERE user_id = ?').bind(requestRow.requester_id).first();
      const result = await performTransfer(
        env,
        { id: user.id, status: user.status, fullName: profile?.full_name || '', cashtag: profile?.cashtag || '' },
        {
          toCashtag: requesterProfile?.cashtag,
          amountCents: requestRow.amount_cents,
          note: requestRow.note || '',
          idempotencyKey: body.idempotencyKey || null,
          requestId: reqId,
        },
      );
      return json(result.body, result.status);
    }
    if (action === 'decline') {
      if (requestRow.payer_id !== user.id) return fail('Only the person who received the request can decline it.', 403, 'forbidden');
      const now = nowIso();
      const results = await db.batch([
        db.prepare("UPDATE transfer_requests SET status = 'declined', updated_at = ? WHERE id = ? AND status = 'pending'").bind(now, reqId),
        ...notificationStatements(db, []),
      ]);
      if (results[0]?.meta?.changes !== 1) return fail('This request is no longer pending.', 409, 'request_not_pending');
      await addNotification(db, { userId: requestRow.requester_id, kind: 'request', title: 'Request declined', body: `Your request for $${(requestRow.amount_cents / 100).toFixed(2)} was declined.` });
      await emitEvents(db, [{ userId: requestRow.requester_id, kind: 'request' }, { userId: user.id, kind: 'request' }]);
      return json({ ok: true });
    }
    if (action === 'cancel') {
      if (requestRow.requester_id !== user.id) return fail('Only the person who created the request can cancel it.', 403, 'forbidden');
      const results = await db.prepare("UPDATE transfer_requests SET status = 'canceled', updated_at = ? WHERE id = ? AND status = 'pending'").bind(nowIso(), reqId).run();
      if (results.meta?.changes !== 1) return fail('This request is no longer pending.', 409, 'request_not_pending');
      await emitEvents(db, [{ userId: requestRow.payer_id, kind: 'request' }, { userId: user.id, kind: 'request' }]);
      return json({ ok: true });
    }
  }

  // ---------- deposits ----------
  if (path === '/api/deposits' && method === 'POST') {
    const body = await readBody(request);
    const amountCents = intCents(body.amountCents);
    const keyRaw = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 120) : null;
    const controls = await getControlsRow(db, user.id);
    if (user.status !== 'active') return fail('This account is not active. Contact support.', 403, 'account_inactive');
    if (controls.locked) return fail('Your account is locked. Unlock it to add money.', 403, 'account_locked');
    if (!Number.isInteger(amountCents) || amountCents < MIN_DEPOSIT_CENTS || amountCents > MAX_AMOUNT_CENTS) {
      return fail('Enter a deposit between $1.00 and $50,000.00.', 400, 'invalid_amount');
    }
    if (keyRaw) {
      const existing = await db.prepare('SELECT * FROM deposits WHERE user_id = ? AND idempotency_key = ?').bind(user.id, keyRaw).first();
      if (existing) {
        return json({ ok: true, duplicate: true, deposit: { id: existing.id, status: existing.status, amountCents: existing.amount_cents, checkoutUrl: existing.checkout_url } });
      }
    }
    if (!paymentProviderConfigured()) {
      return fail('Adding money is not available yet. A payment provider has not been connected.', 503, 'provider_not_configured');
    }
    const depositId = randomId('dep');
    const reference = `DEP-${randomCode(10)}`;
    const now = nowIso();
    const origin = env.APP_ORIGIN ? String(env.APP_ORIGIN).split(',')[0].trim() : url.origin;
    let session;
    try {
      session = await createCheckoutSession(env, {
        depositId,
        userId: user.id,
        amountCents,
        origin,
        email: user.email,
      });
    } catch (error) {
      const message = 'The payment provider is unavailable.';
      return fail(message, 502, 'provider_error');
    }
    if (!session?.id || !session?.url) return fail('The payment provider returned an incomplete session.', 502, 'provider_error');
    try {
      await db
        .prepare(
          `INSERT INTO deposits (id, user_id, amount_cents, reference, status, provider, provider_ref, provider_payment_ref, checkout_url, idempotency_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'pending', 'stripe', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(depositId, user.id, amountCents, reference, session.id, session.payment_intent || null, session.url, keyRaw, now, now)
        .run();
    } catch (error) {
      if (keyRaw && String(error?.message || '').toLowerCase().includes('unique')) {
        const existing = await db.prepare('SELECT * FROM deposits WHERE user_id = ? AND idempotency_key = ?').bind(user.id, keyRaw).first();
        if (existing) return json({ ok: true, duplicate: true, deposit: { id: existing.id, status: existing.status, amountCents: existing.amount_cents, checkoutUrl: existing.checkout_url } });
      }
      return fail('The deposit could not be created.', 500, 'deposit_failed');
    }
    await addSecurityEvent(db, request, user.id, 'deposit_started', `${reference} $${(amountCents / 100).toFixed(2)}`);
    await emitEvents(db, [{ userId: user.id, kind: 'deposit' }]);
    return json(
      { ok: true, duplicate: false, deposit: { id: depositId, reference, status: 'pending', amountCents, checkoutUrl: session.url } },
      201,
    );
  }

  const depositReconcile = path.match(/^\/api\/deposits\/([^/]+)\/reconcile$/);
  if (depositReconcile && method === 'POST') {
    const deposit = await db.prepare('SELECT * FROM deposits WHERE id = ? AND user_id = ?').bind(depositReconcile[1], user.id).first();
    if (!deposit) return fail('Deposit not found.', 404, 'not_found');
    if (deposit.status !== 'pending') return json({ ok: true, status: deposit.status });
    if (!paymentProviderConfigured() || !deposit.provider_ref) return fail('A payment provider has not been connected.', 503, 'provider_not_configured');
    let session;
    try {
      session = await retrieveCheckoutSession(env, deposit.provider_ref);
    } catch (error) {
      const message = 'The payment provider is unavailable.';
      return fail(message, 502, 'provider_error');
    }
    let status = deposit.status;
    if (session.payment_status === 'paid') {
      await applyDepositSuccess(env, deposit, session.payment_intent || null);
      status = 'succeeded';
    } else if (session.status === 'expired') {
      await applyDepositFailure(env, deposit, 'canceled', 'Checkout session expired');
      status = 'canceled';
    }
    return json({ ok: true, status });
  }

  const depositCancel = path.match(/^\/api\/deposits\/([^/]+)\/cancel$/);
  if (depositCancel && method === 'POST') {
    const deposit = await db.prepare('SELECT * FROM deposits WHERE id = ? AND user_id = ?').bind(depositCancel[1], user.id).first();
    if (!deposit) return fail('Deposit not found.', 404, 'not_found');
    if (deposit.status !== 'pending') return json({ ok: true, status: deposit.status });
    if (paymentProviderConfigured() && deposit.provider_ref) {
      try {
        const session = await retrieveCheckoutSession(env, deposit.provider_ref);
        if (session.payment_status === 'paid') {
          await applyDepositSuccess(env, deposit, session.payment_intent || null);
          return fail('This deposit was already paid and cannot be canceled.', 409, 'already_paid');
        }
        if (session.status === 'open') await expireCheckoutSession(env, deposit.provider_ref);
      } catch {
        // The provider may already have expired the session. The local record is still canceled.
      }
    }
    await applyDepositFailure(env, deposit, 'canceled', 'Canceled by user');
    return json({ ok: true, status: 'canceled' });
  }

  // ---------- withdrawals ----------
  if (path === '/api/withdrawals' && method === 'POST') {
    const body = await readBody(request);
    const amountCents = intCents(body.amountCents);
    const keyRaw = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 120) : null;
    const controls = await getControlsRow(db, user.id);
    if (!Number.isInteger(amountCents) || amountCents <= 0) return fail('Enter a withdrawal amount greater than $0.00.', 400, 'invalid_amount');
    if (amountCents > MAX_AMOUNT_CENTS) return fail('This amount is above the single withdrawal limit.', 400, 'amount_too_large');
    if (keyRaw) {
      const existing = await db.prepare('SELECT * FROM withdrawals WHERE user_id = ? AND idempotency_key = ?').bind(user.id, keyRaw).first();
      if (existing) {
        const mapped = await mapWithdrawalRows(db, [existing]);
        return json({ ok: true, duplicate: true, withdrawal: mapped[0] });
      }
    }
    if (user.status !== 'active') return fail('This account is not active. Contact support.', 403, 'account_inactive');
    if (controls.locked) return fail('Your account is locked. Unlock it to withdraw money.', 403, 'account_locked');
    if (!controls.outgoing_enabled) return fail('Outgoing transfers are turned off in your account controls.', 403, 'outgoing_disabled');
    if (!paymentProviderConfigured()) {
      // No external payout provider is connected. Create a clearly identified
      // internal withdrawal request. Funds are reserved in the ledger and can be
      // cancelled. No bank transfer or provider payout is claimed.
      const now = nowIso();
      const withdrawalId = randomId('wd');
      const reference = `WR-${randomCode(10)}`;
      const txId = randomId('ltx');
      const ledgerRef = `wd-hold:${withdrawalId}`;
      const cash = cashAccountId(user.id);
      const hold = holdAccountId(user.id);
      const destinationLabel = 'Internal withdrawal request';
      let results;
      try {
        results = await db.batch([
          db
            .prepare(
              `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
               VALUES (?, ?, 'withdrawal_hold', 'posted', ?, 'Funds reserved for internal withdrawal request', ?, ?)`,
            )
            .bind(txId, user.id, ledgerRef, JSON.stringify({ withdrawal_id: withdrawalId, internal_request: true }), now),
          db
            .prepare(
              `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
               SELECT ?, ?, ?, ?
               WHERE (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                      JOIN accounts a ON a.id = e.account_id
                      JOIN ledger_transactions t ON t.id = e.transaction_id
                      WHERE a.user_id = ? AND a.type = 'user_cash' AND t.status = 'posted') >= ?`,
            )
            .bind(txId, cash, -amountCents, now, user.id, amountCents),
          db
            .prepare(
              `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
               SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = ? AND account_id = ?)`,
            )
            .bind(txId, hold, amountCents, now, txId, cash),
          db
            .prepare(
              `INSERT INTO withdrawals (id, user_id, amount_cents, reference, status, destination_label, payment_method_id, provider, idempotency_key, ledger_tx_id, created_at, updated_at)
               SELECT ?, ?, ?, ?, 'pending', ?, NULL, 'internal_request', ?, ?, ?, ?
               WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = ? AND account_id = ?)`,
            )
            .bind(withdrawalId, user.id, amountCents, reference, destinationLabel, keyRaw, txId, now, now, txId, hold),
        ]);
      } catch (error) {
        if (keyRaw && String(error?.message || '').toLowerCase().includes('unique')) {
          const existing = await db.prepare('SELECT * FROM withdrawals WHERE user_id = ? AND idempotency_key = ?').bind(user.id, keyRaw).first();
          if (existing) return json({ ok: true, duplicate: true, withdrawal: (await mapWithdrawalRows(db, [existing]))[0] });
        }
        return fail('The withdrawal request could not be created.', 500, 'withdrawal_failed');
      }
      if (results[3]?.meta?.changes !== 1) {
        await db.prepare('DELETE FROM ledger_entries WHERE transaction_id = ?').bind(txId).run();
        await db.prepare('DELETE FROM ledger_transactions WHERE id = ?').bind(txId).run();
        const bal = await balanceQuery(db, user.id);
        return fail(`Not enough cash. You have $${((bal?.cents || 0) / 100).toFixed(2)}.`, 400, 'insufficient_funds');
      }
      await db
        .prepare("INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at) VALUES (?, 'pending', 'Withdrawal request submitted. Funds are reserved pending review. No external bank transfer has been sent.', ?)")
        .bind(withdrawalId, now)
        .run();
      await addSecurityEvent(db, request, user.id, 'withdrawal_requested', `${reference} $${(amountCents / 100).toFixed(2)}`);
      await emitEvents(db, [{ userId: user.id, kind: 'withdrawal' }]);
      const created = await db.prepare('SELECT * FROM withdrawals WHERE id = ?').bind(withdrawalId).first();
      return json({ ok: true, duplicate: false, withdrawal: (await mapWithdrawalRows(db, [created]))[0] }, 201);
    }
    const pmId = body.paymentMethodId ? String(body.paymentMethodId) : null;
    const methods = await db.prepare('SELECT * FROM payment_methods WHERE user_id = ? ORDER BY is_default DESC, created_at ASC').bind(user.id).all();
    const methodRow = pmId ? (methods.results || []).find((m) => m.id === pmId) : (methods.results || [])[0];
    if (!methodRow) return fail('Add a linked bank account before you withdraw.', 400, 'no_payment_method');
    if (methodRow.frozen) return fail('This payment method is frozen. Unfreeze it or choose another one.', 403, 'method_frozen');
    if (!methodRow.provider_ref) return fail('This bank account is not ready for withdrawals.', 400, 'method_not_ready');

    const now = nowIso();
    const withdrawalId = randomId('wd');
    const reference = `WD-${randomCode(10)}`;
    const txId = randomId('ltx');
    const ledgerRef = `wd-hold:${withdrawalId}`;
    const cash = cashAccountId(user.id);
    const hold = holdAccountId(user.id);
    const destinationLabel = `${methodRow.label} ••${methodRow.last4}`;

    let results;
    try {
      results = await db.batch([
        db
          .prepare(
            `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
           VALUES (?, ?, 'withdrawal_hold', 'posted', ?, 'Funds reserved for withdrawal', ?, ?)`,
          )
          .bind(txId, user.id, ledgerRef, JSON.stringify({ withdrawal_id: withdrawalId }), now),
        db
          .prepare(
            `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ?
           WHERE (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                  JOIN accounts a ON a.id = e.account_id
                  JOIN ledger_transactions t ON t.id = e.transaction_id
                  WHERE a.user_id = ? AND a.type = 'user_cash' AND t.status = 'posted') >= ?`,
          )
          .bind(txId, cash, -amountCents, now, user.id, amountCents),
        db
          .prepare(
            `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = ? AND account_id = ?)`,
          )
          .bind(txId, hold, amountCents, now, txId, cash),
        db
          .prepare(
            `INSERT INTO withdrawals (id, user_id, amount_cents, reference, status, destination_label, payment_method_id, provider, idempotency_key, ledger_tx_id, created_at, updated_at)
           SELECT ?, ?, ?, ?, 'pending', ?, ?, 'stripe', ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = ? AND account_id = ?)`,
          )
          .bind(withdrawalId, user.id, amountCents, reference, destinationLabel, methodRow.id, keyRaw, txId, now, now, txId, hold),
      ]);
    } catch (error) {
      if (keyRaw && String(error?.message || '').toLowerCase().includes('unique')) {
        const existing = await db.prepare('SELECT * FROM withdrawals WHERE user_id = ? AND idempotency_key = ?').bind(user.id, keyRaw).first();
        if (existing) return json({ ok: true, duplicate: true, withdrawal: (await mapWithdrawalRows(db, [existing]))[0] });
      }
      return fail('The withdrawal could not be created.', 500, 'withdrawal_failed');
    }

    if (results[3]?.meta?.changes !== 1) {
      await db.prepare('DELETE FROM ledger_entries WHERE transaction_id = ?').bind(txId).run();
      await db.prepare('DELETE FROM ledger_transactions WHERE id = ?').bind(txId).run();
      const bal = await balanceQuery(db, user.id);
      return fail(`Not enough cash. You have $${((bal?.cents || 0) / 100).toFixed(2)}.`, 400, 'insufficient_funds');
    }

    const withdrawalRow = await db.prepare('SELECT * FROM withdrawals WHERE id = ?').bind(withdrawalId).first();
    await db.prepare("INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at) VALUES (?, 'pending', 'Withdrawal submitted. Funds reserved.', ?)").bind(withdrawalId, now).run();

    // Submit to the payout provider outside the database transaction.
    let payout;
    try {
      payout = await createPayout(env, {
        amountCents,
        destination: methodRow.provider_ref,
        idempotencyKey: `payout_${withdrawalId}`,
        description: `Cash App withdrawal ${reference}`,
        metadata: { withdrawal_id: withdrawalId, user_id: user.id, reference },
        account: methodRow.provider_account || undefined,
      });
    } catch (error) {
      const message = 'The payment provider is unavailable.';
      await applyWithdrawalFailed(env, withdrawalRow, message);
      await addSecurityEvent(db, request, user.id, 'withdrawal_failed', `${reference} ${message}`.slice(0, 200));
      return fail(`The withdrawal could not be submitted: ${message} Your money was returned to your available balance.`, 502, 'provider_error');
    }

    const processingAt = nowIso();
    await db.batch([
      db.prepare("UPDATE withdrawals SET status = 'processing', provider_ref = ?, updated_at = ? WHERE id = ? AND status = 'pending'").bind(payout.id, processingAt, withdrawalId),
      db.prepare("INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at) VALUES (?, 'processing', 'Withdrawal submitted to the payment provider. Waiting for confirmation.', ?)").bind(withdrawalId, processingAt),
      ...notificationStatements(db, [
        {
          userId: user.id,
          kind: 'withdrawal',
          title: 'Withdrawal processing',
          body: `Your withdrawal of $${(amountCents / 100).toFixed(2)} is being processed.`,
        },
      ]),
      ...appEventStatements(db, [{ userId: user.id, kind: 'withdrawal' }]),
    ]);
    const updated = await db.prepare('SELECT * FROM withdrawals WHERE id = ?').bind(withdrawalId).first();
    return json({ ok: true, duplicate: false, withdrawal: (await mapWithdrawalRows(db, [updated]))[0] }, 201);
  }

  const wdReconcile = path.match(/^\/api\/withdrawals\/([^/]+)\/reconcile$/);
  if (wdReconcile && method === 'POST') {
    const w = await db.prepare('SELECT * FROM withdrawals WHERE id = ? AND user_id = ?').bind(wdReconcile[1], user.id).first();
    if (!w) return fail('Withdrawal not found.', 404, 'not_found');
    return json({ ok: true, status: w.status });
  }

  const wdCancel = path.match(/^\/api\/withdrawals\/([^/]+)\/cancel$/);
  if (wdCancel && method === 'POST') {
    const w = await db.prepare('SELECT * FROM withdrawals WHERE id = ? AND user_id = ?').bind(wdCancel[1], user.id).first();
    if (!w) return fail('Withdrawal request not found.', 404, 'not_found');
    if (w.provider !== 'internal_request') return fail('Only internal withdrawal requests can be cancelled here.', 400, 'not_cancellable');
    if (w.status !== 'pending') return fail('This withdrawal request is no longer pending.', 409, 'not_pending');
    const now = nowIso();
    const txId = randomId('ltx');
    const reference = `wd-cancel:${w.id}`;
    const amount = w.amount_cents;
    const stmts = [
      db
        .prepare("UPDATE withdrawals SET status = 'cancelled', failure_reason = 'Cancelled by user', updated_at = ? WHERE id = ? AND user_id = ? AND provider = 'internal_request' AND status = 'pending'")
        .bind(now, w.id, user.id),
      db
        .prepare(
          `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_at)
           SELECT ?, ?, 'withdrawal_release', 'posted', ?, 'Withdrawal request cancelled, funds released', ?, ?
           WHERE (SELECT status FROM withdrawals WHERE id = ?) = 'cancelled'
             AND NOT EXISTS (SELECT 1 FROM ledger_transactions WHERE reference = ?)`,
        )
        .bind(txId, user.id, reference, JSON.stringify({ withdrawal_id: w.id, internal_request: true }), now, w.id, reference),
      db
        .prepare(
          `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
        )
        .bind(txId, holdAccountId(user.id), -amount, now, txId),
      db
        .prepare(
          `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
        )
        .bind(txId, cashAccountId(user.id), amount, now, txId),
      db
        .prepare(
          `INSERT INTO withdrawal_events (withdrawal_id, status, message, created_at)
           SELECT ?, 'cancelled', 'Withdrawal request cancelled. Funds returned to your available balance.', ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
        )
        .bind(w.id, now, txId),
      ...notificationStatements(db, [
        {
          userId: user.id,
          kind: 'withdrawal',
          title: 'Withdrawal request cancelled',
          body: `Your internal withdrawal request for $${(amount / 100).toFixed(2)} was cancelled. The funds are back in your available balance.`,
        },
      ]),
      ...appEventStatements(db, [{ userId: user.id, kind: 'withdrawal' }]),
    ];
    const results = await db.batch(stmts);
    if (results[0]?.meta?.changes !== 1) return fail('This withdrawal request is no longer pending.', 409, 'not_pending');
    await addSecurityEvent(db, request, user.id, 'withdrawal_cancelled', `${w.reference} $${(amount / 100).toFixed(2)}`);
    const updated = await db.prepare('SELECT * FROM withdrawals WHERE id = ?').bind(w.id).first();
    return json({ ok: true, withdrawal: (await mapWithdrawalRows(db, [updated]))[0] });
  }

  // ---------- notifications ----------
  if (path === '/api/notifications/read-all' && method === 'POST') {
    await db.batch([
      db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0').bind(user.id),
      db.prepare("INSERT INTO app_events (user_id, kind, created_at) VALUES (?, 'notifications', ?)").bind(user.id, nowIso()),
    ]);
    return json({ ok: true });
  }

  const notifRead = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (notifRead && method === 'POST') {
    const res = await db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').bind(notifRead[1], user.id).run();
    if (res.meta?.changes) await emitEvents(db, [{ userId: user.id, kind: 'notifications' }]);
    return json({ ok: true });
  }

  // ---------- market & sandbox trading ----------
  if (path === '/api/market/bitcoin' && method === 'GET') {
    const range = url.searchParams.get('range') || '1D';
    const data = await getBtcMarket(env, range);
    if (!data) return fail('Bitcoin market data is not available right now. Try again shortly.', 503, 'market_unavailable');
    return json(data);
  }

  if (path === '/api/sandbox/trade' && method === 'POST') {
    const body = await readBody(request);
    const symbol = String(body.symbol || '').toUpperCase();
    const side = body.side === 'sell' ? 'sell' : body.side === 'buy' ? 'buy' : null;
    const amountCents = intCents(body.amountCents);
    if (!side) return fail('Choose buy or sell.', 400, 'invalid_side');
    if (!Number.isInteger(amountCents) || amountCents <= 0) return fail('Enter an amount greater than $0.00.', 400, 'invalid_amount');
    if (symbol !== 'BTC' && !SANDBOX_STOCK_PRICES[symbol]) return fail('That symbol is not supported in the sandbox.', 400, 'invalid_symbol');
    let priceCents;
    if (symbol === 'BTC') {
      const price = await getBtcPrice(env);
      if (!price) return fail('Bitcoin price is not available right now. Try again shortly.', 503, 'market_unavailable');
      priceCents = price.priceCents;
    } else {
      priceCents = SANDBOX_STOCK_PRICES[symbol];
    }
    const now = nowIso();
    const orderId = randomId('sbo');
    await db.prepare('INSERT OR IGNORE INTO sandbox_accounts (user_id, cash_cents, updated_at) VALUES (?, 0, ?)').bind(user.id, now).run();
    if (side === 'buy') {
      const units = amountCents / priceCents;
      const stmts = [
        db.prepare('UPDATE sandbox_accounts SET cash_cents = cash_cents - ?, updated_at = ? WHERE user_id = ? AND cash_cents >= ?').bind(amountCents, now, user.id, amountCents),
        db
          .prepare(
            `INSERT INTO sandbox_holdings (user_id, symbol, units, cost_basis_cents, updated_at)
             SELECT ?, ?, ?, ?, ?
             WHERE (SELECT 1 FROM sandbox_accounts WHERE user_id = ? AND updated_at = ? AND cash_cents >= 0)
             ON CONFLICT(user_id, symbol) DO UPDATE SET units = units + excluded.units, cost_basis_cents = cost_basis_cents + excluded.cost_basis_cents, updated_at = excluded.updated_at`,
          )
          .bind(user.id, symbol, units, amountCents, now, user.id, now),
        db
          .prepare(
            `INSERT INTO sandbox_orders (id, user_id, symbol, side, amount_cents, units, price_cents, created_at)
             SELECT ?, ?, ?, 'buy', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM sandbox_holdings WHERE user_id = ? AND symbol = ? AND updated_at = ?)`,
          )
          .bind(orderId, user.id, symbol, amountCents, units, priceCents, now, user.id, symbol, now),
      ];
      const res = await db.batch(stmts);
      if (res[2]?.meta?.changes !== 1) return fail('Not enough sandbox cash for this order.', 400, 'insufficient_sandbox_cash');
      await emitEvents(db, [{ userId: user.id, kind: 'sandbox' }]);
      return json({ ok: true, side, symbol, amountCents, units, priceCents, sandbox: true });
    }
    const holding = await db.prepare('SELECT units, cost_basis_cents FROM sandbox_holdings WHERE user_id = ? AND symbol = ?').bind(user.id, symbol).first();
    if (!holding || holding.units <= 0) return fail('You do not hold this asset in the sandbox.', 400, 'no_holding');
    const maxCents = Math.floor(holding.units * priceCents + 1e-6);
    const sellAll = amountCents >= maxCents - 1;
    const valueCents = sellAll ? maxCents : amountCents;
    const unitsSold = sellAll ? holding.units : amountCents / priceCents;
    if (!(unitsSold > 0) || !(valueCents > 0)) return fail('Enter an amount to sell.', 400, 'invalid_amount');
    const newUnits = sellAll ? 0 : holding.units - unitsSold;
    const newBasis = sellAll ? 0 : Math.round(holding.cost_basis_cents * (1 - unitsSold / holding.units));
    const stmts = [
      db
        .prepare('UPDATE sandbox_holdings SET units = ?, cost_basis_cents = ?, updated_at = ? WHERE user_id = ? AND symbol = ? AND units >= ?')
        .bind(newUnits, newBasis, now, user.id, symbol, unitsSold - 1e-12),
      db
        .prepare(
          `UPDATE sandbox_accounts SET cash_cents = cash_cents + ?, updated_at = ?
           WHERE user_id = ? AND EXISTS (SELECT 1 FROM sandbox_holdings WHERE user_id = ? AND symbol = ? AND updated_at = ?)`,
        )
        .bind(valueCents, now, user.id, user.id, symbol, now),
      db
        .prepare(
          `INSERT INTO sandbox_orders (id, user_id, symbol, side, amount_cents, units, price_cents, created_at)
           SELECT ?, ?, ?, 'sell', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM sandbox_orders WHERE id = ?)`,
        )
        .bind(orderId, user.id, symbol, valueCents, unitsSold, priceCents, now, orderId),
    ];
    const res = await db.batch(stmts);
    if (res[1]?.meta?.changes !== 1) return fail('The order could not be completed. Check the amount.', 400, 'order_failed');
    await emitEvents(db, [{ userId: user.id, kind: 'sandbox' }]);
    return json({ ok: true, side, symbol, amountCents: valueCents, units: unitsSold, priceCents, sandbox: true });
  }

  // ---------- support chat ----------
  if (path === '/api/support' && method === 'GET') {
    const convo = await ensureConversation(db, user.id);
    const rows = await db.prepare('SELECT * FROM support_messages WHERE conversation_id = ? ORDER BY created_at ASC').bind(convo.id).all();
    return json({
      conversationId: convo.id,
      status: convo.status,
      messages: (rows.results || []).map((m) => ({
        id: m.id,
        sender: m.sender_type,
        body: m.body,
        deliveryStatus: m.delivery_status,
        readByUser: Boolean(m.read_by_user),
        readByAdmin: Boolean(m.read_by_admin),
        createdAt: m.created_at,
      })),
    });
  }

  if (path === '/api/support/messages' && method === 'POST') {
    const body = await readBody(request);
    const text = String(body.body || '').trim().slice(0, 2000);
    if (!text) return fail('Write a message first.', 400, 'empty_message');
    const convo = await ensureConversation(db, user.id);
    const now = nowIso();
    const id = randomId('msg');
    await db.batch([
      db
        .prepare("INSERT INTO support_messages (id, conversation_id, sender_type, sender_user_id, body, delivery_status, read_by_user, read_by_admin, created_at) VALUES (?, ?, 'user', ?, ?, 'delivered', 1, 0, ?)")
        .bind(id, convo.id, user.id, text, now),
      db.prepare('UPDATE support_conversations SET updated_at = ?, status = ? WHERE id = ?').bind(now, 'open', convo.id),
      db.prepare("INSERT INTO app_events (user_id, kind, created_at) VALUES (NULL, 'support', ?)").bind(now),
    ]);
    return json({ ok: true, message: { id, sender: 'user', body: text, deliveryStatus: 'delivered', readByUser: true, readByAdmin: false, createdAt: now } }, 201);
  }

  if (path === '/api/support/read' && method === 'POST') {
    const convo = await ensureConversation(db, user.id);
    await db.batch([
      db.prepare("UPDATE support_messages SET read_by_user = 1 WHERE conversation_id = ? AND sender_type = 'support' AND read_by_user = 0").bind(convo.id),
      db.prepare("INSERT INTO app_events (user_id, kind, created_at) VALUES (?, 'support', ?)").bind(user.id, nowIso()),
    ]);
    return json({ ok: true });
  }

  // ---------- security events ----------
  if (path === '/api/security-events' && method === 'GET') {
    const rows = await db
      .prepare('SELECT id, kind, detail, ip, created_at FROM security_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(user.id)
      .all();
    return json({ events: rows.results || [] });
  }

  // ---------- realtime (server-sent events backed by the app_events table) ----------
  if (path === '/api/events' && method === 'GET') {
    const lastHeader = request.headers.get('last-event-id');
    let lastId = lastHeader && /^\d+$/.test(lastHeader) ? Number(lastHeader) : 0;
    if (!lastId) {
      const row = await db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM app_events').first();
      lastId = row?.max_id || 0;
    }
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    const run = async () => {
      try {
        await writer.write(encoder.encode('retry: 3000\n\n'));
        const deadline = Date.now() + 50_000;
        let lastPing = Date.now();
        while (Date.now() < deadline) {
          const rows = await db
            .prepare('SELECT id, kind FROM app_events WHERE id > ? AND (user_id = ? OR user_id IS NULL) ORDER BY id ASC LIMIT 50')
            .bind(lastId, user.id)
            .all();
          for (const row of rows.results || []) {
            lastId = row.id;
            await writer.write(encoder.encode(`id: ${row.id}\nevent: sync\ndata: ${JSON.stringify({ kind: row.kind })}\n\n`));
          }
          if ((rows.results || []).length === 0) {
            if (Date.now() - lastPing > 8000) {
              await writer.write(encoder.encode(': ping\n\n'));
              lastPing = Date.now();
            }
            await new Promise((resolve) => setTimeout(resolve, 1200));
          }
        }
        await writer.close();
      } catch {
        try {
          await writer.close();
        } catch {
          /* already closed */
        }
      }
    };
    ctx.waitUntil(run());
    return new Response(readable, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
    });
  }

  // ---------- internal test wallet credits ----------
  if (path === '/api/test-credits' && method === 'POST') {
    const body = await readBody(request);
    const amountCents = intCents(body.amountCents);
    const keyRaw = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 120) : null;
    const controls = await getControlsRow(db, user.id);
    if (user.status !== 'active') return fail('This account is not active. Contact support.', 403, 'account_inactive');
    if (controls.locked) return fail('Your account is locked. Unlock it to add test money.', 403, 'account_locked');
    if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > MAX_AMOUNT_CENTS) {
      return fail('Enter a test credit between $0.01 and $50,000.00.', 400, 'invalid_amount');
    }
    const key = keyRaw ? `${user.id}:${keyRaw}` : null;
    if (key) {
      const existing = await db.prepare('SELECT id FROM ledger_transactions WHERE idempotency_key = ?').bind(key).first();
      if (existing) return json({ ok: true, duplicate: true, transactionId: existing.id });
    }
    const now = nowIso();
    const txId = randomId('ltx');
    const reference = `TC-${randomCode(10)}`;
    const simId = randomId('simtx');
    const stmts = [
      db
        .prepare(
          `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, idempotency_key, created_at)
           VALUES (?, ?, 'test_credit', 'posted', ?, 'Money added', ?, ?, ?)`,
        )
        .bind(txId, user.id, reference, JSON.stringify({ test: true, amountCents }), key, now),
      db
        .prepare(
          `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
        )
        .bind(txId, cashAccountId(user.id), amountCents, now, txId),
      db
        .prepare(
          `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_transactions WHERE id = ?)`,
        )
        .bind(txId, PLATFORM_CLEARING, -amountCents, now, txId),
      db
        .prepare(
          `INSERT INTO test_wallet_balances (user_id, balance_cents, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET balance_cents = balance_cents + excluded.balance_cents, updated_at = excluded.updated_at`,
        )
        .bind(user.id, amountCents, now),
      db
        .prepare(
          `INSERT INTO simulated_transactions (id, user_id, title, type, amount_cents, status, decline_reason, created_at, updated_at)
           VALUES (?, ?, ?, 'test_deposit', ?, 'completed', NULL, ?, ?)`,
        )
        .bind(simId, user.id, 'Money added', amountCents, now, now),
      db
        .prepare(
          `INSERT INTO notifications (id, user_id, kind, title, body, read, created_at)
           VALUES (?, ?, 'deposit', 'Money added', ?, 0, ?)`,
        )
        .bind(randomId('ntf'), user.id, `$${(amountCents / 100).toFixed(2)} was added to your demo wallet. This is simulated money, not a real bank deposit.`, now),
      db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(user.id, 'test_credit', now),
    ];
    try {
      await db.batch(stmts);
    } catch (error) {
      if (key && String(error?.message || '').toLowerCase().includes('unique')) {
        const existing = await db.prepare('SELECT id FROM ledger_transactions WHERE idempotency_key = ?').bind(key).first();
        if (existing) return json({ ok: true, duplicate: true, transactionId: existing.id });
      }
      return fail('The test credit could not be added.', 500, 'test_credit_failed');
    }
    await addSecurityEvent(db, request, user.id, 'test_credit_added', `${reference} $${(amountCents / 100).toFixed(2)}`);
    await emitEvents(db, [{ userId: user.id, kind: 'deposit' }]);
    return json({ ok: true, duplicate: false, transactionId: txId, reference, amountCents }, 201);
  }

  // ---------- portal account state preview (testing control, per user) ----------
  if (path === '/api/portal/account-state' && method === 'GET') {
    let row = await db.prepare('SELECT * FROM portal_account_states WHERE user_id = ?').bind(user.id).first();
    if (!row) {
      const now = nowIso();
      await db.prepare("INSERT OR IGNORE INTO portal_account_states (user_id, preview_state, updated_at) VALUES (?, 'active', ?)").bind(user.id, now).run();
      row = await db.prepare('SELECT * FROM portal_account_states WHERE user_id = ?').bind(user.id).first();
    }
    return json({ previewState: row?.preview_state || 'active', updatedAt: row?.updated_at || null });
  }
  if (path === '/api/portal/account-state' && method === 'PATCH') {
    const body = await readBody(request);
    const previewState = ['active', 'locked', 'suspended'].includes(body.previewState) ? body.previewState : null;
    if (!previewState) return fail('Choose active, locked, or suspended.', 400, 'invalid_state');
    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO portal_account_states (user_id, preview_state, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET preview_state = excluded.preview_state, updated_at = excluded.updated_at`,
      )
      .bind(user.id, previewState, now)
      .run();
    return json({ ok: true, previewState, updatedAt: now });
  }

  // ---------- personal account portal ----------
  if (path === '/api/portal/card-profiles' && method === 'GET') {
    const rows = await db.prepare('SELECT * FROM card_profiles WHERE user_id = ? ORDER BY is_default DESC, created_at ASC').bind(user.id).all();
    return json({ cardProfiles: rows.results || [] });
  }
  if (path === '/api/portal/card-profiles' && method === 'POST') {
    const body = await readBody(request);
    const displayName = String(body.displayName || '').trim().slice(0, 80);
    if (!displayName) return fail('Enter a card display name.', 400, 'invalid_name');
    const network = String(body.network || 'Visa').trim().slice(0, 40);
    const cardholderName = String(body.cardholderName || '').trim().slice(0, 80);
    const maskedNumber = sanitizeMaskedCardNumber(body.maskedNumber);
    if (maskedNumber === null) return fail('Enter only the last 4 digits of the card. Never enter a full card number.', 400, 'invalid_card_number');
    const expiryMonth = Number.isInteger(body.expiryMonth) ? body.expiryMonth : null;
    const expiryYear = Number.isInteger(body.expiryYear) ? body.expiryYear : null;
    if (expiryMonth !== null && (expiryMonth < 1 || expiryMonth > 12)) return fail('Expiry month must be between 1 and 12.', 400, 'invalid_expiry');
    if (expiryYear !== null && (expiryYear < 2000 || expiryYear > 2100)) return fail('Expiry year must be between 2000 and 2100.', 400, 'invalid_expiry');
    const appearance = String(body.appearance || 'default').trim().slice(0, 40);
    const isDefault = Boolean(body.isDefault);
    const id = randomId('card');
    const now = nowIso();
    if (isDefault) await db.prepare('UPDATE card_profiles SET is_default = 0, updated_at = ? WHERE user_id = ?').bind(now, user.id).run();
    await db
      .prepare(
        `INSERT INTO card_profiles (id, user_id, display_name, network, cardholder_name, masked_number, expiry_month, expiry_year, appearance, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, user.id, displayName, network, cardholderName, maskedNumber, expiryMonth, expiryYear, appearance, isDefault ? 1 : 0, now, now)
      .run();
    await addSecurityEvent(db, request, user.id, 'card_profile_added', displayName);
    return json({ ok: true, id }, 201);
  }
  const cardProfileMatch = path.match(/^\/api\/portal\/card-profiles\/([^/]+)$/);
  if (cardProfileMatch) {
    const id = cardProfileMatch[1];
    const row = await db.prepare('SELECT * FROM card_profiles WHERE id = ? AND user_id = ?').bind(id, user.id).first();
    if (!row) return fail('Card profile not found.', 404, 'not_found');
    if (method === 'PATCH') {
      const body = await readBody(request);
      const displayName = body.displayName !== undefined ? String(body.displayName || '').trim().slice(0, 80) : row.display_name;
      if (!displayName) return fail('Enter a card display name.', 400, 'invalid_name');
      const network = body.network !== undefined ? String(body.network || '').trim().slice(0, 40) : row.network;
      const cardholderName = body.cardholderName !== undefined ? String(body.cardholderName || '').trim().slice(0, 80) : row.cardholder_name;
      const maskedNumber = body.maskedNumber !== undefined ? sanitizeMaskedCardNumber(body.maskedNumber) : row.masked_number;
      if (maskedNumber === null) return fail('Enter only the last 4 digits of the card. Never enter a full card number.', 400, 'invalid_card_number');
      const expiryMonth = body.expiryMonth !== undefined ? (Number.isInteger(body.expiryMonth) ? body.expiryMonth : null) : row.expiry_month;
      const expiryYear = body.expiryYear !== undefined ? (Number.isInteger(body.expiryYear) ? body.expiryYear : null) : row.expiry_year;
      if (expiryMonth !== null && (expiryMonth < 1 || expiryMonth > 12)) return fail('Expiry month must be between 1 and 12.', 400, 'invalid_expiry');
      if (expiryYear !== null && (expiryYear < 2000 || expiryYear > 2100)) return fail('Expiry year must be between 2000 and 2100.', 400, 'invalid_expiry');
      const appearance = body.appearance !== undefined ? String(body.appearance || '').trim().slice(0, 40) : row.appearance;
      const isDefault = body.isDefault !== undefined ? Boolean(body.isDefault) : Boolean(row.is_default);
      const now = nowIso();
      if (isDefault) await db.prepare('UPDATE card_profiles SET is_default = 0, updated_at = ? WHERE user_id = ?').bind(now, user.id).run();
      await db
        .prepare(
          `UPDATE card_profiles SET display_name = ?, network = ?, cardholder_name = ?, masked_number = ?, expiry_month = ?, expiry_year = ?, appearance = ?, is_default = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
        )
        .bind(displayName, network, cardholderName, maskedNumber, expiryMonth, expiryYear, appearance, isDefault ? 1 : 0, now, id, user.id)
        .run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM card_profiles WHERE id = ? AND user_id = ?').bind(id, user.id).run();
      await addSecurityEvent(db, request, user.id, 'card_profile_removed', row.display_name);
      return json({ ok: true });
    }
  }

  if (path === '/api/portal/simulated-transactions' && method === 'GET') {
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    const type = (url.searchParams.get('type') || '').trim().slice(0, 40);
    const rows = await db
      .prepare(
        `SELECT * FROM simulated_transactions WHERE user_id = ?
         AND (? = '' OR status = ?)
         AND (? = '' OR type = ?)
         ORDER BY created_at DESC LIMIT 200`,
      )
      .bind(user.id, status, status, type, type)
      .all();
    return json({ simulatedTransactions: rows.results || [] });
  }
  if (path === '/api/portal/simulated-transactions' && method === 'POST') {
    const body = await readBody(request);
    const title = String(body.title || '').trim().slice(0, 120);
    if (!title) return fail('Enter a transaction title.', 400, 'invalid_title');
    const type = String(body.type || 'test_payment').trim().slice(0, 40);
    const amountCents = intCents(body.amountCents);
    if (!Number.isInteger(amountCents) || amountCents === 0) return fail('Enter a non-zero amount.', 400, 'invalid_amount');
    const status = ['completed', 'failed', 'pending', 'cancelled'].includes(body.status) ? body.status : 'pending';
    const declineReason = body.declineReason ? String(body.declineReason).trim().slice(0, 200) : null;
    const id = randomId('simtx');
    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO simulated_transactions (id, user_id, title, type, amount_cents, status, decline_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, user.id, title, type, amountCents, status, declineReason, now, now)
      .run();
    await addSecurityEvent(db, request, user.id, 'simulated_transaction_added', title);
    return json({ ok: true, id }, 201);
  }
  if (path === '/api/portal/simulated-transactions/generate' && method === 'POST') {
    const body = await readBody(request);
    const startDate = String(body.startDate || '').trim();
    const endDate = String(body.endDate || '').trim();
    const countRaw = Number(body.count);
    const count = Number.isFinite(countRaw) ? Math.min(Math.max(Math.round(countRaw), 1), 500) : 20;
    const types = Array.isArray(body.types) && body.types.length ? body.types.map((t) => String(t).trim().slice(0, 40)) : ['test_payment'];
    const statuses = Array.isArray(body.statuses) && body.statuses.length ? body.statuses.map((s) => String(s).trim().slice(0, 20)) : ['completed'];
    const titles = Array.isArray(body.titles) && body.titles.length ? body.titles.map((t) => String(t).trim().slice(0, 120)) : ['Generated test transaction'];
    const minAmount = Number.isFinite(Number(body.minAmountCents)) ? Math.max(1, Math.round(Number(body.minAmountCents))) : 100;
    const maxAmount = Number.isFinite(Number(body.maxAmountCents)) ? Math.max(minAmount, Math.round(Number(body.maxAmountCents))) : 50000;
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) {
      return fail('Enter a valid start and end date.', 400, 'invalid_dates');
    }
    const allowedStatuses = ['completed', 'failed', 'pending', 'cancelled'];
    const safeStatuses = statuses.filter((s) => allowedStatuses.includes(s));
    const finalStatuses = safeStatuses.length ? safeStatuses : ['completed'];
    const now = nowIso();
    const rangeMs = end.getTime() - start.getTime();
    const stmts = [];
    for (let i = 0; i < count; i += 1) {
      const randomDate = new Date(start.getTime() + Math.random() * (rangeMs + 1));
      const iso = randomDate.toISOString();
      const title = titles[Math.floor(Math.random() * titles.length)] || 'Generated test transaction';
      const type = types[Math.floor(Math.random() * types.length)] || 'test_payment';
      const status = finalStatuses[Math.floor(Math.random() * finalStatuses.length)] || 'completed';
      const amount = minAmount + Math.floor(Math.random() * (maxAmount - minAmount + 1));
      const id = randomId('simtx');
      stmts.push(
        db
          .prepare(
            `INSERT INTO simulated_transactions (id, user_id, title, type, amount_cents, status, decline_reason, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          )
          .bind(id, user.id, title, type, amount, status, iso, iso),
      );
    }
    // Batch in chunks to avoid D1 limits.
    for (let i = 0; i < stmts.length; i += 50) {
      await db.batch(stmts.slice(i, i + 50));
    }
    await addSecurityEvent(db, request, user.id, 'test_data_generated', `${count} records`);
    return json({ ok: true, generated: count });
  }

  const simulatedTxMatch = path.match(/^\/api\/portal\/simulated-transactions\/([^/]+)$/);
  if (simulatedTxMatch) {
    const id = simulatedTxMatch[1];
    const row = await db.prepare('SELECT * FROM simulated_transactions WHERE id = ? AND user_id = ?').bind(id, user.id).first();
    if (!row) return fail('Simulated transaction not found.', 404, 'not_found');
    if (method === 'PATCH') {
      const body = await readBody(request);
      const title = body.title !== undefined ? String(body.title || '').trim().slice(0, 120) : row.title;
      if (!title) return fail('Enter a transaction title.', 400, 'invalid_title');
      const type = body.type !== undefined ? String(body.type || '').trim().slice(0, 40) : row.type;
      const amountCents = body.amountCents !== undefined ? intCents(body.amountCents) : row.amount_cents;
      if (!Number.isInteger(amountCents) || amountCents === 0) return fail('Enter a non-zero amount.', 400, 'invalid_amount');
      const status = body.status !== undefined && ['completed', 'failed', 'pending', 'cancelled'].includes(body.status) ? body.status : row.status;
      const declineReason = body.declineReason !== undefined ? (body.declineReason ? String(body.declineReason).trim().slice(0, 200) : null) : row.decline_reason;
      await db
        .prepare(
          `UPDATE simulated_transactions SET title = ?, type = ?, amount_cents = ?, status = ?, decline_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
        )
        .bind(title, type, amountCents, status, declineReason, nowIso(), id, user.id)
        .run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM simulated_transactions WHERE id = ? AND user_id = ?').bind(id, user.id).run();
      return json({ ok: true });
    }
  }

  if (path === '/api/portal/test-settings' && method === 'GET') {
    let row = await db.prepare('SELECT * FROM transaction_test_settings WHERE user_id = ?').bind(user.id).first();
    if (!row) {
      const now = nowIso();
      await db.prepare('INSERT OR IGNORE INTO transaction_test_settings (user_id, default_outcome, decline_reason, updated_at) VALUES (?, ?, ?, ?)').bind(user.id, 'accepted', '', now).run();
      row = await db.prepare('SELECT * FROM transaction_test_settings WHERE user_id = ?').bind(user.id).first();
    }
    return json({ settings: { defaultOutcome: row.default_outcome, declineReason: row.decline_reason || '' } });
  }
  if (path === '/api/portal/test-settings' && method === 'PATCH') {
    const body = await readBody(request);
    const defaultOutcome = ['accepted', 'declined', 'pending', 'cancelled'].includes(body.defaultOutcome) ? body.defaultOutcome : 'accepted';
    const declineReason = body.declineReason !== undefined ? String(body.declineReason || '').trim().slice(0, 200) : '';
    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO transaction_test_settings (user_id, default_outcome, decline_reason, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET default_outcome = excluded.default_outcome, decline_reason = excluded.decline_reason, updated_at = excluded.updated_at`,
      )
      .bind(user.id, defaultOutcome, declineReason, now)
      .run();
    await addSecurityEvent(db, request, user.id, 'test_settings_updated', defaultOutcome);
    return json({ ok: true });
  }

  return fail('Not found.', 404, 'not_found');
}

async function handleAdmin(request, env, url, path, method) {
  const db = env.DB;
  const admin = await sessionUser(db, request, ADMIN_COOKIE, 'admin');
  if (!admin || admin.role !== 'admin') return fail('Administrator sign-in required.', 401, 'admin_unauthorized');
  if (admin.status !== 'active') return fail('Administrator access is disabled.', 403, 'admin_disabled');

  if (path === '/api/admin/me' && method === 'GET') {
    return json({ admin: { id: admin.id, email: admin.email } });
  }

  if (path === '/api/admin/overview' && method === 'GET') {
    const [users, active, suspended, pendingDeps, activeWds, supportUnread, ledger] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS n FROM users').first(),
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active' AND role = 'user'").first(),
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'").first(),
      db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM deposits WHERE status = 'pending'").first(),
      db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM withdrawals WHERE status IN ('pending','processing')").first(),
      db.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE sender_type = 'user' AND read_by_admin = 0").first(),
      db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM ledger_transactions WHERE status = 'posted'").first(),
    ]);
    return json({
      users: users?.n || 0,
      activeUsers: active?.n || 0,
      suspendedUsers: suspended?.n || 0,
      pendingDeposits: { count: pendingDeps?.n || 0, amountCents: pendingDeps?.cents || 0 },
      activeWithdrawals: { count: activeWds?.n || 0, amountCents: activeWds?.cents || 0 },
      supportUnread: supportUnread?.n || 0,
      ledgerTransactions: ledger?.n || 0,
      provider: { stripe: paymentProviderConfigured() },
    });
  }

  if (path === '/api/admin/users' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 80);
    const like = `%${q}%`;
    const rows = await db
      .prepare(
        `SELECT u.id, u.email, u.role, u.status, u.created_at, u.last_login_at,
                p.full_name, p.cashtag, c.locked, c.outgoing_enabled, c.incoming_enabled, c.card_frozen,
                (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                   JOIN accounts a ON a.id = e.account_id
                   JOIN ledger_transactions t ON t.id = e.transaction_id
                  WHERE a.user_id = u.id AND a.type = 'user_cash' AND t.status = 'posted') AS available_cents
         FROM users u
         LEFT JOIN profiles p ON p.user_id = u.id
         LEFT JOIN account_controls c ON c.user_id = u.id
         WHERE (? = '' OR lower(u.email) LIKE ? OR lower(p.full_name) LIKE ? OR lower(p.cashtag) LIKE ? OR u.id LIKE ?)
         ORDER BY u.created_at DESC LIMIT 200`,
      )
      .bind(q, like, like, like, like)
      .all();
    return json({
      users: (rows.results || []).map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
        status: u.status,
        fullName: u.full_name || '',
        cashtag: u.cashtag || '',
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
        availableCents: u.available_cents || 0,
        locked: Boolean(u.locked),
        outgoingEnabled: Boolean(u.outgoing_enabled ?? 1),
        incomingEnabled: Boolean(u.incoming_enabled ?? 1),
        cardFrozen: Boolean(u.card_frozen),
      })),
    });
  }

  const adminUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (adminUserMatch && method === 'GET') {
    const uid = adminUserMatch[1];
    const u = await db
      .prepare(
        `SELECT u.id, u.email, u.role, u.status, u.created_at, u.last_login_at,
                p.full_name, p.cashtag, p.phone
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?`,
      )
      .bind(uid)
      .first();
    if (!u) return fail('User not found.', 404, 'not_found');
    const [summary, tx, methods, events] = await Promise.all([
      buildSummary(env, uid),
      db
        .prepare(
          `SELECT t.id, t.kind, t.status, t.reference, t.description, t.created_at,
                  (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                     JOIN accounts a ON a.id = e.account_id
                    WHERE e.transaction_id = t.id AND a.user_id = ?) AS user_cents
           FROM ledger_transactions t
           WHERE t.user_id = ? OR EXISTS (SELECT 1 FROM ledger_entries e JOIN accounts a ON a.id = e.account_id WHERE e.transaction_id = t.id AND a.user_id = ?)
           ORDER BY t.created_at DESC LIMIT 100`,
        )
        .bind(uid, uid, uid)
        .all(),
      db.prepare('SELECT * FROM payment_methods WHERE user_id = ? ORDER BY created_at ASC').bind(uid).all(),
      db.prepare('SELECT * FROM security_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').bind(uid).all(),
    ]);
    return json({
      user: {
        id: u.id,
        email: u.email,
        role: u.role,
        status: u.status,
        fullName: u.full_name || '',
        cashtag: u.cashtag || '',
        phone: u.phone || '',
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
      },
      summary,
      ledger: (tx.results || []).map((t) => ({
        id: t.id,
        kind: t.kind,
        status: t.status,
        reference: t.reference,
        description: t.description,
        createdAt: t.created_at,
        userCents: t.user_cents || 0,
      })),
      deposits: summary?.deposits || [],
      withdrawals: summary?.withdrawals || [],
      paymentMethods: (methods.results || []).map((m) => ({
        id: m.id,
        kind: m.kind,
        label: m.label,
        last4: m.last4,
        provider: m.provider,
        providerRef: m.provider_ref,
        frozen: Boolean(m.frozen),
        createdAt: m.created_at,
      })),
      securityEvents: events.results || [],
    });
  }

  const restrictMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/restrictions$/);
  if (restrictMatch && method === 'POST') {
    const uid = restrictMatch[1];
    const body = await readBody(request);
    const target = await db.prepare('SELECT id, email, status, role FROM users WHERE id = ?').bind(uid).first();
    if (!target) return fail('User not found.', 404, 'not_found');
    if (target.role === 'admin' && target.id !== admin.id) return fail('Administrator accounts cannot be restricted here.', 403, 'forbidden');
    const before = {
      status: target.status,
      controls: mapControls(await getControlsRow(db, uid)),
    };
    const sets = [];
    const params = [];
    const reason = String(body.reason || '').trim().slice(0, 200);
    const stmts = [];
    const now = nowIso();
    if (body.status === 'active' || body.status === 'suspended') {
      sets.push('status = ?');
      params.push(body.status);
    }
    if (sets.length) stmts.push(db.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...params, now, uid));
    const cSets = [];
    const cParams = [];
    const map = { locked: 'locked', outgoingEnabled: 'outgoing_enabled', incomingEnabled: 'incoming_enabled', cardFrozen: 'card_frozen' };
    for (const [key, column] of Object.entries(map)) {
      if (typeof body[key] === 'boolean') {
        cSets.push(`${column} = ?`);
        cParams.push(body[key] ? 1 : 0);
      }
    }
    if (cSets.length) {
      cSets.push('lock_reason = ?', 'updated_at = ?');
      cParams.push(reason || null, now, uid);
      stmts.push(db.prepare(`UPDATE account_controls SET ${cSets.join(', ')} WHERE user_id = ?`).bind(...cParams));
    }
    if (stmts.length === 0) return fail('No change was requested.', 400, 'invalid_controls');
    stmts.push(...notificationStatements(db, [{
      userId: uid,
      kind: 'security',
      title: 'Account status updated',
      body: reason ? `Support updated your account: ${reason}` : 'Support updated your account restrictions.',
    }]));
    stmts.push(...appEventStatements(db, [{ userId: uid, kind: 'controls' }]));
    await db.batch(stmts);
    const after = { status: (await db.prepare('SELECT status FROM users WHERE id = ?').bind(uid).first())?.status, controls: mapControls(await getControlsRow(db, uid)) };
    await addSecurityEvent(db, request, uid, 'admin_restriction_change', reason || 'Account restrictions updated by support');
    await addAuditLog(db, admin.id, 'restrictions.update', 'user', uid, { before, after, reason, request: body });
    return json({ ok: true, before, after });
  }

  const adjustMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/adjustments$/);
  if (adjustMatch && method === 'POST') {
    const uid = adjustMatch[1];
    const body = await readBody(request);
    const target = await db.prepare('SELECT id, email FROM users WHERE id = ?').bind(uid).first();
    if (!target) return fail('User not found.', 404, 'not_found');
    const amountCents = intCents(body.amountCents);
    const reason = String(body.reason || '').trim().slice(0, 300);
    const reference = String(body.reference || '').trim().slice(0, 60);
    if (!Number.isInteger(amountCents) || amountCents === 0) return fail('Enter a non-zero adjustment amount.', 400, 'invalid_amount');
    if (reason.length < 3) return fail('Enter a reason for this adjustment.', 400, 'reason_required');
    if (!/^[A-Za-z0-9:_-]{4,60}$/.test(reference)) return fail('Enter a unique reference (4-60 letters, numbers, : _ -).', 400, 'invalid_reference');
    const exists = await db.prepare('SELECT 1 AS x FROM ledger_transactions WHERE reference = ?').bind(reference).first();
    if (exists) return fail('That reference was already used.', 409, 'reference_exists');
    const now = nowIso();
    const txId = randomId('ltx');
    const cash = cashAccountId(uid);
    const amountAbs = Math.abs(amountCents);
    const guarded = amountCents < 0;
    const stmts = [
      db
        .prepare(
          `INSERT INTO ledger_transactions (id, user_id, kind, status, reference, description, metadata, created_by, created_at)
           VALUES (?, ?, 'adjustment', 'posted', ?, ?, ?, ?, ?)`,
        )
        .bind(txId, uid, reference, reason, JSON.stringify({ reason, reference, admin_id: admin.id, admin_email: admin.email }), admin.id, now),
    ];
    if (guarded) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
             SELECT ?, ?, ?, ?
             WHERE (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                    JOIN accounts a ON a.id = e.account_id
                    JOIN ledger_transactions t ON t.id = e.transaction_id
                    WHERE a.user_id = ? AND a.type = 'user_cash' AND t.status = 'posted') >= ?`,
          )
          .bind(txId, cash, amountCents, now, uid, amountAbs),
      );
      stmts.push(
        db
          .prepare(
            `INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at)
             SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = ? AND account_id = ?)`,
          )
          .bind(txId, PLATFORM_ADJUSTMENTS, amountAbs, now, txId, cash),
      );
    } else {
      stmts.push(
        db.prepare('INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at) VALUES (?, ?, ?, ?)').bind(txId, cash, amountCents, now),
        db.prepare('INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at) VALUES (?, ?, ?, ?)').bind(txId, PLATFORM_ADJUSTMENTS, -amountCents, now),
      );
    }
    const res = await db.batch(stmts);
    if (res[0]?.meta?.changes !== 1) return fail('The adjustment could not be posted.', 400, 'adjustment_failed');
    if (guarded && res[2]?.meta?.changes !== 1) {
      await db.prepare('DELETE FROM ledger_entries WHERE transaction_id = ?').bind(txId).run();
      await db.prepare('DELETE FROM ledger_transactions WHERE id = ?').bind(txId).run();
      return fail('The user does not have enough available cash for this debit.', 400, 'insufficient_funds');
    }
    await db.batch([
      ...notificationStatements(db, [
        {
          userId: uid,
          kind: 'deposit',
          title: amountCents > 0 ? 'Account credit applied' : 'Account debit applied',
          body: `A ${amountCents > 0 ? 'credit' : 'debit'} of $${(amountAbs / 100).toFixed(2)} was applied to your account. Reference ${reference}. ${reason}`,
        },
      ]),
      ...appEventStatements(db, [{ userId: uid, kind: 'adjustment' }]),
    ]);
    await addAuditLog(db, admin.id, 'ledger.adjustment', 'user', uid, { amountCents, reason, reference, transactionId: txId });
    await addSecurityEvent(db, request, uid, 'ledger_adjustment', `${reference} ${amountCents > 0 ? '+' : '-'}$${(amountAbs / 100).toFixed(2)} ${reason}`.slice(0, 250));
    return json({ ok: true, transactionId: txId, reference, amountCents });
  }

  const freezeMethodMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/methods\/([^/]+)\/freeze$/);
  if (freezeMethodMatch && method === 'POST') {
    const [, uid, methodId] = freezeMethodMatch;
    const body = await readBody(request);
    const row = await db.prepare('SELECT * FROM payment_methods WHERE id = ? AND user_id = ?').bind(methodId, uid).first();
    if (!row) return fail('Payment method not found.', 404, 'not_found');
    const frozen = typeof body.frozen === 'boolean' ? body.frozen : !row.frozen;
    await db.prepare('UPDATE payment_methods SET frozen = ?, updated_at = ? WHERE id = ?').bind(frozen ? 1 : 0, nowIso(), row.id).run();
    await addAuditLog(db, admin.id, 'payment_method.freeze', 'payment_method', row.id, { userId: uid, frozen });
    await addSecurityEvent(db, request, uid, frozen ? 'payment_method_frozen_admin' : 'payment_method_unfrozen_admin', `${row.label} ••${row.last4}`);
    await emitEvents(db, [{ userId: uid, kind: 'methods' }]);
    return json({ ok: true, frozen });
  }

  if (path === '/api/admin/transactions' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
    const kind = (url.searchParams.get('kind') || '').trim().slice(0, 40);
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    const like = `%${q}%`;
    const rows = await db
      .prepare(
        `SELECT t.id, t.user_id, t.kind, t.status, t.reference, t.description, t.metadata, t.created_at,
                u.email, p.full_name, p.cashtag,
                (SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger_entries e
                   JOIN accounts a ON a.id = e.account_id
                  WHERE e.transaction_id = t.id AND a.user_id = t.user_id) AS user_cents
         FROM ledger_transactions t
         LEFT JOIN users u ON u.id = t.user_id
         LEFT JOIN profiles p ON p.user_id = t.user_id
         WHERE (? = '' OR t.reference LIKE ? OR lower(p.full_name) LIKE ? OR lower(p.cashtag) LIKE ? OR lower(u.email) LIKE ? OR t.id LIKE ?)
           AND (? = '' OR t.kind = ?)
           AND (? = '' OR t.status = ?)
         ORDER BY t.created_at DESC LIMIT 200`,
      )
      .bind(q, like, like, like, like, like, kind, kind, status, status)
      .all();
    return json({
      transactions: (rows.results || []).map((t) => ({
        id: t.id,
        userId: t.user_id,
        email: t.email || '',
        fullName: t.full_name || '',
        cashtag: t.cashtag || '',
        kind: t.kind,
        status: t.status,
        reference: t.reference,
        description: t.description || '',
        metadata: parseJson(t.metadata, {}),
        amountCents: t.user_cents || 0,
        createdAt: t.created_at,
      })),
    });
  }

  if (path === '/api/admin/deposits' && method === 'GET') {
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    const rows = await db
      .prepare(
        `SELECT d.*, u.email, p.full_name, p.cashtag FROM deposits d
         LEFT JOIN users u ON u.id = d.user_id LEFT JOIN profiles p ON p.user_id = d.user_id
         WHERE (? = '' OR d.status = ?) ORDER BY d.created_at DESC LIMIT 200`,
      )
      .bind(status, status)
      .all();
    return json({
      deposits: (rows.results || []).map((d) => ({
        id: d.id,
        userId: d.user_id,
        email: d.email,
        fullName: d.full_name,
        cashtag: d.cashtag,
        amountCents: d.amount_cents,
        reference: d.reference,
        status: d.status,
        provider: d.provider,
        providerRef: d.provider_ref,
        failureReason: d.failure_reason,
        createdAt: d.created_at,
        updatedAt: d.updated_at,
        creditedAt: d.credited_at,
      })),
    });
  }

  if (path === '/api/admin/withdrawals' && method === 'GET') {
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    const rows = await db
      .prepare(
        `SELECT w.*, u.email, p.full_name, p.cashtag FROM withdrawals w
         LEFT JOIN users u ON u.id = w.user_id LEFT JOIN profiles p ON p.user_id = w.user_id
         WHERE (? = '' OR w.status = ?) ORDER BY w.created_at DESC LIMIT 200`,
      )
      .bind(status, status)
      .all();
    const mapped = await mapWithdrawalRows(db, rows.results || []);
    return json({
      withdrawals: mapped.map((w, i) => {
        const row = rows.results[i];
        return { ...w, userId: row.user_id, email: row.email || '', fullName: row.full_name || '', cashtag: row.cashtag || '' };
      }),
    });
  }

  if (path === '/api/admin/support' && method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT c.id, c.user_id, c.subject, c.status, c.updated_at, p.full_name, p.cashtag, u.email,
                (SELECT COUNT(*) FROM support_messages m WHERE m.conversation_id = c.id AND m.sender_type = 'user' AND m.read_by_admin = 0) AS unread,
                (SELECT m.body FROM support_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
         FROM support_conversations c
         JOIN users u ON u.id = c.user_id LEFT JOIN profiles p ON p.user_id = c.user_id
         ORDER BY c.updated_at DESC LIMIT 100`,
      )
      .bind()
      .all();
    return json({
      conversations: (rows.results || []).map((c) => ({
        id: c.id,
        userId: c.user_id,
        email: c.email,
        fullName: c.full_name || '',
        cashtag: c.cashtag || '',
        subject: c.subject,
        status: c.status,
        unread: c.unread || 0,
        lastMessage: c.last_message || '',
        updatedAt: c.updated_at,
      })),
    });
  }

  const adminSupportMatch = path.match(/^\/api\/admin\/support\/([^/]+)\/messages$/);
  if (adminSupportMatch) {
    const userId = adminSupportMatch[1];
    const convo = await ensureConversation(db, userId);
    if (method === 'GET') {
      const rows = await db.prepare('SELECT * FROM support_messages WHERE conversation_id = ? ORDER BY created_at ASC').bind(convo.id).all();
      await db.batch([
        db.prepare("UPDATE support_messages SET read_by_admin = 1 WHERE conversation_id = ? AND sender_type = 'user' AND read_by_admin = 0").bind(convo.id),
        db.prepare("INSERT INTO app_events (user_id, kind, created_at) VALUES (NULL, 'support', ?)").bind(nowIso()),
      ]);
      return json({
        conversationId: convo.id,
        messages: (rows.results || []).map((m) => ({
          id: m.id,
          sender: m.sender_type,
          body: m.body,
          deliveryStatus: m.delivery_status,
          readByUser: Boolean(m.read_by_user),
          readByAdmin: Boolean(m.read_by_admin),
          createdAt: m.created_at,
        })),
      });
    }
    if (method === 'POST') {
      const body = await readBody(request);
      const text = String(body.body || '').trim().slice(0, 2000);
      if (!text) return fail('Write a message first.', 400, 'empty_message');
      const now = nowIso();
      const id = randomId('msg');
      await db.batch([
        db
          .prepare("INSERT INTO support_messages (id, conversation_id, sender_type, sender_user_id, body, delivery_status, read_by_user, read_by_admin, created_at) VALUES (?, ?, 'support', ?, ?, 'delivered', 0, 1, ?)")
          .bind(id, convo.id, admin.id, text, now),
        db.prepare('UPDATE support_conversations SET updated_at = ?, status = ? WHERE id = ?').bind(now, 'open', convo.id),
        db.prepare("UPDATE support_messages SET read_by_admin = 1 WHERE conversation_id = ? AND sender_type = 'user'").bind(convo.id),
        ...notificationStatements(db, [
          { userId, kind: 'support', title: 'Support replied', body: text.slice(0, 160) },
        ]),
        ...appEventStatements(db, [{ userId, kind: 'support' }, { userId: null, kind: 'support' }]),
      ]);
      return json({ ok: true, message: { id, sender: 'support', body: text, deliveryStatus: 'delivered', readByUser: false, readByAdmin: true, createdAt: now } }, 201);
    }
  }

  if (path === '/api/admin/audit-logs' && method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT a.*, u.email AS admin_email, p.full_name AS admin_name FROM admin_audit_logs a
         LEFT JOIN users u ON u.id = a.admin_user_id LEFT JOIN profiles p ON p.user_id = a.admin_user_id
         ORDER BY a.created_at DESC LIMIT 200`,
      )
      .bind()
      .all();
    return json({
      logs: (rows.results || []).map((a) => ({
        id: a.id,
        adminUserId: a.admin_user_id,
        adminEmail: a.admin_email || '',
        adminName: a.admin_name || '',
        action: a.action,
        targetType: a.target_type,
        targetId: a.target_id,
        details: parseJson(a.details, {}),
        createdAt: a.created_at,
      })),
    });
  }

  if (path === '/api/admin/security-events' && method === 'GET') {
    const userId = (url.searchParams.get('userId') || '').trim().slice(0, 80);
    const rows = await db
      .prepare(
        `SELECT s.*, u.email, p.full_name FROM security_events s
         LEFT JOIN users u ON u.id = s.user_id LEFT JOIN profiles p ON p.user_id = s.user_id
         WHERE (? = '' OR s.user_id = ?) ORDER BY s.created_at DESC LIMIT 200`,
      )
      .bind(userId, userId)
      .all();
    return json({
      events: (rows.results || []).map((e) => ({
        id: e.id,
        userId: e.user_id,
        email: e.email || '',
        fullName: e.full_name || '',
        kind: e.kind,
        detail: e.detail,
        ip: e.ip || '',
        createdAt: e.created_at,
      })),
    });
  }

  return fail('Not found.', 404, 'not_found');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      // Supabase is the primary backend. It becomes active when the Supabase
      // secrets are configured, or when BACKEND_MODE=supabase is set. Set
      // BACKEND_MODE=d1 to force the old Cloudflare D1 backend (rollback path).
      const mode = String(env.BACKEND_MODE || '').trim().toLowerCase();
      const useSupabase = mode === 'supabase' || (mode !== 'd1' && supabaseConfigured(env));
      if (useSupabase) {
        if (!supabaseConfigured(env)) {
          return fail(
            'Supabase is selected but SUPABASE_URL, SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY is missing.',
            503,
            'supabase_not_configured',
          );
        }
        return handleSupabaseApi(request, env, ctx);
      }
      try {
        await ensureBoot(env);
        if (!env.DB) return fail('Database is not configured.', 503, 'db_not_configured');
        return await handleApi(request, env, ctx);
      } catch (error) {
        const message = error?.message || 'Unexpected error';
        return fail(`Server error: ${message}`, 500, 'server_error');
      }
    }
    return env.ASSETS.fetch(request);
  },
};
