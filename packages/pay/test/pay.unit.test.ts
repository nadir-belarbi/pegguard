import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  ED25519_VERIFIER_ID,
  REFLECTOR_CEX_DEX_ID,
  REFLECTOR_STELLAR_DEX_ID,
  SMART_ACCOUNT_WASM_HASH,
  SPENDING_LIMIT_POLICY_ID,
  STELLAR_TESTNET_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  XLM_SAC_ID,
  type TestnetProofArtifact,
} from '@pegguard/shared';
import { filterPolicyEventsFromSimulateRpc } from '../src/server.js';
import { renderDashboardHtml } from '../src/ui.js';

function buildDiagnosticContractEventBase64(
  contractId: string,
  topics: xdr.ScVal[],
  data: xdr.ScVal,
): string {
  const contractHash = Address.fromString(contractId).toBuffer();
  const contractEvent = new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: new xdr.ContractId(contractHash),
    type: xdr.ContractEventType.contract,
    body: xdr.ContractEventBody.v0(
      new xdr.ContractEventV0({
        topics,
        data,
      }),
    ),
  });

  const diagEvent = new xdr.DiagnosticEvent({
    inSuccessfulContractCall: true,
    event: contractEvent,
  });

  return diagEvent.toXDR('base64');
}

describe('packages/pay unit tests', () => {
  it('renders verified TestnetProofArtifact with contract IDs, Stellar Expert links, [MOCK] badge, architectural truth, and zero secret keys', () => {
    const sampleSmartAccount = Address.contract(Buffer.alloc(32, 7)).toString();
    const feeKp = Keypair.random();
    const ownerKp = Keypair.random();
    const keeperKp = Keypair.random();
    const agentKp = Keypair.random();
    const merchantKp = Keypair.random();
    const facilitatorKp = Keypair.random();
    const accidentalSecret = Keypair.random().secret();

    const txHashA = 'a'.repeat(64);
    const txHashHalt = 'b'.repeat(64);
    const txHashFailedB = 'c'.repeat(64);

    const proof: TestnetProofArtifact = {
      project: 'PegGuard',
      network: 'stellar:testnet',
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      rpcUrl: STELLAR_TESTNET_RPC_URL,
      generatedAtIso: '2026-12-29T10:30:00.000Z',
      contracts: {
        smartAccountWasmHash: SMART_ACCOUNT_WASM_HASH,
        smartAccountId: sampleSmartAccount,
        smartAccountExplorerUrl: `https://stellar.expert/explorer/testnet/contract/${sampleSmartAccount}`,
        ed25519VerifierId: ED25519_VERIFIER_ID,
        spendingLimitPolicyId: SPENDING_LIMIT_POLICY_ID,
        xlmSacId: XLM_SAC_ID,
        reflectorPrimaryOracleId: REFLECTOR_CEX_DEX_ID,
        reflectorFallbackOracleId: REFLECTOR_STELLAR_DEX_ID,
      },
      publicKeys: {
        fee: feeKp.publicKey(),
        owner: ownerKp.publicKey(),
        keeper: keeperKp.publicKey(),
        agent: agentKp.publicKey(),
        merchant: merchantKp.publicKey(),
        facilitator: facilitatorKp.publicKey(),
      },
      oracleSnapshot: {
        liveQuote: {
          priceUsd14: '11050000000000',
          priceUsdFormatted: '$0.110500',
          timestampSec: 1798457100,
          source: 'reflector-cex-dex',
          oracleContractId: REFLECTOR_CEX_DEX_ID,
        },
        injectedFaultQuote: {
          isMock: true,
          mockLabel: 'MOCK: +35% XLM/USD price jump fault injection',
          priceUsd14: '14917500000000',
          priceUsdFormatted: '$0.149175',
          timestampSec: 1798457110,
          breakerReason: 'PRICE_JUMP_UP',
        },
      },
      budgetSummary: {
        initialBudgetUsdFormatted: '$0.500000',
        spentUsdFormatted: '$0.011050',
        remainingBudgetUsdFormatted: '$0.488950',
        initialLimitStroops: '45248868',
        postPayLimitStroops: '45248868',
        haltLimitStroops: '1',
        finalSmartAccountBalanceStroops: '249000000',
        finalMerchantBalanceStroops: '100010000000',
      },
      transactions: [
        {
          step: 'x402 Payment A (GET /api/intel)',
          actor: 'agent + facilitator',
          status: 'SUCCESS',
          txHash: txHashA,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHashA}`,
          details: `Settled 1000000 stroops via x402 (${accidentalSecret})`,
        },
        {
          step: 'Keeper [MOCK] Fault Circuit-Breaker Halt',
          actor: 'keeper (Rule 2)',
          status: 'SUCCESS',
          txHash: txHashHalt,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHashHalt}`,
          details: 'Lowered spending_limit to 1 stroop on PRICE_JUMP_UP',
          isMockFault: true,
        },
        {
          step: 'Pre-signed Payment B Raw Broadcast',
          actor: 'fee + agent (Rule 1)',
          status: 'FAILED',
          txHash: txHashFailedB,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHashFailedB}`,
          details: 'Rejected on-chain with #3221 SpendingLimitExceeded; balances unchanged',
          contractErrorCode: 3221,
        },
      ],
    };

    const html = renderDashboardHtml(proof);

    // Contract IDs & Stellar Expert links
    expect(html).toContain(sampleSmartAccount);
    expect(html).toContain(ED25519_VERIFIER_ID);
    expect(html).toContain(SPENDING_LIMIT_POLICY_ID);
    expect(html).toContain(XLM_SAC_ID);
    expect(html).toContain(REFLECTOR_CEX_DEX_ID);
    expect(html).toContain(REFLECTOR_STELLAR_DEX_ID);
    expect(html).toContain(`https://stellar.expert/explorer/testnet/contract/${sampleSmartAccount}`);
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${txHashA}`);
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${txHashFailedB}`);

    // [MOCK] badge & breaker reason
    expect(html).toContain('[MOCK]');
    expect(html).toContain('MOCK: +35% XLM/USD price jump fault injection');
    expect(html).toContain('PRICE_JUMP_UP');
    expect(html).toContain('FAILED #3221');

    // Architectural truth: On-Chain vs Off-Chain + keeper trust/liveness notes
    expect(html).toContain('ON-CHAIN');
    expect(html).toContain('OFF-CHAIN');
    expect(html).toContain('never</strong> reads the oracle price');
    expect(html).toContain('can also raise the XLM limit');
    expect(html).toContain('last on-chain XLM limit stays in effect');

    // Zero secret keys invariant (even if a secret was accidentally placed in details)
    expect(html).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    expect(html).not.toContain(accidentalSecret);
    expect(html).not.toContain(feeKp.secret());
    expect(html).not.toContain(keeperKp.secret());
  });

  it('renders cleanly in Zero-Key Demo Mode when proof is null', () => {
    const html = renderDashboardHtml(null);
    expect(html).toContain('Demo Mode');
    expect(html).toContain(SPENDING_LIMIT_POLICY_ID);
    expect(html).toContain(XLM_SAC_ID);
    expect(html).toContain('Live RPC Mode');
    expect(html).not.toMatch(/\bS[A-Z2-7]{55}\b/);
  });

  it('filterPolicyEventsFromSimulateRpc strips only SPENDING_LIMIT_POLICY_ID spending_limit_enforced events and preserves token transfer events untouched', () => {
    const payer = Address.contract(Buffer.alloc(32, 3)).toString();
    const recipient = Keypair.random().publicKey();
    const otherContract = Address.contract(Buffer.alloc(32, 9)).toString();

    const policyEnforcedEventB64 = buildDiagnosticContractEventBase64(
      SPENDING_LIMIT_POLICY_ID,
      [
        xdr.ScVal.scvSymbol('spending_limit_enforced'),
        Address.fromString(payer).toScVal(),
        xdr.ScVal.scvU32(1),
      ],
      nativeToScVal(1_000_000n, { type: 'i128' }),
    );

    const tokenTransferEventB64 = buildDiagnosticContractEventBase64(
      XLM_SAC_ID,
      [
        xdr.ScVal.scvSymbol('transfer'),
        Address.fromString(payer).toScVal(),
        Address.fromString(recipient).toScVal(),
        xdr.ScVal.scvString('native'),
      ],
      nativeToScVal(1_000_000n, { type: 'i128' }),
    );

    const otherContractSameTopicB64 = buildDiagnosticContractEventBase64(
      otherContract,
      [xdr.ScVal.scvSymbol('spending_limit_enforced')],
      xdr.ScVal.scvVoid(),
    );

    const policyOtherTopicB64 = buildDiagnosticContractEventBase64(
      SPENDING_LIMIT_POLICY_ID,
      [xdr.ScVal.scvSymbol('spending_limit_updated')],
      nativeToScVal(5_000_000n, { type: 'i128' }),
    );

    const simulateRpcPayload = {
      jsonrpc: '2.0',
      id: 1,
      result: {
        minResourceFee: '420000',
        events: [
          policyEnforcedEventB64,
          tokenTransferEventB64,
          otherContractSameTopicB64,
          policyOtherTopicB64,
        ],
      },
    };

    const filtered = filterPolicyEventsFromSimulateRpc(simulateRpcPayload) as {
      jsonrpc: string;
      id: number;
      result: { minResourceFee: string; events: string[] };
    };

    expect(filtered.result.minResourceFee).toBe('420000');
    expect(filtered.result.events).toHaveLength(3);
    expect(filtered.result.events).not.toContain(policyEnforcedEventB64);
    expect(filtered.result.events).toEqual([
      tokenTransferEventB64,
      otherContractSameTopicB64,
      policyOtherTopicB64,
    ]);
  });
});
