import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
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
  const factura = id(d.facturaId), vencimiento = fecha(d.fechaVencimiento), fuente = origen(d.procedencia), k = clave(d.clave), h = huella([empresa,a.entidadId,a.usuarioId,factura,vencimiento,fuente]);
  return conTx(async c => { await acceso(c, empresa, a, 'gestion');
    const [r] = await c.query<RowDataPacket[]>("SELECT id,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? AND estado_admin='Emitida' FOR UPDATE", [empresa,a.entidadId,factura]);
    if (!r.length) throw new AccesoContable('Factura no disponible.',404);
    if (!r[0].fecha || vencimiento < String(r[0].fecha)) throw new AccesoContable('El vencimiento precede a la emisión o no hay fecha acreditada.',400);
    const [previo] = await c.query<RowDataPacket[]>('SELECT huella FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE',[empresa,a.entidadId,k]);
    if (previo.length) { if (previo[0].huella !== h) throw new AccesoContable('Clave utilizada con otros datos.',409); return { ok: true, repetido: true }; }
    await c.execute('INSERT INTO cxc_vencimiento_lab (empresa_id,entidad_id,factura_id,fecha_vencimiento,procedencia,creado_por,clave,huella) VALUES (?,?,?,?,?,?,?,?)',[empresa,a.entidadId,factura,vencimiento,fuente,a.usuarioId,k,h]); return { ok: true, repetido: false }; });
}
