// NOVALVION B09 / A03 — Catálogo de monedas por empresa con vigencia: instalación LIMPIA (esquema consolidado), ACTUALIZACIÓN idempotente sobre una base con datos, vigencia sin solapes,
// inmutabilidad, historial, aislamiento por empresa y autorización, y NO alteración de la configuración por entidad ni de movimientos. Solo bases desechables, datos sintéticos.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "mysql2/promise";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CA, CB, CO, conf, habilitado, montarBase, nuevoNombreBase, type Base } from "./base-consolidada";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/contabilidad/reportes/estados-lab", async importOriginal => { const o = await importOriginal<typeof import("@/lib/contabilidad/reportes/estados-lab")>(); return { ...o, exigirLab: process.env.CONS_GUARDA_REAL === "SI" ? o.exigirLab : async () => {} }; });
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
import { cerrarVigenciaMonedaEmpresa, conciliarEntidadConEmpresa, definirMonedaEmpresa, historialMonedasEmpresa, listarMonedasEmpresa } from "@/lib/contabilidad/monedas/monedas-empresa";
import { configurarMonedas, definirMoneda, listarMonedas, obtenerConfiguracion } from "@/lib/contabilidad/monedas/monedas";

const d = habilitado ? describe : describe.skip;
const sinGestion = { entidadId: 10, usuarioId: 92, admin: false };   // u92: consulta pero no gestiona en la entidad 10 (fixture)
const sinB1 = { entidadId: 10, usuarioId: 93, admin: false };
const rechaza = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect(String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message)).toMatch(re); };

