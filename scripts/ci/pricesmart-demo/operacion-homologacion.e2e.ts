// PRICESMART-CIERRE-02 — OPERACIÓN INTERNA de Operaciones (bandeja PriceSmart, «Reconocer», resolución de cancelaciones) en el SANDBOX DE HOMOLOGACIÓN, contra la app real
// (`next dev` con el runtime de homologación y, en OP.10, `next start` con el runtime DESHABILITADO), MariaDB 11.8.9 real y desechable, el esquema `sandbox_api02_homolog_test1`
// aprovisionado por el paquete real y la CUENTA RESTRINGIDA real de la aplicación. SIN banderas de laboratorio. Datos ficticios; nada sale del servidor desechable.
// Lo ejecuta run-linux.mjs tras las pruebas de arranque del mismo escenario (`open` paso 1 y `prod-disabled`).
// Para que haya vinculaciones que reconocer CON empresa asignada, las órdenes de la empresa B llevan una fecha de entrega pasada: el TMS las rechaza (REJECTED_BY_TMS → BLOCKED),
// igual que API13.8; el mapeo no se toca.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "@/lib/session";
import { hashPassword } from "@/lib/password";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { reconocerVinculacionTx } from "../../../src/lib/integrations/pricesmart/operacion/reconocimiento";
import { DIRECTORIO_INDICADOR, leerIndicadorRestauracion, sigueLibre } from "../../../src/lib/integrations/pricesmart/operacion/indicador-restauracion";
import { BASE, cancel, connect, empresas, labOrder, post, uid, type Row } from "./e2e-support";

const scenario = String(process.env.PS_HB_SCENARIO); const runDir = String(process.env.PS_DEMO_RUNDIR);
const killFile = String(process.env.PS_HB_KILLFILE); const dataFile = path.join(runDir, "op-hb.json");

// Indicador de restauración publicado por ROOT en su ruta FIJA (formato de la propuesta PRICESMART-CIERRE-02-INDICADOR-RESTAURACION.md). El runner de CI es desechable y tiene sudo
// sin contraseña; si no lo hubiera, la prueba FALLA (no se omite en silencio). Escritura atómica: archivo temporal en el mismo directorio + rename.
const IND = `${DIRECTORIO_INDICADOR}/restauracion`;
const comoRoot = (script: string) => { const r = spawnSync("sudo", ["-n", "sh", "-c", `set -e; ${script}`], { encoding: "utf8" }); if (r.status !== 0) throw new Error(`sudo falló (${r.status}): ${r.stderr}`); };
const publicar = (estado: string, generacion: number, opciones: { dueno?: string; modo?: string } = {}) => comoRoot(
  `install -d -o root -g root -m 0755 ${DIRECTORIO_INDICADOR}; umask 022; printf 'ESTADO=${estado}\\nGENERACION=${generacion}\\n' > ${DIRECTORIO_INDICADOR}/.nuevo; ` +
  `chown ${opciones.dueno ?? "root:root"} ${DIRECTORIO_INDICADOR}/.nuevo; chmod ${opciones.modo ?? "0644"} ${DIRECTORIO_INDICADOR}/.nuevo; mv -f ${DIRECTORIO_INDICADOR}/.nuevo ${IND}`);
let generacion = 100; const libre = () => { generacion++; publicar("LIBRE", generacion); return generacion; };

