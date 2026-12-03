import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs de CI sin tipos (patrón ya usado en canecas)
import { scanBoundaries, OPERATIONAL_IN_LAB } from '../../../../scripts/ci/pricesmart-boundaries/scan.mjs';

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
  { rule: 'R3', from: `${PS}/lab-demo/autoinstall.ts <-> ${PS}/runtime.ts`, to: 'ciclo de importaciones', motivo: 'D1: ciclo runtime ↔ autoinstall. Lo corta E2 (esta entrada debe desaparecer en ese cambio)' },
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
