// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";

// H29: `next dev` evalúa db.ts una vez por paquete de ruta y por recarga en caliente. Cada copia debe REUTILIZAR el mismo pool (antes: un pool de 15 por copia → 400 conexiones).
const CLAVE = Symbol.for("novalvion.db.pool");
const mocks = vi.hoisted(() => ({ createPool: vi.fn(), createConnection: vi.fn() }));
vi.mock("mysql2/promise", () => ({ default: { createPool: mocks.createPool, createConnection: mocks.createConnection } }));
vi.mock("./load-env", () => ({ loadRuntimeEnv: () => undefined }));

const nuevoPool = () => ({ query: vi.fn(async () => [[{ ok: 1 }], []]), execute: vi.fn(), getConnection: vi.fn() }) as unknown as Pool;
/** Simula una COPIA NUEVA del módulo (otro paquete de Next o una recarga en caliente). */
const copiaDelModulo = async () => { vi.resetModules(); return await import("./db"); };

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CLAVE];
  mocks.createPool.mockReset(); mocks.createConnection.mockReset();
  mocks.createPool.mockImplementation(() => nuevoPool());
  mocks.createConnection.mockResolvedValue({ query: vi.fn(), destroy: vi.fn() });
  vi.stubEnv("NOVALVION_ENV", undefined); vi.stubEnv("SANDBOX_ROOT", undefined); vi.stubEnv("SANDBOX_ID", undefined); vi.stubEnv("DB_USER", "u"); vi.stubEnv("DB_NAME", "d"); vi.stubEnv("DB_HOST", "127.0.0.1"); vi.stubEnv("DB_PORT", "3306"); vi.stubEnv("DB_PASSWORD", "x");
});
afterEach(() => { vi.unstubAllEnvs(); delete (globalThis as Record<symbol, unknown>)[CLAVE]; });

describe("H29 un solo pool por proceso", () => {
  it("30 copias del módulo (rutas/recargas) crean UN solo pool y todas reciben el mismo", async () => {
    const pools = new Set<unknown>();
    for (let i = 0; i < 30; i++) { const m = await copiaDelModulo(); pools.add(m.getPool()); }
    expect(mocks.createPool).toHaveBeenCalledTimes(1);
    expect(pools.size).toBe(1);
  });

  it("el pool es acotado: tope fijo, cola limitada y conexiones ociosas devueltas al servidor", async () => {
    const m = await copiaDelModulo(); m.getPool();
    const o = mocks.createPool.mock.calls[0][0] as Record<string, unknown>;
    expect(o.connectionLimit).toBe(m.CONEXIONES_MAX_POOL); expect(m.CONEXIONES_MAX_POOL).toBe(15);
    expect(o.queueLimit).toBe(50); expect(o.waitForConnections).toBe(true);
    expect(o.maxIdle).toBeLessThan(m.CONEXIONES_MAX_POOL as number); expect(o.idleTimeout).toBe(60_000);
  });

  it("una copia que NO creó el pool registra igualmente la conexión de control del plazo", async () => {
    const primera = await copiaDelModulo(); primera.getPool();
    const segunda = await copiaDelModulo(); segunda.getPool();
    const plazo = await import("./db-plazo");   // la copia de db-plazo ligada a la segunda copia de db
    const c = await plazo.abrirConexionControl();
    expect(c).not.toBeNull();
    expect(mocks.createConnection).toHaveBeenCalledWith(expect.objectContaining({ host: "127.0.0.1", user: "u", database: "d", connectTimeout: 2_000 }));
  });

  it("tras un error de la base el siguiente uso reutiliza el mismo pool (no abre otro)", async () => {
    const m = await copiaDelModulo(); const p = m.getPool();
    (p.query as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("Too many connections"), { code: "ER_CON_COUNT_ERROR" }));
    await expect(m.query("SELECT 1")).rejects.toThrow(/Too many connections/);
    const otra = await copiaDelModulo();
    await expect(otra.query("SELECT 1")).resolves.toEqual([{ ok: 1 }]);
    expect(mocks.createPool).toHaveBeenCalledTimes(1);
  });

  it("sandbox: un pool verificado por una copia de sandbox-db sigue siéndolo para las OTRAS copias (los repositorios fallan cerrados si no)", async () => {
    vi.resetModules(); const a = await import("./sandbox-db"); const pool = {} as object;
    (globalThis as Record<symbol, WeakSet<object>>)[Symbol.for("novalvion.db.sandbox-verified-pools")].add(pool);   // lo que hace sandboxPool al verificar
    vi.resetModules(); const b = await import("./sandbox-db");
    expect(a.isSandboxVerifiedPool(pool)).toBe(true); expect(b.isSandboxVerifiedPool(pool)).toBe(true);
    expect(b.isSandboxVerifiedPool({})).toBe(false);
  });

  it("no se puede cambiar el entorno (sandbox ↔ normal) de un pool activo, tampoco desde otra copia", async () => {
    (await copiaDelModulo()).getPool();
    const otra = await copiaDelModulo();
    // Simula el cambio de modo: el estado global dice «no sandbox»; si el modo actual fuera sandbox, la guarda debe lanzar.
    const estado = (globalThis as Record<symbol, { sandbox: boolean }>)[CLAVE]; estado.sandbox = true;
    expect(() => otra.getPool()).toThrow(/entorno/);
  });

  it("db.ts es el ÚNICO constructor de pools de la aplicación (src, sin pruebas ni laboratorios)", async () => {
    const { execFileSync } = await import("node:child_process");
    const out = execFileSync("grep", ["-rln", "createPool", "src", "--include=*.ts", "--include=*.tsx"], { encoding: "utf8" }).split("\n").filter(Boolean)
      .filter((f) => !/\.test\.|__tests__|lab-simplificacion|\.lab\./.test(f)).sort();
    expect(out).toHaveLength(2); expect(out[0]).toBe("src/lib/db.ts"); expect(out[1]).toMatch(/homologation\/boot\.ts$/);   // el segundo es el arranque de homologación (memoizado en globalThis)
  });
});
