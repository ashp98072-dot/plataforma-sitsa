import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inventarioFuente, previsualizar, importarLote, conciliarLote, revertirLote, rechazosDelLote, consultarLote, listarLotes, csvRechazos, camposDeFormato } from "./importador";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `mig_sint_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const CA = { entidadId: 10, usuarioId: 91, admin: false }, CB = { entidadId: 11, usuarioId: 91, admin: false }, CO = { entidadId: 20, usuarioId: 91, admin: false };
const U = { id: 91 }, U2 = { id: 92 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message ?? ""); expect(m).toMatch(re); };
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
const estado = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), des: JSON.stringify(await q("SELECT id,estado,version FROM tes_desembolsos ORDER BY id")), num: JSON.stringify(await q("SELECT id,estado FROM tes_cheque_numeros ORDER BY id")), vs: Number((await q("SELECT voucher_siguiente v FROM tes_politica_entidad WHERE entidad_id=10"))[0]?.v ?? 0) });

describe.skipIf(!habilitado)("Migración sintética (MIL-ACEL-08 §8) / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(50) NULL, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id, username) VALUES (91,'u91'),(92,'u92'),(93,'u93');
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,91),(1,92),(1,93),(2,91);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (10,1,'A','Entidad A',1),(11,1,'B','Entidad B',1),(20,2,'X','Otra empresa',1);
      INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES
        (1,10,'1101','Banco A (sintética)','Activo'),(1,10,'1105','Banco en tránsito A (sintética)','Activo'),(1,10,'2101','Proveedores A (sintética)','Pasivo'),
        (1,11,'1101','Banco B','Activo'),(1,11,'1105','Tránsito B','Activo'),(1,11,'2101','Proveedores B','Pasivo'),
        (2,20,'1101','Banco X','Activo'),(2,20,'1105','Tránsito X','Activo'),(2,20,'2101','Proveedores X','Pasivo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
      CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,10,'2026-11-01','2026-11-30','CERRADO'),(1,10,'2026-12-01','2026-12-31','ABIERTO');
      INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,10,'ACTIVO',NOW());`);
    await state.pool.query(`CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;`);
    for (const f of ["lab-2026-12-motor-contable-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("CREATE TABLE centros_costo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activo TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO centros_costo (empresa_id,codigo,nombre) VALUES (1,'RH-1','Operaciones RRHH'),(2,'RH-X','Otra empresa')");
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-migracion-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^mig_sint_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const SIN = { entidadId: 10, usuarioId: 93, admin: false };
  const MAPA_C = { codigo: "COD", nombre: "DESCRIPCION", tipo: "CLASE" }, TIPOS = { A: "Activo", P: "Pasivo", I: "Ingreso", G: "Gasto" };
  const CUENTAS = "COD,DESCRIPCION,CLASE\n5001,Caja sintética,A\n5002,\"Proveedores, sintéticos\",P\n5003,Ventas sintéticas,I\n5004,Gastos sintéticos,G\n5002,Repetida,P\n5005,Tipo raro,Z\n,,A\n1101,Ya existente,A\n";
  const mapaP = { documento: "DOC", fecha: "FECHA", cuenta: "CTA", debe: "DEBE", haber: "HABER", glosa: "GLOSA" };
  const PARTIDAS = "DOC;FECHA;CTA;DEBE;HABER;GLOSA\nP1;2026-12-05;5001;100.00;0;Cobro\nP1;2026-12-05;5003;0;100.00;Venta\nP2;2026-12-06;5004;40.50;0;Gasto\nP2;2026-12-06;5001;0;40.50;Pago\nP3;2026-12-07;5001;10;0;Descuadrada\nP3;2026-12-07;5003;0;9.99;x\nP4;2026-12-08;9999;5;0;Cuenta inexistente\nP4;2026-12-08;5001;0;5;x\nP5;2026-13-01;5001;1;0;fecha mala\nP5;2026-13-01;5003;0;1;x\nP6;2026-11-20;5001;7;0;Período cerrado\nP6;2026-11-20;5003;0;7;x\nP7;2026-12-09;5001;abc;0;importe malo\nP7;2026-12-09;5003;0;1;x\nP8;2026-12-10;5001;3;3;ambos\nP8;2026-12-10;5003;0;0;x\n";
  let lc: number, lp: number;
  const n = (t: string, w = "1=1") => conteo(t, w);

  it("inventario de la fuente: columnas, filas, huella y filas de ancho irregular; rechaza encabezados inválidos, comillas abiertas y delimitadores raros", () => {
    const inv = inventarioFuente(CUENTAS);
    expect(inv).toMatchObject({ columnas: ["COD", "DESCRIPCION", "CLASE"], filas: 8 });
    expect(inv.huella).toMatch(/^[a-f0-9]{64}$/); expect(inventarioFuente(CUENTAS).huella).toBe(inv.huella);
    expect(inventarioFuente(CUENTAS + "x\n").huella).not.toBe(inv.huella);
    expect(inventarioFuente("a,b\n1,2,3\n4\n").anchosIrregulares).toEqual([2, 3]);
    expect(() => inventarioFuente("a,a\n1,2")).toThrow(/Encabezado/);
    expect(() => inventarioFuente("a,\n1,2")).toThrow(/Encabezado/);
    expect(() => inventarioFuente('a,b\n"1,2')).toThrow(/Comillas/);
    expect(() => inventarioFuente("", ",")).toThrow(/vacío/);
    expect(() => inventarioFuente("a,b\n1,2", "#")).toThrow(/Delimitador/);
    expect(inventarioFuente("\uFEFFa;b\r\n1;2\r\n", ";").columnas).toEqual(["a", "b"]);
  });

  it("mapeo: columnas inexistentes, campos faltantes o desconocidos y tipos destino fuera del catálogo se rechazan antes de escribir", async () => {
    await rechaza(previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: { codigo: "COD", nombre: "NOPE", tipo: "CLASE" } }), /COLUMNA_INEXISTENTE/);
    await rechaza(previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: { codigo: "COD", nombre: "DESCRIPCION" } }), /MAPEO_INCOMPLETO/);
    await rechaza(previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: { ...MAPA_C, extra: "COD" } }), /MAPEO_INVALIDO/);
    await rechaza(previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C, mapaTipos: { A: "Inventado" } }), /MAPEO_INVALIDO/);
    await rechaza(previsualizar(1, 91, CA, { formato: "MILENIUM-REAL" as never, texto: CUENTAS, mapeo: MAPA_C }), /FORMATO_INVALIDO/);
    expect(await n("cont_mig_lotes")).toBe(0);
  });

  it("previsualización de cuentas: aceptadas, duplicada de destino, repetida en archivo, tipo sin equivalencia y fila vacía; NO escribe en el catálogo", async () => {
    const antes = await n("cont_cuentas");
    const p = await previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C, mapaTipos: TIPOS });
    lc = p.loteId;
    expect(p).toMatchObject({ estado: "PREVISUALIZADO", totalFilas: 8, aceptados: 4, rechazados: 3, duplicados: 1, repetido: false });
    expect(await n("cont_cuentas")).toBe(antes);
    const rj = await rechazosDelLote(1, CA, lc);
    expect(rj.map(r => `${r.clave}:${r.estado}`).sort()).toEqual(["1101:DUPLICADO", "5002:RECHAZADO", "5005:RECHAZADO", "fila 8:RECHAZADO"].sort().map(x => x.replace("fila 8", "fila 8")).sort());
    expect(rj.find(r => r.clave === "5005")!.motivo).toMatch(/sin equivalencia/);
    const otra = await previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C, mapaTipos: TIPOS });
    expect(otra).toMatchObject({ loteId: lc, repetido: true });                                                      // misma fuente+mapeo ⇒ mismo lote
    expect(await n("cont_mig_lotes")).toBe(1);
  });

  it("importación de cuentas idempotente y conciliada; repetir no duplica; las partidas piden cuentas ya importadas", async () => {
    expect(await importarLote(1, 91, CA, lc)).toMatchObject({ repetido: false, conciliacion: { conciliado: true, esperado: { registros: 4 }, enDestino: { registros: 4 } } });
    expect(await importarLote(1, 91, CA, lc)).toMatchObject({ repetido: true });
    expect(await importarLote(1, 91, CA, lc)).toMatchObject({ repetido: true });
    expect(await n("cont_cuentas", "empresa_id=1 AND entidad_id=10 AND codigo LIKE '500%'")).toBe(4);
    expect(await n("cont_cuentas", "entidad_id=11 AND codigo LIKE '500%'")).toBe(0);                                 // otra entidad intacta
    expect((await consultarLote(1, CA, lc)).estado).toBe("IMPORTADO");
    expect(await conciliarLote(1, CA, lc)).toMatchObject({ conciliado: true });
    const otraVez = await previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C, mapaTipos: TIPOS });
    expect(otraVez.repetido).toBe(true);
  });

  it("partidas: cuadre, cuenta inexistente, fecha/importe inválidos, ambos lados y período cerrado se RECHAZAN con motivo; las válidas se importan en Borrador, conciliadas e idempotentes", async () => {
    const p = await previsualizar(1, 91, CA, { formato: "SINT-PARTIDAS-1", texto: PARTIDAS, delimitador: ";", mapeo: mapaP });
    expect(p).toMatchObject({ aceptados: 2, rechazados: 6, duplicados: 0 });
    const rj = Object.fromEntries((await rechazosDelLote(1, CA, p.loteId)).map(r => [r.clave, r.motivo]));
    expect(rj.P3).toMatch(/no cuadra: debe 10.00 ≠ haber 9.99/); expect(rj.P4).toMatch(/no existe/); expect(rj.P5).toMatch(/Fecha inválida/); expect(rj.P6).toMatch(/período contable cerrado/); expect(rj.P7).toMatch(/importe inválido/); expect(rj.P8).toMatch(/debe O en el haber/);
    expect(await n("cont_asientos", "numero LIKE 'MIG-%'")).toBe(0);                                                // la previsualización no escribe
    const r = await importarLote(1, 91, CA, p.loteId);
    expect(r.conciliacion).toMatchObject({ conciliado: true, esperado: { registros: 2, debe: "140.50", haber: "140.50" }, enDestino: { registros: 2, debe: "140.50", haber: "140.50" }, rechazadosOmitidos: 6 });
    expect((await q("SELECT numero, estado FROM cont_asientos WHERE numero LIKE 'MIG-%' ORDER BY numero")).map(x => `${x.numero}:${x.estado}`)).toEqual(["MIG-P1:Borrador", "MIG-P2:Borrador"]);
    expect(await n("cont_eventos")).toBe(0);                                                                       // no se contabiliza ni se generan eventos
    expect((await importarLote(1, 91, CA, p.loteId)).repetido).toBe(true);
    expect(await n("cont_asientos", "numero LIKE 'MIG-%'")).toBe(2);
    lp = p.loteId;
  });

  it("duplicados: una fuente nueva que repite partidas ya importadas las marca DUPLICADO y solo importa las nuevas", async () => {
    const texto = PARTIDAS + "P9;2026-12-11;5001;1;0;n\nP9;2026-12-11;5003;0;1;n\n";
    const dup = await previsualizar(1, 91, CA, { formato: "SINT-PARTIDAS-1", texto, delimitador: ";", mapeo: mapaP });
    expect(dup).toMatchObject({ aceptados: 1, duplicados: 2, repetido: false });                                   // P1 y P2 ya existen
    await importarLote(1, 91, CA, dup.loteId);
    expect(await n("cont_asientos", "numero LIKE 'MIG-%'")).toBe(3);
    await revertirLote(1, 91, CA, dup.loteId);
    expect(await n("cont_asientos", "numero LIKE 'MIG-%'")).toBe(2);
  });

  it("reversión controlada: las cuentas con movimientos no se revierten; las partidas en Borrador sí (todo o nada); luego las cuentas; la fuente se puede cargar de nuevo", async () => {
    await rechaza(revertirLote(1, 91, CA, lc), /REVERSION_BLOQUEADA/);
    expect(await n("cont_cuentas", "codigo LIKE '500%'")).toBe(4);
    const [a] = await q("SELECT id FROM cont_asientos WHERE numero='MIG-P1'");
    await state.pool!.query("UPDATE cont_asientos SET estado='Registrado' WHERE id=?", [a.id]);
    await rechaza(revertirLote(1, 91, CA, lp), /REVERSION_BLOQUEADA/);
    expect(await n("cont_asientos", "numero LIKE 'MIG-%'")).toBe(2);                                              // nada se borró a medias
    await state.pool!.query("UPDATE cont_asientos SET estado='Borrador' WHERE id=?", [a.id]);
    expect(await revertirLote(1, 91, CA, lp)).toMatchObject({ eliminados: 2, repetido: false });
    expect(await revertirLote(1, 91, CA, lp)).toMatchObject({ repetido: true });
    expect(await n("cont_asientos", "numero LIKE 'MIG-%'")).toBe(0); expect(await n("cont_asiento_detalle")).toBe(0);
    expect(await revertirLote(1, 91, CA, lc)).toMatchObject({ eliminados: 4 });
    expect(await n("cont_cuentas", "codigo LIKE '500%'")).toBe(0);
    expect((await consultarLote(1, CA, lc)).estado).toBe("REVERTIDO");
    expect(await n("cont_mig_registros", `lote_id=${lc}`)).toBe(8);                                                // la trazabilidad se conserva
    await rechaza(importarLote(1, 91, CA, lc), /LOTE_REVERTIDO/);
    const de_nuevo = await previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C, mapaTipos: TIPOS });
    expect(de_nuevo).toMatchObject({ repetido: false, aceptados: 4 }); expect(de_nuevo.loteId).not.toBe(lc);
  });

  it("aislamiento y autorización: otra entidad no ve el lote; sin asignación fiscal → 403 en todo; el destino cambiado exige previsualizar de nuevo", async () => {
    const L = (await q("SELECT MAX(id) id FROM cont_mig_lotes"))[0].id as number;
    await rechaza(consultarLote(1, CB, L), /LOTE_NO_ENCONTRADO/); await rechaza(importarLote(1, 91, CB, L), /LOTE_NO_ENCONTRADO/); await rechaza(revertirLote(1, 91, CB, L), /LOTE_NO_ENCONTRADO/);
    await rechaza(previsualizar(1, 93, SIN, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C }), /autorizaci/i);
    await rechaza(consultarLote(1, SIN, L), /SIN_AUTORIZACION_FISCAL/); await rechaza(rechazosDelLote(1, SIN, L), /SIN_AUTORIZACION_FISCAL/); await rechaza(conciliarLote(1, SIN, L), /SIN_AUTORIZACION_FISCAL/);
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'5001','Ganó de mano','Activo')");
    await rechaza(importarLote(1, 91, CA, L), /LOTE_DESACTUALIZADO/);
    expect(await n("cont_cuentas", "codigo='5002'")).toBe(0);
  });

  it("concurrencia: 6 importaciones simultáneas del mismo lote escriben UNA sola vez, sin deadlock", async () => {
    await state.pool!.query("DELETE FROM cont_cuentas WHERE codigo='5001'");
    const p = await previsualizar(1, 91, CA, { formato: "SINT-CUENTAS-1", texto: CUENTAS, mapeo: MAPA_C, mapaTipos: TIPOS });
    const rs = await Promise.all(Array.from({ length: 6 }, () => importarLote(1, 91, CA, p.loteId).then(x => x, e => e)));
    for (const r of rs) expect((r as { code?: string }).code ?? "", String(r)).not.toBe("ER_LOCK_DEADLOCK");
    expect(rs.filter(r => "repetido" in (r as object) && (r as { repetido: boolean }).repetido === false).length).toBe(1);
    expect(await n("cont_cuentas", "codigo LIKE '500%'")).toBe(4);
  });

  it("MIL-ACEL-09: autorización separada (gestionar prepara, aprobar importa/revierte), historial, totales de control, trazabilidad y CSV de errores sin inyección", async () => {
    await state.pool!.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,92,1,91,1,1,0)");
    const CG = { entidadId: 10, usuarioId: 92, admin: false };
    const texto = "COD,DESCRIPCION,CLASE\n=6001,Fórmula,A\n6002,Válida,A\n6002,Repetida,A\n";
    const p = await previsualizar(1, 92, CG, { formato: "SINT-CUENTAS-1", texto, mapeo: MAPA_C, mapaTipos: TIPOS, nombreOrigen: "fuente-sintetica.csv" });
    expect(p).toMatchObject({ aceptados: 1, rechazados: 2, repetido: false });
    await rechaza(importarLote(1, 92, CG, p.loteId), /SIN_AUTORIZACION|autorizaci|aprob/i);
    await rechaza(revertirLote(1, 92, CG, p.loteId), /SIN_AUTORIZACION|autorizaci|aprob/i);
    expect(await n("cont_cuentas", "codigo='6002'")).toBe(0);
    expect((await consultarLote(1, CG, p.loteId)).estado).toBe("PREVISUALIZADO");
    expect(await previsualizar(1, 92, CG, { formato: "SINT-CUENTAS-1", texto, mapeo: MAPA_C, mapaTipos: TIPOS })).toMatchObject({ loteId: p.loteId, repetido: true });
    expect(await importarLote(1, 91, CA, p.loteId)).toMatchObject({ repetido: false });
    expect(await importarLote(1, 91, CA, p.loteId)).toMatchObject({ repetido: true });
    const d = await consultarLote(1, CG, p.loteId);
    expect(d).toMatchObject({ estado: "IMPORTADO", nombreOrigen: "fuente-sintetica.csv", control: { registros: 1 }, trazabilidad: { creadoPor: 92, importadoPor: 91, revertidoPor: null } });
    expect(d.conciliacion?.conciliado).toBe(true);
    expect(d.origen.columnas).toEqual(["COD", "DESCRIPCION", "CLASE"]);
    const h = await listarLotes(1, CA);
    expect(h[0]).toMatchObject({ loteId: p.loteId, estado: "IMPORTADO", rechazados: 2 });
    expect(h.length).toBeGreaterThan(3);
    expect(await listarLotes(1, CB)).toEqual([]);
    await rechaza(listarLotes(1, SIN), /SIN_AUTORIZACION_FISCAL/);
    const csv = csvRechazos(p.loteId, await rechazosDelLote(1, CG, p.loteId));
    expect(csv).toMatch(/^# Rechazos/); expect(csv).toContain("'=6001"); expect(csv).toContain("Código repetido");
    expect(camposDeFormato("SINT-PARTIDAS-1").obligatorios).toContain("documento");
    expect(await revertirLote(1, 91, CA, p.loteId)).toMatchObject({ eliminados: 1 });
    expect((await consultarLote(1, CG, p.loteId)).trazabilidad).toMatchObject({ revertidoPor: 91 });
  });
});
