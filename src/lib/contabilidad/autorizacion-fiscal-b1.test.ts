import { describe, expect, it, vi } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { accionFiscalRepSem, autorizarFiscalB1Tx, autorizarRepSemB1Tx } from "./autorizacion-fiscal-b1";

const solicitud = { usuarioId: 3, empresaId: 7, accion: "consulta" as const };
/** Conexión simulada que responde por tabla: `asig` son las filas de cont_fiscal_asignaciones; `usuario`/`membresia`/`entidades` fuerzan la ausencia de cada eslabón. */
function conexion(asig: unknown[] = [], o: { usuario?: boolean; membresia?: boolean; entidades?: boolean } = {}) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (/FROM usuarios /.test(sql)) return [o.usuario === false ? [] : [{ id: 3 }]];
    if (/FROM usuario_empresa /.test(sql)) return [o.membresia === false ? [] : [{ usuario_id: 3 }]];
    if (/FROM cont_entidades /.test(sql)) return [o.entidades === false ? [] : (Array.isArray(params?.[1]) ? (params?.[1] as number[]) : [params?.[1] as number]).map(id => ({ id }))];
    if (/FROM cont_fiscal_asignaciones /.test(sql)) return [asig];
    throw new Error("consulta inesperada: " + sql);
  });
  return { conn: { query } as unknown as PoolConnection, query };
}
const sqls = (q: { mock: { calls: unknown[][] } }) => q.mock.calls.map(c => String(c[0]));

describe("proveedor fiscal B1", () => {
  it("devuelve únicamente las entidades consultadas en la empresa y no usa roles", async () => {
    const { conn, query } = conexion([{ entidad_id: 2 }, { entidad_id: 5 }]);
    expect(await autorizarFiscalB1Tx(conn, solicitud)).toEqual({ permitido: true, entidadIds: [2, 5] });
    const q = sqls(query);
    expect(q[2]).toContain("puede_consultar=1");
    expect(q[2]).not.toContain("FOR UPDATE");                     // la selección de candidatas no bloquea
    expect(q.at(-1)).toContain("FOR UPDATE");                      // la relectura final sí
    // orden de bloqueo fijo: usuarios → usuario_empresa → cont_entidades → cont_fiscal_asignaciones
    expect(q.map(x => /FROM (\w+)/.exec(x)![1] + (x.includes("FOR UPDATE") ? "*" : ""))).toEqual(["usuarios*", "usuario_empresa*", "cont_fiscal_asignaciones", "cont_entidades*", "cont_fiscal_asignaciones*"]);
    expect(query.mock.calls[2][1]).toEqual([7, 3]);
  });
  it("acota una entidad solicitada y distingue gestión y aprobación", async () => {
    for (const [accion, campo] of [["gestion", "puede_gestionar"], ["aprobacion", "puede_aprobar"]] as const) {
      const { conn, query } = conexion([{ entidad_id: 5 }]);
      expect(await autorizarFiscalB1Tx(conn, { ...solicitud, entidadId: 5, accion })).toEqual({ permitido: true, entidadIds: [5] });
      expect(sqls(query)[3]).toContain(`${campo}=1`);                // [0] entidad, [1] usuarios, [2] usuario_empresa, [3] candidatas
      expect(query.mock.calls[3][1]).toEqual([7, 3, 5]);
      // con entidad concreta la entidad se bloquea PRIMERO (orden global empresa → entidad → autorización), igual que los escritores
      expect(sqls(query).map(x => /FROM (\w+)/.exec(x)![1] + (x.includes("FOR UPDATE") ? "*" : ""))).toEqual(["cont_entidades*", "usuarios*", "usuario_empresa*", "cont_fiscal_asignaciones", "cont_entidades*", "cont_fiscal_asignaciones*"]);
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
    const asig = [{ entidad_id: 5 }];
    const { conn, query } = conexion(asig);
    expect((await autorizarFiscalB1Tx(conn, solicitud)).permitido).toBe(true);
    const primera = query.mock.calls.length;
    asig.length = 0;                                                 // revocada
    expect((await autorizarFiscalB1Tx(conn, solicitud)).permitido).toBe(false);
    expect(query.mock.calls.length).toBeGreaterThan(primera);        // volvió a consultar: no hay caché
    for (const [o, d] of [[{ usuario: false }, "usuario inactivo"], [{ membresia: false }, "sin membresía"], [{ entidades: false }, "entidad inactiva"]] as const) {
      const c = conexion([{ entidad_id: 5 }], o);
      expect(await autorizarFiscalB1Tx(c.conn, solicitud), d).toMatchObject({ permitido: false });
    }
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
    expect(sqls(query)[3]).toContain("puede_gestionar=1");
    expect(await autorizarRepSemB1Tx(conn, { usuarioId: 3, empresaId: 7, accion: "aprobar_inventado" })).toEqual({ permitido: false, motivo: "NO_INTEGRADO" });
  });
});
