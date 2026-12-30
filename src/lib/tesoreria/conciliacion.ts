import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { centavos } from "./desembolsos";

/**
 * T4 — Conciliación bancaria persistente (LABORATORIO, formato de extracto SINTÉTICO).
 * Nada de esto es una política contable definitiva: el formato SINTETICO-CSV-1 y las reglas de cruce son provisionales hasta contar con extractos reales y con
 * la política de la empresa. Convención: monto negativo = débito. La conciliación SOLO cambia estado operativo (desembolso EMITIDO→LIQUIDADO, cheque ENTREGADO→COBRADO);
 * el asiento contable correspondiente depende del contrato con Codex (no se genera aquí).
 * Orden de bloqueos: empresa → entidad → cuenta bancaria → línea → desembolso → cheque → eventos.
 */
export const FORMATO_EXTRACTO = "SINTETICO-CSV-1";
export type LineaEntrada = { fecha: string; descripcion: string; referencia: string | null; monto: string };
export type Extracto = { id: number; cuentaBancariaId: number; formato: string; periodoDesde: string; periodoHasta: string; saldoInicial: string; saldoFinal: string; huella: string; lineas: number; pendientes: number };
export type Linea = { id: number; extractoId: number; lineaNo: number; fecha: string; descripcion: string; referencia: string | null; monto: string; estado: "PENDIENTE" | "CONCILIADA"; desembolsoId: number | null; conciliacionId: number | null };

const fechaOk = (v: unknown, campo: string) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new ErrorTes(`${campo} inválida (AAAA-MM-DD).`, 400, "CAMPO_INVALIDO");
  return v;
};
const montoFirmado = (v: unknown, campo: string): string => {
  const t = typeof v === "number" ? v.toFixed(2) : typeof v === "string" ? v.trim() : "";
  if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(t)) throw new ErrorTes(`${campo} inválido.`, 400, "CAMPO_INVALIDO");
  const neg = t.startsWith("-"), c = centavos(neg ? t.slice(1) : t);
  const abs = (Number(c) / 100).toFixed(2);
  return neg && c !== BigInt(0) ? `-${abs}` : abs;
};
const firmadoCentavos = (m: string) => (m.startsWith("-") ? -centavos(m.slice(1)) : centavos(m));
const dec = (c: bigint) => `${c < BigInt(0) ? "-" : ""}${(c < BigInt(0) ? -c : c) / BigInt(100)}.${String((c < BigInt(0) ? -c : c) % BigInt(100)).padStart(2, "0")}`;

/** Parser del formato SINTÉTICO: cabecera `fecha,descripcion,referencia,monto`, separador coma, sin comillas (las descripciones no pueden llevar comas). */
export function parsearCsvSintetico(texto_: string): LineaEntrada[] {
  const filas = texto_.replace(/^﻿/, "").split(/\r?\n/).map(f => f.trim()).filter(Boolean);
  if (!filas.length || filas[0].toLowerCase() !== "fecha,descripcion,referencia,monto") throw new ErrorTes("Formato de extracto no reconocido (se esperaba SINTETICO-CSV-1: fecha,descripcion,referencia,monto).", 400, "FORMATO_EXTRACTO");
  return filas.slice(1).map((f, i) => {
    const p = f.split(",");
    if (p.length !== 4) throw new ErrorTes(`Línea ${i + 1} del extracto con ${p.length} columnas (se esperaban 4).`, 400, "FORMATO_EXTRACTO");
    return { fecha: p[0].trim(), descripcion: p[1].trim(), referencia: p[2].trim() || null, monto: p[3].trim() };
  });
}

const huellaExtracto = (cuenta: number, ini: string, fin: string, lineas: LineaEntrada[], d: string, h: string) =>
  createHash("sha256").update(JSON.stringify([FORMATO_EXTRACTO, cuenta, d, h, ini, fin, lineas.map(l => [l.fecha, l.descripcion, l.referencia, l.monto])])).digest("hex");

