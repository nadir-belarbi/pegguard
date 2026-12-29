import dns from 'node:dns';
import {
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
  humanizeEvents,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import {
  STELLAR_TESTNET_PASSPHRASE,
  type ChainTxOutcome,
} from '@pegguard/shared';
import { signSmartAccountAuthEntries } from './signing.js';

dns.setDefaultResultOrder('ipv4first');

export const DEFAULT_BASE_FEE = '100000'; // 0.01 XLM inclusion fee

export function stellarExpertTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function stellarExpertContractUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function extractContractErrorCode(diagnosticInput: unknown): number | undefined {
  if (typeof diagnosticInput === 'string') {
    const hashMatch = /Error\(Contract,\s*#(\d+)\)/.exec(diagnosticInput);
    if (hashMatch) {
      return Number(hashMatch[1]);
    }
    const jsonMatch = /"type"\s*:\s*"contract"\s*,\s*"code"\s*:\s*(\d+)/.exec(diagnosticInput);
    if (jsonMatch) {
      return Number(jsonMatch[1]);
    }
    return undefined;
  }

  if (Array.isArray(diagnosticInput)) {
    for (const item of diagnosticInput) {
      const code = extractContractErrorCode(item);
      if (code !== undefined) {
        return code;
      }
    }
    return undefined;
  }

  if (diagnosticInput && typeof diagnosticInput === 'object') {
    const obj = diagnosticInput as Record<string, unknown>;
    if (obj.type === 'contract' && typeof obj.code === 'number') {
      return obj.code;
    }
    const serialized = JSON.stringify(diagnosticInput, (_, v) =>
      typeof v === 'bigint' ? v.toString() : v,
    );
    return extractContractErrorCode(serialized);
  }

  return undefined;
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

export function parseTxOutcome(
  txHash: string,
  res: rpc.Api.GetTransactionResponse,
): ChainTxOutcome {
  if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
    return {
      txHash,
      status: 'SUCCESS',
      ledger: res.ledger,
      explorerUrl: stellarExpertTxUrl(txHash),
    };
  }

  const diagEvents =
    'diagnosticEventsXdr' in res && Array.isArray(res.diagnosticEventsXdr)
      ? humanizeEvents(res.diagnosticEventsXdr)
      : [];
  const diagText = JSON.stringify(diagEvents, (_, v) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
  const contractErrorCode = extractContractErrorCode(diagEvents);

  return {
    txHash,
    status: 'FAILED',
    ledger: 'ledger' in res ? res.ledger : undefined,
    ...(contractErrorCode !== undefined ? { contractErrorCode } : {}),
    diagnosticSummary: diagText.slice(0, 800),
    explorerUrl: stellarExpertTxUrl(txHash),
  };
}

export async function submitAndWait(
  server: rpc.Server,
  tx: Transaction,
): Promise<ChainTxOutcome> {
  const sendRes = await server.sendTransaction(tx);
  if (sendRes.status === 'ERROR') {
    const errType = sendRes.errorResult?.result.type ?? 'UNKNOWN';
    throw new Error(`sendTransaction rejected (${errType}): ${sendRes.hash}`);
  }
  const res = await waitForTx(server, sendRes.hash);
  return parseTxOutcome(sendRes.hash, res);
}

/**
 * Broadcasts a pre-signed transaction envelope directly via `server.sendTransaction`
 * WITHOUT calling `simulateTransaction`. Used to prove on-chain policy enforcement (#3221).
 */
export async function broadcastRawTxWithoutSimulation(
  server: rpc.Server,
  txXdr: string,
  networkPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
): Promise<ChainTxOutcome> {
  const parsed = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
  if (!(parsed instanceof Transaction)) {
    throw new Error('Expected classic Soroban Transaction envelope, got FeeBumpTransaction');
  }
  return submitAndWait(server, parsed);
}

export async function simulateReadScVal(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
  networkPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
): Promise<xdr.ScVal> {
  const dummy = Keypair.random();
  const tx = new TransactionBuilder(new Account(dummy.publicKey(), '0'), {
    fee: '100',
    networkPassphrase,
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

export async function buildAndSignSmartAccountTx(options: {
  server: rpc.Server;
  sourceKeypair: Keypair;
  contractId: string;
  method: string;
  args: xdr.ScVal[];
  smartAccountId: string;
  signerKeypair: Keypair;
  contextRuleIds: number[];
  ledgerBuffer?: number;
  networkPassphrase?: string;
}): Promise<{ tx: Transaction; expirationLedger: number; sequence: string }> {
  const {
    server,
    sourceKeypair,
    contractId,
    method,
    args,
    smartAccountId,
    signerKeypair,
    contextRuleIds,
  } = options;
  const ledgerBuffer = options.ledgerBuffer ?? 60;
  const networkPassphrase = options.networkPassphrase ?? STELLAR_TESTNET_PASSPHRASE;

  const sourceAccount = await server.getAccount(sourceKeypair.publicKey());
  const seqStr = sourceAccount.sequenceNumber();
  const latestLedger = await server.getLatestLedger();
  const expirationLedger = latestLedger.sequence + ledgerBuffer;
  const nowSec = Math.floor(Date.now() / 1000);
  const maxTimeSec = nowSec + Math.max(300, ledgerBuffer * 6);

  const rawTx = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqStr), {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimebounds(0, maxTimeSec)
    .build();

  const sim = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    const code = extractContractErrorCode(sim.error);
    throw new Error(
      `Simulation failed for ${contractId}.${method}${code ? ` (#${code})` : ''}: ${sim.error}`,
    );
  }

  const authEntries = sim.result?.auth ?? [];
  const signedAuth = await signSmartAccountAuthEntries(
    authEntries,
    smartAccountId,
    signerKeypair,
    contextRuleIds,
    expirationLedger,
    networkPassphrase,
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

  // Re-simulate with signed auth so Soroban footprint and resource fees cover __check_auth,
  // ed25519_verifier, and spending_limit_policy reads/writes.
  const preSimSignedTx = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqStr), {
    fee: DEFAULT_BASE_FEE,
    networkPassphrase,
  })
    .addOperation(invokeOp)
    .setTimebounds(0, maxTimeSec)
    .build();

  const signedSim = await server.simulateTransaction(preSimSignedTx);
  if (rpc.Api.isSimulationError(signedSim)) {
    const code = extractContractErrorCode(signedSim.error);
    throw new Error(
      `Signed simulation failed for ${contractId}.${method}${code ? ` (#${code})` : ''}: ${signedSim.error}`,
    );
  }

  const txData = signedSim.transactionData.build();
  const minResourceFee = BigInt(signedSim.minResourceFee);
  const totalFee = (BigInt(DEFAULT_BASE_FEE) + minResourceFee + 100_000n).toString();

  const finalTx = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqStr), {
    fee: totalFee,
    networkPassphrase,
  })
    .addOperation(invokeOp)
    .setSorobanData(txData)
    .setTimebounds(0, maxTimeSec)
    .build();

  finalTx.sign(sourceKeypair);
  return {
    tx: finalTx,
    expirationLedger,
    sequence: finalTx.sequence,
  };
}
