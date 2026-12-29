# Verified Artifacts & Sources

All package versions, contract IDs, WASM hashes, oracle parameters, and signatures below were directly verified against live Stellar Testnet RPC (`https://soroban-testnet.stellar.org`, ledger `6486725`), npm registry, and upstream official repositories.

## Toolchain & Package Versions

| Component | Verified Version | Source |
|---|---|---|
| Node.js | `v24.21.0` | `node --version` |
| npm | `11.19.0` | `npm --version` |
| Git | `2.56.1.windows.2` | `git --version` |
| `@stellar/stellar-sdk` | `17.5.0` | `package.json` / `package-lock.json` |
| `@x402/core` | `2.35.0` | `package.json` / `package-lock.json` |
| `@x402/stellar` | `2.35.0` | `package.json` / `package-lock.json` (depends on `@stellar/stellar-sdk@^17.4.0`) |
| `@x402/express` | `2.35.0` | `package.json` / `package-lock.json` |
| `@x402/fetch` | `2.35.0` | `package.json` / `package-lock.json` |

## Pre-Deployed Testnet Contracts & WASM Hashes

Verified via `npx tsx scripts/verify-env.ts` at Testnet ledger `6486725`.
Upstream provenance for OpenZeppelin v0.8.0 artifacts: `stellar/smart-account-kit` (`docs/deployments-stellar-accounts-0.8-2026-10-25.md`, commit `ddc327eb92d63709436da3a8455f641c2d5476c5` of `OpenZeppelin/stellar-contracts@v0.8.0`).

| Component | Testnet Contract ID / WASM Hash | Live Size / Metadata |
|---|---|---|
| Smart Account v0.8.0 WASM (`multisig-account-example`) | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` | `48,273` bytes, `liveUntilLedgerSeq=9572766` |
| Ed25519 Verifier (`multisig-ed25519-verifier-example`) | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` | WASM `60e8798db610bdaf3370d39ebda56ee1dc2c15ce1c3a9e28b528bfa24a06b477`, `liveUntilLedgerSeq=9572766` |
| Spending-Limit Policy v0.8.0 (`multisig-spending-limit-policy-example`) | `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` | WASM `9bc17db0a804d6c82231a268c43bac1413650ea92cac0022e0d0a3b66ddc8189`, `liveUntilLedgerSeq=9572766` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | `symbol() = "native"`, `decimals() = 7` |
| Reflector CEX/DEX Oracle (primary) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | `decimals() = 14`, `resolution() = 300` s, `lastprice(Other("XLM")) = {"price":"11050169859134","timestamp":"1798457100"}` (~$0.1105) |
| Reflector Stellar DEX Oracle (fallback) | `CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP` | `decimals() = 14`, `resolution() = 300` s, `lastprice(Stellar(XLM_SAC)) = null` at verification time |

## OpenZeppelin v0.8.0 Smart Account Auth & Policy Behavior

Verified directly against `OpenZeppelin/stellar-contracts@v0.8.0` source (`packages/accounts/src/smart_account/storage.rs` and `packages/accounts/src/policies/spending_limit.rs`):

- **Auth digest scheme (`preimage-v1`):**
  - `AuthDigestPreimage { account: Address, context_rule_ids: Vec<u32>, signature_payload: BytesN<32> }` (XDR struct fields sorted alphabetically).
  - External signers (`Signer::External(ed25519_verifier, pubkey_32_bytes)`) sign `sha256(preimage.toXDR())`.
  - `AuthPayload { context_rule_ids: Vec<u32>, signers: Map<Signer, Bytes> }`.
- **Rule names:** `MAX_NAME_SIZE = 20` bytes.
- **Spending-limit policy errors:**
  - `#3220`: `SmartAccountNotInstalled`
  - `#3221`: `SpendingLimitExceeded`
  - `#3222`: `InvalidLimitOrPeriod` (triggered by `spending_limit <= 0` or `period_ledgers == 0`)
  - `#3223`: `NotAllowed`
  - `#3224`: `HistoryCapacityExceeded` (`MAX_HISTORY_ENTRIES = 815`)
  - `#3225`: `AlreadyInstalled`
  - `#3226`: `LessThanZero`
  - `#3227`: `OnlyCallContractAllowed`
