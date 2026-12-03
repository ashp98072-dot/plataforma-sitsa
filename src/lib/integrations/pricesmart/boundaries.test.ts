import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanBoundaries, parseDependencies, OPERATIONAL_IN_LAB } from '../../../../scripts/ci/pricesmart-boundaries/scan.mjs';

// PRICESMART CIERRE-03 (E1) — guarda BLOQUEANTE de límites operativo ↔ laboratorio (reglas R1–R7 de CIERRE-03-SEPARACION-OPERATIVO-LAB.md).
// Cualquier violación NUEVA falla. La deuda existente está ENUMERADA abajo, con motivo y etapa que la elimina; si una entrada ya no existe la prueba también falla
// (la deuda solo puede bajar, y quien la salda debe borrar su línea). No cambia comportamiento de producción: solo lee archivos.
const PS = 'src/lib/integrations/pricesmart';
type Debt = { rule: string; from: string; to: string; motivo: string };
const DEUDA: Debt[] = [
  { rule: 'R1', from: `${PS}/runtime.ts`, to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1: instalación perezosa del manejador de laboratorio (P2: se conserva). Etapa E6' },
  { rule: 'R1', from: `${PS}/readiness-diagnostic.ts`, to: `${PS}/lab-demo/gate.ts`, motivo: 'D2: lectura pura de entorno. Etapa E6' },
  { rule: 'R1', from: `${PS}/homologation/synthetic-providers.ts`, to: `${PS}/lab-demo/contract.ts`, motivo: 'D3: proveedores sintéticos dentro de homologation/. Etapa E5' },
  { rule: 'R1', from: `${PS}/homologation/synthetic-providers.ts`, to: `${PS}/lab-demo/lab-crypto.ts`, motivo: 'D3. Etapa E5' },
  { rule: 'R1', from: `${PS}/lab-demo/ops-view.ts`, to: `${PS}/lab-demo/composition.ts`, motivo: 'D14 (hallazgo de E0): la vista operativa que usan las rutas importa `labDemoGate` de la composición de laboratorio. Etapa E4' },
  { rule: 'R1', from: `${PS}/lab-demo/tms-link.ts`, to: `${PS}/lab-demo/contract.ts`, motivo: 'D15 (hallazgo de E0): el enlace al TMS usa el contrato de laboratorio. Etapa E3' },
  { rule: 'R7', from: `${PS}/runtime.ts`, to: 'bandera de laboratorio', motivo: 'D1 (menciona la bandera). Etapa E6' },
  { rule: 'R7', from: `${PS}/composition-config.ts`, to: 'bandera de laboratorio', motivo: 'rechaza la bandera de laboratorio en producción (guarda; no la activa). Revisar en E6' },
  { rule: 'R7', from: `${PS}/homologation-sandbox.ts`, to: 'bandera de laboratorio', motivo: 'guarda de homologación que exige que la bandera NO esté (no la activa). Revisar en E6' },
  { rule: 'R7', from: `${PS}/homologation/providers.ts`, to: 'bandera de laboratorio', motivo: 'ídem: guarda. Revisar en E6' },
  { rule: 'R7', from: `${PS}/homologation/runtime.ts`, to: 'bandera de laboratorio', motivo: 'ídem: guarda. Revisar en E6' },
  { rule: 'R1i', from: 'src/app/api/admin/pricesmart/readiness/route.ts', to: `${PS}/lab-demo/gate.ts`, motivo: 'D2 indirecta (ruta → readiness-diagnostic → lab-demo/gate). Etapa E6' },
  { rule: 'R1i', from: 'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/cancelacion/route.ts', to: `${PS}/lab-demo/composition.ts`, motivo: 'D14 indirecta (ruta → ops-view → composition). Etapa E4' },
  { rule: 'R1i', from: 'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/reconocer/route.ts', to: `${PS}/lab-demo/composition.ts`, motivo: 'D14 indirecta. Etapa E4' },
  { rule: 'R1i', from: 'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/route.ts', to: `${PS}/lab-demo/composition.ts`, motivo: 'D14 indirecta. Etapa E4' },
  { rule: 'R1i', from: 'src/app/api/integrations/pricesmart/v1/orders/[externalOrderId]/cancellation-requests/route.ts', to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1 indirecta (ruta M2M → runtime → autoinstall; instalación perezosa, P2 se conserva). Etapa E6' },
  { rule: 'R1i', from: 'src/app/api/integrations/pricesmart/v1/orders/[externalOrderId]/route.ts', to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1 indirecta. Etapa E6' },
  { rule: 'R1i', from: 'src/app/api/integrations/pricesmart/v1/orders/route.ts', to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1 indirecta. Etapa E6' },
  { rule: 'R1i', from: 'src/instrumentation.ts', to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1/D13 indirecta (instrumentation → homologation/boot → runtime → autoinstall). Etapa E6' },
  { rule: 'R1i', from: 'src/instrumentation.ts', to: `${PS}/lab-demo/contract.ts`, motivo: 'D3 indirecta (instrumentation → homologation → synthetic-providers → lab-demo/contract). Etapa E5' },
  { rule: 'R1i', from: 'src/instrumentation.ts', to: `${PS}/lab-demo/lab-crypto.ts`, motivo: 'D3 indirecta. Etapa E5' },
  { rule: 'R1i', from: `${PS}/homologation/boot.ts`, to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1 indirecta interna (boot → runtime → autoinstall). Etapa E6' },
  { rule: 'R1i', from: `${PS}/homologation/boot.ts`, to: `${PS}/lab-demo/contract.ts`, motivo: 'D3 indirecta interna (boot → … → synthetic-providers → contract). Etapa E5' },
  { rule: 'R1i', from: `${PS}/homologation/boot.ts`, to: `${PS}/lab-demo/lab-crypto.ts`, motivo: 'D3 indirecta interna. Etapa E5' },
  { rule: 'R1i', from: `${PS}/homologation/providers.ts`, to: `${PS}/lab-demo/contract.ts`, motivo: 'D3 indirecta interna (providers → synthetic-providers). Etapa E5' },
  { rule: 'R1i', from: `${PS}/homologation/providers.ts`, to: `${PS}/lab-demo/lab-crypto.ts`, motivo: 'D3 indirecta interna. Etapa E5' },
  { rule: 'R1i', from: `${PS}/homologation/runtime.ts`, to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1 indirecta interna (runtime de homologación → runtime → autoinstall). Etapa E6' },
  { rule: 'R1i', from: `${PS}/homologation/runtime.ts`, to: `${PS}/lab-demo/contract.ts`, motivo: 'D3/D15 indirecta interna (→ tms-link → contract). Etapas E3/E5' },
  { rule: 'R1i', from: `${PS}/runtime-assembly.ts`, to: `${PS}/lab-demo/autoinstall.ts`, motivo: 'D1 indirecta interna (runtime-assembly → runtime → autoinstall). Etapa E6' },
];
const k = (v: { rule: string; from: string; to: string }) => `${v.rule}|${v.from}|${v.to}`;
const report = scanBoundaries(process.cwd());

describe('CIERRE-03 E1: límites operativo ↔ laboratorio (guarda bloqueante)', () => {
  it('no hay violaciones NUEVAS de R1–R7 (la deuda existente está enumerada)', () => {
    const debt = new Set(DEUDA.map(k));
    const nuevas = report.violations.filter((v: { rule: string; from: string; to: string }) => !debt.has(k(v))).map(k);
    expect(nuevas, `Violaciones nuevas (R1 OP→lab, R3 ciclo, R5 ruta→lab, R6 src→scripts, R7 bandera en OP):\n${nuevas.join('\n')}`).toEqual([]);
  });
  it('la deuda enumerada no tiene entradas obsoletas (quien salda una deuda borra su línea)', () => {
    const actual = new Set(report.violations.map(k));
    const obsoletas = DEUDA.filter((d) => !actual.has(k(d))).map(k);
    expect(obsoletas, `Entradas de deuda que ya no existen: ${obsoletas.join(', ')}`).toEqual([]);
  });
  it('los archivos operativos que aún viven en lab-demo/ no aumentan (deuda de nombre D4/D5, etapas E3/E4)', () => {
    expect([...OPERATIONAL_IN_LAB].sort()).toEqual([
      `${PS}/lab-demo/cancellation-resolution.ts`, `${PS}/lab-demo/kpi-entry.ts`, `${PS}/lab-demo/link-retry.ts`,
      `${PS}/lab-demo/ops-view.ts`, `${PS}/lab-demo/outbox-link-handler.ts`, `${PS}/lab-demo/tms-link.ts`,
    ]);
  });
  it('el escáner ve el código (no pasa en vacío)', () => { expect(report.files).toBeGreaterThan(40); expect(report.edges).toBeGreaterThan(100); });
});

// F-C03-04: pruebas NEGATIVAS — la guarda (analizador AST) debe DETECTAR cada forma de violación nueva. Se construye un árbol sintético en un directorio temporal.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-bound-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (root: string, rel: string, body: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const scanTree = (name: string, tree: Record<string, string>) => {
  const root = path.join(tmp, name); for (const [rel, body] of Object.entries(tree)) put(root, rel, body);
  return scanBoundaries(root).violations.map((v: { rule: string; from: string; to: string }) => `${v.rule}|${v.from}|${v.to}`);
};
const LAB = `${PS}/lab-demo/secret.ts`;
describe('CIERRE-03 F-C03-04: la guarda DETECTA nuevas violaciones (pruebas negativas, analizador AST)', () => {
  const base = { [LAB]: 'export const x = 1;\n' };
  it.each([
    ['importación simple', "import { x } from './lab-demo/secret';\nexport const y = x;"],
    ['importación MULTILÍNEA', "import {\n  x,\n} from\n  './lab-demo/secret';\nexport const y = x;"],
    ['importación por alias @/', "import { x } from '@/lib/integrations/pricesmart/lab-demo/secret';\nexport const y = x;"],
    ['reexportación con nombres', "export { x } from './lab-demo/secret';"],
    ['reexportación `export *`', "export * from './lab-demo/secret';"],
    ['importación dinámica con literal', "export const load = () => import('./lab-demo/secret');"],
    ['import x = require()', "import s = require('./lab-demo/secret');\nexport default s;"],
    ['require con literal', "const s = require('./lab-demo/secret');\nexport default s;"],
  ])('R1: %s de lab-demo desde un módulo operativo', (_n, body) => {
    expect(scanTree(`r1-${_n.length}-${body.length}`, { ...base, [`${PS}/op.ts`]: body })).toContain(`R1|${PS}/op.ts|${LAB}`);
  });
  it('un `import type` (se borra al compilar) NO es violación, pero sí lo es un import mixto con valor', () => {
    expect(scanTree('type-only', { ...base, [`${PS}/t1.ts`]: "import type { x } from './lab-demo/secret';\nexport type Y = typeof x;", [`${PS}/t2.ts`]: "import { type x } from './lab-demo/secret';\nexport type Z = typeof x;" })).toEqual([]);
    expect(scanTree('mixed', { ...base, [`${PS}/m.ts`]: "import { type x, x as v } from './lab-demo/secret';\nexport const q = v;" })).toContain(`R1|${PS}/m.ts|${LAB}`);
  });
  it('R5: una ruta HTTP que importa el laboratorio', () => {
    expect(scanTree('r5', { ...base, 'src/app/api/empresas/x/pricesmart/route.ts': "import { x } from '@/lib/integrations/pricesmart/lab-demo/secret';\nexport const GET = () => x;" })).toContain(`R5|src/app/api/empresas/x/pricesmart/route.ts|${LAB}`);
  });
  it('R1i: dependencia INDIRECTA desde src/ fuera de PriceSmart (ruta → biblioteca ajena → módulo operativo → laboratorio)', () => {
    const v = scanTree('indirect', { ...base, [`${PS}/runtime.ts`]: "export const h = () => import('./lab-demo/secret');", 'src/lib/otra.ts': "export { h } from '@/lib/integrations/pricesmart/runtime';", 'src/app/api/otra/route.ts': "import { h } from '@/lib/otra';\nexport const GET = h;" });
    expect(v).toContain(`R1i|src/app/api/otra/route.ts|${LAB}`); expect(v).toContain(`R1i|src/lib/otra.ts|${LAB}`);
  });
  it('F-C03-04 residual: un import DIRECTO a lab-demo desde un archivo FUERA del alcance directo de PriceSmart (ni R1i ni el alcance lo veían) se detecta como R1; desde una ruta ajena, como R5', () => {
    const v = scanTree('fuera-alcance', { ...base,
      'src/lib/otra-biblioteca.ts': "import { x } from '@/lib/integrations/pricesmart/lab-demo/secret';\nexport const y = x;",
      'src/lib/multilinea.ts': "export {\n  x as z,\n} from '@/lib/integrations/pricesmart/lab-demo/secret';",
      'src/lib/dinamica.ts': "export const load = () => import('@/lib/integrations/pricesmart/lab-demo/secret');",
      'src/app/api/ajena/route.ts': "import { x } from '@/lib/integrations/pricesmart/lab-demo/secret';\nexport const GET = () => x;" });
    for (const f of ['src/lib/otra-biblioteca.ts', 'src/lib/multilinea.ts', 'src/lib/dinamica.ts']) expect(v).toContain(`R1|${f}|${LAB}`);
    expect(v).toContain(`R5|src/app/api/ajena/route.ts|${LAB}`);
  });
  it('require NO literal es R8 (no analizable), igual que import() no literal', () => {
    const v = scanTree('require-opaco', { [`${PS}/r.ts`]: "declare const n: string;\nexport const m = require(n);" });
    expect(v.some((k: string) => k.startsWith(`R8|${PS}/r.ts`))).toBe(true);
    expect(parseDependencies('x.ts', "const a = require('./lit');\nconst b = require(nombre);").opaque).toEqual([2]);
  });
  it('dependencia operativa INDIRECTA dentro de PriceSmart (a → b → lab-demo): b es R1 y a es R1i', () => {
    const v = scanTree('op-indirecta', { ...base, [`${PS}/b.ts`]: "export { x } from './lab-demo/secret';", [`${PS}/a.ts`]: "import { x } from './b';\nexport const y = x;" });
    expect(v).toContain(`R1|${PS}/b.ts|${LAB}`); expect(v).toContain(`R1i|${PS}/a.ts|${LAB}`);
  });
  it('R3: ciclo de importaciones de valor (y un ciclo solo de tipos NO cuenta)', () => {
    expect(scanTree('cycle', { [`${PS}/a.ts`]: "import { b } from './b';\nexport const a = () => b;", [`${PS}/b.ts`]: "import { a } from './a';\nexport const b = () => a;" }).some((k: string) => k.startsWith('R3|'))).toBe(true);
    expect(scanTree('cycle-type', { [`${PS}/a.ts`]: "import type { B } from './b';\nexport type A = B;", [`${PS}/b.ts`]: "import type { A } from './a';\nexport type B = A;" })).toEqual([]);
  });
  it('R6, R7 y R8: src importa scripts/, bandera de laboratorio en código operativo, importación dinámica no analizable', () => {
    const v = scanTree('misc', { [`${PS}/s.ts`]: "import { z } from '../../../../scripts/ci/x.mjs';\nexport const q = z;", [`${PS}/f.ts`]: "export const F = 'PRICESMART_LAB_DEMO';", [`${PS}/d.ts`]: "export const l = (n: string) => import(n);" });
    expect(v.some((k: string) => k.startsWith(`R6|${PS}/s.ts`))).toBe(true); expect(v).toContain(`R7|${PS}/f.ts|bandera de laboratorio`); expect(v.some((k: string) => k.startsWith(`R8|${PS}/d.ts`))).toBe(true);
  });
  it('el analizador extrae importaciones multilínea, reexportaciones y dinámicas, y distingue las de solo tipo', () => {
    const { deps, opaque } = parseDependencies('x.ts', "import a,\n { b } from './m1';\nimport type { C } from './m2';\nexport * from './m3';\nexport type { D } from './m4';\nconst e = import('./m5');\nconst f = import(`./m6`);\nimport(x);");
    expect(deps).toEqual([
      { spec: './m1', typeOnly: false, kind: 'import' }, { spec: './m2', typeOnly: true, kind: 'import' }, { spec: './m3', typeOnly: false, kind: 'reexport' },
      { spec: './m4', typeOnly: true, kind: 'reexport' }, { spec: './m5', typeOnly: false, kind: 'dynamic' }, { spec: './m6', typeOnly: false, kind: 'dynamic' },
    ]);
    expect(opaque).toEqual([8]);
  });
});
