# PegGuard

**USD Budget Guardrails for AI Agents Paying in XLM via x402 on Stellar Testnet**
*Built for **Stellar Hacks: Full Orbit** (Extended Deadline: **`2027-01-01 17:00 UTC`** • Testnet Only • Pure TypeScript • Pre-Deployed OpenZeppelin v0.8.0 Smart Accounts)*

PegGuard lets an autonomous AI agent pay HTTP 402 (**x402**) APIs in **native XLM** while enforcing a **cumulative lifetime USD budget**. An **OpenZeppelin v0.8.0 Smart Account** enforces a rolling XLM `spending_limit` on-chain, while an off-chain **TypeScript Keeper** reads a **Reflector SEP-40** XLM/USD oracle, re-prices the remaining USD budget into XLM stroops, proactively tightens the limit as old spends age past OpenZeppelin's 17,280-ledger rolling window, and halts spending to **`1` stroop** if the oracle price is missing, stale, future-dated, or jumps/crashes by $\ge 20\%$.

---

## Quick Start

### Option A — Instant Proof Dashboard (No Wallet, No Friendbot Required)

View the committed, RPC-verified Stellar Testnet proofs immediately on load:

```bash
npm ci && npm start
```

Open `http://127.0.0.1:3402/` to inspect verified contract IDs, USD budget math, the `[MOCK]` fault-injection proof, a live Soroban Testnet RPC state toggle, and clickable Stellar Expert links.

### Option B — Live Stellar Testnet Replay

*(Optional)* Copy `.env.example` to `.env` if you want to supply existing Stellar Testnet keys. If `.env` is omitted or left blank, PegGuard automatically generates 6 role accounts (`fee`, `owner`, `keeper`, `agent`, `merchant`, `facilitator`), funds them via Testnet Friendbot with exponential backoff on HTTP 429, and caches them in gitignored `.pegguard-wallets.json`.

```bash
npm ci && npm run demo
```

### All Verification Commands

| Command | Purpose |
|---|---|
| `npm ci && npm start` | Instant judge proof dashboard (`GET /`, `GET /api/proof`, `GET /api/live-state`) and x402 API (`GET /api/intel`) at `http://127.0.0.1:3402` (no Friendbot or wallet required) |
| `npm ci && npm run demo` | Deploys a fresh OZ v0.8.0 smart account, reads live Reflector XLM/USD, settles a real x402 XLM payment, injects a labeled `[MOCK]` price jump fault, halts to `1` stroop, proves raw-broadcast pre-signed Payment B fails on-chain with `#3221`, and overwrites `docs/TESTNET_PROOF.json` |
| `npm test` | Runs fast deterministic unit tests across `packages/chain`, `packages/keeper`, and `packages/pay` (22 tests including rolling-window expiry regression tests) |
| `npm run test:testnet` | Runs live Stellar Testnet integration tests (`packages/pay/test/e2e.testnet.test.ts`) |
| `npm run typecheck` | Runs strict TypeScript compiler checks (`tsc --noEmit`, zero `any`) |

---

## Architecture: On-Chain vs. Off-Chain Boundary

**Important:** The Soroban smart contract **never** reads the oracle price. Oracle inspection, cumulative lifetime USD tracking, and USD-to-XLM conversion happen strictly off-chain in the TypeScript keeper; XLM spend caps and role permissions are enforced strictly on-chain by the OpenZeppelin v0.8.0 Smart Account and Spending-Limit Policy.

