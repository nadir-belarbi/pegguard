import crypto from 'node:crypto';
import {
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  AGENT_RULE_ID,
  DEFAULT_PERIOD_LEDGERS,
  KEEPER_RULE_ID,
  OWNER_RULE_ID,
  SMART_ACCOUNT_WASM_HASH,
  SPENDING_LIMIT_POLICY_ID,
  STELLAR_TESTNET_PASSPHRASE,
  XLM_SAC_ID,
  type SmartAccountDeployment,
} from '@pegguard/shared';
import { makeExternalEd25519Signer, makeSpendingLimitParamsScVal } from './signing.js';
import {
  DEFAULT_BASE_FEE,
  buildAndSignSmartAccountTx,
  simulateReadScVal,
  submitAndWait,
} from './submit.js';

export function deriveDeployedContractId(
  deployerPubKey: string,
  salt32: Buffer,
  networkPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: Buffer.from(hash(Buffer.from(networkPassphrase))),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(deployerPubKey).toScAddress(),
          salt: salt32,
        }),
      ),
    }),
  );
  const contractHash = Buffer.from(hash(Buffer.from(preimage.toXDR())));
  return StrKey.encodeContract(contractHash);
}

export async function deploySmartAccountInstance(options: {
  server: rpc.Server;
  feeKeypair: Keypair;
  ownerKeypair: Keypair;
  networkPassphrase?: string;
  wasmHashHex?: string;
  salt?: Buffer;
}): Promise<{ smartAccountId: string; txHash: string }> {
  const networkPassphrase = options.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
  const wasmHashHex = options.wasmHashHex ?? SMART_ACCOUNT_WASM_HASH;
  const salt32 = options.salt ?? crypto.randomBytes(32);
  const predictedId = deriveDeployedContractId(
    options.feeKeypair.publicKey(),
    salt32,
    networkPassphrase,
  );

  const ownerSigner = makeExternalEd25519Signer(options.ownerKeypair);
  const sourceAcc = await options.server.getAccount(options.feeKeypair.publicKey());
  const seqStr = sourceAcc.sequenceNumber();

  const deployOp = Operation.createCustomContract({
    address: new Address(options.feeKeypair.publicKey()),
    wasmHash: Buffer.from(wasmHashHex, 'hex'),
    salt: salt32,
    constructorArgs: [xdr.ScVal.scvVec([ownerSigner]), xdr.ScVal.scvMap([])],
  });

  const rawTx = new TransactionBuilder(new Account(options.feeKeypair.publicKey(), seqStr), {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase,
  })
    .addOperation(deployOp)
    .setTimeout(60)
    .build();

  const sim = await options.server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`deploySmartAccountInstance simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(rawTx, sim).build();
  assembled.sign(options.feeKeypair);

  const outcome = await submitAndWait(options.server, assembled);
  if (outcome.status !== 'SUCCESS') {
    throw new Error(`deploySmartAccountInstance failed on-chain: ${outcome.txHash}`);
  }
  return { smartAccountId: predictedId, txHash: outcome.txHash };
}

export async function transferXlmFromClassicAccount(options: {
  server: rpc.Server;
  fromKeypair: Keypair;
  toAddress: string;
  amountStroops: bigint;
  networkPassphrase?: string;
}): Promise<string> {
  const networkPassphrase = options.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
  const sourceAcc = await options.server.getAccount(options.fromKeypair.publicKey());
  const seqStr = sourceAcc.sequenceNumber();

  const rawTx = new TransactionBuilder(new Account(options.fromKeypair.publicKey(), seqStr), {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      new Contract(XLM_SAC_ID).call(
        'transfer',
        Address.fromString(options.fromKeypair.publicKey()).toScVal(),
        Address.fromString(options.toAddress).toScVal(),
        nativeToScVal(options.amountStroops, { type: 'i128' }),
      ),
    )
    .setTimeout(60)
    .build();

  const sim = await options.server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`transferXlmFromClassicAccount simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(rawTx, sim).build();
  assembled.sign(options.fromKeypair);

  const outcome = await submitAndWait(options.server, assembled);
  if (outcome.status !== 'SUCCESS') {
    throw new Error(`transferXlmFromClassicAccount failed: ${outcome.txHash}`);
  }
  return outcome.txHash;
}

