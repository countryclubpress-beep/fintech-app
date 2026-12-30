// Supabase backend for the Cash App clone Worker.
//
// Supabase Auth is the identity source. The browser keeps an HttpOnly cookie
// session (Supabase access + refresh token) and the Worker validates that token
// with Supabase Auth on every request. All database work uses the service role
// key on the server only; the browser never sees it. Money movements run through
// atomic PostgreSQL functions (supabase/migrations/20261229000200_wallet_rpc.sql).
//
// The public API paths and response shapes match the existing D1 backend so the
// frontend does not need a second implementation.

import {
  checkOrigin,
  clientIp,
  isValidCashtag,
  isValidEmail,
  nowIso,
  parseCookies,
  randomId,
  readBody,
  validatePassword,
} from './lib.js';

const MAX_AMOUNT_CENTS = 5_000_000;
const MIN_DEPOSIT_CENTS = 100;
const USER_COOKIE = 'ca_session';
const USER_REFRESH_COOKIE = 'ca_refresh';
const ADMIN_COOKIE = 'ca_admin_session';
const ADMIN_REFRESH_COOKIE = 'ca_admin_refresh';
const SANDBOX_STOCK_PRICES = {
  AAPL: 22842,
  TSLA: 35210,
  NVDA: 14175,
  AMZN: 21430,
  NFLX: 91245,
  SPOT: 48260,
};

export function supabaseConfigured(env) {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_ANON_KEY);
}

function baseUrl(env) {
  return String(env.SUPABASE_URL).replace(/\/+$/, '');
}

// ---------- Supabase REST / Auth HTTP helpers (server side) ----------

