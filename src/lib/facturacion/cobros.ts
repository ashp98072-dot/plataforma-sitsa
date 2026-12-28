import { validarFacturaLiquidable } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import { compensacionesPorFacturasTx, expresionCompensacionesVigentesTx, tieneHistorialCompensacionTx } from '@/lib/contabilidad/cxc/compensaciones-saldo-lab';
import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool, query } from "@/lib/db";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { registrarBitacoraFactura } from "./bitacora";
import { SQL_COBRADO } from "./cobrado";
import { aplicadoAnticiposLab } from './anticipos-saldo-lab';
import { autorizarFiscalB1Tx } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { bloquearAmbito } from '@/lib/contabilidad/ambito';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { registrarIngresoTx, reversarIngresoTx } from '@/lib/tesoreria/ingresos';
import { exigirOrigenMonedaExtranjeraTx, liquidarCobroExtranjeroTx, reversarCobroExtranjeroTx } from '@/lib/contabilidad/cxc/moneda-extranjera-lab';
import { ajustesNotasLab, expresionAjustesNotasLab } from '@/lib/contabilidad/cxc/ajustes-notas-lab';
import { conexionFiscalActual } from '@/lib/contabilidad/conexion-fiscal-contexto';
import { aplicarCuotasCobroTx, existePlanCuotasTx, registrarReversionCuotasTx, tieneHistorialMovimientosTx } from '@/lib/contabilidad/cxc/cuotas-cobro-lab';
import { chequeRecibidoParaCobroTx, vincularChequeRecibidoACobroTx, liberarChequeRecibidoDeCobroTx } from '@/lib/tesoreria/cheques-recibidos';

/**
 * CxC-1 — Cobro multi-factura (cabecera `fact_cobros` + aplicaciones `fact_cobro_aplicaciones`) y su anulación.
 *
 * Reglas (todas dentro de UNA transacción, con las facturas bloqueadas `FOR UPDATE` en orden de id):
 *  - Un cobro pertenece a una empresa, una entidad (libro) y UN cliente; solo se aplica a facturas `Emitida` de esa misma empresa, entidad y cliente.
 *  - Aplicaciones parciales; una aplicación por factura; monto total del cobro = Σ aplicaciones (lo calcula el servidor, nunca el cliente).
 *  - Sobreaplicación imposible: el cobrado vigente se lee bajo el bloqueo (pagos legados + aplicaciones vigentes) y cada aplicación <= saldo.
 *  - Idempotencia: clave por (empresa, entidad); mismo contenido = devuelve el cobro original; otro contenido = 409.
 *  - Anular = marcar el cobro ANULADO con motivo, usuario y fecha. Nada se borra: cabecera y aplicaciones quedan para auditoría y dejan de contar en el saldo.
 *  - Una confirmación bancaria ACTIVA vinculada al cobro BLOQUEA la anulación (no se anula en cascada).
 *  - No genera póliza, ni retención, ni notas de crédito, ni anticipos.
 * Convive con `fact_pagos` sin migrarlo: ver `cobrado.ts` (una sola definición de «cobrado»).
 */
export class ErrorCobro extends Error {
  constructor(message: string, public status = 409, public codigo = "CONFLICTO") { super(message); }
}
export type ActorCobro = { empresaId: number; usuarioId: number; usuario: string };

async function exigirGestionFiscal(c: PoolConnection, actor: ActorCobro, entidadId: number): Promise<void> {
  const permiso = await autorizarFiscalB1Tx(c, { empresaId: actor.empresaId, usuarioId: actor.usuarioId, entidadId, accion: 'gestion' });
  if (!permiso.permitido) throw new ErrorCobro('Sin autorización fiscal para gestionar esta entidad.', 403, 'SIN_AUTORIZACION_FISCAL');
}

const MONTO = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const CLAVE = /^[a-zA-Z0-9_-]{16,80}$/;
export type EntradaCobro = {
  clienteId: number; fechaCobro: string; medioPago?: string | null; referencia?: string | null; observaciones?: string | null;
  claveIdempotencia: string; aplicaciones: { facturaId: number; monto: string }[];
  cuentaBancariaId?: number;
  chequeRecibidoId?: number;
};
type Validada = {
  clienteId: number; fechaCobro: string; medioPago: string | null; referencia: string | null; observaciones: string | null; clave: string;
  aplicaciones: { facturaId: number; monto: string }[]; total: string; huella: string;
};

