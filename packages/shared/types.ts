/**
 * Frozen shared types & verified Stellar Testnet constants for PegGuard.
 * All monetary calculations use integer-only bigint arithmetic:
 * - XLM amounts are in stroops (1 XLM = 10^7 stroops).
 * - USD prices and budgets are in 14-decimal integer units (1 USD = 10^14 units),
 *   matching Reflector SEP-40 `decimals() === 14`.
 */

export const STELLAR_TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
export const STELLAR_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const STELLAR_TESTNET_CAIP2 = 'stellar:testnet';
export const STELLAR_FRIENDBOT_URL = 'https://friendbot.stellar.org';

/** Verified pre-deployed OpenZeppelin stellar-contracts v0.8.0 artifacts on Testnet */
export const SMART_ACCOUNT_WASM_HASH =
  'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const ED25519_VERIFIER_ID =
  'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
export const SPENDING_LIMIT_POLICY_ID =
  'CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5';

/** Verified Stellar Testnet native XLM SAC and Reflector SEP-40 oracles */
export const XLM_SAC_ID =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
export const REFLECTOR_CEX_DEX_ID =
  'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63';
export const REFLECTOR_STELLAR_DEX_ID =
  'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP';

/** Fixed-point scaling constants (integer math only) */
export const XLM_DECIMALS = 7;
export const STROOPS_PER_XLM = 10_000_000n;
export const USD_DECIMALS = 14;
export const USD_UNIT_SCALE = 100_000_000_000_000n; // 10^14 = $1.00

/**
 * Verified on-chain in Gate G2:
 * - `set_spending_limit(0, ...)` reverts with #3222 (`InvalidLimitOrPeriod`).
 * - `set_spending_limit(1, ...)` (1 stroop) succeeds even when `cached_total_spent > 1`,
 *   blocking all subsequent non-zero transfers with #3221 (`SpendingLimitExceeded`).
 */
export const HALT_LIMIT_STROOPS = 1n;
export const SPENDING_LIMIT_EXCEEDED_CODE = 3221;
export const INVALID_LIMIT_OR_PERIOD_CODE = 3222;

export const DEFAULT_PERIOD_LEDGERS = 17280; // ~24h at ~5s/ledger
export const OWNER_RULE_ID = 0;
export const AGENT_RULE_ID = 1;
export const KEEPER_RULE_ID = 2;

export type WalletRole = 'fee' | 'owner' | 'keeper' | 'agent' | 'merchant' | 'facilitator';

export interface PegGuardWalletPublicKeys {
  fee: string;
  owner: string;
  keeper: string;
  agent: string;
  merchant: string;
  facilitator: string;
}

export interface SmartAccountDeployment {
  smartAccountId: string;
  ownerRuleId: number;
  agentRuleId: number;
  keeperRuleId: number;
  deployTxHash: string;
  agentRuleTxHash: string;
  keeperRuleTxHash: string;
  fundTxHash: string;
}

export interface SpendingHistoryItem {
  amountStroops: bigint;
  ledgerSequence: number;
}

export interface OnChainSpendingLimitState {
  spendingLimitStroops: bigint;
  periodLedgers: number;
  cachedTotalSpentStroops: bigint;
  spendingHistory: SpendingHistoryItem[];
  /** Latest network ledger sequence observed when reading policy state */
  currentLedger?: number;
}

export interface PreparedPaymentTx {
  txXdr: string;
  txHashHex: string;
  sourcePublicKey: string;
  sequence: string;
  smartAccountId: string;
  toAddress: string;
  amountStroops: bigint;
  expirationLedger: number;
}

export interface ChainTxOutcome {
  txHash: string;
  status: 'SUCCESS' | 'FAILED';
  ledger?: number;
  contractErrorCode?: number;
  diagnosticSummary?: string;
  explorerUrl: string;
}

export interface IChainClient {
  getRpcUrl(): string;
  getNetworkPassphrase(): string;
  getPublicKeys(): PegGuardWalletPublicKeys;
  deployAndConfigureSmartAccount(options: {
    initialLimitStroops: bigint;
    fundStroops: bigint;
    periodLedgers?: number;
  }): Promise<SmartAccountDeployment>;
  getSpendingLimitState(
    smartAccountId: string,
    contextRuleId?: number,
  ): Promise<OnChainSpendingLimitState>;
  getXlmBalance(address: string): Promise<bigint>;
  setSpendingLimit(
    smartAccountId: string,
    newLimitStroops: bigint,
    agentRuleId?: number,
    keeperRuleId?: number,
  ): Promise<ChainTxOutcome>;
  payXlm(
    smartAccountId: string,
    toAddress: string,
    amountStroops: bigint,
  ): Promise<ChainTxOutcome>;
  prepareSignedPayment(options: {
    smartAccountId: string;
    toAddress: string;
    amountStroops: bigint;
    ledgerBuffer?: number;
    useAgentAsSource?: boolean;
  }): Promise<PreparedPaymentTx>;
  broadcastRawWithoutSimulation(prepared: PreparedPaymentTx): Promise<ChainTxOutcome>;
  signAuthEntryForAgent(options: {
    authEntryXdr: string;
    smartAccountId: string;
    validUntilLedgerSeq: number;
    networkPassphrase?: string;
    contextRuleIds?: number[];
  }): Promise<string>;
}