export async function importarExtracto(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<Extracto & { repetido: boolean }> {
  const cuentaId = entero(d.cuentaBancariaId, "Cuenta bancaria");
  const crudas: LineaEntrada[] = typeof d.csv === "string" ? parsearCsvSintetico(d.csv) : Array.isArray(d.lineas) ? (d.lineas as LineaEntrada[]) : (() => { throw new ErrorTes("Envía `csv` (SINTETICO-CSV-1) o `lineas`.", 400, "CAMPO_INVALIDO"); })();
  if (!crudas.length) throw new ErrorTes("El extracto no tiene líneas.", 400, "CAMPO_INVALIDO");
  if (crudas.length > 5000) throw new ErrorTes("El extracto excede 5000 líneas.", 400, "CAMPO_INVALIDO");
  const lineas = crudas.map((l, i) => ({
    fecha: fechaOk(l?.fecha, `Fecha de la línea ${i + 1}`),
    descripcion: texto(l?.descripcion, `Descripción de la línea ${i + 1}`, 300)!,
    referencia: texto(l?.referencia, `Referencia de la línea ${i + 1}`, 80, false),
    monto: montoFirmado(l?.monto, `Monto de la línea ${i + 1}`),
  }));
  if (lineas.some(l => firmadoCentavos(l.monto) === BigInt(0))) throw new ErrorTes("Una línea del extracto tiene monto cero.", 400, "CAMPO_INVALIDO");
  const ini = montoFirmado(d.saldoInicial, "Saldo inicial"), fin = montoFirmado(d.saldoFinal, "Saldo final");
  const suma = lineas.reduce((s, l) => s + firmadoCentavos(l.monto), firmadoCentavos(ini));
  if (suma !== firmadoCentavos(fin)) throw new ErrorTes(`El extracto no cuadra: saldo inicial + movimientos = ${dec(suma)}, pero el saldo final declarado es ${fin}.`, 400, "EXTRACTO_DESCUADRADO");
  const fechas = lineas.map(l => l.fecha).sort();
  const desde = fechas[0], hasta = fechas[fechas.length - 1];
  const huella = huellaExtracto(cuentaId, ini, fin, lineas, desde, hasta);
  return conTxTes(a, actor, async c => {
    const cuenta = await bloquear(c, "SELECT id, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    if (!cuenta.length) throw ErroresTes.noEncontrado("Cuenta bancaria");
    const previo = await bloquear(c, "SELECT id FROM tes_extractos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND huella=?", [a.empresaId, a.entidadId, cuentaId, huella]);
    if (previo.length) return { ...(await leerExtractoTx(c, a, Number(previo[0].id))), repetido: true };
    const [ins] = await c.query<ResultSetHeader>(
      "INSERT INTO tes_extractos (empresa_id, entidad_id, cuenta_bancaria_id, formato, periodo_desde, periodo_hasta, saldo_inicial, saldo_final, huella, importado_por) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, cuentaId, FORMATO_EXTRACTO, desde, hasta, ini, fin, huella, actor.id]);
    const id = ins.insertId;
    for (let i = 0; i < lineas.length; i += 500) {
      const lote = lineas.slice(i, i + 500);
      await c.query("INSERT INTO tes_extracto_lineas (empresa_id, entidad_id, extracto_id, cuenta_bancaria_id, linea_no, fecha, descripcion, referencia, monto) VALUES ?",
        [lote.map((l, j) => [a.empresaId, a.entidadId, id, cuentaId, i + j + 1, l.fecha, l.descripcion, l.referencia, l.monto])]);
    }
    await registrarEvento(c, a, actor, { objeto: "EXTRACTO", objetoId: id, accion: "IMPORTAR", nuevo: "IMPORTADO", detalle: { formato: FORMATO_EXTRACTO, lineas: lineas.length, huella, saldoInicial: ini, saldoFinal: fin } });
    return { ...(await leerExtractoTx(c, a, id)), repetido: false };
  });
}

async function leerExtractoTx(c: Pick<PoolConnection, "query">, a: AmbitoTes, id: number): Promise<Extracto> {
  const [r] = await c.query<RowDataPacket[]>(
    `SELECT e.id, e.cuenta_bancaria_id, e.formato, DATE_FORMAT(e.periodo_desde,'%Y-%m-%d') pd, DATE_FORMAT(e.periodo_hasta,'%Y-%m-%d') ph, e.saldo_inicial, e.saldo_final, e.huella,
       (SELECT COUNT(*) FROM tes_extracto_lineas l WHERE l.extracto_id=e.id) lineas, (SELECT COUNT(*) FROM tes_extracto_lineas l WHERE l.extracto_id=e.id AND l.estado='PENDIENTE') pendientes
     FROM tes_extractos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.id=?`, [a.empresaId, a.entidadId, id]);
  if (!r.length) throw ErroresTes.noEncontrado("Extracto");
  const x = r[0];
  return { id: Number(x.id), cuentaBancariaId: Number(x.cuenta_bancaria_id), formato: x.formato, periodoDesde: x.pd, periodoHasta: x.ph, saldoInicial: String(x.saldo_inicial), saldoFinal: String(x.saldo_final), huella: x.huella, lineas: Number(x.lineas), pendientes: Number(x.pendientes) };
}
export const obtenerExtracto = (a: AmbitoTes, id: number) => leerExtractoTx(getPool(), a, entero(id, "Extracto"));
export async function listarExtractos(a: AmbitoTes, f: { cuentaBancariaId?: number } = {}): Promise<Extracto[]> {
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT id FROM tes_extractos WHERE empresa_id=? AND entidad_id=? ${f.cuentaBancariaId ? "AND cuenta_bancaria_id=?" : ""} ORDER BY id DESC LIMIT 200`,
    f.cuentaBancariaId ? [a.empresaId, a.entidadId, f.cuentaBancariaId] : [a.empresaId, a.entidadId]);
  // B10: lectura por LOTES pequeños (antes: hasta 200 extractos en paralelo, cada uno con varias consultas, llenaban la cola del pool de 15 conexiones con UN solo usuario). Mismo resultado y mismo orden.
  const salida: Extracto[] = [];
  for (let i = 0; i < r.length; i += 4) salida.push(...await Promise.all(r.slice(i, i + 4).map(x => leerExtractoTx(getPool(), a, Number(x.id)))));
  return salida;
}
export async function listarLineas(a: AmbitoTes, extractoId: number, f: { estado?: string } = {}): Promise<Linea[]> {
  if (f.estado && f.estado !== "PENDIENTE" && f.estado !== "CONCILIADA") throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO");
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT l.id, l.extracto_id, l.linea_no, DATE_FORMAT(l.fecha,'%Y-%m-%d') fecha, l.descripcion, l.referencia, l.monto, l.estado, k.desembolso_id, k.id conciliacion_id
     FROM tes_extracto_lineas l LEFT JOIN tes_conciliaciones k ON k.linea_id=l.id AND k.activa=1
     WHERE l.empresa_id=? AND l.entidad_id=? AND l.extracto_id=? ${f.estado ? "AND l.estado=?" : ""} ORDER BY l.linea_no LIMIT 5000`,
    f.estado ? [a.empresaId, a.entidadId, extractoId, f.estado] : [a.empresaId, a.entidadId, extractoId]);
  return r.map(x => ({ id: Number(x.id), extractoId: Number(x.extracto_id), lineaNo: Number(x.linea_no), fecha: x.fecha, descripcion: x.descripcion, referencia: x.referencia ?? null, monto: String(x.monto),
    estado: x.estado, desembolsoId: x.desembolso_id == null ? null : Number(x.desembolso_id), conciliacionId: x.conciliacion_id == null ? null : Number(x.conciliacion_id) }));
}

/** Candidatos: desembolsos EMITIDOS de la cuenta sin conciliación activa. Un cheque exige estar ENTREGADO (provisional: no se da por cobrado lo que no salió de la empresa). */
async function candidatosTx(c: PoolConnection, a: AmbitoTes, cuentaId: number) {
  return bloquear(c,
    `SELECT d.id, d.instrumento, d.monto, d.moneda, d.numero_voucher, d.referencia_pago, k.id cheque_id, k.estado cheque_estado, k.serie, k.numero
     FROM tes_desembolsos d LEFT JOIN tes_cheques k ON k.desembolso_id=d.id AND k.estado<>'ANULADO'
     WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_bancaria_id=? AND d.estado='EMITIDO' ORDER BY d.id FOR UPDATE`, [a.empresaId, a.entidadId, cuentaId]);
}
const normal = (s: unknown) => String(s ?? "").trim().toUpperCase();
const referenciasDe = (d: RowDataPacket) => [d.numero_voucher, d.referencia_pago, d.numero != null ? String(d.numero) : null, d.numero != null ? `${d.serie}${d.numero}` : null].filter(Boolean).map(normal);

import { contabilizarDesembolso, reversarHecho, TIPO_LIQUIDADO } from "./contabilizacion";
import { prebloquearCadenaDevolucionTx, sincronizarDevolucionDeDesembolsoTx } from "./propagacion-origen-devolucion";
import { exigirCobroNoAnticipadoTx } from "./cheques-posfechados";
async function aplicarTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, linea: RowDataPacket, d: RowDataPacket, tipo: "AUTOMATICA" | "MANUAL", regla: string | null) {
  if (d.instrumento === "CHEQUE") {
    if (!d.cheque_id) throw new ErrorTes("El desembolso con cheque no tiene un cheque vigente.", 409, "TRANSICION_INVALIDA");
    if (d.cheque_estado !== "ENTREGADO") throw new ErrorTes("El cheque debe estar ENTREGADO antes de conciliarlo (hoy: " + d.cheque_estado + ").", 409, "CHEQUE_NO_ENTREGADO");
    await exigirCobroNoAnticipadoTx(c, a, Number(d.cheque_id), linea.fecha instanceof Date ? new Date(linea.fecha.getTime() - linea.fecha.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(linea.fecha).slice(0, 10));   // MIL-CONSOL-07 D (H13)
    await c.query("UPDATE tes_cheques SET estado='COBRADO', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, d.cheque_id]);
  }
  await c.query("UPDATE tes_desembolsos SET estado='LIQUIDADO', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, d.id]);
  await c.query("UPDATE tes_extracto_lineas SET estado='CONCILIADA' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, linea.id]);
  const [ins] = await c.query<ResultSetHeader>("INSERT INTO tes_conciliaciones (empresa_id, entidad_id, linea_id, desembolso_id, tipo, regla, conciliado_por) VALUES (?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, linea.id, d.id, tipo, regla, actor.id]);
  await registrarEvento(c, a, actor, { objeto: "CONCILIACION", objetoId: Number(ins.insertId), accion: tipo === "AUTOMATICA" ? "CONCILIAR_AUTO" : "CONCILIAR", anterior: "EMITIDO", nuevo: "LIQUIDADO", detalle: { lineaId: Number(linea.id), desembolsoId: Number(d.id), regla, monto: String(linea.monto) } });
  const fechaLinea = linea.fecha instanceof Date ? new Date(linea.fecha.getTime() - linea.fecha.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(linea.fecha).slice(0, 10);
  const [dd] = await c.query<RowDataPacket[]>("SELECT moneda, monto FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, d.id]);
  await contabilizarDesembolso(c, a, actor, { tipo: TIPO_LIQUIDADO, origen: { tipo: "TES_CONCILIACION", id: Number(ins.insertId) }, fecha: fechaLinea, moneda: dd[0].moneda, monto: dd[0].monto });
  await sincronizarDevolucionDeDesembolsoTx(c, a, actor.id, Number(d.id), `conciliación ${ins.insertId}`);
  return Number(ins.insertId);
}

export async function cuentaDeExtractoTx(c: PoolConnection, a: AmbitoTes, extractoId: number) {
  const e = await bloquear(c, "SELECT cuenta_bancaria_id FROM tes_extractos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, extractoId]);
  if (!e.length) throw ErroresTes.noEncontrado("Extracto");
  await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, e[0].cuenta_bancaria_id]);
  return Number(e[0].cuenta_bancaria_id);
}

export type ResultadoAuto = { revisadas: number; conciliadas: number; ambiguas: { lineaId: number; desembolsos: number[] }[]; sinCoincidencia: number };
/**
 * Regla provisional REGLA_MONTO_REFERENCIA: débito + mismo monto + la referencia de la línea es el voucher, la referencia de pago o el número del cheque, con UN solo
 * desembolso candidato y UNA sola línea para ese desembolso. Lo ambiguo o sin referencia NO se concilia solo: queda pendiente para la conciliación manual.
 */
export async function conciliarAutomatico(a: AmbitoTes, actor: ActorTes, extractoId: number): Promise<ResultadoAuto> {
  const eid = entero(extractoId, "Extracto");
  return conTxTes(a, actor, async c => {
    { // orden canónico: las devoluciones de anticipo ligadas a los candidatos se bloquean antes que cuenta y desembolsos
      const ex = await bloquear(c, "SELECT cuenta_bancaria_id FROM tes_extractos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, eid]);
      if (ex.length) { const ds = await bloquear(c, "SELECT id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='EMITIDO'", [a.empresaId, a.entidadId, ex[0].cuenta_bancaria_id]); await prebloquearCadenaDevolucionTx(c, a, ds.map(x => Number(x.id))); }
    }
    const cuentaId = await cuentaDeExtractoTx(c, a, eid);
    const lineas = await bloquear(c, "SELECT * FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND extracto_id=? AND estado='PENDIENTE' AND monto<0 ORDER BY linea_no FOR UPDATE", [a.empresaId, a.entidadId, eid]);
    const cands = await candidatosTx(c, a, cuentaId);
    const monedaCuenta = String((await bloquear(c, "SELECT moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, cuentaId]))[0].moneda);
    const coincide = (l: RowDataPacket, d: RowDataPacket) => d.moneda === monedaCuenta && centavos(String(d.monto)) === -firmadoCentavos(String(l.monto)) && !!l.referencia && referenciasDe(d).includes(normal(l.referencia)) && (d.instrumento !== "CHEQUE" || d.cheque_estado === "ENTREGADO");
    const porLinea = new Map<number, number[]>(), porDes = new Map<number, number[]>();
    for (const l of lineas) for (const d of cands) if (coincide(l, d)) {
      porLinea.set(Number(l.id), [...(porLinea.get(Number(l.id)) ?? []), Number(d.id)]);
      porDes.set(Number(d.id), [...(porDes.get(Number(d.id)) ?? []), Number(l.id)]);
    }
    const res: ResultadoAuto = { revisadas: lineas.length, conciliadas: 0, ambiguas: [], sinCoincidencia: 0 };
    for (const l of lineas) {
      const ds = porLinea.get(Number(l.id)) ?? [];
      if (!ds.length) { res.sinCoincidencia++; continue; }
      if (ds.length > 1 || (porDes.get(ds[0]) ?? []).length > 1) { res.ambiguas.push({ lineaId: Number(l.id), desembolsos: ds }); continue; }
      await aplicarTx(c, a, actor, l, cands.find(d => Number(d.id) === ds[0])!, "AUTOMATICA", "REGLA_MONTO_REFERENCIA");
      res.conciliadas++;
    }
    return res;
  });
}

export async function conciliarManual(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<{ conciliacionId: number }> {
  const lid = entero(d.lineaId, "Línea"), did = entero(d.desembolsoId, "Desembolso");
  return conTxTes(a, actor, async c => {
    await prebloquearCadenaDevolucionTx(c, a, [did]);   // orden canónico: anticipo → devolución → cuenta → desembolso
    const pre = await bloquear(c, "SELECT cuenta_bancaria_id FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, lid]);
    if (!pre.length) throw ErroresTes.noEncontrado("Línea de extracto");
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, pre[0].cuenta_bancaria_id]);
    const linea = (await bloquear(c, "SELECT * FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, lid]))[0];
    if (linea.estado !== "PENDIENTE") throw new ErrorTes("La línea ya está conciliada.", 409, "LINEA_YA_CONCILIADA");
    if (firmadoCentavos(String(linea.monto)) >= BigInt(0)) throw new ErrorTes("Solo una línea de débito puede conciliarse con un desembolso.", 409, "LINEA_NO_ES_DEBITO");
    const ds = await bloquear(c,
      `SELECT d.id, d.cuenta_bancaria_id, d.instrumento, d.monto, d.moneda, d.estado, k.id cheque_id, k.estado cheque_estado
       FROM tes_desembolsos d LEFT JOIN tes_cheques k ON k.desembolso_id=d.id AND k.estado<>'ANULADO' WHERE d.empresa_id=? AND d.entidad_id=? AND d.id=? FOR UPDATE`, [a.empresaId, a.entidadId, did]);
    if (!ds.length) throw ErroresTes.noEncontrado("Desembolso");
    const des = ds[0];
    if (Number(des.cuenta_bancaria_id) !== Number(linea.cuenta_bancaria_id)) throw new ErrorTes("El desembolso es de otra cuenta bancaria.", 409, "CUENTA_DISTINTA");
    if (des.estado !== "EMITIDO") throw new ErrorTes(`Solo un desembolso EMITIDO puede conciliarse (hoy: ${des.estado}).`, 409, "TRANSICION_INVALIDA");
    if (centavos(String(des.monto)) !== -firmadoCentavos(String(linea.monto))) throw new ErrorTes("El monto de la línea no coincide con el del desembolso (las diferencias requieren una política de tolerancia aún no definida).", 409, "MONTO_DISTINTO");
    return { conciliacionId: await aplicarTx(c, a, actor, linea, des, "MANUAL", null) };
  });
}

export async function deshacerConciliacion(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<void> {
  const cid = entero(id, "Conciliación"), motivo = texto(d.motivo, "Motivo", 500)!;
  await conTxTes(a, actor, async c => {
    { const previo = await bloquear(c, "SELECT desembolso_id FROM tes_conciliaciones WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, cid]); if (previo.length) await prebloquearCadenaDevolucionTx(c, a, [Number(previo[0].desembolso_id)]); }   // orden canónico
    const pre = await bloquear(c, "SELECT l.cuenta_bancaria_id FROM tes_conciliaciones k JOIN tes_extracto_lineas l ON l.id=k.linea_id WHERE k.empresa_id=? AND k.entidad_id=? AND k.id=?", [a.empresaId, a.entidadId, cid]);
    if (!pre.length) throw ErroresTes.noEncontrado("Conciliación");
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, pre[0].cuenta_bancaria_id]);
    const k = (await bloquear(c, "SELECT * FROM tes_conciliaciones WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cid]))[0];
    if (k.activa !== 1) throw new ErrorTes("La conciliación ya fue deshecha.", 409, "TRANSICION_INVALIDA");
    const des = (await bloquear(c, "SELECT id, instrumento FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, k.desembolso_id]))[0];
    await c.query("UPDATE tes_conciliaciones SET activa=NULL, deshecho_por=?, deshecho_en=CURRENT_TIMESTAMP, motivo_deshacer=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, cid]);
    await c.query("UPDATE tes_extracto_lineas SET estado='PENDIENTE' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, k.linea_id]);
    await c.query("UPDATE tes_desembolsos SET estado='EMITIDO', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, des.id]);
    if (des.instrumento === "CHEQUE") await c.query("UPDATE tes_cheques SET estado='ENTREGADO', version=version+1 WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? AND estado='COBRADO'", [a.empresaId, a.entidadId, des.id]);
    await registrarEvento(c, a, actor, { objeto: "CONCILIACION", objetoId: cid, accion: "DESHACER", anterior: "LIQUIDADO", nuevo: "EMITIDO", motivo, detalle: { lineaId: Number(k.linea_id), desembolsoId: Number(des.id) } });
    await reversarHecho(c, a, actor, { tipo: TIPO_LIQUIDADO, origen: { tipo: "TES_CONCILIACION", id: cid }, motivo, fecha: typeof d.fechaReverso === "string" ? d.fechaReverso : null });
    await sincronizarDevolucionDeDesembolsoTx(c, a, actor.id, Number(des.id), `desconciliación ${cid}`);
  });
}

export type ResumenConciliacion = { extractoId: number; saldoExtracto: string; conciliado: string; conciliadoCreditos: string; pendienteLineas: { debitos: string; creditos: string; cantidad: number }; enTransito: { cantidad: number; total: string }; ingresosEnTransito: { cantidad: number; total: string } };
/** Partida de conciliación: saldo del extracto, líneas aún sin cruzar y desembolsos emitidos que el banco todavía no refleja (en tránsito). */
export async function resumenConciliacion(a: AmbitoTes, extractoId: number): Promise<ResumenConciliacion> {
  const e = await obtenerExtracto(a, extractoId);
  const [l] = await getPool().query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(CASE WHEN estado='PENDIENTE' AND monto<0 THEN -monto END),0) deb, COALESCE(SUM(CASE WHEN estado='PENDIENTE' AND monto>0 THEN monto END),0) cre,
            COUNT(CASE WHEN estado='PENDIENTE' THEN 1 END) n, COALESCE(SUM(CASE WHEN estado='CONCILIADA' AND monto<0 THEN -monto END),0) conc, COALESCE(SUM(CASE WHEN estado='CONCILIADA' AND monto>0 THEN monto END),0) conc_cre
     FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND extracto_id=?`, [a.empresaId, a.entidadId, e.id]);
  const [t] = await getPool().query<RowDataPacket[]>("SELECT COUNT(*) n, COALESCE(SUM(monto),0) total FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='EMITIDO'", [a.empresaId, a.entidadId, e.cuentaBancariaId]);
  // Depósitos en tránsito: ingresos registrados que ningún crédito del extracto ha respaldado aún (tabla T5 de laboratorio; si no existe, no hay ingresos).
  const [ti] = await getPool().query<RowDataPacket[]>("SELECT COUNT(*) n, COALESCE(SUM(monto),0) total FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='REGISTRADO' AND conciliacion='PENDIENTE'", [a.empresaId, a.entidadId, e.cuentaBancariaId])
    .catch((x: { code?: string }) => { if (x?.code === "ER_NO_SUCH_TABLE") return [[{ n: 0, total: "0.00" }] as RowDataPacket[]]; throw x; });
  return { extractoId: e.id, saldoExtracto: e.saldoFinal, conciliado: String(l[0].conc), conciliadoCreditos: String(l[0].conc_cre), pendienteLineas: { debitos: String(l[0].deb), creditos: String(l[0].cre), cantidad: Number(l[0].n) }, enTransito: { cantidad: Number(t[0].n), total: String(t[0].total) }, ingresosEnTransito: { cantidad: Number(ti[0].n), total: String(ti[0].total) } };
}
