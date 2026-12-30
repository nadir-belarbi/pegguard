import { Address, Keypair, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  AGENT_RULE_ID,
  KEEPER_RULE_ID,
  SPENDING_LIMIT_POLICY_ID,
  STELLAR_TESTNET_PASSPHRASE,
  type ChainTxOutcome,
  type OnChainSpendingLimitState,
} from '@pegguard/shared';
import { buildAndSignSmartAccountTx, simulateReadScVal, submitAndWait } from './submit.js';

export async function readSpendingLimitState(
  server: rpc.Server,
  smartAccountId: string,
  contextRuleId: number = AGENT_RULE_ID,
  networkPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
): Promise<OnChainSpendingLimitState> {
  const [retval, latestLedger] = await Promise.all([
    simulateReadScVal(
      server,
      SPENDING_LIMIT_POLICY_ID,
      'get_spending_limit_data',
      [xdr.ScVal.scvU32(contextRuleId), Address.fromString(smartAccountId).toScVal()],
      networkPassphrase,
    ),
    server.getLatestLedger(),
  ]);
  const raw = scValToNative(retval) as Record<string, unknown>;
  const histRaw = (raw.spending_history as Array<Record<string, unknown>>) || [];

  return {
    spendingLimitStroops: BigInt(raw.spending_limit as bigint | string | number),
    periodLedgers: Number(raw.period_ledgers),
    cachedTotalSpentStroops: BigInt(raw.cached_total_spent as bigint | string | number),
    spendingHistory: histRaw.map((item) => ({
      amountStroops: BigInt(item.amount as bigint | string | number),
      ledgerSequence: Number(item.ledger_sequence),
    })),
    currentLedger: latestLedger.sequence,
  };
}

export async function updateSpendingLimitWithKeeper(options: {
  server: rpc.Server;
  keeperKeypair: Keypair;
  smartAccountId: string;
  newLimitStroops: bigint;
  agentRuleId?: number;
  keeperRuleId?: number;
  networkPassphrase?: string;
}): Promise<ChainTxOutcome> {
  const agentRuleId = options.agentRuleId ?? AGENT_RULE_ID;
  const keeperRuleId = options.keeperRuleId ?? KEEPER_RULE_ID;
  const networkPassphrase = options.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;

  // Read exact ContextRule ScVal for the agent rule directly from the smart account
  const agentRuleScVal = await simulateReadScVal(
    options.server,
    options.smartAccountId,
    'get_context_rule',
    [xdr.ScVal.scvU32(agentRuleId)],
    networkPassphrase,
  );

  // Use the SEPARATE keeper account as tx source account so fee/agent sequences are never touched
  const { tx } = await buildAndSignSmartAccountTx({
    server: options.server,
    sourceKeypair: options.keeperKeypair,
    contractId: SPENDING_LIMIT_POLICY_ID,
    method: 'set_spending_limit',
    args: [
      nativeToScVal(options.newLimitStroops, { type: 'i128' }),
      agentRuleScVal,
      Address.fromString(options.smartAccountId).toScVal(),
    ],
    smartAccountId: options.smartAccountId,
    signerKeypair: options.keeperKeypair,
    contextRuleIds: [keeperRuleId],
    networkPassphrase,
  });

  const outcome = await submitAndWait(options.server, tx);
  if (outcome.status !== 'SUCCESS') {
    throw new Error(
      `Keeper set_spending_limit(${options.newLimitStroops}) failed on-chain: ${outcome.txHash}`,
    );
  }
  return outcome;
}
