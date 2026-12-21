/**
 * E12 CxC (MIL-CONSOL-09, laboratorio): FACTURACIÓN EN MONEDA EXTRANJERA con valor funcional histórico ACREDITADO y cobro liquidado por los puertos del propietario.
 *
 * El motor contable sigue siendo de una sola moneda (GTQ). Una factura emitida en USD (fact_facturas, moneda USD) no tiene asiento por sí sola; este módulo agrega una FUENTE SINTÉTICA:
 *  - `contabilizarFacturaExtranjeraLab`: valora el total a la tasa AUTORIZADA exacta de la fecha de emisión (`valorFuncionalAutorizadoTx`), lo asienta por el motor (evento FACTURA_EXTRANJERA_LAB:
 *    Clientes al Debe / Ventas al Haber por el valor funcional; la separación de IVA y la política definitiva son de Contabilidad) y guarda moneda, monto, id de tasa, valor histórico y evento.
 *  - `exigirValorHistoricoAcreditadoTx`: ANTES de cobrar reconcilia con el Mayor (evento vigente, Clientes al Debe = valor guardado) y con la tasa (el id y el valor siguen siendo los de la fecha). El valor histórico
 *    NO se infiere de la fecha de la factura: una factura sin valuación acreditada, con evento revertido o con tasa reemplazada se rechaza sin escribir nada.
 *  - `liquidarCobroExtranjeroTx`: en la transacción del cobro real, después del ingreso de Tesorería (que valora el principal a la tasa de la liquidación), liquida la diferencia por aplicación con el puerto
 *    `liquidarCobroMonedaExtranjeraTx`. POLÍTICA SINTÉTICA DE PARCIALES: se admite un cobro parcial solo si el valor histórico es ADITIVO (round(P×t)+round(m×t)=round((P+m)×t)) y, al saldar la factura, la suma
 *    de los parciales iguala el valor histórico acreditado; si no, `RESIDUO_HISTORICO_NO_POLITICA` (la política de redondeo es de Contabilidad). Anticipos y devoluciones en USD siguen rechazados.
 *  - `reversarCobroExtranjeroTx`: reversa conjunta e idempotente de las diferencias al anular el cobro (el ingreso lo revierte Tesorería en la misma transacción).
 * Orden de bloqueos: el que ya fija el cobro (empresa/entidad → facturas por id → ...); los puertos reutilizan el bloqueo de empresa/entidad.
 */
import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { bloquearAmbito } from '@/lib/contabilidad/ambito';
import { autorizarFiscalB1Tx } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { liquidarCobroMonedaExtranjeraTx, reversarCobroMonedaExtranjeraTx, valorFuncionalAutorizadoTx } from '@/lib/contabilidad/diferencia-cambiaria';
import { valorFuncionalTx } from '@/lib/contabilidad/monedas/monedas';
import { MotorContableError, contabilizarTx, reversarEventoTx } from '@/lib/contabilidad/motor';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import { ErrorCobro, transaccionCobro, type ActorCobro } from '@/lib/facturacion/cobros';

export const TIPO_EVENTO_FACTURA_EXTRANJERA = 'FACTURA_EXTRANJERA_LAB';
export const ORIGEN_FACTURA_EXTRANJERA = 'CXC_FACTURA_EXT';
/** Regla SINTÉTICA sugerida (no definitiva): Clientes al Debe / Ventas de servicios al Haber por el valor funcional. */
export const REGLA_FACTURA_EXTRANJERA_SUGERIDA = [{ rol: 'CLIENTES', lado: 'DEBE', concepto: 'MONTO' }, { rol: 'VENTAS_SERVICIOS', lado: 'HABER', concepto: 'MONTO' }] as const;

