import crypto from 'node:crypto';
import dns from 'node:dns';

dns.setDefaultResultOrder('ipv4first');
import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

export const RPC_URL = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
export const NETWORK_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;

export const SMART_ACCOUNT_WASM_HASH =
  'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const ED25519_VERIFIER_ID =
  process.env.ED25519_VERIFIER_ID ||
  'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
export const SPENDING_LIMIT_POLICY_ID =
  process.env.SPENDING_LIMIT_POLICY_ID ||
  'CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5';
export const XLM_SAC_ID =
  process.env.XLM_SAC_ID ||
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

export const DEFAULT_PERIOD_LEDGERS = 17280; // ~1 day at ~5s/ledger
export const DEFAULT_BASE_FEE = '100000'; // 0.01 XLM max inclusion fee

export function stellarExpertTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function stellarExpertContractUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function createRpcServer(): rpc.Server {
  return new rpc.Server(RPC_URL, { allowHttp: false });
}

export function makeExternalEd25519Signer(keypair: Keypair): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('External'),
    Address.fromString(ED25519_VERIFIER_ID).toScVal(),
    xdr.ScVal.scvBytes(keypair.rawPublicKey()),
  ]);
}

export function computeAuthDigestV1(
  smartAccountId: string,
  signaturePayload32: Buffer,
  contextRuleIds: number[],
): Buffer {
  // Soroban struct XDR fields are encoded sorted alphabetically:
  // account, context_rule_ids, signature_payload
  const preimage = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('account'),
      val: Address.fromString(smartAccountId).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('context_rule_ids'),
      val: xdr.ScVal.scvVec(contextRuleIds.map((id) => xdr.ScVal.scvU32(id))),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('signature_payload'),
      val: xdr.ScVal.scvBytes(signaturePayload32),
    }),
  ]);
  return Buffer.from(hash(Buffer.from(preimage.toXDR())));
}

export function makeAuthPayloadScVal(
  signerScVal: xdr.ScVal,
  signature64: Buffer,
  contextRuleIds: number[],
): xdr.ScVal {
  // AuthPayload fields sorted alphabetically: context_rule_ids, signers
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('context_rule_ids'),
      val: xdr.ScVal.scvVec(contextRuleIds.map((id) => xdr.ScVal.scvU32(id))),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('signers'),
      val: xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: signerScVal,
          val: xdr.ScVal.scvBytes(signature64),
        }),
      ]),
    }),
  ]);
}

export function makeSpendingLimitParamsScVal(
  spendingLimitStroops: bigint,
  periodLedgers: number,
): xdr.ScVal {
  // SpendingLimitAccountParams fields sorted alphabetically: period_ledgers, spending_limit
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('period_ledgers'),
      val: xdr.ScVal.scvU32(periodLedgers),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('spending_limit'),
      val: nativeToScVal(spendingLimitStroops, { type: 'i128' }),
    }),
  ]);
}

function getAuthEntryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const creds = entry.credentials;
  if (creds.type === 'sorobanCredentialsAddress') {
    return Address.fromScAddress(creds.address.address).toString();
  }
  if (creds.type === 'sorobanCredentialsAddressV2') {
    return Address.fromScAddress(creds.addressV2.address).toString();
  }
  return null;
}

export async function signSmartAccountAuthEntries(
  authEntries: xdr.SorobanAuthorizationEntry[],
  smartAccountId: string,
  signerKeypair: Keypair,
  contextRuleIds: number[],
  expirationLedger: number,
  networkPassphrase: string = NETWORK_PASSPHRASE,
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const signerScVal = makeExternalEd25519Signer(signerKeypair);

  return Promise.all(
    authEntries.map(async (entry) => {
      const addr = getAuthEntryAddress(entry);
      if (addr !== smartAccountId) {
        return entry;
      }
      return authorizeEntry(
        entry,
        async (_preimage, payload) => {
          const authDigest = computeAuthDigestV1(
            smartAccountId,
            Buffer.from(payload),
            contextRuleIds,
          );
          const rawSig = Buffer.from(signerKeypair.sign(authDigest));
          const authPayload = makeAuthPayloadScVal(signerScVal, rawSig, contextRuleIds);
          return {
            signatureScVal: authPayload,
            address: smartAccountId,
          };
        },
        expirationLedger,
        networkPassphrase,
        smartAccountId,
      );
    }),
  );
}

function deriveContractId(deployerPubKey: string, salt32: Buffer): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: Buffer.from(hash(Buffer.from(NETWORK_PASSPHRASE))),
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

