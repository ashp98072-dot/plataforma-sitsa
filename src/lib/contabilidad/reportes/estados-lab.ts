import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { calcularEstadosConPeriodos, type GrupoEstado } from './estados-provisionales';
import { AccesoContable, bloquearAmbito } from '../ambito';

const grupos = ['ACTIVO','PASIVO','PATRIMONIO','INGRESO','GASTO'] as const;
export async function exigirLab(c: Pick<PoolConnection, 'query'>) {
  if (!modoLaboratorioSintetico()) throw new AccesoContable('Laboratorio no disponible.',404);
  if (process.env.MIL06_PERFIL_LAB === 'github-actions-linux') {
    if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS !== 'true' || process.env.DB_USER !== 'mil06_ci' || process.env.DB_NAME !== 'mil06_ci_desechable' || process.env.DB_HOST !== '127.0.0.1' || process.env.DB_PORT !== '3407') throw new AccesoContable('Laboratorio no disponible.',404);
    const [identidad] = await c.query<RowDataPacket[]>("SELECT DATABASE() db, CURRENT_USER() usuario, @@datadir datadir, @@port port, VERSION() version");
    const i = identidad[0];
    if (i?.db !== 'mil06_ci_desechable' || i.usuario !== 'mil06_ci@%' || i.datadir !== '/var/lib/mysql/' || Number(i.port) !== 3306 || !String(i.version).startsWith('11.8.9-MariaDB')) throw new AccesoContable('Laboratorio no disponible.',404);
    try {
      const [marca] = await c.query<RowDataPacket[]>('SELECT id FROM cont_motor_laboratorio WHERE id=1');
      if (marca.length !== 1) throw new Error('Marca ausente');
    } catch { throw new AccesoContable('Laboratorio no disponible.',404); }
    return;
  }
  if (process.env.MIL06_PERFIL_LAB || process.env.DB_USER !== 'mil06_app' || process.env.DB_NAME !== 'mil06_sintetico' || process.env.DB_HOST !== '127.0.0.1' || process.env.DB_PORT !== '3407') throw new AccesoContable('Laboratorio no disponible.',404);
  const [rows] = await c.query<RowDataPacket[]>('SELECT DATABASE() db, @@datadir datadir, @@bind_address binding, @@port port, VERSION() version');
  const r = rows[0];
  if (r?.db !== 'mil06_sintetico' || String(r.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase() !== 'd:/desarrollo/novalvion/milenium-laboratorio/datos-sinteticos' || r.binding !== '127.0.0.1' || Number(r.port) !== 3407 || !String(r.version).startsWith('11.8.9-MariaDB')) throw new AccesoContable('Laboratorio no disponible.',404);
}
export async function consultarEstadosLab(empresa: number, entidad: number, periodo: number) {
  const c = await getPool().getConnection();
  let estado: 'incierto'|'activo'|'limpio' = 'incierto';
  try {
    await exigirLab(c); await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'); await c.query('START TRANSACTION READ ONLY'); estado='activo';
    const [entidades] = await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1',[empresa,entidad]);
    if(entidades.length!==1) throw new AccesoContable('Entidad no disponible.',404);
    const [p] = await c.query<RowDataPacket[]>("SELECT DATE_FORMAT(fecha_inicio,'%Y-%m-%d') desde,DATE_FORMAT(fecha_fin,'%Y-%m-%d') hasta FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND id=?",[empresa,entidad,periodo]);
    if (p.length !== 1) throw new AccesoContable('Período no disponible.',404);
    const [descuadrados] = await c.query<RowDataPacket[]>(`SELECT a.id FROM cont_asientos a LEFT JOIN cont_asiento_detalle d
      ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
      WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha<=?
      GROUP BY a.id HAVING COUNT(d.id)<2 OR COALESCE(SUM(d.debe),0)<>COALESCE(SUM(d.haber),0) LIMIT 1`,[empresa,entidad,p[0].hasta]);
    if (descuadrados.length) throw new AccesoContable('Hay partidas de origen incompletas o descuadradas; no se pueden generar estados.',409);
    const [rows] = await c.query<RowDataPacket[]>(`SELECT cu.id,cu.codigo,cu.nombre,cl.grupo,
      COALESCE(SUM(CASE WHEN a.fecha < ? THEN d.debe ELSE 0 END),0) debeAnterior,
      COALESCE(SUM(CASE WHEN a.fecha < ? THEN d.haber ELSE 0 END),0) haberAnterior,
      COALESCE(SUM(CASE WHEN a.fecha >= ? THEN d.debe ELSE 0 END),0) debePeriodo,
      COALESCE(SUM(CASE WHEN a.fecha >= ? THEN d.haber ELSE 0 END),0) haberPeriodo
      FROM cont_cuentas cu LEFT JOIN cont_clasificacion_lab cl ON cl.empresa_id=cu.empresa_id AND cl.entidad_id=cu.entidad_id AND cl.cuenta_id=cu.id
      LEFT JOIN cont_asiento_detalle d ON d.empresa_id=cu.empresa_id AND d.entidad_id=cu.entidad_id AND d.cuenta_id=cu.id
      LEFT JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id AND a.estado='Registrado' AND a.fecha<=?
      WHERE cu.empresa_id=? AND cu.entidad_id=? GROUP BY cu.id,cu.codigo,cu.nombre,cl.grupo ORDER BY cu.codigo`,[p[0].desde,p[0].desde,p[0].desde,p[0].desde,p[0].hasta,empresa,entidad]);
    const cuentas = rows.map(r=>({cuentaId:Number(r.id),codigo:String(r.codigo),nombre:String(r.nombre),grupo:r.grupo as GrupoEstado|null,debeAnterior:String(r.debeAnterior),haberAnterior:String(r.haberAnterior),debePeriodo:String(r.debePeriodo),haberPeriodo:String(r.haberPeriodo)}));
    const sinClasificar=cuentas.filter(x=>!x.grupo); let estados=null; let error='';
    if (sinClasificar.length) error='Clasifica todas las cuentas antes de calcular.';
    else { try { estados=calcularEstadosConPeriodos(cuentas,cuentas.map(x=>({cuentaId:x.cuentaId,grupo:x.grupo!}))); } catch(e) { error=e instanceof Error?e.message:'No se puede calcular.'; } }
    estado='incierto'; await c.commit(); estado='limpio'; return {periodo:p[0],cuentas,estados,error};
  } catch(e) { if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}} throw e; } finally { if(estado==='limpio')c.release();else c.destroy(); }
}
export async function clasificarLab(empresa:number,entidad:number,usuarioId:number,usuario:string,cuentaId:number,grupo:string) {
  if (!Number.isSafeInteger(cuentaId) || cuentaId<1 || !grupos.includes(grupo as GrupoEstado)) throw new AccesoContable('Clasificación inválida.',400);
  const c=await getPool().getConnection();
  let estado: 'incierto'|'activo'|'limpio' = 'incierto';
  try { await exigirLab(c); await c.beginTransaction(); estado='activo';
    await bloquearAmbito(c,empresa,{entidadId:entidad,usuarioId,admin:false},true);
    const [cuentas]=await c.query<RowDataPacket[]>('SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,cuentaId]);
    if(cuentas.length!==1) throw new AccesoContable('Cuenta no disponible.',404);
    const [antes]=await c.query<RowDataPacket[]>('SELECT grupo FROM cont_clasificacion_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_id=? FOR UPDATE',[empresa,entidad,cuentaId]);
    await c.execute('INSERT INTO cont_clasificacion_lab (empresa_id,entidad_id,cuenta_id,grupo) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE grupo=VALUES(grupo)',[empresa,entidad,cuentaId,grupo]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario,modulo:'contabilidad',accion:'clasificacion_estado_lab',detalle:`Entidad #${entidad}; cuenta #${cuentaId}; ${antes[0]?.grupo ?? 'SIN_CLASIFICAR'} → ${grupo}.`});
    estado='incierto'; await c.commit(); estado='limpio';
  } catch(e) { if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}} throw e; } finally { if(estado==='limpio')c.release();else c.destroy(); }
}
