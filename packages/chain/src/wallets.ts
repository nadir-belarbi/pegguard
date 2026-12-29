import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { STELLAR_FRIENDBOT_URL } from '@pegguard/shared';

export interface LoadedWallets {
  fee: Keypair;
  owner: Keypair;
  keeper: Keypair;
  agent: Keypair;
  merchant: Keypair;
  facilitator: Keypair;
}

interface StoredWalletsJson {
  FEE_SECRET: string;
  OWNER_SECRET: string;
  KEEPER_SECRET: string;
  AGENT_SECRET: string;
  MERCHANT_SECRET: string;
  FACILITATOR_SECRET: string;
}

export interface FundFriendbotOptions {
  friendbotUrl?: string;
  fetchFn?: typeof fetch;
  maxRetries?: number;
  baseRetryDelayMs?: number;
}

export interface LoadWalletsOptions extends FundFriendbotOptions {
  walletsFilePath?: string;
  env?: NodeJS.ProcessEnv;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fundWithFriendbot(
  publicKey: string,
  options: FundFriendbotOptions = {},
): Promise<void> {
  const friendbotUrl =
    options.friendbotUrl ?? process.env.STELLAR_FRIENDBOT_URL ?? STELLAR_FRIENDBOT_URL;
  const fetchImpl = options.fetchFn ?? fetch;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseRetryDelayMs ?? 2000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetchImpl(`${friendbotUrl}?addr=${encodeURIComponent(publicKey)}`);
    if (res.ok) {
      return;
    }
    const text = await res.text().catch(() => '');
    if (res.status === 400 && text.includes('op_already_exists')) {
      return;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const delayMs = baseDelayMs * Math.pow(2, attempt);
      await sleep(delayMs);
      continue;
    }
    throw new Error(
      `Friendbot failed for ${publicKey}: HTTP ${res.status} ${text.slice(0, 200)}`,
    );
  }
}

export async function loadOrCreateWallets(
  options: LoadWalletsOptions = {},
): Promise<LoadedWallets> {
  const env = options.env ?? process.env;
  const walletsPath =
    options.walletsFilePath ?? path.resolve(process.cwd(), '.pegguard-wallets.json');

  const envKeys = {
    FEE_SECRET: env.FEE_SECRET?.trim() || '',
    OWNER_SECRET: env.OWNER_SECRET?.trim() || '',
    KEEPER_SECRET: env.KEEPER_SECRET?.trim() || '',
    AGENT_SECRET: env.AGENT_SECRET?.trim() || '',
    MERCHANT_SECRET: env.MERCHANT_SECRET?.trim() || '',
    FACILITATOR_SECRET: env.FACILITATOR_SECRET?.trim() || '',
  };

  if (Object.values(envKeys).every((v) => v.length > 0)) {
    return {
      fee: Keypair.fromSecret(envKeys.FEE_SECRET),
      owner: Keypair.fromSecret(envKeys.OWNER_SECRET),
      keeper: Keypair.fromSecret(envKeys.KEEPER_SECRET),
      agent: Keypair.fromSecret(envKeys.AGENT_SECRET),
      merchant: Keypair.fromSecret(envKeys.MERCHANT_SECRET),
      facilitator: Keypair.fromSecret(envKeys.FACILITATOR_SECRET),
    };
  }

  let stored: Partial<StoredWalletsJson> = {};
  if (fs.existsSync(walletsPath)) {
    stored = JSON.parse(fs.readFileSync(walletsPath, 'utf8')) as Partial<StoredWalletsJson>;
  }

  const pickOrGenerate = (
    envVal: string,
    storedVal: string | undefined,
  ): { keypair: Keypair; created: boolean } => {
    if (envVal) return { keypair: Keypair.fromSecret(envVal), created: false };
    if (storedVal) return { keypair: Keypair.fromSecret(storedVal), created: false };
    return { keypair: Keypair.random(), created: true };
  };

  const entries = {
    fee: pickOrGenerate(envKeys.FEE_SECRET, stored.FEE_SECRET),
    owner: pickOrGenerate(envKeys.OWNER_SECRET, stored.OWNER_SECRET),
    keeper: pickOrGenerate(envKeys.KEEPER_SECRET, stored.KEEPER_SECRET),
    agent: pickOrGenerate(envKeys.AGENT_SECRET, stored.AGENT_SECRET),
    merchant: pickOrGenerate(envKeys.MERCHANT_SECRET, stored.MERCHANT_SECRET),
    facilitator: pickOrGenerate(envKeys.FACILITATOR_SECRET, stored.FACILITATOR_SECRET),
  };

  for (const [role, entry] of Object.entries(entries)) {
    if (entry.created) {
      const pub = entry.keypair.publicKey();
      console.log(`[chain:wallets] Funding new Testnet ${role} account ${pub} via Friendbot...`);
      await fundWithFriendbot(pub, options);
    }
  }

  const anyCreated = Object.values(entries).some((e) => e.created);
  if (anyCreated || !fs.existsSync(walletsPath)) {
    const out: StoredWalletsJson = {
      FEE_SECRET: entries.fee.keypair.secret(),
      OWNER_SECRET: entries.owner.keypair.secret(),
      KEEPER_SECRET: entries.keeper.keypair.secret(),
      AGENT_SECRET: entries.agent.keypair.secret(),
      MERCHANT_SECRET: entries.merchant.keypair.secret(),
      FACILITATOR_SECRET: entries.facilitator.keypair.secret(),
    };
    fs.mkdirSync(path.dirname(walletsPath), { recursive: true });
    fs.writeFileSync(walletsPath, JSON.stringify(out, null, 2), 'utf8');
  }

  return {
    fee: entries.fee.keypair,
    owner: entries.owner.keypair,
    keeper: entries.keeper.keypair,
    agent: entries.agent.keypair,
    merchant: entries.merchant.keypair,
    facilitator: entries.facilitator.keypair,
  };
}
