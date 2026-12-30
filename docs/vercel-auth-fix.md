# Vercel login fix — root cause and deployment notes

Date: 2026-12-30

## 1. Root cause

Login showed `[object Object]` because of two separate faults.

### A. Vercel configuration (primary cause of the login failure)

The repository contains a Vite frontend and a Cloudflare Worker backend
(`server/worker.js`, with `fetch(request, env, ctx)` and `env.ASSETS` / `env.DB`
bindings). It had **no Vercel API route** (`api/` directory) and **no
`vercel.json`**. Vercel therefore deploys only the static Vite build. A request
to `POST /api/auth/login` never reaches the existing auth backend.

Vercel answers an unmatched API route with a platform JSON error:

```json
{ "error": { "code": "not_found", "message": "Not Found" } }
```

Verified with curl against Vercel: HTTP 404, `content-type:
application/json`, body `{"error":{"code":"not_found","message":"Not Found"}}`.

### B. Client error formatting (cause of the unreadable text)

In `src/api.ts`, the response parser did this:

```ts
throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
```

`data.error` from Vercel is an **object**, not a string. `new Error(object)`
converts the object to the text `"[object Object]"`. `errorMessage()` returned
that text, and `SignIn.tsx` displayed it.

So the exact source of the displayed string is `src/api.ts` (the `ApiError`
message), and the trigger is Vercel's platform 404 because no API backend was
deployed with the frontend.

### Backend in use

- The backend supports two modes inside `server/worker.js`:
  - **Supabase** (primary): selected when `BACKEND_MODE=supabase` or when
    `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are
    present. Supabase Auth is the identity source; wallet and ledger work run
    through the SQL functions in `supabase/migrations/`.
  - **Cloudflare D1** (legacy/rollback): selected only when
    `BACKEND_MODE=d1`; needs a Cloudflare D1 binding (`env.DB`).
- The Freebuff preview deployment was verified as Supabase:
  `GET /api/health` returns `"backend":"supabase"`, and a wrong-password
  `POST /api/auth/login` returns HTTP 401 with
  `{"error":"Email or password is incorrect.","code":"invalid_credentials"}`.
- **On Vercel, D1 cannot be used** because Vercel does not provide a D1 binding.
  Vercel production must use the Supabase backend with the environment variables
  listed below.
- The Vercel project settings and environment variables are not visible from
  this workspace; the Vercel URL and values must be set in the Vercel dashboard.

## 2. Fault location

| Layer | Fault |
| --- | --- |
| Vercel configuration | **Primary.** No `/api` function or rewrite existed, so `/api/*` returned a platform 404. Production env vars also cannot reach the backend until the function exists. |
| Application code | **Secondary.** `src/api.ts` assumed `error` is always a string and turned an error object into `[object Object]`. |
| Backend | **Not faulty.** The same Worker/Supabase code works on the preview deployment. No backend auth logic, cookies, or database was changed. |

## 3. Changes made

1. **`src/api.ts`**
   - `readMessage()` extracts readable text from strings, nested error objects,
     arrays, `message`, `error_description`, `msg`, `detail`, etc.
   - Platform 404 with `{ error: { code: "not_found", message: "Not Found" } }`
     now shows: "The server could not find this API route (404). The backend may
     not be deployed on this server."
   - A 200 HTML response (for example an SPA fallback page instead of an API
     reply) now shows a readable "returned a web page instead of an API
     response" error instead of a raw JavaScript TypeError.
   - `errorMessage()` always returns a non-empty readable string and never
     `[object Object]`.
2. **`api/index.js`** (new)
   - Vercel Function with a `fetch` handler that receives every `/api/*`
     request for all HTTP methods and forwards it to the existing
     `worker.fetch(request, env, ctx)`.
   - Reads `BACKEND_MODE`, `APP_ORIGIN`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
     `SUPABASE_SERVICE_ROLE_KEY`, and optional Stripe/admin vars from
     `process.env`.
   - Defaults `BACKEND_MODE` to `supabase` (Vercel has no D1 binding). Missing
     Supabase values return the Worker's readable 503
     `supabase_not_configured` JSON error.
   - Has its own readable JSON 500 fallback.
   - Note: a catch-all file named `api/[...path].js` matched only one path
     segment on Vercel (nested paths such as `/api/auth/login` returned the
     platform 404), so the function uses the documented `api/index.js` entry
     with a rewrite from `/api/:path*`.
3. **`vercel.json`** (new)
   - Rewrites `/api/:path*` to `/api` so every API path reaches `api/index.js`.
   - Rewrites `/reset-password`, `/auth/callback`, `/admin` and `/admin/:path*`
     to `/index.html`, because `App.tsx` reads those paths on the client and
     Vercel serves static files only.
4. **`.env.example`**
   - Same variable names, grouped into required Supabase/Vercel settings and
     optional sections. No values.

No UI, routes, cookies, auth rules, ledger logic, Supabase migrations, or data
were changed.

## 4. Environment variables for Vercel production

| Variable | Required | Notes |
| --- | --- | --- |
| `BACKEND_MODE` | Yes (recommended) | Set to `supabase`. The Vercel function also defaults to `supabase` when this is empty. |
| `SUPABASE_URL` | **Yes** | Project URL, `https://<project-ref>.supabase.co`. |
| `SUPABASE_ANON_KEY` | **Yes** | Supabase anon/publishable key (used by the server for Auth calls). |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | Server-only secret. Never prefix it with `VITE_`. |
| `APP_ORIGIN` | Recommended | Exact production origin, for example `https://fintech-app-<name>.vercel.app`, no trailing slash. Used for email redirect links and the origin allowlist. If unset, the request origin is used. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_API_BASE` | No | Payment provider is disabled in this phase. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | No | Legacy D1 backend bootstrap only. Not used on Vercel. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_BASE`, `BACKEND_APP_ORIGIN` | No | Migration/export scripts only. Not needed at runtime on Vercel. |
| `DB` (D1 binding) | No | Cloudflare binding, not usable on Vercel. |

`.env.example` already listed every name used by the code. The gap was that no
Vercel function existed to read them, and the values must be added in the
Vercel project settings for the **Production** environment (add them to Preview
too if preview deployments should work).

Also in Supabase Dashboard → Authentication → URL Configuration, add the Vercel
domain to Site URL / Redirect URLs (`https://<domain>/reset-password` and
`https://<domain>/auth/callback`) so verification and reset emails return to the
Vercel app. Password login itself works without this.

## 5. Verification plan

1. `npm run build` passes.
2. Client formatting test: mock 404 `{error:{code:"not_found",message:"Not Found"}}`,
   401 `{error:"Email or password is incorrect.",code:"invalid_credentials"}`,
   nested 500 error, and a 200 HTML page. Every result is readable and never
   contains `[object Object]`.
3. Function test with mocked Supabase HTTP responses:
   - Missing Supabase env → 503 `supabase_not_configured` JSON string error.
   - Wrong password (Supabase returns `invalid_credentials`) → 401
     `Email or password is incorrect.`
   - Correct password → 200 `{ ok: true, user, ... }` with `Set-Cookie`
     `ca_session` and `ca_refresh` (`HttpOnly; SameSite=Lax; Secure`).
4. `npm run test:backend` regression tests pass.
5. After the GitHub push triggers Vercel:
   - `GET https://<domain>/api/health` returns `"backend":"supabase"`.
   - `POST https://<domain>/api/auth/login` with wrong credentials returns 401
     `{"error":"Email or password is incorrect.","code":"invalid_credentials"}`
     (not a Vercel platform 404).
   - Sign in through the UI; the error text is readable if a request fails.