async function rest(env, path, { method = 'GET', body, prefer } = {}) {
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    accept: 'application/json',
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (prefer) headers.prefer = prefer;
  const res = await fetch(`${baseUrl(env)}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const error = new Error(data?.message || data?.error_description || data?.msg || `Supabase request failed (${res.status})`);
    error.status = res.status;
    error.code = data?.code;
    error.details = data;
    throw error;
  }
  return data;
}

function rpc(env, fn, args) {
  return rest(env, `rpc/${fn}`, { method: 'POST', body: args });
}

async function gotrue(env, path, { method = 'POST', body, token, apikey } = {}) {
  const key = apikey || env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const fetchUrl = `${baseUrl(env)}/auth/v1/${path}`;
  const res = await fetch(fetchUrl, {
    method,
    headers: {
      apikey: key,
      authorization: `Bearer ${token || key}`,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: res.ok, status: res.status, data };
}

// ---------- cookies ----------

function isHttps(request) {
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

function makeCookie(request, name, value, maxAge) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(request, name) {
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(request)) parts.push('Secure');
  return parts.join('; ');
}

function sessionCookies(request, scope, session) {
  const admin = scope === 'admin';
  const atName = admin ? ADMIN_COOKIE : USER_COOKIE;
  const rtName = admin ? ADMIN_REFRESH_COOKIE : USER_REFRESH_COOKIE;
  const cookies = [];
  if (session.access_token) {
    cookies.push(makeCookie(request, atName, session.access_token, Number(session.expires_in) > 0 ? Number(session.expires_in) : 3600));
  }
  if (session.refresh_token) {
    cookies.push(makeCookie(request, rtName, session.refresh_token, 60 * 60 * 24 * 30));
  }
  return cookies;
}

function clearSessionCookies(request, scope) {
  const admin = scope === 'admin';
  return [
    clearCookie(request, admin ? ADMIN_COOKIE : USER_COOKIE),
    clearCookie(request, admin ? ADMIN_REFRESH_COOKIE : USER_REFRESH_COOKIE),
  ];
}

function respond(data, status = 200, cookies = []) {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  for (const cookie of cookies || []) headers.append('Set-Cookie', cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

function failResp(message, status = 400, code, cookies = []) {
  return respond({ error: message, ...(code ? { code } : {}) }, status, cookies);
}

function rpcFail(result, cookies = []) {
  return failResp(result.error || 'The request could not be completed.', result.status || 400, result.code, cookies);
}

// ---------- session / identity ----------

async function resolveAuth(request, env, scope) {
  const admin = scope === 'admin';
  const cookies = parseCookies(request);
  const atName = admin ? ADMIN_COOKIE : USER_COOKIE;
  const rtName = admin ? ADMIN_REFRESH_COOKIE : USER_REFRESH_COOKIE;
  let access = cookies[atName] || null;
  const refresh = cookies[rtName] || null;
  const setCookies = [];
  let authUser = null;

  if (access) {
    const check = await gotrue(env, 'user', { method: 'GET', token: access });
    if (check.ok && check.data?.id) authUser = check.data;
  }

  if (!authUser && refresh) {
    const refreshed = await gotrue(env, 'token?grant_type=refresh_token', { body: { refresh_token: refresh } });
    if (refreshed.ok && refreshed.data?.access_token) {
      access = refreshed.data.access_token;
      authUser = refreshed.data.user || null;
      if (!authUser) {
        const check = await gotrue(env, 'user', { method: 'GET', token: access });
        if (check.ok && check.data?.id) authUser = check.data;
      }
      setCookies.push(...sessionCookies(request, scope, refreshed.data));
    } else {
      setCookies.push(...clearSessionCookies(request, scope));
      access = null;
    }
  }

  if (!authUser) return { authUser: null, profile: null, access: null, setCookies };

  const rows = await rest(env, `profiles?id=eq.${authUser.id}&select=*`);
  const profile = Array.isArray(rows) ? rows[0] : null;
  if (!profile) return { authUser: null, profile: null, access: null, setCookies };
  return { authUser, profile, access, setCookies };
}

async function verifyPassword(env, email, password) {
  if (!email || typeof password !== 'string' || password === '') return { ok: false };
  const result = await gotrue(env, 'token?grant_type=password', { body: { email, password } });
  if (!result.ok || !result.data?.access_token) return { ok: false, status: result.status, error: result.data };
  return { ok: true, session: result.data };
}

// ---------- small server helpers ----------

function intCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const cents = Math.round(value);
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

function sanitizeMaskedCardNumber(value) {
  const raw = String(value || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) return raw.slice(0, 32);
  if (digits.length > 4) return null;
  return `•••• ${digits}`;
}

function originOf(request, env) {
  if (env.APP_ORIGIN) {
    const first = String(env.APP_ORIGIN).split(',').map((item) => item.trim()).filter(Boolean)[0];
    if (first) return first.replace(/\/+$/, '');
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return '';
  }
}

function mapControls(row) {
  return {
    locked: Boolean(row?.locked),
    lockReason: row?.lock_reason || null,
    outgoingEnabled: row?.outgoing_enabled ?? true,
    incomingEnabled: row?.incoming_enabled ?? true,
    cardFrozen: Boolean(row?.card_frozen),
    updatedAt: row?.updated_at || null,
  };
}

function mapPreferences(row) {
  return {
    pushNotifications: row?.push_notifications ?? true,
    faceId: Boolean(row?.face_id),
    onlinePayments: row?.online_payments ?? true,
    contactless: row?.contactless ?? true,
    roundUps: Boolean(row?.round_ups),
    publicProfile: row?.privacy_public_profile ?? true,
  };
}

async function ensureRow(env, table, uid, extra = {}) {
  const select = () => rest(env, `${table}?user_id=eq.${uid}&select=*`);
  let rows = await select();
  if (!Array.isArray(rows) || rows.length === 0) {
    await rest(env, `${table}?on_conflict=user_id`, {
      method: 'POST',
      prefer: 'resolution=ignore-duplicates,return=minimal',
      body: { user_id: uid, ...extra },
    });
    rows = await select();
  }
  return rows && rows[0];
}

async function addSecurityEvent(env, request, userId, kind, detail = '') {
  try {
    await rest(env, 'security_events', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { id: randomId('sec'), user_id: userId, kind, detail, ip: clientIp(request) || null, created_at: nowIso() },
    });
  } catch {
    /* best effort */
  }
}

async function addNotification(env, { userId, kind = 'system', title, body }) {
  try {
    await rest(env, 'notifications', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { id: randomId('ntf'), user_id: userId, kind, title, body, read: false, created_at: nowIso() },
    });
  } catch {
    /* best effort */
  }
}

async function emitEvents(env, rows) {
  if (!rows.length) return;
  try {
    await rest(env, 'app_events', {
      method: 'POST',
      prefer: 'return=minimal',
      body: rows.map((row) => ({ user_id: row.userId || null, kind: row.kind, created_at: nowIso() })),
    });
  } catch {
    /* best effort */
  }
}

async function addAuditLog(env, adminId, action, targetType, targetId, details = {}) {
  await rest(env, 'admin_audit_logs', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      id: randomId('aud'),
      admin_user_id: adminId,
      action,
      target_type: targetType,
      target_id: targetId || null,
      details,
      created_at: nowIso(),
    },
  });
}

async function profilesByIds(env, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return {};
  const rows = await rest(env, `profiles?id=in.(${unique.join(',')})&select=*`);
  const map = {};
  for (const row of rows || []) map[row.id] = row;
  return map;
}

async function ensureConversation(env, userId) {
  const find = () => rest(env, `support_conversations?user_id=eq.${userId}&select=*`);
  let rows = await find();
  if (Array.isArray(rows) && rows[0]) return rows[0];
  const now = nowIso();
  await rest(env, 'support_conversations?on_conflict=user_id', {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=minimal',
    body: { id: randomId('sup'), user_id: userId, subject: 'Support', status: 'open', created_at: now, updated_at: now },
  });
  rows = await find();
  return rows[0];
}

// ---------- CoinGecko market data with Supabase cache ----------

async function readMarketCache(env, key) {
  try {
    const rows = await rest(env, `market_cache?key=eq.${encodeURIComponent(key)}&select=value,updated_at,expires_at`);
    if (!Array.isArray(rows) || !rows[0]) return null;
    const row = rows[0];
    return {
      value: row.value,
      updatedAt: Number(row.updated_at),
      expiresAt: Number(row.expires_at),
      stale: Date.now() > Number(row.expires_at),
    };
  } catch {
    return null;
  }
}

async function writeMarketCache(env, key, value, ttlMs) {
  const now = Date.now();
  try {
    await rest(env, 'market_cache?on_conflict=key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { key, value, updated_at: now, expires_at: now + ttlMs },
    });
  } catch {
    /* best effort */
  }
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getBtcPriceSupa(env) {
  const cached = await readMarketCache(env, 'btc:price');
  if (cached && !cached.stale) return { ...cached.value, updatedAt: cached.updatedAt, stale: false, source: 'coingecko' };
  const data = await fetchJson(`${COINGECKO_BASE}/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true`);
  if (data?.bitcoin?.usd) {
    const priceUsd = Number(data.bitcoin.usd);
    const change24hPct = Number(data.bitcoin.usd_24h_change || 0);
    const value = { priceUsd, priceCents: Math.round(priceUsd * 100), change24hPct };
    await writeMarketCache(env, 'btc:price', value, 60_000);
    return { ...value, updatedAt: Date.now(), stale: false, source: 'coingecko' };
  }
  if (cached) return { ...cached.value, updatedAt: cached.updatedAt, stale: true, source: 'coingecko' };
  return null;
}

async function getBtcMarketSupa(env, range) {
  const ranges = { '1D': 1, '1W': 7, '1M': 30, '1Y': 365, ALL: 'max' };
  const normalized = Object.prototype.hasOwnProperty.call(ranges, range) ? range : '1D';
  const days = ranges[normalized];
  const price = await getBtcPriceSupa(env);
  if (!price) return null;
  const cacheKey = `btc:series:${normalized}`;
  const cached = await readMarketCache(env, cacheKey);
  let series = cached?.value?.series || null;
  let rangeChangePct = cached?.value?.rangeChangePct ?? price.change24hPct;
  if (!series || cached?.stale) {
    const data = await fetchJson(`${COINGECKO_BASE}/coins/bitcoin/market_chart?vs_currency=usd&days=${days}`);
    if (data?.prices?.length) {
      series = data.prices.map(([ts, p]) => [Number(ts), Number(p)]);
      const first = series[0][1];
      const last = series[series.length - 1][1];
      rangeChangePct = first ? ((last - first) / first) * 100 : price.change24hPct;
      await writeMarketCache(env, cacheKey, { series, rangeChangePct }, 300_000);
    } else if (!series && cached) {
      series = cached.value.series;
      rangeChangePct = cached.value.rangeChangePct;
    }
  }
  if (!series || series.length < 2) {
    const now = Date.now();
    series = [
      [now - 3600_000, price.priceUsd],
      [now, price.priceUsd],
    ];
    rangeChangePct = price.change24hPct;
  }
  return {
    priceUsd: price.priceUsd,
    priceCents: price.priceCents,
    change24hPct: price.change24hPct,
    range: normalized,
    rangeChangePct,
    series,
    updatedAt: price.updatedAt || Date.now(),
    stale: Boolean(price.stale) || Boolean(cached?.stale),
    source: 'coingecko',
  };
}

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';

// ---------- summary ----------

async function buildSummary(env, uid) {
  const [profRows, controlsRow, prefsRow, balance, txRows, methods, deposits, withdrawals, requestRows, notificationRows, holdingRows, securityRows, convoRows] = await Promise.all([
    rest(env, `profiles?id=eq.${uid}&select=*`),
    ensureRow(env, 'account_controls', uid),
    ensureRow(env, 'preferences', uid),
    rpc(env, 'wallet_balance', { p_user: uid }),
    rpc(env, 'wallet_list_transactions', { p_user: uid }),
    rest(env, `payment_methods?user_id=eq.${uid}&order=created_at.asc&select=*`),
    rest(env, `deposits?user_id=eq.${uid}&order=created_at.desc&limit=100&select=*`),
    rpc(env, 'withdrawal_list', { p_user: uid }),
    rest(env, `transfer_requests?or=(requester_id.eq.${uid},payer_id.eq.${uid})&order=created_at.desc&limit=100&select=*`),
    rest(env, `notifications?user_id=eq.${uid}&order=created_at.desc&limit=100&select=*`),
    rest(env, `sandbox_holdings?user_id=eq.${uid}&select=symbol,units,cost_basis_cents`),
    rest(env, `security_events?user_id=eq.${uid}&order=created_at.desc&limit=25&select=id,kind,detail,created_at`),
    rest(env, `support_conversations?user_id=eq.${uid}&select=id`),
  ]);

  const profile = Array.isArray(profRows) ? profRows[0] : null;
  if (!profile) return null;

  let supportUnread = 0;
  if (Array.isArray(convoRows) && convoRows[0]) {
    const unreadRows = await rest(
      env,
      `support_messages?conversation_id=eq.${encodeURIComponent(convoRows[0].id)}&sender_type=eq.support&read_by_user=eq.false&select=id`,
    );
    supportUnread = Array.isArray(unreadRows) ? unreadRows.length : 0;
  }

  const requestProfiles = await profilesByIds(
    env,
    (requestRows || []).flatMap((row) => [row.requester_id, row.payer_id]),
  );

  const holdings = { btc: { units: 0, costBasisCents: 0 }, stocks: {} };
  for (const row of holdingRows || []) {
    const entry = { units: Number(row.units) || 0, costBasisCents: Number(row.cost_basis_cents) || 0 };
    if (row.symbol === 'BTC') holdings.btc = entry;
    else holdings.stocks[row.symbol] = entry;
  }

  const priceRows = await rest(env, 'market_cache?key=eq.btc:price&select=value,updated_at');
  let market = null;
  if (Array.isArray(priceRows) && priceRows[0]) {
    const value = priceRows[0].value || {};
    market = {
      priceCents: value.priceCents ?? null,
      priceUsd: value.priceUsd ?? null,
      change24hPct: value.change24hPct ?? 0,
      updatedAt: Number(priceRows[0].updated_at) || null,
      source: 'coingecko',
    };
  }

  return {
    user: {
      id: profile.id,
      email: profile.email,
      role: profile.role,
      status: profile.status,
      createdAt: profile.created_at,
      lastLoginAt: profile.last_login_at,
    },
    profile: {
      fullName: profile.full_name,
      cashtag: profile.cashtag,
      phone: profile.phone || '',
      avatarColor: profile.avatar_color || '#00A86B',
      avatarUrl: profile.avatar_url || null,
      joinedAt: profile.created_at,
    },
    controls: mapControls(controlsRow),
    preferences: mapPreferences(prefsRow),
    balances: balance,
    provider: { name: 'none', deposits: false, withdrawals: false },
    paymentMethods: (methods || []).map((m) => ({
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
    transactions: txRows || [],
    deposits: (deposits || []).map((d) => ({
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
    withdrawals: withdrawals || [],
    requests: (requestRows || []).map((r) => {
      const outgoing = r.requester_id === uid;
      const other = requestProfiles[outgoing ? r.payer_id : r.requester_id] || {};
      return {
        id: r.id,
        direction: outgoing ? 'outgoing' : 'incoming',
        amountCents: r.amount_cents,
        note: r.note || '',
        status: r.status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        name: other.full_name || '',
        cashtag: other.cashtag || '',
        color: other.avatar_color || '#00A86B',
      };
    }),
    notifications: (notificationRows || []).map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      read: Boolean(n.read),
      createdAt: n.created_at,
    })),
    holdings,
    securityEvents: securityRows || [],
    supportUnread,
    market,
  };
}

// ---------- auth endpoints ----------

async function handleRegister(request, env) {
  const body = await readBody(request);
  const fullName = String(body.fullName || '').trim().slice(0, 60);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  let cashtag = String(body.cashtag || '').trim().replace(/^[$]/, '').toLowerCase();
  if (!fullName) return failResp('Enter your full name.', 400, 'invalid_name');
  if (!isValidEmail(email)) return failResp('Enter a valid email address.', 400, 'invalid_email');
  const pwError = validatePassword(password);
  if (pwError) return failResp(pwError, 400, 'weak_password');
  if (cashtag) {
    if (!isValidCashtag(cashtag)) return failResp('Cashtags use 2-20 lowercase letters, numbers, or underscores.', 400, 'invalid_cashtag');
    const taken = await rest(env, `profiles?cashtag=eq.${encodeURIComponent(cashtag)}&select=id`);
    if (Array.isArray(taken) && taken.length > 0) return failResp('That cashtag is already in use.', 409, 'cashtag_taken');
  }
  const emailTaken = await rest(env, `profiles?email=eq.${encodeURIComponent(email)}&select=id`);
  if (Array.isArray(emailTaken) && emailTaken.length > 0) return failResp('An account with this email already exists.', 409, 'email_taken');

  const redirect = `${originOf(request, env)}/reset-password`;
  const signup = await gotrue(env, `signup?redirect_to=${encodeURIComponent(redirect)}`, {
    body: { email, password, data: { full_name: fullName, ...(cashtag ? { cashtag } : {}) } },
  });
  if (!signup.ok) {
    const message = String(signup.data?.msg || signup.data?.error_description || signup.data?.message || '');
    const code = String(signup.data?.error_code || signup.data?.code || '');
    if (/already|registered|exists/i.test(message)) return failResp('An account with this email already exists.', 409, 'email_taken');
    if (/password/i.test(message)) return failResp('The password does not meet the security rules.', 400, 'weak_password');
    if (signup.status === 429 || /^over_.*rate_limit$/.test(code) || /rate limit|too many/i.test(message)) {
      return failResp('Too many sign-up attempts. Try again later.', 429, 'rate_limited');
    }
    if (/confirmation email|sending.*email|smtp|email.*not.*configured/i.test(message) || code === 'email_send_failed') {
      return failResp('Email delivery is not available right now. Try again later.', 503, 'email_unavailable');
    }
    return failResp('The account could not be created.', signup.status >= 500 ? 502 : 400, 'register_failed');
  }
  const su = signup.data || {};
  if (Array.isArray(su.identities) && su.identities.length === 0 && !su.session) {
    return failResp('An account with this email already exists.', 409, 'email_taken');
  }
  const newUser = su.user || su;
  const newId = newUser?.id;
  if (!newId) return failResp('The account could not be created.', 500, 'register_failed');

  try {
    await rest(env, `profiles?id=eq.${newId}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: {
        full_name: fullName,
        ...(cashtag ? { cashtag } : {}),
        phone: String(body.phone || '').slice(0, 30),
        updated_at: nowIso(),
      },
    });
  } catch (error) {
    if (error?.code === '23505' || error?.status === 409) {
      return failResp('That cashtag is already in use.', 409, 'cashtag_taken');
    }
    throw error;
  }

  await addSecurityEvent(env, request, newId, 'account_created', 'Account registered');

  if (su.access_token) {
    const cookies = sessionCookies(request, 'user', su);
    const summary = await buildSummary(env, newId);
    return respond({ ok: true, ...summary }, 201, cookies);
  }
  return respond({ ok: true, needsEmailVerification: true, email }, 201);
}

