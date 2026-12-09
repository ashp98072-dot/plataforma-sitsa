import { describe, expect, it } from "vitest";
import { SerialOcupadoError, createSerialPorClave, serialProgramacion } from "./serial-por-clave";

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
describe("serial-por-clave (API-18E)", () => {
  it("una a la vez por clave, en orden de llegada, y claves distintas no se bloquean entre sí", async () => {
    const s = createSerialPorClave(); const orden: string[] = []; let activas = 0; let pico = 0;
    const t = (clave: number, id: string) => s.run(clave, async () => { activas++; pico = Math.max(pico, activas); orden.push(id); await pausa(5); activas--; });
    await Promise.all([t(1, "a1"), t(1, "a2"), t(1, "a3")]); expect(pico).toBe(1); expect(orden).toEqual(["a1", "a2", "a3"]);
    activas = 0; pico = 0; await Promise.all([t(1, "x"), t(2, "y")]); expect(pico).toBe(2);
    expect(s.stats()).toMatchObject({ claves: 0, esperando: 0 });   // sin residuos
  });
  it("libera el turno aunque la tarea falle; plazo vencido y cola llena lanzan SerialOcupadoError sin ejecutar la tarea", async () => {
    const s = createSerialPorClave(1, 30); await expect(s.run("k", async () => { throw new Error("x"); })).rejects.toThrow("x"); expect(s.stats().claves).toBe(0);
    let soltar!: () => void; const titular = s.run("k", () => new Promise<void>((r) => { soltar = r; })); let corrio = false;
    const espera = s.run("k", async () => { corrio = true; }); const llena = s.run("k", async () => undefined);
    await expect(llena).rejects.toMatchObject({ reason: "QUEUE_FULL" }); await expect(espera).rejects.toBeInstanceOf(SerialOcupadoError);
    soltar(); await titular; await pausa(40); expect(corrio).toBe(false); expect(s.stats()).toMatchObject({ claves: 0, esperando: 0 });
  });
  it("el proceso comparte una sola instancia", () => { expect(serialProgramacion()).toBe(serialProgramacion()); });
});