export async function deployAndConfigureFullSmartAccount(options: {
  server: rpc.Server;
  feeKeypair: Keypair;
  ownerKeypair: Keypair;
  agentKeypair: Keypair;
  keeperKeypair: Keypair;
  initialLimitStroops: bigint;
  fundStroops: bigint;
  periodLedgers?: number;
  networkPassphrase?: string;
}): Promise<SmartAccountDeployment> {
  const networkPassphrase = options.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;
  const periodLedgers = options.periodLedgers ?? DEFAULT_PERIOD_LEDGERS;

  const { smartAccountId, txHash: deployTxHash } = await deploySmartAccountInstance({
    server: options.server,
    feeKeypair: options.feeKeypair,
    ownerKeypair: options.ownerKeypair,
    networkPassphrase,
  });

  // Rule 1: agent scoped to CallContract(XLM_SAC_ID) + spending_limit policy
  const agentSigner = makeExternalEd25519Signer(options.agentKeypair);
  const policyParams = makeSpendingLimitParamsScVal(options.initialLimitStroops, periodLedgers);

  const { tx: agentRuleTx } = await buildAndSignSmartAccountTx({
    server: options.server,
    sourceKeypair: options.feeKeypair,
    contractId: smartAccountId,
    method: 'add_context_rule',
    args: [
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('CallContract'),
        Address.fromString(XLM_SAC_ID).toScVal(),
      ]),
      xdr.ScVal.scvString('agent-xlm'),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([agentSigner]),
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: Address.fromString(SPENDING_LIMIT_POLICY_ID).toScVal(),
          val: policyParams,
        }),
      ]),
    ],
    smartAccountId,
    signerKeypair: options.ownerKeypair,
    contextRuleIds: [OWNER_RULE_ID],
    networkPassphrase,
  });
  const agentRuleOutcome = await submitAndWait(options.server, agentRuleTx);
  if (agentRuleOutcome.status !== 'SUCCESS') {
    throw new Error(`Failed adding agent rule: ${agentRuleOutcome.txHash}`);
  }

  // Rule 2: keeper scoped strictly to CallContract(SPENDING_LIMIT_POLICY_ID) only
  const keeperSigner = makeExternalEd25519Signer(options.keeperKeypair);
  const { tx: keeperRuleTx } = await buildAndSignSmartAccountTx({
    server: options.server,
    sourceKeypair: options.feeKeypair,
    contractId: smartAccountId,
    method: 'add_context_rule',
    args: [
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('CallContract'),
        Address.fromString(SPENDING_LIMIT_POLICY_ID).toScVal(),
      ]),
      xdr.ScVal.scvString('keeper-limit'),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([keeperSigner]),
      xdr.ScVal.scvMap([]),
    ],
    smartAccountId,
    signerKeypair: options.ownerKeypair,
    contextRuleIds: [OWNER_RULE_ID],
    networkPassphrase,
  });
  const keeperRuleOutcome = await submitAndWait(options.server, keeperRuleTx);
  if (keeperRuleOutcome.status !== 'SUCCESS') {
    throw new Error(`Failed adding keeper rule: ${keeperRuleOutcome.txHash}`);
  }

  const fundTxHash = await transferXlmFromClassicAccount({
    server: options.server,
    fromKeypair: options.feeKeypair,
    toAddress: smartAccountId,
    amountStroops: options.fundStroops,
    networkPassphrase,
  });

  return {
    smartAccountId,
    ownerRuleId: OWNER_RULE_ID,
    agentRuleId: AGENT_RULE_ID,
    keeperRuleId: KEEPER_RULE_ID,
    deployTxHash,
    agentRuleTxHash: agentRuleOutcome.txHash,
    keeperRuleTxHash: keeperRuleOutcome.txHash,
    fundTxHash,
  };
}

export async function readXlmBalance(
  server: rpc.Server,
  address: string,
  networkPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
): Promise<bigint> {
  const retval = await simulateReadScVal(
    server,
    XLM_SAC_ID,
    'balance',
    [Address.fromString(address).toScVal()],
    networkPassphrase,
  );
  return BigInt(scValToNative(retval) as bigint | string | number);
}