| Responsibility | Where It Runs | Exact Enforcement Mechanism |
|---|---|---|
| Signature verification (`preimage-v1` + CAP-71) | **On-Chain** | OpenZeppelin v0.8.0 Smart Account `__check_auth` + Ed25519 Verifier (`CAAVTMCB...5IHKN4`) |
| Rolling XLM spend cap (`spending_limit` / `period_ledgers`) | **On-Chain** | OpenZeppelin v0.8.0 Spending-Limit Policy (`CC3CEYQA...ONYPA5`), rejects excess transfers with `Error(Contract, #3221)` |
| Role isolation (`owner` vs `agent` vs `keeper`) | **On-Chain** | Context Rule 0 (`owner`, `Default`), Context Rule 1 (`agent`, `CallContract(XLM_SAC)` + `spending_limit`), Context Rule 2 (`keeper`, `CallContract(SPENDING_LIMIT_POLICY)` **only**) |
| Rejecting pre-signed over-budget transactions | **On-Chain** | Even if Payment B was simulated and signed while allowed, lowering `spending_limit` to `1` stroop causes Payment B to fail in consensus with `#3221` |
| Reading XLM/USD price (`lastprice`) | **Off-Chain** | `@pegguard/keeper` `ReflectorOracleReader` queries Reflector CEX/DEX (`CCYOZJCO...MJRN63`) with automatic fallback to Reflector Stellar DEX (`CAVLP5DH...4D6HLP`) |
| Cumulative lifetime USD budget & expiry pruning | **Off-Chain** | `@pegguard/keeper` `UsdBudgetTracker` (`10^14` USD units, `10^7` stroops, pure `bigint`). Expired spends **never** restore `remaining_usd`; `computeActiveSpentInWindow` prunes entries with `ledger_sequence <= current_ledger.saturating_sub(period_ledgers)` and computes `limit = active_spent_in_window + floor(remaining_usd / xlm_price)` |
| Oracle circuit breaker (stale / future / missing / $\ge 20\%$ move) | **Off-Chain** | `@pegguard/keeper` `evaluateBreaker` + `PegGuardKeeper.tick()` submits `set_spending_limit(1)` via `keeper` key; bad data never raises the limit |
| HTTP 402 challenge, verification & XLM settlement | **Off-Chain + On-Chain** | `@x402/express` + `@x402/fetch` + **self-hosted in-process** `@x402/core` & `@x402/stellar` facilitator settling real Soroban `XLM_SAC.transfer` transactions |

---

## Security Model, Trust Disclosures & Limitations

1. **Three Separate Keys (`owner`, `keeper`, `agent`):**
   - `owner` holds Rule 0 (`Default`) to configure rules.
   - `agent` holds Rule 1 (`CallContract(XLM_SAC)` with `spending_limit` policy) and can only transfer XLM up to the active rolling limit.
   - `keeper` holds Rule 2 (`CallContract(SPENDING_LIMIT_POLICY)` **only**). It cannot transfer XLM, call other contracts, or modify account signers/rules.
2. **Keeper Can Raise the Limit & Liveness Behavior:**
   - Because `keeper` re-prices a fixed remaining USD budget as XLM fluctuates, **the keeper can also raise the XLM `spending_limit`** (for example, when XLM drops $-10\%$ against USD, more XLM stroops are needed to represent the same remaining USD budget). A compromised keeper key could raise the XLM spend cap up to the smart account's XLM balance until `owner` revokes Rule 2.
   - **If the keeper dies, crashes, or loses RPC connectivity, the last on-chain `spending_limit` remains active** on the smart account (the cap still bounds XLM spending per `period_ledgers`, rather than failing open to unlimited spend, though it stops tracking new USD price moves and stops pruning expired spends until the keeper resumes).
3. **Cumulative Lifetime USD Cap & Rolling-Window (17,280-Ledger) Expiry Residual Limitation:**
   - PegGuard's USD budget is a **cumulative lifetime cap**, NOT a rolling daily USD cap: expired spends never restore `remaining_usd`.
   - On every tick, the keeper fetches the live `currentLedger` alongside `get_spending_limit_data` and prunes expired history entries (`ledger_sequence <= current_ledger - period_ledgers`) matching OpenZeppelin v0.8.0's `cleanup_old_entries`, proactively lowering `spending_limit` so headroom returns to `floor(remaining_usd / price)`.
   - **Unfixable off-chain residual limitation:** Because OpenZeppelin's unmodified `spending_limit` policy only tracks XLM amounts over a rolling 17,280-ledger window (and cannot read USD prices on-chain), **between the exact ledger an old spend expires and the keeper's next tightening transaction (or if the keeper dies), on-chain headroom can temporarily expand by the expired XLM amount**.
