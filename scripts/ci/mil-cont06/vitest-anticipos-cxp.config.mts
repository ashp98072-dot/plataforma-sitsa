import { defineConfig } from 'vitest/config';
export default defineConfig({ resolve: { tsconfigPaths: true }, test: { environment: 'node', include: ['scripts/ci/mil-cont06/anticipos-cxp.local.test.ts'], testTimeout: 90000 } });
