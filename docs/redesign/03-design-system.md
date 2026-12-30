# 03 — Design System

Project: Cash App–inspired redesign of the existing wallet demo.
Scope: original design tokens and component rules for this project. No proprietary Cash App
fonts, internal tokens or source code are used or claimed.

## 1. Basis and principles

The system comes from the Phase 1 research (`01-research-report.md`) and the Phase 2 audit
(`02-ui-audit.md`).

1. **One product, two surfaces.** Money, Activity and Virtual card use a dark, art-led
   surface. Profile, Cashier, Invest, Account Administration, Search and sheets use a
   light, calm surface. Pay uses a full-green surface.
2. **Content first, no dashboard clutter.** No shadows-as-decoration, no extra cards, no
   gradients except the dark photographic legibility scrim.
3. **Large, quiet numbers.** One balance figure per screen; amounts are the strongest
   element after the artwork.
4. **Floating three-control navigation.** Home, Pay (`$`), Activity. No text labels.
5. **Touch-first.** Minimum 44 px targets; primary controls are 52–58 px tall.
6. **Truthful finance.** Every figure, name, date and status comes from the existing
   backend. Preview cards, test credit and unsupported benefits are labelled as such.
7. **Original identity.** Public brand anchors are used only as colour evidence; the
   artwork, floral image, monogram avatars and icons are original.

Public colour anchors verified in research: Cash Green `#00E013`, Ink `#191919`,
Paper `#F5F5F5`, plus `#FF6C2F` and `#006AFF`.

## 2. Token architecture

Files:

- `src/styles/tokens.css` — all `--ca-*` tokens (single source of truth).
- `src/styles/redesign.css` — component and screen rules built on those tokens.
- `src/index.css` — import order: `tokens.css`, base/screen/flow styles, `modern.css`,
  `redesign.css` (last, so redesign rules win).

### 2.1 Colour

| Role | Token | Value |
| --- | --- | --- |
| Brand green | `--ca-green` | `#00E013` |
| Pay surface green | `--ca-green-pay` | `#00D632` |
| Strong/success green | `--ca-green-strong`, `--ca-success` | `#00A816` |
| Green soft wash | `--ca-green-soft` | `rgba(0,224,19,.14)` |
| Error / danger | `--ca-red`, `--ca-danger` | `#FF3B30` |
| Warning | `--ca-warning` | `#FF9500` |
| Bitcoin orange | `--ca-orange` | `#F7931A` |
| Info blue | `--ca-blue` | `#006AFF` |
| Ink / black / paper / white | `--ca-ink`, `--ca-black`, `--ca-paper`, `--ca-white` | `#191919`, `#000`, `#F5F5F5`, `#FFF` |
| Light surfaces | `--ca-surface`, `--ca-surface-2`, `--ca-surface-3` | `#FFF`, `#F2F2F4`, `#E8E8EC` |
| Light text | `--ca-text`, `--ca-text-2`, `--ca-text-3` | `#000`, `#6E6E73`, `#8E8E93` |
| Light lines | `--ca-border`, `--ca-divider` | `rgba(0,0,0,.08)`, `rgba(0,0,0,.06)` |
| Disabled | `--ca-disabled-bg`, `--ca-disabled-text` | `#E8E8EC`, `#A8A8AD` |
| Dark backgrounds | `--ca-dark-bg`, `--ca-dark-surface-1/2/3` | `#000`, `#141416`, `#1C1C1E`, `#26262A` |
| Dark text | `--ca-dark-text`, `--ca-dark-text-2`, `--ca-dark-text-3` | `#FFF`, `#C2C2C7`, `#9A9AA0` |
| Dark line | `--ca-dark-border` | `rgba(255,255,255,.08)` |

The light, dark and green areas share the same semantic tokens, so a component moved to
another surface keeps its meaning (for example success green and danger red).

### 2.2 Typography

Font: `Inter Variable` (already a project dependency, self-hosted through
`@fontsource-variable/inter`). Cash Sans / Cash Sans Mono are proprietary, so they are not
used. `--ca-font` falls back to system UI fonts.

| Role | Token | Size |
| --- | --- | --- |
| Light-screen display / balance | `--ca-text-display` | `clamp(54px, 15.5vw, 66px)` (Home balance drop to 56 px at ≤375 px via rule) |
| Pay amount | `--ca-text-amount-xl` | `98px` (82 px at ≤375 px, via rule) |
| Section hero | `--ca-text-hero` | `30px` |
| Row title / sheet title | `--ca-text-title` | `20px` (Activity rows 18 px) |
| Body | `--ca-text-body` | `16px` |
| Secondary / row description | `--ca-text-secondary` | `14px` (Activity sub 15.5 px, time 15 px) |
| Meta | `--ca-text-meta` | `12.5px` |
| Caps label | `--ca-text-label` | `11px`, letter-spaced |
| Tight tracking | `--ca-track-tight` | `-0.045em` |

