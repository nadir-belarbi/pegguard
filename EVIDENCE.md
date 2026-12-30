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

## Transaction Count Explanation (8 vs. 9 Transactions)

`npm run demo` sends **8 transactions** when Reflector stays inside the same 300-second candle between Step 5 (initial pricing) and the post-Payment A re-price tick, because `active_spent_in_window + floor(remaining_usd / same_price)` equals the existing on-chain `spending_limit` (so the keeper skips a redundant `set_spending_limit` tx). When Reflector crosses a 300-second candle boundary between Step 5 and Step 7 (as in earlier run `CBOA5D4P...`, where `10,935,390,906,511` moved `+0.3257%` to `10,971,005,742,974`, shifting the limit from `45,723,102` to `45,577,919` stroops), the keeper submits a **9th transaction** to update `spending_limit` to the new candle price.

## Current Canonical Live Demo (`npm run demo` -> `docs/TESTNET_PROOF.json`)

- **Fresh Smart Account Deployed:** `CB57XFPE7H4DU2RWLFYMJ6LGZTZTDPD6ZNAZQK4QN7V57FLKGSTXLQIP` (https://stellar.expert/explorer/testnet/contract/CB57XFPE7H4DU2RWLFYMJ6LGZTZTDPD6ZNAZQK4QN7V57FLKGSTXLQIP)
- **Live Reflector SEP-40 Quote (both Step 5 and post-Payment A re-price, candle `ts=1798627800`):** `$0.109271` (`10927173254464` 14-dec units from `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`)
  - Initial limit: `0 + floor(50_000_000_000_000 * 10_000_000 / 10_927_173_254_464) = 45,757,488` stroops.
  - After Payment A (`1,000,000` stroops): `spentUsd14 = 1,092,717,325,446`, `remainingUsd14 = 48,907,282,674,554`, `activeSpentInWindow = 1,000,000`, `limit = 1_000_000 + floor(48_907_282_674_554 * 10_000_000 / 10_927_173_254_464) = 45,757,488` stroops (same candle — redundant update skipped, 8 txs total).
- **Injected `[MOCK]` Fault Quote:** `MOCK: +35% XLM/USD price jump fault injection` (`$0.147516`, `14751683893526` 14-dec units -> tripped `PRICE_JUMP_UP`)

| # | Step | Actor | Status | Tx Hash | Stellar Expert Link |
|---|---|---|---|---|---|
| 1 | Deploy OZ v0.8.0 Smart Account (Rule 0: owner) | `fee + owner` | `SUCCESS` | `cf015542bb40a7a44af8d35a2179fb81c8e08160843cafe4cb9c9c747ce30b06` | https://stellar.expert/explorer/testnet/tx/cf015542bb40a7a44af8d35a2179fb81c8e08160843cafe4cb9c9c747ce30b06 |
| 2 | Add Rule 1 (`agent-xlm` + `spending_limit` policy) | `owner (Rule 0)` | `SUCCESS` | `4e22d2eae885c46f6297660b9c771f37f4d77c9cf50045f189c70580bbacee38` | https://stellar.expert/explorer/testnet/tx/4e22d2eae885c46f6297660b9c771f37f4d77c9cf50045f189c70580bbacee38 |
| 3 | Add Rule 2 (`keeper-limit` scoped to policy only) | `owner (Rule 0)` | `SUCCESS` | `8b3953ba0eeb08a0e8d4511fb9d0d43021aa19e752148ad5e1614522bf57e4b0` | https://stellar.expert/explorer/testnet/tx/8b3953ba0eeb08a0e8d4511fb9d0d43021aa19e752148ad5e1614522bf57e4b0 |
| 4 | Fund Smart Account with `25.0 XLM` | `fee` | `SUCCESS` | `f7b790b0e546be7096c5019fb725e3838deafbd3b832668d069a1263a1cdb777` | https://stellar.expert/explorer/testnet/tx/f7b790b0e546be7096c5019fb725e3838deafbd3b832668d069a1263a1cdb777 |
| 5 | Keeper Set Initial USD-Priced XLM Limit (`45,757,488` stroops) | `keeper (Rule 2)` | `SUCCESS` | `4de8f37d84d8e91192ba1b62fc12c1ce0c4555da37797fee376c8621454e31be` | https://stellar.expert/explorer/testnet/tx/4de8f37d84d8e91192ba1b62fc12c1ce0c4555da37797fee376c8621454e31be |
| 6 | x402 Payment A (`GET /api/intel`, `1,000,000` stroops = `0.1 XLM`) | `agent (Rule 1) + x402 facilitator` | `SUCCESS` | `da9a8f81c8edf251e9b3ec7d3cbea29f9996a20e16e7f6c63052ea32c83a0b25` | https://stellar.expert/explorer/testnet/tx/da9a8f81c8edf251e9b3ec7d3cbea29f9996a20e16e7f6c63052ea32c83a0b25 |
| 7 | Keeper Circuit-Breaker Halt (`[MOCK]` `+35%` Price Fault -> `1` stroop) | `keeper (Rule 2)` | `SUCCESS` | `2e184c2be08b1bf14350d59f16d17db84dec87dbf6631402a48cf86fd6323bed` | https://stellar.expert/explorer/testnet/tx/2e184c2be08b1bf14350d59f16d17db84dec87dbf6631402a48cf86fd6323bed |
| 8 | Pre-Signed Payment B Raw Broadcast (`2,000,000` stroops, No Re-Simulation) | `fee + agent (Rule 1)` | `FAILED` (`#3221`) | `740de9fba2a97a344ecd656f81f5ff567cacfdd3482f84069702599a07640eac` | https://stellar.expert/explorer/testnet/tx/740de9fba2a97a344ecd656f81f5ff567cacfdd3482f84069702599a07640eac |
