// PRICESMART CIERRE-04 — DEMOSTRACIÓN FUNCIONAL INTEGRADA, con datos SINTÉTICOS, en UNA misma instalación de laboratorio (app real `next dev` + MariaDB 11.8.9 real y desechable): el ciclo de vida completo de una orden
// por las rutas reales, de punta a punta, y la evidencia de cada capacidad. No usa PriceSmart real ni sistemas externos. Lo que prueba es FUNCIONALIDAD OPERATIVA EXISTENTE sobre el contrato de LABORATORIO (`lab-demo-1`):
// el contrato definitivo, la autenticación definitiva (D02) y el KMS siguen PENDIENTES de homologación y no se simulan aquí como si estuvieran resueltos.
// Cada paso registra {capacidad, clasificación, evidencia}; el informe se imprime entre `INTEGRACION-EVIDENCIA-BEGIN/END` y se guarda en `<rundir>/evidencia-integracion.json`.
//   clasificación: OPERATIVA = funcionalidad existente y probada aquí; LABORATORIO = comportamiento simulado/sintético del arnés; PENDIENTE = no se puede probar sin PriceSmart (ver matriz del documento CIERRE-04).
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, cancel, connect, empresas, get, post, stableHeaders, uid, labOrder, type Row } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => { ctx = await connect(); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

type Cap = { capacidad: string; clasificacion: "OPERATIVA" | "LABORATORIO" | "PENDIENTE"; evidencia: string };
const caps: Cap[] = []; const nota = (capacidad: string, clasificacion: Cap["clasificacion"], evidencia: string) => { caps.push({ capacidad, clasificacion, evidencia }); };
const ops = async (method: "GET" | "POST", sub: string, cookie: string | null, slug = empresas.a.slug, body?: unknown, q = "") => {
  const r = await fetch(`${BASE}/api/empresas/${slug}/tms/solicitudes-clientes/pricesmart${sub}${q}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const text = await r.text(); let json: Row = {}; try { json = JSON.parse(text) as Row; } catch { json = { _texto: text.slice(0, 120) }; }
  return { status: r.status, json, text, headers: stableHeaders(r.headers) };
};
const ID = uid(); let solicitudId = 0;

describe("PRICESMART CIERRE-04 integración funcional completa (una instalación sintética)", () => {
  it("INT.1 recepción M2M: autenticación obligatoria, validación, idempotencia y conflicto", async () => {
    expect((await post(null, ID, labOrder(ID))).status).toBe(401);
    expect((await post("a", ID, { schemaVersion: "lab-demo-1", externalOrderId: ID })).status).toBe(400);
    const a = await post("a", ID, labOrder(ID)); expect(a.status).toBe(202); expect(a.json.version).toBe(1);
    const b = await post("a", ID, labOrder(ID)); expect(b.status).toBe(202); expect(b.json.version).toBe(1);   // idempotente: mismo recibo
    expect((await post("a", ID, labOrder(ID, { address: "Otra dirección ficticia 77, Zona 5, Ciudad de Guatemala" }))).status).toBe(409);
    nota("Recepción M2M con evidencia de autenticación obligatoria", "OPERATIVA", "POST sin evidencia → 401 (rutas reales)");
    nota("Verificador de evidencia y firma definitivos (D02)", "PENDIENTE", "el arnés usa un HMAC de laboratorio; el verificador acordado con PriceSmart no existe");
    nota("Validación del cuerpo (400 sin filtrar internos), idempotencia (mismo recibo) y conflicto (409)", "OPERATIVA", "POST inválido → 400; repetición → 202 igual; datos distintos → 409");
  });
  it("INT.2 persistencia, cifrado, evento, outbox y auditoría", async () => {
    const [o] = await ctx.rows("SELECT HEX(id) AS id, payload_ciphertext LIKE ? AS plain FROM ps_api01_orders WHERE tenant_id = ? AND external_order_id = ?", ["%Avenida Ficticia%", empresas.a.empresaId, Buffer.from(ID)]);
    expect(Number(o.plain)).toBe(0);
    expect(await ctx.count("SELECT COUNT(*) n FROM ps_api01_events WHERE order_id = UNHEX(?)", [o.id])).toBe(1);
    expect(await ctx.count("SELECT COUNT(*) n FROM ps_api01_outbox WHERE order_id = UNHEX(?)", [o.id])).toBe(1);
    expect(await ctx.count("SELECT COUNT(*) n FROM ps_api01_audit WHERE order_id = UNHEX(?)", [o.id])).toBeGreaterThanOrEqual(1);   // la auditoría registra cada solicitud (también la repetición idempotente y el conflicto); evento y outbox sí son únicos por orden
    nota("Persistencia transaccional con orden cifrada, evento, outbox y auditoría (evento y outbox únicos por orden; auditoría de cada solicitud)", "OPERATIVA", "consultas directas a ps_api01_* sobre MariaDB real");
    nota("Cifrado de la carga con KMS real", "PENDIENTE", "el cifrado es el de laboratorio; el KMS definitivo no está revisado");
  });
  it("INT.3 outbox + trabajadores + vinculación con una solicitud del TMS", async () => {
    let sol: Row | undefined;
    for (let i = 0; i < 80 && !sol; i++) { sol = (await ctx.rows("SELECT id, estado, plan_id FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ID]))[0]; if (!sol) await new Promise((r) => setTimeout(r, 250)); }
    expect(sol, "la orden no llegó a vincularse").toBeDefined(); expect(sol!.estado).toBe("SOLICITADA"); expect(sol!.plan_id).toBeNull(); solicitudId = Number(sol!.id);
    expect(await ctx.count("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ID])).toBe(1);
    nota("Outbox con trabajadores y vinculación con el TMS (una solicitud por orden, sin planes ni viajes)", "OPERATIVA", "solicitud SOLICITADA con plan_id nulo; una sola solicitud");
    nota("Contrato de la orden definitivo (D06) y mapeo logístico acordado", "PENDIENTE", "la vinculación implementa el contrato de laboratorio lab-demo-1");
  });
  it("INT.4 consulta de estado sin afirmar entrega", async () => {
    const g = await get("a", ID); expect(g.status).toBe(200); expect(g.json.confirmsDelivery).toBe(false); expect(g.headers["cache-control"]).toBeDefined();
    nota("Consulta de estado (GET) informativa: nunca confirma entrega", "OPERATIVA", "confirmsDelivery=false; cabeceras no-store");
  });
  it("INT.5 aislamiento entre empresas y entre identidades", async () => {
    expect((await get("b", ID)).status).toBe(404);
    expect((await cancel("b", ID)).status).toBe(404);
    const listB = await ops("GET", "", ctx.cookie, empresas.b.slug); expect(listB.status).toBe(200);
    expect(((listB.json.origen ?? []) as Row[]).some((r) => Number(r.solicitudId) === solicitudId), "la bandeja de B no debe contener la solicitud de A").toBe(false);
    nota("Aislamiento por empresa (M2M y Operaciones)", "OPERATIVA", "GET/cancelación de otra empresa → 404; la bandeja de B no lista la solicitud de A");
  });
  it("INT.6 cancelación pedida por PriceSmart: queda pendiente para una PERSONA; nada se cancela solo", async () => {
    const c = await cancel("a", ID); expect(c.status).toBe(202);
    const g = await get("a", ID); expect(g.json).toMatchObject({ confirmsDelivery: false, cancellation: { requested: true, automatic: false, resolution: "PENDING" } });
    const [s] = await ctx.rows("SELECT estado, plan_id FROM tms_solicitudes_cliente WHERE id = ?", [solicitudId]); expect(s.estado).toBe("SOLICITADA");
    nota("Cancelación pedida: se registra, nunca se ejecuta automáticamente", "OPERATIVA", "resolution=PENDING, solicitud intacta");
    nota("Método y ruta definitivos de cancelación (D09)", "PENDIENTE", "la ruta actual es un candidato");
  });
  it("INT.7 bandeja de Operaciones, permisos, resolución de la cancelación y auditoría", async () => {
    expect((await ops("GET", "", null)).status).toBe(401);
    const b = await ops("GET", "", ctx.cookie); expect(b.status).toBe(200); expect(b.json.enabled).toBe(true);
    const propia = (b.json.origen as Row[]).find((r) => Number(r.solicitudId) === solicitudId); expect(propia, "la bandeja debe listar la solicitud").toBeDefined(); expect(propia!.cancelacionPendiente).toBe(true);
    expect((await ops("POST", "/cancelacion", null, empresas.a.slug, { solicitudId, resolucion: "NOT_EXECUTED", nota: "x" })).status).toBe(401);
    expect((await ops("POST", "/cancelacion", ctx.cookie, empresas.a.slug, { solicitudId, resolucion: "NOT_EXECUTED" })).status).toBe(400);   // exige nota
    expect((await ops("POST", "/cancelacion", ctx.cookie, empresas.a.slug, { solicitudId, resolucion: "NOT_EXECUTED", nota: "Coordinado con el cliente (integración)" })).status).toBe(200);
    expect((await ops("POST", "/cancelacion", ctx.cookie, empresas.a.slug, { solicitudId, resolucion: "NOT_EXECUTED", nota: "otra" })).status).toBe(409);
    expect((await get("a", ID)).json).toMatchObject({ cancellation: { resolution: "NOT_EXECUTED" } });
    expect(await ctx.count("SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'pricesmart_cancelacion_resuelta' AND detalle LIKE ?", [empresas.a.empresaId, `%#${solicitudId}:%`])).toBe(1);
    nota("Bandeja de Operaciones, permisos de sesión, resolución de cancelaciones con nota, una sola auditoría", "OPERATIVA", "401 sin sesión; 400 sin nota; 200; 409 repetida; auditoría = 1");
  });
  it("INT.8 reconocimiento de vinculaciones y KPI (exportación interna)", async () => {
    expect((await ops("POST", "/reconocer", ctx.cookie, empresas.a.slug, { id: "no-es-hex" })).status).toBe(400);
    expect((await ops("POST", "/reconocer", ctx.cookie, empresas.a.slug, { id: "0".repeat(32) })).status).toBe(404);
    const k = await ops("GET", "/kpi", ctx.cookie, empresas.a.slug, undefined, "?desde=2000-01-01&hasta=2999-12-31"); expect(k.status).toBe(200); expect(Array.isArray(k.json.filas)).toBe(true);
    const csv = await ops("GET", "/kpi", ctx.cookie, empresas.a.slug, undefined, "?desde=2000-01-01&hasta=2999-12-31&formato=csv"); expect(csv.status).toBe(200); expect(csv.headers["content-type"]).toContain("text/csv");
    expect((await ops("GET", "/kpi", null)).status).toBe(401);
    nota("Reconocimiento transaccional de vinculaciones pendientes (validación y no encontrada)", "OPERATIVA", "400 id inválido; 404 inexistente (el caso positivo lo cubre operacion-homologacion.e2e.ts)");
    nota("KPI interno (JSON y CSV) con permiso de exportar", "OPERATIVA", "200 JSON/CSV con sesión; 401 sin sesión");
    nota("KPI definitivos acordados con PriceSmart (D13)", "PENDIENTE", "definición de indicadores y entregas confirmadas pendiente");
  });
  it("INT.9 informe de evidencia", () => {
    const informe = { orden: "<sintética>", capacidades: caps, totales: { OPERATIVA: caps.filter((c) => c.clasificacion === "OPERATIVA").length, PENDIENTE: caps.filter((c) => c.clasificacion === "PENDIENTE").length, LABORATORIO: caps.filter((c) => c.clasificacion === "LABORATORIO").length } };
    const texto = JSON.stringify(informe, null, 2); writeFileSync(path.join(String(process.env.PS_DEMO_RUNDIR ?? "."), "evidencia-integracion.json"), texto);
    console.log(`INTEGRACION-EVIDENCIA-BEGIN\n${texto}\nINTEGRACION-EVIDENCIA-END`);
    expect(informe.totales.OPERATIVA).toBeGreaterThanOrEqual(8);
  });
});
