import { describe, expect, it } from "vitest";
import { esOperacionSegura, esperaMs, fetchConReintento } from "./fetch-reintento";

const sat = () => new Response(JSON.stringify({ codigo: "SERVIDOR_SATURADO" }), { status: 503, headers: { "Retry-After": "2", "Content-Type": "application/json" } });
const ok = (s = 201) => new Response(JSON.stringify({ ok: 1 }), { status: s });
const secuencia = (rs: (() => Response)[]) => { const visto: { init?: RequestInit }[] = []; let i = 0; const f = (async (_u: unknown, init?: RequestInit) => { visto.push({ init }); return rs[Math.min(i++, rs.length - 1)](); }) as unknown as typeof fetch; return { f, visto }; };
const sinEspera = () => { const w: number[] = []; return { w, dormir: async (ms: number) => { w.push(ms); } }; };
const post = (clave?: string) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(clave ? { claveIdempotencia: clave, monto: 1 } : { monto: 1 }) });

describe("B10 P0: reintento limitado con espera progresiva", () => {
  it("clasifica operaciones seguras: lecturas y escrituras con clave; no escrituras sin clave", () => {
    expect(esOperacionSegura(undefined)).toBe(true); expect(esOperacionSegura({ method: "GET" })).toBe(true);
    expect(esOperacionSegura(post("k-123456789012"))).toBe(true); expect(esOperacionSegura({ method: "POST", headers: { "Idempotency-Key": "x" } })).toBe(true);
    expect(esOperacionSegura(post())).toBe(false); expect(esOperacionSegura({ method: "DELETE" })).toBe(false);
  });
  it("la espera crece de forma progresiva, respeta Retry-After y tiene tope", () => {
    const o = { baseMs: 500, topeMs: 15000, aleatorio: () => 0 };
    expect([0, 1, 2, 3].map(n => esperaMs(n, null, o))).toEqual([500, 1000, 2000, 4000]);
    expect(esperaMs(0, 3, o)).toBe(3000); expect(esperaMs(10, null, o)).toBe(15000);
  });
  it("503 de saturación → reintenta con LA MISMA clave y termina confirmando; se cuentan intentos, reintentos y 503", async () => {
    const sat0 = () => new Response(JSON.stringify({ codigo: "SERVIDOR_SATURADO" }), { status: 503, headers: { "Retry-After": "0" } });
    const { f, visto } = secuencia([sat0, sat0, () => ok(201)]); const e = sinEspera();
    const r = await fetchConReintento("/x", post("clave-estable-0001"), { dormir: e.dormir, aleatorio: () => 0 }, f);
    expect(r.respuesta.status).toBe(201); expect(r).toMatchObject({ intentos: 3, reintentos: 2, rechazos503: 2 });
    expect(new Set(visto.map(v => (v.init!.body as string))).size).toBe(1);               // cuerpo y clave idénticos en cada intento
    expect(e.w[1]).toBeGreaterThan(e.w[0]);                                                 // espera progresiva
  });
  it("reintentos LIMITADOS: tras el máximo devuelve el 503 sin seguir", async () => {
    const { f, visto } = secuencia([sat]); const e = sinEspera();
    const r = await fetchConReintento("/x", post("clave-estable-0002"), { maxReintentos: 2, dormir: e.dormir }, f);
    expect(r.respuesta.status).toBe(503); expect(visto.length).toBe(3); expect(r).toMatchObject({ reintentos: 2, rechazos503: 3, reintentable: true });
  });
  it("una escritura SIN clave no se reintenta (puede o no haberse aplicado)", async () => {
    const { f, visto } = secuencia([sat, () => ok()]); const r = await fetchConReintento("/x", post(), { dormir: async () => {} }, f);
    expect(r.respuesta.status).toBe(503); expect(visto.length).toBe(1); expect(r.reintentable).toBe(false);
  });
  it("no reintenta 500, 4xx ni un 503 que no sea de saturación", async () => {
    for (const mk of [() => new Response("{}", { status: 500 }), () => new Response("{}", { status: 409 }), () => new Response(JSON.stringify({ codigo: "OTRO" }), { status: 503, headers: { "Retry-After": "1" } })]) {
      const { f, visto } = secuencia([mk, () => ok()]); const r = await fetchConReintento("/x", { method: "GET" }, { dormir: async () => {} }, f);
      expect(visto.length).toBe(1); expect(r.respuesta.status).not.toBe(201);
    }
  });
});
