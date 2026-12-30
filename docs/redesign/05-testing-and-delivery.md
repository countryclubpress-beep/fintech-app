# 05 — Responsive Testing, Functional Testing and Delivery Status

Date: 2026-12-30
Project: Cash App–inspired redesign of the existing wallet app.
Preview (only deployed target): `https://wallet-demo-v2-25liin-preview.freebuff.site`
Production `https://wallet-demo-v2-25liin.freebuff.site`: **not published** (no approval requested/given).

## 1. Build status

| Item | Result |
| --- | --- |
| Command | `npm run build` (`tsc --noEmit && vite build`) |
| Result | **PASS**, exit 0 |
| Output | `dist/assets/index-Bl9h_622.css` (117.27 kB, gzip 21.55 kB), `dist/assets/index-DMmnxOYk.js` (364.11 kB, gzip 104.04 kB), Inter woff2 files |
| Deploy bundle | `dist/.` copied to `freebuff-sites-build/assets/`, `server/*.js` to `freebuff-sites-build/` (manifest `freebuff-sites-build/manifest.json`) |
| Dependencies | None added. Existing React 18, Vite 5, TypeScript 5.6, lucide-react, qrcode.react, `@fontsource-variable/inter` |
| Git | No commits made (all files remain uncommitted/untracked) |

Backend checks from earlier project work (before this UI pass): `npm run test:backend`
reported 55 SQL checks, 76 Worker checks and 19 migration checks passing. They were **not
re-run after the final UI-only CSS/TSX edits**; the only shared type change is adding
`'declined'` to the transaction status union, which `tsc --noEmit` accepted.

## 2. Deployment status

| Item | Value |
| --- | --- |
| Site | `wallet-demo-v2-25liin` (siteId `48258fd1-d38c-4e6e-b0f5-74802c911140`) |
| Environment | `preview` |
| Final deploy | requestId `ui-redesign-preview-20261230-c3`, state `succeeded`, completed 2026-12-30T01:28:22Z |
| Earlier deploys | `…-a1` (v1), `…-b2` (v2) both succeeded and were replaced by the same preview URL |
| Health | `GET /api/health` → `{"ok":true,"service":"cash-app-clone","backend":"supabase",…,"provider":{"name":"none","deposits":false,"withdrawals":false}}` |
| Root | `GET /` → HTTP 200 |
| Production | Not deployed/published |

## 3. Functional testing (Playwright on the deployed preview, 390 × 844)

All actions below were run against the live preview with a real Supabase-backed test
account and peer. Results are what the browser and API returned.

### 3.1 Pay keypad and payment

| Check | Observed result |
| --- | --- |
| Open Pay from nav | Green screen opens, amount `$0` |
| Type `1 . 2 3 4` | `$1.23` (decimal accepted, extra digit after 2 decimals ignored) |
| Backspace once | `$1.2` |
| Press `.` again | Stays `$1.2` (no second decimal) |
| Clear and type `1 . 0 0` | `$11.00` when raw already held `1` (after two deletes left `$1`); shows raw state is preserved, no data loss |
| Max integer digits | Typing `12345678` gives `$1,234,567` (7-digit cap enforced by existing logic) |
| Decimal on max | `$1,234,567.99` |
| Tap Pay without recipient | Recipient picker opens (`.recipient-flow` present) |
| Choose contact Jordan | Chip `To Jordan R.`; amount preserved |
| Balance over available amount | Tap Pay shows toast `Not enough cash for this payment.`; no review sheet opens |
| Tap Pay with valid amount ($11.00) | Review sheet shows `Pay $11.00 to Jordan Rivera`; `/api/summary` transaction count and balance are **unchanged before confirm** |
| Confirm in sheet | Success screen `You sent $11.00 to Jordan Rivera` appears; `/api/summary` transaction count increases by 1 |
| Done | Returns to the app |

Note: the exact balance delta was not captured reliably because the test read the wrong
summary field (returned `null`); the ledger effect was verified by the transaction count
(+1) and by the success screen only appearing after the confirm request resolved.

### 3.2 Get paid (request)

| Check | Observed result |
| --- | --- |
| Pay screen, recipient Jordan, amount `$2.00`, tap `Get paid` | Review sheet `Request $2.00 from Jordan Rivera` |
| Confirm request | Success screen `You requested $2.00 from Jordan Rivera`; summary transfer-request count +1 |
| Pay screen, no recipient, tap `Get paid` with `$0` | Toast `Enter an amount first.`; no request created |
| Activity `Get paid` shortcut | Opens the existing QR receive screen (`final-getpaid-qr.png`: QR code, `$ameliaqa9336`, Scan a code, Share payment link); Escape returns to Activity |

### 3.3 Virtual card

