import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: unknown[] = []) => (await state.pool!.query(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { crearChequera, listarChequeras, listarEventos } from "./chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, obtenerDesembolso, solicitarDesembolso } from "./desembolsos";
import { emitirCheque, entregarCheque } from "./cheques";
import { conciliarAutomatico, conciliarManual, deshacerConciliacion, importarExtracto, listarLineas, obtenerExtracto, parsearCsvSintetico, resumenConciliacion } from "./conciliacion";
import { guardarPolitica } from "./politica";

/**
 * Tesorería T4 (extractos sintéticos y conciliación persistente) contra MariaDB DESECHABLE (nunca una base real):
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria --no-file-parallelism
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_PORT=3411 TES_EXIGIR_11_8_9=SI ...   (CI)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_t4_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const U = { id: 91 }, U2 = { id: 92 }, U3 = { id: 93 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };

describe.skipIf(!habilitado)("Tesorería T4 conciliación / MariaDB desechable", () => {
  beforeAll(async () => {
    process.env.MIL_PERFIL_RESTRINGIDO_SIN_B1 = "SI";   // perfil restringido explícito: este arnés no instala el esquema fiscal B1
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
    await state.pool.query(`
      CREATE TABLE usuarios(id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO usuarios VALUES(91),(92),(93);
      CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES(1),(2);
      CREATE TABLE cont_entidades(id INT PRIMARY KEY, empresa_id INT NOT NULL, activa TINYINT(1) NOT NULL DEFAULT 1, UNIQUE KEY uq_ent (empresa_id,id)) ENGINE=InnoDB;
      INSERT INTO cont_entidades VALUES(10,1,1),(11,1,1),(20,2,1);
      CREATE TABLE cont_cuentas(id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, codigo VARCHAR(20) NOT NULL, nombre VARCHAR(100) NOT NULL, activa TINYINT(1) NOT NULL DEFAULT 1,
        UNIQUE KEY uq_cc (empresa_id,entidad_id,id), CONSTRAINT fk_cc FOREIGN KEY (empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id)) ENGINE=InnoDB;
      INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,activa) VALUES (1,10,'1101','Banco A1',1),(1,10,'1102','Banco A2',1),(1,10,'1103','Banco A3 inactiva',0),(1,11,'1101','Banco B1',1),(2,20,'1101','Banco O1',1);
    `);
    const ddl = readFileSync("src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "utf8");
    const banco = `CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;`;
    await state.pool.query(banco);
    await state.pool.query(ddl);
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t4-laboratorio.sql", "utf8"));
  });
  afterAll(async () => { await state.pool?.end(); if (admin) { await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);

  let bancoA: number, bancoA2: number, bancoUSD: number;
  const k = (() => { let n = 0; return (p: string) => `${p}-${String(++n).padStart(6, "0")}`; })();

  let banco: number, banco2: number;
  const nuevo = (extra: Record<string, unknown> = {}) => crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "100.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 3, beneficiarioNombre: "Proveedor sintético", concepto: "Pago de prueba", claveIdempotencia: k("des"), ...extra });
  /** Desembolso EMITIDO por transferencia con una referencia bancaria dada. */
  const transferencia = async (monto: string, ref: string) => {
    let d: Desembolso = await nuevo({ monto });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    return emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: ref });
  };
  const cheque = async (monto: string, entregar: boolean) => {
    let d: Desembolso = await nuevo({ monto, instrumento: "CHEQUE" });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    const ch = (await listarChequeras(A, banco))[0];
    let ck = await emitirCheque(A, U, d.id, { version: d.version, chequeraId: ch.id });
    if (entregar) ck = await entregarCheque(A, U, ck.id, { version: ck.version, recibidoPorNombre: "Quien recibe" });
    return { d, ck };
  };
  const estadoDes = async (id: number) => (await obtenerDesembolso(A, id)).estado;

  it("prepara cuentas, política y desembolsos emitidos", async () => {
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    banco2 = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco Y", alias: "Dólares", moneda: "USD" })).id;
    await crearChequera(A, U, { cuentaBancariaId: banco, numeroInicial: 7001, numeroFinal: 7020 });
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR" });
  });

  it("importa un extracto sintético: valida formato y cuadre, es idempotente y aislado por entidad", async () => {
    const csv = ["fecha,descripcion,referencia,monto", "2026-12-01,Saldo operativo,,500.00", "2026-12-02,Transferencia TRF-A,TRF-A,-100.00", "2026-12-03,Comisión,,-5.25"].join("\n");
    const base = { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "1394.75", csv };
    const e = await importarExtracto(A, U, base);
    expect(e).toMatchObject({ repetido: false, lineas: 3, pendientes: 3, formato: "SINTETICO-CSV-1", periodoDesde: "2026-12-01", periodoHasta: "2026-12-03", cuentaBancariaId: banco });
    expect(await importarExtracto(A, U, base)).toMatchObject({ id: e.id, repetido: true });
    expect((await q("SELECT COUNT(*) n FROM tes_extracto_lineas WHERE extracto_id=?", [e.id]))[0].n).toBe(1 * 3);
    await rechaza(importarExtracto(A, U, { ...base, saldoFinal: "1394.76" }), "EXTRACTO_DESCUADRADO");
    await rechaza(importarExtracto(A, U, { ...base, csv: "a,b,c\n1,2,3" }), "FORMATO_EXTRACTO");
    await rechaza(importarExtracto(A, U, { ...base, csv: "fecha,descripcion,referencia,monto\n2026-02-30,x,,1" }), "CAMPO_INVALIDO");
    await rechaza(importarExtracto(A, U, { ...base, csv: "fecha,descripcion,referencia,monto\n2026-12-01,x,,0.00" }), "CAMPO_INVALIDO");
    await rechaza(importarExtracto(A, U, { ...base, csv: "fecha,descripcion,referencia,monto\n2026-12-01,x,,1.234" }), "CAMPO_INVALIDO");
    await rechaza(importarExtracto(B, U, base), "NO_ENCONTRADO");                    // la cuenta es de otra entidad
    await rechaza(obtenerExtracto(B, e.id), "NO_ENCONTRADO");
    await rechaza(conciliarAutomatico(OTRA, U, e.id), "NO_ENCONTRADO");
    expect(parsearCsvSintetico("\uFEFFfecha,descripcion,referencia,monto\r\n2026-12-01,x,R1,-1.50\r\n")).toEqual([{ fecha: "2026-12-01", descripcion: "x", referencia: "R1", monto: "-1.50" }]);
    const lineas = await listarLineas(A, e.id);
    expect(lineas.map(l => l.monto)).toEqual(["500.00", "-100.00", "-5.25"]);
    expect(await listarLineas(B, e.id)).toEqual([]);
    expect((await listarEventos(A, { objeto: "EXTRACTO", objetoId: e.id })).map(x => x.accion)).toEqual(["IMPORTAR"]);
  });

  it("conciliación automática: solo cruza lo inequívoco (monto + referencia), deja lo ambiguo y respeta cheques sin entregar", async () => {
    const trf = await transferencia("100.00", "TRF-A");
    const dosA = await transferencia("75.00", "DUP-1"), dosB = await transferencia("75.00", "DUP-1");     // misma referencia y monto: ambigua
    const sinRef = await transferencia("33.00", "TRF-Z");                                              // la línea no trae referencia
    const entregado = await cheque("250.00", true), guardado = await cheque("260.00", false);
    const ckN = (x: { ck: { numero: number } }) => String(x.ck.numero);
    const csv = ["fecha,descripcion,referencia,monto",
      "2026-12-05,Transferencia,TRF-A,-100.00", "2026-12-05,Duplicada,DUP-1,-75.00", "2026-12-05,Sin referencia,,-33.00",
      `2026-12-06,Cheque cobrado,${ckN(entregado)},-250.00`, `2026-12-06,Cheque no entregado,${ckN(guardado)},-260.00`, "2026-12-06,Débito sin dueño,NADA,-9.99", "2026-12-07,Depósito,DEP,400.00"].join("\n");
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "2000.00", saldoFinal: String((2000 - 100 - 75 - 33 - 250 - 260 - 9.99 + 400).toFixed(2)), csv });
    const r = await conciliarAutomatico(A, U, e.id);
    expect(r).toMatchObject({ revisadas: 6, conciliadas: 2, sinCoincidencia: 3 });         // TRF-A y el cheque entregado; (sin ref, no entregado, sin dueño)
    expect(r.ambiguas).toHaveLength(1);
    expect(r.ambiguas[0].desembolsos.sort()).toEqual([dosA.id, dosB.id].sort());
    expect(await estadoDes(trf.id)).toBe("LIQUIDADO");
    expect(await estadoDes(entregado.d.id)).toBe("LIQUIDADO");
    expect((await q("SELECT estado FROM tes_cheques WHERE id=?", [entregado.ck.id]))[0].estado).toBe("COBRADO");
    for (const d of [dosA, dosB, sinRef, guardado.d]) expect(await estadoDes(d.id)).toBe("EMITIDO");
    expect((await q("SELECT estado FROM tes_cheques WHERE id=?", [guardado.ck.id]))[0].estado).toBe("EMITIDO");
    expect((await obtenerExtracto(A, e.id)).pendientes).toBe(5);
    const r2 = await conciliarAutomatico(A, U, e.id);                                        // idempotente
    expect(r2.conciliadas).toBe(0);
    const res = await resumenConciliacion(A, e.id);
    expect(res.pendienteLineas).toMatchObject({ cantidad: 5, creditos: "400.00" });
    expect(res.enTransito.cantidad).toBeGreaterThanOrEqual(4);
    expect((await q("SELECT tipo, regla FROM tes_conciliaciones WHERE activa=1 ORDER BY id")).map(x => `${x.tipo}/${x.regla}`)).toEqual(["AUTOMATICA/REGLA_MONTO_REFERENCIA", "AUTOMATICA/REGLA_MONTO_REFERENCIA"]);
    // un desembolso LIQUIDADO ya no se anula (requiere reverso contable pendiente de contrato)
    await rechaza(anularDesembolso(A, U, trf.id, { version: (await obtenerDesembolso(A, trf.id)).version, motivo: "x" }), "TRANSICION_INVALIDA");
  });

  it("conciliación manual: monto, cuenta, estado y entrega se validan; deshacer deja el historial y libera ambos lados", async () => {
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-81.00", csv: "fecha,descripcion,referencia,monto\n2026-12-08,Pago raro,,-80.00\n2026-12-08,Otro,,-1.00" });
    const [l80, l1] = await listarLineas(A, e.id);
    const d80 = await transferencia("80.00", "TRF-M80"), d79 = await transferencia("79.00", "TRF-M79");
    await rechaza(conciliarManual(A, U, { lineaId: l80.id, desembolsoId: d79.id }), "MONTO_DISTINTO");
    const otraCuenta = await crearDesembolso(A, U, { cuentaBancariaId: banco2, instrumento: "TRANSFERENCIA", moneda: "USD", monto: "80.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "OTRO", beneficiarioNombre: "x", concepto: "x", claveIdempotencia: k("usd") });
    await rechaza(conciliarManual(A, U, { lineaId: l80.id, desembolsoId: otraCuenta.id }), "CUENTA_DISTINTA");
    await rechaza(conciliarManual(B, U, { lineaId: l80.id, desembolsoId: d80.id }), "NO_ENCONTRADO");                // otra entidad
    const g = await cheque("1.00", false);
    await rechaza(conciliarManual(A, U, { lineaId: l1.id, desembolsoId: g.d.id }), "CHEQUE_NO_ENTREGADO");
    expect(await estadoDes(g.d.id)).toBe("EMITIDO");                                                                  // el rechazo no dejó nada a medias
    const { conciliacionId } = await conciliarManual(A, U, { lineaId: l80.id, desembolsoId: d80.id });
    expect(await estadoDes(d80.id)).toBe("LIQUIDADO");
    await rechaza(conciliarManual(A, U, { lineaId: l80.id, desembolsoId: d80.id }), "LINEA_YA_CONCILIADA");
    await rechaza(deshacerConciliacion(A, U2, conciliacionId, {}), "CAMPO_INVALIDO");                                  // motivo obligatorio
    await deshacerConciliacion(A, U2, conciliacionId, { motivo: "Se cruzó con la línea equivocada" });
    expect(await estadoDes(d80.id)).toBe("EMITIDO");
    expect((await listarLineas(A, e.id)).map(l => l.estado)).toEqual(["PENDIENTE", "PENDIENTE"]);
    await rechaza(deshacerConciliacion(A, U2, conciliacionId, { motivo: "otra vez" }), "TRANSICION_INVALIDA");
    const hist = await q("SELECT activa, motivo_deshacer FROM tes_conciliaciones WHERE id=?", [conciliacionId]);
    expect(hist[0]).toMatchObject({ activa: null, motivo_deshacer: "Se cruzó con la línea equivocada" });           // la conciliación deshecha se conserva
    await conciliarManual(A, U, { lineaId: l80.id, desembolsoId: d80.id });                                           // y se puede volver a conciliar
    expect(await estadoDes(d80.id)).toBe("LIQUIDADO");
    expect((await listarEventos(A, { objeto: "CONCILIACION", objetoId: conciliacionId })).map(x => x.accion).reverse()).toEqual(["CONCILIAR", "DESHACER"]);
    // cheque entregado: manual → COBRADO; deshacer → ENTREGADO
    const ce = await cheque("1.00", true);
    const m = await conciliarManual(A, U, { lineaId: l1.id, desembolsoId: ce.d.id });
    expect((await q("SELECT estado FROM tes_cheques WHERE id=?", [ce.ck.id]))[0].estado).toBe("COBRADO");
    await deshacerConciliacion(A, U, m.conciliacionId, { motivo: "prueba" });
    expect((await q("SELECT estado FROM tes_cheques WHERE id=?", [ce.ck.id]))[0].estado).toBe("ENTREGADO");
  });

  it("concurrencia: dos conciliaciones simultáneas de la misma línea producen UNA; las restricciones lo garantizan", async () => {
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-12.00", csv: "fecha,descripcion,referencia,monto\n2026-12-09,Pago,,-12.00" });
    const [l] = await listarLineas(A, e.id);
    const d1 = await transferencia("12.00", "TRF-C1"), d2 = await transferencia("12.00", "TRF-C2");
    const rs = await Promise.allSettled([conciliarManual(A, U, { lineaId: l.id, desembolsoId: d1.id }), conciliarManual(A, U, { lineaId: l.id, desembolsoId: d2.id }), conciliarManual(A, U2, { lineaId: l.id, desembolsoId: d1.id })]);
    expect(rs.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await q("SELECT COUNT(*) n FROM tes_conciliaciones WHERE linea_id=? AND activa=1", [l.id]))[0].n).toBe(1);
    expect((await q("SELECT COUNT(*) n FROM tes_desembolsos WHERE id IN (?,?) AND estado='LIQUIDADO'", [d1.id, d2.id]))[0].n).toBe(1);
    // restricciones: una segunda conciliación activa de la misma línea o desembolso es imposible incluso por SQL directo
    await expect(state.pool!.query("INSERT INTO tes_conciliaciones (empresa_id,entidad_id,linea_id,desembolso_id,tipo,conciliado_por) VALUES (1,10,?,?,'MANUAL',91)", [l.id, d1.id])).rejects.toThrow();
    await expect(state.pool!.query("UPDATE tes_conciliaciones SET activa=NULL WHERE linea_id=?", [l.id])).rejects.toThrow(/CONSTRAINT `ck_tes_con_deshecha` failed/);
  });
});
