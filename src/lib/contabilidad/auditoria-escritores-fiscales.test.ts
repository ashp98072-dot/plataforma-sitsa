import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** MIL-CONSOL-16 D18/R07: guarda estática. Todo archivo de producción que escribe en tablas fiscales/de cartera debe invocar un protocolo
 *  de autorización fiscal B1 o la transacción fiscal. Un escritor nuevo sin él rompe esta prueba (no se amplía la lista a ciegas). */
const ESCRIBE = /(INSERT INTO|UPDATE|DELETE FROM)\s+(fact_facturas|fact_factura_lineas|fact_cobros|fact_cobro_aplicaciones|rep_linea_facturas|tms_viajes)\b/;
const PROTOCOLO = /ejecutarTransaccionFiscal|conTransaccionFiscal|transaccionFiscal|autorizarFiscalB1Tx|autorizarViajeFiscalTx|exigirGestionTx|exigirAccesoTx|exigirFiscalEscrituraTx/;
const recorrer = (d: string, a: string[] = []): string[] => {
  for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) recorrer(p, a); else if (/\.ts$/.test(n) && !/\.test\.ts$|\.local\.test\.ts$/.test(n)) a.push(p); }
  return a;
};
describe("escritores de facturas/cobros/viajes usan el protocolo fiscal B1", () => {
  it("ningún archivo de producción escribe sin protocolo", () => {
    const sinProtocolo = recorrer(join(process.cwd(), "src")).filter(f => { const t = readFileSync(f, "utf8"); return ESCRIBE.test(t) && !PROTOCOLO.test(t); });
    expect(sinProtocolo).toEqual([]);
  });
  it("detecta al menos los escritores conocidos (la guarda no está vacía)", () => {
    const con = recorrer(join(process.cwd(), "src")).filter(f => ESCRIBE.test(readFileSync(f, "utf8")));
    expect(con.length).toBeGreaterThanOrEqual(3);
  });

  // B08 D18: la ATRIBUCIÓN FISCAL del viaje (tms_planes_viaje.entidad_fiscal_id) solo puede escribirla un archivo con protocolo B1. Los demás escritores de
  // tms_planes_viaje (programación, cierre, edición rápida, fondos, salida) NO pueden tocar esa columna: nacen sin entidad fiscal y la bandeja SIN_CLASIFICACION_FISCAL las expone.
  it("D18: ningún escritor de tms_planes_viaje fuera del protocolo fiscal toca entidad_fiscal_id", () => {
    const ESCRIBE_PLAN = /(INSERT INTO|UPDATE)\s+tms_planes_viaje\b/;
    const infractores = recorrer(join(process.cwd(), "src")).filter(f => { const t = readFileSync(f, "utf8"); return ESCRIBE_PLAN.test(t) && /entidad_fiscal_id/.test(t) && !PROTOCOLO.test(t); });
    expect(infractores).toEqual([]);
  });
  it("D18: el escritor de atribución fiscal existe y usa el protocolo (la guarda no está vacía)", () => {
    const t = readFileSync(join(process.cwd(), "src/lib/tms/atribucion-fiscal-viaje.ts"), "utf8");
    expect(/UPDATE\s+tms_planes_viaje/.test(t) && /entidad_fiscal_id/.test(t) && PROTOCOLO.test(t)).toBe(true);
  });
});
