# PegGuard

**USD Budget Guardrails for AI Agents Paying in XLM via x402 on Stellar Testnet**
*Built for **Stellar Hacks: Full Orbit** (Testnet Only • Pure TypeScript • Pre-Deployed OpenZeppelin v0.8.0 Smart Accounts)*

PegGuard lets an autonomous AI agent pay HTTP 402 (**x402**) APIs in **native XLM** while enforcing a **USD-denominated budget**. An **OpenZeppelin v0.8.0 Smart Account** enforces a rolling XLM `spending_limit` on-chain, while an off-chain **TypeScript Keeper** reads a **Reflector SEP-40** XLM/USD oracle, re-prices the remaining USD budget into XLM stroops, and halts spending to **`1` stroop** if the oracle price is missing, stale, future-dated, or jumps/crashes by $\ge 20\%$.

---

## Quick Start (One-Command Demo & Dashboard)

1. *(Optional)* Copy `.env.example` to `.env` if you want to supply existing Stellar Testnet keys. If `.env` is omitted or left blank, PegGuard automatically generates 6 role accounts (`fee`, `owner`, `keeper`, `agent`, `merchant`, `facilitator`), funds them via Testnet Friendbot with exponential backoff, and caches them in gitignored `.pegguard-wallets.json`.
2. Run the full live Stellar Testnet demo from a clean install:

```bash
npm ci && npm run demo
```

3. Start the judge-verifiable web dashboard & x402 server (no browser wallet required — loads `docs/TESTNET_PROOF.json` immediately and supports live Soroban Testnet RPC inspection):

```bash
npm start
```

Open `http://127.0.0.1:3402/` to view the verified contract IDs, USD budget math, `[MOCK]` fault-injection proof, live Soroban RPC state toggle, and clickable Stellar Expert links.

### All Verification Commands

| Command | Purpose |
|---|---|
| `npm ci && npm run demo` | Deploys a fresh OZ v0.8.0 smart account, reads Reflector XLM/USD, settles a real x402 XLM payment, injects a labeled `[MOCK]` price jump fault, halts to `1` stroop, proves raw-broadcast pre-signed Payment B fails on-chain with `#3221`, and writes `docs/TESTNET_PROOF.json` |
| `npm test` | Runs fast deterministic unit tests across `packages/chain`, `packages/keeper`, and `packages/pay` |
| `npm run test:testnet` | Runs live Stellar Testnet integration tests (`packages/pay/test/e2e.testnet.test.ts`) |
| `npm run typecheck` | Runs strict TypeScript compiler checks (`tsc --noEmit`, zero `any`) |
| `npm start` | Launches the judge web dashboard (`GET /`, `GET /api/proof`, `GET /api/live-state`) and x402 API (`GET /api/intel`) on `http://127.0.0.1:3402` |

---

## Architecture: On-Chain vs. Off-Chain Boundary

**Important:** The Soroban smart contract **never** reads the oracle price. Oracle inspection and USD-to-XLM conversion happen strictly off-chain in the TypeScript keeper; XLM spend caps and role permissions are enforced strictly on-chain by the OpenZeppelin v0.8.0 Smart Account and Spending-Limit Policy.

| Responsibility | Where It Runs | Exact Enforcement Mechanism |
|---|---|---|
| Signature verification (`preimage-v1` + CAP-71) | **On-Chain** | OpenZeppelin v0.8.0 Smart Account `__check_auth` + Ed25519 Verifier (`CAAVTMCB...5IHKN4`) |
| Rolling XLM spend cap (`spending_limit` / `period_ledgers`) | **On-Chain** | OpenZeppelin v0.8.0 Spending-Limit Policy (`CC3CEYQA...ONYPA5`), rejects excess transfers with `Error(Contract, #3221)` |
| Role isolation (`owner` vs `agent` vs `keeper`) | **On-Chain** | Context Rule 0 (`owner`, `Default`), Context Rule 1 (`agent`, `CallContract(XLM_SAC)` + `spending_limit`), Context Rule 2 (`keeper`, `CallContract(SPENDING_LIMIT_POLICY)` **only**) |
| Rejecting pre-signed over-budget transactions | **On-Chain** | Even if Payment B was simulated and signed while allowed, lowering `spending_limit` to `1` stroop causes Payment B to fail in consensus with `#3221` |
| Reading XLM/USD price (`lastprice`) | **Off-Chain** | `@pegguard/keeper` `ReflectorOracleReader` queries Reflector CEX/DEX (`CCYOZJCO...MJRN63`) with automatic fallback to Reflector Stellar DEX (`CAVLP5DH...4D6HLP`) |
| USD budget accounting & integer re-pricing | **Off-Chain** | `@pegguard/keeper` `UsdBudgetTracker` (`10^14` USD units, `10^7` stroops, pure `bigint`): `limit = already_spent_in_window + floor(remaining_usd / xlm_price)` |
| Oracle circuit breaker (stale / future / missing / $\ge 20\%$ move) | **Off-Chain** | `@pegguard/keeper` `evaluateBreaker` + `PegGuardKeeper.tick()` submits `set_spending_limit(1)` via `keeper` key; bad data never raises the limit |
| HTTP 402 challenge, verification & XLM settlement | **Off-Chain + On-Chain** | `@x402/express` + `@x402/fetch` + in-process `@x402/core` & `@x402/stellar` facilitator settling real Soroban `XLM_SAC.transfer` transactions |