| Check | Observed result |
| --- | --- |
| Home card chip with saved profile | Shows `•• 7122` after creating a card profile (last four `7122`) via `/api/portal/card-profiles` (HTTP 201) |
| Open Virtual card from Home card | Card screen opens with `Virtual card`, `Preview` badge, preview card |
| Card digits shown | `•••• •••• •••• 7122` (last group visible, rest masked) |
| Eye toggle hide | All four groups become dots (`••••` ×4); toggle again restores |
| Copy control | Toast `Card preview details copied.` |
| Sliders tool | Opens shared sheet titled `Card information`; close button closes sheet and stays on card |
| Freeze tool | Card shows `Card frozen` overlay (`v3-card-frozen.png`); control label becomes `Unfreeze card` |
| Unfreeze | After the store's API round-trip, label returns to `Freeze card` and overlay clears |
| Promo tile | Opens existing flow titled `Withdraw` |
| No card profile fallback | All dots with no last-four leak (verified in v1/v2 before profile creation) |

### 3.4 Activity, Home, secondary screens

| Check | Observed result |
| --- | --- |
| Activity list | Real rows sorted newest first: `Jordan Rivera — Sent to $jordanqa482448 — $11.00`, `Jordan Rivera — Coffee — $5.00`, `Money added — Demo wallet credit — +$30.00`; heading `This month` |
| Filter button | Opens sheet `Filters` with type chips (All, Sent, Received, Card, Investing), Status, Date, Reset, Done |
| Receipt row tap | Opens transaction receipt sheet (`v2-receipt-sheet.png`) |
| Home | Shows `Cash balance •• 9735`, real balance, eye toggle, `Add money`, `Withdraw`, Green status, Bitcoin/Stocks/Accounts applets |
| Profile | Opens from avatar; Cash tile opens Cashier; Account Administration row opens the Account Portal |
| Cashier | Opens and renders recent activity, balance actions (`v2-cashier.png`) |
| Invest | Opens from Bitcoin applet; shows sample-price notice when live market data is unavailable (`v2-invest.png`) |
| Search | Opens from Home search button and returns results (`v2-search.png`) |
| Account Portal | Opens with all 8 existing tabs; Cards, Transactions, Generator, Status, Security, Activity logs preserved (`v2-portal.png`); API card-profile create tested |
| Profile → Preferences | Push notification and Face ID toggles still render and are wired to existing store (not re-exercised this pass) |

### 3.5 Console and network

- One console error was recorded on preview: `Failed to load resource: the server responded
  with a status of 503`. The Invest screen displayed its existing "live market data is not
  available — sample price" notice at the same time, so the 503 is attributed to the market
  data request (CoinGecko through the backend/proxy), not to the redesign. No other console
  errors were seen on Home, Pay, Virtual card, Activity, Profile, Cashier, Search, receipts
  or Account Portal.

## 4. Responsive testing results

Measured with Playwright at each viewport on the deployed preview. Screenshots are in
`screenshots/responsive/` (`375/430/768/1280-home.png`, `375/430-pay.png`,
`430-activity.png`, `430-card.png`, `375-pay-over-balance.png`, `1280-desktop-frame.png`).
The phone-frame screenshots (`.phone`, 424 × 884 with 46 px status bar) are in
`screenshots/after/frame-*.png`.

| Viewport | Home | Pay | Virtual card | Activity |
| --- | --- | --- | --- | --- |
| **375 × 812** | No horizontal overflow; nav inside (288 px, bottom within viewport); balance font 56 px, no overflow; label row fits | Amount inside viewport; amount 82 px; keys 108 × 62 px; no key/action/nav overlap; nav inside | Card inside (345 × 236); tools ≥ 44 px; title fits | No overflow; nav inside; amount/heading/people row inside |
| **390 × 844** | No overflow; nav inside (288 px); balance 64 px, no overflow; Add money 162 × 58 px | Amount inside; amount 98 px; keys 113 × 66 px; no overlap; nav inside | Card inside (360 × 246); tools touchable; title inside | No overflow; nav inside; rows render |
| **402 × 874** | No overflow; nav inside (288 px); amount 64 px; no overflow | Same as 390 (113 × 66 keys, no overlap) | Card 372 × 247, inside | No overflow; nav inside |
| **430 × 932** | No overflow; nav inside (288 px); amount 64 px | No overflow; keys 113 × 66; no overlap | Card 400 × 248, inside; tools touchable | No overflow; nav inside; 3 real rows |
| **768 × 1024 (tablet)** | Phone frame centred; no overflow; nav inside | Frame width 422; amount 98 px; keys 113 × 66; no overlap | Card 392 × 247, inside | No overflow; nav inside |
| **1280 × 900 (desktop)** | Centred 424 px phone frame in dark page with intro panel; frame-home captured; no overflow | No overflow; keys 113 × 66; no overlap | Card 392 × 247, inside | No overflow; nav inside |

Notes:
- On the first 375 px script pass the Home metrics were read before the app had finished
  loading (nav width returned 0); a dedicated reload at 375 px returned `navW: 288`,
  `amountFont: 56px`, `amountOverflow: false`, `labelFits: true`, `navInside: true`,
  `overflowX: false`.
- Touch targets: nav 288 × 52 px pill with 80 × 52 px buttons; keypad keys ≥ 108 × 62 px;
  card tools ≥ 56 px circles; action pills 52–58 px tall.
