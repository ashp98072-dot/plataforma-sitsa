// PRICESMART CIERRE-03 — E2E «DORADO»: una secuencia fija de solicitudes REALES a las rutas M2M (`next dev` + MariaDB 11.8.9 real) cuyas respuestas, NORMALIZADAS (identificadores, fechas y marcas de tiempo
// reemplazados por marcadores), se comparan con `golden/responses.golden.json`. Garantiza que el desacoplamiento (E2–E6) y cualquier cambio interno no alteren estados, códigos ni formas de respuesta del contrato visible.
// Un cambio INTENCIONAL del contrato exige regenerar el archivo dorado (se imprime entre marcadores `GOLDEN-BEGIN/END` y se escribe en `<rundir>/golden-actual.json`) y queda visible en el diff.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
const ops = async (name: string, method: "GET" | "POST", sub: string, cookie: string | null, body?: unknown, q = "") => {
  const res = await fetch(`${BASE}/api/empresas/${empresas.a.slug}/tms/solicitudes-clientes/pricesmart${sub}${q}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const text = await res.text(); let json: Row; try { json = JSON.parse(text) as Row; } catch { json = { _texto: text.split("
")[0].slice(0, 200), _lineas: text.split("
").filter(Boolean).length }; }
  return shape(name, { status: res.status, json, headers: stableHeaders(res.headers) });
};
const keysOf = (v: unknown): unknown => Array.isArray(v) ? { _array: v.length > 0 ? keysOf(v[0]) : [] } : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as Row).sort().map((k) => [k, keysOf((v as Row)[k])])) : typeof v;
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
    const actual = `${JSON.stringify(out, null, 2)}\n`;
    const dir = String(process.env.PS_DEMO_RUNDIR ?? "."); writeFileSync(path.join(dir, "golden-actual.json"), actual);
    const golden = path.join(import.meta.dirname, "golden", "responses.golden.json");
    console.log(`GOLDEN-BEGIN\n${actual}GOLDEN-END`);
    expect(existsSync(golden), "falta golden/responses.golden.json: tome el contenido entre GOLDEN-BEGIN/END del registro (o golden-actual.json) y confírmelo en el repositorio").toBe(true);
    expect(JSON.parse(actual)).toEqual(JSON.parse(readFileSync(golden, "utf8")));
    await ctx.db.query("SELECT 1");
  }, 60000);
});