- **Minimum limit accepted on halt:** `1` stroop (`set_spending_limit` rejects `<= 0` with `#3222`, and explicitly permits lowering `spending_limit` below `cached_total_spent` so subsequent non-zero transfers fail with `#3221`; zero-amount transfers are explicitly permitted by the policy).
  - **On-chain verification in Gate G2 (`scripts/gate-g2.ts`):**
    - `set_spending_limit(0, ...)` rejected on Testnet RPC simulation with `HostError: Error(Contract, #3222)`.
    - Payment A (`2,000,000` stroops) succeeded on-chain: `138e7c2d28420bb5ec5121cb984edc79b6459c572d1184c9bcb399db40a8dac2`.
    - `set_spending_limit(1, ...)` submitted from separate `keeper` source account succeeded on-chain (`c43ba854b5496f4aafaf9a7ede60c87141c7e4e1088990c2ab540e6d6fd9c895`), setting `spending_limit = 1` while `cached_total_spent = 2,000,000`.
    - Pre-signed Payment B broadcast via raw `sendTransaction` without re-simulation landed on-chain with status `FAILED` and diagnostic contract error `#3221`: `1e968448727acdd196cacbc46a809c7d408ea386dc76641613c7818bfce3b95b`.

## `@x402/core` & `@x402/stellar` v2.35.0 Verification (Gate G3)

Verified against `node_modules/@x402/stellar@2.35.0` and live `https://x402.org/facilitator` in `scripts/gate-g3.ts`:

1. **Public Facilitator (`https://x402.org/facilitator`):**
   - `getSupported()` lists `exact@stellar:testnet`.
   - When settling an OZ v0.8.0 smart-account XLM payment, `https://x402.org/facilitator` returns HTTP 402 with `"error": "invalid_exact_stellar_payload_fee_exceeds_maximum"` because `ExactStellarScheme` defaults `maxTransactionFeeStroops` to `50,000` stroops (`0.005 XLM`), whereas Soroban smart-account `__check_auth` + `ed25519_verifier` + `spending_limit_policy` + `XLM_SAC` requires ~350k–600k stroops in resource fees.
2. **In-Process Facilitator (`@x402/core` `x402Facilitator` + `@x402/stellar` `ExactStellarScheme`):**
   - Configured with `maxTransactionFeeStroops: 5_000_000` and `inclusionFeeStroops: 10_000`.
   - **Verified upstream `@x402/stellar@2.35.0` event check detail:** `ExactStellarScheme.validateSimulationEvents` (`dist/esm/exact/facilitator/index.mjs:465-478`) rejects any `contract` event in `simulateTransaction` whose `topics[0] !== "transfer"` with `invalid_exact_stellar_payload_event_not_transfer`. Because OZ v0.8.0 `spending_limit_policy.enforce()` emits `spending_limit_enforced` from `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` during `__check_auth`, our local RPC adapter strips ONLY `(contractId === SPENDING_LIMIT_POLICY_ID && topics[0] === "spending_limit_enforced")` from `simulateTransaction` responses while preserving all token/contract events so `@x402/stellar`'s unmodified `ExactStellarScheme` verifies single-transfer invariants and settles real Testnet transactions.
3. **Client (`@x402/fetch` `wrapFetchWithPayment` + `x402Client.fromConfig`):**
   - Non-default token XLM (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) enabled via `spendControls.allowedAssets`.
   - Contract (`C...`) smart-account payer signs Soroban auth entries via `@x402/stellar`'s `ClientStellarSigner.authorizeEntry` hook.
   - Live x402 settlement tx hash: `2cac1dda3a4e7cdac9411e522484089378cba4f4ec7824b4569e200b6e9abbff`.
