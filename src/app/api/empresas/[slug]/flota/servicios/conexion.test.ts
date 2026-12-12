import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ execute: vi.fn(), getPool: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantFlota: vi.fn(), requireTenantFlotaAny: vi.fn() }));
vi.mock("@/lib/flota/schema", () => ({ asegurarSchemaFlota: vi.fn(), asegurarSchemaFlotaLectura: vi.fn() }));
vi.mock("@/lib/flota/acceso", () => ({ obtenerVehiculoAccesible: vi.fn() }));
import { execute, getPool, query } from "@/lib/db";
import { requireTenantFlotaAny } from "@/lib/tenant";
import { obtenerVehiculoAccesible } from "@/lib/flota/acceso";
import { POST } from "./route";

const conexion = { query: vi.fn(), release: vi.fn(), destroy: vi.fn() };
const enviar = () => POST(new Request("http://localhost/api", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({vehiculoId:1,tipo:"compra",fechaServicio:"2026-01-01",costo:10}) }), {params:Promise.resolve({slug:"qa"})});
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantFlotaAny).mockResolvedValue({error:null,empresa:{id:1},session:{username:"sintetico"}} as never);
  vi.mocked(obtenerVehiculoAccesible).mockResolvedValue({id:1,placa:"TEST",odometro_funcional:1} as never);
  vi.mocked(query).mockResolvedValue([] as never);
  vi.mocked(getPool).mockReturnValue({getConnection:vi.fn().mockResolvedValue(conexion)} as never);
  conexion.query.mockResolvedValue([[{l:1}]]);
  vi.mocked(execute).mockResolvedValue({insertId:1} as never);
});
describe("liberación de conexión de compra", () => {
  it("destruye la conexión si GET_LOCK falla antes de continuar", async () => {
    conexion.query.mockRejectedValueOnce(new Error("fallo GET_LOCK"));
    await enviar();
    expect(conexion.destroy).toHaveBeenCalledOnce();
    expect(conexion.release).not.toHaveBeenCalled();
  });
  it("libera candado y conexión si fallan las escrituras", async () => {
    vi.mocked(execute).mockRejectedValue(new Error("fallo SQL"));
    await expect(enviar()).rejects.toThrow("fallo SQL");
    expect(conexion.query).toHaveBeenCalledWith("SELECT RELEASE_LOCK(?) AS l",["flota_compra_1_1"]);
    expect(conexion.release).toHaveBeenCalledOnce();
  });
  it("destruye la conexión si falla RELEASE_LOCK", async () => {
    conexion.query.mockResolvedValueOnce([[{l:1}]]).mockRejectedValueOnce(new Error("fallo RELEASE_LOCK"));
    vi.mocked(execute).mockRejectedValue(new Error("fallo SQL"));
    await expect(enviar()).rejects.toThrow("fallo SQL");
    expect(conexion.destroy).toHaveBeenCalledOnce();
    expect(conexion.release).not.toHaveBeenCalled();
  });
});
