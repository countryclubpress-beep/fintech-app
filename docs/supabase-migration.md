# Supabase backend migration

This document describes the Supabase backend added to the existing application and the exact steps to finish the switch. The existing UI, routes, and working features were kept. The old Cloudflare D1 backend is still in the code and still runs when Supabase is not configured.

## 1. Status

| Item | Status |
| --- | --- |
| Supabase client and server integration code | Done (`server/supabase.js`, `server/worker.js`) |
| SQL schema, RLS, atomic wallet functions, admin functions | Done (`supabase/migrations/`) |
| Existing D1 export / Supabase import / verification scripts | Done (`scripts/migrate/`) |
| Auth UI (forgot password, reset link page, email verification notice, delete account) | Done (`src/SignIn.tsx`, `src/ResetPassword.tsx`, `src/flows/AccountPortalFlow.tsx`) |
| Tests that do not need a live project | Done and passing (see section 9) |
| **Connection to your Supabase project** | **Connected and migrated (2026-12-30): project `xljyzrcnkvqobfllrhjs` (eu-west-1). 4 migrations applied; verified 27 tables, RLS on all, 27 policies, 0 anon grants, wallet/admin RPCs service-role only** |
| **Live verification** | **Passed locally (2026-12-30) with the real project**: login, session restore from refresh cookie, test credit + duplicate key, transfer + duplicate key, insufficient funds, withdrawal request/hold/cancel, profile update, password change (old password rejected), account deletion, RLS blocks (own profile only; role/ledger/wallet RPC writes denied 403), logout, bad-origin 403, unauth 401 |
| **Live data migration** | **Not run yet: needs Cloudflare D1 read token (`CLOUDFLARE_API_TOKEN`) and D1 ids. Supabase tables are empty (clean baseline), ready for import** |
| **Production traffic switch** | **Not done. Freebuff took the old `wallet-demo` site down (`site_taken_down`). A new site `wallet-demo-v2` (siteId `48258fd1-d38c-4e6e-b0f5-74802c911140`) was created; its preview is published at `https://wallet-demo-v2-25liin-preview.freebuff.site` with Supabase secrets and live-verified (`/api/health` -> `backend: supabase`, 401/403 checks, bundle served). Production `https://wallet-demo-v2-25liin.freebuff.site` is not published yet (needs user approval)** |
| **Registration without SMTP** | **Fixed (2026-12-30): `mailer_autoconfirm = true` in Supabase Auth, so signup returns a session immediately and does not send email. Live-verified on preview: register 201 + cookies, duplicate 409 `email_taken`, summary 200, login, delete account. `handleRegister` now maps `over_*_rate_limit` / 429 / `email_send_failed` to 429 `rate_limited` / 503 `email_unavailable`. When custom SMTP is configured, turn `mailer_autoconfirm` off to re-enable email verification. Password reset emails still need SMTP** |

No credential is invented or hard-coded. The old D1 database was not changed or deleted. Preview Worker secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BACKEND_MODE=supabase`) were set for `wallet-demo` preview, but they only apply once a deploy can run again. `APP_ORIGIN` is reserved by Sites and cannot be set as a custom secret; the Worker falls back to the request origin. Supabase Auth `site_url` is `https://wallet-demo-v2-25liin.freebuff.site`; allowlist covers the new preview and production origins and the old two origins.

## 2. Required configuration

Set these as **server-side secrets / environment variables on the Worker** (Freebuff Sites settings). Do not put the service role key in frontend code, in git, or in a public variable.

| Variable | Where | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Worker | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Worker | Publishable/anon key. Used only by the Worker to talk to Supabase Auth (sign-up, login, recovery). |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker secret only | Server-side database and admin access. Never sent to the browser. |
| `APP_ORIGIN` | Worker | Public app origin, e.g. `https://wallet-demo-ostjgl.freebuff.site`. Used for origin check and email redirect links. |
| `BACKEND_MODE` | Worker (optional) | `supabase` = force Supabase; `d1` = force old backend (rollback); unset = Supabase when all three Supabase values are set, otherwise D1. If `BACKEND_MODE=supabase` and a value is missing, the API returns 503 `supabase_not_configured` instead of silently using D1. |

Migration scripts (run locally, not on the Worker):

