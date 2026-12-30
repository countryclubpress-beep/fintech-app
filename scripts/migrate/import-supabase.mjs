// Import a D1 JSON backup into Supabase (Auth users + PostgreSQL tables).
//
// Required environment variables:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY   (server only; never put this in frontend code)
//   BACKEND_APP_ORIGIN          optional, e.g. https://your-app.example (for links)
//
// Usage:
//   node scripts/migrate/import-supabase.mjs backup/d1-export-XXXX.json [--send-recovery]
//
// Auth migration:
//   The old D1 passwords use a custom PBKDF2 format. Supabase Auth does not
//   accept those hashes, so they are NOT copied. Each user is created in
//   Supabase Auth with a confirmed email and NO password. The user then sets a
//   new password through the "Forgot password?" link (or the --send-recovery
//   flag sends the recovery email when SMTP is configured in Supabase).

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IMPORT_ORDER,
  countRows,
  gotrueAdmin,
  gotrueAnon,
  insertRows,
  mapRow,
  requireEnv,
  rest,
} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const backupPath = process.argv[2];
const sendRecovery = process.argv.includes('--send-recovery');

if (!backupPath) {
  console.error('Usage: node scripts/migrate/import-supabase.mjs <backup.json> [--send-recovery]');
  process.exit(1);
}

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BACKEND_APP_ORIGIN, SUPABASE_ANON_KEY } = requireEnv([
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
]);
const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
if (!backup.tables || !Array.isArray(backup.tables.users)) {
  console.error('Backup file has an unexpected format.');
  process.exit(1);
}
const T = backup.tables;

async function findProfileByLegacy(legacyId) {
  const rows = await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `profiles?legacy_user_id=eq.${encodeURIComponent(legacyId)}&select=id`);
  return Array.isArray(rows) && rows[0] ? rows[0].id : null;
}

