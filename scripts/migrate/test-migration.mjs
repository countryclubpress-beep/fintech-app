// Tests the migration scripts (export-d1, import-supabase, verify-migration)
// end to end against local mocks of the Cloudflare D1 HTTP API and the
// Supabase Auth + PostgREST APIs. No real credentials are used.
//
// Usage: node scripts/migrate/test-migration.mjs

import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

// ---------- synthetic D1 data ----------
const now = '2026-12-29T20:00:00.000Z';
const d1 = {
  users: [
    { id: 'usr_alice', email: 'alice@example.com', password_hash: 'pbkdf2$100000$aa$bb', role: 'user', status: 'active', failed_login_count: 0, locked_until: null, last_login_at: now, created_at: now, updated_at: now },
    { id: 'usr_bob', email: 'bob@example.com', password_hash: 'pbkdf2$100000$cc$dd', role: 'admin', status: 'active', failed_login_count: 0, locked_until: null, last_login_at: null, created_at: now, updated_at: now },
  ],
  profiles: [
    { user_id: 'usr_alice', full_name: 'Alice One', cashtag: 'alice', phone: '555-0101', avatar_color: '#00A86B', avatar_url: null, created_at: now, updated_at: now },
    { user_id: 'usr_bob', full_name: 'Bob Two', cashtag: 'bob', phone: '', avatar_color: '#123456', avatar_url: 'https://example.com/a.png', created_at: now, updated_at: now },
  ],
  sessions: [{ token_hash: 'abc', user_id: 'usr_alice', scope: 'user', created_at: now, expires_at: now, user_agent: 'test' }],
  accounts: [
    { id: 'platform:clearing', user_id: null, type: 'clearing', name: 'clearing', created_at: now },
    { id: 'platform:adjustments', user_id: null, type: 'adjustments', name: 'adjustments', created_at: now },
    { id: 'acct:usr_alice:cash', user_id: 'usr_alice', type: 'user_cash', name: 'Cash balance', created_at: now },
    { id: 'acct:usr_alice:hold', user_id: 'usr_alice', type: 'user_hold', name: 'Reserved', created_at: now },
    { id: 'acct:usr_bob:cash', user_id: 'usr_bob', type: 'user_cash', name: 'Cash balance', created_at: now },
    { id: 'acct:usr_bob:hold', user_id: 'usr_bob', type: 'user_hold', name: 'Reserved', created_at: now },
  ],
  ledger_transactions: [
    { id: 'ltx_credit1', user_id: 'usr_alice', kind: 'test_credit', status: 'posted', reference: 'TC-ABC', description: 'Money added', metadata: '{"test":true,"amountCents":10000}', idempotency_key: 'usr_alice:seed-1', reverses_id: null, created_by: null, created_at: now },
    { id: 'ltx_transfer1', user_id: 'usr_alice', kind: 'transfer', status: 'posted', reference: 'TR-XYZ', description: 'lunch', metadata: '{"from_tag":"alice","to_tag":"bob","note":"lunch"}', idempotency_key: 'usr_alice:tr-1', reverses_id: null, created_by: null, created_at: now },
  ],
  ledger_entries: [
    { id: 1, transaction_id: 'ltx_credit1', account_id: 'acct:usr_alice:cash', amount_cents: 10000, created_at: now },
    { id: 2, transaction_id: 'ltx_credit1', account_id: 'platform:clearing', amount_cents: -10000, created_at: now },
    { id: 3, transaction_id: 'ltx_transfer1', account_id: 'acct:usr_alice:cash', amount_cents: -1500, created_at: now },
    { id: 4, transaction_id: 'ltx_transfer1', account_id: 'acct:usr_bob:cash', amount_cents: 1500, created_at: now },
  ],
  deposits: [{ id: 'dep_1', user_id: 'usr_alice', amount_cents: 500, reference: 'DEP-1', status: 'canceled', provider: 'stripe', provider_ref: null, provider_payment_ref: null, checkout_url: null, idempotency_key: null, failure_reason: 'Canceled by user', created_at: now, updated_at: now, credited_at: null }],
  withdrawals: [{ id: 'wd_1', user_id: 'usr_alice', amount_cents: 100, reference: 'WR-1', status: 'cancelled', destination_label: 'Internal withdrawal request', payment_method_id: null, provider: 'internal_request', provider_ref: null, idempotency_key: 'wd-k', failure_reason: 'Cancelled by user', ledger_tx_id: 'ltx_x', created_at: now, updated_at: now, completed_at: null, reversed_at: null }],
  withdrawal_events: [{ id: 1, withdrawal_id: 'wd_1', status: 'pending', message: 'Submitted', created_at: now }],
  transfer_requests: [],
  payment_methods: [],
  notifications: [{ id: 'ntf_1', user_id: 'usr_alice', kind: 'account', title: 'Welcome', body: 'Hello', read: 0, created_at: now }],
  account_controls: [{ user_id: 'usr_alice', locked: 0, lock_reason: null, outgoing_enabled: 1, incoming_enabled: 1, card_frozen: 0, updated_at: now }],
  preferences: [{ user_id: 'usr_alice', push_notifications: 1, face_id: 0, online_payments: 1, contactless: 1, round_ups: 0, privacy_public_profile: 1, updated_at: now }],
  support_conversations: [],
  support_messages: [],
  admin_audit_logs: [],
  security_events: [{ id: 'sec_1', user_id: 'usr_alice', kind: 'login', detail: 'Signed in', ip: '1.2.3.4', created_at: now }],
  sandbox_accounts: [{ user_id: 'usr_alice', cash_cents: 100000, updated_at: now }],
  sandbox_holdings: [],
  sandbox_orders: [],
  market_cache: [{ key: 'btc:price', value: '{"priceUsd":50000,"priceCents":5000000,"change24hPct":1.2}', updated_at: 1767000000000, expires_at: 1767000060000 }],
  app_events: [{ id: 1, user_id: 'usr_alice', kind: 'test_credit', created_at: now }],
  webhook_events: [],
  card_profiles: [{ id: 'card_1', user_id: 'usr_alice', display_name: 'My Card', network: 'Visa', cardholder_name: 'Alice One', masked_number: '•••• 1234', expiry_month: 12, expiry_year: 2030, appearance: 'default', is_default: 1, created_at: now, updated_at: now }],
  simulated_transactions: [],
  transaction_test_settings: [],
  portal_account_states: [],
  test_wallet_balances: [],
};

