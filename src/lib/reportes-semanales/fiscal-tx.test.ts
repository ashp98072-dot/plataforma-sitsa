import { afterEach, describe, expect, it } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { crearProveedorFiscalMemoria, fijarProveedorFiscalParaPruebas, proveedorFiscalBloqueado, resolverProveedorFiscal } from "./fiscal-tx";

const c = {} as PoolConnection;
afterEach(() => fijarProveedorFiscalParaPruebas(null));

describe("fiscal-tx (F6) — puerto fiscal transaccional", () => {
  it("el proveedor de producción deniega todo y no atribuye nada (NO_INTEGRADO)", async () => {
    expect(proveedorFiscalBloqueado.integrado).toBe(false);
    expect(await proveedorFiscalBloqueado.autorizadoTx(c, 1, 1, 1)).toBe(false);
    expect(await proveedorFiscalBloqueado.entidadAcreditadaTx(c, 1, 1)).toBe(false);
    expect([...(await proveedorFiscalBloqueado.atribucionViajesTx(c, 1, [5, 6])).entries()]).toEqual([[5, null], [6, null]]);
  });

  it("sin laboratorio verificado, la resolución por defecto es el proveedor bloqueado", async () => {
    expect(await resolverProveedorFiscal()).toBe(proveedorFiscalBloqueado);
  });

  it("el proveedor en memoria autoriza, revoca, desacredita y atribuye por empresa", async () => {
    const p = crearProveedorFiscalMemoria({ autorizaciones: [{ empresaId: 1, entidadId: 10, usuarioId: 7 }], acreditadas: [{ empresaId: 1, entidadId: 10 }], atribucion: [{ empresaId: 1, planId: 100, entidadId: 10 }] });
    expect(await p.autorizadoTx(c, 1, 10, 7)).toBe(true);
    expect(await p.autorizadoTx(c, 2, 10, 7)).toBe(false);   // otra empresa
    expect(await p.autorizadoTx(c, 1, 11, 7)).toBe(false);   // otra entidad
    expect(await p.entidadAcreditadaTx(c, 1, 10)).toBe(true);
    expect((await p.atribucionViajesTx(c, 1, [100, 101])).get(101)).toBeNull();
    p.revocar(1, 10, 7); p.desacreditar(1, 10); p.atribuir(1, 100, 11);
    expect(await p.autorizadoTx(c, 1, 10, 7)).toBe(false);
    expect(await p.entidadAcreditadaTx(c, 1, 10)).toBe(false);
    expect((await p.atribucionViajesTx(c, 1, [100])).get(100)).toBe(11);
  });

  it("un proveedor fijado para pruebas tiene prioridad y solo se puede fijar en NODE_ENV=test", async () => {
    const p = crearProveedorFiscalMemoria({ autorizaciones: [], acreditadas: [], atribucion: [] });
    fijarProveedorFiscalParaPruebas(p);
    expect(await resolverProveedorFiscal()).toBe(p);
    const anterior = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try { expect(() => fijarProveedorFiscalParaPruebas(p)).toThrow(); } finally { (process.env as Record<string, string>).NODE_ENV = anterior as string; }
  });
});
