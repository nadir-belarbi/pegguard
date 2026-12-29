import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPegGuardX402Server } from './server.js';

export async function startDashboardServer(): Promise<void> {
  const port = Number(process.env.PORT || '3402');
  const host = process.env.HOST || '127.0.0.1';
  const server = await startPegGuardX402Server({
    port,
    host,
    merchantPublicKey: process.env.MERCHANT_PUBLIC_KEY,
    facilitatorSecret: process.env.FACILITATOR_SECRET,
    facilitatorUrl: process.env.X402_FACILITATOR_URL,
  });

  console.log(`PegGuard Dashboard & x402 Server listening at ${server.url}`);
  console.log(`  - Judge Dashboard (no wallet needed): ${server.url}/`);
  console.log(`  - Verified Proof JSON:                ${server.url}/api/proof`);
  console.log(`  - Live Soroban RPC State:             ${server.url}/api/live-state`);
  console.log(`  - x402 Protected Endpoint (0.1 XLM):  ${server.url}/api/intel`);
}

const currentFilePath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFilePath)) {
  startDashboardServer().catch((err: unknown) => {
    console.error('Failed to start PegGuard web server:', err);
    process.exit(1);
  });
}