// ---------- mock Cloudflare D1 + Supabase ----------
const store = {};
const S = (name) => (store[name] ||= []);
const authUsers = [];

function matchFilters(row, filters) {
  for (const [key, expr] of filters) {
    const value = row[key];
    if (expr.startsWith('eq.')) {
      if (String(value) !== decodeURIComponent(expr.slice(3))) return false;
    } else if (expr.startsWith('neq.')) {
      if (String(value) === decodeURIComponent(expr.slice(4))) return false;
    } else if (expr.startsWith('in.(')) {
      const list = expr.slice(4, -1).split(',').map((v) => decodeURIComponent(v).replace(/^"|"$/g, ''));
      if (!list.includes(String(value))) return false;
    } else if (expr === 'is.null') {
      if (value !== null && value !== undefined) return false;
    }
  }
  return true;
}

function balance(uid) {
  const cash = S('accounts').find((a) => a.user_id === uid && a.type === 'user_cash');
  const hold = S('accounts').find((a) => a.user_id === uid && a.type === 'user_hold');
  const posted = new Set(S('ledger_transactions').filter((t) => t.status === 'posted').map((t) => t.id));
  const sum = (acctId) => S('ledger_entries').filter((e) => e.account_id === acctId && posted.has(e.transaction_id)).reduce((s, e) => s + Number(e.amount_cents), 0);
  return { availableCents: cash ? sum(cash.id) : 0, holdCents: hold ? sum(hold.id) : 0, pendingCents: 0, sandboxCashCents: 0 };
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

  // Cloudflare D1 HTTP API
  if (path.startsWith('/client/v4/accounts/') && path.endsWith('/query')) {
    const sql = body?.sql || '';
    const m = sql.match(/^SELECT \* FROM (\w+) ORDER BY rowid LIMIT (\d+) OFFSET (\d+)$/);
    if (!m) return send(400, { success: false, errors: [{ message: 'unsupported mock query' }] });
    const rows = (d1[m[1]] || []).slice(Number(m[3]), Number(m[3]) + Number(m[2]));
    return send(200, { success: true, result: [{ results: rows }] });
  }

  // Supabase Auth admin
  if (path === '/auth/v1/admin/users' && req.method === 'POST') {
    const id = randomUUID();
    authUsers.push({ id, email: body.email });
    return send(200, { id, email: body.email });
  }

  // Supabase RPC
  if (path === '/rest/v1/rpc/wallet_balance' && req.method === 'POST') {
    return send(200, balance(body.p_user));
  }

  // Supabase PostgREST (only the filters the migration scripts use)
  if (path.startsWith('/rest/v1/')) {
    const table = path.slice('/rest/v1/'.length);
    if (req.method === 'HEAD') {
      return send(200, undefined, { 'content-range': `0-0/${S(table).length}` });
    }
    if (req.method === 'GET') {
      const reserved = new Set(['select', 'order', 'limit', 'on_conflict']);
      const filters = [...url.searchParams.entries()].filter(([k]) => !reserved.has(k));
      return send(200, S(table).filter((row) => matchFilters(row, filters)).map((row) => ({ ...row })));
    }
    if (req.method === 'POST') {
      for (const row of Array.isArray(body) ? body : [body]) S(table).push({ ...row });
      return send(201);
    }
    if (req.method === 'PATCH') {
      const reserved = new Set(['select', 'order', 'limit', 'on_conflict']);
      const filters = [...url.searchParams.entries()].filter(([k]) => !reserved.has(k));
      for (const row of S(table).filter((r) => matchFilters(r, filters))) Object.assign(row, body || {});
      return send(204);
    }
    if (req.method === 'DELETE') {
      const reserved = new Set(['select', 'order', 'limit', 'on_conflict']);
      const filters = [...url.searchParams.entries()].filter(([k]) => !reserved.has(k));
      S(table).splice(0, S(table).length, ...S(table).filter((r) => !matchFilters(r, filters)));
      return send(204);
    }
  }
  send(404, { error: `mock: no route ${req.method} ${path}` });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  CLOUDFLARE_ACCOUNT_ID: 'acc_test',
  CLOUDFLARE_D1_DATABASE_ID: 'db_test',
  CLOUDFLARE_API_TOKEN: 'cf_test_token',
  CLOUDFLARE_API_BASE: `${base}/client/v4`,
  SUPABASE_URL: base,
  SUPABASE_SERVICE_ROLE_KEY: 'service_test_key',
  SUPABASE_ANON_KEY: 'anon_test_key',
  BACKEND_APP_ORIGIN: 'https://app.example',
};

