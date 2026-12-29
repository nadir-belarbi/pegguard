import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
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
  'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
export const SPENDING_LIMIT_POLICY_ID =
  'CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5';
export const XLM_SAC_ID =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
export const REFLECTOR_CEX_DEX_ID =
  'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63';
export const REFLECTOR_STELLAR_DEX_ID =
  'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP';

const DUMMY_SOURCE = Keypair.random();

async function simulateRead(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> {
  const account = {
    accountId: () => DUMMY_SOURCE.publicKey(),
    sequenceNumber: () => '0',
    incrementSequenceNumber: () => {},
  };
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed for ${contractId}.${method}: ${sim.error}`);
  }
  const retval = sim.result?.retval;
  if (!retval) {
    return null;
  }
  return scValToNative(retval);
}

function serialize(val: unknown): string {
  return JSON.stringify(val, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
}

async function main(): Promise<void> {
  const server = new rpc.Server(RPC_URL, { allowHttp: false });
  const latestLedger = await server.getLatestLedger();
  console.log(`Latest Testnet ledger: ${latestLedger.sequence}`);

  // 1. Verify Smart Account v0.8.0 WASM hash exists
  const wasmKey = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({
      hash: Buffer.from(SMART_ACCOUNT_WASM_HASH, 'hex'),
    }),
  );
  const wasmEntries = await server.getLedgerEntries(wasmKey);
  if (wasmEntries.entries.length === 0) {
    throw new Error(`Smart account WASM hash not found on Testnet: ${SMART_ACCOUNT_WASM_HASH}`);
  }
  const codeEntry = wasmEntries.entries[0].val.value as { code: Uint8Array };
  console.log(
    `[OK] Smart Account v0.8.0 WASM hash verified: ${SMART_ACCOUNT_WASM_HASH} (${codeEntry.code.length} bytes, liveUntilLedgerSeq=${wasmEntries.entries[0].liveUntilLedgerSeq})`,
  );

  // 2. Verify Ed25519 Verifier & Spending-Limit Policy instances exist and fetch their WASM hashes
  for (const [label, id] of [
    ['Ed25519 Verifier', ED25519_VERIFIER_ID],
    ['Spending-Limit Policy v0.8.0', SPENDING_LIMIT_POLICY_ID],
  ] as const) {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(id).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    const entries = await server.getLedgerEntries(key);
    if (entries.entries.length === 0) {
      throw new Error(`${label} contract instance not found: ${id}`);
    }
    const cd = entries.entries[0].val.value as {
      val: { value: { executable: { value: { toString: (enc: string) => string } | Uint8Array } } };
    };
    const rawExec = cd.val.value.executable.value;
    const hashHex =
      rawExec instanceof Uint8Array ? Buffer.from(rawExec).toString('hex') : rawExec.toString('hex');
    console.log(
      `[OK] ${label}: ${id} (wasmHash=${hashHex}, liveUntilLedgerSeq=${entries.entries[0].liveUntilLedgerSeq})`,
    );
  }

  // 3. Verify Native XLM SAC
  const xlmSymbol = await simulateRead(server, XLM_SAC_ID, 'symbol');
  const xlmDecimals = await simulateRead(server, XLM_SAC_ID, 'decimals');
  console.log(`[OK] Native XLM SAC: ${XLM_SAC_ID} (symbol=${xlmSymbol}, decimals=${xlmDecimals})`);

  // 4. Verify Reflector CEX/DEX (primary)
  const cexDecimals = await simulateRead(server, REFLECTOR_CEX_DEX_ID, 'decimals');
  const cexResolution = await simulateRead(server, REFLECTOR_CEX_DEX_ID, 'resolution');
  const cexXlmAsset = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('Other'),
    xdr.ScVal.scvSymbol('XLM'),
  ]);
  const cexPrice = await simulateRead(server, REFLECTOR_CEX_DEX_ID, 'lastprice', [cexXlmAsset]);
  const nowSec = Math.floor(Date.now() / 1000);
  console.log(
    `[OK] Reflector CEX/DEX (primary): ${REFLECTOR_CEX_DEX_ID} (decimals=${cexDecimals}, resolution=${cexResolution}, now=${nowSec}, lastprice=${serialize(cexPrice)})`,
  );

  // 5. Verify Reflector Stellar DEX (fallback)
  const dexDecimals = await simulateRead(server, REFLECTOR_STELLAR_DEX_ID, 'decimals');
  const dexResolution = await simulateRead(server, REFLECTOR_STELLAR_DEX_ID, 'resolution');
  const dexXlmAsset = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('Stellar'),
    Address.fromString(XLM_SAC_ID).toScVal(),
  ]);
  const dexPrice = await simulateRead(server, REFLECTOR_STELLAR_DEX_ID, 'lastprice', [dexXlmAsset]);
  console.log(
    `[OK] Reflector Stellar DEX (fallback): ${REFLECTOR_STELLAR_DEX_ID} (decimals=${dexDecimals}, resolution=${dexResolution}, now=${nowSec}, lastprice=${serialize(dexPrice)})`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
