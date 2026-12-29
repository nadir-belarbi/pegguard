import { Address, xdr } from '@stellar/stellar-sdk';
import {
  DEFAULT_PERIOD_LEDGERS,
  ED25519_VERIFIER_ID,
  SPENDING_LIMIT_POLICY_ID,
  XLM_SAC_ID,
  createRpcServer,
  deploySmartAccount,
  getSpendingLimitData,
  getXlmBalance,
  invokeWithSmartAccountAuth,
  makeExternalEd25519Signer,
  makeSpendingLimitParamsScVal,
  simulateReadScVal,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  transferXlmFromAccount,
} from './lib/smart-account.js';
import { loadOrCreateWallets, saveSmartAccountId } from './lib/wallets.js';

const INITIAL_LIMIT_STROOPS = 10_000_000n; // 1.0 XLM
const FUND_AMOUNT_STROOPS = 500_000_000n; // 50.0 XLM

async function main(): Promise<void> {
  const server = createRpcServer();
  const wallets = await loadOrCreateWallets();

  console.log('=== Gate G1: Deploy & Configure OZ v0.8.0 Smart Account ===');
  console.log(`fee:         ${wallets.fee.publicKey()}`);
  console.log(`owner:       ${wallets.owner.publicKey()}`);
  console.log(`keeper:      ${wallets.keeper.publicKey()}`);
  console.log(`agent:       ${wallets.agent.publicKey()}`);
  console.log(`merchant:    ${wallets.merchant.publicKey()}`);
  console.log(`facilitator: ${wallets.facilitator.publicKey()}`);
  console.log(`verifier:    ${ED25519_VERIFIER_ID}`);
  console.log(`policy:      ${SPENDING_LIMIT_POLICY_ID}`);
  console.log(`xlmSac:      ${XLM_SAC_ID}`);

  // 1. Deploy smart account with owner on Default Rule 0
  const deployed = await deploySmartAccount(server, wallets.fee, wallets.owner);
  const smartAccountId = deployed.contractId;
  saveSmartAccountId(smartAccountId);
  console.log(`[G1] Deployed smart account: ${smartAccountId}`);
  console.log(`     Contract: ${stellarExpertContractUrl(smartAccountId)}`);
  console.log(`     Deploy tx: ${deployed.txHash}`);
  console.log(`     Explorer:  ${stellarExpertTxUrl(deployed.txHash)}`);

  // 2. Add Rule 1: agent scoped to CallContract(XLM_SAC) with spending_limit policy
  const agentSigner = makeExternalEd25519Signer(wallets.agent);
  const agentPolicyParams = makeSpendingLimitParamsScVal(
    INITIAL_LIMIT_STROOPS,
    DEFAULT_PERIOD_LEDGERS,
  );
  const agentRuleRes = await invokeWithSmartAccountAuth(
    server,
    wallets.fee,
    smartAccountId,
    'add_context_rule',
    [
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('CallContract'),
        Address.fromString(XLM_SAC_ID).toScVal(),
      ]),
      xdr.ScVal.scvString('agent-xlm'),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([agentSigner]),
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: Address.fromString(SPENDING_LIMIT_POLICY_ID).toScVal(),
          val: agentPolicyParams,
        }),
      ]),
    ],
    smartAccountId,
    wallets.owner,
    [0],
  );
  console.log(`[G1] Added Rule 1 (agent-xlm + spending_limit): ${agentRuleRes.txHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(agentRuleRes.txHash)}`);

  // 3. Add Rule 2: keeper scoped strictly to CallContract(SPENDING_LIMIT_POLICY)
  const keeperSigner = makeExternalEd25519Signer(wallets.keeper);
  const keeperRuleRes = await invokeWithSmartAccountAuth(
    server,
    wallets.fee,
    smartAccountId,
    'add_context_rule',
    [
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('CallContract'),
        Address.fromString(SPENDING_LIMIT_POLICY_ID).toScVal(),
      ]),
      xdr.ScVal.scvString('keeper-limit'),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([keeperSigner]),
      xdr.ScVal.scvMap([]),
    ],
    smartAccountId,
    wallets.owner,
    [0],
  );
  console.log(`[G1] Added Rule 2 (keeper-limit): ${keeperRuleRes.txHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(keeperRuleRes.txHash)}`);

  // 4. Fund smart account with 50 XLM
  const fundTxHash = await transferXlmFromAccount(
    server,
    wallets.fee,
    smartAccountId,
    FUND_AMOUNT_STROOPS,
  );
  console.log(`[G1] Funded smart account with 50 XLM: ${fundTxHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(fundTxHash)}`);

  // 5. Verify on-chain state
  const ruleCountSc = await simulateReadScVal(server, smartAccountId, 'get_context_rules_count');
  console.log(`[G1] Context rules count: ${ruleCountSc.value}`);

  const limitData = await getSpendingLimitData(server, 1, smartAccountId);
  const balance = await getXlmBalance(server, smartAccountId);
  console.log(
    `[G1] On-chain spending_limit=${limitData.spending_limit}, period_ledgers=${limitData.period_ledgers}, cached_total_spent=${limitData.cached_total_spent}, xlm_balance=${balance}`,
  );

  if (limitData.spending_limit !== INITIAL_LIMIT_STROOPS) {
    throw new Error(
      `Expected spending_limit=${INITIAL_LIMIT_STROOPS}, got ${limitData.spending_limit}`,
    );
  }
  if (limitData.period_ledgers !== DEFAULT_PERIOD_LEDGERS) {
    throw new Error(
      `Expected period_ledgers=${DEFAULT_PERIOD_LEDGERS}, got ${limitData.period_ledgers}`,
    );
  }
  if (balance < FUND_AMOUNT_STROOPS) {
    throw new Error(`Expected balance >= ${FUND_AMOUNT_STROOPS}, got ${balance}`);
  }

  console.log('=== Gate G1 PASSED ===');
}

main().catch((err: unknown) => {
  console.error('Gate G1 FAILED:', err);
  process.exit(1);
});
