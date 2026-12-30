# Existing UI audit and deviation report

Date: 2026-12-30. Audited build: live preview `https://wallet-demo-v2-25liin-preview.freebuff.site` (previous bundle, Supabase backend). Test account: `uiqa.before.*` with one $30 test credit and one $5 test transfer to a peer test account. All screenshots taken at 390 x 844 CSS px (2x DPR) and stored in `docs/redesign/screenshots/before/`.

## 1. Captured "before" screens
- `before/01-home.png` — Home (empty account)
- `before/02-pay.png` — Pay keypad
- `before/03-card.png` — Cash Card
- `before/04-cashier.png` — Cashier
- `before/05-activity.png` — Activity (empty)
- `before/06-profile.png` — Profile
- `before/07-invest.png` — Bitcoin/Invest
- `before/08-home-with-data.png` — Home with test activity
- `before/09-activity-with-data.png` — Activity with test activity

## 2. Existing architecture inspected

| Area | Files | Findings |
| --- | --- | --- |
| App shell / routing | `src/App.tsx`, `src/BottomNav.tsx` | State-based pages (`card`, `cashier`, `invest`, `profile`) and flow overlays; theme-color and status bar only switched for the Home dark header. 5-item labeled bottom nav (Home, Pay, Cashier, Activity, Profile). |
| Primary screens | `src/screens/HomeScreen.tsx`, `src/screens/CardScreen.tsx`, `src/flows/ActivityFlow.tsx`, `src/flows/PayFlow.tsx` | Card-grid "modern fintech" layout, filter-heavy Activity, green keypad with extra soft-action row and no nav. |
| Other screens | `CashierScreen.tsx`, `InvestScreen.tsx`, `ProfileScreen.tsx`, flows (`CashFlow`, `SearchFlow`, `NotificationsFlow`, `TradeFlow`, `WithdrawStatusFlow`, `AccountPortalFlow`, `SignIn`, `ResetPassword`) | White cards, pill buttons, round icon buttons; Account Portal has 8 tabs (Overview, Account settings, Cards, Transactions, Generator, Status, Security, Activity logs). |
| Shared UI | `src/ui.tsx`, `src/sheets.tsx` | `Sheet` portal, `Numpad`, `Toggle`, `TxRow`, `TxIconLarge`, `SuccessView`, `FlowHeader`. |
| Styling | `src/styles/base.css` (1,641 lines), `screens.css` (1,699), `flows.css` (2,686), `modern.css` (663) | Four layers of CSS; base variables (`--green: #00e013`), modern layer (`--radius-card: 22px`, `--accent: #00b81f`, surfaces). Inconsistent radius, shadow, and green values across layers. Inter Variable is bundled locally. |
| Store / API | `src/store.tsx`, `src/api.ts`, `server/*`, Supabase | Untouched by this redesign. Money operations are server-atomic and idempotent. Test credits are labeled `test_credit` and shown as "Demo wallet credit". |
| Assets | `public/logo.svg`, `public/icons`, `favicon.svg` | Original project logo. New original floral background added for the redesign. |

## 3. Deviations against the four references

### Home / Money (reference: dark floral, four screenshot 4)
1. Header sits on a dark gradient, not a dark floral photographic backdrop with round glass controls.
2. Card preview is a full dark gradient card with "Cash Card" pill and watermark `$`; reference shows a charcoal card surface with a compact card pill (`•• 7122`) and no watermark.
3. Sheet label reads "Available balance" instead of "Cash balance ••7757" with an account suffix and chevron.
4. Balance block is followed by four small action tiles (Send, Receive, Add money, Withdraw); reference uses one charcoal "Add money" pill and a muted "Withdraw" text button.
5. No status card slot (reference: "Green status" card with progress); no stacked product cards in the reference rhythm (existing app has Bitcoin, Stocks, Accounts with white cards and shadows on a white sheet).
6. Home body is white; reference body is black with charcoal cards.
7. Bottom nav has five labeled tabs on a solid white bar; reference has a floating dark pill with three icon-only controls and an Activity badge.
8. Card/applet palette uses green `#00B81F` accent, whereas the brand verified value is `#00E013` and the pay green is brighter.

### Pay (reference: screenshot 3, green)
1. Header is X + recipient pill + QR. Reference: smiley, QR, short center handle, search, avatar.
2. Numerals are correct size/weight in spirit, but background green and key contrast are softer (`#00D632`-like with translucent key halos).
3. Keypad keys have soft rounded hover pills and muted color; reference uses flat dark numerals with no visible key chrome.
4. Actions are a two-option soft row ("Request", "Scan QR") over a full-width black "Pay" button. Reference: two equal translucent pills "Get paid" and "Pay".
5. Bottom navigation is hidden on the keypad; reference keeps the floating nav visible with `$` active.
6. Recipient is shown as a persistent header pill; reference keeps the header clean and does not show a recipient until one is relevant.

