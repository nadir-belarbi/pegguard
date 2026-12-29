import {
  ED25519_VERIFIER_ID,
  REFLECTOR_CEX_DEX_ID,
  REFLECTOR_STELLAR_DEX_ID,
  SMART_ACCOUNT_WASM_HASH,
  SPENDING_LIMIT_POLICY_ID,
  STELLAR_TESTNET_CAIP2,
  STROOPS_PER_XLM,
  XLM_SAC_ID,
  type TestnetProofArtifact,
  type TestnetProofStep,
} from '@pegguard/shared';

const SECRET_KEY_PATTERN = /\bS[A-Z2-7]{55}\b/g;

export function redactSecretKeys(raw: string): string {
  return raw.replace(SECRET_KEY_PATTERN, '[REDACTED_SECRET_KEY]');
}

export function escapeHtml(raw: string): string {
  const safe = redactSecretKeys(raw);
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatStroopsWithXlm(stroopsRaw: string | bigint): string {
  try {
    const value = typeof stroopsRaw === 'bigint' ? stroopsRaw : BigInt(stroopsRaw);
    const isNegative = value < 0n;
    const abs = isNegative ? -value : value;
    const whole = abs / STROOPS_PER_XLM;
    const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, '0');
    const sign = isNegative ? '-' : '';
    const unit = abs === 1n ? 'stroop' : 'stroops';
    return `${sign}${whole.toString()}.${frac} XLM (${value.toString()} ${unit})`;
  } catch (err: unknown) {
    void err;
    return redactSecretKeys(String(stroopsRaw));
  }
}

function contractExplorerUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${encodeURIComponent(contractId)}`;
}

function accountExplorerUrl(publicKey: string): string {
  return `https://stellar.expert/explorer/testnet/account/${encodeURIComponent(publicKey)}`;
}

function shortenIdentifier(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}...${id.slice(-8)}`;
}

function formatUnixTimestamp(timestampSec: number): string {
  if (!Number.isFinite(timestampSec) || timestampSec <= 0) {
    return 'N/A';
  }
  return new Date(timestampSec * 1000).toISOString();
}

function renderTransactionRow(step: TestnetProofStep, index: number): string {
  const isSuccess = step.status === 'SUCCESS';
  const statusBadgeClass = isSuccess ? 'badge badge-success' : 'badge badge-failed';
  const errorSuffix =
    typeof step.contractErrorCode === 'number' ? ` #${step.contractErrorCode}` : '';
  const statusLabel = `${step.status}${errorSuffix}`;
  const mockBadge = step.isMockFault
    ? '<span class="badge badge-mock" title="Simulated off-chain fault injection">[MOCK]</span> '
    : '';
  const txShort = shortenIdentifier(step.txHash);

  return `<tr>
    <th scope="row">${index + 1}</th>
    <td>${mockBadge}<strong>${escapeHtml(step.step)}</strong></td>
    <td><code>${escapeHtml(step.actor)}</code></td>
    <td><span class="${statusBadgeClass}">${escapeHtml(statusLabel)}</span></td>
    <td>
      <a class="mono-link" href="${escapeHtml(step.explorerUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(step.txHash)}">
        ${escapeHtml(txShort)} &#8599;
      </a>
    </td>
    <td>${escapeHtml(step.details)}</td>
  </tr>`;
}

