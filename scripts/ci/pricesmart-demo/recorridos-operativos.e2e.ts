// PRICESMART — auditoría funcional PS-H02..H08 y recorridos A (transporte) y B (cancelación) contra la APP REAL (`next dev`) y MariaDB 11.8.9 real y desechable, con datos ficticios.
// Parte 1 (HTTP + base): catálogo de «Vehículo solicitado» sembrado y aislado por empresa (H03/H04), guarda de programación en el servidor (H07), resolución de cancelaciones persistente, auditable e idempotente (H08),
//   trazabilidad orden → solicitud → viaje, asignación de unidad y piloto ficticios, carrera cancelación/programación.
// Parte 2 (navegador, Chrome del runner): menú lateral (H02), advertencia de cancelación en el detalle (H06), botón bloqueado, resolución desde la interfaz y programación real; guarda capturas en `ps-capturas/`.
// No confirma entregas (D13 pendiente: `confirmsDelivery` siempre false) ni publica estados externos. Solo se ejecuta desde run-linux.mjs.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, cancel, connect, empresas, get, post, uid, type Row } from "./e2e-support";

type Pw = { chromium: { launch: (o: Record<string, unknown>) => Promise<any> } };   // eslint-disable-line @typescript-eslint/no-explicit-any
let ctx: Awaited<ReturnType<typeof connect>>; let browser: any; let tmpChrome = "";   // eslint-disable-line @typescript-eslint/no-explicit-any
const slugA = empresas.a.slug; const slugB = empresas.b.slug;
const SHOTS = path.join(process.cwd(), "ps-capturas");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  it("RA.4 asignación de piloto ficticio (la unidad no es posible en el laboratorio: Flota parcial), y transición operativa permitida Programado → Cargado; el GET la proyecta sin confirmar entrega", async () => {
    const { ref, sol } = await nueva(); const rev = await enRevision(sol); const r = await programar(rev); expect(r.status).toBe(200); const planId = Number(r.json.planId);
    // El laboratorio no siembra pilotos: se crea con la misma API de catálogos que usa la interfaz (dato ficticio, solo de esta empresa).
    // LIMITACIÓN CONOCIDA DEL LABORATORIO (no de este cambio): la unidad física exige el esquema de «identidad física» de Flota, que en el laboratorio queda PARCIAL (sus migraciones no se aplican en MariaDB 11.8.9) y responde 503;
    // por eso aquí solo se asigna el piloto. La asignación de unidad sigue pendiente de probar con el esquema de Flota completo.
    const cp = await app("POST", "/api/empresas/{slug}/tms/catalogos", { kind: "personal", nombre: "Piloto Ficticio Uno", tipo: "Piloto" }); expect(cp.status, JSON.stringify(cp.json)).toBe(200);
    const asign = await app("PATCH", "/api/empresas/{slug}/tms/planes", { id: planId, pilotoNombre: "Piloto Ficticio Uno", motivoCambio: "Asignación inicial del piloto (laboratorio)" });
    expect(asign.status, JSON.stringify(asign.json)).toBe(200);
    const plan = (await ctx.rows("SELECT unidad_id, piloto_id, estado FROM tms_planes_viaje WHERE empresa_id = ? AND id = ?", [empresas.a.empresaId, planId]))[0];
    expect(plan.piloto_id).not.toBeNull(); expect(plan.estado).toBe("Programado");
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
      const { ref, sol } = await nueva(); const rev = await enRevision(sol);
      const [c, p] = await Promise.all([cancel("a", ref), programar(rev)]);
      expect(c.status).toBe(202); expect([200, 409], JSON.stringify(p.json)).toContain(p.status);
      await esperarPedida(Number(sol.id));
      const s = await solicitudAhora(Number(sol.id)); const planes = Number((await ctx.rows("SELECT COUNT(*) n FROM tms_planes_viaje WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ref]))[0].n);
      if (p.status === 200) { expect(planes).toBe(1); expect(s).toMatchObject({ estado: "PROGRAMADA" }); expect((await get("a", ref)).json).toMatchObject({ cancellation: { assessment: "OPERATIONS_MAY_CANCEL_PLAN", resolution: "PENDING" } }); }
      else { expect(planes).toBe(0); expect(s).toMatchObject({ estado: "EN_REVISION", plan_id: null }); }
    }
  }, 120000);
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
});
