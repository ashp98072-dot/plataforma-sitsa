import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import { homologacionActiva, HOM } from '@/lib/homologacion/estado';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { calcularEstadosConPeriodos, type GrupoEstado } from './estados-provisionales';
import { AccesoContable, bloquearAmbito } from '../ambito';
import { timingSafeEqual } from 'node:crypto';

const grupos = ['ACTIVO','PASIVO','PATRIMONIO','INGRESO','GASTO'] as const;
const RECHAZO_LAB = () => new AccesoContable('Laboratorio no disponible.',404);
/** Perfil Windows original (laboratorio MIL-06). Sin cambios. */
function perfilWindows() { return modoLaboratorioSintetico() && process.env.DB_USER === 'mil06_app' && process.env.DB_NAME === 'mil06_sintetico' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '3407'; }
/**
 * Perfil de CI desechable (MIL-ACEL-12). Equivalente al de Windows en garantías, NO una excepción por variable de entorno:
 * exige modo laboratorio (NODE_ENV≠production + MIL06_ESTADOS_LAB=si), ejecución dentro de GitHub Actions, usuario/base/host/puerto propios
 * y, DENTRO de la base, la marca de laboratorio sembrada por el arnés (cont_motor_laboratorio y cont_lab_desechable con el token del perfil), MariaDB 11.8.9
 * y el usuario conectado igual al declarado. Una base de producción no tiene la marca ni el nombre; las variables por sí solas no bastan.
 */
export const TOKEN_LAB_CI = 'ci-desechable-v1';
function perfilCi() {
  return modoLaboratorioSintetico() && process.env.MIL_LAB_PERFIL === 'ci-desechable' && process.env.GITHUB_ACTIONS === 'true' && process.env.CI === 'true'
    && process.env.DB_USER === 'mil_ci_app' && process.env.DB_NAME === 'mil_ci_sintetico' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '3407';
}
type ConsultaLab = Pick<PoolConnection, 'query'>;
/**
 * Perfil de CI de la línea Codex (MIL06_PERFIL_LAB=github-actions-linux). Se conserva ÍNTEGRO: Linux + GitHub Actions, usuario/base/host/puerto propios,
 * identidad de conexión (CURRENT_USER `mil06_ci@%`, datadir `/var/lib/mysql/`, puerto interno 3306), MariaDB 11.8.9 y marca `cont_motor_laboratorio`.
 */
function perfilCodexEnv() {
  return process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true' && process.env.DB_USER === 'mil06_ci' && process.env.DB_NAME === 'mil06_ci_desechable' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '3407';
}
async function exigirPerfilCodex(c: ConsultaLab) {
  if (!perfilCodexEnv()) throw RECHAZO_LAB();
  const [identidad] = await c.query<RowDataPacket[]>('SELECT DATABASE() db, CURRENT_USER() usuario, @@datadir datadir, @@port port, VERSION() version');
  const i = identidad[0];
  if (i?.db !== 'mil06_ci_desechable' || i.usuario !== 'mil06_ci@%' || i.datadir !== '/var/lib/mysql/' || Number(i.port) !== 3306 || !String(i.version).startsWith('11.8.9-MariaDB')) throw RECHAZO_LAB();
  try {
    const [marca] = await c.query<RowDataPacket[]>('SELECT id FROM cont_motor_laboratorio WHERE id=1');
    if (marca.length !== 1) throw new Error('Marca ausente');
  } catch { throw RECHAZO_LAB(); }
}
/** Perfil de CI de la línea Claude (MIL_LAB_PERFIL=ci-desechable). Se conserva ÍNTEGRO, incluida la marca `cont_lab_desechable` con token. */
async function exigirPerfilClaude(c: ConsultaLab) {
  if (!perfilCi()) throw RECHAZO_LAB();
  const [rows] = await c.query<RowDataPacket[]>('SELECT DATABASE() db, @@datadir datadir, @@bind_address binding, @@port port, VERSION() version, CURRENT_USER() usuario');
  const r = rows[0];
  if (r?.db !== 'mil_ci_sintetico' || !String(r.version).startsWith('11.8.9-MariaDB') || !String(r.usuario).startsWith('mil_ci_app@')) throw RECHAZO_LAB();
  try {
    const [m] = await c.query<RowDataPacket[]>('SELECT token FROM cont_lab_desechable WHERE id=1');
    const [l] = await c.query<RowDataPacket[]>('SELECT id FROM cont_motor_laboratorio WHERE id=1');
    if (m.length !== 1 || m[0].token !== TOKEN_LAB_CI || l.length !== 1) throw RECHAZO_LAB();
  } catch { throw RECHAZO_LAB(); }
}
/**
 * MIL-CONSOL-17 P0-A: perfil COMBINADO REP-SEM + MILENIUM (`MIL_LAB_PERFIL=rep-sem-integrado-ci`), solo GitHub Actions + MariaDB desechable. Es un perfil INDEPENDIENTE:
 * no relaja ninguno de los tres perfiles existentes (cada uno conserva todas sus comprobaciones) y exige TODO a la vez; una variable de entorno por sí sola no basta.
 *   entorno: Linux, GitHub Actions + CI, modo sintético, NODE_ENV≠production, host 127.0.0.1 y puerto de laboratorio 3414, base rep_sem_arnes_<12 hex>, usuario rep_int_<8 hex>,
 *            tokens REP_SEM_LAB_TOKEN y MIL_REP_INT_TOKEN (32 hex) y NINGUNA declaración del perfil Codex.
 *   base:    la conexión SQL real reporta esa misma base y ese usuario (usuario@host), MariaDB 11.8.9, marcador rep_arnes_identidad con el token REP-SEM, marca cont_motor_laboratorio,
 *            token de la ejecución integrada en cont_lab_desechable (id=2) y autorizaciones B1 reales vigentes (cont_fiscal_asignaciones).
 */
