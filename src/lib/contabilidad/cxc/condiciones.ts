import { createHash } from 'node:crypto';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { AccesoContable, bloquearAmbito, type AmbitoContable } from '../ambito';
import { autorizarFiscalB1Tx } from '../autorizacion-fiscal-b1';
import { esLaboratorioTx } from '../motor';
async function conTx<T>(fn:(c:PoolConnection)=>Promise<T>):Promise<T> {
  const c=await getPool().getConnection(); let estado:'incierto'|'activo'|'limpio'='incierto';
  try { await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();estado='activo';const r=await fn(c);estado='incierto';await c.commit();estado='limpio';return r; }
  catch(e) { if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{/* descartar */}}throw e; }
  finally { if(estado==='limpio')c.release();else c.destroy(); }
}

const id = (v: unknown) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw new AccesoContable('Identificador inválido.', 400); return n; };
const origen = (v: unknown) => { const s = typeof v === 'string' ? v.trim() : ''; if (s.length < 3 || s.length > 250) throw new AccesoContable('Indica la procedencia (3 a 250 caracteres).', 400); return s; };
const clave = (v: unknown) => { if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(v)) throw new AccesoContable('Clave de operación inválida.', 400); return v; };
const huella = (v: unknown[]) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fecha = (v: unknown) => { if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AccesoContable('Fecha inválida.', 400); const d = new Date(`${v}T00:00:00Z`); if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== v) throw new AccesoContable('Fecha inválida.', 400); return v; };
async function acceso(c: Parameters<typeof esLaboratorioTx>[0], empresa: number, a: AmbitoContable, accion: 'consulta' | 'gestion') {
  if (!await esLaboratorioTx(c)) throw new AccesoContable('Laboratorio no disponible.', 404);
  await bloquearAmbito(c, empresa, a, accion === 'gestion');
  const r = await autorizarFiscalB1Tx(c, { empresaId: empresa, entidadId: a.entidadId, usuarioId: a.usuarioId, accion });
  if (!r.permitido) throw new AccesoContable('Sin autorización fiscal.', 403);
}
export async function consultarCondiciones(empresa: number, a: AmbitoContable, cliente: unknown) {
  const clienteId = id(cliente);
  return conTx(async c => { await acceso(c, empresa, a, 'consulta');
    const [clientes] = await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=?', [empresa, clienteId]);
    if (!clientes.length) throw new AccesoContable('Cliente no disponible.', 404);
    const [condiciones] = await c.query<RowDataPacket[]>('SELECT id,tipo,dias,procedencia,creado_por,creado_en FROM cxc_condicion_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? ORDER BY id DESC', [empresa,a.entidadId,clienteId]);
    const [vencimientos] = await c.query<RowDataPacket[]>(`SELECT v.id,v.factura_id,DATE_FORMAT(v.fecha_vencimiento,'%Y-%m-%d') fecha_vencimiento,v.procedencia,v.creado_por,v.creado_en FROM cxc_vencimiento_lab v JOIN fact_facturas f ON f.empresa_id=v.empresa_id AND f.entidad_id=v.entidad_id AND f.id=v.factura_id WHERE v.empresa_id=? AND v.entidad_id=? AND f.cliente_id=? ORDER BY v.id DESC`, [empresa,a.entidadId,clienteId]);
    return { condiciones, vencimientos };
  });
}
export async function guardarCondicion(empresa: number, a: AmbitoContable, d: Record<string, unknown>) {
  const cliente = id(d.clienteId), fuente = origen(d.procedencia), tipo = d.tipo, k = clave(d.clave);
  if (tipo !== 'CONTADO' && tipo !== 'CREDITO') throw new AccesoContable('Condición inválida.', 400);
  const dias = tipo === 'CONTADO' ? null : Number(d.dias);
  if ((tipo === 'CONTADO' && d.dias != null && d.dias !== '') || (tipo === 'CREDITO' && (!Number.isInteger(dias) || dias! < 1 || dias! > 3650))) throw new AccesoContable('Plazo inválido.', 400);
  const h = huella([empresa,a.entidadId,a.usuarioId,cliente,tipo,dias,fuente]);
  return conTx(async c => { await acceso(c, empresa, a, 'gestion'); const [r] = await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=? FOR UPDATE', [empresa,cliente]); if (!r.length) throw new AccesoContable('Cliente no disponible.',404);
    const [previo] = await c.query<RowDataPacket[]>('SELECT huella FROM cxc_condicion_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE',[empresa,a.entidadId,k]);
    if (previo.length) { if (previo[0].huella !== h) throw new AccesoContable('Clave utilizada con otros datos.',409); return { ok: true, repetido: true }; }
    await c.execute('INSERT INTO cxc_condicion_lab (empresa_id,entidad_id,cliente_id,tipo,dias,procedencia,creado_por,clave,huella) VALUES (?,?,?,?,?,?,?,?,?)',[empresa,a.entidadId,cliente,tipo,dias,fuente,a.usuarioId,k,h]); return { ok: true, repetido: false }; });
}
export async function acreditarVencimiento(empresa: number, a: AmbitoContable, d: Record<string, unknown>) {
  return escribirVencimientoManual(empresa,a,d,false);
}
/** Rectificación explícita: añade una versión y conserva el historial. */
export async function rectificarVencimiento(empresa: number, a: AmbitoContable, d: Record<string, unknown>) {
  return escribirVencimientoManual(empresa,a,d,true);
}
async function escribirVencimientoManual(empresa: number, a: AmbitoContable, d: Record<string, unknown>, rectificacion: boolean) {
  const factura = id(d.facturaId), vencimiento = fecha(d.fechaVencimiento), fuente = origen(d.procedencia), k = clave(d.clave), h = huella([empresa,a.entidadId,a.usuarioId,factura,vencimiento,fuente]);
  return conTx(async c => {
    await acceso(c, empresa, a, 'gestion');
    const [r] = await c.query<RowDataPacket[]>("SELECT id,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? AND estado_admin='Emitida' FOR UPDATE", [empresa,a.entidadId,factura]);
    if (!r.length) throw new AccesoContable('Factura no disponible.',404);
    if (!r[0].fecha || vencimiento < String(r[0].fecha)) throw new AccesoContable('El vencimiento precede a la emisión o no hay fecha acreditada.',400);
    const [previo] = await c.query<RowDataPacket[]>('SELECT huella FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE',[empresa,a.entidadId,k]);
    if (previo.length) { if (previo[0].huella !== h) throw new AccesoContable('Clave utilizada con otros datos.',409); return { ok: true, repetido: true }; }
    const [historial] = await c.query<RowDataPacket[]>('SELECT id FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? ORDER BY id DESC LIMIT 1 FOR UPDATE',[empresa,a.entidadId,factura]);
    if (historial.length && !rectificacion) throw new AccesoContable('La factura ya tiene un vencimiento acreditado; requiere revisión explícita.',409);
    if (!historial.length && rectificacion) throw new AccesoContable('No existe vencimiento que rectificar.',409);
    await c.execute('INSERT INTO cxc_vencimiento_lab (empresa_id,entidad_id,factura_id,fecha_vencimiento,procedencia,creado_por,clave,huella) VALUES (?,?,?,?,?,?,?,?)',[empresa,a.entidadId,factura,vencimiento,fuente,a.usuarioId,k,h]); return { ok: true, repetido: false }; });
}

