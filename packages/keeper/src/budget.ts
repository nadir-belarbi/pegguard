import {
  type BudgetSnapshot,
  HALT_LIMIT_STROOPS,
  type PaymentUsdRecord,
  STROOPS_PER_XLM,
  USD_DECIMALS,
  USD_UNIT_SCALE,
  XLM_DECIMALS,
} from '@pegguard/shared';

const DECIMAL_USD_PATTERN = /^\d+(?:\.\d+)?$/;

/**
 * Parses a non-negative decimal USD string (e.g. "0.50", "10", "1.2500")
 * into 14-decimal integer USD units using pure string digit parsing.
 */
export function parseUsdToUsd14(usdDecimal: string): bigint {
  const trimmed = usdDecimal.trim();
  if (!DECIMAL_USD_PATTERN.test(trimmed)) {
    throw new Error(`Invalid non-negative USD decimal string: "${usdDecimal}"`);
  }

  const [wholePart = '0', rawFractionPart = ''] = trimmed.split('.');
  if (rawFractionPart.length > USD_DECIMALS) {
    const excessDigits = rawFractionPart.slice(USD_DECIMALS);
    if (/[^0]/.test(excessDigits)) {
      throw new Error(
        `USD decimal string "${usdDecimal}" exceeds maximum ${USD_DECIMALS} decimal places`,
      );
    }
  }

  const normalizedFraction = rawFractionPart
    .slice(0, USD_DECIMALS)
    .padEnd(USD_DECIMALS, '0');

  return BigInt(wholePart) * USD_UNIT_SCALE + BigInt(normalizedFraction);
}

/**
 * Formats a 14-decimal integer USD value as a fixed-point decimal string
 * using pure integer arithmetic (default: 6 fractional digits).
 */
export function formatUsd14(usd14: bigint, fractionDigits: number = 6): string {
  if (!Number.isInteger(fractionDigits) || fractionDigits < 0) {
    throw new Error(`fractionDigits must be a non-negative integer, got ${fractionDigits}`);
  }

  const sign = usd14 < 0n ? '-' : '';
  const abs = usd14 < 0n ? -usd14 : usd14;
  const whole = abs / USD_UNIT_SCALE;
  const remainder = abs % USD_UNIT_SCALE;

  if (fractionDigits === 0) {
    return `${sign}${whole.toString()}`;
  }

  const fullFraction = remainder.toString().padStart(USD_DECIMALS, '0');
  const formattedFraction =
    fractionDigits <= USD_DECIMALS
      ? fullFraction.slice(0, fractionDigits)
      : fullFraction.padEnd(fractionDigits, '0');

  return `${sign}${whole.toString()}.${formattedFraction}`;
}

/**
 * Formats a stroop amount (10^7 stroops = 1 XLM) as a 7-decimal XLM string.
 */
export function formatStroopsToXlm(stroops: bigint): string {
  const sign = stroops < 0n ? '-' : '';
  const abs = stroops < 0n ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const fraction = (abs % STROOPS_PER_XLM).toString().padStart(XLM_DECIMALS, '0');
  return `${sign}${whole.toString()}.${fraction}`;
}

/**
 * Tracks an off-chain USD budget across XLM payments using 14-decimal bigint math.
 * Each payment deducts USD at the price observed when that payment settled,
 * and remaining USD is converted into an on-chain rolling XLM spending_limit.
 */
export class UsdBudgetTracker {
  private readonly initialBudgetUsd14: bigint;
  private remainingBudgetUsd14: bigint;
  private spentUsd14: bigint = 0n;
  private readonly payments: PaymentUsdRecord[] = [];
  private lastPriceUsd14: bigint | null = null;

  constructor(initialBudgetUsd14: bigint) {
    if (initialBudgetUsd14 < 0n) {
      throw new RangeError(
        `initialBudgetUsd14 must be >= 0n, received ${initialBudgetUsd14.toString()}`,
      );
    }
    this.initialBudgetUsd14 = initialBudgetUsd14;
    this.remainingBudgetUsd14 = initialBudgetUsd14;
  }

  public recordPayment(
    amountStroops: bigint,
    priceUsd14: bigint,
    txHash?: string,
    timestampSec?: number,
  ): PaymentUsdRecord {
    if (amountStroops < 0n) {
      throw new RangeError(
        `amountStroops must be >= 0n, received ${amountStroops.toString()}`,
      );
    }
    if (priceUsd14 <= 0n) {
      throw new RangeError(
        `priceUsd14 must be > 0n, received ${priceUsd14.toString()}`,
      );
    }

    const paymentSpentUsd14 = (amountStroops * priceUsd14) / STROOPS_PER_XLM;
    this.remainingBudgetUsd14 =
      this.remainingBudgetUsd14 > paymentSpentUsd14
        ? this.remainingBudgetUsd14 - paymentSpentUsd14
        : 0n;
    this.spentUsd14 += paymentSpentUsd14;
    this.lastPriceUsd14 = priceUsd14;

    const record: PaymentUsdRecord = {
      amountStroops,
      priceUsd14,
      spentUsd14: paymentSpentUsd14,
      ...(txHash !== undefined ? { txHash } : {}),
      timestampSec: timestampSec ?? Math.floor(Date.now() / 1000),
    };
    this.payments.push(record);

    return { ...record };
  }

  /**
   * Computes the target on-chain XLM spending_limit in stroops:
   *   limit = already_spent_in_window + floor(remaining_usd / current_xlm_price)
   * Clamped to at least HALT_LIMIT_STROOPS (1 stroop) because the OZ v0.8.0
   * spending-limit policy rejects 0 with #3222 (InvalidLimitOrPeriod).
   */
  public computeLimitStroops(
    alreadySpentInWindowStroops: bigint,
    currentPriceUsd14: bigint,
  ): bigint {
    if (alreadySpentInWindowStroops < 0n) {
      throw new RangeError(
        `alreadySpentInWindowStroops must be >= 0n, received ${alreadySpentInWindowStroops.toString()}`,
      );
    }
    if (currentPriceUsd14 <= 0n) {
      throw new RangeError(
        `currentPriceUsd14 must be > 0n, received ${currentPriceUsd14.toString()}`,
      );
    }

    const additionalStroops =
      (this.remainingBudgetUsd14 * STROOPS_PER_XLM) / currentPriceUsd14;
    const rawLimit = alreadySpentInWindowStroops + additionalStroops;
    return rawLimit < HALT_LIMIT_STROOPS ? HALT_LIMIT_STROOPS : rawLimit;
  }

  public getSnapshot(): BudgetSnapshot {
    return {
      initialBudgetUsd14: this.initialBudgetUsd14,
      remainingBudgetUsd14: this.remainingBudgetUsd14,
      spentUsd14: this.spentUsd14,
      payments: this.payments.map((payment) => ({ ...payment })),
      lastPriceUsd14: this.lastPriceUsd14,
    };
  }
}
