import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ adquirir: vi.fn(), autorizar: vi.fn(), actual: vi.fn(), contexto: vi.fn() }));
vi.mock("@/lib/db", () => ({ getPool: () => ({ getConnection: m.adquirir }) }));
vi.mock("./autorizacion-fiscal-b1", () => ({ autorizarFiscalB1Tx: m.autorizar }));
vi.mock("./conexion-fiscal-contexto", () => ({ conexionFiscalActual: m.actual, conConexionFiscal: m.contexto }));
import { conTransaccionFiscal, ErrorTransaccionFiscal } from "./fiscal-transaccion";

const solicitud = { empresaId: 7, usuarioId: 3, accion: "gestion" as const, viajes: [9, 2, 9], cabeceras: [{ tipo: "reporte" as const, id: 7 }, { tipo: "factura" as const, id: 3 }] };
function conexion() {
  const c = { query: vi.fn(async (sql: string, _params?: unknown[]): Promise<unknown[][]> => {
    void _params;
    if (sql.includes("FROM cont_fiscal_estado_reportes")) return [[{ estado: "HABILITADO", version: 1 }]];
    if (sql.includes("FROM tms_planes_viaje")) return [[{ cliente_id: 11, entidad_fiscal_id: 5 }]];
    if (sql.includes("FROM tms_cliente_entidad_fiscal")) return [[{ entidad_id: 5 }]];
    if (sql.includes("SELECT entidad_id FROM")) return [[{ entidad_id: 5 }]];
    return [[]];
  }), beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(), destroy: vi.fn() };
  return c;
}
describe("protocolo fiscal transaccional", () => {
  beforeEach(() => { vi.resetAllMocks(); m.autorizar.mockResolvedValue({ permitido: true, entidadIds: [5] }); m.contexto.mockImplementation((_c, fn) => fn()); });
  it("autoriza, ordena viajes y cabeceras, bloquea vínculos y ejecuta en una sola conexión", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c); const orden: string[] = [];
    m.autorizar.mockImplementation(async conn => { expect(conn).toBe(c); orden.push("autorizar"); return { permitido: true, entidadIds: [5] }; });
    c.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM cont_fiscal_estado_reportes")) { orden.push("estado"); return [[{ estado: "HABILITADO", version: 1 }]]; }
      if (sql.includes("FROM tms_planes_viaje")) { orden.push(`viaje ${params?.[1]}`); return [[{ cliente_id: 11, entidad_fiscal_id: 5 }]]; }
      if (sql.includes("FROM tms_cliente_entidad_fiscal")) return [[{ entidad_id: 5 }]];
      if (sql.includes("SELECT entidad_id FROM")) { orden.push(sql.includes("fact_facturas") ? "factura" : "reporte"); return [[{ entidad_id: 5 }]]; }
      if (sql.includes("fact_factura_viajes")) orden.push(`vínculo factura ${params?.[0]}`);
      if (sql.includes("rep_reporte_lineas")) { orden.push(`vínculo reporte ${params?.[1]}`); return [[{ id: Number(params?.[1]) + 100 }]]; }
      if (sql.includes("rep_linea_facturas")) orden.push(`línea factura ${params?.[1]}`);
      return [[]];
    });
    const result = await conTransaccionFiscal(solicitud, async ctx => { expect(ctx.conexion).not.toBe(c); orden.push("revalidar y escribir"); return 42; });
    expect(result).toBe(42); expect(orden).toEqual(["autorizar", "estado", "viaje 2", "viaje 9", "factura", "reporte", "vínculo factura 2", "vínculo factura 9", "vínculo reporte 2", "vínculo reporte 9", "línea factura 102", "línea factura 109", "revalidar y escribir"]);
    expect(c.commit).toHaveBeenCalledOnce(); expect(c.release).toHaveBeenCalledOnce(); expect(c.destroy).not.toHaveBeenCalled();
  });
  it("revierte y libera cuando falla la revalidación", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c);
    await expect(conTransaccionFiscal(solicitud, async () => { throw new Error("versión"); })).rejects.toThrow("versión");
    expect(c.rollback).toHaveBeenCalledOnce(); expect(c.release).toHaveBeenCalledOnce(); expect(c.commit).not.toHaveBeenCalled();
  });
  it("destruye ante rollback fallido", async () => {
    const c = conexion(); c.rollback.mockRejectedValueOnce(new Error("rollback")); m.adquirir.mockResolvedValue(c);
    await expect(conTransaccionFiscal(solicitud, async () => { throw new Error("rechazo"); })).rejects.toThrow("rechazo");
    expect(c.destroy).toHaveBeenCalledOnce(); expect(c.release).not.toHaveBeenCalled();
  });
  it("no reintenta un commit incierto y destruye la conexión", async () => {
    const c = conexion(); c.commit.mockRejectedValueOnce(new Error("red")); m.adquirir.mockResolvedValue(c);
    await expect(conTransaccionFiscal(solicitud, async () => 1)).rejects.toMatchObject({ codigo: "COMMIT_INCIERTO" });
    expect(m.adquirir).toHaveBeenCalledOnce(); expect(c.destroy).toHaveBeenCalledOnce(); expect(c.rollback).not.toHaveBeenCalled();
  });
  it("reintenta un deadlock solo tras rollback confirmado", async () => {
    const a = conexion(), b = conexion(); a.query.mockRejectedValueOnce(Object.assign(new Error("deadlock"), { code: "ER_LOCK_DEADLOCK" }));
    m.adquirir.mockResolvedValueOnce(a).mockResolvedValueOnce(b);
    await expect(conTransaccionFiscal(solicitud, async () => 4)).resolves.toBe(4);
    expect(a.rollback).toHaveBeenCalledOnce(); expect(a.release).toHaveBeenCalledOnce(); expect(b.commit).toHaveBeenCalledOnce();
  });
  it("rechaza sin autorización antes de leer viajes", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c); m.autorizar.mockResolvedValue({ permitido: false });
    await expect(conTransaccionFiscal(solicitud, async () => 1)).rejects.toBeInstanceOf(ErrorTransaccionFiscal);
    expect(c.query.mock.calls.some(([sql]) => sql.includes("tms_planes_viaje"))).toBe(false); expect(c.rollback).toHaveBeenCalledOnce();
  });
  it.each([[[]], [[{ estado: "HABILITADO", version: 0 }]]])("deniega estado no acreditado antes de bloquear viajes", async filas => {
    const c = conexion(); m.adquirir.mockResolvedValue(c);
    const base = c.query.getMockImplementation()!;
    c.query.mockImplementation(async (sql: string, params?: unknown[]) => sql.includes("FROM cont_fiscal_estado_reportes") ? [filas] : base(sql, params));
    const escribir = vi.fn();
    await expect(conTransaccionFiscal(solicitud, escribir)).rejects.toMatchObject({ codigo: "NO_VERIFICABLE" });
    expect(escribir).not.toHaveBeenCalled(); expect(c.rollback).toHaveBeenCalledOnce();
    expect(c.query.mock.calls.some(([sql]) => sql.includes("tms_planes_viaje"))).toBe(false);
  });
  it("rechaza una cabecera de otra entidad antes de ejecutar el callback", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c);
    const base = c.query.getMockImplementation()!;
    c.query.mockImplementation(async (sql: string, params?: unknown[]) => sql.includes("SELECT entidad_id FROM fact_facturas") ? [[{ entidad_id: 99 }]] : base(sql, params));
    const escribir = vi.fn();
    await expect(conTransaccionFiscal(solicitud, escribir)).rejects.toMatchObject({ codigo: "NO_AUTORIZADO" });
    expect(escribir).not.toHaveBeenCalled(); expect(c.rollback).toHaveBeenCalledOnce();
  });
  it("esquema de reportes ausente revierte y nunca ejecuta la escritura", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c);
    const base = c.query.getMockImplementation()!;
    c.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("rep_reporte_lineas")) throw Object.assign(new Error("tabla ausente"), { code: "ER_NO_SUCH_TABLE" });
      return base(sql, params);
    });
    const escribir = vi.fn();
    await expect(conTransaccionFiscal(solicitud, escribir)).rejects.toThrow("tabla ausente");
    expect(escribir).not.toHaveBeenCalled(); expect(c.rollback).toHaveBeenCalledOnce(); expect(c.release).toHaveBeenCalledOnce();
  });
  it("limita los reintentos a tres transacciones", async () => {
    const conexiones = Array.from({ length: 3 }, () => { const c = conexion(); c.query.mockRejectedValueOnce(Object.assign(new Error("deadlock"), { code: "ER_LOCK_DEADLOCK" })); return c; });
    conexiones.forEach(c => m.adquirir.mockResolvedValueOnce(c));
    await expect(conTransaccionFiscal(solicitud, async () => 1)).rejects.toMatchObject({ codigo: "CONFLICTO" })   // MIL-ACEL-08: agotados los intentos el conflicto sale como CONFLICTO (409), no como error crudo;
    expect(m.adquirir).toHaveBeenCalledTimes(3); conexiones.forEach(c => { expect(c.rollback).toHaveBeenCalledOnce(); expect(c.release).toHaveBeenCalledOnce(); });
  });
  it.each(["COMMIT", "CREATE TABLE t (x int)", "UPDATE x SET y=1; COMMIT", "/*!40101 SET autocommit=1 */ SELECT 1", "CALL cambiar_estado()"])("deniega SQL incompatible: %s", async sql => {
    const c = conexion(); m.adquirir.mockResolvedValue(c);
    await expect(conTransaccionFiscal(solicitud, async ({ conexion }) => conexion.query(sql))).rejects.toMatchObject({ codigo: "ENTRADA_INVALIDA" });
    expect(c.rollback).toHaveBeenCalledOnce(); expect(c.commit).not.toHaveBeenCalled();
  });
  it("no entrega métodos de control transaccional", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c);
    await conTransaccionFiscal(solicitud, async ({ conexion }) => { expect("commit" in conexion).toBe(false); expect("release" in conexion).toBe(false); });
  });
  it("un deadlock en la autorización se reintenta y, si persiste, termina como CONFLICTO (nunca como NO_AUTORIZADO)", async () => {
    const deadlock = () => Object.assign(new Error("deadlock"), { code: "ER_LOCK_DEADLOCK" });
    let c = conexion(); m.adquirir.mockResolvedValue(c);
    m.autorizar.mockRejectedValueOnce(deadlock());
    expect(await conTransaccionFiscal(solicitud, async () => 7)).toBe(7);
    expect(c.rollback).toHaveBeenCalledOnce(); expect(m.autorizar).toHaveBeenCalledTimes(2);
    vi.resetAllMocks(); m.contexto.mockImplementation((_c, fn) => fn()); c = conexion(); m.adquirir.mockResolvedValue(c);
    m.autorizar.mockRejectedValue(deadlock());
    const e = await conTransaccionFiscal(solicitud, async () => 1).then(() => null, x => x);
    expect(e).toBeInstanceOf(ErrorTransaccionFiscal); expect((e as ErrorTransaccionFiscal).codigo).toBe("CONFLICTO");
    expect(m.autorizar).toHaveBeenCalledTimes(3);
  });
  it("un usuario realmente no autorizado sigue siendo NO_AUTORIZADO y no se reintenta", async () => {
    const c = conexion(); m.adquirir.mockResolvedValue(c); m.autorizar.mockResolvedValue({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    const e = await conTransaccionFiscal(solicitud, async () => 1).then(() => null, x => x);
    expect((e as ErrorTransaccionFiscal).codigo).toBe("NO_AUTORIZADO"); expect(m.autorizar).toHaveBeenCalledTimes(1);
  });
});