---

## Security Model, Trust Disclosures & Limitations

1. **Three Separate Keys (`owner`, `keeper`, `agent`):**
   - `owner` holds Rule 0 (`Default`) to configure rules.
   - `agent` holds Rule 1 (`CallContract(XLM_SAC)` with `spending_limit` policy) and can only transfer XLM up to the active rolling limit.
   - `keeper` holds Rule 2 (`CallContract(SPENDING_LIMIT_POLICY)` **only**). It cannot transfer XLM, call other contracts, or modify account signers/rules.
2. **Keeper Can Raise the Limit & Liveness Behavior:**
   - Because `keeper` re-prices a fixed remaining USD budget as XLM fluctuates, **the keeper can also raise the XLM `spending_limit`** (for example, when XLM drops $-10\%$ against USD, more XLM stroops are needed to represent the same remaining USD budget). A compromised keeper key could raise the XLM spend cap up to the smart account's XLM balance until `owner` revokes Rule 2.
   - **If the keeper dies, crashes, or loses RPC connectivity, the last on-chain `spending_limit` remains active** on the smart account (the cap still bounds XLM spending per `period_ledgers`, rather than failing open to unlimited spend, though it stops tracking new USD price moves until the keeper resumes).
3. **Minimum Policy Limit (`1` stroop vs `0` stroops):**
   - Verified in OpenZeppelin `stellar-contracts@v0.8.0` source and live on Testnet (Gate G2): `set_spending_limit(0)` panics with `#3222` (`InvalidLimitOrPeriod`), whereas `set_spending_limit(1)` (`1` stroop = `0.0000001 XLM`) succeeds even when `cached_total_spent > 1`. Note that the upstream OZ v0.8.0 policy explicitly permits `0`-amount transfers; any non-zero transfer after a halt (`cached_total_spent >= 1` or `amount > 1`) fails on-chain with `#3221` (`SpendingLimitExceeded`).
4. **x402 Facilitator Fee Cap & Policy Event Nuance:**
   - Public `https://x402.org/facilitator` lists `exact@stellar:testnet`, but rejects OZ v0.8.0 smart-account XLM transfers with `invalid_exact_stellar_payload_fee_exceeds_maximum` because its default `maxTransactionFeeStroops` ceiling is `50,000` stroops (`0.005 XLM`), whereas Soroban smart-account `__check_auth` + `ed25519_verifier` + `spending_limit_policy` + `XLM_SAC` requires ~350k–600k stroops.
   - Additionally, `@x402/stellar@2.35.0`'s `ExactStellarScheme.validateSimulationEvents` rejects any `contract` event during `simulateTransaction` whose `topics[0] !== "transfer"`. Because `spending_limit_policy.enforce()` emits `spending_limit_enforced`, PegGuard's self-hosted `@x402/core` + `@x402/stellar` facilitator configures `maxTransactionFeeStroops: 5_000_000` and filters **only** `(contractId === SPENDING_LIMIT_POLICY_ID && topics[0] === "spending_limit_enforced")` on simulation while preserving every token/contract event check and settling real Testnet transactions.
5. **Testnet Only:** Configured exclusively for `Test SDF Network ; September 2015`. Never use mainnet keys or real funds.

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
| Demo Deployed Smart Account | `CBOA5D4P5GFEPD66F6L4WSNPCYMAO3LXUOCUHW23RNTSGOY5UDQQLFDN` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBOA5D4P5GFEPD66F6L4WSNPCYMAO3LXUOCUHW23RNTSGOY5UDQQLFDN) (from `docs/TESTNET_PROOF.json`) |

---

## Verified Live Stellar Testnet Transactions (`docs/TESTNET_PROOF.json`)

See [EVIDENCE.md](EVIDENCE.md) and [docs/TESTNET_PROOF.json](docs/TESTNET_PROOF.json) for complete gate and demo proofs.

