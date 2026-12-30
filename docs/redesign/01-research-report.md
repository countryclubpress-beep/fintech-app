# Cash App interface research report

Date of research: 2026-12-30. Scope: current public Cash App (iOS) product and brand references, plus the four supplied reference screenshots. This report separates **verified observations** (from a named source), **historical observations** (older captures), and **inferences** (our reading, not published fact).

No proprietary internal code or undocumented internal design tokens were accessed. Token names in this project (`--ca-*`) are original names for this project.

## 1. Sources investigated

| # | Source | URL | Accessed | What it gave us | Limits |
| --- | --- | --- | --- | --- | --- |
| S1 | Official Cash App App Store listing (US) | https://apps.apple.com/us/app/cash-app/id711923939 | 2026-12-30 | Current product description, Green status qualification rules, benefits wording, 2026 App Store screenshots (Money, P2P keypad, Savings, Card, Offers, Family, Taxes, Bitcoin) | Marketing screenshots; some mockups show illustrative values |
| S2 | Cash App brand guidelines on Daim (`design.cash.app`) | https://design.cash.app/ and `/cash-app/guidelines/*` | 2026-12-30 | Public brand tokens found in the served page and scripts: Cash Green `#00E013`, `#191919`, `#F5F5F5`, `#FF6C2F`, `#006AFF`; typefaces Cash Sans and Cash Sans Mono; motion principles "intentional, direct, and organic"; logo, QR, illustration and partnership guidance | Route pages render client side; extracted token values come from the shipped CSS/JS. Brand guidelines, not product component specs |
| S3 | BUCK — Cash App Evergreen Design System | https://buck.co/work/cash-app-visual-identity | 2026-12-30 | Brand evolution: keep the irreverent, bold, colorful core; mature it; principles of clarity, brilliance and security; systems built to evolve product and marketing together | Case study narrative, no UI component specs |
| S4 | BUCK — Cash App Illustration System | https://buck.co/work/cash-app-illustration-system | 2026-12-30 | Illustration tone: "charming, but not cute; simple, but not plain; specific, but not complicated"; editorial magazine influence; illustrations sit on a purpose spectrum from functional to expressive | Illustration only |
| S5 | Block Investor Day 2025 — Product Strategy (PDF) | https://block.xyz/documents/block-investor-day-2025-product-strategy.pdf | 2026-12-30 | 114-page deck; extractable text on page 42 lists Green status benefits: custom weekly offers (5), higher Borrow limit, free overdrafts ($200), savings interest 3.5 %, $0 in-network ATM fees, $0 paper money deposits, priority support | Image-based deck; only page 42 has extractable product text |
| S6 | Gummble — Cash App iOS UI reference archive | https://gummble.com/apps/cash-app-ios , `.md` and `/showcase/cash-app-ios` | 2026-12-30 | Index of 785 screens in the latest captured version (1,485 across 6 versions); current Cash App Green modal, filter sheet, card customization canvas; UX teardown stresses separating money movement from optional product commitments and explaining disclosures | Third-party archive; captures mix versions. Screens viewed were light-theme only |
| S7 | Local archive `refs/cat-*` + `refs/captions.txt` | workspace | 2026-12-30 | Historical light-theme Cash App captures (onboarding, keypad "Pay / Request / Pool", contacts, review sheet, success, activity, QR, Money hub) | Historical, not the current dark visual direction |
| S8 | Four supplied reference screenshots (user) | conversation | 2026-12-30 | Mandatory target: dark floral Money, dark floral Virtual card, dark Activity with contact row, bright green Pay keypad | Static; no interaction or motion evidence |

Cross-check note: direct web search endpoints were unavailable during this session (tool outage). All facts above come from pages fetched directly from the listed URLs; extracts are stored in `docs/redesign/research/sources/`, App Store screenshots in `docs/redesign/research/current-appstore/`, Gummble samples in `docs/redesign/research/gummble/`.

## 2. Current screen structures discovered (verified)