export function renderDashboardHtml(proof: TestnetProofArtifact | null): string {
  const contracts = proof?.contracts ?? {
    smartAccountWasmHash: SMART_ACCOUNT_WASM_HASH,
    smartAccountId: '',
    smartAccountExplorerUrl: '',
    ed25519VerifierId: ED25519_VERIFIER_ID,
    spendingLimitPolicyId: SPENDING_LIMIT_POLICY_ID,
    xlmSacId: XLM_SAC_ID,
    reflectorPrimaryOracleId: REFLECTOR_CEX_DEX_ID,
    reflectorFallbackOracleId: REFLECTOR_STELLAR_DEX_ID,
  };

  const modeBanner = proof
    ? `<div class="banner banner-verified" id="mode-banner">
        <div>
          <strong>Verified Testnet Proof Loaded</strong> &mdash; Generated <code>${escapeHtml(proof.generatedAtIso)}</code> on <code>${escapeHtml(proof.network)}</code>.
          No browser wallet required; every contract and transaction below links directly to Stellar Expert Testnet.
        </div>
      </div>`
    : `<div class="banner banner-demo" id="mode-banner">
        <div>
          <strong>Demo Mode (Zero-Key Boot)</strong> &mdash; No <code>docs/TESTNET_PROOF.json</code> artifact found yet.
          Run <code>npm run demo</code> to deploy a fresh OpenZeppelin v0.8.0 smart account, settle an x402 payment, inject the <code>[MOCK]</code> oracle fault, and record live Stellar Testnet proof hashes.
        </div>
      </div>`;

  const budgetCardsHtml = proof
    ? `<div class="card-grid" id="budget-cards">
        <article class="metric-card">
          <span class="metric-label">Initial USD Budget</span>
          <strong class="metric-value">${escapeHtml(proof.budgetSummary.initialBudgetUsdFormatted)}</strong>
          <span class="metric-sub">Off-chain 14-decimal integer tracking</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Spent USD (x402 Payment A)</span>
          <strong class="metric-value">${escapeHtml(proof.budgetSummary.spentUsdFormatted)}</strong>
          <span class="metric-sub">Locked at execution oracle price</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Remaining USD Budget</span>
          <strong class="metric-value">${escapeHtml(proof.budgetSummary.remainingBudgetUsdFormatted)}</strong>
          <span class="metric-sub">Re-priced into XLM stroops per tick</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Live Reflector XLM/USD</span>
          <strong class="metric-value">${escapeHtml(proof.oracleSnapshot.liveQuote.priceUsdFormatted)}</strong>
          <span class="metric-sub">Source: <code>${escapeHtml(proof.oracleSnapshot.liveQuote.source)}</code> @ ${escapeHtml(formatUnixTimestamp(proof.oracleSnapshot.liveQuote.timestampSec))}</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Initial On-Chain XLM Limit</span>
          <strong class="metric-value">${escapeHtml(formatStroopsWithXlm(proof.budgetSummary.initialLimitStroops))}</strong>
          <span class="metric-sub">Set by Keeper via Context Rule 2</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Post-Payment A XLM Limit</span>
          <strong class="metric-value">${escapeHtml(formatStroopsWithXlm(proof.budgetSummary.postPayLimitStroops))}</strong>
          <span class="metric-sub"><code>spent_in_window + floor(rem_usd / price)</code></span>
        </article>
        <article class="metric-card metric-card-halt">
          <span class="metric-label">Halted On-Chain XLM Limit</span>
          <strong class="metric-value">${escapeHtml(formatStroopsWithXlm(proof.budgetSummary.haltLimitStroops))}</strong>
          <span class="metric-sub">Lowest limit accepted by OZ v0.8.0 policy (0 reverts #3222)</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Final Smart Account Balance</span>
          <strong class="metric-value">${escapeHtml(formatStroopsWithXlm(proof.budgetSummary.finalSmartAccountBalanceStroops))}</strong>
          <span class="metric-sub">Unchanged after #3221 Payment B rejection</span>
        </article>
      </div>`
    : `<div class="card-grid" id="budget-cards">
        <article class="metric-card">
          <span class="metric-label">Initial USD Budget (Demo Mode)</span>
          <strong class="metric-value">$0.50</strong>
          <span class="metric-sub">Awaiting <code>npm run demo</code> live run</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">Halted On-Chain XLM Limit</span>
          <strong class="metric-value">0.0000001 XLM (1 stroop)</strong>
          <span class="metric-sub">Verified minimum limit in OZ v0.8.0 policy</span>
        </article>
      </div>`;

  const mockFaultSectionHtml = proof
    ? `<section class="panel fault-panel" aria-labelledby="fault-heading">
        <div class="panel-header">
          <h2 id="fault-heading">
            <span class="badge badge-mock">[MOCK]</span>
            Circuit-Breaker Fault Injection Proof
          </h2>
          <span class="badge badge-failed">Breaker Tripped: ${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.breakerReason)}</span>
        </div>
        <p class="fault-desc">
          Label: <strong>${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.mockLabel)}</strong>.
          To deterministically test circuit-breaker halting without waiting for a real 20%+ market crash,
          an off-chain <code>[MOCK]</code> oracle quote of <strong>${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.priceUsdFormatted)}</strong>
          (raw 14-dec: <code>${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.priceUsd14)}</code>) was injected into the keeper after Payment B was already pre-signed.
          The keeper tripped <code>${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.breakerReason)}</code> (&ge; 20% move threshold) and submitted a real Testnet transaction from the separate <code>keeper</code> account lowering on-chain <code>spending_limit</code> to <code>1</code> stroop.
        </p>
      </section>`
    : `<section class="panel fault-panel" aria-labelledby="fault-heading">
        <div class="panel-header">
          <h2 id="fault-heading">
            <span class="badge badge-mock">[MOCK]</span>
            Circuit-Breaker Fault Injection Step
          </h2>
        </div>
        <p class="fault-desc">
          During <code>npm run demo</code>, step 7 injects a clearly labeled <code>MOCK: +35% XLM/USD price jump fault injection</code> quote off-chain so the keeper trips <code>PRICE_JUMP_UP</code> and lowers the real on-chain Soroban spending limit to <code>1</code> stroop before pre-signed Payment B is broadcast.
        </p>
      </section>`;

  const smartAccountRowHtml = contracts.smartAccountId
    ? `<tr>
        <th scope="row">Smart Account (OZ v0.8.0)</th>
        <td><code>${escapeHtml(contracts.smartAccountId)}</code></td>
        <td>
          <a class="mono-link" href="${escapeHtml(contracts.smartAccountExplorerUrl || contractExplorerUrl(contracts.smartAccountId))}" target="_blank" rel="noopener noreferrer">
            View Contract &#8599;
          </a>
        </td>
        <td>Fresh deployed account (WASM <code>${escapeHtml(shortenIdentifier(contracts.smartAccountWasmHash))}</code>)</td>
      </tr>`
    : `<tr>
        <th scope="row">Smart Account WASM (OZ v0.8.0)</th>
        <td><code>${escapeHtml(contracts.smartAccountWasmHash)}</code></td>
        <td><span>Pre-deployed Testnet WASM</span></td>
        <td>Instance deployed fresh on <code>npm run demo</code></td>
      </tr>`;

  const walletRowsHtml = proof
    ? (
        [
          ['Owner Signer (Rule 0)', proof.publicKeys.owner, 'Admin rule configuration'],
          ['Agent Signer (Rule 1)', proof.publicKeys.agent, 'Scoped to CallContract(XLM_SAC) + spending_limit'],
          ['Keeper Signer (Rule 2)', proof.publicKeys.keeper, 'Scoped strictly to CallContract(SPENDING_LIMIT_POLICY)'],
          ['Merchant (x402 payTo)', proof.publicKeys.merchant, 'Receives x402 API payments in XLM'],
          ['Facilitator (x402 fee/settle)', proof.publicKeys.facilitator, 'Sponsors & settles verified x402 Soroban tx'],
          ['Fee Source Account', proof.publicKeys.fee, 'Deploys & funds smart account; pre-signs Payment B envelope'],
        ] as const
      )
        .map(
          ([label, pubKey, roleDesc]) => `<tr>
            <th scope="row">${escapeHtml(label)}</th>
            <td><code>${escapeHtml(pubKey)}</code></td>
            <td>
              <a class="mono-link" href="${escapeHtml(accountExplorerUrl(pubKey))}" target="_blank" rel="noopener noreferrer">
                View Account &#8599;
              </a>
            </td>
            <td>${escapeHtml(roleDesc)}</td>
          </tr>`,
        )
        .join('\n')
    : '';

  const txRowsHtml =
    proof && proof.transactions.length > 0
      ? proof.transactions.map((step, idx) => renderTransactionRow(step, idx)).join('\n')
      : `<tr>
          <th scope="row">&mdash;</th>
          <td colspan="5">No recorded transactions yet. Run <code>npm run demo</code> to generate <code>docs/TESTNET_PROOF.json</code>.</td>
        </tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PegGuard — USD Budget Guardrails for Stellar x402 AI Agents</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b1020;
      --bg-panel: #121931;
      --bg-card: #17203d;
      --border: #283560;
      --text: #eef2ff;
      --text-muted: #a5b4fc;
      --accent: #38bdf8;
      --success-bg: #064e3b;
      --success-text: #6ee7b7;
      --failed-bg: #7f1d1d;
      --failed-text: #fca5a5;
      --mock-bg: #78350f;
      --mock-text: #fde68a;
      --demo-bg: #1e293b;
    }

    * {
      box-sizing: border-box;
    }

    html {
      scrollbar-gutter: stable;
    }

    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
    }

    .container {
      max-inline-size: 1240px;
      margin-inline: auto;
      padding-block: 2rem 3.5rem;
      padding-inline: 1.25rem;
    }

    header.hero {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      align-items: safe center;
      justify-content: space-between;
      padding-block-end: 1.5rem;
      border-block-end: 1px solid var(--border);
    }

    .hero-title {
      min-inline-size: 0;
      flex: 1 1 480px;
    }

    h1 {
      margin: 0;
      font-size: clamp(1.5rem, 2.5vw, 2.1rem);
      letter-spacing: -0.02em;
    }

    .subtitle {
      margin-block: 0.4rem 0;
      color: var(--text-muted);
      font-size: 0.98rem;
    }

    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.6rem;
      align-items: safe center;
    }

    button.btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      padding-block: 0.5rem;
      padding-inline: 0.9rem;
      border-radius: 0.5rem;
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
    }

    button.btn:hover {
      border-color: var(--accent);
    }

    button.btn-active {
      background: #0c4a6e;
      border-color: var(--accent);
      color: #e0f2fe;
    }

    .banner {
      margin-block: 1.25rem;
      padding-block: 0.9rem;
      padding-inline: 1.1rem;
      border-radius: 0.65rem;
      border: 1px solid var(--border);
      font-size: 0.92rem;
    }

    .banner-verified {
      background: rgba(6, 78, 59, 0.38);
      border-color: #059669;
    }

    .banner-demo {
      background: rgba(120, 53, 15, 0.35);
      border-color: #d97706;
    }

    .arch-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1.1rem;
      margin-block: 1.25rem;
    }

    .panel {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding-block: 1.15rem;
      padding-inline: 1.25rem;
      margin-block-end: 1.25rem;
    }

    .panel h2 {
      margin-block: 0 0.75rem;
      font-size: 1.15rem;
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 0.5rem;
    }

    .panel-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: safe center;
      gap: 0.6rem;
      margin-block-end: 0.5rem;
    }

    .panel-header h2 {
      margin: 0;
    }

    .arch-list {
      margin: 0;
      padding-inline-start: 1.2rem;
      font-size: 0.92rem;
    }

    .arch-list li {
      margin-block-end: 0.45rem;
    }

    .card-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(235px, 1fr));
      gap: 0.9rem;
      margin-block: 1.25rem;
    }

    .metric-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding-block: 0.95rem;
      padding-inline: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      min-inline-size: 0;
    }

    .metric-card-halt {
      border-color: #f59e0b;
    }

    .metric-label {
      font-size: 0.8rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-muted);
    }

    .metric-value {
      font-size: 1.08rem;
      word-break: break-word;
    }

    .metric-sub {
      font-size: 0.8rem;
      color: var(--text-muted);
    }

    .fault-panel {
      border-color: #d97706;
      background: linear-gradient(180deg, rgba(120, 53, 15, 0.22), var(--bg-panel));
    }

    .fault-desc {
      margin: 0;
      font-size: 0.93rem;
    }

    .badge {
      display: inline-block;
      padding-block: 0.18rem;
      padding-inline: 0.55rem;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      white-space: nowrap;
    }

    .badge-success {
      background: var(--success-bg);
      color: var(--success-text);
      border: 1px solid #10b981;
    }

    .badge-failed {
      background: var(--failed-bg);
      color: var(--failed-text);
      border: 1px solid #ef4444;
    }

    .badge-mock {
      background: var(--mock-bg);
      color: var(--mock-text);
      border: 1px solid #f59e0b;
    }

    .badge-info {
      background: #0c4a6e;
      color: #bae6fd;
      border: 1px solid #0284c7;
    }

    .table-wrapper {
      overflow: auto;
      max-inline-size: 100%;
      container-type: inline-size;
      border: 1px solid var(--border);
      border-radius: 0.6rem;
    }

    table {
      inline-size: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 0.88rem;
    }

    caption {
      text-align: start;
      padding-block: 0.65rem;
      padding-inline: 0.9rem;
      font-weight: 600;
      color: var(--text-muted);
      background: rgba(23, 32, 61, 0.75);
      border-block-end: 1px solid var(--border);
    }

    thead {
      position: sticky;
      inset-block-start: 0;
      z-index: 1;
      background: var(--bg-card);
    }

    th, td {
      text-align: start;
      padding-block: 0.65rem;
      padding-inline: 0.85rem;
      border-block-end: 1px solid var(--border);
      vertical-align: top;
    }

    tbody tr:last-child th,
    tbody tr:last-child td {
      border-block-end: none;
    }

    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.84em;
      background: rgba(15, 23, 42, 0.7);
      padding-block: 0.12rem;
      padding-inline: 0.35rem;
      border-radius: 0.3rem;
      word-break: break-all;
    }

    a.mono-link {
      color: var(--accent);
      text-decoration: none;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      white-space: nowrap;
    }

    a.mono-link:hover {
      text-decoration: underline;
    }

    #live-state-box {
      display: none;
    }

    #live-state-box.visible {
      display: block;
    }

    footer {
      margin-block-start: 2rem;
      padding-block-start: 1rem;
      border-block-start: 1px solid var(--border);
      color: var(--text-muted);
      font-size: 0.84rem;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0.5rem;
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="hero">
      <div class="hero-title">
        <h1>PegGuard <span class="badge badge-info">${escapeHtml(STELLAR_TESTNET_CAIP2)}</span></h1>
        <p class="subtitle">
          USD budget guardrails for AI agents paying in XLM via <strong>x402</strong> &mdash; enforced on-chain by an OpenZeppelin v0.8.0 Smart Account &amp; re-priced off-chain via Reflector SEP-40 Oracle.
        </p>
      </div>
      <div class="controls" role="group" aria-label="Dashboard Data Mode">
        <button type="button" class="btn btn-active" id="btn-proof-mode">Verified Proof Mode</button>
        <button type="button" class="btn" id="btn-live-mode">Live RPC Mode</button>
        <button type="button" class="btn" id="btn-refresh">Refresh Data</button>
      </div>
    </header>

    <main>
      ${modeBanner}

      <section class="panel" id="live-state-box" aria-labelledby="live-state-heading">
        <div class="panel-header">
          <h2 id="live-state-heading">Live Soroban Testnet RPC State</h2>
          <span class="badge badge-info" id="live-rpc-status">Idle</span>
        </div>
        <div id="live-state-content">Click "Live RPC Mode" or "Refresh Data" to query live Soroban RPC state.</div>
      </section>

      <div class="arch-grid">
        <section class="panel" aria-labelledby="onchain-heading">
          <h2 id="onchain-heading"><span class="badge badge-success">ON-CHAIN</span> OpenZeppelin v0.8.0 Smart Account</h2>
          <ul class="arch-list">
            <li><strong>Enforces rolling XLM cap:</strong> Pre-deployed <code>spending_limit</code> policy enforces an XLM stroop cap across a rolling <code>period_ledgers</code> (17,280 ledgers &approx; 24h) window on Native XLM SAC.</li>
            <li><strong>Strict role separation:</strong> <code>Rule 0</code> = Owner admin; <code>Rule 1</code> = Agent signer scoped to <code>CallContract(XLM_SAC)</code> + <code>spending_limit</code>; <code>Rule 2</code> = Keeper signer scoped <strong>strictly</strong> to <code>CallContract(SPENDING_LIMIT_POLICY)</code> only.</li>
            <li><strong>Hard on-chain halt (#3221):</strong> Policy rejects <code>0</code> stroops with <code>#3222 (InvalidLimitOrPeriod)</code>; halting sets <code>spending_limit = 1</code> stroop so any non-zero payment (even pre-signed earlier) fails on-chain with <code>#3221 (SpendingLimitExceeded)</code>.</li>
          </ul>
        </section>

        <section class="panel" aria-labelledby="offchain-heading">
          <h2 id="offchain-heading"><span class="badge badge-info">OFF-CHAIN</span> TypeScript Keeper &amp; Reflector SEP-40</h2>
          <ul class="arch-list">
            <li><strong>Off-chain oracle check:</strong> The smart contract <strong>never</strong> reads the oracle price. The off-chain TypeScript Keeper reads Reflector SEP-40 (<code>CCYOZJ...MJRN63</code> primary, <code>CAVLP5...4D6HLP</code> fallback).</li>
            <li><strong>Integer-only re-pricing:</strong> Keeper tracks USD spent at each payment's price and computes <code>limit = spent_in_window + floor(remaining_usd / xlm_price)</code>.</li>
            <li><strong>Trust &amp; Liveness disclosure:</strong> The keeper <strong>can also raise the XLM limit</strong> (e.g. on a valid &lt;20% XLM price dip), and <strong>if the keeper dies or stops running, the last on-chain XLM limit stays in effect</strong>.</li>
            <li><strong>Circuit breaker:</strong> Halts to <code>1</code> stroop on missing, non-positive, future-dated, stale (&gt;2x cadence), or &ge;20% price moves in either direction. Bad data never raises the limit.</li>
          </ul>
        </section>
      </div>

      <section aria-label="USD Budget and On-Chain Limit Summary">
        ${budgetCardsHtml}
      </section>

      ${mockFaultSectionHtml}

      <section class="panel" aria-labelledby="contracts-heading">
        <h2 id="contracts-heading">Verified Stellar Testnet Contracts &amp; Role Accounts</h2>
        <div tabindex="0" role="region" aria-labelledby="contracts-caption" class="table-wrapper">
          <table>
            <caption id="contracts-caption">Pre-deployed OpenZeppelin v0.8.0 artifacts, Native XLM SAC, Reflector Oracles, and Demo Role Public Keys (zero secret keys)</caption>
            <thead>
              <tr>
                <th scope="col">Component / Role</th>
                <th scope="col">Contract ID / Public Key</th>
                <th scope="col">Stellar Expert Testnet</th>
                <th scope="col">Verification Notes</th>
              </tr>
            </thead>
            <tbody>
              ${smartAccountRowHtml}
              <tr>
                <th scope="row">Ed25519 Verifier (OZ v0.8.0)</th>
                <td><code>${escapeHtml(contracts.ed25519VerifierId)}</code></td>
                <td><a class="mono-link" href="${escapeHtml(contractExplorerUrl(contracts.ed25519VerifierId))}" target="_blank" rel="noopener noreferrer">View Contract &#8599;</a></td>
                <td>Verifies external Ed25519 signatures for Smart Account rules</td>
              </tr>
              <tr>
                <th scope="row">Spending-Limit Policy (OZ v0.8.0)</th>
                <td><code>${escapeHtml(contracts.spendingLimitPolicyId)}</code></td>
                <td><a class="mono-link" href="${escapeHtml(contractExplorerUrl(contracts.spendingLimitPolicyId))}" target="_blank" rel="noopener noreferrer">View Contract &#8599;</a></td>
                <td>Enforces rolling XLM cap; emits <code>spending_limit_enforced</code></td>
              </tr>
              <tr>
                <th scope="row">Native XLM SAC</th>
                <td><code>${escapeHtml(contracts.xlmSacId)}</code></td>
                <td><a class="mono-link" href="${escapeHtml(contractExplorerUrl(contracts.xlmSacId))}" target="_blank" rel="noopener noreferrer">View Contract &#8599;</a></td>
                <td><code>symbol() = "native"</code>, <code>decimals() = 7</code></td>
              </tr>
              <tr>
                <th scope="row">Reflector CEX/DEX Oracle (Primary)</th>
                <td><code>${escapeHtml(contracts.reflectorPrimaryOracleId)}</code></td>
                <td><a class="mono-link" href="${escapeHtml(contractExplorerUrl(contracts.reflectorPrimaryOracleId))}" target="_blank" rel="noopener noreferrer">View Contract &#8599;</a></td>
                <td>SEP-40 <code>decimals() = 14</code>, <code>resolution() = 300s</code></td>
              </tr>
              <tr>
                <th scope="row">Reflector Stellar DEX Oracle (Fallback)</th>
                <td><code>${escapeHtml(contracts.reflectorFallbackOracleId)}</code></td>
                <td><a class="mono-link" href="${escapeHtml(contractExplorerUrl(contracts.reflectorFallbackOracleId))}" target="_blank" rel="noopener noreferrer">View Contract &#8599;</a></td>
                <td>SEP-40 fallback oracle if primary feed is stale</td>
              </tr>
              ${walletRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel" aria-labelledby="timeline-heading">
        <h2 id="timeline-heading">Verified Stellar Testnet Transaction Timeline</h2>
        <div tabindex="0" role="region" aria-labelledby="tx-timeline-caption" class="table-wrapper">
          <table>
            <caption id="tx-timeline-caption">End-to-end execution proof including real HTTP 402 x402 settlement, [MOCK] price-jump fault halt, and on-chain #3221 rejection</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Step</th>
                <th scope="col">Actor</th>
                <th scope="col">On-Chain Status</th>
                <th scope="col">Tx Hash (Stellar Expert)</th>
                <th scope="col">Verified Details</th>
              </tr>
            </thead>
            <tbody id="tx-timeline-body">
              ${txRowsHtml}
            </tbody>
          </table>
        </div>
      </section>
    </main>

    <footer>
      <span>PegGuard &mdash; Stellar Hacks: Full Orbit (Testnet Only, No Custom Contracts)</span>
      <span>Protected x402 Endpoint: <code>GET /api/intel</code> | Proof JSON: <code>GET /api/proof</code></span>
    </footer>
  </div>

  <script>
    (function () {
      const btnProof = document.getElementById('btn-proof-mode');
      const btnLive = document.getElementById('btn-live-mode');
      const btnRefresh = document.getElementById('btn-refresh');
      const liveBox = document.getElementById('live-state-box');
      const liveStatus = document.getElementById('live-rpc-status');
      const liveContent = document.getElementById('live-state-content');
      let currentMode = 'proof';

      function setText(el, text) {
        if (el) el.textContent = text;
      }

      async function refreshProof() {
        try {
          const res = await fetch('/api/proof', { headers: { accept: 'application/json' } });
          if (!res.ok) {
            return null;
          }
          return await res.json();
        } catch (err) {
          void err;
          return null;
        }
      }

      async function refreshLiveState() {
        if (!liveBox || !liveContent || !liveStatus) return;
        liveBox.classList.add('visible');
        setText(liveStatus, 'Querying RPC...');
        try {
          const res = await fetch('/api/live-state', { headers: { accept: 'application/json' } });
          const data = await res.json();
          if (!data || data.available === false) {
            setText(liveStatus, 'Demo / Standby');
            setText(
              liveContent,
              data && data.reason
                ? String(data.reason)
                : 'No deployed smart account state available yet. Run npm run demo first.'
            );
            return;
          }
          setText(liveStatus, 'Live Testnet RPC');
          liveContent.textContent = '';
          const summary = document.createElement('div');
          summary.className = 'card-grid';
          const items = [
            ['Smart Account', String(data.smartAccountId || '')],
            ['Live On-Chain Limit (stroops)', String(data.spendingLimitStroops || '')],
            ['Window Spent (stroops)', String(data.cachedTotalSpentStroops || '')],
            ['Smart Account XLM (stroops)', String(data.xlmBalanceStroops || '')],
            ['Live Reflector XLM/USD', String(data.liveXlmUsdFormatted || 'N/A')],
            ['Fetched At', String(data.fetchedAtIso || '')]
          ];
          for (const pair of items) {
            const card = document.createElement('article');
            card.className = 'metric-card';
            const lbl = document.createElement('span');
            lbl.className = 'metric-label';
            lbl.textContent = pair[0];
            const val = document.createElement('strong');
            val.className = 'metric-value';
            val.textContent = pair[1];
            card.appendChild(lbl);
            card.appendChild(val);
            summary.appendChild(card);
          }
          liveContent.appendChild(summary);
        } catch (err) {
          setText(liveStatus, 'Offline');
          setText(liveContent, 'Unable to reach /api/live-state: ' + (err instanceof Error ? err.message : String(err)));
        }
      }

      if (btnProof) {
        btnProof.addEventListener('click', function () {
          currentMode = 'proof';
          btnProof.classList.add('btn-active');
          if (btnLive) btnLive.classList.remove('btn-active');
          if (liveBox) liveBox.classList.remove('visible');
        });
      }

      if (btnLive) {
        btnLive.addEventListener('click', function () {
          currentMode = 'live';
          btnLive.classList.add('btn-active');
          if (btnProof) btnProof.classList.remove('btn-active');
          void refreshLiveState();
        });
      }

      if (btnRefresh) {
        btnRefresh.addEventListener('click', async function () {
          const latestProof = await refreshProof();
          if (currentMode === 'live') {
            await refreshLiveState();
          } else if (latestProof) {
            window.location.reload();
          }
        });
      }
    })();
  </script>
</body>
</html>`;
}
