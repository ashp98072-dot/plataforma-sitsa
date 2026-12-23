import { beforeEach, describe, expect, it, vi } from "vitest";
const q = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: (...a: unknown[]) => q.fn(...a), execute: vi.fn() }));
import { DEFINICIONES, ROLES_CUENTA_REQUERIDOS, inventarioParametros } from "./parametros-inventario";

const rolesTodos = ROLES_CUENTA_REQUERIDOS.map(rol => ({ rol }));
const respuestas: Record<string, unknown[]> = {
  libro: [{ total: 1, estado: "ACTIVADO" }], ejercicios: [{ total: 1, vigentes: 1, abiertos: 12 }], roles: rolesTodos, reglas: [{ total: 3, tipos: 2, estados: "VIGENTE" }],
  numeraciones: [{ total: 1, activas: 1 }], "tes-politica": [{ total: 1, provisional: 0, contabilizacion: "LABORATORIO" }], "cxc-condiciones": [{ total: 0, clientes: 0 }],
  "cxc-credito": [{ total: 1 }], "fel-emisor": [{ total: 1, ambientes: 1, modo: "TEST" }], b1: [{ vigentes: 2, gestores: 1, aprobadores: 1 }], "b1-reportes": [{ total: 1, estado: "HABILITADO" }],
};
const porSql = (sql: string) => DEFINICIONES.find(d => d.sql === sql)!.id;

describe("A11 inventario de parámetros (solo lectura, sin secretos)", () => {
  beforeEach(() => { q.fn.mockReset(); q.fn.mockImplementation(async (sql: string) => respuestas[porSql(sql)]); });
  it("refleja el estado real de cada parámetro y resume", async () => {
    const r = await inventarioParametros(7, 3);
    expect(r.parametros).toHaveLength(DEFINICIONES.length);
    expect(r.parametros.find(p => p.id === "libro")?.estado).toBe("CONFIGURADO");
    expect(r.parametros.find(p => p.id === "cxc-condiciones")?.estado).toBe("SIN_CONFIGURAR");
    expect(r.resumen.SIN_CONFIGURAR).toBe(1); expect(r.resumen.CONFIGURADO).toBe(DEFINICIONES.length - 1);
  });
  it("marca lo que falta: roles incompletos, libro sin activar, política provisional, ejercicio vencido, sin aprobador", async () => {
    respuestas.roles = rolesTodos.slice(0, 4); respuestas.libro = [{ total: 1, estado: "NO_ACTIVADO" }]; respuestas["tes-politica"] = [{ total: 1, provisional: 1 }];
    respuestas.ejercicios = [{ total: 1, vigentes: 0, abiertos: 0 }]; respuestas.b1 = [{ vigentes: 1, gestores: 1, aprobadores: 0 }];
    try {
      const r = await inventarioParametros(7, 3), p = (id: string) => r.parametros.find(x => x.id === id)!;
      expect(p("roles")).toMatchObject({ estado: "INCOMPLETO", faltantes: ["Rol BANCOS", "Rol TRANSITO_BANCARIO"] });
      expect(p("libro").estado).toBe("INCOMPLETO"); expect(p("tes-politica").estado).toBe("INCOMPLETO");
      expect(p("ejercicios").estado).toBe("INCOMPLETO"); expect(p("b1")).toMatchObject({ estado: "INCOMPLETO", faltantes: ["Alguien con aprobación"] });
    } finally { respuestas.roles = rolesTodos; respuestas.libro = [{ total: 1, estado: "ACTIVADO" }]; respuestas["tes-politica"] = [{ total: 1, provisional: 0 }]; respuestas.ejercicios = [{ total: 1, vigentes: 1, abiertos: 12 }]; respuestas.b1 = [{ vigentes: 2, gestores: 1, aprobadores: 1 }]; }
  });
  it("esquema ausente → NO_INSTALADO sin fallar; otro error SQL se propaga", async () => {
    q.fn.mockImplementation(async (sql: string) => { if (porSql(sql) === "numeraciones") throw Object.assign(new Error("x"), { code: "ER_NO_SUCH_TABLE" }); return respuestas[porSql(sql)]; });
    expect((await inventarioParametros(7, 3)).parametros.find(p => p.id === "numeraciones")?.estado).toBe("NO_INSTALADO");
    q.fn.mockImplementation(async () => { throw Object.assign(new Error("caída"), { code: "ER_LOCK_DEADLOCK" }); });
    await expect(inventarioParametros(7, 3)).rejects.toThrow("caída");
  });
  it("todas las consultas están acotadas por empresa (y entidad cuando aplica) y NUNCA tocan columnas secretas", async () => {
    await inventarioParametros(7, 3);
    for (const d of DEFINICIONES) {
      expect(d.sql).toMatch(/empresa_id\s*=\s*\?/);
      if (d.usaEntidad) expect(d.sql).toMatch(/entidad_id\s*=\s*\?/);
      expect(d.sql).not.toMatch(/secret|password|clave|token|base_url|credencial|nit_emisor|api_?key/i);
    }
    for (const [, params] of q.fn.mock.calls) expect((params as number[]).every(v => v === 7 || v === 3)).toBe(true);
    expect(JSON.stringify(await inventarioParametros(7, 3))).not.toMatch(/secret|password|token/i);
  });
});
