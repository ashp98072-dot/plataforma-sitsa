import { defineConfig } from "vitest/config";

export default defineConfig({ resolve: { tsconfigPaths: true }, test: { environment: "node", include: ["scripts/ci/mil-cont06/detalle-cxc.local.test.ts"], testTimeout: 30000 } });
