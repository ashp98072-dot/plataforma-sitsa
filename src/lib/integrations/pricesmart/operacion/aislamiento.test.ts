import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// PRICESMART-CIERRE-02 — aislamiento ESTÁTICO de la operación interna: la compuerta no puede traer proveedores sintéticos, criptografía de laboratorio ni la composición del
// runtime; ninguna ruta decide con `labDemoGate` directamente; la vista de Operaciones ya no depende de la compuerta del laboratorio.
const here = __dirname; const pricesmart = path.resolve(here, '..'); const src = path.resolve(here, '../../../..');
const strip = (t: string) => t.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const read = (f: string) => strip(readFileSync(f, 'utf8'));
const walk = (dir: string, out: string[] = []) => { for (const n of readdirSync(dir)) { const f = path.join(dir, n); if (statSync(f).isDirectory()) walk(f, out); else if (/\.(ts|tsx)$/.test(n) && !n.includes('.test.')) out.push(f); } return out; };

describe('CIERRE-02 aislamiento estático', () => {
  it('operacion/* no importa proveedores sintéticos, criptografía/composición de laboratorio, el runtime ni el arranque; no lee process.env', () => {
    // `ops-view.ts` es el punto de entrada que ENLAZA el proceso real (lee process.env a propósito para la compuerta, CIERRE-02/E4); su aislamiento se prueba aparte (siguiente prueba). El resto de operacion/* es puro.
    for (const f of walk(here).filter((x) => path.basename(x) !== 'ops-view.ts')) {
      const t = read(f);
      expect(t, f).not.toMatch(/lab-crypto|lab-key-provider|lab-kms-client|lab-demo\/(composition|autoinstall|contract)|synthetic-providers|homologation\/(runtime|boot|providers)|runtime-assembly|installControlledRuntime|process\.env/);
    }
  });
  it('la vista de Operaciones usa la compuerta de CIERRE-02, no la del laboratorio', () => {
    const t = read(path.join(pricesmart, 'operacion', 'ops-view.ts'));
    expect(t).not.toMatch(/labDemoGate|from '\.\/composition'|from '\.\/gate'/);
    expect(t).toMatch(/compuertaOperacion\('LECTURA'|compuerta\('LECTURA'\)/); expect(t.match(/compuerta\('ESCRITURA'\)/g)?.length).toBe(2);
    expect(t).not.toMatch(/registrarAuditoria\(/);   // H13: ninguna auditoría fuera de una transacción
  });
  it('ninguna ruta de la app decide con labDemoGate ni importa la compuerta de operación directamente (solo a través de ops-view)', () => {
    const rutas = walk(path.join(src, 'app'));
    expect(rutas.filter((f) => /labDemoGate|operacion\/entorno|operacion\/reconocimiento/.test(read(f))).map((f) => path.relative(src, f))).toEqual([]);
  });
  it('CIERRE-02B: el manejador de la API M2M rechaza (404) en el SERVIDOR cualquier proceso que no sea GENERAL, antes de instalar o consultar nada', () => {
    const rt = read(path.join(pricesmart, 'runtime.ts'));
    expect(rt).toMatch(/import \{ rolProceso \} from '@\/lib\/proceso-rol'/);
    const cuerpo = rt.slice(rt.indexOf('export async function handlePriceSmart'));
    expect(cuerpo.indexOf("if (rolProceso() !== 'GENERAL') return notFound();")).toBeGreaterThan(-1);
    expect(cuerpo.indexOf("if (rolProceso() !== 'GENERAL') return notFound();")).toBeLessThan(cuerpo.indexOf('state.hooks.install'));   // CIERRE-03 E6: la instalación de laboratorio llega por el gancho registrado
  });
  it('homologation/gate.ts es puro (sin importaciones) y runtime.ts lo re-exporta sin redefinirlo', () => {
    expect(read(path.join(pricesmart, 'homologation', 'gate.ts'))).not.toMatch(/^\s*import /m);
    const rt = read(path.join(pricesmart, 'homologation', 'runtime.ts'));
    expect(rt).toMatch(/import \{ homologationGate \} from '\.\/gate'/); expect(rt).not.toMatch(/function homologationGate/);
  });
});
