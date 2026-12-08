import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * H29 F3/F4/F5 — regresión: ninguna consulta debe ejecutarse sobre una conexión que el `finally` ya devolvió al pool.
 * Antes: `return funcion(conn, …)` sin `await` dentro de `try { } finally { conn.release() }` liberaba la conexión ANTES de terminar
 * (el 500 «Conexión sandbox liberada.» de CB2/Consumos). La conexión simulada rechaza cualquier consulta que termine tras `release()`,
 * como hace la envoltura de conexión del sandbox.
 */
vi.mock("@/lib/db", () => ({ getPool: vi.fn() }));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoriaTx: vi.fn() }));
vi.mock("./consumos-lectura", () => ({ consultarConsumos: vi.fn() }));
vi.mock("./pilotos-reportados", () => ({ esquemaPilotosReportados: vi.fn(async () => true), revisarNombresTx: vi.fn(), registrarPilotoReportadoTx: vi.fn() }));
vi.mock("../identidad-fisica-schema", () => ({ estadoEsquemaFisico: vi.fn(async () => "COMPLETO"), consultaFisicaTx: (c: unknown) => c }));

import { getPool } from "@/lib/db";
import type { PoolConnection } from "mysql2/promise";
import { consultarConsumos } from "./consumos-lectura";
import { revisarNombresTx } from "./pilotos-reportados";
import { consultar, nombresImportacion } from "./service";
import { consultarIdentidadFisica } from "../identidad-fisica";

const tick = () => new Promise((r) => setTimeout(r, 5));
let liberada = false; let liberaciones = 0;
const conexion = () => ({
  release: vi.fn(() => { liberada = true; liberaciones += 1; }),
  query: vi.fn(async () => {
    if (liberada) throw new Error("Conexión sandbox liberada.");
    await tick();
    if (liberada) throw new Error("Conexión sandbox liberada.");   // la consulta TERMINA después de liberar
    return [[{ id: 1, datos_origen: "{}" }], []];
  }),
});
/** Trabajo asíncrono que usa la conexión DESPUÉS de varios ticks, como las consultas reales. */
const usaConexion = async (c: PoolConnection) => { await tick(); await c.query("SELECT 1"); await tick(); await c.query("SELECT 2"); return [{ ok: true }]; };

beforeEach(() => {
  vi.resetAllMocks(); liberada = false; liberaciones = 0;
  vi.mocked(getPool).mockReturnValue({ getConnection: vi.fn(async () => conexion()) } as never);
  vi.mocked(consultarConsumos).mockImplementation((async (c: PoolConnection) => usaConexion(c)) as never);
  vi.mocked(revisarNombresTx).mockImplementation((async (c: PoolConnection) => usaConexion(c)) as never);
});

describe("CB2/Flota: la conexión se libera DESPUÉS de terminar el trabajo (F3, F4, F5)", () => {
  it("F3 consultar('consumos'): consulta completa sobre una conexión viva y la libera una sola vez al final", async () => {
    await expect(consultar(7, "consumos", undefined, 50, 0, {})).resolves.toEqual([{ ok: true }]);
    expect(liberaciones).toBe(1);
  });
  it("F3 error dentro de la consulta: se propaga y la conexión igualmente se libera", async () => {
    vi.mocked(consultarConsumos).mockImplementation((async () => { await tick(); throw new Error("fallo SQL"); }) as never);
    await expect(consultar(7, "consumos")).rejects.toThrow("fallo SQL"); expect(liberaciones).toBe(1);
  });
  it("F4 nombresImportacion: revisarNombresTx termina antes de liberar", async () => {
    await expect(nombresImportacion(7, 5)).resolves.toEqual([{ ok: true }]);
    expect(liberaciones).toBe(1);
  });
  it("F5 consultarIdentidadFisica sin id: el listado termina antes de liberar", async () => {
    const r = await consultarIdentidadFisica({ empresaId: 7, usuarioId: 1, usuario: "admin", autorizar: async () => undefined });
    expect(r).toEqual([{ id: 1, datos_origen: "{}" }]);
    expect(liberaciones).toBe(1);
  });
});
