// PRICESMART — HOMOLOGACIÓN EXTERNA: ejecuta la colección Postman EXCLUSIVA de PriceSmart (docs/integraciones/pricesmart/homologacion-externa/) contra la APP REAL (`next dev`) y MariaDB 11.8.9 real y desechable.
// Un ejecutor mínimo reproduce `pm.*` (variables, test, expect, response) y corre los scripts TAL COMO están en la colección; la autenticación del LABORATORIO (evidencia firmada) la aporta el arnés, porque el mecanismo definitivo (D02) no existe.
// Así los códigos y cuerpos esperados que se entregan a PriceSmart quedan PROBADOS contra el servidor, no solo escritos. No confirma entregas (D13) ni toca producción. Solo se ejecuta desde run-linux.mjs.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { expect as chaiExpect } from "chai";
import { describe, expect, it } from "vitest";
import { API, BASE, CLUB, INTEGRATION, call, cancel, connect, empresas, get, labKey, post, receivedOrder, uid } from "./e2e-support";
import { NEWMAN_VERSION, runNewman } from "./newman-lab.mjs";

type Ev = { listen: string; script: { exec: string[] } };
type Node = { name: string; item?: Node[]; event?: Ev[]; request?: { method: string; url: { raw: string }; body?: { raw: string } } };
const col = JSON.parse(readFileSync("docs/integraciones/pricesmart/homologacion-externa/postman_collection.pricesmart.json", "utf8")) as { event: Ev[]; item: Node[]; variable: { key: string; value: string }[] };
const leaves = (n: Node[]): Node[] => n.flatMap((i) => (i.item ? leaves(i.item) : [i]));

const collectionVars: Record<string, string> = Object.fromEntries(col.variable.map((v) => [v.key, v.value]));
const environment: Record<string, string> = { baseUrl: "", clubId: CLUB, authHeaderName: "", authHeaderValue: "" };