4. **Minimum Policy Limit (`1` stroop vs `0` stroops):**
   - Verified in OpenZeppelin `stellar-contracts@v0.8.0` source and live on Testnet (Gate G2): `set_spending_limit(0)` panics with `#3222` (`InvalidLimitOrPeriod`), whereas `set_spending_limit(1)` (`1` stroop = `0.0000001 XLM`) succeeds even when `cached_total_spent > 1`. Note that the upstream OZ v0.8.0 policy explicitly permits `0`-amount transfers; any non-zero transfer after a halt (`cached_total_spent >= 1` or `amount > 1`) fails on-chain with `#3221` (`SpendingLimitExceeded`).
5. **x402 Facilitator Choice (Self-Hosted vs. `https://x402.org/facilitator`):**
   - Public `https://x402.org/facilitator` lists `exact@stellar:testnet`, but rejected PegGuard's OZ v0.8.0 smart-account XLM payment in Gate G3 with **`invalid_exact_stellar_payload_fee_exceeds_maximum`** because its default `maxTransactionFeeStroops` ceiling is `50,000` stroops (`0.005 XLM`), whereas Soroban smart-account `__check_auth` + `ed25519_verifier` + `spending_limit_policy` + `XLM_SAC` requires ~350k–600k stroops in resource fees.
   - Therefore, our **self-hosted in-process facilitator** (`@x402/core` `x402Facilitator` + `@x402/stellar` `ExactStellarScheme` with `maxTransactionFeeStroops: 5_000_000` and `inclusionFeeStroops: 10_000`) settles all live demo and test x402 payments on Stellar Testnet.
   - Additionally, `@x402/stellar@2.35.0`'s `ExactStellarScheme.validateSimulationEvents` rejects any `contract` event during `simulateTransaction` whose `topics[0] !== "transfer"`. Because `spending_limit_policy.enforce()` emits `spending_limit_enforced`, our local RPC adapter strips **only** `(contractId === SPENDING_LIMIT_POLICY_ID && topics[0] === "spending_limit_enforced")` on simulation while preserving every token/contract event check and settling real Testnet transactions.
6. **Testnet Only:** Configured exclusively for `Test SDF Network ; September 2015`. Never use mainnet keys or real funds.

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
| Demo Deployed Smart Account | `CCOXPOTYHZSOOVGJPARPFJGMQ2ZRQ7W67NAIL3PFSTQXEPFWBH6MMSBT` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCOXPOTYHZSOOVGJPARPFJGMQ2ZRQ7W67NAIL3PFSTQXEPFWBH6MMSBT) (from `docs/TESTNET_PROOF.json`) |

---

## Verified Live Stellar Testnet Transactions (`docs/TESTNET_PROOF.json`)

See [EVIDENCE.md](EVIDENCE.md) and [docs/TESTNET_PROOF.json](docs/TESTNET_PROOF.json) for complete gate proofs, the Step 5 vs Step 7 oracle math verification, and all transaction hashes.