export type OracleSource = 'reflector-cex-dex' | 'reflector-stellar-dex' | 'MOCK';

export interface OracleQuote {
  /** Price of 1 XLM in 14-decimal USD units (e.g., $0.1105 = 11_050_000_000_000n) */
  priceUsd14: bigint;
  /** Unix timestamp (seconds) reported by the oracle */
  timestampSec: number;
  /** Oracle decimals (14 for Reflector SEP-40) */
  decimals: number;
  /** Oracle cadence / resolution in seconds (300 for Reflector SEP-40) */
  resolutionSec: number;
  source: OracleSource;
  oracleContractId: string;
  isMock: boolean;
  mockLabel?: string;
}

export interface IOracleReader {
  readXlmUsdQuote(nowSec?: number): Promise<OracleQuote | null>;
}

export type BreakerReason =
  | 'OK'
  | 'MISSING_PRICE'
  | 'NON_POSITIVE_PRICE'
  | 'STALE_PRICE'
  | 'FUTURE_TIMESTAMP'
  | 'PRICE_JUMP_UP'
  | 'PRICE_DROP_CRASH';

export interface BreakerConfig {
  /** Expected oracle update cadence in seconds (default: 300) */
  oracleCadenceSec: number;
  /** Stale threshold multiplier over cadence (default: 2 => stale if age > 600s) */
  staleMultiplier: number;
  /** Maximum allowed future clock skew in seconds (default: 0 => any timestamp > now halts) */
  maxFutureDriftSec: number;
  /** Maximum allowed price move in basis points in EITHER direction (default: 2000 => 20%) */
  maxJumpBps: number;
}

export interface BreakerDecision {
  tripped: boolean;
  reason: BreakerReason;
  quote: OracleQuote | null;
  referencePriceUsd14: bigint | null;
  /** Signed basis points change relative to reference price (null if no reference or missing quote) */
  changeBps: number | null;
}

export interface PaymentUsdRecord {
  amountStroops: bigint;
  priceUsd14: bigint;
  spentUsd14: bigint;
  txHash?: string;
  timestampSec: number;
  /** Optional ledger sequence when this payment settled on-chain */
  ledgerSequence?: number;
}

/**
 * PegGuard tracks a cumulative lifetime USD budget (expired on-chain spends
 * never restore remainingBudgetUsd14).
 */
export interface BudgetSnapshot {
  initialBudgetUsd14: bigint;
  remainingBudgetUsd14: bigint;
  spentUsd14: bigint;
  payments: PaymentUsdRecord[];
  lastPriceUsd14: bigint | null;
}

export interface KeeperTickResult {
  timestampSec: number;
  decision: BreakerDecision;
  budget: BudgetSnapshot;
  onChainSpentStroops: bigint;
  previousOnChainLimitStroops: bigint;
  computedTargetLimitStroops: bigint;
  limitChangedOnChain: boolean;
  submittedTx?: ChainTxOutcome;
}

export interface X402PaymentReceipt {
  httpStatus: number;
  endpoint: string;
  paidStroops: bigint;
  txHash: string;
  explorerUrl: string;
  payer: string;
  payTo: string;
  facilitatorMode: 'in-process' | 'remote';
  responseBody: unknown;
}

export interface TestnetProofStep {
  step: string;
  actor: string;
  status: 'SUCCESS' | 'FAILED';
  txHash: string;
  explorerUrl: string;
  details: string;
  isMockFault?: boolean;
  contractErrorCode?: number;
}

export interface TestnetProofArtifact {
  project: 'PegGuard';
  network: 'stellar:testnet';
  networkPassphrase: string;
  rpcUrl: string;
  generatedAtIso: string;
  contracts: {
    smartAccountWasmHash: string;
    smartAccountId: string;
    smartAccountExplorerUrl: string;
    ed25519VerifierId: string;
    spendingLimitPolicyId: string;
    xlmSacId: string;
    reflectorPrimaryOracleId: string;
    reflectorFallbackOracleId: string;
  };
  publicKeys: PegGuardWalletPublicKeys;
  oracleSnapshot: {
    liveQuote: {
      priceUsd14: string;
      priceUsdFormatted: string;
      timestampSec: number;
      source: OracleSource;
      oracleContractId: string;
    };
    injectedFaultQuote: {
      isMock: true;
      mockLabel: string;
      priceUsd14: string;
      priceUsdFormatted: string;
      timestampSec: number;
      breakerReason: BreakerReason;
    };
  };
  budgetSummary: {
    initialBudgetUsdFormatted: string;
    spentUsdFormatted: string;
    remainingBudgetUsdFormatted: string;
    initialLimitStroops: string;
    postPayLimitStroops: string;
    haltLimitStroops: string;
    finalSmartAccountBalanceStroops: string;
    finalMerchantBalanceStroops: string;
  };
  transactions: TestnetProofStep[];
}