async function handleLogin(request, env) {
  const body = await readBody(request);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const result = await gotrue(env, 'token?grant_type=password', { body: { email, password } });
  if (!result.ok || !result.data?.access_token) {
    const data = result.data || {};
    const code = String(data.error_code || data.code || '');
    const desc = String(data.error_description || data.msg || data.error || '');
    if (code === 'email_not_confirmed' || /not confirmed|verify your email/i.test(desc)) {
      return failResp('Verify your email address before you sign in.', 403, 'email_not_verified');
    }
    if (result.status === 429) return failResp('Too many attempts. Try again in a few minutes.', 429, 'login_throttled');
    if (result.status >= 500) return failResp('Sign in is not available right now. Try again shortly.', 503, 'auth_unavailable');
    return failResp('Email or password is incorrect.', 401, 'invalid_credentials');
  }
  const session = result.data;
  const authUser = session.user || {};
  const rows = await rest(env, `profiles?id=eq.${authUser.id}&select=*`);
  const profile = Array.isArray(rows) ? rows[0] : null;
  if (!profile) return failResp('Account not found.', 404, 'not_found');
  if (profile.status === 'suspended') {
    await gotrue(env, 'logout', { token: session.access_token });
    return failResp('This account is suspended. Contact support for help.', 403, 'account_suspended');
  }
  const now = nowIso();
  await rest(env, `profiles?id=eq.${authUser.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { last_login_at: now, updated_at: now } });
  await addSecurityEvent(env, request, authUser.id, 'login', 'Signed in with Supabase Auth');
  const cookies = sessionCookies(request, 'user', session);
  const summary = await buildSummary(env, authUser.id);
  return respond({ ok: true, ...summary }, 200, cookies);
}

async function handleLogout(request, env) {
  const cookies = parseCookies(request);
  const access = cookies[USER_COOKIE];
  if (access) {
    try {
      await gotrue(env, 'logout', { token: access });
    } catch {
      /* ignore */
    }
  }
  return respond({ ok: true }, 200, clearSessionCookies(request, 'user'));
}

async function handleForgotPassword(request, env) {
  const body = await readBody(request);
  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return failResp('Enter a valid email address.', 400, 'invalid_email');
  const redirect = `${originOf(request, env)}/reset-password`;
  const result = await gotrue(env, `recover?redirect_to=${encodeURIComponent(redirect)}`, { body: { email } });
  const code = String(result.data?.error_code || result.data?.code || '');
  if (result.status === 429 || /^over_.*rate_limit$/.test(code)) {
    return failResp('Too many attempts. Try again later.', 429, 'rate_limited');
  }
  // Always answer the same way so the response does not reveal whether an email exists.
  return respond({ ok: true, message: 'If an account exists for that email, a password reset link has been sent.' });
}

async function handleResendVerification(request, env) {
  const body = await readBody(request);
  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return failResp('Enter a valid email address.', 400, 'invalid_email');
  const result = await gotrue(env, 'resend', { body: { type: 'signup', email } });
  const code = String(result.data?.error_code || result.data?.code || '');
  if (result.status === 429 || /^over_.*rate_limit$/.test(code)) {
    return failResp('Too many attempts. Try again later.', 429, 'rate_limited');
  }
  return respond({ ok: true, message: 'If an account needs email verification, a new link has been sent.' });
}

// Exchange an email link (code, token_hash or token pair) for a cookie session.
async function handleSessionExchange(request, env) {
  const body = await readBody(request);
  let session = null;
  let recovery = false;
  const type = String(body.type || '');
  if (body.code) {
    const result = await gotrue(env, 'token?grant_type=pkce', { body: { auth_code: String(body.code) } });
    if (result.ok && result.data?.access_token) session = result.data;
    recovery = type === 'recovery';
  } else if (body.token_hash) {
    const verifyType = String(body.type || 'recovery');
    const result = await gotrue(env, 'verify', { body: { token_hash: String(body.token_hash), type: verifyType } });
    if (result.ok && result.data?.access_token) {
      session = result.data;
      recovery = verifyType === 'recovery';
    }
  } else if (typeof body.access_token === 'string' && typeof body.refresh_token === 'string' && body.access_token && body.refresh_token) {
    const check = await gotrue(env, 'user', { method: 'GET', token: body.access_token });
    if (check.ok && check.data?.id) {
      session = {
        access_token: body.access_token,
        refresh_token: body.refresh_token,
        expires_in: 3600,
        token_type: 'bearer',
        user: check.data,
      };
      recovery = type === 'recovery';
    }
  }
  if (!session) return failResp('This link is invalid or has expired. Request a new email.', 400, 'invalid_link');
  const uid = session.user?.id || null;
  if (uid) {
    const rows = await rest(env, `profiles?id=eq.${uid}&select=id`);
    if (!Array.isArray(rows) || rows.length === 0) {
      return failResp('No account profile was found for this sign-in.', 404, 'not_found', sessionCookies(request, 'user', session));
    }
  }
  const cookies = sessionCookies(request, 'user', session);
  if (uid && recovery) await addSecurityEvent(env, request, uid, 'password_recovery', 'Opened a password recovery link');
  if (uid && !recovery) await addSecurityEvent(env, request, uid, 'email_verified', 'Verified email with Supabase Auth');
  return respond({ ok: true, recovery, email: session.user?.email || null }, 200, cookies);
}

async function handleUpdatePassword(request, env, { verifyCurrent }) {
  const auth = await resolveAuth(request, env, 'user');
  const cookies = [...auth.setCookies];
  if (!auth.authUser) return failResp('Sign in to continue.', 401, 'unauthenticated', cookies);
  const uid = auth.authUser.id;
  const email = auth.profile.email;
  const body = await readBody(request);
  let updateToken = auth.access;

  if (verifyCurrent) {
    const current = await verifyPassword(env, email, String(body.currentPassword || ''));
    if (!current.ok) return failResp('Current password is incorrect.', 400, 'wrong_password', cookies);
    updateToken = current.session.access_token;
  }

  const newPassword = String(verifyCurrent ? body.newPassword || '' : body.password || '');
  const pwError = validatePassword(newPassword);
  if (pwError) return failResp(pwError, 400, 'weak_password', cookies);

  const update = await gotrue(env, 'user', { method: 'PUT', token: updateToken, body: { password: newPassword } });
  if (!update.ok) {
    const message = String(update.data?.msg || update.data?.error_description || update.data?.message || '');
    if (/password/i.test(message)) return failResp('The password does not meet the security rules.', 400, 'weak_password', cookies);
    return failResp('The password could not be changed. Try again.', 400, 'password_failed', cookies);
  }

  // End other sessions, then create a fresh session for this request.
  try {
    await gotrue(env, `admin/users/${uid}/logout`, { method: 'POST', apikey: env.SUPABASE_SERVICE_ROLE_KEY, token: env.SUPABASE_SERVICE_ROLE_KEY });
  } catch {
    /* GoTrue also invalidates other refresh tokens on password change */
  }
  let freshCookies = cookies;
  const relogin = await verifyPassword(env, email, newPassword);
  if (relogin.ok) freshCookies = sessionCookies(request, 'user', relogin.session);

  if (verifyCurrent) {
    await addSecurityEvent(env, request, uid, 'password_changed', 'Password changed');
    await addNotification(env, {
      userId: uid,
      kind: 'security',
      title: 'Password changed',
      body: 'Your password was changed. Other sessions were signed out.',
    });
  } else {
    await addSecurityEvent(env, request, uid, 'password_changed', 'Password reset with Supabase Auth');
    await addNotification(env, {
      userId: uid,
      kind: 'security',
      title: 'Password reset',
      body: 'Your password was reset. Other sessions were signed out.',
    });
  }
  try {
    await rest(env, `profiles?id=eq.${uid}`, { method: 'PATCH', prefer: 'return=minimal', body: { password_reset_required: false, updated_at: nowIso() } });
  } catch {
    /* optional column update */
  }
  await emitEvents(env, [{ userId: uid, kind: 'security' }]);
  return respond({ ok: true }, 200, freshCookies);
}

async function handleDeleteAccount(request, env) {
  const auth = await resolveAuth(request, env, 'user');
  if (!auth.authUser) return failResp('Sign in to continue.', 401, 'unauthenticated', auth.setCookies);
  const uid = auth.authUser.id;
  const body = await readBody(request);
  const check = await verifyPassword(env, auth.profile.email, String(body.password || ''));
  if (!check.ok) return failResp('Current password is incorrect.', 400, 'wrong_password', auth.setCookies);
  const del = await gotrue(env, `admin/users/${uid}`, {
    method: 'DELETE',
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    token: env.SUPABASE_SERVICE_ROLE_KEY,
  });
  if (!del.ok) return failResp('The account could not be deleted. Try again.', 500, 'delete_failed', auth.setCookies);
  return respond({ ok: true }, 200, clearSessionCookies(request, 'user'));
}

// ---------- admin auth ----------

async function handleAdminLogin(request, env) {
  const body = await readBody(request);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const result = await gotrue(env, 'token?grant_type=password', { body: { email, password } });
  if (!result.ok || !result.data?.access_token) return failResp('Email or password is incorrect.', 401, 'invalid_credentials');
  const session = result.data;
  const rows = await rest(env, `profiles?id=eq.${session.user?.id}&select=*`);
  const profile = Array.isArray(rows) ? rows[0] : null;
  if (!profile || profile.role !== 'admin') {
    await gotrue(env, 'logout', { token: session.access_token });
    return failResp('Email or password is incorrect.', 401, 'invalid_credentials');
  }
  if (profile.status !== 'active') return failResp('Administrator access is disabled.', 403, 'admin_disabled');
  await addSecurityEvent(env, request, profile.id, 'admin_login', 'Administrator signed in');
  return respond(
    { ok: true, admin: { id: profile.id, email: profile.email } },
    200,
    sessionCookies(request, 'admin', session),
  );
}

async function handleAdminLogout(request, env) {
  const cookies = parseCookies(request);
  if (cookies[ADMIN_COOKIE]) {
    try {
      await gotrue(env, 'logout', { token: cookies[ADMIN_COOKIE] });
    } catch {
      /* ignore */
    }
  }
  return respond({ ok: true }, 200, clearSessionCookies(request, 'admin'));
}

// ---------- main router ----------

export async function handleSupabaseApi(request, env, ctx) {
  try {
    return await route(request, env, ctx);
  } catch (error) {
    console.error('Supabase API error', error?.message || error);
    return failResp('The server could not complete this request. Try again.', 500, 'server_error');
  }
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/health') {
    return respond({
      ok: true,
      service: 'cash-app-clone',
      backend: 'supabase',
      time: nowIso(),
      provider: { name: 'none', deposits: false, withdrawals: false },
    });
  }

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !checkOrigin(request, env)) {
    return failResp('This request origin is not allowed.', 403, 'bad_origin');
  }

  // ---------- public auth ----------
  if (path === '/api/auth/register' && method === 'POST') return handleRegister(request, env);
  if (path === '/api/auth/login' && method === 'POST') return handleLogin(request, env);
  if (path === '/api/auth/logout' && method === 'POST') return handleLogout(request, env);
  if (path === '/api/auth/forgot-password' && method === 'POST') return handleForgotPassword(request, env);
  if (path === '/api/auth/resend-verification' && method === 'POST') return handleResendVerification(request, env);
  if (path === '/api/auth/session' && method === 'POST') return handleSessionExchange(request, env);
  if (path === '/api/auth/reset-password' && method === 'POST') return handleUpdatePassword(request, env, { verifyCurrent: false });
  if (path === '/api/auth/password' && method === 'POST') return handleUpdatePassword(request, env, { verifyCurrent: true });
  if (path === '/api/auth/delete-account' && method === 'POST') return handleDeleteAccount(request, env);

  if (path === '/api/admin/login' && method === 'POST') return handleAdminLogin(request, env);
  if (path === '/api/admin/logout' && method === 'POST') return handleAdminLogout(request, env);
  if (path.startsWith('/api/admin/')) return handleAdmin(request, env, url, path, method);

  // ---------- user session required ----------
  const auth = await resolveAuth(request, env, 'user');
  const cookies = auth.setCookies;
  if (!auth.authUser) return failResp('Sign in to continue.', 401, 'unauthenticated', cookies);
  const uid = auth.authUser.id;
  const profile = auth.profile;
  const reply = (data, status = 200) => respond(data, status, cookies);
  const replyFail = (message, status = 400, code) => failResp(message, status, code, cookies);
  const bodyOf = () => readBody(request);

  if (path === '/api/summary' && method === 'GET') {
    const summary = await buildSummary(env, uid);
    if (!summary) return replyFail('Account not found.', 404, 'not_found');
    return reply(summary);
  }
  if (path === '/api/auth/me' && method === 'GET') {
    const summary = await buildSummary(env, uid);
    if (!summary) return replyFail('Account not found.', 404, 'not_found');
    return reply(summary);
  }

  // ---------- profile & preferences ----------
  if (path === '/api/profile' && method === 'PATCH') {
    const body = await bodyOf();
    const fullName = String(body.fullName ?? '').trim().slice(0, 60);
    const cashtag = String(body.cashtag ?? '').trim().replace(/^[$]/, '').toLowerCase();
    const phone = String(body.phone ?? '').slice(0, 30);
    const avatarColor = String(body.avatarColor ?? '').trim();
    const avatarUrl = body.avatarUrl === null ? null : typeof body.avatarUrl === 'string' ? body.avatarUrl.trim().slice(0, 500) : undefined;
    if (!fullName) return replyFail('Enter your name.', 400, 'invalid_name');
    if (!isValidCashtag(cashtag)) return replyFail('Cashtags use 2-20 lowercase letters, numbers, or underscores.', 400, 'invalid_cashtag');
    const taken = await rest(env, `profiles?cashtag=eq.${encodeURIComponent(cashtag)}&id=neq.${uid}&select=id`);
    if (Array.isArray(taken) && taken.length > 0) return replyFail('That cashtag is already in use.', 409, 'cashtag_taken');
    if (avatarColor && !/^#[0-9a-fA-F]{6}$/.test(avatarColor)) return replyFail('Choose a valid avatar color.', 400, 'invalid_color');
    if (avatarUrl && !/^https?:\/\//.test(avatarUrl)) return replyFail('Avatar image must be an http(s) link.', 400, 'invalid_avatar');
    const patch = {
      full_name: fullName,
      cashtag,
      phone,
      avatar_color: avatarColor || profile.avatar_color || '#00A86B',
      avatar_url: avatarUrl === undefined ? profile.avatar_url ?? null : avatarUrl,
      updated_at: nowIso(),
    };
    try {
      await rest(env, `profiles?id=eq.${uid}`, { method: 'PATCH', prefer: 'return=minimal', body: patch });
    } catch (error) {
      if (error?.code === '23505' || error?.status === 409) return replyFail('That cashtag is already in use.', 409, 'cashtag_taken');
      throw error;
    }
    await emitEvents(env, [{ userId: uid, kind: 'profile' }]);
    const summary = await buildSummary(env, uid);
    return reply({ ok: true, ...summary });
  }

  if (path === '/api/preferences' && method === 'PATCH') {
    const body = await bodyOf();
    const current = await ensureRow(env, 'preferences', uid);
    const map = {
      pushNotifications: 'push_notifications',
      faceId: 'face_id',
      onlinePayments: 'online_payments',
      contactless: 'contactless',
      roundUps: 'round_ups',
      publicProfile: 'privacy_public_profile',
    };
    const patch = {};
    for (const [key, column] of Object.entries(map)) {
      if (typeof body[key] === 'boolean') patch[column] = body[key];
    }
    if (Object.keys(patch).length === 0) return replyFail('No preference was provided.', 400, 'invalid_preferences');
    patch.updated_at = nowIso();
    await rest(env, `preferences?user_id=eq.${uid}`, { method: 'PATCH', prefer: 'return=minimal', body: patch });
    await emitEvents(env, [{ userId: uid, kind: 'preferences' }]);
    const row = await ensureRow(env, 'preferences', uid);
    return reply({ ok: true, preferences: mapPreferences(row || current) });
  }

  // ---------- account controls ----------
  if (path === '/api/account/controls' && method === 'PATCH') {
    const body = await bodyOf();
    const controls = await ensureRow(env, 'account_controls', uid);
    if (body.locked === true || body.locked === false) {
      const check = await verifyPassword(env, profile.email, String(body.password || ''));
      if (!check.ok) return replyFail(`Enter your password to ${body.locked ? 'lock' : 'unlock'} your account.`, 400, 'wrong_password');
      if (body.locked === true) {
        if (controls.locked) return reply({ ok: true, controls: mapControls(controls) });
        await rest(env, `account_controls?user_id=eq.${uid}`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { locked: true, lock_reason: 'Locked by account owner', updated_at: nowIso() },
        });
        await addSecurityEvent(env, request, uid, 'account_locked', 'Account locked by owner');
        await addNotification(env, {
          userId: uid,
          kind: 'security',
          title: 'Account locked',
          body: 'Your account is locked. Money movement is blocked until you unlock it.',
        });
        await emitEvents(env, [{ userId: uid, kind: 'controls' }]);
        return reply({ ok: true, controls: mapControls(await ensureRow(env, 'account_controls', uid)) });
      }
      if (profile.status !== 'active') return replyFail('This account is suspended. Contact support to restore it.', 403, 'account_suspended');
      await rest(env, `account_controls?user_id=eq.${uid}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { locked: false, lock_reason: null, updated_at: nowIso() },
      });
      await addSecurityEvent(env, request, uid, 'account_unlocked', 'Account unlocked by owner');
      await addNotification(env, {
        userId: uid,
        kind: 'security',
        title: 'Account unlocked',
        body: 'Your account is unlocked. Money movement is available again.',
      });
      await emitEvents(env, [{ userId: uid, kind: 'controls' }]);
      return reply({ ok: true, controls: mapControls(await ensureRow(env, 'account_controls', uid)) });
    }
    const patch = {};
    if (typeof body.outgoingEnabled === 'boolean') patch.outgoing_enabled = body.outgoingEnabled;
    if (typeof body.incomingEnabled === 'boolean') patch.incoming_enabled = body.incomingEnabled;
    if (Object.keys(patch).length === 0) return replyFail('No control was provided.', 400, 'invalid_controls');
    patch.updated_at = nowIso();
    await rest(env, `account_controls?user_id=eq.${uid}`, { method: 'PATCH', prefer: 'return=minimal', body: patch });
    await addSecurityEvent(env, request, uid, 'controls_changed', JSON.stringify(patch));
    await emitEvents(env, [{ userId: uid, kind: 'controls' }]);
    return reply({ ok: true, controls: mapControls(await ensureRow(env, 'account_controls', uid)) });
  }

  if (path === '/api/card/freeze' && method === 'POST') {
    const body = await bodyOf();
    const controls = await ensureRow(env, 'account_controls', uid);
    const frozen = typeof body.frozen === 'boolean' ? body.frozen : !controls.card_frozen;
    await rest(env, `account_controls?user_id=eq.${uid}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { card_frozen: frozen, updated_at: nowIso() },
    });
    await addSecurityEvent(env, request, uid, frozen ? 'card_frozen' : 'card_unfrozen', 'Cash Card status changed');
    await emitEvents(env, [{ userId: uid, kind: 'controls' }]);
    return reply({ ok: true, controls: mapControls(await ensureRow(env, 'account_controls', uid)) });
  }

  // ---------- payment methods ----------
  if (path === '/api/payment-methods' && method === 'GET') {
    const rows = await rest(env, `payment_methods?user_id=eq.${uid}&order=created_at.asc&select=*`);
    return reply({ paymentMethods: rows || [] });
  }
  if (path === '/api/payment-methods' && method === 'POST') {
    return replyFail('Linking a bank account is not available yet. A payment provider has not been connected.', 503, 'provider_not_configured');
  }
  const methodMatch = path.match(/^\/api\/payment-methods\/([^/]+)\/freeze$/);
  if (methodMatch && method === 'POST') {
    const body = await bodyOf();
    const rows = await rest(env, `payment_methods?id=eq.${encodeURIComponent(methodMatch[1])}&user_id=eq.${uid}&select=*`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return replyFail('Payment method not found.', 404, 'not_found');
    const frozen = typeof body.frozen === 'boolean' ? body.frozen : !row.frozen;
    await rest(env, `payment_methods?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { frozen, updated_at: nowIso() },
    });
    await addSecurityEvent(env, request, uid, frozen ? 'payment_method_frozen' : 'payment_method_unfrozen', `${row.label} ••${row.last4}`);
    await emitEvents(env, [{ userId: uid, kind: 'methods' }]);
    return reply({ ok: true, frozen });
  }

  // ---------- contacts ----------
  if (path === '/api/contacts' && method === 'GET') {
    const rows = await rest(
      env,
      `profiles?status=eq.active&id=neq.${uid}&select=id,full_name,cashtag,avatar_color&order=full_name.asc&limit=200`,
    );
    return reply({
      contacts: (rows || []).map((c) => ({
        id: c.id,
        name: c.full_name || `$${c.cashtag}`,
        cashtag: c.cashtag,
        color: c.avatar_color || '#00A86B',
      })),
    });
  }

  // ---------- transfers & requests ----------
  if (path === '/api/transfers' && method === 'POST') {
    const body = await bodyOf();
    const result = await rpc(env, 'wallet_transfer', {
      p_sender: uid,
      p_to_cashtag: body.cashtag == null ? '' : String(body.cashtag),
      p_amount_cents: intCents(body.amountCents),
      p_note: typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '',
      p_idempotency_key: body.idempotencyKey ? String(body.idempotencyKey) : null,
      p_request_id: body.requestId ? String(body.requestId) : null,
    });
    if (!result || result.ok === false) return rpcFail(result || { error: 'This transfer could not be completed.' }, cookies);
    return reply(result, 200);
  }

  if (path === '/api/requests' && method === 'POST') {
    const body = await bodyOf();
    const tag = String(body.cashtag || '').trim().replace(/^[$]/, '').toLowerCase();
    const amountCents = intCents(body.amountCents);
    const controls = await ensureRow(env, 'account_controls', uid);
    if (profile.status !== 'active') return replyFail('This account is not active.', 403, 'account_inactive');
    if (controls.locked) return replyFail('Your account is locked.', 403, 'account_locked');
    if (!isValidCashtag(tag)) return replyFail('Enter a valid $Cashtag.', 400, 'invalid_cashtag');
    if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) {
      return replyFail('Enter an amount between $0.01 and $50,000.00.', 400, 'invalid_amount');
    }
    const payerRows = await rest(env, `profiles?cashtag=eq.${encodeURIComponent(tag)}&select=*`);
    const payer = Array.isArray(payerRows) ? payerRows[0] : null;
    if (!payer) return replyFail(`No account was found for $${tag}.`, 404, 'recipient_not_found');
    if (payer.id === uid) return replyFail('You cannot request money from yourself.', 400, 'self_request');
    const id = randomId('req');
    const now = nowIso();
    const note = String(body.note || '').slice(0, 200);
    await rest(env, 'transfer_requests', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { id, requester_id: uid, payer_id: payer.id, amount_cents: amountCents, note, status: 'pending', created_at: now, updated_at: now },
    });
    await addNotification(env, {
      userId: payer.id,
      kind: 'request',
      title: `${profile.full_name || 'Someone'} requested $${(amountCents / 100).toFixed(2)}`,
      body: `$${profile.cashtag || ''} requested money${body.note ? `: ${String(body.note).slice(0, 80)}` : '.'}`,
    });
    await emitEvents(env, [{ userId: payer.id, kind: 'request' }, { userId: uid, kind: 'request' }]);
    return reply({ ok: true, id }, 201);
  }

  const reqAction = path.match(/^\/api\/requests\/([^/]+)\/(pay|decline|cancel)$/);
  if (reqAction && method === 'POST') {
    const [, reqId, action] = reqAction;
    const rows = await rest(env, `transfer_requests?id=eq.${encodeURIComponent(reqId)}&select=*`);
    const requestRow = Array.isArray(rows) ? rows[0] : null;
    if (!requestRow || (requestRow.payer_id !== uid && requestRow.requester_id !== uid)) {
      return replyFail('Request not found.', 404, 'not_found');
    }
    const now = nowIso();
    if (action === 'pay') {
      if (requestRow.payer_id !== uid) return replyFail('Only the person who received the request can pay it.', 403, 'forbidden');
      if (requestRow.status !== 'pending') return replyFail('This request is no longer pending.', 409, 'request_not_pending');
      const body = await bodyOf();
      const requesterRows = await rest(env, `profiles?id=eq.${requestRow.requester_id}&select=cashtag`);
      const requester = Array.isArray(requesterRows) ? requesterRows[0] : null;
      if (!requester) return replyFail('Request not found.', 404, 'not_found');
      const result = await rpc(env, 'wallet_transfer', {
        p_sender: uid,
        p_to_cashtag: requester.cashtag,
        p_amount_cents: requestRow.amount_cents,
        p_note: requestRow.note || '',
        p_idempotency_key: body.idempotencyKey ? String(body.idempotencyKey) : null,
        p_request_id: reqId,
      });
      if (!result || result.ok === false) return rpcFail(result || { error: 'This transfer could not be completed.' }, cookies);
      return reply(result, 200);
    }
    if (action === 'decline') {
      if (requestRow.payer_id !== uid) return replyFail('Only the person who received the request can decline it.', 403, 'forbidden');
      const changed = await rest(env, `transfer_requests?id=eq.${encodeURIComponent(reqId)}&status=eq.pending`, {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { status: 'declined', updated_at: now },
      });
      if (!Array.isArray(changed) || changed.length !== 1) return replyFail('This request is no longer pending.', 409, 'request_not_pending');
      await addNotification(env, {
        userId: requestRow.requester_id,
        kind: 'request',
        title: 'Request declined',
        body: `Your request for $${(requestRow.amount_cents / 100).toFixed(2)} was declined.`,
      });
      await emitEvents(env, [{ userId: requestRow.requester_id, kind: 'request' }, { userId: uid, kind: 'request' }]);
      return reply({ ok: true });
    }
    if (action === 'cancel') {
      if (requestRow.requester_id !== uid) return replyFail('Only the person who created the request can cancel it.', 403, 'forbidden');
      const changed = await rest(env, `transfer_requests?id=eq.${encodeURIComponent(reqId)}&status=eq.pending`, {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { status: 'canceled', updated_at: now },
      });
      if (!Array.isArray(changed) || changed.length !== 1) return replyFail('This request is no longer pending.', 409, 'request_not_pending');
      await emitEvents(env, [{ userId: requestRow.payer_id, kind: 'request' }, { userId: uid, kind: 'request' }]);
      return reply({ ok: true });
    }
  }

  // ---------- deposits (no external payment provider) ----------
  if (path === '/api/deposits' && method === 'POST') {
    const body = await bodyOf();
    const amountCents = intCents(body.amountCents);
    const keyRaw = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 120) : null;
    const controls = await ensureRow(env, 'account_controls', uid);
    if (profile.status !== 'active') return replyFail('This account is not active. Contact support.', 403, 'account_inactive');
    if (controls.locked) return replyFail('Your account is locked. Unlock it to add money.', 403, 'account_locked');
    if (!Number.isInteger(amountCents) || amountCents < MIN_DEPOSIT_CENTS || amountCents > MAX_AMOUNT_CENTS) {
      return replyFail('Enter a deposit between $1.00 and $50,000.00.', 400, 'invalid_amount');
    }
    if (keyRaw) {
      const existingRows = await rest(env, `deposits?user_id=eq.${uid}&idempotency_key=eq.${encodeURIComponent(keyRaw)}&select=*`);
      const existing = Array.isArray(existingRows) ? existingRows[0] : null;
      if (existing) {
        return reply({ ok: true, duplicate: true, deposit: { id: existing.id, status: existing.status, amountCents: existing.amount_cents, checkoutUrl: existing.checkout_url } });
      }
    }
    return replyFail('Adding money is not available yet. A payment provider has not been connected.', 503, 'provider_not_configured');
  }

  const depositReconcile = path.match(/^\/api\/deposits\/([^/]+)\/reconcile$/);
  if (depositReconcile && method === 'POST') {
    const rows = await rest(env, `deposits?id=eq.${encodeURIComponent(depositReconcile[1])}&user_id=eq.${uid}&select=*`);
    const deposit = Array.isArray(rows) ? rows[0] : null;
    if (!deposit) return replyFail('Deposit not found.', 404, 'not_found');
    if (deposit.status !== 'pending') return reply({ ok: true, status: deposit.status });
    return replyFail('A payment provider has not been connected.', 503, 'provider_not_configured');
  }

  const depositCancel = path.match(/^\/api\/deposits\/([^/]+)\/cancel$/);
  if (depositCancel && method === 'POST') {
    const rows = await rest(env, `deposits?id=eq.${encodeURIComponent(depositCancel[1])}&user_id=eq.${uid}&select=*`);
    const deposit = Array.isArray(rows) ? rows[0] : null;
    if (!deposit) return replyFail('Deposit not found.', 404, 'not_found');
    if (deposit.status !== 'pending') return reply({ ok: true, status: deposit.status });
    const now = nowIso();
    await rest(env, `deposits?id=eq.${encodeURIComponent(deposit.id)}&status=eq.pending`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { status: 'canceled', failure_reason: 'Canceled by user', updated_at: now },
    });
    await addNotification(env, {
      userId: uid,
      kind: 'deposit',
      title: 'Deposit canceled',
      body: `Your deposit of $${(deposit.amount_cents / 100).toFixed(2)} was canceled. No money was added.`,
    });
    await emitEvents(env, [{ userId: uid, kind: 'deposit' }]);
    return reply({ ok: true, status: 'canceled' });
  }

  // ---------- withdrawals ----------
  if (path === '/api/withdrawals' && method === 'POST') {
    const body = await bodyOf();
    const result = await rpc(env, 'wallet_withdrawal_request', {
      p_user: uid,
      p_amount_cents: intCents(body.amountCents),
      p_idempotency_key: body.idempotencyKey ? String(body.idempotencyKey).slice(0, 120) : null,
    });
    if (!result || result.ok === false) return rpcFail(result || { error: 'The withdrawal request could not be created.' }, cookies);
    return reply({ ok: true, duplicate: Boolean(result.duplicate), withdrawal: result.withdrawal }, 201);
  }

  const wdReconcile = path.match(/^\/api\/withdrawals\/([^/]+)\/reconcile$/);
  if (wdReconcile && method === 'POST') {
    const rows = await rest(env, `withdrawals?id=eq.${encodeURIComponent(wdReconcile[1])}&user_id=eq.${uid}&select=status`);
    const w = Array.isArray(rows) ? rows[0] : null;
    if (!w) return replyFail('Withdrawal not found.', 404, 'not_found');
    return reply({ ok: true, status: w.status });
  }

  const wdCancel = path.match(/^\/api\/withdrawals\/([^/]+)\/cancel$/);
  if (wdCancel && method === 'POST') {
    const result = await rpc(env, 'wallet_cancel_withdrawal', { p_user: uid, p_id: wdCancel[1] });
    if (!result || result.ok === false) return rpcFail(result || { error: 'This withdrawal request could not be cancelled.' }, cookies);
    return reply({ ok: true, withdrawal: result.withdrawal });
  }

  // ---------- notifications ----------
  if (path === '/api/notifications/read-all' && method === 'POST') {
    await rest(env, `notifications?user_id=eq.${uid}&read=eq.false`, { method: 'PATCH', prefer: 'return=minimal', body: { read: true } });
    await emitEvents(env, [{ userId: uid, kind: 'notifications' }]);
    return reply({ ok: true });
  }
  const notifRead = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (notifRead && method === 'POST') {
    const changed = await rest(env, `notifications?id=eq.${encodeURIComponent(notifRead[1])}&user_id=eq.${uid}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { read: true },
    });
    if (Array.isArray(changed) && changed.length) await emitEvents(env, [{ userId: uid, kind: 'notifications' }]);
    return reply({ ok: true });
  }

  // ---------- market & sandbox ----------
  if (path === '/api/market/bitcoin' && method === 'GET') {
    const range = url.searchParams.get('range') || '1D';
    const data = await getBtcMarketSupa(env, range);
    if (!data) return replyFail('Bitcoin market data is not available right now. Try again shortly.', 503, 'market_unavailable');
    return reply(data);
  }

  if (path === '/api/sandbox/trade' && method === 'POST') {
    const body = await bodyOf();
    const symbol = String(body.symbol || '').toUpperCase();
    const side = body.side === 'sell' ? 'sell' : body.side === 'buy' ? 'buy' : null;
    const amountCents = intCents(body.amountCents);
    if (!side) return replyFail('Choose buy or sell.', 400, 'invalid_side');
    if (!Number.isInteger(amountCents) || amountCents <= 0) return replyFail('Enter an amount greater than $0.00.', 400, 'invalid_amount');
    if (symbol !== 'BTC' && !SANDBOX_STOCK_PRICES[symbol]) return replyFail('That symbol is not supported in the sandbox.', 400, 'invalid_symbol');
    let priceCents;
    if (symbol === 'BTC') {
      const price = await getBtcPriceSupa(env);
      if (!price) return replyFail('Bitcoin price is not available right now. Try again shortly.', 503, 'market_unavailable');
      priceCents = price.priceCents;
    } else {
      priceCents = SANDBOX_STOCK_PRICES[symbol];
    }
    const result = await rpc(env, 'wallet_sandbox_trade', {
      p_user: uid,
      p_symbol: symbol,
      p_side: side,
      p_amount_cents: amountCents,
      p_price_cents: priceCents,
    });
    if (!result || result.ok === false) return rpcFail(result || { error: 'The order could not be completed.' }, cookies);
    return reply(result);
  }

  // ---------- support chat ----------
  if (path === '/api/support' && method === 'GET') {
    const convo = await ensureConversation(env, uid);
    const rows = await rest(env, `support_messages?conversation_id=eq.${encodeURIComponent(convo.id)}&order=created_at.asc&select=*`);
    return reply({
      conversationId: convo.id,
      status: convo.status,
      messages: (rows || []).map((m) => ({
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
    const body = await bodyOf();
    const text = String(body.body || '').trim().slice(0, 2000);
    if (!text) return replyFail('Write a message first.', 400, 'empty_message');
    const convo = await ensureConversation(env, uid);
    const now = nowIso();
    const id = randomId('msg');
    await rest(env, 'support_messages', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        id,
        conversation_id: convo.id,
        sender_type: 'user',
        sender_user_id: uid,
        body: text,
        delivery_status: 'delivered',
        read_by_user: true,
        read_by_admin: false,
        created_at: now,
      },
    });
    await rest(env, `support_conversations?id=eq.${encodeURIComponent(convo.id)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { updated_at: now, status: 'open' },
    });
    await emitEvents(env, [{ userId: null, kind: 'support' }]);
    return reply({ ok: true, message: { id, sender: 'user', body: text, deliveryStatus: 'delivered', readByUser: true, readByAdmin: false, createdAt: now } }, 201);
  }
  if (path === '/api/support/read' && method === 'POST') {
    const convo = await ensureConversation(env, uid);
    await rest(env, `support_messages?conversation_id=eq.${encodeURIComponent(convo.id)}&sender_type=eq.support&read_by_user=eq.false`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { read_by_user: true },
    });
    await emitEvents(env, [{ userId: uid, kind: 'support' }]);
    return reply({ ok: true });
  }

  // ---------- security events ----------
  if (path === '/api/security-events' && method === 'GET') {
    const rows = await rest(env, `security_events?user_id=eq.${uid}&order=created_at.desc&limit=50&select=id,kind,detail,ip,created_at`);
    return reply({ events: rows || [] });
  }

  // ---------- realtime (SSE backed by app_events polling) ----------
  if (path === '/api/events' && method === 'GET') {
    const lastHeader = request.headers.get('last-event-id');
    let lastId = lastHeader && /^\d+$/.test(lastHeader) ? Number(lastHeader) : 0;
    if (!lastId) {
      const rows = await rest(env, 'app_events?select=id&order=id.desc&limit=1');
      lastId = Number(rows?.[0]?.id) || 0;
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
          const rows = await rest(
            env,
            `app_events?select=id,kind&id=gt.${lastId}&or=(user_id.eq.${uid},user_id.is.null)&order=id.asc&limit=50`,
          );
          for (const row of rows || []) {
            lastId = Number(row.id);
            await writer.write(encoder.encode(`id: ${row.id}\nevent: sync\ndata: ${JSON.stringify({ kind: row.kind })}\n\n`));
          }
          if (!rows || rows.length === 0) {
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

  // ---------- internal test credits ----------
  if (path === '/api/test-credits' && method === 'POST') {
    const body = await bodyOf();
    const amountCents = intCents(body.amountCents);
    const keyRaw = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 120) : null;
    const result = await rpc(env, 'wallet_test_credit', {
      p_user: uid,
      p_amount_cents: amountCents,
      p_idempotency_key: keyRaw,
    });
    if (!result || result.ok === false) return rpcFail(result || { error: 'The test credit could not be added.' }, cookies);
    await emitEvents(env, [{ userId: uid, kind: 'deposit' }]);
    return reply(
      {
        ok: true,
        duplicate: Boolean(result.duplicate),
        transactionId: result.transactionId,
        ...(result.reference ? { reference: result.reference, amountCents: result.amountCents } : {}),
      },
      201,
    );
  }

  // ---------- personal account portal ----------
  if (path === '/api/portal/account-state' && method === 'GET') {
    const row = await ensureRow(env, 'portal_account_states', uid);
    return reply({ previewState: row?.preview_state || 'active', updatedAt: row?.updated_at || null });
  }
  if (path === '/api/portal/account-state' && method === 'PATCH') {
    const body = await bodyOf();
    const previewState = ['active', 'locked', 'suspended'].includes(body.previewState) ? body.previewState : null;
    if (!previewState) return replyFail('Choose active, locked, or suspended.', 400, 'invalid_state');
    const now = nowIso();
    await ensureRow(env, 'portal_account_states', uid);
    await rest(env, `portal_account_states?user_id=eq.${uid}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { preview_state: previewState, updated_at: now },
    });
    return reply({ ok: true, previewState, updatedAt: now });
  }

  if (path === '/api/portal/card-profiles' && method === 'GET') {
    const rows = await rest(env, `card_profiles?user_id=eq.${uid}&order=is_default.desc,created_at.asc&select=*`);
    return reply({ cardProfiles: rows || [] });
  }
  if (path === '/api/portal/card-profiles' && method === 'POST') {
    const body = await bodyOf();
    const displayName = String(body.displayName || '').trim().slice(0, 80);
    if (!displayName) return replyFail('Enter a card display name.', 400, 'invalid_name');
    const network = String(body.network || 'Visa').trim().slice(0, 40);
    const cardholderName = String(body.cardholderName || '').trim().slice(0, 80);
    const maskedNumber = sanitizeMaskedCardNumber(body.maskedNumber);
    if (maskedNumber === null) return replyFail('Enter only the last 4 digits of the card. Never enter a full card number.', 400, 'invalid_card_number');
    const expiryMonth = Number.isInteger(body.expiryMonth) ? body.expiryMonth : null;
    const expiryYear = Number.isInteger(body.expiryYear) ? body.expiryYear : null;
    if (expiryMonth !== null && (expiryMonth < 1 || expiryMonth > 12)) return replyFail('Expiry month must be between 1 and 12.', 400, 'invalid_expiry');
    if (expiryYear !== null && (expiryYear < 2000 || expiryYear > 2100)) return replyFail('Expiry year must be between 2000 and 2100.', 400, 'invalid_expiry');
    const appearance = String(body.appearance || 'default').trim().slice(0, 40);
    const isDefault = Boolean(body.isDefault);
    const id = randomId('card');
    const now = nowIso();
    if (isDefault) {
      await rest(env, `card_profiles?user_id=eq.${uid}&is_default=eq.true`, { method: 'PATCH', prefer: 'return=minimal', body: { is_default: false, updated_at: now } });
    }
    await rest(env, 'card_profiles', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        id,
        user_id: uid,
        display_name: displayName,
        network,
        cardholder_name: cardholderName,
        masked_number: maskedNumber,
        expiry_month: expiryMonth,
        expiry_year: expiryYear,
        appearance,
        is_default: isDefault,
        created_at: now,
        updated_at: now,
      },
    });
    await addSecurityEvent(env, request, uid, 'card_profile_added', displayName);
    return reply({ ok: true, id }, 201);
  }
  const cardProfileMatch = path.match(/^\/api\/portal\/card-profiles\/([^/]+)$/);
  if (cardProfileMatch) {
    const id = cardProfileMatch[1];
    const rows = await rest(env, `card_profiles?id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}&select=*`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return replyFail('Card profile not found.', 404, 'not_found');
    if (method === 'PATCH') {
      const body = await bodyOf();
      const displayName = body.displayName !== undefined ? String(body.displayName || '').trim().slice(0, 80) : row.display_name;
      if (!displayName) return replyFail('Enter a card display name.', 400, 'invalid_name');
      const network = body.network !== undefined ? String(body.network || '').trim().slice(0, 40) : row.network;
      const cardholderName = body.cardholderName !== undefined ? String(body.cardholderName || '').trim().slice(0, 80) : row.cardholder_name;
      const maskedNumber = body.maskedNumber !== undefined ? sanitizeMaskedCardNumber(body.maskedNumber) : row.masked_number;
      if (maskedNumber === null) return replyFail('Enter only the last 4 digits of the card. Never enter a full card number.', 400, 'invalid_card_number');
      const expiryMonth = body.expiryMonth !== undefined ? (Number.isInteger(body.expiryMonth) ? body.expiryMonth : null) : row.expiry_month;
      const expiryYear = body.expiryYear !== undefined ? (Number.isInteger(body.expiryYear) ? body.expiryYear : null) : row.expiry_year;
      if (expiryMonth !== null && (expiryMonth < 1 || expiryMonth > 12)) return replyFail('Expiry month must be between 1 and 12.', 400, 'invalid_expiry');
      if (expiryYear !== null && (expiryYear < 2000 || expiryYear > 2100)) return replyFail('Expiry year must be between 2000 and 2100.', 400, 'invalid_expiry');
      const appearance = body.appearance !== undefined ? String(body.appearance || '').trim().slice(0, 40) : row.appearance;
      const isDefault = body.isDefault !== undefined ? Boolean(body.isDefault) : Boolean(row.is_default);
      const now = nowIso();
      if (isDefault) {
        await rest(env, `card_profiles?user_id=eq.${uid}&is_default=eq.true`, { method: 'PATCH', prefer: 'return=minimal', body: { is_default: false, updated_at: now } });
      }
      await rest(env, `card_profiles?id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          display_name: displayName,
          network,
          cardholder_name: cardholderName,
          masked_number: maskedNumber,
          expiry_month: expiryMonth,
          expiry_year: expiryYear,
          appearance,
          is_default: isDefault,
          updated_at: now,
        },
      });
      return reply({ ok: true });
    }
    if (method === 'DELETE') {
      await rest(env, `card_profiles?id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}`, { method: 'DELETE', prefer: 'return=minimal' });
      await addSecurityEvent(env, request, uid, 'card_profile_removed', row.display_name);
      return reply({ ok: true });
    }
  }

  if (path === '/api/portal/simulated-transactions' && method === 'GET') {
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    const type = (url.searchParams.get('type') || '').trim().slice(0, 40);
    let query = `simulated_transactions?user_id=eq.${uid}&order=created_at.desc&limit=200&select=*`;
    if (status) query += `&status=eq.${encodeURIComponent(status)}`;
    if (type) query += `&type=eq.${encodeURIComponent(type)}`;
    const rows = await rest(env, query);
    return reply({ simulatedTransactions: rows || [] });
  }
  if (path === '/api/portal/simulated-transactions' && method === 'POST') {
    const body = await bodyOf();
    const title = String(body.title || '').trim().slice(0, 120);
    if (!title) return replyFail('Enter a transaction title.', 400, 'invalid_title');
    const type = String(body.type || 'test_payment').trim().slice(0, 40);
    const amountCents = intCents(body.amountCents);
    if (!Number.isInteger(amountCents) || amountCents === 0) return replyFail('Enter a non-zero amount.', 400, 'invalid_amount');
    const status = ['completed', 'failed', 'pending', 'cancelled'].includes(body.status) ? body.status : 'pending';
    const declineReason = body.declineReason ? String(body.declineReason).trim().slice(0, 200) : null;
    const id = randomId('simtx');
    const now = nowIso();
    await rest(env, 'simulated_transactions', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { id, user_id: uid, title, type, amount_cents: amountCents, status, decline_reason: declineReason, created_at: now, updated_at: now },
    });
    await addSecurityEvent(env, request, uid, 'simulated_transaction_added', title);
    return reply({ ok: true, id }, 201);
  }
  if (path === '/api/portal/simulated-transactions/generate' && method === 'POST') {
    const body = await bodyOf();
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
      return replyFail('Enter a valid start and end date.', 400, 'invalid_dates');
    }
    const allowedStatuses = ['completed', 'failed', 'pending', 'cancelled'];
    const safeStatuses = statuses.filter((s) => allowedStatuses.includes(s));
    const finalStatuses = safeStatuses.length ? safeStatuses : ['completed'];
    const rangeMs = end.getTime() - start.getTime();
    const rows = [];
    for (let i = 0; i < count; i += 1) {
      const iso = new Date(start.getTime() + Math.random() * (rangeMs + 1)).toISOString();
      rows.push({
        id: randomId('simtx'),
        user_id: uid,
        title: titles[Math.floor(Math.random() * titles.length)] || 'Generated test transaction',
        type: types[Math.floor(Math.random() * types.length)] || 'test_payment',
        amount_cents: minAmount + Math.floor(Math.random() * (maxAmount - minAmount + 1)),
        status: finalStatuses[Math.floor(Math.random() * finalStatuses.length)] || 'completed',
        decline_reason: null,
        created_at: iso,
        updated_at: iso,
      });
    }
    for (let i = 0; i < rows.length; i += 100) {
      await rest(env, 'simulated_transactions', { method: 'POST', prefer: 'return=minimal', body: rows.slice(i, i + 100) });
    }
    await addSecurityEvent(env, request, uid, 'test_data_generated', `${count} records`);
    return reply({ ok: true, generated: count });
  }
  const simulatedTxMatch = path.match(/^\/api\/portal\/simulated-transactions\/([^/]+)$/);
  if (simulatedTxMatch) {
    const id = simulatedTxMatch[1];
    const rows = await rest(env, `simulated_transactions?id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}&select=*`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return replyFail('Simulated transaction not found.', 404, 'not_found');
    if (method === 'PATCH') {
      const body = await bodyOf();
      const title = body.title !== undefined ? String(body.title || '').trim().slice(0, 120) : row.title;
      if (!title) return replyFail('Enter a transaction title.', 400, 'invalid_title');
      const type = body.type !== undefined ? String(body.type || '').trim().slice(0, 40) : row.type;
      const amountCents = body.amountCents !== undefined ? intCents(body.amountCents) : row.amount_cents;
      if (!Number.isInteger(amountCents) || amountCents === 0) return replyFail('Enter a non-zero amount.', 400, 'invalid_amount');
      const status = body.status !== undefined && ['completed', 'failed', 'pending', 'cancelled'].includes(body.status) ? body.status : row.status;
      const declineReason = body.declineReason !== undefined ? (body.declineReason ? String(body.declineReason).trim().slice(0, 200) : null) : row.decline_reason;
      await rest(env, `simulated_transactions?id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { title, type, amount_cents: amountCents, status, decline_reason: declineReason, updated_at: nowIso() },
      });
      return reply({ ok: true });
    }
    if (method === 'DELETE') {
      await rest(env, `simulated_transactions?id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}`, { method: 'DELETE', prefer: 'return=minimal' });
      return reply({ ok: true });
    }
  }

  if (path === '/api/portal/test-settings' && method === 'GET') {
    const row = await ensureRow(env, 'transaction_test_settings', uid);
    return reply({ settings: { defaultOutcome: row?.default_outcome || 'accepted', declineReason: row?.decline_reason || '' } });
  }
  if (path === '/api/portal/test-settings' && method === 'PATCH') {
    const body = await bodyOf();
    const defaultOutcome = ['accepted', 'declined', 'pending', 'cancelled'].includes(body.defaultOutcome) ? body.defaultOutcome : 'accepted';
    const declineReason = body.declineReason !== undefined ? String(body.declineReason || '').trim().slice(0, 200) : '';
    const now = nowIso();
    await ensureRow(env, 'transaction_test_settings', uid);
    await rest(env, `transaction_test_settings?user_id=eq.${uid}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { default_outcome: defaultOutcome, decline_reason: declineReason, updated_at: now },
    });
    await addSecurityEvent(env, request, uid, 'test_settings_updated', defaultOutcome);
    return reply({ ok: true });
  }

  return replyFail('Not found.', 404, 'not_found');
}

