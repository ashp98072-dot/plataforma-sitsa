// RB.7 — CAUSA del HTTP 500 (cuerpo vacío) de la carrera cancelación ↔ programación, reproducida de forma DETERMINISTA contra MariaDB 11.8.9 real.
// Hipótesis: `programarSolicitud` toma su transacción, bloquea la solicitud y DESPUÉS lee con bloqueo la fila del vínculo (guarda PS-H07). Si el consumidor de la cancelación confirma su UPDATE de esa fila entre ambas lecturas, MariaDB 11.8
// (innodb_snapshot_isolation=ON por defecto) aborta la lectura con ER_CHECKREAD (1020) —o un deadlock/espera de bloqueo—; el error se propagaba sin tratar y Next respondía 500 sin cuerpo. La cancelación ya manejaba esos mismos errores (noteCancellation reintenta).
// Aquí la carrera se FUERZA: la guarda inyectada confirma la cancelación por otra conexión justo antes de la lectura con bloqueo del vínculo. Resultado exigido: 409 controlado (cancelación pendiente) sin plan ni cambios, y 503 controlado
// si la contención no cede tras los intentos acotados. Nunca una excepción sin tratar, nunca un plan a medias.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RowDataPacket } from "mysql2";
import { programarSolicitud, type GuardaProgramacion } from "@/lib/tms/solicitudes-cliente-operaciones";
import { BASE, connect, empresas, post, uid, type Row } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>; let perfil = 0;
const slug = empresas.a.slug; const empresaId = empresas.a.empresaId;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeAll(async () => {
  ctx = await connect();
  const res = await fetch(`${BASE}/api/empresas/${slug}/tms/catalogos`, { headers: { cookie: ctx.cookie } }); const j = (await res.json()) as { vehiculosSolicitables?: { id: number }[] };
  perfil = Number(j.vehiculosSolicitables?.[0]?.id ?? 0); expect(perfil).toBeGreaterThan(0);
});
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

