import { NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import type { AccionRepSem } from "./autorizacion";
import { responderAdoptar, responderCerrar, responderCrear, responderDetalle, responderHistorial, responderLista, responderPreviaAdopcion, responderReemplazar, type DepsTarifas } from "./http-tarifas";

/** Guard que concede solo las acciones indicadas y registra cuáles se pidieron. */
const guard = (concede: AccionRepSem[], entidadIds = [5]) => {
  const pedidas: AccionRepSem[] = [];
  const g = (async (_s: string, accion: AccionRepSem) => {
    pedidas.push(accion);
    return concede.includes(accion) ? { session: { id: 7, rol: "Admin" }, empresa: { id: 3 }, entidadIds } : { error: NextResponse.json({ error: "no", codigo: "SIN_PERMISO_EXPLICITO" }, { status: 403 }) };
  }) as unknown as DepsTarifas["guard"];
  return { g, pedidas };
};
const TARIFA = { id: 1, clienteId: 1, monto: "9.3700" };
const mk = (g: DepsTarifas["guard"]) => {
  const servicio = {
    listarTarifas: vi.fn(async () => ({ ok: true, tarifas: [TARIFA] })), obtenerTarifa: vi.fn(async () => ({ ok: true, tarifa: TARIFA })), historialTarifa: vi.fn(async () => ({ ok: true, eventos: [] })),
    crearTarifa: vi.fn(async () => ({ ok: true, tarifa: TARIFA, clienteId: 1, repetido: false })), reemplazarTarifa: vi.fn(async () => ({ ok: true, anterior: TARIFA, nueva: TARIFA, clienteId: 1, repetido: false })),
    cerrarTarifa: vi.fn(async () => ({ ok: true, tarifa: TARIFA, clienteId: 1, repetido: false })), previaAdopcion: vi.fn(async () => ({ ok: true, items: [], truncado: false })),
    adoptarTarifas: vi.fn(async () => ({ ok: true, adoptadas: [], clienteId: 1, repetido: false })),
  };
  return { deps: { guard: g, pool: () => ({ getConnection: vi.fn() }) as never, servicio: servicio as never } satisfies DepsTarifas, servicio };
};
const post = (body: unknown, headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", host: "app.test", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const url = (q: string) => new URL(`http://x/api?${q}`);

describe("http-tarifas — permisos por acción y sin montos a no autorizados", () => {
  it("lectura exige ver_tarifas: sin él → 403 y el servicio NO se invoca (ningún monto sale)", async () => {
    const { g } = guard(["ver_reportes", "gestionar_borradores"]);
    const m = mk(g);
    for (const r of [await responderLista("e", url("clienteId=1"), m.deps), await responderDetalle("e", "1", m.deps), await responderHistorial("e", "1", m.deps)]) { expect(r.status).toBe(403); expect(JSON.stringify(await r.json())).not.toContain("9.37"); }
    expect(m.servicio.listarTarifas).not.toHaveBeenCalled(); expect(m.servicio.obtenerTarifa).not.toHaveBeenCalled(); expect(m.servicio.historialTarifa).not.toHaveBeenCalled();
  });
  it("escrituras exigen gestionar_tarifas; quien solo ve tarifas recibe 403 y el servicio no se invoca", async () => {
    const m = mk(guard(["ver_tarifas"]).g);
    expect((await responderCrear("e", post({ clienteId: 1 }), m.deps)).status).toBe(403);
    expect((await responderReemplazar("e", "1", post({}), m.deps)).status).toBe(403);
    expect((await responderCerrar("e", "1", post({}), m.deps)).status).toBe(403);
    expect(m.servicio.crearTarifa).not.toHaveBeenCalled(); expect(m.servicio.reemplazarTarifa).not.toHaveBeenCalled(); expect(m.servicio.cerrarTarifa).not.toHaveBeenCalled();
  });
  it("la adopción (vista previa y confirmación) exige adoptar_tarifas, no basta gestionar_tarifas", async () => {
    const { g, pedidas } = guard(["ver_tarifas", "gestionar_tarifas"]);
    const m = mk(g);
    expect((await responderPreviaAdopcion("e", url("clienteId=1"), m.deps)).status).toBe(403);
    expect((await responderAdoptar("e", post({ clienteId: 1 }), m.deps)).status).toBe(403);
    expect(m.servicio.previaAdopcion).not.toHaveBeenCalled(); expect(m.servicio.adoptarTarifas).not.toHaveBeenCalled();
    expect(pedidas).toEqual(["adoptar_tarifas", "adoptar_tarifas"]);
  });
  it("con los permisos: el actor sale de la SESIÓN (nunca del cuerpo) y los montos viajan como cadena", async () => {
    const m = mk(guard(["ver_tarifas", "gestionar_tarifas", "adoptar_tarifas"]).g);
    const r = await responderCrear("e", post({ clienteId: 1, monto: "9.3700", usuarioId: 999, empresaId: 999, entidadIds: [999], clave: "abcdefgh" }), m.deps);
    expect(r.status).toBe(201);
    const [, actor] = (m.servicio.crearTarifa as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as unknown as [unknown, unknown];
    expect(actor).toEqual({ usuarioId: 7, empresaId: 3, entidadIds: [5] });
    const l = await responderLista("e", url("clienteId=1"), m.deps);
    expect(l.headers.get("cache-control")).toBe("private, no-store");
    const j = await l.json();
    expect(typeof j.tarifas[0].monto).toBe("string");
    expect(j.permisos).toEqual({ gestionar: true, adoptar: true });
  });
  it("la lista informa permisos reales: quien solo ve no puede gestionar ni adoptar", async () => {
    const m = mk(guard(["ver_tarifas"]).g);
    expect((await (await responderLista("e", url("clienteId=1"), m.deps)).json()).permisos).toEqual({ gestionar: false, adoptar: false });
  });
  it("escrituras: origen ajeno → 403, cuerpo inválido/enorme → 400; ids y filtros inválidos → 404/400", async () => {
    const m = mk(guard(["ver_tarifas", "gestionar_tarifas", "adoptar_tarifas"]).g);
    expect((await responderCrear("e", post({}, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
    expect((await responderCrear("e", post({}, { "sec-fetch-site": "cross-site" }), m.deps)).status).toBe(403);
    expect((await responderCrear("e", post("{no json"), m.deps)).status).toBe(400);
    expect((await responderCrear("e", post("[1]"), m.deps)).status).toBe(400);
    expect((await responderAdoptar("e", post(JSON.stringify({ x: "a".repeat(70_000) })), m.deps)).status).toBe(400);
    expect((await responderReemplazar("e", "abc", post({}), m.deps)).status).toBe(404);
    expect((await responderCerrar("e", "0", post({}), m.deps)).status).toBe(404);
    expect((await responderDetalle("e", "-1", m.deps)).status).toBe(404);
    expect((await responderLista("e", url("clienteId=abc"), m.deps)).status).toBe(400);
    expect((await responderLista("e", url(""), m.deps)).status).toBe(400);
    expect((await responderPreviaAdopcion("e", url("clienteId=0"), m.deps)).status).toBe(400);
  });
  it("un fallo del servicio conserva su código y estado; una excepción es 500 sin detalles", async () => {
    const m = mk(guard(["ver_tarifas", "gestionar_tarifas"]).g);
    m.servicio.crearTarifa.mockResolvedValueOnce({ ok: false, codigo: "TARIFA_TRASLAPE", status: 409, mensaje: "x" } as never);
    const r = await responderCrear("e", post({}), m.deps);
    expect(r.status).toBe(409); expect(await r.json()).toMatchObject({ codigo: "TARIFA_TRASLAPE" });
    m.servicio.listarTarifas.mockRejectedValueOnce(new Error("SELECT secreto FROM x"));
    const e = await responderLista("e", url("clienteId=1"), m.deps);
    expect(e.status).toBe(500); expect(JSON.stringify(await e.json())).not.toContain("secreto");
  });
});
