import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';
import { exigirLab, PERFIL_REP_SEM_INTEGRADO, TOKEN_LAB_CI } from './estados-lab';

vi.mock('@/lib/db', () => ({ getPool: () => { throw new Error('no se usa'); } }));
vi.mock('@/lib/auditoria', () => ({ registrarAuditoriaTx: async () => {} }));

/** MIL-CONSOL-17 P0-A: perfil combinado REP-SEM + MILENIUM. Cada comprobación se prueba por separado (negativas) y los tres perfiles existentes siguen rechazándolo. */
const BASE = 'rep_sem_arnes_0123456789ab', USUARIO = 'rep_int_0a1b2c3d', TOK_REP = 'a'.repeat(32), TOK_INT = 'b'.repeat(32);
type Fila = Record<string, unknown>;
const conexion = (o: Fila = {}) => {
  const e: Fila = { db: BASE, usuario: `${USUARIO}@172.17.0.1`, version: '11.8.9-MariaDB-ubu2404', marcador: [TOK_REP], integrado: [`rep-sem-integrado:${TOK_INT}`], motor: true, b1: 1, ...o };
  return { query: async (sql: string) => {
    if (sql.includes('DATABASE()')) return [[{ db: e.db, datadir: '/var/lib/mysql/', binding: '*', port: 3306, version: e.version, usuario: e.usuario }]];
    if (sql.includes('rep_arnes_identidad')) { if (e.marcador === null) throw Object.assign(new Error('no existe'), { code: 'ER_NO_SUCH_TABLE' }); return [(e.marcador as string[]).map(token => ({ token }))]; }
    if (sql.includes('cont_lab_desechable')) { if (e.integrado === null) throw Object.assign(new Error('no existe'), { code: 'ER_NO_SUCH_TABLE' }); return [(e.integrado as string[]).map(token => ({ token }))]; }
    if (sql.includes('cont_motor_laboratorio')) return [e.motor ? [{ id: 1 }] : []];
    if (sql.includes('cont_fiscal_asignaciones')) return [[{ n: e.b1 }]];
    throw new Error('consulta inesperada');
  } } as unknown as PoolConnection;
};
const entorno = () => {
  vi.stubEnv('NODE_ENV', 'test'); vi.stubEnv('MIL06_ESTADOS_LAB', 'si'); vi.stubEnv('GITHUB_ACTIONS', 'true'); vi.stubEnv('CI', 'true');
  vi.stubEnv('MIL_LAB_PERFIL', PERFIL_REP_SEM_INTEGRADO); vi.stubEnv('MIL06_PERFIL_LAB', '');
  vi.stubEnv('DB_NAME', BASE); vi.stubEnv('DB_USER', USUARIO); vi.stubEnv('DB_HOST', '127.0.0.1'); vi.stubEnv('DB_PORT', '3416');
  vi.stubEnv('REP_SEM_LAB_TOKEN', TOK_REP); vi.stubEnv('MIL_REP_INT_TOKEN', TOK_INT);
};
const rechaza = (c: PoolConnection) => expect(exigirLab(c)).rejects.toMatchObject({ status: 404 });
afterEach(() => vi.unstubAllEnvs());
const itLinux = process.platform === 'linux' ? it : it.skip;

