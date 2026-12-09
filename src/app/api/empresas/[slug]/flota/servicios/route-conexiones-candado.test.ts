import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * H29 (F1) — POST /flota/servicios (compra): la conexión del candado GET_LOCK se libera SIEMPRE (GET_LOCK fallido, duplicado,
 * error SQL del INSERT, error posterior) y, si no se acredita RELEASE_LOCK = 1, se DESTRUYE en vez de volver al pool.
 * Se ejercita el handler REAL; solo se sustituyen sus dependencias de I/O.
 */
vi.mock("@/lib/db", () => ({ execute: vi.fn(), getPool: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantFlota: vi.fn(), requireTenantFlotaAny: vi.fn() }));
vi.mock("@/lib/flota/schema", () => ({ asegurarSchemaFlota: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/flota/acceso", () => ({ obtenerVehiculoAccesible: vi.fn() }));
vi.mock("@/lib/uploads", () => ({ contentTypeFor: vi.fn(), guardarUpload: vi.fn() }));

import { execute, getPool, query } from "@/lib/db";
import { requireTenantFlotaAny } from "@/lib/tenant";
import { obtenerVehiculoAccesible } from "@/lib/flota/acceso";
import { POST } from "./route";

const ctx = { params: Promise.resolve({ slug: "kt-monaco" }) };
const compra = () =>
  POST(new Request("http://x/api", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ vehiculoId: 3, tipo: "compra", fechaServicio: "2026-11-13", costo: 100, descripcion: "Llanta", idempotencyKey: "k-1" }),
  }), ctx);

