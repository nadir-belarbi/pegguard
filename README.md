# PegGuard

**USD budget guardrails for AI agents paying HTTP 402 (x402) APIs in native XLM on Stellar Testnet — powered by OpenZeppelin v0.8.0 Smart Accounts and Reflector SEP-40 oracles.**

- **Instant judge verification (no wallet, no Friendbot):** `npm ci && npm start` → open `http://127.0.0.1:3402/`
- **Canonical on-chain `#3221` halt proof (`FAILED`):** [`740de9fba2a97a344ecd656f81f5ff567cacfdd3482f84069702599a07640eac`](https://stellar.expert/explorer/testnet/tx/740de9fba2a97a344ecd656f81f5ff567cacfdd3482f84069702599a07640eac)
- **Canonical Smart Account:** [`CB57XFPE7H4DU2RWLFYMJ6LGZTZTDPD6ZNAZQK4QN7V57FLKGSTXLQIP`](https://stellar.expert/explorer/testnet/contract/CB57XFPE7H4DU2RWLFYMJ6LGZTZTDPD6ZNAZQK4QN7V57FLKGSTXLQIP)
- **Hackathon:** *Stellar Hacks: Full Orbit* (extended deadline: **`2027-01-01 17:00 UTC`** • Testnet Only • Pure TypeScript)

An **OpenZeppelin v0.8.0 Smart Account** enforces a rolling XLM `spending_limit` on-chain, while an off-chain **TypeScript Keeper** reads **Reflector SEP-40** XLM/USD prices, reconciles on-chain spend history, re-prices remaining USD into XLM stroops, proactively tightens the limit as spends age past the 17,280-ledger rolling window, and halts spending to **`1` stroop** if the price is missing, stale, future-dated, or jumps/crashes by $\ge 20\%$.

---

## Quick Start

### Option A — Instant Proof Dashboard (No Wallet, No Friendbot Required)

```bash
npm ci && npm start
```

Open `http://127.0.0.1:3402/` to view verified contract IDs, USD budget math, the `[MOCK]` fault-injection proof, a live Soroban Testnet RPC state toggle, and clickable Stellar Expert links loaded from committed `docs/TESTNET_PROOF.json`.

### Option B — Live Stellar Testnet Replay

*(Optional)* Copy `.env.example` to `.env` to supply existing Stellar Testnet keys. If `.env` is omitted or left blank, PegGuard generates 6 role accounts (`fee`, `owner`, `keeper`, `agent`, `merchant`, `facilitator`), funds them via Friendbot with exponential backoff on HTTP 429, and caches them in gitignored `.pegguard-wallets.json`.

```bash
npm ci && npm run demo
```

### All Verification Commands

| Command | Purpose |
|---|---|
| `npm ci && npm start` | Instant judge proof dashboard (`GET /`, `GET /api/proof`, `GET /api/live-state`) and x402 API (`GET /api/intel`) at `http://127.0.0.1:3402` (no Friendbot or wallet required) |
| `npm ci && npm run demo` | Deploys a fresh OZ v0.8.0 smart account, reads live Reflector XLM/USD, settles a real x402 XLM payment, injects a labeled `[MOCK]` price jump fault, halts to `1` stroop, proves raw-broadcast pre-signed Payment B fails on-chain with `#3221`, and overwrites `docs/TESTNET_PROOF.json` |
| `npm test` | Runs fast deterministic unit tests across `packages/chain`, `packages/keeper`, and `packages/pay` (24 tests covering pricing, breaker, rolling-window expiry, direct-payment bypass reconciliation, and restart persistence) |
| `npm run test:testnet` | Runs live Stellar Testnet integration tests (`packages/pay/test/e2e.testnet.test.ts`) |
| `npm run typecheck` | Runs strict TypeScript compiler checks (`tsc --noEmit`, zero `any`) |

---

## Architecture: On-Chain vs. Off-Chain Boundary

**Important:** The Soroban smart contract **never** reads the oracle price. Oracle inspection, USD accounting, and USD-to-XLM conversion happen strictly off-chain in the TypeScript keeper; XLM spend caps and role permissions are enforced strictly on-chain by the OpenZeppelin v0.8.0 Smart Account and Spending-Limit Policy.

| Responsibility | Where It Runs | Exact Enforcement Mechanism |
|---|---|---|
| Signature verification (`preimage-v1` + CAP-71) | **On-Chain** | OpenZeppelin v0.8.0 Smart Account `__check_auth` + Ed25519 Verifier (`CAAVTMCB...5IHKN4`) |
| Rolling XLM spend cap (`spending_limit` / `period_ledgers`) | **On-Chain** | OpenZeppelin v0.8.0 Spending-Limit Policy (`CC3CEYQA...ONYPA5`), rejects excess transfers with `Error(Contract, #3221)` |
| Role isolation (`owner` vs `agent` vs `keeper`) | **On-Chain** | Context Rule 0 (`owner`, `Default`), Context Rule 1 (`agent`, `CallContract(XLM_SAC)` + `spending_limit`), Context Rule 2 (`keeper`, `CallContract(SPENDING_LIMIT_POLICY)` **only**) |
| Rejecting pre-signed over-budget transactions | **On-Chain** | Even if Payment B was simulated and signed while allowed, lowering `spending_limit` to `1` stroop causes Payment B to fail in consensus with `#3221` |
| Reading XLM/USD price (`lastprice`) | **Off-Chain** | `@pegguard/keeper` `ReflectorOracleReader` queries Reflector CEX/DEX (`CCYOZJCO...MJRN63`) with automatic fallback to Reflector Stellar DEX (`CAVLP5DH...4D6HLP`) |
| Cumulative USD budget, bypass reconciliation & expiry pruning | **Off-Chain** | `@pegguard/keeper` `UsdBudgetTracker` (`10^14` USD units, `10^7` stroops, pure `bigint`). Reconciles unrecorded on-chain `spending_history` entries on healthy ticks; prunes `ledger_sequence <= current_ledger.saturating_sub(period_ledgers)` and computes `limit = active_spent_in_window + floor(remaining_usd / xlm_price)` |
| Keeper restart persistence (optional) | **Off-Chain** | Per-smart-account JSON state file (`stateFilePath`, e.g., gitignored `.pegguard-state.json`) saving `remainingUsd14`, `spentUsd14`, `lastHealthyPriceUsd14`, `unmatchedRecordedStroops`, and `seenHistoryCounts` |
| Oracle circuit breaker (stale / future / missing / $\ge 20\%$ move) | **Off-Chain** | `@pegguard/keeper` `evaluateBreaker` + `PegGuardKeeper.tick()` submits `set_spending_limit(1)` via `keeper` key; bad data never raises the limit |
| HTTP 402 challenge, verification & XLM settlement | **Off-Chain + On-Chain** | `@x402/express` + `@x402/fetch` + **self-hosted in-process** `@x402/core` & `@x402/stellar` facilitator settling real Soroban `XLM_SAC.transfer` transactions |

---

## Security Model, Trust Disclosures & Limitations

1. **Three Separate Keys (`owner`, `keeper`, `agent`):**
   - `owner` holds Rule 0 (`Default`) to configure rules.
   - `agent` holds Rule 1 (`CallContract(XLM_SAC)` with `spending_limit` policy) and can only transfer XLM up to the active rolling limit.
   - `keeper` holds Rule 2 (`CallContract(SPENDING_LIMIT_POLICY)` **only**). It cannot transfer XLM, call other contracts, or modify account signers/rules.
2. **Keeper Can Raise the Limit & Liveness Behavior:**
   - Because `keeper` re-prices remaining USD as XLM fluctuates, **the keeper can also raise the XLM `spending_limit`** (for example, when XLM drops $-10\%$ against USD). A compromised keeper key could raise the XLM cap up to the smart account's balance until `owner` revokes Rule 2.
   - **If the keeper dies, crashes, or loses RPC connectivity, the last on-chain `spending_limit` remains active** (it still bounds XLM spend per `period_ledgers` rather than failing open to unlimited spend, though it stops re-pricing USD moves and pruning expired spends until the keeper resumes).
3. **Cumulative USD Cap & Rolling-Window (17,280-Ledger) Residual Limitation:**
   - PegGuard tracks a cumulative USD budget: expired spends never restore `remaining_usd` in the keeper, and `computeActiveSpentInWindow` prunes entries with `ledger_sequence <= current_ledger - period_ledgers` to proactively tighten `spending_limit`.
   - **Residual limitation:** Because OpenZeppelin's unmodified `spending_limit` policy only tracks XLM amounts over a rolling 17,280-ledger window (and never reads USD prices on-chain), **between the exact ledger an old spend expires and the keeper's next tightening tx (or if the keeper dies), on-chain headroom can temporarily expand by the expired XLM amount**.
4. **Direct-Payment Bypass Reconciliation & Residual Limitation:**
   - On every healthy tick, `PegGuardKeeper.reconcileOnChainHistory()` compares newly observed on-chain `spending_history` entries against `unmatchedRecordedStroops` and deducts any unrecorded direct XLM SAC transfer from `remaining_usd` at the validated oracle price — preventing both immediate limit amplification and post-expiry double-spend (verified by unit tests).
   - **Residual limitation:** If a compromised agent executes a direct XLM SAC bypass AND the keeper stays offline for longer than `17,280` ledgers so that entry is evicted from on-chain `spending_history` before the keeper observes it, the off-chain keeper cannot recover that spend without an external Soroban event indexer.
5. **Keeper Restart Persistence:**
   - Pass `stateFilePath` (e.g., gitignored `.pegguard-state.json`) to `PegGuardKeeper` to persist `remainingUsd14`, `spentUsd14`, `lastHealthyPriceUsd14`, `unmatchedRecordedStroops`, and `seenHistoryCounts` per smart account across restarts (verified by unit tests). Without `stateFilePath` (or if the local file is lost), off-chain USD tracking resets on restart.
6. **Minimum Policy Limit (`1` stroop vs `0` stroops):**
   - Verified in OZ v0.8.0 source and live on Testnet (Gate G2): `set_spending_limit(0)` panics with `#3222` (`InvalidLimitOrPeriod`); `set_spending_limit(1)` (`1` stroop) succeeds even when `cached_total_spent > 1`. The upstream policy permits `0`-amount transfers; any non-zero transfer after a halt fails on-chain with `#3221` (`SpendingLimitExceeded`).
7. **x402 Facilitator Choice (Self-Hosted vs. `https://x402.org/facilitator`):**
   - Public `https://x402.org/facilitator` lists `exact@stellar:testnet`, but rejected PegGuard's OZ v0.8.0 smart-account XLM payment in Gate G3 with **`invalid_exact_stellar_payload_fee_exceeds_maximum`** (default `50,000` stroop fee ceiling vs. ~350k–600k stroops required for `__check_auth` + `ed25519_verifier` + `spending_limit_policy` + `XLM_SAC`).
   - PegGuard therefore uses a **self-hosted in-process facilitator** (`@x402/core` + `@x402/stellar`, `maxTransactionFeeStroops: 5_000_000`, `inclusionFeeStroops: 10_000`) with a surgical RPC adapter that strips **only** `(contractId === SPENDING_LIMIT_POLICY_ID && topics[0] === "spending_limit_enforced")` on `simulateTransaction` while preserving all token/contract event checks.
8. **Testnet Only:** Configured exclusively for `Test SDF Network ; September 2015`. Never use mainnet keys or real funds.

---

## Verified Contract IDs & WASM Hashes (Stellar Testnet)

Full provenance and RPC verification outputs are documented in [VERIFIED.md](VERIFIED.md).

| Component | Identifier | Explorer / Notes |
|---|---|---|
| OZ v0.8.0 Smart Account WASM | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` | `48,273` bytes (`OpenZeppelin/stellar-contracts@v0.8.0`) |
| OZ v0.8.0 Ed25519 Verifier | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4) |
| OZ v0.8.0 Spending-Limit Policy | `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5) |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| Reflector CEX/DEX Oracle (Primary) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) (`decimals=14`, `resolution=300s`) |
| Reflector Stellar DEX Oracle (Fallback) | `CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP) |
| Demo Deployed Smart Account | `CB57XFPE7H4DU2RWLFYMJ6LGZTZTDPD6ZNAZQK4QN7V57FLKGSTXLQIP` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CB57XFPE7H4DU2RWLFYMJ6LGZTZTDPD6ZNAZQK4QN7V57FLKGSTXLQIP) (from `docs/TESTNET_PROOF.json`) |

---

## Verified Live Stellar Testnet Transactions (`docs/TESTNET_PROOF.json`)

See [EVIDENCE.md](EVIDENCE.md) and [docs/TESTNET_PROOF.json](docs/TESTNET_PROOF.json) for complete gate proofs, the Step 5 vs Step 7 oracle math verification, and tx-count explanation (8 txs when Reflector stays inside one 300s candle vs 9 txs if it crosses a candle boundary).

| # | Demo Step | Status | Tx Hash (Stellar Expert Testnet) |
|---|---|---|---|
| 1 | Deploy OZ v0.8.0 Smart Account (`Rule 0`: owner) | `SUCCESS` | [`cf015542bb40a7a44af8d35a2179fb81c8e08160843cafe4cb9c9c747ce30b06`](https://stellar.expert/explorer/testnet/tx/cf015542bb40a7a44af8d35a2179fb81c8e08160843cafe4cb9c9c747ce30b06) |
| 2 | Add Rule 1 (`agent-xlm` + `spending_limit` policy) | `SUCCESS` | [`4e22d2eae885c46f6297660b9c771f37f4d77c9cf50045f189c70580bbacee38`](https://stellar.expert/explorer/testnet/tx/4e22d2eae885c46f6297660b9c771f37f4d77c9cf50045f189c70580bbacee38) |
| 3 | Add Rule 2 (`keeper-limit` scoped to policy only) | `SUCCESS` | [`8b3953ba0eeb08a0e8d4511fb9d0d43021aa19e752148ad5e1614522bf57e4b0`](https://stellar.expert/explorer/testnet/tx/8b3953ba0eeb08a0e8d4511fb9d0d43021aa19e752148ad5e1614522bf57e4b0) |
| 4 | Fund Smart Account with `25.0 XLM` | `SUCCESS` | [`f7b790b0e546be7096c5019fb725e3838deafbd3b832668d069a1263a1cdb777`](https://stellar.expert/explorer/testnet/tx/f7b790b0e546be7096c5019fb725e3838deafbd3b832668d069a1263a1cdb777) |
| 5 | Keeper Set Initial USD-Priced Limit (`$0.50` @ `10927173254464` USD14 $\to$ `45,757,488` stroops, live Reflector) | `SUCCESS` | [`4de8f37d84d8e91192ba1b62fc12c1ce0c4555da37797fee376c8621454e31be`](https://stellar.expert/explorer/testnet/tx/4de8f37d84d8e91192ba1b62fc12c1ce0c4555da37797fee376c8621454e31be) |
| 6 | **x402 Payment A** (`GET /api/intel`, `0.1 XLM`, self-hosted facilitator) | `SUCCESS` | [`da9a8f81c8edf251e9b3ec7d3cbea29f9996a20e16e7f6c63052ea32c83a0b25`](https://stellar.expert/explorer/testnet/tx/da9a8f81c8edf251e9b3ec7d3cbea29f9996a20e16e7f6c63052ea32c83a0b25) |
| 7 | Keeper Circuit-Breaker Halt (`[MOCK]` `+35%` Price Fault $\to$ `1` stroop) | `SUCCESS` | [`2e184c2be08b1bf14350d59f16d17db84dec87dbf6631402a48cf86fd6323bed`](https://stellar.expert/explorer/testnet/tx/2e184c2be08b1bf14350d59f16d17db84dec87dbf6631402a48cf86fd6323bed) |
| 8 | Pre-Signed Payment B Raw Broadcast (`0.2 XLM`, No Re-Simulation) | `FAILED` (`#3221`) | [`740de9fba2a97a344ecd656f81f5ff567cacfdd3482f84069702599a07640eac`](https://stellar.expert/explorer/testnet/tx/740de9fba2a97a344ecd656f81f5ff567cacfdd3482f84069702599a07640eac) |

