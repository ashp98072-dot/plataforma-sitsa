// RB.7 — CARRERA CANCELACIÓN ↔ PROGRAMACIÓN repetida y controlada contra la app real y MariaDB 11.8.9 desechable (datos sintéticos). La prueba RB.7 original dio UN HTTP 500 intermitente (cuerpo vacío)
// que desapareció al relanzar: aquí se repite la carrera muchas veces SIN reintentos automáticos, con ofsets distintos entre las dos solicitudes, y por cada 5xx se imprime el cuerpo y el registro del servidor
// de ese instante (tachado). Al final se exige cero 5xx y consistencia: ≤ 1 plan por orden, estado y plan_id coherentes, una sola solicitud del TMS y una sola auditoría de programación por orden.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, cancel, connect, empresas, get, post, uid, type Row } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>;
const slug = empresas.a.slug; const empresaId = empresas.a.empresaId;
beforeAll(async () => { ctx = await connect(); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const logApp = path.join(String(process.env.PS_DEMO_RUNDIR), "next.log");
const tam = () => (existsSync(logApp) ? statSync(logApp).size : 0);
const REDACTAR: [RegExp, string][] = [[/((?:cookie|authorization|x-lab-evidence|password|secret|token)["']?\s*[:=]\s*)[^\s,;"']+/gi, "$1[TACHADO]"], [/\b[0-9a-f]{40,}\b/gi, "[HEX]"]];
const logDesde = (o: number) => { let t = existsSync(logApp) ? readFileSync(logApp).subarray(o).toString("utf8") : ""; for (const [re, to] of REDACTAR) t = t.replace(re, to); return t.replace(/\x1b\[[0-9;]*m/g, ""); };

type Resp = { status: number; texto: string; json: Row };
const app = async (method: "GET" | "POST" | "PATCH", url: string, body?: unknown): Promise<Resp> => {
  const res = await fetch(`${BASE}${url.replace("{slug}", slug)}`, { method, headers: { cookie: ctx.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const texto = await res.text(); let json: Row = {}; try { json = JSON.parse(texto) as Row; } catch { /* no JSON */ }
  return { status: res.status, texto, json };
};
const solicitud = async (ref: string): Promise<Row> => { for (let i = 0; i < 80; i++) { const r = await ctx.rows("SELECT id, estado, plan_id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, ref]); if (r.length) return r[0]; await sleep(250); } throw new Error(`sin solicitud para ${ref}`); };
const ahora = async (id: number): Promise<Row> => (await ctx.rows("SELECT id, estado, plan_id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresaId, id]))[0];
const pedida = async (id: number) => { for (let i = 0; i < 80; i++) { const l = (await ctx.rows("SELECT cancellation_requested_at FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ?", [empresaId, id]))[0]; if (l?.cancellation_requested_at) return true; await sleep(250); } return false; };

type Intento = { ref: string; id: number; modo: string; c: Resp | { status: number }; p: Resp; log: string };
async function intento(modo: "simultanea" | "cancela-antes" | "programa-antes", perfil: number): Promise<Intento> {
  const ref = uid(); expect((await post("a", ref)).status).toBe(202);
  let sol = await solicitud(ref);
  const rev = await app("PATCH", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}`, { accion: "revisar", version: Number(sol.version) }); expect(rev.status, rev.texto).toBe(200);
  sol = await ahora(Number(sol.id)); const o = tam();
  const prog = () => app("POST", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}/programar`, { version: Number(sol.version), vehiculoSolicitadoPerfilId: perfil });
  const canc = async () => { const r = await cancel("a", ref); return { status: r.status }; };
  const retardo = modo === "simultanea" ? 0 : 8 + Math.floor(Math.random() * 25);
  const [c, p] = await Promise.all([modo === "programa-antes" ? sleep(retardo).then(canc) : canc(), modo === "cancela-antes" ? sleep(retardo).then(prog) : prog()]);
  await sleep(150);
  return { ref, id: Number(sol.id), modo, c, p, log: logDesde(o) };
}

describe("RB.7 carrera cancelación ↔ programación (repetida, sin reintentos)", () => {
  it("CC.1 60 carreras (3 modos × 20) en lotes de 4 concurrentes: cero 5xx y estado consistente", async () => {
    const cat = ((await app("GET", "/api/empresas/{slug}/tms/catalogos")).json.vehiculosSolicitables ?? []) as { id: number }[]; expect(cat.length).toBeGreaterThan(0);
    const modos = (["simultanea", "cancela-antes", "programa-antes"] as const).flatMap((m) => Array.from({ length: 20 }, () => m));
    const todos: Intento[] = [];
    for (let i = 0; i < modos.length; i += 4) todos.push(...(await Promise.all(modos.slice(i, i + 4).map((m) => intento(m, cat[0].id)))));
    const cincos = todos.filter((t) => t.p.status >= 500 || t.c.status >= 500 || t.p.status === 0);
    for (const t of cincos) console.log(`[RB7] 5xx modo=${t.modo} cancel=${t.c.status} programar=${t.p.status} cuerpo=${JSON.stringify(t.p.texto).slice(0, 300)} log=${JSON.stringify(t.log.slice(-2500))}`);
    const dist = new Map<string, number>(); for (const t of todos) { const k = `c${t.c.status}/p${t.p.status}`; dist.set(k, (dist.get(k) ?? 0) + 1); }
    console.log(`[RB7] carreras=${todos.length} distribucion=${JSON.stringify(Object.fromEntries(dist))} cincos=${cincos.length}`);
    // Consistencia de TODAS las carreras (también si hubo 5xx: nada a medias).
    for (const t of todos) {
      expect(await pedida(t.id), `${t.ref}: cancelación registrada`).toBe(true);
      const s = await ahora(t.id); const planes = Number((await ctx.rows("SELECT COUNT(*) n FROM tms_planes_viaje WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, t.ref]))[0].n);
      const sols = Number((await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, t.ref]))[0].n);
      const aud = Number((await ctx.rows("SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'programar_solicitud_cliente' AND detalle LIKE ?", [empresaId, `Solicitud #${t.id} %`]))[0].n);
      expect(sols, `${t.ref}: solicitudes`).toBe(1); expect(planes, `${t.ref}: planes`).toBeLessThanOrEqual(1);
      if (planes === 1) { expect(s.estado, t.ref).toBe("PROGRAMADA"); expect(s.plan_id, t.ref).not.toBeNull(); expect(aud, `${t.ref}: auditoría`).toBe(1); }
      else { expect(s.estado, t.ref).toBe("EN_REVISION"); expect(s.plan_id, t.ref).toBeNull(); expect(aud, `${t.ref}: auditoría`).toBe(0); }
      if (t.p.status === 200) expect(planes, `${t.ref}: 200 ⇒ plan`).toBe(1); else expect([409, 500]).toContain(t.p.status);
      if (t.p.status === 200) expect((await get("a", t.ref)).json).toMatchObject({ cancellation: { assessment: "OPERATIONS_MAY_CANCEL_PLAN", resolution: "PENDING" } });
    }
    expect(cincos.length, "5xx en la carrera cancelación/programación (ver [RB7] arriba)").toBe(0);
  }, 360000);
});
