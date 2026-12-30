# 04 — Screenshot-Based Visual Comparison Report

Date: 2026-12-30
Viewport for primary comparison: 390 × 844 CSS px (mobile, device pixel ratio 1).
Final build: `dist` after `npm run build` (`index-Bl9h_622.css`, `index-DMmnxOYk.js`).
Preview: `https://wallet-demo-v2-25liin-preview.freebuff.site` (preview environment only).

## How the comparison was done

1. The four supplied reference screenshots (Money/Home, Pay, Virtual card, Activity) were
   opened and studied in the conversation.
2. Before screenshots were captured from the previously deployed preview at 390 × 844 with
   a real test account: `screenshots/before/01-home.png`, `02-pay.png`, `03-card.png`,
   `05-activity.png` (plus `04-cashier`, `06-profile`, `07-invest`, `08`, `09`).
3. The redesigned app was deployed to the preview site and opened in Playwright at
   390 × 844, then captured: `screenshots/after/final-home.png`, `final-pay.png`,
   `final-card.png`, `final-activity.png`. Desktop phone-frame captures: `frame-home.png`,
   `frame-pay.png`, `frame-card.png`, `frame-activity.png` (424 × 884 with status bar).
4. Before/after composites were generated with PIL:
   `screenshots/compare/compare-home.png`, `compare-pay.png`, `compare-card.png`,
   `compare-activity.png`.
5. Each iteration was inspected visually; deviations were written down, corrected, the
   preview was redeployed and new screenshots were captured (v1 → v2 → final).

**Note on pixel-difference analysis.** The four supplied reference images were inspected
inside the conversation and are not files in this repository, so an automated overlay or
pixel-diff against those four references was not possible. Before/after composites are
side-by-side images; reference comparison was visual, against the reference positions,
sizes and colours. `refs/ref-*.png` are separate light-mode Cash App reference images used
for secondary screens, not the four supplied screenshots.

Iterations: **v1** first deployed redesign → **v2** brighter floral artwork, lighter scrims,
activity row scale, pay amount size/position → **final (c3)** wider nav (288 px), wider nav
buttons (80 px), darker Home card, airier Virtual card spacing, saved card profile to
exercise last-four display.

---

## 1. Money / Home

Files: `screenshots/before/01-home.png` · `screenshots/after/final-home.png` ·
`screenshots/compare/compare-home.png` · `screenshots/after/frame-home.png`

### Original reference characteristics
- Full-screen dark floral photographic background with large rust/burgundy flowers across
  the upper half.
- Compact top row: smiley circle (left), search circle and green initials avatar (right).
- Dark charcoal account card directly under the header, with last-four pill on the left and
  a small mark on the right; card blends into the photography.
- Black sheet rising below the card with rounded top corners.
- Label row `Money •• 7757 ›` with an eye toggle on the right, then a very large white
  balance figure (~66 px), then two actions on one row: solid white `Add money` pill and a
  darker secondary `Withdraw` pill.
- Dark green-accented `Green` status panel with a progress track and fine print.
- A `Savings` card below, part of it sitting behind the floating nav.
- Floating 3-icon nav (Home / `$` / Activity) at the bottom, wide (~76% of screen width).

### First implementation (v1) and deviations found
- The first floral image was almost black under a strong scrim; flowers were barely
  visible, so the upper half read as a flat black-to-grey gradient. **Major deviation.**
- The account card strip was too light compared with the reference's charcoal.
- Floating nav was narrower than the reference (262 px vs ~288–300 px equivalent).
- Balance label suffix is derived from the real account id (`•• 9735`), not `7757`; this is
  intentional (real data).
- In the final QA session the test account balance shows `$14.00`; `v3-home.png` shows the
  same final Home with `$25.00` before the test payment.

### Corrections applied
- Replaced `public/cash-floral.png` with a second original generation: bright rust/burgundy
  flowers with green leaves (752 × 1392). Lightened the scrim to
  `.3 / .04@40% / .42@82% / black`.
- Darkened the account card strip (`#3B3B3F → #313135 → #29292C → #222225`).
- Widened the floating nav token `--ca-nav-width` from 262 px to 288 px and nav buttons from
  74 px to 80 px; moved the badge to match.
- Kept `Add money` as the solid white pill and `Withdraw` as a secondary action.