Rules:

- Balance and amounts use tabular figures (`font-variant-numeric: tabular-nums`) so digits
  do not jump while typing or when values update.
- Titles use weight 650–760; amounts 700–760; labels 600–650; body 500–590.
- Negative tracking only on display numbers and large headings.

### 2.3 Spacing

4-point scale: `--ca-space-1/2/3/4/5/6/7/8/10/12` = 4, 8, 12, 16, 20, 24, 28, 32, 40, 48 px.

Semantic spacing:

- Screen side margin: `--ca-screen-x: 18px`.
- Section gap: `--ca-section-gap: 26px`.
- Panel padding: `--ca-card-pad: 20px`.
- Row vertical padding: `--ca-row-pad-y: 13px` (Activity rows use 14 px).
- Screen bottom clearance for the floating nav:
  `--ca-screen-bottom: calc(112px + var(--safe-bottom))`.

### 2.4 Radii

| Token | Value | Use |
| --- | --- | --- |
| `--ca-radius-sheet` | 28 px | Bottom sheets |
| `--ca-radius-card` | 26 px | Home account card, applet rows, status panel |
| `--ca-radius-tile` | 20 px | Promo tile, glass panels |
| `--ca-radius-control` | 16 px | Inputs, selects, small panels |
| `--ca-radius-pill` | 999 px | Buttons, chips, nav, badges |

### 2.5 Sizing and safe areas

- `--ca-touch-min: 44px` — minimum touch target.
- `--ca-control: 52px`, `--ca-control-lg: 58px` — primary buttons and selectors.
- `--ca-nav-width: 288px`, `--ca-nav-bottom: calc(14px + var(--safe-bottom))`.
- Safe areas: `--safe-top` / `--safe-bottom` already exist in the base layer. Mobile
  viewports (≤520 px) respect the device inset; wider viewports show the centred 424 px
  phone frame with a 46 px status bar, which is hidden on real mobile widths.

### 2.6 Elevation

- `--ca-shadow-glass` / `--ca-shadow-glass-dark` — glass circles and dark tool buttons.
- `--ca-shadow-card` — subtle light row lift.
- `--ca-shadow-sheet` — bottom sheet top shadow.
- Dark panels rely on surface contrast (`#141416`–`#26262A` on black), not glow.

### 2.7 Motion

| Token | Value | Use |
| --- | --- | --- |
| `--ca-ease` | `cubic-bezier(.2,.8,.2,1)` | All screen and sheet motion |
| `--ca-dur-press` | 120 ms | Press scale / opacity |
| `--ca-dur-fast` | 180 ms | Chips, toggles, eye controls |
| `--ca-dur-screen` | 280 ms | Screen push (`caScreenIn`) |
| `--ca-dur-sheet` | 320 ms | Sheet rise (`caSheetUp`) |

Rules: press feedback only (`transform: scale(.98)` / background change); no looping
animation; number changes update in place without animation; `prefers-reduced-motion`
already disables animations in the base layer, and the new keyframes stay within that
rule.

## 3. Components

