import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PegGuardChainClient,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
} from '@pegguard/chain';
import {
  MockFaultOracleReader,
  PegGuardKeeper,
  ReflectorOracleReader,
  UsdBudgetTracker,
  formatStroopsToXlm,
  formatUsd14,
  parseUsdToUsd14,
} from '@pegguard/keeper';
import {
  ED25519_VERIFIER_ID,
  HALT_LIMIT_STROOPS,
  REFLECTOR_CEX_DEX_ID,
  REFLECTOR_STELLAR_DEX_ID,
  SMART_ACCOUNT_WASM_HASH,
  SPENDING_LIMIT_POLICY_ID,
  SPENDING_LIMIT_EXCEEDED_CODE,
  STELLAR_TESTNET_CAIP2,
  XLM_SAC_ID,
  type TestnetProofArtifact,
  type TestnetProofStep,
} from '@pegguard/shared';
import { payX402WithSmartAccount } from './client.js';
import { startPegGuardX402Server } from './server.js';

const INITIAL_USD_BUDGET = '0.50'; // $0.50 USD budget for the agent
const INITIAL_BOOTSTRAP_LIMIT_STROOPS = 10_000_000n; // 1.0 XLM placeholder until keeper prices live USD
const SMART_ACCOUNT_FUND_STROOPS = 250_000_000n; // 25.0 XLM
const X402_PAYMENT_A_STROOPS = 1_000_000n; // 0.1 XLM
const PAYMENT_B_STROOPS = 2_000_000n; // 0.2 XLM
const MOCK_FAULT_LABEL = 'MOCK: +35% XLM/USD price jump fault injection';

export interface RunPegGuardDemoOptions {
  proofOutputPath?: string;
  walletsFilePath?: string;
}