### Money / Home
- **S1 (2026 screenshots, light theme):** top area is a themed card backdrop with three round controls: smiley (left), search, profile photo (right). A card selector pill with a card icon and last four digits (`•• 1286`) sits on the backdrop. A rounded white sheet overlaps the backdrop and contains:
  - "Cash balance •• 4465 ›" label with an eye-off visibility control on the right;
  - large balance numerals (`$325.78`) in heavy weight with tight tracking;
  - two equal pill buttons: "Add money" (white) and "Withdraw" (white);
  - a "Green status" card: green vertical bar icon, title, right-aligned renewal text (`$30.15 to renew`), thin green progress bar;
  - a "Savings" card: title, amount, interest line, green interest icon in an outlined circle;
  - further product cards (e.g. Bitcoin with sparkline);
  - floating bottom pill navigation: a balance pill (`$325`), a `$` action, and a clock icon.
- **S8 (user screenshot, dark theme):** same information architecture on a dark floral photographic background: smiley/search/avatar round glass buttons, dark card preview with card pill (`•• 7122`), black sheet ("Cash balance •• 7757 ›", crossed eye, large `$0.00`), "Add money" charcoal pill plus a muted "Withdraw" text button, a dark "Green status" card with right-aligned "… away" and a thin progress bar, and a "Savings" section below. The bottom nav is a dark floating pill with three icons (bank/temple-like icon, `$`, clock with a red badge).
- **Inference:** Cash App supports themed/dark app backgrounds; the supplied dark screens are a theme variant of the same component system shown light in the App Store.

### Payment / amount entry
- **S1 (2026 "Send money instantly" screenshot, light):** white rounded sheet inside a dark frame; back button (left), centered recipient avatar + short name, QR button (right); very large amount `$20`; flat 3x4 keypad `1-9 . 0 ⌫` with no visible key backgrounds; two equal black pill buttons "Get paid" and "Pay". Earlier archived captures (S7) also included a third "Pool" option.
- **S8 (user screenshot, green):** full green composition; top row glass circles: smiley, QR, a short center handle bar, search, profile avatar; large black `$0`; flat keypad with black numerals; two translucent pills "Get paid" and "Pay"; floating bottom nav with `$` active. Recipient is not shown until chosen (inferred).
- **S1:** the pay action only completes after confirmation; success is a separate confirmation state (S7 shows review sheet, success check, receipt).

### Activity
- **S8 (user screenshot, dark):** black canvas; top row smiley, search, avatar; horizontal row of circles: a green promo circle (`Get $50`), merchant circles, contact circles (`Sheryl`, `Chime`); heading "This month"; rows with large circular imagery, title, payment description (e.g. "Cash App Pay"), timestamp ("Yesterday at 3:10 PM" or "Yesterday · Declined"), right-aligned amount, and a gray strikethrough amount for declined items; a further row sits under the floating 3-item nav with red badge "1" on the clock.
- **S7 (historical light):** activity feed with promotional banner, pending/past rows.
- **Inference:** the circles row mixes promotional shortcuts, recent merchants and contacts; it is horizontally scrollable.

### Virtual card / Cash Card
- **S8 (user screenshot, dark):** full dark floral background; header with round X (left), centered title "Virtual card", round copy button (right); a tilted black card with a dark-gray top strip and eye button in the strip; masked number in four groups with the last four visible (`7122`); cardholder name in uppercase (`AMELIA L WOOLARD`); "CVV •••  EXP ••/••"; a VISA wordmark; round sliders button (bottom-left) and round lock button (bottom-right) floating over the background; a bordered promo card below: "Withdraw money from in-network ATMs" with a bright green block containing a monochrome cash illustration.
- **S1:** card design customization and card art; S7 historical card details/customization captures; S6 card canvas screen.
- **S1/S6/S7:** Cash App Card details and lock controls are separate states; the actual number/CVV reveal is a sensitive action.

### Profile, settings, transaction detail (S1, S6, S7)
- Round icon buttons in soft circles, large section headings, pill primary actions, white bottom sheets.
- Transaction detail/receipt is a full screen or sheet with amount, counterparty, source, status, reference and legal/support links.
- Gummble teardown (S6) notes the product keeps optional commitments (card, savings, investing) separate and explicit from moving money.

