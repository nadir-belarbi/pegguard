import {
  HALT_LIMIT_STROOPS,
  type OracleQuote,
  REFLECTOR_CEX_DEX_ID,
  REFLECTOR_STELLAR_DEX_ID,
  STROOPS_PER_XLM,
  USD_DECIMALS,
  USD_UNIT_SCALE,
} from '@pegguard/shared';
import { scValToNative } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BREAKER_CONFIG, evaluateBreaker } from '../src/breaker.js';
import {
  UsdBudgetTracker,
  formatStroopsToXlm,
  formatUsd14,
  parseUsdToUsd14,
} from '../src/budget.js';
import { MockFaultOracleReader, ReflectorOracleReader } from '../src/oracle.js';

function makeQuote(overrides: Partial<OracleQuote> = {}): OracleQuote {
  return {
    priceUsd14: 10_000_000_000_000n, // $0.10
    timestampSec: 1_800_000_000,
    decimals: USD_DECIMALS,
    resolutionSec: 300,
    source: 'reflector-cex-dex',
    oracleContractId: REFLECTOR_CEX_DEX_ID,
    isMock: false,
    ...overrides,
  };
}

describe('budget integer fixed-point helpers & UsdBudgetTracker', () => {
  it('parses and formats USD14 and stroops with pure integer math', () => {
    expect(parseUsdToUsd14('0.50')).toBe(50_000_000_000_000n);
    expect(parseUsdToUsd14('10')).toBe(10n * USD_UNIT_SCALE);
    expect(parseUsdToUsd14('1.2500')).toBe(125_000_000_000_000n);
    expect(parseUsdToUsd14('0.00000000000001')).toBe(1n);

    expect(formatUsd14(50_000_000_000_000n)).toBe('0.500000');
    expect(formatUsd14(125_000_000_000_000n, 4)).toBe('1.2500');
    expect(formatStroopsToXlm(STROOPS_PER_XLM)).toBe('1.0000000');
    expect(formatStroopsToXlm(1n)).toBe('0.0000001');
  });

  it('rejects negative or malformed USD decimal strings', () => {
    expect(() => parseUsdToUsd14('-0.50')).toThrow();
    expect(() => parseUsdToUsd14('')).toThrow();
    expect(() => parseUsdToUsd14('abc')).toThrow();
    expect(() => parseUsdToUsd14('1.2.3')).toThrow();
    expect(() => parseUsdToUsd14('.5')).toThrow();
    expect(() => parseUsdToUsd14('0.000000000000001')).toThrow();
  });

  it('tracks multi-payment USD spend at changing XLM prices and clamps exhausted limit to 1 stroop', () => {
    // Initial budget: $1.00 = 100_000_000_000_000n
    const tracker = new UsdBudgetTracker(parseUsdToUsd14('1.00'));

    // Payment 1: 2 XLM at $0.10/XLM => $0.20 spent, $0.80 remaining
    const p1 = tracker.recordPayment(20_000_000n, parseUsdToUsd14('0.10'), 'tx1', 1000);
    expect(p1.spentUsd14).toBe(parseUsdToUsd14('0.20'));
    expect(tracker.getSnapshot().remainingBudgetUsd14).toBe(parseUsdToUsd14('0.80'));

    // Payment 2: 4 XLM at $0.125/XLM => $0.50 spent, $0.30 remaining
    const p2 = tracker.recordPayment(40_000_000n, parseUsdToUsd14('0.125'), 'tx2', 1100);
    expect(p2.spentUsd14).toBe(parseUsdToUsd14('0.50'));

    const snap = tracker.getSnapshot();
    expect(snap.spentUsd14).toBe(parseUsdToUsd14('0.70'));
    expect(snap.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.30'));
    expect(snap.payments).toHaveLength(2);

    // At $0.10/XLM with 6 XLM already spent in window, limit = 6 XLM + ($0.30 / $0.10 = 3 XLM) = 9 XLM
    expect(tracker.computeLimitStroops(60_000_000n, parseUsdToUsd14('0.10'))).toBe(
      90_000_000n,
    );

    // Exhaust budget completely with 3 XLM at $0.10/XLM ($0.30) when 0 spent in new window -> clamps to 1 stroop
    tracker.recordPayment(30_000_000n, parseUsdToUsd14('0.10'), 'tx3', 1200);
    expect(tracker.getSnapshot().remainingBudgetUsd14).toBe(0n);
    expect(tracker.computeLimitStroops(0n, parseUsdToUsd14('0.10'))).toBe(
      HALT_LIMIT_STROOPS,
    );
  });
});

describe('evaluateBreaker circuit breaker rules', () => {
  const nowSec = 1_800_000_000;
  const refPrice = 10_000_000_000_000n; // $0.10

  it('halts on null quote (MISSING_PRICE) and non-positive price (NON_POSITIVE_PRICE)', () => {
    expect(DEFAULT_BREAKER_CONFIG).toEqual({
      oracleCadenceSec: 300,
      staleMultiplier: 2,
      maxFutureDriftSec: 0,
      maxJumpBps: 2000,
    });

    const missing = evaluateBreaker(null, nowSec, refPrice);
    expect(missing.tripped).toBe(true);
    expect(missing.reason).toBe('MISSING_PRICE');
    expect(missing.changeBps).toBeNull();

    const zeroPrice = evaluateBreaker(makeQuote({ priceUsd14: 0n }), nowSec, refPrice);
    expect(zeroPrice.tripped).toBe(true);
    expect(zeroPrice.reason).toBe('NON_POSITIVE_PRICE');

    const negPrice = evaluateBreaker(makeQuote({ priceUsd14: -5n }), nowSec, refPrice);
    expect(negPrice.tripped).toBe(true);
    expect(negPrice.reason).toBe('NON_POSITIVE_PRICE');
  });

  it('halts on future timestamp and stale price (> 2 * cadence), passes at exact 2 * cadence boundary', () => {
    const future = evaluateBreaker(
      makeQuote({ timestampSec: nowSec + 1 }),
      nowSec,
      refPrice,
    );
    expect(future.tripped).toBe(true);
    expect(future.reason).toBe('FUTURE_TIMESTAMP');

    const exactBoundary = evaluateBreaker(
      makeQuote({ timestampSec: nowSec - 600 }),
      nowSec,
      refPrice,
    );
    expect(exactBoundary.tripped).toBe(false);
    expect(exactBoundary.reason).toBe('OK');

    const stale = evaluateBreaker(
      makeQuote({ timestampSec: nowSec - 601 }),
      nowSec,
      refPrice,
    );
    expect(stale.tripped).toBe(true);
    expect(stale.reason).toBe('STALE_PRICE');
  });

  it('enforces exact 2000 bps (20%) jump/drop boundary in both directions (2000 halts, 1999 passes)', () => {
    // +19.99% (1999 bps) -> passes
    const up1999 = evaluateBreaker(
      makeQuote({ priceUsd14: 11_999_000_000_000n }),
      nowSec,
      refPrice,
    );
    expect(up1999.tripped).toBe(false);
    expect(up1999.reason).toBe('OK');
    expect(up1999.changeBps).toBe(1999);

    // +20.00% (2000 bps) -> halts with PRICE_JUMP_UP
    const up2000 = evaluateBreaker(
      makeQuote({ priceUsd14: 12_000_000_000_000n }),
      nowSec,
      refPrice,
    );
    expect(up2000.tripped).toBe(true);
    expect(up2000.reason).toBe('PRICE_JUMP_UP');
    expect(up2000.changeBps).toBe(2000);

    // -19.99% (-1999 bps) -> passes
    const down1999 = evaluateBreaker(
      makeQuote({ priceUsd14: 8_001_000_000_000n }),
      nowSec,
      refPrice,
    );
    expect(down1999.tripped).toBe(false);
    expect(down1999.reason).toBe('OK');
    expect(down1999.changeBps).toBe(-1999);

    // -20.00% (-2000 bps) -> halts with PRICE_DROP_CRASH
    const down2000 = evaluateBreaker(
      makeQuote({ priceUsd14: 8_000_000_000_000n }),
      nowSec,
      refPrice,
    );
    expect(down2000.tripped).toBe(true);
    expect(down2000.reason).toBe('PRICE_DROP_CRASH');
    expect(down2000.changeBps).toBe(-2000);
  });
});

describe('MockFaultOracleReader & ReflectorOracleReader fallback logic', () => {
  const nowSec = 1_800_000_000;

  it('labels non-null mock quotes unmistakably with isMock=true, source=MOCK, and MOCK: prefix', async () => {
    const unprefixed = new MockFaultOracleReader(
      {
        priceUsd14: 15_000_000_000_000n,
        timestampSec: nowSec,
        decimals: 14,
        resolutionSec: 300,
        oracleContractId: REFLECTOR_CEX_DEX_ID,
      },
      '+50% price spike fault',
    );
    const q1 = await unprefixed.readXlmUsdQuote(nowSec);
    expect(q1).not.toBeNull();
    expect(q1?.isMock).toBe(true);
    expect(q1?.source).toBe('MOCK');
    expect(q1?.mockLabel).toBe('MOCK: +50% price spike fault');

    const alreadyPrefixed = new MockFaultOracleReader(
      {
        priceUsd14: 15_000_000_000_000n,
        timestampSec: nowSec - 900,
        decimals: 14,
        resolutionSec: 300,
        oracleContractId: REFLECTOR_CEX_DEX_ID,
      },
      'MOCK: stale 900s quote',
    );
    const q2 = await alreadyPrefixed.readXlmUsdQuote(nowSec);
    expect(q2?.mockLabel).toBe('MOCK: stale 900s quote');

    const missingMock = new MockFaultOracleReader(null, 'missing oracle feed');
    expect(missingMock.getMockLabel()).toBe('MOCK: missing oracle feed');
    expect(await missingMock.readXlmUsdQuote(nowSec)).toBeNull();
  });

  it('falls back to Stellar DEX when primary is stale/null, and preserves stale primary if fallback returns null', async () => {
    // Case 1: Primary is stale, fallback returns null -> returns stale primary quote so breaker reports STALE_PRICE
    const readerStalePrimaryNullFallback = new ReflectorOracleReader({
      simulateRead: async (contractId, method) => {
        if (method === 'decimals') return 14;
        if (method === 'resolution') return 300;
        if (contractId === REFLECTOR_CEX_DEX_ID && method === 'lastprice') {
          return { price: 11_050_000_000_000n, timestamp: BigInt(nowSec - 750) };
        }
        return null;
      },
    });
    const stalePrimary = await readerStalePrimaryNullFallback.readXlmUsdQuote(nowSec);
    expect(stalePrimary).not.toBeNull();
    expect(stalePrimary?.isMock).toBe(false);
    expect(stalePrimary?.source).toBe('reflector-cex-dex');
    expect(stalePrimary?.timestampSec).toBe(nowSec - 750);
    expect(evaluateBreaker(stalePrimary, nowSec, null).reason).toBe('STALE_PRICE');

    // Case 2: Primary returns null, fallback fails Stellar(XLM_SAC) and succeeds on Other("XLM")
    const seenFallbackAssets: unknown[] = [];
    const readerFallbackOther = new ReflectorOracleReader({
      simulateRead: async (contractId, method, args) => {
        if (method === 'decimals') return 14;
        if (method === 'resolution') return 300;
        if (contractId === REFLECTOR_CEX_DEX_ID) return null;
        if (contractId === REFLECTOR_STELLAR_DEX_ID && method === 'lastprice') {
          const decoded = scValToNative(args[0]);
          seenFallbackAssets.push(decoded);
          if (Array.isArray(decoded) && decoded[0] === 'Other' && decoded[1] === 'XLM') {
            return { price: 11_200_000_000_000n, timestamp: BigInt(nowSec - 60) };
          }
          return null;
        }
        return null;
      },
    });
    const fallbackQuote = await readerFallbackOther.readXlmUsdQuote(nowSec);
    expect(seenFallbackAssets).toHaveLength(2);
    expect(fallbackQuote?.source).toBe('reflector-stellar-dex');
    expect(fallbackQuote?.isMock).toBe(false);
    expect(fallbackQuote?.priceUsd14).toBe(11_200_000_000_000n);
  });
});



import {
  DEFAULT_PERIOD_LEDGERS,
  STELLAR_TESTNET_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  type ChainTxOutcome,
  type IChainClient,
  type IOracleReader,
  type OnChainSpendingLimitState,
} from '@pegguard/shared';
import { PegGuardKeeper } from '../src/loop.js';

class InMemoryChainHarness implements IChainClient {
  public limitStroops: bigint;
  public spentInWindowStroops: bigint;
  public spendingHistory: Array<{ amountStroops: bigint; ledgerSequence: number }> = [];
  public currentLedger?: number;
  public readonly setLimitCalls: bigint[] = [];

  constructor(initialLimitStroops: bigint, spentInWindowStroops: bigint = 0n) {
    this.limitStroops = initialLimitStroops;
    this.spentInWindowStroops = spentInWindowStroops;
  }

  public getRpcUrl(): string {
    return STELLAR_TESTNET_RPC_URL;
  }

  public getNetworkPassphrase(): string {
    return STELLAR_TESTNET_PASSPHRASE;
  }

  public getPublicKeys() {
    return {
      fee: 'GFEE',
      owner: 'GOWNER',
      keeper: 'GKEEPER',
      agent: 'GAGENT',
      merchant: 'GMERCHANT',
      facilitator: 'GFACILITATOR',
    };
  }

  public async deployAndConfigureSmartAccount(): Promise<never> {
    throw new Error('not used in unit harness');
  }

  public async getSpendingLimitState(): Promise<OnChainSpendingLimitState> {
    return {
      spendingLimitStroops: this.limitStroops,
      periodLedgers: DEFAULT_PERIOD_LEDGERS,
      cachedTotalSpentStroops: this.spentInWindowStroops,
      spendingHistory: this.spendingHistory.map((entry) => ({ ...entry })),
      ...(this.currentLedger !== undefined ? { currentLedger: this.currentLedger } : {}),
    };
  }

  public async getXlmBalance(): Promise<bigint> {
    return 0n;
  }

  public async setSpendingLimit(
    _smartAccountId: string,
    newLimitStroops: bigint,
  ): Promise<ChainTxOutcome> {
    this.setLimitCalls.push(newLimitStroops);
    this.limitStroops = newLimitStroops;
    return {
      txHash: `tx-${this.setLimitCalls.length}`,
      status: 'SUCCESS',
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/tx-${this.setLimitCalls.length}`,
    };
  }

  public async payXlm(): Promise<never> {
    throw new Error('not used in unit harness');
  }

  public async prepareSignedPayment(): Promise<never> {
    throw new Error('not used in unit harness');
  }

  public async broadcastRawWithoutSimulation(): Promise<never> {
    throw new Error('not used in unit harness');
  }

  public async signAuthEntryForAgent(): Promise<never> {
    throw new Error('not used in unit harness');
  }
}

describe('PegGuardKeeper end-to-end SPEC required unit tests (Tests 1, 2, 3)', () => {
  const nowSec = 1_800_000_000;
  const smartAccountId = 'CSMARTACCOUNT';

  it('SPEC Test 1: A -10% price drop (below the 20% jump threshold) raises the XLM limit without raising remaining USD', async () => {
    // Initial budget: $1.00; initial XLM price: $0.10 => initial limit = 10.0 XLM (100_000_000 stroops)
    const chain = new InMemoryChainHarness(50_000_000n, 0n);
    let currentQuote: OracleQuote | null = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec,
    });
    const oracle: IOracleReader = {
      readXlmUsdQuote: async () => currentQuote,
    };
    const budget = new UsdBudgetTracker(parseUsdToUsd14('1.00'));
    const keeper = new PegGuardKeeper({ chain, smartAccountId, oracle, budget });

    const tick1 = await keeper.tick(nowSec);
    expect(tick1.decision.tripped).toBe(false);
    expect(tick1.computedTargetLimitStroops).toBe(100_000_000n); // 10 XLM

    // Agent spends 1.0 XLM (10_000_000 stroops) at $0.10 => $0.10 spent, $0.90 remaining
    keeper.recordConfirmedPayment(10_000_000n, 'pay-1', nowSec + 5);
    chain.spentInWindowStroops = 10_000_000n;
    const remUsdBeforeDrop = budget.getSnapshot().remainingBudgetUsd14;
    expect(remUsdBeforeDrop).toBe(parseUsdToUsd14('0.90'));

    // XLM price drops -10% from $0.10 to $0.09 (-1000 bps, below 2000 bps threshold)
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.09'),
      timestampSec: nowSec + 10,
    });
    const tick2 = await keeper.tick(nowSec + 10);

    expect(tick2.decision.tripped).toBe(false);
    expect(tick2.decision.changeBps).toBe(-1000);
    // Remaining USD MUST NOT increase ($0.90 unchanged)
    expect(tick2.budget.remainingBudgetUsd14).toBe(remUsdBeforeDrop);
    expect(tick2.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.90'));
    // XLM limit MUST increase: 1.0 XLM spent + ($0.90 / $0.09 = 10.0 XLM) = 11.0 XLM (110_000_000 stroops) > 100_000_000 stroops
    expect(tick2.computedTargetLimitStroops).toBe(110_000_000n);
    expect(chain.limitStroops).toBe(110_000_000n);
  });

  it('SPEC Test 2: Stale or future-dated price halts on-chain limit to 1 stroop', async () => {
    const chain = new InMemoryChainHarness(100_000_000n, 10_000_000n);
    let currentQuote: OracleQuote | null = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec,
    });
    const oracle: IOracleReader = {
      readXlmUsdQuote: async () => currentQuote,
    };
    const keeper = new PegGuardKeeper({
      chain,
      smartAccountId,
      oracle,
      budget: new UsdBudgetTracker(parseUsdToUsd14('1.00')),
    });

    await keeper.tick(nowSec);
    expect(chain.limitStroops).toBe(110_000_000n);

    // Stale quote (> 2 * 300s = 601s old) -> halts to 1 stroop
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec - 601,
    });
    const staleTick = await keeper.tick(nowSec);
    expect(staleTick.decision.tripped).toBe(true);
    expect(staleTick.decision.reason).toBe('STALE_PRICE');
    expect(staleTick.computedTargetLimitStroops).toBe(HALT_LIMIT_STROOPS);
    expect(chain.limitStroops).toBe(1n);

    // Restore healthy price -> raises back
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec + 20,
    });
    await keeper.tick(nowSec + 20);
    expect(chain.limitStroops).toBe(110_000_000n);

    // Future-dated quote (timestamp > now) -> halts to 1 stroop
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec + 50,
    });
    const futureTick = await keeper.tick(nowSec + 25);
    expect(futureTick.decision.tripped).toBe(true);
    expect(futureTick.decision.reason).toBe('FUTURE_TIMESTAMP');
    expect(futureTick.computedTargetLimitStroops).toBe(HALT_LIMIT_STROOPS);
    expect(chain.limitStroops).toBe(1n);
  });

  it('SPEC Test 3: >= 25% price jump/crash or missing data halts and NEVER loosens the limit', async () => {
    const chain = new InMemoryChainHarness(100_000_000n, 0n);
    let currentQuote: OracleQuote | null = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec,
    });
    const oracle: IOracleReader = {
      readXlmUsdQuote: async () => currentQuote,
    };
    const keeper = new PegGuardKeeper({
      chain,
      smartAccountId,
      oracle,
      budget: new UsdBudgetTracker(parseUsdToUsd14('1.00')),
    });

    await keeper.tick(nowSec);
    expect(chain.limitStroops).toBe(100_000_000n);

    // 1. +25% price jump ($0.10 -> $0.125) -> halts to 1n
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.125'),
      timestampSec: nowSec + 10,
    });
    const jumpTick = await keeper.tick(nowSec + 10);
    expect(jumpTick.decision.tripped).toBe(true);
    expect(jumpTick.decision.reason).toBe('PRICE_JUMP_UP');
    expect(chain.limitStroops).toBe(1n);

    // 2. While already halted at 1n, a -30% crash ($0.10 -> $0.07) would naively suggest MORE XLM,
    //    but since it trips PRICE_DROP_CRASH, it MUST NEVER loosen/raise the limit!
    const callsBeforeCrash = chain.setLimitCalls.length;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.07'),
      timestampSec: nowSec + 20,
    });
    const crashWhileHalted = await keeper.tick(nowSec + 20);
    expect(crashWhileHalted.decision.tripped).toBe(true);
    expect(crashWhileHalted.decision.reason).toBe('PRICE_DROP_CRASH');
    expect(crashWhileHalted.limitChangedOnChain).toBe(false);
    expect(chain.limitStroops).toBe(1n);
    expect(chain.setLimitCalls.length).toBe(callsBeforeCrash);

    // Restore healthy $0.10 -> limit 100_000_000n, then test -25% crash from active state -> halts to 1n
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec + 30,
    });
    await keeper.tick(nowSec + 30);
    expect(chain.limitStroops).toBe(100_000_000n);

    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.075'), // -25%
      timestampSec: nowSec + 40,
    });
    const crashFromActive = await keeper.tick(nowSec + 40);
    expect(crashFromActive.decision.tripped).toBe(true);
    expect(crashFromActive.decision.reason).toBe('PRICE_DROP_CRASH');
    expect(chain.limitStroops).toBe(1n);

    // 3. Restore healthy $0.10 -> limit 100_000_000n, then missing data (null) -> halts to 1n and never loosens
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: nowSec + 50,
    });
    await keeper.tick(nowSec + 50);
    expect(chain.limitStroops).toBe(100_000_000n);

    currentQuote = null;
    const missingTick = await keeper.tick(nowSec + 60);
    expect(missingTick.decision.tripped).toBe(true);
    expect(missingTick.decision.reason).toBe('MISSING_PRICE');
    expect(chain.limitStroops).toBe(1n);
  });
});

describe('Rolling-window (17,280-ledger) expiry headroom regression tests (cumulative lifetime USD cap)', () => {
  const baseNowSec = 1_800_000_000;
  const smartAccountId = 'CSMARTACCOUNT';

  it('prunes expired spends past 17,280 ledgers and proactively lowers spending_limit so headroom never overshoots remaining USD', async () => {
    // $1.00 cumulative lifetime USD budget; XLM = $0.10 => 10 XLM initial limit
    const chain = new InMemoryChainHarness(100_000_000n, 0n);
    chain.currentLedger = 1_000;
    let currentQuote: OracleQuote | null = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec,
    });
    const oracle: IOracleReader = {
      readXlmUsdQuote: async () => currentQuote,
    };
    const budget = new UsdBudgetTracker(parseUsdToUsd14('1.00'));
    const keeper = new PegGuardKeeper({ chain, smartAccountId, oracle, budget });

    await keeper.tick(baseNowSec);
    expect(chain.limitStroops).toBe(100_000_000n);

    // At ledger 1_000, agent spends 5.0 XLM ($0.50). Remaining cumulative USD = $0.50.
    // On-chain policy stores spendingHistory = [{ 50_000_000n, ledgerSequence: 1_000 }]
    // and cachedTotalSpentStroops = 50_000_000n (not cleaned up until next enforce()).
    keeper.recordConfirmedPayment(50_000_000n, 'pay-ledger-1000', baseNowSec + 5);
    chain.spentInWindowStroops = 50_000_000n;
    chain.spendingHistory = [{ amountStroops: 50_000_000n, ledgerSequence: 1_000 }];

    // Still inside window (ledger 18_279 => cutoff = 18_279 - 17_280 = 999 < 1_000): spend is STILL active
    chain.currentLedger = 18_279;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec + 86_390,
    });
    const inWindowTick = await keeper.tick(baseNowSec + 86_395);
    expect(inWindowTick.onChainSpentStroops).toBe(50_000_000n);
    expect(chain.limitStroops).toBe(100_000_000n); // 5 XLM active + 5 XLM remaining

    // Advance 1 ledger to 18_280 => cutoff = 18_280 - 17_280 = 1_000.
    // OZ v0.8.0 cleanup_old_entries evicts ledger_sequence <= cutoff_ledger on next transfer,
    // even though get_spending_limit_data still reports stale cached_total_spent = 50_000_000!
    chain.currentLedger = 18_280;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec + 86_400,
    });
    const postExpiryTick = await keeper.tick(baseNowSec + 86_405);

    // Cumulative lifetime USD cap: expired spend MUST NEVER restore remaining USD
    expect(postExpiryTick.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.50'));
    // Active on-chain spend in window is now 0, so keeper MUST proactively tighten limit to 5.0 XLM (50_000_000 stroops)
    expect(postExpiryTick.onChainSpentStroops).toBe(0n);
    expect(postExpiryTick.computedTargetLimitStroops).toBe(50_000_000n);
    expect(postExpiryTick.limitChangedOnChain).toBe(true);
    expect(chain.limitStroops).toBe(50_000_000n);
    // Effective headroom = limit - activeSpent = 50_000_000n (exact $0.50 / $0.10), NOT 100_000_000n ($1.00)!
    expect(chain.limitStroops - postExpiryTick.onChainSpentStroops).toBe(50_000_000n);
  });

  it('handles partial window expiry with XLM appreciation and never loosens limit on bad oracle data', async () => {
    const chain = new InMemoryChainHarness(100_000_000n, 0n);
    chain.currentLedger = 1_000;
    let currentQuote: OracleQuote | null = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec,
    });
    const oracle: IOracleReader = {
      readXlmUsdQuote: async () => currentQuote,
    };
    const budget = new UsdBudgetTracker(parseUsdToUsd14('1.00'));
    const keeper = new PegGuardKeeper({ chain, smartAccountId, oracle, budget });

    await keeper.tick(baseNowSec);

    // Two payments at $0.10: 3.0 XLM at ledger 1_000 ($0.30) and 2.0 XLM at ledger 10_000 ($0.20) => $0.50 remaining
    keeper.recordConfirmedPayment(30_000_000n, 'pay-1', baseNowSec + 5);
    keeper.recordConfirmedPayment(20_000_000n, 'pay-2', baseNowSec + 45_000);
    chain.spentInWindowStroops = 50_000_000n;
    chain.spendingHistory = [
      { amountStroops: 30_000_000n, ledgerSequence: 1_000 },
      { amountStroops: 20_000_000n, ledgerSequence: 10_000 },
    ];

    // At ledger 18_281 (cutoff = 1_001), pay-1 expired while pay-2 is still active; XLM rose +10% to $0.11
    chain.currentLedger = 18_281;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.11'),
      timestampSec: baseNowSec + 86_405,
    });
    const partialExpiryTick = await keeper.tick(baseNowSec + 86_410);

    expect(partialExpiryTick.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.50'));
    expect(partialExpiryTick.onChainSpentStroops).toBe(20_000_000n);
    // floor($0.50 / $0.11) = floor(50_000_000_000_000 * 10_000_000 / 11_000_000_000_000) = 45_454_545 stroops
    // target = 20_000_000 + 45_454_545 = 65_454_545 stroops (NOT 95_454_545)
    expect(partialExpiryTick.computedTargetLimitStroops).toBe(65_454_545n);
    expect(chain.limitStroops).toBe(65_454_545n);

    // Now even as pay-2 also expires at ledger 27_280, a stale oracle MUST halt to 1 stroop and never restore USD
    chain.currentLedger = 27_280;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.11'),
      timestampSec: baseNowSec + 86_405, // stale vs now
    });
    const staleAfterExpiry = await keeper.tick(baseNowSec + 130_000);
    expect(staleAfterExpiry.decision.tripped).toBe(true);
    expect(staleAfterExpiry.decision.reason).toBe('STALE_PRICE');
    expect(staleAfterExpiry.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.50'));
    expect(chain.limitStroops).toBe(HALT_LIMIT_STROOPS);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('Residual security & state invariants (direct-payment bypass & keeper restart persistence)', () => {
  const baseNowSec = 1_800_000_000;
  const smartAccountId = 'CSMARTACCOUNT';

  it('reconciles direct XLM SAC bypass transfers (no immediate limit amplification & no post-expiry double-spend)', async () => {
    const chain = new InMemoryChainHarness(100_000_000n, 0n);
    chain.currentLedger = 1_000;
    let currentQuote: OracleQuote | null = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec,
    });
    const oracle: IOracleReader = {
      readXlmUsdQuote: async () => currentQuote,
    };
    const budget = new UsdBudgetTracker(parseUsdToUsd14('1.00'));
    const keeper = new PegGuardKeeper({ chain, smartAccountId, oracle, budget });

    await keeper.tick(baseNowSec);
    expect(chain.limitStroops).toBe(100_000_000n); // $1.00 / $0.10 = 10 XLM

    // Compromised agent executes a DIRECT 4.0 XLM transfer at ledger 1_000 bypassing packages/pay/
    // (keeper.recordConfirmedPayment is NEVER called).
    chain.spentInWindowStroops = 40_000_000n;
    chain.spendingHistory = [{ amountStroops: 40_000_000n, ledgerSequence: 1_000 }];

    // Mode 1(a): Immediate amplification check — next tick MUST deduct bypassed $0.40, NOT raise limit to 14 XLM!
    chain.currentLedger = 1_001;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec + 5,
    });
    const tickAfterBypass = await keeper.tick(baseNowSec + 5);
    expect(tickAfterBypass.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.60'));
    expect(chain.limitStroops).toBe(100_000_000n); // 4 XLM active + 6 XLM remaining = 10 XLM (NOT 14 XLM!)

    // Mode 1(b): Post-expiry double-spend check — after 17,280 ledgers, bypassed spend expires;
    // remaining USD MUST stay $0.60 and keeper MUST tighten limit to 6 XLM (NOT allow spending $1.00 again!).
    chain.currentLedger = 18_280;
    currentQuote = makeQuote({
      priceUsd14: parseUsdToUsd14('0.10'),
      timestampSec: baseNowSec + 86_400,
    });
    const tickAfterExpiry = await keeper.tick(baseNowSec + 86_405);
    expect(tickAfterExpiry.onChainSpentStroops).toBe(0n);
    expect(tickAfterExpiry.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.60'));
    expect(chain.limitStroops).toBe(60_000_000n);
  });

  it('persists remaining USD and seen on-chain spend history across keeper process restarts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pegguard-state-test-'));
    const stateFilePath = path.join(tmpDir, '.pegguard-state.json');

    try {
      const chain = new InMemoryChainHarness(100_000_000n, 0n);
      chain.currentLedger = 1_000;
      let currentQuote: OracleQuote | null = makeQuote({
        priceUsd14: parseUsdToUsd14('0.10'),
        timestampSec: baseNowSec,
      });
      const oracle: IOracleReader = {
        readXlmUsdQuote: async () => currentQuote,
      };

      const keeper1 = new PegGuardKeeper({
        chain,
        smartAccountId,
        oracle,
        budget: new UsdBudgetTracker(parseUsdToUsd14('1.00')),
        stateFilePath,
      });
      await keeper1.tick(baseNowSec);

      // Agent pays 3.0 XLM ($0.30) at ledger 1_000 through x402
      keeper1.recordConfirmedPayment(30_000_000n, 'pay-before-restart', baseNowSec + 5, 1_000);
      chain.spentInWindowStroops = 30_000_000n;
      chain.spendingHistory = [{ amountStroops: 30_000_000n, ledgerSequence: 1_000 }];
      await keeper1.tick(baseNowSec + 10);
      expect(fs.existsSync(stateFilePath)).toBe(true);

      // Simulate keeper process restart: brand-new budget & keeper instance reading same stateFilePath
      const keeper2 = new PegGuardKeeper({
        chain,
        smartAccountId,
        oracle,
        budget: new UsdBudgetTracker(parseUsdToUsd14('1.00')),
        stateFilePath,
      });

      // Advance past 17,280-ledger window -> must retain $0.70 remaining USD without double-deducting the 3 XLM entry
      chain.currentLedger = 18_280;
      currentQuote = makeQuote({
        priceUsd14: parseUsdToUsd14('0.10'),
        timestampSec: baseNowSec + 86_400,
      });
      const restartedTick = await keeper2.tick(baseNowSec + 86_405);
      expect(restartedTick.onChainSpentStroops).toBe(0n);
      expect(restartedTick.budget.remainingBudgetUsd14).toBe(parseUsdToUsd14('0.70'));
      expect(chain.limitStroops).toBe(70_000_000n);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