### Final visual result
- Floral artwork is clearly visible across the top, with the dark card and header glass
  controls sitting on it as in the reference.
- Header, card, black sheet, label row, 64 px balance, eye toggle, action row, Green status
  panel, applets and floating nav follow the reference order and proportions.
- Final capture: `screenshots/after/final-home.png`; with `$25.00` and last-four 7122:
  `screenshots/after/v3-home.png`.

### Deliberate and remaining differences
- **Truthful Green panel:** status reads `Not tracked in this app`, bar is empty, fine print
  `Cash App Green benefits are not part of this app.` The reference's tracked progress and
  benefit copy would invent entitlements.
- **No Savings section:** the app has no savings product. The app's own applets (Bitcoin,
  Stocks, Accounts) follow the status panel, as dark rows matching the reference's card
  radius and spacing.
- **Balance label** uses `Cash balance` and the account-derived suffix instead of `Money`
  and `7757`.
- **Card preview** shows `PREVIEW` and the real saved last-four (`•• 7122`) or `•• ••••`
  when no card profile exists; no real card art or network mark is claimed.
- `Withdraw` is a text/ghost control rather than a filled second pill; this keeps one clear
  primary action while both remain 52+ px touch targets.
- Reference shows a partial Savings card cut by the nav; the final screen shows the Bitcoin
  applet cut by the nav in the same position, with Accounts reachable by scroll.

---

## 2. Activity

Files: `screenshots/before/05-activity.png` · `screenshots/after/final-activity.png` ·
`screenshots/compare/compare-activity.png` · `screenshots/after/frame-activity.png` ·
`screenshots/after/final-activity-filter.png`

### Original reference characteristics
- Pure black full screen.
- Top row: smiley circle (left), search circle and green avatar (right).
- Horizontal row of short cutouts: green `Get $...` circle followed by circular contact or
  merchant items with names underneath (~74 px circles).
- Large bold month heading (`This month`) below the row.
- Transaction list: large circular media (~66 px), bold name, grey description, grey
  date/time line, right-aligned white amount.
- Floating nav at the bottom with a red unread badge on Activity.

### First implementation (v1) and deviations found
- Composition already matched, but row media and typography were slightly smaller than the
  reference (icons ~56 px, title 16–17 px), making rows look denser and less balanced.
- The first test data capture showed a day label (`Today`) instead of the reference's
  month grouping when data is older; code uses month grouping and displays `This month` for
  current-month rows (final capture shows `This month`).
- The filter affordance was initially too prominent as a chip bar in the previous UI; the
  redesigned header keeps only a small sliders button next to the month heading.

### Corrections applied
- Raised row media to 66 px (JSX sizes 34/32/31/29 px inside), row gap 13 px, row padding
  14 px, title 18 px, description 15.5 px, time 15 px, amount 18 px with 6 px left padding.
- Contact circles fixed at 72 px with 15.5 px labels; header glass buttons 52 px.
- Kept the filter sheet (type chips, status and date selects, `Reset`, `Done`) behind the
  sliders button instead of restoring the old always-visible filter bar.

### Final visual result
- Black screen, glass header, green `Get paid` shortcut + real contacts, `This month`
  heading, three full rows (send, card-style purchase, money added) with large media,
  right-aligned amounts and the wide floating nav with red `2` badge.
- Filter sheet in `final-activity-filter.png` uses the same light sheet style as the rest of
  the app.

### Deliberate and remaining differences
- **`Get paid` replaces the referral promotion.** The reference's `Get $50` style referral is
  not a feature of this app. Tapping `Get paid` opens the real QR receive screen
  (`final-getpaid-qr.png`).
- **Contacts are real** (`/api/contacts` — here Anointing and Jordan, from actual
  transfers), not the reference's merchants.
- **Merchant imagery is not copied.** Media is a real contact avatar, a deterministic
  monogram (JR), a real category icon, or a green `$` circle for bank credit. No DoorDash or
  other third-party logo is shown.
- **Times and amounts are real:** rows include the `$11.00` and `$5.00` sends and the
  `+$30.00` `Demo wallet credit` deposit; test credit keeps its provenance label.
- **Incoming amounts show `+`**; the reference only shows outgoing amounts without a sign.
  Outgoing amounts stay unsigned.
