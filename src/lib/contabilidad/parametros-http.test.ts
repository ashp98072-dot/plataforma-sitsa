import { beforeEach, describe, expect, it, vi } from "vitest";

/** MIL-CONSOL-18 P0-A — rutas A11 (inventario) y R04 (bitácora): B1 por entidad, múltiples entidades, filtros, aislamiento y bitácora de decisiones. */
const m = vi.hoisted(() => ({
  tenant: vi.fn(), b1: vi.fn(), registrar: vi.fn(), consultar: vi.fn(), inventario: vi.fn(), query: vi.fn(),
}));
vi.mock("@/lib/tenant", () => ({ requireTenantModulo: (...a: unknown[]) => m.tenant(...a) }));
vi.mock("@/lib/db", () => ({ query: (...a: unknown[]) => m.query(...a), execute: vi.fn() }));
vi.mock("./autorizacion-fiscal-b1", () => { class AccesoFiscalB1 extends Error {} return { AccesoFiscalB1, conConsultaFiscalB1: (...a: unknown[]) => m.b1(...a) }; });
vi.mock("./acceso-log", async () => {
  class FiltroAccesoInvalido extends Error {}
  return { FiltroAccesoInvalido, registrarAcceso: (...a: unknown[]) => m.registrar(...a), consultarAccesos: (...a: unknown[]) => m.consultar(...a), diagnosticoAccesoLog: () => ({ fallos: 0 }) };
});
vi.mock("./parametros-inventario", () => ({ inventarioParametros: (...a: unknown[]) => m.inventario(...a) }));
import { AccesoFiscalB1 } from "./autorizacion-fiscal-b1";
import { FiltroAccesoInvalido } from "./acceso-log";
import { accesosGet, inventarioParametrosGet } from "./parametros-http";

const sesion = (rol = "Admin") => ({ session: { id: 9, rol, username: "u9" }, empresa: { id: 7 } });
const req = (q: string) => new Request(`http://x/api/empresas/e/contabilidad/x?${q}`);
const ultimoRegistro = () => m.registrar.mock.calls.at(-1)?.[0];

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset());
  m.tenant.mockResolvedValue(sesion());
  m.query.mockResolvedValue([{ id: 1 }]);              // la entidad pertenece a la empresa
  m.b1.mockImplementation(async (_s: unknown, fn: (ids: number[]) => unknown) => fn([1, 2]));
  m.inventario.mockResolvedValue({ parametros: [] });
  m.consultar.mockResolvedValue({ instalada: true, filas: [], total: 0, pagina: 1, tamano: 50 });
});

describe("A11 inventario: B1 vigente por entidad", () => {
  it("con B1: 200 y acceso PERMITIDO con la identidad de la sesión", async () => {
    const r = await inventarioParametrosGet(req("entidad=1"), "e");
    expect(r.status).toBe(200);
    expect(m.b1.mock.calls[0][0]).toEqual({ empresaId: 7, usuarioId: 9, entidadId: 1 });
    expect(ultimoRegistro()).toMatchObject({ empresaId: 7, usuarioId: 9, entidadId: 1, resultado: "PERMITIDO", recurso: "parametros-inventario" });
  });
  it("sin B1 sobre ESA entidad: 403 y acceso DENEGADO; pertenecer a la empresa no basta (no se consulta el inventario)", async () => {
    m.b1.mockRejectedValue(new AccesoFiscalB1());
    const r = await inventarioParametrosGet(req("entidad=2"), "e");
    expect(r.status).toBe(403); expect((await r.json()).codigo).toBe("SIN_AUTORIZACION_FISCAL");
    expect(m.inventario).not.toHaveBeenCalled(); expect(ultimoRegistro()).toMatchObject({ entidadId: 2, resultado: "DENEGADO" });
  });
  it("entidad de otra empresa: 404 y DENEGADO, sin llegar a B1; entidad inválida o múltiple: 400", async () => {
    m.query.mockResolvedValue([]);
    expect((await inventarioParametrosGet(req("entidad=1"), "e")).status).toBe(404);
    expect(m.b1).not.toHaveBeenCalled(); expect(ultimoRegistro()).toMatchObject({ resultado: "DENEGADO" });
    m.query.mockResolvedValue([{ id: 1 }]);
    for (const q of ["", "entidad=abc", "entidad=1&entidad=2", "entidad=0"]) expect((await inventarioParametrosGet(req(q), "e")).status).toBe(400);
  });
  it("la empresa y el usuario salen de la sesión, nunca de la consulta", async () => {
    await inventarioParametrosGet(req("entidad=1&empresaId=99&usuarioId=1"), "e");
    expect(m.b1.mock.calls[0][0]).toMatchObject({ empresaId: 7, usuarioId: 9 });
  });
});