async function run() {
  // Safety check: target tables must be empty before the first import so rows
  // cannot be duplicated. Profiles are matched by legacy_user_id.
  console.log('Checking target tables...');
  for (const table of IMPORT_ORDER) {
    const count = await countRows(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, table);
    if (count > 0) {
      throw new Error(
        `Target table public.${table} already has ${count} rows. ` +
          'Import only runs on empty tables to prevent duplicates. Restore a fresh Supabase project or clear the migrated tables first.',
      );
    }
  }

  // 1) Create or match Supabase Auth users.
  const idMap = {};
  const users = T.users || [];
  const profiles = T.profiles || [];
  const profileByUser = Object.fromEntries(profiles.map((p) => [p.user_id, p]));
  console.log(`Migrating ${users.length} users to Supabase Auth...`);

  for (const user of users) {
    const profile = profileByUser[user.id] || {};
    let newId = await findProfileByLegacy(user.id);
    if (!newId) {
      const created = await gotrueAdmin(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, 'admin/users', {
        method: 'POST',
        body: {
          email: user.email,
          email_confirm: true,
          user_metadata: {
            full_name: profile.full_name || user.email,
            cashtag: profile.cashtag || undefined,
            migrated_from_d1: true,
          },
          app_metadata: { migrated_from_d1: true },
        },
      });
      newId = created?.id || created?.user?.id;
      if (!newId) throw new Error(`Supabase Auth did not return an id for ${user.email}`);
    }
    idMap[user.id] = newId;

    // Remove rows created by the sign-up trigger so the D1 rows replace them cleanly.
    for (const table of [
      'notifications',
      'ledger_entries',
      'accounts',
      'withdrawal_events',
      'withdrawals',
      'deposits',
      'transfer_requests',
      'payment_methods',
      'sandbox_holdings',
      'sandbox_orders',
      'sandbox_accounts',
      'card_profiles',
      'simulated_transactions',
      'support_messages',
      'support_conversations',
      'security_events',
      'test_wallet_balances',
      'transaction_test_settings',
      'portal_account_states',
      'preferences',
      'account_controls',
      'app_events',
      'ledger_transactions',
    ]) {
      try {
        await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `${table}?user_id=eq.${newId}`, { method: 'DELETE', prefer: 'return=minimal' });
      } catch {
        /* table/column combination may not apply */
      }
    }
    // Some tables use a different user column.
    for (const [table, col] of [
      ['transfer_requests', 'requester_id'],
      ['transfer_requests', 'payer_id'],
    ]) {
      try {
        await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `${table}?${col}=eq.${newId}`, { method: 'DELETE', prefer: 'return=minimal' });
      } catch {
        /* ignore */
      }
    }
    try {
      await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `ledger_transactions?user_id=eq.${newId}`, { method: 'DELETE', prefer: 'return=minimal' });
    } catch {
      /* ignore */
    }

    // Write the migrated profile fields (identity link + legacy data).
    const profileRow = {
      id: newId,
      legacy_user_id: user.id,
      email: String(user.email || '').toLowerCase(),
      role: user.role === 'admin' ? 'admin' : 'user',
      status: user.status === 'suspended' ? 'suspended' : 'active',
      full_name: profile.full_name || user.email || 'User',
      cashtag: profile.cashtag || `user${String(user.id).slice(-6).replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
      phone: profile.phone || '',
      avatar_color: profile.avatar_color || '#00A86B',
      avatar_url: profile.avatar_url || null,
      last_login_at: user.last_login_at || null,
      password_reset_required: true,
      created_at: user.created_at || new Date().toISOString(),
      updated_at: user.updated_at || new Date().toISOString(),
    };
    const existing = await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `profiles?id=eq.${newId}&select=id`);
    if (Array.isArray(existing) && existing.length) {
      await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, `profiles?id=eq.${newId}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: profileRow,
      });
    } else {
      await rest(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, 'profiles', {
        method: 'POST',
        prefer: 'return=minimal',
        body: profileRow,
      });
    }
    console.log(`  ${user.email} -> ${newId}`);
  }

  // 1b) Any profile rows in D1 for users that are missing from `users` are reported, not dropped silently.
  const orphanProfiles = profiles.filter((p) => !idMap[p.user_id]);
  if (orphanProfiles.length) {
    console.warn(`WARNING: ${orphanProfiles.length} D1 profile row(s) have no matching user row and were not imported.`);
  }

  // 2) Import every table in foreign-key order.
  const counts = {};
  for (const table of IMPORT_ORDER) {
    const rows = T[table] || [];
    const mapped = rows.map((row) => mapRow(table, row, idMap));
    if (mapped.length) await insertRows(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, table, mapped);
    counts[table] = mapped.length;
    console.log(`${table.padEnd(28)} ${mapped.length}`);
  }

  // 3) Save the id map for verification and support.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join(root, 'backup');
  mkdirSync(dir, { recursive: true });
  const mapFile = join(dir, `migration-map-${stamp}.json`);
  writeFileSync(mapFile, JSON.stringify({ createdAt: new Date().toISOString(), idMap }, null, 1));
  console.log(`\nUser id map saved: ${mapFile}`);

  // 4) Optional recovery emails (needs SMTP configured in Supabase Auth).
  if (sendRecovery) {
    const anonKey = SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY;
    const redirect = BACKEND_APP_ORIGIN ? `${BACKEND_APP_ORIGIN.replace(/\/+$/, '')}/reset-password` : undefined;
    let sent = 0;
    for (const user of users) {
      try {
        const path = redirect ? `recover?redirect_to=${encodeURIComponent(redirect)}` : 'recover';
        await gotrueAnon(SUPABASE_URL, anonKey, path, { method: 'POST', body: { email: user.email } });
        sent += 1;
      } catch (error) {
        console.warn(`  recovery email failed for ${user.email}: ${error.message}`);
      }
    }
    console.log(`Recovery emails requested: ${sent}/${users.length}`);
  } else {
    console.log('Existing users have no password yet. They must use "Forgot password?" to set one');
    console.log('(or re-run this import with --send-recovery after SMTP is configured in Supabase).');
  }

  console.log('\nImport finished. Run scripts/migrate/verify-migration.mjs next.');
}

run().catch((error) => {
  console.error(`\nImport failed: ${error.message}`);
  process.exit(1);
});
