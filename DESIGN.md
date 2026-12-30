# PegGuard — Visual & Layout Specification

## 1. Aesthetic Direction: "Swiss Financial Audit Sheet"
PegGuard is a financial guardrail and on-chain enforcement system, not a crypto casino. The UI must feel like a precision clearinghouse report, Mercury/Stripe Treasury ledger, or security audit specification—calm, light, high-contrast, and brutally scannable.

### Strict Bans (Do NOT generate any of these)
- NO dark mode, dark navy (`#0b1120`, `slate-950`, `slate-900`), or dark gradients.
- NO `rounded-xl` / `rounded-2xl` floating cards with `border-slate-800` stacked inside boxes.
- NO neon teal, glowing emerald, or tinted full-width alert banners.
- NO walls of unformatted bullet points above the main financial metrics.
- NO broken mid-word inline code wraps (e.g., `CallContract(SP` wrapping onto the next line).

---

## 2. Color System (Light Paper + Ink + Functional Accents)
Define these as CSS variables in `:root`:

- `--bg-canvas`: `#F6F5F0` (warm archival off-white page background)
- `--bg-surface`: `#FFFFFF` (crisp white for primary ledger/data panels)
- `--bg-recessed`: `#EFECE6` (subtle warm stone for table headers, segmented track, inline code chips)
- `--ink-primary`: `#111110` (near-black primary typography & numbers)
- `--ink-secondary`: `#52524E` (labels, metadata, descriptions)
- `--ink-muted`: `#85847E` (timestamps, units, secondary captions)
- `--border-hairline`: `#DCD9D0` (1px structural grid lines and section dividers)
- `--border-strong`: `#111110` (active tabs, primary buttons, key ledger underlines)

### Semantic Accents (Use sparingly—signal only, never decoration)
- `--accent-verified`: `#14532D` text on `#E7F3EC` fill (Verified Testnet Proof / Active Cap)
- `--accent-halt`: `#991B1B` text on `#FCEAEA` fill (Circuit Breaker / `#3221` Hard Halt)
- `--accent-link`: `#1D4ED8` (Stellar Expert external contract & tx links)
- `--accent-bar-spent`: `#111110` (spent portion of USD budget bar)
- `--accent-bar-track`: `#E5E2D9` (remaining budget track)

---

## 3. Typography (IBM Plex Superfamily)
Load from Google Fonts:
`https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Serif:wght@500;600&display=swap`

- **Brand / Section Titles**: `'IBM Plex Serif', Georgia, serif` (weight 600, tight tracking `-0.02em`)
- **UI & Body Copy**: `'IBM Plex Sans', sans-serif` (14–15px body, line-height `1.55`)
- **Numbers, USD, Stroops, Addresses, Error Codes, Timestamps**: `'IBM Plex Mono', monospace` with `font-variant-numeric: tabular-nums`
- **Eyebrow Labels**: `11px`, uppercase, `letter-spacing: 0.08em`, weight `600`, `--ink-secondary`

---

## 4. Geometry & Surfaces
- **Border Radius**: Maximum `2px`–`4px` (sharp editorial corners). Buttons and segmented controls: `3px`. Badges: `2px` square tags, NOT rounded pills (`rounded-full` is forbidden except for a 6px status dot).
- **Elevation**: Zero drop shadows (`box-shadow: none`). Separate regions with `1px solid var(--border-hairline)` full-width rules and generous whitespace (`32px–48px` vertical rhythm).
- **Container**: Centered `max-width: 1120px`, horizontal padding `24px–32px`.

---

## 5. Layout Hierarchy (Fix the Information Architecture)

Reorganize the page top-to-bottom so live financial proof is immediately visible above the fold:

### A. Masthead Bar (Compact, single top band with bottom 1px hairline)
- **Left**: `PegGuard` in `IBM Plex Serif` (28px) + inline square mono tag `STELLAR:TESTNET` + crisp 1-line subtitle beneath it.
- **Right**: Segmented 2-option toggle (`Verified Proof` | `Live RPC`) inside a `--bg-recessed` track with a solid `#111110` active state + minimal outlined `Refresh` button.

### B. Slim Proof Verification Strip (Single-row metadata bar, NOT a giant green box)
- Full-width `40px`-tall hairline-bordered strip (`--bg-surface`) with a 6px green dot:
  - Left: `VERIFIED TESTNET PROOF` · `2026-12-30T10:55:39.357Z` (mono)
  - Right: `No wallet required · All contracts & txs verifiable on Stellar Expert ↗`

### C. Hero Budget & Guardrail Strip (Move ABOVE the architecture docs!)
- Full-width white ledger block with a top `2px solid #111110` rule and `1px` vertical dividers between 3 equal columns (NOT 3 separate floating cards):
  1. `INITIAL USD BUDGET` → `$0.500000` (32px `IBM Plex Mono`, weight 600)
  2. `SPENT USD (X402)` → `$0.010927` + `% used` micro-caption
  3. `REMAINING USD BUDGET` → `$0.489072` + current rolling XLM cap / stroop limit below
- Directly beneath the 3 columns inside the same ledger block: a clean **6px horizontal budget utilization bar** showing spent vs. remaining cap and a crisp mono callout for the `1 stroop` hard-halt floor.

### D. Live Transactions / Proof Table & Enforcement State (Keep all existing dynamic data)
- Render all existing transaction logs, contract links, oracle price feeds, and verification proofs in clean hairline tables (`border-collapse`, `12px–13px` rows, `IBM Plex Mono` for hashes/amounts, right-aligned numbers, clickable Stellar Expert links with `↗`).

### E. System Architecture Specification (Refactored from bullet walls into a structured 2-column Spec Grid)
- Place **below** the live budget & proof sections (or behind an expandable "Enforcement Architecture & Trust Model" section header so the live dashboard stays uncluttered).
- Render `ON-CHAIN: OpenZeppelin v0.8.0 Smart Account` (left) and `OFF-CHAIN: TypeScript Keeper & Reflector SEP-40` (right) separated by a crisp `1px` vertical divider—NO outer rounded cards.
- Replace long paragraph bullets with structured **Key → Value specification rows**:
  - e.g., `Rolling Cap` | `Spending Limit Policy` (`period_ledgers` = 17,280 ≈ 24h on Native XLM SAC)
  - `Role Separation` | compact 3-row mini-table for `Rule 0 (Owner)`, `Rule 1 (Agent)`, `Rule 2 (Keeper)` so long symbols like `CallContract(SPENDING_LIMIT_POLICY)` use `white-space: nowrap` inside clean horizontal-scroll or monospace code tags without ugly mid-word line breaks.
  - `Hard Halt` | `#3221 (SpendingLimitExceeded)` at `1 stroop` (styled with subtle `--accent-halt` tag).
  - `Oracle & Circuit Breaker` | cleanly lists primary/fallback Reflector addresses (`CCYOZJ...MJRN63`, `CAVLP5...4D6HLP`) with copy/explorer links and explicit `≥20%` / stale halt thresholds.