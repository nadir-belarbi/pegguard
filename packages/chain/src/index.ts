import { Address, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import {
  AGENT_RULE_ID,
  KEEPER_RULE_ID,
  STELLAR_TESTNET_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  XLM_SAC_ID,
  type ChainTxOutcome,
  type IChainClient,
  type OnChainSpendingLimitState,
  type PegGuardWalletPublicKeys,
  type PreparedPaymentTx,
  type SmartAccountDeployment,
} from '@pegguard/shared';
import { deployAndConfigureFullSmartAccount, readXlmBalance } from './account.js';
import { readSpendingLimitState, updateSpendingLimitWithKeeper } from './limit.js';
import { signSmartAccountAuthEntries } from './signing.js';
import {
  broadcastRawTxWithoutSimulation,
  buildAndSignSmartAccountTx,
  submitAndWait,
} from './submit.js';
import { loadOrCreateWallets, type LoadWalletsOptions, type LoadedWallets } from './wallets.js';

export {
  fundWithFriendbot,
  loadOrCreateWallets,
  type FundFriendbotOptions,
  type LoadWalletsOptions,
  type LoadedWallets,
} from './wallets.js';
export {
  computeAuthDigestV1,
  countInvocationContexts,
  getAuthEntryAddress,
  makeAuthPayloadScVal,
  makeExternalEd25519Signer,
  makeSpendingLimitParamsScVal,
  signSmartAccountAuthEntries,
} from './signing.js';
export {
  broadcastRawTxWithoutSimulation,
  buildAndSignSmartAccountTx,
  extractContractErrorCode,
  simulateReadScVal,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  submitAndWait,
  waitForTx,
} from './submit.js';
export {
  deployAndConfigureFullSmartAccount,
  deploySmartAccountInstance,
  deriveDeployedContractId,
  readXlmBalance,
  transferXlmFromClassicAccount,
} from './account.js';
export { readSpendingLimitState, updateSpendingLimitWithKeeper } from './limit.js';

export interface PegGuardChainClientOptions {
  rpcUrl?: string;
  networkPassphrase?: string;
}

export class PegGuardChainClient implements IChainClient {
  private readonly wallets: LoadedWallets;
  private readonly rpcUrl: string;
  private readonly networkPassphrase: string;
  private readonly server: rpc.Server;

  constructor(wallets: LoadedWallets, options?: PegGuardChainClientOptions) {
    this.wallets = wallets;
    this.rpcUrl =
      options?.rpcUrl ?? process.env.STELLAR_RPC_URL ?? STELLAR_TESTNET_RPC_URL;
    this.networkPassphrase =
      options?.networkPassphrase ??
      process.env.STELLAR_NETWORK_PASSPHRASE ??
      STELLAR_TESTNET_PASSPHRASE;
    this.server = new rpc.Server(this.rpcUrl, {
      allowHttp: this.rpcUrl.startsWith('http://'),
    });
  }

  public static async fromEnvOrFile(
    options?: PegGuardChainClientOptions & LoadWalletsOptions,
  ): Promise<{ client: PegGuardChainClient; wallets: LoadedWallets }> {
    const wallets = await loadOrCreateWallets(options);
    const client = new PegGuardChainClient(wallets, options);
    return { client, wallets };
  }

  public getRpcUrl(): string {
    return this.rpcUrl;
  }

  public getNetworkPassphrase(): string {
    return this.networkPassphrase;
  }

  public getPublicKeys(): PegGuardWalletPublicKeys {
    return {
      fee: this.wallets.fee.publicKey(),
      owner: this.wallets.owner.publicKey(),
      keeper: this.wallets.keeper.publicKey(),
      agent: this.wallets.agent.publicKey(),
      merchant: this.wallets.merchant.publicKey(),
      facilitator: this.wallets.facilitator.publicKey(),
    };
  }

  public async deployAndConfigureSmartAccount(options: {
    initialLimitStroops: bigint;
    fundStroops: bigint;
    periodLedgers?: number;
  }): Promise<SmartAccountDeployment> {
    return deployAndConfigureFullSmartAccount({
      server: this.server,
      feeKeypair: this.wallets.fee,
      ownerKeypair: this.wallets.owner,
      agentKeypair: this.wallets.agent,
      keeperKeypair: this.wallets.keeper,
      initialLimitStroops: options.initialLimitStroops,
      fundStroops: options.fundStroops,
      periodLedgers: options.periodLedgers,
      networkPassphrase: this.networkPassphrase,
    });
  }

  public async getSpendingLimitState(
    smartAccountId: string,
    contextRuleId: number = AGENT_RULE_ID,
  ): Promise<OnChainSpendingLimitState> {
    return readSpendingLimitState(
      this.server,
      smartAccountId,
      contextRuleId,
      this.networkPassphrase,
    );
  }

  public async getXlmBalance(address: string): Promise<bigint> {
    return readXlmBalance(this.server, address, this.networkPassphrase);
  }

  public async setSpendingLimit(
    smartAccountId: string,
    newLimitStroops: bigint,
    agentRuleId: number = AGENT_RULE_ID,
    keeperRuleId: number = KEEPER_RULE_ID,
  ): Promise<ChainTxOutcome> {
    return updateSpendingLimitWithKeeper({
      server: this.server,
      keeperKeypair: this.wallets.keeper,
      smartAccountId,
      newLimitStroops,
      agentRuleId,
      keeperRuleId,
      networkPassphrase: this.networkPassphrase,
    });
  }

  public async payXlm(
    smartAccountId: string,
    toAddress: string,
    amountStroops: bigint,
  ): Promise<ChainTxOutcome> {
    const { tx } = await buildAndSignSmartAccountTx({
      server: this.server,
      sourceKeypair: this.wallets.fee,
      contractId: XLM_SAC_ID,
      method: 'transfer',
      args: [
        Address.fromString(smartAccountId).toScVal(),
        Address.fromString(toAddress).toScVal(),
        nativeToScVal(amountStroops, { type: 'i128' }),
      ],
      smartAccountId,
      signerKeypair: this.wallets.agent,
      contextRuleIds: [AGENT_RULE_ID],
      ledgerBuffer: 60,
      networkPassphrase: this.networkPassphrase,
    });

    const outcome = await submitAndWait(this.server, tx);
    if (outcome.status !== 'SUCCESS') {
      throw new Error(
        `payXlm failed on-chain${outcome.contractErrorCode ? ` (#${outcome.contractErrorCode})` : ''}: ${outcome.txHash}`,
      );
    }
    return outcome;
  }

  public async prepareSignedPayment(options: {
    smartAccountId: string;
    toAddress: string;
    amountStroops: bigint;
    ledgerBuffer?: number;
    useAgentAsSource?: boolean;
  }): Promise<PreparedPaymentTx> {
    const sourceKp = options.useAgentAsSource ? this.wallets.agent : this.wallets.fee;
    const { tx, expirationLedger, sequence } = await buildAndSignSmartAccountTx({
      server: this.server,
      sourceKeypair: sourceKp,
      contractId: XLM_SAC_ID,
      method: 'transfer',
      args: [
        Address.fromString(options.smartAccountId).toScVal(),
        Address.fromString(options.toAddress).toScVal(),
        nativeToScVal(options.amountStroops, { type: 'i128' }),
      ],
      smartAccountId: options.smartAccountId,
      signerKeypair: this.wallets.agent,
      contextRuleIds: [AGENT_RULE_ID],
      ledgerBuffer: options.ledgerBuffer ?? 60,
      networkPassphrase: this.networkPassphrase,
    });

    return {
      txXdr: tx.toXDR(),
      txHashHex: Buffer.from(tx.hash()).toString('hex'),
      sourcePublicKey: sourceKp.publicKey(),
      sequence,
      smartAccountId: options.smartAccountId,
      toAddress: options.toAddress,
      amountStroops: options.amountStroops,
      expirationLedger,
    };
  }

  public async broadcastRawWithoutSimulation(
    prepared: PreparedPaymentTx,
  ): Promise<ChainTxOutcome> {
    return broadcastRawTxWithoutSimulation(
      this.server,
      prepared.txXdr,
      this.networkPassphrase,
    );
  }

  public async signAuthEntryForAgent(options: {
    authEntryXdr: string;
    smartAccountId: string;
    validUntilLedgerSeq: number;
    networkPassphrase?: string;
    contextRuleIds?: number[];
  }): Promise<string> {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(options.authEntryXdr, 'base64');
    const [signed] = await signSmartAccountAuthEntries(
      [entry],
      options.smartAccountId,
      this.wallets.agent,
      options.contextRuleIds ?? [AGENT_RULE_ID],
      options.validUntilLedgerSeq,
      options.networkPassphrase ?? this.networkPassphrase,
    );
    return signed.toXDR('base64');
  }
}
