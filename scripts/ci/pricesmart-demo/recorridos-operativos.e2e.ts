// PRICESMART — auditoría funcional PS-H02..H08 y recorridos A (transporte) y B (cancelación) contra la APP REAL (`next dev`) y MariaDB 11.8.9 real y desechable, con datos ficticios.
// Parte 1 (HTTP + base): catálogo de «Vehículo solicitado» sembrado y aislado por empresa (H03/H04), guarda de programación en el servidor (H07), resolución de cancelaciones persistente, auditable e idempotente (H08),
//   trazabilidad orden → solicitud → viaje, asignación de unidad y piloto ficticios, carrera cancelación/programación.
// Parte 2 (navegador, Chrome del runner): menú lateral (H02), advertencia de cancelación en el detalle (H06), botón bloqueado, resolución desde la interfaz y programación real; guarda capturas en `ps-capturas/`.
// No confirma entregas (D13 pendiente: `confirmsDelivery` siempre false) ni publica estados externos. Solo se ejecuta desde run-linux.mjs.
import { randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as personalLab from "./personal-sintetico.mjs";
import { BASE, cancel, connect, day, empresas, get, post, receivedOrder, uid, type Row } from "./e2e-support";

type Pw = { chromium: { launch: (o: Record<string, unknown>) => Promise<any> } };   // eslint-disable-line @typescript-eslint/no-explicit-any
let ctx: Awaited<ReturnType<typeof connect>>; let browser: any; let tmpChrome = "";   // eslint-disable-line @typescript-eslint/no-explicit-any
const slugA = empresas.a.slug; const slugB = empresas.b.slug;
const SHOTS = path.join(process.cwd(), "ps-capturas");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const logApp = path.join(String(process.env.PS_DEMO_RUNDIR), "next.log");
const tamLogApp = () => (existsSync(logApp) ? statSync(logApp).size : 0);
const logAppDesde = (o: number) => (existsSync(logApp) ? readFileSync(logApp).subarray(o).toString("utf8") : "").replace(/\x1b\[[0-9;]*m/g, "").replace(/((?:cookie|authorization|x-lab-evidence|password|secret|token)["']?\s*[:=]\s*)[^\s,;"']+/gi, "$1[TACHADO]").replace(/\b[0-9a-f]{40,}\b/gi, "[HEX]");

beforeAll(async () => {
  ctx = await connect(); mkdirSync(SHOTS, { recursive: true });
  const mod = process.env.PLAYWRIGHT_MODULE; if (!mod) throw new Error("PLAYWRIGHT_MODULE es obligatorio (instalar playwright en el runner)");
  const { chromium } = (await import(pathToFileURL(mod).href)) as Pw;
  tmpChrome = mkdtempSync("/tmp/psr-");   // TMPDIR corto: Chrome aborta con «Socket path too long» con el del run
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"], env: { ...process.env, TMPDIR: tmpChrome } });
}, 120000);
afterAll(async () => { await browser?.close().catch(() => undefined); await ctx?.db.end().catch(() => undefined); if (tmpChrome) rmSync(tmpChrome, { recursive: true, force: true }); });

// ---- ayudas HTTP internas (sesión de Operaciones ficticia) y de base
const app = async (method: "GET" | "POST" | "PATCH", url: string, body?: unknown, slug = slugA) => {
  const res = await fetch(`${BASE}${url.replace("{slug}", slug)}`, { method, headers: { cookie: ctx.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json: Row = {}; try { json = JSON.parse(text) as Row; } catch { /* no JSON */ }
  return { status: res.status, json };
};
const solicitudOf = async (ref: string): Promise<Row> => { for (let i = 0; i < 60; i++) { const r = await ctx.rows("SELECT id, estado, plan_id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ref]); if (r.length) return r[0]; await sleep(250); } throw new Error(`la solicitud de ${ref} no apareció`); };
const solicitudAhora = async (id: number): Promise<Row> => (await ctx.rows("SELECT id, estado, plan_id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresas.a.empresaId, id]))[0];
const linkRow = async (id: number) => (await ctx.rows("SELECT cancellation_requested_at, cancellation_resolution, cancellation_resolved_by, cancellation_resolved_at, cancellation_resolution_note FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ?", [empresas.a.empresaId, id]))[0];
const esperarPedida = async (id: number) => { for (let i = 0; i < 60; i++) { const l = await linkRow(id); if (l?.cancellation_requested_at) return l; await sleep(250); } throw new Error(`la cancelación de la solicitud ${id} no quedó registrada`); };
const auditorias = async (id: number) => Number((await ctx.rows("SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'pricesmart_cancelacion_resuelta' AND detalle LIKE ?", [empresas.a.empresaId, `%#${id}:%`]))[0].n);
const catalogo = async (slug = slugA) => ((await app("GET", "/api/empresas/{slug}/tms/catalogos", undefined, slug)).json.vehiculosSolicitables ?? []) as { id: number; nombre: string }[];
const bandeja = async () => (await app("GET", "/api/empresas/{slug}/tms/solicitudes-clientes/pricesmart")).json as { enabled: boolean; origen: Row[] };
const origenDe = async (id: number) => (await bandeja()).origen.find((o) => o.solicitudId === id);
async function nueva(): Promise<{ ref: string; sol: Row }> { const ref = uid(); expect((await post("a", ref)).status).toBe(202); return { ref, sol: await solicitudOf(ref) }; }
async function enRevision(sol: Row): Promise<Row> { const r = await app("PATCH", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}`, { accion: "revisar", version: Number(sol.version) }); expect(r.status, JSON.stringify(r.json)).toBe(200); return solicitudAhora(Number(sol.id)); }
async function programar(sol: Row, perfilId?: number) {
  const perfil = perfilId ?? (await catalogo())[0].id; return app("POST", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}/programar`, { version: Number(sol.version), vehiculoSolicitadoPerfilId: perfil });
}
const resolver = (solicitudId: number, resolucion: "EXECUTED" | "NOT_EXECUTED", nota?: string, slug = slugA) => app("POST", "/api/empresas/{slug}/tms/solicitudes-clientes/pricesmart/cancelacion", { solicitudId, resolucion, ...(nota ? { nota } : {}) }, slug);

describe("PS-H03/H04 catálogo de «Vehículo solicitado» (tipo de vehículo, no vehículo físico)", () => {
  it("RA.1 cada empresa del laboratorio tiene su propio catálogo sembrado (≥ 3 tipos ficticios) y NINGÚN id se comparte entre empresas", async () => {
    const a = await catalogo(slugA); const b = await catalogo(slugB);
    expect(a.length).toBeGreaterThanOrEqual(3); expect(b.length).toBeGreaterThanOrEqual(3);
    expect(a.map((x) => x.nombre)).toEqual(expect.arrayContaining(["Camión 2.5 t (ficticio)", "Camión 5 t (ficticio)", "Cabezal (ficticio)"]));
    const idsA = new Set(a.map((x) => x.id)); expect(b.filter((x) => idsA.has(x.id))).toEqual([]);
  });
  it("RA.2 el servidor rechaza un perfil de OTRA empresa y exige el vehículo solicitado (no se impone placa ni piloto a PriceSmart)", async () => {
    const { sol } = await nueva(); const rev = await enRevision(sol); const ajeno = (await catalogo(slugB))[0].id;
    const r1 = await programar(rev, ajeno); expect(r1.status).toBe(400);
    const r2 = await app("POST", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}/programar`, { version: Number(rev.version) }); expect(r2.status).toBe(400);
    expect((await solicitudAhora(Number(sol.id))).plan_id).toBeNull();
  });
});

describe("PS-H09 identidad física y disponibilidad de Flota (unidades ficticias válidas)", () => {
  it("RA.1b la identidad física está COMPLETA (4 tablas InnoDB y las 15 guardas del código real) y cada empresa ve SOLO sus unidades ficticias en el catálogo de Programación", async () => {
    const guardas = (await ctx.rows("SELECT COUNT(*) n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME IN ('fifi_nueva','fifm_validar','fifm_empresas','fifm_inmutable','fifm_no_borrar','fife_no_borrar','fife_inmutable','fifa_validar','fifa_inmutable','fifa_no_borrar','fifi_aprobar','fifi_no_borrar','fifv_identidad','ffi_2abd957034829d58fcc789b21f6ed7e4','ffu_2abd957034829d58fcc789b21f6ed7e4')"))[0].n;
    expect(Number(guardas)).toBe(15);
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = 'InnoDB' AND TABLE_NAME IN ('flota_identidades_fisicas','flota_identidad_miembros','flota_identidad_empresas','flota_identidad_aprobaciones')"))[0].n)).toBe(4);
    const placas = async (slug: string) => (((await app("GET", "/api/empresas/{slug}/tms/catalogos", undefined, slug)).json.unidades ?? []) as { placa: string }[]).map((u) => u.placa);
    const a = await placas(slugA); const b = await placas(slugB);
    expect(a).toEqual(expect.arrayContaining(["LAB-A-C25", "LAB-A-C5T", "LAB-A-CAB"])); expect(b).toEqual(expect.arrayContaining(["LAB-B-C25", "LAB-B-C5T", "LAB-B-CAB"]));
    expect(a.filter((x) => x.startsWith("LAB-B-"))).toEqual([]); expect(b.filter((x) => x.startsWith("LAB-A-"))).toEqual([]);   // aislamiento por empresa
  });
});

describe("Recorrido A — transporte (orden → solicitud → viaje con unidad y piloto ficticios)", () => {
  it("RA.3 POST de la orden, solicitud visible sin duplicados, revisión, programación con el tipo de vehículo, trazabilidad y GET (confirmsDelivery siempre false)", async () => {
    const { ref, sol } = await nueva();
    expect((await post("a", ref)).status).toBe(202);   // reenvío idempotente: no duplica
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ref]))[0].n)).toBe(1);
    expect((await get("a", ref)).json).toMatchObject({ provisionalStatus: "RECEIVED", processingStatus: "PENDING", proposedStatus: "RECEIVED", confirmsDelivery: false, tms: { linked: true, requestState: "SOLICITADA" } });
    const rev = await enRevision(sol);
    const tipo = (await catalogo()).find((c) => c.nombre === "Camión 5 t (ficticio)")!;
    const r = await programar(rev, tipo.id); expect(r.status, JSON.stringify(r.json)).toBe(200); const planId = Number(r.json.planId);
    // trazabilidad orden → solicitud → viaje (todo acotado a la empresa)
    const traza = await ctx.rows(`SELECT o.external_order_id, l.solicitud_id, s.plan_id, s.estado, p.estado AS plan_estado, p.empresa_id, p.vehiculo_solicitado_perfil_id, p.vehiculo_solicitado_nombre, p.referencia_cliente
      FROM ps_api01_orders o JOIN ps_api12_tms_links l ON l.order_id = o.id AND l.tenant_id = o.tenant_id JOIN tms_solicitudes_cliente s ON s.id = l.solicitud_id AND s.empresa_id = l.empresa_id
      JOIN tms_planes_viaje p ON p.id = s.plan_id AND p.empresa_id = s.empresa_id WHERE o.external_order_id = ? AND l.empresa_id = ?`, [Buffer.from(ref), empresas.a.empresaId]);
    expect(traza).toHaveLength(1);
    expect(traza[0]).toMatchObject({ solicitud_id: sol.id, plan_id: planId, estado: "PROGRAMADA", plan_estado: "Programado", empresa_id: empresas.a.empresaId, vehiculo_solicitado_perfil_id: tipo.id, vehiculo_solicitado_nombre: "Camión 5 t (ficticio)", referencia_cliente: ref });
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "SCHEDULED", confirmsDelivery: false, tms: { linked: true, requestState: "PROGRAMADA", scheduled: true } });
  });
  it("RA.5 asigna unidad física, piloto y auxiliar ficticios desde Programación (sin 500), persiste, exige el motivo y vincula la unidad a Flota de ESTA empresa", async () => {
    const { sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    const asignacion = { id: planId, placa: "LAB-A-C25", pilotoNombre: "Piloto Ficticio Uno", auxiliarNombre: "Auxiliar Ficticio Uno" };
    const sinMotivo = await app("PATCH", "/api/empresas/{slug}/tms/planes", asignacion); expect(sinMotivo.status, JSON.stringify(sinMotivo.json)).toBe(400);   // regla existente: el cambio de piloto/unidad exige motivo
    const ok = await app("PATCH", "/api/empresas/{slug}/tms/planes", { ...asignacion, motivoCambio: "Asignación inicial (laboratorio)" }); expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    // persistencia: lectura independiente, con las relaciones correctas y SOLO de esta empresa
    const plan = (await ctx.rows(`SELECT p.empresa_id, u.placa, u.empresa_id AS unidad_empresa, pi.nombre AS piloto, pi.empresa_id AS piloto_empresa,
      (SELECT COUNT(*) FROM tms_plan_auxiliares x JOIN tms_personal ax ON ax.id = x.personal_id WHERE x.plan_id = p.id AND ax.nombre = 'Auxiliar Ficticio Uno' AND ax.empresa_id = p.empresa_id) AS auxiliares
      FROM tms_planes_viaje p JOIN tms_unidades u ON u.id = p.unidad_id JOIN tms_personal pi ON pi.id = p.piloto_id WHERE p.id = ?`, [planId]))[0];
    expect(plan).toMatchObject({ empresa_id: empresas.a.empresaId, placa: "LAB-A-C25", unidad_empresa: empresas.a.empresaId, piloto: "Piloto Ficticio Uno", piloto_empresa: empresas.a.empresaId }); expect(Number(plan.auxiliares)).toBe(1);
    // aislamiento: la unidad asignada se vincula a un vehículo de Flota de ESTA empresa (nunca de otra)
    expect((await ctx.rows("SELECT v.empresa_id FROM tms_planes_viaje p JOIN tms_unidades u ON u.id = p.unidad_id JOIN flota_vehiculos v ON v.id = u.flota_vehiculo_id WHERE p.id = ?", [planId]))[0]).toMatchObject({ empresa_id: empresas.a.empresaId });
    const vivo = await ctx.rows("SELECT estado FROM tms_planes_viaje WHERE id = ?", [planId]); expect(vivo[0].estado).toBe("Programado");
    // PS-H10/H11: los viáticos del plan se leen SIN HTTP 500 y no se genera ningún fondo ni desembolso
    const v = await app("GET", `/api/empresas/{slug}/tms/planes/${planId}/viaticos`); expect(v.status, JSON.stringify(v.json)).toBe(200);
    const lineas = v.json.viaticos as Row[]; expect(lineas.length).toBe(2);
    expect(lineas.map((l) => l.rol).sort()).toEqual(["Auxiliar", "Piloto"]);
    expect(lineas.every((l) => l.estado === "PROGRAMADO")).toBe(true);   // nunca AUTORIZADO / ENTREGADO / LIQUIDADO por asignar
    const fondos = Number((await ctx.rows("SELECT (SELECT COUNT(*) FROM tms_solicitudes_fondo WHERE empresa_id = ?) + (SELECT COUNT(*) FROM tms_solicitud_fondo_lineas WHERE empresa_id = ?) + (SELECT COUNT(*) FROM tms_plan_otros_fondos WHERE plan_id = ?) n", [empresas.a.empresaId, empresas.a.empresaId, planId]))[0].n);
    expect(fondos).toBe(0);
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM tms_viaticos WHERE plan_id = ? AND (autorizado_en IS NOT NULL OR entregado_en IS NOT NULL OR liquidado_en IS NOT NULL)", [planId]))[0].n)).toBe(0);
  });
  // Piloto ficticio PROPIO de este recorrido (el de la semilla del arnés tiene un viaje abierto): empleado + personal TMS + credencial con contraseña aleatoria que solo vive en este run.
  const pilotoDos = { username: "piloto.dos", password: `E2E-${randomBytes(9).toString("hex")}` };
  beforeAll(async () => {
    const salt = randomBytes(32).toString("hex"); const hash = scryptSync(pilotoDos.password, salt, 64).toString("hex");
    const emp = Number((await ctx.db.query("INSERT INTO empleados (empresa_id, codigo, nombre, puesto, categoria_ops) VALUES (?, 'E2E-P2', 'Piloto Ficticio Dos', 'Piloto', 'Piloto')", [empresas.a.empresaId]) as any)[0].insertId);   // eslint-disable-line @typescript-eslint/no-explicit-any
    await ctx.db.query("INSERT INTO colaborador_credenciales (empleado_id, username, password_hash, salt, activo, debe_cambiar_password) VALUES (?, ?, ?, ?, 1, 0)", [emp, pilotoDos.username, hash, salt]);
    await ctx.db.query("INSERT INTO tms_personal (empresa_id, id_empleado, codigo, nombre, tipo) VALUES (?, ?, 'E2E-P2', 'Piloto Ficticio Dos', 'Piloto')", [empresas.a.empresaId, emp]);
    // Auxiliar propio: la regla existente impide asignar a la misma persona a dos viajes del mismo día (409), por eso RA.6 no reutiliza el auxiliar de RA.5.
    const aux = Number((await ctx.db.query("INSERT INTO empleados (empresa_id, codigo, nombre, puesto, categoria_ops) VALUES (?, 'E2E-A2', 'Auxiliar Ficticio Dos', 'Auxiliar', 'Auxiliar')", [empresas.a.empresaId]) as any)[0].insertId);   // eslint-disable-line @typescript-eslint/no-explicit-any
    await ctx.db.query("INSERT INTO tms_personal (empresa_id, id_empleado, codigo, nombre, tipo) VALUES (?, ?, 'E2E-A2', 'Auxiliar Ficticio Dos', 'Auxiliar')", [empresas.a.empresaId, aux]);
  });
  it("RA.6 el piloto ficticio ve y inicia el viaje desde su portal (En ruta), sube evidencia sintética y la entrega queda SIN confirmar contractualmente (D13 pendiente)", async () => {
    const { ref, sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    const asig = await app("PATCH", "/api/empresas/{slug}/tms/planes", { id: planId, placa: "LAB-A-C5T", pilotoNombre: "Piloto Ficticio Dos", auxiliarNombre: "Auxiliar Ficticio Dos", motivoCambio: "Asignación inicial (laboratorio)" });
    expect(asig.status, JSON.stringify(asig.json)).toBe(200);
    const login = await fetch(`${BASE}/api/portal/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: pilotoDos.username, password: pilotoDos.password }) });
    expect(login.status).toBe(200); const pc = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); expect(pc).not.toBe("");
    // el portal del piloto SOLO deja iniciar el plan asignado a su usuario
    const salida = await fetch(`${BASE}/api/portal/viajes`, { method: "POST", headers: { cookie: pc, "content-type": "application/json" }, body: JSON.stringify({ accion: "salida", placa: "LAB-A-C5T", kmSalida: 100, planId }) });
    const sj = (await salida.json()) as Row; expect(salida.status, JSON.stringify(sj)).toBe(200); const viajeId = Number(sj.id); expect(Number(sj.planId)).toBe(planId);
    expect((await ctx.rows("SELECT estado FROM tms_planes_viaje WHERE id = ?", [planId]))[0].estado).toBe("En ruta");
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "IN_TRANSIT", confirmsDelivery: false });
    // evidencia sintética de una parada de entrega (API real del portal) y su confirmación por el piloto
    const paradas = await ctx.rows("SELECT id, tipo FROM tms_plan_paradas WHERE plan_id = ? ORDER BY orden", [planId]);
    const entrega = paradas.find((x) => x.tipo === "Entrega" || x.tipo === "Descarga"); expect(entrega, `paradas del plan: ${JSON.stringify(paradas)}`).toBeTruthy();
    const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
    const form = new FormData(); form.set("tipo", "producto"); form.set("paradaId", String(entrega!.id)); form.set("latitud", "14.6"); form.set("longitud", "-90.5"); form.append("files", new Blob([JPEG], { type: "image/jpeg" }), "ev_sintetica.jpg");
    const ev = await fetch(`${BASE}/api/portal/viajes/${viajeId}/evidencias`, { method: "POST", headers: { cookie: pc }, body: form }); expect(ev.status, await ev.text()).toBe(200);
    const conf = await fetch(`${BASE}/api/portal/viajes/${viajeId}/paradas/${entrega!.id}/confirmar`, { method: "POST", headers: { cookie: pc, "content-type": "application/json" }, body: JSON.stringify({ resultado: "ENTREGADA_POR_PILOTO" }) });
    expect([200, 201], await conf.text()).toContain(conf.status);
    // D13 sigue pendiente: la evidencia interna NUNCA se publica como confirmación de entrega
    expect((await get("a", ref)).json).toMatchObject({ confirmsDelivery: false });
  });
  it("RA.4 transición operativa permitida Programado → Cargado; el GET la proyecta sin confirmar entrega y la solicitud conserva su trazabilidad", async () => {
    const { ref, sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    const cargado = await app("PATCH", "/api/empresas/{slug}/tms/planes", { id: planId, estado: "Cargado" });
    expect(cargado.status, JSON.stringify(cargado.json)).toBe(200);
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "LOADED", confirmsDelivery: false, tms: { scheduled: true } });
    expect((await solicitudAhora(Number(sol.id))).estado).toBe("PROGRAMADA");   // la solicitud conserva su trazabilidad
  });
});

describe("Recorrido B — cancelación (H06/H07/H08)", () => {
  it("RB.1 cancelación pendiente: visible en la bandeja y en el GET (PENDING); el SERVIDOR rechaza programar (409), no crea viaje y no cambia la solicitud", async () => {
    const { ref, sol } = await nueva(); await enRevision(sol); expect((await cancel("a", ref)).status).toBe(202); await esperarPedida(Number(sol.id));
    expect(await origenDe(Number(sol.id))).toMatchObject({ cancelacionPendiente: true, cancelacionResolucion: null });
    // PS-H14: la hora que muestra la bandeja es el instante REAL en UTC aunque el servidor esté en America/Guatemala (UTC-6): antes se veía +6 h (14:33 → 20:33).
    const pedidaEn = Date.parse(String((await origenDe(Number(sol.id)))?.cancelacionSolicitadaEn));
    expect(Math.abs(Date.now() - pedidaEn), `cancelacionSolicitadaEn desfasada ${(Date.now() - pedidaEn) / 3600000} h`).toBeLessThan(5 * 60 * 1000);
    expect((await get("a", ref)).json).toMatchObject({ confirmsDelivery: false, cancellation: { requested: true, automatic: false, resolution: "PENDING" } });
    const fresca = await solicitudAhora(Number(sol.id)); const r = await programar(fresca);
    expect(r.status, JSON.stringify(r.json)).toBe(409); expect(String(r.json.error)).toMatch(/cancelación/i);
    expect(await solicitudAhora(Number(sol.id))).toMatchObject({ estado: "EN_REVISION", plan_id: null });
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM tms_planes_viaje WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ref]))[0].n)).toBe(0);
  });
  it("RB.2 «No procede»: exige nota (400), queda quién/cuándo/motivo, una auditoría, el GET lo refleja, repetir NO sobrescribe (409) y la programación vuelve a ser posible", async () => {
    const { ref, sol } = await nueva(); await enRevision(sol); await cancel("a", ref); await esperarPedida(Number(sol.id));
    expect((await resolver(Number(sol.id), "NOT_EXECUTED")).status).toBe(400);
    const ok = await resolver(Number(sol.id), "NOT_EXECUTED", "El club mantiene el pedido"); expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(await linkRow(Number(sol.id))).toMatchObject({ cancellation_resolution: "NOT_EXECUTED", cancellation_resolved_by: "ops.lab", cancellation_resolution_note: "El club mantiene el pedido" });
    expect((await linkRow(Number(sol.id))).cancellation_resolved_at).not.toBeNull(); expect(await auditorias(Number(sol.id))).toBe(1);
    const resueltaEn = Date.parse(String((await origenDe(Number(sol.id)))?.cancelacionResueltaEn));   // PS-H14: también la resolución, en UTC real
    expect(Math.abs(Date.now() - resueltaEn), `cancelacionResueltaEn desfasada ${(Date.now() - resueltaEn) / 3600000} h`).toBeLessThan(5 * 60 * 1000);
    expect((await get("a", ref)).json).toMatchObject({ cancellation: { requested: true, automatic: false, resolution: "NOT_EXECUTED" } });
    expect((await resolver(Number(sol.id), "NOT_EXECUTED", "otro motivo")).status).toBe(409);
    expect((await linkRow(Number(sol.id))).cancellation_resolution_note).toBe("El club mantiene el pedido"); expect(await auditorias(Number(sol.id))).toBe(1);
    const p = await programar(await solicitudAhora(Number(sol.id))); expect(p.status, JSON.stringify(p.json)).toBe(200);
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "SCHEDULED", cancellation: { resolution: "NOT_EXECUTED" }, tms: { scheduled: true } });
  });
  it("RB.3 H08: rechazar la solicitud con una cancelación pendiente REGISTRA la resolución (operador, fecha, motivo, auditoría); el GET y la bandeja coinciden; repetir no duplica; el rechazo no es una cancelación automática", async () => {
    const { ref, sol } = await nueva(); await enRevision(sol); await cancel("a", ref); await esperarPedida(Number(sol.id));
    const fresca = await solicitudAhora(Number(sol.id));
    const rech = await app("PATCH", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}`, { accion: "rechazar", version: Number(fresca.version), motivo: "Pedido cancelado por el club" }); expect(rech.status, JSON.stringify(rech.json)).toBe(200);
    const l = await linkRow(Number(sol.id));
    expect(l).toMatchObject({ cancellation_resolution: "EXECUTED", cancellation_resolved_by: "ops.lab" }); expect(l.cancellation_resolved_at).not.toBeNull(); expect(String(l.cancellation_resolution_note)).toContain("Pedido cancelado por el club");
    expect(await auditorias(Number(sol.id))).toBe(1);
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "REJECTED", confirmsDelivery: false, tms: { requestState: "RECHAZADA", scheduled: false }, cancellation: { requested: true, automatic: false, assessment: "ALREADY_TERMINAL", resolution: "EXECUTED" } });
    expect(await origenDe(Number(sol.id))).toMatchObject({ cancelacionPendiente: false, cancelacionResolucion: "EXECUTED", cancelacionResueltaPor: "ops.lab" });
    expect((await resolver(Number(sol.id), "EXECUTED")).status).toBe(409); expect(await auditorias(Number(sol.id))).toBe(1);   // idempotente
  });
  it("RB.4 H08 (orden inversa): una solicitud YA rechazada que luego recibe la cancelación sigue VISIBLE como pendiente (no se oculta) y se resuelve a mano; «No procede» no cabe (el TMS ya la rechazó)", async () => {
    const { ref, sol } = await nueva(); const fresca = await solicitudAhora(Number(sol.id));
    expect((await app("PATCH", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}`, { accion: "rechazar", version: Number(fresca.version), motivo: "Sin cobertura en esa zona" })).status).toBe(200);
    await cancel("a", ref); await esperarPedida(Number(sol.id));
    expect(await origenDe(Number(sol.id))).toMatchObject({ cancelacionPendiente: true, estadoSolicitud: "RECHAZADA" });   // antes quedaba oculta: «Sin alertas» mientras el GET decía PENDING
    expect((await get("a", ref)).json).toMatchObject({ cancellation: { resolution: "PENDING", assessment: "ALREADY_TERMINAL" } });
    expect((await resolver(Number(sol.id), "NOT_EXECUTED", "no aplica")).status).toBe(409);
    expect((await resolver(Number(sol.id), "EXECUTED", "ya rechazada")).status).toBe(200);
    expect((await get("a", ref)).json).toMatchObject({ cancellation: { resolution: "EXECUTED" } });
    expect(await origenDe(Number(sol.id))).toMatchObject({ cancelacionPendiente: false, cancelacionResolucion: "EXECUTED" });
  });
  it("RB.5 solicitud YA programada: la cancelación se registra pero NO cancela nada; EXECUTED se rechaza (409) y «No procede» deja constancia sin tocar el viaje", async () => {
    const { ref, sol } = await nueva(); const rev = await enRevision(sol); const p = await programar(rev); expect(p.status).toBe(200);
    await cancel("a", ref); await esperarPedida(Number(sol.id));
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "SCHEDULED", cancellation: { requested: true, automatic: false, assessment: "OPERATIONS_MAY_CANCEL_PLAN", resolution: "PENDING" } });
    expect((await resolver(Number(sol.id), "EXECUTED")).status).toBe(409);
    expect((await resolver(Number(sol.id), "NOT_EXECUTED", "El viaje ya está asignado")).status).toBe(200);
    expect(await solicitudAhora(Number(sol.id))).toMatchObject({ estado: "PROGRAMADA" });
    expect((await ctx.rows("SELECT estado FROM tms_planes_viaje WHERE empresa_id = ? AND id = ?", [empresas.a.empresaId, p.json.planId]))[0].estado).toBe("Programado");
  });
  it("RB.6 aislamiento: resolver o programar con el slug de OTRA empresa devuelve 404 y no cambia nada", async () => {
    const { ref, sol } = await nueva(); await enRevision(sol); await cancel("a", ref); await esperarPedida(Number(sol.id));
    expect((await resolver(Number(sol.id), "NOT_EXECUTED", "intento ajeno", slugB)).status).toBe(404);
    expect((await linkRow(Number(sol.id))).cancellation_resolution).toBeNull();
    const fresca = await solicitudAhora(Number(sol.id));
    expect((await app("POST", `/api/empresas/{slug}/tms/solicitudes-clientes/${sol.id}/programar`, { version: Number(fresca.version), vehiculoSolicitadoPerfilId: (await catalogo(slugB))[0].id }, slugB)).status).toBe(404);
    expect(await solicitudAhora(Number(sol.id))).toMatchObject({ estado: "EN_REVISION", plan_id: null });
  });
  it("RB.7 carrera cancelación ↔ programación (5 pedidos): nunca un 500, nunca un viaje sin que la programación haya respondido 200, y si la programación perdió no queda viaje; si ganó, el veredicto es «puede cancelarse el plan»", async () => {
    for (let i = 0; i < 5; i++) {
      const { ref, sol } = await nueva(); const rev = await enRevision(sol); const off = tamLogApp();
      const [c, p] = await Promise.all([cancel("a", ref), programar(rev)]);
      // Diagnóstico (RB.7, API-18C): ante un 5xx se imprime el registro del servidor de ESE instante (tachado) para identificar la causa SQL; no relaja ninguna aserción.
      if (p.status >= 500 || c.status >= 500) { await sleep(300); console.log(`[RB7-ORIGINAL] 5xx iteración=${i} cancel=${c.status} programar=${p.status} cuerpo=${JSON.stringify(p.json).slice(0, 200)} log=${JSON.stringify(logAppDesde(off).slice(-3500))}`); }
      expect(c.status).toBe(202); expect([200, 409], JSON.stringify(p.json)).toContain(p.status);
      await esperarPedida(Number(sol.id));
      const s = await solicitudAhora(Number(sol.id)); const planes = Number((await ctx.rows("SELECT COUNT(*) n FROM tms_planes_viaje WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ref]))[0].n);
      if (p.status === 200) { expect(planes).toBe(1); expect(s).toMatchObject({ estado: "PROGRAMADA" }); expect((await get("a", ref)).json).toMatchObject({ cancellation: { assessment: "OPERATIONS_MAY_CANCEL_PLAN", resolution: "PENDING" } }); }
      else { expect(planes).toBe(0); expect(s).toMatchObject({ estado: "EN_REVISION", plan_id: null }); }
    }
  }, 120000);
});

// ================== Personal sintético y recorrido completo del piloto (API-15 §4) ==================
describe("Personal sintético adicional (herramienta add-personal) y recorrido del piloto: carga → salida → evidencia → llegada con geocerca → estados por API", () => {
  const { planificar, aplicar, GEOCERCA_SINTETICA } = personalLab as any;   // eslint-disable-line @typescript-eslint/no-explicit-any
  let creados: { rol: string; codigo: string; nombre: string; username: string; password: string }[] = []; let omitidosSegunda = -1;
  const conteos = async () => ({ solicitudes: await ctx.count("SELECT COUNT(*) n FROM tms_solicitudes_cliente"), planes: await ctx.count("SELECT COUNT(*) n FROM tms_planes_viaje"), ordenes: await ctx.count("SELECT COUNT(*) n FROM ps_api01_orders"), empleados: await ctx.count("SELECT COUNT(*) n FROM empleados WHERE empresa_id = ?", [empresas.a.empresaId]) });
  it("RP.1 la herramienta agrega 1 piloto y 1 auxiliar sintéticos (+ geocerca) SIN perder ni modificar órdenes, solicitudes ni planes existentes, y repetirla no duplica nada", async () => {
    const antes = await conteos();
    const r = await aplicar(ctx.db, { empresaId: empresas.a.empresaId, plan: planificar({ pilotos: 1, auxiliares: 1 }), geocerca: GEOCERCA_SINTETICA });
    creados = r.creados; expect(creados).toHaveLength(2); expect(r.geocercaCreada).toBe(true);
    const despues = await conteos(); expect({ ...despues, empleados: despues.empleados - 2 }).toEqual(antes);   // solo crecieron los empleados nuevos
    const otra = await aplicar(ctx.db, { empresaId: empresas.a.empresaId, plan: planificar({ pilotos: 1, auxiliares: 1 }), geocerca: GEOCERCA_SINTETICA });
    omitidosSegunda = otra.omitidos.length; expect(otra.creados).toEqual([]); expect(otra.omitidos).toHaveLength(3); expect(await conteos()).toEqual(despues);
    expect(await ctx.count("SELECT COUNT(*) n FROM tms_personal WHERE empresa_id = ? AND codigo IN ('LAB-P01','LAB-A01')", [empresas.a.empresaId])).toBe(2);
    expect(await ctx.count("SELECT COUNT(*) n FROM tms_personal WHERE empresa_id = ? AND codigo IN ('LAB-P01','LAB-A01')", [empresas.b.empresaId]), "no se crea nada en la otra empresa").toBe(0);
  });
  it("RP.2 el piloto sintético recorre el viaje: Programado → Cargado → salida (portal) → evidencia → llegada FUERA de la geocerca rechazada → llegada dentro → viaje cerrado; el estado por API sigue En tránsito y NUNCA confirma entrega (D13)", async () => {
    expect(omitidosSegunda).toBe(3); const piloto = creados.find((c) => c.rol === "Piloto")!; const aux = creados.find((c) => c.rol === "Auxiliar")!;
    const { ref, sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    const asig = await app("PATCH", "/api/empresas/{slug}/tms/planes", { id: planId, placa: "LAB-A-CAB", pilotoNombre: piloto.nombre, auxiliarNombre: aux.nombre, motivoCambio: "Asignación inicial (laboratorio)" });
    expect(asig.status, JSON.stringify(asig.json)).toBe(200);
    const cargado = await app("PATCH", "/api/empresas/{slug}/tms/planes", { id: planId, estado: "Cargado" }); expect(cargado.status, JSON.stringify(cargado.json)).toBe(200);
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "LOADED", confirmsDelivery: false });
    const login = await fetch(`${BASE}/api/portal/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: piloto.username, password: piloto.password }) });
    expect(login.status, "el piloto sintético entra al portal").toBe(200); const pc = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    const salida = await fetch(`${BASE}/api/portal/viajes`, { method: "POST", headers: { cookie: pc, "content-type": "application/json" }, body: JSON.stringify({ accion: "salida", placa: "LAB-A-CAB", kmSalida: 500, planId }) });
    const sj = (await salida.json()) as Row; expect(salida.status, JSON.stringify(sj)).toBe(200); const viajeId = Number(sj.id);
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "IN_TRANSIT", confirmsDelivery: false });
    const paradas = await ctx.rows("SELECT id, tipo FROM tms_plan_paradas WHERE plan_id = ? ORDER BY orden", [planId]); const entrega = paradas.find((x) => x.tipo === "Entrega" || x.tipo === "Descarga"); expect(entrega).toBeTruthy();
    const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
    const form = new FormData(); form.set("tipo", "producto"); form.set("paradaId", String(entrega!.id)); form.set("latitud", "14.6349"); form.set("longitud", "-90.5069"); form.append("files", new Blob([JPEG], { type: "image/jpeg" }), "ev_sintetica.jpg");
    expect((await fetch(`${BASE}/api/portal/viajes/${viajeId}/evidencias`, { method: "POST", headers: { cookie: pc }, body: form })).status).toBe(200);
    const conf = await fetch(`${BASE}/api/portal/viajes/${viajeId}/paradas/${entrega!.id}/confirmar`, { method: "POST", headers: { cookie: pc, "content-type": "application/json" }, body: JSON.stringify({ resultado: "ENTREGADA_POR_PILOTO" }) });
    expect([200, 201], await conf.text()).toContain(conf.status);
    const llegada = (body: Row) => fetch(`${BASE}/api/portal/viajes`, { method: "POST", headers: { cookie: pc, "content-type": "application/json" }, body: JSON.stringify({ accion: "llegada", viajeId, kmLlegada: 530, ...body }) });
    const lejos = await llegada({ latitud: 0, longitud: 0 }); expect(lejos.status, "fuera de la geocerca sintética no se puede llegar").toBe(409);
    expect((await ctx.rows("SELECT estado FROM flota_viajes WHERE id = ?", [viajeId]))[0].estado).toBe("abierto");
    const dentro = await llegada({ latitud: GEOCERCA_SINTETICA.lat, longitud: GEOCERCA_SINTETICA.lng }); expect(dentro.status, await dentro.text()).toBe(200);
    expect((await ctx.rows("SELECT estado, km_salida, km_llegada FROM flota_viajes WHERE id = ?", [viajeId]))[0]).toMatchObject({ estado: "cerrado", km_salida: 500, km_llegada: 530 });
    // La llegada del piloto NO cierra ni entrega el servicio: el plan sigue «En ruta» hasta el cierre administrativo (que exige el reporte/liquidación, NO ejercitado aquí) y la API no confirma entrega.
    expect((await ctx.rows("SELECT estado FROM tms_planes_viaje WHERE id = ?", [planId]))[0].estado).toBe("En ruta");
    expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "IN_TRANSIT", confirmsDelivery: false });

    // ---- Cierre ADMINISTRATIVO (Operaciones): separado del cierre técnico (llegada del piloto), de la confirmación del piloto y de la aceptación oficial de PriceSmart (D13). ----
    const cerrar = () => app("POST", `/api/empresas/{slug}/tms/planes/${planId}/cerrar`, {});
    const sinTarifa = await cerrar(); expect([400, 409, 422], JSON.stringify(sinTarifa.json)).toContain(sinTarifa.status);   // H24/H25: sin tarifa GUARDADA no se cierra
    expect((await ctx.rows("SELECT estado FROM tms_planes_viaje WHERE id = ?", [planId]))[0].estado).toBe("En ruta");
    const tarifa = await app("PATCH", "/api/empresas/{slug}/tms/planes", { id: planId, tarifaComercial: 1250 }); expect(tarifa.status, JSON.stringify(tarifa.json)).toBe(200);
    expect(Number((await ctx.rows("SELECT tarifa_comercial t FROM tms_planes_viaje WHERE id = ?", [planId]))[0].t)).toBe(1250);   // lo persistido, no lo editado en pantalla
    const sinReporte = await cerrar(); expect([400, 409, 422]).toContain(sinReporte.status); expect(JSON.stringify(sinReporte.json)).toMatch(/reporte/i);   // con tarifa pero sin reporte recibido tampoco
    const reporte = await app("POST", `/api/empresas/{slug}/tms/planes/${planId}/reporte-recibido`, {}); expect([200, 201], JSON.stringify(reporte.json)).toContain(reporte.status);
    const cierre = await cerrar(); expect(cierre.status, JSON.stringify(cierre.json)).toBe(200);
    expect((await ctx.rows("SELECT estado FROM tms_planes_viaje WHERE id = ?", [planId]))[0].estado).toBe("Cerrado");
    const final = (await get("a", ref)).json;
    expect(final).toMatchObject({ proposedStatus: "CLOSED_ADMINISTRATIVE", confirmsDelivery: false });
    expect(final.tms?.deliveryEvidence, JSON.stringify(final)).toMatchObject({ level: "PILOT_CONFIRMED_ALL", deliveryStops: 1, pilotConfirmed: 1, officialAcceptance: "NOT_ACCEPTED_BY_PRICESMART", confirmsDelivery: false, publishable: false, blockedBy: ["D13_PENDING"] });
    // H23 (API): el listado de «solo cerrados» incluye el viaje; el de «sin cerrar» no. Un viaje CERRADO con fecha FUTURA (inicio anticipado, H18) queda fuera de un rango que termina hoy, y aparece al cubrir su fecha.
    const lista = async (q: string) => (((await app("GET", `/api/empresas/{slug}/tms/reportes/viajes?${q}`)).json.planes ?? []) as Row[]).map((p) => Number(p.id));
    expect(await lista(`planId=${planId}&soloCerrados=1`)).toContain(planId); expect(await lista(`planId=${planId}&soloSinCerrar=1`)).not.toContain(planId);
    expect(await lista(`soloCerrados=1&fechaDesde=${day(-30)}&fechaHasta=${day(0)}`), "rango que termina hoy no cubre un viaje con fecha futura").not.toContain(planId);
    expect(await lista(`soloCerrados=1&fechaDesde=${day(-30)}&fechaHasta=${day(4)}`)).toContain(planId);
  }, 300000);
});

// ================== Contrato recibido de PriceSmart (API-15) ==================
describe("Contrato recibido (API-15): recepción real, traducción al TMS, idempotencia, club y protección de datos", () => {
  it("RC.1 el cuerpo con los nombres del contrato recibido se acepta (202), se vincula al TMS con la referencia = orderId y la FECHA local de la ventana, SIN hora de carga y SIN teléfono ni coordenadas en la solicitud", async () => {
    const id = uid(); const r = await post("a", id, receivedOrder(id)); expect(r.status, JSON.stringify(r.json)).toBe(202);
    const sol = await solicitudOf(id);
    const fila = (await ctx.rows("SELECT fecha_solicitada, hora_solicitada, referencia_cliente, observaciones FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresas.a.empresaId, sol.id]))[0];
    expect(String(fila.referencia_cliente)).toBe(id); expect(fila.hora_solicitada ?? null, "la ventana de entrega NO es la hora de carga").toBeNull();
    const fecha = fila.fecha_solicitada instanceof Date ? fila.fecha_solicitada.toISOString().slice(0, 10) : String(fila.fecha_solicitada).slice(0, 10);
    expect(fecha, "fecha local del inicio de la ventana (13:00Z = 07:00 en Guatemala)").toBe(day(3));
    expect(String(fila.observaciones)).toMatch(new RegExp(`club QA-CLUB .*entrega SAME_DAY .*ventana ${day(3)}T13:00:00.000Z/${day(3)}T14:00:00.000Z`));
    for (const secreto of ["55501234", "14.6349", "-90.5069"]) expect(JSON.stringify(fila), `no debe aparecer ${secreto} en la solicitud del TMS`).not.toContain(secreto);
    const g = await get("a", id); expect(g.status).toBe(200); expect(g.json).toMatchObject({ externalOrderId: id, confirmsDelivery: false, tms: { linked: true } });
  });
  it("RC.2 idempotencia y conflicto: repetir el mismo cuerpo devuelve lo mismo sin duplicar la solicitud; mismo orderId con otro contenido es 409; otro clubId es 403", async () => {
    const id = uid(); const a = await post("a", id, receivedOrder(id)); expect(a.status).toBe(202); await solicitudOf(id);
    const b = await post("a", id, receivedOrder(id)); expect(b.status).toBe(202); expect(b.json).toEqual(a.json);
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, id]))[0].n)).toBe(1);
    expect((await post("a", id, receivedOrder(id, { latitude: 14.6350 }))).status).toBe(409);
    const otro = uid(); expect((await post("a", otro, receivedOrder(otro, { clubId: "OTRO-CLUB" }))).status).toBe(403);
  });
  it("RC.3 validación: «SAME_DAY/NEXT_DAY» literal, fin de ventana anterior al inicio, desplazamiento horario, coordenadas fuera de rango y la forma interna se rechazan con 400 y no crean nada", async () => {
    const casos: Record<string, Record<string, unknown>> = { compuesto: { typeDelivery: "SAME_DAY/NEXT_DAY" }, ventanaInvertida: { deliveryWindowTime: `${day(3)}T15:00:00Z`, endWindowTime: `${day(3)}T14:00:00Z` },
      desplazamiento: { deliveryWindowTime: `${day(3)}T13:00:00-06:00` }, latitudFuera: { latitude: 120 }, interna: { schemaVersion: "pricesmart-received-1" }, campoExtra: { country: "GT" } };
    for (const [nombre, cambio] of Object.entries(casos)) { const id = uid(); const r = await post("a", id, receivedOrder(id, cambio)); expect(r.status, nombre).toBe(400); }
  });
  it("RC.4 el ejemplo con ventana PASADA (2024) es un cuerpo válido pero el TMS rechaza la fecha: la orden queda en REVIEW_REQUIRED con código, sin crear solicitud (se informa, no se oculta)", async () => {
    const id = uid(); const r = await post("a", id, receivedOrder(id, { deliveryWindowTime: "2024-10-21T13:00:00Z", endWindowTime: "2024-10-21T14:00:00Z" })); expect(r.status, JSON.stringify(r.json)).toBe(202);
    let g = await get("a", id); for (let i = 0; i < 60 && g.json.proposedStatus !== "REVIEW_REQUIRED"; i++) { await sleep(500); g = await get("a", id); }
    expect(g.json, JSON.stringify(g.json)).toMatchObject({ proposedStatus: "REVIEW_REQUIRED", confirmsDelivery: false, tms: { linked: false, linkIssue: { code: "REJECTED_BY_TMS" } } });
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, id]))[0].n)).toBe(0);
  });
  it("RC.4b PS-H14 (reintentos y reconocimiento) con la app en TZ America/Guatemala: las horas de la bandeja coinciden EXACTAMENTE con el instante UTC guardado (sin +6 h) y el reconocimiento queda en la hora real", async () => {
    const id = uid(); expect((await post("a", id, receivedOrder(id, { deliveryWindowTime: "2024-10-21T13:00:00Z", endWindowTime: "2024-10-21T14:00:00Z" }))).status).toBe(202);
    let g = await get("a", id); for (let i = 0; i < 60 && g.json.proposedStatus !== "REVIEW_REQUIRED"; i++) { await sleep(500); g = await get("a", id); }
    const pend = async () => ((await bandeja()) as unknown as { pendientes: Row[] }).pendientes.find((p) => p.referencia === id);
    const verdad = async () => (await ctx.rows("SELECT HEX(order_id) hid, DATE_FORMAT(next_attempt_at, '%Y-%m-%dT%H:%i:%s.%fZ') prox, DATE_FORMAT(ack_at, '%Y-%m-%dT%H:%i:%s.%fZ') ack FROM ps_api13_link_jobs WHERE empresa_id = ? AND external_order_id = ?", [empresas.a.empresaId, id]))[0];
    let p = await pend(); expect(p, "la vinculación fallida aparece como pendiente").toBeTruthy(); let v = await verdad();
    const ms = (x: string | null | undefined) => (x ? String(x).replace(/(\.\d{3})\d*Z$/, "$1Z") : null);   // la bandeja normaliza a milisegundos; la base guarda microsegundos
    expect(p!.proximoIntento ?? null).toBe(ms(v.prox)); expect(p!.reconocidoEn ?? null).toBeNull();
    const rec = await app("POST", "/api/empresas/{slug}/tms/solicitudes-clientes/pricesmart/reconocer", { id: String(p!.id) }); expect(rec.status, JSON.stringify(rec.json)).toBe(200);
    p = await pend(); v = await verdad(); expect(v.ack).toBeTruthy(); expect(p!.reconocidoEn).toBe(ms(v.ack));   // misma marca UTC guardada, sin desplazamiento
    expect(Math.abs(Date.parse(String(p!.reconocidoEn)) - Date.now()), "el reconocimiento es de AHORA (UTC real), no ±6 h").toBeLessThan(5 * 60_000);
  });
  it("RC.5 aislamiento: la orden recibida de la empresa A no se puede consultar con la credencial de la empresa B y su solicitud solo existe en A", async () => {
    const id = uid(); expect((await post("a", id, receivedOrder(id))).status).toBe(202); await solicitudOf(id);
    expect((await get("b", id)).status).toBe(404);
    expect(Number((await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.b.empresaId, id]))[0].n)).toBe(0);
  });
});

// ================== Navegador real ==================
async function sesion() {
  const [name, ...rest] = ctx.cookie.split("="); const value = rest.join("=");
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await context.addCookies([{ name, value, url: BASE, httpOnly: true, sameSite: "Lax" }]);
  return context;
}
const detalle = (id: unknown) => `${BASE}/e/${slugA}/tms/solicitudes-clientes/${id}`;
const foto = async (page: any, nombre: string) => { await page.screenshot({ path: path.join(SHOTS, `${nombre}.png`), fullPage: true }); };   // eslint-disable-line @typescript-eslint/no-explicit-any

describe("Navegador real: menú (H02), advertencia (H06), resolución y programación desde la interfaz", () => {
  it("NB.1 H02: el menú lateral tiene «Solicitudes de clientes» y apunta a la bandeja de la empresa activa; H03: el selector ofrece los tipos de vehículo; Recorrido A desde la interfaz", async () => {
    const { sol } = await nueva(); const context = await sesion(); const page = await context.newPage();
    try {
      await page.goto(detalle(sol.id), { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.getByRole("button", { name: "Tomar en revisión" }).waitFor({ state: "visible", timeout: 120000 });
      const enlace = page.locator(`a[href="/e/${slugA}/tms/solicitudes-clientes"]`); expect(await enlace.count(), "enlace del menú lateral hacia la bandeja").toBeGreaterThan(0);
      await foto(page, "A1-detalle-solicitada-con-menu");
      await page.getByRole("button", { name: "Tomar en revisión" }).click();
      const selector = page.getByLabel(/Vehículo solicitado/); await selector.waitFor({ state: "visible", timeout: 60000 });
      await page.waitForFunction(() => document.querySelectorAll("select option").length >= 4, null, { timeout: 60000 });
      expect(await page.getByTestId("catalogo-vehiculos-vacio").count()).toBe(0);
      await selector.selectOption({ label: "Camión 5 t (ficticio)" }); await foto(page, "A2-en-revision-con-catalogo");
      await page.getByRole("button", { name: "Programar viaje" }).click();
      await page.getByText(/Plan de viaje:/).waitFor({ state: "visible", timeout: 60000 }); await foto(page, "A3-programada");
      expect((await solicitudAhora(Number(sol.id))).plan_id).not.toBeNull();
    } finally { await context.close().catch(() => undefined); }
  }, 300000);

  it("NB.2 H06/H07: con la cancelación pendiente el detalle muestra la advertencia y BLOQUEA «Programar viaje»; «No procede» exige motivo, deja constancia y desbloquea; luego se programa desde la interfaz (Recorrido B)", async () => {
    const { ref, sol } = await nueva(); await enRevision(sol); await cancel("a", ref); await esperarPedida(Number(sol.id));
    const context = await sesion(); const page = await context.newPage();
    try {
      await page.goto(detalle(sol.id), { waitUntil: "domcontentloaded", timeout: 120000 });
      const aviso = page.getByTestId("aviso-cancelacion-pendiente"); await aviso.waitFor({ state: "visible", timeout: 120000 });
      expect(await aviso.innerText()).toContain("pendiente de resolver");
      expect(await page.getByRole("button", { name: "Programar viaje" }).isDisabled()).toBe(true); await foto(page, "B1-aviso-cancelacion-programar-bloqueado");
      await page.getByRole("button", { name: "No procede" }).click();
      expect(await page.getByRole("button", { name: "Confirmar: no procede" }).isDisabled(), "sin motivo no se puede confirmar").toBe(true);
      await page.getByLabel(/Motivo por el que NO se ejecuta/).fill("El club confirmó que mantiene el pedido");
      await page.getByRole("button", { name: "Confirmar: no procede" }).click();
      await aviso.waitFor({ state: "detached", timeout: 60000 });
      const resuelta = page.getByTestId("cancelacion-resuelta"); await resuelta.waitFor({ state: "visible", timeout: 60000 }); expect(await resuelta.innerText()).toMatch(/Cancelación no ejecutada — resuelta por ops\.lab/);
      await foto(page, "B2-no-procede-resuelta");
      await page.getByLabel(/Vehículo solicitado/).selectOption({ label: "Camión 2.5 t (ficticio)" });
      await page.getByRole("button", { name: "Programar viaje" }).click(); await page.getByText(/Plan de viaje:/).waitFor({ state: "visible", timeout: 60000 }); await foto(page, "B3-programada-tras-no-procede");
    } finally { await context.close().catch(() => undefined); }
  }, 300000);

  it("NB.3 H08: rechazar desde la interfaz una solicitud con cancelación pendiente la resuelve (queda «Cancelación ejecutada», sin aviso pendiente) y la bandeja ya no muestra alerta", async () => {
    const { ref, sol } = await nueva(); await enRevision(sol); await cancel("a", ref); await esperarPedida(Number(sol.id));
    const context = await sesion(); const page = await context.newPage();
    try {
      await page.goto(detalle(sol.id), { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.getByTestId("aviso-cancelacion-pendiente").waitFor({ state: "visible", timeout: 120000 });
      await page.getByRole("button", { name: "Rechazar", exact: true }).first().click();
      await page.getByLabel(/Motivo del rechazo/).fill("Pedido cancelado por el club"); await foto(page, "B4-rechazo-con-cancelacion-pendiente");
      await page.getByRole("button", { name: "Confirmar rechazo" }).click();
      const resuelta = page.getByTestId("cancelacion-resuelta"); await resuelta.waitFor({ state: "visible", timeout: 60000 }); expect(await resuelta.innerText()).toMatch(/Cancelación ejecutada — resuelta por ops\.lab/);
      expect(await page.getByTestId("aviso-cancelacion-pendiente").count()).toBe(0); await foto(page, "B5-rechazada-y-resuelta");
      expect((await get("a", ref)).json).toMatchObject({ proposedStatus: "REJECTED", cancellation: { resolution: "EXECUTED", automatic: false } });
    } finally { await context.close().catch(() => undefined); }
  }, 300000);
  it("NB.4 PS-H12 (diagnóstico, sin modificar comportamiento): consola y avisos de Next.js en las pantallas del recorrido, hora de carga y aviso de cliente en la edición del plan de una orden PriceSmart", async () => {
    const { sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    const plan = (await ctx.rows("SELECT hora_carga, cliente_id FROM tms_planes_viaje WHERE id = ?", [planId]))[0];
    const clienteCat = (await ctx.rows("SELECT nombre, estado FROM tms_clientes WHERE id = ? AND empresa_id = ?", [plan.cliente_id, empresas.a.empresaId]))[0];
    const hallazgos: Record<string, unknown> = { planHoraCargaPersistida: plan.hora_carga, clienteDelPlan: clienteCat };
    const context = await sesion();
    try {
      for (const [nombre, url] of [["bandeja", `${BASE}/e/${slugA}/tms/solicitudes-clientes`], ["detalle", detalle(sol.id)], ["programacion-plan", `${BASE}/e/${slugA}/programacion?plan=${planId}`]] as const) {
        const page = await context.newPage(); const consola: string[] = [];
        page.on("console", (m: any) => { if (["error", "warning"].includes(m.type())) consola.push(`${m.type()}: ${String(m.text()).slice(0, 300)}`); });   // eslint-disable-line @typescript-eslint/no-explicit-any
        page.on("pageerror", (e: any) => consola.push(`pageerror: ${String(e?.message ?? e).slice(0, 300)}`));   // eslint-disable-line @typescript-eslint/no-explicit-any
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 }); await sleep(nombre === "programacion-plan" ? 15000 : 6000);
        const cuerpo: string = await page.evaluate(() => document.body.innerText);
        const indicador: string = await page.evaluate(() => { const p = document.querySelector("nextjs-portal"); return p?.shadowRoot?.textContent?.replace(/\s+/g, " ").slice(0, 400) ?? ""; });
        hallazgos[nombre] = { consola: consola.slice(0, 8), indicadorNext: indicador, sinCoincidenciaExacta: /Sin coincidencia exacta/.test(cuerpo), horaOcho: /08:00/.test(cuerpo) };
        await foto(page, `diag-${nombre}`); await page.close();
      }
    } finally { await context.close().catch(() => undefined); }
    console.log(`[PS-H12-DIAG] ${JSON.stringify(hallazgos)}`);
    expect(hallazgos.planHoraCargaPersistida ?? null).toBeNull();   // la integración no inventa una hora: la orden de PriceSmart no la trae
  }, 300000);

  it("NB.5 PS-H12A: al abrir el viaje de una orden sin hora de carga el formulario NO muestra ni guarda 08:00; guardar sin elegir hora lo exige y no cambia nada", async () => {
    const { sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    expect((await ctx.rows("SELECT hora_carga FROM tms_planes_viaje WHERE id = ?", [planId]))[0].hora_carga ?? null).toBeNull();
    const context = await sesion();
    try {
      const page = await context.newPage();
      await page.goto(`${BASE}/e/${slugA}/programacion?plan=${planId}`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const guardar = page.getByRole("button", { name: "Guardar cambios" }); await guardar.waitFor({ state: "visible", timeout: 120000 });
      await page.waitForFunction(() => !document.body.innerText.includes("Cargando catálogos"), null, { timeout: 120000 });
      const selHora = page.locator('p:has-text("Hora programada de salida/carga") + div select').first();
      expect(await selHora.inputValue(), "el selector de hora debe quedar vacío (nada de 08:00 inventado)").toBe("");
      await foto(page, "H12A-hora-vacia");
      await guardar.click();
      await page.getByText(/no tiene hora de salida\/carga/).waitFor({ state: "visible", timeout: 30000 }); await foto(page, "H12A-exige-hora");
      await sleep(1500);   // si hubiera enviado un PATCH, ya habría persistido
      expect((await ctx.rows("SELECT hora_carga FROM tms_planes_viaje WHERE id = ?", [planId]))[0].hora_carga ?? null, "no se persiste ninguna hora").toBeNull();
    } finally { await context.close().catch(() => undefined); }
  }, 300000);

  it("NB.6 PS-H12B: con respuestas LENTAS de la API no hay avisos falsos (0 unidades, sin pilotos, cliente sin coincidencia) ni se puede guardar; al terminar la carga aparecen los catálogos", async () => {
    const { sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    const context = await sesion();
    try {
      const page = await context.newPage();
      const DEMORA_MS = 6000;
      await page.route(/\/api\/empresas\/[^/]+\/(tms\/planes(\?.*)?|tms\/catalogos|rrhh\/personal-ops(\?.*)?)$/, async (route: any) => {   // eslint-disable-line @typescript-eslint/no-explicit-any
        if (route.request().method() !== "GET") return route.continue();
        await sleep(DEMORA_MS); return route.continue();
      });
      await page.goto(`${BASE}/e/${slugA}/programacion?plan=${planId}`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const boton = page.locator('form button[type="submit"]').last(); await boton.waitFor({ state: "visible", timeout: 120000 });
      await page.getByTestId("catalogos-cargando").waitFor({ state: "visible", timeout: 60000 });
      // Muestras repetidas MIENTRAS las consultas siguen pendientes.
      for (let i = 0; i < 4; i++) {
        const t: string = await page.evaluate(() => document.body.innerText);
        expect(t, "aviso falso de cliente").not.toMatch(/Sin coincidencia exacta/); expect(t, "contador falso de unidades").not.toMatch(/\b0 disponibles\b/); expect(t, "aviso falso de pilotos").not.toMatch(/Sin pilotos en RRHH/);
        expect(await boton.isDisabled(), "guardar debe estar bloqueado mientras cargan los catálogos").toBe(true); expect(await boton.innerText()).toMatch(/Cargando catálogos/);
        if (i === 0) await foto(page, "H12B-cargando");
        await sleep(700);
      }
      // Terminada la carga: el aviso de «cargando» desaparece y se puede guardar de nuevo.
      await page.waitForFunction(() => !document.body.innerText.includes("Cargando catálogos"), null, { timeout: 120000 });
      const t2: string = await page.evaluate(() => document.body.innerText); await foto(page, "H12B-cargado");
      expect(t2).not.toMatch(/Cargando unidades|Cargando pilotos|Cargando catálogo de clientes/); expect(await boton.isDisabled()).toBe(false);
      console.log(`[PS-H12B] tras la carga: unidades=${(t2.match(/(\d+) disponibles/) ?? [])[1] ?? "?"}; sinCoincidenciaExacta=${/Sin coincidencia exacta/.test(t2)}; sinPilotos=${/Sin pilotos en RRHH/.test(t2)}`);
    } finally { await context.close().catch(() => undefined); }
  }, 300000);
});
