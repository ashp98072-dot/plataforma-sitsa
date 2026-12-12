import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * H29 (F2) — POST /tms/planes: la PRIMERA conexión (candado) no se fuga si falla la segunda adquisición; y la conexión del candado
 * solo vuelve al pool si RELEASE_LOCK se acredita (si no, se destruye). Se ejercita el handler REAL con las mismas dependencias simuladas.
 */
vi.mock("@/lib/db", () => ({ execute: vi.fn(), getPool: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoria: vi.fn(), registrarAuditoriaTx: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantProgramacion: vi.fn(), requireTenantProgramacionOTms: vi.fn() }));
vi.mock("@/lib/flota/schema", () => ({ asegurarSchemaFlota: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/operaciones/disponibilidad", () => ({
  listarDisponibilidadVehiculos: vi.fn(() => Promise.resolve({ vehiculos: [], resumen: {} })),
  placasDisponiblesParaPlan: vi.fn(() => []),
}));
vi.mock("@/lib/operaciones/disponibilidad-personal", () => ({ listarDisponibilidadPersonal: vi.fn(() => Promise.resolve([])) }));
vi.mock("@/lib/tms/codigo-plan", () => ({ asegurarCodigoPlanUnico: vi.fn(), generarCodigoPlan: vi.fn() }));
vi.mock("@/lib/tms/paradas", () => ({
  guardarParadasPlan: vi.fn(() => Promise.resolve({ ok: true })),
  listarParadasDePlanes: vi.fn(() => Promise.resolve(new Map())),
}));
vi.mock("@/lib/flota/acceso", () => ({ obtenerVehiculoAccesible: vi.fn() }));
vi.mock("@/lib/flota/pilotos", () => ({ vehiculoPorPlaca: vi.fn() }));
vi.mock("@/lib/tms/viaticos", () => ({
  listarViaticosRechazadosDelPlan: vi.fn(() => Promise.resolve([])),
  personalRecienAsignadoDelPlan: vi.fn(() => Promise.resolve([])),
  sincronizarViaticosPlan: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/lib/tms/plan-comunes", () => ({ upsertLugar: vi.fn(() => Promise.resolve(1)), guardarAuxiliaresPlan: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/tms/personal-resolucion", () => ({ personalDesdeEmpleado: vi.fn(() => Promise.resolve(null)), validarPersonalId: vi.fn() }));
vi.mock("@/lib/tms/vehiculo-solicitado-db", async (importOriginal) => (await import("@/lib/tms/vehiculo-solicitado-db.fixture")).conVehiculoSolicitado(await importOriginal<object>()));

vi.mock("@/lib/tms/cuadrilla", () => ({
  CuadrillaError: class CuadrillaError extends Error { status = 400; },
  cuadrillaDePlanes: vi.fn(async () => new Map()),
  resolverCuadrilla: vi.fn(async () => []),
  validarCuadrillaRoles: vi.fn(async () => undefined),
  guardarCuadrillaPlan: vi.fn(async () => undefined),
}));

import { getPool, query } from "@/lib/db";
import { resolverCuadrilla } from "@/lib/tms/cuadrilla";
import { requireTenantProgramacion } from "@/lib/tenant";
import { asegurarCodigoPlanUnico } from "@/lib/tms/codigo-plan";
import { POST } from "./route";

const ctx = { params: Promise.resolve({ slug: "kt-monaco" }) };
const post = (body: unknown) => POST(new Request("http://x/api", { method: "POST", body: JSON.stringify({ vehiculoSolicitadoPerfilId: 1, ...(body as object) }) }), ctx);

const PLAN = {
  fechaPlan: "2026-11-13", horaCarga: "08:00", tipoViaje: "Tercerizado", pilotoExternoNombre: "Juan Externo",
  auxiliaresExternos: [], unidadExternaPlaca: "ext-999", unidadExternaDescripcion: "Rastra", transportistaExterno: "Transportes ABC", costoTercerizado: 1500,
};


type Cx = ReturnType<typeof crearCx>;
function crearCx(opts: { get?: () => unknown; rel?: () => unknown } = {}) {
  return {
    beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(), destroy: vi.fn(),
    query: vi.fn(async (sql: string) => {
      if (String(sql).includes("GET_LOCK")) { const r = opts.get ? opts.get() : [[{ l: 1 }]]; return r; }
      if (String(sql).includes("RELEASE_LOCK")) { const r = opts.rel ? opts.rel() : [[{ l: 1 }]]; return r; }
      return [[]];
    }),
    execute: vi.fn(async () => [{ insertId: 55, affectedRows: 1 }]),
  };
}
const CUADRILLA = { cuadrilla: [{ tipo: "INTERNO", empleadoId: 5 }] };
const poolCon = (...cx: Array<Cx | Error>) => {
  const getConnection = vi.fn();
  cx.forEach((c) => (c instanceof Error ? getConnection.mockRejectedValueOnce(c) : getConnection.mockResolvedValueOnce(c)));
  vi.mocked(getPool).mockReturnValue({ getConnection } as never);
  return getConnection;
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantProgramacion).mockResolvedValue({ error: null, empresa: { id: 7, nombre: "KT" }, session: { username: "ops", id: 3 } } as never);
  vi.mocked(query).mockResolvedValue([] as never);
  vi.mocked(asegurarCodigoPlanUnico).mockResolvedValue("PLAN-20261113-001");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /tms/planes — F2: segunda adquisición de conexión", () => {
  it("si falla la segunda, la primera se devuelve al pool (sin candado, sin destroy) y el error se propaga", async () => {
    const lock = crearCx();
    poolCon(lock, new Error("pool agotado"));
    await expect(post({ ...PLAN, ...CUADRILLA })).rejects.toThrow("pool agotado");
    expect(lock.release).toHaveBeenCalledTimes(1);
    expect(lock.destroy).not.toHaveBeenCalled();
    expect(lock.query).not.toHaveBeenCalled(); // GET_LOCK nunca se llegó a ejecutar
  });
});