/** Interruptor SOLO de laboratorio (vive aquí porque la guarda sin-fel-fase1 prohíbe leer variables de entorno en `facturacion/`). */
export const monedaExtranjeraLabHabilitada = () => modoLaboratorioSintetico() && process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB === 'si';
const SIN_HABILITAR = () => new ErrorCobro('La liquidacion de cobros en moneda extranjera aun no esta habilitada.', 409, 'MONEDA_NO_SOPORTADA');
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ambitoDe = (actor: ActorCobro, entidadId: number) => ({ entidadId, usuarioId: actor.usuarioId, admin: false });
const ctxDe = (actor: ActorCobro, entidadId: number) => ({ empresaId: actor.empresaId, ambito: ambitoDe(actor, entidadId), actor: { id: actor.usuarioId, username: actor.usuario } });
const tablaAusente = (e: unknown): never => { if ((e as { code?: string }).code === 'ER_NO_SUCH_TABLE') throw SIN_HABILITAR(); throw e; };
const traducir = (e: unknown): never => {
  const x = e as { codigo?: string; message?: string; status?: number };
  if (e instanceof ErrorCobro) throw e;
  if (e instanceof MotorContableError) throw new ErrorCobro(`Motor contable: ${e.message}`, 409, e.codigo === 'ROL_SIN_CUENTA' || e.codigo === 'REGLA_INEXISTENTE' ? 'FACTURA_EXTRANJERA_SIN_POLITICA' : e.codigo);
  if (x && typeof x.codigo === 'string') throw new ErrorCobro(String(x.message), Number(x.status) || 409, x.codigo);
  throw e;
};

