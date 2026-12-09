import { describe, expect, it } from "vitest";

import * as lib from "./personal-sintetico.mjs";
const { planificar, aplicar, hashScrypt } = lib as any;   // eslint-disable-line @typescript-eslint/no-explicit-any

// PRICESMART API-15 §4 — herramienta de personal sintético: solo agrega, es idempotente y reversible en bloque. Prueba ESTÁTICA con una conexión simulada que registra cada sentencia.
type Fila = Record<string, unknown>;
function conexion(opts: { ambiente?: string | null; empresa?: boolean; empleados?: string[]; usuarios?: string[]; fallaEn?: number; geocercaExiste?: boolean } = {}) {
  const sql: string[] = []; const params: unknown[][] = []; let tx = "libre"; let insertId = 100; let n = 0;
  const conn = {
    sql, params, get estado() { return tx; },
    beginTransaction: async () => { tx = "abierta"; }, commit: async () => { tx = "confirmada"; }, rollback: async () => { tx = "revertida"; },
    query: async (q: string, p: unknown[] = []) => {
      sql.push(q); params.push(p); n++;
      if (opts.fallaEn && n === opts.fallaEn) throw new Error("fallo simulado");
      if (q.includes("novalvion_environment")) return [[opts.ambiente === null ? undefined : { environment: opts.ambiente ?? "sandbox" }]];
      if (q.startsWith("SELECT id FROM empresas")) return [[opts.empresa === false ? undefined : { id: p[0] }]];
      if (q.startsWith("SELECT id FROM empleados")) return [(opts.empleados ?? []).includes(String(p[1])) ? [{ id: 1 }] as Fila[] : []];
      if (q.startsWith("SELECT 1 FROM colaborador_credenciales")) return [(opts.usuarios ?? []).includes(String(p[0])) ? [{ 1: 1 }] as Fila[] : []];
      if (q.startsWith("SELECT id FROM ubicaciones_marcaje")) return [opts.geocercaExiste ? [{ id: 1 }] as Fila[] : []];
      if (q.startsWith("INSERT INTO empleados")) return [{ insertId: ++insertId }];
      return [{ insertId: 0 }];
    },
  };
  return conn;
}
const escrituras = (c: { sql: string[] }) => c.sql.filter((q) => /^(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE)/i.test(q));

describe("API-15 §4 personal sintético: planificación", () => {
  it("genera códigos, nombres y usuarios deterministas y sin colisión con E2E-P2/A2 ni piloto.e2e", () => {
    const p = planificar({ pilotos: 2, auxiliares: 1 });
    expect(p.map((x: Fila) => [x.codigo, x.nombre, x.username])).toEqual([["LAB-P01", "Piloto Laboratorio 01", "piloto.lab01"], ["LAB-P02", "Piloto Laboratorio 02", "piloto.lab02"], ["LAB-A01", "Auxiliar Laboratorio 01", "auxiliar.lab01"]]);
    for (const x of planificar()) { expect(x.codigo).not.toMatch(/^E2E/); expect(x.username).not.toBe("piloto.e2e"); }
  });
  it("rechaza cantidades inválidas, negativas, decimales, excesivas o un plan vacío", () => {
    for (const malo of [{ pilotos: -1 }, { pilotos: 1.5 }, { pilotos: 9 }, { auxiliares: "3" }, { pilotos: 0, auxiliares: 0 }]) expect(() => planificar(malo), JSON.stringify(malo)).toThrow();
  });
  it("las contraseñas usan el mismo esquema scrypt de src/lib/password.ts (sal 32 bytes hex, hash 64 bytes hex) y no se repiten", () => {
    const a = hashScrypt("x1"); const b = hashScrypt("x1"); expect(a.salt).toMatch(/^[0-9a-f]{64}$/); expect(a.hash).toMatch(/^[0-9a-f]{128}$/); expect(a.salt).not.toBe(b.salt);
  });
});

