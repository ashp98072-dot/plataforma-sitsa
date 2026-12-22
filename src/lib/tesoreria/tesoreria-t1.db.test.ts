import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: unknown[] = []) => (await state.pool!.query(s, p))[0] }));
import { actualizarCuentaBancaria, crearCuentaBancaria, listarCuentasBancarias } from "./cuentas";
import { anularNumero, cambiarEstadoChequera, consumirNumero, crearChequera, inutilizarNumero, listarChequeras, listarEventos, listarNumeros } from "./chequeras";
import { guardarPolitica, obtenerPolitica } from "./politica";

/**
 * Tesorería T1 contra MariaDB DESECHABLE (nunca una base real):
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria --no-file-parallelism
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_PORT=3411 TES_EXIGIR_11_8_9=SI ...   (CI)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_t1_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const U = { id: 91 }, U2 = { id: 92 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };

describe.skipIf(!habilitado)("Tesorería T1 / MariaDB desechable", () => {
  beforeAll(async () => {
    process.env.MIL_PERFIL_RESTRINGIDO_SIN_B1 = "SI";   // perfil restringido explícito: este arnés no instala el esquema fiscal B1
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
    await state.pool.query(`
      CREATE TABLE usuarios(id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO usuarios VALUES(91),(92);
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
  });
  afterAll(async () => { await state.pool?.end(); if (admin) { await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let bancoA: number, bancoA2: number, bancoB: number;

  it("cuentas bancarias: alta, duplicado, inactiva, de otra entidad y edición con historial", async () => {
    bancoA = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "gtq" })).id;
    bancoA2 = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco Y", alias: "Secundaria", moneda: "USD", referencia: "000-1" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco X", alias: "Operativa B", moneda: "GTQ" })).id;
    await rechaza(crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Z", alias: "Z", moneda: "GTQ" }), "CUENTA_BANCARIA_DUPLICADA");
    await rechaza(crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1103"), banco: "Z", alias: "Z", moneda: "GTQ" }), "CUENTA_CONTABLE_INACTIVA");
    await rechaza(crearCuentaBancaria(A, U, { cuentaContableId: await cc(B, "1101"), banco: "Z", alias: "Z", moneda: "GTQ" }), "CUENTA_CONTABLE_INEXISTENTE");
    await rechaza(crearCuentaBancaria(A, U, { cuentaContableId: await cc(OTRA, "1101"), banco: "Z", alias: "Z", moneda: "GTQ" }), "CUENTA_CONTABLE_INEXISTENTE");
    await rechaza(crearCuentaBancaria(A, U, { cuentaContableId: 1, banco: "Z", alias: "Z", moneda: "QUETZAL" }), "CAMPO_INVALIDO");
    expect((await listarCuentasBancarias(A)).map(c => c.id).sort()).toEqual([bancoA, bancoA2].sort());
    expect((await listarCuentasBancarias(B)).map(c => c.id)).toEqual([bancoB]);
    expect((await listarCuentasBancarias(OTRA))).toEqual([]);
    const ed = await actualizarCuentaBancaria(A, U, bancoA, { alias: "Operativa principal" });
    expect(ed.alias).toBe("Operativa principal");
    await rechaza(actualizarCuentaBancaria(A, U, bancoA, { moneda: "USD" }), "CAMPO_INMUTABLE");
    await rechaza(actualizarCuentaBancaria(B, U, bancoA, { alias: "x" }), "NO_ENCONTRADO");
  });

  it("política: sin configurar la numeración falla cerrado; configurada es provisional", async () => {
    expect((await obtenerPolitica(A)).configurada).toBe(false);
    await crearChequera(A, U, { cuentaBancariaId: bancoA, serie: "", numeroInicial: 1, numeroFinal: 5 });
    const ch = (await listarChequeras(A, bancoA))[0];
    await rechaza(consumirNumero(A, U, ch.id, { claveIdempotencia: "clave-politica-1" }), "POLITICA_NO_CONFIGURADA");
    expect((await listarNumeros(A, ch.id))).toEqual([]);
    const p = await guardarPolitica(A, U, { numeracionCheque: "AL_EMITIR" });
    expect(p).toMatchObject({ configurada: true, numeracionCheque: "AL_EMITIR", provisional: true, segundaFirmaDesde: null, vigenciaChequeDias: null });
    await rechaza(guardarPolitica(A, U, { numeracionCheque: "AL_PREPARAR" }), "CAMPO_INVALIDO");
    // otra entidad NO hereda la política
    expect((await obtenerPolitica(B)).configurada).toBe(false);
  });

  it("chequeras: rangos válidos, traslapes (también concurrentes) y aislamiento", async () => {
    await rechaza(crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 5, numeroFinal: 4 }), "RANGO_INVALIDO");
    await rechaza(crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 1, numeroFinal: 200000 }), "RANGO_INVALIDO");
    await rechaza(crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: "abc", numeroFinal: 9 }), "CAMPO_INVALIDO");
    await rechaza(crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 5, numeroFinal: 9 }), "RANGO_TRASLAPADO");     // 1-5 existente
    await crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 6, numeroFinal: 10 });                                  // adyacente sí
    await crearChequera(A, U, { cuentaBancariaId: bancoA, serie: "B", numeroInicial: 1, numeroFinal: 10 });                       // otra serie sí
    await crearChequera(A, U, { cuentaBancariaId: bancoA2, numeroInicial: 1, numeroFinal: 10 });                                  // otra cuenta sí
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => crearChequera(A, U, { cuentaBancariaId: bancoA, numeroInicial: 100, numeroFinal: 150 })));
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(r.filter(x => x.status === "rejected").every(x => (x as PromiseRejectedResult).reason.codigo === "RANGO_TRASLAPADO")).toBe(true);
    await rechaza(crearChequera(B, U, { cuentaBancariaId: bancoA, numeroInicial: 500, numeroFinal: 600 }), "NO_ENCONTRADO");       // cuenta de otra entidad
    await rechaza(crearChequera(OTRA, U, { cuentaBancariaId: bancoA, numeroInicial: 500, numeroFinal: 600 }), "NO_ENCONTRADO");   // y de otra empresa
    expect(await listarChequeras(B)).toEqual([]);
    expect(await listarChequeras(OTRA)).toEqual([]);
  });

  it("numeración: consecutivos, idempotente, inutilizar/anular sin reutilizar y agotamiento", async () => {
    const ch = (await listarChequeras(A, bancoA)).find(c => c.numeroInicial === 1 && c.serie === "")!;
    const n1 = await consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0001", referencia: "voucher-1" });
    expect(n1.numero).toMatchObject({ numero: 1, estado: "CONSUMIDO", serie: "" });
    const rep = await consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0001", referencia: "voucher-1" });
    expect(rep.repetido).toBe(true); expect(rep.numero.id).toBe(n1.numero.id);
    await rechaza(consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0001", referencia: "otro" }), "IDEMPOTENCIA_CONFLICTO");
    await rechaza(consumirNumero(A, U, ch.id, { claveIdempotencia: "corta" }), "CAMPO_INVALIDO");
    const n2 = await consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0002" });
    expect(n2.numero.numero).toBe(2);
    await rechaza(inutilizarNumero(A, U, ch.id, {}), "CAMPO_INVALIDO");                                  // motivo obligatorio
    const n3 = await inutilizarNumero(A, U, ch.id, { motivo: "Cheque dañado en la impresora" });
    expect(n3.numero).toMatchObject({ numero: 3, estado: "ANULADO" });
    const anulado = await anularNumero(A, U2, n2.numero.id, { motivo: "Emisión cancelada" });
    expect(anulado.estado).toBe("ANULADO");
    await rechaza(anularNumero(A, U2, n2.numero.id, { motivo: "otra vez" }), "TRANSICION_INVALIDA");
    await rechaza(anularNumero(B, U2, n1.numero.id, { motivo: "fuga" }), "NO_ENCONTRADO");              // otra entidad no puede anular
    const n4 = await consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0004" });
    expect(n4.numero.numero).toBe(4);                                                                    // 2 y 3 no se reutilizan
    const n5 = await consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0005" });
    expect(n5.chequera).toMatchObject({ estado: "AGOTADA", disponibles: 0 });
    await rechaza(consumirNumero(A, U, ch.id, { claveIdempotencia: "emision-0006" }), "CHEQUERA_NO_ACTIVA");
    expect((await listarNumeros(A, ch.id)).map(n => `${n.numero}:${n.estado}`)).toEqual(["5:CONSUMIDO", "4:CONSUMIDO", "3:ANULADO", "2:ANULADO", "1:CONSUMIDO"]);
    expect(await listarNumeros(B, ch.id)).toEqual([]);                                                   // otra entidad no ve los números
  });

  it("concurrencia: 60 emisiones simultáneas sobre 40 números → 40 únicos consecutivos, 20 rechazos, sin duplicados", async () => {
    await crearChequera(A, U, { cuentaBancariaId: bancoA2, serie: "C", numeroInicial: 1000, numeroFinal: 1039 });
    const ch = (await listarChequeras(A, bancoA2)).find(c => c.serie === "C")!;
    const res = await Promise.allSettled(Array.from({ length: 60 }, (_, i) => consumirNumero(A, i % 2 ? U : U2, ch.id, { claveIdempotencia: `concurrente-${String(i).padStart(3, "0")}` })));
    const ok = res.filter(r => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof consumirNumero>>>[];
    const fallos = res.filter(r => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(40);
    expect(fallos).toHaveLength(20);
    expect(fallos.every(f => ["CHEQUERA_NO_ACTIVA", "CHEQUERA_AGOTADA", "CONFLICTO_CONCURRENCIA"].includes(f.reason.codigo))).toBe(true);
    const nums = ok.map(r => r.value.numero.numero).sort((a, b) => a - b);
    expect(nums).toEqual(Array.from({ length: 40 }, (_, i) => 1000 + i));
    const [fila] = await q("SELECT COUNT(*) n, COUNT(DISTINCT numero) d FROM tes_cheque_numeros WHERE chequera_id=?", [ch.id]);
    expect(Number(fila.n)).toBe(40); expect(Number(fila.d)).toBe(40);
  });

  it("reintentos concurrentes con la MISMA clave devuelven el mismo número", async () => {
    await crearChequera(A, U, { cuentaBancariaId: bancoA2, serie: "D", numeroInicial: 1, numeroFinal: 50 });
    const ch = (await listarChequeras(A, bancoA2)).find(c => c.serie === "D")!;
    const res = await Promise.allSettled(Array.from({ length: 10 }, () => consumirNumero(A, U, ch.id, { claveIdempotencia: "misma-clave-001", referencia: "v-9" })));
    const vals = res.filter(r => r.status === "fulfilled").map(r => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof consumirNumero>>>).value.numero.numero);
    expect(new Set(vals).size).toBe(1);
    expect(Number((await q("SELECT COUNT(*) n FROM tes_cheque_numeros WHERE chequera_id=?", [ch.id]))[0].n)).toBe(1);
  });

  it("estados de chequera: suspender bloquea, versión obsoleta, cerrar exige motivo, cuenta con chequeras abiertas no se desactiva", async () => {
    await crearChequera(A, U, { cuentaBancariaId: bancoA2, serie: "E", numeroInicial: 1, numeroFinal: 5 });
    let ch = (await listarChequeras(A, bancoA2)).find(c => c.serie === "E")!;
    await rechaza(cambiarEstadoChequera(A, U, ch.id, { accion: "SUSPENDER", version: ch.version }), "CAMPO_INVALIDO");   // motivo
    const s = await cambiarEstadoChequera(A, U, ch.id, { accion: "SUSPENDER", version: ch.version, motivo: "Extravío en investigación" });
    expect(s.estado).toBe("SUSPENDIDA");
    await rechaza(cambiarEstadoChequera(A, U, ch.id, { accion: "SUSPENDER", version: ch.version, motivo: "x" }), "VERSION_OBSOLETA");
    await rechaza(consumirNumero(A, U, ch.id, { claveIdempotencia: "suspendida-01" }), "CHEQUERA_NO_ACTIVA");
    await rechaza(actualizarCuentaBancaria(A, U, bancoA2, { activa: false }), "CHEQUERAS_ABIERTAS");
    const r = await cambiarEstadoChequera(A, U, ch.id, { accion: "REACTIVAR", version: s.version });
    expect(r.estado).toBe("ACTIVA");
    await rechaza(cambiarEstadoChequera(B, U, ch.id, { accion: "CERRAR", version: r.version, motivo: "fuga" }), "NO_ENCONTRADO");
    const c = await cambiarEstadoChequera(A, U, ch.id, { accion: "CERRAR", version: r.version, motivo: "Fin de uso" });
    expect(c.estado).toBe("CERRADA");
    await rechaza(cambiarEstadoChequera(A, U, ch.id, { accion: "REACTIVAR", version: c.version }), "TRANSICION_INVALIDA");
    // un rango cerrado no se puede volver a crear
    await rechaza(crearChequera(A, U, { cuentaBancariaId: bancoA2, serie: "E", numeroInicial: 1, numeroFinal: 5 }), "RANGO_TRASLAPADO");
    ch = (await listarChequeras(A, bancoA2)).find(x => x.serie === "E")!; expect(ch.estado).toBe("CERRADA");
  });

  it("restricciones de base de datos: duplicado, anulado sin motivo, borrado y rango incoherente", async () => {
    const ch = (await listarChequeras(A, bancoA)).find(c => c.numeroInicial === 1 && c.serie === "")!;
    const ins = (n: number, estado: string, motivo: string | null, anul: number | null) => state.pool!.query(
      `INSERT INTO tes_cheque_numeros (empresa_id,entidad_id,cuenta_bancaria_id,chequera_id,serie,numero,estado,motivo,usuario_id,anulado_por,anulado_en) VALUES (1,10,?,?,'',?,?,?,91,?,${anul ? "NOW(3)" : "NULL"})`, [bancoA, ch.id, n, estado, motivo, anul]);
    await expect(ins(1, "CONSUMIDO", null, null)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(ins(77, "ANULADO", null, 91)).rejects.toThrow(/CONSTRAINT `ck_tes_num_anul` failed/);
    await expect(state.pool!.query("DELETE FROM tes_chequeras WHERE id=?", [ch.id])).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(state.pool!.query("UPDATE tes_chequeras SET siguiente_numero=999 WHERE id=?", [ch.id])).rejects.toThrow(/CONSTRAINT `ck_tes_chq_rango` failed/);
    // FK compuesta: una chequera no puede apuntar a la cuenta bancaria de otra entidad
    await expect(state.pool!.query("INSERT INTO tes_chequeras (empresa_id,entidad_id,cuenta_bancaria_id,numero_inicial,numero_final,siguiente_numero,creado_por) VALUES (1,11,?,1,2,1,91)", [bancoA])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("historial: cada operación deja evento y los eventos no se filtran entre entidades", async () => {
    const evA = await listarEventos(A, { limite: 500 });
    const acciones = new Set(evA.map(e => `${e.objeto}:${e.accion}`));
    for (const esperado of ["CUENTA:CREAR", "CUENTA:EDITAR", "POLITICA:GUARDAR", "CHEQUERA:CREAR", "CHEQUERA:SUSPENDER", "CHEQUERA:REACTIVAR", "CHEQUERA:CERRAR", "CHEQUERA:AGOTAR", "NUMERO:CONSUMIR", "NUMERO:INUTILIZAR", "NUMERO:ANULAR"]) expect(acciones.has(esperado), esperado).toBe(true);
    expect(evA.every(e => [91, 92].includes(e.usuarioId))).toBe(true);
    const evB = await listarEventos(B, { limite: 500 });
    expect(evB.map(e => e.objeto).sort()).toEqual(["CUENTA"]);   // solo el alta de su propia cuenta
    expect(await listarEventos(OTRA)).toEqual([]);
  });
});