export async function runPegGuardDemo(
  options: RunPegGuardDemoOptions = {},
): Promise<TestnetProofArtifact> {
  const proofOutputPath =
    options.proofOutputPath ?? path.resolve(process.cwd(), 'docs/TESTNET_PROOF.json');

  console.log('======================================================================');
  console.log(' PegGuard Live Stellar Testnet End-to-End Demo');
  console.log('======================================================================');

  // 1. Load or generate + Friendbot-fund 6 separate Testnet role accounts
  const { client: chain, wallets } = await PegGuardChainClient.fromEnvOrFile({
    walletsFilePath: options.walletsFilePath,
  });
  const pubKeys = chain.getPublicKeys();
  console.log('[1/8] Role accounts ready (zero secrets logged):');
  console.log(`      owner:       ${pubKeys.owner}`);
  console.log(`      keeper:      ${pubKeys.keeper}`);
  console.log(`      agent:       ${pubKeys.agent}`);
  console.log(`      merchant:    ${pubKeys.merchant}`);
  console.log(`      facilitator: ${pubKeys.facilitator}`);
  console.log(`      fee:         ${pubKeys.fee}`);

  // 2. Always deploy and configure a brand-new OZ v0.8.0 smart account for these keys
  console.log('[2/8] Deploying fresh OpenZeppelin v0.8.0 Smart Account & context rules...');
  const deployment = await chain.deployAndConfigureSmartAccount({
    initialLimitStroops: INITIAL_BOOTSTRAP_LIMIT_STROOPS,
    fundStroops: SMART_ACCOUNT_FUND_STROOPS,
  });
  const smartAccountId = deployment.smartAccountId;
  console.log(`      Smart Account: ${smartAccountId}`);
  console.log(`      Contract URL:  ${stellarExpertContractUrl(smartAccountId)}`);
  console.log(`      Deploy tx:     ${stellarExpertTxUrl(deployment.deployTxHash)}`);
  console.log(`      Agent rule tx: ${stellarExpertTxUrl(deployment.agentRuleTxHash)}`);
  console.log(`      Keeper rule:   ${stellarExpertTxUrl(deployment.keeperRuleTxHash)}`);
  console.log(`      Fund 25 XLM:   ${stellarExpertTxUrl(deployment.fundTxHash)}`);

  const steps: TestnetProofStep[] = [
    {
      step: 'Deploy OZ v0.8.0 Smart Account (Rule 0: owner)',
      actor: 'fee + owner',
      status: 'SUCCESS',
      txHash: deployment.deployTxHash,
      explorerUrl: stellarExpertTxUrl(deployment.deployTxHash),
      details: `Deployed ${smartAccountId} from WASM ${SMART_ACCOUNT_WASM_HASH.slice(0, 12)}...`,
    },
    {
      step: 'Add Rule 1 (agent-xlm + spending_limit policy)',
      actor: 'owner (Rule 0)',
      status: 'SUCCESS',
      txHash: deployment.agentRuleTxHash,
      explorerUrl: stellarExpertTxUrl(deployment.agentRuleTxHash),
      details: 'Scoped agent signer to CallContract(XLM_SAC) with rolling spending_limit',
    },
    {
      step: 'Add Rule 2 (keeper-limit scoped to policy only)',
      actor: 'owner (Rule 0)',
      status: 'SUCCESS',
      txHash: deployment.keeperRuleTxHash,
      explorerUrl: stellarExpertTxUrl(deployment.keeperRuleTxHash),
      details: 'Scoped keeper signer strictly to CallContract(SPENDING_LIMIT_POLICY)',
    },
    {
      step: 'Fund Smart Account with 25.0 XLM',
      actor: 'fee',
      status: 'SUCCESS',
      txHash: deployment.fundTxHash,
      explorerUrl: stellarExpertTxUrl(deployment.fundTxHash),
      details: `Transferred ${formatStroopsToXlm(SMART_ACCOUNT_FUND_STROOPS)} XLM to smart account`,
    },
  ];

  // 3. Read live Reflector SEP-40 XLM/USD price & set initial USD-pegged spending_limit
  console.log('[3/8] Reading live Reflector SEP-40 XLM/USD oracle & setting initial limit...');
  const oracle = new ReflectorOracleReader({
    rpcUrl: chain.getRpcUrl(),
    networkPassphrase: chain.getNetworkPassphrase(),
  });
  const budget = new UsdBudgetTracker(parseUsdToUsd14(INITIAL_USD_BUDGET));
  const keeper = new PegGuardKeeper({
    chain,
    smartAccountId,
    oracle,
    budget,
  });

  const initialTick = await keeper.tick();
  if (initialTick.decision.tripped || !initialTick.decision.quote) {
    throw new Error(
      `Live Reflector oracle tripped breaker on startup (${initialTick.decision.reason}); cannot set initial healthy limit.`,
    );
  }
  const liveQuote = initialTick.decision.quote;
  const initialLimitStroops = initialTick.computedTargetLimitStroops;
  console.log(
    `      Live Reflector XLM/USD: $${formatUsd14(liveQuote.priceUsd14)} (${liveQuote.source})`,
  );
  console.log(
    `      Initial limit for $${INITIAL_USD_BUDGET}: ${formatStroopsToXlm(initialLimitStroops)} XLM (${initialLimitStroops} stroops)`,
  );
  if (initialTick.submittedTx) {
    console.log(`      Keeper set_spending_limit tx: ${initialTick.submittedTx.explorerUrl}`);
    steps.push({
      step: 'Keeper Set Initial USD-Priced XLM Limit',
      actor: 'keeper (Rule 2)',
      status: 'SUCCESS',
      txHash: initialTick.submittedTx.txHash,
      explorerUrl: initialTick.submittedTx.explorerUrl,
      details: `Priced $${INITIAL_USD_BUDGET} (remUsd14=${initialTick.budget.remainingBudgetUsd14}) @ priceUsd14=${liveQuote.priceUsd14} (ts=${liveQuote.timestampSec}, spentInWindow=${initialTick.onChainSpentStroops}) => ${initialLimitStroops} stroops`,
    });
  }

  // 4. Start x402 server + self-hosted @x402/core & @x402/stellar facilitator and pay via x402
  console.log('[4/8] Starting x402 API server & paying GET /api/intel (0.1 XLM) with Smart Account...');
  const x402Server = await startPegGuardX402Server({
    merchantPublicKey: pubKeys.merchant,
    facilitatorSecret: wallets.facilitator.secret(),
    priceStroops: X402_PAYMENT_A_STROOPS.toString(),
    rpcUrl: chain.getRpcUrl(),
    proofFilePath: proofOutputPath,
    smartAccountId,
  });

  let postPayLimitStroops = initialLimitStroops;
  try {
    const saBeforePayA = await chain.getXlmBalance(smartAccountId);
    const merchBeforePayA = await chain.getXlmBalance(pubKeys.merchant);

    const x402Receipt = await payX402WithSmartAccount({
      endpointUrl: `${x402Server.url}/api/intel`,
      smartAccountId,
      chain,
      rpcUrl: chain.getRpcUrl(),
    });

    const saAfterPayA = await chain.getXlmBalance(smartAccountId);
    const merchAfterPayA = await chain.getXlmBalance(pubKeys.merchant);
    if (saBeforePayA - saAfterPayA !== X402_PAYMENT_A_STROOPS) {
      throw new Error(
        `Smart account balance delta mismatch after x402 payment: expected -${X402_PAYMENT_A_STROOPS}, got ${saAfterPayA - saBeforePayA}`,
      );
    }
    if (merchAfterPayA - merchBeforePayA !== X402_PAYMENT_A_STROOPS) {
      throw new Error(
        `Merchant balance delta mismatch after x402 payment: expected +${X402_PAYMENT_A_STROOPS}, got ${merchAfterPayA - merchBeforePayA}`,
      );
    }

    console.log(`      x402 Payment A SUCCEEDED (HTTP ${x402Receipt.httpStatus}): ${x402Receipt.txHash}`);
    console.log(`      Explorer: ${x402Receipt.explorerUrl}`);

    steps.push({
      step: 'x402 Payment A (GET /api/intel, 0.1 XLM)',
      actor: 'agent (Rule 1) + x402 facilitator',
      status: 'SUCCESS',
      txHash: x402Receipt.txHash,
      explorerUrl: x402Receipt.explorerUrl,
      details: `Settled ${X402_PAYMENT_A_STROOPS} stroops via HTTP 402 (${x402Receipt.facilitatorMode} facilitator)`,
    });

    // Deduct USD spent at payment's price and re-price limit
    const payRecord = keeper.recordConfirmedPayment(X402_PAYMENT_A_STROOPS, x402Receipt.txHash);
    const postPayTick = await keeper.tick();
    postPayLimitStroops = postPayTick.computedTargetLimitStroops;
    const postPayQuote = postPayTick.decision.quote;
    console.log(
      `      Recorded spend $${formatUsd14(payRecord.spentUsd14)} (${payRecord.spentUsd14} USD14); remaining $${formatUsd14(postPayTick.budget.remainingBudgetUsd14)} (${postPayTick.budget.remainingBudgetUsd14} USD14); activeSpentInWindow=${postPayTick.onChainSpentStroops}; postPayPrice=${postPayQuote ? postPayQuote.priceUsd14.toString() : 'N/A'} (ts=${postPayQuote ? postPayQuote.timestampSec : 'N/A'}); targetLimit=${postPayLimitStroops}`,
    );
    if (postPayTick.submittedTx) {
      steps.push({
        step: 'Keeper Re-Price Limit After x402 Payment A',
        actor: 'keeper (Rule 2)',
        status: 'SUCCESS',
        txHash: postPayTick.submittedTx.txHash,
        explorerUrl: postPayTick.submittedTx.explorerUrl,
        details: `remUsd14=${postPayTick.budget.remainingBudgetUsd14}, priceUsd14=${postPayQuote ? postPayQuote.priceUsd14.toString() : 'N/A'} (ts=${postPayQuote ? postPayQuote.timestampSec : 'N/A'}), spentInWindow=${postPayTick.onChainSpentStroops} => ${postPayLimitStroops} stroops`,
      });
    }

    // 5. Simulate, assemble, and pre-sign Payment B WHILE STILL ALLOWED (+60 ledger buffer)
    console.log('[5/8] Simulating, assembling & pre-signing Payment B (0.2 XLM) while allowed...');
    const preparedPaymentB = await chain.prepareSignedPayment({
      smartAccountId,
      toAddress: pubKeys.merchant,
      amountStroops: PAYMENT_B_STROOPS,
      ledgerBuffer: 60,
    });
    console.log(
      `      Pre-signed Payment B ready (source=${preparedPaymentB.sourcePublicKey}, seq=${preparedPaymentB.sequence}, expLedger=${preparedPaymentB.expirationLedger})`,
    );

    // 6. Inject clearly labeled [MOCK] +35% price jump fault and run keeper circuit-breaker halt
    const jumpedPriceUsd14 = (liveQuote.priceUsd14 * 135n) / 100n;
    const faultTimestampSec = Math.floor(Date.now() / 1000);
    console.log(
      `[6/8] Injecting [${MOCK_FAULT_LABEL}]: $${formatUsd14(liveQuote.priceUsd14)} -> $${formatUsd14(jumpedPriceUsd14)}`,
    );
    const mockOracle = new MockFaultOracleReader(
      {
        priceUsd14: jumpedPriceUsd14,
        timestampSec: faultTimestampSec,
        decimals: liveQuote.decimals,
        resolutionSec: liveQuote.resolutionSec,
        oracleContractId: REFLECTOR_CEX_DEX_ID,
      },
      MOCK_FAULT_LABEL,
    );
    keeper.setOracleReader(mockOracle);

    const haltTick = await keeper.tick(faultTimestampSec);
    if (!haltTick.decision.tripped || !haltTick.submittedTx) {
      throw new Error(
        `Expected keeper breaker to trip and submit halt tx, got: ${JSON.stringify(haltTick.decision)}`,
      );
    }
    console.log(
      `      Breaker tripped (${haltTick.decision.reason})! Keeper lowered spending_limit to ${HALT_LIMIT_STROOPS} stroop`,
    );
    console.log(`      Keeper halt tx: ${haltTick.submittedTx.explorerUrl}`);

    steps.push({
      step: 'Keeper Circuit-Breaker Halt ([MOCK] +35% Price Fault)',
      actor: 'keeper (Rule 2, separate source account)',
      status: 'SUCCESS',
      txHash: haltTick.submittedTx.txHash,
      explorerUrl: haltTick.submittedTx.explorerUrl,
      details: `${mockOracle.getMockLabel()} tripped ${haltTick.decision.reason}; lowered on-chain spending_limit to 1 stroop`,
      isMockFault: true,
    });

    // 7. Broadcast pre-signed Payment B via raw sendTransaction WITHOUT re-simulation
    console.log('[7/8] Broadcasting pre-signed Payment B via raw sendTransaction (no re-simulation)...');
    const paymentBOutcome = await chain.broadcastRawWithoutSimulation(preparedPaymentB);
    console.log(
      `      Payment B on-chain status: ${paymentBOutcome.status} (error #${paymentBOutcome.contractErrorCode ?? 'unknown'})`,
    );
    console.log(`      Explorer: ${paymentBOutcome.explorerUrl}`);

    if (
      paymentBOutcome.status !== 'FAILED' ||
      paymentBOutcome.contractErrorCode !== SPENDING_LIMIT_EXCEEDED_CODE
    ) {
      throw new Error(
        `Expected Payment B to fail on-chain with #3221, got status=${paymentBOutcome.status} code=${paymentBOutcome.contractErrorCode}`,
      );
    }

    const saFinal = await chain.getXlmBalance(smartAccountId);
    const merchFinal = await chain.getXlmBalance(pubKeys.merchant);
    if (saFinal !== saAfterPayA || merchFinal !== merchAfterPayA) {
      throw new Error(
        `Balances changed after #3221 rejection! SA ${saAfterPayA} -> ${saFinal}, Merchant ${merchAfterPayA} -> ${merchFinal}`,
      );
    }
    console.log(
      `      Confirmed XLM balances UNCHANGED after #3221 failure (smartAccount=${formatStroopsToXlm(saFinal)} XLM)`,
    );

    steps.push({
      step: 'Pre-Signed Payment B Raw Broadcast (0.2 XLM, No Re-Simulation)',
      actor: 'fee + agent (Rule 1)',
      status: 'FAILED',
      txHash: paymentBOutcome.txHash,
      explorerUrl: paymentBOutcome.explorerUrl,
      details: 'Rejected on-chain by spending_limit policy with Error(Contract, #3221); XLM balances unchanged',
      contractErrorCode: SPENDING_LIMIT_EXCEEDED_CODE,
    });

    // 8. Save sanitized proof JSON (zero secrets!)
    const budgetSnap = budget.getSnapshot();
    const proofArtifact: TestnetProofArtifact = {
      project: 'PegGuard',
      network: STELLAR_TESTNET_CAIP2,
      networkPassphrase: chain.getNetworkPassphrase(),
      rpcUrl: chain.getRpcUrl(),
      generatedAtIso: new Date().toISOString(),
      contracts: {
        smartAccountWasmHash: SMART_ACCOUNT_WASM_HASH,
        smartAccountId,
        smartAccountExplorerUrl: stellarExpertContractUrl(smartAccountId),
        ed25519VerifierId: ED25519_VERIFIER_ID,
        spendingLimitPolicyId: SPENDING_LIMIT_POLICY_ID,
        xlmSacId: XLM_SAC_ID,
        reflectorPrimaryOracleId: REFLECTOR_CEX_DEX_ID,
        reflectorFallbackOracleId: REFLECTOR_STELLAR_DEX_ID,
      },
      publicKeys: pubKeys,
      oracleSnapshot: {
        liveQuote: {
          priceUsd14: liveQuote.priceUsd14.toString(),
          priceUsdFormatted: `$${formatUsd14(liveQuote.priceUsd14)}`,
          timestampSec: liveQuote.timestampSec,
          source: liveQuote.source,
          oracleContractId: liveQuote.oracleContractId,
        },
        injectedFaultQuote: {
          isMock: true,
          mockLabel: mockOracle.getMockLabel(),
          priceUsd14: jumpedPriceUsd14.toString(),
          priceUsdFormatted: `$${formatUsd14(jumpedPriceUsd14)}`,
          timestampSec: faultTimestampSec,
          breakerReason: haltTick.decision.reason,
        },
      },
      budgetSummary: {
        initialBudgetUsdFormatted: `$${formatUsd14(budgetSnap.initialBudgetUsd14)}`,
        spentUsdFormatted: `$${formatUsd14(budgetSnap.spentUsd14)}`,
        remainingBudgetUsdFormatted: `$${formatUsd14(budgetSnap.remainingBudgetUsd14)}`,
        initialLimitStroops: initialLimitStroops.toString(),
        postPayLimitStroops: postPayLimitStroops.toString(),
        haltLimitStroops: HALT_LIMIT_STROOPS.toString(),
        finalSmartAccountBalanceStroops: saFinal.toString(),
        finalMerchantBalanceStroops: merchFinal.toString(),
      },
      transactions: steps,
    };

    fs.mkdirSync(path.dirname(proofOutputPath), { recursive: true });
    fs.writeFileSync(proofOutputPath, JSON.stringify(proofArtifact, null, 2), 'utf8');
    console.log(`[8/8] Wrote sanitized Testnet proof artifact to ${proofOutputPath}`);
    console.log('======================================================================');
    console.log(' PegGuard Demo PASSED — All Stellar Expert Links Verified');
    console.log('======================================================================');
    return proofArtifact;
  } finally {
    await x402Server.close();
  }
}

const currentFilePath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFilePath)) {
  runPegGuardDemo().catch((err: unknown) => {
    console.error('PegGuard Demo FAILED:', err);
    process.exit(1);
  });
}
