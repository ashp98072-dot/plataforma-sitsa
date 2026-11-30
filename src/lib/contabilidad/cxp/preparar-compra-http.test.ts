import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ cxp: vi.fn(), compras: vi.fn(), origen: vi.fn(), lista: vi.fn(), preview: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantCxp: m.cxp }));
vi.mock("@/lib/compras/acceso", () => ({ requireComprasRequerimientos: m.compras }));
vi.mock("./origen-compra", () => ({ consultarOrigenCompra: m.origen, listarOrigenesCompra: m.lista }));
vi.mock("./facturas", () => ({ previsualizarFactura: m.preview }));
import { listarOrigenesCompraHttp, previsualizarOrigenCompraHttp } from "./origen-compra-http";
const ok = { empresa: { id: 1 }, session: { id: 9, rol: "Contabilidad" } };
const origen = { requerimientoId: 3, lineaId: 7, proveedorId: 4, serie: "A", numero: "10", totalReferencia: "112.00", estado: "Autorizada" };
const datos = { serie: "A", numero: "10", fechaDocumento: "2026-11-30", fechaVencimiento: "", baseNeto: "100", ivaMonto: "12" };
const req = (body: unknown = datos, query = "?entidad=5") => new Request(`http://localhost/${query}`, { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.resetAllMocks(); m.cxp.mockResolvedValue(ok); m.compras.mockResolvedValue(ok); m.origen.mockResolvedValue(origen); m.lista.mockResolvedValue([]); m.preview.mockResolvedValue({ totalDocumento: "112.00", ivaMonto: "12.00", isrMonto: "0.00", totalNetoPagar: "112.00" }); });
it("requiere ambos permisos antes de consultar", async () => {
  m.compras.mockResolvedValueOnce({ error: new Response(null, { status: 403 }) });
  expect((await previsualizarOrigenCompraHttp(req(), "qa", "3", "7")).status).toBe(403);
  expect(m.origen).not.toHaveBeenCalled(); expect(m.preview).not.toHaveBeenCalled();
});
it("bloquea listado y origen antes de consultar mientras falte autorización individual", async () => {
  m.origen.mockResolvedValueOnce(null);
  expect((await previsualizarOrigenCompraHttp(req(), "qa", "3", "7")).status).toBe(503);
  expect(m.origen).not.toHaveBeenCalled(); expect(m.preview).not.toHaveBeenCalled();
  expect((await listarOrigenesCompraHttp(new Request("http://localhost/?entidad=5"), "qa")).status).toBe(503);
  expect(m.lista).not.toHaveBeenCalled();
});
it.each([{ ...datos, ivaMonto: "" }, { ...datos, ivaMonto: undefined }, { ...datos, fechaDocumento: "" }, { ...datos, baseNeto: "" }, { ...datos, numero: "" }])("el bloqueo no depende del contenido fiscal", async entrada => {
  expect((await previsualizarOrigenCompraHttp(req(entrada), "qa", "3", "7")).status).toBe(503);
  expect(m.preview).not.toHaveBeenCalled();
});
it("el IVA cero explícito tampoco evita el bloqueo", async () => {
  m.preview.mockResolvedValueOnce({ totalDocumento: "100.00", ivaMonto: "0.00", isrMonto: "0.00", totalNetoPagar: "100.00" });
  const response = await previsualizarOrigenCompraHttp(req({ ...datos, ivaMonto: "0" }), "qa", "3", "7");
  expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ codigo: "AUTORIZACION_ENTIDAD_PENDIENTE" });
  expect(m.preview).not.toHaveBeenCalled();
});