describe("API-15 §4 geocerca sintética para «llegada»", () => {
  const { GEOCERCA_SINTETICA } = lib as any;   // eslint-disable-line @typescript-eslint/no-explicit-any
  it("agrega UNA ubicación de marcaje ficticia de la empresa indicada (solo INSERT) y es idempotente", async () => {
    const c = conexion(); const r = await aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 1, auxiliares: 0 }), geocerca: GEOCERCA_SINTETICA });
    expect(r.geocercaCreada).toBe(true); const i = c.sql.findIndex((q) => q.startsWith("INSERT INTO ubicaciones_marcaje")); expect(c.params[i][0]).toBe(7); expect(c.params[i].slice(1)).toEqual([GEOCERCA_SINTETICA.nombre, 14.6349, -90.5069, 300]);
    const d = conexion({ geocercaExiste: true }); const r2 = await aplicar(d, { empresaId: 7, plan: planificar({ pilotos: 1, auxiliares: 0 }), geocerca: GEOCERCA_SINTETICA });
    expect(r2.geocercaCreada).toBe(false); expect(r2.omitidos[0]).toMatchObject({ codigo: "GEOCERCA" }); expect(d.sql.some((q) => q.startsWith("INSERT INTO ubicaciones_marcaje"))).toBe(false);
  });
  it("rechaza una geocerca inválida (coordenadas fuera de rango, radio absurdo, nombre vacío) sin escribir nada", async () => {
    for (const mala of [{ ...GEOCERCA_SINTETICA, lat: 120 }, { ...GEOCERCA_SINTETICA, lng: -200 }, { ...GEOCERCA_SINTETICA, radioM: 10 }, { ...GEOCERCA_SINTETICA, radioM: 99999 }, { ...GEOCERCA_SINTETICA, nombre: " " }]) {
      const c = conexion(); await expect(aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 1, auxiliares: 0 }), geocerca: mala })).rejects.toThrow(/Geocerca/); expect(escrituras(c)).toEqual([]);
    }
  });
});

describe("API-15 §4 personal sintético: aplicación", () => {
  it("crea empleado + personal TMS + credenciales del portal por persona, en UNA transacción confirmada, y devuelve las contraseñas generadas", async () => {
    const c = conexion(); const r = await aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 1, auxiliares: 1 }) });
    expect(c.estado).toBe("confirmada"); expect(r.omitidos).toEqual([]); expect(r.creados).toHaveLength(2);
    expect(r.creados[0]).toMatchObject({ rol: "Piloto", codigo: "LAB-P01", username: "piloto.lab01" }); expect(r.creados[0].password).toMatch(/^LAB-[0-9a-f]{18}$/);
    expect(escrituras(c).map((q) => q.split(" (")[0])).toEqual(["INSERT INTO empleados", "INSERT INTO tms_personal", "INSERT INTO colaborador_credenciales", "INSERT INTO empleados", "INSERT INTO tms_personal", "INSERT INTO colaborador_credenciales"]);
  });
  it("SOLO inserta: ninguna sentencia es UPDATE/DELETE/DDL, y todo INSERT lleva la empresa indicada (no toca otra)", async () => {
    const c = conexion(); await aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 2, auxiliares: 2 }) });
    for (const q of escrituras(c)) expect(q).toMatch(/^INSERT INTO (empleados|tms_personal|colaborador_credenciales)/);
    c.sql.forEach((q, i) => { if (/^INSERT INTO (empleados|tms_personal)/.test(q)) expect(c.params[i][0], q).toBe(7); });
  });
  it("es idempotente: lo que ya existe (por código en la empresa o por usuario del portal) se omite y se informa; nada se sobrescribe", async () => {
    const c = conexion({ empleados: ["LAB-P01"], usuarios: ["auxiliar.lab01"] }); const r = await aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 2, auxiliares: 1 }) });
    expect(r.creados.map((x: Fila) => x.codigo)).toEqual(["LAB-P02"]); expect(r.omitidos.map((x: Fila) => x.codigo)).toEqual(["LAB-P01", "LAB-A01"]);
    expect(escrituras(c).every((q) => q.startsWith("INSERT"))).toBe(true);
  });
  it("una segunda ejecución sobre lo ya creado no escribe nada", async () => {
    const c = conexion({ empleados: ["LAB-P01", "LAB-P02", "LAB-A01"] }); const r = await aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 2, auxiliares: 1 }) });
    expect(r.creados).toEqual([]); expect(escrituras(c)).toEqual([]); expect(c.estado).toBe("confirmada");
  });
  it("si algo falla a mitad, se REVIERTE todo y el error se propaga", async () => {
    const c = conexion({ fallaEn: 8 }); await expect(aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 2, auxiliares: 0 }) })).rejects.toThrow("fallo simulado"); expect(c.estado).toBe("revertida");
  });
  it("no escribe si la base no es el sandbox efímero, si falta la marca de entorno o si la empresa no existe", async () => {
    for (const [opts, patron] of [[{ ambiente: "production" }, /sandbox/], [{ ambiente: null }, /sandbox/], [{ empresa: false }, /empresa/]] as const) {
      const c = conexion(opts); await expect(aplicar(c, { empresaId: 7, plan: planificar({ pilotos: 1, auxiliares: 0 }) })).rejects.toThrow(patron); expect(escrituras(c)).toEqual([]); expect(c.estado).toBe("libre");
    }
    await expect(aplicar(conexion(), { empresaId: 0, plan: planificar({ pilotos: 1, auxiliares: 0 }) })).rejects.toThrow();
  });
});