### Activity (reference: screenshot 1, dark)
1. White screen with bold title "Activity"; reference is a black canvas with smiley, search, avatar row.
2. No contact/merchant shortcut circle row; reference has a horizontal circle row.
3. Filters occupy three stacked rows (chips + two selects); reference shows a clean heading and list.
4. Group labels are per-day ("Today", "Yesterday", date) under a "Today" heading; reference groups under a large "This month" heading with time text inside each row.
5. Rows use 48 px icons, titles, notes, `rowWhen` ("8:01 PM") and signed amounts (`-$5.00`); reference uses larger circular imagery, two description lines including "Yesterday at 3:10 PM", plain outgoing amounts (`$16.42`), and a muted strikethrough for declined items.
6. Empty state is a white rounded card. Bottom nav is the 5-tab labeled bar, not the dark floating 3-icon pill with red badge.

### Virtual card (reference: screenshot 2, dark floral)
1. White screen with "Cash Card" title, back arrow, lock in header; reference is a full dark floral screen with X, centered "Virtual card", copy button.
2. Card is horizontal with dark gradient, `$` watermark, NFC icon, "PREVIEW" tag, white card-number dots; reference is a tilted black card with a gray top strip, eye button, dotted groups + last 4, uppercase holder name, masked CVV/EXP line, network mark, no watermark.
3. Card sits on white with preview copy below; reference has sliders and lock circular controls floating under the card, then a dark promo card with green artwork.
4. Quick pills ("Card information", "Card settings") and white control list/card activity do not follow the dark reference surface. Details sheet is white; reference has no visible extra panels in frame, but our controls/activity/detail features must stay reachable.

### Cross-screen design system
- Four CSS files define overlapping tokens with different greens (`#00e013`, `#00b81f`, `#00d632`), radii (14/18/22/24/28), and shadows.
- Buttons are 48–50 px with mixed radii; reference uses 52–58 px pills consistently.
- Headings range 18–22 px with mixed weights; reference section headings are larger (24–30 px) while labels stay small.
- Typography scale is not centralized; numeric display sizes are ad hoc per screen.
- Motion is minimal: sheet-up animation and button scale on some tiles only; no consistent press feedback.
- `.screen` uses a white background and `inset` bottom 68 px; dark screens need matching shell/nav treatment and safe-area-aware nav.

## 4. Why the current UI misses the target quality
1. **Wrong design direction:** the app is a generic light "modern fintech card" dashboard, while the supplied references are a dark, moody, photography-backed Cash-style layout with one oversized focal element per screen.
2. **Composition not matched:** the reference screens rely on a few deliberate zones (header controls, hero card/amount, stacked cards/list, floating 3-icon nav). The existing screens spread actions into tile grids, filter bars, and quick-pill rows that do not exist in the references.
3. **Hierarchy is flat:** balance and section headings are too small relative to the reference; secondary text and amounts compete with titles.
4. **Inconsistent tokens:** greens, radii, shadows, and control sizes drift between stylesheets and screens.
5. **Chrome mismatch:** 5 labeled tabs vs a floating pill with 3 icon controls; status-bar/theme handling only matches the dark home header.
6. **Truthfulness gaps to prevent:** the references include products the app does not provide (Savings, Green status progress, referral reward, ATM network, issued Visa card). The redesign must not invent them; it must keep the layouts truthful.

## 5. Features to preserve (must remain reachable)
- Home: assistant sheet (send/request, receive, add money, search, card), card entry, add money, withdraw, bank sheet, active withdrawal banner, Bitcoin/Stocks/Accounts applets, recent activity.
- Pay: recipient picker with search/custom cashtag, requests list (pay/decline/cancel), QR display, QR scanner, note suggestions, review sheet, backend-confirmed send/request, success + receipt.
- Activity: transaction receipts, withdrawal status flow, notification access, search, type/status/date filters (moved into a filter sheet).
- Virtual card: copy, reveal toggle, card profiles, freeze/unfreeze, online/contactless/round-up controls, card activity, card details sheet, Account Portal entry, cash-out promo linkage.
- Profile: edit profile, linked accounts, Cash Card, all activity, notifications, preferences, account portal (Overview, Account settings, Cards, Transactions, Generator, Status, Security, Activity logs), support, sign out.
- Cashier and Invest screens reachable (Cashier via Profile "Cash" stat; Invest via Home applets).
- Auth, Supabase backend, Worker `/api/*` contract, test-credit provenance unchanged.
