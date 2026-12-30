import { describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import { ErrorSaturacionPool, esSaturacion, marcarRecuperado, marcarSaturacion, protegerSaturacion } from "./saturacion-http";

const err = (code: string) => Object.assign(new Error("x"), { code });
describe("B10 P0: saturación del pool → 503 controlado", () => {
  it("solo los códigos acreditados cuentan como saturación", () => {
    expect(esSaturacion(err("POOL_ENQUEUELIMIT"))).toBe(true);
    expect(esSaturacion(err("ER_CON_COUNT_ERROR"))).toBe(true);
    expect(esSaturacion(new ErrorSaturacionPool("x"))).toBe(true);
    for (const c of ["ER_LOCK_DEADLOCK", "ECONNRESET", "ER_DUP_ENTRY", "ETIMEDOUT", undefined]) expect(esSaturacion(err(c as string))).toBe(false);
    expect(esSaturacion(null)).toBe(false);
  });
  it("un handler que lanza saturación responde 503 con Retry-After entero y sin caché", async () => {
    const h = protegerSaturacion(async (): Promise<Response> => { throw err("POOL_ENQUEUELIMIT"); });
    const r = await h();
    expect(r.status).toBe(503); const ra = Number(r.headers.get("Retry-After")); expect(Number.isInteger(ra) && ra >= 1 && ra <= 4).toBe(true);
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    const j = await r.json(); expect(j.codigo).toBe("SERVIDOR_SATURADO"); expect(j.error).toMatch(/MISMA clave/);
  });
  it("un handler que capturó la saturación y respondió 500 da 503", async () => {
    const h = protegerSaturacion(async () => { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return NextResponse.json({ error: "x" }, { status: 500 }); });
    expect((await h()).status).toBe(503);
  });
  it("401 y 403 legítimos NUNCA se transforman, ni con saturación previa en la misma petición", async () => {
    for (const status of [401, 403]) {
      const previa = protegerSaturacion(async () => { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return NextResponse.json({ error: "Sin permiso" }, { status }); });
      const r = await previa(); expect(r.status, String(status)).toBe(status); expect((await r.json()).error).toBe("Sin permiso");
    }
  });
  it("saturación previa y luego recuperación: un 500 posterior ajeno al pool NO se vuelve 503", async () => {
    const h = protegerSaturacion(async () => { marcarSaturacion(err("POOL_ENQUEUELIMIT")); marcarRecuperado(); return NextResponse.json({ error: "bug" }, { status: 500 }); });
    expect((await h()).status).toBe(500);
  });
  it("NO convierte otros errores: 500 genérico, 400, 409 y 200 salen intactos; otros errores lanzados se propagan", async () => {
    for (const status of [500, 400, 409, 200]) { const h = protegerSaturacion(async () => NextResponse.json({ ok: 1 }, { status })); expect((await h()).status).toBe(status); }
    const noSat = protegerSaturacion(async () => { marcarSaturacion(err("ER_LOCK_DEADLOCK")); return NextResponse.json({}, { status: 500 }); });
    expect((await noSat()).status).toBe(500);
    await expect(protegerSaturacion(async (): Promise<Response> => { throw err("ER_DUP_ENTRY"); })()).rejects.toThrow();
  });
  it("una respuesta 4xx de validación con marca de saturación NO se reescribe (no se oculta un 400/409 legítimo)", async () => {
    for (const status of [400, 404, 409, 422]) {
      const h = protegerSaturacion(async () => { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return NextResponse.json({}, { status }); });
      expect((await h()).status).toBe(status);
    }
  });
  it("la marca es por petición: una petición saturada no contamina a otra concurrente", async () => {
    const lenta = protegerSaturacion(async () => { await new Promise(r => setTimeout(r, 30)); return NextResponse.json({}, { status: 500 }); });
    const sat = protegerSaturacion(async () => { marcarSaturacion(err("POOL_ENQUEUELIMIT")); return NextResponse.json({}, { status: 500 }); });
    const [a, b] = await Promise.all([lenta(), sat()]);
    expect(a.status).toBe(500); expect(b.status).toBe(503);
  });
});
