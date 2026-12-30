// Shared backend helpers: HTTP responses, auth, password hashing, sessions,
// ledger posting, notifications, audit and realtime events.

export const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export function nowIso() {
  return new Date().toISOString();
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}

export function fail(message, status = 400, code = undefined) {
  return json({ error: message, ...(code ? { code } : {}) }, status);
}

export async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) return {};
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

export function randomCode(length = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toHex(digest);
}

// ---------- passwords ----------

const PBKDF2_ITERATIONS = 100000;

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(bits)}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  const salt = fromHex(parts[2]);
  const expected = parts[3];
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return safeEqual(toHex(bits), expected);
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must have at least 8 characters.';
  }
  if (password.length > 200) return 'Password is too long.';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

export function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidCashtag(tag) {
  return typeof tag === 'string' && /^[a-z0-9_]{2,20}$/.test(tag);
}

// ---------- cookies & sessions ----------

export function parseCookies(request) {
  const header = request.headers.get('cookie') || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isHttps(request) {
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

export function sessionCookie(request, name, token, maxAge) {
  const parts = [
    `${name}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(request, name) {
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

export async function createSession(db, request, userId, scope) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const maxAgeSeconds = 60 * 60 * 24 * 30;
  const expires = new Date(now.getTime() + maxAgeSeconds * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, scope, created_at, expires_at, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(tokenHash, userId, scope, now.toISOString(), expires, (request.headers.get('user-agent') || '').slice(0, 200))
    .run();
  return { token, maxAgeSeconds };
}

export const USER_COOKIE = 'ca_session';
export const ADMIN_COOKIE = 'ca_admin_session';

export async function sessionUser(db, request, cookieName, scope) {
  const cookies = parseCookies(request);
  const token = cookies[cookieName];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.token_hash, s.scope, s.expires_at, u.id, u.email, u.role, u.status
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.scope = ?`,
    )
    .bind(tokenHash, scope)
    .first();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { id: row.id, email: row.email, role: row.role, status: row.status, tokenHash };
}

export async function destroySession(db, request, cookieName) {
  const cookies = parseCookies(request);
  const token = cookies[cookieName];
  if (!token) return;
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
}

export function checkOrigin(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const allowed = new Set();
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    /* ignore */
  }
  if (env.APP_ORIGIN) {
    for (const item of String(env.APP_ORIGIN).split(',')) {
      const trimmed = item.trim();
      if (trimmed) allowed.add(trimmed);
    }
  }
  return allowed.has(origin);
}

export function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '';
}

// ---------- ledger ----------

export const PLATFORM_CLEARING = 'platform:clearing';
export const PLATFORM_ADJUSTMENTS = 'platform:adjustments';
export const PLATFORM_REVENUE = 'platform:revenue';

export function userAccountId(userId, type) {
  return `acct:${userId}:${type}`;
}

export function cashAccountId(userId) {
  return userAccountId(userId, 'cash');
}

export function holdAccountId(userId) {
  return userAccountId(userId, 'hold');
}

export async function ensurePlatformAccounts(db) {
  const now = nowIso();
  const rows = [
    [PLATFORM_CLEARING, 'Clearing account for money moving in and out through the payment provider'],
    [PLATFORM_ADJUSTMENTS, 'Administrative adjustments'],
    [PLATFORM_REVENUE, 'Revenue and fees'],
  ];
  for (const [id, name] of rows) {
    await db
      .prepare('INSERT OR IGNORE INTO accounts (id, user_id, type, name, created_at) VALUES (?, NULL, ?, ?, ?)')
      .bind(id, id.split(':')[1], name, now)
      .run();
  }
}

