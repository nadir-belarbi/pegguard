import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { fundWithFriendbot, loadOrCreateWallets } from '../src/wallets.js';

describe('packages/chain - wallets', () => {
  it('loads all 6 keypairs directly from provided env without touching disk or Friendbot', async () => {
    const generated = {
      fee: Keypair.random(),
      owner: Keypair.random(),
      keeper: Keypair.random(),
      agent: Keypair.random(),
      merchant: Keypair.random(),
      facilitator: Keypair.random(),
    };
    const fetchSpy = vi.fn<typeof fetch>();
    const nonExistentPath = path.join(
      os.tmpdir(),
      `pegguard-env-only-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
    );

    const loaded = await loadOrCreateWallets({
      walletsFilePath: nonExistentPath,
      fetchFn: fetchSpy,
      env: {
        FEE_SECRET: generated.fee.secret(),
        OWNER_SECRET: generated.owner.secret(),
        KEEPER_SECRET: generated.keeper.secret(),
        AGENT_SECRET: generated.agent.secret(),
        MERCHANT_SECRET: generated.merchant.secret(),
        FACILITATOR_SECRET: generated.facilitator.secret(),
      },
    });

    expect(loaded.fee.publicKey()).toBe(generated.fee.publicKey());
    expect(loaded.owner.publicKey()).toBe(generated.owner.publicKey());
    expect(loaded.keeper.publicKey()).toBe(generated.keeper.publicKey());
    expect(loaded.agent.publicKey()).toBe(generated.agent.publicKey());
    expect(loaded.merchant.publicKey()).toBe(generated.merchant.publicKey());
    expect(loaded.facilitator.publicKey()).toBe(generated.facilitator.publicKey());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fs.existsSync(nonExistentPath)).toBe(false);
  });

  it('generates, funds via Friendbot with 429 exponential backoff, and caches wallets', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pegguard-wallets-test-'));
    const walletsFile = path.join(tmpDir, '.pegguard-wallets.json');

    try {
      let callCount = 0;
      const fetchMock: typeof fetch = vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Response('rate limited', { status: 429 });
        }
        return new Response('{"ok":true}', { status: 200 });
      });

      const firstLoad = await loadOrCreateWallets({
        walletsFilePath: walletsFile,
        env: {},
        fetchFn: fetchMock,
        baseRetryDelayMs: 1,
      });

      // 6 accounts created; first hit 429 once then 200 => 7 total calls
      expect(callCount).toBe(7);
      expect(fs.existsSync(walletsFile)).toBe(true);

      // Second load from cache should not call Friendbot at all
      const fetchNever: typeof fetch = vi.fn(async () => {
        throw new Error('Friendbot should not be called for cached wallets');
      });
      const secondLoad = await loadOrCreateWallets({
        walletsFilePath: walletsFile,
        env: {},
        fetchFn: fetchNever,
        baseRetryDelayMs: 1,
      });

      expect(secondLoad.fee.publicKey()).toBe(firstLoad.fee.publicKey());
      expect(secondLoad.keeper.publicKey()).toBe(firstLoad.keeper.publicKey());
      expect(secondLoad.agent.publicKey()).toBe(firstLoad.agent.publicKey());
      expect(fetchNever).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('throws after exhausting 3 retries on persistent HTTP 429 or 5xx', async () => {
    const kp = Keypair.random();
    let attempts = 0;
    const failingFetch: typeof fetch = vi.fn(async () => {
      attempts += 1;
      return new Response('too many requests', { status: 429 });
    });

    await expect(
      fundWithFriendbot(kp.publicKey(), {
        fetchFn: failingFetch,
        baseRetryDelayMs: 1,
      }),
    ).rejects.toThrow(/Friendbot failed/);
    expect(attempts).toBe(4); // initial attempt + 3 retries
  });
});


import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  ED25519_VERIFIER_ID,
  SPENDING_LIMIT_EXCEEDED_CODE,
  XLM_SAC_ID,
} from '@pegguard/shared';
import {
  computeAuthDigestV1,
  extractContractErrorCode,
  makeSpendingLimitParamsScVal,
  signSmartAccountAuthEntries,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
} from '../src/index.js';

describe('packages/chain - OZ v0.8.0 preimage-v1 signing & error decoding', () => {
  it('computes deterministic auth_digest sensitive to account, payload, and rule IDs', () => {
    const saA = Address.contract(Buffer.alloc(32, 1)).toString();
    const saB = Address.contract(Buffer.alloc(32, 2)).toString();
    const payloadA = Buffer.alloc(32, 0xaa);
    const payloadB = Buffer.alloc(32, 0xbb);

    const d1 = computeAuthDigestV1(saA, payloadA, [1]);
    const d1Repeat = computeAuthDigestV1(saA, payloadA, [1]);
    const dDiffAccount = computeAuthDigestV1(saB, payloadA, [1]);
    const dDiffPayload = computeAuthDigestV1(saA, payloadB, [1]);
    const dDiffRule = computeAuthDigestV1(saA, payloadA, [2]);

    expect(d1.length).toBe(32);
    expect(d1.equals(d1Repeat)).toBe(true);
    expect(d1.equals(dDiffAccount)).toBe(false);
    expect(d1.equals(dDiffPayload)).toBe(false);
    expect(d1.equals(dDiffRule)).toBe(false);
  });

  it('signs both V1 (address) and CAP-71 V2 (addressV2) SorobanAuthorizationEntry structures', async () => {
    const sa = Address.contract(Buffer.alloc(32, 9)).toString();
    const agent = Keypair.random();
    const invocation = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(XLM_SAC_ID).toScAddress(),
          functionName: 'transfer',
          args: [],
        }),
      ),
      subInvocations: [],
    });

    const baseCreds = new xdr.SorobanAddressCredentials({
      address: Address.fromString(sa).toScAddress(),
      nonce: 42n,
      signatureExpirationLedger: 0,
      signature: xdr.ScVal.scvVoid(),
    });

    const entryV1 = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(baseCreds),
      rootInvocation: invocation,
    });
    const entryV2 = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(baseCreds),
      rootInvocation: invocation,
    });

    const [signedV1, signedV2] = await signSmartAccountAuthEntries(
      [entryV1, entryV2],
      sa,
      agent,
      [1],
      999_999,
      'Test SDF Network ; September 2015',
      ED25519_VERIFIER_ID,
    );

    expect(signedV1.credentials.type).toBe('sorobanCredentialsAddress');
    expect(signedV2.credentials.type).toBe('sorobanCredentialsAddressV2');

    if (
      signedV1.credentials.type === 'sorobanCredentialsAddress' &&
      signedV2.credentials.type === 'sorobanCredentialsAddressV2'
    ) {
      expect(signedV1.credentials.address.signatureExpirationLedger).toBe(999_999);
      expect(signedV2.credentials.addressV2.signatureExpirationLedger).toBe(999_999);
      const nativeSigV2 = scValToNative(signedV2.credentials.addressV2.signature) as {
        context_rule_ids: number[];
      };
      expect(nativeSigV2.context_rule_ids).toEqual([1]);
      // CAP-71 V2 binds address in HashIdPreimage, so V1 and V2 signatures must differ
      expect(
        Buffer.from(signedV1.credentials.address.signature.toXDR()).equals(
          Buffer.from(signedV2.credentials.addressV2.signature.toXDR()),
        ),
      ).toBe(false);
    }
  });

  it('encodes SpendingLimitAccountParams and extracts contract error codes #3221 / #3222', () => {
    const scVal = makeSpendingLimitParamsScVal(10_000_000n, 17280);
    expect(scValToNative(scVal)).toEqual({
      period_ledgers: 17280,
      spending_limit: 10_000_000n,
    });

    expect(extractContractErrorCode('HostError: Error(Contract, #3221)')).toBe(
      SPENDING_LIMIT_EXCEEDED_CODE,
    );
    expect(
      extractContractErrorCode([
        {
          type: 'diagnostic',
          topics: ['error', { type: 'contract', code: 3222 }],
          data: ['failing with contract error', 3222],
        },
      ]),
    ).toBe(3222);
    expect(stellarExpertTxUrl('abc')).toBe('https://stellar.expert/explorer/testnet/tx/abc');
    expect(stellarExpertContractUrl('C123')).toBe(
      'https://stellar.expert/explorer/testnet/contract/C123',
    );
  });
});