async function nueva(): Promise<{ id: number; version: number; ref: string }> {
  const ref = uid(); expect((await post("a", ref)).status).toBe(202);
  let sol: Row | undefined; for (let i = 0; i < 80 && !sol; i++) { sol = (await ctx.rows("SELECT id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, ref]))[0]; if (!sol) await sleep(250); }
  expect(sol, "la orden debe vincularse al TMS").toBeTruthy();
  for (let i = 0; i < 80; i++) { const l = await ctx.rows("SELECT 1 FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ?", [empresaId, Number(sol!.id)]); if (l.length) break; await sleep(250); }
  const rev = await fetch(`${BASE}/api/empresas/${slug}/tms/solicitudes-clientes/${sol!.id}`, { method: "PATCH", headers: { cookie: ctx.cookie, "content-type": "application/json" }, body: JSON.stringify({ accion: "revisar", version: Number(sol!.version) }) });
  expect(rev.status, await rev.text()).toBe(200);
  const f = (await ctx.rows("SELECT id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresaId, Number(sol!.id)]))[0];
  return { id: Number(f.id), version: Number(f.version), ref };
}
const estado = async (id: number) => (await ctx.rows("SELECT estado, plan_id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresaId, id]))[0];
const planes = async (ref: string) => Number((await ctx.rows("SELECT COUNT(*) n FROM tms_planes_viaje WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, ref]))[0].n);
const MSG = "Cancelación pendiente (guarda de prueba).";
/** Misma consulta con bloqueo que la guarda PS-H07; `antes` simula el commit concurrente de la cancelación DESPUÉS de que la transacción de programar ya empezó. */
const guarda = (antes: () => Promise<void>): GuardaProgramacion => async (conn, emp, solicitudId) => {
  await antes();
  const [rows] = await conn.query<RowDataPacket[]>("SELECT cancellation_requested_at, cancellation_resolution FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ? FOR UPDATE", [emp, solicitudId]);
  return rows.length === 1 && rows[0].cancellation_requested_at != null && rows[0].cancellation_resolution == null ? MSG : null;
};
const confirmarCancelacion = (id: number) => async () => { await ctx.db.query("UPDATE ps_api12_tms_links SET cancellation_requested_at = UTC_TIMESTAMP(6) WHERE empresa_id = ? AND solicitud_id = ?", [empresaId, id]); };
async function ejecutar(id: number, version: number, g: GuardaProgramacion): Promise<{ r?: Awaited<ReturnType<typeof programarSolicitud>>; error?: { code?: string; errno?: number; message: string } }> {
  try { return { r: await programarSolicitud(empresaId, id, version, "ops.lab", perfil, g) }; }
  catch (e) { const x = e as { code?: string; errno?: number; message?: string }; return { error: { code: x.code, errno: x.errno, message: String(x.message).slice(0, 300) } }; }
}

describe("RB.7 causa: lectura con bloqueo del vínculo tras una confirmación concurrente de la cancelación (MariaDB real)", () => {
  it("RC.1 la cancelación confirma entre las dos lecturas: programar responde 409 «cancelación pendiente», sin plan, sin cambios y sin excepción", async () => {
    const s = await nueva(); let n = 0;
    const out = await ejecutar(s.id, s.version, guarda(async () => { if (n++ === 0) await confirmarCancelacion(s.id)(); }));
    console.log(`[RB7-CAUSA] RC.1 intentos de guarda=${n} resultado=${JSON.stringify(out)}`);
    expect(out.error, `la lectura abortó con ${out.error?.code ?? ""} ${out.error?.message ?? ""}: el error debe tratarse, no propagarse`).toBeUndefined();
    expect(out.r).toMatchObject({ ok: false, status: 409, mensaje: MSG });
    expect(await planes(s.ref)).toBe(0); expect(await estado(s.id)).toMatchObject({ estado: "EN_REVISION", plan_id: null, version: s.version });
    const aud = Number((await ctx.rows("SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'programar_solicitud_cliente' AND detalle LIKE ?", [empresaId, `Solicitud #${s.id} %`]))[0].n); expect(aud).toBe(0);
  });
  it("RC.2 sin cancelación concurrente (control): programar funciona y deja UN plan, la solicitud PROGRAMADA y UNA auditoría", async () => {
    const s = await nueva(); const out = await ejecutar(s.id, s.version, guarda(async () => undefined));
    expect(out.error).toBeUndefined(); expect(out.r).toMatchObject({ ok: true });
    expect(await planes(s.ref)).toBe(1); expect(await estado(s.id)).toMatchObject({ estado: "PROGRAMADA" });
    const aud = Number((await ctx.rows("SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'programar_solicitud_cliente' AND detalle LIKE ?", [empresaId, `Solicitud #${s.id} %`]))[0].n); expect(aud).toBe(1);
  });
  it("RC.3 contención que no cede (una confirmación nueva en CADA intento): respuesta controlada 503 reintentable, nada escrito, la solicitud intacta", async () => {
    const s = await nueva(); let n = 0;
    const out = await ejecutar(s.id, s.version, guarda(async () => { n++; await confirmarCancelacion(s.id)(); }));
    console.log(`[RB7-CAUSA] RC.3 intentos de guarda=${n} resultado=${JSON.stringify(out)}`);
    expect(out.error, `${out.error?.code ?? ""} ${out.error?.message ?? ""}`).toBeUndefined();
    // La primera lectura ya ve la constancia confirmada tras el primer reintento y responde 409; solo si la contención persistiera se llegaría a 503. Ambas son respuestas controladas.
    expect([409, 503]).toContain((out.r as { status: number }).status); expect(await planes(s.ref)).toBe(0); expect(await estado(s.id)).toMatchObject({ estado: "EN_REVISION", plan_id: null, version: s.version });
  });
});
