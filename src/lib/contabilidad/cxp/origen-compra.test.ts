import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ query: vi.fn(), cxp: vi.fn(), compras: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: m.query }));
vi.mock("@/lib/tenant", () => ({ requireTenantCxp: m.cxp }));
vi.mock("@/lib/compras/acceso", () => ({ requireComprasRequerimientos: m.compras }));
import { origenCompraHttp } from "./origen-compra-http";
import { consultarOrigenCompra } from "./origen-compra";
const ok = { empresa: { id: 1 }, session: { id: 91, rol: "Contabilidad" } };
const req = (s = "?entidad=5") => new Request(`http://localhost/${s}`);
beforeEach(() => { vi.resetAllMocks(); m.cxp.mockResolvedValue(ok); m.compras.mockResolvedValue(ok); m.query.mockResolvedValue([]); });
it("exige ambos permisos antes de consultar", async () => {
  m.cxp.mockResolvedValueOnce({ error: new Response(null, { status: 403 }) });
  expect((await origenCompraHttp(req(), "x", "3", "7")).status).toBe(403);
  m.compras.mockResolvedValueOnce({ error: new Response(null, { status: 403 }) });
  expect((await origenCompraHttp(req(), "x", "3", "7")).status).toBe(403);
  expect(m.query).not.toHaveBeenCalled();
});
it("falla cerrado para entidad inválida y sesiones inconsistentes", async () => {
  expect((await origenCompraHttp(req("?entidad=5&entidad=6"), "x", "3", "7")).status).toBe(503);
  m.compras.mockResolvedValueOnce({ ...ok, empresa: { id: 2 } });
  expect((await origenCompraHttp(req(), "x", "3", "7")).status).toBe(403);
  expect(m.query).not.toHaveBeenCalled();
});
it("limita empresa y entidad y deja datos fiscales desconocidos explícitos", async () => {
  m.query.mockResolvedValueOnce([{ requerimiento_id: 3, version: 2, estado: "Autorizada", linea_id: 7, proveedor_id: 9, serie_factura: null, numero_factura: null, total: "112.00" }]);
  const origen = await consultarOrigenCompra(1, 5, 3, 7);
  expect(origen).toMatchObject({ totalReferencia: "112.00", baseNeto: null, ivaMonto: null, fechaDocumento: null, fechaVencimiento: null });
  expect(m.query.mock.calls[0][1]).toEqual([1, 5, 3, 7]);
  expect(m.query.mock.calls[0][0]).toContain("r.entidad_requirente_id=?");
  expect(m.query.mock.calls[0][0]).not.toMatch(/numero_cuenta|cxp_facturas/i);
});
it("origen fuera de ámbito devuelve 404 sin detalles", async () => {
  expect(await consultarOrigenCompra(1, 5, 3, 7)).toBeNull();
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
