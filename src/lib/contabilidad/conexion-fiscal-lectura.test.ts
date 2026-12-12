import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ actual: vi.fn(), adquirir: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/db", () => ({ getPool: () => ({ getConnection: m.adquirir }) }));
vi.mock("./conexion-fiscal-contexto", () => ({ conexionFiscalActual: m.actual }));
import { conConexionFiscalLectura } from "./conexion-fiscal-lectura";

describe("propiedad de conexión fiscal de lectura", () => {
  beforeEach(() => { vi.resetAllMocks(); m.adquirir.mockResolvedValue({ release: m.release }); });
  it("reutiliza la conexión prestada sin liberarla ni adquirir otra", async () => {
    const prestada = { release: vi.fn() }; m.actual.mockReturnValue(prestada);
    expect(await conConexionFiscalLectura(async c => c)).toBe(prestada);
    expect(m.adquirir).not.toHaveBeenCalled(); expect(prestada.release).not.toHaveBeenCalled();
  });
  it.each([false, true])("libera la conexión propia al terminar, error=%s", async error => {
    const operacion = conConexionFiscalLectura(async () => { if (error) throw new Error("lectura"); return 42; });
    if (error) await expect(operacion).rejects.toThrow("lectura"); else await expect(operacion).resolves.toBe(42);
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("propaga fallos de adquisición sin liberar una conexión inexistente", async () => {
    m.adquirir.mockRejectedValueOnce(new Error("pool"));
    await expect(conConexionFiscalLectura(async () => 1)).rejects.toThrow("pool");
    expect(m.release).not.toHaveBeenCalled();
  });
});
