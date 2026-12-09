// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isSandboxVerifiedPool, registroVerificados } from "./sandbox-db";

// H29 — el registro de pools verificados es compartido por proceso (globalThis) pero NO se puede sustituir ni manipular, y falla cerrado ante cualquier alteración.
const CLAVE = Symbol.for("novalvion.db.sandbox-verified-pools");
const plantar = (g: object, d: PropertyDescriptor) => Object.defineProperty(g, CLAVE, d);

describe("H29 seguridad del registro global de pools verificados", () => {
  it("en el proceso real la propiedad no es escribible, ni configurable, ni enumerable, y no se puede reasignar ni borrar", () => {
    const d = Object.getOwnPropertyDescriptor(globalThis, CLAVE)!;
    expect(d.writable).toBe(false); expect(d.configurable).toBe(false); expect(d.enumerable).toBe(false);
    expect(() => { (globalThis as Record<symbol, unknown>)[CLAVE] = { has: () => true }; }).toThrow(TypeError);
    expect(() => { delete (globalThis as Record<symbol, unknown>)[CLAVE]; }).toThrow(TypeError);
    expect(Object.keys(globalThis)).not.toContain(String(CLAVE)); expect(Object.isFrozen(d.value)).toBe(true);
  });
  it("otra copia del módulo reutiliza el MISMO registro", async () => {
    const a = registroVerificados(); vi.resetModules(); const otra = await import("./sandbox-db");
    expect(otra.registroVerificados()).toBe(a);
  });
  it("sin registro previo lo crea con las propiedades seguras; con uno íntegro lo reutiliza", () => {
    const g = {}; const r = registroVerificados(g); expect(registroVerificados(g)).toBe(r);
    const d = Object.getOwnPropertyDescriptor(g, CLAVE)!; expect([d.writable, d.configurable, d.enumerable]).toEqual([false, false, false]);
  });
  it("FALLA CERRADO ante un registro alterado: objeto «siempre verdadero», escribible, configurable, accesor, subclase o con métodos propios", () => {
    const malos: PropertyDescriptor[] = [
      { value: { has: () => true, add: () => undefined }, writable: false, configurable: false },          // objeto falso que dice «verificado» a todo
      { value: new WeakSet(), writable: true, configurable: false },                                       // sustituible
      { value: new WeakSet(), writable: false, configurable: true },                                       // borrable
      { value: new WeakSet(), writable: false, configurable: false, enumerable: true },                    // visible
      { get: () => new WeakSet(), configurable: false },                                                   // accesor
      { value: new (class extends WeakSet<object> { has() { return true; } })(), writable: false, configurable: false },   // subclase
      { value: Object.assign(new WeakSet(), { has: () => true }), writable: false, configurable: false },  // método propio
      { value: null, writable: false, configurable: false },
    ];
    for (const d of malos) { const g = {}; plantar(g, d); expect(() => registroVerificados(g), JSON.stringify(Object.keys(d))).toThrow(/alterado/); }
  });
  it("un objeto cualquiera, o un pool crudo, NO figura como verificado; y un `has` sobrescrito en el prototipo no lo cambia (se usan los intrínsecos)", () => {
    expect(isSandboxVerifiedPool({})).toBe(false);
    const original = WeakSet.prototype.has;
    try { WeakSet.prototype.has = () => true; expect(isSandboxVerifiedPool({})).toBe(false); } finally { WeakSet.prototype.has = original; }
  });
});
