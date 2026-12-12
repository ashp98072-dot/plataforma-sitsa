import { describe, expect, it, vi } from "vitest";
import { isSandboxVerifiedPool, registroVerificados } from "./sandbox-db";

const clave = Symbol.for("novalvion.db.sandbox-verified-pools");
describe("registro compartido de pools verificados", () => {
  it("crea una propiedad protegida y reutiliza el WeakSet", () => {
    const globalSimulado = {};
    const primero = registroVerificados(globalSimulado);
    const pool = {}; primero.add(pool);
    expect(registroVerificados(globalSimulado).has(pool)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(globalSimulado, clave)).toMatchObject({ writable: false, configurable: false, enumerable: false });
    expect(Object.isFrozen(primero)).toBe(true);
  });
  it.each([
    { value: {}, writable: false, configurable: false },
    { value: new WeakSet(), writable: true, configurable: false },
    { value: new WeakSet(), writable: false, configurable: true },
    { value: new WeakSet(), writable: false, configurable: false },
    { value: Object.freeze(Object.create(WeakSet.prototype)), writable: false, configurable: false },
    { get: () => new WeakSet(), configurable: false },
  ])("rechaza entradas preexistentes manipulables o inválidas", descriptor => {
    const globalSimulado = {};
    Object.defineProperty(globalSimulado, clave, descriptor);
    expect(() => registroVerificados(globalSimulado)).toThrow(/alterado/);
  });
  it("no acepta un resultado falso de un método del prototipo modificado después de cargar", () => {
    const reemplazo = vi.spyOn(WeakSet.prototype, "has").mockReturnValue(true);
    try { expect(isSandboxVerifiedPool({})).toBe(false); }
    finally { reemplazo.mockRestore(); }
  });
});