---

## Mocks Disclosure

- **Zero mocked on-chain transactions, contract IDs, or balances:** Every contract deployment, rule addition, **live Reflector SEP-40 initial/re-price read**, x402 settlement, keeper `set_spending_limit` call, and `#3221` rejection executes live on Stellar Testnet.
- **Explicit `[MOCK]` fault injection (`MockFaultOracleReader`):** Used **only** in the circuit-breaker halt step of `npm run demo` (and fault-injection tests) to deterministically simulate a `+35%` XLM/USD price spike (`MOCK: +35% XLM/USD price jump fault injection`) without waiting for a real market crash. Every mock quote carries `isMock: true`, `source: "MOCK"`, and a `"MOCK: ..."` label in CLI logs, `docs/TESTNET_PROOF.json`, `EVIDENCE.md`, and the web UI.
- **Unit test harnesses (`packages/*/test/*.unit.test.ts`):** `npm test` uses fast deterministic in-memory unit test doubles for Friendbot HTTP responses and `IChainClient` state transitions, while `npm run test:testnet` executes the full flow against live Stellar Testnet RPC.

---

## AI-Use Disclosure

PegGuard was built for **Stellar Hacks: Full Orbit** (extended deadline `2027-01-01 17:00 UTC`) with AI coding assistance (Google Antigravity) under human architectural direction and specification constraints (`SPEC.md`). All contract IDs, OpenZeppelin v0.8.0 WASM hashes, SEP-40 Reflector oracle parameters, SDK signatures, unit tests, and live Stellar Testnet transaction hashes were verified directly against live Testnet RPC and recorded in `VERIFIED.md`, `EVIDENCE.md`, and `docs/TESTNET_PROOF.json`.
