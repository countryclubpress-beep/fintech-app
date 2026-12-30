# Backend audit (before the Supabase migration)

Date: 2026-12-29. Scope: the existing `wallet-demo` application in this workspace.
No files were changed during the audit.

## 1. Current architecture

| Part | Where | Notes |
| --- | --- | --- |
| Frontend | `src/` (React 18 + TypeScript + Vite) | Mobile-first fintech UI. Talks only to same-origin `/api/*` with cookie session `ca_session` (HttpOnly). Separate admin page at `/admin` uses `ca_admin_session`. |
| API server | `server/worker.js` (Cloudflare Worker, 2,776 lines) | One `fetch` handler. `/api/*` goes to `handleApi` / `handleAdmin`; all other paths go to static assets (`env.ASSETS`). |
| Database | Cloudflare D1 (`env.DB`, SQLite) | Schema created at boot from `server/schema.js`. No separate migration files existed. |
| Auth | Custom (in `server/worker.js` + `server/lib.js`) | PBKDF2-SHA256 password hashes (`pbkdf2$100000$salt$hash`), random session tokens stored hashed in `sessions`, HttpOnly cookies, separate admin cookie, login throttle after 10 failures, origin check. |
| Market data | `server/market.js` + `market_cache` table | CoinGecko public API, 60 s price cache, 5 min series cache, stale fallback. No API key. |
| Payments | None connected | `paymentProviderConfigured()` is `false`. `server/stripe.js` exists but is not called. Add Money uses `POST /api/test-credits` (`kind = test_credit`, simulated). Withdraw creates `provider = internal_request` requests that can be cancelled. |
| Email | None | No verification or password-recovery emails were sent by the old backend. |
| Deployment | Freebuff Sites (Worker + static assets) | `freebuff-sites-build/manifest.json` lists modules `worker.js, lib.js, schema.js, stripe.js, market.js` and `assetsDirectory: assets`. |

## 2. Environment variables (old backend)

