// API-18E (§2) — reproducción DETERMINISTA de la inanición del pool por adquisición anidada en `programarSolicitud` y de su corrección. Un pool falso de 4 conexiones modela el de la aplicación: cada programación retiene una conexión con
// su transacción; si además pide OTRA al pool (como hacía `asegurarCodigoPlanUnico`), con ≥ 4 programaciones simultáneas todas esperan una conexión que solo otra puede liberar. Empresas distintas → la serialización por empresa no interviene.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  let libres = 4; const cola: Array<() => void> = []; let anidado = false;
  const adquirir = () => new Promise<void>((res) => { if (libres > 0) { libres--; res(); } else cola.push(res); });
  const soltar = () => { const w = cola.shift(); if (w) w(); else libres++; };
  const conn = {
    beginTransaction: async () => undefined, commit: async () => undefined, rollback: async () => undefined, release: () => soltar(),
    query: async (sql: string) => {
      await new Promise((r) => setTimeout(r, 1)); const s = String(sql);
      if (s.includes("FOR UPDATE")) return [[{ id: 5, empresa_id: 1, cliente_id: 30, estado: "EN_REVISION", plan_id: null, version: 3, fecha_solicitada: "2099-01-15", hora_solicitada: null, referencia_cliente: null, observaciones: null }]];
      if (s.includes("FROM tms_clientes")) return [[{ id: 30 }]];
      if (s.includes("LIKE")) return [[]];
      return [[]];
    },
    execute: async (sql: string) => (String(sql).includes("INSERT INTO tms_planes_viaje") ? [{ insertId: 900, affectedRows: 1 }] : [{ affectedRows: 1 }]),
  };
  return { adquirir, soltar, conn, estado: () => ({ libres, esperando: cola.length }), reiniciar: () => { libres = 4; cola.length = 0; }, modo: () => anidado, fijarModo: (v: boolean) => { anidado = v; } };
});
vi.mock("@/lib/db", () => ({
  getPool: () => ({ getConnection: async () => { await h.adquirir(); return h.conn; } }),
  // `query()` del pool: pide su propia conexión y la devuelve (como el pool real).
  query: async () => { await h.adquirir(); try { await new Promise((r) => setTimeout(r, 1)); return []; } finally { h.soltar(); } },
  execute: vi.fn(),
}));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoria: vi.fn(), registrarAuditoriaTx: vi.fn() }));
vi.mock("@/lib/tms/paradas", () => ({ guardarParadasPlan: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/tms/vehiculo-solicitado-db", async (o) => ({ ...(await o<object>()), resolverVehiculoSolicitado: vi.fn(async () => ({ id: 1, nombre: "Camión" })) }));
vi.mock("@/lib/tms/codigo-plan", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tms/codigo-plan")>("@/lib/tms/codigo-plan"); const { query } = await import("@/lib/db");
  // Control: con `modo anidado` la generación vuelve a pedir una conexión al pool mientras la transacción retiene la suya (el defecto original).
  return { ...actual, asegurarCodigoPlanUnicoTx: vi.fn(async (conn, e, f, d) => { if (h.modo()) await (query as never as () => Promise<unknown>)(); return actual.asegurarCodigoPlanUnicoTx(conn, e, f, d); }) };
});
import { programarSolicitud } from "./solicitudes-cliente-operaciones";

const conPlazo = <T>(p: Promise<T>, ms: number) => Promise.race([p.then(() => "terminó" as const), new Promise<"ATASCADO">((r) => setTimeout(() => r("ATASCADO"), ms))]);
beforeEach(() => { h.reiniciar(); h.fijarModo(false); });

describe("programarSolicitud — sin adquisición anidada del pool", () => {
  it("CONTROL (defecto original): con la generación pidiendo otra conexión al pool, 8 programaciones simultáneas de 8 empresas dejan el pool atascado", async () => {
    h.fijarModo(true);
    expect(await conPlazo(Promise.all(Array.from({ length: 8 }, (_, i) => programarSolicitud(100 + i, 5, 3, "op", 1))), 400)).toBe("ATASCADO");
    expect(h.estado().libres).toBe(0);
  });
  it("CORREGIDO: 40 programaciones simultáneas (empresas distintas) con un pool de 4 terminan, todas con plan, y el pool regresa completo", async () => {
    const r = await Promise.all(Array.from({ length: 40 }, (_, i) => programarSolicitud(200 + i, 5, 3, "op", 1)));
    expect(r.every((x) => x.ok)).toBe(true); expect(h.estado()).toEqual({ libres: 4, esperando: 0 });
  });
  it("CORREGIDO, misma empresa: 40 programaciones simultáneas se serializan en memoria sin retener conexión mientras esperan (el pool nunca se agota)", async () => {
    let pico = 0; const orig = h.conn.beginTransaction; h.conn.beginTransaction = async () => { pico = Math.max(pico, 4 - h.estado().libres); return orig(); };
    const r = await Promise.all(Array.from({ length: 40 }, () => programarSolicitud(300, 5, 3, "op", 1)));
    h.conn.beginTransaction = orig; expect(r.every((x) => x.ok)).toBe(true); expect(pico).toBe(1); expect(h.estado()).toEqual({ libres: 4, esperando: 0 });
  });
});