| Variable | Used by |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `import-supabase.mjs`, `verify-migration.mjs` |
| `SUPABASE_ANON_KEY` | optional, for `--send-recovery` emails |
| `BACKEND_APP_ORIGIN` | optional, redirect base for recovery emails |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN` (D1: Read) | `export-d1.mjs` |

## 3. What was built

### Database (`supabase/migrations/`)

Run in order with `supabase db push`, the Supabase SQL Editor, or `psql`:

1. `20261229000100_schema.sql` – 27 tables in `public`, all user data linked to `auth.users(id)` through `public.profiles(id)`.
   Tables: `profiles`, `accounts`, `ledger_transactions`, `ledger_entries`, `deposits`, `withdrawals`, `withdrawal_events`, `transfer_requests`, `payment_methods`, `notifications`, `account_controls`, `preferences`, `support_conversations`, `support_messages`, `admin_audit_logs`, `security_events`, `app_events`, `webhook_events`, `sandbox_accounts`, `sandbox_holdings`, `sandbox_orders`, `market_cache`, `simulated_transactions`, `transaction_test_settings`, `portal_account_states`, `test_wallet_balances` (+ view `public_profiles`).
   - `profiles.id` = `auth.users.id` (FK, cascade delete). `profiles.legacy_user_id` keeps the old D1 `usr_…` id.
   - `profiles.role` and `profiles.status` are the only source of authorization. They are not in editable auth metadata.
   - Trigger `on_auth_user_created` creates profile, cash + hold accounts, controls, preferences, sandbox ($1,000 play money), test settings, portal state and welcome notification for every new Supabase Auth user.
   - Existing D1 account ids (`acct:usr_…:cash`) are preserved; wallet functions look up accounts by `(user_id, type)`.
   - No `sessions` or password table: Supabase Auth replaces them.
2. `20261229000200_wallet_rpc.sql` – atomic, double-entry wallet functions, `SECURITY DEFINER` with fixed `search_path` and `EXECUTE` granted **only** to `service_role`:
   - `wallet_transfer(sender, cashtag, cents, note, idempotency_key, request_id)` – checks sender/recipient/controls, idempotency, balance lock, debits/credits in one transaction, updates requests, writes notifications/events. Notes are stored only.
   - `wallet_test_credit(user, cents, idempotency_key)` – internal Add Money; recorded as `test_credit` + simulated deposit; never claims a bank deposit.
   - `wallet_withdrawal_request(user, cents, idempotency_key)` – internal withdrawal request (`provider = internal_request`), moves funds cash → hold.
   - `wallet_cancel_withdrawal(user, withdrawal_id)` – releases hold atomically, status `cancelled`, events + notification.
   - `wallet_sandbox_trade(user, symbol, side, cents, price_cents)` – isolated sandbox trading.
   - `wallet_admin_adjustment(admin, user, cents, reason, reference)` – admin-only ledger adjustment with audit log.
   - Read helpers: `wallet_balance`, `wallet_list_transactions`, `withdrawal_list`, `withdrawal_json` (service role only).
3. `20261229000300_rls.sql` – **RLS enabled on all 27 tables**. Policies:
   - `profiles`: select/update own row only; column grants allow only `full_name, cashtag, phone, avatar_color, avatar_url, updated_at` (cannot change `role`, `status`, `email`, `legacy_user_id`). No insert/delete for users.
   - `accounts`: select own only.
   - `ledger_transactions`: select where `user_id = auth.uid()` or the user has an entry in the transaction (`tx_visible`).
   - `ledger_entries`: select where `owns_account(account_id)`.
   - `deposits`, `withdrawals`, `payment_methods`, `card_profiles`, `security_events`, `sandbox_*`, `simulated_transactions`, `transaction_test_settings`, `portal_account_states`, `test_wallet_balances`, `notifications`: select own only; `notifications` update own `read` only.
   - `withdrawal_events`: via own withdrawal; `transfer_requests`: requester or payer; `support_conversations`: own; `support_messages`: via own conversation.
   - `account_controls`, `preferences`: select/update own row only.
   - `admin_audit_logs`, `app_events`, `webhook_events`, `market_cache`: no user-facing policies (service role only).
   - `authenticated` has **no** insert/update/delete on ledger, balances, deposits, withdrawals, roles; sequences are revoked. Wallet RPCs are revoked from `anon`/`authenticated`.
   - View `public_profiles` exposes only `id, full_name, cashtag, avatar_color` for active users (contacts list).
4. `20261229000400_admin_rpc.sql` – support dashboard read helpers (`admin_overview`, `admin_list_users`, `admin_user_ledger`, `admin_transactions`), service role only.

### Worker backend (`server/supabase.js`, wired in `server/worker.js`)

- Same `/api/*` routes and response shapes as before, so the UI needs no second API layer. Every feature (user app, personal Account Administration, `/admin` support dashboard, support chat, SSE, Bitcoin market) uses Supabase when it is active.
- **Supabase Auth** is the identity source. Cookies `ca_session` (access token, short-lived) and `ca_refresh` (refresh token, 30 days) are HttpOnly + Secure + SameSite=Lax; admin cookies are separate (`ca_admin_session`, `ca_admin_refresh`). Tokens are validated with Supabase Auth on every request; expired access tokens are renewed with the refresh token and new cookies are returned.
- Endpoints added for the new auth features:
  - `POST /api/auth/forgot-password` → Supabase recovery email (redirect to `/reset-password`).
  - `POST /api/auth/resend-verification` → Supabase sign-up confirmation email.
  - `POST /api/auth/session` → exchanges an email-link code / `token_hash` / token pair for a cookie session.
  - `POST /api/auth/reset-password` → sets a new password for a recovery session, signs out other sessions, issues a fresh session.
  - `POST /api/auth/delete-account` → re-checks the password, deletes the Supabase Auth user (cascades profile + user data), clears cookies.
- Changed auth behavior:
  - `POST /api/auth/register`: creates the user with Supabase Auth. If email confirmation is enabled in the project, it returns `{ ok: true, needsEmailVerification: true, email }` and the UI shows "Check your email". If disabled, the user is signed in at once.
  - `POST /api/auth/login`: rejects unverified email with 403 `email_not_verified`; suspended accounts get 403.
  - `POST /api/auth/password`: verifies the current password with Supabase Auth, updates it, ends other sessions, issues a fresh session.
- Bitcoin market data stays CoinGecko-only, now cached in `market_cache` in Supabase; no new provider.
- Payment provider is still absent: Add Money uses test credits; Withdraw creates internal requests; no fake bank confirmations.

### Frontend changes (minimal)

- `src/SignIn.tsx`: "Forgot password?" mode, email-verification pending view with "Resend email".
- `src/ResetPassword.tsx` + route `/reset-password` in `src/App.tsx`: handles Supabase email links (recovery or verification), sets a new password, then continues to the app.
- `src/flows/AccountPortalFlow.tsx`: "Delete account" section in Security (password confirmation + browser confirm dialog).
- `src/store.tsx`: handles `needsEmailVerification` from registration and passes error codes for "verify your email" handling.
- Existing API calls, navigation, and all screens are otherwise unchanged.

### Migration scripts (`scripts/migrate/`)

| Script | Purpose |
| --- | --- |
| `export-d1.mjs` | Reads every D1 table through the Cloudflare D1 HTTP API (read-only) and writes `backup/d1-export-<timestamp>.json`. `backup/` is gitignored. |
| `import-supabase.mjs` | Creates a Supabase Auth user for each D1 user (confirmed email, **no password**, metadata marks `migrated_from_d1`), cleans trigger defaults, writes the migrated profile (with `legacy_user_id`), then imports all tables in FK order with id mapping. Refuses to run if target tables are not empty (prevents duplicates). Optional `--send-recovery` sends reset emails (needs SMTP in Supabase). |
| `verify-migration.mjs` | Compares D1 vs Supabase: user mapping (email, cashtag, legacy id), row counts for all 26 imported tables, per-user available/hold balances, ledger balance-to-zero and orphan entries, missing transactions, leftover legacy owner ids. Exits non-zero on any mismatch. |
| `lib.mjs` | Shared HTTP helpers, table lists, row mapping (user ids, booleans, JSON, identity ids). |
| `test-sql.mjs`, `test-worker.mjs`, `test-migration.mjs` | Local tests (see section 9). |

**Password handling:** old PBKDF2 hashes are not compatible with Supabase Auth and are not copied. Imported users keep all data and can sign in after setting a password via "Forgot password?" (or the recovery email sent with `--send-recovery`). Plaintext passwords are never stored or copied.

## 4. Exact steps to migrate and switch

1. Create/choose your Supabase project. Copy the Project URL, the anon (publishable) key, and the service role key from Project Settings → API. Keep the service role key private.
2. In Supabase → Authentication → URL Configuration, set the Site URL to your app origin and add `https://<your-origin>/reset-password` to Redirect URLs.
3. In Supabase → Authentication → Providers → Email, choose whether "Confirm email" is on. Either setting works: on = new users see "Check your email"; off = instant sign-in. Configure SMTP under Authentication → SMTP if you want real verification/recovery emails to be delivered.
4. Apply the SQL migrations (Supabase CLI `supabase link` + `supabase db push`, or paste the four files in order in the SQL Editor).
5. Export the existing D1 database (read-only):
   ```
   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_D1_DATABASE_ID=... CLOUDFLARE_API_TOKEN=... \
     node scripts/migrate/export-d1.mjs
   ```
   Keep the backup file safe. Do not delete the D1 database.
6. Import into Supabase:
   ```
   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... BACKEND_APP_ORIGIN=https://your-origin \
     node scripts/migrate/import-supabase.mjs backup/d1-export-<timestamp>.json
   ```
   Add `--send-recovery` to email existing users a password reset link (requires SMTP).
7. Verify before switching:
   ```
   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
     node scripts/migrate/verify-migration.mjs backup/d1-export-<timestamp>.json
   ```
   All checks must print `ok` and end with `VERIFICATION PASSED`.
8. Set the Worker secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_ORIGIN`). Deploy the app with `server/supabase.js` included in the Worker modules (`freebuff-sites-build/manifest.json` already lists it).
   - To test on preview first: deploy preview with the Supabase secrets; `BACKEND_MODE` unset activates Supabase automatically once the three Supabase values exist.
   - To roll back instantly: set `BACKEND_MODE=d1` (the D1 database and old code are untouched).
9. Test on preview: register, verify email, login, refresh, logout, forgot password, reset password, session restore, transfers between two accounts, duplicate key, insufficient funds, withdrawal request + cancel, Account Administration, profile update, `/admin`.
10. After you approve, point production at Supabase (set `BACKEND_MODE=supabase` or the three secrets) and redeploy. Old users use "Forgot password?" the first time to set a password. Existing sessions are invalidated by design (new auth system).

## 5. Final report

1. **Supabase connection status:** Connected through the native integration. Project `xljyzrcnkvqobfllrhjs` (eu-west-1, Postgres 17) migrated and live-tested locally on 2026-12-30.
2. **Supabase project URL:** `https://xljyzrcnkvqobfllrhjs.supabase.co`.
3. **Database tables created/migrated:** All 27 tables listed in section 3 plus `public_profiles` view and 4 migration files in `supabase/migrations/`.
4. **Authentication features implemented:** Supabase Auth registration, email/password login, logout, persistent sessions with automatic refresh, session restore after refresh, password recovery (`/reset-password` + forgot password), email verification + resend, password change, account deletion, protected routes (401 → Sign in screen), suspended-account handling, separate admin role check. Every user has a Supabase Auth UUID; all records link through `profiles.id`.
5. **RLS policies created:** Section 3, file `20261229000300_rls.sql`; RLS on every table; own-row reads, narrow self-service updates, no user writes to money/roles; wallet RPCs service-role only.
6. **Existing data migration status:** Not run yet (needs credentials). Scripts are written and tested against mocks. Known D1 data (production `auditprod@example.com` with $10.00 and 1 cancelled internal withdrawal; preview test users) is preserved by the export/import design.
7. **Features tested locally:** See section 9. Live testing on preview/production is still required after credentials are provided.
8. **Remaining problems / limits:**
   - No live Supabase project available, so the real connection, RLS behavior in Supabase, and live migration are **not yet verified**.
   - Existing users need a password reset after migration (old PBKDF2 hashes are incompatible by design).
   - Email verification/recovery emails need SMTP configured in Supabase; without SMTP the links are generated but not delivered.
   - No payment/payout provider: Add Money stays internal test credit; Withdraw stays internal request; no external bank transfer claims.
   - CoinGecko rate limit (503) remains external; UI keeps its sample-data fallback.
   - Account deletion removes the user's rows; historical counterpart entries of a deleted sender remain on the recipient's own ledger account (their balance is unaffected).
   - The global `/admin` dashboard is still present and now works on Supabase too; Account Administration stays personal inside Profile.
9. **Environment variables to configure:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (Worker secrets), `APP_ORIGIN`; optional `BACKEND_MODE`. For migration: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN`.
10. **Steps to switch production:** Section 4, steps 1–10. Do not switch production until `verify-migration.mjs` passes and you approve.

## 6. Local tests (no live project needed)

```
node scripts/migrate/test-sql.mjs        # 55 checks: schema, trigger, RLS, wallet RPCs, admin RPCs, deletion cascade (real PostgreSQL via PGlite)
node scripts/migrate/test-worker.mjs     # 76 checks: Worker API contracts for auth, wallet, portal, admin against Supabase Auth/REST mock
node scripts/migrate/test-migration.mjs  # 19 checks: export -> import -> verify against D1/Supabase mocks
npm run build                            # TypeScript + Vite production build
```

Latest run: all passed. These checks do not replace testing against your live Supabase project.