| Name | Used by | Purpose |
| --- | --- | --- |
| `DB` (D1 binding) | `worker.js`, `lib.js`, `market.js` | The D1 database. Missing binding returns 503 `db_not_configured`. |
| `ASSETS` | `worker.js` | Static asset fetcher (platform binding). |
| `APP_ORIGIN` | `lib.js` | Extra allowed origins for write requests (comma list). |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | `worker.js` | Optional bootstrap of one `role = admin` user at first boot. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_API_BASE` | `stripe.js` | Not active (no provider configured). |

## 3. D1 tables and relationships (`server/schema.js`)

All money is integer cents. Balances are **derived** from `ledger_entries` (posted transactions only), never stored on a mutable column.

| Table | Key columns | Relationship / purpose |
| --- | --- | --- |
| `users` | `id` (usr_…), `email`, `password_hash`, `role`, `status`, `failed_login_count`, `locked_until`, `last_login_at` | Custom identity + authorization. |
| `profiles` | `user_id` PK → users, `full_name`, `cashtag` UNIQUE, `phone`, `avatar_color`, `avatar_url` | Public identity. |
| `sessions` | `token_hash` PK, `user_id`, `scope` (user/admin), `expires_at` | Cookie sessions. |
| `accounts` | `id` (`acct:<userId>:cash|hold`, `platform:*`), `user_id` nullable, `type` | Ledger accounts. Platform accounts have no user. |
| `ledger_transactions` | `id`, `user_id`, `kind`, `status`, `reference` UNIQUE, `metadata` JSON text, `idempotency_key` partial UNIQUE | One posted money movement. |
| `ledger_entries` | `id` autoincrement, `transaction_id`, `account_id`, `amount_cents` | Double entry; each transaction sums to zero. |
| `deposits` | `id`, `user_id`, `status`, `provider`, `UNIQUE(user_id, idempotency_key)` | External funding (provider not configured). |
| `withdrawals` | `id`, `user_id`, `status`, `provider`, `destination_label`, `ledger_tx_id`, `UNIQUE(user_id, idempotency_key)` | Internal withdrawal requests (`provider = internal_request`). |
| `withdrawal_events` | `withdrawal_id` → withdrawals, `status`, `message` | Status timeline. |
| `transfer_requests` | `requester_id`, `payer_id`, `amount_cents`, `status`, `ledger_tx_id` | Request/pay/decline/cancel. |
| `payment_methods` | `user_id`, `label`, `last4`, `frozen`, `is_default` | Masked bank records (no PAN/CVV/PIN). |
| `notifications` | `user_id`, `kind`, `title`, `body`, `read` | In-app notifications. |
| `account_controls` | `user_id` PK, `locked`, `outgoing_enabled`, `incoming_enabled`, `card_frozen` | Restrictions checked before money moves. |
| `preferences` | `user_id` PK, 6 boolean toggles | Profile preferences. |
| `support_conversations`, `support_messages` | `user_id` / `conversation_id` | Support chat. |
| `admin_audit_logs` | `admin_user_id`, action, target, details | Admin actions. |
| `security_events` | `user_id`, `kind`, `detail`, `ip` | Per-user activity log. |
| `sandbox_accounts`, `sandbox_holdings`, `sandbox_orders` | `user_id`, symbol, units, cents | Isolated play-money trading ($1,000 start). Never touches the real ledger. |
| `market_cache` | `key` PK, `value`, `updated_at`, `expires_at` (ms) | CoinGecko cache. |
| `app_events` | `id` autoincrement, `user_id` nullable, `kind` | Realtime SSE feed (`/api/events`). |
| `webhook_events` | `(provider, event_id)` PK | Provider idempotency (unused). |
| `card_profiles` | `user_id`, `masked_number` (last 4 only), expiry, appearance | Personal card display profiles. |
| `simulated_transactions` | `user_id`, `title`, `type`, `amount_cents`, `status` | Test records, separate from the real ledger. |
| `transaction_test_settings` | `user_id` PK, `default_outcome`, `decline_reason` | Personal test controls. |
| `portal_account_states` | `user_id` PK, `preview_state` | Personal preview control. |
| `test_wallet_balances` | `user_id` PK, `balance_cents` | Total of simulated credits. |

## 4. API routes (all under `/api/`)

**Public / auth:** `GET /health`; `POST /auth/register`, `/auth/login`, `/auth/logout`; `POST /admin/login`, `/admin/logout`.

**Signed-in user (cookie `ca_session`):**
`GET /summary`, `GET /auth/me`; `POST /auth/password`; `PATCH /profile`, `/preferences`, `/account/controls`; `POST /card/freeze`; `GET|POST /payment-methods`, `POST /payment-methods/:id/freeze`; `GET /contacts`; `POST /transfers`; `POST /requests`, `/requests/:id/{pay|decline|cancel}`; `POST /deposits`, `/deposits/:id/{reconcile|cancel}`; `POST /withdrawals`, `/withdrawals/:id/{reconcile|cancel}`; `POST /notifications/read-all`, `/notifications/:id/read`; `GET /market/bitcoin`; `POST /sandbox/trade`; `GET /support`, `POST /support/messages`, `POST /support/read`; `GET /security-events`; `GET /events` (SSE); `POST /test-credits`; `GET|PATCH /portal/account-state`; `GET|POST /portal/card-profiles`, `PATCH|DELETE /portal/card-profiles/:id`; `GET|POST /portal/simulated-transactions`, `POST /portal/simulated-transactions/generate`, `PATCH|DELETE /portal/simulated-transactions/:id`; `GET|PATCH /portal/test-settings`.

**Admin (cookie `ca_admin_session`, `role = admin`):**
`GET /admin/me`, `/admin/overview`, `/admin/users`, `/admin/users/:id`, `/admin/transactions`, `/admin/deposits`, `/admin/withdrawals`, `/admin/support`, `/admin/support/:userId/messages` (GET/POST), `/admin/audit-logs`, `/admin/security-events`; `POST /admin/users/:id/restrictions`, `/admin/users/:id/adjustments`, `/admin/users/:id/methods/:methodId/freeze`.

Frontend call sites: `src/store.tsx` (user API), `src/flows/AccountPortalFlow.tsx` (personal portal), `src/admin/AdminApp.tsx` (admin dashboard).

## 5. Business logic that must be preserved

- **Transfers** (`performTransfer`): validate sender/recipient/controls/amount → idempotency key → atomic D1 batch (transaction + debit entry guarded by balance + credit entry) → optional request update → notifications/events. Notes are stored only; they never change processing.
- **Withdrawals**: with no payout provider, `POST /api/withdrawals` creates a `withdrawal_hold` ledger transaction (cash → hold) and a `withdrawals` row with `provider = 'internal_request'`, `status = 'pending'`. `POST /api/withdrawals/:id/cancel` reverses the hold, sets `cancelled`, adds events/notifications. Statuses: `pending`, `processing`, `completed`, `failed`, `cancelled`, `reversed`.
- **Add Money**: `POST /api/test-credits` posts a balanced `test_credit` transaction (cash +, platform clearing −), a `simulated_transactions` row (`test_deposit`), updates `test_wallet_balances`, and sends a notification that says the money is simulated.
- **Account Administration** is per user inside Profile (`AccountPortalFlow`), 8 tabs: Overview, Account settings, Cards, Transactions, Generator, Status, Security, Activity logs. Test records (`simulated_transactions`) are stored separately from real ledger transactions.
- **Bitcoin market**: CoinGecko only; 503 with honest UI fallback when rate-limited; no BTC purchase provider.
- **Realtime**: `/api/events` SSE stream backed by `app_events`; frontend uses it to refresh `/api/summary`.

## 6. Existing data (checked through the live APIs on 2026-12-29)

The D1 database is **not empty**. Known records:

**Production (`https://wallet-demo-ostjgl.freebuff.site`)**
- User `auditprod@example.com` (id `usr_d00abea42c404130a92d0d6f2579ecc3`), profile "Audit Prod" `$auditprod`, role `user`, status `active`, created 2026-12-29T21:13:24Z.
- Available balance: $10.00 (1000 cents); hold $0.00; sandbox cash $1,000.00.
- 1 ledger transaction (test credit), 1 withdrawal request (status `cancelled`, provider `internal_request`), 3 notifications, 0 deposits, 0 linked banks.

