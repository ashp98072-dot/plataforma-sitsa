import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { debeConvertirA503, ErrorSaturacionPool, esSaturacion, instalarProteccionSaturacionHttp, marcarRecuperado, marcarSaturacion } from "./saturacion-http";

const err = (code: string) => Object.assign(new Error("x"), { code });
describe("B10 P0: decisión y códigos", () => {
  it("solo los códigos acreditados cuentan como saturación", () => {
    expect(esSaturacion(err("POOL_ENQUEUELIMIT"))).toBe(true);
    expect(esSaturacion(err("ER_CON_COUNT_ERROR"))).toBe(true);
    expect(esSaturacion(new ErrorSaturacionPool("x"))).toBe(true);
    for (const c of ["ER_LOCK_DEADLOCK", "ECONNRESET", "ER_DUP_ENTRY", "ETIMEDOUT", undefined]) expect(esSaturacion(err(c as string))).toBe(false);
    expect(esSaturacion(null)).toBe(false);
  });
  it("solo el 500 con saturación vigente se convierte; 401/403/4xx/2xx nunca", () => {
    expect(debeConvertirA503(500, true)).toBe(true);
    expect(debeConvertirA503(500, false)).toBe(false);
    for (const s of [200, 201, 400, 401, 403, 404, 409, 422, 503]) expect(debeConvertirA503(s, true), String(s)).toBe(false);
  });
});

// Servidor HTTP real con el hook central instalado: las «rutas» simulan lo que hace Next (lanzar → 500 vacío; capturar y responder estados).
describe("B10 P0: hook HTTP central", () => {
  let srv: http.Server, base = "";
  beforeAll(async () => {
    instalarProteccionSaturacionHttp(); instalarProteccionSaturacionHttp();   // idempotente
    srv = http.createServer(async (req, res) => {
      const u = new URL(req.url!, "http://x"); const ruta = u.pathname;
      const salida = (s: number, o: object = { error: "x" }) => { res.statusCode = s; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
      if (ruta === "/api/lanza-saturacion") { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return salida(500, { error: "Internal" }); }
      if (ruta === "/api/captura-500") { marcarSaturacion(err("ER_CON_COUNT_ERROR")); return salida(500); }
      if (ruta === "/api/denegado-401") { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return salida(401, { error: "No autenticado." }); }
      if (ruta === "/api/denegado-403") { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return salida(403, { error: "Sin permiso" }); }
      if (ruta === "/api/validacion-400") { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return salida(400, { error: "dato" }); }
      if (ruta === "/api/recuperada-500") { marcarSaturacion(err("POOL_ENQUEUELIMIT")); marcarRecuperado(); return salida(500, { error: "bug propio" }); }
      if (ruta === "/api/otro-500") { marcarSaturacion(err("ER_LOCK_DEADLOCK")); return salida(500, { error: "deadlock" }); }
      if (ruta === "/api/lenta") { await new Promise(r => setTimeout(r, 40)); return salida(500, { error: "bug lento" }); }
      if (ruta === "/pagina") { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return salida(500, { error: "pagina" }); }
      if (ruta === "/api/ok") return salida(200, { ok: 1 });
      salida(404);
    });
    await new Promise<void>(r => srv.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>(r => srv.close(() => r())));
  const get = async (p: string) => { const r = await fetch(base + p); return { status: r.status, h: r.headers, txt: await r.text() }; };

  it("500 por saturación acreditada → 503 con Retry-After entero, sin caché y cuerpo SERVIDOR_SATURADO con aviso de misma clave", async () => {
    for (const p of ["/api/lanza-saturacion", "/api/captura-500"]) {
      const r = await get(p); expect(r.status, p).toBe(503);
      const ra = Number(r.h.get("retry-after")); expect(Number.isInteger(ra) && ra >= 1 && ra <= 4).toBe(true);
      expect(r.h.get("cache-control")).toBe("private, no-store");
      const j = JSON.parse(r.txt); expect(j.codigo).toBe("SERVIDOR_SATURADO"); expect(j.error).toMatch(/MISMA clave/); expect(Number(r.h.get("content-length"))).toBe(Buffer.byteLength(r.txt));
    }
  });
  it("401, 403 y 400 legítimos NUNCA se transforman, ni con saturación previa en la misma petición", async () => {
    expect(await get("/api/denegado-401")).toMatchObject({ status: 401 });
    const r403 = await get("/api/denegado-403"); expect(r403.status).toBe(403); expect(JSON.parse(r403.txt).error).toBe("Sin permiso");
    expect((await get("/api/validacion-400")).status).toBe(400);
  });
  it("un 500 ajeno al pool (otro código, o posterior a una recuperación) y las respuestas 200 salen intactos; las páginas no se tocan", async () => {
    expect(JSON.parse((await get("/api/recuperada-500")).txt).error).toBe("bug propio");
    expect((await get("/api/recuperada-500")).status).toBe(500);
    expect((await get("/api/otro-500")).status).toBe(500);
    expect((await get("/api/ok")).status).toBe(200);
    expect((await get("/pagina")).status).toBe(500);
  });
  it("la marca es por petición: una saturada no contamina a otra concurrente", async () => {
    const [a, b] = await Promise.all([get("/api/lenta"), get("/api/lanza-saturacion")]);
    expect(a.status).toBe(500); expect(b.status).toBe(503);
  });
});
