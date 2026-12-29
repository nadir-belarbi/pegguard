import dns from 'node:dns';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import express from 'express';
import {
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  humanizeEvents,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { Network } from '@x402/core/types';
import { x402Facilitator } from '@x402/core/facilitator';
import {
  HTTPFacilitatorClient,
  x402ResourceServer,
  type FacilitatorClient,
} from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as FacilitatorExactStellarScheme } from '@x402/stellar/exact/facilitator';
import { ExactStellarScheme as ServerExactStellarScheme } from '@x402/stellar/exact/server';
import {
  AGENT_RULE_ID,
  REFLECTOR_CEX_DEX_ID,
  SPENDING_LIMIT_POLICY_ID,
  STELLAR_TESTNET_CAIP2,
  STELLAR_TESTNET_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  USD_UNIT_SCALE,
  XLM_SAC_ID,
  type TestnetProofArtifact,
} from '@pegguard/shared';
import { renderDashboardHtml } from './ui.js';

dns.setDefaultResultOrder('ipv4first');

export const DEFAULT_X402_PRICE_STROOPS = '1000000'; // 0.1 XLM

export interface PegGuardX402ServerOptions {
  /** Port to listen on (0 for ephemeral available port, default: 0) */
  port?: number;
  /** Host address to bind (default: '127.0.0.1') */
  host?: string;
  /** Price in stroops for GET /api/intel (default: '1000000' = 0.1 XLM) */
  priceStroops?: string;
  /** Recipient Stellar public key (G... or C...) for x402 payments */
  merchantPublicKey?: string;
  /** Facilitator Ed25519 secret key for in-process settlement (ephemeral random key if omitted) */
  facilitatorSecret?: string;
  /** Remote facilitator base URL; if set, uses HTTPFacilitatorClient instead of in-process facilitator */
  facilitatorUrl?: string;
  /** Upstream Soroban RPC URL (default: STELLAR_TESTNET_RPC_URL) */
  rpcUrl?: string;
  /** Path to docs/TESTNET_PROOF.json (default: <cwd>/docs/TESTNET_PROOF.json) */
  proofFilePath?: string;
  /** Optional smartAccountId override for GET /api/live-state */
  smartAccountId?: string;
}

export interface PegGuardX402ServerHandle {
  url: string;
  port: number;
  facilitatorMode: 'in-process' | 'remote';
  close: () => Promise<void>;
}

/**
 * Strips ONLY `(contractId === policyContractId && topics[0] === 'spending_limit_enforced')`
 * diagnostic events from Soroban `simulateTransaction` JSON-RPC responses so that unmodified
 * `@x402/stellar` `ExactStellarScheme` validates single-transfer invariants while preserving
 * all token transfer and contract events untouched.
 */