const backupDir = join(root, 'backup');
const before = existsSync(backupDir) ? readdirSync(backupDir) : [];
let passed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) passed += 1;
  else {
    failures.push(`${name}${detail ? ` -> ${detail}` : ''}`);
    console.error(`FAIL ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function run(script, args = []) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [join(here, script), ...args], { env, encoding: 'utf8', timeout: 60000 });
    return { code: 0, stdout: String(stdout || ''), stderr: String(stderr || '') };
  } catch (error) {
    return { code: error.code || 1, stdout: String(error.stdout || ''), stderr: String(error.stderr || '') };
  }
}

try {
  // 1. Export from mock D1.
  const exportRes = await run('export-d1.mjs');
  const exportOut = exportRes.stdout + exportRes.stderr;
  check('export script prints backup path', exportRes.code === 0 && /Backup saved:/.test(exportOut), exportOut.slice(-200));
  const after = readdirSync(backupDir);
  const newFiles = after.filter((f) => !before.includes(f) && f.startsWith('d1-export-'));
  check('export creates a backup JSON file', newFiles.length === 1, JSON.stringify(after));
  const backupFile = join(backupDir, newFiles[0]);
  const backupData = JSON.parse(readFileSync(backupFile, 'utf8'));
  check('backup contains all tables and counts', backupData.counts.users === 2 && backupData.counts.ledger_entries === 4 && backupData.tables.sessions.length === 1);

  // 2. Import into mock Supabase.
  const importRes = await run('import-supabase.mjs', [backupFile]);
  const importOut = importRes.stdout + importRes.stderr;
  check('import script completes', importRes.code === 0 && /Import finished/.test(importOut), importOut.slice(-200));
  check('two Supabase Auth users created', authUsers.length === 2);
  check('import creates profiles linked to legacy ids', S('profiles').length === 2 && S('profiles').every((p) => p.legacy_user_id && /^[0-9a-f-]{36}$/.test(p.id)));
  const aliceProfile = S('profiles').find((p) => p.legacy_user_id === 'usr_alice');
  check('profile role/status migrated', S('profiles').some((p) => p.legacy_user_id === 'usr_bob' && p.role === 'admin') && aliceProfile.status === 'active');
  check('accounts remapped to Supabase user ids', S('accounts').filter((a) => a.user_id).every((a) => a.user_id === aliceProfile.id || /^[0-9a-f-]{36}$/.test(a.user_id)));
  check('legacy account ids preserved', S('accounts').some((a) => a.id === 'acct:usr_alice:cash'));
  check('ledger entries imported without D1 identity ids', S('ledger_entries').length === 4 && S('ledger_entries').every((e) => !('id' in e)));
  check('ledger metadata converted to object', S('ledger_transactions').every((t) => typeof t.metadata === 'object') && S('market_cache')[0].value.priceCents === 5000000);
  check('integer flags converted to booleans', S('account_controls')[0].locked === false && S('preferences')[0].push_notifications === true);
  check('notifications imported', S('notifications').length === 1 && S('notifications')[0].user_id === aliceProfile.id);
  check('sessions are not imported', S('sessions').length === 0);
  check('passwords are not copied into Supabase metadata', !JSON.stringify(S('profiles')).includes('pbkdf2') && !JSON.stringify(authUsers).includes('pbkdf2'));
  check('withdrawals and deposits imported with owner mapping', S('withdrawals')[0].user_id === aliceProfile.id && S('deposits')[0].user_id === aliceProfile.id);

  // 3. Verify migration against the backup.
  const verifyRes = await run('verify-migration.mjs', [backupFile]);
  const verifyOut = verifyRes.stdout + verifyRes.stderr;
  check('verify script passes', verifyRes.code === 0 && /VERIFICATION PASSED/.test(verifyOut), verifyOut.slice(-400));

  // 4. Tampering is detected (balance mismatch and missing row).
  const removed = S('ledger_entries').pop();
  const failedVerify = await run('verify-migration.mjs', [backupFile]);
  check('verify script fails when a ledger entry is missing', failedVerify.code !== 0, (failedVerify.stdout + failedVerify.stderr).slice(-200));
  if (removed) S('ledger_entries').push(removed);

  // 5. Import refuses to run on a non-empty target (duplicate protection).
  const secondRes = await run('import-supabase.mjs', [backupFile]);
  const secondOut = secondRes.stdout + secondRes.stderr;
  check('second import is blocked to prevent duplicates', secondRes.code !== 0 && /already has/.test(secondOut), secondOut.slice(-300));

  // cleanup generated backup and map files
  for (const f of readdirSync(backupDir)) {
    if (!before.includes(f) && (f.startsWith('d1-export-') || f.startsWith('migration-map-'))) rmSync(join(backupDir, f), { force: true });
  }
} catch (error) {
  failures.push(`test crashed: ${error.message}`);
  console.error(error);
}

server.close();
console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