export async function waitForTx(
  server: rpc.Server,
  txHash: string,
  timeoutMs: number = 60_000,
): Promise<rpc.Api.GetTransactionResponse> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await server.getTransaction(txHash);
    if (res.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) {
      return res;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for transaction ${txHash}`);
}

export async function submitAndWait(
  server: rpc.Server,
  tx: Transaction,
): Promise<{ hash: string; result: rpc.Api.GetTransactionResponse }> {
  const sendRes = await server.sendTransaction(tx);
  if (sendRes.status === 'ERROR') {
    throw new Error(
      `sendTransaction ERROR: ${JSON.stringify(sendRes.errorResult?.toXDR('base64') ?? sendRes)}`,
    );
  }
  const result = await waitForTx(server, sendRes.hash);
  return { hash: sendRes.hash, result };
}

export async function simulateReadScVal(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<xdr.ScVal> {
  const dummy = Keypair.random();
  const account = {
    accountId: () => dummy.publicKey(),
    sequenceNumber: () => '0',
    incrementSequenceNumber: () => {},
  };
  const tx = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation error calling ${contractId}.${method}: ${sim.error}`);
  }
  if (!sim.result?.retval) {
    throw new Error(`No return value from ${contractId}.${method}`);
  }
  return sim.result.retval;
}

export async function getXlmBalance(server: rpc.Server, address: string): Promise<bigint> {
  const retval = await simulateReadScVal(server, XLM_SAC_ID, 'balance', [
    Address.fromString(address).toScVal(),
  ]);
  return BigInt(scValToNative(retval) as bigint | string | number);
}

export interface SpendingLimitData {
  spending_limit: bigint;
  period_ledgers: number;
  cached_total_spent: bigint;
  spending_history: Array<{ amount: bigint; ledger_sequence: number }>;
}

export async function getSpendingLimitData(
  server: rpc.Server,
  contextRuleId: number,
  smartAccountId: string,
): Promise<SpendingLimitData> {
  const retval = await simulateReadScVal(server, SPENDING_LIMIT_POLICY_ID, 'get_spending_limit_data', [
    xdr.ScVal.scvU32(contextRuleId),
    Address.fromString(smartAccountId).toScVal(),
  ]);
  const raw = scValToNative(retval) as Record<string, unknown>;
  const histRaw = (raw.spending_history as Array<Record<string, unknown>>) || [];
  return {
    spending_limit: BigInt(raw.spending_limit as bigint | string | number),
    period_ledgers: Number(raw.period_ledgers),
    cached_total_spent: BigInt(raw.cached_total_spent as bigint | string | number),
    spending_history: histRaw.map((h) => ({
      amount: BigInt(h.amount as bigint | string | number),
      ledger_sequence: Number(h.ledger_sequence),
    })),
  };
}

export async function deploySmartAccount(
  server: rpc.Server,
  feeKeypair: Keypair,
  ownerKeypair: Keypair,
  salt?: Buffer,
): Promise<{ contractId: string; txHash: string }> {
  const salt32 = salt ?? crypto.randomBytes(32);
  const predictedId = deriveContractId(feeKeypair.publicKey(), salt32);
  const ownerSigner = makeExternalEd25519Signer(ownerKeypair);

  const sourceAccount = await server.getAccount(feeKeypair.publicKey());
  const deployOp = Operation.createCustomContract({
    address: new Address(feeKeypair.publicKey()),
    wasmHash: Buffer.from(SMART_ACCOUNT_WASM_HASH, 'hex'),
    salt: salt32,
    constructorArgs: [
      xdr.ScVal.scvVec([ownerSigner]),
      xdr.ScVal.scvMap([]),
    ],
  });

  const rawTx = new TransactionBuilder(sourceAccount, {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(deployOp)
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`deploySmartAccount simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(rawTx, sim).build();
  assembled.sign(feeKeypair);

  const { hash: txHash, result } = await submitAndWait(server, assembled);
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`deploySmartAccount failed on-chain: ${txHash} status=${result.status}`);
  }
  return { contractId: predictedId, txHash };
}

export async function invokeWithSmartAccountAuth(
  server: rpc.Server,
  sourceKeypair: Keypair,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  smartAccountId: string,
  signerKeypair: Keypair,
  contextRuleIds: number[],
  ledgerBuffer: number = 60,
): Promise<{ tx: Transaction; txHash: string; result: rpc.Api.GetTransactionResponse }> {
  const tx = await buildAndSignSmartAccountTx(
    server,
    sourceKeypair,
    contractId,
    method,
    args,
    smartAccountId,
    signerKeypair,
    contextRuleIds,
    ledgerBuffer,
  );
  const { hash: txHash, result } = await submitAndWait(server, tx);
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Tx ${method} failed on-chain: ${txHash} status=${result.status}`);
  }
  return { tx, txHash, result };
}

