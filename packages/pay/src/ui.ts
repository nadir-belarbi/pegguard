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

function parseUsdToMicros(formatted: string): bigint | null {
  const cleaned = formatted.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    return null;
  }
  const [wholeRaw = '0', fracRaw = ''] = cleaned.split('.');
  const fracPadded = (fracRaw + '000000').slice(0, 6);
  return BigInt(wholeRaw) * 1_000_000n + BigInt(fracPadded);
}

function computeBudgetUtilization(
  initialUsdFormatted: string,
  spentUsdFormatted: string,
): { pctWidth: string; pctLabel: string; hasSpend: boolean; pctNumeric: number } {
  const initialMicros = parseUsdToMicros(initialUsdFormatted);
  const spentMicros = parseUsdToMicros(spentUsdFormatted);
  if (initialMicros === null || spentMicros === null || initialMicros <= 0n) {
    return { pctWidth: '0%', pctLabel: '0.00%', hasSpend: false, pctNumeric: 0 };
  }
  const clamped = spentMicros < 0n ? 0n : spentMicros > initialMicros ? initialMicros : spentMicros;
  // Basis points of 0.01% (multiply by 10000 and round half-up)
  const scaled = (clamped * 10_000n + initialMicros / 2n) / initialMicros;
  const wholePct = scaled / 100n;
  const fracPct = (scaled % 100n).toString().padStart(2, '0');
  const pctLabel = `${wholePct.toString()}.${fracPct}%`;
  return {
    pctWidth: pctLabel,
    pctLabel,
    hasSpend: clamped > 0n,
    pctNumeric: Number(scaled) / 100,
  };
}

function contractExplorerUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${encodeURIComponent(contractId)}`;
}

function accountExplorerUrl(publicKey: string): string {
  return `https://stellar.expert/explorer/testnet/account/${encodeURIComponent(publicKey)}`;
}

