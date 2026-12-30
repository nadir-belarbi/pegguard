import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_RULE_ID,
  HALT_LIMIT_STROOPS,
  KEEPER_RULE_ID,
  type BreakerConfig,
  type IChainClient,
  type IOracleReader,
  type KeeperTickResult,
  type PaymentUsdRecord,
  type SpendingHistoryItem,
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
  /** Optional per-smart-account JSON file path for keeper restart persistence */
  stateFilePath?: string;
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
  private readonly stateFilePath?: string;
  private readonly seenHistoryCounts = new Map<string, number>();
  private unmatchedRecordedStroops = 0n;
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
    this.stateFilePath = options.stateFilePath;
    this.loadState();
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
    const rec = this.budget.recordPayment(
      amountStroops,
      this.lastHealthyPriceUsd14,
      txHash,
      timestampSec,
      ledgerSequence,
    );
    this.unmatchedRecordedStroops += amountStroops;
    this.saveState();
    return rec;
  }

  private reconcileOnChainHistory(history: SpendingHistoryItem[], priceUsd14: bigint, nowSec: number): void {
    const counts = new Map<string, number>();
    for (const e of history) {
      const key = `${e.ledgerSequence}:${e.amountStroops}`;
      const seen = (counts.get(key) ?? 0) + 1;
      counts.set(key, seen);
      if (seen <= (this.seenHistoryCounts.get(key) ?? 0)) continue;
      if (this.unmatchedRecordedStroops >= e.amountStroops) {
        this.unmatchedRecordedStroops -= e.amountStroops;
      } else {
        this.budget.recordPayment(e.amountStroops - this.unmatchedRecordedStroops, priceUsd14, 'onchain-reconciled', nowSec, e.ledgerSequence);
        this.unmatchedRecordedStroops = 0n;
      }
      this.seenHistoryCounts.set(key, seen);
    }
  }

  private loadState(): void {
    if (!this.stateFilePath || !fs.existsSync(this.stateFilePath)) return;
    const s = (JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8')) as Record<string, { r: string; sp: string; lp: string | null; lh: string | null; u: string; seen: Record<string, number> }>)[this.smartAccountId];
    if (!s) return;
    this.budget.restoreState(BigInt(s.r), BigInt(s.sp), s.lp ? BigInt(s.lp) : null);
    this.lastHealthyPriceUsd14 = s.lh ? BigInt(s.lh) : null;
    this.unmatchedRecordedStroops = BigInt(s.u);
    Object.entries(s.seen).forEach(([k, v]) => this.seenHistoryCounts.set(k, v));
  }

  private saveState(): void {
    if (!this.stateFilePath) return;
    const all = fs.existsSync(this.stateFilePath) ? (JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8')) as Record<string, unknown>) : {};
    const b = this.budget.getSnapshot();
    all[this.smartAccountId] = { r: b.remainingBudgetUsd14.toString(), sp: b.spentUsd14.toString(), lp: b.lastPriceUsd14?.toString() ?? null, lh: this.lastHealthyPriceUsd14?.toString() ?? null, u: this.unmatchedRecordedStroops.toString(), seen: Object.fromEntries(this.seenHistoryCounts) };
    fs.mkdirSync(path.dirname(this.stateFilePath), { recursive: true });
    fs.writeFileSync(this.stateFilePath, JSON.stringify(all, null, 2), 'utf8');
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

    // Healthy oracle quote: update reference price, reconcile any direct on-chain bypasses,
    // and re-price remaining USD into XLM stroops.
    this.lastHealthyPriceUsd14 = quote.priceUsd14;
    this.reconcileOnChainHistory(onChainState.spendingHistory, quote.priceUsd14, now);
    const targetLimit = this.budget.computeLimitStroops(onChainSpent, quote.priceUsd14);
    this.saveState();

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