export function filterPolicyEventsFromSimulateRpc(
  rawJson: unknown,
  policyContractId: string = SPENDING_LIMIT_POLICY_ID,
): unknown {
  if (!rawJson || typeof rawJson !== 'object') {
    return rawJson;
  }
  const obj = rawJson as Record<string, unknown>;
  const result = obj.result;
  if (!result || typeof result !== 'object') {
    return rawJson;
  }
  const resObj = result as Record<string, unknown>;
  if (!Array.isArray(resObj.events)) {
    return rawJson;
  }

  const filteredEvents = (resObj.events as unknown[]).filter((b64) => {
    if (typeof b64 !== 'string') {
      return true;
    }
    try {
      const [ev] = humanizeEvents([xdr.DiagnosticEvent.fromXDR(b64, 'base64')]);
      const isPolicyEnforced =
        ev?.type === 'contract' &&
        ev.contractId === policyContractId &&
        Array.isArray(ev.topics) &&
        ev.topics[0] === 'spending_limit_enforced';
      return !isPolicyEnforced;
    } catch (err: unknown) {
      void err;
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

export async function startPolicyAwareRpcAdapter(upstreamRpcUrl: string): Promise<{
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

  const srv = await new Promise<Server>((resolve, reject) => {
    const s = rpcApp.listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    throw new Error('Failed to bind policy-aware RPC adapter');
  }
  return {
    url: `http://127.0.0.1:${addr.port}/rpc`,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

function readProofArtifact(proofFilePath: string): TestnetProofArtifact | null {
  if (!fs.existsSync(proofFilePath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(proofFilePath, 'utf8');
    return JSON.parse(raw) as TestnetProofArtifact;
  } catch (err: unknown) {
    void err;
    return null;
  }
}

function formatUsd14Simple(usd14: bigint): string {
  const negative = usd14 < 0n;
  const abs = negative ? -usd14 : usd14;
  const whole = abs / USD_UNIT_SCALE;
  const frac6 = ((abs % USD_UNIT_SCALE) / 100_000_000n).toString().padStart(6, '0');
  return `${negative ? '-' : ''}$${whole.toString()}.${frac6}`;
}

async function simulateReadNative(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<unknown> {
  const dummy = Keypair.random();
  const account = {
    accountId: () => dummy.publicKey(),
    sequenceNumber: () => '0',
    incrementSequenceNumber: () => undefined,
  };
  const tx = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    return null;
  }
  return scValToNative(sim.result.retval);
}

export async function startPegGuardX402Server(
  options: PegGuardX402ServerOptions = {},
): Promise<PegGuardX402ServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;
  const priceStroops = options.priceStroops ?? DEFAULT_X402_PRICE_STROOPS;
  const rpcUrl = options.rpcUrl ?? STELLAR_TESTNET_RPC_URL;
  const proofFilePath =
    options.proofFilePath ?? path.resolve(process.cwd(), 'docs/TESTNET_PROOF.json');

  const initialProof = readProofArtifact(proofFilePath);
  const merchantPublicKey =
    options.merchantPublicKey?.trim() ||
    initialProof?.publicKeys.merchant ||
    Keypair.random().publicKey();

  let rpcAdapter: { url: string; close: () => Promise<void> } | null = null;
  let facilitatorMode: 'in-process' | 'remote';
  let facilitatorClient: FacilitatorClient;

  if (options.facilitatorUrl && options.facilitatorUrl.trim().length > 0) {
    facilitatorMode = 'remote';
    facilitatorClient = new HTTPFacilitatorClient({
      url: options.facilitatorUrl.trim(),
      timeoutMs: 25_000,
    });
  } else {
    facilitatorMode = 'in-process';
    rpcAdapter = await startPolicyAwareRpcAdapter(rpcUrl);
    const facilitatorSecret = options.facilitatorSecret?.trim() || Keypair.random().secret();
    const facilitatorSigner = createEd25519Signer(facilitatorSecret, STELLAR_TESTNET_CAIP2);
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

    facilitatorClient = {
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
  }

  try {
    const resourceServer = new x402ResourceServer(facilitatorClient).register(
      STELLAR_TESTNET_CAIP2,
      new ServerExactStellarScheme(),
    );

    const app = express();

    app.get('/', (_req, res) => {
      const proof = readProofArtifact(proofFilePath);
      res.status(200).type('html').send(renderDashboardHtml(proof));
    });

    app.get('/api/proof', (_req, res) => {
      const proof = readProofArtifact(proofFilePath);
      if (!proof) {
        res.status(404).json({ error: 'Run npm run demo first' });
        return;
      }
      res.status(200).json(proof);
    });

    app.get('/api/health', (_req, res) => {
      res.status(200).json({
        ok: true,
        network: STELLAR_TESTNET_CAIP2,
      });
    });

    app.get('/api/live-state', async (_req, res) => {
      const proof = readProofArtifact(proofFilePath);
      const targetSmartAccountId = options.smartAccountId ?? proof?.contracts.smartAccountId;
      if (!targetSmartAccountId) {
        res.status(200).json({
          available: false,
          network: STELLAR_TESTNET_CAIP2,
          reason: 'Run npm run demo first to deploy a smart account.',
        });
        return;
      }

      try {
        const rpcServer = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
        const [balRaw, limitRaw, priceRaw] = await Promise.all([
          simulateReadNative(rpcServer, XLM_SAC_ID, 'balance', [
            Address.fromString(targetSmartAccountId).toScVal(),
          ]),
          simulateReadNative(rpcServer, SPENDING_LIMIT_POLICY_ID, 'get_spending_limit_data', [
            xdr.ScVal.scvU32(AGENT_RULE_ID),
            Address.fromString(targetSmartAccountId).toScVal(),
          ]),
          simulateReadNative(rpcServer, REFLECTOR_CEX_DEX_ID, 'lastprice', [
            xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')]),
          ]),
        ]);

        const limitRecord =
          limitRaw && typeof limitRaw === 'object'
            ? (limitRaw as Record<string, unknown>)
            : null;
        const priceRecord =
          priceRaw && typeof priceRaw === 'object'
            ? (priceRaw as Record<string, unknown>)
            : null;
        const priceUsd14 =
          priceRecord && priceRecord.price !== undefined
            ? BigInt(priceRecord.price as bigint | string | number)
            : null;

        res.status(200).json({
          available: true,
          network: STELLAR_TESTNET_CAIP2,
          smartAccountId: targetSmartAccountId,
          xlmBalanceStroops:
            balRaw !== null && balRaw !== undefined
              ? BigInt(balRaw as bigint | string | number).toString()
              : '0',
          spendingLimitStroops:
            limitRecord && limitRecord.spending_limit !== undefined
              ? BigInt(limitRecord.spending_limit as bigint | string | number).toString()
              : '0',
          cachedTotalSpentStroops:
            limitRecord && limitRecord.cached_total_spent !== undefined
              ? BigInt(limitRecord.cached_total_spent as bigint | string | number).toString()
              : '0',
          periodLedgers:
            limitRecord && limitRecord.period_ledgers !== undefined
              ? Number(limitRecord.period_ledgers)
              : 0,
          liveXlmUsdPrice14: priceUsd14 !== null ? priceUsd14.toString() : null,
          liveXlmUsdFormatted: priceUsd14 !== null ? formatUsd14Simple(priceUsd14) : null,
          fetchedAtIso: new Date().toISOString(),
        });
      } catch (err: unknown) {
        res.status(502).json({
          available: false,
          network: STELLAR_TESTNET_CAIP2,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    });

    app.use(
      paymentMiddleware(
        {
          'GET /api/intel': {
            accepts: {
              scheme: 'exact',
              network: STELLAR_TESTNET_CAIP2,
              payTo: merchantPublicKey,
              price: {
                asset: XLM_SAC_ID,
                amount: priceStroops,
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
      res.status(200).json({
        ok: true,
        network: STELLAR_TESTNET_CAIP2,
        facilitatorMode,
        signal: 'XLM/USD within PegGuard smart-account USD budget guardrail',
        paidStroops: priceStroops,
        payTo: merchantPublicKey,
        timestampIso: new Date().toISOString(),
      });
    });

    const httpServer = await new Promise<Server>((resolve, reject) => {
      const srv = app.listen(requestedPort, host, () => resolve(srv));
      srv.once('error', reject);
    });

    const addrInfo = httpServer.address();
    if (!addrInfo || typeof addrInfo === 'string') {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      throw new Error('Failed to resolve bound PegGuard server port');
    }

    const boundPort = addrInfo.port;
    const baseUrl = `http://${host}:${boundPort}`;

    return {
      url: baseUrl,
      port: boundPort,
      facilitatorMode,
      close: async () => {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
        if (rpcAdapter) {
          await rpcAdapter.close();
        }
      },
    };
  } catch (err: unknown) {
    if (rpcAdapter) {
      await rpcAdapter.close();
    }
    throw err;
  }
}
