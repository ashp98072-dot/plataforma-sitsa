/**
 * MIL-CONSOL-14 P1 (J01 caja chica / J05 arqueos / J04 anticipos y liquidaciones, SOLO laboratorio).
 * Subauxiliar de control por empresa y entidad. NO genera asientos ni ajusta diferencias: un arqueo con faltante o sobrante SE REGISTRA con su observación
 * y queda como evidencia; corregirlo (si procede) es una decisión de Contabilidad. El saldo del fondo nunca es negativo; los movimientos no se editan ni se borran
 * (un error se corrige con un REVERSO único); el anticipo se liquida una sola vez y su comprobado + devuelto debe cuadrar EXACTAMENTE con lo entregado.
 */
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorCaja extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorCaja(m, c, s);
const texto = (v: unknown, campo: string, max: number, min = 1) => { const t = String(v ?? "").trim(); if (t.length < min || t.length > max) throw err(`${campo} inválido (${min} a ${max} caracteres).`, "CAMPO_INVALIDO", 400); return t; };
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const importe = (v: unknown, campo: string, cero = false) => { const t = String(v ?? "").trim(); if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) throw err(`${campo} debe ser un importe con hasta 2 decimales.`, "IMPORTE_INVALIDO", 400); const d = new Decimal(t); if (d.lt(0) || (!cero && d.isZero())) throw err(`${campo} debe ser ${cero ? "no negativo" : "mayor que cero"}.`, "IMPORTE_INVALIDO", 400); return d; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 403); };
const fondoTx = async (c: PoolConnection, e: number, ent: number, id: number) => {
  const [f] = await c.query<RowDataPacket[]>("SELECT id, codigo, monto_autorizado, estado FROM cont_caja_fondo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ent, id]);
  if (!f[0]) throw err("Fondo no encontrado.", "FONDO_NO_ENCONTRADO", 404);
  return { id: Number(f[0].id), codigo: String(f[0].codigo), autorizado: new Decimal(String(f[0].monto_autorizado)), estado: String(f[0].estado) };
};
/** Efectivo en caja: el ANTICIPO ya salió de la caja al entregarse, por eso los GASTOS que lo comprueban no vuelven a restar; el REVERSO invierte el signo del movimiento original. */
const SALDO_SQL = "SELECT COALESCE(SUM(CASE WHEN m.tipo IN ('APERTURA','REPOSICION','DEVOLUCION') THEN m.monto WHEN m.tipo='GASTO' AND m.anticipo_id IS NOT NULL THEN 0 WHEN m.tipo='REVERSO' THEN (CASE WHEN o.tipo IN ('APERTURA','REPOSICION','DEVOLUCION') THEN -m.monto ELSE m.monto END) ELSE -m.monto END),0) s FROM cont_caja_mov_lab m LEFT JOIN cont_caja_mov_lab o ON o.id=m.reverso_de WHERE m.empresa_id=? AND m.entidad_id=? AND m.fondo_id=?";
const saldoRealTx = async (c: PoolConnection, e: number, ent: number, fondoId: number) => { const [s] = await c.query<RowDataPacket[]>(SALDO_SQL, [e, ent, fondoId]); return new Decimal(String(s[0].s)); };

async function mov(c: PoolConnection, e: number, ambito: AmbitoContable, x: { fondoId: number; tipo: string; monto: Decimal; descripcion: string; referencia?: string | null; anticipoId?: number | null; reversoDe?: number | null; clave?: string | null }) {
  try {
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_caja_mov_lab (empresa_id, entidad_id, fondo_id, tipo, monto, descripcion, referencia, anticipo_id, reverso_de, clave, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [e, ambito.entidadId, x.fondoId, x.tipo, x.monto.toFixed(2), x.descripcion, x.referencia ?? null, x.anticipoId ?? null, x.reversoDe ?? null, x.clave ?? null, ambito.usuarioId]);
    return Number(r.insertId);
  } catch (k) {
    const m = k as { code?: string; sqlMessage?: string };
    if (m.code === "ER_DUP_ENTRY") throw err(x.reversoDe ? "El movimiento ya fue reversado." : "Ese movimiento ya se registró (clave de idempotencia repetida).", x.reversoDe ? "YA_REVERSADO" : "MOVIMIENTO_DUPLICADO");
    throw k;
  }
}

export async function crearFondoLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const codigo = texto(x.codigo, "codigo", 30), nombre = texto(x.nombre, "nombre", 120), custodio = texto(x.custodio, "custodio", 120), monto = importe(x.montoAutorizado, "montoAutorizado");
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_caja_fondo_lab (empresa_id, entidad_id, codigo, nombre, custodio, monto_autorizado, creado_por) VALUES (?,?,?,?,?,?,?)", [e, ambito.entidadId, codigo, nombre, custodio, monto.toFixed(2), ambito.usuarioId]);
      const id = Number(r.insertId);
      await mov(c, e, ambito, { fondoId: id, tipo: "APERTURA", monto, descripcion: "Apertura del fondo", clave: "APERTURA" });
      await registrarAuditoriaTx(c, { empresaId: e, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "caja_fondo_crear", detalle: JSON.stringify({ entidadId: ambito.entidadId, fondoId: id, codigo, monto: monto.toFixed(2) }) });
      return { id, codigo, saldo: monto.toFixed(2) };
    } catch (k) { if ((k as { code?: string }).code === "ER_DUP_ENTRY") throw err("Ya existe un fondo con ese código en la entidad.", "FONDO_DUPLICADO"); throw k; }
  });
}

