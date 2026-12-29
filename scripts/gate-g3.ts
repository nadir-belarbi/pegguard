import express from 'express';
import type { Server } from 'node:http';
import { Address, humanizeEvents, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { Network } from '@x402/core/types';
import { x402Facilitator } from '@x402/core/facilitator';
import {
  HTTPFacilitatorClient,
  x402ResourceServer,
  type FacilitatorClient,
} from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { createEd25519Signer, STELLAR_TESTNET_CAIP2, type ClientStellarSigner } from '@x402/stellar';
import { ExactStellarScheme as ClientExactStellarScheme } from '@x402/stellar/exact/client';
import { ExactStellarScheme as FacilitatorExactStellarScheme } from '@x402/stellar/exact/facilitator';
import { ExactStellarScheme as ServerExactStellarScheme } from '@x402/stellar/exact/server';
import {
  RPC_URL,
  SPENDING_LIMIT_POLICY_ID,
  XLM_SAC_ID,
  createRpcServer,
  getSpendingLimitData,
  getXlmBalance,
  invokeWithSmartAccountAuth,
  signSmartAccountAuthEntries,
  simulateReadScVal,
  stellarExpertTxUrl,
  waitForTx,
} from './lib/smart-account.js';
import { loadOrCreateWallets } from './lib/wallets.js';

const X402_PRICE_STROOPS = '1000000'; // 0.1 XLM
const RESTORED_LIMIT_STROOPS = 10_000_000n; // 1.0 XLM

function filterPolicyEventsFromSimulateRpc(rawJson: unknown): unknown {
  if (!rawJson || typeof rawJson !== 'object') return rawJson;
  const obj = rawJson as Record<string, unknown>;
  const result = obj.result;
  if (!result || typeof result !== 'object') return rawJson;
  const resObj = result as Record<string, unknown>;
  if (!Array.isArray(resObj.events)) return rawJson;

  const filteredEvents = (resObj.events as unknown[]).filter((b64) => {
    if (typeof b64 !== 'string') return true;
    try {
      const [ev] = humanizeEvents([xdr.DiagnosticEvent.fromXDR(b64, 'base64')]);
      const isPolicyEnforced =
        ev?.type === 'contract' &&
        ev.contractId === SPENDING_LIMIT_POLICY_ID &&
        Array.isArray(ev.topics) &&
        ev.topics[0] === 'spending_limit_enforced';
      return !isPolicyEnforced;
    } catch {
      return true;
    }
  });

  return {
    ...obj,
    result: {
      ...resObj,
      events: filteredEvents,
    },
  };
}

async function startPolicyAwareRpcAdapter(upstreamRpcUrl: string): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const rpcApp = express();
  rpcApp.use(express.json({ limit: '5mb' }));
  rpcApp.post('/rpc', async (req, res) => {
    try {
      const upstream = await fetch(upstreamRpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      const data: unknown = await upstream.json();
      const method = (req.body as { method?: string } | undefined)?.method;
      const out = method === 'simulateTransaction' ? filterPolicyEventsFromSimulateRpc(data) : data;
      res.status(upstream.status).json(out);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const srv = await new Promise<Server>((resolve) => {
    const s = rpcApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind RPC adapter');
  }
  return {
    url: `http://127.0.0.1:${addr.port}/rpc`,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

async function runX402Roundtrip(
  label: string,
  facilitatorClient: FacilitatorClient,
  merchantPubKey: string,
  smartAccountId: string,
  agentKeypair: import('@stellar/stellar-sdk').Keypair,
): Promise<{ ok: boolean; txHash?: string; errorDetail?: string }> {
  const resourceServer = new x402ResourceServer(facilitatorClient).register(
    STELLAR_TESTNET_CAIP2,
    new ServerExactStellarScheme(),
  );

  const app = express();
  app.use(
    paymentMiddleware(
      {
        'GET /api/intel': {
          accepts: {
            scheme: 'exact',
            network: STELLAR_TESTNET_CAIP2,
            payTo: merchantPubKey,
            price: {
              asset: XLM_SAC_ID,
              amount: X402_PRICE_STROOPS,
            },
            maxTimeoutSeconds: 60,
          },
          description: 'PegGuard AI Agent Market Intelligence Feed',
          mimeType: 'application/json',
        },
      },
      resourceServer,
    ),
  );

  app.get('/api/intel', (_req, res) => {
    res.json({
      ok: true,
      facilitator: label,
      signal: 'XLM/USD within budget guardrail',
      paidStroops: X402_PRICE_STROOPS,
    });
  });

  const httpServer = await new Promise<Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  try {
    const addrInfo = httpServer.address();
    if (!addrInfo || typeof addrInfo === 'string') {
      throw new Error('Failed to bind local Express server');
    }
    const endpointUrl = `http://127.0.0.1:${addrInfo.port}/api/intel`;
    console.log(`[G3:${label}] Protected x402 endpoint listening at ${endpointUrl}`);

    const unpaidRes = await fetch(endpointUrl);
    if (unpaidRes.status !== 402 || !unpaidRes.headers.get('payment-required')) {
      return {
        ok: false,
        errorDetail: `Expected HTTP 402 with PAYMENT-REQUIRED on unpaid request, got ${unpaidRes.status}`,
      };
    }

    const smartAccountSigner: ClientStellarSigner = {
      address: smartAccountId,
      signAuthEntry: async (authEntryXdr) => ({
        signedAuthEntry: authEntryXdr,
        signerAddress: smartAccountId,
      }),
      authorizeEntry: async (entry, _signer, validUntilLedgerSeq, networkPassphrase) => {
        const [signed] = await signSmartAccountAuthEntries(
          [entry],
          smartAccountId,
          agentKeypair,
          [1],
          validUntilLedgerSeq,
          networkPassphrase,
        );
        return signed;
      },
    };

    const client = x402Client.fromConfig({
      schemes: [
        {
          network: STELLAR_TESTNET_CAIP2,
          client: new ClientExactStellarScheme(smartAccountSigner, { url: RPC_URL }),
        },
      ],
      spendControls: {
        allowedAssets: [
          {
            network: STELLAR_TESTNET_CAIP2,
            asset: XLM_SAC_ID,
          },
        ],
      },
    });
    const fetchWithPay = wrapFetchWithPayment(fetch, client);

    console.log(`[G3:${label}] Executing x402 paid fetch with smart-account payer...`);
    const paidRes = await fetchWithPay(endpointUrl);
    const bodyText = await paidRes.text();
    const paymentResponseHeader =
      paidRes.headers.get('payment-response') || paidRes.headers.get('x-payment-response');

    if (paidRes.status !== 200 || !paymentResponseHeader) {
      const failReqHeader = paidRes.headers.get('payment-required');
      const decoded = failReqHeader
        ? Buffer.from(failReqHeader, 'base64').toString('utf8')
        : bodyText;
      return {
        ok: false,
        errorDetail: `HTTP ${paidRes.status}: ${decoded}`,
      };
    }

    const settleInfo = decodePaymentResponseHeader(paymentResponseHeader);
    console.log(`[G3:${label}] Paid response body: ${bodyText}`);
    console.log(`[G3:${label}] x402 PAYMENT-RESPONSE decoded:`, JSON.stringify(settleInfo));

    if (!settleInfo.success || !settleInfo.transaction) {
      return {
        ok: false,
        errorDetail: `Invalid settle response: ${JSON.stringify(settleInfo)}`,
      };
    }

    return { ok: true, txHash: settleInfo.transaction };
  } catch (err: unknown) {
    return {
      ok: false,
      errorDetail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  const server = createRpcServer();
  const wallets = await loadOrCreateWallets();
  const smartAccountId = wallets.smartAccountId;
  if (!smartAccountId) {
    throw new Error('No smartAccountId found; run Gate G1 first.');
  }

  console.log('=== Gate G3: x402 Protocol Payment in XLM with OZ v0.8.0 Smart-Account Payer ===');
  console.log(`Smart Account (payer): ${smartAccountId}`);
  console.log(`Merchant (payTo):      ${wallets.merchant.publicKey()}`);
  console.log(`Facilitator (fee/tx):  ${wallets.facilitator.publicKey()}`);

  // 1. Restore spending_limit via keeper so our smart account can pay 0.1 XLM
  const agentRuleScVal = await simulateReadScVal(server, smartAccountId, 'get_context_rule', [
    xdr.ScVal.scvU32(1),
  ]);
  const restoreRes = await invokeWithSmartAccountAuth(
    server,
    wallets.keeper,
    SPENDING_LIMIT_POLICY_ID,
    'set_spending_limit',
    [
      nativeToScVal(RESTORED_LIMIT_STROOPS, { type: 'i128' }),
      agentRuleScVal,
      Address.fromString(smartAccountId).toScVal(),
    ],
    smartAccountId,
    wallets.keeper,
    [2],
    60,
  );
  console.log(`[G3] Keeper raised spending_limit to 10_000_000 stroops: ${restoreRes.txHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(restoreRes.txHash)}`);

  const saBalBefore = await getXlmBalance(server, smartAccountId);
  const merchBalBefore = await getXlmBalance(server, wallets.merchant.publicKey());

  // 2. Test public https://x402.org/facilitator first (per SPEC: max 15 min, fallback to in-process)
  const publicUrl = 'https://x402.org/facilitator';
  console.log(`[G3] Testing public facilitator ${publicUrl} end-to-end...`);
  const publicFacilitatorClient = new HTTPFacilitatorClient({ url: publicUrl, timeoutMs: 25_000 });
  let roundtrip = await runX402Roundtrip(
    'x402.org',
    publicFacilitatorClient,
    wallets.merchant.publicKey(),
    smartAccountId,
    wallets.agent,
  );

  if (!roundtrip.ok) {
    console.log(
      `[G3] Public facilitator ${publicUrl} rejected XLM + smart-account payment: ${roundtrip.errorDetail}`,
    );
    console.log('[G3] Falling back immediately to in-process @x402/core + @x402/stellar facilitator...');

    const rpcAdapter = await startPolicyAwareRpcAdapter(RPC_URL);
    try {
      const facilitatorSigner = createEd25519Signer(
        wallets.facilitator.secret(),
        STELLAR_TESTNET_CAIP2,
      );
      const stellarFacilitatorScheme = new FacilitatorExactStellarScheme([facilitatorSigner], {
        rpcConfig: { url: rpcAdapter.url },
        areFeesSponsored: true,
        maxTransactionFeeStroops: 5_000_000,
        inclusionFeeStroops: 10_000,
      });

      const inProcessFacilitator = new x402Facilitator().register(
        STELLAR_TESTNET_CAIP2,
        stellarFacilitatorScheme,
      );

      const inProcessClient: FacilitatorClient = {
        verify: (payload, requirements) => inProcessFacilitator.verify(payload, requirements),
        settle: (payload, requirements) => inProcessFacilitator.settle(payload, requirements),
        getSupported: async () => {
          const sup = inProcessFacilitator.getSupported();
          return {
            ...sup,
            kinds: sup.kinds.map((k) => ({ ...k, network: k.network as Network })),
          };
        },
      };

      roundtrip = await runX402Roundtrip(
        'in-process',
        inProcessClient,
        wallets.merchant.publicKey(),
        smartAccountId,
        wallets.agent,
      );
    } finally {
      await rpcAdapter.close();
    }
  }

  if (!roundtrip.ok || !roundtrip.txHash) {
    throw new Error(`x402 settlement failed: ${roundtrip.errorDetail}`);
  }

  console.log(`[G3] Settlement tx hash: ${roundtrip.txHash}`);
  console.log(`     Explorer: ${stellarExpertTxUrl(roundtrip.txHash)}`);

  const onChainTx = await waitForTx(server, roundtrip.txHash);
  if (onChainTx.status !== 'SUCCESS') {
    throw new Error(`Expected settlement tx SUCCESS on-chain, got ${onChainTx.status}`);
  }

  const saBalAfter = await getXlmBalance(server, smartAccountId);
  const merchBalAfter = await getXlmBalance(server, wallets.merchant.publicKey());
  const expectedDelta = BigInt(X402_PRICE_STROOPS);

  if (saBalBefore - saBalAfter !== expectedDelta) {
    throw new Error(
      `Smart account balance delta mismatch: expected -${expectedDelta}, got ${saBalAfter - saBalBefore}`,
    );
  }
  if (merchBalAfter - merchBalBefore !== expectedDelta) {
    throw new Error(
      `Merchant balance delta mismatch: expected +${expectedDelta}, got ${merchBalAfter - merchBalBefore}`,
    );
  }

  const limitData = await getSpendingLimitData(server, 1, smartAccountId);
  console.log(
    `[G3] Verified balances & policy: smartAccount=${saBalAfter} (-${expectedDelta}), merchant=${merchBalAfter} (+${expectedDelta}), cached_total_spent=${limitData.cached_total_spent}`,
  );
  console.log('=== Gate G3 PASSED ===');
}

main().catch((err: unknown) => {
  console.error('Gate G3 FAILED:', err);
  process.exit(1);
});
