import { describe, expect, it } from 'vitest';
import { PegGuardChainClient } from '@pegguard/chain';
import {
  MockFaultOracleReader,
  PegGuardKeeper,
  ReflectorOracleReader,
  UsdBudgetTracker,
  parseUsdToUsd14,
} from '@pegguard/keeper';
import {
  HALT_LIMIT_STROOPS,
  REFLECTOR_CEX_DEX_ID,
  SPENDING_LIMIT_EXCEEDED_CODE,
} from '@pegguard/shared';
import { payX402WithSmartAccount, startPegGuardX402Server } from '../src/index.js';

describe('PegGuard Live Stellar Testnet Integration (SPEC Required Tests 4 & 5)', () => {
  it('SPEC Tests 4 & 5: live allowed x402 payment moves exact amount; live payment after halt fails on-chain with #3221 and balances are unchanged', async () => {
    const { client: chain, wallets } = await PegGuardChainClient.fromEnvOrFile();
    const pubKeys = chain.getPublicKeys();

    // Deploy a fresh OZ v0.8.0 smart account for these keys
    const deployment = await chain.deployAndConfigureSmartAccount({
      initialLimitStroops: 10_000_000n,
      fundStroops: 150_000_000n, // 15 XLM
    });
    const smartAccountId = deployment.smartAccountId;

    // Initialize keeper with live Reflector SEP-40 Testnet oracle & $0.50 USD budget
    const oracle = new ReflectorOracleReader({
      rpcUrl: chain.getRpcUrl(),
      networkPassphrase: chain.getNetworkPassphrase(),
    });
    const budget = new UsdBudgetTracker(parseUsdToUsd14('0.50'));
    const keeper = new PegGuardKeeper({
      chain,
      smartAccountId,
      oracle,
      budget,
    });

    const tick1 = await keeper.tick();
    expect(tick1.decision.tripped).toBe(false);
    expect(tick1.decision.quote).not.toBeNull();
    const liveQuote = tick1.decision.quote!;

    // --- SPEC TEST 4: Live allowed payment moves the exact amount ---
    const paymentAStroops = 1_000_000n; // 0.1 XLM
    const server = await startPegGuardX402Server({
      merchantPublicKey: pubKeys.merchant,
      facilitatorSecret: wallets.facilitator.secret(),
      priceStroops: paymentAStroops.toString(),
      rpcUrl: chain.getRpcUrl(),
      smartAccountId,
    });

    try {
      const saBalBeforeA = await chain.getXlmBalance(smartAccountId);
      const merchBalBeforeA = await chain.getXlmBalance(pubKeys.merchant);

      const receipt = await payX402WithSmartAccount({
        endpointUrl: `${server.url}/api/intel`,
        smartAccountId,
        chain,
        rpcUrl: chain.getRpcUrl(),
      });

      expect(receipt.httpStatus).toBe(200);
      expect(receipt.txHash).toMatch(/^[0-9a-f]{64}$/);
      expect(receipt.paidStroops).toBe(paymentAStroops);

      const saBalAfterA = await chain.getXlmBalance(smartAccountId);
      const merchBalAfterA = await chain.getXlmBalance(pubKeys.merchant);

      // Exact balance movement check
      expect(saBalBeforeA - saBalAfterA).toBe(paymentAStroops);
      expect(merchBalAfterA - merchBalBeforeA).toBe(paymentAStroops);

      keeper.recordConfirmedPayment(paymentAStroops, receipt.txHash);
      await keeper.tick();

      // --- SPEC TEST 5: Live payment after halt fails on-chain with #3221 and token balance is unchanged ---
      const paymentBStroops = 2_000_000n; // 0.2 XLM
      const preparedB = await chain.prepareSignedPayment({
        smartAccountId,
        toAddress: pubKeys.merchant,
        amountStroops: paymentBStroops,
        ledgerBuffer: 60,
      });

      // Inject labeled [MOCK] +30% price spike fault to trip keeper circuit breaker
      const jumpedPrice = (liveQuote.priceUsd14 * 130n) / 100n;
      const nowSec = Math.floor(Date.now() / 1000);
      keeper.setOracleReader(
        new MockFaultOracleReader(
          {
            priceUsd14: jumpedPrice,
            timestampSec: nowSec,
            decimals: liveQuote.decimals,
            resolutionSec: liveQuote.resolutionSec,
            oracleContractId: REFLECTOR_CEX_DEX_ID,
          },
          'MOCK: +30% price jump fault in Testnet integration test',
        ),
      );

      const haltTick = await keeper.tick(nowSec);
      expect(haltTick.decision.tripped).toBe(true);
      expect(haltTick.decision.reason).toBe('PRICE_JUMP_UP');
      expect(haltTick.computedTargetLimitStroops).toBe(HALT_LIMIT_STROOPS);

      const onChainLimit = await chain.getSpendingLimitState(smartAccountId);
      expect(onChainLimit.spendingLimitStroops).toBe(1n);

      // Broadcast pre-signed Payment B via raw sendTransaction WITHOUT re-simulation
      const outcomeB = await chain.broadcastRawWithoutSimulation(preparedB);
      expect(outcomeB.status).toBe('FAILED');
      expect(outcomeB.contractErrorCode).toBe(SPENDING_LIMIT_EXCEEDED_CODE);

      // Assert token balances are completely unchanged
      const saBalAfterB = await chain.getXlmBalance(smartAccountId);
      const merchBalAfterB = await chain.getXlmBalance(pubKeys.merchant);
      expect(saBalAfterB).toBe(saBalAfterA);
      expect(merchBalAfterB).toBe(merchBalAfterA);
    } finally {
      await server.close();
    }
  });
});