### Product naming and features (verified, current)
- **Cash App Green** exists in the current listing (S1) and Investor Day 2025 (S5). Qualification per S1: spend **$500 in Qualifying Purchases** on Cash App Card or Cash App Pay per month, **or deposit $300 in Qualifying Deposits** per month. Benefits listed across S1/S5/S6: 5 custom weekly offers, free overdrafts up to $200, savings interest (3.5 % in S5; listing mentions up to 3.75 %), free in-network ATM withdrawals, no monthly minimums.
- **Savings** is a current product (S1 2026 screenshot; S5). App Store screenshot shows "3.5% interest"; the Money screenshot mockup shows "4.5% interest". Treat rates as illustrative in marketing assets.
- **Cash App Card** exists and supports custom designs (S1, S6). Virtual card presentation depends on an issued card from the provider.
- Older features such as "Boosts" are referenced in older reviews (S1 review text); S1's feature list now names Green status, offers, round-ups, savings. We do not assume every historical feature remains.

## 3. Navigation architecture (verified + inference)
- Current 2026 App Store screens show a **compact floating pill** with three controls: a balance pill (light screenshots) / bank-like icon (user dark screenshot), a `$` action, and a clock (Activity). No text labels.
- User screenshot shows a **red numeric badge** on the clock control.
- On the Pay keypad the same pill appears **inside the green screen** with `$` highlighted.
- **Inference:** the left control acts as Home/Money and shows either balance or a home glyph depending on theme/context; Activity holds the badge. Profile is reached from the avatar (top-right) on Home and Activity.
- Historical captures and other apps used more tabs; we do not copy 5-tab navigation because current public references and the supplied screenshots show the 3-control pill.

## 4. Typography findings
- **S2:** Cash App's brand typefaces are **Cash Sans** and **Cash Sans Mono** (multiple weights, including italics were listed in the served font files). They are proprietary brand assets; this project does **not** bundle or copy them.
- **Visual traits (S1, S8):** geometric grotesque with round bowls; tight negative tracking on large text; very heavy display numerals for balances (`~56–64 px` at 390 px width); bold section headings (~24–30 px); medium-weight row titles (~17 px); lighter secondary lines (~14–15 px); button labels ~17 px semibold; no serif or decorative type in product UI.
- **S1 "MoneyMove":** balance numerals dominate the hierarchy; labels and metadata are much smaller.
- **Decision for this project:** keep the project's existing **Inter Variable** font (original dependency) and approximate the hierarchy with tighter tracking and heavier weights. Do not claim to use Cash Sans.

## 5. Color and surface findings
- **S2 verified brand tokens:** Cash Green `#00E013`; near-black ink `#191919`; light paper `#F5F5F5`; orange `#FF6C2F`; blue `#006AFF`.
- **S1 light product:** white cards and sheets on very light gray / themed gradient backdrops; black text; black primary pills; bright green used for status/progress/interest accents.
- **S8 dark product:** pure black canvases (`#000`), dark charcoal cards (`~#141416–#1C1C1E`) with subtle lighter borders, white primary text, gray secondary text (`~#8E8E93–#B8B8BD`), bright green accent for progress/positive marks, bright red badge.
- **S8 green keypad:** saturated Cash-style green background with dark (near-black) numerals/icons and translucent dark pills.
- **S8 floral artwork:** deep burgundy/rust flowers on almost black. This project uses its own generated floral artwork in the same mood; it does not copy Cash App photography.
- **Shadows (S1/S7):** soft, low-contrast elevation on white surfaces; dark screens use depth from layered dark tones rather than heavy shadows.
- **Inference:** the product uses an intentional two-polarity system: light financial sheets vs dark expressive/immersive surfaces (themes, card, activity in dark theme).