type Tipo = "GASTO" | "REPOSICION";
export async function registrarMovimientoCajaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const fondoId = entero(x.fondoId, "fondoId"), tipo = String(x.tipo ?? "") as Tipo;
  if (tipo !== "GASTO" && tipo !== "REPOSICION") throw err("Tipo desconocido (GASTO o REPOSICION).", "CAMPO_INVALIDO", 400);
  const monto = importe(x.monto, "monto"), descripcion = texto(x.descripcion, "descripcion", 200), referencia = x.referencia == null || x.referencia === "" ? null : texto(x.referencia, "referencia", 60), clave = x.clave == null || x.clave === "" ? null : texto(x.clave, "clave", 60);
  if (tipo === "GASTO" && !referencia) throw err("Todo gasto exige la referencia del comprobante.", "COMPROBANTE_REQUERIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const f = await fondoTx(c, e, ambito.entidadId, fondoId);
    if (f.estado !== "ABIERTO") throw err("El fondo está cerrado.", "FONDO_CERRADO");
    const saldo = await saldoRealTx(c, e, ambito.entidadId, fondoId);
    if (tipo === "GASTO" && monto.gt(saldo)) throw err("El gasto supera el saldo del fondo.", "SALDO_INSUFICIENTE");
    if (tipo === "REPOSICION" && saldo.plus(monto).gt(f.autorizado)) throw err("La reposición excede el monto autorizado del fondo.", "EXCEDE_MONTO_AUTORIZADO");
    const id = await mov(c, e, ambito, { fondoId, tipo, monto, descripcion, referencia, clave });
    return { id, saldo: (await saldoRealTx(c, e, ambito.entidadId, fondoId)).toFixed(2) };
  });
}

export async function reversarMovimientoCajaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const movId = entero(x.movimientoId, "movimientoId"), motivo = texto(x.motivo, "motivo", 200, 5);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [m] = await c.query<RowDataPacket[]>("SELECT id, fondo_id, tipo, monto, anticipo_id FROM cont_caja_mov_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ambito.entidadId, movId]);
    if (!m[0]) throw err("Movimiento no encontrado.", "MOVIMIENTO_NO_ENCONTRADO", 404);
    const fondoId = Number(m[0].fondo_id), tipo = String(m[0].tipo);
    if (tipo === "APERTURA" || tipo === "REVERSO") throw err("Ese movimiento no se puede reversar.", "NO_REVERSABLE");
    if (m[0].anticipo_id != null) throw err("Los movimientos de un anticipo se corrigen desde su liquidación, no uno a uno.", "MOVIMIENTO_DE_ANTICIPO");
    const f = await fondoTx(c, e, ambito.entidadId, fondoId);
    if (f.estado !== "ABIERTO") throw err("El fondo está cerrado.", "FONDO_CERRADO");
    const monto = new Decimal(String(m[0].monto)), saldo = await saldoRealTx(c, e, ambito.entidadId, fondoId);
    const ingreso = tipo === "REPOSICION" || tipo === "DEVOLUCION";
    if (ingreso && monto.gt(saldo)) throw err("Reversar la reposición dejaría el saldo negativo.", "SALDO_INSUFICIENTE");
    if (!ingreso && saldo.plus(monto).gt(f.autorizado)) throw err("Reversar el gasto excedería el monto autorizado.", "EXCEDE_MONTO_AUTORIZADO");
    const id = await mov(c, e, ambito, { fondoId, tipo: "REVERSO", monto, descripcion: motivo, reversoDe: movId });
    return { id, saldo: (await saldoRealTx(c, e, ambito.entidadId, fondoId)).toFixed(2) };
  });
}