d("A03: monedas de empresa con vigencia", () => {
  let b: Base;
  const q = (s: string, p: unknown[] = []) => b.q(s, p);
  const huella = async (tablas: string[]) => { const o: Record<string, string> = {}; for (const t of tablas) o[t] = createHash("sha256").update(JSON.stringify(await q(`SELECT * FROM ${t} ORDER BY 1,2,3`))).digest("hex"); return o; };
  beforeAll(async () => { b = await montarBase(nuevoNombreBase()); state.pool = b.pool; }, 240000);
  afterAll(async () => { await b?.cerrar(); });

  it("instalación limpia: tablas, triggers y manifiesto presentes", async () => {
    expect((await q("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('cont_monedas_empresa','cont_moneda_empresa_historial')"))[0].n).toBe(2);
    expect((await q("SELECT COUNT(*) n FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND trigger_name LIKE 'trg_mon_emp%'"))[0].n).toBe(5);
  });

  it("versiones con vigencia: cierre automático de la anterior, consulta por fecha, solapes rechazados (código y base), inmutabilidad e historial", async () => {
    const v1 = await definirMonedaEmpresa(1, 91, CA, { codigo: "usd", nombre: "Dólar", decimales: 2, vigenteDesde: "2026-01-01" });
    expect(v1).toMatchObject({ codigo: "USD", vigenteDesde: "2026-01-01", vigenteHasta: null });
    const v2 = await definirMonedaEmpresa(1, 91, CA, { codigo: "USD", nombre: "Dólar estadounidense", decimales: 3, vigenteDesde: "2027-01-01" });
    expect(v2.vigenteHasta).toBeNull();
    const todas = await listarMonedasEmpresa(1, CA, { todas: true });
    expect(todas.map(x => [x.vigenteDesde, x.vigenteHasta])).toEqual([["2026-01-01", "2026-12-31"], ["2027-01-01", null]]);
    expect((await listarMonedasEmpresa(1, CA, { fecha: "2026-06-30" }))[0].decimales).toBe(2);
    expect((await listarMonedasEmpresa(1, CA, { fecha: "2027-03-01" }))[0].decimales).toBe(3);
    expect(await listarMonedasEmpresa(1, CA, { fecha: "2025-12-31" })).toEqual([]);
    // solape declarado por el escritor y por la base (escritura directa)
    await rechaza(definirMonedaEmpresa(1, 91, CA, { codigo: "USD", nombre: "Dup", vigenteDesde: "2026-06-01", vigenteHasta: "2026-06-30" }), /SOLAPADA/);
    await expect(b.pool.query("INSERT INTO cont_monedas_empresa (empresa_id,codigo,nombre,decimales,vigente_desde,creado_por) VALUES (1,'USD','x',2,'2028-01-01',91)")).rejects.toThrow(/solapada/i);
    // inmutabilidad: no se edita, no se borra; solo se cierra una vez
    await expect(b.pool.query("UPDATE cont_monedas_empresa SET nombre='otro' WHERE id=?", [v2.id])).rejects.toThrow(/inmutable/i);
    await expect(b.pool.query("DELETE FROM cont_monedas_empresa WHERE id=?", [v1.id])).rejects.toThrow(/no se borra/i);
    await expect(b.pool.query("UPDATE cont_monedas_empresa SET vigente_hasta='2026-01-02' WHERE id=?", [v1.id])).rejects.toThrow(/inmutable/i);   // ya cerrada: no se reescribe
    const cerr = await cerrarVigenciaMonedaEmpresa(1, 91, CA, { codigo: "USD", vigenteHasta: "2027-12-31" });
    expect(cerr.vigenteHasta).toBe("2027-12-31");
    await rechaza(cerrarVigenciaMonedaEmpresa(1, 91, CA, { codigo: "USD", vigenteHasta: "2028-12-31" }), /SIN_VERSION_ABIERTA/);
    await rechaza(definirMonedaEmpresa(1, 91, CA, { codigo: "USD", nombre: "x", vigenteDesde: "2026-02-30" }), /FECHA_INVALIDA/);
    await rechaza(definirMonedaEmpresa(1, 91, CA, { codigo: "US", nombre: "x", vigenteDesde: "2026-01-01" }), /CAMPO_INVALIDO/);
    const h = await historialMonedasEmpresa(1, CA);
    expect(h.map(x => x.accion)).toEqual(["CREAR_VERSION", "CERRAR_VIGENCIA", "CREAR_VERSION", "CERRAR_VIGENCIA"]);
    await expect(b.pool.query("DELETE FROM cont_moneda_empresa_historial")).rejects.toThrow(/insert-only/i);
  });

  it("aislamiento y autorización: otra empresa no ve ni escribe; quien no gestiona no escribe; sin B1 no lee", async () => {
    expect(await listarMonedasEmpresa(2, CO, { todas: true })).toEqual([]);                // la empresa 2 no ve el catálogo de la empresa 1
    await definirMonedaEmpresa(2, 98, CO, { codigo: "EUR", nombre: "Euro", vigenteDesde: "2026-01-01" });
    expect((await listarMonedasEmpresa(1, CA, { todas: true })).some(x => x.codigo === "EUR")).toBe(false);
    await expect(definirMonedaEmpresa(1, 98, CO, { codigo: "GBP", nombre: "Libra", vigenteDesde: "2026-01-01" })).rejects.toBeTruthy();   // u98 no es de la empresa 1
    await expect(definirMonedaEmpresa(1, 92, sinGestion, { codigo: "GBP", nombre: "Libra", vigenteDesde: "2026-01-01" })).rejects.toBeTruthy();
    await expect(listarMonedasEmpresa(1, sinB1, { todas: true })).rejects.toBeTruthy();
    expect((await q("SELECT COUNT(*) n FROM cont_monedas_empresa WHERE codigo='GBP'"))[0].n).toBe(0);
  });

  it("la configuración por ENTIDAD y los movimientos quedan intactos; la conciliación entidad↔empresa es solo lectura", async () => {
    await definirMoneda(1, 91, CA, { codigo: "GTQ", nombre: "Quetzal", decimales: 2 }); await definirMoneda(1, 91, CA, { codigo: "USD", nombre: "Dólar", decimales: 2 });
    await configurarMonedas(1, 91, CA, { funcional: "GTQ", operativa: "USD" });
    const T = ["cont_monedas", "cont_moneda_config", "cont_tipos_cambio", "cont_conversiones", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp"];
    const antes = await huella(T);
    const rep = await conciliarEntidadConEmpresa(1, CA, "2026-06-30");
    expect(rep.sinVigenciaEnEmpresa).toEqual(["GTQ"]);              // USD sí está vigente; GTQ no se declaró en la empresa: se informa, NO se infiere ni se crea
    expect(await huella(T)).toEqual(antes);
    expect(await obtenerConfiguracion(1, CA)).toEqual({ funcional: "GTQ", operativa: "USD" });
    expect((await listarMonedas(1, CA)).map(x => x.codigo)).toEqual(["GTQ", "USD"]);
    expect(await listarMonedas(1, CB)).toEqual([]);                 // otra entidad: su propio catálogo, sin heredar
  });

  it("B10: id y creado_en también son inmutables; el usuario de auditoría es el de la sesión; reintento de la misma versión no duplica; fechas inválidas", async () => {
    const v = await definirMonedaEmpresa(1, 91, CA, { codigo: "CAD", nombre: "Dólar canadiense", vigenteDesde: "2026-03-01" });
    await expect(b.pool.query("UPDATE cont_monedas_empresa SET id=id+1000 WHERE id=?", [v.id])).rejects.toThrow(/inmutable/i);
    await expect(b.pool.query("UPDATE cont_monedas_empresa SET creado_en='2000-01-01 00:00:00' WHERE id=?", [v.id])).rejects.toThrow(/inmutable/i);
    await expect(b.pool.query("UPDATE cont_monedas_empresa SET creado_por=1 WHERE id=?", [v.id])).rejects.toThrow(/inmutable/i);
    await expect(b.pool.query("UPDATE cont_monedas_empresa SET vigente_hasta='2026-02-01' WHERE id=?", [v.id])).rejects.toThrow(/inmutable|ck_moneda_emp_vig/i);   // hasta < desde: CHECK/trigger
    await rechaza(definirMonedaEmpresa(1, 92, CA, { codigo: "CAD", nombre: "x", vigenteDesde: "2027-01-01" }), /AUDITORIA_INCONSISTENTE/);          // usuario ≠ sesión
    await rechaza(definirMonedaEmpresa(1, 91, CA, { codigo: "CAD", nombre: "Dólar canadiense", vigenteDesde: "2026-03-01" }), /SOLAPADA/);        // reintento idéntico
    expect((await q("SELECT COUNT(*) n FROM cont_monedas_empresa WHERE codigo='CAD'"))[0].n).toBe(1);
    for (const f of ["2026-13-01", "2026-02-30", "", "01/03/2026", null, 20260301]) await rechaza(definirMonedaEmpresa(1, 91, CA, { codigo: "CAD", nombre: "x", vigenteDesde: f }), /FECHA_INVALIDA/);
    await rechaza(definirMonedaEmpresa(1, 91, CA, { codigo: "CAD", nombre: "x", vigenteDesde: "2028-01-01", vigenteHasta: "2027-01-01" }), /VIGENCIA_INVALIDA/);
    expect((await historialMonedasEmpresa(1, CA)).filter(h => h.referencia === "CAD").every(h => h.usuarioId === 91)).toBe(true);
  });

  it("B10: concurrencia — 16 altas simultáneas con vigencias que se solapan dejan EXACTAMENTE una; monedas distintas y vigencias disjuntas conviven", async () => {
    const solapadas = await Promise.allSettled(Array.from({ length: 16 }, (_, i) => definirMonedaEmpresa(1, 91, CA, { codigo: "JPY", nombre: `Yen ${i}`, decimales: 0, vigenteDesde: `2026-0${(i % 4) + 1}-01`, vigenteHasta: "2026-12-31" })));
    expect(solapadas.filter(r => r.status === "fulfilled").length).toBe(1);
    for (const r of solapadas) if (r.status === "rejected") expect(String((r.reason as { codigo?: string }).codigo ?? r.reason)).toMatch(/SOLAPADA|VIGENCIA/);
    expect((await q("SELECT COUNT(*) n FROM cont_monedas_empresa WHERE codigo='JPY'"))[0].n).toBe(1);
    const distintas = await Promise.allSettled(["AUD", "CHF", "MXN", "BRL", "CLP", "COP"].map(c => definirMonedaEmpresa(1, 91, CA, { codigo: c, nombre: c, vigenteDesde: "2026-01-01" })));
    expect(distintas.every(r => r.status === "fulfilled")).toBe(true);
    // la MISMA moneda con versiones disjuntas creadas a la vez: todas caben si no se solapan
    const disjuntas = await Promise.allSettled([["2026-01-01", "2026-03-31"], ["2026-04-01", "2026-06-30"], ["2026-07-01", "2026-09-30"], ["2026-10-01", "2026-12-31"]].map(([d, h]) => definirMonedaEmpresa(1, 91, CA, { codigo: "PEN", nombre: "Sol", vigenteDesde: d, vigenteHasta: h })));
    expect(disjuntas.every(r => r.status === "fulfilled")).toBe(true);
    const pen = await listarMonedasEmpresa(1, CA, { todas: true });
    const v = pen.filter(x => x.codigo === "PEN").map(x => [x.vigenteDesde, x.vigenteHasta]); expect(v.length).toBe(4);
    for (let i = 1; i < v.length; i++) expect(String(v[i][0]) > String(v[i - 1][1])).toBe(true);
    // aperturas simultáneas de nuevas versiones abiertas de la misma moneda: una sola gana, la anterior se cierra una sola vez
    await definirMonedaEmpresa(1, 91, CA, { codigo: "NIO", nombre: "Córdoba", vigenteDesde: "2026-01-01" });
    const abiertas = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => definirMonedaEmpresa(1, 91, CA, { codigo: "NIO", nombre: `Córdoba ${i}`, vigenteDesde: `2026-0${i + 2}-01` })));
    expect(abiertas.filter(r => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const nio = (await listarMonedasEmpresa(1, CA, { todas: true })).filter(x => x.codigo === "NIO");
    expect(nio.filter(x => x.vigenteHasta === null).length).toBe(1);                                  // una sola versión abierta
    for (let i = 1; i < nio.length; i++) expect(String(nio[i - 1].vigenteHasta) < String(nio[i].vigenteDesde)).toBe(true);   // sin solapes
    // lecturas concurrentes con sesiones distintas: el mismo resultado; otra empresa, nada
    const lect = await Promise.all(Array.from({ length: 10 }, () => listarMonedasEmpresa(1, CA, { fecha: "2026-06-30" })));
    expect(new Set(lect.map(x => JSON.stringify(x))).size).toBe(1);
    expect((await listarMonedasEmpresa(2, CO, { fecha: "2026-06-30" })).some(x => ["JPY", "NIO", "PEN"].includes(x.codigo))).toBe(false);
  });

  it("ACTUALIZACIÓN: sobre una base con el esquema anterior y datos, la migración es idempotente y no altera ni una fila existente", async () => {
    const nombre = `cons_${randomBytes(8).toString("hex")}`;
    const admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    try {
      await admin.query(`CREATE DATABASE ${nombre} CHARACTER SET utf8mb4`); await admin.query(`USE ${nombre}`);
      await admin.query(readFileSync("sql/lab-2026-12-monedas-migrate.sql", "utf8"));
      await admin.query("INSERT INTO cont_monedas (empresa_id,entidad_id,codigo,nombre,decimales,activa,creado_por) VALUES (1,10,'GTQ','Quetzal',2,1,91),(1,10,'USD','Dólar',2,1,91),(1,11,'GTQ','Quetzal',2,1,91)");
      await admin.query("INSERT INTO cont_moneda_config (empresa_id,entidad_id,moneda_funcional,moneda_operativa,actualizado_por) VALUES (1,10,'GTQ','GTQ',91)");
      await admin.query("INSERT INTO cont_tipos_cambio (empresa_id,entidad_id,moneda_origen,moneda_destino,fecha,version,tasa,tipo_fuente,fuente,creado_por) VALUES (1,10,'USD','GTQ','2026-12-01',1,7.8,'SINTETICO','prueba',91)");
      const h = async () => createHash("sha256").update(JSON.stringify(await Promise.all(["cont_monedas", "cont_moneda_config", "cont_tipos_cambio"].map(async t => (await admin.query(`SELECT * FROM ${t} ORDER BY 1,2,3`))[0])))).digest("hex");
      const antes = await h();
      const sql = readFileSync("sql/lab-2026-12-monedas-vigencia-migrate.sql", "utf8");
      await admin.query(sql); await admin.query(sql);   // dos aplicaciones: idempotente
      expect(await h()).toBe(antes);
      expect((await admin.query("SELECT COUNT(*) n FROM cont_monedas_empresa"))[0]).toEqual([{ n: 0 }]);   // no se infiere el catálogo de empresa a partir de las entidades
      expect((await admin.query("SELECT COUNT(*) n FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND trigger_name LIKE 'trg_mon_emp%'"))[0]).toEqual([{ n: 5 }]);
      // rollback de laboratorio: retira lo nuevo y deja lo anterior intacto
      await admin.query(readFileSync("sql/lab-2026-12-monedas-vigencia-rollback.sql", "utf8"));
      expect(await h()).toBe(antes);
      expect((await admin.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name LIKE 'cont_moneda%empresa%'"))[0]).toEqual([{ n: 0 }]);
    } finally { if (/^cons_[a-f0-9]{16}$/.test(nombre)) await admin.query(`DROP DATABASE IF EXISTS ${nombre}`); await admin.end(); }
  }, 120000);
});