type Fn = () => unknown;
function crearCx(opts: { get?: Fn; rel?: Fn } = {}) {
  return {
    release: vi.fn(), destroy: vi.fn(),
    query: vi.fn(async (sql: string) => {
      if (String(sql).includes("GET_LOCK")) return opts.get ? opts.get() : [[{ l: 1 }]];
      return opts.rel ? opts.rel() : [[{ l: 1 }]];
    }),
  };
}
const usaPool = (...cx: Array<ReturnType<typeof crearCx> | Error>) => {
  const getConnection = vi.fn();
  cx.forEach((c) => (c instanceof Error ? getConnection.mockRejectedValueOnce(c) : getConnection.mockResolvedValueOnce(c)));
  vi.mocked(getPool).mockReturnValue({ getConnection } as never);
  return getConnection;
};
const liberoLock = (c: ReturnType<typeof crearCx>) => c.query.mock.calls.some((x) => String(x[0]).includes("RELEASE_LOCK"));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantFlotaAny).mockResolvedValue({ error: null, empresa: { id: 7, nombre: "KT" }, session: { username: "ops" } } as never);
  vi.mocked(obtenerVehiculoAccesible).mockResolvedValue({ id: 3, placa: "P-123ABC", en_taller: 0, empresa_id: 7, odometro_funcional: 1 } as never);
  vi.mocked(query).mockResolvedValue([] as never);
  vi.mocked(execute).mockResolvedValue({ insertId: 91, affectedRows: 1 } as never);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /flota/servicios (compra) — F1: candado sin fugas", () => {
  it("camino feliz: INSERT ok, RELEASE_LOCK = 1 → la conexión vuelve al pool, nunca se destruye", async () => {
    const c = crearCx(); usaPool(c);
    const res = await compra();
    expect(res.status).toBe(200);
    expect(liberoLock(c)).toBe(true);
    expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });

  it("sin candado la compra NO se registra: 503 controlado con mensaje claro, nada escrito, reintento seguro", async () => {
    usaPool(new Error("pool agotado"));
    const res = await compra();
    expect(res.status).toBe(503); expect((await res.json()).error).toMatch(/No se pudo comprobar si esta compra ya fue registrada/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("GET_LOCK lanza excepción → 503, no se registra y la conexión (estado incierto) se DESTRUYE, nunca vuelve al pool", async () => {
    const c = crearCx({ get: () => { throw new Error("conexión perdida"); } }); usaPool(c);
    const res = await compra();
    expect(res.status).toBe(503); expect(execute).not.toHaveBeenCalled();
    expect(c.destroy).toHaveBeenCalledTimes(1); expect(c.release).not.toHaveBeenCalled();
  });

  it.each([[0], [null]])("GET_LOCK = %s (otra solicitud lo tiene) → 503, no se registra y la conexión (sin candado) vuelve al pool sin RELEASE_LOCK", async (l) => {
    const c = crearCx({ get: () => [[{ l }]] }); usaPool(c);
    expect((await compra()).status).toBe(503); expect(execute).not.toHaveBeenCalled();
    expect(liberoLock(c)).toBe(false);
    expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });

  it.each([
    ["excepción", () => { throw new Error("socket cerrado"); }], ["0", () => [[{ l: 0 }]]], ["NULL", () => [[{ l: null }]]],
  ])("RELEASE_LOCK %s → la conexión se DESTRUYE y la respuesta no cambia", async (_n, rel) => {
    const c = crearCx({ rel }); usaPool(c);
    expect((await compra()).status).toBe(200);
    expect(c.destroy).toHaveBeenCalledTimes(1); expect(c.release).not.toHaveBeenCalled();
  });

  it("compra duplicada (return anticipado) → responde duplicado y libera el candado acreditado", async () => {
    const c = crearCx(); usaPool(c);
    vi.mocked(query).mockImplementation((async (sql: string) => (String(sql).includes("idempotency_key") ? [{ id: 55 }] : [])) as never);
    const res = await compra();
    const j = await res.json();
    expect(j).toMatchObject({ id: 55, duplicado: true });
    expect(execute).not.toHaveBeenCalled(); // no se inserta
    expect(liberoLock(c)).toBe(true); expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });

  it("error SQL en TODOS los INSERT → el error se propaga, pero el candado se libera igual (finally)", async () => {
    const c = crearCx(); usaPool(c);
    vi.mocked(execute).mockRejectedValue(Object.assign(new Error("boom"), { code: "ER_BAD_FIELD_ERROR", errno: 1054 }));
    const res = await compra().catch((e) => e);
    expect(res instanceof Error || (res as Response).status >= 400).toBe(true);
    expect(liberoLock(c)).toBe(true); expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });

  it("error SQL en las consultas de la comprobación de duplicado → pase lo que pase, el candado se libera una sola vez (antes se fugaba la conexión)", async () => {
    const c = crearCx(); usaPool(c);
    vi.mocked(query).mockImplementation((async (sql: string) => { if (String(sql).includes("flota_servicios")) throw Object.assign(new Error("deadlock"), { errno: 1213 }); return []; }) as never);
    await compra().catch(() => undefined);   // `compraDuplicadaReciente` tolera internamente columnas ausentes; lo que importa aquí es la liberación
    expect(liberoLock(c)).toBe(true); expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });

  it("30 solicitudes concurrentes con pool de 5, GET_LOCK/RELEASE_LOCK/INSERT con fallos intermitentes: no queda ninguna conexión en uso", async () => {
    const LIMITE = 5; let enUso = 0; let pico = 0; let n = 0;
    const getConnection = vi.fn(async () => {
      n += 1; const i = n;
      if (enUso >= LIMITE) throw new Error("pool agotado");
      enUso += 1; pico = Math.max(pico, enUso);
      const c = crearCx({ get: i % 9 === 0 ? () => { throw new Error("get"); } : undefined, rel: i % 4 === 0 ? () => { throw new Error("rel"); } : undefined });
      const salir = () => { enUso -= 1; }; c.release.mockImplementation(salir); c.destroy.mockImplementation(salir);
      await new Promise((r) => setTimeout(r, 1));
      return c;
    });
    vi.mocked(getPool).mockReturnValue({ getConnection } as never);
    let k = 0;
    vi.mocked(execute).mockImplementation((async () => { k += 1; if (k % 6 === 0) throw new Error("insert"); return { insertId: k, affectedRows: 1 }; }) as never);
    await Promise.allSettled(Array.from({ length: 30 }, () => compra()));
    expect(enUso).toBe(0); expect(pico).toBeLessThanOrEqual(LIMITE);
  });
});