// ---------- admin dashboard API (service role, admin role checked) ----------

async function handleAdmin(request, env, url, path, method) {
  const auth = await resolveAuth(request, env, 'admin');
  const cookies = auth.setCookies;
  if (!auth.authUser || auth.profile.role !== 'admin') {
    return failResp('Administrator sign-in required.', 401, 'admin_unauthorized', cookies);
  }
  if (auth.profile.status !== 'active') return failResp('Administrator access is disabled.', 403, 'admin_disabled', cookies);
  const adminId = auth.authUser.id;
  const adminProfile = auth.profile;
  const reply = (data, status = 200) => respond(data, status, cookies);
  const replyFail = (message, status = 400, code) => failResp(message, status, code, cookies);
  const bodyOf = () => readBody(request);

  if (path === '/api/admin/me' && method === 'GET') {
    return reply({ admin: { id: adminId, email: adminProfile.email } });
  }

  if (path === '/api/admin/overview' && method === 'GET') {
    const overview = await rpc(env, 'admin_overview', {});
    return reply(overview);
  }

  if (path === '/api/admin/users' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 80);
    const users = await rpc(env, 'admin_list_users', { p_query: q });
    return reply({ users: users || [] });
  }

  const adminUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (adminUserMatch && method === 'GET') {
    const uid = adminUserMatch[1];
    const rows = await rest(env, `profiles?id=eq.${encodeURIComponent(uid)}&select=*`);
    const target = Array.isArray(rows) ? rows[0] : null;
    if (!target) return replyFail('User not found.', 404, 'not_found');
    const [summary, ledger, methods, events] = await Promise.all([
      buildSummary(env, uid),
      rpc(env, 'admin_user_ledger', { p_user: uid }),
      rest(env, `payment_methods?user_id=eq.${encodeURIComponent(uid)}&order=created_at.asc&select=*`),
      rest(env, `security_events?user_id=eq.${encodeURIComponent(uid)}&order=created_at.desc&limit=50&select=*`),
    ]);
    return reply({
      user: {
        id: target.id,
        email: target.email,
        role: target.role,
        status: target.status,
        fullName: target.full_name || '',
        cashtag: target.cashtag || '',
        phone: target.phone || '',
        createdAt: target.created_at,
        lastLoginAt: target.last_login_at,
      },
      summary,
      ledger: ledger || [],
      deposits: summary?.deposits || [],
      withdrawals: summary?.withdrawals || [],
      paymentMethods: (methods || []).map((m) => ({
        id: m.id,
        kind: m.kind,
        label: m.label,
        last4: m.last4,
        provider: m.provider,
        providerRef: m.provider_ref,
        frozen: Boolean(m.frozen),
        createdAt: m.created_at,
      })),
      securityEvents: events || [],
    });
  }

  const restrictMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/restrictions$/);
  if (restrictMatch && method === 'POST') {
    const uid = restrictMatch[1];
    const body = await bodyOf();
    const rows = await rest(env, `profiles?id=eq.${encodeURIComponent(uid)}&select=*`);
    const target = Array.isArray(rows) ? rows[0] : null;
    if (!target) return replyFail('User not found.', 404, 'not_found');
    if (target.role === 'admin' && target.id !== adminId) return replyFail('Administrator accounts cannot be restricted here.', 403, 'forbidden');
    const beforeControls = mapControls(await ensureRow(env, 'account_controls', uid));
    const before = { status: target.status, controls: beforeControls };
    const now = nowIso();
    const reason = String(body.reason || '').trim().slice(0, 200);
    const profilePatch = {};
    if (body.status === 'active' || body.status === 'suspended') profilePatch.status = body.status;
    const controlPatch = {};
    const controlMap = { locked: 'locked', outgoingEnabled: 'outgoing_enabled', incomingEnabled: 'incoming_enabled', cardFrozen: 'card_frozen' };
    for (const [key, column] of Object.entries(controlMap)) {
      if (typeof body[key] === 'boolean') controlPatch[column] = body[key];
    }
    if (Object.keys(profilePatch).length === 0 && Object.keys(controlPatch).length === 0) {
      return replyFail('No change was requested.', 400, 'invalid_controls');
    }
    if (Object.keys(profilePatch).length) {
      profilePatch.updated_at = now;
      await rest(env, `profiles?id=eq.${encodeURIComponent(uid)}`, { method: 'PATCH', prefer: 'return=minimal', body: profilePatch });
    }
    if (Object.keys(controlPatch).length) {
      controlPatch.lock_reason = reason || null;
      controlPatch.updated_at = now;
      await rest(env, `account_controls?user_id=eq.${encodeURIComponent(uid)}`, { method: 'PATCH', prefer: 'return=minimal', body: controlPatch });
    }
    await addNotification(env, {
      userId: uid,
      kind: 'security',
      title: 'Account status updated',
      body: reason ? `Support updated your account: ${reason}` : 'Support updated your account restrictions.',
    });
    await emitEvents(env, [{ userId: uid, kind: 'controls' }]);
    const afterProfile = (await rest(env, `profiles?id=eq.${encodeURIComponent(uid)}&select=status`))?.[0];
    const after = { status: afterProfile?.status || target.status, controls: mapControls(await ensureRow(env, 'account_controls', uid)) };
    await addSecurityEvent(env, request, uid, 'admin_restriction_change', reason || 'Account restrictions updated by support');
    await addAuditLog(env, adminId, 'restrictions.update', 'user', uid, { before, after, reason, request: body });
    return reply({ ok: true, before, after });
  }

  const adjustMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/adjustments$/);
  if (adjustMatch && method === 'POST') {
    const uid = adjustMatch[1];
    const body = await bodyOf();
    const result = await rpc(env, 'wallet_admin_adjustment', {
      p_admin: adminId,
      p_user: uid,
      p_amount_cents: intCents(body.amountCents),
      p_reason: String(body.reason || ''),
      p_reference: String(body.reference || ''),
    });
    if (!result || result.ok === false) return rpcFail(result || { error: 'The adjustment could not be posted.' }, cookies);
    return reply(result);
  }

  const freezeMethodMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/methods\/([^/]+)\/freeze$/);
  if (freezeMethodMatch && method === 'POST') {
    const [, uid, methodId] = freezeMethodMatch;
    const body = await bodyOf();
    const rows = await rest(env, `payment_methods?id=eq.${encodeURIComponent(methodId)}&user_id=eq.${encodeURIComponent(uid)}&select=*`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return replyFail('Payment method not found.', 404, 'not_found');
    const frozen = typeof body.frozen === 'boolean' ? body.frozen : !row.frozen;
    await rest(env, `payment_methods?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { frozen, updated_at: nowIso() },
    });
    await addAuditLog(env, adminId, 'payment_method.freeze', 'payment_method', row.id, { userId: uid, frozen });
    await addSecurityEvent(env, request, uid, frozen ? 'payment_method_frozen_admin' : 'payment_method_unfrozen_admin', `${row.label} ••${row.last4}`);
    await emitEvents(env, [{ userId: uid, kind: 'methods' }]);
    return reply({ ok: true, frozen });
  }

  if (path === '/api/admin/transactions' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
    const kind = (url.searchParams.get('kind') || '').trim().slice(0, 40);
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    const rows = await rpc(env, 'admin_transactions', { p_query: q, p_kind: kind, p_status: status });
    return reply({ transactions: rows || [] });
  }

  if (path === '/api/admin/deposits' && method === 'GET') {
    const status = (url.searchParams.get('status') || '').trim().slice(0, 20);
    let query = 'deposits?order=created_at.desc&limit=200&select=*';
    if (status) query += `&status=eq.${encodeURIComponent(status)}`;
    const rows = (await rest(env, query)) || [];
    const profiles = await profilesByIds(env, rows.map((row) => row.user_id));
    return reply({
      deposits: rows.map((d) => ({
        id: d.id,
        userId: d.user_id,
        email: profiles[d.user_id]?.email || '',
        fullName: profiles[d.user_id]?.full_name || '',
        cashtag: profiles[d.user_id]?.cashtag || '',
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
    let query = 'withdrawals?order=created_at.desc&limit=200&select=*';
    if (status) query += `&status=eq.${encodeURIComponent(status)}`;
    const rows = (await rest(env, query)) || [];
    const profiles = await profilesByIds(env, rows.map((row) => row.user_id));
    let eventsByWd = {};
    if (rows.length) {
      const ids = rows.map((row) => row.id).join(',');
      const events = (await rest(env, `withdrawal_events?withdrawal_id=in.(${ids})&order=id.asc&select=*`)) || [];
      eventsByWd = events.reduce((acc, ev) => {
        (acc[ev.withdrawal_id] ||= []).push({ at: ev.created_at, status: ev.status, message: ev.message });
        return acc;
      }, {});
    }
    return reply({
      withdrawals: rows.map((w) => ({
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
        events: eventsByWd[w.id] || [],
        userId: w.user_id,
        email: profiles[w.user_id]?.email || '',
        fullName: profiles[w.user_id]?.full_name || '',
        cashtag: profiles[w.user_id]?.cashtag || '',
      })),
    });
  }

  if (path === '/api/admin/support' && method === 'GET') {
    const convos = (await rest(env, 'support_conversations?order=updated_at.desc&limit=100&select=*')) || [];
    const profiles = await profilesByIds(env, convos.map((c) => c.user_id));
    let messages = [];
    if (convos.length) {
      const ids = convos.map((c) => c.id).join(',');
      messages = (await rest(env, `support_messages?conversation_id=in.(${ids})&order=created_at.asc&select=*`)) || [];
    }
    const grouped = {};
    for (const m of messages) {
      const entry = (grouped[m.conversation_id] ||= { unread: 0, lastMessage: '' });
      if (m.sender_type === 'user' && !m.read_by_admin) entry.unread += 1;
      entry.lastMessage = m.body;
    }
    return reply({
      conversations: convos.map((c) => ({
        id: c.id,
        userId: c.user_id,
        email: profiles[c.user_id]?.email || '',
        fullName: profiles[c.user_id]?.full_name || '',
        cashtag: profiles[c.user_id]?.cashtag || '',
        subject: c.subject,
        status: c.status,
        unread: grouped[c.id]?.unread || 0,
        lastMessage: grouped[c.id]?.lastMessage || '',
        updatedAt: c.updated_at,
      })),
    });
  }

  const adminSupportMatch = path.match(/^\/api\/admin\/support\/([^/]+)\/messages$/);
  if (adminSupportMatch) {
    const userId = adminSupportMatch[1];
    const convo = await ensureConversation(env, userId);
    if (method === 'GET') {
      const rows = (await rest(env, `support_messages?conversation_id=eq.${encodeURIComponent(convo.id)}&order=created_at.asc&select=*`)) || [];
      await rest(env, `support_messages?conversation_id=eq.${encodeURIComponent(convo.id)}&sender_type=eq.user&read_by_admin=eq.false`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { read_by_admin: true },
      });
      await emitEvents(env, [{ userId: null, kind: 'support' }]);
      return reply({
        conversationId: convo.id,
        messages: rows.map((m) => ({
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
      const body = await bodyOf();
      const text = String(body.body || '').trim().slice(0, 2000);
      if (!text) return replyFail('Write a message first.', 400, 'empty_message');
      const now = nowIso();
      const id = randomId('msg');
      await rest(env, 'support_messages', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id,
          conversation_id: convo.id,
          sender_type: 'support',
          sender_user_id: adminId,
          body: text,
          delivery_status: 'delivered',
          read_by_user: false,
          read_by_admin: true,
          created_at: now,
        },
      });
      await rest(env, `support_conversations?id=eq.${encodeURIComponent(convo.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { updated_at: now, status: 'open' },
      });
      await rest(env, `support_messages?conversation_id=eq.${encodeURIComponent(convo.id)}&sender_type=eq.user&read_by_admin=eq.false`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { read_by_admin: true },
      });
      await addNotification(env, { userId, kind: 'support', title: 'Support replied', body: text.slice(0, 160) });
      await emitEvents(env, [{ userId, kind: 'support' }, { userId: null, kind: 'support' }]);
      return reply({ ok: true, message: { id, sender: 'support', body: text, deliveryStatus: 'delivered', readByUser: false, readByAdmin: true, createdAt: now } }, 201);
    }
  }

  if (path === '/api/admin/audit-logs' && method === 'GET') {
    const rows = (await rest(env, 'admin_audit_logs?order=created_at.desc&limit=200&select=*')) || [];
    const admins = await profilesByIds(env, rows.map((row) => row.admin_user_id));
    return reply({
      logs: rows.map((a) => ({
        id: a.id,
        adminUserId: a.admin_user_id,
        adminEmail: admins[a.admin_user_id]?.email || '',
        adminName: admins[a.admin_user_id]?.full_name || '',
        action: a.action,
        targetType: a.target_type,
        targetId: a.target_id,
        details: a.details || {},
        createdAt: a.created_at,
      })),
    });
  }

  if (path === '/api/admin/security-events' && method === 'GET') {
    const userId = (url.searchParams.get('userId') || '').trim().slice(0, 80);
    let query = 'security_events?order=created_at.desc&limit=200&select=*';
    if (userId) query += `&user_id=eq.${encodeURIComponent(userId)}`;
    const rows = (await rest(env, query)) || [];
    const profiles = await profilesByIds(env, rows.map((row) => row.user_id));
    return reply({
      events: rows.map((e) => ({
        id: e.id,
        userId: e.user_id,
        email: profiles[e.user_id]?.email || '',
        fullName: profiles[e.user_id]?.full_name || '',
        kind: e.kind,
        detail: e.detail,
        ip: e.ip || '',
        createdAt: e.created_at,
      })),
    });
  }

  return replyFail('Not found.', 404, 'not_found');
}
