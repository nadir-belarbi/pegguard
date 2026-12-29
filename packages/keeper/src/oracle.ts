import dns from 'node:dns';
import {
  Account,
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  type IOracleReader,
  type OracleQuote,
  type OracleSource,
  REFLECTOR_CEX_DEX_ID,
  REFLECTOR_STELLAR_DEX_ID,
  STELLAR_TESTNET_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  USD_DECIMALS,
  XLM_SAC_ID,
} from '@pegguard/shared';

// Node v24 on Windows can time out on IPv6 against Stellar Testnet RPC without ipv4first
dns.setDefaultResultOrder('ipv4first');

export type SimulateContractReadFn = (
  contractId: string,
  method: string,
  args: xdr.ScVal[],
) => Promise<unknown>;

export interface ReflectorOracleReaderOptions {
  rpcUrl?: string;
  networkPassphrase?: string;
  primaryOracleId?: string;
  fallbackOracleId?: string;
  staleMultiplier?: number;
  /** Optional simulation hook for deterministic unit tests */
  simulateRead?: SimulateContractReadFn;
}

export function buildOtherXlmAssetScVal(): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('Other'),
    xdr.ScVal.scvSymbol('XLM'),
  ]);
}

export function buildStellarXlmSacAssetScVal(xlmSacId: string = XLM_SAC_ID): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('Stellar'),
    Address.fromString(xlmSacId).toScVal(),
  ]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toBigIntStrict(value: unknown): bigint | null {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number' && Number.isInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    return BigInt(value);
  }
  return null;
}

function toSafeInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const truncated = Math.trunc(value);
    return Number.isSafeInteger(truncated) ? truncated : null;
  }
  if (typeof value === 'bigint') {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : null;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : null;
  }
  return null;
}

function scalePriceToUsd14(rawPrice: bigint, oracleDecimals: number): bigint {
  if (oracleDecimals === USD_DECIMALS) {
    return rawPrice;
  }
  if (oracleDecimals < USD_DECIMALS) {
    return rawPrice * 10n ** BigInt(USD_DECIMALS - oracleDecimals);
  }
  return rawPrice / 10n ** BigInt(oracleDecimals - USD_DECIMALS);
}

/**
 * Off-chain SEP-40 Reflector oracle reader for XLM/USD on Stellar Testnet.
 * Queries Reflector CEX/DEX primary first and falls back to Reflector Stellar DEX
 * if primary returns null/error or is stale.
 */
export class ReflectorOracleReader implements IOracleReader {
  private readonly rpcUrl: string;
  private readonly networkPassphrase: string;
  private readonly primaryOracleId: string;
  private readonly fallbackOracleId: string;
  private readonly staleMultiplier: number;
  private readonly server: rpc.Server;
  private readonly dummySourcePublicKey: string;
  private readonly customSimulateRead?: SimulateContractReadFn;

  constructor(options?: ReflectorOracleReaderOptions) {
    this.rpcUrl =
      options?.rpcUrl ?? process.env.STELLAR_RPC_URL ?? STELLAR_TESTNET_RPC_URL;
    this.networkPassphrase =
      options?.networkPassphrase ??
      process.env.STELLAR_NETWORK_PASSPHRASE ??
      STELLAR_TESTNET_PASSPHRASE;
    this.primaryOracleId = options?.primaryOracleId ?? REFLECTOR_CEX_DEX_ID;
    this.fallbackOracleId = options?.fallbackOracleId ?? REFLECTOR_STELLAR_DEX_ID;
    this.staleMultiplier = options?.staleMultiplier ?? 2;
    this.customSimulateRead = options?.simulateRead;
    this.server = new rpc.Server(this.rpcUrl, {
      allowHttp: this.rpcUrl.startsWith('http://'),
    });
    this.dummySourcePublicKey = Keypair.random().publicKey();
  }