**Preview (`https://wallet-demo-ostjgl-preview.freebuff.site`)**
- `testuser1@example.com`, `audituser2@example.com` (test accounts from earlier QA), with ledger transfers/test credits and cancelled internal withdrawal requests. Preview and production use separate D1 databases.

Other production rows (for example users created earlier, support messages, admin logs) cannot be listed through the public API. The export script reads **all** tables directly, so nothing is lost.

## 7. Cloudflare D1 dependencies

- `env.DB.prepare()/batch()/first()/all()/run()` with SQLite syntax (`?` placeholders, `INSERT OR IGNORE`, `SELECT ... WHERE` guards, `ON CONFLICT`).
- `server/market.js` reads/writes `market_cache` in D1.
- `ensureSchema()` runs `server/schema.js` at boot (DDL) and drops an incompatible empty `users` table.
- `ensureAdminFromEnv()` writes D1.
- `tests`/scripts from the old code were not present.
- No D1 access exists anywhere else in the project (frontend uses HTTP only).

## 8. Auth migration finding

Old password hashes are `pbkdf2$100000$<hex salt>$<hex hash>` (custom PBKDF2-SHA256 format). Supabase Auth does not accept this format. Plaintext passwords are not available and must not be copied. Therefore existing users are migrated to Supabase Auth with a confirmed email and **no password**, and use the Supabase password-recovery flow to set a new password. No account is discarded. The old D1 backend stays available as a rollback path until the switch is approved.