function fechaValida(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
const texto = (v: unknown, max: number, etiqueta: string) => {
  if (v == null) return null;
  const t = String(v).trim();
  if (t.length > max) throw new ErrorCobro(`${etiqueta} no puede exceder ${max} caracteres.`, 400, "DATOS_INVALIDOS");
  return t || null;
};

export function validarCobro(e: EntradaCobro, empresaId: number, entidadId: number): Validada {
  const inv = (m: string) => new ErrorCobro(m, 400, "DATOS_INVALIDOS");
  if (!Number.isInteger(e.clienteId) || e.clienteId <= 0) throw inv("Selecciona el cliente.");
  if (!fechaValida(String(e.fechaCobro))) throw inv("Fecha del cobro inválida.");
  if (e.cuentaBancariaId !== undefined && (!Number.isSafeInteger(e.cuentaBancariaId) || e.cuentaBancariaId < 1 || e.cuentaBancariaId > 2147483647)) throw inv('Cuenta bancaria inválida.');
  if (e.chequeRecibidoId !== undefined && (!Number.isSafeInteger(e.chequeRecibidoId) || e.chequeRecibidoId < 1 || e.chequeRecibidoId > 2147483647 || e.cuentaBancariaId === undefined)) throw inv('Cheque o cuenta bancaria inválidos.');
  if (typeof e.claveIdempotencia !== "string" || !CLAVE.test(e.claveIdempotencia)) throw inv("Clave de operación inválida. Recarga la pantalla.");
  if (!Array.isArray(e.aplicaciones) || e.aplicaciones.length < 1 || e.aplicaciones.length > 50) throw inv("Aplica el cobro a entre 1 y 50 facturas.");
  const vistos = new Set<number>();
  let total = new Decimal(0);
  const aplicaciones = e.aplicaciones.map((a) => {
    if (!Number.isInteger(a.facturaId) || a.facturaId <= 0) throw inv("Factura inválida en las aplicaciones.");
    if (vistos.has(a.facturaId)) throw inv("Una factura no puede aparecer dos veces en el mismo cobro.");
    vistos.add(a.facturaId);
    if (typeof a.monto !== "string" || !MONTO.test(a.monto) || new Decimal(a.monto).lte(0)) throw inv("Cada monto aplicado debe ser mayor que cero, con máximo dos decimales.");
    total = total.plus(a.monto);
    return { facturaId: a.facturaId, monto: new Decimal(a.monto).toFixed(2) };
  }).sort((x, y) => x.facturaId - y.facturaId);
  const medioPago = texto(e.medioPago, 40, "El medio de pago"), referencia = texto(e.referencia, 120, "La referencia"), observaciones = texto(e.observaciones, 2000, "Las observaciones");
  const digest = createHash("sha256").update(JSON.stringify([
    1, empresaId, entidadId, e.clienteId, e.fechaCobro, medioPago, referencia, observaciones, aplicaciones.map((a) => [a.facturaId, a.monto]), ...(e.cuentaBancariaId === undefined ? [] : [e.cuentaBancariaId]), ...(e.chequeRecibidoId === undefined ? [] : ['CHEQUE_RECIBIDO',e.chequeRecibidoId]),
  ])).digest("hex");
  // Las huellas históricas son hexadecimales. El prefijo no hexadecimal conserva
  // la identidad de Tesorería en la cabecera incluso si se desactiva el modo lab.
  const huella = e.chequeRecibidoId !== undefined ? `H${digest.slice(0, 63)}` : e.cuentaBancariaId === undefined ? digest : `G${digest.slice(0, 63)}`;
  return { clienteId: e.clienteId, fechaCobro: e.fechaCobro, medioPago, referencia, observaciones, clave: e.claveIdempotencia, aplicaciones, total: total.toFixed(2), huella };
}

class DeadlockCobro extends ErrorCobro { constructor() { super("Operación en conflicto. Actualiza y vuelve a intentar.", 409, "CONFLICTO"); } }
/** `reintentosDeadlock` (0 por defecto = comportamiento anterior): intentos ADICIONALES solo ante deadlock; cada intento corre en una transacción nueva tras el rollback completo, sin duplicar efectos. */
export async function transaccionCobro<T>(fn: (c: PoolConnection) => Promise<T>, reintentosDeadlock = 0): Promise<T> {
  for (let intento = 0; ; intento++) {
    try { return await transaccionCobroUnaVez(fn, true); }
    catch (e) { if (e instanceof DeadlockCobro && intento < reintentosDeadlock) { await new Promise(r => setTimeout(r, 25 * (intento + 1) + Math.floor(Math.random() * 25))); continue; } throw e instanceof DeadlockCobro ? new ErrorCobro(e.message, 409, "CONFLICTO") : e; }
  }
}
async function transaccionCobroUnaVez<T>(fn: (c: PoolConnection) => Promise<T>, _marcarDeadlock: boolean): Promise<T> {
  const c = await getPool().getConnection();
  let estado: 'incierto' | 'activo' | 'limpio' = 'incierto';
  try {
    await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await c.beginTransaction();
    estado = 'activo';
    const r = await fn(c);
    estado = 'incierto';
    await c.commit();
    estado = 'limpio';
    return r;
  } catch (e) {
    if (estado === 'activo') {
      estado = 'incierto';
      try { await c.rollback(); estado = 'limpio'; } catch { /* conservar el error y descartar conexión */ }
    }
    const code = (e as { code?: string })?.code;
    if (code === "ER_LOCK_DEADLOCK") throw new DeadlockCobro();
    if (code === "ER_LOCK_WAIT_TIMEOUT") throw new ErrorCobro("Operación en conflicto. Actualiza y vuelve a intentar.", 409, "CONFLICTO");
    throw e;
  } finally { if (estado === 'limpio') c.release(); else c.destroy(); }
}

/** Cobrado vigente (pagos legados + aplicaciones vigentes) por factura, leído sobre la conexión que ya bloqueó las facturas. */
async function cobradoPorFactura(c: PoolConnection, ids: number[], empresaId:number, entidadId:number): Promise<Map<number, Decimal>> {
  const [rows] = await c.query<RowDataPacket[]>(`SELECT factura_id, SUM(monto) AS total FROM ${SQL_COBRADO} WHERE factura_id IN (${ids.map(() => "?").join(",")}) GROUP BY factura_id`, ids);
  const totales=new Map(rows.map((r) => [Number(r.factura_id), new Decimal(String(r.total))]));
  const anticipos=await aplicadoAnticiposLab(c,empresaId,ids);
  for(const [id,monto] of anticipos)totales.set(id,(totales.get(id)??new Decimal(0)).plus(monto));
  const notas=await ajustesNotasLab(c,empresaId,ids);
  for(const [id,monto] of notas)totales.set(id,(totales.get(id)??new Decimal(0)).plus(monto));
  const compensaciones=await compensacionesPorFacturasTx(c,empresaId,entidadId,ids);
  for(const [id,monto] of compensaciones)totales.set(id,(totales.get(id)??new Decimal(0)).plus(monto));
  return totales;
}

const num = (v: unknown) => new Decimal(String(v ?? 0)).toFixed(2);
const ANTICIPO_LECTURA = modoLaboratorioSintetico() ? "COALESCE((SELECT SUM(aa.monto) FROM fact_anticipo_aplicacion_lab aa WHERE aa.empresa_id=f.empresa_id AND aa.entidad_id=f.entidad_id AND aa.factura_id=f.id AND aa.moneda COLLATE utf8mb4_general_ci=f.moneda AND aa.reversado_en IS NULL),0)" : '0';

/** Crea únicamente un calendario sintético para una factura sin movimientos previos. */
export async function crearPlanCuotasLab(actor: ActorCobro, entidadId: number, entrada: { facturaId: number; clave: string; politica: 'VENCIMIENTO' | 'ORDEN_INDICADO'; cuotas: { vencimiento: string; monto: string }[] }) {
  if (!modoLaboratorioSintetico() || process.env.MIL_CXC_CUOTAS_LAB !== 'si') throw new ErrorCobro('Laboratorio no disponible.',404,'LAB_NO_DISPONIBLE');
  if (!Number.isSafeInteger(entidadId) || entidadId < 1 || !Number.isSafeInteger(entrada.facturaId) || entrada.facturaId < 1 || !CLAVE.test(entrada.clave) || !['VENCIMIENTO','ORDEN_INDICADO'].includes(entrada.politica) || !Array.isArray(entrada.cuotas) || entrada.cuotas.length < 1 || entrada.cuotas.length > 120) throw new ErrorCobro('Plan inválido.',400,'DATOS_INVALIDOS');
  const cuotas=entrada.cuotas.map(q=>{
    if (typeof q.vencimiento !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(q.vencimiento) || typeof q.monto !== 'string' || !MONTO.test(q.monto) || new Decimal(q.monto).lte(0)) throw new ErrorCobro('Cuota inválida.',400,'DATOS_INVALIDOS');
    const fecha=new Date(`${q.vencimiento}T00:00:00Z`);
    if (!Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0,10)!==q.vencimiento) throw new ErrorCobro('Vencimiento inválido.',400,'DATOS_INVALIDOS');
    return {vencimiento:q.vencimiento,monto:new Decimal(q.monto).toFixed(2)};
  });
  const huella=createHash('sha256').update(JSON.stringify([actor.empresaId,entidadId,entrada.facturaId,entrada.politica,cuotas])).digest('hex');
  return transaccionCobro(async c=>{
    await exigirLab(c);
    await bloquearAmbito(c,actor.empresaId,{entidadId,usuarioId:actor.usuarioId,admin:false},true);
    await exigirGestionFiscal(c,actor,entidadId);
    const [f]=await c.query<RowDataPacket[]>("SELECT id,monto_total,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? AND estado_admin='Emitida' FOR UPDATE",[actor.empresaId,entidadId,entrada.facturaId]);
    if (!f.length) throw new ErrorCobro('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
    const [previo]=await c.query<RowDataPacket[]>('SELECT id,huella FROM cxc_plan_cuotas_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE',[actor.empresaId,entidadId,entrada.clave]);
    if (previo.length) { if (previo[0].huella!==huella) throw new ErrorCobro('Clave utilizada con otros datos.',409,'CLAVE_REUTILIZADA'); return {id:Number(previo[0].id),repetido:true}; }
    const [existente]=await c.query<RowDataPacket[]>('SELECT id FROM cxc_plan_cuotas_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE',[actor.empresaId,entidadId,entrada.facturaId]);
    if (existente.length) throw new ErrorCobro('La factura ya tiene un plan.',409,'PLAN_EXISTENTE');
    const movimientos=await cobradoPorFactura(c,[entrada.facturaId],actor.empresaId,entidadId);
    const historialMovimientos=await tieneHistorialMovimientosTx(c,actor.empresaId,entidadId,entrada.facturaId);
    const historialCompensacion=await tieneHistorialCompensacionTx(c,actor.empresaId,entidadId,entrada.facturaId);
    const total=cuotas.reduce((s,q)=>s.plus(q.monto),new Decimal(0));
    if (!f[0].fecha || cuotas.some(q=>q.vencimiento<String(f[0].fecha)) || !total.eq(String(f[0].monto_total)) || historialMovimientos || historialCompensacion || !(movimientos.get(entrada.facturaId)??new Decimal(0)).isZero()) throw new ErrorCobro('El plan requiere el total de una factura sin movimientos y vencimientos válidos.',409,'PLAN_INCOMPATIBLE');
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO cxc_plan_cuotas_lab(empresa_id,entidad_id,factura_id,politica,total,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?)',[actor.empresaId,entidadId,entrada.facturaId,entrada.politica,total.toFixed(2),entrada.clave,huella,actor.usuarioId]);
    const planId=Number(r.insertId);
    for (const [i,q] of cuotas.entries()) await c.execute('INSERT INTO cxc_cuota_lab(empresa_id,entidad_id,plan_id,numero,vencimiento,monto) VALUES(?,?,?,?,?,?)',[actor.empresaId,entidadId,planId,i+1,q.vencimiento,q.monto]);
    await c.execute("INSERT INTO cxc_cuota_historial_lab(empresa_id,entidad_id,plan_id,accion,usuario_id) VALUES(?,?,?,'CREAR',?)",[actor.empresaId,entidadId,planId,actor.usuarioId]);
    return {id:planId,repetido:false};
  });
}

/* ------------------------------------------------------------------ registrar ------------------------------------------------------------------ */
export async function registrarCobro(actor: ActorCobro, entidadId: number, entrada: EntradaCobro): Promise<{ cobro: CobroDetalle; repetido: boolean }> {
  const v = validarCobro(entrada, actor.empresaId, entidadId);
  const existente = async (leer: Lector) => {
    const r = await leer("SELECT id, huella FROM fact_cobros WHERE empresa_id = ? AND entidad_id = ? AND clave_idempotencia = ?", [actor.empresaId, entidadId, v.clave]);
    return r[0] ? { id: Number(r[0].id), huella: String(r[0].huella) } : null;
  };
  const repetido = async (e: { id: number; huella: string }, c?: PoolConnection) => {
    if (e.huella !== v.huella) throw new ErrorCobro("Esta clave de operación ya se usó con otro contenido. Recarga la pantalla e intenta de nuevo.", 409, "CLAVE_REUTILIZADA");
    return { cobro: (await (c ? leerCobro(c, actor.empresaId, entidadId, e.id) : obtenerCobro(actor.empresaId, entidadId, e.id)))!, repetido: true };
  };
  try {
    return await transaccionCobro(async (c) => {
      if (entrada.cuentaBancariaId !== undefined) await exigirLab(c);
      await bloquearAmbito(c, actor.empresaId, { entidadId, usuarioId: actor.usuarioId, admin: false }, true);
      await exigirGestionFiscal(c, actor, entidadId);
      const [ent] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_entidades WHERE empresa_id = ? AND id = ? LOCK IN SHARE MODE", [actor.empresaId, entidadId]);
      if (!ent[0] || Number(ent[0].activa) !== 1) throw new ErrorCobro("Entidad no disponible.", 404, "ENTIDAD_NO_DISPONIBLE");
      const previo = await existente(deConexion(c));
      if (previo) return await repetido(previo, c);

      const ids = v.aplicaciones.map((a) => a.facturaId);
      // Bloqueo en orden de id: dos cobros concurrentes sobre las mismas facturas se serializan sin interbloqueo y el segundo ve lo cobrado por el primero.
      const [facturas] = await c.query<RowDataPacket[]>(
        `SELECT id, entidad_id, cliente_id, estado_admin, monto_total, moneda, numero_factura FROM fact_facturas
          WHERE empresa_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [actor.empresaId, ...ids]);
      if (facturas.length !== ids.length) throw new ErrorCobro("Alguna de las facturas indicadas no existe en esta empresa.", 404, "FACTURA_NO_ENCONTRADA");
      const doc = (f: RowDataPacket) => String(f.numero_factura ?? `#${f.id}`);
      for (const f of facturas) {
        if (f.entidad_id == null || Number(f.entidad_id) !== entidadId) throw new ErrorCobro("Una factura no pertenece a esta entidad (libro contable).", 409, "ENTIDAD_DISTINTA");
        if (Number(f.cliente_id) !== v.clienteId) throw new ErrorCobro("Una factura pertenece a otro cliente: un cobro se aplica a facturas de un solo cliente.", 409, "CLIENTE_DISTINTO");
        if (String(f.estado_admin) !== "Emitida") throw new ErrorCobro(`La factura ${doc(f)} no está Emitida y no admite cobros.`, 409, "FACTURA_NO_EMITIDA");
        const liq = await validarFacturaLiquidable(c, actor.empresaId, entidadId, Number(f.id));
        if (!liq.ok) throw new ErrorCobro(`La factura ${doc(f)} no admite cobros: ${liq.mensaje}`, 409, liq.codigo);
        if ((!modoLaboratorioSintetico() || process.env.MIL_CXC_CUOTAS_LAB !== 'si') && await existePlanCuotasTx(c,actor.empresaId,entidadId,Number(f.id))) throw new ErrorCobro('La factura tiene un plan de cuotas; el perfil requerido no está activo.',409,'PLAN_CUOTAS_INACTIVO');
      }
      if (facturas.some(f => !f.moneda || !String(f.moneda).trim())) throw new ErrorCobro("Una factura no tiene moneda registrada.", 409, "MONEDA_NO_REGISTRADA");
      const monedas = new Set(facturas.map((f) => String(f.moneda)));
      if (monedas.size !== 1) throw new ErrorCobro("Las facturas de un cobro deben estar en la misma moneda.", 409, "MONEDA_DISTINTA");
      const moneda = [...monedas][0];

      const cobrado = await cobradoPorFactura(c, ids, actor.empresaId, entidadId);
      const saldos = new Map<number, Decimal>();
      for (const a of v.aplicaciones) {
        const f = facturas.find((x) => Number(x.id) === a.facturaId)!;
        const saldo = new Decimal(String(f.monto_total)).minus(cobrado.get(a.facturaId) ?? 0);
        if (new Decimal(a.monto).gt(saldo)) throw new ErrorCobro(`El monto aplicado a la factura ${doc(f)} (${moneda} ${a.monto}) supera su saldo pendiente (${moneda} ${saldo.toFixed(2)}).`, 409, "SOBREAPLICACION");
        saldos.set(a.facturaId, saldo);
      }
      if (entrada.chequeRecibidoId !== undefined) {
        if (!modoLaboratorioSintetico() || process.env.MIL_CXC_CHEQUES_LAB !== 'si') throw new ErrorCobro('Laboratorio de cheques no disponible.',404,'LAB_NO_DISPONIBLE');
        await exigirLab(c);
        const [cuenta]=await c.query<RowDataPacket[]>('SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? AND activa=1 FOR UPDATE',[actor.empresaId,entidadId,entrada.cuentaBancariaId]);
        if (!cuenta.length) throw new ErrorCobro('Cuenta bancaria no disponible.',409,'CUENTA_NO_DISPONIBLE');
        const {cheque,aplicable,motivoBloqueo}=await chequeRecibidoParaCobroTx(c,{empresaId:actor.empresaId,entidadId},{id:actor.usuarioId},entrada.chequeRecibidoId);
        if (!aplicable || !cheque.evidenciaAcreditacion?.trim() || !cheque.acreditadoPor || !cheque.solicitadoPor || cheque.acreditadoPor === cheque.solicitadoPor) throw new ErrorCobro(motivoBloqueo || 'Cheque sin acreditación independiente y evidencia válida.',409,'CHEQUE_NO_DISPONIBLE');
        if (cheque.terceroRef !== `CXC-CLIENTE:${v.clienteId}` || cheque.cuentaBancariaId !== entrada.cuentaBancariaId || cheque.moneda !== moneda || !new Decimal(cheque.monto).eq(v.total) || !cheque.fechaConsignacion || v.fechaCobro < cheque.fechaConsignacion) throw new ErrorCobro('El cheque no coincide con el cliente, cuenta, moneda, importe o fecha del cobro.',409,'CHEQUE_DATOS_INCOMPATIBLES');
      }
      if (entrada.cuentaBancariaId !== undefined && moneda !== 'GTQ') {
        // E12 (laboratorio): solo con perfil habilitado y valor histórico acreditado de cada factura; si no, el rechazo seguro de siempre.
        if (entrada.chequeRecibidoId !== undefined) throw new ErrorCobro('La liquidacion de cobros en moneda extranjera aun no esta habilitada.',409,'MONEDA_NO_SOPORTADA');
        await exigirOrigenMonedaExtranjeraTx(c, actor, entidadId, ids, moneda);
      }
      let cobroId: number;
      try {
        const [r] = await c.execute<ResultSetHeader>(
          `INSERT INTO fact_cobros (empresa_id, entidad_id, cliente_id, moneda, fecha_cobro, monto_total, medio_pago, referencia, observaciones, clave_idempotencia, huella, creado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [actor.empresaId, entidadId, v.clienteId, moneda, v.fechaCobro, v.total, v.medioPago, v.referencia, v.observaciones, v.clave, v.huella, actor.usuarioId]);
        cobroId = Number(r.insertId);
      } catch (e) {
        if ((e as { code?: string })?.code === "ER_DUP_ENTRY") throw new ErrorCobro("DUP_CLAVE", 409, "DUP_CLAVE"); // carrera con un envío idéntico: se resuelve fuera de la transacción
        throw e;
      }
      if (entrada.cuentaBancariaId !== undefined) {
        if (entrada.chequeRecibidoId !== undefined) {
          await vincularChequeRecibidoACobroTx(c,{empresaId:actor.empresaId,entidadId},{id:actor.usuarioId},entrada.chequeRecibidoId,`CXC-COBRO:${cobroId}`);
          await c.execute('INSERT INTO cxc_cheque_cobro_lab(empresa_id,entidad_id,cheque_id,cobro_id,creado_por) VALUES(?,?,?,?,?)',[actor.empresaId,entidadId,entrada.chequeRecibidoId,cobroId,actor.usuarioId]);
        }
        const ingreso = await registrarIngresoTx(c, { empresaId: actor.empresaId, entidadId }, { id: actor.usuarioId }, {
          origenTipo: 'CXC_COBRO', origenId: cobroId, cuentaBancariaId: entrada.cuentaBancariaId,
          fecha: v.fechaCobro, moneda, monto: v.total, referencia: v.referencia,
        });
        if (!ingreso.contabilizacion) throw new ErrorCobro('El ingreso requiere una regla contable de laboratorio vigente.', 409, 'REGLA_CONTABLE_REQUERIDA');
        if (moneda !== 'GTQ') await liquidarCobroExtranjeroTx(c, actor, entidadId, { cobroId, moneda, monto: v.total, fecha: v.fechaCobro, aplicaciones: v.aplicaciones.map(a => ({ facturaId: a.facturaId, monto: a.monto })), cobradoPrevio: new Map([...cobrado].map(([k, x]) => [k, new Decimal(String(x))])) });
      }
      for (const a of v.aplicaciones) {
        if (modoLaboratorioSintetico() && process.env.MIL_CXC_CUOTAS_LAB === 'si') {
          await exigirLab(c);
          await aplicarCuotasCobroTx(c,{empresaId:actor.empresaId,entidadId,usuarioId:actor.usuarioId},a.facturaId,cobroId,a.monto,saldos.get(a.facturaId)!.toFixed(2));
        }
        await c.execute("INSERT INTO fact_cobro_aplicaciones (empresa_id, entidad_id, cobro_id, factura_id, monto) VALUES (?, ?, ?, ?, ?)", [actor.empresaId, entidadId, cobroId, a.facturaId, a.monto]);
        const f = facturas.find((x) => Number(x.id) === a.facturaId)!;
        const antes = saldos.get(a.facturaId)!, despues = antes.minus(a.monto);
        await registrarBitacoraFactura(c, actor, "registrar_cobro_multiple",
          `Factura #${a.facturaId} · cobro #${cobroId} · aplicado ${moneda} ${a.monto} · saldo restante ${moneda} ${despues.toFixed(2)}${v.referencia ? ` · ref. ${v.referencia}` : ""}`,
          { facturaId: a.facturaId, numero: f.numero_factura != null ? String(f.numero_factura) : null, entidadId, monto: a.monto, moneda, medioPago: v.medioPago, referencia: v.referencia,
            cambios: [{ campo: "saldo", antes: antes.toFixed(2), despues: despues.toFixed(2) }, { campo: "cobro", antes: null, despues: `#${cobroId}` }] });
      }
      await registrarAuditoriaTx(c, {
        empresaId: actor.empresaId, usuario: actor.usuario, modulo: "contabilidad", accion: "cxc_registrar_cobro",
        detalle: JSON.stringify({ entidadId, cobroId, usuarioId: actor.usuarioId, clienteId: v.clienteId, fechaCobro: v.fechaCobro, montoTotal: v.total, medioPago: v.medioPago,
          referencia: v.referencia, aplicaciones: v.aplicaciones.map((a) => ({ facturaId: a.facturaId, monto: a.monto })) }),
      });
      return { cobro: (await leerCobro(c, actor.empresaId, entidadId, cobroId))!, repetido: false };
    });
  } catch (e) {
    if (e instanceof ErrorCobro && e.codigo === "DUP_CLAVE") {
      return await transaccionCobro(async (c) => {
        if (entrada.cuentaBancariaId !== undefined) await exigirLab(c);
        await bloquearAmbito(c, actor.empresaId, { entidadId, usuarioId: actor.usuarioId, admin: false }, true);
        await exigirGestionFiscal(c, actor, entidadId);
        const ganador = await existente(async (sql, params) => (await c.query<RowDataPacket[]>(sql, params as never))[0]);
        if (ganador) return repetido(ganador, c);
        throw new ErrorCobro("Operación en conflicto. Actualiza y vuelve a intentar.", 409, "CONFLICTO");
      });
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ anular ------------------------------------------------------------------ */
export async function anularCobro(actor: ActorCobro, entidadId: number, cobroId: number, motivoEntrada: unknown): Promise<CobroDetalle> {
  if (!Number.isInteger(cobroId) || cobroId <= 0) throw new ErrorCobro("Cobro inválido.", 400, "DATOS_INVALIDOS");
  const motivo = String(motivoEntrada ?? "").trim();
  if (motivo.length < 3) throw new ErrorCobro("Indica el motivo de la anulación (mínimo 3 caracteres).", 400, "MOTIVO_REQUERIDO");
  if (motivo.length > 500) throw new ErrorCobro("El motivo no puede exceder 500 caracteres.", 400, "DATOS_INVALIDOS");
  return transaccionCobro(async (c) => {
    await bloquearAmbito(c, actor.empresaId, { entidadId, usuarioId: actor.usuarioId, admin: false }, true);
    await exigirGestionFiscal(c, actor, entidadId);
    // Mismo orden de bloqueo que registrar y que la confirmación bancaria: primero las FACTURAS (por id), después el cobro.
    const [apl] = await c.query<RowDataPacket[]>("SELECT factura_id FROM fact_cobro_aplicaciones WHERE empresa_id = ? AND entidad_id = ? AND cobro_id = ? ORDER BY factura_id", [actor.empresaId, entidadId, cobroId]);
    if (!apl.length) throw new ErrorCobro("Cobro no encontrado.", 404, "NO_ENCONTRADO");
    const ids = apl.map((a) => Number(a.factura_id));
    await c.query<RowDataPacket[]>(`SELECT id FROM fact_facturas WHERE empresa_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [actor.empresaId, ...ids]);
    if (!modoLaboratorioSintetico() || process.env.MIL_CXC_CUOTAS_LAB !== 'si') for (const id of ids) if (await existePlanCuotasTx(c,actor.empresaId,entidadId,id)) throw new ErrorCobro('La factura tiene un plan de cuotas; el perfil requerido no está activo.',409,'PLAN_CUOTAS_INACTIVO');
    const [cab] = await c.query<RowDataPacket[]>("SELECT id, estado, monto_total, huella FROM fact_cobros WHERE empresa_id = ? AND entidad_id = ? AND id = ? FOR UPDATE", [actor.empresaId, entidadId, cobroId]);
    if (!cab[0]) throw new ErrorCobro("Cobro no encontrado.", 404, "NO_ENCONTRADO");
    if (String(cab[0].estado) === "ANULADO") throw new ErrorCobro("El cobro ya está anulado.", 409, "YA_ANULADO");
    const [conf] = await c.query<RowDataPacket[]>("SELECT id FROM fact_pago_confirmaciones WHERE empresa_id = ? AND cobro_id = ? AND estado = 'CONFIRMADA' FOR UPDATE", [actor.empresaId, cobroId]);
    if (conf.length) throw new ErrorCobro("El cobro tiene una confirmación bancaria activa: anula primero la confirmación bancaria y luego el cobro.", 409, "CONFIRMACION_ACTIVA");

    if (String(cab[0].huella).startsWith('G') || String(cab[0].huella).startsWith('H')) {
      await exigirLab(c);
      const reverso = await reversarIngresoTx(c, { empresaId: actor.empresaId, entidadId }, { id: actor.usuarioId }, { origenTipo: 'CXC_COBRO', origenId: cobroId, motivo });
      if (!reverso.reverso && !reverso.reutilizado) throw new ErrorCobro('No se pudo acreditar el reverso contable.', 409, 'REVERSO_CONTABLE_REQUERIDO');
      await reversarCobroExtranjeroTx(c, actor, entidadId, { cobroId, fecha: new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10), motivo });
    }
    if (String(cab[0].huella).startsWith('H')) {
      const [vinculos]=await c.query<RowDataPacket[]>('SELECT cheque_id FROM cxc_cheque_cobro_lab WHERE empresa_id=? AND entidad_id=? AND cobro_id=? FOR UPDATE',[actor.empresaId,entidadId,cobroId]);
      if (vinculos.length!==1) throw new ErrorCobro('No existe vínculo de cheque verificable.',409,'CHEQUE_VINCULO_INVALIDO');
      await liberarChequeRecibidoDeCobroTx(c,{empresaId:actor.empresaId,entidadId},{id:actor.usuarioId},Number(vinculos[0].cheque_id),`CXC-COBRO:${cobroId}`,motivo);
    }

    const [r] = await c.execute<ResultSetHeader>(
      "UPDATE fact_cobros SET estado = 'ANULADO', anulado_por = ?, anulado_en = NOW(), motivo_anulacion = ? WHERE empresa_id = ? AND entidad_id = ? AND id = ? AND estado = 'VIGENTE'",
      [actor.usuarioId, motivo, actor.empresaId, entidadId, cobroId]);
    if (r.affectedRows !== 1) throw new ErrorCobro("El cobro ya está anulado.", 409, "YA_ANULADO");
    if (modoLaboratorioSintetico() && process.env.MIL_CXC_CUOTAS_LAB === 'si') {
      await exigirLab(c);
      await registrarReversionCuotasTx(c,{empresaId:actor.empresaId,entidadId,usuarioId:actor.usuarioId},cobroId);
    }
    const detalle = await leerCobro(c, actor.empresaId, entidadId, cobroId);
    const cobrado = await cobradoPorFactura(c, ids, actor.empresaId, entidadId); // ya sin este cobro
    const [facs] = await c.query<RowDataPacket[]>(`SELECT id, monto_total, numero_factura FROM fact_facturas WHERE empresa_id = ? AND id IN (${ids.map(() => "?").join(",")})`, [actor.empresaId, ...ids]);
    for (const a of detalle!.aplicaciones) {
      const f = facs.find((x) => Number(x.id) === a.facturaId)!;
      const despues = new Decimal(String(f.monto_total)).minus(cobrado.get(a.facturaId) ?? 0), antes = despues.minus(a.monto);
      await registrarBitacoraFactura(c, actor, "anular_cobro_multiple",
        `Factura #${a.facturaId} · cobro #${cobroId} anulado · ${detalle!.moneda} ${a.monto} · saldo restaurado ${detalle!.moneda} ${despues.toFixed(2)}`,
        { facturaId: a.facturaId, numero: f.numero_factura != null ? String(f.numero_factura) : null, entidadId, monto: a.monto, moneda: detalle!.moneda, motivo,
          cambios: [{ campo: "saldo", antes: antes.toFixed(2), despues: despues.toFixed(2) }, { campo: "cobro", antes: `#${cobroId}`, despues: "anulado" }] });
    }
    await registrarAuditoriaTx(c, {
      empresaId: actor.empresaId, usuario: actor.usuario, modulo: "contabilidad", accion: "cxc_anular_cobro",
      detalle: JSON.stringify({ entidadId, cobroId, usuarioId: actor.usuarioId, clienteId: detalle!.clienteId, montoTotal: detalle!.montoTotal, motivo,
        antes: "VIGENTE", despues: "ANULADO", aplicaciones: detalle!.aplicaciones.map((a) => ({ facturaId: a.facturaId, monto: a.monto })) }),
    });
    return detalle!;
  });
}

/* ------------------------------------------------------------------ lectura ------------------------------------------------------------------ */
export type AplicacionDetalle = { facturaId: number; numeroFactura: string | null; monto: string };
export type CobroDetalle = {
  id: number; empresaId: number; entidadId: number; clienteId: number; cliente: string; moneda: string; fechaCobro: string; montoTotal: string;
  medioPago: string | null; referencia: string | null; observaciones: string | null; estado: "VIGENTE" | "ANULADO";
  creadoPor: string | null; creadoEn: string; anuladoPor: string | null; anuladoEn: string | null; motivoAnulacion: string | null;
  confirmacionActiva: boolean; aplicaciones: AplicacionDetalle[];
  /** UAT-01 P0-3: estado en Tesorería del ingreso de este cobro (solo lectura). `null` = cobro administrativo, sin ingreso integrado. Un ingreso CONCILIADO no se puede anular (el servidor lo rechaza con INGRESO_CONCILIADO). */
  ingresoTesoreria: { ingresoId: number; estado: string; conciliacion: string } | null;
  /** UAT-01 P1-9: nombres con que las facturas aplicadas se emitieron (snapshot del documento) cuando difieren del nombre ACTUAL del cliente. Solo lectura: no se altera ningún documento. */
  clienteHistorico: string[];
};
const SELECT_COBRO = `SELECT c.id, c.empresa_id, c.entidad_id, c.cliente_id, COALESCE(cl.nombre, '') AS cliente, c.moneda, DATE_FORMAT(c.fecha_cobro, '%Y-%m-%d') AS fecha_cobro,
  c.monto_total, c.medio_pago, c.referencia, c.observaciones, c.estado, uc.username AS creado_por, DATE_FORMAT(c.creado_en, '%Y-%m-%d %H:%i:%s') AS creado_en,
  ua.username AS anulado_por, DATE_FORMAT(c.anulado_en, '%Y-%m-%d %H:%i:%s') AS anulado_en, c.motivo_anulacion,
  EXISTS (SELECT 1 FROM fact_pago_confirmaciones pc WHERE pc.empresa_id = c.empresa_id AND pc.cobro_id = c.id AND pc.estado = 'CONFIRMADA') AS confirmacion_activa
  FROM fact_cobros c LEFT JOIN clientes cl ON cl.id = c.cliente_id AND cl.empresa_id = c.empresa_id
  LEFT JOIN usuarios uc ON uc.id = c.creado_por LEFT JOIN usuarios ua ON ua.id = c.anulado_por`;

type Lector = (sql: string, params: unknown[]) => Promise<RowDataPacket[]>;
const deConexion = (c: PoolConnection): Lector => async (sql, params) => (await c.query<RowDataPacket[]>(sql, params))[0];
const dePool: Lector = (sql, params) => query<RowDataPacket[]>(sql, params as never);

async function mapear(leer: Lector, filas: RowDataPacket[]): Promise<CobroDetalle[]> {
  if (!filas.length) return [];
  const ids = filas.map((r) => Number(r.id));
  const apl = await leer(
    `SELECT a.cobro_id, a.factura_id, a.monto, f.numero_factura FROM fact_cobro_aplicaciones a JOIN fact_facturas f ON f.id = a.factura_id
      WHERE a.cobro_id IN (${ids.map(() => "?").join(",")}) ORDER BY a.cobro_id, a.factura_id`, ids);
  let ing: RowDataPacket[] = [];
  try { ing = await leer(`SELECT origen_id, id, estado, conciliacion FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND empresa_id=? AND entidad_id=? AND origen_id IN (${ids.map(() => "?").join(",")})`, [Number(filas[0].empresa_id), Number(filas[0].entidad_id), ...ids]); }
  catch (e) { if ((e as { code?: string })?.code !== "ER_NO_SUCH_TABLE") throw e; }
  let snap: RowDataPacket[] = [];
  try { snap = await leer(`SELECT a.cobro_id, f.cliente_nombre_snapshot nombre FROM fact_cobro_aplicaciones a JOIN fact_facturas f ON f.id = a.factura_id AND f.empresa_id = ? WHERE a.cobro_id IN (${ids.map(() => "?").join(",")}) AND f.cliente_nombre_snapshot IS NOT NULL`, [Number(filas[0].empresa_id), ...ids]); }
  catch (e) { if ((e as { code?: string })?.code !== "ER_BAD_FIELD_ERROR") throw e; }
  return filas.map((r) => ({
    clienteHistorico: [...new Set(snap.filter((x) => Number(x.cobro_id) === Number(r.id)).map((x) => String(x.nombre).trim()).filter((n) => n && n !== String(r.cliente).trim()))],
    ingresoTesoreria: (() => { const i = ing.find((x) => Number(x.origen_id) === Number(r.id)); return i ? { ingresoId: Number(i.id), estado: String(i.estado), conciliacion: String(i.conciliacion) } : null; })(),
    id: Number(r.id), empresaId: Number(r.empresa_id), entidadId: Number(r.entidad_id), clienteId: Number(r.cliente_id), cliente: String(r.cliente), moneda: String(r.moneda),
    fechaCobro: String(r.fecha_cobro), montoTotal: num(r.monto_total), medioPago: r.medio_pago != null ? String(r.medio_pago) : null,
    referencia: r.referencia != null ? String(r.referencia) : null, observaciones: r.observaciones != null ? String(r.observaciones) : null,
    estado: String(r.estado) === "ANULADO" ? "ANULADO" : "VIGENTE", creadoPor: r.creado_por != null ? String(r.creado_por) : null, creadoEn: String(r.creado_en),
    anuladoPor: r.anulado_por != null ? String(r.anulado_por) : null, anuladoEn: r.anulado_en != null ? String(r.anulado_en) : null,
    motivoAnulacion: r.motivo_anulacion != null ? String(r.motivo_anulacion) : null, confirmacionActiva: Number(r.confirmacion_activa) === 1,
    aplicaciones: apl.filter((a) => Number(a.cobro_id) === Number(r.id)).map((a) => ({ facturaId: Number(a.factura_id), numeroFactura: a.numero_factura != null ? String(a.numero_factura) : null, monto: num(a.monto) })),
  }));
}
async function leerCobro(c: PoolConnection, empresaId: number, entidadId: number, id: number) {
  const [f] = await c.query<RowDataPacket[]>(`${SELECT_COBRO} WHERE c.empresa_id = ? AND c.entidad_id = ? AND c.id = ?`, [empresaId, entidadId, id]);
  return (await mapear(deConexion(c), f))[0] ?? null;
}
export async function obtenerCobro(empresaId: number, entidadId: number, id: number): Promise<CobroDetalle | null> {
  const f = await query<RowDataPacket[]>(`${SELECT_COBRO} WHERE c.empresa_id = ? AND c.entidad_id = ? AND c.id = ?`, [empresaId, entidadId, id]);
  return (await mapear(dePool, f))[0] ?? null;
}

export type FiltrosCobros = { clienteId?: number; estado?: "VIGENTE" | "ANULADO"; desde?: string; hasta?: string; page?: number; pageSize?: number };
export async function listarCobros(empresaId: number, entidadId: number, f: FiltrosCobros = {}) {
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 1), 100), page = Math.max(f.page ?? 1, 1);
  const w = ["c.empresa_id = ?", "c.entidad_id = ?"]; const p: (string | number)[] = [empresaId, entidadId];
  if (f.clienteId) { w.push("c.cliente_id = ?"); p.push(f.clienteId); }
  if (f.estado) { w.push("c.estado = ?"); p.push(f.estado); }
  if (f.desde) { w.push("c.fecha_cobro >= ?"); p.push(f.desde); }
  if (f.hasta) { w.push("c.fecha_cobro <= ?"); p.push(f.hasta); }
  const donde = w.join(" AND ");
  const [tot] = await query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM fact_cobros c WHERE ${donde}`, p);
  const filas = await query<RowDataPacket[]>(`${SELECT_COBRO} WHERE ${donde} ORDER BY c.fecha_cobro DESC, c.id DESC LIMIT ? OFFSET ?`, [...p, pageSize, (page - 1) * pageSize]);
  return { cobros: await mapear(dePool, filas), totalReal: Number(tot?.n ?? 0), page, pageSize };
}

/** Clientes del libro con facturas Emitidas con saldo (para elegir a quién se le aplica el cobro). */
async function expresionesLiquidacionLectura(): Promise<{notas:string;compensaciones:string}> {
  const fiscal = conexionFiscalActual();
  const c = fiscal ?? await getPool().getConnection();
  try { return { notas: await expresionAjustesNotasLab(c), compensaciones: await expresionCompensacionesVigentesTx(c) }; }
  finally { if (!fiscal) c.release(); }
}

export async function clientesConSaldo(empresaId: number, entidadId: number) {
  const {notas,compensaciones} = await expresionesLiquidacionLectura();
  const rows = await query<RowDataPacket[]>(
    `SELECT f.cliente_id, NULLIF(TRIM(f.moneda), '') AS moneda, COALESCE(MAX(f.cliente_nombre_snapshot), MAX(cl.nombre)) AS cliente, COUNT(*) AS facturas, SUM(f.monto_total - COALESCE(pg.total, 0) - ${ANTICIPO_LECTURA} - ${notas} - ${compensaciones}) AS saldo
       FROM fact_facturas f JOIN clientes cl ON cl.id = f.cliente_id AND cl.empresa_id = f.empresa_id
       LEFT JOIN (SELECT factura_id, SUM(monto) AS total FROM ${SQL_COBRADO} WHERE empresa_id = ? GROUP BY factura_id) pg ON pg.factura_id = f.id
      WHERE f.empresa_id = ? AND f.entidad_id = ? AND f.estado_admin = 'Emitida' AND f.monto_total > COALESCE(pg.total, 0) + ${ANTICIPO_LECTURA} + ${notas} + ${compensaciones}
      GROUP BY f.cliente_id, NULLIF(TRIM(f.moneda), '') ORDER BY cliente, moneda`, [empresaId, empresaId, entidadId]);
  return rows.map((r) => ({ clienteId: Number(r.cliente_id), moneda: (r.moneda != null ? String(r.moneda).trim() : "") || null, cliente: String(r.cliente ?? ""), facturas: Number(r.facturas), saldo: num(r.saldo) }));
}

/** Facturas Emitidas del cliente y libro con saldo > 0: total, cobrado (pagos + aplicaciones vigentes) y saldo. */
export async function facturasPendientesCliente(empresaId: number, entidadId: number, clienteId: number) {
  const {notas,compensaciones} = await expresionesLiquidacionLectura();
  const rows = await query<RowDataPacket[]>(
    `SELECT f.id, f.numero_factura, DATE_FORMAT(f.fecha_emision, '%Y-%m-%d') AS fecha_emision, f.moneda, f.monto_total, COALESCE(pg.total, 0) AS cobrado, ${ANTICIPO_LECTURA} AS anticipado, ${notas} AS ajuste_notas, ${compensaciones} AS compensado
       FROM fact_facturas f
       LEFT JOIN (SELECT factura_id, SUM(monto) AS total FROM ${SQL_COBRADO} WHERE empresa_id = ? GROUP BY factura_id) pg ON pg.factura_id = f.id
      WHERE f.empresa_id = ? AND f.entidad_id = ? AND f.cliente_id = ? AND f.estado_admin = 'Emitida' AND f.monto_total > COALESCE(pg.total, 0) + ${ANTICIPO_LECTURA} + ${notas} + ${compensaciones}
      ORDER BY f.fecha_emision, f.id LIMIT 200`, [empresaId, empresaId, entidadId, clienteId]);
  return rows.map((r) => ({
    facturaId: Number(r.id), numeroFactura: r.numero_factura != null ? String(r.numero_factura) : null, fechaEmision: String(r.fecha_emision), moneda: (r.moneda != null ? String(r.moneda).trim() : "") || null,
    total: num(r.monto_total), cobrado: num(r.cobrado), anticipado:num(r.anticipado), compensado:num(r.compensado), saldo: new Decimal(String(r.monto_total)).minus(String(r.cobrado)).minus(String(r.anticipado)).minus(String(r.ajuste_notas)).minus(String(r.compensado)).toFixed(2),
  }));
}