function shortenIdentifier(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 6)}…${id.slice(-6)}`;
}

function shortenHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function formatUnixTimestamp(timestampSec: number): string {
  if (!Number.isFinite(timestampSec) || timestampSec <= 0) {
    return 'N/A';
  }
  return new Date(timestampSec * 1000).toISOString();
}

function formatStroopsParts(stroopsRaw: string | bigint): { xlm: string; stroops: string } {
  try {
    const value = typeof stroopsRaw === 'bigint' ? stroopsRaw : BigInt(stroopsRaw);
    const isNegative = value < 0n;
    const abs = isNegative ? -value : value;
    const whole = abs / STROOPS_PER_XLM;
    const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, '0');
    const sign = isNegative ? '-' : '';
    const unit = abs === 1n ? 'stroop' : 'stroops';
    return {
      xlm: `${sign}${whole.toString()}.${frac} XLM`,
      stroops: `${value.toString()} ${unit}`,
    };
  } catch (err: unknown) {
    void err;
    const safe = redactSecretKeys(String(stroopsRaw));
    return { xlm: safe, stroops: '' };
  }
}

function renderFormattedDetails(details: string): string {
  const escaped = escapeHtml(details);
  // Shorten full 56-char Stellar IDs inside compact timeline notes (full IDs stay in Contracts table & explorer URLs)
  const shortened = escaped.replace(
    /\b([CG][A-Z2-7]{55})\b/g,
    (id) => `<span class="mono" title="${id}">${id.slice(0, 6)}…${id.slice(-6)}</span>`,
  );
  // Wrap known contract/call expressions in nowrap inline chips so they never break mid-word
  return shortened.replace(
    /CallContract\([A-Z0-9_]+\)|Error\(Contract, #\d+\)|PRICE_JUMP_UP|spending_limit_enforced|spending_limit/g,
    (match) => `<code class="chip-nowrap">${match}</code>`,
  );
}

function renderTransactionRow(step: TestnetProofStep, index: number): string {
  const isSuccess = step.status === 'SUCCESS';
  const statusTagClass = isSuccess ? 'tag tag-verified' : 'tag tag-halt';
  const errorSuffix =
    typeof step.contractErrorCode === 'number' ? ` #${step.contractErrorCode}` : '';
  const statusLabel = `${step.status}${errorSuffix}`;
  const mockTag = step.isMockFault
    ? '<span class="tag tag-mock" title="Simulated off-chain fault injection">[MOCK]</span> '
    : '';
  const txShort = shortenHash(step.txHash);

  return `<tr>
    <th scope="row" class="col-num mono">${index + 1}</th>
    <td class="col-step">${mockTag}<span class="step-title">${escapeHtml(step.step)}</span></td>
    <td class="col-actor"><code class="chip-actor">${escapeHtml(step.actor)}</code></td>
    <td class="col-status"><span class="${statusTagClass}">${escapeHtml(statusLabel)}</span></td>
    <td class="col-tx">
      <a class="ext-link mono" href="${escapeHtml(step.explorerUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(step.txHash)}">${escapeHtml(txShort)}&nbsp;<span aria-hidden="true">&#8599;</span></a>
    </td>
    <td class="col-details">${renderFormattedDetails(step.details)}</td>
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

  const smartAccountUrl =
    contracts.smartAccountExplorerUrl ||
    (contracts.smartAccountId ? contractExplorerUrl(contracts.smartAccountId) : '');

  const verificationStrip = proof
    ? `<div class="verify-strip" id="mode-banner" role="status">
        <div class="verify-strip-left">
          <span class="status-dot status-dot-verified" aria-hidden="true"></span>
          <span class="verify-label">VERIFIED TESTNET PROOF</span>
          <span class="sep" aria-hidden="true">&middot;</span>
          <span class="mono verify-meta">${escapeHtml(proof.generatedAtIso)}</span>
          <span class="sep" aria-hidden="true">&middot;</span>
          <span class="mono verify-meta">${escapeHtml(proof.network)}</span>
        </div>
        <div class="verify-strip-right">
          <span>No wallet required</span>
          <span class="sep" aria-hidden="true">&middot;</span>
          <a class="ext-link" href="${escapeHtml(smartAccountUrl)}" target="_blank" rel="noopener noreferrer">All contracts &amp; txs verifiable on Stellar Expert&nbsp;<span aria-hidden="true">&#8599;</span></a>
        </div>
      </div>`
    : `<div class="verify-strip verify-strip-demo" id="mode-banner" role="status">
        <div class="verify-strip-left">
          <span class="status-dot status-dot-demo" aria-hidden="true"></span>
          <span class="verify-label">Demo Mode (Zero-Key Boot)</span>
          <span class="sep" aria-hidden="true">&middot;</span>
          <span class="verify-meta">No <code>docs/TESTNET_PROOF.json</code> artifact found yet</span>
        </div>
        <div class="verify-strip-right">
          <span>Run <code class="chip-nowrap">npm run demo</code> to record live Stellar Testnet proofs</span>
        </div>
      </div>`;

  const budgetLedgerHtml = proof
    ? (() => {
        const util = computeBudgetUtilization(
          proof.budgetSummary.initialBudgetUsdFormatted,
          proof.budgetSummary.spentUsdFormatted,
        );
        const spentBarClass = util.hasSpend ? 'util-bar-fill util-bar-fill-active' : 'util-bar-fill';
        const initLim = formatStroopsParts(proof.budgetSummary.initialLimitStroops);
        const postLim = formatStroopsParts(proof.budgetSummary.postPayLimitStroops);
        const finalBal = formatStroopsParts(proof.budgetSummary.finalSmartAccountBalanceStroops);
        return `<section class="ledger-block" id="budget-cards" aria-label="USD Budget and Guardrail Ledger">
          <div class="kpi-grid">
            <div class="kpi-cell">
              <span class="eyebrow">Initial USD Budget</span>
              <strong class="kpi-figure mono">${escapeHtml(proof.budgetSummary.initialBudgetUsdFormatted)}</strong>
              <span class="kpi-caption">Off-chain 14-decimal integer tracking</span>
            </div>
            <div class="kpi-cell">
              <span class="eyebrow">Spent USD (x402)</span>
              <strong class="kpi-figure mono">${escapeHtml(proof.budgetSummary.spentUsdFormatted)}</strong>
              <span class="kpi-caption"><span class="mono">${escapeHtml(util.pctLabel)}</span> used &middot; Locked at execution oracle price</span>
            </div>
            <div class="kpi-cell">
              <span class="eyebrow">Remaining USD Budget</span>
              <strong class="kpi-figure mono">${escapeHtml(proof.budgetSummary.remainingBudgetUsdFormatted)}</strong>
              <span class="kpi-caption">On-chain XLM cap: <span class="mono nowrap">${escapeHtml(postLim.xlm)}</span> <span class="mono muted nowrap">(${escapeHtml(postLim.stroops)})</span></span>
            </div>
          </div>

          <div class="util-row">
            <div
              class="util-bar-track"
              role="progressbar"
              aria-label="USD budget utilization"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow="${util.pctNumeric}"
            >
              <div class="${spentBarClass}" style="inline-size: ${escapeHtml(util.pctWidth)};"></div>
            </div>
            <div class="util-meta">
              <span class="mono util-meta-left">
                UTILIZATION: <strong>${escapeHtml(util.pctLabel)}</strong> (${escapeHtml(proof.budgetSummary.spentUsdFormatted)} of ${escapeHtml(proof.budgetSummary.initialBudgetUsdFormatted)})
              </span>
              <span class="util-meta-right">
                <span class="tag tag-halt">HARD-HALT FLOOR</span>
                <span class="mono">${escapeHtml(formatStroopsWithXlm(proof.budgetSummary.haltLimitStroops))}</span>
                <span class="muted">&middot; OZ v0.8.0 rejects 0 (<code class="chip-nowrap">#3222</code>)</span>
              </span>
            </div>
          </div>

          <div class="telemetry-grid">
            <div class="telemetry-cell">
              <span class="eyebrow">Live Reflector XLM/USD</span>
              <strong class="telemetry-value mono">${escapeHtml(proof.oracleSnapshot.liveQuote.priceUsdFormatted)}</strong>
              <span class="telemetry-unit"><code class="chip-nowrap">${escapeHtml(proof.oracleSnapshot.liveQuote.source)}</code></span>
              <span class="telemetry-sub mono nowrap">${escapeHtml(formatUnixTimestamp(proof.oracleSnapshot.liveQuote.timestampSec))}</span>
            </div>
            <div class="telemetry-cell">
              <span class="eyebrow">Initial On-Chain XLM Limit</span>
              <strong class="telemetry-value mono">${escapeHtml(initLim.xlm)}</strong>
              <span class="telemetry-unit mono">${escapeHtml(initLim.stroops)}</span>
              <span class="telemetry-sub">Set by Keeper via Context Rule 2</span>
            </div>
            <div class="telemetry-cell">
              <span class="eyebrow">Post-Payment A XLM Limit</span>
              <strong class="telemetry-value mono">${escapeHtml(postLim.xlm)}</strong>
              <span class="telemetry-unit mono">${escapeHtml(postLim.stroops)}</span>
              <span class="telemetry-sub"><code class="chip-nowrap">spent_in_window + floor(rem / price)</code></span>
            </div>
            <div class="telemetry-cell">
              <span class="eyebrow">Final Smart Account Balance</span>
              <strong class="telemetry-value mono">${escapeHtml(finalBal.xlm)}</strong>
              <span class="telemetry-unit mono">${escapeHtml(finalBal.stroops)}</span>
              <span class="telemetry-sub">Unchanged after <code class="chip-nowrap">#3221</code> Payment B</span>
            </div>
          </div>
        </section>`;
      })()
    : `<section class="ledger-block" id="budget-cards" aria-label="USD Budget and Guardrail Ledger">
        <div class="kpi-grid">
          <div class="kpi-cell">
            <span class="eyebrow">Initial USD Budget (Demo Mode)</span>
            <strong class="kpi-figure mono">$0.500000</strong>
            <span class="kpi-caption">Awaiting <code class="chip-nowrap">npm run demo</code> live run</span>
          </div>
          <div class="kpi-cell">
            <span class="eyebrow">Spent USD (x402)</span>
            <strong class="kpi-figure mono">$0.000000</strong>
            <span class="kpi-caption"><span class="mono">0.00%</span> used</span>
          </div>
          <div class="kpi-cell">
            <span class="eyebrow">Halted On-Chain XLM Limit</span>
            <strong class="kpi-figure mono">1 stroop</strong>
            <span class="kpi-caption">0.0000001 XLM &middot; Verified minimum in OZ v0.8.0 policy</span>
          </div>
        </div>
        <div class="util-row">
          <div class="util-bar-track" role="progressbar" aria-label="USD budget utilization" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="util-bar-fill" style="inline-size: 0%;"></div>
          </div>
          <div class="util-meta">
            <span class="mono util-meta-left">UTILIZATION: <strong>0.00%</strong></span>
            <span class="util-meta-right">
              <span class="tag tag-halt">HARD-HALT FLOOR</span>
              <span class="mono">0.0000001 XLM (1 stroop)</span>
            </span>
          </div>
        </div>
      </section>`;

  const mockFaultSectionHtml = proof
    ? `<section class="fault-strip" aria-labelledby="fault-heading">
        <div class="fault-head">
          <h2 id="fault-heading" class="fault-title">
            <span class="tag tag-mock">[MOCK]</span>
            <span>Circuit-Breaker Fault Injection Proof</span>
          </h2>
          <span class="tag tag-halt">Breaker Tripped: ${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.breakerReason)}</span>
        </div>
        <p class="fault-body">
          <strong>${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.mockLabel)}.</strong>
          To deterministically verify circuit-breaker halting without waiting for a real 20%+ market crash,
          an off-chain <code class="chip-nowrap">[MOCK]</code> quote of
          <strong class="mono">${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.priceUsdFormatted)}</strong>
          (raw 14-dec: <code class="chip-nowrap">${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.priceUsd14)}</code>)
          was injected into the keeper after Payment B was pre-signed.
          The keeper tripped <code class="chip-nowrap">${escapeHtml(proof.oracleSnapshot.injectedFaultQuote.breakerReason)}</code>
          (&ge;&nbsp;20% move threshold) and submitted a real Testnet transaction from the separate <code class="chip-nowrap">keeper</code> account lowering on-chain <code class="chip-nowrap">spending_limit</code> to <code class="chip-nowrap">1 stroop</code>.
        </p>
      </section>`
    : `<section class="fault-strip" aria-labelledby="fault-heading">
        <div class="fault-head">
          <h2 id="fault-heading" class="fault-title">
            <span class="tag tag-mock">[MOCK]</span>
            <span>Circuit-Breaker Fault Injection Step</span>
          </h2>
        </div>
        <p class="fault-body">
          During <code class="chip-nowrap">npm run demo</code>, step 7 injects a clearly labeled
          <code class="chip-nowrap">MOCK: +35% XLM/USD price jump fault injection</code> quote off-chain so the keeper trips
          <code class="chip-nowrap">PRICE_JUMP_UP</code> and lowers the real on-chain Soroban spending limit to <code class="chip-nowrap">1 stroop</code> before pre-signed Payment B is broadcast.
        </p>
      </section>`;

  const smartAccountRowHtml = contracts.smartAccountId
    ? `<tr>
        <th scope="row">Smart Account (OZ v0.8.0)</th>
        <td><span class="mono addr-text" title="${escapeHtml(contracts.smartAccountId)}">${escapeHtml(contracts.smartAccountId)}</span></td>
        <td class="col-link">
          <a class="ext-link" href="${escapeHtml(smartAccountUrl)}" target="_blank" rel="noopener noreferrer">View Contract&nbsp;<span aria-hidden="true">&#8599;</span></a>
        </td>
        <td>Fresh deployed account (WASM <code class="chip-nowrap">${escapeHtml(shortenIdentifier(contracts.smartAccountWasmHash))}</code>)</td>
      </tr>`
    : `<tr>
        <th scope="row">Smart Account WASM (OZ v0.8.0)</th>
        <td><span class="mono addr-text">${escapeHtml(contracts.smartAccountWasmHash)}</span></td>
        <td class="col-link"><span class="muted">Pre-deployed WASM</span></td>
        <td>Instance deployed fresh on <code class="chip-nowrap">npm run demo</code></td>
      </tr>`;

  const walletRowsHtml = proof
    ? (
        [
          ['Owner Signer (Rule 0)', proof.publicKeys.owner, 'Admin rule configuration'],
          ['Agent Signer (Rule 1)', proof.publicKeys.agent, 'Scoped to CallContract(XLM_SAC) + spending_limit'],
          ['Keeper Signer (Rule 2)', proof.publicKeys.keeper, 'Scoped strictly to CallContract(SPENDING_LIMIT_POLICY)'],
          ['Merchant (x402 payTo)', proof.publicKeys.merchant, 'Receives x402 API payments in XLM'],
          ['Facilitator (x402 settle)', proof.publicKeys.facilitator, 'Sponsors &amp; settles verified x402 Soroban tx'],
          ['Fee Source Account', proof.publicKeys.fee, 'Deploys &amp; funds smart account; pre-signs Payment B'],
        ] as const
      )
        .map(
          ([label, pubKey, roleDesc]) => `<tr>
            <th scope="row">${escapeHtml(label)}</th>
            <td><span class="mono addr-text" title="${escapeHtml(pubKey)}">${escapeHtml(pubKey)}</span></td>
            <td class="col-link">
              <a class="ext-link" href="${escapeHtml(accountExplorerUrl(pubKey))}" target="_blank" rel="noopener noreferrer">View Account&nbsp;<span aria-hidden="true">&#8599;</span></a>
            </td>
            <td>${roleDesc.replace(/CallContract\([A-Z0-9_]+\)|spending_limit/g, (m) => `<code class="chip-nowrap">${m}</code>`)}</td>
          </tr>`,
        )
        .join('\n')
    : '';

  const txRowsHtml =
    proof && proof.transactions.length > 0
      ? proof.transactions.map((step, idx) => renderTransactionRow(step, idx)).join('\n')
      : `<tr>
          <th scope="row" class="col-num mono">&mdash;</th>
          <td colspan="5">No recorded transactions yet. Run <code class="chip-nowrap">npm run demo</code> to generate <code class="chip-nowrap">docs/TESTNET_PROOF.json</code>.</td>
        </tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PegGuard — USD Budget Guardrails for Stellar x402 AI Agents</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Serif:wght@500;600&display=swap" rel="stylesheet" />
  <style>
    :root {
      color-scheme: light;
      --bg-canvas: #F6F5F0;
      --bg-surface: #FFFFFF;
      --bg-recessed: #EFECE6;
      --ink-primary: #111110;
      --ink-secondary: #52524E;
      --ink-muted: #85847E;
      --border-hairline: #DCD9D0;
      --border-strong: #111110;

      --accent-verified: #14532D;
      --accent-verified-bg: #E7F3EC;
      --accent-halt: #991B1B;
      --accent-halt-bg: #FCEAEA;
      --accent-link: #1D4ED8;
      --accent-bar-spent: #111110;
      --accent-bar-track: #E5E2D9;

      --font-serif: 'IBM Plex Serif', Georgia, serif;
      --font-sans: 'IBM Plex Sans', system-ui, -apple-system, sans-serif;
      --font-mono: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace;

      --radius-sm: 2px;
      --radius-ctl: 3px;
    }

    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    html {
      scrollbar-gutter: stable;
      background: var(--bg-canvas);
    }

    body {
      margin: 0;
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.55;
      color: var(--ink-primary);
      background: var(--bg-canvas);
      -webkit-font-smoothing: antialiased;
    }

    .mono {
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }

    .muted {
      color: var(--ink-muted);
    }

    .nowrap {
      white-space: nowrap;
    }

    .eyebrow {
      display: block;
      font-family: var(--font-sans);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--ink-secondary);
      line-height: 1.3;
    }

    .page-shell {
      max-inline-size: 1120px;
      margin-inline: auto;
      padding-inline: 28px;
      padding-block: 24px 56px;
    }

    /* Focus rings */
    :where(a:any-link, button, [tabindex="0"]):focus-visible {
      outline: 2px solid var(--accent-link);
      outline-offset: 2px;
    }

    /* Skip link */
    .skip-link {
      position: absolute;
      inset-inline-start: 16px;
      inset-block-start: -48px;
      background: var(--ink-primary);
      color: #FFFFFF;
      padding-block: 6px;
      padding-inline: 12px;
      border-radius: var(--radius-ctl);
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      z-index: 20;
    }

    .skip-link:focus {
      inset-block-start: 12px;
    }

    /* Tags (2px square editorial labels, never rounded pills) */
    .tag {
      display: inline-block;
      padding-block: 2px;
      padding-inline: 6px;
      border-radius: var(--radius-sm);
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.05em;
      line-height: 1.4;
      text-transform: uppercase;
      white-space: nowrap;
      vertical-align: middle;
    }

    .tag-neutral {
      background: var(--bg-recessed);
      color: var(--ink-secondary);
      border: 1px solid var(--border-hairline);
    }

    .tag-verified {
      background: var(--accent-verified-bg);
      color: var(--accent-verified);
      border: 1px solid #C2DEC9;
    }

    .tag-halt {
      background: var(--accent-halt-bg);
      color: var(--accent-halt);
      border: 1px solid #ECC7C7;
    }

    .tag-mock {
      background: var(--bg-recessed);
      color: var(--ink-primary);
      border: 1px solid var(--border-strong);
    }

    .tag-preserve-case {
      text-transform: none;
      letter-spacing: 0.01em;
    }

    /* Inline code chips */
    code {
      font-family: var(--font-mono);
      font-size: 0.86em;
      background: var(--bg-recessed);
      color: var(--ink-primary);
      padding-block: 1px;
      padding-inline: 5px;
      border-radius: var(--radius-sm);
    }

    code.chip-nowrap {
      white-space: nowrap;
    }

    code.chip-actor {
      font-size: 11.5px;
      background: transparent;
      padding: 0;
      color: var(--ink-secondary);
      white-space: normal;
      overflow-wrap: break-word;
    }

    a.ext-link {
      color: var(--accent-link);
      text-decoration: none;
      white-space: nowrap;
      font-weight: 500;
    }

    a.ext-link:hover {
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    /* A. Masthead Bar */
    header.masthead {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      justify-content: space-between;
      gap: 16px;
      padding-block-end: 18px;
      border-block-end: 1px solid var(--border-hairline);
    }

    .masthead-brand {
      min-inline-size: 0;
      flex: 1 1 460px;
    }

    .brand-row {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 10px;
    }

    h1 {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 28px;
      font-weight: 600;
      letter-spacing: -0.02em;
      line-height: 1.15;
      color: var(--ink-primary);
    }

    .masthead-sub {
      margin: 4px 0 0;
      font-size: 13.5px;
      color: var(--ink-secondary);
      line-height: 1.45;
    }

    .masthead-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 8px;
    }

    .segmented {
      display: inline-flex;
      background: var(--bg-recessed);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-ctl);
      padding: 3px;
      gap: 2px;
    }

    button.seg-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--ink-secondary);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      padding-block: 6px;
      padding-inline: 12px;
      border-radius: var(--radius-sm);
      cursor: pointer;
      white-space: nowrap;
      line-height: 1.2;
      min-block-size: 28px;
    }

    button.seg-btn:hover {
      color: var(--ink-primary);
    }

    button.seg-btn.seg-active {
      background: var(--ink-primary);
      color: #FFFFFF;
    }

    button.btn-refresh {
      appearance: none;
      background: var(--bg-surface);
      color: var(--ink-primary);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-ctl);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      padding-block: 7px;
      padding-inline: 14px;
      cursor: pointer;
      white-space: nowrap;
      line-height: 1.2;
      min-block-size: 36px;
    }

    button.btn-refresh:hover {
      background: var(--bg-recessed);
    }

    /* Main vertical rhythm */
    main {
      display: flex;
      flex-direction: column;
      gap: 28px;
      padding-block-start: 16px;
    }

    /* B. Slim Proof Verification Strip */
    .verify-strip {
      min-block-size: 40px;
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-sm);
      padding-block: 8px;
      padding-inline: 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      justify-content: space-between;
      gap: 8px 16px;
      font-size: 12.5px;
      color: var(--ink-secondary);
    }

    .verify-strip-demo {
      border-inline-start: 3px solid var(--ink-muted);
    }

    .verify-strip-left,
    .verify-strip-right {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 8px;
    }

    .status-dot {
      inline-size: 6px;
      block-size: 6px;
      border-radius: 50%;
      flex: 0 0 auto;
    }

    .status-dot-verified {
      background: var(--accent-verified);
    }

    .status-dot-demo {
      background: var(--ink-muted);
    }

    .verify-label {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: var(--accent-verified);
    }

    .verify-strip-demo .verify-label {
      color: var(--ink-primary);
    }

    .verify-meta {
      font-size: 12px;
      color: var(--ink-secondary);
    }

    .sep {
      color: var(--ink-muted);
    }

    /* Live RPC Panel (toggled) */
    .live-panel {
      display: none;
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-block-start: 2px solid var(--border-strong);
      border-radius: var(--radius-sm);
      padding-block: 16px;
      padding-inline: 20px;
    }

    .live-panel.visible {
      display: block;
    }

    .live-panel-head {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      justify-content: space-between;
      gap: 8px;
      margin-block-end: 12px;
    }

    .live-panel-title {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 17px;
      font-weight: 600;
      letter-spacing: -0.015em;
    }

    .live-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      border: 1px solid var(--border-hairline);
    }

    .live-cell {
      padding: 12px 14px;
      border-inline-end: 1px solid var(--border-hairline);
      border-block-end: 1px solid var(--border-hairline);
      min-inline-size: 0;
    }

    .live-cell:nth-child(3n) {
      border-inline-end: none;
    }

    .live-cell:nth-last-child(-n + 3) {
      border-block-end: none;
    }

    .live-val {
      display: block;
      margin-block-start: 4px;
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--ink-primary);
      overflow-wrap: anywhere;
    }

    /* C. Hero Budget & Guardrail Ledger */
    .ledger-block {
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-block-start: 2px solid var(--border-strong);
      border-radius: var(--radius-sm);
    }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .kpi-cell {
      padding-block: 22px 20px;
      padding-inline: 24px;
      border-inline-end: 1px solid var(--border-hairline);
      min-inline-size: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .kpi-cell:last-child {
      border-inline-end: none;
    }

    .kpi-figure {
      font-size: 32px;
      font-weight: 600;
      line-height: 1.15;
      letter-spacing: -0.02em;
      color: var(--ink-primary);
    }

    .kpi-caption {
      font-size: 12.5px;
      color: var(--ink-secondary);
      line-height: 1.4;
    }

    .util-row {
      border-block-start: 1px solid var(--border-hairline);
      padding-block: 14px;
      padding-inline: 24px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .util-bar-track {
      inline-size: 100%;
      block-size: 6px;
      background: var(--accent-bar-track);
      border-radius: 1px;
      overflow: hidden;
    }

    .util-bar-fill {
      block-size: 100%;
      background: var(--accent-bar-spent);
    }

    .util-bar-fill-active {
      min-inline-size: 4px;
    }

    .util-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      justify-content: space-between;
      gap: 8px 16px;
      font-size: 12px;
      color: var(--ink-secondary);
    }

    .util-meta-right {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 6px 8px;
    }

    .telemetry-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      border-block-start: 1px solid var(--border-hairline);
      background: #FCFBF8;
    }

    .telemetry-cell {
      padding-block: 14px;
      padding-inline: 18px;
      border-inline-end: 1px solid var(--border-hairline);
      min-inline-size: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .telemetry-cell:last-child {
      border-inline-end: none;
    }

    .telemetry-value {
      font-size: 13.5px;
      font-weight: 600;
      line-height: 1.3;
      color: var(--ink-primary);
    }

    .telemetry-unit {
      font-size: 11.5px;
      color: var(--ink-secondary);
      line-height: 1.35;
    }

    .telemetry-sub {
      font-size: 11.5px;
      color: var(--ink-muted);
      line-height: 1.4;
      margin-block-start: 1px;
    }

    /* Circuit-Breaker Fault Callout */
    .fault-strip {
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-inline-start: 3px solid var(--accent-halt);
      border-radius: var(--radius-sm);
      padding-block: 14px;
      padding-inline: 20px;
    }

    .fault-head {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      justify-content: space-between;
      gap: 8px;
      margin-block-end: 6px;
    }

    .fault-title {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 16px;
      font-weight: 600;
      letter-spacing: -0.015em;
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 8px;
    }

    .fault-body {
      margin: 0;
      font-size: 13.5px;
      color: var(--ink-secondary);
      line-height: 1.55;
    }

    /* Section Headers */
    .section-block {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .section-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px 16px;
    }

    .section-title {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 20px;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: var(--ink-primary);
    }

    .section-note {
      margin: 0;
      font-size: 12.5px;
      color: var(--ink-secondary);
    }

    /* D. Hairline Data Tables */
    .table-region {
      overflow-x: auto;
      max-inline-size: 100%;
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-sm);
      container-type: inline-size;
    }

    table.audit-table {
      inline-size: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
      line-height: 1.45;
    }

    table.audit-table caption {
      text-align: start;
      padding-block: 10px;
      padding-inline: 14px;
      font-size: 12px;
      color: var(--ink-secondary);
      border-block-end: 1px solid var(--border-hairline);
      background: var(--bg-surface);
    }

    table.audit-table thead {
      background: var(--bg-recessed);
    }

    table.audit-table th,
    table.audit-table td {
      text-align: start;
      padding-block: 11px;
      padding-inline: 11px;
      border-block-end: 1px solid var(--border-hairline);
      vertical-align: top;
    }

    table.audit-table thead th {
      font-family: var(--font-sans);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      color: var(--ink-secondary);
      white-space: nowrap;
      padding-block: 9px;
    }

    table.audit-table tbody tr:last-child th,
    table.audit-table tbody tr:last-child td {
      border-block-end: none;
    }

    table.audit-table tbody th {
      font-weight: 500;
      color: var(--ink-primary);
    }

    table.audit-table .col-num {
      text-align: end;
      inline-size: 32px;
      color: var(--ink-muted);
      font-weight: 500;
    }

    table.audit-table .col-step {
      inline-size: 195px;
    }

    .step-title {
      font-weight: 500;
      color: var(--ink-primary);
    }

    table.audit-table .col-actor {
      inline-size: 122px;
    }

    table.audit-table .col-status {
      white-space: nowrap;
    }

    table.audit-table .col-tx {
      white-space: nowrap;
    }

    table.audit-table .col-details {
      color: var(--ink-secondary);
      overflow-wrap: break-word;
    }

    table.audit-table .col-details code.chip-nowrap {
      font-size: 10.5px;
      padding-inline: 4px;
    }

    table.audit-table .col-link {
      white-space: nowrap;
    }

    .addr-text {
      font-size: 11.5px;
      color: var(--ink-primary);
      white-space: nowrap;
    }

    /* E. System Architecture Specification (2-Column Grid, NO rounded cards) */
    .arch-section {
      padding-block-start: 28px;
      border-block-start: 2px solid var(--border-strong);
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .spec-columns {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      background: var(--bg-surface);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-sm);
    }

    .spec-col {
      padding: 22px 24px;
      min-inline-size: 0;
    }

    .spec-col + .spec-col {
      border-inline-start: 1px solid var(--border-hairline);
    }

    .spec-col-head {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 8px;
      padding-block-end: 14px;
      border-block-end: 1px solid var(--border-strong);
      margin-block-end: 4px;
    }

    .spec-col-title {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 17px;
      font-weight: 600;
      letter-spacing: -0.015em;
      color: var(--ink-primary);
    }

    .spec-list {
      margin: 0;
    }

    .spec-row {
      display: grid;
      grid-template-columns: 116px minmax(0, 1fr);
      gap: 14px;
      padding-block: 14px;
      border-block-end: 1px solid var(--border-hairline);
    }

    .spec-row:last-child {
      border-block-end: none;
      padding-block-end: 0;
    }

    .spec-row-stacked {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }

    .spec-key {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink-secondary);
      padding-block-start: 2px;
    }

    .spec-val {
      margin: 0;
      font-size: 13px;
      line-height: 1.55;
      color: var(--ink-primary);
      min-inline-size: 0;
    }

    .spec-val strong {
      font-weight: 600;
    }

    .formula-box {
      margin-block-start: 6px;
      padding: 8px 10px;
      background: var(--bg-recessed);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-sm);
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--ink-primary);
      overflow-x: auto;
      white-space: nowrap;
    }

    .oracle-links {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 14px;
      margin-block-start: 6px;
      font-size: 12px;
    }

    .mini-table-wrap {
      overflow-x: auto;
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-sm);
    }

    table.role-mini-table {
      inline-size: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }

    table.role-mini-table th,
    table.role-mini-table td {
      text-align: start;
      padding: 7px 10px;
      border-block-end: 1px solid var(--border-hairline);
      vertical-align: middle;
    }

    table.role-mini-table thead th {
      background: var(--bg-recessed);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink-secondary);
      white-space: nowrap;
    }

    table.role-mini-table tbody tr:last-child th,
    table.role-mini-table tbody tr:last-child td {
      border-block-end: none;
    }

    table.role-mini-table tbody th {
      font-family: var(--font-mono);
      font-weight: 600;
      white-space: nowrap;
      color: var(--ink-primary);
    }

    /* Footer */
    footer.audit-footer {
      margin-block-start: 32px;
      padding-block-start: 16px;
      border-block-start: 1px solid var(--border-hairline);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px 16px;
      font-size: 12px;
      color: var(--ink-muted);
    }

    /* Responsive breakpoints */
    @media (max-width: 960px) {
      .telemetry-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .telemetry-cell:nth-child(2n) {
        border-inline-end: none;
      }

      .telemetry-cell:nth-child(-n + 2) {
        border-block-end: 1px solid var(--border-hairline);
      }

      .spec-columns {
        grid-template-columns: minmax(0, 1fr);
      }

      .spec-col + .spec-col {
        border-inline-start: none;
        border-block-start: 1px solid var(--border-hairline);
      }
    }

    @media (max-width: 720px) {
      .page-shell {
        padding-inline: 16px;
        padding-block: 16px 40px;
      }

      .kpi-grid {
        grid-template-columns: minmax(0, 1fr);
      }

      .kpi-cell {
        border-inline-end: none;
        border-block-end: 1px solid var(--border-hairline);
        padding-block: 16px;
        padding-inline: 18px;
      }

      .kpi-cell:last-child {
        border-block-end: none;
      }

      .util-row {
        padding-inline: 18px;
      }

      .telemetry-grid {
        grid-template-columns: minmax(0, 1fr);
      }

      .telemetry-cell {
        border-inline-end: none;
        border-block-end: 1px solid var(--border-hairline);
      }

      .telemetry-cell:last-child {
        border-block-end: none;
      }

      .live-grid {
        grid-template-columns: minmax(0, 1fr);
      }

      .live-cell {
        border-inline-end: none;
        border-block-end: 1px solid var(--border-hairline);
      }

      .live-cell:last-child {
        border-block-end: none;
      }

      .spec-row {
        grid-template-columns: minmax(0, 1fr);
        gap: 4px;
      }
    }
  </style>
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <div class="page-shell">
    <header class="masthead">
      <div class="masthead-brand">
        <div class="brand-row">
          <h1>PegGuard</h1>
          <span class="tag tag-neutral">${escapeHtml(STELLAR_TESTNET_CAIP2)}</span>
        </div>
        <p class="masthead-sub">
          Off-chain USD budget tracking for AI agents paying x402 APIs in XLM &mdash; rolling XLM limit enforced on-chain by OpenZeppelin v0.8.0, repriced off-chain via Reflector SEP-40.
        </p>
      </div>
      <div class="masthead-controls">
        <div class="segmented" role="group" aria-label="Dashboard Data Mode">
          <button type="button" class="seg-btn seg-active" id="btn-proof-mode" aria-label="Verified Proof Mode" aria-pressed="true">Verified Proof</button>
          <button type="button" class="seg-btn" id="btn-live-mode" aria-label="Live RPC Mode" aria-pressed="false">Live RPC</button>
        </div>
        <button type="button" class="btn-refresh" id="btn-refresh">Refresh</button>
      </div>
    </header>

    <main id="main-content" tabindex="-1">
      ${verificationStrip}

      <section class="live-panel" id="live-state-box" aria-labelledby="live-state-heading">
        <div class="live-panel-head">
          <h2 id="live-state-heading" class="live-panel-title">Live Soroban Testnet RPC State</h2>
          <span class="tag tag-neutral" id="live-rpc-status">Idle</span>
        </div>
        <div id="live-state-content" class="muted">Select Live RPC Mode or Refresh to query live Soroban RPC state.</div>
      </section>

      ${budgetLedgerHtml}

      ${mockFaultSectionHtml}

      <section class="section-block" aria-labelledby="timeline-heading">
        <div class="section-head">
          <h2 id="timeline-heading" class="section-title">Verified Stellar Testnet Transaction Timeline</h2>
          <p class="section-note">Real HTTP 402 x402 settlement, <code class="chip-nowrap">[MOCK]</code> fault halt, and raw <code class="chip-nowrap">#3221</code> rejection</p>
        </div>
        <div tabindex="0" role="region" aria-labelledby="tx-timeline-caption" class="table-region">
          <table class="audit-table">
            <caption id="tx-timeline-caption">Chronological on-chain proof steps on Stellar Testnet &mdash; all transaction hashes link directly to Stellar Expert.</caption>
            <thead>
              <tr>
                <th scope="col" class="col-num">#</th>
                <th scope="col">Step</th>
                <th scope="col">Actor</th>
                <th scope="col">On-Chain Status</th>
                <th scope="col">Tx Hash</th>
                <th scope="col">Verified Details</th>
              </tr>
            </thead>
            <tbody id="tx-timeline-body">
              ${txRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="section-block" aria-labelledby="contracts-heading">
        <div class="section-head">
          <h2 id="contracts-heading" class="section-title">Verified Stellar Testnet Contracts &amp; Role Accounts</h2>
          <p class="section-note">Pre-deployed OpenZeppelin v0.8.0 artifacts, Reflector oracles, and demo public keys (zero secret keys)</p>
        </div>
        <div tabindex="0" role="region" aria-labelledby="contracts-caption" class="table-region">
          <table class="audit-table">
            <caption id="contracts-caption">Every smart account, policy contract, oracle feed, and role signer participating in this audit run.</caption>
            <thead>
              <tr>
                <th scope="col">Component / Role</th>
                <th scope="col">Contract ID / Public Key</th>
                <th scope="col">Explorer</th>
                <th scope="col">Verification Notes</th>
              </tr>
            </thead>
            <tbody>
              ${smartAccountRowHtml}
              <tr>
                <th scope="row">Ed25519 Verifier (OZ v0.8.0)</th>
                <td><span class="mono addr-text">${escapeHtml(contracts.ed25519VerifierId)}</span></td>
                <td class="col-link"><a class="ext-link" href="${escapeHtml(contractExplorerUrl(contracts.ed25519VerifierId))}" target="_blank" rel="noopener noreferrer">View Contract&nbsp;<span aria-hidden="true">&#8599;</span></a></td>
                <td>Verifies external Ed25519 signatures for Smart Account rules</td>
              </tr>
              <tr>
                <th scope="row">Spending-Limit Policy (OZ v0.8.0)</th>
                <td><span class="mono addr-text">${escapeHtml(contracts.spendingLimitPolicyId)}</span></td>
                <td class="col-link"><a class="ext-link" href="${escapeHtml(contractExplorerUrl(contracts.spendingLimitPolicyId))}" target="_blank" rel="noopener noreferrer">View Contract&nbsp;<span aria-hidden="true">&#8599;</span></a></td>
                <td>Enforces rolling XLM cap; emits <code class="chip-nowrap">spending_limit_enforced</code></td>
              </tr>
              <tr>
                <th scope="row">Native XLM SAC</th>
                <td><span class="mono addr-text">${escapeHtml(contracts.xlmSacId)}</span></td>
                <td class="col-link"><a class="ext-link" href="${escapeHtml(contractExplorerUrl(contracts.xlmSacId))}" target="_blank" rel="noopener noreferrer">View Contract&nbsp;<span aria-hidden="true">&#8599;</span></a></td>
                <td><code class="chip-nowrap">symbol() = &quot;native&quot;</code>, <code class="chip-nowrap">decimals() = 7</code></td>
              </tr>
              <tr>
                <th scope="row">Reflector CEX/DEX (Primary)</th>
                <td><span class="mono addr-text">${escapeHtml(contracts.reflectorPrimaryOracleId)}</span></td>
                <td class="col-link"><a class="ext-link" href="${escapeHtml(contractExplorerUrl(contracts.reflectorPrimaryOracleId))}" target="_blank" rel="noopener noreferrer">View Contract&nbsp;<span aria-hidden="true">&#8599;</span></a></td>
                <td>SEP-40 <code class="chip-nowrap">decimals() = 14</code>, <code class="chip-nowrap">resolution() = 300s</code></td>
              </tr>
              <tr>
                <th scope="row">Reflector Stellar DEX (Fallback)</th>
                <td><span class="mono addr-text">${escapeHtml(contracts.reflectorFallbackOracleId)}</span></td>
                <td class="col-link"><a class="ext-link" href="${escapeHtml(contractExplorerUrl(contracts.reflectorFallbackOracleId))}" target="_blank" rel="noopener noreferrer">View Contract&nbsp;<span aria-hidden="true">&#8599;</span></a></td>
                <td>SEP-40 fallback oracle if primary feed is stale</td>
              </tr>
              ${walletRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="arch-section" aria-labelledby="architecture-heading">
        <div class="section-head">
          <h2 id="architecture-heading" class="section-title">Enforcement Architecture &amp; Trust Model</h2>
          <p class="section-note">Explicit boundary between on-chain Soroban enforcement and off-chain keeper logic</p>
        </div>

        <div class="spec-columns">
          <div class="spec-col">
            <div class="spec-col-head">
              <span class="tag tag-verified">ON-CHAIN</span>
              <h3 class="spec-col-title">OpenZeppelin v0.8.0 Smart Account</h3>
            </div>
            <dl class="spec-list">
              <div class="spec-row">
                <dt class="spec-key">Rolling Cap</dt>
                <dd class="spec-val">
                  Pre-deployed <code class="chip-nowrap">spending_limit</code> policy enforces an XLM stroop cap across
                  <code class="chip-nowrap">period_ledgers = 17,280</code> (&approx;&nbsp;24h) on Native XLM SAC.
                </dd>
              </div>
              <div class="spec-row spec-row-stacked">
                <dt class="spec-key">Role Separation</dt>
                <dd class="spec-val">
                  <div class="mini-table-wrap">
                    <table class="role-mini-table">
                      <thead>
                        <tr>
                          <th scope="col">Rule</th>
                          <th scope="col">Signer</th>
                          <th scope="col">Scoped Authority</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <th scope="row">Rule 0</th>
                          <td>Owner</td>
                          <td>Admin rule configuration</td>
                        </tr>
                        <tr>
                          <th scope="row">Rule 1</th>
                          <td>Agent</td>
                          <td><code class="chip-nowrap">CallContract(XLM_SAC)</code> + <code class="chip-nowrap">spending_limit</code></td>
                        </tr>
                        <tr>
                          <th scope="row">Rule 2</th>
                          <td>Keeper</td>
                          <td><code class="chip-nowrap">CallContract(SPENDING_LIMIT_POLICY)</code> only</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </dd>
              </div>
              <div class="spec-row">
                <dt class="spec-key">Hard Halt</dt>
                <dd class="spec-val">
                  Policy rejects <code class="chip-nowrap">0</code> stroops with <code class="chip-nowrap">#3222 (InvalidLimitOrPeriod)</code>.
                  Halting sets <code class="chip-nowrap">spending_limit = 1 stroop</code> so any non-zero payment (even pre-signed earlier) fails on-chain with
                  <span class="tag tag-halt tag-preserve-case">#3221 SpendingLimitExceeded</span>.
                </dd>
              </div>
            </dl>
          </div>

          <div class="spec-col">
            <div class="spec-col-head">
              <span class="tag tag-neutral">OFF-CHAIN</span>
              <h3 class="spec-col-title">TypeScript Keeper &amp; Reflector SEP-40</h3>
            </div>
            <dl class="spec-list">
              <div class="spec-row">
                <dt class="spec-key">Oracle Check</dt>
                <dd class="spec-val">
                  The smart contract <strong>never</strong> reads the oracle price. The off-chain keeper queries Reflector SEP-40 directly.
                  <div class="oracle-links">
                    <a class="ext-link mono" href="${escapeHtml(contractExplorerUrl(contracts.reflectorPrimaryOracleId))}" target="_blank" rel="noopener noreferrer">Primary: ${escapeHtml(shortenIdentifier(contracts.reflectorPrimaryOracleId))}&nbsp;<span aria-hidden="true">&#8599;</span></a>
                    <a class="ext-link mono" href="${escapeHtml(contractExplorerUrl(contracts.reflectorFallbackOracleId))}" target="_blank" rel="noopener noreferrer">Fallback: ${escapeHtml(shortenIdentifier(contracts.reflectorFallbackOracleId))}&nbsp;<span aria-hidden="true">&#8599;</span></a>
                  </div>
                </dd>
              </div>
              <div class="spec-row spec-row-stacked">
                <dt class="spec-key">Re-Pricing Math</dt>
                <dd class="spec-val">
                  Integer-only <code class="chip-nowrap">bigint</code> USD tracking at each execution price:
                  <div class="formula-box">limit = spent_in_window + floor(remaining_usd / xlm_price)</div>
                </dd>
              </div>
              <div class="spec-row">
                <dt class="spec-key">Circuit Breaker</dt>
                <dd class="spec-val">
                  Halts to <code class="chip-nowrap">1 stroop</code> on missing, non-positive, future-dated, stale (&gt;&nbsp;2&times; cadence), or &ge;&nbsp;20% price moves in either direction. Bad data never raises the limit.
                </dd>
              </div>
              <div class="spec-row">
                <dt class="spec-key">Trust &amp; Liveness</dt>
                <dd class="spec-val">
                  The keeper <strong>can also raise the XLM limit</strong> (e.g., on a valid &lt;&nbsp;20% XLM dip). If the keeper stops running, the <strong>last on-chain XLM limit stays in effect</strong>. Temporary headroom expansion can occur between a 17,280-ledger window expiry and the next keeper tick.
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>
    </main>

    <footer class="audit-footer">
      <span>PegGuard &mdash; Stellar Hacks: Full Orbit (Testnet Only &middot; No Custom Contracts)</span>
      <span>Endpoints: <code class="chip-nowrap">GET /api/intel</code> &middot; <code class="chip-nowrap">GET /api/proof</code> &middot; <code class="chip-nowrap">GET /api/live-state</code></span>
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

      function setLiveTag(text, variant) {
        if (!liveStatus) return;
        liveStatus.textContent = text;
        liveStatus.className = 'tag ' + (variant === 'verified' ? 'tag-verified' : variant === 'halt' ? 'tag-halt' : 'tag-neutral');
      }

      function setActiveMode(mode) {
        currentMode = mode;
        const isProof = mode === 'proof';
        if (btnProof) {
          btnProof.classList.toggle('seg-active', isProof);
          btnProof.setAttribute('aria-pressed', String(isProof));
        }
        if (btnLive) {
          btnLive.classList.toggle('seg-active', !isProof);
          btnLive.setAttribute('aria-pressed', String(!isProof));
        }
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
        setLiveTag('Querying RPC…', 'neutral');
        try {
          const res = await fetch('/api/live-state', { headers: { accept: 'application/json' } });
          const data = await res.json();
          if (!data || data.available === false) {
            setLiveTag('Demo / Standby', 'neutral');
            liveContent.className = 'muted';
            setText(
              liveContent,
              data && data.reason
                ? String(data.reason)
                : 'No deployed smart account state available yet. Run npm run demo first.'
            );
            return;
          }
          setLiveTag('Live Testnet RPC', 'verified');
          liveContent.className = '';
          liveContent.textContent = '';
          const grid = document.createElement('div');
          grid.className = 'live-grid';
          const items = [
            ['Smart Account', String(data.smartAccountId || '')],
            ['Live On-Chain Limit (stroops)', String(data.spendingLimitStroops || '')],
            ['Window Spent (stroops)', String(data.cachedTotalSpentStroops || '')],
            ['Smart Account XLM (stroops)', String(data.xlmBalanceStroops || '')],
            ['Live Reflector XLM/USD', String(data.liveXlmUsdFormatted || 'N/A')],
            ['Fetched At', String(data.fetchedAtIso || '')]
          ];
          for (const pair of items) {
            const cell = document.createElement('div');
            cell.className = 'live-cell';
            const lbl = document.createElement('span');
            lbl.className = 'eyebrow';
            lbl.textContent = pair[0];
            const val = document.createElement('span');
            val.className = 'live-val';
            val.textContent = pair[1];
            cell.appendChild(lbl);
            cell.appendChild(val);
            grid.appendChild(cell);
          }
          liveContent.appendChild(grid);
        } catch (err) {
          setLiveTag('Offline', 'halt');
          liveContent.className = 'muted';
          setText(liveContent, 'Unable to reach /api/live-state: ' + (err instanceof Error ? err.message : String(err)));
        }
      }

      if (btnProof) {
        btnProof.addEventListener('click', function () {
          setActiveMode('proof');
          if (liveBox) liveBox.classList.remove('visible');
        });
      }

      if (btnLive) {
        btnLive.addEventListener('click', function () {
          setActiveMode('live');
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
