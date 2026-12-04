// PRICESMART CIERRE-03 — E2E «DORADO»: una secuencia fija de solicitudes REALES a las rutas M2M (`next dev` + MariaDB 11.8.9 real) cuyas respuestas, NORMALIZADAS (identificadores, fechas y marcas de tiempo
// reemplazados por marcadores), se comparan con `golden/responses.golden.json`. Garantiza que el desacoplamiento (E2–E6) y cualquier cambio interno no alteren estados, códigos ni formas de respuesta del contrato visible.
// Un cambio INTENCIONAL del contrato exige regenerar el archivo dorado (se imprime entre marcadores `GOLDEN-BEGIN/END` y se escribe en `<rundir>/golden-actual.json`) y queda visible en el diff.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pendientesDeLaOrden } from "./golden-match";
import { BASE, cancel, connect, empresas, get, labOrder, post, stableHeaders, type Row, type Sent } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => { ctx = await connect(); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

const norm = (v: unknown): unknown => {
  if (typeof v === "string") return v
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<UUID>")
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, "<TS>")
    .replace(/\d{4}-\d{2}-\d{2}/g, "<DATE>")
    .replace(/\bPS[0-9a-f]{10}\b/g, "<ORDER>");
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Row).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, norm(x)]));
  return v;
};
const shape = (name: string, r: Pick<Sent, "status" | "json" | "headers">) => ({ name, status: r.status, headers: norm(r.headers), body: norm(r.json) });
// Rutas de OPERACIONES (personal autenticado del TMS): bandeja, reconocer, cancelación y KPI. Se normaliza lo que depende del orden de las demás pruebas (ids autoincrementales, filas ajenas).
const opsRaw = async (method: "GET" | "POST", sub: string, cookie: string | null, body?: unknown, q = "") => {
  const res = await fetch(`${BASE}/api/empresas/${empresas.a.slug}/tms/solicitudes-clientes/pricesmart${sub}${q}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const text = await res.text(); const lines = text.split(/\r?\n/).filter(Boolean); let json: Row; try { json = JSON.parse(text) as Row; } catch { json = { _texto: (lines[0] ?? "").slice(0, 200), _lineas: lines.length }; }
  return { status: res.status, json, headers: stableHeaders(res.headers) };
};
const ops = async (name: string, method: "GET" | "POST", sub: string, cookie: string | null, body?: unknown, q = "") => shape(name, await opsRaw(method, sub, cookie, body, q));
const ID = "PSDORADO001"; const OTHER = "PSDORADO002";

describe("PRICESMART CIERRE-03 E2E dorado: respuestas normalizadas del contrato visible", () => {
  it("la secuencia fija produce exactamente las respuestas del archivo dorado", async () => {
    const out: ReturnType<typeof shape>[] = [];
    out.push(shape("01 POST orden válida", await post("a", ID, labOrder(ID))));
    out.push(shape("02 POST misma orden (idempotente)", await post("a", ID, labOrder(ID))));
    out.push(shape("03 POST mismo id con otros datos", await post("a", ID, labOrder(ID, { address: "Otra dirección ficticia 99, Zona 1, Ciudad de Guatemala" }))));
    out.push(shape("04 GET orden recibida", await get("a", ID)));
    out.push(shape("05 GET orden inexistente", await get("a", OTHER)));
    out.push(shape("06 GET orden de otra empresa (aislamiento)", await get("b", ID)));
    out.push(shape("07 POST sin evidencia de autenticación", await post(null, OTHER, labOrder(OTHER))));
    out.push(shape("08 POST con firma alterada", await post("a", OTHER, labOrder(OTHER), { tamper: true })));
    out.push(shape("09 POST con datos inválidos", await post("a", OTHER, { schemaVersion: "lab-demo-1", externalOrderId: OTHER })));
    out.push(shape("10 POST cancelación", await cancel("a", ID)));
    out.push(shape("11 POST cancelación de orden inexistente", await cancel("a", OTHER)));
    // ---- Operaciones (4 rutas) ----
    let sol: Row | undefined;   // la vinculación con el TMS es asíncrona: se espera (cota 15 s); si no aparece, la prueba FALLA (no se acepta un dorado distinto)
    for (let i = 0; i < 60 && !sol; i++) { sol = (await ctx.rows("SELECT id FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, ID]))[0]; if (!sol) await new Promise((r) => setTimeout(r, 250)); }
    expect(sol, "la orden dorada no llegó a vincularse con una solicitud del TMS").toBeDefined();
    const solId = Number(sol!.id);
    out.push(await ops("20 OPS GET bandeja sin sesión", "GET", "", null));
    // 21 — bandeja con sesión. VALIDACIÓN EXPLÍCITA (no se agrega nada incondicionalmente): `enabled` booleano, `origen` y `pendientes` DEBEN existir y ser arreglos, la fila de ESTE escenario (nuestra solicitud) debe estar
    // en `origen` con su estructura y valores, y ninguna fila de `pendientes` puede pertenecer a nuestra orden (quedó vinculada). Valores variables normalizados y por qué: `solicitudId` (autoincremental: depende del orden de
    // las demás pruebas del arnés) y las marcas de tiempo (`<TS>`). Las filas de OTRAS pruebas (su número y contenido dependen del orden de ejecución) no se comparan: solo se exige que tengan los mismos campos que la nuestra.
    const b21 = await opsRaw("GET", "", ctx.cookie); const body21 = b21.json;
    expect(b21.status).toBe(200); expect(typeof body21.enabled, "enabled debe ser booleano").toBe("boolean");
    expect(Array.isArray(body21.origen), "origen debe existir y ser un arreglo").toBe(true); expect(Array.isArray(body21.pendientes), "pendientes debe existir y ser un arreglo").toBe(true);
    const origen21 = body21.origen as Row[]; const propias = origen21.filter((r) => Number(r.solicitudId) === solId);
    expect(propias, "debe haber exactamente una fila de origen para la solicitud del escenario").toHaveLength(1);
    const campos = Object.keys(propias[0]).sort(); for (const r of origen21) expect(Object.keys(r).sort(), "todas las filas de origen comparten los campos").toEqual(campos);
    const pend21 = body21.pendientes as Row[]; const pendPropias = pendientesDeLaOrden(pend21, ID, solId);   // identidad EXACTA (CIERRE-04): antes subcadena del JSON, intermitente con identificadores hexadecimales aleatorios
    expect(pendPropias, "la orden del escenario ya está vinculada: no debe figurar como pendiente").toEqual([]);
    out.push(shape("21 OPS GET bandeja con sesión (estructura + fila propia; ver comentario de normalización)", { status: b21.status, headers: b21.headers, json: { enabled: body21.enabled, origen_es_arreglo: true, pendientes_es_arreglo: true, campos_de_origen: campos, origen_fila_propia: { ...propias[0], solicitudId: "<SOLICITUD_ID>" }, pendientes_propios: [] } }));
    out.push(await ops("22 OPS POST reconocer id inválido", "POST", "/reconocer", ctx.cookie, { id: "no-es-hex" }));
    out.push(await ops("23 OPS POST reconocer vinculación inexistente", "POST", "/reconocer", ctx.cookie, { id: "0".repeat(32) }));
    out.push(await ops("24 OPS POST cancelacion datos inválidos", "POST", "/cancelacion", ctx.cookie, { solicitudId: -1 }));
    out.push(await ops("25 OPS POST cancelacion solicitud inexistente", "POST", "/cancelacion", ctx.cookie, { solicitudId: 2000000000, resolucion: "NOT_EXECUTED", nota: "x" }));
    out.push(await ops("26 OPS POST cancelacion NOT_EXECUTED sin nota", "POST", "/cancelacion", ctx.cookie, { solicitudId: solId, resolucion: "NOT_EXECUTED" }));
    out.push(await ops("27 OPS POST cancelacion NOT_EXECUTED con nota", "POST", "/cancelacion", ctx.cookie, { solicitudId: solId, resolucion: "NOT_EXECUTED", nota: "Coordinado con el cliente (prueba dorada)" }));
    out.push(await ops("28 OPS POST cancelacion repetida", "POST", "/cancelacion", ctx.cookie, { solicitudId: solId, resolucion: "NOT_EXECUTED", nota: "otra nota" }));
    out.push(await ops("29 OPS GET kpi JSON (rango futuro: vacío)", "GET", "/kpi", ctx.cookie, undefined, "?desde=2999-01-01&hasta=2999-01-02"));
    out.push(await ops("30 OPS GET kpi CSV (rango futuro: solo encabezado)", "GET", "/kpi", ctx.cookie, undefined, "?desde=2999-01-01&hasta=2999-01-02&formato=csv"));
    out.push(await ops("31 OPS GET kpi sin sesión", "GET", "/kpi", null));
    const actual = `${JSON.stringify(out, null, 2)}\n`;
    const dir = String(process.env.PS_DEMO_RUNDIR ?? "."); writeFileSync(path.join(dir, "golden-actual.json"), actual);
    const golden = path.join(import.meta.dirname, "golden", "responses.golden.json");
    console.log(`GOLDEN-BEGIN\n${actual}GOLDEN-END`);
    expect(existsSync(golden), "falta golden/responses.golden.json: tome el contenido entre GOLDEN-BEGIN/END del registro (o golden-actual.json) y confírmelo en el repositorio").toBe(true);
    expect(JSON.parse(actual)).toEqual(JSON.parse(readFileSync(golden, "utf8")));
    await ctx.db.query("SELECT 1");
  }, 60000);
});
