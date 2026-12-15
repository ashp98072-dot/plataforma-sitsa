import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  guard: { empresa: { id: 5 }, session: { id: 9 }, error: null as null | Response },
  req: vi.fn(),
  cc: { listarCentros: vi.fn(), crearCentro: vi.fn(), actualizarCentro: vi.fn(), listarDistribuciones: vi.fn(), definirDistribucion: vi.fn(), cambiarDistribucionActiva: vi.fn(), lineasAsignables: vi.fn(), asignarLinea: vi.fn(), reportePorCentro: vi.fn(), csvReportePorCentro: vi.fn(() => "csv-cc") },
  mo: { definirMoneda: vi.fn(), listarMonedas: vi.fn(), configurarMonedas: vi.fn(), obtenerConfiguracion: vi.fn(), registrarTipoCambio: vi.fn(), obtenerTasa: vi.fn(), registrarConversion: vi.fn(), listarConversiones: vi.fn(), definirReglaDiferenciaCambio: vi.fn(), calcularDiferenciaCambio: vi.fn(), listarTiposCambio: vi.fn(), obtenerReglaDiferencia: vi.fn(), listarHistorialMonedas: vi.fn(), reporteMonetario: vi.fn(), csvTiposCambio: vi.fn(() => "csv-tc"), csvReporteMonetario: vi.fn(() => "csv-rm") },
}));
vi.mock("@/lib/tenant", () => ({ requireTenantModulo: (...a: unknown[]) => { m.req(...a); return Promise.resolve(m.guard); } }));
vi.mock("./ambito", async () => { const real = await vi.importActual<typeof import("./ambito")>("./ambito"); return { ...real, ambitoDesdeRequest: () => ({ entidadId: 10, usuarioId: 9, admin: false }) }; });
vi.mock("./centros-costo/centros", () => m.cc);
vi.mock("./monedas/monedas", () => m.mo);
import { AccesoContable } from "./ambito";
import { centrosHttp } from "./centros-costo/http";
import { monedasHttp } from "./monedas/http";

const AMB = { entidadId: 10, usuarioId: 9, admin: false };
const rq = (metodo: string, qs = "", body?: unknown) => new Request(`http://x/api?${qs}`, { method: metodo, body: body === undefined ? undefined : JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); m.guard.error = null; });

describe("Centros de costo HTTP (MIL-ACEL-09 §1)", () => {
  it("empresa y usuario salen de la sesión; sin caché; lectura exige módulo sin edición y escritura con edición", async () => {
    m.cc.listarCentros.mockResolvedValue([]);
    const r = await centrosHttp(rq("GET", "entidad=10"), "s", ["centros"]);
    expect(r.status).toBe(200); expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    expect(m.cc.listarCentros).toHaveBeenCalledWith(5, AMB); expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", false);
    m.cc.crearCentro.mockResolvedValue({ id: 1 });
    const w = await centrosHttp(rq("POST", "entidad=10", { codigo: "A", nombre: "N", empresaId: 99, usuarioId: 1 }), "s", ["centros"]);
    expect(w.status).toBe(201); expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", true);
    expect(m.cc.crearCentro).toHaveBeenCalledWith(5, 9, AMB, expect.not.objectContaining({ empresaId: 99 }));
  });
  it("rutas: distribuciones, líneas, reporte y CSV; formato y parámetros ajenos rechazados; 404", async () => {
    m.cc.reportePorCentro.mockResolvedValue({}); m.cc.lineasAsignables.mockResolvedValue([]); m.cc.asignarLinea.mockResolvedValue({ ok: 1 }); m.cc.cambiarDistribucionActiva.mockResolvedValue({});
    expect(await (await centrosHttp(rq("GET", "desde=2026-12-01&hasta=2026-12-31&formato=csv"), "s", ["reporte"])).text()).toBe("csv-cc");
    expect((await centrosHttp(rq("GET", "desde=a&hasta=b&formato=xml"), "s", ["reporte"])).status).toBe(400);
    expect((await centrosHttp(rq("GET", "empresaId=9"), "s", ["centros"])).status).toBe(400);
    expect((await centrosHttp(rq("GET", "desde=2026-12-01&hasta=2026-12-31"), "s", ["lineas"])).status).toBe(200);
    expect((await centrosHttp(rq("PUT", "", { distribucionId: 3 }), "s", ["lineas", "7"])).status).toBe(200);
    expect(m.cc.asignarLinea).toHaveBeenCalledWith(5, 9, AMB, 7, { distribucionId: 3, asignaciones: undefined });
    expect((await centrosHttp(rq("PUT", "", { activa: "si" }), "s", ["distribuciones", "2", "activa"])).status).toBe(400);
    expect((await centrosHttp(rq("PUT", "", {}), "s", ["lineas", "0"])).status).toBe(400);
    expect((await centrosHttp(rq("GET"), "s", ["nada"])).status).toBe(404);
  });
  it("propaga 403 fiscal con código, 500 sin filtrar detalles y el rechazo del guard", async () => {
    m.cc.listarCentros.mockRejectedValueOnce(new AccesoContable("sin autorización", 403));
    expect((await centrosHttp(rq("GET"), "s", ["centros"])).status).toBe(403);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.cc.listarCentros.mockRejectedValueOnce(new Error("secreto interno"));
    const r = await centrosHttp(rq("GET"), "s", ["centros"]); expect(r.status).toBe(500); expect(JSON.stringify(await r.json())).not.toContain("secreto");
    m.guard.error = new Response("{}", { status: 401 }) as never;
    expect((await centrosHttp(rq("GET"), "s", ["centros"])).status).toBe(401);
  });
});

