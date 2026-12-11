import { NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { responderCalcular, responderCorregir, responderEconomia, responderHistorialEco, type DepsEconomia } from "./http-economia";

const sesion = { id: 7, rol: "Admin" };
/** Guard con un conjunto de acciones CONCEDIDAS; las demás ⇒ 403. */
const guardCon = (concedidas: string[], entidadIds = [5]) => (async (_s: string, accion?: string) => concedidas.includes(accion ?? "")
  ? { session: sesion, empresa: { id: 3 }, entidadIds } : { error: NextResponse.json({ error: "no", codigo: "SIN_PERMISO" }, { status: 403 }) }) as unknown as DepsEconomia["guard"];
const mk = (guard: DepsEconomia["guard"]) => {
  const servicio = {
    calcularReporte: vi.fn(async () => ({ ok: true, resumen: { reporteId: 1, version: 2, evaluadas: 1, calculadas: 1, sinCambios: 0, tarifadas: 1, sinMonto: 0, conAjuste: 0, repetido: false } })),
    corregirLinea: vi.fn(async () => ({ ok: true, resumen: { reporteId: 1, version: 3, lineaId: 4, tipo: "AJUSTE_MONTO", repetido: false } })),
    obtenerEconomia: vi.fn(async () => ({ ok: true, economia: { reporteId: 1, lineas: [], totales: {} } })),
    historialEconomico: vi.fn(async () => ({ ok: true, eventos: [] })),
  };
  return { deps: { guard, pool: () => ({}) as never, servicio: servicio as never } satisfies DepsEconomia, servicio };
};
const post = (body: unknown, headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", host: "app.test", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const TODAS = ["ver_reportes", "ver_tarifas", "gestionar_borradores", "gestionar_tarifas", "ajustar_montos"];

describe("http-economia", () => {
  it("leer economía e historial exigen ver_reportes Y ver_tarifas: falta uno ⇒ 403 sin invocar el servicio", async () => {
    for (const falta of ["ver_reportes", "ver_tarifas"]) {
      const m = mk(guardCon(TODAS.filter((x) => x !== falta)));
      expect((await responderEconomia("e", "1", m.deps)).status).toBe(403);
      expect((await responderHistorialEco("e", "1", "4", m.deps)).status).toBe(403);
      expect(m.servicio.obtenerEconomia).not.toHaveBeenCalled(); expect(m.servicio.historialEconomico).not.toHaveBeenCalled();
    }
  });
  it("calcular exige gestionar_borradores Y gestionar_tarifas; ajustar exige gestionar_borradores Y ajustar_montos (ver_tarifas/adoptar no bastan)", async () => {
    for (const falta of ["gestionar_borradores", "gestionar_tarifas"]) {
      const m = mk(guardCon(TODAS.filter((x) => x !== falta)));
      expect((await responderCalcular("e", "1", post({ clave: "abcdefgh", version: 1 }), m.deps)).status).toBe(403);
      expect(m.servicio.calcularReporte).not.toHaveBeenCalled();
    }
    for (const falta of ["gestionar_borradores", "ajustar_montos"]) {
      const m = mk(guardCon(TODAS.filter((x) => x !== falta)));
      expect((await responderCorregir("e", "1", "4", post({ tipo: "CORTESIA", motivo: "x", clave: "abcdefgh", version: 1 }), m.deps)).status).toBe(403);
      expect(m.servicio.corregirLinea).not.toHaveBeenCalled();
    }
    const soloGestionTarifas = mk(guardCon(["ver_reportes", "ver_tarifas", "gestionar_borradores", "gestionar_tarifas"]));
    expect((await responderCorregir("e", "1", "4", post({ tipo: "AJUSTE_MONTO", valor: "5", motivo: "mmm", clave: "abcdefgh", version: 1 }), soloGestionTarifas.deps)).status).toBe(403);
  });
  it("escrituras: el actor sale de la SESIÓN, no del cuerpo; las respuestas NO contienen montos; 201 / 200 en replay", async () => {
    const m = mk(guardCon(TODAS));
    const r = await responderCalcular("e", "1", post({ clave: "abcdefgh", version: 1, lineaIds: [4], usuarioId: 999, empresaId: 999, entidadIds: [999], monto: "1" }), m.deps);
    expect(r.status).toBe(201);
    const [, actor, id, ent] = (m.servicio.calcularReporte as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as unknown as [unknown, unknown, number, Record<string, unknown>];
    expect(actor).toEqual({ usuarioId: 7, empresaId: 3, entidadIds: [5] }); expect(id).toBe(1); expect(ent).toEqual({ clave: "abcdefgh", versionEsperada: 1, lineaIds: [4] });
    expect(JSON.stringify(await r.json())).not.toMatch(/\d+\.\d{2}|"monto"/i);
    const c = await responderCorregir("e", "1", "4", post({ tipo: "AJUSTE_MONTO", valor: "150.00", motivo: "acuerdo", clave: "abcdefgh", version: 2 }), m.deps);
    expect(c.status).toBe(201); expect(JSON.stringify(await c.json())).not.toMatch(/150|"monto"/i);
    m.servicio.calcularReporte.mockResolvedValueOnce({ ok: true, resumen: { repetido: true } } as never);
    expect((await responderCalcular("e", "1", post({ clave: "abcdefgh", version: 1 }), m.deps)).status).toBe(200);
  });
  it("origen ajeno ⇒ 403, cuerpo inválido/enorme ⇒ 400, ids no válidos ⇒ 404; el servicio no se invoca", async () => {
    const m = mk(guardCon(TODAS));
    expect((await responderCalcular("e", "1", post({}, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
    expect((await responderCalcular("e", "1", post("{no json"), m.deps)).status).toBe(400);
    expect((await responderCalcular("e", "1", post("[1]"), m.deps)).status).toBe(400);
    expect((await responderCalcular("e", "1", post({ x: "a".repeat(70_000) }), m.deps)).status).toBe(400);
    for (const id of ["0", "-1", "abc", "1e3", "12345678901"]) {
      expect((await responderCalcular("e", id, post({}), m.deps)).status).toBe(404);
      expect((await responderEconomia("e", id, m.deps)).status).toBe(404);
      expect((await responderCorregir("e", "1", id, post({}), m.deps)).status).toBe(404);
      expect((await responderHistorialEco("e", "1", id, m.deps)).status).toBe(404);
    }
    expect(m.servicio.calcularReporte).not.toHaveBeenCalled();
  });
  it("fallos del servicio se mapean con su estado y código (409 versión con versionActual, 503 no disponible); una excepción ⇒ 500 genérico sin detalle", async () => {
    const m = mk(guardCon(TODAS));
    m.servicio.calcularReporte.mockResolvedValueOnce({ ok: false, codigo: "CONFLICTO_VERSION", status: 409, mensaje: "versión", versionActual: 9 } as never);
    const a = await responderCalcular("e", "1", post({ clave: "abcdefgh", version: 1 }), m.deps);
    expect(a.status).toBe(409); expect(await a.json()).toMatchObject({ codigo: "CONFLICTO_VERSION", versionActual: 9 });
    m.servicio.obtenerEconomia.mockResolvedValueOnce({ ok: false, codigo: "ECONOMIA_NO_DISPONIBLE", status: 503, mensaje: "no disponible" } as never);
    expect((await responderEconomia("e", "1", m.deps)).status).toBe(503);
    m.servicio.obtenerEconomia.mockRejectedValueOnce(new Error("SECRETO interno de SQL"));
    const e = await responderEconomia("e", "1", m.deps);
    expect(e.status).toBe(500); expect(JSON.stringify(await e.json())).not.toMatch(/SECRETO|SQL/);
  });
  it("la lectura informa permisos.calcular/ajustar solo si el actor realmente los tiene; cabecera sin caché", async () => {
    const lector = mk(guardCon(["ver_reportes", "ver_tarifas"]));
    const r = await responderEconomia("e", "1", lector.deps);
    expect((await r.json()).permisos).toEqual({ calcular: false, ajustar: false }); expect(r.headers.get("cache-control")).toBe("private, no-store");
    const todo = mk(guardCon(TODAS));
    expect((await (await responderEconomia("e", "1", todo.deps)).json()).permisos).toEqual({ calcular: true, ajustar: true });
    const solo = mk(guardCon(["ver_reportes", "ver_tarifas", "gestionar_borradores", "ajustar_montos"]));
    expect((await (await responderEconomia("e", "1", solo.deps)).json()).permisos).toEqual({ calcular: false, ajustar: true });
  });
});
