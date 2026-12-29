import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';

export interface PegGuardWallets {
  fee: Keypair;
  owner: Keypair;
  keeper: Keypair;
  agent: Keypair;
  merchant: Keypair;
  facilitator: Keypair;
  smartAccountId?: string;
}

interface StoredWalletsFile {
  FEE_SECRET: string;
  OWNER_SECRET: string;
  KEEPER_SECRET: string;
  AGENT_SECRET: string;
  MERCHANT_SECRET: string;
  FACILITATOR_SECRET: string;
  SMART_ACCOUNT_ID?: string;
}

const WALLETS_PATH = path.resolve(process.cwd(), '.pegguard-wallets.json');
const FRIENDBOT_URL = process.env.STELLAR_FRIENDBOT_URL || 'https://friendbot.stellar.org';

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const maxRetries = 3;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
    if (res.ok) {
      return;
    }
    const text = await res.text().catch(() => '');
    if (res.status === 400 && text.includes('op_already_exists')) {
      return;
    }
    if (res.status === 429 && attempt < maxRetries) {
      const delayMs = 2000 * Math.pow(2, attempt);
      await sleep(delayMs);
      continue;
    }
    if (attempt < maxRetries && res.status >= 500) {
      const delayMs = 2000 * Math.pow(2, attempt);
      await sleep(delayMs);
      continue;
    }
    throw new Error(`Friendbot failed for ${publicKey}: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
}

export async function loadOrCreateWallets(): Promise<PegGuardWallets> {
  const envKeys = {
    FEE_SECRET: process.env.FEE_SECRET?.trim() || '',
    OWNER_SECRET: process.env.OWNER_SECRET?.trim() || '',
    KEEPER_SECRET: process.env.KEEPER_SECRET?.trim() || '',
    AGENT_SECRET: process.env.AGENT_SECRET?.trim() || '',
    MERCHANT_SECRET: process.env.MERCHANT_SECRET?.trim() || '',
    FACILITATOR_SECRET: process.env.FACILITATOR_SECRET?.trim() || '',
  };

  const allEnvPresent = Object.values(envKeys).every((v) => v.length > 0);
  if (allEnvPresent) {
    return {
      fee: Keypair.fromSecret(envKeys.FEE_SECRET),
      owner: Keypair.fromSecret(envKeys.OWNER_SECRET),
      keeper: Keypair.fromSecret(envKeys.KEEPER_SECRET),
      agent: Keypair.fromSecret(envKeys.AGENT_SECRET),
      merchant: Keypair.fromSecret(envKeys.MERCHANT_SECRET),
      facilitator: Keypair.fromSecret(envKeys.FACILITATOR_SECRET),
      smartAccountId: process.env.SMART_ACCOUNT_ID?.trim() || undefined,
    };
  }

  let stored: Partial<StoredWalletsFile> = {};
  if (fs.existsSync(WALLETS_PATH)) {
    stored = JSON.parse(fs.readFileSync(WALLETS_PATH, 'utf8')) as Partial<StoredWalletsFile>;
  }

  const pickOrGen = (
    envVal: string,
    storedVal: string | undefined,
  ): { keypair: Keypair; created: boolean } => {
    if (envVal) return { keypair: Keypair.fromSecret(envVal), created: false };
    if (storedVal) return { keypair: Keypair.fromSecret(storedVal), created: false };
    return { keypair: Keypair.random(), created: true };
  };

  const entries = {
    fee: pickOrGen(envKeys.FEE_SECRET, stored.FEE_SECRET),
    owner: pickOrGen(envKeys.OWNER_SECRET, stored.OWNER_SECRET),
    keeper: pickOrGen(envKeys.KEEPER_SECRET, stored.KEEPER_SECRET),
    agent: pickOrGen(envKeys.AGENT_SECRET, stored.AGENT_SECRET),
    merchant: pickOrGen(envKeys.MERCHANT_SECRET, stored.MERCHANT_SECRET),
    facilitator: pickOrGen(envKeys.FACILITATOR_SECRET, stored.FACILITATOR_SECRET),
  };

  const newlyCreated: Array<[string, string]> = [];
  for (const [role, entry] of Object.entries(entries)) {
    if (entry.created) {
      newlyCreated.push([role, entry.keypair.publicKey()]);
    }
  }

  for (const [role, pub] of newlyCreated) {
    console.log(`[wallets] Funding new Testnet ${role} account ${pub} via Friendbot...`);
    await fundWithFriendbot(pub);
  }

  if (newlyCreated.length > 0 || !fs.existsSync(WALLETS_PATH)) {
    const data: StoredWalletsFile = {
      FEE_SECRET: entries.fee.keypair.secret(),
      OWNER_SECRET: entries.owner.keypair.secret(),
      KEEPER_SECRET: entries.keeper.keypair.secret(),
      AGENT_SECRET: entries.agent.keypair.secret(),
      MERCHANT_SECRET: entries.merchant.keypair.secret(),
      FACILITATOR_SECRET: entries.facilitator.keypair.secret(),
      ...(stored.SMART_ACCOUNT_ID ? { SMART_ACCOUNT_ID: stored.SMART_ACCOUNT_ID } : {}),
    };
    fs.writeFileSync(WALLETS_PATH, JSON.stringify(data, null, 2), 'utf8');
  }

  return {
    fee: entries.fee.keypair,
    owner: entries.owner.keypair,
    keeper: entries.keeper.keypair,
    agent: entries.agent.keypair,
    merchant: entries.merchant.keypair,
    facilitator: entries.facilitator.keypair,
    smartAccountId: process.env.SMART_ACCOUNT_ID?.trim() || stored.SMART_ACCOUNT_ID,
  };
}

export function saveSmartAccountId(smartAccountId: string): void {
  if (!fs.existsSync(WALLETS_PATH)) {
    return;
  }
  const stored = JSON.parse(fs.readFileSync(WALLETS_PATH, 'utf8')) as StoredWalletsFile;
  stored.SMART_ACCOUNT_ID = smartAccountId;
  fs.writeFileSync(WALLETS_PATH, JSON.stringify(stored, null, 2), 'utf8');
}
