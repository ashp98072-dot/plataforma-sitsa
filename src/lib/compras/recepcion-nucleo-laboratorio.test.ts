import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ getPool: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/db", () => ({ getPool: m.getPool }));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoriaTx: m.audit }));
import { registrarRecepcionEnLaboratorio } from "./recepcion-nucleo-laboratorio";
const schema = `mil04_lab_${"a".repeat(32)}`;
const op = { empresaId: 1, requerimientoId: 1, lineaId: 1, actorId: 1, version: 1, clave: "clave_sintetica_01", hecho: { tipo: "BIEN_ACEPTADO", receptor: "QA", cantidad: "1", unidad: "unidad" } };
function conexion() {
  return {
    query: vi.fn(async (sql: string) => sql.includes("in_transaction") ? [[{ activa: 0, esquema: schema }]] : [[{ id: "9007199254740993" }]]),
    execute: vi.fn(async (sql: string) => sql.includes("requerimientos WHERE") ? [[{ estado: "Autorizada", version: 1 }]] : sql.includes("lineas WHERE") ? [[{ id: 1 }]] : sql.startsWith("SELECT huella") ? [[]] : [{}]),
    beginTransaction: vi.fn(async () => {}), commit: vi.fn(async () => {}), rollback: vi.fn(async () => {}), release: vi.fn(), destroy: vi.fn(),
  };
}
beforeEach(() => { process.env.MIL04_LAB = "aislado-3407"; process.env.MIL04_DB = schema; vi.resetAllMocks(); });
afterEach(() => { delete process.env.MIL04_LAB; delete process.env.MIL04_DB; });
describe("propiedad y estado incierto de conexión", () => {
  it.each(["comprobacion", "contaminada", "inicio", "commit", "rollback"]) ("descarta ante %s", async fase => {
    const c = conexion(); m.getPool.mockReturnValue({ getConnection: async () => c });
    if (fase === "comprobacion") c.query.mockRejectedValueOnce(new Error("probe"));
    if (fase === "contaminada") c.query.mockResolvedValueOnce([[{ activa: 1, esquema: schema }]]);
    if (fase === "inicio") c.beginTransaction.mockRejectedValueOnce(new Error("inicio"));
    if (fase === "commit") c.commit.mockRejectedValueOnce(new Error("commit"));
    if (fase === "rollback") { m.audit.mockRejectedValueOnce(new Error("audit")); c.rollback.mockRejectedValueOnce(new Error("rollback")); }
    await expect(registrarRecepcionEnLaboratorio(op)).rejects.toThrow();
    expect(c.destroy).toHaveBeenCalledOnce(); expect(c.release).not.toHaveBeenCalled();
    if (["comprobacion", "contaminada", "inicio"].includes(fase)) expect(c.commit).not.toHaveBeenCalled();
  });
  it("falla de escritura revierte antes de devolver la conexión", async () => {
    const c = conexion(); m.getPool.mockReturnValue({ getConnection: async () => c }); m.audit.mockRejectedValueOnce(new Error("audit"));
    await expect(registrarRecepcionEnLaboratorio(op)).rejects.toThrow("audit");
    expect(c.rollback).toHaveBeenCalledOnce(); expect(c.release).toHaveBeenCalledOnce(); expect(c.destroy).not.toHaveBeenCalled();
  });
  it("confirma evento y auditoría y devuelve BIGINT como cadena", async () => {
    const c = conexion(); m.getPool.mockReturnValue({ getConnection: async () => c });
    expect(await registrarRecepcionEnLaboratorio(op)).toEqual({ id: "9007199254740993", repetido: false });
    expect(m.audit).toHaveBeenCalledOnce(); expect(c.commit).toHaveBeenCalledOnce(); expect(c.release).toHaveBeenCalledOnce();
  });
  it("sin candado sintético no adquiere conexión", async () => {
    delete process.env.MIL04_LAB;
    await expect(registrarRecepcionEnLaboratorio(op)).rejects.toThrow("SOLO_LABORATORIO"); expect(m.getPool).not.toHaveBeenCalled();
  });
  it("rechaza huella o contenido suministrados por el llamador", async () => {
    await expect(registrarRecepcionEnLaboratorio({ ...op, huella: Buffer.alloc(32) } as never)).rejects.toThrow("ENTRADA_INVALIDA");
    await expect(registrarRecepcionEnLaboratorio({ ...op, contenido: "{}" } as never)).rejects.toThrow("ENTRADA_INVALIDA");
    expect(m.getPool).not.toHaveBeenCalled();
  });
});