- **Declined treatment** (dimmed row, strikethrough amount, `· Declined` suffix) is
  implemented and styled, but the current backend does not create declined ledger
  transactions, so it was not exercised by live data.
- The previous UI's top chips (`All / Sent / Received / Card / Investing`) are preserved in
  the filter sheet, not removed.

---

## 3. Virtual card

Files: `screenshots/before/03-card.png` · `screenshots/after/final-card.png` ·
`screenshots/compare/compare-card.png` · `screenshots/after/frame-card.png` ·
`screenshots/responsive/430-card.png` · `screenshots/after/v3-card-controls.png` ·
`screenshots/after/v3-card-frozen.png`

### Original reference characteristics
- Full-screen dark floral/dark photographic background.
- Top row: circular close `×` on the left, title centred (`Virtual card`), copy control on
  the right.
- Large tilted dark card with rounded corners, a lighter top strip with card dots/last four
  and eye toggle, holder name at bottom left and card mark at bottom right.
- Two round controls below the card: sliders/settings and lock/freeze.
- Green-accented promo card near the bottom, partially below the fold.
- White bottom sheet or panel behind the floating nav for card controls.

### First implementation (v1) and deviations found
- Structure was right, but spacing above the tools and promo tile was tighter than the
  reference, so the promo card sat too high and the artwork felt compressed.
- The floral image was nearly invisible (same cause as Home).
- With no saved card profile, the card showed all dots — correct, but it did not demonstrate
  the reference's last-four treatment.

### Corrections applied
- New floral artwork with the lighter scrim; card wrap top padding 48 px; tools margin
  `64px 6px 40px`.
- Darkened card body to a premium charcoal; kept the subtle initial tilt and shadow.
- Created a real card profile through the Account Portal API for the test account
  (last four `7122`, holder `Amelia L Woolard`, expiry 12/2029) to exercise the last-four
  display. The profile was deleted with the test account afterwards.
- Verified: eye toggles all digits to dots and back; copy shows `Card preview details copied.`;
  sliders open the existing `Card information` sheet; freeze shows a `Card frozen` overlay;
  the promo opens the existing `Withdraw` flow.

### Final visual result
- Final capture (`final-card.png`, `430-card.png`, `frame-card.png`): header row over
  flowers, tilted charcoal card with `•••• •••• •••• 7122`, holder, `PREVIEW` wordmark,
  `CVV •••  EXP ••/••`, two glass tool buttons, the withdraw promo tile, preview note, and
  the dark card-controls panel rising behind the nav.
- Card controls scrolled view: `v3-card-controls.png` (Freeze, View card number, Notifications,
  reveal/contactless toggles as existing, Manage profiles link, dark activity empty state).

### Deliberate and remaining differences
- **Preview status is explicit:** `Preview` badge in the header, `PREVIEW CARD` strip on the
  card, `PREVIEW` wordmark, and the note `Preview only. This app does not issue a real card.`
  No VISA/network mark is shown.
- **Sensitive data is never shown:** only last four digits; CVV and expiry are always masked
  (`•••`, `••/••`); with no profile the number is all dots. No PAN is stored or displayed.
- **Promo tile is original and functional:** `Withdraw money to your linked bank — Cash out
  from your available balance` with a green illustration block, replacing the reference's
  ATM/cash promotion. Tapping it opens the real Withdraw flow (`v3-withdraw-flow.png` shows
  the flow title `Withdraw`).
- The reference's promo is cut by the viewport bottom; in the final app the promo is fully
  visible and the controls panel peeks under the nav, because the app must expose real card
  controls (freeze, details) on this screen.
- Freeze state refresh relies on the existing store round-trip (~1 s on preview); the overlay
  appears after the API resolves, not instantly.

---

## 4. Pay / Amount entry

Files: `screenshots/before/02-pay.png` · `screenshots/after/final-pay.png` ·
`screenshots/compare/compare-pay.png` · `screenshots/after/frame-pay.png` ·
`screenshots/after/v3-pay-confirm.png` · `screenshots/after/v3-pay-success.png` ·
`screenshots/responsive/375-pay.png`

### Original reference characteristics
- Full-bleed vivid green screen.
- Top row: smiley circle (left), QR circle, a short handle placeholder line, search circle
  and green initials avatar.
