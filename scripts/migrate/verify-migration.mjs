// Verify a Supabase migration against the D1 JSON backup BEFORE any traffic switch.
// Checks: record counts, user mapping, wallet balances, ledger balance and
// transaction relationships.
//
// Required environment variables:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//
// Usage: node scripts/migrate/verify-migration.mjs backup/d1-export-XXXX.json

import { readFileSync } from 'node:fs';
import { IMPORT_ORDER, USER_FIELDS, countRows, requireEnv, rest } from './lib.mjs';

const backupPath = process.argv[2];
if (!backupPath) {
  console.error('Usage: node scripts/migrate/verify-migration.mjs <backup.json>');
  process.exit(1);
}
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = requireEnv(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
const T = backup.tables || {};

const problems = [];
const lines = [];
const fail = (msg) => {
  problems.push(msg);
  lines.push(`FAIL  ${msg}`);
};
const pass = (msg) => lines.push(`ok    ${msg}`);

function d1Balances() {
  const accounts = Object.fromEntries((T.accounts || []).map((a) => [a.id, a]));
  const txStatus = Object.fromEntries((T.ledger_transactions || []).map((t) => [t.id, t.status]));
  const byUser = {};
  for (const user of T.users || []) byUser[user.id] = { availableCents: 0, holdCents: 0 };
  for (const entry of T.ledger_entries || []) {
    const acct = accounts[entry.account_id];
    if (!acct || !acct.user_id) continue;
    if (txStatus[entry.transaction_id] !== 'posted') continue;
    const bucket = (byUser[acct.user_id] ||= { availableCents: 0, holdCents: 0 });
    if (acct.type === 'user_cash') bucket.availableCents += Number(entry.amount_cents) || 0;
    if (acct.type === 'user_hold') bucket.holdCents += Number(entry.amount_cents) || 0;
  }
  return byUser;
}

async function main() {
  // ---- 1. Users and profile mapping -------------------------------------
  const profiles = (await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, 'profiles?select=id,legacy_user_id,email,cashtag,role,status')) || [];
  const mappedByLegacy = Object.fromEntries(profiles.filter((p) => p.legacy_user_id).map((p) => [p.legacy_user_id, p]));
  for (const user of T.users || []) {
    const match = mappedByLegacy[user.id];
    if (!match) {
      fail(`user ${user.email} (${user.id}) has no Supabase profile with legacy_user_id`);
      continue;
    }
    if (match.email !== String(user.email).toLowerCase()) fail(`email mismatch for ${user.email}: ${match.email}`);
    const d1Profile = (T.profiles || []).find((p) => p.user_id === user.id);
    if (d1Profile && match.cashtag !== d1Profile.cashtag) fail(`cashtag mismatch for ${user.email}: ${match.cashtag} != ${d1Profile.cashtag}`);
  }
  if (profiles.length !== (T.users || []).length) {
    fail(`profile count ${profiles.length} != D1 user count ${(T.users || []).length}`);
  } else {
    pass(`users/profiles: ${profiles.length} mapped`);
  }

  // ---- 2. Record counts --------------------------------------------------
  for (const table of IMPORT_ORDER) {
    const expected = (T[table] || []).length;
    const actual = await countRows(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, table);
    if (actual !== expected) fail(`table ${table}: Supabase has ${actual} rows, D1 backup has ${expected}`);
    else pass(`table ${table}: ${actual} rows`);
  }

  // ---- 3. Wallet balances ------------------------------------------------
  const d1 = d1Balances();
  for (const user of T.users || []) {
    const mapped = mappedByLegacy[user.id];
    if (!mapped) continue;
    const bal = await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, 'rpc/wallet_balance', { method: 'POST', body: { p_user: mapped.id } });
    const expected = d1[user.id] || { availableCents: 0, holdCents: 0 };
    if (Number(bal.availableCents) !== expected.availableCents) {
      fail(`available balance for ${user.email}: D1 ${expected.availableCents} != Supabase ${bal.availableCents}`);
    } else if (Number(bal.holdCents) !== expected.holdCents) {
      fail(`hold balance for ${user.email}: D1 ${expected.holdCents} != Supabase ${bal.holdCents}`);
    } else {
      pass(`balance ${user.email}: available ${bal.availableCents} cents, hold ${bal.holdCents} cents`);
    }
  }

  // ---- 4. Ledger consistency ---------------------------------------------
  const txRows = (await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, 'ledger_transactions?select=id,status')) || [];
  const txIds = new Set(txRows.map((t) => t.id));
  const entries = (await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, 'ledger_entries?select=id,transaction_id,account_id,amount_cents')) || [];
  const totals = new Map();
  let orphanEntries = 0;
  for (const entry of entries) {
    if (!txIds.has(entry.transaction_id)) orphanEntries += 1;
    totals.set(entry.transaction_id, (totals.get(entry.transaction_id) || 0) + Number(entry.amount_cents));
  }
  if (orphanEntries > 0) fail(`${orphanEntries} ledger entries have a missing transaction`);
  else pass('ledger: every entry belongs to an existing transaction');
  const unbalanced = [...totals.entries()].filter(([, total]) => total !== 0);
  if (unbalanced.length > 0) fail(`${unbalanced.length} ledger transaction(s) do not balance to zero`);
  else pass(`ledger: ${totals.size} transactions balance to zero`);

  const d1EntryCount = (T.ledger_entries || []).length;
  if (entries.length !== d1EntryCount) fail(`ledger entry count ${entries.length} != D1 ${d1EntryCount}`);
  const d1TxIds = new Set((T.ledger_transactions || []).map((t) => t.id));
  const missingTx = [...d1TxIds].filter((id) => !txIds.has(id));
  if (missingTx.length) fail(`${missingTx.length} D1 transactions are missing in Supabase`);

  // ---- 5. No legacy identifiers left in user columns ----------------------
  let legacyLeft = 0;
  for (const [table, fields] of Object.entries(USER_FIELDS)) {
    const rows = (await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `${table}?select=*`)) || [];
    for (const row of rows) {
      for (const field of fields) {
        if (typeof row[field] === 'string' && /^usr_/.test(row[field])) legacyLeft += 1;
      }
    }
  }
  if (legacyLeft > 0) fail(`${legacyLeft} legacy usr_ identifiers remain in user owner columns`);
  else pass('ownership: all user owner columns use Supabase Auth user ids');

  console.log(lines.join('\n'));
  console.log(`\n${problems.length === 0 ? 'VERIFICATION PASSED' : `VERIFICATION FAILED (${problems.length} problem(s))`}`);
  if (problems.length) process.exit(1);
}

main().catch((error) => {
  console.error(`Verification error: ${error.message}`);
  process.exit(1);
});
