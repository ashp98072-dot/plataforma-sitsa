import { describe, expect, it, vi } from "vitest";
import { adquirirCandado, liberarCandado } from "./db-candado";

type Fn = () => unknown;
function cx(opts: { get?: Fn; rel?: Fn } = {}) {
  return {
    release: vi.fn(), destroy: vi.fn(),
    query: vi.fn(async (sql: string) => {
      if (String(sql).includes("GET_LOCK")) return opts.get ? opts.get() : [[{ l: 1 }]];
      return opts.rel ? opts.rel() : [[{ l: 1 }]];
    }),
  };
}
const pool = (c: ReturnType<typeof cx> | Error) => ({ getConnection: vi.fn(async () => { if (c instanceof Error) throw c; return c; }) });

describe("adquirirCandado — mejor esfuerzo, nunca deja una conexión retenida", () => {
  it("GET_LOCK = 1 → devuelve la conexión", async () => {
    const c = cx(); expect(await adquirirCandado(pool(c) as never, "k", 8)).toBe(c);
    expect(c.release).not.toHaveBeenCalled(); expect(c.destroy).not.toHaveBeenCalled();
  });
  it("falla la adquisición de la conexión → null (nada que liberar)", async () => {
    expect(await adquirirCandado(pool(new Error("pool agotado")) as never, "k", 8)).toBeNull();
  });
  it("GET_LOCK lanza excepción → null y la conexión se DESTRUYE (estado desconocido)", async () => {
    const c = cx({ get: () => { throw new Error("x"); } });
    expect(await adquirirCandado(pool(c) as never, "k", 8)).toBeNull();
    expect(c.destroy).toHaveBeenCalledTimes(1); expect(c.release).not.toHaveBeenCalled();
  });
  it.each([[0], [null]])("GET_LOCK = %s → null y la conexión (sin candado) vuelve al pool", async (l) => {
    const c = cx({ get: () => [[{ l }]] });
    expect(await adquirirCandado(pool(c) as never, "k", 8)).toBeNull();
    expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });
});

describe("liberarCandado — solo vuelve al pool si se acredita la liberación", () => {
  it("RELEASE_LOCK = 1 → release", async () => {
    const c = cx(); expect(await liberarCandado(c as never, "k", { adquirido: true })).toBe("LIBERADA");
    expect(c.release).toHaveBeenCalledTimes(1); expect(c.destroy).not.toHaveBeenCalled();
  });
  it.each([
    ["excepción", () => { throw new Error("x"); }], ["0", () => [[{ l: 0 }]]], ["NULL", () => [[{ l: null }]]], ["respuesta vacía", () => [[]]],
  ])("RELEASE_LOCK %s → destroy, nunca release", async (_n, rel) => {
    const c = cx({ rel }); expect(await liberarCandado(c as never, "k", { adquirido: true })).toBe("DESTRUIDA");
    expect(c.destroy).toHaveBeenCalledTimes(1); expect(c.release).not.toHaveBeenCalled();
  });
  it("RELEASE_LOCK sin respuesta a tiempo → destroy (no se queda colgado)", async () => {
    vi.useFakeTimers();
    try {
      const c = cx({ rel: () => new Promise(() => undefined) });
      const p = liberarCandado(c as never, "k", { adquirido: true });
      await vi.advanceTimersByTimeAsync(5_001);
      expect(await p).toBe("DESTRUIDA"); expect(c.destroy).toHaveBeenCalledTimes(1); expect(c.release).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it("estado incierto → destroy sin consultar", async () => {
    const c = cx(); expect(await liberarCandado(c as never, "k", { adquirido: false, incierto: true })).toBe("DESTRUIDA");
    expect(c.query).not.toHaveBeenCalled(); expect(c.destroy).toHaveBeenCalledTimes(1);
  });
  it("sin candado → release sin RELEASE_LOCK", async () => {
    const c = cx(); expect(await liberarCandado(c as never, "k", { adquirido: false })).toBe("SIN_CANDADO");
    expect(c.query).not.toHaveBeenCalled(); expect(c.release).toHaveBeenCalledTimes(1);
  });
  it("si release lanza, destruye y no propaga", async () => {
    const c = cx(); c.release.mockImplementation(() => { throw new Error("x"); });
    await expect(liberarCandado(c as never, "k", { adquirido: true })).resolves.toBe("DESTRUIDA");
    expect(c.destroy).toHaveBeenCalledTimes(1);
  });
});

describe("concurrencia con pool acotado", () => {
  it("200 ciclos adquirir/liberar con fallos aleatorios en GET_LOCK/RELEASE_LOCK: ninguna conexión queda en uso y el pico respeta el límite", async () => {
    const LIMITE = 8; let enUso = 0; let pico = 0; let n = 0;
    const p = { getConnection: vi.fn(async () => {
      n += 1; const i = n;
      if (enUso >= LIMITE) throw new Error("pool agotado");
      enUso += 1; pico = Math.max(pico, enUso);
      const c = cx({ get: i % 11 === 0 ? () => { throw new Error("get"); } : i % 7 === 0 ? () => [[{ l: 0 }]] : undefined, rel: i % 5 === 0 ? () => { throw new Error("rel"); } : undefined });
      const salir = () => { enUso -= 1; }; c.release.mockImplementation(salir); c.destroy.mockImplementation(salir);
      await new Promise((r) => setTimeout(r, 0));
      return c;
    }) };
    await Promise.all(Array.from({ length: 200 }, async () => {
      const c = await adquirirCandado(p as never, "k", 1);
      if (c) await liberarCandado(c, "k", { adquirido: true });
    }));
    expect(enUso).toBe(0); expect(pico).toBeLessThanOrEqual(LIMITE);
  });
});