describe("PRICESMART homologación externa: la colección Postman de PriceSmart contra el laboratorio", () => {
  it("HX.1 los 18 requests de la colección cumplen sus pruebas (códigos y cuerpos esperados) contra el servidor real", async () => {
    await connect();
    const failures: string[] = []; let ran = 0;
    for (const leaf of leaves(col.item)) {
      const local: Record<string, string> = {};
      const resolve = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => local[k] ?? collectionVars[k] ?? environment[k] ?? "");
      const req = { method: leaf.request!.method, url: leaf.request!.url.raw, body: leaf.request!.body ? { raw: leaf.request!.body.raw } : undefined, headers: { upsert: () => undefined } };
      const pmBase = {
        variables: { set: (k: string, v: string) => { local[k] = String(v); }, get: (k: string) => local[k] ?? collectionVars[k], replaceIn: resolve },
        collectionVariables: { set: (k: string, v: string) => { collectionVars[k] = String(v); }, get: (k: string) => collectionVars[k] },
        environment: { get: (k: string) => environment[k] },
        request: req, expect: chaiExpect,
      };
      for (const e of [...col.event.filter((x) => x.listen === "prerequest"), ...(leaf.event ?? []).filter((x) => x.listen === "prerequest")]) vm.runInNewContext(`(function(pm){${e.script.exec.join("\n")}\n})`, {})({ ...pmBase, test: () => undefined });
      const rawBody = req.body ? resolve(req.body.raw) : undefined;
      const url = resolve(req.url).replace("{{baseUrl}}", "").replace(/^.*\/api\/integrations\/pricesmart\/v1\/orders/, API);
      const path = url.slice(API.length); const segs = path.split("/").filter(Boolean);
      const externalId = req.method === "POST" && segs.length === 0 ? (JSON.parse(rawBody!) as { orderId: string }).orderId : segs[0];
      const op = segs[1] === "cancellation-requests" ? "orders:cancel" : req.method === "POST" ? "orders:create" : "orders:read";
      const res = await call(req.method as "GET" | "POST", url, op, "a", externalId, rawBody ? JSON.parse(rawBody) : undefined);
      ran++;
      const pmResp = { code: res.status, json: () => res.json, to: { have: { status: (n: number) => { if (res.status !== n) throw new Error(`esperaba HTTP ${n} y fue ${res.status} ${JSON.stringify(res.json)}`); } } } };
      for (const e of (leaf.event ?? []).filter((x) => x.listen === "test")) {
        const results: string[] = [];
        vm.runInNewContext(`(function(pm){${e.script.exec.join("\n")}\n})`, {})({ ...pmBase, response: pmResp, test: (name: string, fn: () => void) => { try { fn(); } catch (err) { results.push(`${name}: ${(err as Error).message}`); } } });
        for (const r of results) failures.push(`[${leaf.name}] ${r}`);
      }
    }
    expect(ran).toBe(18);
    expect(failures, failures.join("\n")).toEqual([]);
  }, 180000);

  // HX-05: «404 por orden inexistente» (HX.1, PS-A5) NO prueba el aislamiento. Esta prueba lo hace con credenciales REALES de otra empresa (b) y de otros clientes de la misma empresa (c, d): una orden ajena es indistinguible de una inexistente.
  it("HX.2 aislamiento entre empresas y clientes: una orden recibida por la credencial A no existe para B, C ni D (GET y cancelación → 404), no se modifica, y el mismo orderId en otra empresa es independiente", async () => {
    await connect();
    const id = uid(); const original = await post("a", id, receivedOrder(id)); expect(original.status, JSON.stringify(original.json)).toBe(202);
    const propia = await get("a", id); expect(propia.status).toBe(200); expect(propia.json.externalOrderId).toBe(id);
    const inexistente = await get("b", uid()); expect(inexistente.status).toBe(404);   // referencia: cómo se ve lo que NO existe
    for (const k of ["b", "c", "d"] as const) {
      const g = await get(k, id); expect(g.status, `GET con ${k}`).toBe(404); expect(g.json.code).toBe("NOT_FOUND");
      expect(g.json.code, "una orden ajena responde igual que una inexistente").toBe(inexistente.json.code);
      const c = await cancel(k, id); expect(c.status, `cancelación con ${k}`).toBe(404);
    }
    const intacta = await get("a", id); expect(intacta.status).toBe(200); expect(intacta.json.provisionalStatus).toBe("RECEIVED"); expect(intacta.json.version).toBe(1);
    const otraEmpresa = await post("b", id, receivedOrder(id)); expect(otraEmpresa.status, JSON.stringify(otraEmpresa.json)).toBe(202);   // mismo orderId, otra empresa: no choca
    expect(otraEmpresa.json.correlationId).not.toBe(original.json.correlationId);
    const sigue = await get("a", id); expect(sigue.json.correlationId).toBe(original.json.correlationId);
  }, 120000);

  // HX-03: la MISMA colección entregada a PriceSmart, ejecutada por el ejecutor OFICIAL (Newman) y no por el ejecutor mínimo de HX.1. La firma de laboratorio se añade a una copia temporal (newman-lab.mjs); la colección del repositorio no cambia.
  it("HX.3 el ejecutor oficial de Postman (Newman) ejecuta los 18 requests: 0 aserciones fallidas, 0 errores de script", async () => {
    const bin = process.env.PS_NEWMAN_BIN;
    if (!bin) { if (process.env.CI) throw new Error("En CI debe existir PS_NEWMAN_BIN (paso «Ejecutor oficial de la colección de PriceSmart (Newman)»)"); console.warn("HX.3 omitida: PS_NEWMAN_BIN no definido (ejecutor oficial no instalado)"); return; }
    await connect();
    const dir = mkdtempSync(path.join(os.tmpdir(), "ps-newman-"));
    try {
      const labEnv = { name: "lab", values: [{ key: "baseUrl", value: BASE }, { key: "labKey", value: labKey }, { key: "club", value: CLUB }, { key: "tenantA", value: String(empresas.a.empresaId) }, { key: "integrationId", value: INTEGRATION }] };
      const res = runNewman({ labEnv, newmanBin: bin, outDir: dir });
      expect(res.summary, `Newman ${NEWMAN_VERSION} sin informe:\n${res.output.slice(-1500)}`).not.toBeNull();
      expect(res.summary!.requests.total).toBe(18); expect(res.summary!.requests.failed).toBe(0);
      expect(res.summary!.scripts.failed, JSON.stringify(res.summary!.failures)).toBe(0); expect(res.summary!.assertions.failed, JSON.stringify(res.summary!.failures)).toBe(0);
      expect(res.summary!.assertions.total).toBeGreaterThanOrEqual(35); expect(res.status).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 600000);
});