export async function entregarAnticipoLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const fondoId = entero(x.fondoId, "fondoId"), colaborador = texto(x.colaborador, "colaborador", 120), motivo = texto(x.motivo, "motivo", 200), monto = importe(x.monto, "monto");
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const f = await fondoTx(c, e, ambito.entidadId, fondoId);
    if (f.estado !== "ABIERTO") throw err("El fondo está cerrado.", "FONDO_CERRADO");
    if (monto.gt(await saldoRealTx(c, e, ambito.entidadId, fondoId))) throw err("El anticipo supera el saldo del fondo.", "SALDO_INSUFICIENTE");
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_caja_anticipo_lab (empresa_id, entidad_id, fondo_id, colaborador, motivo, monto, creado_por) VALUES (?,?,?,?,?,?,?)", [e, ambito.entidadId, fondoId, colaborador, motivo, monto.toFixed(2), ambito.usuarioId]);
    const id = Number(r.insertId);
    await mov(c, e, ambito, { fondoId, tipo: "ANTICIPO", monto, descripcion: `Anticipo a ${colaborador}: ${motivo}`.slice(0, 200), anticipoId: id });
    return { id, saldo: (await saldoRealTx(c, e, ambito.entidadId, fondoId)).toFixed(2) };
  });
}

/** Liquida el anticipo UNA vez: gastos comprobados (con comprobante) + efectivo devuelto deben sumar exactamente lo entregado; si no cuadra se rechaza (no se ajusta). */
export async function liquidarAnticipoLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const anticipoId = entero(x.anticipoId, "anticipoId"), devuelto = importe(x.devuelto ?? "0", "devuelto", true);
  const gastos = Array.isArray(x.gastos) ? x.gastos : [];
  if (gastos.length > 50) throw err("Máximo 50 comprobantes por liquidación.", "CAMPO_INVALIDO", 400);
  const lineas = gastos.map((g, i) => { const o = (g ?? {}) as Record<string, unknown>; return { descripcion: texto(o.descripcion, `gastos[${i}].descripcion`, 200), referencia: texto(o.referencia, `gastos[${i}].referencia`, 60), monto: importe(o.monto, `gastos[${i}].monto`) }; });
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [a] = await c.query<RowDataPacket[]>("SELECT id, fondo_id, monto, estado, creado_por FROM cont_caja_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, anticipoId]);
    if (!a[0]) throw err("Anticipo no encontrado.", "ANTICIPO_NO_ENCONTRADO", 404);
    if (a[0].estado !== "ENTREGADO") throw err("El anticipo ya fue liquidado.", "ANTICIPO_YA_LIQUIDADO");
    const fondoId = Number(a[0].fondo_id), f = await fondoTx(c, e, ambito.entidadId, fondoId);
    if (f.estado !== "ABIERTO") throw err("El fondo está cerrado.", "FONDO_CERRADO");
    const comprobado = lineas.reduce((t, l) => t.plus(l.monto), new Decimal(0)), monto = new Decimal(String(a[0].monto));
    if (!comprobado.plus(devuelto).eq(monto)) throw err(`La liquidación no cuadra: comprobado Q${comprobado.toFixed(2)} + devuelto Q${devuelto.toFixed(2)} ≠ entregado Q${monto.toFixed(2)}. No se ajusta automáticamente.`, "LIQUIDACION_NO_CUADRA");
    for (const l of lineas) await mov(c, e, ambito, { fondoId, tipo: "GASTO", monto: l.monto, descripcion: l.descripcion, referencia: l.referencia, anticipoId });
    if (devuelto.gt(0)) await mov(c, e, ambito, { fondoId, tipo: "DEVOLUCION", monto: devuelto, descripcion: "Efectivo devuelto del anticipo", anticipoId });
    await c.execute("UPDATE cont_caja_anticipo_lab SET estado='LIQUIDADO', comprobado=?, devuelto=?, liquidado_por=?, liquidado_en=NOW(3) WHERE id=? AND estado='ENTREGADO'", [comprobado.toFixed(2), devuelto.toFixed(2), ambito.usuarioId, anticipoId]);
    return { anticipoId, comprobado: comprobado.toFixed(2), devuelto: devuelto.toFixed(2), saldo: (await saldoRealTx(c, e, ambito.entidadId, fondoId)).toFixed(2) };
  });
}

