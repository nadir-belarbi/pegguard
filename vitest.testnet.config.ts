import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@pegguard/shared': path.resolve(__dirname, 'packages/shared/types.ts'),
      '@pegguard/chain': path.resolve(__dirname, 'packages/chain/src/index.ts'),
      '@pegguard/keeper': path.resolve(__dirname, 'packages/keeper/src/index.ts'),
      '@pegguard/pay': path.resolve(__dirname, 'packages/pay/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/test/*.testnet.test.ts'],
    exclude: ['node_modules', 'dist', '.tmp-clean', '.tmp-clean-check'],
    testTimeout: 240_000,
    hookTimeout: 240_000,
    fileParallelism: false,
  },
});