| # | Demo Step | Status | Tx Hash (Stellar Expert Testnet) |
|---|---|---|---|
| 1 | Deploy OZ v0.8.0 Smart Account (`Rule 0`: owner) | `SUCCESS` | [`a08f333b4a0acfec1a2bd30cb7a874518676a32441505b9752985780773e532f`](https://stellar.expert/explorer/testnet/tx/a08f333b4a0acfec1a2bd30cb7a874518676a32441505b9752985780773e532f) |
| 2 | Add Rule 1 (`agent-xlm` + `spending_limit` policy) | `SUCCESS` | [`5f723809f1fc3771bee877043e0d31cfc991b2e161b83978a490ebd38c347671`](https://stellar.expert/explorer/testnet/tx/5f723809f1fc3771bee877043e0d31cfc991b2e161b83978a490ebd38c347671) |
| 3 | Add Rule 2 (`keeper-limit` scoped to policy only) | `SUCCESS` | [`cde1e11cf28a16ae4d5e75eea7d71d7a079579b58ff121bf856e8f96f58a21a3`](https://stellar.expert/explorer/testnet/tx/cde1e11cf28a16ae4d5e75eea7d71d7a079579b58ff121bf856e8f96f58a21a3) |
| 4 | Fund Smart Account with `25.0 XLM` | `SUCCESS` | [`9ed3dd1ba91e72f376f16e150dd9a5b536c36b22f4d3c48638bd1f5a28a29a0e`](https://stellar.expert/explorer/testnet/tx/9ed3dd1ba91e72f376f16e150dd9a5b536c36b22f4d3c48638bd1f5a28a29a0e) |
| 5 | Keeper Set Initial USD-Priced Limit (`$0.50` @ `$0.109353`/XLM $\to$ `45,723,102` stroops) | `SUCCESS` | [`48556cec28876d464a4bb685bbbfb655c74c6908737663b6233ef5eb689107ea`](https://stellar.expert/explorer/testnet/tx/48556cec28876d464a4bb685bbbfb655c74c6908737663b6233ef5eb689107ea) |
| 6 | **x402 Payment A** (`GET /api/intel`, `0.1 XLM`) | `SUCCESS` | [`4786f72b0408433e57941423bbac65b95112e6dc2b52dfd8ee76468dd94131fe`](https://stellar.expert/explorer/testnet/tx/4786f72b0408433e57941423bbac65b95112e6dc2b52dfd8ee76468dd94131fe) |
| 7 | Keeper Re-Price Limit After x402 Payment A (`45,577,919` stroops) | `SUCCESS` | [`097be0c63610a67af4c9ffb52f55594294839914b489d1c7180444c7f14758c5`](https://stellar.expert/explorer/testnet/tx/097be0c63610a67af4c9ffb52f55594294839914b489d1c7180444c7f14758c5) |
| 8 | Keeper Circuit-Breaker Halt (`[MOCK]` `+35%` Price Fault $\to$ `1` stroop) | `SUCCESS` | [`a79a866e32a6a782f65577bced50049922a99d4f70aeb439ad5856bca6178cd6`](https://stellar.expert/explorer/testnet/tx/a79a866e32a6a782f65577bced50049922a99d4f70aeb439ad5856bca6178cd6) |
| 9 | Pre-Signed Payment B Raw Broadcast (`0.2 XLM`, No Re-Simulation) | `FAILED` (`#3221`) | [`3d85b68c66022cd884d882de4a3f43dc96b440a6f7c3975be7dac6f7cd492594`](https://stellar.expert/explorer/testnet/tx/3d85b68c66022cd884d882de4a3f43dc96b440a6f7c3975be7dac6f7cd492594) |

---

## Mocks Disclosure

- **Zero mocked on-chain transactions, contract IDs, or balances:** Every contract deployment, rule addition, Reflector initial price read, x402 settlement, keeper `set_spending_limit` call, and `#3221` rejection executes live on Stellar Testnet.
- **Explicit `[MOCK]` fault injection (`MockFaultOracleReader`):** Used **only** in step 6 of `npm run demo` (and fault-injection tests) to deterministically simulate a `+35%` XLM/USD price spike (`MOCK: +35% XLM/USD price jump fault injection`) without waiting for a real market crash. Every mock quote carries `isMock: true`, `source: "MOCK"`, and a `"MOCK: ..."` label in CLI logs, `docs/TESTNET_PROOF.json`, `EVIDENCE.md`, and the web UI.
- **Unit test harnesses (`packages/*/test/*.unit.test.ts`):** `npm test` uses fast deterministic in-memory unit test doubles for Friendbot HTTP responses and `IChainClient` state transitions, while `npm run test:testnet` executes the full flow against live Stellar Testnet RPC.

---

## AI-Use Disclosure

PegGuard was built for **Stellar Hacks: Full Orbit** with AI coding assistance (Google Antigravity) under human architectural direction and specification constraints (`SPEC.md`). All contract IDs, OpenZeppelin v0.8.0 WASM hashes, SEP-40 Reflector oracle parameters, SDK signatures, unit tests, and live Stellar Testnet transaction hashes were verified directly against live Testnet RPC and recorded in `VERIFIED.md`, `EVIDENCE.md`, and `docs/TESTNET_PROOF.json`.