describe("Multimoneda HTTP (MIL-ACEL-09 §2)", () => {
  it("catálogo, tasas, consulta, conversión: ámbito de la sesión; la conversión no acepta empresa ni usuario del cliente", async () => {
    m.mo.listarMonedas.mockResolvedValue([]); m.mo.obtenerConfiguracion.mockResolvedValue({});
    expect((await monedasHttp(rq("GET"), "s", ["catalogo"])).status).toBe(200);
    expect(m.mo.listarMonedas).toHaveBeenCalledWith(5, AMB);
    m.mo.registrarTipoCambio.mockResolvedValue({ id: 1, version: 1 });
    expect((await monedasHttp(rq("POST", "", { origen: "USD", destino: "GTQ", fecha: "2026-12-10", tasa: "7.7", tipoFuente: "SINTETICO", fuente: "lab", empresaId: 3 }), "s", ["tasas"])).status).toBe(201);
    expect(m.mo.registrarTipoCambio).toHaveBeenCalledWith(5, 9, AMB, expect.not.objectContaining({ empresaId: 3 }));
    m.mo.obtenerTasa.mockResolvedValue({ tasa: "7.7" });
    expect((await monedasHttp(rq("GET", "origen=USD&destino=GTQ&fecha=2026-12-10&politica=ANTERIOR&maxDias=3"), "s", ["consulta"])).status).toBe(200);
    expect(m.mo.obtenerTasa).toHaveBeenCalledWith(5, AMB, { origen: "USD", destino: "GTQ", fecha: "2026-12-10", politica: "ANTERIOR", maxDias: 3 });
    expect((await monedasHttp(rq("GET", "politica=INVENTADA"), "s", ["consulta"])).status).toBe(400);
    m.mo.registrarConversion.mockResolvedValue({ id: 1 });
    expect((await monedasHttp(rq("POST", "", { monto: "10", origen: "USD", destino: "GTQ", fecha: "2026-12-10", usuarioId: 1 }), "s", ["conversiones"])).status).toBe(201);
  });
  it("diferencia cambiaria (regla/cálculo), historial, reporte y CSV; formatos y rutas inválidos", async () => {
    m.mo.obtenerReglaDiferencia.mockResolvedValue(null); m.mo.calcularDiferenciaCambio.mockResolvedValue({ x: 1 }); m.mo.definirReglaDiferenciaCambio.mockResolvedValue({}); m.mo.listarHistorialMonedas.mockResolvedValue([]);
    expect((await monedasHttp(rq("GET"), "s", ["diferencia-cambio"])).status).toBe(200);
    expect((await monedasHttp(rq("PUT", "", { cuentaGananciaId: 1, cuentaPerdidaId: 2 }), "s", ["diferencia-cambio"])).status).toBe(200);
    expect((await monedasHttp(rq("POST", "", { monto: "1" }), "s", ["diferencia-cambio"])).status).toBe(200);
    expect((await monedasHttp(rq("GET"), "s", ["historial"])).status).toBe(200);
    m.mo.reporteMonetario.mockResolvedValue({}); m.mo.listarTiposCambio.mockResolvedValue([]);
    expect(await (await monedasHttp(rq("GET", "desde=2026-12-01&hasta=2026-12-31&formato=csv"), "s", ["reporte"])).text()).toBe("csv-rm");
    expect(await (await monedasHttp(rq("GET", "formato=csv"), "s", ["tasas"])).text()).toBe("csv-tc");
    expect((await monedasHttp(rq("GET", "formato=xml"), "s", ["tasas"])).status).toBe(400);
    expect((await monedasHttp(rq("DELETE"), "s", ["tasas"])).status).toBe(404);
  });
  it("propaga errores de dominio con código y no filtra detalles internos", async () => {
    m.mo.obtenerTasa.mockRejectedValueOnce(Object.assign(new AccesoContable("Sin tasa", 409), { codigo: "TASA_NO_ENCONTRADA" }));
    const r = await monedasHttp(rq("GET", "origen=USD&destino=GTQ&fecha=2026-12-10"), "s", ["consulta"]);
    expect(r.status).toBe(409); expect((await r.json()).codigo).toBe("TASA_NO_ENCONTRADA");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.mo.listarMonedas.mockRejectedValueOnce(new Error("secreto interno"));
    expect(JSON.stringify(await (await monedasHttp(rq("GET"), "s", ["catalogo"])).json())).not.toContain("secreto");
  });
});
