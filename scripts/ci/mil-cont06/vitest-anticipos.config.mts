import {defineConfig} from 'vitest/config';
export default defineConfig({resolve:{tsconfigPaths:true},test:{environment:'node',include:['scripts/ci/mil-cont06/anticipos-lab.local.test.ts'],testTimeout:30000}});
