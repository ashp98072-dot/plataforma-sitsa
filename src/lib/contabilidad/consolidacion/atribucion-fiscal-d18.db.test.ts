// NOVALVION B09 / D18 — Atribución fiscal de viajes con SERVICIOS REALES (asignarEntidadFiscalViaje → conTransaccionFiscal → autorizarFiscalB1Tx) sobre el esquema consolidado:
// autorización, revocación, concurrencia y escrituras rechazadas. Solo bases desechables y datos sintéticos. Ninguna llamada FEL.
import type { Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { habilitado, montarBase, nuevoNombreBase, type Base } from "./base-consolidada";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/contabilidad/reportes/estados-lab", async importOriginal => { const o = await importOriginal<typeof import("@/lib/contabilidad/reportes/estados-lab")>(); return { ...o, exigirLab: process.env.CONS_GUARDA_REAL === "SI" ? o.exigirLab : async () => {} }; });
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => {} }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => {} }));
import { asignarEntidadFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";
import { fixtures } from "../../../../scripts/ci/rep-sem/lib/entorno.mjs";

const d = habilitado ? describe : describe.skip;
// Misma traducción que la ruta HTTP (entidad-fiscal/route.ts): ErrorTransaccionFiscal.codigo → estado.
const status = (e: unknown) => { const x = e as { status?: number; codigo?: string; name?: string }; if (typeof x.status === "number") return x.status; if (x.codigo) return x.codigo === "NO_AUTORIZADO" ? 403 : x.codigo === "ENTRADA_INVALIDA" ? 400 : x.codigo === "CONFLICTO" ? 409 : 503; return /AccesoFiscalB1/.test(String(x.name ?? "")) ? 403 : 0; };
const falla = async (p: Promise<unknown>) => p.then(() => 0, e => { if (process.env.D18_DEBUG) console.log("ERR", (e as Error).message); return status(e); });

d("D18: atribución fiscal de viajes con servicios reales", () => {
  let b: Base, cliente: number;
  const q = (s: string, p: unknown[] = []) => b.q(s, p);
  const plan = () => fixtures(b.pool, "real").plan(1, cliente);
  const entidadDe = async (p: number) => { const r = await q("SELECT entidad_fiscal_id e FROM tms_planes_viaje WHERE id=?", [p]); return r[0].e == null ? null : Number(r[0].e); };
  const hist = async (p: number) => q("SELECT entidad_anterior_id a, entidad_nueva_id n, usuario_id u FROM tms_viaje_atribucion_fiscal_historial WHERE plan_id=? ORDER BY id", [p]);
  const asignar = (usuarioId: number, planId: number, entidadId: number, motivo = "Clasificación sintética D18", empresaId = 1) => asignarEntidadFiscalViaje({ empresaId, usuarioId, planId, entidadId, motivo });
  beforeAll(async () => {
    b = await montarBase(nuevoNombreBase()); state.pool = b.pool;
    cliente = await fixtures(b.pool, "real").clienteTms(1);
    await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1),(1,?,11,1)", [cliente, cliente]);
    await b.pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (1,'HABILITADO',1,91)");
  }, 240000);
  afterAll(async () => { await b?.cerrar(); });

  it("autorización: sin B1, solo-consulta y otra empresa se rechazan sin escribir; datos inválidos se rechazan (400)", async () => {
    const p = await plan();
    for (const u of [93, 92]) expect(await falla(asignar(u, p, 10)), `u${u}`).toBe(403);
    expect(await falla(asignar(98, p, 10))).toBeGreaterThanOrEqual(400);                       // u98 no pertenece a la empresa 1
    expect(await falla(asignar(91, p, 10, "  "))).toBe(400);
    expect(await falla(asignar(91, p, 10, "x".repeat(501)))).toBe(400);
    expect(await falla(asignar(91, p, -1))).toBe(400);
    expect(await falla(asignar(91, p, 20))).toBe(403);                                           // entidad de OTRA empresa: u91 no tiene B1 allí
    expect(await entidadDe(p)).toBeNull(); expect(await hist(p)).toEqual([]);
  });

  it("autorizado: asigna, reasigna, es idempotente al repetir y deja historial encadenado con el usuario real", async () => {
    const p = await plan();
    await asignar(91, p, 10); expect(await entidadDe(p)).toBe(10);
    await asignar(91, p, 10); expect((await hist(p)).length).toBe(1);                            // repetir la misma atribución no escribe otra fila
    await asignar(91, p, 11); expect(await entidadDe(p)).toBe(11);
    expect((await hist(p)).map(h => [h.a, h.n, Number(h.u)])).toEqual([[null, 10, 91], [10, 11, 91]]);
  });

  it("revocación: al revocar la asignación B1 el efecto es inmediato, solo sobre esa entidad, y se recupera al restituirla", async () => {
    const p = await plan();
    await asignar(94, p, 10);                                                                     // u94: B1 con gestión solo en la entidad 10
    expect(await falla(asignar(94, p, 11))).toBe(403);                                           // no en la 11
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94");
    try {
      expect(await falla(asignar(94, p, 10, "otro motivo"))).toBe(403);
      const p2 = await plan(); expect(await falla(asignar(94, p2, 10))).toBe(403); expect(await entidadDe(p2)).toBeNull();
    } finally { await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94"); }
    const p3 = await plan(); await asignar(94, p3, 10); expect(await entidadDe(p3)).toBe(10);
    expect((await hist(p)).length).toBe(1);                                                       // la revocación no tocó lo ya atribuido ni el historial
  });

  it("escrituras rechazadas: sin vínculo vigente, con facturación y con reporte económico NO modifican el viaje ni el historial", async () => {
    const p = await plan(); await asignar(91, p, 10);
    await b.pool.query("UPDATE tms_cliente_entidad_fiscal SET vigente=0 WHERE empresa_id=1 AND cliente_id=? AND entidad_id=11", [cliente]);
    try { expect(await falla(asignar(91, p, 11))).toBe(409); } finally { await b.pool.query("UPDATE tms_cliente_entidad_fiscal SET vigente=1 WHERE empresa_id=1 AND cliente_id=? AND entidad_id=11", [cliente]); }
    const pf = await plan(); await asignar(91, pf, 10);
    const c = await b.pool.getConnection(); try { await c.query("SET FOREIGN_KEY_CHECKS=0"); await c.query("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (999999,?,1.00)", [pf]); await c.query("SET FOREIGN_KEY_CHECKS=1"); } finally { c.release(); }
    expect(await falla(asignar(91, pf, 11))).toBe(409);
    expect(await entidadDe(p)).toBe(10); expect(await entidadDe(pf)).toBe(10);
    expect((await hist(p)).length).toBe(1); expect((await hist(pf)).length).toBe(1);
  });

  it("concurrencia: 24 reasignaciones simultáneas del mismo viaje entre 10 y 11 (usuarios distintos) dejan UNA entidad final y un historial encadenado sin saltos ni duplicados", async () => {
    const p = await plan(); await asignar(91, p, 10);
    const usuarios = [91, 94];
    const rs = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => asignar(usuarios[i % 2], p, i % 2 === 0 ? 11 : 10, `carrera ${i}`)));
    const ok = rs.filter(r => r.status === "fulfilled").length;
    for (const r of rs) if (r.status === "rejected") expect([403, 409]).toContain(status(r.reason));   // u94 intentando la 11 → 403; nunca un error interno
    const h = await hist(p), final = await entidadDe(p);
    expect(h.length).toBeGreaterThanOrEqual(1); expect(h.length).toBeLessThanOrEqual(ok + 1);
    for (let i = 1; i < h.length; i++) expect(h[i].a, `eslabón ${i}`).toBe(h[i - 1].n);           // cadena sin saltos
    expect(h[h.length - 1].n).toBe(final);
    expect(h.every(x => x.a !== x.n)).toBe(true);                                                  // jamás una fila no-op
    expect([10, 11]).toContain(final);
  });

  it("concurrencia con revocación: una revocación B1 simultánea nunca deja una atribución hecha por quien ya no estaba autorizado después del commit de la revocación", async () => {
    const p = await plan();
    const tareas = [...Array.from({ length: 10 }, (_, i) => asignar(94, p, 10, `intento ${i}`).then(() => "ok", e => `e${status(e)}`)),
      b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94").then(() => "revocada")];
    try {
      await Promise.all(tareas);
      const p2 = await plan(); expect(await falla(asignar(94, p2, 10))).toBe(403);                // tras la revocación, nada nuevo
      expect(await entidadDe(p2)).toBeNull();
    } finally { await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94"); }
    expect((await hist(p)).length).toBeLessThanOrEqual(1);                                         // a lo sumo UNA clasificación inicial (las demás son idempotentes)
  });
});
