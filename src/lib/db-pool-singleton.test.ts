import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";

const clave = Symbol.for("novalvion.db.pool");
const mocks = vi.hoisted(() => ({ createPool: vi.fn(), createConnection: vi.fn() }));
vi.mock("mysql2/promise", () => ({ default: { createPool: mocks.createPool, createConnection: mocks.createConnection } }));
vi.mock("./load-env", () => ({ loadRuntimeEnv: () => undefined }));
const copia = async () => { vi.resetModules(); return import("./db"); };

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[clave];
  mocks.createPool.mockReset().mockImplementation(() => ({ query: vi.fn(async () => [[{ ok: 1 }], []]) }) as unknown as Pool);
  mocks.createConnection.mockReset().mockResolvedValue({ query: vi.fn(), destroy: vi.fn() });
  vi.stubEnv("NOVALVION_ENV", undefined); vi.stubEnv("SANDBOX_ROOT", undefined); vi.stubEnv("SANDBOX_ID", undefined);
  vi.stubEnv("DB_USER", "u"); vi.stubEnv("DB_NAME", "d"); vi.stubEnv("DB_HOST", "127.0.0.1"); vi.stubEnv("DB_PORT", "3306");
});
afterEach(() => { vi.unstubAllEnvs(); delete (globalThis as Record<symbol, unknown>)[clave]; });

describe("pool compartido por proceso", () => {
  it("reutiliza el pool entre 30 evaluaciones y mantiene límites", async () => {
    const pools = new Set<unknown>();
    for (let i = 0; i < 30; i++) pools.add((await copia()).getPool());
    expect(pools.size).toBe(1);
    expect(mocks.createPool).toHaveBeenCalledTimes(1);
    expect(mocks.createPool).toHaveBeenCalledWith(expect.objectContaining({ connectionLimit: 15, maxIdle: 3, idleTimeout: 60_000, queueLimit: 50 }));
  });
  it("registra control de cancelación también en una copia posterior", async () => {
    (await copia()).getPool(); (await copia()).getPool();
    const plazo = await import("./db-plazo");
    expect(await plazo.abrirConexionControl()).not.toBeNull();
    expect(mocks.createConnection).toHaveBeenCalledWith(expect.objectContaining({ host: "127.0.0.1", user: "u", database: "d" }));
  });
  it("impide cambiar de entorno con pool activo", async () => {
    (await copia()).getPool();
    (globalThis as Record<symbol, { sandbox: boolean }>)[clave].sandbox = true;
    const otra = await copia();
    expect(() => otra.getPool()).toThrow(/entorno/);
  });
  it("reconoce el registro verificado desde otra evaluación", async () => {
    vi.resetModules(); const a = await import("./sandbox-db"); const pool = {};
    (globalThis as unknown as Record<symbol, WeakSet<object>>)[Symbol.for("novalvion.db.sandbox-verified-pools")].add(pool);
    vi.resetModules(); const b = await import("./sandbox-db");
    expect(a.isSandboxVerifiedPool(pool)).toBe(true); expect(b.isSandboxVerifiedPool(pool)).toBe(true);
    expect(b.isSandboxVerifiedPool({})).toBe(false);
  });
});
