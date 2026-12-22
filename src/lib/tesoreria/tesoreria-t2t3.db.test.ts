import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDFDocument as PDFLib } from "pdf-lib";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: unknown[] = []) => (await state.pool!.query(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { crearChequera, listarChequeras, listarEventos, listarNumeros } from "./chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, devolverDesembolso, emitirTransferencia, listarDesembolsos, obtenerDesembolso, solicitarDesembolso } from "./desembolsos";
import { anularCheque, emitirCheque, entregarCheque, imprimirCheque, listarCheques } from "./cheques";
import { guardarPolitica } from "./politica";

/**
 * Tesorería T2/T3 (desembolsos, vouchers, cheques) contra MariaDB DESECHABLE (nunca una base real):
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria --no-file-parallelism
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_PORT=3411 TES_EXIGIR_11_8_9=SI ...   (CI)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_t23_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const U = { id: 91 }, U2 = { id: 92 }, U3 = { id: 93 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };

describe.skipIf(!habilitado)("Tesorería T2/T3 / MariaDB desechable", () => {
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
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-h12-formatos-cheque-laboratorio.sql", "utf8"));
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

  it("prepara: cuentas, validaciones, idempotencia y aislamiento", async () => {
    bancoA = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoA2 = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco Y", alias: "Dólares", moneda: "USD" })).id;
    bancoUSD = bancoA2;
    const clave = k("idem");
    const d1 = await nuevo({ claveIdempotencia: clave });
    expect(d1).toMatchObject({ estado: "BORRADOR", monto: "250.50", numeroVoucher: null, repetido: false });
    const rep = await nuevo({ claveIdempotencia: clave });
    expect(rep).toMatchObject({ id: d1.id, repetido: true });
    await rechaza(nuevo({ claveIdempotencia: clave, monto: "999.00" }), "IDEMPOTENCIA_CONFLICTO");
    await rechaza(nuevo({ monto: "0" }), "CAMPO_INVALIDO");
    await rechaza(nuevo({ monto: "-5" }), "CAMPO_INVALIDO");
    await rechaza(nuevo({ monto: "1.234" }), "CAMPO_INVALIDO");
    await rechaza(nuevo({ fechaDocumento: "2026-02-30" }), "CAMPO_INVALIDO");
    await rechaza(nuevo({ instrumento: "EFECTIVO" }), "CAMPO_INVALIDO");
    await rechaza(nuevo({ moneda: "USD" }), "MONEDA_DISTINTA");                               // la cuenta es GTQ
    await rechaza(crearDesembolso(B, U, { ...d1, cuentaBancariaId: bancoA, claveIdempotencia: k("x"), instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "1", fechaDocumento: "2026-12-10", beneficiarioTipo: "OTRO", beneficiarioNombre: "x", concepto: "x" }), "NO_ENCONTRADO"); // cuenta de otra entidad
    expect(await listarDesembolsos(B)).toEqual([]);
    expect(await listarDesembolsos(OTRA)).toEqual([]);
    await rechaza(obtenerDesembolso(B, d1.id), "NO_ENCONTRADO");
    await rechaza(solicitarDesembolso(B, U, d1.id, { version: 1 }), "NO_ENCONTRADO");
  });

  it("flujo de transferencia: segregación, política sin configurar, versión, voucher y emisión", async () => {
    let d: Desembolso = await nuevo();
    await rechaza(autorizarDesembolso(A, U2, d.id, { version: d.version }), "TRANSICION_INVALIDA");        // BORRADOR no se autoriza
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    await rechaza(solicitarDesembolso(A, U, d.id, { version: d.version - 1 }), "VERSION_OBSOLETA");
    await rechaza(autorizarDesembolso(A, U, d.id, { version: d.version }), "SEGREGACION_FUNCIONES");         // ESTRICTA por defecto
    await rechaza(autorizarDesembolso(A, U2, d.id, { version: d.version }), "POLITICA_NO_CONFIGURADA");      // sin prefijo de voucher
    expect((await obtenerDesembolso(A, d.id)).firmas).toBe(0);                                              // nada quedó a medias
    await guardarPolitica(A, U, { voucherPrefijo: "EGR" });
    await rechaza(guardarPolitica(A, U, { voucherPrefijo: "minúscula!" }), "CAMPO_INVALIDO");
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    expect(d).toMatchObject({ estado: "AUTORIZADO", autorizadoPor: 92 });
    expect(d.numeroVoucher).toMatch(/^EGR-\d{6}$/);
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version }), "CAMPO_INVALIDO");                // referencia obligatoria
    d = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-0001" });
    expect(d).toMatchObject({ estado: "EMITIDO", referenciaPago: "TRF-0001" });
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-0002" }), "TRANSICION_INVALIDA");
    const hist = await listarEventos(A, { objeto: "DESEMBOLSO", objetoId: d.id });
    expect(hist.map(e => e.accion).reverse()).toEqual(["CREAR", "SOLICITAR", "AUTORIZAR", "EMITIR"]);
    // devolver invalida firmas; anular exige motivo y no reutiliza el voucher
    let e: Desembolso = await nuevo(); e = await solicitarDesembolso(A, U, e.id, { version: e.version });
    e = await devolverDesembolso(A, U2, e.id, { version: e.version, motivo: "Falta soporte" });
    expect(e.estado).toBe("BORRADOR");
    await rechaza(anularDesembolso(A, U, e.id, { version: e.version }), "CAMPO_INVALIDO");
    e = await anularDesembolso(A, U, e.id, { version: e.version, motivo: "Duplicado" });
    expect(e).toMatchObject({ estado: "ANULADO", motivoAnulacion: "Duplicado" });
    await rechaza(anularDesembolso(A, U, e.id, { version: e.version, motivo: "otra vez" }), "TRANSICION_INVALIDA");
  });

  it("segunda firma desde un monto: dos personas distintas y ninguna es quien preparó", async () => {
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", segundaFirmaDesde: "1000" });
    let d: Desembolso = await nuevo({ monto: "1500.00" }); d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    expect(d).toMatchObject({ estado: "SOLICITADO", firmas: 1, firmasRequeridas: 2, numeroVoucher: null });
    await rechaza(autorizarDesembolso(A, U2, d.id, { version: d.version }), "FIRMA_DUPLICADA");
    await rechaza(autorizarDesembolso(A, U, d.id, { version: d.version }), "SEGREGACION_FUNCIONES");
    d = await autorizarDesembolso(A, U3, d.id, { version: d.version });
    expect(d).toMatchObject({ estado: "AUTORIZADO", firmas: 2 }); expect(d.numeroVoucher).not.toBeNull();
    // por debajo del umbral basta una firma
    const chico = await autorizado({ monto: "999.99" });
    expect(chico.estado).toBe("AUTORIZADO");
    // modo CONFIGURADA permite que el preparador autorice (decisión de la política, no del código)
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", segregacionModo: "CONFIGURADA" });
    let p: Desembolso = await nuevo(); p = await solicitarDesembolso(A, U, p.id, { version: p.version });
    expect((await autorizarDesembolso(A, U, p.id, { version: p.version })).estado).toBe("AUTORIZADO");
    await guardarPolitica(A, U, { voucherPrefijo: "EGR" });
  });

  it("cheque: numeración al emitir, impresión sintética, reimpresión, entrega y anulación sin reutilizar", async () => {
    await rechaza(crearDesembolso(A, U, { cuentaBancariaId: bancoUSD, instrumento: "CHEQUE", moneda: "USD", monto: "10", fechaDocumento: "2026-12-10", beneficiarioTipo: "OTRO", beneficiarioNombre: "x", concepto: "x", claveIdempotencia: k("u") }).then(d => emitirCheque(A, U, d.id, { version: 1, chequeraId: 1 })), "TRANSICION_INVALIDA");
    await crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 5001, numeroFinal: 5004 });
    await crearChequera(A, U, { cuentaBancariaId: bancoA2, numeroInicial: 9001, numeroFinal: 9005 });
    const chA = (await listarChequeras(A, bancoA))[0], chUSD = (await listarChequeras(A, bancoA2))[0];
    const d = await autorizado({ instrumento: "CHEQUE", monto: "1234.56", beneficiarioNombre: "Beneficiario sintético" });
    await rechaza(emitirCheque(A, U, d.id, { version: d.version, chequeraId: chA.id }), "POLITICA_NO_CONFIGURADA");   // numeración sin política
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", vigenciaChequeDias: 90 });
    await rechaza(emitirCheque(A, U, d.id, { version: d.version, chequeraId: chUSD.id }), "CHEQUERA_OTRA_CUENTA");
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "x" }), "INSTRUMENTO_INCORRECTO");
    expect((await listarNumeros(A, chA.id))).toEqual([]);                                                          // los rechazos no consumieron nada
    const ck = await emitirCheque(A, U, d.id, { version: d.version, chequeraId: chA.id, fechaCheque: "2026-12-11" });
    expect(ck).toMatchObject({ estado: "EMITIDO", numero: 5001, fechaCheque: "2026-12-11", fechaVence: "2027-03-11", impresiones: 0, monto: "1234.56" });
    expect((await obtenerDesembolso(A, d.id)).estado).toBe("EMITIDO");
    await rechaza(emitirCheque(A, U, d.id, { version: d.version + 1, chequeraId: chA.id }), "TRANSICION_INVALIDA");  // no se emite dos veces
    expect((await listarNumeros(A, chA.id)).map(n => n.estado)).toEqual(["CONSUMIDO"]);
    await rechaza(anularDesembolso(A, U, d.id, { version: d.version + 1, motivo: "x" }), "ANULAR_CHEQUE");
    // impresión
    const p1 = await imprimirCheque(A, U, ck.id, { version: ck.version });
    expect(p1.pdf.subarray(0, 4).toString()).toBe("%PDF"); expect(p1.secuencia).toBe(1); expect(p1.reimpresion).toBe(false); expect(p1.huella).toMatch(/^[a-f0-9]{64}$/);
    expect((await PDFLib.load(p1.pdf)).getTitle()).toContain("formato sintético");   // el documento se identifica como sintético
    await rechaza(imprimirCheque(A, U, ck.id, { version: p1.cheque.version }), "MOTIVO_REQUERIDO");
    const p2 = await imprimirCheque(A, U, ck.id, { version: p1.cheque.version, motivo: "Atasco de papel" });
    expect(p2).toMatchObject({ secuencia: 2, reimpresion: true, huella: p1.huella });                              // mismo contenido, misma huella
    expect((await q("SELECT secuencia, reimpresion FROM tes_impresiones WHERE cheque_id=? ORDER BY secuencia", [ck.id])).map(r => [r.secuencia, r.reimpresion])).toEqual([[1, 0], [2, 1]]);
    // entrega
    await rechaza(entregarCheque(A, U, ck.id, { version: p2.cheque.version }), "CAMPO_INVALIDO");
    const ent = await entregarCheque(A, U, ck.id, { version: p2.cheque.version, recibidoPorNombre: "Juan Pérez" });
    expect(ent).toMatchObject({ estado: "ENTREGADO", recibidoPorNombre: "Juan Pérez" });
    await rechaza(entregarCheque(A, U, ck.id, { version: ent.version, recibidoPorNombre: "Otro" }), "TRANSICION_INVALIDA");
    // anulación: número ANULADO (jamás reutilizado) y desembolso ANULADO
    await rechaza(anularCheque(A, U, ck.id, { version: ent.version }), "CAMPO_INVALIDO");
    const anu = await anularCheque(A, U, ck.id, { version: ent.version, motivo: "Beneficiario equivocado" });
    expect(anu.estado).toBe("ANULADO");
    expect((await obtenerDesembolso(A, d.id)).estado).toBe("ANULADO");
    expect((await listarNumeros(A, chA.id)).map(n => [n.numero, n.estado])).toEqual([[5001, "ANULADO"]]);
    await rechaza(imprimirCheque(A, U, ck.id, { version: anu.version, motivo: "x" }), "TRANSICION_INVALIDA");
    const d2 = await autorizado({ instrumento: "CHEQUE" });
    expect((await emitirCheque(A, U, d2.id, { version: d2.version, chequeraId: chA.id })).numero).toBe(5002);       // el 5001 no vuelve
    expect((await listarCheques(A, { estado: "ANULADO" })).map(c => c.numero)).toEqual([5001]);
    expect(await listarCheques(B)).toEqual([]);
    expect(await listarCheques(OTRA)).toEqual([]);
    await rechaza(emitirCheque(B, U, d2.id, { version: 1, chequeraId: chA.id }), "NO_ENCONTRADO");
    // historial
    const evs = await listarEventos(A, { objeto: "CHEQUE", objetoId: ck.id });
    expect(evs.map(e => e.accion).reverse()).toEqual(["EMITIR", "IMPRIMIR", "REIMPRIMIR", "ENTREGAR", "ANULAR"]);
  });

  const codigos = (r: PromiseSettledResult<unknown>[]) => r.filter((x): x is PromiseRejectedResult => x.status === "rejected").map(x => (x.reason as { codigo?: string }).codigo);

  it("H12: formato de cheque por banco — muestra obligatoria, aprobación independiente, uno vigente, huella, aislamiento y respaldo sintético", async () => {
    const layout = { ancho: 612, alto: 252, campos: [
      { campo: "numero", x: 500, y: 20, tam: 10, alinear: "derecha" }, { campo: "fecha", x: 420, y: 50, tam: 10, alinear: "izquierda" },
      { campo: "beneficiario", x: 60, y: 90, tam: 11, alinear: "izquierda", ancho: 400 }, { campo: "monto", x: 450, y: 90, tam: 11, alinear: "derecha", ancho: 140 },
      { campo: "monto_letras", x: 60, y: 120, tam: 9, alinear: "izquierda", ancho: 500 }, { campo: "concepto", x: 60, y: 160, tam: 8, alinear: "izquierda", ancho: 400 }] };
    const base = { cuentaBancariaId: bancoA, nombre: "Banco A estándar", muestraRef: "Muestra fotocopiada banco A, chequera 2026", layout };
    const { crearFormatoCheque, aprobarFormatoCheque, retirarFormatoCheque, listarFormatosCheque, validarLayout } = await import("./formatos-cheque");
    await rechaza(crearFormatoCheque(A, U, { ...base, muestraRef: "x" }), "MUESTRA_REQUERIDA");                                      // no se inventan formatos
    await rechaza(crearFormatoCheque(A, U, { ...base, layout: { ...layout, campos: layout.campos.filter(c => c.campo !== "monto_letras") } }), "LAYOUT_INVALIDO");
    await rechaza(crearFormatoCheque(A, U, { ...base, layout: { ...layout, campos: [...layout.campos, { campo: "x_script", x: 1, y: 1, tam: 8, alinear: "izquierda" }] } }), "LAYOUT_INVALIDO");
    await rechaza(crearFormatoCheque(A, U, { ...base, layout: { ...layout, campos: layout.campos.map(c => c.campo === "fecha" ? { ...c, x: 9999 } : c) } }), "LAYOUT_INVALIDO");
    expect(() => validarLayout(null)).toThrow();
    await rechaza(crearFormatoCheque(B, U, base), "CUENTA_NO_DISPONIBLE");                                                          // la cuenta es de otra entidad
    const f = await crearFormatoCheque(A, U, base);
    expect(f).toMatchObject({ estado: "BORRADOR", version: 1, aprobadoPor: null });
    await rechaza(aprobarFormatoCheque(A, U, f.id), "AUTORIZACION_INDEPENDIENTE");                                                // quien lo crea no lo aprueba
    await rechaza(aprobarFormatoCheque(B, U2, f.id), "FORMATO_NO_ENCONTRADO");                                                    // aislamiento por entidad
    await rechaza(aprobarFormatoCheque(OTRA, U2, f.id), "FORMATO_NO_ENCONTRADO");
    // mientras sea BORRADOR se imprime el sintético
    await crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 9101, numeroFinal: 9110 });
    const ch = (await listarChequeras(A, bancoA)).find(x => x.numeroInicial === 9101)!;
    const d1 = await autorizado({ instrumento: "CHEQUE", cuentaBancariaId: bancoA, monto: "300.00", beneficiarioNombre: "Proveedor H12" });
    const c1 = await emitirCheque(A, U, d1.id, { version: d1.version, chequeraId: ch.id, fechaCheque: "2026-12-11" });
    const s1 = await imprimirCheque(A, U, c1.id, { version: c1.version });
    expect((await PDFLib.load(s1.pdf)).getTitle()).toContain("formato sintético");
    // aprobar, y que otro formato no pueda convivir
    const ap = await aprobarFormatoCheque(A, U2, f.id);
    expect(ap).toMatchObject({ estado: "APROBADO", aprobadoPor: 92 });
    const f2 = await crearFormatoCheque(A, U, { ...base, nombre: "Banco A alterno" });
    await rechaza(aprobarFormatoCheque(A, U3, f2.id), "FORMATO_APROBADO_VIGENTE");
    await rechaza(aprobarFormatoCheque(A, U2, f.id), "FORMATO_ESTADO_INVALIDO");
    // con formato aprobado se imprime con él; la huella cambia y queda trazada la versión usada
    const s2 = await imprimirCheque(A, U, c1.id, { version: s1.cheque.version, motivo: "Prueba con formato del banco" });
    expect((await PDFLib.load(s2.pdf)).getTitle()).toContain(`BANCO-${f.id}-v1`);
    expect(s2.huella).not.toBe(s1.huella);
    expect((await q("SELECT formato FROM tes_impresiones WHERE cheque_id=? ORDER BY secuencia", [c1.id])).map(r => r.formato)).toEqual([expect.stringContaining("SINTETICO"), `BANCO-${f.id}-v1`]);
    // otra cuenta sigue con el sintético
    // alterar el diseño por fuera de la aplicación no pasa desapercibido
    await q("UPDATE tes_formatos_cheque_lab SET layout=REPLACE(layout,'\"x\":60','\"x\":61') WHERE id=?", [f.id]);
    await rechaza(imprimirCheque(A, U, c1.id, { version: s2.cheque.version, motivo: "Reintento tras alteración" }), "FORMATO_ALTERADO");
    await q("UPDATE tes_formatos_cheque_lab SET layout=REPLACE(layout,'\"x\":61','\"x\":60') WHERE id=?", [f.id]);
    // retiro con motivo; sin formato vigente vuelve el sintético; versión nueva incrementa
    await rechaza(retirarFormatoCheque(A, U2, f.id, "corto"), "MOTIVO_REQUERIDO");
    expect((await retirarFormatoCheque(A, U2, f.id, "Cambio de diseño del banco")).estado).toBe("RETIRADO");
    const s3 = await imprimirCheque(A, U, c1.id, { version: s2.cheque.version, motivo: "Reimpresión sin formato vigente" });
    expect((await PDFLib.load(s3.pdf)).getTitle()).toContain("formato sintético");
    expect((await crearFormatoCheque(A, U, base)).version).toBe(2);
    expect((await listarFormatosCheque(A)).map(x => x.estado).sort()).toEqual(["BORRADOR", "BORRADOR", "RETIRADO"].sort());
    expect(await listarFormatosCheque(B)).toEqual([]);
    // la base impide aprobarse a sí mismo aunque se salte la aplicación
    const e = await state.pool!.query("UPDATE tes_formatos_cheque_lab SET estado='APROBADO', aprobado_por=creado_por WHERE id=?", [f2.id]).then(() => null, x => x);
    expect(e).not.toBeNull();
  });

  it("H12 (MIL-CONSOL-06 A): muestra controlada, vista previa sin registrar impresión, verificación de huella y de la muestra, historial y sintético obligatorio", async () => {
    const { crearFormatoCheque, aprobarFormatoCheque, historialFormatoCheque, verificarFormatoCheque, vistaPreviaFormatoCheque, validarMuestra } = await import("./formatos-cheque");
    const layout = { ancho: 612, alto: 252, campos: [
      { campo: "numero", x: 500, y: 20, tam: 10, alinear: "derecha" }, { campo: "fecha", x: 420, y: 50, tam: 10, alinear: "izquierda" }, { campo: "beneficiario", x: 60, y: 90, tam: 11, alinear: "izquierda", ancho: 400 },
      { campo: "monto", x: 450, y: 90, tam: 11, alinear: "derecha", ancho: 140 }, { campo: "monto_letras", x: 60, y: 120, tam: 9, alinear: "izquierda", ancho: 500 }] };
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const base = { cuentaBancariaId: bancoA2, nombre: "Formato muestra controlada", muestraRef: "MUESTRA SINTÉTICA lote 7", layout };
    await rechaza(crearFormatoCheque(A, U, { ...base, muestraBase64: png, muestraTipo: "text/html" }), "MUESTRA_TIPO_INVALIDO");
    await rechaza(crearFormatoCheque(A, U, { ...base, muestraBase64: Buffer.from("<script>x</script>").toString("base64"), muestraTipo: "image/png" }), "MUESTRA_INVALIDA");   // la firma real no corresponde al tipo declarado
    await rechaza(crearFormatoCheque(A, U, { ...base, muestraBase64: "A".repeat(300 * 1024), muestraTipo: "image/png" }), "MUESTRA_INVALIDA");   // mayor de 200 KB
    expect(validarMuestra({})).toBeNull();
    const f = await crearFormatoCheque(A, U, { ...base, muestraBase64: png, muestraTipo: "image/png" });
    expect(f).toMatchObject({ estado: "BORRADOR", muestraTipo: "image/png", esSintetico: true }); expect(f.muestraHuella).toMatch(/^[a-f0-9]{64}$/);
    expect(await verificarFormatoCheque(A, f.id)).toMatchObject({ disenoIntegro: true, muestraIntegra: true });
    await rechaza(verificarFormatoCheque(B, f.id), "FORMATO_NO_ENCONTRADO");
    const antes = Number((await q("SELECT COUNT(*) n FROM tes_impresiones"))[0].n);
    const pdf = await vistaPreviaFormatoCheque(A, f.id);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF"); expect(Number((await q("SELECT COUNT(*) n FROM tes_impresiones"))[0].n)).toBe(antes);   // la vista previa no imprime ni consume nada
    await rechaza(vistaPreviaFormatoCheque(B, f.id), "FORMATO_NO_ENCONTRADO");
    // Alteración de la muestra fuera de la aplicación: la verificación la detecta
    await q("UPDATE tes_formatos_cheque_lab SET muestra_datos=CONCAT(muestra_datos,'x') WHERE id=?", [f.id]);
    expect(await verificarFormatoCheque(A, f.id)).toMatchObject({ disenoIntegro: true, muestraIntegra: false });
    await q("UPDATE tes_formatos_cheque_lab SET muestra_datos=SUBSTRING(muestra_datos,1,CHAR_LENGTH(muestra_datos)-1) WHERE id=?", [f.id]);
    await aprobarFormatoCheque(A, U2, f.id);
    const h = await historialFormatoCheque(A, bancoA2, "Formato muestra controlada");
    expect(h.versiones.map(v => v.estado)).toEqual(["APROBADO"]); expect(h.eventos.map(e => e.accion)).toEqual(["CREAR", "APROBAR"]);
    expect((await historialFormatoCheque(B, bancoA2, "Formato muestra controlada")).versiones).toEqual([]);
    // La base impide un formato no sintético
    expect(await state.pool!.query("UPDATE tes_formatos_cheque_lab SET es_sintetico=0 WHERE id=?", [f.id]).then(() => null, x => x)).not.toBeNull();
  });

  it("concurrencia: vouchers únicos y consecutivos; emisión sin números duplicados ni sobrantes; doble emisión y doble anulación", async () => {
    // 1) 8 autorizaciones simultáneas → 8 vouchers distintos y consecutivos
    const solicitados = [];
    for (let i = 0; i < 8; i++) { const d = await nuevo(); solicitados.push(await solicitarDesembolso(A, U, d.id, { version: d.version })); }
    const r1 = await Promise.allSettled(solicitados.map((d, i) => autorizarDesembolso(A, i % 2 ? U2 : U3, d.id, { version: d.version })));
    expect(r1.every(x => x.status === "fulfilled")).toBe(true);
    const nums = r1.map(x => Number((x as PromiseFulfilledResult<{ numeroVoucher: string }>).value.numeroVoucher.split("-")[1])).sort((x, y) => x - y);
    expect(new Set(nums).size).toBe(8); expect(nums[7] - nums[0]).toBe(7);
    // 2) 6 emisiones simultáneas sobre una chequera de 4 números → 4 cheques, 2 rechazos, nada duplicado
    await crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 6001, numeroFinal: 6004 });
    const ch = (await listarChequeras(A, bancoA)).find(c => c.numeroInicial === 6001)!;
    const aut = []; for (let i = 0; i < 6; i++) aut.push(await autorizado({ instrumento: "CHEQUE" }));
    const r2 = await Promise.allSettled(aut.map(d => emitirCheque(A, U, d.id, { version: d.version, chequeraId: ch.id })));
    expect(r2.filter(x => x.status === "fulfilled")).toHaveLength(4);
    expect(codigos(r2).every(c => c === "CHEQUERA_AGOTADA" || c === "CHEQUERA_NO_ACTIVA")).toBe(true);
    expect((await q("SELECT numero FROM tes_cheques WHERE chequera_id=? ORDER BY numero", [ch.id])).map(r => Number(r.numero))).toEqual([6001, 6002, 6003, 6004]);
    expect((await q("SELECT COUNT(*) n FROM tes_cheque_numeros WHERE chequera_id=?", [ch.id]))[0].n).toBe(4);
    expect((await q("SELECT COUNT(*) n FROM tes_desembolsos WHERE estado='AUTORIZADO' AND instrumento='CHEQUE' AND id IN (?)", [aut.map(d => d.id)]))[0].n).toBe(2);   // los rechazados siguen autorizados
    // 3) el MISMO desembolso emitido 5 veces a la vez → un solo cheque
    await crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 7001, numeroFinal: 7010 });
    const ch2 = (await listarChequeras(A, bancoA)).find(c => c.numeroInicial === 7001)!;
    const uno = await autorizado({ instrumento: "CHEQUE" });
    const r3 = await Promise.allSettled(Array.from({ length: 5 }, () => emitirCheque(A, U, uno.id, { version: uno.version, chequeraId: ch2.id })));
    expect(r3.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await q("SELECT COUNT(*) n FROM tes_cheques WHERE desembolso_id=?", [uno.id]))[0].n).toBe(1);
    expect((await q("SELECT COUNT(*) n FROM tes_cheque_numeros WHERE chequera_id=?", [ch2.id]))[0].n).toBe(1);
    // 4) doble anulación simultánea → una sola; el número queda anulado una vez
    const ck = (await listarCheques(A, { cuentaBancariaId: bancoA })).find(c => c.desembolsoId === uno.id)!;
    const r4 = await Promise.allSettled([1, 2, 3].map(() => anularCheque(A, U, ck.id, { version: ck.version, motivo: "Prueba de concurrencia" })));
    expect(r4.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await q("SELECT estado FROM tes_cheque_numeros WHERE id=(SELECT numero_id FROM tes_cheques WHERE id=?)", [ck.id]))[0].estado).toBe("ANULADO");
  });

  it("restricciones de base de datos: el esquema impide estados incoherentes aunque se salte la aplicación", async () => {
    const d = await nuevo();
    await expect(state.pool!.query("UPDATE tes_desembolsos SET estado='ANULADO' WHERE id=?", [d.id])).rejects.toThrow(/CONSTRAINT `ck_tes_des_anul` failed/);
    await expect(state.pool!.query("UPDATE tes_desembolsos SET monto=0 WHERE id=?", [d.id])).rejects.toThrow(/CONSTRAINT `ck_tes_des_monto` failed/);
    await expect(state.pool!.query("UPDATE tes_desembolsos SET estado='PAGADO' WHERE id=?", [d.id])).rejects.toThrow(/CONSTRAINT `ck_tes_des_estado` failed/);
    await expect(state.pool!.query("UPDATE tes_desembolsos SET autorizado_por=91 WHERE id=?", [d.id])).rejects.toThrow(/CONSTRAINT `ck_tes_des_firma` failed/);
    const ck = (await listarCheques(A))[0];
    await expect(state.pool!.query("UPDATE tes_cheques SET estado='ENTREGADO' WHERE id=?", [ck.id])).rejects.toThrow(/CONSTRAINT `ck_tes_cheq_entrega` failed|CONSTRAINT `ck_tes_cheq_anul` failed/);
    await expect(state.pool!.query("INSERT INTO tes_desembolso_firmas (empresa_id, entidad_id, desembolso_id, orden, usuario_id) VALUES (1,10,?,1,91),(1,10,?,2,91)", [d.id, d.id])).rejects.toThrow();   // un usuario no firma dos veces
    // otra entidad no puede apuntar a un desembolso ajeno (FK compuesta)
    await expect(state.pool!.query("INSERT INTO tes_desembolso_firmas (empresa_id, entidad_id, desembolso_id, orden, usuario_id) VALUES (1,11,?,1,91)", [d.id])).rejects.toThrow();
  });
});