describe("POST /tms/planes — candado: GET_LOCK / RELEASE_LOCK", () => {
  it("camino feliz: RELEASE_LOCK = 1 → ambas conexiones se devuelven al pool, ninguna se destruye", async () => {
    const lock = crearCx(); const conn = crearCx();
    poolCon(lock, conn);
    const res = await post({ ...PLAN, ...CUADRILLA });
    expect(res.status).toBeLessThan(500);
    expect(lock.release).toHaveBeenCalledTimes(1); expect(lock.destroy).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledTimes(1); expect(conn.destroy).not.toHaveBeenCalled();
  });

  it("GET_LOCK lanza excepción → 409, el estado del candado es incierto: la conexión del candado se DESTRUYE (no se devuelve)", async () => {
    const lock = crearCx({ get: () => { throw new Error("conexión perdida"); } }); const conn = crearCx();
    poolCon(lock, conn);
    const res = await post({ ...PLAN, ...CUADRILLA });
    expect(res.status).toBe(409);
    expect(lock.destroy).toHaveBeenCalledTimes(1); expect(lock.release).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledTimes(1); expect(conn.beginTransaction).not.toHaveBeenCalled();
  });

  it("GET_LOCK devuelve 0 (timeout) → 409, no se llama RELEASE_LOCK y la conexión (sin candado) vuelve al pool", async () => {
    const lock = crearCx({ get: () => [[{ l: 0 }]] }); const conn = crearCx();
    poolCon(lock, conn);
    const res = await post({ ...PLAN, ...CUADRILLA });
    expect(res.status).toBe(409);
    expect(lock.query.mock.calls.some((c) => String(c[0]).includes("RELEASE_LOCK"))).toBe(false);
    expect(lock.release).toHaveBeenCalledTimes(1); expect(lock.destroy).not.toHaveBeenCalled();
  });

  it.each([
    ["RELEASE_LOCK lanza excepción", () => { throw new Error("socket cerrado"); }],
    ["RELEASE_LOCK devuelve 0 (candado de otra sesión)", () => [[{ l: 0 }]]],
    ["RELEASE_LOCK devuelve NULL (el candado no existe)", () => [[{ l: null }]]],
  ])("%s → la conexión del candado se DESTRUYE, no vuelve al pool; la respuesta no cambia", async (_n, rel) => {
    const lock = crearCx({ rel }); const conn = crearCx();
    poolCon(lock, conn);
    const res = await post({ ...PLAN, ...CUADRILLA });
    expect(res.status).toBeLessThan(500);
    expect(lock.destroy).toHaveBeenCalledTimes(1); expect(lock.release).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  it("error SQL posterior en la transacción → rollback, 500, y aun así se acredita RELEASE_LOCK y se libera la conexión del candado", async () => {
    const lock = crearCx(); const conn = crearCx();
    vi.mocked(resolverCuadrilla).mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "ER_BAD_FIELD_ERROR", errno: 1054, sqlMessage: "Unknown column" }));
    poolCon(lock, conn);
    const res = await post({ ...PLAN, ...CUADRILLA });
    expect(res.status).toBe(500);
    expect(conn.rollback).toHaveBeenCalled(); expect(conn.release).toHaveBeenCalledTimes(1);
    expect(lock.query.mock.calls.some((c) => String(c[0]).includes("RELEASE_LOCK"))).toBe(true);
    expect(lock.release).toHaveBeenCalledTimes(1); expect(lock.destroy).not.toHaveBeenCalled();
  });
});

describe("POST /tms/planes — solicitudes concurrentes con pool acotado", () => {
  it("40 solicitudes sobre un pool de 6 conexiones (una segunda adquisición falla en algunas): al final no queda ninguna conexión en uso", async () => {
    const LIMITE = 6; let enUso = 0; let pico = 0; let n = 0;
    const getConnection = vi.fn(async () => {
      n += 1;
      if (n % 7 === 0) throw new Error("cola llena"); // falla intermitente de adquisición
      if (enUso >= LIMITE) throw new Error("pool agotado");
      enUso += 1; pico = Math.max(pico, enUso);
      await new Promise((r) => setTimeout(r, 1));
      const c = crearCx({ rel: n % 5 === 0 ? () => { throw new Error("rel"); } : undefined });
      const dejar = () => { enUso -= 1; };
      c.release.mockImplementation(dejar); c.destroy.mockImplementation(dejar);
      return c;
    });
    vi.mocked(getPool).mockReturnValue({ getConnection } as never);
    await Promise.allSettled(Array.from({ length: 40 }, () => post({ ...PLAN, ...CUADRILLA })));
    expect(enUso).toBe(0);
    expect(pico).toBeLessThanOrEqual(LIMITE);
  });
});