- Safe areas: mobile note area and bottom nav use `--safe-top`/`--safe-bottom` tokens from
  the existing base layer; wide viewports show the simulated status bar inside the frame.
- Keyboard appearance was not tested on a real iOS device (no device available in this
  environment); inputs on light screens keep the existing form styles.

## 5. Test data and cleanup

- Test accounts used for the audit and QA (created for this redesign work only):
  - `uiqa.before.1798592359203@example.com` (Amelia L Woolard, cashtag `ameliaqa9336`)
  - `uiqa.peer.482448@example.com` (Jordan Rivera, cashtag `jordanqa482448`)
- Both were deleted from `auth.users` on the Supabase project after testing (`DELETE 2 rows`).
- Post-cleanup read-only verification:
  `auth_users: 1`, `uiqa_users: 0`, `profiles: 1`, `card_profiles: 0`,
  `transfer_requests: 0`, `payment_methods: 0`, `simulated_tx: 1` (owner baseline),
  `ledger_tx: 5`, `ledger_entries: 5`, `accounts: 5`, `notifications: 2`,
  `security_events: 3`, `withdrawals: 1`, `sandbox_accounts: 1`, `app_events: 15`.
  Only the owner account (`excelolusegun@gmail.com`, id `4d6c7eff-0e3c-434e-a5af-a3a030be002c`)
  remains.
- The preview browser session that was signed in with the deleted test account is now
  invalid; the preview will show the sign-in screen until signed in with a real account.
- No production data was changed or deleted.

## 6. Deliverables index

| # | Deliverable | Location |
| --- | --- | --- |
| 1 | Research report | `docs/redesign/01-research-report.md` |
| 2 | Sources reviewed | `docs/redesign/01-research-report.md` (S1–S8) and `docs/redesign/research/` (text extracts, App Store screenshots, Gummble samples) |
| 3 | UI audit + deviation report (before) | `docs/redesign/02-ui-audit.md`, `docs/redesign/screenshots/before/` |
| 4 | Design system | `docs/redesign/03-design-system.md`, `src/styles/tokens.css`, `src/styles/redesign.css` |
| 5 | Redesigned screens | `src/BottomNav.tsx`, `src/screens/HomeScreen.tsx`, `src/screens/CardScreen.tsx`, `src/flows/ActivityFlow.tsx`, `src/flows/PayFlow.tsx`, `src/App.tsx`, restyle layer for the remaining screens |
| 6 | Before-and-after screenshots | `docs/redesign/screenshots/before/`, `docs/redesign/screenshots/after/` (`final-*`, `frame-*`, `v3-*`, light screens `v2-*`), composites `docs/redesign/screenshots/compare/` |
| 7 | Visual comparison reports | `docs/redesign/04-comparison-report.md` (Home, Activity, Virtual card, Pay separately) |
| 8 | Deviations corrected | `docs/redesign/04-comparison-report.md` §5 |
| 9 | Responsive testing results | this file §4 + `docs/redesign/screenshots/responsive/` |
| 10 | Functional testing results | this file §3 |
| 11 | Build status | this file §1 |
| 12 | Deployment status | this file §2 |
| 13 | Remaining limitations | this file §7 |

## 7. Remaining limitations

- **No pixel-diff against the four supplied reference images.** They were inspected in the
  conversation and are not files in this repository; visual comparison was done side by
  side against the references and measured DOM geometry, not automated diffing.
- **Fonts differ:** Inter Variable is used; Cash Sans / Cash Sans Mono are proprietary and
  not available. Small letter-shape and weight differences from iOS references remain.
- **Web research tools were unavailable** during this session (`web_search`/`url` tools
  returned "temporarily unavailable"); research used direct `curl` fetches of the official
  pages, App Store screenshots and public references, saved under `docs/redesign/research/`.
- **Declined transaction styling is not exercised by live data** because the current
  backend does not produce declined ledger transactions; the CSS/row logic exists for
  status `declined`.
- **Market data 503:** on the preview, the market request returned 503 and the Invest
  screen fell back to its sample-price notice. This is existing behavior, not changed by
  the redesign.
- **Providers disabled:** `/api/health` shows `provider: none`, `deposits: false`,
  `withdrawals: false`; Add money / Withdraw flow UIs open and validate, but real bank
  funding/cash-out is not enabled in this environment.
- **Keyboard and real-device safe areas** (iOS home indicator, software keyboard inset)
  were not tested on a physical device; layout uses the existing safe-area tokens and was
  verified at 6 viewport sizes in Chromium.
- **Freeze/unfreeze latency:** the card state refresh waits on the existing API round-trip
  (~1 s on preview); the UI reflects the frozen state after that response.
- **Production is not deployed.** Only the preview environment has the redesign. Publishing
  production requires the user's approval.
- **Notifications, email SMTP, Cloudflare/D1 migration items** from earlier project work
  remain as documented previously (SMTP not configured, production publish not done).
