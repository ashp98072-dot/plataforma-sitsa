// PRICESMART — HOMOLOGACIÓN EXTERNA: ejecuta la colección Postman EXCLUSIVA de PriceSmart (docs/integraciones/pricesmart/homologacion-externa/) contra la APP REAL (`next dev`) y MariaDB 11.8.9 real y desechable.
// Un ejecutor mínimo reproduce `pm.*` (variables, test, expect, response) y corre los scripts TAL COMO están en la colección; la autenticación del LABORATORIO (evidencia firmada) la aporta el arnés, porque el mecanismo definitivo (D02) no existe.
// Así los códigos y cuerpos esperados que se entregan a PriceSmart quedan PROBADOS contra el servidor, no solo escritos. No confirma entregas (D13) ni toca producción. Solo se ejecuta desde run-linux.mjs.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { expect as chaiExpect } from "chai";
import { describe, expect, it } from "vitest";
import { CLUB, call, connect } from "./e2e-support";
import { API } from "./e2e-support";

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
});