- Very large black amount (`$0`) centred in the upper-middle of the screen.
- Flat keypad: 1–9, decimal point, 0, backspace; no key backgrounds; large spacing.
- Two large pill buttons side by side (`Get paid` and `Pay`) in a deeper green with dark
  labels.
- Floating nav at the bottom in deeper green, with `$` active.

### First implementation (v1) and deviations found
- Amount sat too high and was smaller than the reference, leaving the keypad too close to
  the amount and a crowded lower half.
- Key digit weight was slightly lighter than the reference's semi-bold digits.
- Nav width was narrower than the reference (same nav token fix as Home).

### Corrections applied
- Amount wrapper top padding 72 px; amount 98 px / currency 72 px (82 px at ≤375 px);
  key weight 590; keypad and button spacing adjusted; extra height rules for short screens.
- Nav widened to 288 px, buttons 80 px, buttons and active pill matched to the green nav.
- Button labels stay dark ink on the deep-green pills for strong contrast.
- Input logic was verified and left as is (it already validates decimals and limits digits).

### Final visual result
- `final-pay.png` and `frame-pay.png`: smiley, QR, handle line, search, avatar, `$0`,
  evenly spaced flat keypad with bold digits and `<` backspace, `Get paid` / `Pay` pills,
  and green floating nav with active `$` and red activity badge.
- Recipient-selected state (`v3-pay-recipient.png`): green avatar and `To Jordan R.` chip
  replace the handle line area.
- Confirm sheet (`v3-pay-confirm.png`) shows `Pay $11.00 to Jordan Rivera` in the shared
  sheet; success screen (`v3-pay-success.png`) shows `You sent $11.00 to Jordan Rivera`.

### Deliberate and remaining differences
- The handle placeholder line becomes a real cashtag/handle chip only when a recipient is
  selected; with no recipient it stays a decorative line that opens the picker, like the
  reference's minimal top bar.
- Buttons say `Get paid` / `Pay`; the reference's second button label is matched as `Pay`.
- `Get paid` without a recipient or amount shows `Enter an amount first.` (verified toast)
  instead of opening a fake flow.
- Nav is embedded in the green screen in pay mode with active `$`; Home and Activity both
  exit the flow.
- Confirm and success states use the light sheet/success design from the rest of the app,
  not part of the reference screenshot.

---

## 5. Summary of deviations corrected

| # | Screen | Deviation (found in) | Correction | Verified in |
| --- | --- | --- | --- | --- |
| 1 | Home, Card | Floral artwork nearly invisible (v1) | New brighter original floral image + lighter vertical scrim | `final-home.png`, `final-card.png`, `frame-home.png` |
| 2 | Home | Account card too light (v1) | Darker charcoal card gradient | `final-home.png` |
| 3 | All | Floating nav narrower than reference (v1) | `--ca-nav-width` 262 → 288 px, buttons 74 → 80 px, badge offset | final captures; measured `navW: 288` |
| 4 | Activity | Row media and text too small/dense (v1) | 66 px media, 18 px titles, 15.5/15 px secondary text, 13–14 px spacing | `final-activity.png`, `430-activity.png` |
| 5 | Pay | Amount too high and too small (v1) | Wrapper padding 72 px, amount 98 px (82 px ≤375), key weight 590 | `final-pay.png`, `frame-pay.png`, `375-pay.png` |
| 6 | Card | Tools/promo too compressed (v1) | Wrap padding 48 px, tools margin 64/40 px | `final-card.png`, `430-card.png` |
| 7 | Card | No last-four state exercised | Saved a real test card profile; verified chip `•• 7122` on Home and card number on Virtual card | `v3-home.png`, `v3-card.png`, `final-card.png` |
| 8 | Activity | Old always-visible filter bar no longer in reference layout | Moved to filter sheet behind sliders button; verified `Filters` sheet | `final-activity-filter.png` |

## 6. Remaining limitations of the visual comparison

- No pixel-diff or overlay against the four supplied reference images (not stored as files
  in the repo); comparisons were visual against the in-chat references plus measured DOM
  geometry.
- Environment fonts differ from iOS: the app uses Inter Variable, not Cash Sans (proprietary).
- Reference merchant logos, referral offers, savings and tracked Green benefits are
  intentionally not reproduced; see the honesty substitutions in Sections 1–4.
- Reference screenshots show a real issued card; this app shows a clearly labelled preview.
