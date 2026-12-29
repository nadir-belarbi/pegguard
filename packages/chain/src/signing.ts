import {
  Address,
  Keypair,
  authorizeEntry,
  hash,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { ED25519_VERIFIER_ID, STELLAR_TESTNET_PASSPHRASE } from '@pegguard/shared';

export function makeExternalEd25519Signer(
  keypair: Keypair,
  verifierId: string = ED25519_VERIFIER_ID,
): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('External'),
    Address.fromString(verifierId).toScVal(),
    xdr.ScVal.scvBytes(keypair.rawPublicKey()),
  ]);
}

/**
 * Computes the OpenZeppelin stellar-contracts v0.8.0 `preimage-v1` digest:
 *   sha256(AuthDigestPreimage { account, context_rule_ids, signature_payload }.toXDR())
 * Note: Soroban struct XDR encodes map keys in alphabetical order.
 */
export function computeAuthDigestV1(
  smartAccountId: string,
  signaturePayload32: Buffer,
  contextRuleIds: number[],
): Buffer {
  if (signaturePayload32.length !== 32) {
    throw new Error(
      `signaturePayload32 must be 32 bytes, received ${signaturePayload32.length}`,
    );
  }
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

export function getAuthEntryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const creds = entry.credentials;
  if (creds.type === 'sorobanCredentialsAddress') {
    return Address.fromScAddress(creds.address.address).toString();
  }
  if (creds.type === 'sorobanCredentialsAddressV2') {
    return Address.fromScAddress(creds.addressV2.address).toString();
  }
  return null;
}

export function countInvocationContexts(inv: xdr.SorobanAuthorizedInvocation): number {
  return 1 + inv.subInvocations.reduce((sum, sub) => sum + countInvocationContexts(sub), 0);
}

export async function signSmartAccountAuthEntries(
  authEntries: xdr.SorobanAuthorizationEntry[],
  smartAccountId: string,
  signerKeypair: Keypair,
  contextRuleIds: number[],
  expirationLedger: number,
  networkPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
  verifierId: string = ED25519_VERIFIER_ID,
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const signerScVal = makeExternalEd25519Signer(signerKeypair, verifierId);

  return Promise.all(
    authEntries.map(async (entry) => {
      const addr = getAuthEntryAddress(entry);
      if (addr !== smartAccountId) {
        return entry;
      }
      const neededContexts = countInvocationContexts(entry.rootInvocation);
      const effectiveRuleIds =
        contextRuleIds.length === 1 && neededContexts > 1
          ? Array<number>(neededContexts).fill(contextRuleIds[0])
          : contextRuleIds;

      return authorizeEntry(
        entry,
        async (_preimage, payload) => {
          const authDigest = computeAuthDigestV1(
            smartAccountId,
            Buffer.from(payload),
            effectiveRuleIds,
          );
          const rawSig = Buffer.from(signerKeypair.sign(authDigest));
          const authPayload = makeAuthPayloadScVal(signerScVal, rawSig, effectiveRuleIds);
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
