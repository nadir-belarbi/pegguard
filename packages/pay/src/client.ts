import dns from 'node:dns';
import { xdr } from '@stellar/stellar-sdk';
import { decodePaymentRequiredHeader } from '@x402/core/http';
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { type ClientStellarSigner } from '@x402/stellar';
import { ExactStellarScheme as ClientExactStellarScheme } from '@x402/stellar/exact/client';
import {
  STELLAR_TESTNET_CAIP2,
  STELLAR_TESTNET_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  XLM_SAC_ID,
  type IChainClient,
  type X402PaymentReceipt,
} from '@pegguard/shared';

dns.setDefaultResultOrder('ipv4first');

export interface PayX402WithSmartAccountOptions {
  endpointUrl: string;
  smartAccountId: string;
  chain: IChainClient;
  rpcUrl?: string;
}

function txExplorerUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export async function payX402WithSmartAccount(
  options: PayX402WithSmartAccountOptions,
): Promise<X402PaymentReceipt> {
  const rpcUrl = options.rpcUrl ?? (options.chain.getRpcUrl() || STELLAR_TESTNET_RPC_URL);
  const defaultPassphrase = options.chain.getNetworkPassphrase() || STELLAR_TESTNET_PASSPHRASE;

  // 1. Verify initial unpaid HTTP 402 Payment Required challenge and extract requirements
  const unpaidRes = await fetch(options.endpointUrl);
  const unpaidHeader =
    unpaidRes.headers.get('payment-required') ?? unpaidRes.headers.get('x-payment-required');
  if (unpaidRes.status !== 402 || !unpaidHeader) {
    const unpaidBody = await unpaidRes.text().catch(() => '');
    throw new Error(
      `Expected HTTP 402 with PAYMENT-REQUIRED header from ${options.endpointUrl}, got HTTP ${unpaidRes.status}: ${unpaidBody.slice(0, 240)}`,
    );
  }

  const paymentRequired = decodePaymentRequiredHeader(unpaidHeader);
  const stellarAccept = paymentRequired.accepts.find(
    (entry) => entry.network === STELLAR_TESTNET_CAIP2 && entry.asset === XLM_SAC_ID,
  );
  if (!stellarAccept) {
    throw new Error(
      `No matching ${STELLAR_TESTNET_CAIP2} XLM payment requirement offered by ${options.endpointUrl}`,
    );
  }

  // 2. Configure smart-account (C...) ClientStellarSigner delegating Soroban auth entry signing to chain
  const smartAccountSigner: ClientStellarSigner = {
    address: options.smartAccountId,
    signAuthEntry: async (authEntryXdr) => ({
      signedAuthEntry: authEntryXdr,
      signerAddress: options.smartAccountId,
    }),
    authorizeEntry: async (entry, _signer, validUntilLedgerSeq, networkPassphrase) => {
      const signedB64 = await options.chain.signAuthEntryForAgent({
        authEntryXdr: entry.toXDR('base64'),
        smartAccountId: options.smartAccountId,
        validUntilLedgerSeq,
        networkPassphrase: networkPassphrase || defaultPassphrase,
      });
      return xdr.SorobanAuthorizationEntry.fromXDR(signedB64, 'base64');
    },
  };

  const client = x402Client.fromConfig({
    schemes: [
      {
        network: STELLAR_TESTNET_CAIP2,
        client: new ClientExactStellarScheme(smartAccountSigner, { url: rpcUrl }),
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

  // 3. Execute real x402 paid request
  const paidRes = await fetchWithPay(options.endpointUrl);
  const bodyText = await paidRes.text();
  const paymentResponseHeader =
    paidRes.headers.get('payment-response') ?? paidRes.headers.get('x-payment-response');

  if (paidRes.status !== 200 || !paymentResponseHeader) {
    const failReqHeader =
      paidRes.headers.get('payment-required') ?? paidRes.headers.get('x-payment-required');
    const decodedError = failReqHeader
      ? Buffer.from(failReqHeader, 'base64').toString('utf8')
      : bodyText;
    throw new Error(`x402 paid fetch failed with HTTP ${paidRes.status}: ${decodedError}`);
  }

  const settleInfo = decodePaymentResponseHeader(paymentResponseHeader);
  if (!settleInfo.success || !settleInfo.transaction) {
    throw new Error(`x402 settlement response did not succeed: ${JSON.stringify(settleInfo)}`);
  }

  let parsedBody: unknown = bodyText;
  try {
    parsedBody = JSON.parse(bodyText) as unknown;
  } catch (err: unknown) {
    void err;
  }

  const detectedFacilitatorMode =
    parsedBody &&
    typeof parsedBody === 'object' &&
    (parsedBody as Record<string, unknown>).facilitatorMode === 'remote'
      ? 'remote'
      : 'in-process';

  const paidStroops = BigInt(settleInfo.amount ?? stellarAccept.amount);

  return {
    httpStatus: paidRes.status,
    endpoint: options.endpointUrl,
    paidStroops,
    txHash: settleInfo.transaction,
    explorerUrl: txExplorerUrl(settleInfo.transaction),
    payer: settleInfo.payer ?? options.smartAccountId,
    payTo: stellarAccept.payTo,
    facilitatorMode: detectedFacilitatorMode,
    responseBody: parsedBody,
  };
}
