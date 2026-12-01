import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ query: vi.fn(), cxp: vi.fn(), compras: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: m.query }));
vi.mock("@/lib/tenant", () => ({ requireTenantCxp: m.cxp }));
vi.mock("@/lib/compras/acceso", () => ({ requireComprasRequerimientos: m.compras }));
import { origenCompraHttp } from "./origen-compra-http";
const ok = { empresa: { id: 1 }, session: { id: 91, rol: "Contabilidad" } };
const req = () => new Request("http://localhost/?entidad=5");
beforeEach(() => { vi.resetAllMocks(); m.cxp.mockResolvedValue(ok); m.compras.mockResolvedValue(ok); });
it("conserva la denegación de cada guarda sin consultar origen", async () => {
  m.cxp.mockResolvedValueOnce({ error: new Response(null, { status: 403 }) });
  expect((await origenCompraHttp(req(), "x", "3", "7")).status).toBe(403);
  expect(m.compras).not.toHaveBeenCalled();
  m.compras.mockResolvedValueOnce({ error: new Response(null, { status: 403 }) });
  expect((await origenCompraHttp(req(), "x", "3", "7")).status).toBe(403);
  expect(m.query).not.toHaveBeenCalled();
});
it.each([{ ...ok, empresa: { id: 2 } }, { ...ok, session: { ...ok.session, id: 92 } }])("rechaza empresa o sesión inconsistente", async compras => {
  m.compras.mockResolvedValueOnce(compras);
  expect((await origenCompraHttp(req(), "x", "3", "7")).status).toBe(403);
  expect(m.query).not.toHaveBeenCalled();
});
it.each(["Contabilidad", "Admin"])("bloquea %s incluso con ambas guardas y sin datos sensibles", async rol => {
  const usuario = { ...ok, session: { ...ok.session, rol } };
  m.cxp.mockResolvedValueOnce(usuario); m.compras.mockResolvedValueOnce(usuario);
  const response = await origenCompraHttp(req(), "x", "3", "7");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Preparación no disponible: falta aprobar la autorización individual por entidad.", codigo: "AUTORIZACION_ENTIDAD_PENDIENTE" });
  expect(m.query).not.toHaveBeenCalled();
});