/** Arqueo: compara el efectivo contado con el saldo del sistema (descontando lo entregado en anticipos pendientes, que no está en caja). Registra la diferencia; NO ajusta. */
export async function registrarArqueoLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const fondoId = entero(x.fondoId, "fondoId"), contado = importe(x.contado, "contado", true), observacion = x.observacion == null || x.observacion === "" ? null : texto(x.observacion, "observacion", 300);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    await fondoTx(c, e, ambito.entidadId, fondoId);
    const sistema = await saldoRealTx(c, e, ambito.entidadId, fondoId), dif = contado.minus(sistema), resultado = dif.isZero() ? "CUADRA" : dif.gt(0) ? "SOBRANTE" : "FALTANTE";
    if (resultado !== "CUADRA" && (!observacion || observacion.length < 5)) throw err("Un arqueo con diferencia exige la observación (mínimo 5 caracteres); la diferencia no se ajusta automáticamente.", "OBSERVACION_REQUERIDA", 400);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_caja_arqueo_lab (empresa_id, entidad_id, fondo_id, saldo_sistema, contado, diferencia, resultado, observacion, arqueado_por) VALUES (?,?,?,?,?,?,?,?,?)", [e, ambito.entidadId, fondoId, sistema.toFixed(2), contado.toFixed(2), dif.toFixed(2), resultado, observacion, ambito.usuarioId]);
    return { id: Number(r.insertId), saldoSistema: sistema.toFixed(2), contado: contado.toFixed(2), diferencia: dif.toFixed(2), resultado };
  });
}

export async function cerrarFondoLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const fondoId = entero(x.fondoId, "fondoId");
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const f = await fondoTx(c, e, ambito.entidadId, fondoId);
    if (f.estado !== "ABIERTO") throw err("El fondo ya está cerrado.", "FONDO_CERRADO");
    const [p] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_caja_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? AND estado='ENTREGADO'", [e, ambito.entidadId, fondoId]);
    if (Number(p[0].n) > 0) throw err("Hay anticipos sin liquidar.", "ANTICIPOS_PENDIENTES");
    const [q] = await c.query<RowDataPacket[]>("SELECT resultado FROM cont_caja_arqueo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? ORDER BY id DESC LIMIT 1", [e, ambito.entidadId, fondoId]);
    const saldo = await saldoRealTx(c, e, ambito.entidadId, fondoId);
    if (!q[0] || q[0].resultado !== "CUADRA") throw err("El cierre exige un último arqueo sin diferencia.", "ARQUEO_REQUERIDO");
    await c.execute("UPDATE cont_caja_fondo_lab SET estado='CERRADO', cerrado_por=?, cerrado_en=NOW(3) WHERE id=? AND estado='ABIERTO'", [ambito.usuarioId, fondoId]);
    return { fondoId, saldoFinal: saldo.toFixed(2) };
  });
}

export async function listarCajaLab(e: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId: e, entidadId: ambito.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [fs] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre, custodio, monto_autorizado, estado FROM cont_caja_fondo_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id", [e, ambito.entidadId]);
    const fondos = [];
    for (const f of fs) {
      const saldo = await saldoRealTx(c, e, ambito.entidadId, Number(f.id));
      const [m] = await c.query<RowDataPacket[]>("SELECT id, tipo, monto, descripcion, referencia, anticipo_id, reverso_de, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado FROM cont_caja_mov_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? ORDER BY id", [e, ambito.entidadId, Number(f.id)]);
      const [an] = await c.query<RowDataPacket[]>("SELECT id, colaborador, motivo, monto, estado, comprobado, devuelto FROM cont_caja_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? ORDER BY id", [e, ambito.entidadId, Number(f.id)]);
      const [aq] = await c.query<RowDataPacket[]>("SELECT id, saldo_sistema, contado, diferencia, resultado, observacion, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado FROM cont_caja_arqueo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? ORDER BY id", [e, ambito.entidadId, Number(f.id)]);
      fondos.push({ id: Number(f.id), codigo: String(f.codigo), nombre: String(f.nombre), custodio: String(f.custodio), autorizado: new Decimal(String(f.monto_autorizado)).toFixed(2), estado: String(f.estado), saldo: saldo.toFixed(2),
        movimientos: m.map(r => ({ id: Number(r.id), tipo: String(r.tipo), monto: new Decimal(String(r.monto)).toFixed(2), descripcion: String(r.descripcion), referencia: r.referencia, anticipoId: r.anticipo_id == null ? null : Number(r.anticipo_id), reversoDe: r.reverso_de == null ? null : Number(r.reverso_de), creado: String(r.creado) })),
        anticipos: an.map(r => ({ id: Number(r.id), colaborador: String(r.colaborador), motivo: String(r.motivo), monto: new Decimal(String(r.monto)).toFixed(2), estado: String(r.estado), comprobado: new Decimal(String(r.comprobado)).toFixed(2), devuelto: new Decimal(String(r.devuelto)).toFixed(2) })),
        arqueos: aq.map(r => ({ id: Number(r.id), saldoSistema: new Decimal(String(r.saldo_sistema)).toFixed(2), contado: new Decimal(String(r.contado)).toFixed(2), diferencia: new Decimal(String(r.diferencia)).toFixed(2), resultado: String(r.resultado), observacion: r.observacion, creado: String(r.creado) })) });
    }
    return { fondos, aviso: "Subauxiliar de control de laboratorio: no genera asientos ni ajusta diferencias de arqueo." };
  });
}