export async function ensureUserAccounts(db, userId) {
  const now = nowIso();
  for (const type of ['cash', 'hold']) {
    await db
      .prepare('INSERT OR IGNORE INTO accounts (id, user_id, type, name, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(userAccountId(userId, type), userId, `user_${type}`, type === 'cash' ? 'Cash balance' : 'Reserved for withdrawals', now)
      .run();
  }
}

export function balanceQuery(db, userId) {
  return db
    .prepare(
      `SELECT COALESCE(SUM(e.amount_cents), 0) AS cents
       FROM ledger_entries e
       JOIN ledger_transactions t ON t.id = e.transaction_id
       JOIN accounts a ON a.id = e.account_id
       WHERE a.user_id = ? AND a.type = 'user_cash' AND t.status = 'posted'`,
    )
    .bind(userId)
    .first();
}

export async function getBalances(db, userId) {
  const [cash, hold, pendingDeposits, sandbox] = await Promise.all([
    balanceQuery(db, userId),
    db
      .prepare(
        `SELECT COALESCE(SUM(e.amount_cents), 0) AS cents
         FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
         WHERE a.user_id = ? AND a.type = 'user_hold'`,
      )
      .bind(userId)
      .first(),
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM deposits WHERE user_id = ? AND status = 'pending'`,
      )
      .bind(userId)
      .first(),
    db.prepare('SELECT cash_cents FROM sandbox_accounts WHERE user_id = ?').bind(userId).first(),
  ]);
  return {
    availableCents: cash?.cents || 0,
    holdCents: hold?.cents || 0,
    pendingCents: pendingDeposits?.cents || 0,
    sandboxCashCents: sandbox?.cash_cents || 0,
  };
}

/**
 * Build prepared statements that post a balanced ledger transaction.
 * Every entry must sum to zero. Throws when the entries do not balance.
 */
export function ledgerStatements(db, tx) {
  const total = tx.entries.reduce((sum, entry) => sum + entry.amountCents, 0);
  if (total !== 0) throw new Error(`Ledger transaction ${tx.kind} does not balance: ${total}`);
  const now = tx.createdAt || nowIso();
  const stmts = [
    db
      .prepare(
        `INSERT INTO ledger_transactions
          (id, user_id, kind, status, reference, description, metadata, idempotency_key, reverses_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        tx.id,
        tx.userId || null,
        tx.kind,
        tx.status || 'posted',
        tx.reference || null,
        tx.description || '',
        JSON.stringify(tx.metadata || {}),
        tx.idempotencyKey || null,
        tx.reversesId || null,
        tx.createdBy || null,
        now,
      ),
  ];
  for (const entry of tx.entries) {
    if (!Number.isInteger(entry.amountCents) || entry.amountCents === 0) continue;
    stmts.push(
      db
        .prepare('INSERT INTO ledger_entries (transaction_id, account_id, amount_cents, created_at) VALUES (?, ?, ?, ?)')
        .bind(tx.id, entry.accountId, entry.amountCents, now),
    );
  }
  return stmts;
}

// ---------- notifications, events, security, audit ----------

export function notificationStatements(db, rows) {
  const now = nowIso();
  return rows.map((n) =>
    db
      .prepare('INSERT INTO notifications (id, user_id, kind, title, body, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .bind(randomId('ntf'), n.userId, n.kind || 'system', n.title, n.body, now),
  );
}

export function appEventStatements(db, rows) {
  const now = nowIso();
  return rows.map((e) =>
    db.prepare('INSERT INTO app_events (user_id, kind, created_at) VALUES (?, ?, ?)').bind(e.userId || null, e.kind, now),
  );
}

export async function emitEvents(db, rows) {
  const stmts = appEventStatements(db, rows);
  if (stmts.length) await db.batch(stmts);
}

export async function addNotification(db, n) {
  await db
    .prepare('INSERT INTO notifications (id, user_id, kind, title, body, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
    .bind(randomId('ntf'), n.userId, n.kind || 'system', n.title, n.body, nowIso())
    .run();
}

export async function addSecurityEvent(db, request, userId, kind, detail = '') {
  await db
    .prepare('INSERT INTO security_events (id, user_id, kind, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(randomId('sec'), userId, kind, detail, clientIp(request), nowIso())
    .run();
}

export async function addAuditLog(db, adminId, action, targetType, targetId, details = {}) {
  await db
    .prepare(
      'INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(randomId('aud'), adminId, action, targetType, targetId || null, JSON.stringify(details), nowIso())
    .run();
}

export function parseJson(text, fallback = {}) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : fallback;
  } catch {
    return fallback;
  }
}

export function dollarsFromCents(cents) {
  return Math.round(cents) / 100;
}
