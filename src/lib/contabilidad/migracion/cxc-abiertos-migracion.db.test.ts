import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { importarNeutro, previsualizarNeutro, revertirNeutro, type OpcionesNeutro } from "./motor-neutro";
import { PUERTOS, conciliarAuxiliarApertura, listarPreparados, promover, revertirPromocionCxcAbiertos, type Puertos } from "./promocion";
import { tablaDesdeCsv } from "./adaptadores";
import type { FormatoNeutro } from "./formatos-neutros";

vi.mock("@/lib/contabilidad/reportes/estados-lab", () => ({ exigirLab: async () => {} }));   // la guarda de laboratorio exige el perfil de CI (11.8.9, usuario y base fijos); su propia prueba la cubre aparte
const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `mig_cxca_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Cartera abierta CxC en el motor neutral con el puerto propietario de Codex (MIL-ACEL-20 P1) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-migracion-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-migracion-neutra-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1),(1,10,93,1,92,1,1,0),(1,11,93,1,92,1,1,0)");
    await state.pool.query("CREATE TABLE clientes (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, nombre VARCHAR(150) NOT NULL, estado VARCHAR(12) NOT NULL DEFAULT 'Activo', UNIQUE KEY uq_cli (empresa_id, codigo)) ENGINE=InnoDB");
    await state.pool.query(readFileSync("sql/mil-cxc-abiertos-neutros-lab.sql", "utf8"));
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^mig_cxca_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const CC = { entidadId: 10, usuarioId: 93, admin: false };   // gestiona pero NO aprueba
  const FUENTES: Partial<Record<FormatoNeutro, string>> = {
    "NEUTRO-CUENTAS-1": "codigo,nombre,tipo,codigo_padre,imputable\n1,ACTIVO,Activo,,N\n130101,Clientes,Activo,1,S\n2,PASIVO,Pasivo,,N\n210101,Capital sintético,Pasivo,2,S\n",
    "NEUTRO-SALDOS-CONTABLES-1": "cuenta,fecha_corte,saldo_deudor,saldo_acreedor\n130101,2026-12-31,1750.10,\n210101,2026-12-31,,1750.10\n",
    "NEUTRO-CLIENTES-1": "codigo,nombre,nit,estado\nC001,Cliente uno,1234567,ACTIVO\nC002,Cliente dos,CF,ACTIVO\n",
    "NEUTRO-CXC-ABIERTOS-1": "cliente,documento,fecha,vencimiento,saldo,moneda\nC001,F-200,2026-11-15,2026-12-15,500.00,GTQ\nC002,F-201,2026-11-20,2026-12-20,\"1,250.10\",GTQ\n",
  };
  const lotes: Record<string, number> = {};
  const importar = async (f: FormatoNeutro, a = CA, texto = FUENTES[f]!) => { const p = await previsualizarNeutro(1, 91, a, { formato: f, tabla: tablaDesdeCsv(texto), nombreOrigen: `s-${f}.csv` } as OpcionesNeutro); expect(p.rechazados, f).toBe(0); await importarNeutro(1, 91, a, p.loteId); lotes[`${a.entidadId}:${f}`] = p.loteId; return p.loteId; };
  // Cliente: el escritor de clientes es de CxC; aquí solo se materializa en la tabla mínima del arnés. CxC abiertos usa el puerto REAL de Codex.
  const puertos: Puertos = { ...PUERTOS, crearCliente: async (e, d) => { await state.pool!.query("INSERT INTO clientes (empresa_id, codigo, nombre) VALUES (?,?,?)", [e, d.codigo, d.nombre]); } };
  const filasCxc = () => q("SELECT entidad_id, documento, saldo, estado, identidad_migracion FROM cxc_abiertos_neutros_lab ORDER BY entidad_id, documento");
  const asientos = () => conteo("cont_asientos");
  const flags = async (e = 10) => JSON.stringify(await q("SELECT clave, promovido FROM cont_mig_preparados_lab WHERE entidad_id=? AND clase='CXC_ABIERTO' ORDER BY clave", [e]));

  it("preparación en DOS entidades: cuentas, apertura y clientes (A y B); el archivo de CxC con filas inválidas se previsualiza, rechaza y NO escribe cartera ni asientos", async () => {
    await importar("NEUTRO-CUENTAS-1"); await importar("NEUTRO-SALDOS-CONTABLES-1");
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) SELECT 1,10,id,'CLIENTES' FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo='130101'");
    await importar("NEUTRO-CLIENTES-1"); await importar("NEUTRO-CLIENTES-1", CB);
    const base = await asientos();
    const mala = "cliente,documento,fecha,vencimiento,saldo,moneda\nC001,F-200,2026-11-15,2026-12-15,500.00,GTQ\nC002,F-201,2026-11-20,2026-12-20,1250.10,GTQ\nC002,F-202,2026-11-25,,5,GTQ\nC999,F-1,2026-11-25,2026-12-25,5,GTQ\nC001,F-203,2026-11-26,2026-12-26,0,GTQ\nC001,F-204,2026-11-26,2026-11-01,5,GTQ\nC001,F-200,2026-11-15,2026-12-15,500.00,GTQ\nC001,F-206,2026-11-26,2026-12-26,10,USD\n";
    const p = await previsualizarNeutro(1, 91, CA, { formato: "NEUTRO-CXC-ABIERTOS-1", tabla: tablaDesdeCsv(mala), nombreOrigen: "mala.csv" } as OpcionesNeutro);
    expect({ ac: p.aceptados, re: p.rechazados, du: p.duplicados }).toEqual({ ac: 2, re: 6, du: 0 });
    expect(await conteo("cont_mig_preparados_lab", "clase='CXC_ABIERTO'")).toBe(0);   // la previsualización no escribe
    await importar("NEUTRO-CXC-ABIERTOS-1");   // el archivo válido
    expect(await conteo("cont_mig_preparados_lab", "entidad_id=10 AND clase='CXC_ABIERTO' AND promovido=0")).toBe(2);
    expect(await conteo("cxc_abiertos_neutros_lab")).toBe(0); expect(await asientos()).toBe(base);   // ausencia de asientos y de cartera
    expect(await listarPreparados(1, CB, "CXC_ABIERTO")).toEqual([]);   // aislado por entidad
    expect((await listarPreparados(1, CA, "CXC_ABIERTO")).map(x => x.clave)).toEqual(["C001|F-200", "C002|F-201"]);
    expect((await listarPreparados(1, CA, "CXC_ABIERTO"))[0].promovible).toBe(true);
  });

  it("dependencia y autorización: sin clientes promovidos el puerto rechaza TODO el lote; sin autorizo o sin B1 «aprobación» no se escribe", async () => {
    const antes = await flags();
    await rechaza(promover(1, "u91", CA, "CXC_ABIERTO", {}, puertos), /AUTORIZACION_EXPLICITA|autorizaci/);
    await rechaza(promover(1, "u93", CC, "CXC_ABIERTO", { autorizo: true }, puertos), /SIN_AUTORIZACION|autorizaci/i);
    await rechaza(promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos), /PROMOCION_RECHAZADA[\s\S]*CLIENTE_NO_ACREDITADO|Cliente preparado y promovido no acreditado/);
    expect(await flags()).toBe(antes); expect(await conteo("cxc_abiertos_neutros_lab")).toBe(0);
    await rechaza(revertirNeutro(1, 91, CA, lotes["10:NEUTRO-CLIENTES-1"]), /dependen|REVERSION_BLOQUEADA/i);   // el lote de clientes tiene documentos preparados que dependen de él
  });

  it("promoción con el puerto propietario: documentos exactos, atómica, idempotente, sin asientos; la otra entidad con el MISMO cliente y documento es independiente", async () => {
    await promover(1, "u91", CA, "CLIENTE", { autorizo: true }, puertos); await promover(1, "u91", CB, "CLIENTE", { autorizo: true }, puertos);
    const base = await asientos(), aud0 = await conteo("auditoria", "accion='cxc_promover_abierto_lab'");
    const r = await promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos);
    expect(r).toMatchObject({ promovidos: 2, yaExistian: 0, repetido: false });
    expect(await filasCxc()).toEqual([expect.objectContaining({ entidad_id: 10, documento: "F-200", saldo: "500.00", estado: "VIGENTE", identidad_migracion: "CXCA:C001|F-200" }), expect.objectContaining({ entidad_id: 10, documento: "F-201", saldo: "1250.10", estado: "VIGENTE" })]);
    expect(await conteo("auditoria", "accion='cxc_promover_abierto_lab'")).toBe(aud0 + 2);
    expect(await asientos()).toBe(base);
    expect((await promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos)).repetido).toBe(true);   // nada pendiente
    expect(await conteo("cxc_abiertos_neutros_lab")).toBe(2);
    // entidad B: mismo cliente C001 y mismo documento F-200, importe distinto
    await importar("NEUTRO-CXC-ABIERTOS-1", CB, "cliente,documento,fecha,vencimiento,saldo,moneda\nC001,F-200,2026-11-15,2026-12-15,75.00,GTQ\n");
    expect((await promover(1, "u91", CB, "CXC_ABIERTO", { autorizo: true }, puertos)).promovidos).toBe(1);
    expect((await filasCxc()).map(x => `${x.entidad_id}:${x.documento}:${x.saldo}`)).toEqual(["10:F-200:500.00", "10:F-201:1250.10", "11:F-200:75.00"]);
    await rechaza(revertirNeutro(1, 91, CA, lotes["10:NEUTRO-CXC-ABIERTOS-1"]), /promov|REVERSION_BLOQUEADA/i);
  });

  it("reintento idéntico idempotente; duplicado INCOMPATIBLE y cliente inexistente/inactivo abortan el lote completo (rollback) sin dejar marcas ni filas", async () => {
    // Reintento idéntico: simula una promoción interrumpida tras escribir en CxC (marcas perdidas)
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET promovido=0 WHERE entidad_id=10 AND clase='CXC_ABIERTO'");
    expect(await promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos)).toMatchObject({ promovidos: 0, yaExistian: 2 });
    expect(await conteo("cxc_abiertos_neutros_lab")).toBe(3);
    // Duplicado incompatible: el segundo documento preparado cambia de importe después de promovido
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET promovido=0, monto=999.99 WHERE entidad_id=10 AND clase='CXC_ABIERTO' AND clave='C002|F-201'; UPDATE cont_mig_preparados_lab SET promovido=0 WHERE entidad_id=10 AND clave='C001|F-200'");
    const antes = await filasCxc(), asi = await asientos();
    await rechaza(promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos), /PROMOCION_RECHAZADA[\s\S]*DUPLICADO_INCOMPATIBLE|incompatible/i);
    expect(await flags()).toBe(JSON.stringify([{ clave: "C001|F-200", promovido: 0 }, { clave: "C002|F-201", promovido: 0 }]));   // ninguna marca quedó a medias
    expect(await filasCxc()).toEqual(antes); expect(await asientos()).toBe(asi);
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET monto=1250.10 WHERE entidad_id=10 AND clave='C002|F-201'");
    // Cliente inactivo / inexistente en la empresa
    await state.pool!.query("UPDATE clientes SET estado='Inactivo' WHERE empresa_id=1 AND codigo='C002'");
    await rechaza(promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos), /CLIENTE_NO_ACREDITADO|no disponible/i);
    expect(await filasCxc()).toEqual(antes);
    await state.pool!.query("UPDATE clientes SET estado='Activo' WHERE empresa_id=1 AND codigo='C002'; UPDATE clientes SET codigo='C001-X' WHERE codigo='C001' AND empresa_id=1");
    await rechaza(promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos), /CLIENTE_NO_ACREDITADO|no disponible/i);
    await state.pool!.query("UPDATE clientes SET codigo='C001' WHERE codigo='C001-X' AND empresa_id=1");
    expect(await flags()).toBe(JSON.stringify([{ clave: "C001|F-200", promovido: 0 }, { clave: "C002|F-201", promovido: 0 }]));
    expect(await promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos)).toMatchObject({ promovidos: 0, yaExistian: 2 });   // ahora sí: idénticos
    expect(await flags()).toBe(JSON.stringify([{ clave: "C001|F-200", promovido: 1 }, { clave: "C002|F-201", promovido: 1 }]));
  });

  it("conciliación con la apertura: los documentos abiertos cuadran contra el saldo de CLIENTES del Mayor de apertura; la diferencia se informa sin ajustar; sin apertura no cuadra", async () => {
    const asi = await asientos();
    const r = await conciliarAuxiliarApertura(1, CA, "2026-12-31");
    expect(r.cxc).toMatchObject({ cuentaRol: "130101", auxiliar: "1750.10", apertura: "1750.10", diferencia: "0.00", cuadra: true, hayDocumentos: true });
    expect(r.aperturaDisponible).toBe(true);
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET monto=1000.10 WHERE entidad_id=10 AND clave='C002|F-201'");
    const d = await conciliarAuxiliarApertura(1, CA, "2026-12-31"); expect(d.cxc).toMatchObject({ diferencia: "-250.00", cuadra: false }); expect(d.cuadra).toBe(false);
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET monto=1250.10 WHERE entidad_id=10 AND clave='C002|F-201'");
    const b = await conciliarAuxiliarApertura(1, CB, "2026-12-31"); expect(b.aperturaDisponible).toBe(false); expect(b.cxc.cuadra).toBe(false); expect(b.cuadra).toBe(false);
    expect(await asientos()).toBe(asi);   // conciliar nunca asienta ni ajusta
  });

  it("reversión controlada con el escritor propietario: exige autorización y motivo; deja evidencia REVERTIDO, desmarca y habilita revertir el lote; no se re-promueve una fila revertida; no crea asientos", async () => {
    const asi = await asientos();
    await rechaza(revertirPromocionCxcAbiertos(1, "u91", CA, { motivo: "Prueba de reversión" }, puertos), /AUTORIZACION_EXPLICITA|autorizaci/i);
    await rechaza(revertirPromocionCxcAbiertos(1, "u91", CA, { autorizo: true, motivo: "no" }, puertos), /CAMPO_INVALIDO|motivo/i);
    await rechaza(revertirPromocionCxcAbiertos(1, "u93", CC, { autorizo: true, motivo: "Sin permiso de aprobación" }, puertos), /SIN_AUTORIZACION|autorizaci/i);
    expect(await conteo("cxc_abiertos_neutros_lab", "estado='VIGENTE'")).toBe(3);
    expect(await revertirPromocionCxcAbiertos(1, "u91", CA, { autorizo: true, motivo: "Archivo de origen incorrecto" }, puertos)).toEqual({ clase: "CXC_ABIERTO", revertidos: 2 });
    expect((await filasCxc()).map(x => `${x.entidad_id}:${x.documento}:${x.estado}`)).toEqual(["10:F-200:REVERTIDO", "10:F-201:REVERTIDO", "11:F-200:VIGENTE"]);   // la entidad B no se toca
    expect(await conteo("cxc_abiertos_neutros_lab", "estado='REVERTIDO' AND motivo_reversion='Archivo de origen incorrecto' AND reversado_por=91")).toBe(2);
    expect(await conteo("auditoria", "accion='cxc_reversar_abierto_lab'")).toBe(2);
    expect(await flags()).toBe(JSON.stringify([{ clave: "C001|F-200", promovido: 0 }, { clave: "C002|F-201", promovido: 0 }]));
    await rechaza(promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, puertos), /DUPLICADO_INCOMPATIBLE|incompatible/i);   // una fila revertida no se vuelve a promover
    await revertirNeutro(1, 91, CA, lotes["10:NEUTRO-CXC-ABIERTOS-1"]);   // ya no hay promovidos: el lote se revierte
    expect(await conteo("cont_mig_preparados_lab", "entidad_id=10 AND clase='CXC_ABIERTO'")).toBe(0);
    expect(await conteo("cxc_abiertos_neutros_lab", "entidad_id=11 AND estado='VIGENTE'")).toBe(1);
    expect(await asientos()).toBe(asi);
  });

  it("aislamiento: revertir en la entidad B alcanza SOLO sus documentos y deja intactos los de A; la empresa ajena no tiene acceso", async () => {
    const aA = JSON.stringify(await q("SELECT id, estado, reversado_en FROM cxc_abiertos_neutros_lab WHERE entidad_id=10 ORDER BY id"));
    expect(await revertirPromocionCxcAbiertos(1, "u91", CB, { autorizo: true, motivo: "Reversión de la entidad B" }, puertos)).toEqual({ clase: "CXC_ABIERTO", revertidos: 1 });
    expect(JSON.stringify(await q("SELECT id, estado, reversado_en FROM cxc_abiertos_neutros_lab WHERE entidad_id=10 ORDER BY id"))).toBe(aA);
    expect(await conteo("cxc_abiertos_neutros_lab", "entidad_id=11 AND estado='REVERTIDO'")).toBe(1);
    expect(await revertirPromocionCxcAbiertos(1, "u91", CB, { autorizo: true, motivo: "Reversión de la entidad B" }, puertos)).toEqual({ clase: "CXC_ABIERTO", revertidos: 0 });   // repetir no hace nada
    await rechaza(listarPreparados(2, { entidadId: 10, usuarioId: 91, admin: false }, "CXC_ABIERTO"), /./);
    await rechaza(promover(1, "u91", { entidadId: 20, usuarioId: 91, admin: false }, "CXC_ABIERTO", { autorizo: true }, puertos), /./);
  });
});
