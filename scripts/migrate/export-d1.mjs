// Export every table from the Cloudflare D1 database to a JSON backup.
// The D1 database is only READ (SELECT). Nothing is changed or deleted.
//
// Required environment variables (Cloudflare dashboard -> API Tokens / D1):
//   CLOUDFLARE_ACCOUNT_ID       Cloudflare account id
//   CLOUDFLARE_D1_DATABASE_ID   D1 database id (the production database)
//   CLOUDFLARE_API_TOKEN        API token with "D1: Read" permission
//
// Usage: node scripts/migrate/export-d1.mjs
// Output: backup/d1-export-<timestamp>.json

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1_TABLES, requireEnv } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN } = requireEnv([
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_D1_DATABASE_ID',
  'CLOUDFLARE_API_TOKEN',
]);

const PAGE = 1000;

const apiBase = (process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');

async function d1Query(sql) {
  const url = `${apiBase}/accounts/${CLOUDFLARE_ACCOUNT_ID}/d1/database/${CLOUDFLARE_D1_DATABASE_ID}/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sql }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(`D1 query failed (${res.status}): ${data?.errors?.[0]?.message || 'unknown error'}`);
  }
  return data.result?.[0]?.results || [];
}

async function exportTable(table) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const batch = await d1Query(`SELECT * FROM ${table} ORDER BY rowid LIMIT ${PAGE} OFFSET ${offset}`);
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

const exportData = { exportedAt: new Date().toISOString(), source: 'cloudflare-d1', tables: {}, counts: {} };

for (const table of D1_TABLES) {
  try {
    const rows = await exportTable(table);
    exportData.tables[table] = rows;
    exportData.counts[table] = rows.length;
    console.log(`${table.padEnd(28)} ${rows.length}`);
  } catch (error) {
    console.error(`Failed to export ${table}: ${error.message}`);
    process.exit(1);
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = join(root, 'backup');
mkdirSync(dir, { recursive: true });
const file = join(dir, `d1-export-${stamp}.json`);
writeFileSync(file, JSON.stringify(exportData, null, 1));
console.log(`\nBackup saved: ${file}`);
console.log('Keep this file private. It is excluded from git by .gitignore.');
