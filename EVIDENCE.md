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
- **Public Keys (3 separate roles + fee/merchant/facilitator):**
  - `owner`: `GAYSVKCDB5KP3KTEM55WRIDWEQO4WA77NFMB5M7DFWIO55PKSOTLSL4Y` (Rule 0: `Default`)
  - `agent`: `GAV477QAAHFBNB2IKC2DDCVM4VLSDDHFI4QKPN5MDKMYRYU23W3RVCWU` (Rule 1: `CallContract(XLM_SAC)` + `spending_limit` policy `10,000,000` stroops / `17,280` ledgers)
  - `keeper`: `GAGQ262DHQHD4GZOHDT7OHS7O66EWSBE7JUE5FRBRFUWQL53V3JKIB5V` (Rule 2: `CallContract(SPENDING_LIMIT_POLICY)` only)
  - `fee`: `GCVJ6CCRD6BF7ETGOWMQITPUEMCK53UJOMC4JPP7BKOVXHIBIUNEYGHE`
  - `merchant`: `GAH4D46ACPU5RBGZHL7H4LC7D2QN4IHSZ7J6MGIGON4G5X7Q6ALZRV5E`
  - `facilitator`: `GCHGGCJJKC45Z3DHDP7CM2MUQZG4CA4WYFR7IJEOL6LY5UOXVA7YTUGG`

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

## Phase 2 — Integrated Live Demo (`npm run demo` -> `docs/TESTNET_PROOF.json`)

- **Fresh Smart Account Deployed:** `CBOA5D4P5GFEPD66F6L4WSNPCYMAO3LXUOCUHW23RNTSGOY5UDQQLFDN` (https://stellar.expert/explorer/testnet/contract/CBOA5D4P5GFEPD66F6L4WSNPCYMAO3LXUOCUHW23RNTSGOY5UDQQLFDN)
- **Live Reflector SEP-40 Quote:** `$0.109353` (`10935390906511` 14-dec units from `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` @ `1798564500`)
- **Injected `[MOCK]` Fault Quote:** `MOCK: +35% XLM/USD price jump fault injection` (`$0.147627`, `14762777723789` 14-dec units -> tripped `PRICE_JUMP_UP`)

| # | Step | Actor | Status | Tx Hash | Stellar Expert Link |
|---|---|---|---|---|---|
| 1 | Deploy OZ v0.8.0 Smart Account (Rule 0: owner) | `fee + owner` | `SUCCESS` | `a08f333b4a0acfec1a2bd30cb7a874518676a32441505b9752985780773e532f` | https://stellar.expert/explorer/testnet/tx/a08f333b4a0acfec1a2bd30cb7a874518676a32441505b9752985780773e532f |
| 2 | Add Rule 1 (`agent-xlm` + `spending_limit`) | `owner (Rule 0)` | `SUCCESS` | `5f723809f1fc3771bee877043e0d31cfc991b2e161b83978a490ebd38c347671` | https://stellar.expert/explorer/testnet/tx/5f723809f1fc3771bee877043e0d31cfc991b2e161b83978a490ebd38c347671 |
| 3 | Add Rule 2 (`keeper-limit` scoped to policy only) | `owner (Rule 0)` | `SUCCESS` | `cde1e11cf28a16ae4d5e75eea7d71d7a079579b58ff121bf856e8f96f58a21a3` | https://stellar.expert/explorer/testnet/tx/cde1e11cf28a16ae4d5e75eea7d71d7a079579b58ff121bf856e8f96f58a21a3 |
| 4 | Fund Smart Account with `25.0 XLM` | `fee` | `SUCCESS` | `9ed3dd1ba91e72f376f16e150dd9a5b536c36b22f4d3c48638bd1f5a28a29a0e` | https://stellar.expert/explorer/testnet/tx/9ed3dd1ba91e72f376f16e150dd9a5b536c36b22f4d3c48638bd1f5a28a29a0e |
| 5 | Keeper Set Initial USD-Priced XLM Limit (`45,723,102` stroops) | `keeper (Rule 2)` | `SUCCESS` | `48556cec28876d464a4bb685bbbfb655c74c6908737663b6233ef5eb689107ea` | https://stellar.expert/explorer/testnet/tx/48556cec28876d464a4bb685bbbfb655c74c6908737663b6233ef5eb689107ea |
| 6 | x402 Payment A (`GET /api/intel`, `1,000,000` stroops = `0.1 XLM`) | `agent (Rule 1) + x402 facilitator` | `SUCCESS` | `4786f72b0408433e57941423bbac65b95112e6dc2b52dfd8ee76468dd94131fe` | https://stellar.expert/explorer/testnet/tx/4786f72b0408433e57941423bbac65b95112e6dc2b52dfd8ee76468dd94131fe |
| 7 | Keeper Re-Price Limit After Payment A (`45,577,919` stroops) | `keeper (Rule 2)` | `SUCCESS` | `097be0c63610a67af4c9ffb52f55594294839914b489d1c7180444c7f14758c5` | https://stellar.expert/explorer/testnet/tx/097be0c63610a67af4c9ffb52f55594294839914b489d1c7180444c7f14758c5 |
| 8 | Keeper Circuit-Breaker Halt (`[MOCK]` `+35%` Price Fault -> `1` stroop) | `keeper (Rule 2)` | `SUCCESS` | `a79a866e32a6a782f65577bced50049922a99d4f70aeb439ad5856bca6178cd6` | https://stellar.expert/explorer/testnet/tx/a79a866e32a6a782f65577bced50049922a99d4f70aeb439ad5856bca6178cd6 |
| 9 | Pre-Signed Payment B Raw Broadcast (`2,000,000` stroops, No Re-Simulation) | `fee + agent (Rule 1)` | `FAILED` (`#3221`) | `3d85b68c66022cd884d882de4a3f43dc96b440a6f7c3975be7dac6f7cd492594` | https://stellar.expert/explorer/testnet/tx/3d85b68c66022cd884d882de4a3f43dc96b440a6f7c3975be7dac6f7cd492594 |
