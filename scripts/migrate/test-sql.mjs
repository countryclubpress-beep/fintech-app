// Runs the Supabase SQL migrations on an in-memory PostgreSQL (PGlite) and
// checks the security and wallet rules. This does NOT need a live Supabase
// project. It simulates Supabase's auth schema, roles and auth.uid().
//
// Usage: node scripts/migrate/test-sql.mjs

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', '..', 'supabase', 'migrations');

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
  } else {
    failures.push(`${name}${detail ? ` -> ${detail}` : ''}`);
    console.error(`FAIL: ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

const db = new PGlite();

// Minimal Supabase environment for local SQL tests.
await db.exec(`
  create schema if not exists auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    raw_user_meta_data jsonb default '{}'::jsonb,
    created_at timestamptz default now()
  );
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  do $$ begin
    create role anon nologin;
  exception when duplicate_object then null; end $$;
  do $$ begin
    create role authenticated nologin;
  exception when duplicate_object then null; end $$;
  do $$ begin
    create role service_role nologin bypassrls;
  exception when duplicate_object then null; end $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
`);

const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
for (const file of files) {
  const sql = readFileSync(join(migrationsDir, file), 'utf8');
  await db.exec(sql);
  console.log(`applied ${file}`);
}

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

const setAuth = async (userId) => {
  await db.exec('reset role;');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId || '']);
  if (userId) await db.exec('set role authenticated;');
};
const asService = async () => {
  await db.exec('reset role; set role service_role;');
};
const asSuper = async () => {
  await db.exec('reset role;');
};
const expectError = async (sql, params, label) => {
  try {
    await db.query(sql, params);
    check(label, false, 'no error was raised');
  } catch (error) {
    check(label, true);
    return String(error.message || error);
  }
};

// ---- seed users through the auth trigger ---------------------------------
const userA = (await one("insert into auth.users (email, raw_user_meta_data) values ('alice@example.com', '{\"full_name\":\"Alice\",\"cashtag\":\"alice\"}') returning id")).id;
const userB = (await one("insert into auth.users (email, raw_user_meta_data) values ('bob@example.com', '{\"full_name\":\"Bob\",\"cashtag\":\"bob\"}') returning id")).id;
const userC = (await one("insert into auth.users (email, raw_user_meta_data) values ('carol@example.com', '{\"full_name\":\"Carol\"}') returning id")).id;

await asSuper();
const profileCount = Number((await one('select count(*) as n from public.profiles')).n);
check('trigger creates one profile per auth user', profileCount === 3, `got ${profileCount}`);
const accountsA = (await db.query('select id, type from public.accounts where user_id = $1 order by type', [userA])).rows;
check('trigger creates cash and hold accounts', accountsA.length === 2, JSON.stringify(accountsA));
const carolTag = (await one('select cashtag from public.profiles where id = $1', [userC])).cashtag;
check('cashtag generated from name', carolTag === 'carol', carolTag);

// ---- RLS: users only see their own data ----------------------------------
await setAuth(userA);
const visibleProfiles = (await db.query('select id from public.profiles')).rows;
check('RLS: user sees only own profile row', visibleProfiles.length === 1 && visibleProfiles[0].id === userA, JSON.stringify(visibleProfiles));
const visibleAccounts = (await db.query('select id from public.accounts')).rows;
check('RLS: user sees only own accounts', visibleAccounts.length === 2, `got ${visibleAccounts.length}`);
const directory = (await db.query('select cashtag from public.public_profiles order by cashtag')).rows.map((r) => r.cashtag);
check('public_profiles view lists active users', directory.join(',') === 'alice,bob,carol', directory.join(','));

await expectError("update public.profiles set role = 'admin' where id = $1", [userA], 'RLS: user cannot promote own role');
await expectError("update public.profiles set status = 'active' where id = $1", [userA], 'RLS: user cannot directly change status column');
await expectError("insert into public.ledger_entries (transaction_id, account_id, amount_cents) values ('x', 'y', 100)", [], 'RLS: user cannot insert ledger entries');
await expectError("insert into public.accounts (id, user_id, type, name) values ('acct:evil', $1, 'user_cash', 'Evil')", [userA], 'RLS: user cannot create ledger accounts');
await expectError('select public.wallet_balance($1)', [userB], 'RLS: wallet_balance not callable by users');
await expectError("select public.wallet_transfer($1, 'bob', 100)", [userA], 'RLS: wallet_transfer not callable by users');
await expectError("select public.admin_list_users('')", [], 'RLS: admin functions not callable by users');

const ownUpdate = await db.query("update public.profiles set full_name = 'Alice A' where id = $1 returning id", [userA]);
check('RLS: user can update own profile fields', ownUpdate.rows.length === 1);
await setAuth(userA);
const notifForeign = await db.query("update public.notifications set read = true where user_id = $1 returning id", [userB]);
check('RLS: user cannot update another user notifications', notifForeign.rows.length === 0, `updated ${notifForeign.rows.length}`);
const otherLock = await (async () => {
  await db.query("update public.account_controls set locked = true where user_id = $1", [userB]);
  return db.query('select locked from public.account_controls where user_id = $1', [userB]);
})();
check('RLS: user cannot lock another user account', otherLock.rows.length === 0, JSON.stringify(otherLock.rows));

// ---- Wallet engine (service_role) ----------------------------------------
await asService();
const bal0 = await one('select public.wallet_balance($1) as b', [userA]);
check('new user starts with $0 cash and $1,000 sandbox', bal0.b.availableCents === 0 && bal0.b.sandboxCashCents === 100000, JSON.stringify(bal0.b));

const empty = await one("select public.wallet_transfer($1, 'bob', 500, 'lunch', 'key-1') as r", [userA]);
check('transfer from empty account is rejected', empty.r.ok === false && empty.r.code === 'insufficient_funds' && empty.r.status === 400, JSON.stringify(empty.r));
const balEmpty = (await one('select public.wallet_balance($1) as b', [userA])).b;
check('failed transfer does not change balances', balEmpty.availableCents === 0, JSON.stringify(balEmpty));
// Give Alice money, then test the real flow.
const credit = await one('select public.wallet_test_credit($1, 10000, $2) as r', [userA, 'credit-1']);
check('test credit succeeds', credit.r.ok === true && credit.r.duplicate === false, JSON.stringify(credit.r));
const creditDup = await one('select public.wallet_test_credit($1, 10000, $2) as r', [userA, 'credit-1']);
check('test credit idempotent', creditDup.r.duplicate === true && creditDup.r.transactionId === credit.r.transactionId, JSON.stringify(creditDup.r));

const t2 = await one("select public.wallet_transfer($1, 'bob', 500, 'lunch', 'key-2') as r", [userA]);
check('funded transfer succeeds', t2.r.ok === true && t2.r.duplicate === false && t2.r.amountCents === 500 && t2.r.to.cashtag === 'bob', JSON.stringify(t2.r));
const t2dup = await one("select public.wallet_transfer($1, 'bob', 500, 'lunch', 'key-2') as r", [userA]);
check('duplicate transfer is not processed twice', t2dup.r.duplicate === true && t2dup.r.transactionId === t2.r.transactionId);

const balA2 = (await one('select public.wallet_balance($1) as b', [userA])).b;
const balB2 = (await one('select public.wallet_balance($1) as b', [userB])).b;
check('balances after credit and transfer', balA2.availableCents === 9500 && balB2.availableCents === 500, `A=${balA2.availableCents} B=${balB2.availableCents}`);

const tooMuch = await one("select public.wallet_transfer($1, 'bob', 999999, '', 'key-3') as r", [userA]);
check('insufficient funds rejected', tooMuch.r.ok === false && tooMuch.r.code === 'insufficient_funds' && tooMuch.r.status === 400, JSON.stringify(tooMuch.r));
const noUser = await one("select public.wallet_transfer($1, 'nobody', 100, '', 'key-4') as r", [userA]);
check('unknown recipient rejected', noUser.r.code === 'recipient_not_found', JSON.stringify(noUser.r));
const selfTx = await one("select public.wallet_transfer($1, 'alice', 100, '', 'key-5') as r", [userA]);
check('self transfer rejected', selfTx.r.code === 'self_transfer', JSON.stringify(selfTx.r));

// Ledger integrity: every posted transaction must sum to zero.
const unbalanced = await one(`
  select count(*)::int as n from (
    select t.id, sum(e.amount_cents) as total
    from public.ledger_transactions t join public.ledger_entries e on e.transaction_id = t.id
    group by t.id having sum(e.amount_cents) <> 0
  ) x`);
check('all ledger transactions balance to zero', unbalanced.n === 0, `unbalanced=${unbalanced.n}`);

// Withdrawal request + cancel.
const wd = await one('select public.wallet_withdrawal_request($1, 2000, $2) as r', [userA, 'wd-key-1']);
check('internal withdrawal request created', wd.r.ok === true && wd.r.withdrawal.status === 'pending' && wd.r.withdrawal.provider === 'internal_request', JSON.stringify(wd.r));
const wdDup = await one('select public.wallet_withdrawal_request($1, 2000, $2) as r', [userA, 'wd-key-1']);
check('duplicate withdrawal request returns same record', wdDup.r.duplicate === true && wdDup.r.withdrawal.id === wd.r.withdrawal.id);
const balHold = (await one('select public.wallet_balance($1) as b', [userA])).b;
check('withdrawal request moves funds to hold', balHold.availableCents === 7500 && balHold.holdCents === 2000, JSON.stringify(balHold));
const cancel = await one('select public.wallet_cancel_withdrawal($1, $2) as r', [userA, wd.r.withdrawal.id]);
check('cancel releases hold', cancel.r.ok === true && cancel.r.withdrawal.status === 'cancelled', JSON.stringify(cancel.r));
const balBack = (await one('select public.wallet_balance($1) as b', [userA])).b;
check('balance restored after cancel', balBack.availableCents === 9500 && balBack.holdCents === 0, JSON.stringify(balBack));
const cancel2 = await one('select public.wallet_cancel_withdrawal($1, $2) as r', [userA, wd.r.withdrawal.id]);
check('second cancel rejected', cancel2.r.ok === false && cancel2.r.code === 'not_pending' && cancel2.r.status === 409, JSON.stringify(cancel2.r));
const wdTooBig = await one('select public.wallet_withdrawal_request($1, 999999, $2) as r', [userA, 'wd-key-2']);
check('over-withdrawal rejected', wdTooBig.r.code === 'insufficient_funds', JSON.stringify(wdTooBig.r));
const cancelForeign = await one('select public.wallet_cancel_withdrawal($1, $2) as r', [userB, wd.r.withdrawal.id]);
check('cannot cancel another user withdrawal', cancelForeign.r.code === 'not_found', JSON.stringify(cancelForeign.r));

// Controls: locked account cannot move money.
await db.query('update public.account_controls set locked = true where user_id = $1', [userA]);
const lockedTx = await one("select public.wallet_transfer($1, 'bob', 100, '', 'key-6') as r", [userA]);
check('locked account cannot send', lockedTx.r.code === 'account_locked', JSON.stringify(lockedTx.r));
await db.query('update public.account_controls set locked = false where user_id = $1', [userA]);

// Request payment flow.
const reqRow = await one("insert into public.transfer_requests (id, requester_id, payer_id, amount_cents, note) values ('req_1', $1, $2, 300, 'coffee') returning id", [userB, userA]);
const paid = await one("select public.wallet_transfer($1, 'bob', 300, 'coffee', 'key-7', 'req_1') as r", [userA]);
const reqAfter = await one("select status, ledger_tx_id from public.transfer_requests where id = 'req_1'");
check('paying a request marks it paid', paid.r.ok === true && reqAfter.status === 'paid' && reqAfter.ledger_tx_id === paid.r.transactionId, JSON.stringify(reqAfter));

// Sandbox trading.
const buy = await one("select public.wallet_sandbox_trade($1, 'BTC', 'buy', 10000, 5000000) as r", [userA]);
check('sandbox buy succeeds', buy.r.ok === true && buy.r.units === 0.002, JSON.stringify(buy.r));
const sell = await one("select public.wallet_sandbox_trade($1, 'BTC', 'sell', 5000, 5000000) as r", [userA]);
check('sandbox sell succeeds', sell.r.ok === true && sell.r.units === 0.001, JSON.stringify(sell.r));
const sellAll = await one("select public.wallet_sandbox_trade($1, 'BTC', 'sell', 999999, 5000000) as r", [userA]);
check('sandbox sell-all closes position', sellAll.r.ok === true && sellAll.r.units === 0.001, JSON.stringify(sellAll.r));
const noHold = await one("select public.wallet_sandbox_trade($1, 'BTC', 'sell', 100, 5000000) as r", [userA]);
check('sandbox sell without holding rejected', noHold.r.code === 'no_holding', JSON.stringify(noHold.r));

// ---- Admin RPC ------------------------------------------------------------
await db.query("update public.profiles set role = 'admin' where id = $1", [userC]);
const nonAdminAdj = await one("select public.wallet_admin_adjustment($1, $2, 100, 'test reason', 'ADJ-NO') as r", [userA, userB]);
check('non-admin cannot adjust balances', nonAdminAdj.r.code === 'forbidden', JSON.stringify(nonAdminAdj.r));
const adj = await one("select public.wallet_admin_adjustment($1, $2, 300, 'goodwill', 'ADJ-1') as r", [userC, userA]);
check('admin adjustment succeeds', adj.r.ok === true && adj.r.amountCents === 300, JSON.stringify(adj.r));
const adjDup = await one("select public.wallet_admin_adjustment($1, $2, 300, 'goodwill', 'ADJ-1') as r", [userC, userA]);
check('duplicate adjustment reference rejected', adjDup.r.code === 'reference_exists' && adjDup.r.status === 409, JSON.stringify(adjDup.r));
const overview = (await one('select public.admin_overview() as o')).o;
check('admin overview counts users', overview.users === 3 && overview.ledgerTransactions >= 1, JSON.stringify(overview));
const usersList = (await one("select public.admin_list_users('') as l")).l;
check('admin user list has balances', usersList.length === 3 && usersList.some((u) => u.id === userA && u.availableCents === 9500), JSON.stringify(usersList.map((u) => [u.cashtag, u.availableCents])));
const txList = (await one("select public.admin_transactions('', '', '') as l")).l;
check('admin transaction list populated', txList.length >= 4, `got ${txList.length}`);

// ---- RLS isolation after activity ---------------------------------------
await setAuth(userA);
const myTx = (await one('select public.wallet_list_transactions($1) as r', [userA]).catch(() => ({ r: null }))).r;
check('wallet_list_transactions still blocked for authenticated', myTx === null);
const visibleTxRows = (await db.query('select id, user_id from public.ledger_transactions')).rows;
check('RLS: Alice sees shared transfer and own transactions only', visibleTxRows.every((t) => t.user_id === userA || t.id === t2.r.transactionId || t.id === t2dup.r.transactionId || t.id === paid.r.transactionId), JSON.stringify(visibleTxRows.map((t) => t.user_id)));

await setAuth(userB);
const bobTx = (await db.query('select id from public.ledger_transactions')).rows.map((r) => r.id);
check('RLS: Bob sees the shared transfer he received', bobTx.includes(t2.r.transactionId) && bobTx.includes(paid.r.transactionId));
const bobEntries = (await db.query('select account_id from public.ledger_entries')).rows;
const bobAccounts = (await db.query('select id from public.accounts')).rows.map((r) => r.id);
check('RLS: Bob sees only entries for his own accounts', bobEntries.every((e) => bobAccounts.includes(e.account_id)), JSON.stringify(bobEntries));

// ---- Account deletion cascades ------------------------------------------
await asSuper();
const aliceBefore = (await one('select public.wallet_balance($1) as b', [userA])).b;
await db.query('delete from auth.users where id = $1', [userB]);
const bobLeft = Number((await one('select count(*)::int as n from public.profiles where id = $1', [userB])).n);
check('deleting auth user removes profile', bobLeft === 0);
const bobEntriesLeft = Number((await one('select count(*)::int as n from public.ledger_entries e join public.accounts a on a.id = e.account_id where a.user_id = $1', [userB])).n);
check('deleting auth user removes their ledger accounts/entries', bobEntriesLeft === 0, `left ${bobEntriesLeft}`);
const aliceAfter = (await one('select public.wallet_balance($1) as b', [userA])).b;
check('deleting another user does not change Alice balance', aliceAfter.availableCents === aliceBefore.availableCents, `${aliceBefore.availableCents} -> ${aliceAfter.availableCents}`);

await db.close();

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length > 0) {
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
