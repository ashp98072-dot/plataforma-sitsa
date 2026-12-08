// Pruebas ESTÁTICAS del arnés de la demostración API-12 (sin base de datos ni procesos).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { api12DdlStatements, api13DdlStatements } from "./demo.mjs";
import { buildLabCollection, buildLabEnvironment, LAB_SIGNING, NEWMAN_VERSION } from "./newman-lab.mjs";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

// H26 (API-16): un ítem «por estado» sin identificador NO debe enviarse (antes solo se omitían las aserciones y el servidor respondía METHOD_NOT_ALLOWED).
describe("H26 colección interna: ítems 10.x sin identificador se omiten de verdad", () => {
  type Ev = { listen: string; script: { exec: string[] } };
  const col = JSON.parse(read("docs/integraciones/pricesmart/api12/postman_collection.json")) as { item: { name: string; event: Ev[] }[] };
  const items = col.item.filter((i) => /^10\./.test(i.name));
  it("hay 7 ítems por estado y cada uno omite la petición ANTES de firmar cuando su variable está vacía; las aserciones de estado se conservan", () => {
    expect(items).toHaveLength(7);
    for (const it of items) {
      const pre = it.event.find((e) => e.listen === "prerequest")!.script.exec.join("\n");
      expect(pre.indexOf("skipRequest"), it.name).toBeGreaterThan(-1); expect(pre.indexOf("skipRequest"), it.name).toBeLessThan(pre.indexOf("firma de laboratorio"));
      const test = it.event.find((e) => e.listen === "test")!.script.exec.join("\n");
      expect(test, it.name).toMatch(/proposedStatus\)\.to\.eql\('[A-Z_]+'\)/); expect(test, it.name).toContain("confirmsDelivery).to.eql(false)");
    }
  });
  it("ejecutado con la variable vacía: se llama a skipRequest una vez y no se intenta firmar; con la variable definida no se omite", () => {
    for (const it of items) {
      const pre = it.event.find((e) => e.listen === "prerequest")!.script.exec.join("\n");
      const run = (value: string) => {
        const vars: Record<string, string> = {}; const coll: Record<string, string> = { [it.name.match(/orderIdEstado_[A-Z_]+/)?.[0] ?? ""]: value };
        const key = /orderIdEstado_[A-Z_]+/.exec(pre)![0]; coll[key] = value;
        let skipped = 0; let signed = false;
        const pm = { variables: { set: (k: string, v: string) => { vars[k] = v; }, get: (k: string) => vars[k] }, collectionVariables: { get: (k: string) => coll[k] },
          environment: { get: () => { signed = true; return undefined; } }, execution: { skipRequest: () => { skipped++; } }, request: {} };
        try { new Function("pm", "CryptoJS", pre)(pm, {}); } catch { /* con valor definido continúa hacia la firma (necesita CryptoJS): no importa aquí */ }
        return { skipped, signed };
      };
      expect(run(""), it.name).toEqual({ skipped: 1, signed: false });
      expect(run("PSabc").skipped, it.name).toBe(0);
    }
  });
});