/** El llamador controla la transacción completa y debe abortarla ante cualquier error. */
export async function acreditarVencimientoEmisionTx(
  c: PoolConnection, empresa: number, a: AmbitoContable,
  entrada: { facturaId: number; clienteId: number; fechaEmision: string },
) {
  const empresaId=id(empresa), entidadId=id(a.entidadId), usuarioId=id(a.usuarioId);
  const facturaId=id(entrada.facturaId), clienteId=id(entrada.clienteId), fechaEmision=fecha(entrada.fechaEmision);
  // Empresa → entidad → B1 preceden a la factura en Facturación y en los escritores CxC.
  await acceso(c,empresaId,{...a,entidadId,usuarioId},'gestion');
  const [facturas]=await c.query<RowDataPacket[]>(`SELECT cliente_id,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha,estado_admin
    FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`,[empresaId,entidadId,facturaId]);
  const factura=facturas[0];
  if (!factura || Number(factura.cliente_id)!==clienteId || factura.fecha!==fechaEmision || factura.estado_admin!=='Emitida')
    throw new AccesoContable('Factura emitida no disponible o datos inconsistentes.',409);
  const [clientes]=await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=? FOR UPDATE',[empresaId,clienteId]);
  if (!clientes.length) throw new AccesoContable('Cliente no disponible.',404);
  const [condiciones]=await c.query<RowDataPacket[]>(`SELECT id,tipo,dias,DATE_FORMAT(DATE_ADD(?,INTERVAL COALESCE(dias,0) DAY),'%Y-%m-%d') vencimiento
    FROM cxc_condicion_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? ORDER BY id DESC LIMIT 1 FOR UPDATE`,[fechaEmision,empresaId,entidadId,clienteId]);
  const [anteriores]=await c.query<RowDataPacket[]>(`SELECT id,cliente_id,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha_emision,
    condicion_id,condicion_tipo,condicion_dias,DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') fecha_vencimiento,procedencia,vencimiento_id
    FROM cxc_emision_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE`,[empresaId,entidadId,facturaId]);
  if (anteriores.length) {
    if (Number(anteriores[0].cliente_id)!==clienteId || anteriores[0].fecha_emision!==fechaEmision)
      throw new AccesoContable('La acreditación existente corresponde a otros datos.',409);
    if (anteriores[0].condicion_id===null) return { estado:'SIN_CONDICION' as const, repetido:true, acreditacion:null };
    return { estado:'ACREDITADO' as const, repetido:true, acreditacion:anteriores[0] };
  }
  // No se atribuye una versión inventada a acreditaciones manuales o históricas.
  const [existentes]=await c.query<RowDataPacket[]>('SELECT id FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? LIMIT 1 FOR UPDATE',[empresaId,entidadId,facturaId]);
  if (existentes.length) throw new AccesoContable('La factura ya tiene un vencimiento acreditado; requiere revisión explícita.',409);
  if (!condiciones.length) {
    await c.execute(`INSERT INTO cxc_emision_vencimiento_lab
      (empresa_id,entidad_id,cliente_id,factura_id,fecha_emision,procedencia,creado_por) VALUES (?,?,?,?,?,?,?)`,
    [empresaId,entidadId,clienteId,facturaId,fechaEmision,'emisión sin condición acreditada',usuarioId]);
    return { estado:'SIN_CONDICION' as const, repetido:false, acreditacion:null };
  }
  const condicion=condiciones[0];
  if (!condicion.vencimiento || !((condicion.tipo==='CONTADO' && condicion.dias===null) || (condicion.tipo==='CREDITO' && Number.isInteger(Number(condicion.dias)) && Number(condicion.dias)>=1 && Number(condicion.dias)<=3650)))
    throw new AccesoContable('Condición o vencimiento inválidos.',409);
  const procedencia=`EMISION_FACTURA condición v${condicion.id}`;
  const [v]=await c.execute<ResultSetHeader>('INSERT INTO cxc_vencimiento_lab (empresa_id,entidad_id,factura_id,fecha_vencimiento,procedencia,creado_por) VALUES (?,?,?,?,?,?)',[empresaId,entidadId,facturaId,condicion.vencimiento,procedencia,usuarioId]);
  const [s]=await c.execute<ResultSetHeader>(`INSERT INTO cxc_emision_vencimiento_lab
    (empresa_id,entidad_id,cliente_id,factura_id,fecha_emision,condicion_id,condicion_tipo,condicion_dias,fecha_vencimiento,procedencia,vencimiento_id,creado_por)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,[empresaId,entidadId,clienteId,facturaId,fechaEmision,condicion.id,condicion.tipo,condicion.dias,condicion.vencimiento,procedencia,v.insertId,usuarioId]);
  return { estado:'ACREDITADO' as const, repetido:false, acreditacion:{id:s.insertId,cliente_id:clienteId,fecha_emision:fechaEmision,condicion_id:condicion.id,condicion_tipo:condicion.tipo,condicion_dias:condicion.dias,fecha_vencimiento:condicion.vencimiento,procedencia,vencimiento_id:v.insertId} };
}

/** Puerto solicitado por Facturación; conserva el contrato estable sin gestionar la transacción. */
export async function acreditarVencimientoEnEmisionTx(
  c: Pick<PoolConnection,'query'|'execute'>, ambito: {empresaId:number;entidadId:number;usuarioId:number},
  entrada: {facturaId:number;clienteId:number;fechaEmision:string},
) {
  try { fecha(entrada.fechaEmision); }
  catch { throw new ErrorVencimientoEmision('FECHA_INVALIDA'); }
  try {
    // La implementación interna únicamente usa query y execute; no toma posesión de la conexión.
    const r=await acreditarVencimientoEmisionTx(c as PoolConnection,ambito.empresaId,{entidadId:ambito.entidadId,usuarioId:ambito.usuarioId,admin:false},entrada);
    if (r.estado==='SIN_CONDICION') return {acreditado:false as const,motivo:'SIN_CONDICION' as const};
    return {acreditado:true as const,reutilizado:r.repetido,vencimientoId:r.acreditacion.vencimiento_id};
  } catch (e) {
    if (e instanceof AccesoContable && e.message==='Cliente no disponible.') throw new ErrorVencimientoEmision('CLIENTE_NO_DISPONIBLE');
    if (e instanceof AccesoContable && e.message==='Factura emitida no disponible o datos inconsistentes.') throw new ErrorVencimientoEmision('FACTURA_DATOS_INCONSISTENTES');
    if (e instanceof AccesoContable && (e.message==='La acreditación existente corresponde a otros datos.' || e.message==='La factura ya tiene un vencimiento acreditado; requiere revisión explícita.')) throw new ErrorVencimientoEmision('VENCIMIENTO_YA_ACREDITADO');
    throw e;
  }
}

export class ErrorVencimientoEmision extends AccesoContable {
  constructor(public codigo:'FECHA_INVALIDA'|'CLIENTE_NO_DISPONIBLE'|'VENCIMIENTO_YA_ACREDITADO'|'FACTURA_DATOS_INCONSISTENTES') {
    super(codigo,codigo==='FECHA_INVALIDA'?400:codigo==='CLIENTE_NO_DISPONIBLE'?404:409);
  }
}