| # | Demo Step | Status | Tx Hash (Stellar Expert Testnet) |
|---|---|---|---|
| 1 | Deploy OZ v0.8.0 Smart Account (`Rule 0`: owner) | `SUCCESS` | [`abc3c8055d056907155294535e5427409efb3297802e5c4ea9238f7033398092`](https://stellar.expert/explorer/testnet/tx/abc3c8055d056907155294535e5427409efb3297802e5c4ea9238f7033398092) |
| 2 | Add Rule 1 (`agent-xlm` + `spending_limit` policy) | `SUCCESS` | [`eb09e40119f45b9780df63a1b3a6a689cde6426717d89ce6272a4515a4ed7dba`](https://stellar.expert/explorer/testnet/tx/eb09e40119f45b9780df63a1b3a6a689cde6426717d89ce6272a4515a4ed7dba) |
| 3 | Add Rule 2 (`keeper-limit` scoped to policy only) | `SUCCESS` | [`d25805e18a382aad3d5255f320a8eedc76496d93ec10c0479051126b49c1792c`](https://stellar.expert/explorer/testnet/tx/d25805e18a382aad3d5255f320a8eedc76496d93ec10c0479051126b49c1792c) |
| 4 | Fund Smart Account with `25.0 XLM` | `SUCCESS` | [`d19011ba00e70f77d1c79952305d4d24a369ecb542e0a444843b0c67432be913`](https://stellar.expert/explorer/testnet/tx/d19011ba00e70f77d1c79952305d4d24a369ecb542e0a444843b0c67432be913) |
| 5 | Keeper Set Initial USD-Priced Limit (`$0.50` @ `10955358400756` USD14 $\to$ `45,639,766` stroops, live Reflector) | `SUCCESS` | [`bdc64005f4c072f1f92e03f53a5cffcbbaa2ed42752c77a928f9ab5e5afe9b24`](https://stellar.expert/explorer/testnet/tx/bdc64005f4c072f1f92e03f53a5cffcbbaa2ed42752c77a928f9ab5e5afe9b24) |
| 6 | **x402 Payment A** (`GET /api/intel`, `0.1 XLM`, self-hosted facilitator) | `SUCCESS` | [`6af8488d78dfc012b504c9246c9dfdb7dd602815135fd96666f98dacb562a8f1`](https://stellar.expert/explorer/testnet/tx/6af8488d78dfc012b504c9246c9dfdb7dd602815135fd96666f98dacb562a8f1) |
| 7 | Keeper Circuit-Breaker Halt (`[MOCK]` `+35%` Price Fault $\to$ `1` stroop) | `SUCCESS` | [`6556b05e46923409d92cdc99fb5c22b9c648f862e2d5b8fc49184ac1aba72e1d`](https://stellar.expert/explorer/testnet/tx/6556b05e46923409d92cdc99fb5c22b9c648f862e2d5b8fc49184ac1aba72e1d) |
| 8 | Pre-Signed Payment B Raw Broadcast (`0.2 XLM`, No Re-Simulation) | `FAILED` (`#3221`) | [`50038dccd7f0a3db54ac594caa054f589dc94fce7957aec5177c9b46a93a608d`](https://stellar.expert/explorer/testnet/tx/50038dccd7f0a3db54ac594caa054f589dc94fce7957aec5177c9b46a93a608d) |

*(Note: After x402 Payment A in this run, Reflector remained in the same 300s candle `ts=1798596000` at `10955358400756` USD14, so `1_000_000 + floor(48_904_464_159_925 * 10_000_000 / 10_955_358_400_756) = 45,639,766` stroops matched the existing on-chain limit and no redundant `set_spending_limit` tx was needed.)*

---

## Mocks Disclosure

- **Zero mocked on-chain transactions, contract IDs, or balances:** Every contract deployment, rule addition, **live Reflector SEP-40 initial/re-price read**, x402 settlement, keeper `set_spending_limit` call, and `#3221` rejection executes live on Stellar Testnet.
- **Explicit `[MOCK]` fault injection (`MockFaultOracleReader`):** Used **only** in the circuit-breaker halt step of `npm run demo` (and fault-injection tests) to deterministically simulate a `+35%` XLM/USD price spike (`MOCK: +35% XLM/USD price jump fault injection`) without waiting for a real market crash. Every mock quote carries `isMock: true`, `source: "MOCK"`, and a `"MOCK: ..."` label in CLI logs, `docs/TESTNET_PROOF.json`, `EVIDENCE.md`, and the web UI.
- **Unit test harnesses (`packages/*/test/*.unit.test.ts`):** `npm test` uses fast deterministic in-memory unit test doubles for Friendbot HTTP responses and `IChainClient` state transitions, while `npm run test:testnet` executes the full flow against live Stellar Testnet RPC.

---

## AI-Use Disclosure

PegGuard was built for **Stellar Hacks: Full Orbit** (extended deadline `2027-01-01 17:00 UTC`) with AI coding assistance (Google Antigravity) under human architectural direction and specification constraints (`SPEC.md`). All contract IDs, OpenZeppelin v0.8.0 WASM hashes, SEP-40 Reflector oracle parameters, SDK signatures, unit tests, and live Stellar Testnet transaction hashes were verified directly against live Testnet RPC and recorded in `VERIFIED.md`, `EVIDENCE.md`, and `docs/TESTNET_PROOF.json`.