let ctx: Awaited<ReturnType<typeof connect>>; let sandboxId = "";
beforeAll(async () => {
  ctx = await connect(); sandboxId = String((await ctx.rows("SELECT sandbox_id FROM novalvion_environment WHERE id = 1"))[0].sandbox_id); libre();
  // CIERRE-02B: usuarios FICTICIOS del personal en el esquema desechable, con contraseña aleatoria de ESTA corrida (hash scrypt de la app); se inicia sesión de verdad en el proceso de Operaciones.
  for (const u of [OPS1, OPS2, LECTOR]) {
    const { salt, passwordHash } = hashPassword(u.password);
    await ctx.db.query("INSERT INTO usuarios (username, password_hash, salt, nombre, rol_global, activo, acceso_todas_empresas) VALUES (?, ?, ?, 'Operaciones Ficticio', ?, 1, 1) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), salt = VALUES(salt)", [u.username, passwordHash, salt, u.rol]);
  }
});
afterAll(async () => { await ctx.db.end(); });
const rows: typeof ctx.rows = (...a) => ctx.rows(...a);
const A = () => empresas.a; const B = () => empresas.b;
const waitFor = async (fn: () => Promise<boolean>, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 400)); } return false; };
// Adelanta los reintentos. El consumidor de la app trabaja a la vez sobre las mismas filas: un deadlock del MOTOR en ESTE ajuste de prueba se repite (como en homologation-boot.e2e.ts).
const due = async () => { for (const sql of ["UPDATE ps_api01_outbox SET next_attempt_at = UTC_TIMESTAMP(6) WHERE status = 'PENDING'", "UPDATE ps_api13_link_jobs SET next_attempt_at = UTC_TIMESTAMP(6) WHERE status = 'PENDING'"]) { for (let i = 0; i < 6; i++) { try { await ctx.db.query(sql); break; } catch (e) { if ((e as { code?: string }).code !== "ER_LOCK_DEADLOCK" || i === 5) throw e; } } } };
const solicitud = async (empresaId: number, id: string) => (await rows("SELECT id, estado FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, id]))[0] as Row | undefined;
const job = async (id: string) => (await rows("SELECT HEX(order_id) AS hex, empresa_id, status, attempts, ack_by, ack_at FROM ps_api13_link_jobs WHERE external_order_id = ?", [id]))[0] as Row | undefined;
const link = async (empresaId: number, solicitudId: number) => (await rows("SELECT cancellation_requested_at, cancellation_resolution, cancellation_resolved_by, cancellation_resolution_note FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ?", [empresaId, solicitudId]))[0] as Row;
const auditsDe = async (accion: string, like: string) => rows("SELECT usuario, detalle FROM auditoria WHERE accion = ? AND detalle LIKE ?", [accion, like]);
const contexto = () => `[PriceSmart homologación · ${sandboxId}]`;
const reconocible = (j: Row | undefined) => !!j && j.empresa_id != null && j.ack_at == null && (["BLOCKED", "EXHAUSTED"].includes(String(j.status)) || (String(j.status) === "PENDING" && Number(j.attempts) > 0));

type Usuario = { username: string; rol: string; password: string };
const pw = () => `Ficticia-${randomBytes(12).toString("hex")}`;
const OPS1: Usuario = { username: "ops.hb", rol: "Admin", password: pw() }; const OPS2: Usuario = { username: "ops.hb2", rol: "Admin", password: pw() };
const LECTOR: Usuario = { username: "lector.hb", rol: "Visualizador", password: pw() };
/** CIERRE-02B: el proceso de OPERACIONES (`next start` con su cuenta y su rol). Las pruebas de Operaciones van contra él; las de la API M2M, contra el proceso M2M (BASE). */
const OPS_BASE = `http://127.0.0.1:${process.env.PS_HB_OPS_PORT ?? "0"}`;
const sesiones = new Map<string, string>();
/** Login REAL por la API del proceso indicado; devuelve la cookie de sesión (o null si no hubo sesión). */
async function login(base: string, u: Usuario): Promise<{ status: number; cookie: string | null }> {
  const r = await fetch(`${base}/api/auth/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u.username, password: u.password }) });
  const c = r.headers.getSetCookie().find((x) => x.startsWith(`${SESSION_COOKIE}=`)); return { status: r.status, cookie: c ? c.split(";")[0] : null };
}
const cookieDe = async (u: Usuario) => { if (!sesiones.has(u.username)) { const l = await login(OPS_BASE, u); expect(l.status, `login ${u.username}`).toBe(200); sesiones.set(u.username, l.cookie!); } return sesiones.get(u.username)!; };
type Resp = { status: number; json: Row };
async function ops(method: "GET" | "POST", slug: string, ruta: "" | "/reconocer" | "/cancelacion", cookie: string | null, body?: unknown, base = OPS_BASE): Promise<Resp> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${base}/api/empresas/${slug}/tms/solicitudes-clientes/pricesmart${ruta}`, { method, redirect: "manual",
      headers: { accept: "application/json", ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    try { return { status: res.status, json: (text ? JSON.parse(text) : {}) as Row }; }
    catch { if (attempt >= 2 || !text.trimStart().startsWith("<")) return { status: res.status, json: {} }; await new Promise((r) => setTimeout(r, 1500)); }   // `next dev` compila en el primer uso
  }
}

// ---------------------------------------------------------------- escenario «open» (`next dev`, runtime de homologación habilitado con proveedores SINTÉTICOS de prueba)
type Datos = { canc: Record<string, { id: string; solicitudId: number }>; jobs: Record<string, { id: string; hex: string }> };
const D: Datos = { canc: {}, jobs: {} };
async function vinculadaConCancelacion(key: "a" | "b", empresaId: number) {
  const id = uid(); expect((await post(key, id)).status).toBe(202);
  expect(await waitFor(async () => { await due(); return (await solicitud(empresaId, id)) !== undefined; })).toBe(true);
  expect((await cancel(key, id)).status).toBe(202);
  const s = await solicitud(empresaId, id); return { id, solicitudId: Number(s!.id) };
}

describe.skipIf(scenario !== "open")("CIERRE-02 datos recibidos por la API M2M en el sandbox de homologación (`next dev`)", () => {
  it("OP.1 datos: cancelaciones pedidas sobre solicitudes vinculadas (empresas A y B) y vinculaciones RECHAZADAS por el TMS con empresa asignada (empresa B)", async () => {
    D.canc.c = await vinculadaConCancelacion("b", B().empresaId); D.canc.o1 = await vinculadaConCancelacion("b", B().empresaId); D.canc.a = await vinculadaConCancelacion("a", A().empresaId);
    for (const k of ["r", "c", "g5", "rb", "o1"]) { const id = uid(); expect((await post("b", id, labOrder(id, { deliveryDate: "2020-01-01" }))).status).toBe(202); D.jobs[k] = { id, hex: "" }; }
    for (const k of Object.keys(D.jobs)) {
      expect(await waitFor(async () => { await due(); return reconocible(await job(D.jobs[k].id)); }), `vinculación ${k} reconocible`).toBe(true);
      D.jobs[k].hex = String((await job(D.jobs[k].id))!.hex);
    }
    writeFileSync(dataFile, JSON.stringify(D));   // el proceso de Operaciones (escenario `prod-disabled`) trabaja sobre estos datos YA recibidos
  });
});

// ---------------------------------------------------------------- escenario «prod-disabled»: el PROCESO DE OPERACIONES (`next start`, su cuenta y su rol) con el runtime M2M DESHABILITADO
describe.skipIf(scenario !== "prod-disabled")("CIERRE-02/02B operación interna en el proceso de Operaciones del sandbox (cuenta restringida `ops`, login real)", () => {
  beforeAll(() => { Object.assign(D, JSON.parse(readFileSync(dataFile, "utf8")) as Datos); });

  it("OP.2 la bandeja funciona en homologación (sin banderas de laboratorio) y solo muestra lo de la empresa de la sesión", async () => {
    const c = await cookieDe(OPS1);
    const b = await ops("GET", B().slug, "", c); expect(b.status).toBe(200); expect(b.json.enabled).toBe(true);
    const idsB = (b.json.pendientes as Row[]).map((p) => p.id); for (const k of ["r", "c", "g5", "rb", "o1"]) expect(idsB).toContain(D.jobs[k].hex);
    expect((b.json.origen as Row[]).find((o) => o.solicitudId === D.canc.c.solicitudId)).toMatchObject({ cancelacionPendiente: true, cancelacionResolucion: null });
    expect((b.json.origen as Row[]).some((o) => o.solicitudId === D.canc.a.solicitudId)).toBe(false);
    const a = await ops("GET", A().slug, "", c); expect(a.status).toBe(200); expect(a.json.enabled).toBe(true);
    expect((a.json.pendientes as Row[]).some((p) => idsB.includes(p.id))).toBe(false);
    expect((a.json.origen as Row[]).some((o) => o.solicitudId === D.canc.c.solicitudId || o.solicitudId === D.canc.o1.solicitudId)).toBe(false);
    expect(JSON.stringify(b.json)).not.toMatch(/claim_token|signature|password|PRICESMART_/i);
  });

  it("OP.3 «Reconocer»: una vez (200) y la repetición es idempotente (409, sin sobrescribir); auditoría ÚNICA con el modo y el sandbox", async () => {
    const c = await cookieDe(OPS1);
    expect((await ops("POST", B().slug, "/reconocer", c, { id: D.jobs.r.hex })).status).toBe(200);
    const again = await ops("POST", B().slug, "/reconocer", await cookieDe(OPS2), { id: D.jobs.r.hex }); expect(again.status).toBe(409);
    const j = await job(D.jobs.r.id); expect(j!.ack_by).toBe("ops.hb"); expect(j!.ack_at).not.toBeNull();
    const au = await auditsDe("pricesmart_vinculacion_reconocida", `%${D.jobs.r.hex.slice(0, 8)}%`); expect(au).toHaveLength(1); expect(String(au[0].detalle)).toContain(contexto()); expect(au[0].usuario).toBe("ops.hb");
  });

  it("OP.4 aislamiento multiempresa en las rutas de escritura: otra empresa no reconoce ni resuelve (404) y nada cambia", async () => {
    const c = await cookieDe(OPS1);
    expect((await ops("POST", A().slug, "/reconocer", c, { id: D.jobs.c.hex })).status).toBe(404);
    expect((await ops("POST", A().slug, "/cancelacion", c, { solicitudId: D.canc.c.solicitudId, resolucion: "NOT_EXECUTED", nota: "intento desde otra empresa" })).status).toBe(404);
    expect((await ops("POST", B().slug, "/cancelacion", c, { solicitudId: D.canc.a.solicitudId, resolucion: "NOT_EXECUTED", nota: "intento desde otra empresa" })).status).toBe(404);
    expect((await job(D.jobs.c.id))!.ack_at).toBeNull();
    expect(await link(B().empresaId, D.canc.c.solicitudId)).toMatchObject({ cancellation_resolution: null }); expect(await link(A().empresaId, D.canc.a.solicitudId)).toMatchObject({ cancellation_resolution: null });
  });

  it("OP.5 autorización en las tres rutas: sin sesión no hay acceso; un usuario de solo lectura (Visualizador) no puede reconocer ni resolver", async () => {
    for (const [m, r, body] of [["GET", "", undefined], ["POST", "/reconocer", { id: D.jobs.c.hex }], ["POST", "/cancelacion", { solicitudId: D.canc.c.solicitudId, resolucion: "NOT_EXECUTED", nota: "sin sesión" }]] as const) {
      const res = await ops(m, B().slug, r, null, body); expect(res.status, `${m} ${r} sin sesión`).not.toBeLessThan(300); expect(res.json.enabled).toBeUndefined();
    }
    const lector = await cookieDe(LECTOR);
    const colaLog = () => { try { return readFileSync(String(process.env.PS_HB_LOG), "utf8").split("\n").slice(-25).join("\n"); } catch { return "(sin registro)"; } };   // diagnóstico si no es 403
    const r1 = await ops("POST", B().slug, "/reconocer", lector, { id: D.jobs.c.hex }); expect(r1.status, colaLog()).toBe(403);
    const r2 = await ops("POST", B().slug, "/cancelacion", lector, { solicitudId: D.canc.c.solicitudId, resolucion: "NOT_EXECUTED", nota: "solo lectura" }); expect(r2.status, colaLog()).toBe(403);
    expect((await job(D.jobs.c.id))!.ack_at).toBeNull(); expect(await link(B().empresaId, D.canc.c.solicitudId)).toMatchObject({ cancellation_resolution: null });
  });

  it("OP.6 concurrencia entre operadores al reconocer: exactamente UN 200, el resto 409; un solo responsable y UNA auditoría", async () => {
    const [c1, c2] = [await cookieDe(OPS1), await cookieDe(OPS2)];
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => ops("POST", B().slug, "/reconocer", i % 2 ? c2 : c1, { id: D.jobs.c.hex })));
    expect(res.filter((r) => r.status === 200)).toHaveLength(1); expect(res.filter((r) => r.status === 409)).toHaveLength(9);
    const j = await job(D.jobs.c.id); expect(["ops.hb", "ops.hb2"]).toContain(j!.ack_by);
    const au = await auditsDe("pricesmart_vinculacion_reconocida", `%${D.jobs.c.hex.slice(0, 8)}%`); expect(au).toHaveLength(1); expect(au[0].usuario).toBe(j!.ack_by);
  });

  it("OP.7 concurrencia entre operadores al resolver una cancelación con resoluciones CONTRADICTORIAS: gana una sola válida, ninguna contradictoria se registra y el TMS no cambia", async () => {
    const [c1, c2] = [await cookieDe(OPS1), await cookieDe(OPS2)]; const antes = await solicitud(B().empresaId, D.canc.c.id);
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => ops("POST", B().slug, "/cancelacion", i % 2 ? c2 : c1,
      i % 4 < 2 ? { solicitudId: D.canc.c.solicitudId, resolucion: "NOT_EXECUTED", nota: `operador ${i % 2 ? 2 : 1}: el viaje sigue` } : { solicitudId: D.canc.c.solicitudId, resolucion: "EXECUTED" })));
    expect(res.filter((r) => r.status === 200)).toHaveLength(1); expect(res.filter((r) => r.status === 409)).toHaveLength(7);
    const l = await link(B().empresaId, D.canc.c.solicitudId); expect(l.cancellation_resolution).toBe("NOT_EXECUTED");   // EXECUTED es imposible: el TMS no refleja la cancelación
    expect(["ops.hb", "ops.hb2"]).toContain(l.cancellation_resolved_by);
    const au = await auditsDe("pricesmart_cancelacion_resuelta", `%#${D.canc.c.solicitudId}:%`); expect(au).toHaveLength(1); expect(String(au[0].detalle)).toContain(contexto());
    expect(await solicitud(B().empresaId, D.canc.c.id)).toEqual(antes);
    expect((await ops("POST", B().slug, "/cancelacion", c1, { solicitudId: D.canc.c.solicitudId, resolucion: "NOT_EXECUTED", nota: "otra vez" })).status).toBe(409);
  });

  it("OP.8 indicador de restauración de root: EN_CURSO, ausente, de otro dueño, escribible por otros, enlace, formato desconocido o directorio abierto → escrituras 409 (la lectura sigue); LIBRE de root → 200", async () => {
    const c = await cookieDe(OPS1);
    const bloqueada = async (caso: string) => {
      const r = await ops("POST", B().slug, "/reconocer", c, { id: D.jobs.g5.hex }); expect(r.status, caso).toBe(409); expect(String(r.json.error), caso).toMatch(/operación administrativa/);
      expect((await ops("POST", B().slug, "/cancelacion", c, { solicitudId: D.canc.o1.solicitudId, resolucion: "NOT_EXECUTED", nota: "con restauración" })).status, caso).toBe(409);
      expect((await ops("GET", B().slug, "", c)).json.enabled, caso).toBe(true);
    };
    try {
      publicar("EN_CURSO", ++generacion); await bloqueada("EN_CURSO");
      comoRoot(`rm -f ${IND}`); await bloqueada("indicador ausente (directorio vacío)");
      publicar("LIBRE", ++generacion, { dueno: "nobody:nogroup" }); await bloqueada("indicador de otro dueño");
      publicar("LIBRE", ++generacion, { modo: "0666" }); await bloqueada("indicador escribible por otros");
      publicar("LIBRE", ++generacion, { modo: "0664" }); await bloqueada("indicador escribible por el grupo");
      publicar("DESCONOCIDO", ++generacion); await bloqueada("estado desconocido");
      comoRoot(`printf 'ESTADO=LIBRE\\nGENERACION=1\\n' > /var/tmp/ps-indicador-falso; chmod 0644 /var/tmp/ps-indicador-falso; ln -sfn /var/tmp/ps-indicador-falso ${IND}`); await bloqueada("enlace simbólico");
      comoRoot(`rm -f ${IND} /var/tmp/ps-indicador-falso`); libre(); comoRoot(`chmod 0777 ${DIRECTORIO_INDICADOR}`); await bloqueada("directorio escribible por otros");
    } finally { comoRoot(`chmod 0755 ${DIRECTORIO_INDICADOR}; rm -f /var/tmp/ps-indicador-falso`); libre(); }
    expect((await job(D.jobs.g5.id))!.ack_at).toBeNull(); expect(await link(B().empresaId, D.canc.o1.solicitudId)).toMatchObject({ cancellation_resolution: null });
    expect(leerIndicadorRestauracion()).toMatchObject({ estado: "LIBRE", generacion });
    expect((await ops("POST", B().slug, "/reconocer", c, { id: D.jobs.g5.hex })).status).toBe(200);
  });

  it("OP.9 con la CUENTA RESTRINGIDA real de Operaciones (`ops`, la que reconoce en el proceso de Operaciones): si la auditoría falla, el reconocimiento se REVIERTE (ni marca ni auditoría); sin fallo, se confirma", async () => {
    const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.PS_HB_OPS_USER, password: process.env.PS_HB_OPS_PASSWORD, database: process.env.DB_NAME, connectionLimit: 3 });
    try {
      const [[me]] = await pool.query<mysql.RowDataPacket[]>("SELECT CURRENT_USER() AS u"); expect(String(me.u)).toMatch(new RegExp(`^${String(process.env.PS_HB_OPS_USER)}@`));
      await expect(pool.query("DELETE FROM ps_api13_link_jobs WHERE 1 = 0")).rejects.toMatchObject({ code: "ER_TABLEACCESS_DENIED_ERROR" });   // cuenta de MÍNIMO privilegio
      const schema = String(process.env.DB_NAME); const input = { empresaId: B().empresaId, orderIdHex: D.jobs.rb.hex, usuario: "ops.rollback", contexto: contexto() };
      // CARRERA: una restauración EMPIEZA entre la comprobación (LIBRE, generación g) y la confirmación → la transacción se revierte (ni marca ni auditoría).
      const g = libre();
      expect(await reconocerVinculacionTx({ pool, schema, antesDeConfirmar: () => { publicar("EN_CURSO", ++generacion); return sigueLibre(g); } }, input)).toBe("BLOQUEADA");
      expect((await job(D.jobs.rb.id))!.ack_at).toBeNull(); expect(await auditsDe("pricesmart_vinculacion_reconocida", `%${D.jobs.rb.hex.slice(0, 8)}%`)).toHaveLength(0);
      const g2 = libre();
      expect(await reconocerVinculacionTx({ pool, schema, antesDeConfirmar: () => { libre(); return sigueLibre(g2); } }, input)).toBe("BLOQUEADA");   // otra generación (hubo una restauración completa)
      expect((await job(D.jobs.rb.id))!.ack_at).toBeNull();
      // FALLO DE AUDITORÍA después de insertarla: se revierte todo.
      await expect(reconocerVinculacionTx({ pool, schema, auditTx: async (conn, a) => { await registrarAuditoriaTx(conn, a); throw new Error("fallo simulado DESPUÉS de insertar la auditoría"); } }, input)).rejects.toThrow("fallo simulado");
      expect((await job(D.jobs.rb.id))!.ack_at).toBeNull(); expect(await auditsDe("pricesmart_vinculacion_reconocida", `%${D.jobs.rb.hex.slice(0, 8)}%`)).toHaveLength(0);
      expect(await reconocerVinculacionTx({ pool, schema }, input)).toBe("OK");
      expect((await job(D.jobs.rb.id))!.ack_by).toBe("ops.rollback"); expect(await auditsDe("pricesmart_vinculacion_reconocida", `%${D.jobs.rb.hex.slice(0, 8)}%`)).toHaveLength(1);
    } finally { await pool.end(); }
  });
});

