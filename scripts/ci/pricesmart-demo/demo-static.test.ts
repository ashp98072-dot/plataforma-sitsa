// Pruebas ESTÁTICAS del arnés de la demostración API-12 (sin base de datos ni procesos).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { api12DdlStatements, api13DdlStatements } from "./demo.mjs";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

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