describe('exigirLab: perfil rep-sem-integrado-ci', () => {
  itLinux('acepta el perfil completo', async () => { entorno(); await expect(exigirLab(conexion())).resolves.toBeUndefined(); });
  describe('rechazos de entorno', () => {
    it.each([
      ['producción', () => vi.stubEnv('NODE_ENV', 'production')],
      ['sin modo sintético', () => vi.stubEnv('MIL06_ESTADOS_LAB', 'no')],
      ['fuera de GitHub Actions', () => vi.stubEnv('GITHUB_ACTIONS', 'false')],
      ['sin CI', () => vi.stubEnv('CI', '')],
      ['base con nombre arbitrario', () => vi.stubEnv('DB_NAME', 'novalvion')],
      ['base de Claude', () => vi.stubEnv('DB_NAME', 'mil_ci_sintetico')],
      ['hex de longitud incorrecta', () => vi.stubEnv('DB_NAME', 'rep_sem_arnes_0123')],
      ['usuario de producción', () => vi.stubEnv('DB_USER', 'novalvion_app')],
      ['usuario root', () => vi.stubEnv('DB_USER', 'root')],
      ['usuario del perfil Claude', () => vi.stubEnv('DB_USER', 'mil_ci_app')],
      ['host remoto', () => vi.stubEnv('DB_HOST', 'db.externa')],
      ['puerto no autorizado', () => vi.stubEnv('DB_PORT', '3407')],
      ['token REP-SEM ausente', () => vi.stubEnv('REP_SEM_LAB_TOKEN', '')],
      ['token integrado ausente', () => vi.stubEnv('MIL_REP_INT_TOKEN', '')],
      ['token integrado con formato inválido', () => vi.stubEnv('MIL_REP_INT_TOKEN', 'x')],
    ])('%s', async (_n, mutar) => { entorno(); mutar(); await rechaza(conexion()); });
    it('declaración simultánea del perfil Codex', async () => { entorno(); vi.stubEnv('MIL06_PERFIL_LAB', 'github-actions-linux'); await rechaza(conexion()); });
    it('declaración desconocida o sin declaración', async () => { entorno(); vi.stubEnv('MIL_LAB_PERFIL', 'rep-sem-integrado'); await rechaza(conexion()); vi.stubEnv('MIL_LAB_PERFIL', ''); await rechaza(conexion()); });
  });
  describe('rechazos de la base', () => {
    it.each([
      ['identidad SQL de otra base', { db: 'rep_sem_arnes_ffffffffffff' }],
      ['identidad SQL de producción', { db: 'novalvion' }],
      ['usuario SQL distinto del declarado', { usuario: 'root@localhost' }],
      ['usuario SQL de otro rep_int', { usuario: 'rep_int_ffffffff@%' }],
      ['versión 10.11', { version: '10.11.14-MariaDB' }],
      ['versión 11.8.8', { version: '11.8.8-MariaDB' }],
      ['marcador REP-SEM ausente (sin filas)', { marcador: [] }],
      ['tabla del marcador REP-SEM inexistente', { marcador: null }],
      ['marcador REP-SEM duplicado', { marcador: [TOK_REP, TOK_REP] }],
      ['token REP-SEM incorrecto', { marcador: ['c'.repeat(32)] }],
      ['token integrado ausente', { integrado: [] }],
      ['tabla de token integrado inexistente', { integrado: null }],
      ['token integrado incorrecto', { integrado: [`rep-sem-integrado:${'c'.repeat(32)}`] }],
      ['token del perfil Claude en lugar del integrado', { integrado: [TOKEN_LAB_CI] }],
      ['sin marca contable de laboratorio', { motor: false }],
      ['usuario sin B1 real (ninguna autorización vigente)', { b1: 0 }],
    ])('%s', async (_n, o) => { entorno(); await rechaza(conexion(o)); });
  });
  describe('exclusión mutua con los perfiles existentes', () => {
    it('el perfil Claude no acepta la declaración integrada ni la identidad integrada', async () => {
      entorno(); vi.stubEnv('MIL_LAB_PERFIL', 'ci-desechable'); await rechaza(conexion());
    });
    it('el perfil Windows (sin declaración) no acepta la identidad integrada', async () => { entorno(); vi.stubEnv('MIL_LAB_PERFIL', ''); vi.stubEnv('DB_USER', 'mil06_app'); vi.stubEnv('DB_NAME', 'mil06_sintetico'); await rechaza(conexion()); });
    it('ni la conexión con identidad Claude ni la de Codex satisfacen el perfil integrado', async () => {
      entorno(); await rechaza(conexion({ db: 'mil_ci_sintetico', usuario: 'mil_ci_app@172.17.0.1', integrado: [TOKEN_LAB_CI] })); await rechaza(conexion({ db: 'mil06_ci_desechable', usuario: 'mil06_ci@%' }));
    });
  });
});