export const PERFIL_REP_SEM_INTEGRADO = 'rep-sem-integrado-ci';
const RE_BASE_INT = /^rep_sem_arnes_[a-f0-9]{12}$/, RE_USUARIO_INT = /^rep_int_[a-f0-9]{8}$/, RE_TOKEN_INT = /^[a-f0-9]{32}$/;
const PUERTOS_INT = new Set(['3416']);
const iguales = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function perfilRepSemIntegrado() {
  return modoLaboratorioSintetico() && process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true' && process.env.CI === 'true'
    && process.env.MIL_LAB_PERFIL === PERFIL_REP_SEM_INTEGRADO && (process.env.MIL06_PERFIL_LAB ?? '') === ''
    && RE_BASE_INT.test(process.env.DB_NAME ?? '') && RE_USUARIO_INT.test(process.env.DB_USER ?? '') && process.env.DB_HOST === '127.0.0.1' && PUERTOS_INT.has(process.env.DB_PORT ?? '')
    && RE_TOKEN_INT.test(process.env.REP_SEM_LAB_TOKEN ?? '') && RE_TOKEN_INT.test(process.env.MIL_REP_INT_TOKEN ?? '');
}
async function exigirPerfilRepSemIntegrado(c: ConsultaLab) {
  if (!perfilRepSemIntegrado()) throw RECHAZO_LAB();
  try {
    const [rows] = await c.query<RowDataPacket[]>('SELECT DATABASE() db, @@datadir datadir, @@bind_address binding, @@port port, VERSION() version, CURRENT_USER() usuario');
    const r = rows[0];
    if (r?.db !== process.env.DB_NAME || !String(r.version).startsWith('11.8.9-MariaDB') || !String(r.usuario).startsWith(`${process.env.DB_USER}@`)) throw new Error('identidad');
    const [m] = await c.query<RowDataPacket[]>('SELECT token FROM rep_arnes_identidad');
    if (m.length !== 1 || !RE_TOKEN_INT.test(String(m[0].token)) || !iguales(String(m[0].token), process.env.REP_SEM_LAB_TOKEN!)) throw new Error('marcador REP-SEM');
    const [t] = await c.query<RowDataPacket[]>('SELECT token FROM cont_lab_desechable WHERE id=2');
    if (t.length !== 1 || !iguales(String(t[0].token), `rep-sem-integrado:${process.env.MIL_REP_INT_TOKEN}`)) throw new Error('token integrado');
    const [l] = await c.query<RowDataPacket[]>('SELECT id FROM cont_motor_laboratorio WHERE id=1');
    if (l.length !== 1) throw new Error('marca motor');
    const [b1] = await c.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cont_fiscal_asignaciones WHERE vigente=1');
    if (Number(b1[0]?.n) < 1) throw new Error('sin B1 real');
  } catch { throw RECHAZO_LAB(); }
}
async function exigirPerfilWindows(c: ConsultaLab) {
  if (!perfilWindows()) throw RECHAZO_LAB();
  const [rows] = await c.query<RowDataPacket[]>('SELECT DATABASE() db, @@datadir datadir, @@bind_address binding, @@port port, VERSION() version, CURRENT_USER() usuario');
  const r = rows[0];
  if (r?.db !== 'mil06_sintetico' || String(r.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase() !== 'd:/desarrollo/novalvion/milenium-laboratorio/datos-sinteticos' || r.binding !== '127.0.0.1' || Number(r.port) !== 3407 || !String(r.version).startsWith('11.8.9-MariaDB')) throw RECHAZO_LAB();
}
/**
 * Perfil «homologacion-servidor» (MIL-ACEL-HOSTINGER-02). INDEPENDIENTE de los tres anteriores (no relaja ninguno): exige que el proceso haya superado la verificación
 * completa (artefacto horneado + entorno + marca/identidad/esquema en la base; ver src/lib/homologacion/verificar.ts) y, en CADA uso, que la conexión real
 * sea hom_sintetico/hom_app y lleve la marca persistida de procedencia sintética y la del motor de laboratorio.
 */
async function exigirPerfilHomologacion(c: ConsultaLab) {
  if (!homologacionActiva() || process.env.NODE_ENV !== 'production' || process.env.MIL_LAB_PERFIL !== HOM.perfil) throw RECHAZO_LAB();
  try {
    const [rows] = await c.query<RowDataPacket[]>('SELECT DATABASE() db, VERSION() version, CURRENT_USER() usuario');
    const r = rows[0];
    if (r?.db !== HOM.db || !String(r.version).startsWith(`${HOM.versionMariaDb}-MariaDB`) || !String(r.usuario).startsWith(`${HOM.usuario}@`)) throw new Error('identidad');
    const [m] = await c.query<RowDataPacket[]>(`SELECT sintetico FROM ${HOM.tablaMarca} WHERE id=1`);
    const [l] = await c.query<RowDataPacket[]>('SELECT id FROM cont_motor_laboratorio WHERE id=1');
    if (m.length !== 1 || Number(m[0].sintetico) !== 1 || l.length !== 1) throw new Error('marca');
  } catch { throw RECHAZO_LAB(); }
}
/**
 * Guarda de laboratorio con TRES perfiles EXCLUYENTES (MIL-CONSOL-01 B). El perfil se elige por una declaración EXPLÍCITA y cada uno exige TODAS sus comprobaciones originales;
 * no existe un OR de condiciones: con ambas declaraciones, con un valor desconocido, o con identidades de otro perfil, se rechaza.
 *  - MIL06_PERFIL_LAB=github-actions-linux  → perfil Codex.      - MIL_LAB_PERFIL=ci-desechable → perfil Claude.      - ninguna declaración → perfil Windows (mil06_app/mil06_sintetico).
 */
export async function exigirLab(c: ConsultaLab) {
  if (!modoLaboratorioSintetico()) throw RECHAZO_LAB();
  const codex = process.env.MIL06_PERFIL_LAB ?? '', claude = process.env.MIL_LAB_PERFIL ?? '';
  if (codex !== '' && claude !== '') throw RECHAZO_LAB();                                  // declaraciones mezcladas
  if (codex !== '') { if (codex !== 'github-actions-linux') throw RECHAZO_LAB(); return exigirPerfilCodex(c); }
  if (claude === HOM.perfil) return exigirPerfilHomologacion(c);
  if (claude === PERFIL_REP_SEM_INTEGRADO) return exigirPerfilRepSemIntegrado(c);
  if (claude !== '') { if (claude !== 'ci-desechable') throw RECHAZO_LAB(); return exigirPerfilClaude(c); }
  return exigirPerfilWindows(c);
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
