import {
  Address,
  Contract,
  TransactionBuilder,
  humanizeEvents,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_BASE_FEE,
  NETWORK_PASSPHRASE,
  SPENDING_LIMIT_POLICY_ID,
  XLM_SAC_ID,
  buildAndSignSmartAccountTx,
  createRpcServer,
  getSpendingLimitData,
  getXlmBalance,
  invokeWithSmartAccountAuth,
  simulateReadScVal,
  stellarExpertTxUrl,
  waitForTx,
} from './lib/smart-account.js';
import { loadOrCreateWallets } from './lib/wallets.js';

const PAYMENT_A_STROOPS = 2_000_000n; // 0.2 XLM
const PAYMENT_B_STROOPS = 2_000_000n; // 0.2 XLM
const HALT_LIMIT_STROOPS = 1n; // 1 stroop (lowest positive limit accepted by OZ v0.8.0 spending_limit)

async function main(): Promise<void> {
  const server = createRpcServer();
  const wallets = await loadOrCreateWallets();
  const smartAccountId = wallets.smartAccountId;
  if (!smartAccountId) {
    throw new Error('No smartAccountId found; run Gate G1 first.');
  }

  console.log('=== Gate G2: Allowed Payment, Pre-Signed Payment B, Keeper Halt & On-Chain #3221 ===');
  console.log(`Smart Account: ${smartAccountId}`);

  // Fetch exact ContextRule ScVal for Rule 1 (agent-xlm) directly from the smart account
  const agentRuleScVal = await simulateReadScVal(server, smartAccountId, 'get_context_rule', [
    xdr.ScVal.scvU32(1),
  ]);

  // 0. Verify on-chain behavior for limit = 0 stroops (must fail with #3222 InvalidLimitOrPeriod)
  {
    const keeperAcc = await server.getAccount(wallets.keeper.publicKey());
    const zeroTx = new TransactionBuilder(keeperAcc, {
      fee: DEFAULT_BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        new Contract(SPENDING_LIMIT_POLICY_ID).call(
          'set_spending_limit',
          nativeToScVal(0n, { type: 'i128' }),
          agentRuleScVal,
          Address.fromString(smartAccountId).toScVal(),
        ),
      )
      .setTimeout(60)
      .build();
    const zeroSim = await server.simulateTransaction(zeroTx);
    if (!rpc.Api.isSimulationError(zeroSim) || !zeroSim.error.includes('#3222')) {
      throw new Error(
        `Expected set_spending_limit(0) simulation to fail with #3222, got: ${JSON.stringify(zeroSim)}`,
      );
    }
    console.log(`[G2] Verified 0-stroop limit rejected by policy with: ${zeroSim.error}`);
  }

  // 1. Payment A (within 10_000_000 stroop limit) -> MUST SUCCEED
  const saBalBeforeA = await getXlmBalance(server, smartAccountId);
  const merchBalBeforeA = await getXlmBalance(server, wallets.merchant.publicKey());

  const payARes = await invokeWithSmartAccountAuth(
    server,
    wallets.fee,
    XLM_SAC_ID,
    'transfer',
    [
      Address.fromString(smartAccountId).toScVal(),
      Address.fromString(wallets.merchant.publicKey()).toScVal(),
      nativeToScVal(PAYMENT_A_STROOPS, { type: 'i128' }),
    ],
    smartAccountId,
    wallets.agent,
    [1],
    60,
  );
  console.log(`[G2] Payment A SUCCEEDED: ${payARes.txHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(payARes.txHash)}`);

  const saBalAfterA = await getXlmBalance(server, smartAccountId);
  const merchBalAfterA = await getXlmBalance(server, wallets.merchant.publicKey());
  if (saBalBeforeA - saBalAfterA !== PAYMENT_A_STROOPS) {
    throw new Error(
      `Smart account balance delta mismatch: expected -${PAYMENT_A_STROOPS}, got ${saBalAfterA - saBalBeforeA}`,
    );
  }
  if (merchBalAfterA - merchBalBeforeA !== PAYMENT_A_STROOPS) {
    throw new Error(
      `Merchant balance delta mismatch: expected +${PAYMENT_A_STROOPS}, got ${merchBalAfterA - merchBalBeforeA}`,
    );
  }
  console.log(
    `[G2] Balances after Payment A verified: smartAccount=${saBalAfterA} (-${PAYMENT_A_STROOPS}), merchant=${merchBalAfterA} (+${PAYMENT_A_STROOPS})`,
  );

  // 2. Simulate, assemble, and sign Payment B WHILE STILL ALLOWED (using `fee` as tx source, +60 ledger buffer)
  const paymentBTx = await buildAndSignSmartAccountTx(
    server,
    wallets.fee,
    XLM_SAC_ID,
    'transfer',
    [
      Address.fromString(smartAccountId).toScVal(),
      Address.fromString(wallets.merchant.publicKey()).toScVal(),
      nativeToScVal(PAYMENT_B_STROOPS, { type: 'i128' }),
    ],
    smartAccountId,
    wallets.agent,
    [1],
    60,
  );
  console.log(
    `[G2] Pre-signed Payment B while allowed (source=${wallets.fee.publicKey()}, seq=${paymentBTx.sequence}, hash=${Buffer.from(paymentBTx.hash()).toString('hex')})`,
  );

  // 3. Submit limit-lowering tx to 1 stroop from SEPARATE `keeper` source account (avoiding tx_bad_seq)
  const haltRes = await invokeWithSmartAccountAuth(
    server,
    wallets.keeper,
    SPENDING_LIMIT_POLICY_ID,
    'set_spending_limit',
    [
      nativeToScVal(HALT_LIMIT_STROOPS, { type: 'i128' }),
      agentRuleScVal,
      Address.fromString(smartAccountId).toScVal(),
    ],
    smartAccountId,
    wallets.keeper,
    [2],
    60,
  );
  console.log(`[G2] Keeper lowered spending_limit to 1 stroop (below spent 2_000_000): ${haltRes.txHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(haltRes.txHash)}`);

  const limitAfterHalt = await getSpendingLimitData(server, 1, smartAccountId);
  console.log(
    `[G2] Policy state after halt: spending_limit=${limitAfterHalt.spending_limit}, cached_total_spent=${limitAfterHalt.cached_total_spent}`,
  );
  if (limitAfterHalt.spending_limit !== HALT_LIMIT_STROOPS) {
    throw new Error(`Expected spending_limit=1, got ${limitAfterHalt.spending_limit}`);
  }

  // 4. Broadcast pre-signed Payment B via raw sendTransaction WITHOUT re-simulation
  const sendB = await server.sendTransaction(paymentBTx);
  console.log(`[G2] Broadcast Payment B raw sendTransaction: status=${sendB.status} hash=${sendB.hash}`);
  if (sendB.status === 'ERROR') {
    throw new Error(`Payment B rejected before ledger inclusion: ${JSON.stringify(sendB)}`);
  }

  const resB = await waitForTx(server, sendB.hash);
  console.log(`[G2] Payment B on-chain status: ${resB.status} (${sendB.hash})`);
  console.log(`     Explorer: ${stellarExpertTxUrl(sendB.hash)}`);

  if (resB.status !== rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Expected Payment B on-chain status FAILED, got ${resB.status}`);
  }

  // Extract diagnostic events and verify error #3221
  const diagEvents =
    'diagnosticEventsXdr' in resB && Array.isArray(resB.diagnosticEventsXdr)
      ? humanizeEvents(resB.diagnosticEventsXdr)
      : [];
  const diagJson = JSON.stringify(diagEvents, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  console.log(`[G2] Diagnostic events: ${diagJson}`);

  if (!diagJson.includes('3221')) {
    throw new Error(`Expected on-chain diagnostic error #3221, got: ${diagJson}`);
  }
  console.log('[G2] Confirmed on-chain FAILED transaction with contract error #3221 (SpendingLimitExceeded)!');

  // 5. Confirm smart account and merchant XLM token balances are UNCHANGED
  const saBalAfterB = await getXlmBalance(server, smartAccountId);
  const merchBalAfterB = await getXlmBalance(server, wallets.merchant.publicKey());
  if (saBalAfterB !== saBalAfterA || merchBalAfterB !== merchBalAfterA) {
    throw new Error(
      `Balances changed after failed Payment B! SA: ${saBalAfterA} -> ${saBalAfterB}, Merchant: ${merchBalAfterA} -> ${merchBalAfterB}`,
    );
  }
  console.log(
    `[G2] Confirmed XLM balances unchanged after #3221 failure: smartAccount=${saBalAfterB}, merchant=${merchBalAfterB}`,
  );
  console.log('=== Gate G2 PASSED ===');
}

main().catch((err: unknown) => {
  console.error('Gate G2 FAILED:', err);
  process.exit(1);
});
