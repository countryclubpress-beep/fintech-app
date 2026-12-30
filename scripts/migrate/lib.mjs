// Shared helpers for the D1 -> Supabase migration scripts.

export const D1_TABLES = [
  'users',
  'profiles',
  'sessions',
  'accounts',
  'ledger_transactions',
  'ledger_entries',
  'deposits',
  'withdrawals',
  'withdrawal_events',
  'transfer_requests',
  'payment_methods',
  'notifications',
  'account_controls',
  'preferences',
  'support_conversations',
  'support_messages',
  'admin_audit_logs',
  'security_events',
  'sandbox_accounts',
  'sandbox_holdings',
  'sandbox_orders',
  'market_cache',
  'app_events',
  'webhook_events',
  'card_profiles',
  'simulated_transactions',
  'transaction_test_settings',
  'portal_account_states',
  'test_wallet_balances',
];

// Tables copied to Supabase, in foreign-key order.
// `sessions` is not copied: Supabase Auth sessions replace it.
export const IMPORT_ORDER = [
  'accounts',
  'ledger_transactions',
  'ledger_entries',
  'deposits',
  'withdrawals',
  'withdrawal_events',
  'transfer_requests',
  'payment_methods',
  'notifications',
  'account_controls',
  'preferences',
  'support_conversations',
  'support_messages',
  'admin_audit_logs',
  'security_events',
  'sandbox_accounts',
  'sandbox_holdings',
  'sandbox_orders',
  'market_cache',
  'app_events',
  'webhook_events',
  'card_profiles',
  'simulated_transactions',
  'transaction_test_settings',
  'portal_account_states',
  'test_wallet_balances',
];

export const USER_FIELDS = {
  accounts: ['user_id'],
  ledger_transactions: ['user_id', 'created_by'],
  deposits: ['user_id'],
  withdrawals: ['user_id'],
  transfer_requests: ['requester_id', 'payer_id'],
  payment_methods: ['user_id'],
  notifications: ['user_id'],
  account_controls: ['user_id'],
  preferences: ['user_id'],
  support_conversations: ['user_id'],
  support_messages: ['sender_user_id'],
  admin_audit_logs: ['admin_user_id'],
  security_events: ['user_id'],
  sandbox_accounts: ['user_id'],
  sandbox_holdings: ['user_id'],
  sandbox_orders: ['user_id'],
  app_events: ['user_id'],
  card_profiles: ['user_id'],
  simulated_transactions: ['user_id'],
  transaction_test_settings: ['user_id'],
  portal_account_states: ['user_id'],
  test_wallet_balances: ['user_id'],
};

export const BOOLEAN_FIELDS = {
  account_controls: ['locked', 'outgoing_enabled', 'incoming_enabled', 'card_frozen'],
  preferences: ['push_notifications', 'face_id', 'online_payments', 'contactless', 'round_ups', 'privacy_public_profile'],
  notifications: ['read'],
  payment_methods: ['frozen', 'is_default'],
  card_profiles: ['is_default'],
};

export const JSON_FIELDS = {
  ledger_transactions: ['metadata'],
  admin_audit_logs: ['details'],
  market_cache: ['value'],
};

// Columns that are bigint identity in PostgreSQL and must be generated there.
export const IDENTITY_TABLES = ['ledger_entries', 'withdrawal_events', 'app_events'];

export function requireEnv(names) {
  const missing = names.filter((name) => !process.env[name] || !String(process.env[name]).trim());
  if (missing.length) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }
  const out = {};
  for (const name of names) out[name] = String(process.env[name]).trim();
  return out;
}

export async function rest(baseUrl, key, path, { method = 'GET', body, prefer, headers = {} } = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(prefer ? { prefer } : {}),
      ...headers,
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
  if (!res.ok) {
    const error = new Error(`Supabase REST ${method} ${path} failed (${res.status}): ${data?.message || data?.error || text}`);
    error.status = res.status;
    error.details = data;
    throw error;
  }
  return data;
}

export async function gotrueAdmin(baseUrl, serviceKey, path, { method = 'POST', body } = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/auth/v1/${path}`, {
    method,
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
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
  if (!res.ok) {
    const error = new Error(`Supabase Auth ${method} ${path} failed (${res.status}): ${data?.msg || data?.error_description || data?.message || text}`);
    error.status = res.status;
    error.details = data;
    throw error;
  }
  return data;
}

export async function gotrueAnon(baseUrl, anonKey, path, { method = 'POST', body } = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/auth/v1/${path}`, {
    method,
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${anonKey}`,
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
  if (!res.ok) {
    const error = new Error(`Supabase Auth ${method} ${path} failed (${res.status}): ${data?.msg || data?.error_description || text}`);
    error.status = res.status;
    error.details = data;
    throw error;
  }
  return data;
}

// Convert one D1 row to the PostgreSQL row shape used by Supabase.
export function mapRow(table, row, idMap) {
  const out = { ...row };
  if (IDENTITY_TABLES.includes(table)) delete out.id;
  for (const field of USER_FIELDS[table] || []) {
    if (!(field in out)) continue;
    const oldId = out[field];
    if (oldId === null || oldId === undefined) {
      out[field] = null;
      continue;
    }
    const mapped = idMap[oldId];
    if (!mapped) throw new Error(`${table}.${field} references unknown legacy user id ${oldId}`);
    out[field] = mapped;
  }
  for (const field of BOOLEAN_FIELDS[table] || []) {
    if (!(field in out)) continue;
    out[field] = Boolean(out[field]);
  }
  for (const field of JSON_FIELDS[table] || []) {
    if (!(field in out)) continue;
    const value = out[field];
    if (value === null || value === undefined) out[field] = table === 'market_cache' ? null : {};
    else if (typeof value === 'string') {
      try {
        out[field] = JSON.parse(value);
      } catch {
        out[field] = table === 'market_cache' ? null : {};
      }
    }
  }
  return out;
}

export async function insertRows(baseUrl, key, table, rows, batchSize = 500) {
  for (let i = 0; i < rows.length; i += batchSize) {
    await rest(baseUrl, key, table, {
      method: 'POST',
      prefer: 'return=minimal',
      body: rows.slice(i, i + batchSize),
    });
  }
}

export async function countRows(baseUrl, key, table) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/rest/v1/${table}?select=id`, {
    method: 'HEAD',
    headers: { apikey: key, authorization: `Bearer ${key}`, prefer: 'count=exact' },
  });
  const range = res.headers.get('content-range') || '';
  const total = range.includes('/') ? Number(range.split('/')[1]) : NaN;
  if (!Number.isFinite(total)) {
    const rows = await rest(baseUrl, key, `${table}?select=*`);
    return Array.isArray(rows) ? rows.length : 0;
  }
  return total;
}
