import { describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ pool: vi.fn() }));
vi.mock("@/lib/db", () => ({ getPool: m.pool }));
import { PERMISOS_RECEPCION, RECEPCION_HABILITADA, registrarRecepcionPreparada } from "./recepcion-preparada";
describe("recepción preparada bloqueada", () => {
  it("no admite habilitación, escritura ni acceso a conexión", async () => {
    expect(RECEPCION_HABILITADA).toBe(false);
    await expect(registrarRecepcionPreparada({} as never)).rejects.toThrow("RECEPCION_DESHABILITADA");
    expect(m.pool).not.toHaveBeenCalled();
  });
  it("declara facultades separadas, sin asignar roles", () => {
    expect(PERMISOS_RECEPCION).toEqual({ ver: "compras_recepcion_ver", registrar: "compras_recepcion_registrar" });
  });
});