## 6. Component patterns
Verified/inferred from S1, S6, S7, S8:
- **Round icon buttons:** 44–50 px circles, filled surface, centered 20–24 px line icons, no hard border (dark: translucent charcoal).
- **Pill buttons:** full radius, 50–58 px tall, equal widths in pairs at the bottom; primary black (light) or charcoal/translucent (dark keypad); label centered, ~17 px semibold.
- **Balance block:** label row with chevron and eye toggle, then oversized tabular numerals.
- **Status card:** icon, title, right-aligned status text, thin rounded progress track.
- **Product cards / applets:** rounded 22–26 px, title, large amount, secondary line, trailing visual (sparkline/icon circle).
- **List rows:** circular 48–52 px leading visual, title + 1–2 secondary lines, trailing amount; row separators are absent or very subtle in dark; declined amounts are muted + struck through.
- **Sheets:** rounded top corners ~28 px, drag handle, title row, white surface, dimmed backdrop.
- **Inputs:** pill or 16–18 px rounded fields, filled light gray, clear label above.
- **Card presentation:** rounded ~18–20 px, tinted strip at top on dark variant, tilt decorative, chip/last4, uppercase holder name, network mark region, sensitive fields masked.
- **Floating nav:** pill container ~64–72 px tall with 3 equal slots; active slot gets a rounded highlight.

## 7. Interaction patterns
- Direct manipulation: tap a key to update the amount immediately; backspace deletes one character; decimal accepted once with at most two fraction digits (also enforced by existing `pressDigit`/`pressDot` in this app).
- Choose recipient before or after amount; payment is confirmed in a review sheet with note and funding source; success only after server confirmation (existing app behavior, preserved).
- Recipient picker and QR flows are sheets/full screens with round back/close controls.
- Eye toggles hide/show sensitive balance or card digits; copy buttons copy to clipboard and show a toast.
- Row tap opens the transaction receipt sheet or withdrawal status flow.
- **Inference:** haptics accompany key taps and confirmations on device; this PWA does not currently use a haptic API — not added.

## 8. Motion and transition findings
- **S2:** brand motion principles are **"intentional, direct, and organic"**; the logo animation is described as a mnemonic device.
- **Inference (no public product motion spec found):** product sheets rise from the bottom (~300 ms, decelerating), screens fade/slide subtly, controls scale slightly on press. We implement short, purposeful transitions and respect `prefers-reduced-motion`.

## 9. Mobile layout findings
- Safe areas: top status area is respected on dark screens (light status bar) and sheets sit above the bottom safe area.
- Screen side margins ~16–20 px; card padding ~16–20 px; section gaps ~20–28 px; list row vertical padding ~12–14 px.
- Touch targets observed visually are at least ~44 px (round buttons ~48–52 px, nav slots ~64 px wide, keys ~70 px tall).
- The floating nav overlaps scrolling content; content needs bottom padding so the last row is reachable (reference shows a row partially behind the nav).
- **Inference:** layout is a single-column phone canvas capped by a device frame on desktop in this project; Cash App's iPad screenshots (S1) are marketing compositions, not a responsive layout spec.

## 10. Design principles applied to this project

1. **One hierarchy per screen:** one dominant element (balance, amount, card, or section heading); everything else supports it.
2. **Borrow the structure, keep our identity:** use the reference compositions and spacing rhythm, but original floral artwork, project logo, and Inter typography. No Cash Sans files, no copied Cash App photos or icons.
3. **Truthful finance:** never display invented balances, rates, rewards, merchants, or card entitlements. Real data from the authenticated account only. Test credits keep their test wording and provenance.
4. **No invented products:** the app has no savings account, no Green status enrollment, no ATM network, no issued Visa card. Where the reference shows these areas:
   - Green status card is kept as a layout slot but labeled honestly as **not tracked in this app** (no progress, no "away" figure).
   - Savings is **not shown** as a product card; existing supported products (Bitcoin, Stocks, linked accounts) take that rhythm.
   - Card is labeled **Preview card**; network wordmark is replaced by a preview mark; CVV/expiry stay masked; copy copies the preview label + last 4 only.
   - ATM promo is replaced by a truthful **withdraw to linked bank** promo that opens the existing withdrawal flow.
   - Referral "Get $50" circle is replaced by **Get paid** (opens the app's QR receive screen); contacts come from real `/api/contacts`.
5. **Protect features:** all existing routes, buttons, filters (moved into a sheet on Activity), card controls, applets, assistant actions, admin portal, and auth flows remain available.
6. **Dark where the reference is dark, light where our working screens are light:** dark themed Home/Activity/Virtual card; green Pay keypad; light, clean sheets and secondary screens that share the same tokens.
7. **Motion with restraint:** short entry/feedback transitions only; reduced-motion respected.
