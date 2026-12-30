import {
  AGENT_RULE_ID,
  HALT_LIMIT_STROOPS,
  KEEPER_RULE_ID,
  type BreakerConfig,
  type IChainClient,
  type IOracleReader,
  type KeeperTickResult,
  type PaymentUsdRecord,
} from '@pegguard/shared';
import { DEFAULT_BREAKER_CONFIG, evaluateBreaker } from './breaker.js';
import { UsdBudgetTracker, computeActiveSpentInWindow } from './budget.js';

export interface PegGuardKeeperOptions {
  chain: IChainClient;
  smartAccountId: string;
  oracle: IOracleReader;
  budget: UsdBudgetTracker;
  breakerConfig?: Partial<BreakerConfig>;
  agentRuleId?: number;
  keeperRuleId?: number;
}

/**
 * Off-chain PegGuard Keeper loop.
 * - Reads Reflector SEP-40 oracle off-chain (the smart contract never reads the price).
 * - Re-prices the smart account's rolling XLM spending_limit via Context Rule 2.
 * - Enforces circuit-breaker rules and guarantees bad/missing oracle data NEVER raises the limit.
 */
export class PegGuardKeeper {
  private readonly chain: IChainClient;
  private readonly smartAccountId: string;
  private oracle: IOracleReader;
  private readonly budget: UsdBudgetTracker;
  private readonly breakerConfig: BreakerConfig;
  private readonly agentRuleId: number;
  private readonly keeperRuleId: number;
  private lastHealthyPriceUsd14: bigint | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: PegGuardKeeperOptions) {
    this.chain = options.chain;
    this.smartAccountId = options.smartAccountId;
    this.oracle = options.oracle;
    this.budget = options.budget;
    this.breakerConfig = {
      ...DEFAULT_BREAKER_CONFIG,
      ...options.breakerConfig,
    };
    this.agentRuleId = options.agentRuleId ?? AGENT_RULE_ID;
    this.keeperRuleId = options.keeperRuleId ?? KEEPER_RULE_ID;
  }

  public setOracleReader(oracle: IOracleReader): void {
    this.oracle = oracle;
  }

  public getLastHealthyPriceUsd14(): bigint | null {
    return this.lastHealthyPriceUsd14;
  }

  public recordConfirmedPayment(
    amountStroops: bigint,
    txHash?: string,
    timestampSec?: number,
    ledgerSequence?: number,
  ): PaymentUsdRecord {
    if (this.lastHealthyPriceUsd14 === null || this.lastHealthyPriceUsd14 <= 0n) {
      throw new Error('Cannot record payment before an initial healthy oracle price is observed');
    }
    return this.budget.recordPayment(
      amountStroops,
      this.lastHealthyPriceUsd14,
      txHash,
      timestampSec,
      ledgerSequence,
    );
  }

  public async tick(nowSec?: number, currentLedger?: number): Promise<KeeperTickResult> {
    const now = nowSec ?? Math.floor(Date.now() / 1000);
    const onChainState = await this.chain.getSpendingLimitState(
      this.smartAccountId,
      this.agentRuleId,
    );
    const previousLimit = onChainState.spendingLimitStroops;
    // Prune spends whose ledger_sequence <= current_ledger.saturating_sub(period_ledgers)
    // so proactive keeper ticks tighten spending_limit as soon as old spends leave the window.
    const onChainSpent = computeActiveSpentInWindow(onChainState, currentLedger);

    const quote = await this.oracle.readXlmUsdQuote(now);
    const decision = evaluateBreaker(
      quote,
      now,
      this.lastHealthyPriceUsd14,
      this.breakerConfig,
    );

    if (decision.tripped || quote === null) {
      // Hard security invariant: missing or bad data must NEVER raise/loosen the limit.
      const haltTarget =
        previousLimit < HALT_LIMIT_STROOPS ? previousLimit : HALT_LIMIT_STROOPS;

      if (haltTarget < previousLimit) {
        const tx = await this.chain.setSpendingLimit(
          this.smartAccountId,
          haltTarget,
          this.agentRuleId,
          this.keeperRuleId,
        );
        return {
          timestampSec: now,
          decision,
          budget: this.budget.getSnapshot(),
          onChainSpentStroops: onChainSpent,
          previousOnChainLimitStroops: previousLimit,
          computedTargetLimitStroops: haltTarget,
          limitChangedOnChain: true,
          submittedTx: tx,
        };
      }

      return {
        timestampSec: now,
        decision,
        budget: this.budget.getSnapshot(),
        onChainSpentStroops: onChainSpent,
        previousOnChainLimitStroops: previousLimit,
        computedTargetLimitStroops: haltTarget,
        limitChangedOnChain: false,
      };
    }

    // Healthy oracle quote: update reference price and re-price remaining USD into XLM stroops
    this.lastHealthyPriceUsd14 = quote.priceUsd14;
    const targetLimit = this.budget.computeLimitStroops(onChainSpent, quote.priceUsd14);

    if (targetLimit !== previousLimit) {
      const tx = await this.chain.setSpendingLimit(
        this.smartAccountId,
        targetLimit,
        this.agentRuleId,
        this.keeperRuleId,
      );
      return {
        timestampSec: now,
        decision,
        budget: this.budget.getSnapshot(),
        onChainSpentStroops: onChainSpent,
        previousOnChainLimitStroops: previousLimit,
        computedTargetLimitStroops: targetLimit,
        limitChangedOnChain: true,
        submittedTx: tx,
      };
    }

    return {
      timestampSec: now,
      decision,
      budget: this.budget.getSnapshot(),
      onChainSpentStroops: onChainSpent,
      previousOnChainLimitStroops: previousLimit,
      computedTargetLimitStroops: targetLimit,
      limitChangedOnChain: false,
    };
  }

  public startLoop(
    intervalMs: number,
    onTick?: (result: KeeperTickResult) => void,
    onError?: (err: unknown) => void,
  ): void {
    this.stopLoop();
    this.timer = setInterval(() => {
      void this.tick()
        .then((res) => {
          if (onTick) onTick(res);
        })
        .catch((err: unknown) => {
          if (onError) onError(err);
        });
    }, intervalMs);
  }

  public stopLoop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