// ---------------------------------------------------------------- escenario «prod-disabled» (`next build` + `next start`, runtime DESHABILITADO): decisión O-1
describe.skipIf(scenario !== "prod-disabled")("CIERRE-02 O-1 con `next start`, runtime DESHABILITADO e interruptor OFF", () => {
  it("OP.10 Operaciones reconoce y resuelve lo YA recibido; no se aceptan órdenes nuevas, no se despacha nada y el TMS no cambia", async () => {
    const d = JSON.parse(readFileSync(dataFile, "utf8")) as { canc: { o1: { id: string; solicitudId: number } }; jobs: { o1: { id: string; hex: string } } };
    writeFileSync(killFile, "OFF\n");
    try {
      const cuenta = async () => ({ orders: Number((await rows("SELECT COUNT(*) n FROM ps_api01_orders"))[0].n), outbox: Number((await rows("SELECT COUNT(*) n FROM ps_api01_outbox"))[0].n),
        outboxNoPendiente: Number((await rows("SELECT COUNT(*) n FROM ps_api01_outbox WHERE status <> 'PENDING'"))[0].n), solicitudes: Number((await rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente"))[0].n) });
      const antes = await cuenta(); const sol = await solicitud(B().empresaId, d.canc.o1.id);
      const nueva = await post("b", uid()); expect(nueva.status).toBe(503); expect(nueva.json.code).toBe("DISABLED");   // no se aceptan órdenes nuevas
      const c = await cookieDe(OPS1);
      expect((await ops("GET", B().slug, "", c)).json.enabled).toBe(true);
      expect((await ops("POST", B().slug, "/reconocer", c, { id: d.jobs.o1.hex })).status).toBe(200);
      expect((await ops("POST", B().slug, "/cancelacion", c, { solicitudId: d.canc.o1.solicitudId, resolucion: "NOT_EXECUTED", nota: "runtime deshabilitado: el viaje sigue" })).status).toBe(200);
      expect((await job(d.jobs.o1.id))!.ack_by).toBe("ops.hb"); expect(await link(B().empresaId, d.canc.o1.solicitudId)).toMatchObject({ cancellation_resolution: "NOT_EXECUTED", cancellation_resolved_by: "ops.hb" });
      await new Promise((r) => setTimeout(r, 2000));
      expect(await cuenta()).toEqual(antes); expect(await solicitud(B().empresaId, d.canc.o1.id)).toEqual(sol);   // sin órdenes, despachos ni cambios en el TMS
      const au = await auditsDe("pricesmart_cancelacion_resuelta", `%#${d.canc.o1.solicitudId}:%`); expect(au).toHaveLength(1); expect(String(au[0].detalle)).toContain(contexto());
    } finally { writeFileSync(killFile, "ON\n"); }
  });

  it("OP.11 aislamiento del proceso de Operaciones (controles del SERVIDOR): rutas M2M, KPI, administración y cualquier otra ruta → 404; sin runtime ni workers; la sesión de Operaciones no sirve en el proceso M2M y el proceso M2M no puede iniciar sesiones de personal", async () => {
    const c = await cookieDe(OPS1); const slug = B().slug;
    const llamar = async (method: string, ruta: string, body?: unknown, cookie: string | null = c, base = OPS_BASE) => {
      const r = await fetch(`${base}${ruta}`, { method, redirect: "manual", headers: { accept: "application/json", ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, location: r.headers.get("location"), texto: await r.text() };
    };
    for (const [m, ruta, body] of [["POST", "/api/integrations/pricesmart/v1/orders", {}], ["GET", "/api/integrations/pricesmart/v1/orders/PSX"], ["POST", "/api/integrations/pricesmart/v1/orders/PSX/cancellation-requests", { reason: "ORIGIN_REQUEST" }],
      ["GET", `/api/empresas/${slug}/tms/solicitudes-clientes/pricesmart/kpi?formato=json`], ["GET", "/api/admin/pricesmart/readiness"], ["POST", "/api/auth/cambiar-password", { actual: "x", nueva: "y" }],
      ["GET", `/e/${slug}/tms/solicitudes-clientes/${D.canc.c.solicitudId}`], ["GET", `/api/empresas/${slug}/tms/solicitudes-clientes/${D.canc.c.solicitudId}`], ["GET", `/e/${slug}/rrhh`], ["GET", "/cliente-portal"]] as const) {
      const r = await llamar(m, ruta, body); expect(r.status, `${m} ${ruta}`).toBe(404); expect(r.texto, `${m} ${ruta}`).toContain("NOT_FOUND");
    }
    const raiz = await llamar("GET", `/e/${slug}`); expect([302, 307, 308]).toContain(raiz.status); expect(raiz.location).toMatch(new RegExp(`/e/${slug}/tms/solicitudes-clientes$`));
    expect((await llamar("GET", `/e/${slug}/tms/solicitudes-clientes`)).status).toBe(200);
    const registro = readFileSync(path.join(runDir, "next-ops.log"), "utf8");
    expect(registro).toContain("[pricesmart] proceso de Operaciones: sin rutas M2M ni workers"); expect(registro).not.toContain("[pricesmart] runtime de homologación");
    expect(Number((await rows("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE USER = ?", [String(process.env.PS_HB_WORKER_USER)]))[0].n)).toBe(0);
    expect(Number((await rows("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE USER = ?", [String(process.env.PS_HB_OPS_USER)]))[0].n)).toBeGreaterThan(0);   // el proceso de Operaciones usa SU cuenta
    // Separación entre procesos: la cookie de Operaciones (otro AUTH_SECRET) no abre nada en el proceso M2M, y el proceso M2M no puede leer identidades para iniciar sesión.
    expect((await ops("GET", slug, "", c, undefined, BASE)).status).not.toBe(200);
    const m2mLogin = await login(BASE, OPS1); expect(m2mLogin.status).not.toBe(200); expect(m2mLogin.cookie).toBeNull();
  });

  it("OP.12 el proceso de Operaciones NO arranca con un rol desconocido ni con variables del worker, del runtime habilitado o del laboratorio (fallo rápido en el servidor)", () => {
    const r = JSON.parse(readFileSync(path.join(runDir, "ops-arranque-rechazado.json"), "utf8")) as Record<string, { sirvio: boolean; termino: boolean }>;
    expect(Object.keys(r).sort()).toEqual(["laboratorio", "rolDesconocido", "runtimeHabilitado", "worker"]);
    for (const [caso, v] of Object.entries(r)) { expect(v.sirvio, caso).toBe(false); expect(v.termino, caso).toBe(true); }
  });
});
