import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ query: vi.fn(), ids: [3, 5] }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", () => ({
  AccesoFiscalB1: class extends Error {},
  conAccionFiscalB1: async (_s: unknown, fn: (ids: number[], c: unknown) => Promise<unknown>) => fn(m.ids, { query: m.query }),
}));
import { conFacturaFiscalConsulta } from "./factura-autorizacion-fiscal";
import { AccesoFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

describe("lectura fiscal por factura", () => {
  beforeEach(() => { m.query.mockReset(); m.ids = [3, 5]; });
  it("limita por empresa, factura y entidades concedidas antes de leer relaciones", async () => {
    m.query.mockResolvedValue([[{ id: 9 }]]);
    const leer = vi.fn().mockResolvedValue("detalle");
    expect(await conFacturaFiscalConsulta({ empresaId: 7, usuarioId: 2, facturaId: 9 }, leer)).toBe("detalle");
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining("FOR UPDATE"), [7, 9, 3, 5]);
    expect(leer).toHaveBeenCalledOnce();
  });
  it("deniega factura ajena, sin entidad o inexistente antes de leer datos anidados", async () => {
    m.query.mockResolvedValue([[]]);
    const leer = vi.fn();
    await expect(conFacturaFiscalConsulta({ empresaId: 7, usuarioId: 2, facturaId: 9 }, leer)).rejects.toBeInstanceOf(AccesoFiscalB1);
    expect(leer).not.toHaveBeenCalled();
  });
});