describe("R04 bitácora: solo entidades autorizadas", () => {
  it("no Administrador: 403 y DENEGADO; no se consulta nada", async () => {
    m.tenant.mockResolvedValue(sesion("Contabilidad"));
    expect((await accesosGet(req(""), "e")).status).toBe(403);
    expect(m.b1).not.toHaveBeenCalled(); expect(m.consultar).not.toHaveBeenCalled(); expect(ultimoRegistro()).toMatchObject({ resultado: "DENEGADO" });
  });
  it("Administrador sin entidad: ve EXACTAMENTE las entidades autorizadas por B1 (no hay auditoría global)", async () => {
    await accesosGet(req(""), "e");
    expect(m.b1.mock.calls[0][0]).toEqual({ empresaId: 7, usuarioId: 9 });   // sin entidadId → B1 devuelve todas las autorizadas
    expect(m.consultar.mock.calls[0][1]).toMatchObject({ entidadIds: [1, 2] });
  });
  it("con ?entidad=: se exige B1 sobre ESA entidad; sin ella 403 y nunca se consulta", async () => {
    m.b1.mockRejectedValue(new AccesoFiscalB1());
    expect((await accesosGet(req("entidad=3"), "e")).status).toBe(403);
    expect(m.consultar).not.toHaveBeenCalled(); expect(ultimoRegistro()).toMatchObject({ entidadId: 3, resultado: "DENEGADO" });
  });
  it("sin B1 alguno: 403 (Admin de plataforma no sustituye B1)", async () => {
    m.b1.mockRejectedValue(new AccesoFiscalB1());
    expect((await accesosGet(req(""), "e")).status).toBe(403);
  });
  it("entidad de otra empresa: 404; filtros inválidos: 400 sin consultar (paginación incluida)", async () => {
    m.query.mockResolvedValue([]);
    expect((await accesosGet(req("entidad=5"), "e")).status).toBe(404);
    m.query.mockResolvedValue([{ id: 1 }]);
    for (const q of ["entidad=abc", "pagina=0", "pagina=x", "tamano=-1", "usuario=abc", "usuario=0"]) { const r = await accesosGet(req(q), "e"); expect(r.status, q).toBe(400); }
    expect(m.consultar).not.toHaveBeenCalled();
    m.consultar.mockRejectedValue(new FiltroAccesoInvalido("Resultado inválido."));
    const r = await accesosGet(req("resultado=TAL"), "e"); expect(r.status).toBe(400); expect((await r.json()).codigo).toBe("FILTRO_INVALIDO");
  });
  it("la respuesta incluye el diagnóstico de persistencia y no expone secretos; la consulta propia queda registrada", async () => {
    const r = await accesosGet(req("pagina=2&tamano=10"), "e"), j = await r.json();
    expect(j.persistencia).toEqual({ fallos: 0 }); expect(JSON.stringify(j)).not.toMatch(/token|secret|password/i);
    expect(m.consultar.mock.calls[0][1]).toMatchObject({ pagina: 2, tamano: 10 });
    expect(ultimoRegistro()).toMatchObject({ recurso: "accesos", resultado: "PERMITIDO", usuarioId: 9 });
  });
});
