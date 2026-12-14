import { describe, expect, it, vi } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { accionFiscalRepSem, autorizarFiscalB1Tx, autorizarRepSemB1Tx } from "./autorizacion-fiscal-b1";

const solicitud = { usuarioId: 3, empresaId: 7, accion: "consulta" as const };
function conexion(rows: unknown[] = []) {
  const query = vi.fn().mockResolvedValue([rows]);
  return { conn: { query } as unknown as PoolConnection, query };
}

describe("proveedor fiscal B1", () => {
  it("devuelve únicamente las entidades consultadas en la empresa y no usa roles", async () => {
    const { conn, query } = conexion([{ entidad_id: 2 }, { entidad_id: 5 }]);
    expect(await autorizarFiscalB1Tx(conn, solicitud)).toEqual({ permitido: true, entidadIds: [2, 5] });
    expect(query.mock.calls[0][1]).toEqual([7, 3]);
    expect(query.mock.calls[0][0]).toContain("x.puede_consultar=1");
    expect(query.mock.calls[0][0]).toContain("FOR UPDATE");
  });
  it("acota una entidad solicitada y distingue gestión y aprobación", async () => {
    for (const [accion, campo] of [["gestion", "puede_gestionar"], ["aprobacion", "puede_aprobar"]] as const) {
      const { conn, query } = conexion([{ entidad_id: 5 }]);
      expect(await autorizarFiscalB1Tx(conn, { ...solicitud, entidadId: 5, accion })).toEqual({ permitido: true, entidadIds: [5] });
      expect(query.mock.calls[0][0]).toContain(`x.${campo}=1`);
      expect(query.mock.calls[0][1]).toEqual([7, 3, 5]);
    }
  });
  it("deniega ámbitos inválidos, ausentes o fallos de la fuente", async () => {
    const { conn, query } = conexion();
    expect(await autorizarFiscalB1Tx(conn, { ...solicitud, entidadId: 0 })).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" });
    expect(query).not.toHaveBeenCalled();
    expect(await autorizarFiscalB1Tx(conn, { ...solicitud, entidadId: 8 })).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    query.mockRejectedValueOnce(new Error("esquema no disponible"));
    expect(await autorizarFiscalB1Tx(conn, solicitud)).toEqual({ permitido: false, motivo: "NO_INTEGRADO" });
    query.mockResolvedValueOnce([[{ entidad_id: 9 }]]);
    expect(await autorizarFiscalB1Tx(conn, { ...solicitud, entidadId: 8 })).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
  });
  it("un deadlock o una espera de bloqueo agotada se PROPAGAN (no son una denegación); otros fallos siguen fallando cerrado", async () => {
    const { conn, query } = conexion();
    for (const code of ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]) {
      query.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
      await expect(autorizarFiscalB1Tx(conn, solicitud)).rejects.toMatchObject({ code });
    }
    query.mockRejectedValueOnce(Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" }));
    expect(await autorizarFiscalB1Tx(conn, solicitud)).toEqual({ permitido: false, motivo: "NO_INTEGRADO" });
  });
  it("consulta de nuevo en cada operación y respeta la revocación", async () => {
    const { conn, query } = conexion([{ entidad_id: 5 }]);
    expect((await autorizarFiscalB1Tx(conn, solicitud)).permitido).toBe(true);
    query.mockResolvedValueOnce([[]]);
    expect((await autorizarFiscalB1Tx(conn, solicitud)).permitido).toBe(false);
    expect(query).toHaveBeenCalledTimes(2);
  });
  it("mapea el contrato de Reportes Semanales sin conceder gestión por lectura", () => {
    expect(accionFiscalRepSem("ver_viajes")).toBe("consulta");
    expect(accionFiscalRepSem("ver_reportes")).toBe("consulta");
    expect(accionFiscalRepSem("gestionar_borradores")).toBe("gestion");
    expect(accionFiscalRepSem("desconocida")).toBeNull();
  });
  it("adapta las acciones del contrato sin ampliar la entidad solicitada", async () => {
    const { conn, query } = conexion([{ entidad_id: 5 }]);
    expect(await autorizarRepSemB1Tx(conn, { usuarioId: 3, empresaId: 7, entidadId: 5, accion: "gestionar_borradores" })).toEqual({ permitido: true, entidadIds: [5] });
    expect(query.mock.calls[0][0]).toContain("x.puede_gestionar=1");
    expect(await autorizarRepSemB1Tx(conn, { usuarioId: 3, empresaId: 7, accion: "aprobar_inventado" })).toEqual({ permitido: false, motivo: "NO_INTEGRADO" });
  });
});
