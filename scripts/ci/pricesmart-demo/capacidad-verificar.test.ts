import { describe, expect, it } from "vitest";
import { verificar, esperadoDeEntorno } from "./capacidad-verificar.mjs";

const h = (n: number) => ({ "<=10ms": n, ">5000ms": 0 });
const fila = (o: Record<string, unknown> = {}) => ({ rpsObjetivo: 1, repeticion: 1, n: 20, duracionSeg: 20, emitidas: 20, histGet: h(18), histEscritura: h(2), estados: { "200": 18, "202": 2 }, getP95: 12, ...o });
const esc = (N: number, o: Record<string, unknown> = {}) => ({ N, siembra: { aceptadas: N }, escalones: [fila(), fila({ rpsObjetivo: 5 })], saturadoEn: null, integridad: { perdidas: 0, duplicadas: 0, sinVincularInexplicadas: 0 }, recuperacion: { getP95: 5, sondasBase: { secuencial: {}, concurrente: {} }, sondasTrasEnfriar: { secuencial: {}, concurrente: {} }, conexionesAsentadas: [{ trasSeg: 60, total: 3, activas: 0 }, { trasSeg: 120, total: 3, activas: 0 }, { trasSeg: 180, total: 3, activas: 0 }] }, ...o });
const bueno = () => ({ solicitudesTotales: 40, duracionTotalSeg: 90, escenarios: [esc(100)] });
const esperado = { escenarios: [100], escalones: [1, 5], segundos: 20, repeticiones: 1, asentar: [60, 120, 180] };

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
  it("lee lo esperado del entorno", () => { expect(esperadoDeEntorno({ PS_CAP_ESCENARIOS: "100, 500", PS_CAP_ESCALONES: "1,5", PS_CAP_SEG: "20", PS_CAP_REPS: "2", PS_CAP_MODO: "rafagas" })).toMatchObject({ modo: "rafagas", escenarios: [100, 500], escalones: [1, 5], segundos: 20, repeticiones: 2, rafagas: [25, 50, 65, 80, 100], asentar: [60, 120, 180] }); });
  it("rechaza un informe de otro modo y conexiones sin asentar", () => {
    expect(verificar({ ...bueno(), modo: "rafagas" }, esperado).join()).toContain("modo");
    expect(verificar({ ...bueno(), escenarios: [esc(100, { recuperacion: { getP95: 5, sondasBase: { secuencial: {}, concurrente: {} }, sondasTrasEnfriar: { secuencial: {}, concurrente: {} }, conexionesAsentadas: [] } })] }, esperado).join()).toContain("conexiones asentadas");
  });

  const rf = (tam: number, tipo: string, o: Record<string, unknown> = {}) => ({ tam, tipo, estados: { "200": tam }, histograma: { "<=10ms": tam }, recuperacion: { sondas: {} }, cumple: true, ...o });
  const bueno2 = () => ({ modo: "rafagas", rafagas: [rf(25, "GET"), rf(25, "POST")], integridad: { duplicadas: 0, sinVincularInexplicadas: 0 }, conexionesAsentadas: [{ trasSeg: 60, total: 3, activas: 0 }] });
  const esp2 = { modo: "rafagas", rafagas: [25], asentar: [60] };
  it("ráfagas: acepta lo completo y rechaza estados que no suman, sin recuperación o sin veredicto", () => {
    expect(verificar(bueno2(), esp2)).toEqual([]);
    expect(verificar({ ...bueno2(), rafagas: [rf(25, "GET", { estados: { "200": 20 } }), rf(25, "POST")] }, esp2).join()).toContain("suman 20");
    expect(verificar({ ...bueno2(), rafagas: [rf(25, "GET", { recuperacion: undefined }), rf(25, "POST", { cumple: undefined })] }, esp2).join()).toMatch(/sin recuperación[\s\S]*sin veredicto/);
    expect(verificar({ ...bueno2(), rafagas: [rf(25, "GET")] }, esp2).join()).toContain("ráfagas medidas 1");
  });
  it("reintentos: exige ambos brazos, política con límites y cuentas coherentes", () => {
    const x = (o: Record<string, unknown> = {}) => ({ tam: 65, tipo: "GET", politica: { maxReintentos: 4 }, sinReintentos: {}, conReintentos: { ok: 60, fallidos: 5 }, ...o });
    const base = { modo: "reintentos", experimentos: [x()], integridad: { duplicadas: 0, sinVincularInexplicadas: 0 } };
    expect(verificar(base, { modo: "reintentos" })).toEqual([]);
    expect(verificar({ ...base, experimentos: [x({ conReintentos: { ok: 10, fallidos: 5 } })] }, { modo: "reintentos" }).join()).toContain("ok+fallidos");
    expect(verificar({ ...base, experimentos: [x({ politica: undefined })] }, { modo: "reintentos" }).join()).toContain("sin política");
    expect(verificar({ ...base, experimentos: [] }, { modo: "reintentos" }).join()).toContain("sin experimentos");
  });
});