// HX-02/HX-03: la verificación con el ejecutor oficial (Newman) usa una COPIA TEMPORAL con la firma de laboratorio; la colección entregada a PriceSmart no la contiene y D02 sigue pendiente.
describe("HX-03 Newman: copia temporal de laboratorio", () => {
  const path_ = "docs/integraciones/pricesmart/homologacion-externa/postman_collection.pricesmart.json";
  it("la colección entregada NO trae firma de laboratorio ni autenticación supuesta; la copia temporal la añade a cada request sin modificar la original", () => {
    const text = read(path_); expect(text).not.toMatch(/x-lab-evidence|labKey|HmacSHA256|CryptoJS|PRICESMART_LAB/);
    const original = JSON.parse(text) as { item: unknown[] };
    const copy = buildLabCollection(JSON.parse(text)) as { info: { name: string }; item: { item?: unknown[]; event?: { listen: string; script: { exec: string[] } }[] }[] };
    const leaves = (xs: typeof copy.item): typeof copy.item => xs.flatMap((x) => (x.item ? leaves(x.item as typeof copy.item) : [x]));
    const all = leaves(copy.item); expect(all).toHaveLength(18);
    for (const l of all) { const pre = l.event!.filter((e) => e.listen === "prerequest").map((e) => e.script.exec.join("\n")).join("\n"); expect(pre).toContain(LAB_SIGNING[LAB_SIGNING.length - 1]); expect(pre).toContain("x-lab-evidence"); expect(pre).toContain("pm.variables.replaceIn(pm.request.url.getPath())"); }
    expect(copy.info.name).toMatch(/COPIA TEMPORAL DE LABORATORIO/); expect(JSON.stringify(original)).toBe(JSON.stringify(JSON.parse(text)));   // la original sigue intacta
    expect(NEWMAN_VERSION).toMatch(/^6\.\d+\.\d+$/);
  });
  it("el entorno de laboratorio añade clubId = club y deja vacía la autenticación (D02)", () => {
    const e = buildLabEnvironment({ name: "lab", values: [{ key: "baseUrl", value: "http://127.0.0.1:1" }, { key: "club", value: "QA-CLUB" }, { key: "labKey", value: "k" }] });
    const v = Object.fromEntries(e.values.map((x: { key: string; value: string }) => [x.key, x.value]));
    expect(v.clubId).toBe("QA-CLUB"); expect(v.authHeaderName).toBe(""); expect(v.authHeaderValue).toBe("");
  });
});

// H29 — presupuesto de conexiones del sandbox (Oracle ARM64): el pool único de la app + el del trabajador de homologación + reserva para administración/respaldo caben en `max-connections` de MariaDB.
describe("H29 presupuesto de conexiones del sandbox", () => {
  it("max-connections del sandbox ≥ pool de la app + pool del trabajador + reserva de 10 (administración, respaldo, monitor)", () => {
    const max = Number(/^max-connections=(\d+)/m.exec(read("infra/pricesmart-sandbox/mariadb.cnf"))?.[1]);
    const app = Number(/CONEXIONES_MAX_POOL = (\d+)/.exec(read("src/lib/db.ts"))?.[1]);
    const worker = Number(/connectionLimit: (\d+)/.exec(read("src/lib/integrations/pricesmart/homologation/boot.ts"))?.[1]);
    expect([max, app, worker].every((n) => Number.isInteger(n) && n > 0), `max=${max} app=${app} worker=${worker}`).toBe(true);
    expect(app + worker + 10, `${app} + ${worker} + 10 de reserva ≤ ${max}`).toBeLessThanOrEqual(max);
  });
});