export async function buildAndSignSmartAccountTx(
  server: rpc.Server,
  sourceKeypair: Keypair,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  smartAccountId: string,
  signerKeypair: Keypair,
  contextRuleIds: number[],
  ledgerBuffer: number = 60,
): Promise<Transaction> {
  const sourceAccount = await server.getAccount(sourceKeypair.publicKey());
  const seqStr = sourceAccount.sequenceNumber();
  const latestLedger = await server.getLatestLedger();
  const expirationLedger = latestLedger.sequence + ledgerBuffer;
  const nowSec = Math.floor(Date.now() / 1000);
  const maxTimeSec = nowSec + Math.max(300, ledgerBuffer * 6);

  const rawTx = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqStr), {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimebounds(0, maxTimeSec)
    .build();

  const sim = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed for ${contractId}.${method}: ${sim.error}`);
  }

  const authEntries = sim.result?.auth ?? [];
  const countContexts = (inv: xdr.SorobanAuthorizedInvocation): number =>
    1 + inv.subInvocations.reduce((acc, sub) => acc + countContexts(sub), 0);

  // If caller passed a single rule ID and the auth entry has sub-invocations (e.g. policy install),
  // expand that rule ID across every context in the invocation tree unless explicit per-context IDs were passed.
  const targetEntry = authEntries.find((e) => getAuthEntryAddress(e) === smartAccountId);
  const neededContexts = targetEntry ? countContexts(targetEntry.rootInvocation) : contextRuleIds.length;
  const effectiveRuleIds =
    contextRuleIds.length === 1 && neededContexts > 1
      ? Array<number>(neededContexts).fill(contextRuleIds[0])
      : contextRuleIds;

  const signedAuth = await signSmartAccountAuthEntries(
    authEntries,
    smartAccountId,
    signerKeypair,
    effectiveRuleIds,
    expirationLedger,
  );

  const hostFn = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contractId).toScAddress(),
      functionName: method,
      args,
    }),
  );
  const invokeOp = Operation.invokeHostFunction({
    func: hostFn,
    auth: signedAuth,
  });

  // Re-simulate with the signed auth entry so Soroban footprint and resource fees
  // cover __check_auth, ed25519_verifier, and policy contract reads/writes.
  const preSimSignedTx = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqStr), {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(invokeOp)
    .setTimebounds(0, maxTimeSec)
    .build();

  const signedSim = await server.simulateTransaction(preSimSignedTx);
  if (rpc.Api.isSimulationError(signedSim)) {
    throw new Error(
      `Signed simulation failed for ${contractId}.${method}: ${signedSim.error}`,
    );
  }

  const txData = signedSim.transactionData.build();
  const minResourceFee = BigInt(signedSim.minResourceFee);
  // Add a small fee cushion so inclusion + resource fees remain valid if ledger state advances
  const totalFee = (BigInt(DEFAULT_BASE_FEE) + minResourceFee + 100_000n).toString();

  const finalTx = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqStr), {
    fee: totalFee,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(invokeOp)
    .setSorobanData(txData)
    .setTimebounds(0, maxTimeSec)
    .build();

  finalTx.sign(sourceKeypair);
  return finalTx;
}

export async function transferXlmFromAccount(
  server: rpc.Server,
  fromKeypair: Keypair,
  toAddress: string,
  amountStroops: bigint,
): Promise<string> {
  const sourceAccount = await server.getAccount(fromKeypair.publicKey());
  const rawTx = new TransactionBuilder(sourceAccount, {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      new Contract(XLM_SAC_ID).call(
        'transfer',
        Address.fromString(fromKeypair.publicKey()).toScVal(),
        Address.fromString(toAddress).toScVal(),
        nativeToScVal(amountStroops, { type: 'i128' }),
      ),
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Funding transfer simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(rawTx, sim).build();
  assembled.sign(fromKeypair);
  const { hash: txHash, result } = await submitAndWait(server, assembled);
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Funding transfer failed: ${txHash} status=${result.status}`);
  }
  return txHash;
}
