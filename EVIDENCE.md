# PegGuard On-Chain Evidence (Stellar Testnet)

All transactions and contracts below were executed live on Stellar Testnet (`Test SDF Network ; September 2015`, `https://soroban-testnet.stellar.org`).

## Pre-Deployed Reference Contracts

| Role | Contract ID | Explorer |
|---|---|---|
| Ed25519 Verifier (OZ v0.8.0) | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` | https://stellar.expert/explorer/testnet/contract/CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4 |
| Spending-Limit Policy (OZ v0.8.0) | `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` | https://stellar.expert/explorer/testnet/contract/CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5 |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC |
| Reflector CEX/DEX Oracle (Primary) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63 |
| Reflector Stellar DEX Oracle (Fallback) | `CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP` | https://stellar.expert/explorer/testnet/contract/CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP |

## Gate G1 — Smart Account Deployment & Scoped Rules

- **Smart Account Contract ID:** `CCKPKNOIQ7VGY4VGGAN6BRDPBJFCKYDIH2NYILZP2J5THJ65DMWZMCQS` (https://stellar.expert/explorer/testnet/contract/CCKPKNOIQ7VGY4VGGAN6BRDPBJFCKYDIH2NYILZP2J5THJ65DMWZMCQS)

| Step | Status | Tx Hash | Stellar Expert Link |
|---|---|---|---|
| Deploy OZ v0.8.0 Smart Account (Rule 0: owner) | `SUCCESS` | `416d0e501d8739e90e08a39faa4a7388d57f1f209d1e1caf201d3bcd13198675` | https://stellar.expert/explorer/testnet/tx/416d0e501d8739e90e08a39faa4a7388d57f1f209d1e1caf201d3bcd13198675 |
| Add Rule 1 (`agent-xlm` + `spending_limit` = 1 XLM) | `SUCCESS` | `2cd5ee9418875bfc28f1a6a401aa4e327fcdee40501f64d781a7a2b6b3dee14b` | https://stellar.expert/explorer/testnet/tx/2cd5ee9418875bfc28f1a6a401aa4e327fcdee40501f64d781a7a2b6b3dee14b |
| Add Rule 2 (`keeper-limit` scoped to policy only) | `SUCCESS` | `64459bc4f5efded72e3d7a53301ab5c3bb3e46c40c8d89ac3ff68d837879e47f` | https://stellar.expert/explorer/testnet/tx/64459bc4f5efded72e3d7a53301ab5c3bb3e46c40c8d89ac3ff68d837879e47f |
| Fund Smart Account with 50 XLM | `SUCCESS` | `3d43dd7eee5d294c832c007fe5c66f32f5588937dfe84f1a60ad0cd8fd1910b9` | https://stellar.expert/explorer/testnet/tx/3d43dd7eee5d294c832c007fe5c66f32f5588937dfe84f1a60ad0cd8fd1910b9 |

## Gate G2 — Allowed Payment, Pre-Signed Payment B, Keeper Halt & On-Chain `#3221`

- **Smart Account:** `CCKPKNOIQ7VGY4VGGAN6BRDPBJFCKYDIH2NYILZP2J5THJ65DMWZMCQS`
- **Minimum Limit Verification:** `set_spending_limit(0)` rejected with `HostError: Error(Contract, #3222)`; `set_spending_limit(1)` (1 stroop) accepted even when `cached_total_spent = 2,000,000` stroops.

| Step | Source Account | On-Chain Status | Tx Hash | Stellar Expert Link |
|---|---|---|---|---|
| Payment A (`2,000,000` stroops = 0.2 XLM to merchant) | `fee` (auth: `agent` Rule 1) | `SUCCESS` | `138e7c2d28420bb5ec5121cb984edc79b6459c572d1184c9bcb399db40a8dac2` | https://stellar.expert/explorer/testnet/tx/138e7c2d28420bb5ec5121cb984edc79b6459c572d1184c9bcb399db40a8dac2 |
| Keeper Halt (`set_spending_limit` -> `1` stroop) | `keeper` (auth: `keeper` Rule 2) | `SUCCESS` | `c43ba854b5496f4aafaf9a7ede60c87141c7e4e1088990c2ab540e6d6fd9c895` | https://stellar.expert/explorer/testnet/tx/c43ba854b5496f4aafaf9a7ede60c87141c7e4e1088990c2ab540e6d6fd9c895 |
| Pre-signed Payment B (`2,000,000` stroops, raw `sendTransaction` without re-simulation) | `fee` (auth: `agent` Rule 1) | `FAILED` (`Error(Contract, #3221)`) | `1e968448727acdd196cacbc46a809c7d408ea386dc76641613c7818bfce3b95b` | https://stellar.expert/explorer/testnet/tx/1e968448727acdd196cacbc46a809c7d408ea386dc76641613c7818bfce3b95b |