| Component | Where | Rules |
| --- | --- | --- |
| Floating navigation | `src/BottomNav.tsx` | Three icon buttons (Landmark = Home, `$` = Pay, Clock = Activity); tones `light`, `dark`, `green`; 52 px buttons in a 68 px pill; active item gets a filled pill; unread count badge on Activity; small dot for pay requests; `payMode` highlights `$` and is rendered inside the green Pay screen. |
| Glass circle button | `.ca-glass-btn` | Header avatar, search, smiley, QR, copy, tools. Frosted translucent fill, 48–52 px circle, inner stroke. On dark artwork, dark glass with white icon. |
| Profile avatar | initials circle | Initials from the signed-in profile, green `#00D632` fill, white uppercase initials. Fallback when no initials exist is the existing icon. |
| Search button | `.ca-glass-btn` | Opens the existing Search flow from Home and Activity. |
| Preview account card | `.cash-home-cardbtn`, `.cash-home-cardpill` | Charcoal card preview with last-four chip (`•• 7122` from `/api/portal/card-profiles`), `PREVIEW` wordmark and monogram avatar. Opens Virtual card. |
| Balance display | `.cash-balance-*` | Label `Cash balance •• 9735 ›` (suffix from `accountSuffix(account.id)`), 64 px tabular amount, eye toggle to hide/show, secondary outline `Withdraw` next to solid `Add money` pill. |
| Status panel | `.cash-status-card` | Dark rounded panel with green icon outline, title, status text, progress track and fine print. Used honestly: "Not tracked in this app". |
| Applet row | `.cash-applet` | Dark rounded row: name, value, daily change with trend icon and mini chart (data from the existing market store). |
| Primary / secondary button | existing `.btn` restyled | Pills: black solid on light, white solid on dark, `Get paid` / `Pay` deep-green pills on the Pay screen. Height 52–58 px. |
| Contact / shortcut circle | `.cash-people` | 72 px circle + name below. First item is the green `Get paid` shortcut (opens QR receive); contacts come from `/api/contacts`. |
| Transaction row | `.cash-tx-row` | 66 px media circle, title 18 px, description + time 15.5/15 px, right-aligned 18 px amount, optional status suffix, declined = strikethrough and dimmed. Media = contact avatar, deterministic monogram, category icon or green `$` circle — never a fake merchant logo. |
| Amount keypad | `src/flows/PayFlow.tsx` | Full-green screen; top row smiley/QR/handle/search/avatar; large amount; flat 3×4 keypad; decimal, backspace and max-digit rules live in the existing PayFlow logic; `Get paid` / `Pay` pills; embedded green nav. |
| Card presentation | `src/screens/CardScreen.tsx` | Tilted black card over the floral artwork; `PREVIEW CARD` strip; last four only with eye toggle (all dots when hidden or unknown); holder name; `CVV •••  EXP ••/••`; `PREVIEW` wordmark; never a real card number, CVV or expiry. |
| Card tools | `.cash-card-tools` | Two 56 px glass circles: details/settings (opens the existing details sheet) and freeze/unfreeze. Frozen state shows a "Card frozen" overlay on the card. |
| Promo / action tile | `.cash-atm-promo`, portal tiles | Rounded panel with text + original green illustration block. Used for `Withdraw money to your linked bank` (opens the existing Withdraw flow). |
| Status indicators | badges, toasts, status text | Red count badge on Activity; subtle dot for pay requests; dark toast pill; inline red errors; green completed/success. |
| Bottom sheets | existing `.sheet` + redesign overrides | Light sheet, 28 px top radius, grabber, circular close, title row; dark backdrop scrim; rise animation; used by filters, receipt, confirm, QR, card details and existing profile sheets. |
| Dialogs | existing confirm sheets | Review sheet keeps the shared layout with summary rows and one primary action; payment state changes only after the backend resolves. |
| Loading indicators | existing spinners/ skeletons | Unchanged logic, recoloured to tokens. |
| Empty states | existing empty-state pattern | Light screens: title + hint; dark screens: muted two-line message. |
| Toggles | existing `.toggle` | Green when on, grey when off, white thumb; used in Profile and card controls. |

## 4. Screen treatments

| Surface | Screens | Treatment |
| --- | --- | --- |
| Dark floral | Home, Virtual card | Original `public/cash-floral.png` under a vertical black scrim (`rgba(0,0,0,.3)` → `.04` at 40% → `.42` at 82% → black). Content sits on a black sheet or dark panels. Status bar tone dark; theme colour `#000000`. |
| Dark flat | Activity, card controls | Pure black background, white headings, 66 px row media. |
| Green | Pay | Full-bleed `#00D632`; near-black ink controls (`--ca-green-ink`); green nav. |
| Light | Profile, Cashier, Invest, Account Administration, Search, Sign in, sheets, receipts, success | White/`#F5F5F5` surfaces, black pill buttons, `#F2F2F4` tiles, black heading text. |

## 5. Honesty rules encoded in the system

- Green status panel states `Not tracked in this app` and notes that Cash App Green benefits
  are not part of this app. No progress is fabricated.
- No Savings card is shown because the app has no savings product.
- Preview cards always show `PREVIEW`, `PREVIEW CARD` or the `Preview` badge; no VISA mark.
- Test credit keeps its `Demo wallet credit` label in Activity.
- `Withdraw money to your linked bank` replaces the reference's ATM promotion and opens the
  real Withdraw flow.
- `Get paid` replaces the reference's referral promotion and opens the real QR receive flow.
- No fake merchant logos, no invented contacts, no invented balances or benefits.

## 6. Accessibility and responsive rules

- All icon-only controls have `aria-label`; nav buttons expose current page with
  `aria-current`; badges add counts in the label.
- Touch targets measured in Playwright: nav buttons 80×52 px, card tools ≥56 px, keypad
  keys ≥62 px tall, promo/action pills ≥52 px.
- Long balances shrink by breakpoint (64 → 56 px at ≤375 px) and never overflow their
  container.
- Horizontal overflow was measured at 375, 390, 402, 430, 768 and 1280 px; none.
- Motion is short and reduced-motion aware; no essential information depends on animation.