  public async readXlmUsdQuote(nowSec?: number): Promise<OracleQuote | null> {
    const now = nowSec ?? Math.floor(Date.now() / 1000);

    const primaryQuote = await this.queryOracleContract(
      this.primaryOracleId,
      'reflector-cex-dex',
      [buildOtherXlmAssetScVal()],
    );

    const isPrimaryStale =
      primaryQuote !== null &&
      now - primaryQuote.timestampSec >
        primaryQuote.resolutionSec * this.staleMultiplier;

    if (primaryQuote !== null && !isPrimaryStale) {
      return primaryQuote;
    }

    const fallbackQuote = await this.queryOracleContract(
      this.fallbackOracleId,
      'reflector-stellar-dex',
      [buildStellarXlmSacAssetScVal(), buildOtherXlmAssetScVal()],
    );

    if (fallbackQuote !== null) {
      const isFallbackStale =
        now - fallbackQuote.timestampSec >
        fallbackQuote.resolutionSec * this.staleMultiplier;
      if (!isFallbackStale) {
        return fallbackQuote;
      }
      // If both primary and fallback are stale, preserve primary's stale quote context
      return primaryQuote ?? fallbackQuote;
    }

    // If primary was stale and fallback returned null, return stale primary quote
    // so the circuit breaker explicitly reports STALE_PRICE with timestamp context.
    return primaryQuote;
  }

  private async queryOracleContract(
    contractId: string,
    source: OracleSource,
    assetCandidates: xdr.ScVal[],
  ): Promise<OracleQuote | null> {
    let decimals: number;
    let resolutionSec: number;

    try {
      const [rawDecimals, rawResolution] = await Promise.all([
        this.simulateContractRead(contractId, 'decimals', []),
        this.simulateContractRead(contractId, 'resolution', []),
      ]);
      const parsedDecimals = toSafeInt(rawDecimals);
      const parsedResolution = toSafeInt(rawResolution);
      if (
        parsedDecimals === null ||
        parsedDecimals < 0 ||
        parsedDecimals > 38 ||
        parsedResolution === null ||
        parsedResolution <= 0
      ) {
        return null;
      }
      decimals = parsedDecimals;
      resolutionSec = parsedResolution;
    } catch (_metadataErr: unknown) {
      return null;
    }

    for (const assetScVal of assetCandidates) {
      try {
        const rawLastPrice = await this.simulateContractRead(contractId, 'lastprice', [
          assetScVal,
        ]);
        if (!isRecord(rawLastPrice)) {
          continue;
        }
        const rawPrice = toBigIntStrict(rawLastPrice.price);
        const timestampSec = toSafeInt(rawLastPrice.timestamp);
        if (rawPrice === null || timestampSec === null) {
          continue;
        }

        return {
          priceUsd14: scalePriceToUsd14(rawPrice, decimals),
          timestampSec,
          decimals,
          resolutionSec,
          source,
          oracleContractId: contractId,
          isMock: false,
        };
      } catch (_assetErr: unknown) {
        continue;
      }
    }

    return null;
  }

  private async simulateContractRead(
    contractId: string,
    method: string,
    args: xdr.ScVal[],
  ): Promise<unknown> {
    if (this.customSimulateRead) {
      return this.customSimulateRead(contractId, method, args);
    }

    const sourceAccount = new Account(this.dummySourcePublicKey, '0');
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(sourceAccount, {
      fee: '100',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Simulation failed for ${contractId}.${method}: ${sim.error}`);
    }
    const retval = sim.result?.retval;
    if (!retval) {
      return null;
    }
    return scValToNative(retval);
  }
}

/**
 * Deterministic fault-injection oracle reader for tests and demo fault steps.
 * Every non-null quote returned is explicitly tagged with `isMock: true`,
 * `source: 'MOCK'`, and a `"MOCK: ..."` label.
 */
export class MockFaultOracleReader implements IOracleReader {
  private readonly quote: Omit<OracleQuote, 'isMock' | 'source'> | null;
  private readonly mockLabel: string;

  constructor(
    quote: Omit<OracleQuote, 'isMock' | 'source'> | null,
    mockLabel: string,
  ) {
    const trimmed = mockLabel.trim();
    if (trimmed.length === 0) {
      throw new Error('MockFaultOracleReader requires a non-empty mockLabel');
    }
    this.quote = quote;
    this.mockLabel = trimmed.startsWith('MOCK: ')
      ? trimmed
      : trimmed.startsWith('MOCK:')
        ? `MOCK: ${trimmed.slice('MOCK:'.length).trim()}`
        : `MOCK: ${trimmed}`;
  }

  public getMockLabel(): string {
    return this.mockLabel;
  }

  public async readXlmUsdQuote(_nowSec?: number): Promise<OracleQuote | null> {
    if (this.quote === null) {
      return null;
    }
    return {
      ...this.quote,
      source: 'MOCK',
      isMock: true,
      mockLabel: this.mockLabel,
    };
  }
}
