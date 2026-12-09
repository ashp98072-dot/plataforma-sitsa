import { describe, expect, it } from "vitest";
import { verificar, esperadoDeEntorno } from "./capacidad-verificar.mjs";

const h = (n: number) => ({ "<=10ms": n, ">5000ms": 0 });
const fila = (o: Record<string, unknown> = {}) => ({ rpsObjetivo: 1, repeticion: 1, n: 20, duracionSeg: 20, emitidas: 20, histGet: h(18), histEscritura: h(2), estados: { "200": 18, "202": 2 }, getP95: 12, ...o });
const esc = (N: number, o: Record<string, unknown> = {}) => ({ N, siembra: { aceptadas: N }, escalones: [fila(), fila({ rpsObjetivo: 5 })], saturadoEn: null, integridad: { perdidas: 0, duplicadas: 0, sinVincularInexplicadas: 0 }, recuperacion: { getP95: 5 }, ...o });
const bueno = () => ({ solicitudesTotales: 40, duracionTotalSeg: 90, escenarios: [esc(100)] });
const esperado = { escenarios: [100], escalones: [1, 5], segundos: 20, repeticiones: 1 };

describe("verificación de evidencia de capacidad (falso positivo API-18C)", () => {
  it("acepta una corrida completa", () => { expect(verificar(bueno(), esperado)).toEqual([]); });
  it("rechaza lo que ocurrió: sin informe, sin escenarios o sin solicitudes", () => {
    expect(verificar(null, esperado)).not.toEqual([]);
    expect(verificar({ escenarios: [] }, esperado).length).toBeGreaterThan(2);
    expect(verificar({ ...bueno(), solicitudesTotales: 0 }, esperado)).toContain("solicitudesTotales ausente o 0");
  });
  it("rechaza escalones faltantes, duración distinta, sin histogramas o histogramas que no suman", () => {
    expect(verificar({ ...bueno(), escenarios: [esc(100, { escalones: [fila()] })] }, esperado).join()).toContain("1 escalones medidos");
    expect(verificar({ ...bueno(), escenarios: [esc(100, { escalones: [fila({ duracionSeg: 3 }), fila()] })] }, esperado).join()).toContain("duración 3");
    expect(verificar({ ...bueno(), escenarios: [esc(100, { escalones: [fila({ histGet: undefined }), fila()] })] }, esperado).join()).toContain("faltan histogramas");
    expect(verificar({ ...bueno(), escenarios: [esc(100, { escalones: [fila({ n: 99 }), fila()] })] }, esperado).join()).toContain("no suman");
  });
  it("una saturación declarada admite menos escalones, pero nunca perdidas, duplicadas ni siembra incompleta", () => {
    expect(verificar({ ...bueno(), escenarios: [esc(100, { escalones: [fila()], saturadoEn: "100 / 5 rps" })] }, esperado)).toEqual([]);
    expect(verificar({ ...bueno(), escenarios: [esc(100, { integridad: { perdidas: 1, duplicadas: 0, sinVincularInexplicadas: 0 } })] }, esperado).join()).toContain("perdidas");
    expect(verificar({ ...bueno(), escenarios: [esc(100, { siembra: { aceptadas: 90 } })] }, esperado).join()).toContain("siembra incompleta");
    expect(verificar({ ...bueno(), escenarios: [esc(100, { integridad: { perdidas: 0, duplicadas: 0, sinVincularInexplicadas: 1 } })] }, esperado).join()).toContain("sin vincular sin explicación");
  });
  it("lee lo esperado del entorno", () => { expect(esperadoDeEntorno({ PS_CAP_ESCENARIOS: "100, 500", PS_CAP_ESCALONES: "1,5", PS_CAP_SEG: "20", PS_CAP_REPS: "2" })).toEqual({ escenarios: [100, 500], escalones: [1, 5], segundos: 20, repeticiones: 2 }); });
});