## Gate G3 — End-to-End x402 Payment in XLM with Smart-Account Payer

- **Public Facilitator Test (`https://x402.org/facilitator`):** Tested first; rejected smart-account XLM payload with `invalid_exact_stellar_payload_fee_exceeds_maximum` (default `50,000` stroop fee ceiling).
- **Self-Hosted In-Process Facilitator (`@x402/core` + `@x402/stellar`):** Settled real HTTP 402 -> `PAYMENT-REQUIRED` -> signed smart-account Soroban auth -> `PAYMENT-RESPONSE` -> HTTP 200 on Stellar Testnet.

| Step | Actor / Facilitator | On-Chain Status | Tx Hash | Stellar Expert Link |
|---|---|---|---|---|
| Keeper Restore Limit (`set_spending_limit` -> `10,000,000` stroops) | `keeper` (Rule 2) | `SUCCESS` | `26875197eee887a6690d96535c80c76a504bd465e51f161796712ec8b800e933` | https://stellar.expert/explorer/testnet/tx/26875197eee887a6690d96535c80c76a504bd465e51f161796712ec8b800e933 |
| x402 `GET /api/intel` Settlement (`1,000,000` stroops = 0.1 XLM from smart account to merchant) | In-process `@x402/stellar` facilitator (`facilitator` fee payer, `agent` Rule 1 auth) | `SUCCESS` | `2cac1dda3a4e7cdac9411e522484089378cba4f4ec7824b4569e200b6e9abbff` | https://stellar.expert/explorer/testnet/tx/2cac1dda3a4e7cdac9411e522484089378cba4f4ec7824b4569e200b6e9abbff |

## Step 5 vs Step 7 Math Audit (Prior Demo Run `CBOA5D4P...`)

An earlier demo run (`CBOA5D4P5GFEPD66F6L4WSNPCYMAO3LXUOCUHW23RNTSGOY5UDQQLFDN`) changed `spending_limit` from `45,723,102` stroops (Step 5) to `45,577,919` stroops (Step 7) — a drop of `145,183` stroops. Auditing the exact `bigint` arithmetic proved **no calculation bug**: Reflector crossed its 300-second candle boundary between Step 5 (`1798564500`, 17:15 UTC) and Step 7 (`1798564800`, 17:20 UTC):

- **Step 5 (live Reflector `1798564500`):** `priceUsd14 = 10,935,390,906,511` (`$0.10935390906511`), `remainingUsd14 = 50,000,000,000,000` (`$0.50`), `activeSpentInWindow = 0`
  - `limit = 0 + floor(50_000_000_000_000 * 10_000_000 / 10_935_390_906_511) = 45,723,102` stroops.
- **Payment A (`1,000,000` stroops = `0.1 XLM`):**
  - `spentUsd14 = floor(1_000_000 * 10_935_390_906_511 / 10_000_000) = 1,093,539,090,651`
  - `remainingUsd14 = 50,000,000,000,000 - 1,093,539,090,651 = 48,906,460,909,349`.
- **If price had stayed unchanged at Step 7:** `1,000,000 + floor(48_906_460_909_349 * 10_000_000 / 10_935_390_906_511) = 45,723,102` stroops.
- **Step 7 (new live Reflector candle `1798564800`):** `priceUsd14 = 10,971,005,742,974` (`$0.10971005742974`, `+0.3257%`), `activeSpentInWindow = 1,000,000`
  - `limit = 1_000_000 + floor(48_906_460_909_349 * 10_000_000 / 10_971_005_742_974) = 1_000_000 + 44_577_919 = 45,577,919` stroops (exact match).

## Current Canonical Post-Fix Live Demo (`npm run demo` -> `docs/TESTNET_PROOF.json`)

