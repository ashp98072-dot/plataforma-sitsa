import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  guard: { empresa: { id: 5 }, session: { id: 9 }, error: null as null | Response }, req: vi.fn(),
  me: { definirMonedaEmpresa: vi.fn(), cerrarVigenciaMonedaEmpresa: vi.fn(), listarMonedasEmpresa: vi.fn(), historialMonedasEmpresa: vi.fn(), conciliarEntidadConEmpresa: vi.fn() },
}));
vi.mock("@/lib/tenant", () => ({ requireTenantModulo: (...a: unknown[]) => { m.req(...a); return Promise.resolve(m.guard); } }));
vi.mock("../ambito", async () => { const real = await vi.importActual<typeof import("../ambito")>("../ambito"); return { ...real, ambitoDesdeRequest: () => ({ entidadId: 10, usuarioId: 9, admin: false }) }; });
vi.mock("./monedas", () => ({}));
vi.mock("./monedas-empresa", () => m.me);
import { AccesoContable } from "../ambito";
import { monedasHttp } from "./http";

const AMB = { entidadId: 10, usuarioId: 9, admin: false };
const rq = (metodo: string, qs = "", body?: unknown) => new Request(`http://x/api?${qs}`, { method: metodo, body: body === undefined ? undefined : JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); m.guard.error = null; });

describe("B10 A03: HTTP del catálogo de monedas por empresa", () => {
  it("empresa y usuario de auditoría salen de la sesión; un usuarioId/empresaId del cuerpo se ignora; escritura exige edición del módulo", async () => {
    m.me.definirMonedaEmpresa.mockResolvedValue({ id: 1 });
    const r = await monedasHttp(rq("POST", "entidad=10", { codigo: "USD", nombre: "Dólar", decimales: 2, vigenteDesde: "2026-01-01", usuarioId: 1, empresaId: 99, creadoPor: 1 }), "s", ["empresa"]);
    expect(r.status).toBe(201); expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    expect(m.me.definirMonedaEmpresa).toHaveBeenCalledWith(5, 9, AMB, { codigo: "USD", nombre: "Dólar", decimales: 2, vigenteDesde: "2026-01-01", vigenteHasta: undefined });
    expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", true);
  });
  it("lecturas (vigentes a una fecha, todas, historial, conciliación) exigen solo el módulo y usan la empresa de la sesión", async () => {
    m.me.listarMonedasEmpresa.mockResolvedValue([]); m.me.historialMonedasEmpresa.mockResolvedValue([]); m.me.conciliarEntidadConEmpresa.mockResolvedValue({ sinVigenciaEnEmpresa: [] });
    expect((await monedasHttp(rq("GET", "entidad=10&fecha=2026-06-30"), "s", ["empresa"])).status).toBe(200);
    expect(m.me.listarMonedasEmpresa).toHaveBeenLastCalledWith(5, AMB, { fecha: "2026-06-30" });
    expect((await monedasHttp(rq("GET", "entidad=10&todas=1"), "s", ["empresa"])).status).toBe(200);
    expect(m.me.listarMonedasEmpresa).toHaveBeenLastCalledWith(5, AMB, { todas: true });
    expect((await monedasHttp(rq("GET"), "s", ["empresa", "historial"])).status).toBe(200);
    expect((await monedasHttp(rq("GET", "fecha=2026-06-30"), "s", ["empresa", "conciliacion"])).status).toBe(200);
    expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", false);
  });
  it("cerrar vigencia; rutas o métodos no previstos → 404 y parámetros desconocidos → 400, sin llamar al servicio", async () => {
    m.me.cerrarVigenciaMonedaEmpresa.mockResolvedValue({ vigenteHasta: "2026-12-31" });
    expect((await monedasHttp(rq("POST", "", { codigo: "USD", vigenteHasta: "2026-12-31", usuarioId: 1 }), "s", ["empresa", "cerrar"])).status).toBe(200);
    expect(m.me.cerrarVigenciaMonedaEmpresa).toHaveBeenCalledWith(5, 9, AMB, { codigo: "USD", vigenteHasta: "2026-12-31" });
    for (const [met, ruta] of [["DELETE", ["empresa"]], ["PUT", ["empresa"]], ["GET", ["empresa", "x"]]] as const) expect((await monedasHttp(rq(met), "s", [...ruta])).status, `${met} ${ruta}`).toBe(404);
    expect((await monedasHttp(rq("GET", "usuarioId=1"), "s", ["empresa"])).status).toBe(400);
  });
  it("errores de dominio se traducen (409 solape, 403 autorización) y nunca se filtran detalles", async () => {
    m.me.definirMonedaEmpresa.mockRejectedValueOnce(new AccesoContable("Vigencia solapada.", 409));
    expect((await monedasHttp(rq("POST", "", { codigo: "USD" }), "s", ["empresa"])).status).toBe(409);
    m.me.definirMonedaEmpresa.mockRejectedValueOnce(new AccesoContable("Sin autorización fiscal.", 403));
    expect((await monedasHttp(rq("POST", "", { codigo: "USD" }), "s", ["empresa"])).status).toBe(403);
    m.me.definirMonedaEmpresa.mockRejectedValueOnce(new Error("secreto interno"));
    const r = await monedasHttp(rq("POST", "", { codigo: "USD" }), "s", ["empresa"]); expect(r.status).toBe(500); expect(JSON.stringify(await r.json())).not.toMatch(/secreto/);
  });
  it("sin acceso al módulo la respuesta del guardián se devuelve sin tocar el servicio", async () => {
    m.guard.error = new Response(JSON.stringify({ error: "x" }), { status: 403 });
    expect((await monedasHttp(rq("GET"), "s", ["empresa"])).status).toBe(403); expect(m.me.listarMonedasEmpresa).not.toHaveBeenCalled();
  });
});
