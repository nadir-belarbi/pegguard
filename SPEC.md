/goal Build PegGuard in c:\dev\orbit until finished and verified. This is the only spec;
ignore all earlier instructions and any SafeCircle files.

FIRST: Save this whole message to SPEC.md. Run git init. Before the first git add, put
.env, .pegguard-wallets.json, node_modules/, dist/, target/, and .tmp-clean/ in .gitignore.

MISSION
A USD budget for AI agents paying in XLM, for Stellar Hacks: Full Orbit. An OpenZeppelin
v0.8.0 smart account enforces a rolling XLM spending_limit on-chain. An off-chain TypeScript
keeper reads a Reflector SEP-40 oracle, re-prices the limit, and halts if the price is stale,
missing, future-dated or jumps. The agent pays an API via x402.

HARD RULES
- TypeScript only, no custom contracts. Use pre-deployed OZ v0.8.0 Testnet WASM hashes first;
  compiling unmodified OZ v0.8.0 code is allowed ONLY if verified unavailable on Testnet.
- Testnet only. No real funds.
- Deadline 2026-12-29 20:00 UTC. Freeze code at 16:00 UTC.
- Commit only work created from 2026-12-14 onward. Commit after each passed gate (G1, G2, G3)
  and phase. Commit package-lock.json. Never backdate or force push.
- Never invent IDs, packages, signatures or CLI flags. Verify them and record the source and
  version in VERIFIED.md.
- Never claim success without test output or a tx hash. Label every mock. Never skip or fake
  a test.
- Work strictly inside c:\dev\orbit; no global installs (npm -g, cargo install, rustup/PATH
  changes) and no changes outside c:\dev\orbit.
- Don't push, publish or submit without my OK.

ACCOUNTS AND SECRETS
Use keys from .env if present. Otherwise generate fee, owner, keeper, agent and
merchant/facilitator accounts, fund them with Friendbot (up to 3 retries with exponential
backoff on HTTP 429), and cache them in .pegguard-wallets.json. Never log or commit secrets.
Before each commit and at the end, scan tracked files for S[A-Z2-7]{55}.

VERIFY THESE (via stellar-raven MCP or RPC)
- Reflector CEX/DEX testnet (primary): CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63
- Reflector Stellar DEX testnet (fallback if primary is stale): CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP
- Native XLM SAC: CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC

SECURITY AND LOGIC
- The keeper has its own rule scoped to the spending-limit policy contract only.
- Document that the keeper can also raise the limit, and that if it dies the last limit stays.
- The oracle check is off-chain. Never say the contract reads the price.
- limit = already spent in window + floor(remaining USD / XLM price), integer math only.
- Track remaining USD at each payment's price. Bad data must never raise the limit.
- Breaker defaults (configurable): halt on missing price, future timestamp, stale price
  (> 2x oracle cadence), or price move >= 20% in EITHER direction.
- Halt with the lowest limit the contract accepts (0, 1 stroop, or already_spent if the
  policy rejects lowering below current spend); verify exact behavior on-chain in G2 and
  record it in VERIFIED.md.

GATES (single agent, before app code; prove each with a tx hash and commit on pass)
G1: From TypeScript, deploy and configure the smart account with spending_limit on XLM.
G2: One payment succeeds. Then simulate, assemble, and sign Payment B while allowed (using
    `fee` or `agent` as tx source account with +60 ledger expiration buffer). Next, submit the
    limit-lowering tx from the SEPARATE `keeper` source account (avoiding tx_bad_seq). Finally,
    broadcast Payment B's pre-signed XDR via raw sendTransaction WITHOUT re-simulation and
    confirm an on-chain FAILED tx hash with error #3221.
G3: x402 with XLM and the smart-account payer. Spend max 15 minutes testing
    https://x402.org/facilitator; if it rejects, immediately self-host an in-process
    facilitator with @x402/core and @x402/stellar settling real Testnet txs. A plain transfer
    is not x402.
Reference: https://docs.openzeppelin.com/stellar-contracts/accounts/agent-wallet
Time caps: 3 hours total for G1+G2; 90 minutes for G3. If any gate fails or times out, stop
and write BLOCKED.md with the exact error.

BUILD (after all gates pass)
Freeze and commit packages/shared/types.ts, then run 3 parallel workers, each in its own folder:
packages/chain  (account, signing, limit, submit)
packages/keeper (oracle, budget, breaker, loop)
packages/pay    (x402 server, agent client, demo, one simple web page)
Only the lead edits root files and installs packages.

DEMO: set limit, pay, sign payment B, inject a price fault labeled MOCK, halt, submit B
without re-simulation, show on-chain #3221.

TESTS
1. A -10% price drop (below the 20% jump threshold) raises the XLM limit without raising
   remaining USD.
2. Stale or future-dated price halts.
3. >= 25% price jump/crash or missing data halts and never loosens the limit.
4. Live allowed payment moves the exact amount.
5. Live payment after halt fails on-chain with #3221 and token balance is unchanged.

OUTPUT
- Verify `npm ci && npm run demo`, `npm test`, and `npm run test:testnet` from a clean copy
  inside gitignored `c:\dev\orbit\.tmp-clean` (without .env or .pegguard-wallets.json), then
  delete `.tmp-clean` before the final commit.
- README.md and AGENTS.md: startup, on-chain vs off-chain table, contract IDs, tx hashes,
  mocks, limitations, AI-use disclosure.
- .env.example with blank secrets, EVIDENCE.md, VERIFIED.md, and docs/TESTNET_PROOF.json
  with Stellar Expert links, shown on the web page without a wallet.
OVERRIDES:
- Compiling unmodified OpenZeppelin v0.8.0 code is allowed.
- With fresh keys, the demo must deploy and configure its own new smart account. Never reuse
  account IDs that belong to other keys.
- For the clean check, commit first, then git clone into .tmp-clean-check (add it to
  .gitignore). Delete only that folder afterwards.