- **Fresh Smart Account Deployed:** `CCOXPOTYHZSOOVGJPARPFJGMQ2ZRQ7W67NAIL3PFSTQXEPFWBH6MMSBT` (https://stellar.expert/explorer/testnet/contract/CCOXPOTYHZSOOVGJPARPFJGMQ2ZRQ7W67NAIL3PFSTQXEPFWBH6MMSBT)
- **Live Reflector SEP-40 Quote (both Step 5 and post-Payment A re-price, candle `ts=1798596000`):** `$0.109553` (`10955358400756` 14-dec units from `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`)
  - Initial limit: `0 + floor(50_000_000_000_000 * 10_000_000 / 10_955_358_400_756) = 45,639,766` stroops.
  - After Payment A (`1,000,000` stroops): `spentUsd14 = 1,095,535,840,075`, `remainingUsd14 = 48,904,464,159,925`, `activeSpentInWindow = 1,000,000`, `limit = 1_000_000 + floor(48_904_464_159_925 * 10_000_000 / 10_955_358_400_756) = 45,639,766` stroops (unchanged inside same candle).
- **Injected `[MOCK]` Fault Quote:** `MOCK: +35% XLM/USD price jump fault injection` (`$0.147897`, `14789733841020` 14-dec units -> tripped `PRICE_JUMP_UP`)

| # | Step | Actor | Status | Ledger | Tx Hash | Stellar Expert Link |
|---|---|---|---|---|---|---|
| 1 | Deploy OZ v0.8.0 Smart Account (Rule 0: owner) | `fee + owner` | `SUCCESS` | `6514480` | `abc3c8055d056907155294535e5427409efb3297802e5c4ea9238f7033398092` | https://stellar.expert/explorer/testnet/tx/abc3c8055d056907155294535e5427409efb3297802e5c4ea9238f7033398092 |
| 2 | Add Rule 1 (`agent-xlm` + `spending_limit` policy) | `owner (Rule 0)` | `SUCCESS` | `6514481` | `eb09e40119f45b9780df63a1b3a6a689cde6426717d89ce6272a4515a4ed7dba` | https://stellar.expert/explorer/testnet/tx/eb09e40119f45b9780df63a1b3a6a689cde6426717d89ce6272a4515a4ed7dba |
| 3 | Add Rule 2 (`keeper-limit` scoped to policy only) | `owner (Rule 0)` | `SUCCESS` | `6514482` | `d25805e18a382aad3d5255f320a8eedc76496d93ec10c0479051126b49c1792c` | https://stellar.expert/explorer/testnet/tx/d25805e18a382aad3d5255f320a8eedc76496d93ec10c0479051126b49c1792c |
| 4 | Fund Smart Account with `25.0 XLM` | `fee` | `SUCCESS` | `6514483` | `d19011ba00e70f77d1c79952305d4d24a369ecb542e0a444843b0c67432be913` | https://stellar.expert/explorer/testnet/tx/d19011ba00e70f77d1c79952305d4d24a369ecb542e0a444843b0c67432be913 |
| 5 | Keeper Set Initial USD-Priced XLM Limit (`45,639,766` stroops) | `keeper (Rule 2)` | `SUCCESS` | `6514484` | `bdc64005f4c072f1f92e03f53a5cffcbbaa2ed42752c77a928f9ab5e5afe9b24` | https://stellar.expert/explorer/testnet/tx/bdc64005f4c072f1f92e03f53a5cffcbbaa2ed42752c77a928f9ab5e5afe9b24 |
| 6 | x402 Payment A (`GET /api/intel`, `1,000,000` stroops = `0.1 XLM`) | `agent (Rule 1) + x402 facilitator` | `SUCCESS` | `6514485` | `6af8488d78dfc012b504c9246c9dfdb7dd602815135fd96666f98dacb562a8f1` | https://stellar.expert/explorer/testnet/tx/6af8488d78dfc012b504c9246c9dfdb7dd602815135fd96666f98dacb562a8f1 |
| 7 | Keeper Circuit-Breaker Halt (`[MOCK]` `+35%` Price Fault -> `1` stroop) | `keeper (Rule 2)` | `SUCCESS` | `6514487` | `6556b05e46923409d92cdc99fb5c22b9c648f862e2d5b8fc49184ac1aba72e1d` | https://stellar.expert/explorer/testnet/tx/6556b05e46923409d92cdc99fb5c22b9c648f862e2d5b8fc49184ac1aba72e1d |
| 8 | Pre-Signed Payment B Raw Broadcast (`2,000,000` stroops, No Re-Simulation) | `fee + agent (Rule 1)` | `FAILED` (`#3221`) | `6514488` | `50038dccd7f0a3db54ac594caa054f589dc94fce7957aec5177c9b46a93a608d` | https://stellar.expert/explorer/testnet/tx/50038dccd7f0a3db54ac594caa054f589dc94fce7957aec5177c9b46a93a608d |
