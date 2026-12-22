import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: unknown[] = []) => (await state.pool!.query(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { crearChequera, listarChequeras, listarEventos, listarNumeros } from "./chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, devolverDesembolso, emitirTransferencia, listarDesembolsos, obtenerDesembolso, solicitarDesembolso } from "./desembolsos";
import { anularCheque, emitirCheque, entregarCheque, imprimirCheque, listarCheques } from "./cheques";
import { PDFDocument as PDFLib } from "pdf-lib";
import { guardarPolitica } from "./politica";
import { chequesPendientes, controlCorrelativos, csvCorrelativos, csvPendientes } from "./reportes-cheques";
import { inutilizarNumero } from "./chequeras";
import { comprobanteEgreso, comprobanteEgresoPdf } from "./comprobante-egreso";
import { reimprimirComprobante, listarReimpresiones, reimpresionPdf, huellaOriginalComprobante } from "./comprobante-reimpresion";

/**
 * Tesorería T2/T3 (desembolsos, vouchers, cheques) contra MariaDB DESECHABLE (nunca una base real):
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria --no-file-parallelism
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_PORT=3411 TES_EXIGIR_11_8_9=SI ...   (CI)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_rch_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const U = { id: 91 }, U2 = { id: 92 }, U3 = { id: 93 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };

describe.skipIf(!habilitado)("Tesorería: reportes de cheques y control de correlativos / MariaDB desechable", () => {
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
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t9-reimpresiones-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t9-reimpresiones-laboratorio.sql", "utf8"));   // repetible
  });
  afterAll(async () => { await state.pool?.end(); if (admin) { await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);

  let bancoA: number, bancoA2: number, bancoUSD: number;
  const k = (() => { let n = 0; return (p: string) => `${p}-${String(++n).padStart(6, "0")}`; })();
  const nuevo = (extra: Record<string, unknown> = {}) => crearDesembolso(A, U, { cuentaBancariaId: bancoA, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "250.50", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 3, beneficiarioNombre: "Proveedor sintético", concepto: "Pago de prueba", claveIdempotencia: k("des"), ...extra });
  /** Lleva un desembolso hasta AUTORIZADO (preparado por U, autorizado por U2). */
  const autorizado = async (extra: Record<string, unknown> = {}) => {
    let d: Desembolso = await nuevo(extra);
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    return autorizarDesembolso(A, U2, d.id, { version: d.version });
  };


  let dsb1 = 0, dsb4 = 0;
  let ch1: number, ch2: number, ch3: number, ch4: number, chequera: number;
  const cheque = async (extra: Record<string, unknown>, fecha: string, nombre = "Beneficiario sintético") => { const d = await autorizado({ instrumento: "CHEQUE", monto: "100.25", beneficiarioNombre: nombre, ...extra }); return emitirCheque(A, U, d.id, { version: d.version, chequeraId: chequera, fechaCheque: fecha }); };

  it("prepara: cuenta, política provisional y chequera 7001–7010", async () => {
    bancoA = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", vigenciaChequeDias: 30 });
    await crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 7001, numeroFinal: 7010 });
    chequera = (await listarChequeras(A, bancoA))[0].id;
  });

  it("ciclo con cuatro cheques: el reporte de pendientes contiene SOLO emitidos y entregados, con antigüedad, vencimiento y totales exactos", async () => {
    const c1 = await cheque({ monto: "100.10" }, "2026-11-01");
    const c2 = await cheque({ monto: "200.20" }, "2026-12-01", "=HYPERLINK(\"http://x\")");
    const c3 = await cheque({ monto: "300.30" }, "2026-12-05");
    const c4 = await cheque({ monto: "400.40" }, "2026-12-06");
    ch1 = c1.id; ch2 = c2.id; ch3 = c3.id; ch4 = c4.id; dsb1 = c1.desembolsoId; dsb4 = c4.desembolsoId;
    await entregarCheque(A, U, c2.id, { version: c2.version, recibidoPorNombre: "Receptor" });
    await anularCheque(A, U, c4.id, { version: c4.version, motivo: "Anulado por error de captura" });
    await entregarCheque(A, U, c3.id, { version: c3.version, recibidoPorNombre: "Receptor 3" });
    await state.pool!.query("UPDATE tes_cheques SET estado='COBRADO', cobrado_en='2026-12-08' WHERE id=?", [c3.id]);   // fixture: el cobro real por conciliación lo cubre tesoreria-t4.db.test.ts
    const r = await chequesPendientes(A, { corte: "2026-12-16" });
    expect(r.filas.map(x => x.id)).toEqual([c1.id, c2.id]);
    expect(r.porEstado).toEqual({ EMITIDO: { cantidad: 1, total: "100.10" }, ENTREGADO: { cantidad: 1, total: "200.20" } });
    expect(r.filas[0]).toMatchObject({ diasDesdeCheque: 45, vencido: true, fechaVence: "2026-12-01" });   // 30 días de vigencia desde 2026-11-01
    expect(r.filas[1]).toMatchObject({ diasDesdeCheque: 15, vencido: false });
    expect((await chequesPendientes(A, { corte: "2026-11-15" })).filas.map(x => x.id)).toEqual([c1.id]);       // un cheque posterior al corte no cuenta
    expect((await chequesPendientes(A, { corte: "2026-12-16", cuentaBancariaId: bancoA + 99 })).filas).toEqual([]);
    await rechaza(chequesPendientes(A, { corte: "16/12/2026" }), "CAMPO_INVALIDO");
  });

  it("CSV: encabezado, totales y sin inyección de fórmulas en hojas de cálculo", async () => {
    const t = csvPendientes(await chequesPendientes(A, { corte: "2026-12-16" }));
    const lineas = t.trim().split("\n");
    expect(lineas[2]).toContain("cuenta,serie,numero,estado");
    expect(t).toContain("'=HYPERLINK");
    expect(t).not.toMatch(/,=HYPERLINK/);
    expect(lineas[lineas.length - 1]).toContain("emitidos=1");
  });

  it("control de correlativos: cada número está disponible, consumido o anulado; cuadra y detecta un hueco manipulado", async () => {
    await inutilizarNumero(A, U, chequera, { motivo: "Número dañado al imprimir" });
    const r = await controlCorrelativos(A, { cuentaBancariaId: bancoA });
    expect(r.filas).toHaveLength(1);
    expect(r.filas[0]).toMatchObject({ total: 10, consumidos: 3, anulados: 2, disponibles: 5, huecos: 0, cuadra: true, siguiente: 7006 });
    expect(r.cuadra).toBe(true);
    // manipulación directa: se borra el registro del número inutilizado (sin FK) → el control debe delatar el hueco
    await state.pool!.query("DELETE FROM tes_cheque_numeros WHERE chequera_id=? AND estado='ANULADO' AND motivo LIKE 'Número dañado%'", [chequera]);
    const r2 = await controlCorrelativos(A, { cuentaBancariaId: bancoA });
    expect(r2.filas[0]).toMatchObject({ huecos: 1, cuadra: false }); expect(r2.cuadra).toBe(false);
    expect(csvCorrelativos(r2)).toContain(",NO");
  });

  it("aislamiento: otra entidad y otra empresa no ven ni cuentan los cheques ni las chequeras", async () => {
    for (const amb of [B, OTRA]) {
      expect((await chequesPendientes(amb, { corte: "2026-12-16" })).filas).toEqual([]);
      expect((await controlCorrelativos(amb)).filas).toEqual([]);
    }
    expect(ch1 && ch2 && ch3 && ch4).toBeTruthy();
  });

  it("comprobante de egreso: voucher, cheque, firmas e historial; PDF sintético identificado; el anulado lo declara", async () => {
    const c = await comprobanteEgreso(A, dsb1);
    expect(c.desembolso).toMatchObject({ estado: "EMITIDO", moneda: "GTQ", monto: "100.10" });
    expect(c.desembolso.numeroVoucher).toMatch(/^EGR-\d{6}$/);
    expect(c.cheque).toMatchObject({ numero: 7001, estado: "EMITIDO" });
    expect(c.firmas.length).toBeGreaterThanOrEqual(1);
    expect(c.historial.map(h => h.accion)).toEqual(expect.arrayContaining(["CREAR", "AUTORIZAR"]));
    expect(c.contabilidad).toEqual([]);                                   // la política de la prueba no contabiliza: el comprobante lo dice, no inventa asientos
    const pdf = await comprobanteEgresoPdf(c), txt = pdf.toString("latin1");
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(txt.length).toBeGreaterThan(500);
    expect((await PDFLib.load(pdf)).getTitle()).toMatch(/Comprobante de egreso EGR-\d{6} \(formato sintético\)/);   // el documento se identifica como sintético
    const anulado = await comprobanteEgreso(A, dsb4);
    expect(anulado.desembolso.estado).toBe("ANULADO");
    const pdfAnulado = await comprobanteEgresoPdf(anulado);
    expect((await PDFLib.load(pdfAnulado)).getPageCount()).toBe(1); expect(pdfAnulado.equals(pdf)).toBe(false);
  });

  it("comprobante: otra entidad u otra empresa no pueden verlo (404) y un id inexistente tampoco", async () => {
    await rechaza(comprobanteEgreso(B, dsb1), "NO_ENCONTRADO");
    await rechaza(comprobanteEgreso(OTRA, dsb1), "NO_ENCONTRADO");
    await rechaza(comprobanteEgreso(A, 999999), "NO_ENCONTRADO");
  });

  // ───────────── MIL-ACEL-16 E: reimpresión controlada del comprobante ─────────────
  const foto = async () => ({
    des: JSON.stringify(await q("SELECT id,estado,version,numero_voucher FROM tes_desembolsos ORDER BY id")), num: JSON.stringify(await q("SELECT id,estado FROM tes_cheque_numeros ORDER BY id")),
    vs: JSON.stringify(await q("SELECT voucher_siguiente v FROM tes_politica_entidad ORDER BY entidad_id")), te: Number((await q("SELECT COUNT(*) n FROM tes_eventos"))[0].n),
    chq: JSON.stringify(await q("SELECT id,estado,impresiones FROM tes_cheques ORDER BY id")),
    cont: await q("SELECT COUNT(*) n FROM cont_asientos").then(r => Number(r[0].n), () => -1),
  });
  it("reimpresión: conserva el voucher y la identidad del original, registra usuario/fecha/motivo/secuencia y NO crea egreso, evento, asiento, correlativo ni voucher", async () => {
    const antes = await foto();
    const r1 = await reimprimirComprobante(A, U, dsb1, { motivo: "Copia para el archivo del proveedor" });
    const r2 = await reimprimirComprobante(A, U2, dsb1, { motivo: "  Extravío   de la primera copia  " });
    expect([r1.reimpresion.secuencia, r2.reimpresion.secuencia]).toEqual([1, 2]);
    expect(r1.reimpresion).toMatchObject({ desembolsoId: dsb1, usuarioId: U.id, motivo: "Copia para el archivo del proveedor" });
    expect(r2.reimpresion).toMatchObject({ usuarioId: U2.id, motivo: "Extravío de la primera copia" });      // espacios normalizados
    const original = (await comprobanteEgreso(A, dsb1)).desembolso;
    expect(r1.reimpresion.numeroVoucher).toBe(original.numeroVoucher); expect(r2.reimpresion.numeroVoucher).toBe(original.numeroVoucher);
    expect(r1.reimpresion.huellaOriginal).toBe(r2.reimpresion.huellaOriginal);                              // misma identidad del original
    const fila = (await q("SELECT * FROM tes_desembolsos WHERE id=?", [dsb1]))[0];
    expect(r1.reimpresion.huellaOriginal).toBe(huellaOriginalComprobante(A, fila));
    const despues = await foto();
    expect(despues).toEqual(antes);                                                                          // ni egresos, ni correlativos, ni vouchers, ni eventos, ni asientos
    expect((await listarReimpresiones(A, dsb1)).map(x => x.secuencia)).toEqual([1, 2]);
    expect((await q("SELECT COUNT(*) n FROM tes_comprobante_reimpresiones_lab"))[0].n).toBe(2);
  });

  it("PDF de la reimpresión: mismo comprobante con sello «REIMPRESIÓN n»; distinto del original; sin voucher nuevo", async () => {
    const { reimpresion, comprobante } = await reimprimirComprobante(A, U, dsb1, { motivo: "Auditoría externa" });
    const pdf = await reimpresionPdf(comprobante, reimpresion), orig = await comprobanteEgresoPdf(comprobante);
    const doc = await PDFLib.load(pdf);
    expect(doc.getTitle()).toContain(`REIMPRESIÓN ${reimpresion.secuencia}`); expect(doc.getTitle()).toContain(String(reimpresion.numeroVoucher));
    expect(doc.getPageCount()).toBe(1); expect(pdf.equals(orig)).toBe(false);
    expect((await PDFLib.load(orig)).getTitle()).not.toContain("REIMPRESIÓN");
  });

  it("controles: motivo obligatorio (≥5), sin voucher no se reimprime, otra entidad/empresa 404, y el registro es inmutable", async () => {
    const antes = await foto(), n0 = Number((await q("SELECT COUNT(*) n FROM tes_comprobante_reimpresiones_lab"))[0].n);
    await rechaza(reimprimirComprobante(A, U, dsb1, {}), "CAMPO_INVALIDO");
    await rechaza(reimprimirComprobante(A, U, dsb1, { motivo: "ab" }), "CAMPO_INVALIDO");
    await rechaza(reimprimirComprobante(A, U, dsb1, { motivo: "x".repeat(301) }), "CAMPO_INVALIDO");
    const borrador = await nuevo();
    await rechaza(reimprimirComprobante(A, U, borrador.id, { motivo: "Intento sin voucher" }), "SIN_VOUCHER");
    await rechaza(reimprimirComprobante(B, U, dsb1, { motivo: "Entidad ajena" }), "NO_ENCONTRADO");
    await rechaza(reimprimirComprobante(OTRA, U, dsb1, { motivo: "Empresa ajena" }), "NO_ENCONTRADO");
    await rechaza(reimprimirComprobante(A, U, 999999, { motivo: "Inexistente" }), "NO_ENCONTRADO");
    expect(Number((await q("SELECT COUNT(*) n FROM tes_comprobante_reimpresiones_lab"))[0].n)).toBe(n0);
    expect((await foto()).vs).toBe(antes.vs);
    for (const sql of ["UPDATE tes_comprobante_reimpresiones_lab SET motivo='alterado' WHERE id>0", "DELETE FROM tes_comprobante_reimpresiones_lab WHERE id>0"]) {
      const e = await state.pool!.query(sql).then(() => null, x => x as Error);
      expect(e, "debía rechazar").not.toBeNull(); expect(String(e!.message)).toMatch(/inmutable/);
    }
  });

  it("concurrencia: 6 reimpresiones simultáneas del mismo comprobante reciben secuencias únicas y consecutivas", async () => {
    const base = (await listarReimpresiones(A, dsb4)).length;
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => reimprimirComprobante(A, i % 2 ? U : U2, dsb4, { motivo: `Copia simultánea ${i}` })));
    const sec = rs.map(x => x.reimpresion.secuencia).sort((a, b) => a - b);
    expect(sec).toEqual(Array.from({ length: 6 }, (_, i) => base + i + 1));
    expect(await comprobanteEgreso(A, dsb4).then(c => c.desembolso.estado)).toBe("ANULADO");                  // reimprimir un anulado lo declara; no lo revive
  });
});