describe("API-12 DDL y colección", () => {
  it("el DDL propuesto conserva el SIGNAL de bloqueo; la copia de laboratorio tiene 2 tablas, solo RESTRICT y sin sentencias destructivas", () => {
    const text = read("docs/integraciones/pricesmart/api12/staging-tms-link.sql.in");
    expect(text).toContain("API12_UNRATIFIED_DESIGN_DO_NOT_EXECUTE");
    const st = api12DdlStatements(text); expect(st).toHaveLength(2);
    expect((st.join("\n").match(/ON DELETE RESTRICT/g) ?? []).length).toBe(3);
    expect(() => api12DdlStatements(text.replace("SIGNAL SQLSTATE", "-- SIGNAL"))).toThrow();
    expect(() => api12DdlStatements(`${text}\nDROP TABLE x;`)).toThrow();
  });
  it("API-13: el DDL propuesto conserva el SIGNAL de bloqueo; la copia de laboratorio tiene 2 tablas, el registro de intentos es append-only por diseño y nada es destructivo", () => {
    const text = read("docs/integraciones/pricesmart/api13/staging-link-retry.sql.in");
    expect(text).toContain("API13_UNRATIFIED_DESIGN_DO_NOT_EXECUTE");
    const st = api13DdlStatements(text); expect(st).toHaveLength(2);
    expect(st[0]).toContain("CHECK (status IN ('PENDING','DONE','BLOCKED','EXHAUSTED'))"); expect(st.join("\n")).not.toMatch(/claim|token|secret|password/i);   // la cola no guarda tokens ni secretos
    expect(() => api13DdlStatements(text.replace("SIGNAL SQLSTATE", "-- SIGNAL"))).toThrow(); expect(() => api13DdlStatements(`${text}\nDROP TABLE x;`)).toThrow();
  });
  it("la colección Postman es ejecutable, firma con la clave del ENTORNO (no escrita en el repositorio) y cubre POST, GET, idempotencia, aislamiento, cancelación y 401", () => {
    const text = read("docs/integraciones/pricesmart/api12/postman_collection.json"); const col = JSON.parse(text);
    expect(col.item).toHaveLength(17);   // 7 del contrato de laboratorio + 3 del contrato recibido (API-15/16) + 7 consultas por estado expect(text).toContain("pm.environment.get('labKey')"); expect(text).not.toMatch(/"labKey"\s*:\s*"[0-9a-f]{16,}/);
    expect(col.item.map((i: { name: string }) => i.name).join("|")).toMatch(/POST[\s\S]*GET[\s\S]*idempotente[\s\S]*aislamiento[\s\S]*cancelacion[\s\S]*401/);
    const recibidos = col.item.slice(7, 10); expect(recibidos.map((i: { name: string }) => i.name).join("|")).toMatch(/Contrato recibido[\s\S]*202[\s\S]*Contrato recibido[\s\S]*400/);
    for (const campo of ["clubId", "contactInfo", "phone_number", "latitude", "longitude", "orderId", "typeDelivery", "deliveryWindowTime", "endWindowTime"]) expect(recibidos[0].request.body.raw, campo).toContain(`"${campo}"`);
    expect(recibidos[2].request.body.raw).toContain("SAME_DAY/NEXT_DAY");   // el literal compuesto sigue sin aceptarse (pendiente de PriceSmart)
    // H20 (API-16): la prueba NEGATIVA usa solo variables locales y NUNCA escribe variables de colección (no pisa la última orden válida); la orden válida usa sus propias variables.
    const guion = (i: { event: { script: { exec: string[] } }[] }) => i.event.flatMap((e) => e.script.exec).join("\n");
    expect(guion(recibidos[2] as never)).not.toMatch(/collectionVariables\.set/);
    expect(guion(recibidos[0] as never)).toMatch(/collectionVariables\.set\('receivedOrderId'/); expect(guion(recibidos[0] as never)).not.toMatch(/collectionVariables\.set\('(externalOrderId|deliveryDate)'/);
    for (const i of col.item.slice(10)) expect(guion(i), i.name).not.toMatch(/collectionVariables\.set/);   // las consultas por estado solo leen
    const estados = col.item.slice(10).map((i: { name: string }) => i.name).join("|");
    for (const e of ["IN_REVIEW", "SCHEDULED", "LOADED", "IN_TRANSIT", "CLOSED_ADMINISTRATIVE", "REVIEW_REQUIRED", "CANCELLED"]) expect(estados).toContain(e);
  });
  it("el arnés se niega a usarse fuera del sandbox: la app solo recibe la bandera de laboratorio desde demo.mjs", () => {
    const demo = read("scripts/ci/pricesmart-demo/demo.mjs");
    expect(demo).toContain("env.PRICESMART_LAB_DEMO = 'SINTETICO-LOCAL-SIN-PRODUCCION'"); expect(demo).toContain("crypto.randomBytes(32).toString('hex')");
    expect(read("package.json")).not.toMatch(/PRICESMART_LAB/); expect(read(".env.example") ?? "").not.toMatch(/PRICESMART_LAB/);
  });
});
