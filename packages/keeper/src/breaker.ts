import type { BreakerConfig, BreakerDecision, OracleQuote } from '@pegguard/shared';

export const DEFAULT_BREAKER_CONFIG: BreakerConfig = {
  oracleCadenceSec: 300,
  staleMultiplier: 2,
  maxFutureDriftSec: 0,
  maxJumpBps: 2000,
};

/**
 * Evaluates an off-chain oracle quote against PegGuard circuit-breaker rules.
 * Uses pure bigint arithmetic for all price and basis-point comparisons.
 */
export function evaluateBreaker(
  quote: OracleQuote | null,
  nowSec: number,
  referencePriceUsd14: bigint | null,
  config?: Partial<BreakerConfig>,
): BreakerDecision {
  const cfg: BreakerConfig = {
    ...DEFAULT_BREAKER_CONFIG,
    ...config,
  };

  if (quote === null) {
    return {
      tripped: true,
      reason: 'MISSING_PRICE',
      quote: null,
      referencePriceUsd14,
      changeBps: null,
    };
  }

  if (quote.priceUsd14 <= 0n) {
    return {
      tripped: true,
      reason: 'NON_POSITIVE_PRICE',
      quote,
      referencePriceUsd14,
      changeBps: null,
    };
  }

  const hasValidReference = referencePriceUsd14 !== null && referencePriceUsd14 > 0n;
  const diff = hasValidReference ? quote.priceUsd14 - referencePriceUsd14 : 0n;
  const changeBps = hasValidReference
    ? Number((diff * 10_000n) / referencePriceUsd14)
    : null;

  if (quote.timestampSec > nowSec + cfg.maxFutureDriftSec) {
    return {
      tripped: true,
      reason: 'FUTURE_TIMESTAMP',
      quote,
      referencePriceUsd14,
      changeBps,
    };
  }

  const cadence = quote.resolutionSec > 0 ? quote.resolutionSec : cfg.oracleCadenceSec;
  if (nowSec - quote.timestampSec > cadence * cfg.staleMultiplier) {
    return {
      tripped: true,
      reason: 'STALE_PRICE',
      quote,
      referencePriceUsd14,
      changeBps,
    };
  }

  if (hasValidReference) {
    const absDiff = diff < 0n ? -diff : diff;
    if (absDiff * 10_000n >= referencePriceUsd14 * BigInt(cfg.maxJumpBps)) {
      return {
        tripped: true,
        reason: diff > 0n ? 'PRICE_JUMP_UP' : 'PRICE_DROP_CRASH',
        quote,
        referencePriceUsd14,
        changeBps,
      };
    }
  }

  return {
    tripped: false,
    reason: 'OK',
    quote,
    referencePriceUsd14,
    changeBps,
  };
}