/** Valúa y contabiliza una factura emitida en moneda extranjera (fuente sintética del valor histórico). Una sola transacción; idempotente por clave. */
export async function contabilizarFacturaExtranjeraLab(actor: ActorCobro, entidadId: number, e: { facturaId: number; clave: string }) {
  if (!monedaExtranjeraLabHabilitada()) throw SIN_HABILITAR();
  if (!Number.isSafeInteger(entidadId) || entidadId < 1 || !Number.isSafeInteger(e.facturaId) || e.facturaId < 1) throw new ErrorCobro('Datos invalidos.', 400, 'DATOS_INVALIDOS');
  if (typeof e.clave !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(e.clave)) throw new ErrorCobro('Clave invalida.', 400, 'DATOS_INVALIDOS');
  const huella = hash([1, actor.empresaId, entidadId, e.facturaId, e.clave]);
  return transaccionCobro(async c => {
    try {
      await bloquearAmbito(c, actor.empresaId, ambitoDe(actor, entidadId), true);
      await exigirLab(c);
      const fa = await autorizarFiscalB1Tx(c, { usuarioId: actor.usuarioId, empresaId: actor.empresaId, entidadId, accion: 'gestion' });
      if (!fa.permitido) throw new ErrorCobro('Sin autorizacion fiscal para gestionar esta entidad.', 403, 'SIN_AUTORIZACION_FISCAL');
      const [f] = await c.query<RowDataPacket[]>("SELECT id, moneda, estado_admin, monto_total, DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [actor.empresaId, entidadId, e.facturaId]);
      if (f.length !== 1) throw new ErrorCobro('Factura no disponible.', 404, 'FACTURA_NO_ENCONTRADA');
      const [previo] = await c.query<RowDataPacket[]>('SELECT factura_id, huella, evento_id, valor_funcional FROM cxc_factura_extranjera_lab WHERE empresa_id=? AND entidad_id=? AND (clave=? OR factura_id=?) FOR UPDATE', [actor.empresaId, entidadId, e.clave, e.facturaId]);
      if (previo.length) {
        if (previo[0].huella !== huella || Number(previo[0].factura_id) !== e.facturaId) throw new ErrorCobro('La clave o la factura ya tienen otra valuacion.', 409, 'CLAVE_REUTILIZADA');
        return { facturaId: e.facturaId, valorFuncional: new Decimal(String(previo[0].valor_funcional)).toFixed(2), eventoId: Number(previo[0].evento_id), repetido: true };
      }
      const moneda = String(f[0].moneda ?? '').trim();
      if (f[0].estado_admin !== 'Emitida' || !/^[A-Z]{3}$/.test(moneda) || moneda === 'GTQ' || !f[0].fecha) throw new ErrorCobro('La factura debe estar emitida en moneda extranjera.', 409, 'FACTURA_NO_EXTRANJERA');
      const monto = new Decimal(String(f[0].monto_total)).toFixed(2);
      const v = await valorFuncionalAutorizadoTx(c, actor.empresaId, ambitoDe(actor, entidadId), { monto, moneda, fecha: String(f[0].fecha) });
      const ev = await contabilizarTx(c, actor.empresaId, actor.usuario, ambitoDe(actor, entidadId), { tipo: TIPO_EVENTO_FACTURA_EXTRANJERA, origen: { tipo: ORIGEN_FACTURA_EXTRANJERA, id: e.facturaId }, fecha: String(f[0].fecha), moneda: v.monedaFuncional, importes: { MONTO: v.valor } }, { laboratorio: true });
      await c.execute('INSERT INTO cxc_factura_extranjera_lab(empresa_id,entidad_id,factura_id,moneda,monto_original,fecha_documento,tasa_id,tasa,valor_funcional,evento_id,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [actor.empresaId, entidadId, e.facturaId, moneda, monto, f[0].fecha, v.tasa.id, v.tasa.tasa, v.valor, ev.eventoId, e.clave, huella, actor.usuarioId]);
      return { facturaId: e.facturaId, valorFuncional: v.valor, tasaId: v.tasa.id, eventoId: ev.eventoId, asientoId: ev.asientoId, repetido: false };
    } catch (x) { return x instanceof ErrorCobro ? Promise.reject(x) : (() => { try { return tablaAusente(x); } catch (y) { return traducir(y); } })(); }
  });
}

/** Reconcilia la valuación guardada con el Mayor y con la tasa vigente de su fecha. Devuelve el valor histórico acreditado o rechaza sin escribir. */
export async function exigirValorHistoricoAcreditadoTx(c: PoolConnection, actor: ActorCobro, entidadId: number, facturaId: number, moneda: string) {
  try {
    const [r] = await c.query<RowDataPacket[]>("SELECT moneda, estado, monto_original, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha, tasa_id, valor_funcional, evento_id FROM cxc_factura_extranjera_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE", [actor.empresaId, entidadId, facturaId]);
    if (r.length !== 1 || r[0].moneda !== moneda || r[0].estado !== 'VIGENTE') throw new ErrorCobro(`La factura #${facturaId} no tiene valor historico acreditado en ${moneda}.`, 409, 'FACTURA_SIN_VALOR_HISTORICO');
    const x = r[0], valor = new Decimal(String(x.valor_funcional)).toFixed(2);
    // Mayor: el evento sigue vigente (no revertido) y Clientes al Debe iguala el valor guardado
    const [mayor] = await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(d.debe),0) debe FROM cont_eventos e JOIN cont_asientos a ON a.empresa_id=e.empresa_id AND a.entidad_id=e.entidad_id AND a.id=e.asiento_id AND a.estado='Registrado'
      JOIN cont_asiento_detalle d ON d.asiento_id=a.id JOIN cont_cuentas_rol r ON r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.rol='CLIENTES' AND r.activa=1 AND r.cuenta_id=d.cuenta_id
      WHERE e.empresa_id=? AND e.entidad_id=? AND e.id=? AND e.tipo_evento=? AND e.origen_tipo=? AND e.origen_id=? AND NOT EXISTS(SELECT 1 FROM cont_eventos z WHERE z.empresa_id=e.empresa_id AND z.entidad_id=e.entidad_id AND z.reverso_de_id=e.id)`,
      [actor.empresaId, entidadId, x.evento_id, TIPO_EVENTO_FACTURA_EXTRANJERA, ORIGEN_FACTURA_EXTRANJERA, facturaId]);
    if (!new Decimal(String(mayor[0].debe)).eq(valor)) throw new ErrorCobro('El valor historico no concilia con el Mayor (evento revertido o distinto).', 409, 'VALOR_HISTORICO_NO_CONCILIA');
    // Tasa: la vigente de la fecha del documento sigue siendo la acreditada
    const vigente = await valorFuncionalAutorizadoTx(c, actor.empresaId, ambitoDe(actor, entidadId), { monto: new Decimal(String(x.monto_original)).toFixed(2), moneda, fecha: String(x.fecha) });
    if (Number(vigente.tasa.id) !== Number(x.tasa_id) || vigente.valor !== valor) throw new ErrorCobro('La tasa del documento cambio despues de acreditar su valor historico.', 409, 'TASA_DOCUMENTO_CAMBIADA');
    return { facturaId, moneda, montoOriginal: new Decimal(String(x.monto_original)).toFixed(2), fechaDocumento: String(x.fecha), tasaId: Number(x.tasa_id), valorFuncional: valor };
  } catch (e) { try { return tablaAusente(e); } catch (y) { return traducir(y); } }
}

/** Revierte la valuación (asiento del motor) de una factura extranjera SIN cobros vigentes. Una sola transacción; idempotente; conserva la fila para auditoría. */
export async function reversarFacturaExtranjeraLab(actor: ActorCobro, entidadId: number, e: { facturaId: number; fecha: string; motivo: string }) {
  if (!monedaExtranjeraLabHabilitada()) throw SIN_HABILITAR();
  return transaccionCobro(async c => {
    try {
      await bloquearAmbito(c, actor.empresaId, ambitoDe(actor, entidadId), true);
      await exigirLab(c);
      const fa = await autorizarFiscalB1Tx(c, { usuarioId: actor.usuarioId, empresaId: actor.empresaId, entidadId, accion: 'gestion' });
      if (!fa.permitido) throw new ErrorCobro('Sin autorizacion fiscal para gestionar esta entidad.', 403, 'SIN_AUTORIZACION_FISCAL');
      const [f] = await c.query<RowDataPacket[]>('SELECT id FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE', [actor.empresaId, entidadId, e.facturaId]);
      if (f.length !== 1) throw new ErrorCobro('Factura no disponible.', 404, 'FACTURA_NO_ENCONTRADA');
      const [r] = await c.query<RowDataPacket[]>('SELECT estado, evento_id FROM cxc_factura_extranjera_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE', [actor.empresaId, entidadId, e.facturaId]);
      if (r.length !== 1) throw new ErrorCobro('La factura no tiene valuacion.', 404, 'FACTURA_SIN_VALOR_HISTORICO');
      if (r[0].estado === 'REVERTIDA') return { facturaId: e.facturaId, repetido: true };
      const [cb] = await c.query<RowDataPacket[]>("SELECT d.cobro_id FROM cxc_cobro_diferencia_lab d JOIN fact_cobros o ON o.id=d.cobro_id AND o.estado<>'ANULADO' WHERE d.empresa_id=? AND d.entidad_id=? AND d.factura_id=? FOR UPDATE", [actor.empresaId, entidadId, e.facturaId]);
      if (cb.length) throw new ErrorCobro('La factura tiene cobros vigentes: anulalos antes de revertir su valuacion.', 409, 'FACTURA_CON_COBROS');
      const rev = await reversarEventoTx(c, actor.empresaId, actor.usuario, ambitoDe(actor, entidadId), { eventoId: Number(r[0].evento_id), fecha: e.fecha, motivo: e.motivo });
      await c.execute("UPDATE cxc_factura_extranjera_lab SET estado='REVERTIDA', motivo_reverso=?, evento_reverso_id=?, revertido_por=?, revertido_en=NOW(3) WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [e.motivo.trim(), rev.eventoId, actor.usuarioId, actor.empresaId, entidadId, e.facturaId]);
      return { facturaId: e.facturaId, repetido: false, eventoReversoId: rev.eventoId };
    } catch (x) { try { return tablaAusente(x); } catch (y) { return traducir(y); } }
  });
}

/** Compuerta del cobro: cobro en moneda extranjera solo con perfil habilitado y valor histórico acreditado de TODAS las facturas. */
export async function exigirOrigenMonedaExtranjeraTx(c: PoolConnection, actor: ActorCobro, entidadId: number, facturaIds: number[], moneda: string) {
  if (!monedaExtranjeraLabHabilitada()) throw SIN_HABILITAR();
  await exigirLab(c);
  for (const id of facturaIds) await exigirValorHistoricoAcreditadoTx(c, actor, entidadId, id, moneda);
}

/** Principal (Tesorería ya contabilizó el ingreso) + diferencia por aplicación, en la transacción del cobro. `cobradoPrevio`: USD ya aplicado por factura antes de este cobro. */
export async function liquidarCobroExtranjeroTx(c: PoolConnection, actor: ActorCobro, entidadId: number, d: { cobroId: number; moneda: string; monto: string; fecha: string; aplicaciones: { facturaId: number; monto: string }[]; cobradoPrevio: Map<number, Decimal> }) {
  try {
    const ctx = ctxDe(actor, entidadId), ap: { origenTipo: string; origenId: string; monto: string; fechaDocumento: string }[] = [];
    const hist = new Map<number, { valor: string; fechaDocumento: string }>();
    for (const a of d.aplicaciones) {
      const doc = await exigirValorHistoricoAcreditadoTx(c, actor, entidadId, a.facturaId, d.moneda);
      const previo = d.cobradoPrevio.get(a.facturaId) ?? new Decimal(0), total = previo.plus(a.monto);
      const h = (m: Decimal) => valorFuncionalTx(c, actor.empresaId, ctx.ambito, { monto: m.toFixed(2), origen: d.moneda, fecha: doc.fechaDocumento });
      const hPrev = previo.isZero() ? new Decimal(0) : new Decimal((await h(previo)).valor), hApp = new Decimal((await h(new Decimal(a.monto))).valor), hTot = new Decimal((await h(total)).valor);
      if (!hPrev.plus(hApp).eq(hTot)) throw new ErrorCobro(`El valor historico del cobro parcial de la factura #${a.facturaId} deja un residuo de redondeo (${hTot.minus(hPrev).minus(hApp).toFixed(2)}): la politica es de Contabilidad.`, 409, 'RESIDUO_HISTORICO_NO_POLITICA');
      if (total.eq(doc.montoOriginal) && !hTot.eq(doc.valorFuncional)) throw new ErrorCobro('La suma de los parciales no iguala el valor historico acreditado.', 409, 'RESIDUO_HISTORICO_NO_POLITICA');
      if (total.gt(doc.montoOriginal)) throw new ErrorCobro('El cobro excede el monto original de la factura.', 409, 'SOBREAPLICACION');
      hist.set(a.facturaId, { valor: hApp.toFixed(2), fechaDocumento: doc.fechaDocumento });
      ap.push({ origenTipo: 'CXC_FACTURA', origenId: String(a.facturaId), monto: a.monto, fechaDocumento: doc.fechaDocumento });
    }
    const r = await liquidarCobroMonedaExtranjeraTx(c, ctx, { moneda: d.moneda, montoIngreso: d.monto, fechaLiquidacion: d.fecha, claveBase: `cxc-cobro-e${actor.empresaId}-n${entidadId}-c${d.cobroId}`, aplicaciones: ap });
    for (const [i, a] of d.aplicaciones.entries()) {
      await c.execute('INSERT INTO cxc_cobro_diferencia_lab(empresa_id,entidad_id,cobro_id,factura_id,diferencia_id,valor_historico,principal) VALUES(?,?,?,?,?,?,?)',
        [actor.empresaId, entidadId, d.cobroId, a.facturaId, r.diferencias[i].id, hist.get(a.facturaId)!.valor, r.principalPorAplicacion[i].principal]);
    }
    return { principalTotal: r.principalTotal, tasaLiquidacionId: r.tasaLiquidacion.id, diferencias: r.diferencias.map(x => ({ id: x.id, diferencia: x.diferencia, resultado: x.resultado })) };
  } catch (e) { try { return tablaAusente(e); } catch (y) { return traducir(y); } }
}

/** Reversa conjunta de las diferencias del cobro (se invoca al anularlo, después del reverso del ingreso). Sin diferencias registradas es un no-op (cobros GTQ). */
export async function reversarCobroExtranjeroTx(c: PoolConnection, actor: ActorCobro, entidadId: number, d: { cobroId: number; fecha: string; motivo: string }) {
  let filas: RowDataPacket[];
  try { [filas] = await c.query<RowDataPacket[]>('SELECT diferencia_id FROM cxc_cobro_diferencia_lab WHERE empresa_id=? AND entidad_id=? AND cobro_id=? ORDER BY factura_id FOR UPDATE', [actor.empresaId, entidadId, d.cobroId]); }
  catch (e) { if ((e as { code?: string }).code === 'ER_NO_SUCH_TABLE') return []; throw e; }
  const ids = filas.filter(f => f.diferencia_id != null).map(f => Number(f.diferencia_id));
  if (!ids.length) return [];
  try { return await reversarCobroMonedaExtranjeraTx(c, ctxDe(actor, entidadId), { diferenciaIds: ids, fecha: d.fecha, motivo: d.motivo }); } catch (e) { return traducir(e); }
}
